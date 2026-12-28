/**
 * The leaver checklist: every place that still lets a colleague in. What matters most is what
 * it must never do: call a place closed that it couldn't check, change anything, or print a key
 * or somebody else's data. MSW stands in for every service, so the real clients run.
 */
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";

import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { server } from "@/__tests__/__fixtures__/msw-server";
import { forgetSignIns } from "@features/brain/server/sign-in";
import { clearGoogleTokenCache } from "@shared/http/google-oauth";
import { leaverChecklist } from "../leaver-checklist";
import byHand from "../leaver-tools.json";

const ANA = "ana.test@loveiq.org";
/** Somebody else, whose data must never show. */
const BEN = "ben.test@loveiq.org";

const SETTINGS = {
  SUPABASE_URL: "https://db.example.test",
  SUPABASE_SERVICE_ROLE_KEY: "key-database",
  SLACK_BRAIN_BOT_TOKEN: "key-slack",
  NOTION_TOKEN: "key-notion",
  GITHUB_TOKEN: "key-github",
  GOOGLE_WORKSPACE_ADMIN: BEN,
  GOOGLE_IMPERSONATE_SERVICE_ACCOUNT: "reader@project.example.test",
  GOOGLE_OAUTH_ACCESS_TOKEN: "key-google",
};

const GOOGLE = "https://admin.googleapis.com/admin/directory/v1";

/** From now on this address answers like this. */
const say = (url: string, body: unknown, status = 200, headers?: Record<string, string>) =>
  server.use(
    http.get(
      url,
      () => new HttpResponse(body === null ? null : JSON.stringify(body), { status, headers })
    )
  );

/** Google's directory answers only a token made for that very scope, as the real one does. */
const directory = (
  path: string,
  scope: string,
  answer: (q: URLSearchParams) => object,
  status = 200
) =>
  server.use(
    http.get(`${GOOGLE}/${path}`, ({ request }) =>
      request.headers.get("authorization") ===
      `Bearer ${BEN} https://www.googleapis.com/auth/admin.directory.${scope}.readonly`
        ? HttpResponse.json(answer(new URL(request.url).searchParams), { status })
        : HttpResponse.json({}, { status: 403 })
    )
  );
const googleUser = (user: object, status = 200) =>
  directory(`users/${encodeURIComponent(ANA)}`, "user", () => user, status);
/** Ana's groups, one array per page. Google leaves "groups" out when there are none. */
const googleGroups = (...pages: string[][]) =>
  directory("groups", "group", (q) => {
    const page = Number(q.get("pageToken") ?? 0);
    if (q.get("userKey") !== ANA || !pages[page]) return {};
    return {
      groups: pages[page].map((email) => ({ email })),
      nextPageToken: pages[page + 1] && String(page + 1),
    };
  });

/** Slack's people, one array per page; null is a page Slack refuses. */
const slack = (...pages: (object[] | null)[]) =>
  server.use(
    http.get("https://slack.com/api/users.list", ({ request }) => {
      const page = Number(new URL(request.url).searchParams.get("cursor") ?? 0);
      return HttpResponse.json(
        request.headers.get("authorization") === "Bearer key-slack" && pages[page]
          ? {
              ok: true,
              members: pages[page],
              response_metadata: { next_cursor: page + 1 < pages.length ? String(page + 1) : "" },
            }
          : { ok: false, error: "invalid_auth" }
      );
    })
  );
const ben = { profile: { email: BEN } };

/** Notion's people, one array per page. */
const notion = (...pages: object[][]) =>
  server.use(
    http.get("https://api.notion.com/v1/users", ({ request }) => {
      const page = Number(new URL(request.url).searchParams.get("start_cursor") ?? 0);
      const more = page + 1 < pages.length;
      return request.headers.get("authorization") === "Bearer key-notion"
        ? HttpResponse.json({
            results: pages[page],
            has_more: more,
            next_cursor: more ? String(page + 1) : null,
          })
        : HttpResponse.json({ code: "unauthorized" }, { status: 401 });
    })
  );

const GITHUB = "https://api.github.com";
const ANAS_COMMIT = { commit: { author: { email: ANA } }, author: { login: "ana-test" } };

const DATABASE = "https://db.example.test/rest/v1";

