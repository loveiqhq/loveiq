/**
 * GET /api/cron/libido-emails, the Libido Blueprint's follow-ups, run hour by hour for ten days against
 * an in-memory database, so that a window that sends twice, skips or never closes shows up here. Who
 * gets which email, when, and what stops it.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const send = vi.hoisted(() => vi.fn());
vi.mock("@shared/emails/mailer", () => ({
  getMailer: () => ({ emails: { send } }),
  sesKeysSet: () => true,
  fromAddress: () => "LoveIQ <hello@loveiq.org>",
}));
const suppression = vi.hoisted(() => vi.fn(async (_email: string) => "clear"));
/** Bounced for good, or its owner called our mail spam. */
const dead = vi.hoisted(() => vi.fn(async (_email: string) => false));
vi.mock("@shared/emails/suppression", () => ({
  suppressionState: suppression,
  isUndeliverable: dead,
}));
const log = vi.hoisted(() => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() }));
vi.mock("@shared/observability/logger", () => ({ default: log }));
const recorded = vi.hoisted(() => vi.fn());
vi.mock("@shared/observability/slack-alert-dedup", async (original) => ({
  ...(await original<typeof import("@shared/observability/slack-alert-dedup")>()),
  recordCronRun: recorded,
  startCronTimer: () => async () => {},
}));
const host = vi.hoisted(() => ({ production: true }));
vi.mock("@shared/http/is-prod-cron-host", () => ({ isProdCronHost: () => host.production }));
const db = vi.hoisted(() => ({ fetch: vi.fn(), all: vi.fn() }));
vi.mock("@features/admin/server/supabase", () => ({
  supabaseFetch: db.fetch,
  fetchAllRows: db.all,
}));

/** The limiter as Redis keeps it: a window from the first hit on, per bucket and key. */
const hits = vi.hoisted(() => new Map<string, { n: number; until: number }>());
vi.mock("@shared/http/ratelimit", () => ({
  checkRateLimit: async (key: string, a: { bucket: string; limit: number; windowMs: number }) => {
    const [id, now] = [`${a.bucket}:${key}`, Date.now()];
    const open = hits.get(id);
    const hit = open && open.until > now ? open : { n: 0, until: now + a.windowMs };
    hits.set(id, { ...hit, n: hit.n + 1 });
    return { allowed: hit.n < a.limit };
  },
}));

/** The switches with a row in system_flags. Without one, the job's own default decides. */
const switches = vi.hoisted(() => new Map<string, boolean>());
vi.mock("@shared/flags/system-flags", () => ({
  isFeatureEnabled: async (key: string, fallback: boolean) => switches.get(key) ?? fallback,
}));

// The State of Desire code: Stripe, where the report is sold, and the line that asks Mark for one.
const stripe = vi.hoisted(() => ({ create: vi.fn() }));
vi.mock("@features/checkout/server/stripeCheckout", () => ({
  getStripeServerClient: () => ({ promotionCodes: stripe }),
}));
const shop = vi.hoisted(() => ({ url: null as string | null }));
vi.mock("@features/newsletter/logic/catalog", () => ({
  get STATE_OF_DESIRE_URL() {
    return shop.url;
  },
}));
const slack = vi.hoisted(() => ({ postJourneyMessage: vi.fn(), notifySlack: vi.fn() }));
vi.mock("@shared/observability/slack-bot", () => ({
  postJourneyMessage: slack.postJourneyMessage,
}));
vi.mock("@shared/observability/slack", () => ({ notifySlack: slack.notifySlack }));

import { GET } from "@/app/api/cron/libido-emails/route";
import { FOLLOW_UPS, FOUNDER_CALLS_A_WEEK, isHeldOut, type FollowUp } from "../logic/journey";
import { reportLink, reportPathAgain } from "../server/store";

type Row = Record<string, unknown>;
const HOUR = 3_600_000;
const START = Date.parse("2027-01-04T10:00:00Z");
const NAMES = Object.keys(FOLLOW_UPS) as FollowUp[];

/** What PostgREST answers from these tables, their embedded rows in place. */
let surveys: ReturnType<typeof newSurvey>[] = [];
let sends: (Row & { id: number; email_key: string; target: string; status: string })[] = [];
let restricted: string[] = [];
let texts: Row[] | null = [];

