import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@shared/observability/logger", () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

/** Every Slack API path this run requested, in order. */
const slackCalls: string[] = [];
/** Conversation types Slack will accept; anything else answers missing_scope. */
let supportedTypes = new Set(["public_channel", "private_channel", "mpim"]);
let listHttpFails = false;
/** Opt-in: puts `page-two-only` behind a cursor so pagination can be asserted. */
let withSecondPage = false;
/** Opt-in, so every other test keeps the call sequence it asserts on. */
let withThreadReply = false;

vi.mock("@shared/http/fetch-with-timeout", () => ({
  fetchWithTimeout: vi.fn(async (url: string) => {
    slackCalls.push(url);
    const u = new URL(url);
    const ok = (json: unknown) => ({
      ok: true,
      status: 200,
      json: async () => json,
    });

    if (u.pathname.endsWith("/conversations.list")) {
      if (listHttpFails) return { ok: false, status: 500, json: async () => ({}) };
      const asked = (u.searchParams.get("types") ?? "").split(",").filter(Boolean);
      const unsupported = asked.filter((t) => !supportedTypes.has(t));
      // Slack fails the WHOLE call on an unsupported type rather than filtering.
      if (unsupported.length > 0) {
        return ok({ ok: false, error: "missing_scope", needed: "groups:read" });
      }
      const all = [
        { id: "C1", name: "all-loveiq", is_member: true },
        { id: "C2", name: "founders-private", is_member: true, is_private: true },
        { id: "C3", name: "mpdm-eman--marcus--mark-1", is_member: true, is_mpim: true },
        // The bot IS a member of this one. Membership is deliberately not enough.
        { id: "C4", name: "email-inbox", is_member: true, is_private: true },
        // The recruiting channel: names and assesses candidates (2026-09-23).
        { id: "C5", name: "hr", is_member: true, is_private: true },
        // Survey 2.0's expert-talk requests: name and whole phone number (26 Nov 2026).
        { id: "C6", name: "expert-talks", is_member: true, is_private: true },
        // Public, and nobody invited the bot.
        { id: "C7", name: "new-assessments", is_member: false },
      ];
      const visible = all.filter((c) => asked.some((t) => typeOf(c) === t));
      if (withSecondPage) {
        const cursor = u.searchParams.get("cursor") ?? "";
        return cursor === ""
          ? ok({ ok: true, channels: visible, response_metadata: { next_cursor: "pg2" } })
          : ok({ ok: true, channels: [{ id: "C9", name: "page-two-only", is_member: true }] });
      }
      return ok({ ok: true, channels: visible });
    }
    if (u.pathname.endsWith("/users.list")) {
      return ok({
        ok: true,
        members: [
          { id: "U1", profile: { real_name: "Eman" } },
          { id: "U2", profile: { real_name: "Marcus Börner" } },
        ],
      });
    }
    if (u.pathname.endsWith("/conversations.history")) {
      return ok({
        ok: true,
        messages: [
          {
            user: "U1",
            text: "a real human message",
            ts: "1756600000.0",
            ...(withThreadReply ? { reply_count: 1 } : {}),
          },
        ],
      });
    }
    if (u.pathname.endsWith("/conversations.replies")) {
      return ok({
        ok: true,
        messages: withThreadReply
          ? [
              { user: "U1", text: "a real human message", ts: "1756600000.0" },
              { user: "U2", text: "and the answer", ts: "1756600100.0" },
            ]
          : [],
      });
    }
    // The workspace domain, which is the one part of a permalink no message carries.
    if (u.pathname.endsWith("/auth.test")) {
      return ok({ ok: true, url: "https://loveiq.slack.com/" });
    }
    return ok({ ok: true });
  }),
}));

function typeOf(c: { is_private?: boolean; is_mpim?: boolean }): string {
  if (c.is_mpim) return "mpim";
  if (c.is_private) return "private_channel";
  return "public_channel";
}

/** Rows this run wrote, so the walk's actual output can be asserted, not just its calls. */
const upserted: Array<Record<string, never>> = [];

vi.mock("@features/admin/server/supabase", () => ({
  supabaseFetch: vi.fn(async (path: string, init?: RequestInit) => {
    const method = (init?.method ?? "GET").toUpperCase();
    if (method === "POST" && path.includes("brain_chunk")) {
      for (const r of JSON.parse(String(init?.body ?? "[]")) as Array<Record<string, never>>) {
        upserted.push(r);
      }
    }
    if (method === "GET" && path.includes("brain_sweep_state")) {
      return { ok: true, status: 200, headers: new Headers(), json: async () => [] };
    }
    if (method === "GET") {
      return { ok: true, headers: new Headers({ "content-range": "0-0/0" }), json: async () => [] };
    }
    return { ok: true, status: 201, headers: new Headers(), json: async () => [] };
  }),
}));

