/**
 * AP-Analytics, Reports › Libido Blueprint: the survey and its paid report (features/libido-blueprint),
 * read from their own tables, never ap_facts. Counts only: a details email is read here to leave the
 * team out and goes no further, and no name or survey answer is read at all.
 *
 * The company site's cookie answers are the one read from another table (cookie-consent.ts).
 *
 * How far people get before and after the survey is sent is libido_blueprint_step's rows (the browser
 * sends one for everyone, cookies or not). They name nobody, so the team's own can't be left out of
 * them.
 *
 * Two clocks, as on AP's other pages: what a reader does after their survey (a report unlocked, the
 * newsletter, a retake, the requests on the report's last pages) counts over the surveys finished in
 * the range, whenever it happened, and so does what an ad brought in; money counts when it moved, a
 * checkout on the day it started and a payment on the day it was paid. The team's own runs are left out
 * whole: a details email of ours
 * (ADMIN_TEST_EMAIL_REGEX, @loveiq.org by default) or a payment made with one (is_test).
 *
 * The tables come with the launch (staging only until then): on a database without them the page
 * says so rather than failing.
 */
import { HELD_BACK } from "@features/libido-blueprint/logic/heldBack";
import { LIBIDO_MENU, LIBIDO_PRICE_OPTIONS } from "@features/libido-blueprint/logic/payment";
import { LIBIDO_STEPS, type LibidoStepName } from "@features/libido-blueprint/logic/steps";
import type { RequestKind } from "@features/libido-blueprint/server/store";
import { isStaffEmail } from "@shared/env/staff-email";
import { COMPANY_SITE } from "@shared/env/company-site";
import { reportingDay } from "@shared/time/reporting-day";

import { countRows, fetchAllRows, supabaseFetch } from "../supabase";
import { head, type Column, type PageHead, type Table, type Tile } from "./common";
import { cookieAnswers, type CookieDay } from "./cookie-consent";
import { GOAL_DAYS } from "./email-registry";
import { bucketCaption, comparisonRange, trendBuckets, windowOf, type ApFilters } from "./filters";
import { fmt, type GoodWhen, type Unit } from "./format";
import { ratio, sameAge } from "./metrics";

/** A survey finished in the window, the team's left out. */
export interface LibidoSurvey {
  /** The Berlin day it was finished. */
  day: string;
  /** When a payment opened its full report; null while locked (a full refund or a dispute locks it). */
  unlockedAt: string | null;
  retake: boolean;
  newsletter: boolean;
  /** Ticked the State of Desire offer, so a 5€ code is owed (each tick is a Slack line too). */
  stateOfDesire: boolean;
  /** The kinds of its requests still on. */
  requests: string[];
  /** The answer to "What held you back?", our last email's question. */
  heldBack: string | null;
  /** What brought the visit that finished it, as LibidoStep's. */
  source: string | null;
  campaign: string | null;
  wentToCheckout: boolean;
  /** What its payments settled so far, the refunded ones left out. */
  paidCents: number;
}

/** A checkout started or paid in the window, the team's left out. */
export interface LibidoCheckout {
  /** Its report (libido_blueprint_response.id). */
  report: string;
  /** The Berlin day it started. */
  startDay: string;
  /** The Berlin day it was paid; null when never confirmed. */
  paidDay: string | null;
  status: string;
  option: string | null;
  /** What Stripe settled (amount_paid_cents), 0 until paid. */
  paidCents: number;
}

/** The start page shown, or a survey started ("I agree"): one row per visitor and Berlin day. */
export interface LibidoStep {
  day: string;
  started: boolean;
  /** The link's utm_source, else the site it was on (LibidoBlueprintSurvey's cameFrom); null: neither. */
  source: string | null;
  campaign: string | null;
}

/** The steps after a survey's start: counted, not read, as nothing asks for their sources. */
const LATER_STEPS = LIBIDO_STEPS.slice(2);

export interface LibidoReads {
  steps: LibidoStep[];
  /** How many got to each later step in the range. */
  reached: Partial<Record<LibidoStepName, number>>;
  surveys: LibidoSurvey[];
  checkouts: LibidoCheckout[];
}