/** The admin_users table. The team account is always in it. */
const adminUsers = (...rows: { email: string; role: string }[]) =>
  say(`${DATABASE}/admin_users`, [{ email: "ap-team@loveiq.org", role: "admin" }, ...rows]);

/** The people registry: everyone here may sign in to the brain. */
const brainPeople = (...addresses: string[]) =>
  server.use(
    http.get(`${DATABASE}/brain_person`, ({ request }) => {
      const wanted = new URL(request.url).searchParams.get("aliases");
      const found = addresses.filter((a) => !wanted || wanted === `cs.{"${a}"}`);
      return HttpResponse.json(found.map((canonical) => ({ canonical })));
    })
  );

/** Every request a run makes, as "GET https://…". */
let asked: string[];

/** A world where every service answers and nothing is open to the address asked about. */
beforeEach(() => {
  clearGoogleTokenCache();
  forgetSignIns();
  for (const [name, value] of Object.entries(SETTINGS)) vi.stubEnv(name, value);
  asked = [];
  server.events.on("request:start", ({ request }) => {
    asked.push(`${request.method} ${request.url}`);
  });
  server.use(
    // Google signs what it is given and swaps that for a token: here, "who, for which scope".
    http.post("https://iamcredentials.googleapis.com/*", async ({ request }) => {
      const { payload } = (await request.json()) as { payload: string };
      return HttpResponse.json({ signedJwt: payload });
    }),
    http.post("https://oauth2.googleapis.com/token", async ({ request }) => {
      const claims = JSON.parse(new URLSearchParams(await request.text()).get("assertion")!);
      return HttpResponse.json({ access_token: `${claims.sub} ${claims.scope}` });
    })
  );
  googleUser({ primaryEmail: ANA, suspended: true });
  googleGroups();
  slack([ben]);
  notion([{ type: "person", person: { email: BEN } }]);
  say(`${GITHUB}/search/commits`, { items: [ANAS_COMMIT] });
  say(`${GITHUB}/orgs/loveiqhq/members/ana-test`, null, 404);
  say(`${GITHUB}/user/memberships/orgs/loveiqhq`, { role: "admin" });
  say(`${GITHUB}/orgs/loveiqhq/outside_collaborators`, [{ login: "ben-test" }]);
  adminUsers({ email: BEN, role: "admin" });
  brainPeople(BEN);
});
afterEach(() => {
  server.events.removeAllListeners();
  vi.unstubAllEnvs();
});

/** One run. Whatever happens in it, the list never shows a key or anybody else. */
async function run(email = ANA) {
  const list = await leaverChecklist(email);
  expect(list.text).not.toMatch(/key-|ben.test|ben-test|ap-team/i);
  return list;
}

/** What the list says about one place. */
async function line(place: string): Promise<string | undefined> {
  const { text } = await run();
  return text.split("\n").find((l) => l.includes(`] ${place}: `));
}

describe("the address", () => {
  it.each([
    "",
    "ana",
    "ana.test@loveiq",
    "ana test@loveiq.org",
    "ana.test@loveiq.org,ben.test@loveiq.org",
    "ana.test@loveiq.org&select=*",
  ])("refuses %j before asking anyone", async (bad) => {
    await expect(leaverChecklist(bad)).rejects.toThrow("isn't an email address");
    expect(asked).toEqual([]);
  });
});

describe("Google account", () => {
  const SCREEN = "https://admin.google.com/ac/users";

  it.each([
    [{}, 404, "- [x] Google account: no account under this address."],
    [{ primaryEmail: ANA }, 200, "- [ ] Google account: active. Suspend it."],
    [
      { primaryEmail: ANA, isAdmin: true },
      200,
      "- [ ] Google account: active, super admin. Suspend it.",
    ],
    [
      { primaryEmail: ANA, isDelegatedAdmin: true },
      200,
      "- [ ] Google account: active, with an admin role. Suspend it.",
    ],
    [
      { primaryEmail: ANA, isAdmin: true, suspended: true },
      200,
      "- [x] Google account: suspended, super admin.",
    ],
    [{ primaryEmail: ANA, archived: true }, 200, "- [x] Google account: archived."],
    [{}, 403, "- [ ] Google account: couldn't check: Google answered 403."],
    // The address of someone who left is often given to a colleague, so their mail still arrives.
    [
      { primaryEmail: BEN },
      200,
      "- [ ] Google account: couldn't check: this address is an alias. Run this again with the account's main address.",
    ],
  ])("%j with status %i", async (user, status, expected) => {
    googleUser(user, status);
    expect(await line("Google account")).toBe(`${expected} ${SCREEN}`);
  });

  it("says so when Google gives no token", async () => {
    server.use(
      http.post("https://oauth2.googleapis.com/token", () => HttpResponse.json({}, { status: 401 }))
    );
    expect(await line("Google account")).toBe(
      `- [ ] Google account: couldn't check: Google gave no token for admin.directory.user.readonly. ${SCREEN}`
    );
  });

  it("says which setting is missing", async () => {
    vi.stubEnv("GOOGLE_WORKSPACE_ADMIN", "");
    expect(await line("Google account")).toBe(
      `- [ ] Google account: couldn't check: GOOGLE_WORKSPACE_ADMIN isn't set. ${SCREEN}`
    );
  });
});

