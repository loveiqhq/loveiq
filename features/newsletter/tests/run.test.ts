import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The newsletter's job (server/run.ts) against an in-memory database that answers the PostgREST
 * filters the job writes, and a Resend that records what it was asked to send. Each run's
 * claims and steps feed the next, as on production.
 */

type Row = Record<string, unknown>;
const db: Record<string, Row[]> = {};
let nextId = 100;
const reads: string[] = [];
const switches = new Set<string>();
const suppressed = new Set<string>();
const plans = new Map<number, string>();
const initialUnlocks = new Set<number>();
/** An address Resend refuses, and with which status. */
const refuse = new Map<string, number>();

function field(row: Row, key: string): unknown {
  return key.split(".").reduce<unknown>((v, k) => (v as Row | null | undefined)?.[k], row);
}

function compare(a: unknown, b: string): number {
  if (typeof a === "number") return a - Number(b);
  const [da, dbb] = [Date.parse(String(a)), Date.parse(b)];
  if (!Number.isNaN(da) && !Number.isNaN(dbb)) return da - dbb;
  return String(a).localeCompare(b);
}

/** The filters the job uses: eq, lt(e), gt(e), in.(…), is.null, not.is.null, is.true. */
function matches(row: Row, key: string, raw: string): boolean {
  const v = field(row, key);
  if (raw === "is.null") return v === null || v === undefined;
  if (raw === "not.is.null") return v !== null && v !== undefined;
  if (raw === "is.true") return v === true;
  const m = /^(eq|lte|lt|gte|gt|in)\.(.*)$/.exec(raw);
  if (!m) throw new Error(`fake db: unknown filter ${key}=${raw}`);
  const [, op, val] = m;
  if (op === "in")
    return val!
      .replace(/^\(|\)$/g, "")
      .split(",")
      .includes(String(v));
  if (v === null || v === undefined) return false;
  if (op === "eq") return String(v) === val;
  const c = compare(v, val!);
  return op === "lte" ? c <= 0 : op === "lt" ? c < 0 : op === "gte" ? c >= 0 : c > 0;
}

/** A row as PostgREST returns it, with its person embedded (app_user!…(email,…)). */
const withPerson = (row: Row): Row =>
  "user_id" in row
    ? { ...row, app_user: db.app_user!.find((u) => u.id === row.user_id) ?? null }
    : row;

function select(table: string, params: URLSearchParams): Row[] {
  const reserved = new Set(["select", "order", "limit", "offset", "on_conflict", "or"]);
  const filters = [...params].filter(([k]) => !reserved.has(k));
  let rows = (db[table] ?? [])
    .map(withPerson)
    .filter((r) => filters.every(([k, v]) => matches(r, k, v)));
  const order = params.get("order");
  if (order) {
    const [col, dir] = order.split(".") as [string, string];
    rows = [...rows].sort((a, b) => compare(a[col], String(b[col])) * (dir === "desc" ? -1 : 1));
  }
  const offset = Number(params.get("offset") ?? "0");
  return rows.slice(offset, offset + Number(params.get("limit") ?? "1000"));
}

/** What a newly inserted row holds before the job sets anything (the migration's defaults). */
const DEFAULTS: Record<string, Row> = {
  newsletter_subscriber: {
    series_step: 0,
    series_sent_at: null,
    frequency: "all",
    topics: ["sexuality"],
    paused_until: null,
    unsubscribed_at: null,
  },
  email_journey_send: { status: "claimed", resend_id: null },
};
const UNIQUE: Record<string, string[]> = {
  newsletter_subscriber: ["user_id"],
  email_journey_send: ["email_key", "target"],
};