/** What tells a run as the team's, embedded beside every row read. */
interface TeamMarks {
  libido_blueprint_contact: { email: string | null } | null;
  libido_blueprint_payment: Array<{ is_test: boolean }>;
}
interface ResponseRow extends TeamMarks {
  created_at: string;
  unlocked_at: string | null;
  previous_response_id: string | null;
  utm_source: string | null;
  utm_campaign: string | null;
  libido_blueprint_payment: Array<{
    is_test: boolean;
    status: string;
    amount_paid_cents: number | null;
  }>;
  libido_blueprint_contact: {
    email: string | null;
    newsletter_optin: boolean;
    state_of_desire_opt_in_at: string | null;
  } | null;
  libido_blueprint_request: Array<{
    kind: string;
    cancelled_at: string | null;
    /** held_back only. */
    answer: string | null;
  }>;
}
interface PaymentRow {
  response_id: string;
  created_at: string;
  paid_at: string | null;
  status: string;
  price_option: string | null;
  amount_paid_cents: number | null;
  libido_blueprint_response: TeamMarks | null;
}

const SURVEYS =
  "/rest/v1/libido_blueprint_response?select=created_at,unlocked_at,previous_response_id," +
  "utm_source,utm_campaign," +
  "libido_blueprint_contact(email,newsletter_optin,state_of_desire_opt_in_at)," +
  "libido_blueprint_payment(is_test,status,amount_paid_cents)," +
  "libido_blueprint_request(kind,cancelled_at,answer)";
const CHECKOUTS =
  "/rest/v1/libido_blueprint_payment?select=response_id,created_at,paid_at,status,price_option," +
  "amount_paid_cents,libido_blueprint_response(libido_blueprint_contact(email),libido_blueprint_payment(is_test))";

const STEPS =
  "/rest/v1/libido_blueprint_step?select=day,event_type,utm_source,utm_campaign" +
  "&event_type=in.(libido_view,libido_start)";

/** The team's own run: its details' email is ours, or a payment for it was made with ours. */
const isTeam = (r: TeamMarks | null) =>
  !!r &&
  (isStaffEmail(r.libido_blueprint_contact?.email) ||
    r.libido_blueprint_payment.some((p) => p.is_test));

/**
 * The readers of the test's emails, for AP › Emails, by their claims' targets (email_journey_send,
 * store.ts sendTarget): for one that went at `went`, when its report was first bought in the GOAL_DAYS
 * after, a paid purchase only. Null for the team's own run. Asks nothing when none went, as these
 * tables come with the launch.
 */
export async function fetchEmailReaders(
  targets: string[]
): Promise<(target: string, went: string) => { boughtAt: string | null } | null> {
  const reportOf = (target: string) => target.replace(/^libido:|-payer$/g, "");
  const ids = [...new Set(targets.map(reportOf))];
  const buys = new Map<string, number[]>();
  // 100 at a time, to keep the URLs short.
  for (let i = 0; i < ids.length; i += 100) {
    const rows = await fetchAllRows<{
      id: string;
      libido_blueprint_contact: TeamMarks["libido_blueprint_contact"];
      libido_blueprint_payment: Array<
        Pick<PaymentRow, "status" | "amount_paid_cents" | "paid_at"> & { is_test: boolean }
      >;
    }>(
      `/rest/v1/libido_blueprint_response?id=in.(${ids.slice(i, i + 100).join(",")})` +
        "&select=id,libido_blueprint_contact(email),libido_blueprint_payment(is_test,status,amount_paid_cents,paid_at)&order=id.asc"
    );
    if (!rows) throw new Error("AP emails: the Libido Blueprint's readers could not be read");
    for (const r of rows) {
      if (isTeam(r)) continue;
      const paid = r.libido_blueprint_payment.filter(
        (p) => p.status === "paid" && p.paid_at && (p.amount_paid_cents ?? 0) > 0
      );
      buys.set(
        r.id,
        paid.map((p) => Date.parse(p.paid_at!)).sort((a, b) => a - b)
      );
    }
  }
  return (target, went) => {
    const from = Date.parse(went);
    const paid = buys.get(reportOf(target));
    const at = paid?.find((t) => t >= from && t < from + GOAL_DAYS * 86_400_000);
    return paid ? { boughtAt: at === undefined ? null : new Date(at).toISOString() } : null;
  };
}

/**
 * The surveys finished from `from` to `to` (Berlin days) and the checkouts started or paid in those
 * days, the team's runs left out, and the days' visits and starts; the later steps from `rangeFrom`
 * on, as only the range shows them. Null when this database has no Libido Blueprint tables yet; a
 * read that fails otherwise throws, so it never reads as nothing.
 */