import logger from "@shared/observability/logger";
import { ingestSlack } from "@features/brain/server/ingest/slack";

const STAMP = "2026-08-31T12:00:00.000Z";

beforeEach(() => {
  upserted.length = 0;
  withThreadReply = false;
  slackCalls.length = 0;
  supportedTypes = new Set(["public_channel", "private_channel", "mpim"]);
  listHttpFails = false;
  withSecondPage = false;
  process.env.SLACK_BRAIN_BOT_TOKEN = "xoxb-test";
});

/** The `types=` value of each conversations.list request, in order. */
function listedTypes(): string[] {
  return slackCalls
    .filter((u) => u.includes("/conversations.list"))
    .map((u) => new URL(u).searchParams.get("types") ?? "");
}

describe("Slack discovery follows the conversations.list cursor", () => {
  /**
   * `conversations.list` was a single `limit: 200` call while `users.list` and
   * `conversations.history` in the same file both looped. The workspace has 11
   * conversations so it fitted — but `is_member` is applied to the RESULT, so
   * past 200 the bot's own channels fall off the end and stop being ingested
   * with no error anywhere.
   */
  it("ingests a channel that only appears on the second page", async () => {
    withSecondPage = true;
    await ingestSlack(STAMP);
    const channels = new Set(upserted.map((r) => (r as Record<string, never>).meta?.channel));
    expect(channels, "a second-page channel was never walked").toContain("page-two-only");
  });

  /**
   * The distinction the sweep depends on. A REFUSED call must not look like an
   * empty workspace: `sweepStale` deletes everything older than the run stamp,
   * so "the bot is in no channels" would take the corpus with it.
   */
  it("a refused first page is a failure, not an empty workspace", async () => {
    listHttpFails = true;
    const res = await ingestSlack(STAMP);
    expect(res.skipped).toBe("slack-list-failed");
    expect(res.swept).toBe(0);
  });
});

describe("Slack discovery reaches private channels and group DMs", () => {
  it("asks for private channels and group DMs, not just public ones", async () => {
    await ingestSlack(STAMP);
    expect(listedTypes()[0]).toBe("public_channel,private_channel,mpim");
  });

  it("reads history from the private channel and the group DM it was invited to", async () => {
    await ingestSlack(STAMP);
    const historyChannels = slackCalls
      .filter((u) => u.includes("/conversations.history"))
      .map((u) => new URL(u).searchParams.get("channel"));
    expect(historyChannels).toContain("C2"); // founders-private
    expect(historyChannels).toContain("C3"); // the group DM
  });
});

describe("missing private scopes must not take public channels down", () => {
  /**
   * THE FAILURE MODE THIS GUARDS.
   *
   * `conversations.list` answers `missing_scope` for the WHOLE call when the app lacks
   * a scope for ANY requested type — it does not return what it can. So widening the
   * request without a fallback turns "we also read private channels" into "we read no
   * Slack at all", which is far worse than the gap it was meant to close.
   */
  beforeEach(() => {
    supportedTypes = new Set(["public_channel"]); // scopes not granted yet
  });

  it("falls back to public channels and still ingests them", async () => {
    const res = await ingestSlack(STAMP);
    expect(listedTypes()).toEqual(["public_channel,private_channel,mpim", "public_channel"]);
    expect(res.skipped).toBeUndefined();
  });

  it("still reads the public channel's history after falling back", async () => {
    await ingestSlack(STAMP);
    const historyChannels = slackCalls
      .filter((u) => u.includes("/conversations.history"))
      .map((u) => new URL(u).searchParams.get("channel"));
    expect(historyChannels).toContain("C1");
  });

  it("reports a genuine listing failure rather than pretending", async () => {
    // Both attempts fail — that is an outage, not a scope gap, and must stay loud.
    listHttpFails = true;
    const res = await ingestSlack(STAMP);
    expect(res.skipped).toBe("slack-list-failed");
  });
});

