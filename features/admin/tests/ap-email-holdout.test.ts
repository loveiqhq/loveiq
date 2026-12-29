import { beforeEach, describe, expect, it, vi } from "vitest";

const mockSupabaseFetch = vi.fn();
const mockFetchAllRows = vi.fn();
vi.mock("@features/admin/server/supabase", () => ({
  supabaseFetch: (...args: unknown[]) => mockSupabaseFetch(...args),
  fetchAllRows: (...args: unknown[]) => mockFetchAllRows(...args),
}));

import {
  fetchHoldout,
  holdoutTable,
  type HoldoutReader,
} from "@features/admin/server/ap/email-holdout";
import { EMAILS, LIBIDO_HELD_OUT } from "@features/admin/server/ap/email-registry";
import { clearTeamCache } from "@features/admin/server/ap/team";
import { HELD_OUT_EMAILS } from "@features/email-journeys/logic/holdout";

type Row = Record<string, unknown>;

/** What each table answers; a read by ids gets only those ids' rows, as PostgREST would. */
let db: Record<string, Row[] | null>;
const reads = () => mockFetchAllRows.mock.calls.map((c) => c[0] as string);
const readsOf = (table: string) => reads().filter((p) => p.startsWith(`/rest/v1/${table}?`));

beforeEach(() => {
  vi.clearAllMocks();
  clearTeamCache();
  db = { email_journey_send: [], survey_submission: [], personal_report: [], payment: [] };
  mockFetchAllRows.mockImplementation(async (path: string) => {
    const [table, query] = path.replace("/rest/v1/", "").split("?") as [string, string];
    const rows = db[table];
    if (!rows) return null;
    const by = /(?:^|&)(id|survey_submission_id|personal_report_id)=in\.\(([^)]*)\)/.exec(query);
    if (!by) return rows;
    const ids = new Set(by[2]!.split(","));
    return rows.filter((r) => ids.has(String(r[by[1]!])));
  });
  mockSupabaseFetch.mockResolvedValue({ ok: true, json: async () => [{ id: 900 }] });
});

const AT = "2026-12-20T08:56:00Z";
/** A month on: every reader's 7 days are over. */
const NOW = new Date("2027-01-20T08:00:00Z");
const holdout = (now = NOW) => fetchHoldout("2026-12-18", "2026-12-24", now);
const later = (hours: number) => new Date(Date.parse(AT) + hours * 3_600_000).toISOString();

/** A reader of one email: their row in its log, their survey and their report. */
function reader(id: number, email: string, status: "sent" | "held", over: Row = {}): void {
  db.email_journey_send!.push({
    email_key: email,
    status,
    claimed_at: AT,
    survey_submission_id: id,
  });
  db.survey_submission!.push({ id, user_id: id, utm_tracker: null, ...over });
  db.personal_report!.push({ id: 5000 + id, survey_submission_id: id });
}
const pays = (id: number, plan: string, hours: number) =>
  db.payment!.push({
    personal_report_id: 5000 + id,
    plan,
    payment_date_time: later(hours),
    created_date_time: later(hours),
  });