describe("Google groups", () => {
  const SCREEN = "https://admin.google.com/ac/groups";

  it("ticks the box when they are in no group", async () => {
    expect(await line("Google groups")).toBe(`- [x] Google groups: in no group. ${SCREEN}`);
  });

  it("names every group, also those on a second page", async () => {
    googleUser({ primaryEmail: ANA });
    googleGroups(["team@loveiq.org"], ["finance@loveiq.org"]);
    expect(await line("Google groups")).toBe(
      `- [ ] Google groups: in team@loveiq.org, finance@loveiq.org. Remove them from each. ${SCREEN}`
    );
  });

  it("never shows a colleague's groups when the address is an alias of theirs", async () => {
    googleUser({ primaryEmail: BEN });
    googleGroups(["bens-group@loveiq.org"]);
    expect(await line("Google groups")).toBe(
      `- [ ] Google groups: couldn't check: this address is an alias. Run this again with the account's main address. ${SCREEN}`
    );
  });

  it("couldn't check for an address without an account: Google tells it only for our own", async () => {
    googleUser({}, 404);
    expect(await line("Google groups")).toBe(
      `- [ ] Google groups: couldn't check: Google tells this only for our own accounts, and this address has none. Look for it in the groups. ${SCREEN}`
    );
  });

  it("couldn't check when the token has no scope for groups", async () => {
    directory("groups", "group", () => ({}), 403);
    expect(await line("Google groups")).toBe(
      `- [ ] Google groups: couldn't check: Google answered 403. ${SCREEN}`
    );
  });
});

describe("Slack", () => {
  const ana = { profile: { email: "Ana.Test@loveiq.org" } };

  it.each([
    ["nobody has the address", [[ben]], "- [x] Slack: no account under this address."],
    ["a member", [[ben, ana]], "- [ ] Slack: active member. Deactivate them."],
    ["a member on the second page", [[ben], [ana]], "- [ ] Slack: active member. Deactivate them."],
    [
      "a guest",
      [[ben, { ...ana, is_restricted: true }]],
      "- [ ] Slack: active guest. Deactivate them.",
    ],
    ["deactivated", [[ben, { ...ana, deleted: true }]], "- [x] Slack: deactivated."],
    [
      "deactivated once, active again",
      [[ben, { ...ana, deleted: true }, ana]],
      "- [ ] Slack: active member. Deactivate them.",
    ],
    [
      "a token that sees no addresses",
      [[{ profile: {} }, { profile: {} }]],
      "- [ ] Slack: couldn't check: this token sees no email addresses, it needs the scope users:read.email.",
    ],
    ["refused", [null], "- [ ] Slack: couldn't check: Slack refused the token or didn't answer."],
    [
      "refused halfway through the list",
      [[ben], null],
      "- [ ] Slack: couldn't check: Slack refused the token or didn't answer.",
    ],
  ])("%s", async (_, pages, expected) => {
    slack(...pages);
    expect(await line("Slack")).toBe(`${expected} https://my.slack.com/admin`);
  });

  it("says which setting is missing", async () => {
    vi.stubEnv("SLACK_BRAIN_BOT_TOKEN", "");
    expect(await line("Slack")).toBe(
      "- [ ] Slack: couldn't check: SLACK_BRAIN_BOT_TOKEN isn't set. https://my.slack.com/admin"
    );
  });
});