async function fakeFetch(path: string, opts: { method?: string; body?: string } = {}) {
  const url = new URL(`https://db.test${path}`);
  const table = url.pathname.replace("/rest/v1/", "");
  const method = opts.method ?? "GET";
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  if (method === "GET") {
    reads.push(path);
    return json(select(table, url.searchParams));
  }
  if (method === "POST") {
    const row = JSON.parse(opts.body!) as Row;
    const key = UNIQUE[table];
    if (!key) throw new Error(`fake db: POST ${table}`);
    const rows = (db[table] ??= []);
    // resolution=ignore-duplicates, return=representation: a taken key inserts nothing.
    if (rows.some((r) => key.every((k) => r[k] === row[k]))) return json([], 201);
    const inserted = { id: nextId++, ...DEFAULTS[table], ...row };
    rows.push(inserted);
    return json([inserted], 201);
  }
  const id = Number(url.searchParams.get("id")?.replace("eq.", ""));
  const rows = db[table] ?? [];
  if (method === "PATCH") {
    Object.assign(
      rows.find((r) => r.id === id)!,
      JSON.parse(opts.body!)
    );
    return new Response(null, { status: 204 });
  }
  if (method === "DELETE") {
    db[table] = rows.filter((r) => r.id !== id);
    return new Response(null, { status: 204 });
  }
  throw new Error(`fake db: ${method} ${path}`);
}