describe("a walked day carries who spoke and where to read it", () => {
  /**
   * THE END-TO-END HALF, and the reason it exists: the unit tests cover `dayToRows` and
   * `slackPermalink` in isolation, and both would keep passing if the WALK collected the
   * wrong thing. Mutation testing showed exactly that — storing raw Slack ids
   * (`U09PLQQ8PM1`) instead of display names passed every unit test, while resolving to
   * nobody in the person registry and leaving Slack at 0% attributed, which is the bug
   * this work exists to fix.
   */
  it("resolves speakers to names the person registry can match", async () => {
    await ingestSlack(STAMP);
    const day = upserted.find((r) => String(r.source_id).startsWith("ch:all-loveiq:"));
    expect(day, "no slack day was written").toBeDefined();
    // "Eman", from users.list — not "U1", which resolves to nobody.
    expect((day as never as { meta: { speakers?: string[] } }).meta.speakers).toEqual(["Eman"]);
  });

  /**
   * A THREAD IS USUALLY WHERE THE ARGUMENT HAPPENS, and someone who only ever answers
   * in threads would otherwise never register as having spoken at all — their name is
   * in no parent message. Found by mutation: removing the reply-side call passed every
   * other test here.
   */
  it("credits someone who only spoke in a thread reply", async () => {
    withThreadReply = true;
    await ingestSlack(STAMP);
    const day = upserted.find((r) => String(r.source_id).startsWith("ch:all-loveiq:"));
    expect((day as never as { meta: { speakers?: string[] } }).meta.speakers).toEqual([
      "Eman",
      "Marcus Börner",
    ]);
  });

  it("gives the day a link built from the channel id and its first message", async () => {
    await ingestSlack(STAMP);
    const day = upserted.find((r) => String(r.source_id).startsWith("ch:all-loveiq:"));
    expect((day as never as { url: string }).url).toBe(
      "https://loveiq.slack.com/archives/C1/p17566000000"
    );
  });
});

/**
 * MEMBERSHIP IS NOT ENOUGH FOR A CHANNEL THAT CARRIES CUSTOMER MAIL.
 *
 * `#email-inbox` forwards whatever arrives at the company address into Slack. The person
 * who made it restricted it to three people because "some messages may be sensitive".
 * The bot was later invited, and by 2026-09-14 two of its days were in the corpus — both
 * benign setup chatter, so nothing had leaked. The ingest was live, so the next customer
 * email would have been indexed into a corpus that one shared token reads.
 *
 * That is the line CLAUDE.md says does not move: `brain_chunk` never indexes user-level
 * rows. Open access among the team is a choice the company made; publishing what a
 * customer wrote to us privately is a different one.
 */
describe("a channel carrying customer mail is never indexed, however it was invited", () => {
  beforeEach(() => {
    slackCalls.length = 0;
    supportedTypes = new Set(["public_channel", "private_channel", "mpim"]);
    listHttpFails = false;
    withThreadReply = false;
    process.env.SLACK_BRAIN_BOT_TOKEN = "xoxb-test";
    process.env.SUPABASE_URL = "https://example.supabase.co";
    process.env.SUPABASE_SERVICE_ROLE_KEY = "service-role-key-for-tests";
  });

  it("never reads #email-inbox, even though the bot is a member", async () => {
    await ingestSlack(STAMP);
    const historyCalls = slackCalls.filter((u) => u.includes("conversations.history"));
    expect(historyCalls.length).toBeGreaterThan(0); // it did walk SOMETHING
    expect(historyCalls.some((u) => u.includes("C4"))).toBe(false);
  });

  it("never reads #hr, the recruiting channel", async () => {
    await ingestSlack(STAMP);
    const historyCalls = slackCalls.filter((u) => u.includes("conversations.history"));
    expect(historyCalls.length).toBeGreaterThan(0);
    expect(historyCalls.some((u) => u.includes("C5"))).toBe(false);
  });

  it("never reads #expert-talks, where readers' phone numbers are posted", async () => {
    await ingestSlack(STAMP);
    const historyCalls = slackCalls.filter((u) => u.includes("conversations.history"));
    expect(historyCalls.length).toBeGreaterThan(0);
    expect(historyCalls.some((u) => u.includes("C6"))).toBe(false);
  });

  it("names in its log the public channels nobody invited it to", async () => {
    await ingestSlack(STAMP);
    expect(logger.info).toHaveBeenCalledWith(
      expect.objectContaining({ publicButNotIn: ["#new-assessments"] }),
      expect.stringContaining("conversations discovered")
    );
    expect(slackCalls.some((u) => u.includes("conversations.history") && u.includes("C7"))).toBe(
      false
    );
  });

  /** The denylist must be surgical: excluding one channel must not cost the others. */
  it("still walks the channels that are allowed", async () => {
    await ingestSlack(STAMP);
    const historyCalls = slackCalls.filter((u) => u.includes("conversations.history"));
    expect(historyCalls.some((u) => u.includes("C1"))).toBe(true);
    expect(historyCalls.some((u) => u.includes("C2"))).toBe(true);
  });
});