/** Survey ids nobody's holdout draws, so a test's reader gets every email. */
const ids = Array.from(
  { length: 400 },
  (_, i) => `11111111-2222-4333-8444-${String(i).padStart(12, "0")}`
).filter((id) => !NAMES.some((n) => isHeldOut(n, id)));
let nextId = 0;

function newSurvey(a: {
  id?: string;
  email?: string;
  name?: string | null;
  hints?: boolean;
  /** "Email me a 5€ off code." */
  ticked?: boolean;
  at?: number;
  /** From "I agree" to the last answer. */
  minutes?: number;
}) {
  const id = a.id ?? ids[nextId++]!;
  const done = START + (a.at ?? 0) * HOUR;
  const created_at = new Date(done).toISOString();
  return {
    id,
    consent_at: new Date(done - (a.minutes ?? 12) * 60_000).toISOString() as string | null,
    created_at,
    report_token_hash: reportLink(id).hash as string | null,
    unlocked_at: null as string | null,
    libido_blueprint_payment: [] as Row[],
    libido_blueprint_contact: {
      response_id: id,
      created_at,
      email: a.email ?? "mia@example.com",
      name: a.name === undefined ? "Mia" : a.name,
      newsletter_optin: a.hints ?? true,
      state_of_desire_opt_in_at: a.ticked ? created_at : null,
    },
  };
}
const survey = (a: Parameters<typeof newSurvey>[0] = {}) => {
  surveys.push(newSurvey(a));
  return surveys.at(-1)!;
};
/** The payment's row, and what it does to the report (server/confirm.ts). */
const pay = (s: (typeof surveys)[number], at: number, row: Row = {}) => {
  const paid_at = new Date(START + at * HOUR).toISOString();
  s.libido_blueprint_payment.push({ status: "paid", is_test: false, paid_at, ...row });
  if (s.libido_blueprint_payment.some((p) => p.status === "paid")) s.unlocked_at = paid_at;
};

/** One filter of the job's: eq, lte, gt, gte, is.*, in.(…). */
function holds(value: unknown, filter: string): boolean {
  if (filter === "is.null") return value == null;
  if (filter === "not.is.null") return value != null;
  if (filter === "is.false") return value === false;
  const [, op, to] = /^(eq|lte|gt|gte|in|like)\.(.*)$/.exec(filter) ?? [];
  if (op === "eq") return String(value) === to;
  if (op === "in") return to!.slice(1, -1).split(",").includes(String(value));
  if (op === "like") return String(value).startsWith(to!.replace("*", ""));
  const by = Date.parse(String(value)) - Date.parse(to!);
  if (op === "lte") return by <= 0;
  if (op === "gt") return by > 0;
  if (op === "gte") return by >= 0;
  throw new Error(`fake db: ${filter}`);
}

/** `table.column=…` filters the embedded rows, and an `!inner` one with none left drops its row. */
function select(rows: Row[], params: URLSearchParams): Row[] {
  const filters = [...params].filter(
    ([k]) => !["select", "order", "limit", "offset", "on_conflict"].includes(k)
  );
  return rows.flatMap((row) => {
    const out = { ...row };
    for (const [key, filter] of filters) {
      const [table, column] = key.includes(".") ? key.split(".") : [null, key];
      if (!table) {
        if (!holds(row[column!], filter)) return [];
        continue;
      }
      const kept = (out[table] as Row[]).filter((r) => holds(r[column!], filter));
      if (!kept.length) return [];
      out[table] = kept;
    }
    return [out];
  });
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
async function fake(path: string, init: { method?: string; body?: string } = {}) {
  const url = new URL(`https://db.test${path}`);
  const table = url.pathname.replace("/rest/v1/", "");
  const by = url.searchParams;
  if (table === "email_journey_send" && init.method === "POST") {
    const row = JSON.parse(init.body!) as Row & { email_key: string; target: string };
    if (sends.some((s) => s.email_key === row.email_key && s.target === row.target))
      return json([], 201);
    const id = sends.length + 1;
    sends.push({ status: "claimed", claimed_at: new Date().toISOString(), ...row, id });
    return json([{ id }], 201);
  }
  if (table === "email_journey_send" && init.method) {
    const id = Number(by.get("id")!.slice(3));
    if (init.method === "DELETE") sends = sends.filter((s) => s.id !== id);
    else
      Object.assign(
        sends.find((s) => s.id === id)!,
        JSON.parse(init.body!)
      );
    return new Response(null, { status: 204 });
  }
  if (init.method) throw new Error(`fake db: ${init.method} ${table}`);
  if (table === "libido_blueprint_response") return json(select(surveys, by));
  if (table === "libido_blueprint_contact")
    return json(
      select(
        surveys.map((s) => ({ ...s.libido_blueprint_contact, libido_blueprint_response: s })),
        by
      ).sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))
    );
  if (table === "email_journey_send") return json(select(sends, by));
  if (table === "app_user") return json(restricted.includes(by.get("email")!.slice(3)) ? [{}] : []);
  if (table === "libido_blueprint_text")
    return texts ? json(by.get("offset") === "0" ? texts : []) : json({}, 500);
  throw new Error(`fake db: ${table}`);
}