vi.mock("@features/admin/server/supabase", () => ({
  supabaseFetch: (path: string, opts?: { method?: string; body?: string }) => fakeFetch(path, opts),
}));
vi.mock("@shared/flags/system-flags", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@shared/flags/system-flags")>()),
  isFeatureEnabled: async (key: string) => switches.has(key),
}));
vi.mock("@shared/emails/suppression", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@shared/emails/suppression")>()),
  suppressionState: async (email: string) => (suppressed.has(email) ? "suppressed" : "clear"),
}));
vi.mock("@features/report/server/planAccess", () => ({
  getReportPlanByPersonalReportId: async (id: number) => plans.get(id) ?? null,
  hasInitialUnlockByPersonalReportId: async (id: number) => initialUnlocks.has(id),
}));
// The archetype's name only: the module around it loads every report chapter.
vi.mock("@features/report/server/chapterTease", async () => ({
  normalizeArchetypeName: (await import("@features/report/server/archetypeSlug"))
    .normalizeArchetypeName,
}));
vi.mock("@shared/observability/logger", () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

import { verifyUnsubscribeToken } from "@shared/emails/unsubscribe-token";
import { BACKLOG_PER_RUN, BACKLOG_PER_WEEK } from "../logic/catalog";
import { newsletterClickKind } from "../logic/links";
import { runNewsletter } from "../server/run";

interface Sent {
  from: string;
  to: string;
  replyTo: string;
  subject: string;
  html: string;
  text: string;
  tags: Array<{ name: string; value: string }>;
  headers: Record<string, string>;
}
const sent: Sent[] = [];
const send = vi.fn(async (p: Sent) => {
  const status = refuse.get(p.to);
  if (status) {
    return {
      data: null,
      error: {
        name: status === 429 ? "rate_limit_exceeded" : "validation_error",
        message: "no",
        statusCode: status,
      },
    };
  }
  sent.push(p);
  return { data: { id: `re_${sent.length}` }, error: null };
});
const resend = { emails: { send } } as never;

const SECRET = "a".repeat(64);
const SITE = "https://www.loveiq.org";
const MIN = 60_000;
const H = 60 * MIN;
const DAY = 24 * H;
const iso = (ms: number) => new Date(ms).toISOString();
/** Friday 4 Dec 2026, 14:00 in Berlin: the opt-ins and the welcomes. */
const FRI = Date.parse("2026-12-04T13:00:00.000Z");
/** Tuesday 8 Dec, 10:15 and 20:15 in Berlin: the morning and the evening arm's slots. */
const TUE = Date.parse("2026-12-08T09:15:00.000Z");
const TUE_PM = Date.parse("2026-12-08T19:15:00.000Z");

const run = (nowMs: number, outOfTime = () => false) => runNewsletter({ resend, nowMs, outOfTime });

/** Person n: their account and their finished survey, which said yes to 16015. */
function person(n: number, over: { optedInAt?: number; restricted?: boolean } = {}): void {
  db.app_user!.push({
    id: 500 + n,
    email: `reader${n}@example.com`,
    first_name: "Alex",
    processing_restricted_at: over.restricted ? iso(FRI - DAY) : null,
  });
  db.survey_submission!.push({
    id: 1000 + n,
    user_id: 500 + n,
    marketing_opt_in: true,
    marketing_opt_in_at: iso(over.optedInAt ?? FRI - H),
  });
}

/** Reader n: enrolled on Friday, welcomed, with their report (Spiritual Lover). */
function reader(n: number, over: Row = {}): void {
  person(n);
  const sub = 1000 + n;
  db.newsletter_subscriber!.push({
    id: n,
    user_id: 500 + n,
    survey_submission_id: sub,
    source: "optin",
    opted_in_at: iso(FRI - H),
    enrolled_at: iso(FRI),
    send_hour: 10,
    time_zone: "Europe/Berlin",
    series_step: 1,
    series_sent_at: iso(FRI + 5 * MIN),
    frequency: "all",
    topics: ["sexuality"],
    paused_until: null,
    unsubscribed_at: null,
    ...over,
  });
  db.report_access_token!.push({
    survey_submission_id: sub,
    token: `rpt_${n}`,
    revoked_at: null,
    expires_at: null,
    created_at: iso(FRI - H),
  });
  db.personal_report!.push({
    id: 700 + n,
    survey_submission_id: sub,
    initial_gate_cohort_at: null,
  });
  db.scoring_result!.push({
    survey_submission_id: sub,
    primary_archetype: "Spiritual Lover",
    v5_primary_archetype: "Spiritual Lover",
  });
}

const subscriber = (n: number) => db.newsletter_subscriber!.find((s) => s.id === n)!;
const stageOf = (s: Sent) => s.tags.find((t) => t.name === "stage")?.value;
const hrefs = (html: string) =>
  [...html.matchAll(/href="([^"]*)"/g)].map((m) => m[1]!.replace(/&amp;/g, "&"));

beforeEach(() => {
  for (const k of Object.keys(db)) delete db[k];
  for (const t of [
    "app_user",
    "survey_submission",
    "survey_submission_answer",
    "newsletter_subscriber",
    "report_access_token",
    "personal_report",
    "scoring_result",
    "email_journey_send",
  ]) {
    db[t] = [];
  }
  nextId = 100;
  reads.length = 0;
  sent.length = 0;
  send.mockClear();
  for (const s of [switches, suppressed, initialUnlocks]) s.clear();
  plans.clear();
  refuse.clear();
  process.env.NEXT_PUBLIC_SITE_URL = SITE;
  process.env.UNSUBSCRIBE_SECRET = SECRET;
  delete process.env.RESEND_FROM;
  delete process.env.RESEND_REPLY_TO;
  delete process.env.EMAIL_IMAGE_BASE_URL;
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("runNewsletter: the switches", () => {
  it("enrols nobody and sends nothing while every switch is off, or only email 1's is", async () => {
    person(1, { optedInAt: FRI });
    reader(2, { series_step: 0, series_sent_at: null });
    const off = await run(FRI + 10 * MIN);
    // A reader whose next email is switched off is not even read (it would crowd the read).
    expect(off).toMatchObject({ enrolled: { optin: 0, backlog: 0 }, sent: 0, failed: 0, held: 0 });
    // Every switch but email 1's: enrolling is what sends the welcome, so it waits for that one.
    for (const k of [
      "email_nl_2",
      "email_nl_3",
      "email_nl_4",
      "email_nl_5",
      "email_nl_6",
      "newsletter_backlog",
    ]) {
      switches.add(k);
    }
    const allButOne = await run(FRI + 25 * MIN);
    expect(allButOne).toMatchObject({ enrolled: { optin: 0, backlog: 0 }, sent: 0, held: 0 });
    expect(send).not.toHaveBeenCalled();
    expect(db.newsletter_subscriber!.map((s) => s.user_id)).toEqual([502]);
    expect(subscriber(2).series_step).toBe(0);
    expect(db.email_journey_send).toEqual([]);
    expect(reads.some((p) => p.startsWith("/rest/v1/survey_submission?"))).toBe(false);
  });
});

describe("runNewsletter: enrolling", () => {
  it("enrols a fresh opt-in once, by their newest survey, and welcomes them once", async () => {
    switches.add("email_nl_1");
    person(1, { optedInAt: FRI - H });
    // Their earlier survey said yes too: one person, one row.
    db.survey_submission!.push({
      id: 2001,
      user_id: 501,
      marketing_opt_in: true,
      marketing_opt_in_at: iso(FRI - 2 * H),
    });
    db.survey_submission_answer!.push({
      survey_submission_id: 1001,
      answer_text: null,
      survey_question: { frontend_qid: "15001" },
      answer_option: { option_text: "Germany" },
    });
    person(5, { optedInAt: FRI - 3 * H });
    vi.spyOn(Math, "random").mockReturnValueOnce(0.2).mockReturnValueOnce(0.8);
    const now = FRI + 10 * MIN;
    const first = await run(now);
    expect(first).toMatchObject({ enrolled: { optin: 2, backlog: 0 }, sent: 2 });
    expect(db.newsletter_subscriber).toEqual([
      expect.objectContaining({
        user_id: 501,
        survey_submission_id: 1001,
        source: "optin",
        opted_in_at: iso(FRI - H),
        enrolled_at: iso(now),
        send_hour: 10,
        time_zone: "Europe/Berlin",
        series_step: 1,
        series_sent_at: iso(now),
      }),
      // No country answer: the default zone. The timing test puts half at 20:00.
      expect.objectContaining({ user_id: 505, send_hour: 20, time_zone: "America/Chicago" }),
    ]);
    await run(now + 15 * MIN);
    await run(now + DAY);
    expect(db.newsletter_subscriber).toHaveLength(2);
    expect(sent.map((s) => [s.to, stageOf(s)])).toEqual([
      ["reader1@example.com", "nl_loveiq_1"],
      ["reader5@example.com", "nl_loveiq_1"],
    ]);
  });

  it("never enrols a suppressed address, a frozen account (GDPR Art. 18) or an opt-in older than 3 days", async () => {
    switches.add("email_nl_1");
    person(2);
    suppressed.add("reader2@example.com");
    person(3, { restricted: true });
    person(4, { optedInAt: FRI - 4 * DAY });
    const r = await run(FRI + 10 * MIN);
    expect(r.enrolled).toEqual({ optin: 0, backlog: 0 });
    expect(db.newsletter_subscriber).toEqual([]);
    expect(send).not.toHaveBeenCalled();
  });

  it("enrols the earlier opt-ins newest first, at most BACKLOG_PER_RUN a run", async () => {
    switches.add("email_nl_1").add("newsletter_backlog");
    const people = BACKLOG_PER_RUN + 15;
    // Stored oldest first; person `people` opted in last, four days ago.
    for (let n = 1; n <= people; n++) person(n, { optedInAt: FRI - 4 * DAY - (people - n) * H });
    const first = await run(FRI);
    expect(first.enrolled).toEqual({ optin: 0, backlog: BACKLOG_PER_RUN });
    const newest = Array.from({ length: BACKLOG_PER_RUN }, (_, i) => 500 + people - i);
    expect(db.newsletter_subscriber!.map((s) => s.user_id)).toEqual(newest);
    expect(db.newsletter_subscriber!.every((s) => s.source === "backlog")).toBe(true);
    const second = await run(FRI + 15 * MIN);
    expect(second.enrolled.backlog).toBe(15);
    expect(new Set(db.newsletter_subscriber!.map((s) => s.user_id)).size).toBe(people);
    // Each got the welcome once.
    expect(sent).toHaveLength(people);
  });

  it("enrols at most BACKLOG_PER_WEEK from the backlog in any 7 days", async () => {
    switches.add("email_nl_1").add("newsletter_backlog");
    const enrolledLately = (count: number, at: number, from: number) => {
      for (let i = 0; i < count; i++) {
        db.newsletter_subscriber!.push({
          id: from + i,
          user_id: from + i,
          survey_submission_id: from + i,
          source: "backlog",
          enrolled_at: iso(at),
          series_step: 6,
          unsubscribed_at: null,
        });
      }
    };
    enrolledLately(BACKLOG_PER_WEEK - 15, FRI - 2 * DAY, 10_000);
    // Enrolled 8 days ago: outside the week.
    enrolledLately(50, FRI - 8 * DAY, 20_000);
    for (let n = 1; n <= 100; n++) person(n, { optedInAt: FRI - 4 * DAY - (100 - n) * H });
    expect((await run(FRI)).enrolled.backlog).toBe(15);
    expect(
      db.newsletter_subscriber!.filter((s) => s.user_id < 10_000).map((s) => s.user_id)
    ).toEqual(Array.from({ length: 15 }, (_, i) => 600 - i));
    expect((await run(FRI + 15 * MIN)).enrolled.backlog).toBe(0);
    // Once the earlier batch is a week old, the next one goes.
    expect((await run(FRI + 5 * DAY + MIN)).enrolled.backlog).toBe(BACKLOG_PER_RUN);
  });
});

describe("runNewsletter: sending", () => {
  it("sends the welcome from Marcus with the newsletter's list headers, tags and signed links", async () => {
    switches.add("email_nl_1");
    person(1, { optedInAt: FRI });
    await run(FRI + 10 * MIN);
    expect(sent).toHaveLength(1);
    const s = sent[0]!;
    expect(s).toMatchObject({
      from: "Marcus at LoveIQ <hello@loveiq.org>",
      to: "reader1@example.com",
      replyTo: "hello@loveiq.org",
      subject: "Welcome to LoveIQ. The science of better sex, in your inbox.",
    });
    // The welcome is no arm of the timing test: it goes at once.
    expect(s.tags).toEqual([
      { name: "template", value: "nl_loveiq_1" },
      { name: "stage", value: "nl_loveiq_1" },
      { name: "sub", value: "1001" },
    ]);
    expect(s.headers).toEqual({
      "X-LoveIQ-Stage": "nl_loveiq_1",
      "List-ID": "LoveIQ Newsletter <newsletter.send.loveiq.org>",
      Precedence: "bulk",
      "List-Unsubscribe": expect.stringMatching(
        /^<https:\/\/www\.loveiq\.org\/api\/unsubscribe\?token=[^&>]+&src=nl_loveiq_1>$/
      ),
      "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
    });
    // The one-click link and both footer links name this reader and this email.
    const oneClick = new URL(s.headers["List-Unsubscribe"]!.slice(1, -1)).searchParams.get(
      "token"
    )!;
    // Through the open route, which keeps the token out of the preferences page's address.
    const footer = hrefs(s.html).filter((h) =>
      h.startsWith(`${SITE}/api/email-preferences/open?t=`)
    );
    expect(footer.map((h) => new URL(h).searchParams.get("from"))).toEqual(["topics", null]);
    expect(hrefs(s.html).filter((h) => h.includes("/email-preferences?"))).toEqual([]);
    for (const token of [oneClick, ...footer.map((h) => new URL(h).searchParams.get("t")!)]) {
      expect(verifyUnsubscribeToken(token, SECRET)).toMatchObject({
        email: "reader1@example.com",
        campaign: "nl_loveiq_1",
      });
    }
    // Claimed before it went, settled with Resend's id after.
    expect(db.email_journey_send).toEqual([
      expect.objectContaining({
        email_key: "nl_loveiq_1",
        target: "sub:1001",
        survey_submission_id: 1001,
        status: "sent",
        resend_id: "re_1",
      }),
    ]);
  });

  it("sends email 2 on Tuesday at the reader's hour in their zone, tagged with the arm", async () => {
    switches.add("email_nl_2");
    reader(1);
    reader(2, { send_hour: 20 });
    await run(TUE - H);
    expect(sent).toEqual([]);
    expect((await run(TUE)).sent).toBe(1);
    expect((await run(TUE_PM)).sent).toBe(1);
    await run(TUE_PM + 15 * MIN);
    expect(sent.map((s) => [s.to, s.tags])).toEqual([
      [
        "reader1@example.com",
        [
          { name: "template", value: "nl_loveiq_2" },
          { name: "stage", value: "nl_loveiq_2" },
          { name: "sub", value: "1001" },
          { name: "arm", value: "am" },
        ],
      ],
      [
        "reader2@example.com",
        [
          { name: "template", value: "nl_loveiq_2" },
          { name: "stage", value: "nl_loveiq_2" },
          { name: "sub", value: "1002" },
          { name: "arm", value: "pm" },
        ],
      ],
    ]);
    expect([subscriber(1).series_step, subscriber(2).series_step]).toEqual([2, 2]);
    expect(subscriber(1).series_sent_at).toBe(iso(TUE));
  });

  it("tags every link back to the site for its email, the main button as main and a book as another link", async () => {
    switches.add("email_nl_3");
    reader(1, { series_step: 2, series_sent_at: "2026-12-01T09:00:00.000Z" });
    await run(TUE);
    const html = sent[0]!.html;
    const button = /<a class="btn" href="([^"]+)"/.exec(html)![1]!.replace(/&amp;/g, "&");
    expect(button).toBe(
      `${SITE}/report/rpt_1?from=email&chapter=typical_arousal_accelerators_turn_ons_of_the_core_archetype&utm_source=email&utm_medium=newsletter&utm_campaign=nl_loveiq_3&utm_content=main`
    );
    const kinds = new Map(hrefs(html).map((h) => [h, newsletterClickKind(h)]));
    expect([...kinds.values()].filter((k) => k === null)).toEqual([]);
    expect([...kinds].filter(([, k]) => k === "main").map(([h]) => h)).toEqual([button]);
    const book = [...kinds].find(([h]) => h.startsWith("https://www.amazon.com/"))!;
    expect(book[1]).toBe("other");
    expect(new URL(book[0]).searchParams.get("utm_campaign")).toBe("nl_loveiq_3");
    for (const [h, kind] of kinds) {
      if (kind !== "admin") expect(new URL(h).searchParams.get("utm_medium"), h).toBe("newsletter");
    }
  });

  it("names the archetype only to a reader who already sees it, and prices the full report only for one who can still buy it", async () => {
    switches.add("email_nl_3");
    const due = { series_step: 2, series_sent_at: "2026-12-01T09:00:00.000Z" };
    reader(1, due); // no gate: sees their archetype
    reader(2, due); // gated, nothing bought: "your archetype"
    reader(3, due); // gated, opened it for EUR 1.99
    reader(4, due); // owns the full report
    for (const n of [2, 3, 4]) {
      db.personal_report!.find((r) => r.id === 700 + n)!.initial_gate_cohort_at = iso(FRI - DAY);
    }
    initialUnlocks.add(703);
    plans.set(704, "full_report");
    await run(TUE);
    const html = (n: number) => sent.find((s) => s.to === `reader${n}@example.com`)!.html;
    expect(html(1)).toContain("Spiritual Lover");
    expect(html(2)).not.toContain("Spiritual Lover");
    expect(html(2)).toContain("for your archetype");
    expect(html(3)).toContain("Spiritual Lover");
    expect(html(4)).toContain("Spiritual Lover");
    for (const n of [1, 2, 3]) expect(html(n)).toContain("14-day money-back guarantee");
    expect(html(4)).not.toContain("money-back");
  });

  it("sends email 4 to the guide's landing page, dated by the day the reader said yes in the test, in their zone (Mark, 7 Dec)", async () => {
    switches.add("email_nl_4");
    // 23:30 UTC on 3 November is already 4 November in Berlin.
    reader(1, {
      series_step: 3,
      series_sent_at: "2026-12-01T09:00:00.000Z",
      opted_in_at: "2026-11-03T23:30:00.000Z",
    });
    await run(TUE);
    const html = sent[0]!.html;
    const button = new URL(/<a class="btn" href="([^"]+)"/.exec(html)![1]!.replace(/&amp;/g, "&"));
    expect(`${button.origin}${button.pathname}`).toBe(`${SITE}/guides/body-confidence`);
    expect(button.searchParams.get("utm_campaign")).toBe("nl_loveiq_4");
    expect(button.searchParams.get("utm_content")).toBe("main");
    expect(html).toContain("On 4 November you took the LoveIQ test");
    expect(subscriber(1).series_step).toBe(4);
  });
});

