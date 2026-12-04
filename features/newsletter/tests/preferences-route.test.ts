import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * POST /api/email-preferences (Mark's opt-out flow): the page's three actions behind the signed
 * link in every newsletter email's footer, against a database that answers the route's reads
 * and keeps its writes.
 */

const h = vi.hoisted(() => ({
  fetch: vi.fn(),
  addToSuppression: vi.fn(),
  suppressionState: vi.fn(),
  switches: new Set<string>(),
  notifySlack: vi.fn(),
  contactsUpdate: vi.fn(),
}));
vi.mock("@shared/http/csrf", () => ({ verifyCsrfToken: vi.fn() }));
vi.mock("@shared/http/ratelimit", () => ({
  checkRateLimit: vi.fn(),
  getClientIp: vi.fn().mockReturnValue("203.0.113.9"),
}));
vi.mock("@shared/observability/logger", () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));
vi.mock("@features/admin/server/supabase", () => ({ supabaseFetch: h.fetch }));
vi.mock("@shared/emails/suppression", () => ({
  addToSuppression: h.addToSuppression,
  suppressionState: h.suppressionState,
}));
vi.mock("@shared/flags/system-flags", () => ({
  areFeaturesEnabled: async (keys: string[]) => keys.map((key) => h.switches.has(key)),
}));
vi.mock("@shared/observability/slack", () => ({
  notifySlack: h.notifySlack,
  maskEmail: (e: string) => `masked(${e.length})`,
  escapeSlack: (s: string) => s,
}));
vi.mock("resend", () => ({
  Resend: class {
    contacts = { update: h.contactsUpdate };
  },
}));

import { NextRequest } from "next/server";
import { POST } from "@/app/api/email-preferences/route";
import { generateUnsubscribeToken } from "@shared/emails/unsubscribe-token";
import { verifyCsrfToken } from "@shared/http/csrf";
import { checkRateLimit } from "@shared/http/ratelimit";
import { SERIES } from "../logic/catalog";
import { linkIdOf, readState } from "../server/preferences";

type Row = Record<string, unknown>;

const SECRET = "s".repeat(64);
const EMAIL = "reader@example.com";
const H = 3_600_000;
const DAY = 24 * H;
/** Saturday 5 Dec 2026, 11:00 in Berlin. */
const NOW = Date.parse("2026-12-05T10:00:00.000Z");
const iso = (ms: number) => new Date(ms).toISOString();
const NOW_ISO = iso(NOW);
const EXPIRED = "This link has expired. Use the one in your latest email.";
const NOT_ALLOWED =
  "This link can only undo an unsubscribe from the last day. To get our emails again, write to hello@loveiq.org.";

/** Welcomed on Friday 4 Dec, in Berlin at 10:00: email 2 is due on Tuesday 8 Dec. */
const SUB: Row = {
  id: 7,
  user_id: 501,
  enrolled_at: "2026-12-04T13:00:00.000Z",
  send_hour: 10,
  time_zone: "Europe/Berlin",
  series_step: 1,
  series_sent_at: "2026-12-04T13:05:00.000Z",
  frequency: "all",
  topics: ["sexuality"],
  paused_until: null,
  unsubscribed_at: null,
};

let users: Array<{ id: number; email: string }>;
/** Answers to 16015 by submission: the newest decides (consent.ts). */
let answers: Array<{ id: number; user_id: number; marketing_opt_in: boolean | null }>;
let subs: Row[];
let suppression: Row[];
let failDelete: boolean;
const calls: Array<{ method: string; path: string; body?: Row }> = [];
const writes = () => calls.filter((c) => c.method !== "GET");

