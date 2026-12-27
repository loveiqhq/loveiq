/*
Leaver checklist: every place that still lets a colleague in, and where to close it.

  npx tsx scripts/leaver-checklist.ts <email>

It only reads, and prints to the terminal. A ticked box means that place answered and this address
has no way in there. "couldn't check" means nobody knows yet: look yourself. While there is one,
the exit code is 1. Tools and shared passwords that no check reads are in leaver-tools.json: add a
tool there when we start using it.

The keys are the app's own, under the same names, read from AWS for this one run. None is typed,
shown or kept. Sign in first: aws sso login --profile loveiq-prod, gcloud auth application-default
login, and gh auth login as an owner of the organisation. Then paste this, brackets included: they
make the keys go away when the run ends. (SUPABASE_URL is written out because the stored one only
works inside AWS.)

(
  for key in SUPABASE_SERVICE_ROLE_KEY SLACK_BRAIN_BOT_TOKEN NOTION_TOKEN \
    GOOGLE_WORKSPACE_ADMIN GOOGLE_IMPERSONATE_SERVICE_ACCOUNT; do
    export "$key=$(aws ssm get-parameter --profile loveiq-prod --region eu-central-1 \
      --with-decryption --name "/loveiq/prod/app/$key" --query Parameter.Value --output text)"
  done
  export SUPABASE_URL=https://api.loveiq.org
  export GOOGLE_OAUTH_ACCESS_TOKEN="$(gcloud auth application-default print-access-token)"
  export GITHUB_TOKEN="$(gh auth token)"
  npx tsx scripts/leaver-checklist.ts ana.test@loveiq.org
)

What each key must be allowed to see:
  Google  admin.directory.user.readonly and admin.directory.group.readonly, both granted to the
          service account's domain-wide delegation
  Slack   users:read and users:read.email
  Notion  user information including email addresses
  GitHub  read:org, as an owner: nobody else sees the outside collaborators
*/
import { z } from "zod";

import { supabaseFetch } from "@features/admin/server/supabase";
import { notionGet } from "@features/brain/server/ingest/notion";
import { slackGet } from "@features/brain/server/ingest/slack";
import { memberByEmail } from "@features/brain/server/sign-in";
import { fetchWithTimeout } from "@shared/http/fetch-with-timeout";
import { ADMIN_TEAM_EMAIL } from "@shared/auth/admin-team";
import { DIRECTORY_SCOPE, getDelegatedToken } from "@shared/http/google-oauth";
import logger from "@shared/observability/logger";
import byHand from "./leaver-tools.json";

/** What a place answered. A check that can't tell throws, and the list says "couldn't check". */
type Answer = { open: boolean; text: string };
const open = (text: string): Answer => ({ open: true, text });
const closed = (text: string): Answer => ({ open: false, text });

function setting(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`${name} isn't set`);
  return value;
}

/** The body of a good answer. Any other answer is a reason, never "no access". */
async function json<T>(who: string, res: Response): Promise<T> {
  if (!res.ok) throw new Error(`${who} answered ${res.status}`);
  return (await res.json()) as T;
}

/** Every page of a list: half a list would read as "no account". */
async function everyPage<T>(
  read: (cursor: string) => Promise<[items: T[] | undefined, next: string | null | undefined]>
): Promise<T[]> {
  const all: T[] = [];
  let cursor = "";
  do {
    const [items, next] = await read(cursor);
    all.push(...(items ?? []));
    cursor = next ?? "";
  } while (cursor);
  return all;
}