export async function fetchLibidoBlueprint(
  from: string,
  to: string,
  rangeFrom = from
): Promise<LibidoReads | null> {
  const { since, until } = windowOf({ from, to });
  const s = encodeURIComponent(since.toISOString());
  const u = encodeURIComponent(until.toISOString());
  const [surveys, checkouts, steps, later] = await Promise.all([
    fetchAllRows<ResponseRow>(
      `${SURVEYS}&created_at=gte.${s}&created_at=lt.${u}&order=created_at.asc,id.asc`
    ),
    fetchAllRows<PaymentRow>(
      `${CHECKOUTS}&or=(and(created_at.gte.${s},created_at.lt.${u}),and(paid_at.gte.${s},paid_at.lt.${u}))` +
        "&order=created_at.asc,id.asc"
    ),
    fetchAllRows<{
      day: string;
      event_type: string;
      utm_source: string | null;
      utm_campaign: string | null;
    }>(`${STEPS}&day=gte.${from}&day=lte.${to}&order=day.asc,visitor_id.asc,event_type.asc`),
    Promise.all(
      LATER_STEPS.map((step) =>
        countRows(
          `/rest/v1/libido_blueprint_step?select=day&event_type=eq.${step}&day=gte.${rangeFrom}&day=lte.${to}`
        )
      )
    ),
  ]);
  if (!surveys || !checkouts || !steps || later.includes(null)) {
    // A database without the tables answers 404: they come with the launch.
    const probe = await supabaseFetch("/rest/v1/libido_blueprint_response?select=id&limit=1");
    if (probe.status === 404) return null;
    throw new Error("AP Libido Blueprint: its tables could not be read");
  }
  const day = (at: string) => reportingDay(new Date(at));
  return {
    steps: steps.map((s) => ({
      day: s.day,
      started: s.event_type === "libido_start",
      source: s.utm_source,
      campaign: s.utm_campaign,
    })),
    reached: Object.fromEntries(LATER_STEPS.map((step, i) => [step, later[i]!])),
    surveys: surveys
      .filter((r) => !isTeam(r))
      .map((r) => ({
        day: day(r.created_at),
        unlockedAt: r.unlocked_at,
        retake: r.previous_response_id !== null,
        newsletter: r.libido_blueprint_contact?.newsletter_optin === true,
        stateOfDesire: !!r.libido_blueprint_contact?.state_of_desire_opt_in_at,
        requests: r.libido_blueprint_request
          .filter((q) => q.cancelled_at === null && q.answer === null)
          .map((q) => q.kind),
        heldBack: r.libido_blueprint_request.find((q) => q.answer !== null)?.answer ?? null,
        source: r.utm_source,
        campaign: r.utm_campaign,
        wentToCheckout: r.libido_blueprint_payment.length > 0,
        paidCents: r.libido_blueprint_payment
          .filter((p) => p.status === "paid")
          .reduce((a, p) => a + (p.amount_paid_cents ?? 0), 0),
      })),
    checkouts: checkouts
      .filter((p) => !isTeam(p.libido_blueprint_response))
      .map((p) => ({
        report: p.response_id,
        startDay: day(p.created_at),
        paidDay: p.paid_at ? day(p.paid_at) : null,
        status: p.status,
        option: p.price_option,
        paidCents: p.amount_paid_cents ?? 0,
      })),
  };
}

/** The rows of some days: surveys by the day finished, money by the day it moved. */
function slice(r: LibidoReads, from: string, to: string) {
  const within = (d: string | null) => d !== null && d >= from && d <= to;
  const steps = r.steps.filter((s) => within(s.day));
  return {
    visits: steps.filter((s) => !s.started),
    starts: steps.filter((s) => s.started),
    surveys: r.surveys.filter((s) => within(s.day)),
    opened: r.checkouts.filter((c) => within(c.startDay)),
    paid: r.checkouts.filter((c) => c.status === "paid" && within(c.paidDay)),
    // The table keeps no refund time: a refund is dated by its payment, or its checkout if unconfirmed.
    refunded: r.checkouts.filter((c) => c.status === "refunded" && within(c.paidDay ?? c.startDay)),
  };
}

interface Figures {
  visits: number;
  starts: number;
  finished: number;
  unlocked: number;
  newsletter: number;
  stateOfDesire: number;
  retakes: number;
  checkouts: number;
  readers: number;
  payments: number;
  revenueCents: number;
  refunds: number;
}