async function fakeFetch(path: string, opts: { method?: string; body?: string } = {}) {
  const method = opts.method ?? "GET";
  const body = opts.body ? (JSON.parse(opts.body) as Row) : undefined;
  calls.push({ method, path, ...(body ? { body } : {}) });
  const url = new URL(`https://db.test${path}`);
  const table = url.pathname.replace("/rest/v1/", "");
  const is = (row: Row, col: string) => url.searchParams.get(col) === `eq.${String(row[col])}`;
  const json = (data: unknown) => new Response(JSON.stringify(data), { status: 200 });
  const none = (status: number) => new Response(null, { status });
  if (method === "GET" && table === "app_user") {
    return json(users.filter((u) => is(u, "email")).map((u) => ({ id: u.id })));
  }
  if (method === "GET" && table === "newsletter_subscriber")
    return json(subs.filter((s) => is(s, "user_id")));
  if (method === "GET" && table === "survey_submission") {
    const ids = (url.searchParams.get("user_id") ?? "").replace(/^in\.\(|\)$/g, "").split(",");
    return json(
      answers
        .filter((a) => ids.includes(String(a.user_id)) && a.marketing_opt_in !== null)
        .sort((a, b) => b.id - a.id)
    );
  }
  if (method === "GET" && table === "email_suppression") {
    return json(suppression.filter((r) => is(r, "email")));
  }
  if (method === "PATCH" && table === "newsletter_subscriber") {
    Object.assign(
      subs.find((s) => is(s, "id"))!,
      body
    );
    return none(204);
  }
  if (method === "POST" && table === "newsletter_preference_event") return none(201);
  if (method === "DELETE" && table === "email_suppression") {
    if (failDelete) return none(500);
    suppression = suppression.filter((r) => !(is(r, "email") && is(r, "reason")));
    return none(204);
  }
  throw new Error(`unexpected ${method} ${path}`);
}

const tokenFor = (campaign = "nl_loveiq_3", email = EMAIL) =>
  generateUnsubscribeToken(email, SECRET, campaign);

/** The page's POST: `token` rides in the cookie GET /api/email-preferences/open set, not the body. */
function post(input: unknown) {
  const { token, ...fields } = (typeof input === "object" && input ? input : {}) as Row;
  // The page sends back the id of the link it was opened with.
  const body = typeof token === "string" ? { link: linkIdOf(token), ...fields } : fields;
  return POST(
    new NextRequest("https://www.loveiq.org/api/email-preferences", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-csrf-token": "csrf",
        ...(typeof token === "string" ? { cookie: `nl_prefs=${token}` } : {}),
      },
      body: typeof input === "string" ? input : JSON.stringify(body),
    })
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  process.env.UNSUBSCRIBE_SECRET = SECRET;
  delete process.env.RESEND_API_KEY;
  users = [{ id: 501, email: EMAIL }];
  answers = [{ id: 1001, user_id: 501, marketing_opt_in: true }];
  subs = [{ ...SUB }];
  suppression = [];
  failDelete = false;
  calls.length = 0;
  h.fetch.mockImplementation(fakeFetch);
  h.addToSuppression.mockResolvedValue(true);
  h.suppressionState.mockImplementation(async (email: string) =>
    suppression.some((r) => r.email === email) ? "suppressed" : "clear"
  );
  h.switches = new Set(SERIES.map((s) => s.flag));
  h.contactsUpdate.mockResolvedValue({ data: {}, error: null });
  vi.mocked(verifyCsrfToken).mockResolvedValue(true);
  vi.mocked(checkRateLimit).mockResolvedValue({
    allowed: true,
    remaining: 19,
    resetAt: new Date(),
  } as never);
});

afterEach(() => {
  vi.useRealTimers();
});

