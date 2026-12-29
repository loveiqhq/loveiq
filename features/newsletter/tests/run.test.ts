import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The newsletter's job (server/run.ts) against an in-memory database that answers the PostgREST
 * filters the job writes, and a Resend that records what it was asked to send. Each run's
 * claims and steps feed the next, as on production.
 */

type Row = Record<string, unknown>;
const db: Record<string, Row[]> = {};
let nextId = 100;
/** The run's own time, which the fake database stamps on a claim. */
let now = 0;
const reads: string[] = [];
const switches = new Set<string>();
const suppressed = new Set<string>();
const plans = new Map<number, string>();
const initialUnlocks = new Set<number>();
/** An address Resend refuses, and with which status. */
const refuse = new Map<string, number>();
/** Reads the database can't answer just now (a table, or a filter in the read): 503. */
const broken = new Set<string>();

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
    if ([...broken].some((b) => b === table || path.includes(b))) {
      return json({ message: "unavailable" }, 503);
    }
    return json(select(table, url.searchParams));
  }
  if (method === "POST") {
    const row = JSON.parse(opts.body!) as Row;
    const key = UNIQUE[table];
    if (!key) throw new Error(`fake db: POST ${table}`);
    if ([...broken].some((b) => opts.body!.includes(b)))
      return json({ message: "unavailable" }, 503);
    const rows = (db[table] ??= []);
    // resolution=ignore-duplicates, return=representation: a taken key inserts nothing.
    if (rows.some((r) => key.every((k) => r[k] === row[k]))) return json([], 201);
    const inserted = {
      id: nextId++,
      claimed_at: new Date(now).toISOString(),
      ...DEFAULTS[table],
      ...row,
    };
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
import { ONE_OFF_PER_RUN } from "../server/one-off";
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

const run = (nowMs: number, outOfTime = () => false) => {
  now = nowMs;
  return runNewsletter({ resend, nowMs, outOfTime });
};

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
    "guide_purchase",
  ]) {
    db[t] = [];
  }
  nextId = 100;
  reads.length = 0;
  sent.length = 0;
  send.mockClear();
  for (const s of [switches, suppressed, initialUnlocks, broken]) s.clear();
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
      "email_nl_7",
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
    // Enrolling never read the opt-ins (email 4's one-off reads them for itself).
    expect(reads.filter((p) => /marketing_opt_in_at=(gt|lte)\./.test(p))).toEqual([]);
  });
});