describe("the holdout's readers (fetchHoldout)", () => {
  it("reads each held-out email's sent and held rows in the Berlin days, and nothing more when none", async () => {
    expect(await holdout()).toEqual([]);
    expect(reads()).toEqual([
      `/rest/v1/email_journey_send?email_key=in.(${[...HELD_OUT_EMAILS, ...LIBIDO_HELD_OUT].join(",")})&status=in.(sent,held)` +
        "&claimed_at=gte.2026-12-17T23:00:00.000Z&claimed_at=lt.2026-12-24T23:00:00.000Z" +
        "&select=email_key,status,claimed_at,survey_submission_id,target&order=id.asc",
    ]);
    expect(mockSupabaseFetch).not.toHaveBeenCalled();
  });

  it("counts a purchase of what the email sells, in the 7 days from the hour it went or would have gone", async () => {
    reader(1, "price_reminder", "sent");
    pays(1, "initial", 48);
    reader(2, "price_reminder", "held");
    pays(2, "initial", 7 * 24);
    reader(3, "price_reminder", "held");
    pays(3, "full_report", 5);
    reader(4, "rest_of_your_report", "held");
    pays(4, "all_reports", 7 * 24 - 1);
    reader(5, "chapter_teaser", "sent");
    pays(5, "full_report", -1);
    reader(6, "credit_reminder", "sent");
    pays(6, "full_report", 0);
    expect(await holdout()).toEqual([
      { email: "price_reminder", held: false, over: true, bought: true },
      { email: "price_reminder", held: true, over: true, bought: false },
      { email: "price_reminder", held: true, over: true, bought: false },
      { email: "rest_of_your_report", held: true, over: true, bought: true },
      { email: "chapter_teaser", held: false, over: true, bought: false },
      { email: "credit_reminder", held: false, over: true, bought: true },
    ]);
    // Only a paid purchase: no EUR 0 choice, test payment or refunded one.
    const [payments] = readsOf("payment");
    for (const part of ["is_test=is.false", "status=eq.succeeded", "amount=gt.0"])
      expect(payments).toMatch(new RegExp(`[?&]${part}&`));
  });

  // Its readers have no LoveIQ survey: the claim names their report.
  it("reads a Libido Blueprint reader by the report the email is about, sent and kept back alike", async () => {
    const report = (n: number) => `0000000${n}-0000-4000-8000-000000000000`;
    const libido = (
      n: number,
      status: "sent" | "held",
      payments: Row[] = [],
      email = "a@b.example"
    ) => {
      db.email_journey_send!.push({
        email_key: "libido_price_reminder",
        status,
        claimed_at: AT,
        survey_submission_id: null,
        target: `libido:${report(n)}`,
      });
      (db.libido_blueprint_response ??= []).push({
        id: report(n),
        libido_blueprint_contact: { email },
        libido_blueprint_payment: payments,
      });
    };
    const paid = (hours: number, over: Row = {}): Row => ({
      is_test: false,
      status: "paid",
      amount_paid_cents: 699,
      paid_at: later(hours),
      ...over,
    });
    reader(1, "price_reminder", "sent");
    pays(1, "initial", 1);
    libido(1, "sent", [paid(0)]);
    libido(2, "held", [paid(7 * 24 - 1)]);
    libido(3, "held", [paid(7 * 24)]);
    libido(4, "sent", [paid(1, { amount_paid_cents: 0 })]);
    libido(5, "held", [paid(1, { is_test: true })]);
    libido(6, "sent", [paid(1)], "mb@loveiq.org");
    const read = await holdout();
    expect(read.filter((r) => r.email === "libido_price_reminder")).toEqual([
      { email: "libido_price_reminder", held: false, over: true, bought: true },
      { email: "libido_price_reminder", held: true, over: true, bought: true },
      { email: "libido_price_reminder", held: true, over: true, bought: false },
      { email: "libido_price_reminder", held: false, over: true, bought: false },
    ]);
    // Next to LoveIQ's reader, whose own tables are asked for their survey alone.
    expect(read[0]).toEqual({ email: "price_reminder", held: false, over: true, bought: true });
    expect(readsOf("survey_submission")[0]).toContain("?id=in.(1)&");
    db.libido_blueprint_response = null;
    await expect(holdout()).rejects.toThrow(/Libido Blueprint/);
  });

  it("dates a payment without its own time by when it was written", async () => {
    reader(1, "price_reminder", "sent");
    pays(1, "initial", 3);
    db.payment![0]!.payment_date_time = null;
    expect((await holdout())[0]!.bought).toBe(true);
  });

  it("knows whose 7 days are over: to the minute, and not a minute before", async () => {
    reader(1, "price_reminder", "sent");
    const over = async (now: string) => (await holdout(new Date(now)))[0]!.over;
    expect(await over("2026-12-27T08:55:00Z")).toBe(false);
    expect(await over("2026-12-27T08:56:00Z")).toBe(true);
  });

  it("leaves out the team and our own probes", async () => {
    reader(1, "price_reminder", "sent");
    reader(2, "price_reminder", "held", { user_id: 900 });
    reader(3, "price_reminder", "held", { utm_tracker: '{"utm_medium":"probe"}' });
    reader(4, "price_reminder", "held", { utm_tracker: '{"utm_source":"prod-e2e-check"}' });
    reader(5, "price_reminder", "held", { utm_tracker: "not json" });
    expect(await holdout()).toEqual([
      { email: "price_reminder", held: false, over: true, bought: false },
      { email: "price_reminder", held: true, over: true, bought: false },
    ]);
  });

  it("reads many readers in groups of 100, each reader's buys their own", async () => {
    for (let i = 1; i <= 250; i++) reader(i, "price_reminder", i % 5 === 0 ? "held" : "sent");
    pays(101, "initial", 1);
    pays(250, "initial", 1);
    const readers = await holdout();
    expect(readers).toHaveLength(250);
    expect(readers.flatMap((r, i) => (r.bought ? [[i + 1, r.held]] : []))).toEqual([
      [101, false],
      [250, true],
    ]);
    for (const table of ["survey_submission", "personal_report", "payment"])
      expect(readsOf(table), table).toHaveLength(3);
  });

  it("fails when any table can't be read, never counting it as nobody bought", async () => {
    for (const table of ["email_journey_send", "survey_submission", "personal_report", "payment"]) {
      db = { email_journey_send: [], survey_submission: [], personal_report: [], payment: [] };
      reader(1, "price_reminder", "sent");
      db[table] = null;
      await expect(holdout(), table).rejects.toThrow(new RegExp(table));
    }
    db = { email_journey_send: [], survey_submission: [], personal_report: [], payment: [] };
    reader(1, "price_reminder", "sent");
    clearTeamCache();
    mockSupabaseFetch.mockResolvedValue({ ok: false, status: 500 });
    await expect(holdout()).rejects.toThrow(/ap_team_user/);
  });
});