describe("Notion", () => {
  const bot = { type: "bot", bot: {} };
  const ana = { type: "person", person: { email: ANA } };
  const other = { type: "person", person: { email: BEN } };

  it.each([
    ["nobody has the address", [[bot, other]], "- [x] Notion: no member under this address."],
    [
      "a member, on the second page",
      [[bot, other], [ana]],
      "- [ ] Notion: member of the workspace. Remove them in Settings, People.",
    ],
    [
      "a connection that sees no addresses",
      [[bot, { type: "person", person: {} }]],
      "- [ ] Notion: couldn't check: this connection sees no email addresses, allow it to read user information including email addresses.",
    ],
  ])("%s", async (_, pages, expected) => {
    notion(...pages);
    expect(await line("Notion")).toBe(`${expected} https://app.notion.com/`);
  });

  it("couldn't check when Notion refuses the token", async () => {
    vi.stubEnv("NOTION_TOKEN", "key-old");
    expect(await line("Notion")).toMatch(
      /^- \[ \] Notion: couldn't check: Notion .* failed \(401\)/
    );
  });
});

describe("GitHub", () => {
  const SCREEN = "https://github.com/orgs/loveiqhq/people";
  const github = () => line("GitHub");

  it("finds the user name through a commit by this address, and says it when they are gone", async () => {
    expect(await github()).toBe(
      `- [x] GitHub: ana-test is not a member and not an outside collaborator. ${SCREEN}`
    );
    expect(asked).toContain(
      `GET ${GITHUB}/search/commits?q=org%3Aloveiqhq+author-email%3Aana.test%40loveiq.org&per_page=1`
    );
  });

  it("a member", async () => {
    say(`${GITHUB}/orgs/loveiqhq/members/ana-test`, null, 204);
    expect(await github()).toBe(`- [ ] GitHub: ana-test is a member. Remove them. ${SCREEN}`);
  });

  it("an outside collaborator, on the second page", async () => {
    const page1 = Array.from({ length: 100 }, (_, i) => ({ login: `other-${i}` }));
    server.use(
      http.get(`${GITHUB}/orgs/loveiqhq/outside_collaborators`, ({ request }) =>
        HttpResponse.json(
          new URL(request.url).searchParams.get("page") === "2" ? [{ login: "ana-test" }] : page1
        )
      )
    );
    expect(await github()).toBe(
      `- [ ] GitHub: ana-test is an outside collaborator. Remove them. ${SCREEN}`
    );
  });

  it.each([
    ["no commit by this address", []],
    ["a commit whose address belongs to no account", [{ ...ANAS_COMMIT, author: null }]],
    [
      "a commit by somebody else",
      [{ commit: { author: { email: BEN } }, author: { login: "ben-test" } }],
    ],
  ])("couldn't check: %s", async (_, items) => {
    say(`${GITHUB}/search/commits`, { items });
    expect(await github()).toBe(
      `- [ ] GitHub: couldn't check: none of our commits links this address to a GitHub user. Look for them in the list. ${SCREEN}`
    );
  });

  it("couldn't check with a token from outside the organisation", async () => {
    // GitHub sends such a token on to the public members, which is 404 for every private member.
    say(`${GITHUB}/orgs/loveiqhq/public_members/ana-test`, null, 404);
    say(`${GITHUB}/orgs/loveiqhq/members/ana-test`, null, 302, {
      Location: `${GITHUB}/orgs/loveiqhq/public_members/ana-test`,
    });
    expect(await github()).toBe(`- [ ] GitHub: couldn't check: GitHub answered 302. ${SCREEN}`);
  });

  it("couldn't check the outside collaborators with a token that isn't an owner's", async () => {
    say(`${GITHUB}/user/memberships/orgs/loveiqhq`, { role: "member" });
    say(`${GITHUB}/orgs/loveiqhq/outside_collaborators`, []);
    expect(await github()).toBe(
      `- [ ] GitHub: couldn't check: ana-test is not a member, but only an owner's token shows outside collaborators. ${SCREEN}`
    );
  });

  it("couldn't check when the search is refused", async () => {
    say(`${GITHUB}/search/commits`, {}, 401);
    expect(await github()).toBe(`- [ ] GitHub: couldn't check: GitHub answered 401. ${SCREEN}`);
  });
});