/** Asks the Workspace directory as its admin, the way the Gmail import does. */
async function directory(scope: string, path: string): Promise<Response> {
  const token = await getDelegatedToken(setting("GOOGLE_WORKSPACE_ADMIN"), scope);
  if (!token) throw new Error(`Google gave no token for ${scope.split("/").pop()}`);
  return fetchWithTimeout(`https://admin.googleapis.com/admin/directory/v1/${path}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
}

const GROUP_SCOPE = "https://www.googleapis.com/auth/admin.directory.group.readonly";

type GoogleUser = {
  primaryEmail: string;
  isAdmin?: boolean;
  isDelegatedAdmin?: boolean;
  suspended?: boolean;
  archived?: boolean;
};

async function googleUser(email: string): Promise<GoogleUser | null> {
  const res = await directory(DIRECTORY_SCOPE, `users/${encodeURIComponent(email)}`);
  if (res.status === 404) return null;
  const user = await json<GoogleUser>("Google", res);
  // A leaver's address is often given to a colleague afterwards: that account is somebody else's.
  if (user.primaryEmail.toLowerCase() !== email) {
    throw new Error("this address is an alias. Run this again with the account's main address");
  }
  return user;
}

async function googleAccount(email: string): Promise<Answer> {
  const user = await googleUser(email);
  if (!user) return closed("no account under this address");
  const role = user.isAdmin ? ", super admin" : user.isDelegatedAdmin ? ", with an admin role" : "";
  if (user.suspended) return closed(`suspended${role}`);
  if (user.archived) return closed(`archived${role}`);
  return open(`active${role}. Suspend it`);
}

async function googleGroups(email: string): Promise<Answer> {
  // Stops at an alias: the groups would be somebody else's. And for an address from outside
  // Google doesn't promise an answer, so an empty one would prove nothing.
  if (!(await googleUser(email))) {
    throw new Error(
      "Google tells this only for our own accounts, and this address has none. Look for it in the groups"
    );
  }
  const groups = await everyPage(async (cursor) => {
    const query = new URLSearchParams({ userKey: email, ...(cursor && { pageToken: cursor }) });
    const page = await json<{ groups?: { email: string }[]; nextPageToken?: string }>(
      "Google",
      await directory(GROUP_SCOPE, `groups?${query}`)
    );
    return [page.groups, page.nextPageToken];
  });
  if (!groups.length) return closed("in no group");
  return open(`in ${groups.map((g) => g.email).join(", ")}. Remove them from each`);
}

type SlackMember = { deleted?: boolean; is_restricted?: boolean; profile?: { email?: string } };

async function slack(email: string): Promise<Answer> {
  const token = setting("SLACK_BRAIN_BOT_TOKEN");
  const members = await everyPage<SlackMember>(async (cursor) => {
    const page = await slackGet(token, "users.list", { limit: 200, ...(cursor && { cursor }) });
    if (!page) throw new Error("Slack refused the token or didn't answer");
    const { next_cursor } = (page.response_metadata ?? {}) as { next_cursor?: string };
    return [page.members as SlackMember[], next_cursor];
  });
  if (!members.some((m) => m.profile?.email)) {
    throw new Error("this token sees no email addresses, it needs the scope users:read.email");
  }
  const theirs = members.filter((m) => m.profile?.email?.toLowerCase() === email);
  const active = theirs.find((m) => !m.deleted);
  if (active) return open(`active ${active.is_restricted ? "guest" : "member"}. Deactivate them`);
  return closed(theirs.length ? "deactivated" : "no account under this address");
}

type NotionUser = { person?: { email?: string } };

async function notion(email: string): Promise<Answer> {
  const token = setting("NOTION_TOKEN");
  const users = await everyPage<NotionUser>(async (cursor) => {
    const query = new URLSearchParams({
      page_size: "100",
      ...(cursor && { start_cursor: cursor }),
    });
    const page = await notionGet(token, `/users?${query}`);
    return [page.results as NotionUser[], page.next_cursor as string | null];
  });
  if (!users.some((u) => u.person?.email)) {
    throw new Error(
      "this connection sees no email addresses, allow it to read user information including email addresses"
    );
  }
  return users.some((u) => u.person?.email?.toLowerCase() === email)
    ? open("member of the workspace. Remove them in Settings, People")
    : closed("no member under this address"); // guests are on the list by hand: Notion hides them
}

const ORG = "loveiqhq";

function githubGet(path: string): Promise<Response> {
  return fetchWithTimeout(`https://api.github.com/${path}`, {
    headers: {
      Authorization: `Bearer ${setting("GITHUB_TOKEN")}`,
      Accept: "application/vnd.github+json",
    },
    // A token from outside the organisation is sent on to a page that says "not a member" of
    // every private member. Not followed, the 302 is a reason instead.
    redirect: "manual",
  });
}

/** GitHub knows user names, not addresses: a commit by this address leads to the user name. */
async function github(email: string): Promise<Answer> {
  const query = new URLSearchParams({ q: `org:${ORG} author-email:${email}`, per_page: "1" });
  const { items } = await json<{
    items: { commit: { author: { email: string } }; author: { login: string } | null }[];
  }>("GitHub", await githubGet(`search/commits?${query}`));
  const login = items.find((c) => c.commit.author.email.toLowerCase() === email)?.author?.login;
  if (!login) {
    throw new Error(
      "none of our commits links this address to a GitHub user. Look for them in the list"
    );
  }

  const member = await githubGet(`orgs/${ORG}/members/${encodeURIComponent(login)}`);
  if (member.status === 204) return open(`${login} is a member. Remove them`);
  if (member.status !== 404) throw new Error(`GitHub answered ${member.status}`);

  const me = await json<{ role: string }>(
    "GitHub",
    await githubGet(`user/memberships/orgs/${ORG}`)
  );
  if (me.role !== "admin") {
    throw new Error(
      `${login} is not a member, but only an owner's token shows outside collaborators`
    );
  }
  const outside = await everyPage<{ login: string }>(async (page) => {
    const path = `orgs/${ORG}/outside_collaborators?per_page=100&page=${page || 1}`;
    const people = await json<{ login: string }[]>("GitHub", await githubGet(path));
    return [people, people.length === 100 ? String(Number(page || 1) + 1) : null];
  });
  return outside.some((c) => c.login === login)
    ? open(`${login} is an outside collaborator. Remove them`)
    : closed(`${login} is not a member and not an outside collaborator`);
}