const run = (auth = "Bearer cron") =>
  GET(new Request("http://localhost/api/cron/libido-emails", { headers: { authorization: auth } }));
/** Every hour's run from `from` to `to`, at :29, with what happens in between. */
async function hours(from: number, to: number, meanwhile: Record<number, () => void> = {}) {
  for (let h = from; h <= to; h++) {
    meanwhile[h]?.();
    vi.setSystemTime(START + h * HOUR);
    await run();
  }
}
/** What went out: hours after the start, the address and the email. */
const sent = () =>
  send.mock.calls.map(([m]) => [m.at, m.to, m.tags.find((t: Row) => t.name === "stage").value]);
const mails = () => send.mock.calls.map(([m]) => m);
const names = () => sent().map(([, , name]) => name);

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(START);
  vi.stubEnv("CRON_SECRET", "cron");
  vi.stubEnv("LIBIDO_BLUEPRINT_ENABLED", "true");
  vi.stubEnv("LIBIDO_BLUEPRINT_EMAILS", "true");
  vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://www.loveiq.org");
  vi.stubEnv("UNSUBSCRIBE_SECRET", "a-secret-for-the-report-links");
  for (const name of NAMES) switches.set(FOLLOW_UPS[name].flag, true);
  host.production = true;
  [surveys, sends, restricted, nextId] = [[], [], [], 0];
  shop.url = null;
  texts = ["C07-INTRO", "C07-SRC-MIND-MORE", "C07-RES-MIND-1", "C07-RES-MIND-2"]
    .concat("C07-PTR-MIND-TOUCH")
    .map((id) => ({ key: `report:${id}`, text: `Made up for ${id}.`, labels: null }));
  hits.clear();
  suppression.mockImplementation(async () => "clear");
  dead.mockImplementation(async () => false);
  send.mockImplementation(async (m: Row) => {
    m.at = Math.round((Date.now() - START) / HOUR);
    return { data: { id: "m1" }, error: null };
  });
  db.fetch.mockImplementation(fake);
  db.all.mockImplementation(async (path: string) => (await fake(path)).json());
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe("GET /api/cron/libido-emails", () => {
  it("answers only the scheduler", async () => {
    survey({ at: -3 });
    expect((await run("Bearer nope")).status).toBe(401);
    expect(db.fetch).not.toHaveBeenCalled();
  });

  it("sends nothing off production, nor while the test or its emails are off", async () => {
    survey({ at: -3 });
    host.production = false;
    expect(await (await run()).json()).toMatchObject({ skipped: true });
    host.production = true;
    for (const off of ["LIBIDO_BLUEPRINT_ENABLED", "LIBIDO_BLUEPRINT_EMAILS"]) {
      vi.stubEnv(off, "false");
      expect(await (await run()).json()).toEqual({ skipped: true, reason: "switched-off" });
      vi.stubEnv(off, "true");
    }
    expect(send).not.toHaveBeenCalled();
    expect(db.all).not.toHaveBeenCalled();
    // A switched-off run is still a run: silence would read as a stalled job.
    expect(recorded).toHaveBeenCalledTimes(2);
  });

  it("reads and sends nothing while the emails' own switches are off", async () => {
    switches.clear();
    survey({ at: -3 });
    await run();
    expect(db.all).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });

  it("writes to a reader once each, when Mark's board says", async () => {
    survey();
    await hours(0, 240);
    expect(sent()).toEqual([
      [3, "mia@example.com", "libido_full_report"],
      [24, "mia@example.com", "libido_choose_price"],
      [48, "mia@example.com", "libido_price_reminder"],
      [72, "mia@example.com", "libido_rest_of_report"],
      [96, "mia@example.com", "libido_chapter_teaser"],
      [144, "mia@example.com", "libido_still_yours"],
      [168, "mia@example.com", "libido_what_held_you_back"],
    ]);
    expect(sends.every((s) => s.status === "sent" && s.resend_id === "m1")).toBe(true);
  });

  it("opens the reader's own report, from Applied Psychometrics, with a way out", async () => {
    const s = survey();
    await hours(24, 24);
    const [mail] = mails();
    expect(mail.from).toBe("Applied Psychometrics <hello@appliedpsychometrics.org>");
    expect(mail.replyTo).toBe("hello@loveiq.org");
    expect(mail.subject).toBe("Mia, you decide what your full report is worth");
    for (const part of [mail.html, mail.text])
      expect(part).toContain(`https://www.loveiq.org${reportPathAgain(s)}?utm_source=email`);
    expect(mail.headers["List-Unsubscribe-Post"]).toBe("List-Unsubscribe=One-Click");
    expect(mail.headers["List-Unsubscribe"]).toMatch(
      /^<https:\/\/www\.loveiq\.org\/api\/libido-blueprint\/unsubscribe\?token=[^>]+>$/
    );
    expect(mail.headers["List-ID"]).toContain("appliedpsychometrics.org");
    expect(mail.tags).toEqual([
      { name: "template", value: "libido_choose_price" },
      { name: "stage", value: "libido_choose_price" },
      { name: "journey", value: "libido_blueprint" },
      { name: "sub", value: s.id },
    ]);
  });

  it("says yesterday only of the day before, in Berlin", async () => {
    survey();
    await hours(24, 24);
    expect(mails()[0].text).toContain("Yesterday you invested");
    // A run made up in the small hours: the survey was the day before yesterday.
    survey({ email: "late@example.com", at: 12.5 });
    await hours(42, 42);
    expect(mails()[1].text).toContain("You invested");
    // The reminder speaks of the email before it, sent 18 hours ago.
    sends.push({
      id: 99,
      email_key: "libido_choose_price",
      target: `libido:${survey({ email: "ann@example.com", at: 0 }).id}`,
      status: "sent",
      claimed_at: new Date(START + 30 * HOUR).toISOString(),
    });
    await hours(48, 48);
    expect(mails().at(-1).text).toContain("Yesterday we wrote");
  });

  it("says how long the survey took, unless a pause was in it", async () => {
    for (const minutes of [2, 3, 30, 31, 190])
      survey({ email: `m${minutes}@example.com`, minutes });
    survey({ email: "unknown@example.com" }).consent_at = null;
    await hours(24, 24);
    const said = Object.fromEntries(
      mails()
        .filter((m) => /decide what/.test(m.subject))
        .map((m) => [m.to, /invested (\d+) minutes/.exec(m.text)?.[1]])
    );
    expect(said).toStrictEqual({
      "m2@example.com": undefined,
      "m3@example.com": "3",
      "m30@example.com": "30",
      "m31@example.com": undefined,
      "m190@example.com": undefined,
      "unknown@example.com": undefined,
    });
  });

  it("makes up a missed run for six hours, then lets that email go", async () => {
    survey();
    await hours(8, 23);
    expect(sent()).toEqual([[8, "mia@example.com", "libido_full_report"]]);
    survey({ email: "ann@example.com", at: 30 });
    await hours(39, 40);
    expect(sent()).toHaveLength(1);
  });

  it("goes to every reader, hints or not, but to nobody who works here or left our lists", async () => {
    survey({ email: "no@example.com", hints: false });
    survey({ email: "ann@loveiq.org" });
    survey({ email: "out@example.com" });
    survey({ email: "unread@example.com" });
    survey({ email: "frozen@example.com" });
    restricted = ["frozen@example.com"];
    suppression.mockImplementation(async (email) =>
      email === "out@example.com"
        ? "suppressed"
        : email === "unread@example.com"
          ? "unknown"
          : "clear"
    );
    await hours(0, 24);
    expect(sent()).toEqual([
      [3, "no@example.com", "libido_full_report"],
      [24, "no@example.com", "libido_choose_price"],
    ]);
    expect(sends).toHaveLength(2);
  });

  it("goes nowhere once the survey was erased, or when the link no longer opens the report", async () => {
    const erased = survey();
    erased.report_token_hash = null;
    survey({ email: "ann@example.com" }).report_token_hash = "of another secret";
    await hours(0, 160);
    expect(send).not.toHaveBeenCalled();
  });

  it("stops the moment they buy, and goes on by the purchase's clock", async () => {
    const s = survey();
    await hours(0, 240, { 40: () => pay(s, 39.5) });
    expect(sent()).toEqual([
      [3, "mia@example.com", "libido_full_report"],
      [24, "mia@example.com", "libido_choose_price"],
      [64, "mia@example.com", "libido_back_into_report"],
      [112, "mia@example.com", "libido_invite_friend"],
      [160, "mia@example.com", "libido_invite_again"],
      [208, "mia@example.com", "libido_trustpilot_review"],
    ]);
  });

  it("doesn't take a checkout left open for a purchase", async () => {
    const s = survey();
    await hours(0, 60, { 1: () => s.libido_blueprint_payment.push({ status: "pending" }) });
    expect(names()).toEqual(["libido_full_report", "libido_choose_price", "libido_price_reminder"]);
  });

  it("asks a buyer who got their money back for a review as well, and writes nothing else", async () => {
    const s = survey();
    await hours(0, 240, {
      10: () => pay(s, 9.5),
      20: () => {
        s.libido_blueprint_payment[0]!.status = "refunded";
        s.unlocked_at = null;
      },
    });
    expect(names()).toEqual(["libido_full_report", "libido_trustpilot_review"]);
  });

  it("counts from the payment that stands", async () => {
    const twice = survey({ email: "ann@example.com" });
    pay(twice, 1);
    twice.libido_blueprint_payment[0]!.status = "refunded";
    pay(twice, 9);
    await hours(0, 60);
    expect(sent()).toEqual([[33, "ann@example.com", "libido_back_into_report"]]);
  });

  it("leaves test payments out", async () => {
    const s = survey();
    pay(s, 1, { is_test: true });
    await hours(0, 60);
    expect(send).not.toHaveBeenCalled();
  });

  it("after a retake, is about the newest report only, and never comes twice", async () => {
    const first = survey();
    let retake!: typeof first;
    await hours(0, 300, { 30: () => (retake = survey({ at: 29.5 })) });
    expect(sent().map(([at, , name]) => [at, name])).toEqual([
      [3, "libido_full_report"],
      [24, "libido_choose_price"],
      // From here on by the retake's clock: the price reminder a day after its email, …
      [78, "libido_price_reminder"],
      [102, "libido_rest_of_report"],
      [126, "libido_chapter_teaser"],
      [174, "libido_still_yours"],
      [198, "libido_what_held_you_back"],
    ]);
    for (const mail of mails().slice(2)) expect(mail.text).toContain(reportPathAgain(retake)!);
  });

  it("sells nothing to someone who bought before", async () => {
    const bought = survey({ email: "ann@example.com", at: 200 });
    pay(bought, 200);
    await hours(201, 400, { 260: () => survey({ email: "ann@example.com", at: 259.5 }) });
    expect(names()).toEqual([
      "libido_back_into_report",
      "libido_invite_friend",
      "libido_invite_again",
      "libido_trustpilot_review",
    ]);
  });

  it("reminds of the price only after the email it speaks of went out", async () => {
    survey();
    await hours(31, 60);
    expect(send).not.toHaveBeenCalled();
    survey({ email: "ann@example.com", at: 76 });
    send.mockResolvedValueOnce({
      data: null,
      error: { name: "Rejected", message: "", statusCode: 400 },
    });
    await hours(103, 130);
    expect(send).toHaveBeenCalledTimes(1);
    // Passed over, which is no failure.
    expect(recorded.mock.calls.filter((c) => c[2] === "error")).toHaveLength(1);
  });

  it("keeps back whom the holdout draws, on this report and a retake", async () => {
    const drawn = Array.from(
      { length: 900 },
      (_, i) => `99999999-2222-4333-8444-${100_000_000_000 + i}`
    ).filter((id) => NAMES.every((n) => isHeldOut(n, id) === (n === "libido_full_report")));
    survey({ id: drawn[0]! });
    await hours(0, 100, { 20: () => survey({ at: 19.5 }) });
    expect(names()).not.toContain("libido_full_report");
    expect(sends.filter((s) => s.email_key === "libido_full_report")).toEqual([
      expect.objectContaining({ target: `libido:${drawn[0]}`, status: "held" }),
    ]);
  });

  it("sends the others while the sample's sentences can't be read", async () => {
    texts = null;
    // Far enough on that no text read by another test is still kept.
    survey({ at: 9_000 });
    survey({ email: "ann@example.com", at: 9_093 });
    vi.setSystemTime(START + 9_096 * HOUR);
    const body = await (await run()).json();
    expect(names()).toEqual(["libido_full_report"]);
    expect(body).toMatchObject({ sent: 1, failed: 1 });
    // Nothing was claimed, so the next run can still send it.
    expect(sends.map((s) => s.email_key)).toEqual(["libido_full_report"]);
  });

  it("sends none without its way out", async () => {
    vi.stubEnv("UNSUBSCRIBE_SECRET", "");
    vi.stubEnv("SHARE_VERIFY_SECRET", "another-secret-of-enough-letters");
    survey({ at: -3 });
    await run();
    expect(send).not.toHaveBeenCalled();
    expect(sends).toEqual([]);
    expect(recorded.mock.calls[0]![2]).toBe("error");
  });

  it("tries again only what Amazon was too busy for", async () => {
    survey({ at: -3 });
    survey({ email: "ann@example.com", at: -3 });
    send
      .mockResolvedValueOnce({
        data: null,
        error: { name: "Throttling", message: "", statusCode: 429 },
      })
      .mockResolvedValueOnce({
        data: null,
        error: { name: "Rejected", message: "", statusCode: 400 },
      });
    await run();
    await hours(1, 2);
    expect(mails().map((m) => m.to)).toEqual([
      "mia@example.com",
      "ann@example.com",
      "mia@example.com",
    ]);
    expect(recorded.mock.calls.map((c) => c[2])).toEqual(["error", "success", "success"]);
  });

  it("sends one mailbox three a day at most, however its address is written", async () => {
    // Nobody checks an address: with +tags, a script could fill one person's inbox through us.
    for (const email of ["mia@gmail.com", "m.ia+1@gmail.com", "mia+2@gmail.com", "Mia+3@gmail.com"])
      survey({ email: email.toLowerCase(), at: -3 });
    survey({ email: "ann@gmail.com", at: -3 });
    await hours(0, 6);
    const to = sent().map(([, address]) => address);
    expect(to.filter((address) => address === "ann@gmail.com")).toHaveLength(1);
    expect(to).toHaveLength(1 + 3);
  });

  it("writes nobody's address or link in a log", async () => {
    survey({ at: -3 });
    send.mockResolvedValueOnce({
      data: null,
      error: { name: "MessageRejected", message: "Not verified: mia@example.com", statusCode: 400 },
    });
    await run();
    const lines = JSON.stringify(
      [log, recorded]
        .map((l) => JSON.stringify(l))
        .concat(
          JSON.stringify(Object.values(log).flatMap((f) => f.mock.calls)),
          JSON.stringify(recorded.mock.calls)
        )
    );
    expect(lines).toContain("MessageRejected");
    expect(lines).not.toMatch(/mia@|\/report\//);
  });

  it("stops at its time budget and says so, and an unreadable table fails the run", async () => {
    survey({ at: -3 });
    survey({ email: "ann@example.com", at: -3 });
    send.mockImplementationOnce(async () => {
      vi.setSystemTime(START + 21_000);
      return { data: { id: "m1" }, error: null };
    });
    expect(await (await run()).json()).toMatchObject({ sent: 1, stoppedEarly: true });
    // Those left over wait an hour, and six at most: silence would lose their emails unseen.
    expect(recorded.mock.calls[0]!.slice(2)).toEqual([
      "error",
      expect.stringContaining("stopped at the budget"),
    ]);
    expect(log.error).toHaveBeenCalledTimes(1);
    db.all.mockResolvedValue(null);
    vi.setSystemTime(START + HOUR);
    await run();
    expect(recorded.mock.calls[1]![2]).toBe("error");
  });
});

describe("the founders' call", () => {
  const PAGE = "https://calendar.example/mark-and-marcus";
  beforeEach(() => {
    switches.clear();
    switches.set("email_libido_u4", true);
    vi.stubEnv("LIBIDO_FOUNDER_CALL_URL", PAGE);
  });

  it("is offered on day 5, by Mark and Marcus, with their booking page", async () => {
    const s = survey();
    const bought = survey({ email: "ann@example.com" });
    pay(bought, 100);
    await hours(100, 140);
    expect(sent()).toEqual([[120, "mia@example.com", "libido_founder_call"]]);
    const [mail] = mails();
    expect(mail.from).toBe(
      // "Mark & Marcus · Applied Psychometrics", as an email's header writes what isn't plain ASCII.
      "=?UTF-8?Q?Mark_=26_Marcus_=C2=B7?= Applied Psychometrics <hello@appliedpsychometrics.org>"
    );
    // "Reply to this email": someone reads that inbox.
    expect(mail.replyTo).toBe("hello@loveiq.org");
    for (const part of [mail.html, mail.text]) {
      expect(part).toContain(PAGE);
      expect(part).toContain(reportPathAgain(s)!);
    }
  });

  it.each([undefined, "", "http://calendar.example/x", "calendar.example/x"])(
    "is offered to nobody without a booking page (%s)",
    async (page) => {
      vi.stubEnv("LIBIDO_FOUNDER_CALL_URL", page);
      survey();
      await hours(119, 126);
      expect(db.all).not.toHaveBeenCalled();
      expect(send).not.toHaveBeenCalled();
    }
  );

  it("is offered to so many readers a week, those it is kept from not counted", async () => {
    const heldBack = Array.from(
      { length: 400 },
      (_, i) => `77777777-2222-4333-8444-${100_000_000_000 + i}`
    ).filter((id) => isHeldOut("libido_founder_call", id));
    for (const id of heldBack.slice(0, 5)) survey({ id, email: `${id}@example.com` });
    for (let i = 0; i < FOUNDER_CALLS_A_WEEK + 3; i++)
      survey({ email: `r${i}@example.com`, at: 0.1 });
    // Another email's sends take no place, …
    for (let i = 0; i < FOUNDER_CALLS_A_WEEK; i++)
      sends.push({
        id: 1_000 + i,
        email_key: "libido_full_report",
        target: `libido:other-${i}`,
        status: "claimed",
        claimed_at: new Date(START + 119 * HOUR).toISOString(),
      });
    // … nor does one that Amazon refuses.
    send.mockResolvedValueOnce({
      data: null,
      error: { name: "Rejected", message: "", statusCode: 400 },
    });
    await hours(120, 126);
    const count = (status: string) => sends.filter((s) => s.status === status).length;
    expect([count("sent"), count("failed"), count("held")]).toEqual([FOUNDER_CALLS_A_WEEK, 1, 5]);
    // Within the week there's no place left; after it there is.
    survey({ email: "soon@example.com", at: 120 });
    survey({ email: "later@example.com", at: 170 });
    await hours(127, 300);
    expect(sent().at(-1)).toEqual([290, "later@example.com", "libido_founder_call"]);
    expect(sent().some(([, to]) => to === "soon@example.com")).toBe(false);
  });
});

describe("the State of Desire code", () => {
  beforeEach(() => {
    switches.clear();
    switches.set("email_libido_sd", true);
    shop.url = "https://shop.example/state-of-desire";
    vi.stubEnv("STRIPE_COUPON_STATE_OF_DESIRE", "sod_5");
    stripe.create.mockImplementation(async ({ code }) => ({ id: "promo_1", code }));
    slack.postJourneyMessage.mockResolvedValue({ channel: "C1", ts: "1.1" });
  });
  const ticked = (a: Parameters<typeof newSurvey>[0] = {}) =>
    survey({ hints: false, ticked: true, ...a });

  it("is one of their own, for whoever ticked, minutes after the report's email", async () => {
    ticked({ at: -0.1 });
    survey({ email: "ann@example.com", at: -0.1 });
    await run();
    expect(send).not.toHaveBeenCalled();
    // Not on the second: Stripe takes whole ones only.
    vi.setSystemTime(START + HOUR + 123);
    await run();
    await hours(2, 12);
    expect(sent()).toEqual([[1, "mia@example.com", "libido_state_of_desire"]]);
    expect(stripe.create).toHaveBeenCalledTimes(1);
    const { code, ...rest } = stripe.create.mock.calls[0]![0];
    // The email says 18 January: the code works until that day is over, wherever they are.
    expect(rest).toEqual({
      promotion: { type: "coupon", coupon: "sod_5" },
      max_redemptions: 1,
      expires_at: Date.parse("2027-01-19T11:00:00Z") / 1000,
    });
    const [mail] = mails();
    for (const part of [mail.html, mail.text]) {
      expect(part).toContain(code);
      expect(part).toContain("valid until 18 January 2027");
      expect(part).toContain("https://shop.example/state-of-desire?utm_source=email");
      expect(part).not.toContain("/report/");
    }
    expect(mail.from).toBe("Applied Psychometrics <hello@appliedpsychometrics.org>");
    expect(mail.headers["List-Unsubscribe"]).toContain("/api/libido-blueprint/unsubscribe?token=");
    expect(sends).toEqual([expect.objectContaining({ status: "sent", resend_id: "m1" })]);
    expect(slack.postJourneyMessage).not.toHaveBeenCalled();
  });

  it("isn't for a tick from before its switch went on: Mark had those", async () => {
    ticked({ at: -24 });
    await hours(0, 12);
    expect(send).not.toHaveBeenCalled();
  });

  it("says so when it can't read who ticked", async () => {
    ticked();
    db.all.mockResolvedValue(null);
    vi.setSystemTime(START + HOUR);
    await run();
    expect(recorded.mock.calls[0]![2]).toBe("error");
  });

  it("comes once per person, and not on top of the one Mark was asked for", async () => {
    ticked();
    ticked({ at: 2 });
    const asked = ticked({ email: "ann@example.com" });
    sends.push({
      id: 99,
      email_key: "libido_state_of_desire",
      target: `libido:${asked.id}`,
      status: "claimed",
    });
    await hours(1, 12);
    expect(sent()).toEqual([[1, "mia@example.com", "libido_state_of_desire"]]);
  });

  it("makes three a day at most for one mailbox, however its address is written", async () => {
    for (const tag of ["", "+1", "+2", "+3", "+4"]) ticked({ email: `mia${tag}@gmail.com` });
    await hours(1, 7);
    expect(stripe.create).toHaveBeenCalledTimes(3);
    expect(send).toHaveBeenCalledTimes(3);
    expect(slack.postJourneyMessage).not.toHaveBeenCalled();
  });

  it("leaves its reader's follow-ups their place in the day", async () => {
    for (const name of NAMES) switches.set(FOLLOW_UPS[name].flag, true);
    ticked({ hints: true });
    await hours(1, 24);
    expect(sent().map(([at, , name]) => [at, name])).toEqual([
      [1, "libido_state_of_desire"],
      [3, "libido_full_report"],
      [24, "libido_choose_price"],
    ]);
  });

  it("goes to a reader who left our lists too: they asked for this one", async () => {
    ticked();
    suppression.mockResolvedValue("suppressed");
    await hours(1, 2);
    expect(sent()).toEqual([[1, "mia@example.com", "libido_state_of_desire"]]);
  });

  it("goes to nobody who works here, whose address is dead or who froze their data", async () => {
    ticked({ email: "eman@loveiq.org" });
    ticked({ email: "dead@example.com" });
    ticked({ email: "frozen@example.com" });
    restricted = ["frozen%40example.com", "frozen@example.com"];
    dead.mockImplementation(async (email) => email === "dead@example.com");
    await hours(1, 12);
    expect(send).not.toHaveBeenCalled();
    expect(stripe.create).not.toHaveBeenCalled();
    expect(slack.postJourneyMessage).not.toHaveBeenCalled();
  });

  it.each([
    ["Stripe makes no code", () => stripe.create.mockRejectedValue(new Error("down"))],
    [
      "Amazon refuses the email",
      () =>
        send.mockResolvedValue({
          data: null,
          error: { name: "Rejected", message: "", statusCode: 400 },
        }),
    ],
    [
      "Amazon is too busy",
      () =>
        send.mockResolvedValue({
          data: null,
          error: { name: "Throttling", message: "", statusCode: 429 },
        }),
    ],
    ["there is no way out to give", () => vi.stubEnv("UNSUBSCRIBE_SECRET", "")],
  ])("asks Mark once when %s", async (_why, breaks) => {
    breaks();
    ticked();
    await hours(1, 12);
    expect(send.mock.calls.length).toBeLessThanOrEqual(1);
    expect(slack.postJourneyMessage).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(slack.postJourneyMessage.mock.calls[0]![0].blocks)).toContain(
      "send the 5€ code to `mia@example.com`"
    );
  });

  it.each([
    ["its switch", () => switches.clear()],
    ["the report's page", () => (shop.url = null)],
    ["the coupon", () => vi.stubEnv("STRIPE_COUPON_STATE_OF_DESIRE", "")],
  ])("reads and sends nothing without %s", async (_what, without) => {
    without();
    ticked();
    await hours(1, 3);
    expect(db.all).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });
});