describe("POST /api/email-preferences: what it refuses", () => {
  it("refuses a request without the CSRF token (403), before anything else", async () => {
    vi.mocked(verifyCsrfToken).mockResolvedValue(false);
    const res = await post({ action: "save", token: tokenFor(), choice: { kind: "weekly" } });
    expect(res.status).toBe(403);
    expect(checkRateLimit).not.toHaveBeenCalled();
    expect(calls).toEqual([]);
  });

  it("answers 429 past 20 requests a minute from one address", async () => {
    vi.mocked(checkRateLimit).mockResolvedValue({
      allowed: false,
      remaining: 0,
      resetAt: new Date(),
    } as never);
    const res = await post({ action: "save", token: tokenFor(), choice: { kind: "weekly" } });
    expect(res.status).toBe(429);
    expect(checkRateLimit).toHaveBeenCalledWith("203.0.113.9", {
      bucket: "email-preferences",
      limit: 20,
      windowMs: 60_000,
    });
    expect(calls).toEqual([]);
  });

  it.each([
    ["no JSON", "not json"],
    ["no action", { token: tokenFor() }],
    ["an action it doesn't know", { action: "delete", token: tokenFor() }],
    ["a save without a choice", { action: "save", token: tokenFor() }],
    ["a choice it doesn't know", { action: "save", token: tokenFor(), choice: { kind: "daily" } }],
    [
      "a topic it doesn't know",
      { action: "save", token: tokenFor(), choice: { kind: "topics", topics: ["politics"] } },
    ],
    [
      "no topic at all",
      { action: "save", token: tokenFor(), choice: { kind: "topics", topics: [] } },
    ],
    ["a reason it doesn't know", { action: "unsubscribe", token: tokenFor(), reason: "bored" }],
    [
      "a note over 1,000 characters",
      { action: "unsubscribe", token: tokenFor(), note: "x".repeat(1001) },
    ],
  ])("answers 400 to %s, and changes nothing", async (_label, body) => {
    const res = await post(body);
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "Invalid input." });
    expect(calls).toEqual([]);
    expect(h.addToSuppression).not.toHaveBeenCalled();
  });

  it("answers 400 to a link that is not ours or has expired, and reads nothing", async () => {
    vi.setSystemTime(NOW - 181 * DAY);
    const old = tokenFor();
    vi.setSystemTime(NOW);
    const [, ...rest] = tokenFor().split(".");
    const otherAddress = [Buffer.from("someone@example.com").toString("base64url"), ...rest].join(
      "."
    );
    for (const token of [
      old,
      generateUnsubscribeToken(EMAIL, "x".repeat(64), "nl_loveiq_3"),
      otherAddress,
      "abcdefghijkl.mnop",
    ]) {
      const res = await post({ action: "unsubscribe", token });
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ error: EXPIRED });
    }
    expect(calls).toEqual([]);
    expect(h.addToSuppression).not.toHaveBeenCalled();
  });

  it("answers 404 to a save for an address with no newsletter", async () => {
    subs = [];
    const res = await post({ action: "save", token: tokenFor(), choice: { kind: "weekly" } });
    expect(res.status).toBe(404);
    expect(writes()).toEqual([]);
  });
});

describe("POST /api/email-preferences: saving a choice", () => {
  it("one email a week: the reader's row, the event with the email it came from, the new state", async () => {
    subs = [{ ...SUB, paused_until: iso(NOW + 10 * DAY) }];
    const res = await post({
      action: "save",
      token: tokenFor("nl_loveiq_2"),
      choice: { kind: "weekly" },
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      success: true,
      state: {
        frequency: "weekly",
        topics: ["sexuality"],
        pausedUntil: null,
        unsubscribed: false,
        nextEmail: "Tuesday, 10:00 your time",
      },
    });
    expect(writes()).toEqual([
      {
        method: "PATCH",
        path: "/rest/v1/newsletter_subscriber?id=eq.7",
        body: { frequency: "weekly", paused_until: null, updated_at: NOW_ISO },
      },
      {
        method: "POST",
        path: "/rest/v1/newsletter_preference_event",
        body: { subscriber_id: 7, kind: "saved", frequency: "weekly", campaign: "nl_loveiq_2" },
      },
    ]);
  });

  it("a pause of 30 days: the next email is the first slot after it", async () => {
    const res = await post({ action: "save", token: tokenFor(), choice: { kind: "pause" } });
    const until = iso(NOW + 30 * DAY);
    expect(await res.json()).toEqual({
      success: true,
      state: {
        frequency: "all",
        topics: ["sexuality"],
        pausedUntil: until,
        unsubscribed: false,
        nextEmail: "Tuesday 5 Jan, 10:00 your time",
      },
    });
    expect(writes()).toEqual([
      {
        method: "PATCH",
        path: "/rest/v1/newsletter_subscriber?id=eq.7",
        body: { paused_until: until, updated_at: NOW_ISO },
      },
      {
        method: "POST",
        path: "/rest/v1/newsletter_preference_event",
        body: { subscriber_id: 7, kind: "paused", campaign: "nl_loveiq_3" },
      },
    ]);
  });

  it("the topics, each once, lifting a pause; without sexuality no series email is due", async () => {
    subs = [{ ...SUB, paused_until: iso(NOW + 10 * DAY) }];
    const res = await post({
      action: "save",
      token: tokenFor(),
      choice: { kind: "topics", topics: ["guides", "sexuality", "guides"] },
    });
    expect((await res.json()).state).toMatchObject({
      topics: ["guides", "sexuality"],
      pausedUntil: null,
      nextEmail: "Tuesday, 10:00 your time",
    });
    expect(writes()).toEqual([
      {
        method: "PATCH",
        path: "/rest/v1/newsletter_subscriber?id=eq.7",
        body: { topics: ["guides", "sexuality"], paused_until: null, updated_at: NOW_ISO },
      },
      {
        method: "POST",
        path: "/rest/v1/newsletter_preference_event",
        body: {
          subscriber_id: 7,
          kind: "saved",
          topics: ["guides", "sexuality"],
          campaign: "nl_loveiq_3",
        },
      },
    ]);
    const dropped = await post({
      action: "save",
      token: tokenFor(),
      choice: { kind: "topics", topics: ["anxiety"] },
    });
    expect((await dropped.json()).state).toMatchObject({ topics: ["anxiety"], nextEmail: null });
  });
});

