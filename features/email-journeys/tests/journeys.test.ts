import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The email journeys' hourly job, run hour by hour over eight days against an in-memory
 * database that answers the PostgREST filters the job writes. A one-run test controls both
 * sides of a hand-off by hand; this one feeds each run's claims to the next, the way
 * production does, so a window that resends, skips or never closes shows up here.
 */

type Row = Record<string, unknown>;
const db: Record<string, Row[]> = {};
let nextId = 1;
const sends: Array<{
  at: number;
  to: string;
  subject: string;
  tags: Array<{ name: string; value: string }>;
}> = [];
let clock = 0;
const refuseOnce = new Set<string>();
const badAddress = new Set<string>();

function field(row: Row, key: string): unknown {
  const json = /^(\w+)->>(\w+)$/.exec(key);
  if (json) return (row[json[1]!] as Row | null | undefined)?.[json[2]!] ?? null;
  // An embedded resource's filter (`app_user.email=eq.…`, with `!inner` in the select).
  if (key.includes("."))
    return key.split(".").reduce<unknown>((v, k) => (v as Row | null)?.[k], row);
  return row[key];
}

function compare(a: unknown, b: string): number {
  if (typeof a === "number") return a - Number(b);
  const da = Date.parse(String(a));
  const db2 = Date.parse(b);
  if (!Number.isNaN(da) && !Number.isNaN(db2) && /\d{4}-\d{2}-\d{2}/.test(b)) return da - db2;
  return String(a).localeCompare(b);
}

/** The PostgREST filters the job uses: eq, neq, lt(e), gt(e), is.null, not.is.null, in.(…). */
function matches(row: Row, key: string, raw: string): boolean {
  const v = field(row, key);
  if (raw === "is.null") return v === null || v === undefined;
  if (raw === "not.is.null") return v !== null && v !== undefined;
  const m = /^(eq|neq|lte|lt|gte|gt|in)\.(.*)$/.exec(raw);
  if (!m) throw new Error(`fake db: unknown filter ${key}=${raw}`);
  const [, op, val] = m;
  if (op === "in")
    return val!
      .replace(/^\(|\)$/g, "")
      .split(",")
      .includes(String(v));
  if (v === null || v === undefined) return false;
  if (op === "eq") return String(v) === val;
  if (op === "neq") return String(v) !== val;
  const c = compare(v, val!);
  return op === "lte" ? c <= 0 : op === "lt" ? c < 0 : op === "gte" ? c >= 0 : c > 0;
}

function select(table: string, params: URLSearchParams): Row[] {
  const rows = db[table] ?? [];
  const reserved = new Set(["select", "order", "limit", "on_conflict", "or"]);
  const filters = [...params.entries()].filter(([k]) => !reserved.has(k));
  const out = rows.filter((r) => filters.every(([k, v]) => matches(r, k, v)));
  const limit = Number(params.get("limit") ?? "1000");
  return out.slice(0, limit);
}

let reads = 0;
async function fakeFetch(
  path: string,
  opts: { method?: string; body?: string } = {}
): Promise<Response> {
  const url = new URL(`https://db.test${path}`);
  const table = url.pathname.replace("/rest/v1/", "");
  const method = opts.method ?? "GET";
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  if (method === "GET") {
    reads++;
    return json(select(table, url.searchParams));
  }
  if (table !== "email_journey_send") throw new Error(`fake db: ${method} ${table}`);
  if (method === "POST") {
    const row = JSON.parse(opts.body!) as Row;
    const taken = (db[table] ?? []).some(
      (r) => r.email_key === row.email_key && r.target === row.target
    );
    if (taken) return json([], 201);
    const inserted = {
      id: nextId++,
      status: "claimed",
      resend_id: null,
      sent_at: null,
      claimed_at: new Date(clock).toISOString(),
      ...row,
    };
    (db[table] ??= []).push(inserted);
    return json([{ id: inserted.id }], 201);
  }
  const id = Number(url.searchParams.get("id")!.replace("eq.", ""));
  if (method === "PATCH") {
    Object.assign(
      db[table]!.find((r) => r.id === id)!,
      JSON.parse(opts.body!)
    );
    return new Response(null, { status: 204 });
  }
  if (method === "DELETE") {
    db[table] = db[table]!.filter((r) => r.id !== id);
    return new Response(null, { status: 204 });
  }
  throw new Error(`fake db: ${method}`);
}

const switches = new Set<string>();
type FetchImpl = (path: string, opts?: { method?: string; body?: string }) => Promise<Response>;
const fakeFetchImpl: { current: FetchImpl } = { current: (path, opts) => fakeFetch(path, opts) };
vi.mock("@features/admin/server/supabase", () => ({
  supabaseFetch: (path: string, opts?: { method?: string; body?: string }) =>
    fakeFetchImpl.current(path, opts),
}));
vi.mock("@features/email-journeys/logic/catalog", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@features/email-journeys/logic/catalog")>()),
  isEmailSwitchOn: async (key: string) => switches.has(key),
}));
const gate = { on: true as boolean | null };
// The survey's per-question times, as the gate reads them for "you invested N minutes".
const questionTimes = { value: null as number[] | null };
vi.mock("@features/report/server/initialGateState", () => ({
  readInitialUnlockGateSwitch: async () => gate.on,
  readSurveyQuestionTimes: async () => questionTimes.value,
}));
// Choose your price's switch, as the gate reads it (isGatePriceEnabled), and how often it is read.
const choosePrice = { on: false, reads: 0 };
vi.mock("@features/report/server/gateRevealSwitch", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@features/report/server/gateRevealSwitch")>()),
  isGatePriceEnabled: async () => {
    choosePrice.reads++;
    return choosePrice.on;
  },
}));
const suppressed = new Set<string>();
vi.mock("@shared/emails/suppression", () => ({
  suppressionState: async (email: string) => (suppressed.has(email) ? "suppressed" : "clear"),
}));
vi.mock("@shared/observability/logger", () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));
// Who Mark's holdout keeps back, as `email:submission` (tests/holdout.test.ts draws it for real).
const heldOut = new Set<string>();
vi.mock("@features/email-journeys/logic/holdout", () => ({
  isHeldOut: (email: string, submissionId: number) => heldOut.has(`${email}:${submissionId}`),
}));