describe("our own tables", () => {
  const RUNBOOKS = "https://github.com/loveiqhq/loveiq/blob/main/docs/runbooks";
  const ADMIN = `${RUNBOOKS}/SECURITY.md#admin-sign-in-the-team-password-since-2026-11-22`;
  const BRAIN = `${RUNBOOKS}/COMPANY_BRAIN.md#connecting-claude-to-it-the-mcp-endpoint`;

  it("no row in either", async () => {
    expect(await line("AP-Analytics")).toBe(`- [x] AP-Analytics: no row in admin_users. ${ADMIN}`);
    expect(await line("Jarvis")).toBe(`- [x] Jarvis: no sign-in of their own. ${BRAIN}`);
  });

  it("a row in both", async () => {
    adminUsers({ email: BEN, role: "admin" }, { email: "Ana.Test@loveiq.org", role: "editor" });
    brainPeople(BEN, ANA);
    expect(await line("AP-Analytics")).toBe(
      `- [ ] AP-Analytics: a row in admin_users, as editor. It opens nothing by itself since 22 Nov 2026, delete it all the same. ${ADMIN}`
    );
    expect(await line("Jarvis")).toBe(
      `- [ ] Jarvis: can sign in. Set active to false in brain_person, it stops within a minute. ${BRAIN}`
    );
  });

  it("couldn't check either with a key that sees no rows: the answer is an empty list, not an error", async () => {
    say(`${DATABASE}/admin_users`, []);
    say(`${DATABASE}/brain_person`, []);
    const why = "couldn't check: this key sees no rows, it has to be the service role key.";
    expect(await line("AP-Analytics")).toBe(`- [ ] AP-Analytics: ${why} ${ADMIN}`);
    expect(await line("Jarvis")).toBe(`- [ ] Jarvis: ${why} ${BRAIN}`);
  });

  it("couldn't check admin_users when the database refuses", async () => {
    say(`${DATABASE}/admin_users`, {}, 401);
    expect(await line("AP-Analytics")).toBe(
      `- [ ] AP-Analytics: couldn't check: the database answered 401. ${ADMIN}`
    );
  });

  it("couldn't check the sign-ins when the database refuses", async () => {
    say(`${DATABASE}/brain_person`, {}, 401);
    expect(await line("Jarvis")).toBe(
      `- [ ] Jarvis: couldn't check: the people registry could not be read (401). ${BRAIN}`
    );
  });
});