describe("POST /api/email-preferences: the link", () => {
  const LINK = linkIdOf(tokenFor());

  it("changes nothing from a page whose link another reader's has since replaced in this browser", async () => {
    // The page was opened with this reader's link; the browser's cookie now holds bob's.
    users.push({ id: 502, email: "bob@example.com" });
    const res = await POST(
      new NextRequest("https://www.loveiq.org/api/email-preferences", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-csrf-token": "csrf",
          cookie: `nl_prefs=${tokenFor("nl_loveiq_3", "bob@example.com")}`,
        },
        body: JSON.stringify({ action: "unsubscribe", link: LINK, reason: "too_many" }),
      })
    );
    expect(res.status).toBe(409);
    expect(calls).toEqual([]);
    expect(h.addToSuppression).not.toHaveBeenCalled();
  });

  it("reads the link only from the cookie the open route set: never from the body, never a short one", async () => {
    const raw = (body: Row, cookie?: string) =>
      POST(
        new NextRequest("https://www.loveiq.org/api/email-preferences", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-csrf-token": "csrf",
            ...(cookie ? { cookie } : {}),
          },
          body: JSON.stringify(body),
        })
      );
    for (const res of [
      await raw({ action: "save", link: LINK, token: tokenFor(), choice: { kind: "weekly" } }),
      await raw({ action: "save", link: LINK, choice: { kind: "weekly" } }, "nl_prefs=abc"),
      await raw({ action: "save", link: LINK, choice: { kind: "weekly" } }),
    ]) {
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ error: EXPIRED });
    }
    expect(calls).toEqual([]);
  });
});

describe("readState: what the page shows", () => {
  it("promises no date for an email that is switched off or has nowhere to send the reader yet", async () => {
    expect((await readState(EMAIL, SUB as never)).nextEmail).toBe("Tuesday, 10:00 your time");
    h.switches.delete("email_nl_2");
    expect((await readState(EMAIL, SUB as never)).nextEmail).toBeNull();
    // Email 6 waits for the State of Desire report's page, whatever its switch says.
    const atFive = { ...SUB, series_step: 5, series_sent_at: "2026-12-01T09:00:00.000Z" };
    expect((await readState(EMAIL, atFive as never)).nextEmail).toBeNull();
  });

  it("promises no date to a reader whose latest survey said no to hints and insights", async () => {
    answers.push({ id: 3001, user_id: 501, marketing_opt_in: false });
    expect(await readState(EMAIL, SUB as never)).toMatchObject({
      unsubscribed: false,
      nextEmail: null,
    });
    // A survey that left the question unanswered changes nothing; a new yes brings the date back.
    answers.push({ id: 4001, user_id: 501, marketing_opt_in: null });
    expect((await readState(EMAIL, SUB as never)).nextEmail).toBeNull();
    answers.push({ id: 5001, user_id: 501, marketing_opt_in: true });
    expect((await readState(EMAIL, SUB as never)).nextEmail).toBe("Tuesday, 10:00 your time");
  });

  it("shows an address on the suppression list as unsubscribed: a mail app's one-click leaves only that", async () => {
    suppression = [
      { email: EMAIL, reason: "unsubscribed", source_campaign: "nl_loveiq_2", created_at: NOW_ISO },
    ];
    expect(await readState(EMAIL, SUB as never)).toMatchObject({
      unsubscribed: true,
      nextEmail: null,
    });
  });
});