describe("runNewsletter: enrolling", () => {
  it("times a reader by the zone their browser sent, over their country answer (19 Dec 2026)", async () => {
    switches.add("email_nl_1");
    person(1, { optedInAt: FRI - H });
    db.survey_submission!.find((s) => s.id === 1001)!.time_zone = "America/Denver";
    db.survey_submission_answer!.push({
      survey_submission_id: 1001,
      answer_text: null,
      survey_question: { frontend_qid: "15001" },
      answer_option: { option_text: "Germany" },
    });
    await run(FRI + 10 * MIN);
    expect(db.newsletter_subscriber).toEqual([
      expect.objectContaining({ user_id: 501, time_zone: "America/Denver" }),
    ]);
  });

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

  // Mark, 8 Dec 2026: email 4 goes once, apart from the series (server/one-off.ts).
  it("never sends email 4 in the series: after email 3 comes email 5", async () => {
    switches.add("email_nl_4");
    const due = { series_step: 3, series_sent_at: "2026-12-01T09:00:00.000Z" };
    reader(1, due);
    // Got email 4 in the series before 8 Dec.
    reader(2, { ...due, series_step: 4 });
    expect(await run(TUE)).toMatchObject({ sent: 0, failed: 0, held: 0 });
    expect(send).not.toHaveBeenCalled();
    switches.add("email_nl_5");
    expect(await run(TUE + 15 * MIN)).toMatchObject({ sent: 2 });
    expect(sent.map((s) => [s.to, stageOf(s)])).toEqual([
      ["reader1@example.com", "nl_loveiq_5"],
      ["reader2@example.com", "nl_loveiq_5"],
    ]);
    expect([1, 2].map((n) => subscriber(n).series_step)).toEqual([5, 5]);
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

/** The series' reader, for email 4's block to place in its own zone. */
const seriesReader = reader;

describe("runNewsletter: email 4, sent once (Mark, 8 Dec 2026)", () => {
  /**
   * Thursday 10 Dec 2026, 10:00 in Chicago, the zone of anyone whose test gave none: the send hour
   * of who took the test in the morning (person() says yes at 06:00 there). Readers here live in
   * Chicago too, at the series' 10:00.
   */
  const THU = Date.parse("2026-12-10T16:00:00.000Z");
  const reader = (n: number, over: Row = {}) =>
    seriesReader(n, { time_zone: "America/Chicago", ...over });
  const BODY = "Feeling more confident in my own body";
  const SUBJECT = "You said you want more body confidence. So we built you a guide.";
  /**
   * Person n's picks at 16001, in their first survey unless another is named, kept as production
   * keeps a multiple choice answer (submit_survey): one answer row with no option of its own, and
   * each pick in survey_submission_answer_options.
   */
  const picked = (n: number, options: string[] = [BODY], submission = 1000 + n) =>
    db.survey_submission_answer!.push({
      survey_submission_id: submission,
      answer_text: null,
      survey_question: { frontend_qid: "16001" },
      answer_option: null,
      survey_submission_answer_options: options.map((o) => ({ answer_option: { option_text: o } })),
    });
  const bought = (n: number, status: string, guide = "body_confidence") =>
    db.guide_purchase!.push({
      id: 300 + n,
      guide,
      status,
      customer_email: `Reader${n}@Example.com`,
    });

  it("sends it once to each person whose newest test picked body confidence, from Marcus, to the guide's landing page", async () => {
    switches.add("email_nl_4");
    person(1); // said yes to our emails in the test, never joined the newsletter
    picked(1);
    reader(2); // a newsletter reader, at email 1
    picked(2, ["More pleasure or easier orgasms", BODY]);
    person(3); // no answer at 16001
    person(4);
    picked(4, ["More pleasure or easier orgasms"]);
    const first = await run(THU);
    expect(first.oneOff).toEqual({ sent: 2, failed: 0, error: false });
    // The series' own counts stay the series'.
    expect(first).toMatchObject({ sent: 0, failed: 0, held: 0 });
    await run(THU + 15 * MIN);
    await run(THU + DAY);
    expect(sent.map((s) => [s.to, s.subject])).toEqual([
      ["reader2@example.com", SUBJECT],
      ["reader1@example.com", SUBJECT],
    ]);
    const s = sent[1]!;
    expect(s.from).toBe("Marcus at LoveIQ <hello@loveiq.org>");
    // No arm: the timing test is the series'.
    expect(s.tags).toEqual([
      { name: "template", value: "nl_loveiq_4" },
      { name: "stage", value: "nl_loveiq_4" },
      { name: "sub", value: "1001" },
    ]);
    expect(s.headers["List-ID"]).toBe("LoveIQ Newsletter <newsletter.send.loveiq.org>");
    const button = /<a class="btn" href="([^"]+)"/.exec(s.html)![1]!.replace(/&amp;/g, "&");
    expect(button).toBe(
      `${SITE}/guides/body-confidence?utm_source=email&utm_medium=newsletter&utm_campaign=nl_loveiq_4&utm_content=main`
    );
    expect(db.email_journey_send).toEqual([
      expect.objectContaining({ email_key: "nl_loveiq_4", target: "sub:1002", status: "sent" }),
      expect.objectContaining({ email_key: "nl_loveiq_4", target: "sub:1001", status: "sent" }),
    ]);
    // No step of the series: the reader's series goes on from where it was.
    expect(subscriber(2)).toMatchObject({ series_step: 1, series_sent_at: iso(FRI + 5 * MIN) });
    expect(db.newsletter_subscriber).toHaveLength(1);
  });

  /** Person n's country and ZIP or postal code (15001, 15002), as the survey keeps them. */
  const livesIn = (n: number, country: string, postal?: string) => {
    db.survey_submission_answer!.push({
      survey_submission_id: 1000 + n,
      answer_text: null,
      survey_question: { frontend_qid: "15001" },
      answer_option: { option_text: country },
    });
    if (postal)
      db.survey_submission_answer!.push({
        survey_submission_id: 1000 + n,
        answer_text: postal,
        survey_question: { frontend_qid: "15002" },
        answer_option: null,
      });
  };

  it("goes at each person's own hour where they live: 10:00 after a morning test, 20:00 after an evening one, each US zone in turn", async () => {
    switches.add("email_nl_4");
    const at = (iso: string) => Date.parse(iso);
    person(1, { optedInAt: at("2026-12-04T12:00:00Z") }); // 07:00 in New York
    livesIn(1, "United States", "10001");
    picked(1);
    person(2, { optedInAt: at("2026-12-04T12:00:00Z") }); // 04:00 in Los Angeles: still a morning
    livesIn(2, "United States", "90012");
    picked(2);
    person(3, { optedInAt: at("2026-12-04T03:00:00Z") }); // 21:00 in Chicago, the zone without a country
    picked(3);
    person(4, { optedInAt: at("2026-12-04T12:00:00Z") }); // 13:00 in Berlin
    livesIn(4, "Germany");
    picked(4);
    const to = () => sent.map((s) => s.to.replace("@example.com", ""));
    // Monday 14 Dec 2026, 08:45 UTC: before anyone's hour.
    expect((await run(at("2026-12-14T08:45:00Z"))).oneOff).toEqual({
      sent: 0,
      failed: 0,
      error: false,
      waiting: 4,
    });
    await run(at("2026-12-14T09:00:00Z")); // 10:00 in Berlin
    expect(to()).toEqual(["reader4"]);
    await run(at("2026-12-14T14:45:00Z")); // 09:45 in New York: not yet
    await run(at("2026-12-14T15:00:00Z")); // 10:00 in New York
    expect(to()).toEqual(["reader4", "reader1"]);
    await run(at("2026-12-14T16:00:00Z")); // 10:00 in Chicago, but person 3 took the test at night
    await run(at("2026-12-14T18:00:00Z")); // 10:00 in Los Angeles
    expect(to()).toEqual(["reader4", "reader1", "reader2"]);
    await run(at("2026-12-15T02:00:00Z")); // 20:00 in Chicago
    expect(to()).toEqual(["reader4", "reader1", "reader2", "reader3"]);
    expect((await run(at("2026-12-15T09:00:00Z"))).oneOff).toEqual({
      sent: 0,
      failed: 0,
      error: false,
    });
  });

  it("finds the pick however the survey kept it: an older single answer, or a label the option list didn't match", async () => {
    switches.add("email_nl_4");
    const answer = (n: number, row: Record<string, unknown>) =>
      db.survey_submission_answer!.push({
        survey_submission_id: 1000 + n,
        answer_text: null,
        survey_question: { frontend_qid: "16001" },
        answer_option: null,
        survey_submission_answer_options: [],
        ...row,
      });
    person(1);
    answer(1, { answer_option: { option_text: BODY } });
    person(2);
    answer(2, {
      answer_text: `Something I wrote | ${BODY}`,
      survey_submission_answer_options: [{ answer_option: { option_text: "Something else" } }],
    });
    // Their own words, not the option.
    person(3);
    answer(3, { answer_text: "I want to feel more confident in my own body" });
    await run(THU);
    expect(sent.map((s) => s.to)).toEqual(["reader2@example.com", "reader1@example.com"]);
  });

  it("dates the test in the reader's own zone, and offers the topics page only to a newsletter reader", async () => {
    switches.add("email_nl_4");
    // 00:30 on 4 November in Berlin; still 3 November in Chicago, the zone without a country.
    const lateNight = Date.parse("2026-11-03T23:30:00.000Z");
    person(1, { optedInAt: lateNight });
    picked(1);
    db.survey_submission_answer!.push({
      survey_submission_id: 1001,
      answer_text: null,
      survey_question: { frontend_qid: "15001" },
      answer_option: { option_text: "Germany" },
    });
    person(2, { optedInAt: lateNight });
    picked(2);
    reader(3);
    picked(3);
    await run(THU); // reader 3: 10:00 in Chicago
    await run(THU + 3 * H); // person 1 said yes at 00:30 in Berlin: 20:00 there
    await run(THU + 10 * H); // person 2 at 17:30 in Chicago: 20:00 there
    const to = (n: number) => sent.find((s) => s.to === `reader${n}@example.com`)!;
    expect(to(1).html).toContain("On 4 November you took the LoveIQ test");
    expect(to(1).text).toContain("On 4 November you took the LoveIQ test");
    expect(to(2).html).toContain("On 3 November you took the LoveIQ test");
    // Not a newsletter reader: the footer's one link is the plain unsubscribe, signed for them.
    for (const n of [1, 2]) {
      const s = to(n);
      const oneClick = s.headers["List-Unsubscribe"]!.slice(1, -1);
      expect(oneClick).toMatch(
        /^https:\/\/www\.loveiq\.org\/api\/unsubscribe\?token=[^&]+&src=nl_loveiq_4$/
      );
      expect(
        hrefs(s.html).filter(
          (h) => h.includes("/api/unsubscribe") || h.includes("/email-preferences")
        )
      ).toEqual([oneClick]);
      expect(s.text).toContain(`\nUnsubscribe: ${oneClick}`);
      for (const part of [s.html, s.text]) expect(part).not.toContain("Choose your topics");
    }
    // A reader keeps both of the newsletter's links.
    const footer = hrefs(to(3).html).filter((h) =>
      h.startsWith(`${SITE}/api/email-preferences/open?t=`)
    );
    expect(footer.map((h) => new URL(h).searchParams.get("from"))).toEqual(["topics", null]);
    expect(to(3).text).toContain("\nChoose your topics: ");
  });

  it("leaves out a later no, a suppressed or frozen address, a reader who left, paused, dropped the topic or chose one email a week, and anyone who bought the guide", async () => {
    switches.add("email_nl_4");
    person(1);
    // Their later survey said no to our emails.
    db.survey_submission!.push({
      id: 3001,
      user_id: 501,
      marketing_opt_in: false,
      marketing_opt_in_at: null,
    });
    person(2);
    suppressed.add("reader2@example.com");
    person(3, { restricted: true });
    reader(4, { unsubscribed_at: iso(FRI + DAY) });
    reader(5, { paused_until: iso(THU + 20 * DAY) });
    reader(6, { topics: ["anxiety", "guides"] });
    reader(7, { frequency: "weekly" });
    person(8);
    bought(8, "paid");
    person(9);
    bought(9, "refunded");
    // Opened the checkout and left, or let it run out: not bought.
    person(10);
    bought(10, "pending");
    person(11);
    bought(11, "expired");
    reader(12, { paused_until: iso(THU - DAY) }); // a pause that has ended
    for (let n = 1; n <= 12; n++) picked(n);
    const r = await run(THU);
    expect(sent.map((s) => s.to)).toEqual([
      "reader12@example.com",
      "reader11@example.com",
      "reader10@example.com",
    ]);
    expect(r.oneOff).toEqual({ sent: 3, failed: 0, error: false });
  });

  it("goes once per person: never on an older survey's answer, and not again after a retake or after the series sent it", async () => {
    switches.add("email_nl_4");
    // Picked it in an earlier survey, not in their newest.
    person(1);
    picked(1);
    db.survey_submission!.push({
      id: 2001,
      user_id: 501,
      marketing_opt_in: true,
      marketing_opt_in_at: iso(FRI),
    });
    person(2);
    picked(2);
    // Got email 4 in the series before 8 Dec.
    reader(3, { series_step: 4 });
    picked(3);
    db.email_journey_send!.push({
      id: 90,
      email_key: "nl_loveiq_4",
      target: "sub:1003",
      survey_submission_id: 1003,
      status: "sent",
    });
    await run(THU);
    expect(sent.map((s) => s.to)).toEqual(["reader2@example.com"]);
    // Person 2 takes the test again and picks it again.
    db.survey_submission!.push({
      id: 2002,
      user_id: 502,
      marketing_opt_in: true,
      marketing_opt_in_at: iso(THU),
    });
    picked(2, [BODY], 2002);
    await run(THU + 15 * MIN);
    expect(sent.map((s) => s.to)).toEqual(["reader2@example.com"]);
  });

  it("sends at most ONE_OFF_PER_RUN a run and the rest in the runs after, and stops at the run's budget", async () => {
    switches.add("email_nl_4");
    const people = ONE_OFF_PER_RUN + 5;
    for (let n = 1; n <= people; n++) {
      person(n);
      picked(n);
    }
    expect((await run(THU)).oneOff.sent).toBe(ONE_OFF_PER_RUN);
    // Out of time before it starts: it doesn't even read who it fits.
    reads.length = 0;
    expect(await run(THU + 5 * MIN, () => true)).toMatchObject({
      oneOff: { sent: 0, failed: 0 },
      stoppedEarly: true,
    });
    expect(reads.filter((p) => p.includes("marketing_opt_in_at=not.is.null"))).toEqual([]);
    const late = await run(THU + 15 * MIN, () => sent.length >= ONE_OFF_PER_RUN + 2);
    expect(late).toMatchObject({ oneOff: { sent: 2, failed: 0 }, stoppedEarly: true });
    expect((await run(THU + 30 * MIN)).oneOff.sent).toBe(3);
    expect((await run(THU + 45 * MIN)).oneOff.sent).toBe(0);
    expect(sent).toHaveLength(people);
    expect(new Set(sent.map((s) => s.to)).size).toBe(people);
  });

  it("goes on past a person whose send hits an error, counts them failed and tries them again next run", async () => {
    switches.add("email_nl_4");
    for (let n = 1; n <= 3; n++) {
      person(n);
      picked(n);
    }
    // Person 2's send can't be claimed just now.
    broken.add('"target":"sub:1002"');
    expect((await run(THU)).oneOff).toEqual({ sent: 2, failed: 1, error: false });
    expect(sent.map((s) => s.to)).toEqual(["reader3@example.com", "reader1@example.com"]);
    broken.clear();
    expect((await run(THU + 15 * MIN)).oneOff).toEqual({ sent: 1, failed: 0, error: false });
    expect(sent.map((s) => s.to)).toEqual([
      "reader3@example.com",
      "reader1@example.com",
      "reader2@example.com",
    ]);
  });

  it("waits a day after a newsletter email, so a new reader's welcome and email 4 never arrive together", async () => {
    switches.add("email_nl_1").add("email_nl_4");
    // The series' 10:00 arm, so email 4's own hour comes the same morning as the welcome.
    vi.spyOn(Math, "random").mockReturnValueOnce(0.2);
    person(1, { optedInAt: THU - H });
    picked(1);
    await run(THU);
    expect(db.newsletter_subscriber![0]).toMatchObject({ send_hour: 10 });
    await run(THU + 15 * MIN);
    expect(sent.map(stageOf)).toEqual(["nl_loveiq_1"]);
    await run(THU + DAY + 15 * MIN);
    expect(sent.map(stageOf)).toEqual(["nl_loveiq_1", "nl_loveiq_4"]);
  });

  it("counts an address Resend refused as failed, and never tries it again", async () => {
    switches.add("email_nl_4");
    person(1);
    picked(1);
    refuse.set("reader1@example.com", 422);
    expect((await run(THU)).oneOff).toEqual({ sent: 0, failed: 1, error: false });
    expect((await run(THU + 15 * MIN)).oneOff).toEqual({ sent: 0, failed: 0, error: false });
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("says how many sends the mail service put off, so a throttled run never reads as done", async () => {
    switches.add("email_nl_4");
    person(1);
    picked(1);
    refuse.set("reader1@example.com", 429);
    expect((await run(THU)).oneOff).toEqual({ sent: 0, failed: 0, error: false, retried: 1 });
    refuse.clear();
    expect((await run(THU + 15 * MIN)).oneOff).toEqual({ sent: 1, failed: 0, error: false });
  });

  it("stops on an error, not a quiet zero, when no unsubscribe link can be made", async () => {
    switches.add("email_nl_4");
    person(1);
    picked(1);
    delete process.env.UNSUBSCRIBE_SECRET;
    expect((await run(THU)).oneOff).toEqual({ sent: 0, failed: 0, error: true });
    expect(send).not.toHaveBeenCalled();
  });

  it("sends nothing while email 4's switch is off, and nothing at all while the guide's purchases can't be read", async () => {
    person(1);
    picked(1);
    await run(THU);
    expect(reads.filter((p) => p.startsWith("/rest/v1/guide_purchase"))).toEqual([]);
    switches.add("email_nl_4");
    broken.add("guide_purchase");
    expect((await run(THU + 15 * MIN)).oneOff).toEqual({ sent: 0, failed: 0, error: true });
    expect(send).not.toHaveBeenCalled();
    expect(db.email_journey_send).toEqual([]);
    broken.delete("guide_purchase");
    expect((await run(THU + 30 * MIN)).oneOff).toEqual({ sent: 1, failed: 0, error: false });
  });

  // Mark, 28 Dec 2026: "to everyone who said in the test they want more excitement, freshness or
  // playfulness". The same send as the body confidence guide's, with its own switch and claim.
  describe("the Novelty and Play guide's", () => {
    const NOVELTY = "More excitement, freshness, or playfulness";

    it("goes once to each person who picked more excitement, to its own landing page, but not to who bought that guide", async () => {
      switches.add("email_nl_7");
      person(1);
      picked(1, ["More pleasure or easier orgasms", NOVELTY]);
      person(2);
      picked(2); // body confidence only
      person(3);
      picked(3, [NOVELTY]);
      bought(3, "paid", "novelty_play");
      person(4); // has the other guide
      picked(4, [NOVELTY]);
      bought(4, "paid");
      expect((await run(THU)).oneOff).toEqual({ sent: 2, failed: 0, error: false });
      await run(THU + 15 * MIN);
      const subject = "You said you want more excitement. So we made you a guide.";
      expect(sent.map((s) => [s.to, stageOf(s), s.subject])).toEqual([
        ["reader4@example.com", "nl_loveiq_7", subject],
        ["reader1@example.com", "nl_loveiq_7", subject],
      ]);
      expect(/<a class="btn" href="([^"]+)"/.exec(sent[0]!.html)![1]!.replace(/&amp;/g, "&")).toBe(
        `${SITE}/guides/novelty-and-play?utm_source=email&utm_medium=newsletter&utm_campaign=nl_loveiq_7&utm_content=main`
      );
    });

    it("comes a week after the other guide's to who picked both", async () => {
      switches.add("email_nl_4").add("email_nl_7");
      person(1);
      picked(1, [BODY, NOVELTY]);
      for (const wait of [0, 15 * MIN, DAY, 6 * DAY]) await run(THU + wait);
      expect(sent.map(stageOf)).toEqual(["nl_loveiq_4"]);
      await run(THU + 7 * DAY);
      expect(sent.map(stageOf)).toEqual(["nl_loveiq_4", "nl_loveiq_7"]);
    });

    it("still goes while the other guide's purchases can't be read", async () => {
      switches.add("email_nl_4").add("email_nl_7");
      person(1);
      picked(1);
      person(2);
      picked(2, [NOVELTY]);
      broken.add("guide=eq.body_confidence");
      expect((await run(THU)).oneOff).toEqual({ sent: 1, failed: 0, error: true });
      expect(sent.map((s) => s.to)).toEqual(["reader2@example.com"]);
    });
  });
});