import { finishedElsewhere, runJourneys, type JourneyRun } from "../server/journeys";

const resend = {
  emails: {
    send: vi.fn(
      async (p: { to: string; subject: string; tags: Array<{ name: string; value: string }> }) => {
        const key = `${p.to}|${p.tags.find((t) => t.name === "stage")?.value}`;
        if (refuseOnce.has(key)) {
          refuseOnce.delete(key);
          return {
            data: null,
            error: { name: "rate_limit_exceeded", message: "slow down", statusCode: 429 },
          };
        }
        if (badAddress.has(p.to)) {
          return {
            data: null,
            error: { name: "validation_error", message: "invalid to", statusCode: 422 },
          };
        }
        sends.push({ at: clock, to: p.to, subject: p.subject, tags: p.tags });
        return { data: { id: `re_${sends.length}` }, error: null };
      }
    ),
  },
} as never;

const H = 3_600_000;
const T0 = Date.parse("2026-11-09T08:00:00.000Z");
const iso = (ms: number) => new Date(ms).toISOString();

function reader(id: number, email: string, extra: Row = {}): Row {
  return {
    id,
    survey_submission_id: 1000 + id,
    initial_gate_cohort_at: null,
    initial_gift_arm: null,
    initial_gift_sent_at: null,
    survey_submission: {
      user_id: 500 + id,
      created_date_time: (extra.initial_gate_cohort_at as string | undefined) ?? iso(T0),
      app_user: { email, first_name: "Alex", processing_restricted_at: null },
    },
    ...extra,
  };
}

function seed(): void {
  for (const k of Object.keys(db)) delete db[k];
  sends.length = 0;
  nextId = 1;
  refuseOnce.clear();
  badAddress.clear();
  suppressed.clear();
  heldOut.clear();
  db.personal_report = [
    // I2: gated at T0, never pays.
    reader(1, "gated@example.com", { initial_gate_cohort_at: iso(T0) }),
    // I2: gated at T0, pays at T0 + 1 h: no I2.
    reader(2, "payer@example.com", { initial_gate_cohort_at: iso(T0) }),
    // I4: gifted at T0, never opens.
    reader(3, "gifted@example.com", { initial_gift_arm: "gift", initial_gift_sent_at: iso(T0) }),
    // I4: gifted at T0, opens at T0 + 5 h: no I4.
    reader(4, "opener@example.com", { initial_gift_arm: "gift", initial_gift_sent_at: iso(T0) }),
    // I4: the holdout never gets it, whatever else its row says.
    reader(5, "holdout@example.com", {
      initial_gift_arm: "holdout",
      initial_gift_sent_at: iso(T0),
    }),
    // C2's buyer's report.
    reader(6, "buyer@example.com"),
    // I2: suppressed, never emailed.
    reader(7, "optout@example.com", { initial_gate_cohort_at: iso(T0) }),
  ];
  db.report_access_token = [1, 2, 3, 4, 5, 6, 7].map((n) => ({
    survey_submission_id: 1000 + n,
    token: `rpt_${n}`,
    revoked_at: null,
    expires_at: null,
  }));
  db.payment = [
    {
      id: 90,
      personal_report_id: 6,
      status: "succeeded",
      metadata: { plan: "full_report" },
      payment_date_time: iso(T0),
      app_user: { email: "buyer@example.com", first_name: "Bea", processing_restricted_at: null },
    },
  ];
  db.report_session = [];
  db.app_user = [];
  db.scoring_result = [];
  gate.on = true;
  choosePrice.on = false;
  choosePrice.reads = 0;
  reads = 0;
  db.survey_submission = [];
  db.survey_partial_save = [
    // R2: draft saved at T0 with R1 sent; never finished.
    {
      session_id: "11111111-1111-4111-8111-111111111111",
      saved_at: iso(T0),
      answers: { "00000": "paused@example.com", "00001": "Pat" },
    },
    // R2: draft saved at T0 with no R1: nothing.
    {
      session_id: "22222222-2222-4222-8222-222222222222",
      saved_at: iso(T0),
      answers: { "00000": "nor1@example.com" },
    },
    // Pay to start R1/R2: the buyer's draft.
    { session_id: "33333333-3333-4333-8333-333333333333", saved_at: iso(T0), answers: {} },
  ];
  db.email_journey_send = [
    {
      id: nextId++,
      email_key: "survey_paused",
      target: "session:11111111-1111-4111-8111-111111111111",
      status: "sent",
    },
  ];
  db.prepaid_report_access = [
    // S3 to S5: paid at T0, never starts.
    {
      id: 501,
      prepaid_token: "rpp_a",
      offer: "pre",
      status: "succeeded",
      is_test: false,
      customer_email: "never@example.com",
      paid_at: iso(T0),
      survey_started_at: null,
      consumed_submission_id: null,
      survey_session_id: null,
    },
    // S3 only: paid at T0, starts the survey at T0 + 30 h.
    {
      id: 502,
      prepaid_token: "rpp_b",
      offer: "full",
      status: "succeeded",
      is_test: false,
      customer_email: "starter@example.com",
      paid_at: iso(T0),
      survey_started_at: null,
      consumed_submission_id: null,
      survey_session_id: null,
    },
    // Pay to start R1/R2: started at T0, paused, the draft above.
    {
      id: 503,
      prepaid_token: "rpp_c",
      offer: "pre",
      status: "succeeded",
      is_test: false,
      customer_email: "paused-buyer@example.com",
      amount_cents: 199,
      paid_at: iso(T0 - 2 * H),
      survey_started_at: iso(T0 - H),
      consumed_submission_id: null,
      survey_session_id: "33333333-3333-4333-8333-333333333333",
    },
    // A staff test purchase: never emailed.
    {
      id: 504,
      prepaid_token: "rpp_d",
      offer: "pre",
      status: "succeeded",
      is_test: true,
      customer_email: "staff@loveiq.org",
      paid_at: iso(T0),
      survey_started_at: null,
      consumed_submission_id: null,
      survey_session_id: null,
    },
  ];
  suppressed.add("optout@example.com");
}