describe("POST /api/email-preferences: unsubscribing", () => {
  it("leaves an address already on the list as it is, and still keeps the reader's choice", async () => {
    suppression = [
      { email: EMAIL, reason: "complaint", source_campaign: null, created_at: iso(NOW - DAY) },
    ];
    const res = await post({ action: "unsubscribe", token: tokenFor(), reason: "too_many" });
    expect(res.status).toBe(200);
    expect(h.addToSuppression).not.toHaveBeenCalled();
    expect(subs[0]).toMatchObject({ unsubscribed_at: NOW_ISO, unsubscribe_reason: "too_many" });
    expect(suppression).toEqual([expect.objectContaining({ reason: "complaint" })]);
  });

  it("writes the suppression list (the email the link came from, the footer), the reader's row and the event", async () => {
    const res = await post({
      action: "unsubscribe",
      token: tokenFor("nl_loveiq_3"),
      reason: "too_many",
      note: "  Too much at once.  ",
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true });
    expect(h.addToSuppression).toHaveBeenCalledWith(EMAIL, "unsubscribed", {
      campaign: "nl_loveiq_3",
      channel: "footer",
    });
    expect(writes()).toEqual([
      {
        method: "PATCH",
        path: "/rest/v1/newsletter_subscriber?id=eq.7",
        body: {
          unsubscribed_at: NOW_ISO,
          unsubscribe_reason: "too_many",
          unsubscribe_note: "Too much at once.",
          updated_at: NOW_ISO,
        },
      },
      // No free text in the event log, and no address in Slack.
      {
        method: "POST",
        path: "/rest/v1/newsletter_preference_event",
        body: {
          subscriber_id: 7,
          kind: "unsubscribed",
          reason: "too_many",
          campaign: "nl_loveiq_3",
        },
      },
    ]);
    expect(h.notifySlack).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(h.notifySlack.mock.calls)).not.toMatch(/reader@|Too much/);
  });

  it("keeps a blank note and no reason as none, and unsubscribes an address with no newsletter row too", async () => {
    await post({ action: "unsubscribe", token: tokenFor(), note: "   " });
    expect(writes()[0]!.body).toMatchObject({ unsubscribe_reason: null, unsubscribe_note: null });
    calls.length = 0;
    users = [];
    const res = await post({
      action: "unsubscribe",
      token: tokenFor("nl_loveiq_1", " Reader@Example.COM"),
    });
    expect(res.status).toBe(200);
    expect(h.addToSuppression).toHaveBeenLastCalledWith(EMAIL, "unsubscribed", {
      campaign: "nl_loveiq_1",
      channel: "footer",
    });
    expect(writes()).toEqual([]);
  });

  it("answers 503 and changes nothing else when the suppression list can't be written", async () => {
    h.addToSuppression.mockResolvedValue(false);
    const res = await post({ action: "unsubscribe", token: tokenFor(), reason: "not_useful" });
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({
      error: "We couldn't unsubscribe you just now. Please try again.",
    });
    expect(writes()).toEqual([]);
    expect(h.notifySlack).not.toHaveBeenCalled();
  });
});

