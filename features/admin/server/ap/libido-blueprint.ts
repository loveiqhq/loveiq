/**
 * AP-Analytics, Reports › Libido Blueprint: the survey and its paid report (features/libido-blueprint),
 * read from their own tables, never ap_facts. Counts only: a details email is read here to leave the
 * team out and goes no further, and no name or answer is read at all.
 *
 * Its visits and starts are the visit log's own rows (funnel_event: the browser sends one for every
 * visitor, cookies or not). They name nobody, so the team's own can't be left out of them.
 *
 * Two clocks, as on AP's other pages: what a reader does after their survey (a report unlocked, the
 * newsletter, a retake, the requests on the report's last pages) counts over the surveys finished in
 * the range, whenever it happened; money counts when it moved, a checkout on the day it started and a
 * payment on the day it was paid. The team's own runs are left out whole: a details email of ours
 * (ADMIN_TEST_EMAIL_REGEX, @loveiq.org by default) or a payment made with one (is_test).
 *
 * The tables come with the launch (staging only until then): on a database without them the page
 * says so rather than failing.
 */
import { LIBIDO_MENU, LIBIDO_PRICE_OPTIONS } from "@features/libido-blueprint/logic/payment";
import type { RequestKind } from "@features/libido-blueprint/server/store";
import { isStaffEmail } from "@shared/env/staff-email";
import { reportingDay } from "@shared/time/reporting-day";

import { fetchAllRows, supabaseFetch } from "../supabase";
import { head, type Column, type PageHead, type Table, type Tile } from "./common";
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
  /** The link's utm_source, else the site it was on (LibidoBlueprintSurvey's countStep); null: neither. */
  source: string | null;
}

export interface LibidoReads {
  steps: LibidoStep[];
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
  libido_blueprint_contact: {
    email: string | null;
    newsletter_optin: boolean;
    state_of_desire_opt_in_at: string | null;
  } | null;
  libido_blueprint_request: Array<{ kind: string; cancelled_at: string | null }>;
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
  "libido_blueprint_contact(email,newsletter_optin,state_of_desire_opt_in_at)," +
  "libido_blueprint_payment(is_test),libido_blueprint_request(kind,cancelled_at)";
const CHECKOUTS =
  "/rest/v1/libido_blueprint_payment?select=response_id,created_at,paid_at,status,price_option," +
  "amount_paid_cents,libido_blueprint_response(libido_blueprint_contact(email),libido_blueprint_payment(is_test))";

const STEPS =
  "/rest/v1/funnel_event?select=day,event_type,utm_source&event_type=in.(libido_view,libido_start)";

/** The team's own run: its details' email is ours, or a payment for it was made with ours. */
const isTeam = (r: TeamMarks | null) =>
  !!r &&
  (isStaffEmail(r.libido_blueprint_contact?.email) ||
    r.libido_blueprint_payment.some((p) => p.is_test));

/**
 * The surveys finished from `from` to `to` (Berlin days) and the checkouts started or paid in those
 * days, the team's runs left out, and the days' visits and starts. Null when this database has no
 * Libido Blueprint tables yet; a read that fails otherwise throws, so it never reads as nothing.
 */
export async function fetchLibidoBlueprint(from: string, to: string): Promise<LibidoReads | null> {
  const { since, until } = windowOf({ from, to });
  const s = encodeURIComponent(since.toISOString());
  const u = encodeURIComponent(until.toISOString());
  const [surveys, checkouts, steps] = await Promise.all([
    fetchAllRows<ResponseRow>(
      `${SURVEYS}&created_at=gte.${s}&created_at=lt.${u}&order=created_at.asc,id.asc`
    ),
    fetchAllRows<PaymentRow>(
      `${CHECKOUTS}&or=(and(created_at.gte.${s},created_at.lt.${u}),and(paid_at.gte.${s},paid_at.lt.${u}))` +
        "&order=created_at.asc,id.asc"
    ),
    fetchAllRows<{ day: string; event_type: string; utm_source: string | null }>(
      `${STEPS}&day=gte.${from}&day=lte.${to}&order=day.asc,visitor_id.asc,event_type.asc`
    ),
  ]);
  if (!surveys || !checkouts || !steps) {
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
    })),
    surveys: surveys
      .filter((r) => !isTeam(r))
      .map((r) => ({
        day: day(r.created_at),
        unlockedAt: r.unlocked_at,
        retake: r.previous_response_id !== null,
        newsletter: r.libido_blueprint_contact?.newsletter_optin === true,
        stateOfDesire: !!r.libido_blueprint_contact?.state_of_desire_opt_in_at,
        requests: r.libido_blueprint_request
          .filter((q) => q.cancelled_at === null)
          .map((q) => q.kind),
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
/** A visit with no tag and no site that sent it, as AP's other pages call one. */
const DIRECT = "Direct";
const SOURCE_COLUMNS: Column[] = [
  { label: "Source", unit: "text" },
  { label: "Visits", unit: "count", info: "libido.visits" },
  { label: "Surveys started", unit: "count", info: "libido.starts" },
  { label: "Of visits", unit: "pct", info: "libido.sources" },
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

export const MISSING =
  "The Libido Blueprint's tables aren't on this database yet. They come with its launch, so there is nothing to count.";

export interface LibidoBlueprintPayload extends PageHead {
  /** Why nothing is counted (the tables aren't on this database), or null. */
  missing: string | null;
  tiles: Tile[];
  /** Per source: the visits and the surveys started. */
  sources: Table;
  /** Per price pick: the checkouts started, the payments and their revenue. */
  prices: Table;
  /** The requests still on, by kind. */
  requests: Table;
}

export function buildLibidoBlueprintPage(input: {
  /** From the period before's first day (when compared) to the range's last; null: no tables. */
  reads: LibidoReads | null;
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
      sources: { columns: SOURCE_COLUMNS, rows: [] },
      prices: { columns: PRICE_COLUMNS, rows: [] },
      requests: { columns: REQUEST_COLUMNS, rows: [] },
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
  const of = (steps: LibidoStep[], source: string | null) =>
    steps.filter((s) => s.source === source).length;
  const sourceRows = [...new Set([...visits, ...starts].map((s) => s.source))]
    .map((source) => {
      const seen = of(visits, source);
      const begun = of(starts, source);
      return { label: source ?? DIRECT, values: [seen, begun, ratio(begun, seen)] };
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

  return {
    ...pageHead,
    compare: before ? pageHead.compare : null,
    notes,
    missing: null,
    tiles,
    sources: { columns: SOURCE_COLUMNS, rows: sourceRows },
    prices: { columns: PRICE_COLUMNS, rows: priceRows },
    requests: {
      columns: REQUEST_COLUMNS,
      rows: Object.entries(KIND_LABEL).map(([kind, label]) => ({
        label,
        values: [asked.filter((k) => k === kind).length],
      })),
    },
  };
}