/** What changes in the world during the eight days. */
function world(at: number): void {
  if (at === T0 + H) {
    db.payment!.push({
      id: 91,
      personal_report_id: 2,
      status: "succeeded",
      metadata: { plan: "initial" },
      payment_date_time: iso(at),
    });
  }
  if (at === T0 + 5 * H)
    db.report_session!.push({ id: "s1", personal_report_id: 4, started_at: iso(at) });
  if (at === T0 + 30 * H)
    db.prepaid_report_access!.find((p) => p.id === 502)!.survey_started_at = iso(at);
}

/** Each hour's run, from T0 (hour 0) on. */
async function runDays(days: number, atHour?: (hour: number) => void): Promise<JourneyRun[]> {
  const runs: JourneyRun[] = [];
  for (let at = T0; at <= T0 + days * 24 * H; at += H) {
    clock = at;
    world(at);
    atHour?.((at - T0) / H);
    runs.push(await runJourneys({ resend, nowMs: at, outOfTime: () => false }));
  }
  return runs;
}

const stageOf = (s: (typeof sends)[number]) => s.tags.find((t) => t.name === "stage")?.value;
const sentTo = (to: string) => sends.filter((s) => s.to === to);

describe("the email journeys over eight days", () => {
  beforeEach(() => {
    process.env.NEXT_PUBLIC_SITE_URL = "https://www.loveiq.org";
    process.env.UNSUBSCRIBE_SECRET = "a".repeat(64);
    switches.clear();
    seed();
  });

  it("sends nothing at all while every switch is off, and reads nothing either", async () => {
    await runDays(8);
    expect(sends).toEqual([]);
    expect(reads).toBe(0);
    expect(db.email_journey_send).toHaveLength(1); // only the seeded R1
  });

  // The gift reminder goes 24 to 48 hours after the gift, so it says Yesterday only when the gift
  // went the Berlin calendar day before, as the price reminder does (Eman, 21 Dec 2026).
  it.each([
    // 9 Nov 09:00 and 10 Nov 09:00, Berlin.
    [24, "Yesterday we opened your Initial Report"],
    // 9 Nov 09:00 and 11 Nov 01:00, Berlin: two calendar days.
    [40, "We opened your Initial Report"],
  ])(
    "says Yesterday in the gift reminder only when the gift went the day before (hour %i)",
    async (hour, line) => {
      await runDays(2, (h) => {
        if (h === hour) switches.add("i4");
      });
      expect(sentTo("gifted@example.com").map((s) => [stageOf(s), (s.at - T0) / H])).toEqual([
        ["gift_unopened", hour],
      ]);
      const { text } = (
        resend as { emails: { send: ReturnType<typeof vi.fn> } }
      ).emails.send.mock.calls
        .map((c) => c[0] as { to: string; text: string })
        .filter((p) => p.to === "gifted@example.com")
        .at(-1)!;
      expect(text).toContain(line);
      expect(text.includes("esterday")).toBe(hour === 24);
    }
  );

  it("sends each email once, at its hour, and stops the moment a reader converts", async () => {
    for (const k of ["i2", "i4", "r2", "c2", "s3s5", "ptsReminders"]) switches.add(k);
    await runDays(8);

    const once = (to: string, stage: string, hour: number) => {
      const got = sentTo(to).filter((s) => stageOf(s) === stage);
      expect(got, `${to} ${stage}`).toHaveLength(1);
      expect((got[0]!.at - T0) / H, `${to} ${stage} hour`).toBe(hour);
    };
    // I2 three hours after the report; never to the payer, the opted-out or anyone else.
    once("gated@example.com", "what_199_opens", 3);
    expect(sentTo("payer@example.com")).toEqual([]);
    expect(sentTo("optout@example.com")).toEqual([]);
    // I4 a day after the gift, to the gifted reader who never opened it, never the holdout.
    once("gifted@example.com", "gift_unopened", 24);
    expect(sentTo("opener@example.com")).toEqual([]);
    expect(sentTo("holdout@example.com")).toEqual([]);
    // R2 two days after the last saved answer, only after an R1.
    once("paused@example.com", "survey_paused_2", 48);
    expect(sentTo("nor1@example.com")).toEqual([]);
    // C2 a day after the purchase.
    once("buyer@example.com", "back_into_report", 24);
    // S3, S4, S5 at 24 h, 48 h and 96 h; a buyer who starts at 30 h gets S3 only.
    once("never@example.com", "pts_survey_waiting", 24);
    once("never@example.com", "pts_fifteen_minutes", 48);
    once("never@example.com", "pts_last_reminder", 96);
    expect(sentTo("starter@example.com").map(stageOf)).toEqual(["pts_survey_waiting"]);
    expect(sentTo("staff@loveiq.org")).toEqual([]);
    // The paused buyer: R1 an hour after the last answer, R2 two days after it.
    once("paused-buyer@example.com", "pts_survey_paused", 1);
    once("paused-buyer@example.com", "pts_survey_paused_2", 48);

    // I2, I4, R2, C2, S3 to S5, the starter's S3, and the paused buyer's R1 and R2.
    expect(sends).toHaveLength(10);
    // Every send has its claim, settled as sent with Resend's id.
    const claims = db.email_journey_send!.filter((r) => r.status === "sent");
    expect(claims).toHaveLength(11); // 10 sent + the seeded R1
    expect(claims.filter((r) => r.resend_id).length).toBe(10);
    expect(db.email_journey_send!.every((r) => r.status === "sent")).toBe(true);
  });

  it("tags each email with its stage, the reader's submission when there is one, and its links", async () => {
    for (const k of ["i2", "s3s5"]) switches.add(k);
    await runDays(2);
    const i2 = sentTo("gated@example.com")[0]!;
    expect(i2.tags).toEqual([
      { name: "template", value: "what_199_opens" },
      { name: "stage", value: "what_199_opens" },
      { name: "sub", value: "1001" },
    ]);
    const s3 = sentTo("never@example.com")[0]!;
    expect(s3.tags).toEqual([
      { name: "template", value: "pts_survey_waiting" },
      { name: "stage", value: "pts_survey_waiting" },
      { name: "offer", value: "pre" },
    ]);
    const html = (resend as { emails: { send: ReturnType<typeof vi.fn> } }).emails.send.mock.calls
      .map((c) => c[0] as { to: string; html: string })
      .find((p) => p.to === "never@example.com")!.html;
    expect(html).toContain(
      "/sexual-archetype/continue?t=rpp_a&amp;utm_source=email&amp;utm_medium=nurture&amp;utm_campaign=pts_survey_waiting"
    );
  });

  it("names what the paused buyer paid in their R1, from the purchase", async () => {
    switches.add("ptsReminders");
    await runDays(1);
    const r1 = (resend as { emails: { send: ReturnType<typeof vi.fn> } }).emails.send.mock.calls
      .map(
        (c) => c[0] as { to: string; html: string; tags: Array<{ name: string; value: string }> }
      )
      .filter((p) => p.to === "paused-buyer@example.com")
      .at(-1)!;
    expect(r1.tags).toContainEqual({ name: "stage", value: "pts_survey_paused" });
    expect(r1.html).toContain("€1.99 for the survey and your initial report");
  });

  it("frees a claim Resend rate-limited (429) and sends it on the next run, once", async () => {
    switches.add("i2");
    refuseOnce.add("gated@example.com|what_199_opens");
    await runDays(1);
    const got = sentTo("gated@example.com");
    expect(got).toHaveLength(1);
    expect((got[0]!.at - T0) / H).toBe(4); // refused at 3 h, sent at 4 h
  });

  it("never retries an address Resend refused outright (422): one try, kept as failed", async () => {
    switches.add("i2");
    badAddress.add("gated@example.com");
    await runDays(1);
    expect(sentTo("gated@example.com")).toEqual([]);
    const claim = db.email_journey_send!.find((r) => r.email_key === "what_199_opens");
    expect(claim?.status).toBe("failed");
    const calls = (resend as { emails: { send: ReturnType<typeof vi.fn> } }).emails.send.mock.calls;
    expect(calls.filter((c) => (c[0] as { to: string }).to === "gated@example.com")).toHaveLength(
      1
    );
  });

  it("I2 waits for the gate: its switch off, or unreadable, sells nobody the €1.99", async () => {
    switches.add("i2");
    gate.on = false;
    await runDays(1);
    gate.on = null;
    await runDays(1);
    expect(sends).toEqual([]);
  });

  it("I2 names the €1.99 while Choose your price is off", async () => {
    switches.add("i2");
    await runDays(1);
    expect(sentTo("gated@example.com").map((s) => s.subject)).toEqual([
      "Here’s what €1.99 opens for you",
    ]);
  });

  it("I2 names no €1.99 while Choose your price is on, its switch read once a run", async () => {
    switches.add("i2");
    choosePrice.on = true;
    const send = (resend as { emails: { send: ReturnType<typeof vi.fn> } }).emails.send;
    const before = send.mock.calls.length;
    // One run at the third hour: the gated reader and the payer, whose payment the world hasn't
    // made yet, both get I2.
    clock = T0 + 3 * H;
    await runJourneys({ resend, nowMs: clock, outOfTime: () => false });
    const i2 = sends.filter((s) => stageOf(s) === "what_199_opens");
    expect(i2.map((s) => s.to)).toEqual(["gated@example.com", "payer@example.com"]);
    for (const s of i2) expect(s.subject).toBe("Here’s what your Core Archetype opens for you");
    for (const [p] of send.mock.calls.slice(before) as Array<[{ html: string; text: string }]>) {
      expect(p.html).not.toContain("1.99");
      expect(p.text).not.toContain("1.99");
    }
    expect(choosePrice.reads).toBe(1);
  });

  it("I2 leaves out an old reader stamped into the cohort, and a person who bought before", async () => {
    switches.add("i2");
    const gated = db.personal_report!.find((r) => r.id === 1)!;
    (gated.survey_submission as Row).created_date_time = iso(T0 - 8 * 24 * H);
    db.personal_report!.push(reader(8, "retake@example.com", { initial_gate_cohort_at: iso(T0) }));
    db.report_access_token!.push({
      survey_submission_id: 1008,
      token: "rpt_8",
      revoked_at: null,
      expires_at: null,
    });
    db.payment!.push({
      id: 92,
      personal_report_id: 77,
      user_id: 508,
      status: "succeeded",
      metadata: { plan: "initial" },
    });
    await runDays(1);
    expect(sentTo("gated@example.com")).toEqual([]);
    expect(sentTo("retake@example.com")).toEqual([]);
  });

  it("R2 counts a Survey 2.0 draft out of its own 61 questions", async () => {
    switches.add("r2");
    // At the details page: Survey 2.0's own 17001 and 17002 (both required), then the email.
    db.survey_partial_save![0]!.answers = {
      "17001": "x",
      "17002": "y",
      "00000": "paused@example.com",
      "00001": "Pat",
    };
    await runDays(4);
    const r2 = (resend as { emails: { send: ReturnType<typeof vi.fn> } }).emails.send.mock.calls
      .map((c) => c[0] as { to: string; html: string })
      .find((p) => p.to === "paused@example.com")!;
    // Its two questions and the details page, of the 61 its counter showed.
    expect(r2.html).toContain("3 of 61 questions");
  });

  it("R2 never tells someone who finished in another browser to finish their survey", async () => {
    switches.add("r2");
    db.survey_submission!.push({
      id: 3001,
      session_id: "99999999-9999-4999-8999-999999999999",
      created_date_time: iso(T0 + 2 * H),
      app_user: { email: "paused@example.com" },
    });
    await runDays(4);
    expect(sentTo("paused@example.com")).toEqual([]);
  });

  it("R2 counts a finish in another browser before the draft's last answer (a tab left open saved again)", async () => {
    switches.add("r2");
    db.survey_submission!.push({
      id: 3002,
      session_id: "99999999-9999-4999-8999-999999999999",
      created_date_time: iso(T0 - 2 * H),
      app_user: { email: "paused@example.com" },
    });
    await runDays(4);
    expect(sentTo("paused@example.com")).toEqual([]);
  });

  it("R2 still reminds a retake: a survey finished more than a day before the draft is not this one", async () => {
    switches.add("r2");
    db.survey_submission!.push({
      id: 3003,
      session_id: "99999999-9999-4999-8999-999999999999",
      created_date_time: iso(T0 - 25 * H),
      app_user: { email: "paused@example.com" },
    });
    await runDays(4);
    expect(sentTo("paused@example.com").map(stageOf)).toEqual(["survey_paused_2"]);
  });

  it("R2 sends nothing when the finished-elsewhere lookup fails", async () => {
    switches.add("r2");
    const realFetch = fakeFetchImpl.current;
    fakeFetchImpl.current = async (path, opts) =>
      path.includes("app_user.email=eq.")
        ? new Response("unavailable", { status: 503 })
        : realFetch(path, opts);
    try {
      await runDays(4);
    } finally {
      fakeFetchImpl.current = realFetch;
    }
    expect(sentTo("paused@example.com")).toEqual([]);
  });

  it("finishedElsewhere reads the address trimmed and lower-cased, its plus sign kept", async () => {
    db.survey_submission!.push({
      id: 3004,
      created_date_time: iso(T0),
      app_user: { email: "pat+walk@example.com" },
    });
    await expect(finishedElsewhere(" Pat+Walk@Example.com ", iso(T0))).resolves.toBe(true);
    await expect(finishedElsewhere("pat@example.com", iso(T0))).resolves.toBe(false);
  });

  it("emails nobody whose data is frozen (GDPR Art. 18), on the draft and pay-to-start paths", async () => {
    for (const k of ["r2", "s3s5", "ptsReminders"]) switches.add(k);
    for (const email of ["paused@example.com", "never@example.com", "paused-buyer@example.com"]) {
      db.app_user!.push({ id: email.length, email, processing_restricted_at: iso(T0) });
    }
    await runDays(5);
    expect(sentTo("paused@example.com")).toEqual([]);
    expect(sentTo("never@example.com")).toEqual([]);
    expect(sentTo("paused-buyer@example.com")).toEqual([]);
    // Not frozen: their S3 still goes.
    expect(sentTo("starter@example.com")).toHaveLength(1);
  });

  it("C2 is not for a full report bought from another archetype's tile", async () => {
    const primary = {
      survey_submission_id: 1006,
      primary_archetype: "Loyal Ritualist",
      v5_primary_archetype: "Loyal Ritualist",
    };
    switches.add("c2");
    db.payment!.find((p) => p.id === 90)!.metadata = {
      plan: "full_report",
      archetype: "Spark Seeker",
    };
    db.scoring_result!.push(primary);
    await runDays(2);
    expect(sentTo("buyer@example.com")).toEqual([]);
    // Bought for their own archetype: C2 goes.
    seed();
    switches.add("c2");
    db.payment!.find((p) => p.id === 90)!.metadata = {
      plan: "full_report",
      archetype: "Loyal Ritualist",
    };
    db.scoring_result!.push(primary);
    await runDays(2);
    expect(sentTo("buyer@example.com")).toHaveLength(1);
  });

  it("never sends a claim already taken: a second instance of the same run sends nothing", async () => {
    switches.add("c2");
    clock = T0 + 25 * H;
    await Promise.all([
      runJourneys({ resend, nowMs: clock, outOfTime: () => false }),
      runJourneys({ resend, nowMs: clock, outOfTime: () => false }),
    ]);
    expect(sentTo("buyer@example.com")).toHaveLength(1);
  });

  it("starts nobody mid-ladder: S4, S5 and the buyer's R2 go only after the email before them", async () => {
    // The switches come on at hour 50: past S3's and R1's windows, inside S4's and R2's.
    await runDays(8, (hour) => {
      if (hour === 50) for (const k of ["s3s5", "ptsReminders"]) switches.add(k);
    });
    expect(sentTo("never@example.com")).toEqual([]);
    expect(sentTo("paused-buyer@example.com")).toEqual([]);
  });

  it("stops at the time budget between two readers, and the next run carries on", async () => {
    switches.add("i2");
    db.personal_report!.push(reader(8, "gated2@example.com", { initial_gate_cohort_at: iso(T0) }));
    db.report_access_token!.push({
      survey_submission_id: 1008,
      token: "rpt_8",
      revoked_at: null,
      expires_at: null,
    });
    clock = T0 + 4 * H;
    let checks = 0;
    // The run's own check, then the first reader's: the budget is gone before the second.
    const run = await runJourneys({ resend, nowMs: clock, outOfTime: () => ++checks > 2 });
    expect(run.stoppedEarly).toBe(true);
    expect(sends).toHaveLength(1);
    await runJourneys({ resend, nowMs: clock + H, outOfTime: () => false });
    // The second reader gets theirs on the next run; the first is never sent twice.
    expect(sentTo("gated@example.com")).toHaveLength(1);
    expect(sentTo("gated2@example.com")).toHaveLength(1);
  });

  it("isolates failures: one reader's failed query, or one email's, never stops the rest", async () => {
    for (const k of ["i2", "i4"]) switches.add(k);
    clock = T0 + 25 * H;
    // The first reader's payment lookup fails; the reader after them still gets theirs.
    db.personal_report!.find((r) => r.id === 1)!.initial_gate_cohort_at = iso(T0 + 21 * H);
    db.personal_report!.push(
      reader(8, "gated2@example.com", { initial_gate_cohort_at: iso(T0 + 21 * H) })
    );
    db.report_access_token!.push({
      survey_submission_id: 1008,
      token: "rpt_8",
      revoked_at: null,
      expires_at: null,
    });
    const realFetch = fakeFetchImpl.current;
    fakeFetchImpl.current = async (path, opts) => {
      if (path.includes("/rest/v1/payment?personal_report_id=eq.1&")) throw new Error("timeout");
      return realFetch(path, opts);
    };
    try {
      const run = await runJourneys({ resend, nowMs: clock, outOfTime: () => false });
      expect(run.stages.what_199_opens).toMatchObject({ failed: 1, sent: 1 });
      expect(sentTo("gated@example.com")).toEqual([]);
      expect(sentTo("gated2@example.com")).toHaveLength(1);
      expect(sentTo("gifted@example.com")).toHaveLength(1);
      // The run after: I2's own query fails; I4 still runs.
      fakeFetchImpl.current = async (path, opts) => {
        if (path.startsWith("/rest/v1/personal_report?initial_gate_cohort_at"))
          throw new Error("boom");
        return realFetch(path, opts);
      };
      const next = await runJourneys({ resend, nowMs: clock + H, outOfTime: () => false });
      expect(next.stages.what_199_opens).toMatchObject({ failed: 1, sent: 0 });
      expect(next.stages.gift_unopened).toMatchObject({ failed: 0 });
    } finally {
      fakeFetchImpl.current = realFetch;
    }
  });

  it("stops at the time budget without sending past it", async () => {
    switches.add("i2");
    clock = T0 + 4 * H;
    const run = await runJourneys({ resend, nowMs: clock, outOfTime: () => true });
    expect(run.stoppedEarly).toBe(true);
    expect(sends).toEqual([]);
  });
});