describe("POST /api/email-preferences: resubscribing", () => {
  /** The suppression row the page's own unsubscribe left: newsletter email 3, two hours ago. */
  const left = (over: Row = {}): Row => ({
    email: EMAIL,
    reason: "unsubscribed",
    source_campaign: "nl_loveiq_3",
    created_at: iso(NOW - 2 * H),
    ...over,
  });

  beforeEach(() => {
    subs = [
      {
        ...SUB,
        unsubscribed_at: iso(NOW - 2 * H),
        unsubscribe_reason: "too_many",
        unsubscribe_note: "x",
      },
    ];
  });

  it("undoes a newsletter unsubscribe from the last day: deletes only that row, tells Resend, reopens the reader's row", async () => {
    process.env.RESEND_API_KEY = "re_test";
    suppression = [left()];
    const res = await post({ action: "resubscribe", token: tokenFor() });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      success: true,
      state: {
        frequency: "all",
        topics: ["sexuality"],
        pausedUntil: null,
        unsubscribed: false,
        nextEmail: "Tuesday, 10:00 your time",
      },
    });
    expect(writes()).toEqual([
      {
        method: "DELETE",
        path: `/rest/v1/email_suppression?email=eq.${encodeURIComponent(EMAIL)}&reason=eq.unsubscribed`,
      },
      {
        method: "PATCH",
        path: "/rest/v1/newsletter_subscriber?id=eq.7",
        body: {
          unsubscribed_at: null,
          unsubscribe_reason: null,
          unsubscribe_note: null,
          resubscribed_at: NOW_ISO,
          updated_at: NOW_ISO,
        },
      },
      {
        method: "POST",
        path: "/rest/v1/newsletter_preference_event",
        body: { subscriber_id: 7, kind: "resubscribed", campaign: "nl_loveiq_3" },
      },
    ]);
    expect(suppression).toEqual([]);
    expect(h.contactsUpdate).toHaveBeenCalledWith({ email: EMAIL, unsubscribed: false });
  });

  it("undoes one exactly a day old, and not one a moment older", async () => {
    suppression = [left({ created_at: iso(NOW - DAY - 1) })];
    expect((await post({ action: "resubscribe", token: tokenFor() })).status).toBe(403);
    suppression = [left({ created_at: iso(NOW - DAY) })];
    expect((await post({ action: "resubscribe", token: tokenFor() })).status).toBe(200);
  });

  it.each([
    ["an unsubscribe older than a day", { created_at: iso(NOW - 25 * H) }],
    ["an unsubscribe from another email", { source_campaign: "72h_no_unlock" }],
    ["an unsubscribe with no email named", { source_campaign: null }],
    ["a bounce", { reason: "hard_bounce" }],
    ["a spam complaint", { reason: "complaint" }],
  ])("refuses to undo %s (403) and deletes nothing", async (_label, over) => {
    suppression = [left(over)];
    const res = await post({ action: "resubscribe", token: tokenFor() });
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: NOT_ALLOWED });
    expect(writes()).toEqual([]);
    expect(suppression).toHaveLength(1);
    expect(h.notifySlack).not.toHaveBeenCalled();
  });

  it("refuses an address on no list at all: there is nothing to undo", async () => {
    const res = await post({ action: "resubscribe", token: tokenFor() });
    expect(res.status).toBe(403);
    expect(writes()).toEqual([]);
  });

  it("refuses a link from any other email (403) without reading the list", async () => {
    suppression = [left()];
    for (const campaign of ["72h_no_unlock", ""]) {
      const res = await post({ action: "resubscribe", token: tokenFor(campaign) });
      expect(res.status).toBe(403);
      expect(await res.json()).toEqual({ error: NOT_ALLOWED });
    }
    expect(calls.some((c) => c.path.startsWith("/rest/v1/email_suppression"))).toBe(false);
    expect(suppression).toHaveLength(1);
  });

  it("answers 503 and reopens nothing when the list can't be changed", async () => {
    suppression = [left()];
    failDelete = true;
    const res = await post({ action: "resubscribe", token: tokenFor() });
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({
      error: "We couldn't resubscribe you just now. Please try again.",
    });
    expect(writes().map((c) => c.method)).toEqual(["DELETE"]);
    expect(subs[0]!.unsubscribed_at).toBe(iso(NOW - 2 * H));
    expect(h.notifySlack).not.toHaveBeenCalled();
  });
});