describe("runNewsletter: holding and moving on", () => {
  it("holds a reader at an email whose switch is off or that has nowhere to send them, and skips nothing", async () => {
    switches.add("email_nl_2").add("email_nl_6");
    // Due for email 3, whose switch is off.
    reader(1, { series_step: 2, series_sent_at: "2026-12-01T09:00:00.000Z" });
    // Due for email 6: on, but the State of Desire report has no page yet.
    reader(2, { series_step: 5, series_sent_at: "2026-12-01T09:00:00.000Z" });
    // Due for email 2, but their report link was revoked.
    reader(3);
    db.report_access_token!.find((t) => t.token === "rpt_3")!.revoked_at = iso(FRI);
    for (const at of [TUE, TUE + 7 * DAY]) {
      const r = await run(at);
      // Reader 1 waits unread (email 3 is off); 2 and 3 are read and held.
      expect(r).toMatchObject({ sent: 0, failed: 0, held: 2 });
    }
    expect(send).not.toHaveBeenCalled();
    expect(db.email_journey_send).toEqual([]);
    expect([1, 2, 3].map((n) => subscriber(n).series_step)).toEqual([2, 5, 1]);
  });

  it("moves on from an address Resend refused, and tries a rate-limited one again next run", async () => {
    switches.add("email_nl_2");
    reader(1);
    refuse.set("reader1@example.com", 422);
    reader(2);
    refuse.set("reader2@example.com", 429);
    expect(await run(TUE)).toMatchObject({ sent: 0, failed: 1 });
    expect(subscriber(1).series_step).toBe(2);
    expect(db.email_journey_send).toEqual([
      expect.objectContaining({ target: "sub:1001", status: "failed" }),
    ]);
    expect(subscriber(2).series_step).toBe(1);
    refuse.delete("reader2@example.com");
    expect(await run(TUE + 15 * MIN)).toMatchObject({ sent: 1, failed: 0 });
    expect(sent.map((s) => s.to)).toEqual(["reader2@example.com"]);
    expect(send.mock.calls.filter(([p]) => p.to === "reader1@example.com")).toHaveLength(1);
    expect(subscriber(2).series_step).toBe(2);
  });

  it("moves on without a second send when an earlier run sent the email but never recorded it", async () => {
    switches.add("email_nl_2");
    reader(1);
    db.email_journey_send!.push({
      id: 99,
      email_key: "nl_loveiq_2",
      target: "sub:1001",
      status: "sent",
    });
    await run(TUE);
    expect(send).not.toHaveBeenCalled();
    expect(subscriber(1).series_step).toBe(2);
  });

  it("moves on from a claim an earlier run left unsent, and never sends it twice", async () => {
    switches.add("email_nl_2");
    for (const [n, status] of [
      [1, "claimed"],
      [2, "failed"],
    ] as const) {
      reader(n);
      db.email_journey_send!.push({
        id: 90 + n,
        email_key: "nl_loveiq_2",
        target: `sub:${1000 + n}`,
        status,
      });
    }
    await run(TUE);
    expect(send).not.toHaveBeenCalled();
    expect([1, 2].map((n) => subscriber(n).series_step)).toEqual([2, 2]);
  });

  it("follows each person's latest answer to the opt-in question: a later no stops them, a survey without an answer changes nothing", async () => {
    switches.add("email_nl_1").add("email_nl_2");
    person(1, { optedInAt: FRI - H });
    reader(2);
    const answer = (id: number, user: number, yes: boolean | null) =>
      db.survey_submission!.push({
        id,
        user_id: user,
        marketing_opt_in: yes,
        marketing_opt_in_at: yes ? iso(FRI) : null,
      });
    answer(3001, 501, false);
    answer(3002, 502, false);
    answer(4002, 502, null);
    expect(await run(FRI + 10 * MIN)).toMatchObject({
      enrolled: { optin: 0, backlog: 0 },
      sent: 0,
    });
    expect(await run(TUE)).toMatchObject({ sent: 0 });
    expect(subscriber(2).series_step).toBe(1);
    // Said yes again: the series goes on.
    answer(5002, 502, true);
    expect(await run(TUE + 15 * MIN)).toMatchObject({ sent: 1 });
    expect(sent.map((s) => s.to)).toEqual(["reader2@example.com"]);
    expect(db.newsletter_subscriber!.map((s) => s.user_id)).toEqual([502]);
  });

  it("gives up a welcome its three days missed instead of sending it late", async () => {
    switches.add("email_nl_1");
    reader(1, { series_step: 0, series_sent_at: null, enrolled_at: iso(FRI - 4 * DAY) });
    await run(FRI);
    expect(send).not.toHaveBeenCalled();
    expect(subscriber(1)).toMatchObject({ series_step: 1, series_sent_at: iso(FRI) });
  });

  it("sends nothing to a paused, unsubscribed, suppressed or frozen reader, or one who dropped the topic", async () => {
    switches.add("email_nl_2");
    reader(1, { paused_until: iso(TUE + 20 * DAY) });
    reader(2, { unsubscribed_at: iso(FRI + DAY) });
    reader(3); // unsubscribed by one click from the mail app, or bounced
    suppressed.add("reader3@example.com");
    reader(4);
    db.app_user!.find((u) => u.id === 504)!.processing_restricted_at = iso(FRI + DAY);
    reader(5, { topics: ["anxiety", "guides"] });
    reader(6);
    await run(TUE);
    expect(sent.map((s) => s.to)).toEqual(["reader6@example.com"]);
    expect([1, 2, 3, 4, 5, 6].map((n) => subscriber(n).series_step)).toEqual([1, 1, 1, 1, 1, 2]);
    // The pause ends on Monday 28 Dec: email 2 goes on the first Tuesday slot after it.
    await run(Date.parse("2026-12-22T09:15:00.000Z"));
    await run(Date.parse("2026-12-29T09:15:00.000Z"));
    expect(sent.map((s) => s.to)).toEqual(["reader6@example.com", "reader1@example.com"]);
    expect(subscriber(1).series_step).toBe(2);
  });
});