// ── Mark's Choose to Pay journey (canvas FyCZBkAZcRG3QrPonPkDy3, 16 Dec 2026) ─────────────────

describe("the Choose to Pay journey over eight days", () => {
  const CHOOSE_TO_PAY = ["i3Price", "i4Price", "u2", "u3", "u5"];

  function initialPayment(
    id: number,
    reportId: number,
    at: number,
    metadata: Row = {},
    extra: Row = {}
  ): Row {
    return {
      id,
      personal_report_id: reportId,
      status: "succeeded",
      is_test: false,
      payment_date_time: iso(at),
      metadata: { plan: "initial", ...metadata },
      ...extra,
    };
  }

  /** What readers do during the eight days: a EUR 0 choice at 30 h, a full report at 20 h. */
  function choices(hour: number): void {
    if (hour === 20)
      db.payment!.push({
        id: 206,
        personal_report_id: 14,
        status: "succeeded",
        is_test: false,
        payment_date_time: iso(T0 + 20 * H),
        metadata: { plan: "full_report" },
      });
    if (hour === 30)
      db.payment!.push(initialPayment(207, 12, T0 + 30 * H, { priceOption: "free" }));
  }

  const at = (to: string) => sentTo(to).map((s) => [stageOf(s), (s.at - T0) / H]);
  const sentPayload = (to: string, stage: string) =>
    (resend as { emails: { send: ReturnType<typeof vi.fn> } }).emails.send.mock.calls
      .map(
        (c) =>
          c[0] as {
            to: string;
            html: string;
            text: string;
            tags: Array<{ name: string; value: string }>;
          }
      )
      .filter((p) => p.to === to && p.tags.some((t) => t.name === "stage" && t.value === stage))
      .at(-1)!;

  beforeEach(() => {
    process.env.NEXT_PUBLIC_SITE_URL = "https://www.loveiq.org";
    process.env.UNSUBSCRIBE_SECRET = "a".repeat(64);
    switches.clear();
    seed();
    choosePrice.on = true;
    questionTimes.value = null;
    const gated = (id: number, email: string, extra: Row = {}) => {
      const row = reader(id, email, { initial_gate_seen_at: iso(T0), ...extra });
      (row.survey_submission as Row).session_id =
        `${id}`.padStart(8, "0") + "-4444-4444-8444-444444444444";
      return row;
    };
    db.personal_report!.push(
      // Never chooses a price: You choose the price on day 1, the reminder on day 2.
      gated(11, "locked@example.com"),
      // Chooses EUR 0 at 30 h: You choose the price, no reminder; then the Core Archetype's emails.
      gated(12, "chooser@example.com"),
      // Pays EUR 3.99 at 2 h: no price emails, the Core Archetype's emails from 2 h.
      gated(13, "fair@example.com"),
      // Pays at 1 h and buys the full report at 20 h: The rest of your report alone.
      gated(14, "fullbuyer@example.com"),
      // Gifted the Core Archetype (E07) at T0: none of the new emails.
      gated(15, "giftee@example.com", { initial_gift_arm: "gift", initial_gift_sent_at: iso(T0) }),
      // A staff test unlock: none.
      gated(16, "staff2@loveiq.org"),
      // Unsubscribed: none.
      gated(17, "optout2@example.com"),
      // Paid before the survey (pay to start): that journey's emails, none of these.
      gated(18, "prepaid@example.com")
    );
    for (const n of [11, 12, 13, 14, 15, 16, 17, 18])
      db.report_access_token!.push({
        survey_submission_id: 1000 + n,
        token: `rpt_${n}`,
        revoked_at: null,
        expires_at: null,
      });
    db.payment!.push(
      initialPayment(201, 13, T0 + 2 * H, { priceOption: "fair" }, { amount: 3.99 }),
      initialPayment(202, 14, T0 + H, { priceOption: "tight" }),
      initialPayment(203, 15, T0, { gifted: "e07" }),
      initialPayment(204, 16, T0, { priceOption: "free" }, { is_test: true }),
      initialPayment(205, 17, T0, { priceOption: "free" }),
      initialPayment(208, 18, T0 + H, { journey: "pay_to_start", offer: "pre" })
    );
    db.scoring_result = [12, 13, 14].map((n) => ({
      survey_submission_id: 1000 + n,
      v5_primary_archetype: "Spark Seeker",
      primary_archetype: "Spark Seeker",
    }));
    suppressed.add("optout2@example.com");
  });

  it("sends nothing and reads nothing while its switches are off", async () => {
    await runDays(8, choices);
    expect(sends).toEqual([]);
    expect(reads).toBe(0);
  });

  it("sends each email once, at its hour, and stops each the moment the reader moves on", async () => {
    for (const k of CHOOSE_TO_PAY) switches.add(k);
    await runDays(8, choices);

    // Locked: You choose the price a day after the survey, the reminder a day after that.
    expect(at("locked@example.com")).toEqual([
      ["choose_your_price", 24],
      ["price_reminder", 48],
    ]);
    // EUR 0 at 30 h: no reminder, and the Core Archetype's emails count from the choice.
    expect(at("chooser@example.com")).toEqual([
      ["choose_your_price", 24],
      ["rest_of_your_report", 33],
      ["chapter_teaser", 54],
      ["credit_reminder", 150],
    ]);
    // EUR 3.99 at 2 h: 3 h, day 1 and day 5 after it.
    expect(at("fair@example.com")).toEqual([
      ["rest_of_your_report", 5],
      ["chapter_teaser", 26],
      ["credit_reminder", 122],
    ]);
    // The full report bought at 20 h stops the rest.
    expect(at("fullbuyer@example.com")).toEqual([["rest_of_your_report", 4]]);
    expect(sentTo("giftee@example.com")).toEqual([]);
    expect(sentTo("staff2@loveiq.org")).toEqual([]);
    expect(sentTo("optout2@example.com")).toEqual([]);
    expect(sentTo("prepaid@example.com")).toEqual([]);
    expect(sends).toHaveLength(10);
  });

  // Mark: "Every new email gets a 10–20% holdout"; You choose the price: "no holdout".
  it("keeps a held-out reader's email back, records it once, and still sends their others", async () => {
    for (const k of CHOOSE_TO_PAY) switches.add(k);
    heldOut.add("price_reminder:1011");
    heldOut.add("rest_of_your_report:1012");
    heldOut.add("chapter_teaser:1013");
    heldOut.add("credit_reminder:1013");
    const runs = await runDays(8, choices);

    expect(at("locked@example.com")).toEqual([["choose_your_price", 24]]);
    expect(at("chooser@example.com")).toEqual([
      ["choose_your_price", 24],
      ["chapter_teaser", 54],
      ["credit_reminder", 150],
    ]);
    expect(at("fair@example.com")).toEqual([["rest_of_your_report", 5]]);
    expect(at("fullbuyer@example.com")).toEqual([["rest_of_your_report", 4]]);
    expect(sends).toHaveLength(6);

    // A `held` row from the hour each email would have gone, with no send behind it.
    const held = db.email_journey_send!.filter((r) => r.status === "held");
    expect(
      held.map((r) => [
        r.email_key,
        r.target,
        r.survey_submission_id,
        (Date.parse(String(r.claimed_at)) - T0) / H,
      ])
    ).toEqual([
      ["chapter_teaser", "sub:1013", 1013, 26],
      ["rest_of_your_report", "sub:1012", 1012, 33],
      ["price_reminder", "sub:1011", 1011, 48],
      ["credit_reminder", "sub:1013", 1013, 122],
    ]);
    expect(held.every((r) => r.resend_id === null && r.sent_at === null)).toBe(true);
    // Counted held the hour it is drawn; the hour after, the row stands and nothing is new.
    expect(runs[48]!.stages.price_reminder).toMatchObject({ sent: 0, held: 1 });
    expect(runs[49]!.stages.price_reminder).toMatchObject({ sent: 0, held: 0 });
  });

  it("tells nobody they choose the price while Choose your price is off, or the gate is", async () => {
    for (const k of CHOOSE_TO_PAY) switches.add(k);
    choosePrice.on = false;
    await runDays(3, choices);
    gate.on = null;
    choosePrice.on = true;
    await runDays(3, choices);
    expect(
      sends.filter((s) => ["choose_your_price", "price_reminder"].includes(stageOf(s) ?? ""))
    ).toEqual([]);
  });

  it("counts the reminder from the day You choose the price went, not from the price page", async () => {
    switches.add("i4Price");
    await runDays(4, (hour) => {
      choices(hour);
      if (hour === 40) switches.add("i3Price");
    });
    expect(at("locked@example.com")).toEqual([
      ["choose_your_price", 40],
      ["price_reminder", 64],
    ]);
  });

  // The reminder goes 24 to 48 hours after You choose the price: in the second half of that
  // window, two calendar days can lie between them (Eman, 17 Dec 2026).
  it("says Yesterday in the reminder only when You choose the price went the day before", async () => {
    for (const k of ["i3Price", "i4Price"]) switches.add(k);
    await runDays(3, choices);
    // 10 Nov 09:00 and 11 Nov 09:00, Berlin.
    expect(at("locked@example.com").at(-1)).toEqual(["price_reminder", 48]);
    expect(sentPayload("locked@example.com", "price_reminder").text).toContain(
      "Yesterday we wrote that you decide"
    );
  });

  it("drops Yesterday when the reminder goes two days after You choose the price", async () => {
    switches.add("i3Price");
    await runDays(4, (hour) => {
      choices(hour);
      if (hour === 64) switches.add("i4Price");
    });
    // 10 Nov 09:00 and 12 Nov 01:00, Berlin.
    expect(at("locked@example.com")).toEqual([
      ["choose_your_price", 24],
      ["price_reminder", 64],
    ]);
    const { text } = sentPayload("locked@example.com", "price_reminder");
    expect(text).toContain("We wrote that you decide");
    expect(text).not.toContain("esterday");
  });

  // 24 hours is not a calendar day on the nights the clocks change (shared/time/reporting-day.ts).
  it.each([
    // Sat 27 Mar 2027, 23:56, and Mon 29 Mar, 00:56: two days apart, the clocks gone forward.
    ["forward", "2027-03-27T22:56:00Z"],
    // Sun 25 Oct 2026, 00:56, and 23:56 the same Sunday, the clocks gone back.
    ["back", "2026-10-24T22:56:00Z"],
  ])("says Yesterday by the Berlin calendar the night the clocks go %s", async (_, i3At) => {
    switches.add("i4Price");
    const i3 = Date.parse(i3At);
    db.email_journey_send!.push({
      id: nextId++,
      email_key: "choose_your_price",
      target: "sub:1011",
      survey_submission_id: 1011,
      status: "sent",
      claimed_at: iso(i3),
    });
    clock = i3 + 24 * H;
    await runJourneys({ resend, nowMs: clock, outOfTime: () => false });
    const { text } = sentPayload("locked@example.com", "price_reminder");
    expect(text).toContain("We wrote that you decide");
    expect(text).not.toContain("esterday");
  });

  // Mark's trigger: "1 day (24 hours) after completing the survey", to readers the price page
  // stopped. Day 1 counts from the survey's end, not from the first visit to the report.
  it("counts You choose the price from the survey's end, once the reader has met the price page", async () => {
    switches.add("i3Price");
    const report = (id: number) => db.personal_report!.find((r) => r.id === id)!;
    // Both finished at T0; one first meets the price page at 30 h, the other only at 50 h.
    report(11).initial_gate_seen_at = null;
    report(12).initial_gate_seen_at = null;
    await runDays(3, (hour) => {
      if (hour === 30) report(11).initial_gate_seen_at = iso(T0 + 30 * H);
      if (hour === 50) report(12).initial_gate_seen_at = iso(T0 + 50 * H);
    });
    expect(at("locked@example.com")).toEqual([["choose_your_price", 30]]);
    expect(sentTo("chooser@example.com")).toEqual([]);
  });

  it("names the minutes the reader spent and says Yesterday, from the survey's own tracking", async () => {
    switches.add("i3Price");
    questionTimes.value = Array(70).fill(12_000);
    await runDays(1, choices);
    const sent = sentPayload("locked@example.com", "choose_your_price");
    expect(sent.text).toContain("Yesterday you invested 14 minutes");
    expect(sent.html).toContain("utm_campaign=choose_your_price");
    expect(sent.tags).toEqual([
      { name: "template", value: "choose_your_price" },
      { name: "stage", value: "choose_your_price" },
      { name: "sub", value: "1011" },
    ]);
  });

  it("quotes the reader's own archetype's chapter, and waits when the archetype can't be read", async () => {
    switches.add("u3");
    db.scoring_result = db.scoring_result!.filter((r) => r.survey_submission_id !== 1012);
    await runDays(3, choices);
    const sent = sentPayload("fair@example.com", "chapter_teaser");
    expect(sent.text).toContain("Spark Seeker");
    expect(sent.text).toContain("Sex that feels predictable or obligatory");
    expect(sent.text).toContain("Teasing and playful challenge");
    expect(sentTo("chooser@example.com")).toEqual([]);
  });

  it("links each Core Archetype email to the reader's report with its own campaign", async () => {
    for (const k of ["u2", "u5"]) switches.add(k);
    await runDays(6, choices);
    for (const stage of ["rest_of_your_report", "credit_reminder"]) {
      const sent = sentPayload("fair@example.com", stage);
      expect(sent.html).toContain(
        `/report/rpt_13?from=email&amp;utm_source=email&amp;utm_medium=nurture&amp;utm_campaign=${stage}`
      );
      expect(sent.tags).toContainEqual({ name: "sub", value: "1013" });
    }
  });
});