describe("what no program can read", () => {
  it("lists the tools and the shared passwords, every box open", async () => {
    const { text } = await run();
    const [, tools, shared] = text.split("\n## ");
    expect(tools).toMatch(/^Remove them by hand: this program can't look here\n/);
    expect(tools).toContain("\n- [ ] Stripe. https://dashboard.stripe.com/settings/team\n");
    expect(shared).toMatch(/^Change these: they may know them\n/);
    expect(shared).toMatch(/\n- \[ \] AP-Analytics: the team password\. https:\/\/github\.com\//);
    expect(tools + shared!).not.toContain("- [x]");
  });

  it("holds names and links only: no address, and nothing that looks like a key", () => {
    const entries = [...byHand.tools, ...byHand.shared];
    for (const { name, link } of entries) {
      expect(name).not.toMatch(/@|\w{25,}/);
      expect(link).toMatch(/^https:\/\/[^\s@]+$/);
    }
  });

  it("links to runbook sections that exist", async () => {
    const { text } = await run();
    const links = text.match(/(?<=\/loveiqhq\/loveiq\/blob\/main\/)\S+/g)!;
    expect(links.length).toBeGreaterThan(5);
    for (const [path, anchor] of links.map((l) => l.split("#"))) {
      const headings = readFileSync(path!, "utf8").match(/^#+ .+$/gm)!;
      const anchors = headings.map((h) =>
        h
          .replace(/^#+ /, "")
          .toLowerCase()
          .replace(/[^\w\- ]/g, "")
          .replace(/ /g, "-")
      );
      expect(anchors).toContain(anchor);
    }
  });
});

describe("the list as a whole", () => {
  const boxes = (text: string) => text.split("\n## ")[0]!.match(/^- \[.\] .+$/gm)!;

  it("opens with the address and the count, and is complete when every place answered", async () => {
    slack([ben, { profile: { email: ANA } }]);
    const { text, complete } = await run(` ${ANA.toUpperCase()} `);
    expect(text.split("\n").slice(0, 5)).toEqual([
      "# Leaver checklist: ana.test@loveiq.org",
      "",
      "Checked 7 of 7 places: 1 to close, 6 closed to this address.",
      "",
      "If they use another address too, run this again with it.",
    ]);
    expect(complete).toBe(true);
  });

  it("goes on when one place is down, and counts it as unknown, not as closed", async () => {
    server.use(http.get("https://slack.com/api/users.list", () => HttpResponse.error()));
    const { text, complete } = await run();
    expect(text).toContain(
      "Checked 6 of 7 places: 0 to close, 6 closed to this address. Treat the other 1 as open until you have looked."
    );
    expect(boxes(text).filter((l) => l.startsWith("- [ ]"))).toEqual([
      "- [ ] Slack: couldn't check: Failed to fetch. https://my.slack.com/admin",
    ]);
    expect(complete).toBe(false);
  });

  it("says that nothing was checked when no setting is there", async () => {
    for (const name of Object.keys(SETTINGS)) vi.stubEnv(name, "");
    const { text, complete } = await run();
    expect(text).toContain("Checked 0 of 7 places");
    expect(boxes(text)).toHaveLength(7);
    for (const box of boxes(text)) expect(box).toMatch(/^- \[ \] [^:]+: couldn't check: \S/);
    expect(complete).toBe(false);
    expect(asked).toEqual([]);
  });

  it("keeps a key out of the list even when Node's own error quotes it", async () => {
    // A key copied with a line break inside can't be sent, and the error repeats the whole header.
    const keys = Object.keys(SETTINGS).filter((name) => /_(KEY|TOKEN)$/.test(name));
    expect(keys).toHaveLength(5);
    for (const name of keys) vi.stubEnv(name, "key-first\nkey-second");
    const { text } = await run();
    expect(boxes(text)).toHaveLength(7);
    for (const box of boxes(text)) expect(box).toMatch(/couldn't check: .+[^.]\. https:\/\/\S+$/);
  });

  it("leaves a reason readable when a shell setting only sounds like a key", async () => {
    vi.stubEnv("KEYTIMEOUT", "1");
    say(`${GITHUB}/search/commits`, {}, 401);
    expect(await line("GitHub")).toContain("GitHub answered 401.");
  });

  it("only reads, also when every place is open", async () => {
    googleUser({ primaryEmail: ANA });
    googleGroups(["team@loveiq.org"]);
    slack([ben, { profile: { email: ANA } }]);
    notion([{ type: "person", person: { email: ANA } }]);
    say(`${GITHUB}/orgs/loveiqhq/members/ana-test`, null, 204);
    adminUsers({ email: ANA, role: "viewer" });
    brainPeople(ANA);
    const { text } = await run();
    expect(text).toContain("Checked 7 of 7 places: 7 to close, 0 closed to this address.");
    // Google hands out its tokens on a POST. Nothing else may be anything but a GET.
    for (const request of asked) {
      expect(request).toMatch(/^GET |^POST https:\/\/(iamcredentials|oauth2)\.googleapis\.com\//);
    }
  });
});

describe("the command", () => {
  /** The real command in its own process. Without keys it has nobody to ask. */
  const command = (args: string[], env = {}) =>
    spawnSync(process.execPath, ["--import", "tsx", "scripts/leaver-checklist.ts", ...args], {
      encoding: "utf8",
      env: { PATH: process.env.PATH, NODE_ENV: "test", ...env } as NodeJS.ProcessEnv,
    });

  it("prints the list and nothing else, and fails when it isn't complete", () => {
    // With only this one set, the Google client logs a line before it gives up.
    const { status, stdout } = command([ANA], { GOOGLE_WORKSPACE_ADMIN: BEN });
    expect(stdout).toMatch(/^# Leaver checklist: ana\.test@loveiq\.org\n\nChecked 0 of 7 places/);
    expect(stdout).not.toContain('"level"');
    expect(status).toBe(1);
  });

  it.each([[[]], [["ana"]], [[ANA, BEN]]])("refuses %j and says how to call it", (args) => {
    const { status, stdout, stderr } = command(args);
    expect(stderr).toContain("npx tsx scripts/leaver-checklist.ts <email>");
    expect(stdout).toBe("");
    expect(status).toBe(1);
  });
});