describe("the comparison (holdoutTable)", () => {
  const group = (
    email: string,
    held: boolean,
    n: number,
    bought: number,
    over = true
  ): HoldoutReader[] =>
    Array.from({ length: n }, (_, i) => ({ email, held, over, bought: i < bought }));
  /** One email's row: sent readers and buyers, then kept-back readers and buyers. */
  const row = (sent: [number, number], held: [number, number]) =>
    holdoutTable([
      ...group("price_reminder", false, ...sent),
      ...group("price_reminder", true, ...held),
    ]).rows[0]!;
  const says = (sent: [number, number], held: [number, number]) => row(sent, held).values.at(-1);

  it("has a row for each email with a holdout, by its name on this page and what it sells", () => {
    const { columns, rows } = holdoutTable([]);
    expect(columns.map((c) => c.label)).toEqual([
      "Email",
      "Goal",
      "Sent",
      "Bought with it",
      "Rate with it",
      "Kept back",
      "Bought without it",
      "Rate without it",
      "Result",
    ]);
    const ours = [
      ["Price reminder", "Buy the Core Archetype"],
      ["The rest of your report", "Buy the full report"],
      ["A chapter from your full report", "Buy the full report"],
      ["Your €10 credit", "Buy the full report"],
    ];
    expect(rows.map((r) => [r.label, r.values[0]])).toEqual([
      ...ours,
      ["Libido Blueprint I2: What the full report opens", "Buy the full report"],
      ["Libido Blueprint I4: The rest is still waiting", "Buy the full report"],
      ["Libido Blueprint U2: The rest of your report", "Buy the full report"],
      ["Libido Blueprint U3: A chapter from a sample report", "Buy the full report"],
      ["Libido Blueprint U5: Still your price", "Buy the full report"],
    ]);
    // Assessment A's own page: its emails only.
    expect(holdoutTable([], "assessment").rows.map((r) => [r.label, r.values[0]])).toEqual(ours);
    for (const r of rows) {
      expect(r.values.slice(1)).toEqual([0, 0, null, 0, 0, null, "None in this range"]);
      expect(r.muted).toBe(true);
    }
  });

  it("puts the readers who got it next to those who didn't, each with its own rate", () => {
    const r = row([40, 4], [10, 2]);
    expect(r.values.slice(1, 7)).toEqual([40, 4, 0.1, 10, 2, 0.2]);
    expect(r.muted).toBeFalsy();
  });

  // As Conversions under Every email: a younger reader can't have missed the goal yet.
  it("lists every reader, and counts who bought only among those whose 7 days are over", () => {
    const { values } = holdoutTable([
      ...group("price_reminder", false, 40, 4),
      ...group("price_reminder", false, 8, 3, false),
      ...group("price_reminder", true, 10, 1),
      ...group("price_reminder", true, 2, 2, false),
    ]).rows[0]!;
    expect(values.slice(1)).toEqual([
      48,
      4,
      0.1,
      12,
      1,
      0.1,
      "Too early: 10 of 30 kept-back readers so far",
    ]);
  });

  it("calls nothing until both groups have 30 readers, then 5 who bought and 5 who didn't", () => {
    expect(says([40, 4], [9, 2])).toBe("Too early: 9 of 30 kept-back readers so far");
    expect(says([12, 4], [40, 2])).toBe("Too early: 12 of 30 sent readers so far");
    expect(says([1, 1], [0, 0])).toBe("Too early: 0 of 30 kept-back readers so far");
    expect(says([400, 40], [100, 4])).toBe(
      "Too early: each group needs 5 who bought and 5 who didn’t"
    );
  });

  it("says which way a real gap goes, and when chance could explain it", () => {
    expect(says([400, 80], [100, 5])).toBe("More buy with it");
    expect(says([400, 20], [100, 20])).toBe("Fewer buy with it");
    expect(says([400, 44], [100, 10])).toBe("No clear difference yet");
  });

  it("can read the goal of every email with a holdout", () => {
    for (const stage of [...HELD_OUT_EMAILS, ...LIBIDO_HELD_OUT]) {
      const def = EMAILS.find((d) => d.stages.includes(stage));
      expect(["buy_core", "buy_full"], stage).toContain(def?.goalKind);
    }
  });
});