async function adminRow(email: string): Promise<Answer> {
  const rows = await json<{ email: string; role: string }[]>(
    "the database",
    await supabaseFetch("/rest/v1/admin_users?select=email,role")
  );
  // A key without rights gets an empty list, not an error. The team account is always in there.
  if (!rows.some((r) => r.email === ADMIN_TEAM_EMAIL)) {
    throw new Error("this key sees no rows, it has to be the service role key");
  }
  const theirs = rows.find((r) => r.email.toLowerCase() === email);
  if (!theirs) return closed("no row in admin_users");
  return open(
    `a row in admin_users, as ${theirs.role}. It opens nothing by itself since 22 Nov 2026, delete it all the same`
  );
}

async function brainSignIn(email: string): Promise<Answer> {
  await adminRow(email); // stops at a key that sees nothing: brain_person would look empty too
  return (await memberByEmail(email))
    ? open("can sign in. Set active to false in brain_person, it stops within a minute")
    : closed("no sign-in of their own");
}

const RUNBOOKS = `https://github.com/${ORG}/loveiq/blob/main/docs/runbooks`;

/** Why a check failed, on one line and without a key: Node's error for a bad header quotes it. */
function reason(err: unknown): string {
  let text = (err as Error).message;
  for (const [name, value] of Object.entries(process.env)) {
    const key = /_(KEY|TOKEN)$/.test(name) && value?.trim();
    if (key) text = text.replaceAll(key, "[hidden]");
  }
  return text.replace(/\s+/g, " ").replace(/\.$/, "");
}

/** Each place, the screen where access is removed, and how we ask. */
const CHECKS: [place: string, screen: string, ask: (email: string) => Promise<Answer>][] = [
  ["Google account", "https://admin.google.com/ac/users", googleAccount],
  ["Google groups", "https://admin.google.com/ac/groups", googleGroups],
  ["Slack", "https://my.slack.com/admin", slack],
  ["Notion", "https://app.notion.com/", notion],
  ["GitHub", `https://github.com/orgs/${ORG}/people`, github],
  [
    "AP-Analytics",
    `${RUNBOOKS}/SECURITY.md#admin-sign-in-the-team-password-since-2026-11-22`,
    adminRow,
  ],
  ["Jarvis", `${RUNBOOKS}/COMPANY_BRAIN.md#connecting-claude-to-it-the-mcp-endpoint`, brainSignIn],
];

/** "complete" is false when a place couldn't be checked. */
export async function leaverChecklist(raw: string): Promise<{ text: string; complete: boolean }> {
  const parsed = z.string().trim().toLowerCase().email().safeParse(raw);
  if (!parsed.success) {
    throw new Error(
      "That isn't an email address. Use: npx tsx scripts/leaver-checklist.ts <email>"
    );
  }
  const email = parsed.data;

  let failed = 0;
  let toClose = 0;
  const lines = await Promise.all(
    CHECKS.map(async ([place, screen, ask]) => {
      try {
        const answer = await ask(email);
        if (answer.open) toClose++;
        return `- [${answer.open ? " " : "x"}] ${place}: ${answer.text}. ${screen}`;
      } catch (err) {
        failed++;
        return `- [ ] ${place}: couldn't check: ${reason(err)}. ${screen}`;
      }
    })
  );
  const checked = CHECKS.length - failed;
  const boxes = (list: { name: string; link: string }[]) =>
    list.map(({ name, link }) => `- [ ] ${name}. ${link}`);
  const text = [
    `# Leaver checklist: ${email}`,
    "",
    `Checked ${checked} of ${CHECKS.length} places: ${toClose} to close, ${checked - toClose} closed to this address.` +
      (failed ? ` Treat the other ${failed} as open until you have looked.` : ""),
    "",
    "If they use another address too, run this again with it.",
    "",
    ...lines,
    "",
    "## Remove them by hand: this program can't look here",
    "",
    ...boxes(byHand.tools),
    "",
    "## Change these: they may know them",
    "",
    ...boxes(byHand.shared),
  ].join("\n");
  return { text, complete: !failed };
}

async function main(): Promise<void> {
  logger.level = "silent"; // the clients' log lines would land inside the list, and can name others
  const { text, complete } = await leaverChecklist(process.argv.slice(2).join(" "));
  console.log(text);
  if (!complete) process.exitCode = 1;
}

if (process.argv[1]?.endsWith("leaver-checklist.ts")) {
  main().catch((err: Error) => {
    console.error(err.message);
    process.exitCode = 1;
  });
}