/** The tiles' counts over some days; `cut`: an unlock counts only by then (the period before's age). */
function figures(r: LibidoReads, from: string, to: string, cut = Infinity): Figures {
  const x = slice(r, from, to);
  return {
    visits: x.visits.length,
    starts: x.starts.length,
    finished: x.surveys.length,
    unlocked: x.surveys.filter((s) => s.unlockedAt !== null && Date.parse(s.unlockedAt) <= cut)
      .length,
    newsletter: x.surveys.filter((s) => s.newsletter).length,
    stateOfDesire: x.surveys.filter((s) => s.stateOfDesire).length,
    retakes: x.surveys.filter((s) => s.retake).length,
    checkouts: x.opened.length,
    readers: new Set(x.opened.map((c) => c.report)).size,
    payments: x.paid.length,
    revenueCents: x.paid.reduce((a, c) => a + c.paidCents, 0),
    refunds: x.refunded.length,
  };
}

const count = (v: number) => fmt("count", v);
const plural = (v: number, one: string) => `${count(v)} ${one}${v === 1 ? "" : "s"}`;
const ofFinished = (v: number, x: Figures) =>
  `${fmt("pct", ratio(v, x.finished))} of finished surveys`;

/** The tiles, in the page's order; each key's info card is libido.<key> (fields/libido-blueprint.ts). */
const TILES: Array<{
  key: string;
  label: string;
  unit: Unit;
  goodWhen?: GoodWhen;
  value: (x: Figures) => number | null;
  share?: (x: Figures) => string;
}> = [
  { key: "visits", label: "Visits", unit: "count", value: (x) => x.visits },
  {
    key: "starts",
    label: "Surveys started",
    unit: "count",
    value: (x) => x.starts,
    share: (x) => `${fmt("pct", ratio(x.starts, x.visits))} of visits`,
  },
  {
    key: "finished",
    label: "Surveys finished",
    unit: "count",
    value: (x) => x.finished,
    share: (x) => `${fmt("pct", ratio(x.finished, x.starts))} of surveys started`,
  },
  {
    key: "checkouts",
    label: "Checkouts started",
    unit: "count",
    value: (x) => x.checkouts,
    share: (x) => `by ${plural(x.readers, "reader")}`,
  },
  { key: "unlocked", label: "Reports unlocked", unit: "count", value: (x) => x.unlocked },
  {
    key: "unlock-rate",
    label: "Unlock rate",
    unit: "pct",
    value: (x) => ratio(x.unlocked, x.finished),
    share: (x) => `${count(x.unlocked)} of ${plural(x.finished, "finished survey")}`,
  },
  {
    key: "revenue",
    label: "Revenue",
    unit: "eur",
    value: (x) => x.revenueCents / 100,
    share: (x) => `from ${plural(x.payments, "payment")}`,
  },
  {
    key: "average",
    label: "Average paid",
    unit: "eur",
    value: (x) => (x.payments ? x.revenueCents / 100 / x.payments : null),
  },
  { key: "refunds", label: "Refunds", unit: "count", goodWhen: "down", value: (x) => x.refunds },
  {
    key: "newsletter",
    label: "Newsletter opt-ins",
    unit: "count",
    value: (x) => x.newsletter,
    share: (x) => ofFinished(x.newsletter, x),
  },
  {
    key: "state-of-desire",
    label: "State of Desire ticks",
    unit: "count",
    value: (x) => x.stateOfDesire,
    share: (x) => ofFinished(x.stateOfDesire, x),
  },
  {
    key: "retakes",
    label: "Retakes",
    unit: "count",
    value: (x) => x.retakes,
    share: (x) => ofFinished(x.retakes, x),
  },
];