describe("runNewsletter: more readers than one read holds", () => {
  const NOT_DUE = "2026-12-07T09:00:00.000Z"; // Monday: email 2 waits for the Tuesday after next.

  it("welcomes a new reader behind more waiting readers than one read holds", async () => {
    switches.add("email_nl_1").add("email_nl_2");
    for (let n = 1; n <= 600; n++) reader(n);
    for (const s of db.survey_submission!) s.marketing_opt_in_at = iso(FRI - 10 * DAY);
    nextId = 10_000;
    person(601, { optedInAt: FRI - H });
    expect(await run(FRI + 10 * MIN)).toMatchObject({
      enrolled: { optin: 1, backlog: 0 },
      sent: 1,
    });
    expect(sent.map((s) => [s.to, stageOf(s)])).toEqual([["reader601@example.com", "nl_loveiq_1"]]);
  });

  it("sends a due email behind more readers than one read holds who wait at a switched-off one", async () => {
    switches.add("email_nl_2");
    for (let n = 1; n <= 600; n++) {
      reader(n, { series_step: 2, series_sent_at: "2026-12-01T09:00:00.000Z" });
    }
    reader(601);
    expect(await run(TUE)).toMatchObject({ sent: 1, held: 0 });
    expect(sent.map((s) => [s.to, stageOf(s)])).toEqual([["reader601@example.com", "nl_loveiq_2"]]);
  });

  it("reads on past the first page to a due reader", async () => {
    switches.add("email_nl_2");
    for (let n = 1; n <= 600; n++) reader(n, n === 550 ? {} : { series_sent_at: NOT_DUE });
    expect(await run(TUE)).toMatchObject({ sent: 1 });
    expect(sent.map((s) => s.to)).toEqual(["reader550@example.com"]);
  });
});