/** Each pick on the price sheet, as the sheet prices it. */
const PICK_LABEL = new Map<string, string>([
  ...LIBIDO_MENU.map((t): [string, string] => [
    t.option,
    `${fmt("eur", t.cents / 100)} (${t.option})`,
  ]),
  ["custom", "Own amount (custom)"],
]);
/** Each step by the name its reader sees. */
const STEP_LABEL: Record<LibidoStepName, string> = {
  libido_view: "Visits",
  libido_start: "Surveys started",
  libido_part_1: "Part 1 of 6",
  libido_part_2: "Part 2 of 6",
  libido_part_3: "Part 3 of 6",
  libido_part_4: "Part 4 of 6",
  libido_part_5: "Part 5 of 6",
  libido_closing: "Closing questions",
  libido_details: "Your details",
  libido_report: "Free report opened",
  libido_paywall: "Paywall reached",
  libido_prices: "Prices opened",
};
const REACH_COLUMNS: Column[] = [
  { label: "Step", unit: "text" },
  { label: "Reached", unit: "count", info: "libido.reach" },
  { label: "Of the step before", unit: "pct", info: "libido.reach" },
  { label: "Of visits", unit: "pct", info: "libido.reach" },
];
/** A visit with no tag and no site that sent it, as AP's other pages call one. */
const DIRECT = "Direct";
const SOURCE_COLUMNS: Column[] = [
  { label: "Source / campaign", unit: "text" },
  { label: "Visits", unit: "count", info: "libido.visits" },
  { label: "Surveys started", unit: "count", info: "libido.starts" },
  { label: "Surveys finished", unit: "count", info: "libido.finished" },
  { label: "Of visits", unit: "pct", info: "libido.sources" },
  { label: "Reports unlocked", unit: "count", info: "libido.unlocked" },
  { label: "Revenue", unit: "eur", info: "libido.sources", digits: 2 },
];
const PRICE_COLUMNS: Column[] = [
  { label: "Price pick", unit: "text" },
  { label: "Checkouts started", unit: "count", info: "libido.checkouts" },
  { label: "Paid", unit: "count", info: "libido.prices" },
  { label: "Revenue", unit: "eur", info: "libido.revenue", digits: 2 },
];

/** What a reader can ask for on the report's last pages (libido_blueprint_request.kind). */
const KIND_LABEL: Record<RequestKind, string> = {
  retake_reminder: "Retake reminder",
  stress_guide: "Stress guide, notify me",
  therapist: "Help finding a therapist",
  novelty_guide: "Novelty and Play guide, notify me",
};
const REQUEST_COLUMNS: Column[] = [
  { label: "Request", unit: "text" },
  { label: "Active", unit: "count", info: "libido.requests" },
];
const HELD_BACK_COLUMNS: Column[] = [
  { label: "What held them back", unit: "text" },
  { label: "Count", unit: "count", info: "libido.heldback" },
  { label: "Of all answers", unit: "pct", info: "libido.heldback" },
];
const COOKIE_COLUMNS: Column[] = [
  { label: "Answer", unit: "text" },
  { label: "Count", unit: "count", info: "libido.cookies" },
  { label: "Of all answers", unit: "pct", info: "libido.cookies" },
];

export const MISSING =
  "The Libido Blueprint's tables aren't on this database yet. They come with its launch, so there is nothing to count.";

export interface LibidoBlueprintPayload extends PageHead {
  /** Why nothing is counted (the tables aren't on this database), or null. */
  missing: string | null;
  tiles: Tile[];
  /** Step by step from a visit to a payment: how many got there. */
  reach: Table;
  /** Per source and campaign: from its visits to what its finished surveys paid. */
  sources: Table;
  /** Per price pick: the checkouts started, the payments and their revenue. */
  prices: Table;
  /** The requests still on, by kind. */
  requests: Table;
  /** The answers to "What held you back?". */
  heldBack: Table;
  /** What the company site's visitors answer to its cookie banner, on the test's pages and its others. */
  cookies: Table;
}

export function buildLibidoBlueprintPage(input: {
  /** From the period before's first day (when compared) to the range's last; null: no tables. */
  reads: LibidoReads | null;
  /** The range's answers to every site's cookie banner; null when they couldn't be read. */
  cookies: CookieDay[] | null;
  filters: ApFilters;
  today: string;
  now: Date;
}): LibidoBlueprintPayload {
  const { reads, filters: f, today, now } = input;
  // A product of its own: no funnel, source, device, tier or visitor reaches its tables, so the
  // head describes none, and of its notes only the range's start concerns this page.
  const all: ApFilters = {
    ...f,
    assessment: "all",
    funnel: "all",
    source: "all",
    device: "all",
    tier: "all",
    visitor: "all",
  };
  const pageHead = head(all, today, now);
  const notes = pageHead.notes.filter((n) =>
    /^(Nothing to show for these days|LoveIQ's records start on)/.test(n)
  );
  if (!reads) {
    return {
      ...pageHead,
      compare: null,
      notes,
      missing: MISSING,
      tiles: [],
      reach: { columns: REACH_COLUMNS, rows: [] },
      sources: { columns: SOURCE_COLUMNS, rows: [] },
      prices: { columns: PRICE_COLUMNS, rows: [] },
      requests: { columns: REQUEST_COLUMNS, rows: [] },
      heldBack: { columns: HELD_BACK_COLUMNS, rows: [] },
      cookies: { columns: COOKIE_COLUMNS, rows: [] },
    };
  }

  const cmp = comparisonRange(f);
  const x = figures(reads, f.from, f.to);
  // The period before's reports had longer to be unlocked: counted only as far as they were by
  // the same age as this range's.
  const before = cmp ? figures(reads, cmp.from, cmp.to, sameAge(f, cmp, now).getTime()) : null;
  const points = trendBuckets(f.from, f.to).map((b) => figures(reads, b.from, b.to));
  const trend = bucketCaption(f.from, f.to);
  const tiles = TILES.map((t): Tile => ({
    key: t.key,
    label: t.label,
    unit: t.unit,
    value: t.value(x),
    prev: before ? t.value(before) : null,
    goodWhen: t.goodWhen ?? "up",
    spark: points.map(t.value),
    foot: "",
    blocked: null,
    trend,
    ...(t.share ? { share: t.share(x) } : {}),
  }));

  const { visits, starts, surveys, opened, paid } = slice(reads, f.from, f.to);
  const isOpen = (s: LibidoSurvey) => s.unlockedAt !== null;
  const got = { ...reads.reached, libido_view: visits.length, libido_start: starts.length };
  const reach = LIBIDO_STEPS.map((step): [string, number] => [STEP_LABEL[step], got[step] ?? 0]);
  reach.splice(LIBIDO_STEPS.indexOf("libido_report"), 0, ["Surveys finished", surveys.length]);
  reach.push(
    ["Went to checkout", surveys.filter((s) => s.wentToCheckout).length],
    ["Reports unlocked", surveys.filter(isOpen).length]
  );
  const reachRows = reach.map(([label, n], i) => ({
    label,
    values: [n, i ? ratio(n, reach[i - 1]![1]) : null, ratio(n, visits.length)],
  }));

  const from = (s: { source: string | null; campaign: string | null }) =>
    [s.source ?? DIRECT, s.campaign].filter(Boolean).join(" / ");
  const sourceRows = [...new Set([...visits, ...starts, ...surveys].map(from))]
    .map((label) => {
      const seen = visits.filter((s) => from(s) === label).length;
      const done = surveys.filter((s) => from(s) === label);
      return {
        label,
        values: [
          seen,
          starts.filter((s) => from(s) === label).length,
          done.length,
          ratio(done.length, seen),
          done.filter(isOpen).length,
          done.reduce((a, s) => a + s.paidCents, 0) / 100,
        ],
      };
    })
    .sort((a, b) => +(a.label === DIRECT) - +(b.label === DIRECT) || b.values[0]! - a.values[0]!);
  const known: readonly string[] = LIBIDO_PRICE_OPTIONS;
  const pickOf = (c: LibidoCheckout) => (c.option && known.includes(c.option) ? c.option : "other");
  const priceRows = [...known, "other"]
    .map((o) => {
      const sold = paid.filter((c) => pickOf(c) === o);
      return {
        label: PICK_LABEL.get(o) ?? "Other",
        values: [
          opened.filter((c) => pickOf(c) === o).length,
          sold.length,
          sold.reduce((a, c) => a + c.paidCents, 0) / 100,
        ],
      };
    })
    // A pick the sheet doesn't offer shows only when one was made, so no checkout is dropped.
    .filter((r) => r.label !== "Other" || r.values[0]! + r.values[1]! > 0);

  const asked = surveys.flatMap((s) => s.requests);
  const answers = surveys.flatMap((s) => s.heldBack ?? []);

  return {
    ...pageHead,
    compare: before ? pageHead.compare : null,
    notes,
    missing: null,
    tiles,
    reach: { columns: REACH_COLUMNS, rows: reachRows },
    sources: { columns: SOURCE_COLUMNS, rows: sourceRows },
    prices: { columns: PRICE_COLUMNS, rows: priceRows },
    requests: {
      columns: REQUEST_COLUMNS,
      rows: Object.entries(KIND_LABEL).map(([kind, label]) => ({
        label,
        values: [asked.filter((k) => k === kind).length],
      })),
    },
    heldBack: {
      columns: HELD_BACK_COLUMNS,
      rows: Object.entries(HELD_BACK).map(([code, label]) => {
        const n = answers.filter((a) => a === code).length;
        return { label, values: [n, ratio(n, answers.length)] };
      }),
    },
    cookies: {
      columns: COOKIE_COLUMNS,
      // That banner asks about analytics alone.
      rows: cookieAnswers(input.cookies, new URL(COMPANY_SITE).host).filter(
        (r) => r.label !== "Ads allowed"
      ),
    },
  };
}
