import {
  countDeltaSignal,
  formatSignalSummary,
  MIN_CELL_COUNT,
  TINY_ARM,
  twoProportionSignal,
} from "@features/admin/server/statistics";
import { isPayToStartTracker } from "@features/pay-to-start/logic/journey";
import {
  CHOOSE_PRICE_CUSTOM_MIN_CENTS,
  CHOOSE_PRICE_MENUS,
  isChoosePriceOption,
  tileCents,
  type ChoosePriceOption,
  type ChoosePriceTile,
} from "@features/report/logic/choosePrice";
import { INITIAL_UNLOCK_PRICE_CENTS } from "@features/report/logic/initialUnlockGate";
import { tileNote } from "@features/report/ui/gate/gateChoosePriceContent";
import { GATE_REVEAL_ARM_KEY } from "@shared/experiments/gateRevealArm";
import {
  GATE_PICKER_COUNT_FROM_AT,
  GATE_PICKER_START_AT,
  isGatePickerArm,
  isGatePriceArm,
  type GatePickerArm,
  type GatePriceArm,
} from "@shared/experiments/gatePriceArm";
import { reportingDateTime, reportingDay, reportingDayStart } from "@shared/time/reporting-day";

import { fetchAllRows } from "../supabase";
import { addDays } from "./days";
import { preBuysOf, type SubFact } from "./facts";
import { rangeLabel } from "./filters";
import { fmt } from "./format";

/**
 * AP-Analytics, Payment · the pre-unlock price tests (shared/experiments/gatePriceArm.ts), one
 * section each, the running one first.
 *
 * The price test (#13; Marcus's board "Assessment A · Payment copy", 24 Nov 2026): half the free
 * finishers met the EUR 1.99 page, half the "Choose your price" page, where they picked EUR
 * 1.99 (from 27 Nov, in the EUR 0 tile's place), 6.99, 19.99 or their own amount for the same
 * pre-unlock; EUR 0 was theirs too, as an own amount of 0 they confirmed. It replaced #11 (the
 * Core Archetype shown), and its section took #11's place on the page. Called on 7 Dec 2026 for
 * Choose your price (the registry's outcome, which its readout leads with). It ended when the picker
 * test began (GATE_PICKER_START_AT): from then on its `fixed` half meets a picker too, so nothing
 * paid or taken for EUR 0 after it is counted in it.
 *
 * The picker test that replaced it (Marcus, 7 Dec 2026, board "Paygate · €1,99 (Figma
 * recreation) copy 4"): every free finisher chooses, the half that met the EUR 1.99 page now
 * with EUR 3.99 in its EUR 1.99's place and EUR 6.99 first; the other half keeps today's picker
 * and is the control. Both halves have picks and EUR 0 claims. Its count restarted with the
 * release of Marcus's changes of 9 Dec 2026 (GATE_PICKER_COUNT_FROM_AT: the €0 card on the exit
 * page, the own amount drawn as a price tile, the EUR 3.99 picker's own headline), which reached
 * both halves' pages; a reader who finished before it met another test and is left out.
 *
 * Read as #11 was, from the page's own finishers (ap_facts: the range under its filters, the
 * team and our probes left out), less those who paid before the survey. A finisher is in a test
 * when their survey carries one of its stamps under utm_tracker's gate_reveal_arm (`fixed` or
 * `choose`; `choose_199` or `choose_399`), which the survey's server writes while the switch is
 * on: no date to keep, and #11's `control`/`reveal` never count. Reached is the server's first
 * view of the page (initial_gate_seen_at); paid is the Pre-unlock tiles' rule (preBuysOf: a real
 * initial payment above EUR 0), at the price paid; a EUR 0 choice is a free claim, never a sale;
 * full is a full unlock bought. All so far. A pick comes from its payment
 * (`metadata.priceOption`).
 *
 * Revenue per free finisher decides each (the board: "How it's decided"), the pay rate and the
 * free claims read beside it. The pay rates are compared by the shared A/B readouts' rules
 * (experiment-readouts.ts); the revenue is only ever reported, never called.
 */

/**
 * The first day a survey can carry the price test's stamp: its switch went on in production at
 * 20:23 Berlin on 26 Nov 2026 (registry #13), and only a survey submitted while it is on is
 * stamped. The reads of both tests start here at the earliest.
 */
export const GATE_PRICE_FROM = "2026-11-26";

/** When the picker test began and the price test ended, in ms. */
const PICKER_START = Date.parse(GATE_PICKER_START_AT);

/** "8 Dec 2026, 10:00": a moment as its section names it, in Berlin time. */
function whenOf(at: Date): string {
  const day = reportingDay(at);
  return `${rangeLabel(day, day)}, ${reportingDateTime(at).split(" ")[1] ?? ""}`;
}

/** The Berlin day the picker test began: the first day a survey can carry its stamps. */
export const GATE_PICKER_FROM = reportingDay(new Date(PICKER_START));

/** When it began, as the page names it: "8 Dec 2026, 10:00". */
export const GATE_PICKER_WHEN = whenOf(new Date(PICKER_START));

/** When its readout's count restarted (ms), with the release of Marcus's 9 Dec 2026 changes. */
const PICKER_COUNT_FROM = Date.parse(GATE_PICKER_COUNT_FROM_AT);
const PICKER_RESTART_WHY = "the release of the €0 card and the new own-amount box";

const euros = (cents: number) => fmt("eur", cents / 100);

/** Either test's half, as stamped on the survey. */
export type PriceTestArmKey = GatePriceArm | GatePickerArm;

/** A pick with a price, as its row names it; `null` is a sale with no pick (NO_PICK). */
interface PickDef {
  option: ChoosePriceOption | null;
  name: string;
  sub: string;
}

/**
 * A choosing half's sale with no pick: paid on the EUR 1.99 page, which a reader of that half meets
 * while Choose your price is off. Its own row, shown when there is one, and outside the board's
 * bar, which is about the picker's prices.
 */
const NO_PICK: PickDef = {
  option: null,
  name: `No pick · ${euros(INITIAL_UNLOCK_PRICE_CENTS)}`,
  sub: "the €1.99 page, Choose your price off",
};

interface ArmDef {
  arm: PriceTestArmKey;
  letter: "A" | "B";
  name: string;
  sub: string;
  /** The page's paid picks, in its order; none on a page without a choice. */
  picks: readonly PickDef[];
}

/**
 * A picker's paid picks in its page's order, named as Marcus's board names them ("Fair price ·
 * €6.99", its note under it) and each other tile by its own words ("If money is tight"), then
 * the own amount from its floor (the board's sample drew "from €1").
 */
function picksOf(arm: GatePickerArm): PickDef[] {
  // eslint-disable-next-line security/detect-object-injection -- a typed key of a constant table.
  const menu: ReadonlyArray<ChoosePriceTile> = CHOOSE_PRICE_MENUS[arm];
  return [
    ...menu.map(({ option, cents }): PickDef =>
      option === "fair"
        ? { option, name: `Fair price · ${euros(cents)}`, sub: tileNote(arm, option).toLowerCase() }
        : { option, name: `${tileNote(arm, option)} · ${euros(cents)}`, sub: "" }
    ),
    {
      option: "custom",
      name: `Own amount · from ${euros(CHOOSE_PRICE_CUSTOM_MIN_CENTS)}`,
      sub: "avg. of what they typed",
    },
  ];
}

/** A survey finished in the range, with its tracker: its half and its pay-to-start label. */
export interface PriceTestRow {
  id: number;
  utm_tracker: string | null;
}

/** A survey's first pick, and when it was taken (ms). */
export interface PriceTestChoice {
  option: ChoosePriceOption;
  at: number;
}

/** The stamp under gate_reveal_arm, or undefined when the tracker has none. */
function stampOf(row: Pick<PriceTestRow, "utm_tracker">): unknown {
  try {
    const j: unknown = JSON.parse(row.utm_tracker ?? "null");
    if (!j || typeof j !== "object" || Array.isArray(j)) return undefined;
    // eslint-disable-next-line security/detect-object-injection -- a constant key, read only.
    return (j as Record<string, unknown>)[GATE_REVEAL_ARM_KEY];
  } catch {
    return undefined;
  }
}

/** The price test's half of a survey, or null when it carries none of its stamps. */
export function priceArmOf(row: Pick<PriceTestRow, "utm_tracker">): GatePriceArm | null {
  const stamped = stampOf(row);
  return isGatePriceArm(stamped) ? stamped : null;
}

/** The picker test's half of a survey, or null when it carries none of its stamps. */
export function pickerArmOf(row: Pick<PriceTestRow, "utm_tracker">): GatePickerArm | null {
  const stamped = stampOf(row);
  return isGatePickerArm(stamped) ? stamped : null;
}

/** One test, as its section reads it. */
export interface PriceTestDef {
  /** The section's title. */
  name: string;
  /** Its registry number and where it stands: "#13 · Ended 9 Dec 2026". */
  status: string;
  /** What was decided when it ended, in the registry's words; null while it runs. */
  outcome: string | null;
  /** Who the readout's first sentence is about: the half that isn't the control. */
  challenger: string;
  /** The first Berlin day a survey can carry its stamps. */
  from: string;
  /** Why the section is blank in a range that ends before it began. */
  notYet: string;
  /** When it ended (ms): nothing paid or taken for EUR 0 from then on is its. Null while it runs. */
  endsAt: number | null;
  /**
   * When its count restarted (ms), and why: a reader who finished before it met other pages and
   * is left out, to the minute (the same day's earlier readers carry its stamps too). Null when
   * it counts from its first day.
   */
  restart: { at: number; why: string } | null;
  /** A survey's half in it, from its stamp. */
  armOf: (row: Pick<PriceTestRow, "utm_tracker">) => PriceTestArmKey | null;
  /** The control, then the half it is tested against. */
  arms: readonly [ArmDef, ArmDef];
}

/** EUR 1.99 against Choose your price, as the board names it; ended when the picker test began. */
export const PRICE_TEST: PriceTestDef = {
  name: "Pre-unlock price test: €1.99 vs choose your price",
  status: `#13 · Ended ${rangeLabel(GATE_PICKER_FROM, GATE_PICKER_FROM)}`,
  // The registry's outcome (#13): called at the LoveIQ Sync, ahead of the 50/50's end.
  outcome:
    "Called on 7 Dec 2026 on judgement (Marcus and Fatih): Choose your price for every reader, and the €1.99 page retired.",
  challenger: "Choose your price",
  from: GATE_PRICE_FROM,
  notYet: `Not in this range: the test ran from 26 Nov 2026 until ${GATE_PICKER_WHEN}. Pick a range that reaches it.`,
  endsAt: PICKER_START,
  restart: null,
  armOf: priceArmOf,
  arms: [
    {
      arm: "fixed",
      letter: "A",
      name: "A · Fixed €1.99",
      sub: "Control: the €1.99 page",
      picks: [],
    },
    {
      arm: "choose",
      letter: "B",
      name: "B · Choose your price",
      sub: `Suggested ${euros(tileCents("fair"))}`,
      // Today's picker, the one the picker test keeps as its control.
      picks: picksOf("choose_199"),
    },
  ],
};

/** Today's picker against Marcus's, where EUR 3.99 takes EUR 1.99's place. */
export const PICKER_TEST: PriceTestDef = {
  name: `Choose your price test: ${euros(tileCents("tight"))} vs ${euros(tileCents("tight399"))}`,
  // The registry's start and decision date (#1015).
  status: `#1015 · Running since ${rangeLabel(GATE_PICKER_FROM, GATE_PICKER_FROM)} · decision 22 Dec 2026`,
  outcome: null,
  challenger: `The ${euros(tileCents("tight399"))} version`,
  from: reportingDay(new Date(PICKER_COUNT_FROM)),
  notYet: `Not counting in this range: it counts from ${whenOf(new Date(PICKER_COUNT_FROM))}, ${PICKER_RESTART_WHY}. Pick a range that reaches it.`,
  endsAt: null,
  restart: { at: PICKER_COUNT_FROM, why: PICKER_RESTART_WHY },
  armOf: pickerArmOf,
  arms: [
    {
      arm: "choose_199",
      letter: "A",
      name: `A · ${euros(tileCents("tight"))} version`,
      sub: "Control: today’s picker",
      picks: picksOf("choose_199"),
    },
    {
      arm: "choose_399",
      letter: "B",
      name: `B · ${euros(tileCents("tight399"))} version`,
      sub: `${euros(tileCents("fair"))} first, ${euros(tileCents("tight399"))} ${tileNote("choose_399", "tight399").toLowerCase()}`,
      picks: picksOf("choose_399"),
    },
  ],
};

/** One half's free finishers and what they did on its page, so far. */
export interface PriceTestArm {
  arm: PriceTestArmKey;
  letter: "A" | "B";
  name: string;
  sub: string;
  control: boolean;
  finishers: number;
  /** Of them, those whose report showed the page; null when that couldn't be read. */
  reached: number | null;
  /** Of them, those who paid for the pre-unlock (above EUR 0). */
  paid: number;
  /** What they paid, in euros. */
  revenue: number;
  /** Of them, those who took it for EUR 0 (a half that chooses only). */
  free: number;
  /** Of them, those who bought a full unlock. */
  full: number;
  /**
   * Its paid picks in its page's order (its EUR 0 is `free`), then its sales with no pick when it
   * has any (NO_PICK); empty on a page without a choice.
   */
  options: PriceTestOption[];
}

/** A pick on a half that chooses (`null`: no pick): how many paid with it, and what they paid. */
export interface PriceTestOption {
  option: ChoosePriceOption | null;
  name: string;
  sub: string;
  n: number;
  revenue: number;
}

export interface PriceTestBlock {
  test: string;
  /** Its registry number and where it stands (PriceTestDef.status). */
  status: string;
  /** The control, then the half tested against it; empty when the section is blank (why). */
  arms: PriceTestArm[];
  /** The readout in plain words. */
  verdict: string;
  /** Why the section is blank, or null. */
  why: string | null;
  /** When the test ended, while the range reaches past it; else null. */
  note: string | null;
}

/** Where the reads start: the range's first day, never before the first test could stamp anyone. */
function readsFrom(from: string): string {
  const since = Math.max(
    reportingDayStart(GATE_PRICE_FROM).getTime(),
    reportingDayStart(from).getTime()
  );
  return encodeURIComponent(new Date(since).toISOString());
}

/**
 * The surveys finished from `from` (never before GATE_PRICE_FROM), up to the end of `to` when
 * given, with their tracker: each one's half and pay-to-start label. Null when the read fails.
 */
export async function readPriceTestRows(from: string, to?: string): Promise<PriceTestRow[] | null> {
  const until = to
    ? `&created_date_time=lt.${encodeURIComponent(reportingDayStart(addDays(to, 1)).toISOString())}`
    : "";
  const rows = await fetchAllRows<PriceTestRow>(
    "/rest/v1/survey_submission?status=eq.completed" +
      `&created_date_time=gte.${readsFrom(from)}${until}` +
      "&select=id,utm_tracker&order=id.asc"
  );
  return rows ?? null;
}

/**
 * The picks: each survey's pre-unlock payment that names one (`priceOption`), from the range's
 * first day on, with when it was paid (a EUR 0 claim's row is written as it is claimed). A survey
 * keeps its first. Null when the read fails.
 */
export async function readPriceTestChoices(
  from: string
): Promise<Map<number, PriceTestChoice> | null> {
  const rows = await fetchAllRows<{
    option: string | null;
    paid?: string | null;
    at: string | null;
    personal_report: { survey_submission_id: number | null } | null;
  }>(
    // E07's gift never names a pick; the guard keeps it out in so many words.
    "/rest/v1/payment?status=eq.succeeded&is_test=is.false&metadata->>gifted=is.null" +
      "&metadata->>plan=eq.initial&metadata->>priceOption=not.is.null" +
      `&created_date_time=gte.${readsFrom(from)}` +
      "&select=option:metadata->>priceOption,paid:payment_date_time,at:created_date_time," +
      "personal_report!fk_payment_personal_report(survey_submission_id)&order=id.asc"
  );
  if (!rows) return null;
  const picks = new Map<number, PriceTestChoice>();
  for (const row of rows) {
    const id = row.personal_report?.survey_submission_id;
    const at = Date.parse(row.paid ?? row.at ?? "");
    if (typeof id === "number" && isChoosePriceOption(row.option) && !picks.has(id)) {
      picks.set(id, { option: row.option, at: Number.isNaN(at) ? 0 : at });
    }
  }
  return picks;
}

/**
 * The readout in the board's words: the challenger's revenue per free finisher against the
 * control's, the pay rates and the free claims (against the control's own when it can claim one
 * too); whether the pay rates can be compared, by the shared A/B readouts' rules (too few in all,
 * a half under TINY_ARM, too few payments, no clear winner, or a gap the test supports); whether
 * the halves are as even as a 50/50 split leaves them (countDeltaSignal: a gap it calls real means
 * the split, not the price, may differ); and, while it runs, what to watch and, until it is met,
 * the board's bar for calling the test: at least MIN_CELL_COUNT paying readers on every price in
 * both halves (each pick on a half that chooses, the one price on one that doesn't). An ended test
 * reads in the past, after the registry's outcome.
 */
function readout(def: PriceTestDef, a: PriceTestArm, b: PriceTestArm): string {
  const ended = def.endsAt !== null;
  const outcome = def.outcome ? `${def.outcome} ` : "";
  if (a.finishers === 0 && b.finishers === 0)
    return ended ? `${outcome}No data in this range.` : "No data yet.";
  if (a.finishers === 0 || b.finishers === 0) {
    const only = a.finishers > 0 ? a : b;
    return ended
      ? `${outcome}Only ${only.name} had data in this range, so there was nothing to compare against.`
      : `Only ${only.name} has data, so there is nothing to compare against.`;
  }
  const perFinisher = (h: PriceTestArm) => fmt("eur", h.revenue / h.finishers, 2);
  const rate = (h: PriceTestArm) => h.paid / h.finishers;
  const than = rate(b) > rate(a) ? "a higher" : rate(b) < rate(a) ? "a lower" : "the same";
  const claimsOf = (n: number) => `${fmt("count", n)} free ${n === 1 ? "claim" : "claims"}`;
  const claims =
    a.options.length > 0 ? `${claimsOf(b.free)} against ${fmt("count", a.free)}` : claimsOf(b.free);
  const lead = `${outcome}${ended ? "In this range, " : ""}${def.challenger} ${ended ? "earned" : "earns"} ${perFinisher(b)} per finisher against ${perFinisher(a)}, with ${than} pay rate (${fmt("pct", rate(b))} vs ${fmt("pct", rate(a))}) and ${claims}.`;
  const split = countDeltaSignal(a.finishers, b.finishers).significance;
  const uneven =
    split === "significant-lift" || split === "significant-regression"
      ? ` The halves ${ended ? "were" : "are"} uneven (${fmt("count", a.finishers)} vs ${fmt("count", b.finishers)} free finishers), more than a 50/50 split leaves by chance: check the split before trusting the comparison.`
      : "";
  const watch = ended
    ? ""
    : " Watch the free claims and the share choosing the lowest amounts: if they grow, the average price falls.";
  const cells = [a, b].flatMap((h) =>
    h.options.length > 0 ? h.options.filter((o) => o.option !== null).map((o) => o.n) : [h.paid]
  );
  const bar =
    !ended && Math.min(...cells) < MIN_CELL_COUNT
      ? ` To call it, each arm needs at least ${MIN_CELL_COUNT} paying readers per price option.`
      : "";

  const smallest = Math.min(a.finishers, b.finishers);
  const halfOf = `${fmt("count", smallest)} free ${smallest === 1 ? "finisher" : "finishers"}`;
  if (a.finishers + b.finishers < 50 || smallest < TINY_ARM) {
    return ended
      ? `${lead} The smaller half had ${halfOf}, too few to compare.${uneven}`
      : `${lead} Too early to call: the smaller half has ${halfOf}, so treat any gap as noise for now.${uneven}${watch}${bar}`;
  }
  const signal = twoProportionSignal(a.finishers, a.paid, b.finishers, b.paid);
  const pays =
    signal.significance === "inconclusive"
      ? ended
        ? " The gap in pay rates was within chance."
        : " The pay rates could still differ by chance."
      : signal.significance !== "insufficient-data"
        ? ` The pay-rate gap ${ended ? "was" : "is"} real (${formatSignalSummary(signal)}).`
        : ended
          ? ` Too few paid, or didn't, in a half to compare the pay rates (${MIN_CELL_COUNT} of each needed).`
          : // Under five payers in a half, the bar below says so; this covers five who didn't.
            bar
            ? ""
            : ` The pay rates can't be compared yet: each half needs at least ${MIN_CELL_COUNT} who paid and ${MIN_CELL_COUNT} who didn't.`;
  return `${lead}${pays}${uneven}${watch}${bar}`;
}

export function buildPriceTest(
  def: PriceTestDef,
  input: {
    /** The page's finishers: the range under its filters, the team and our probes left out. */
    subs: SubFact[];
    /** readPriceTestRows; null when it couldn't be read. */
    rows: PriceTestRow[] | null;
    /** readPriceTestChoices; null when it couldn't be read. */
    choices: ReadonlyMap<number, PriceTestChoice> | null;
    /** The surveys whose report saw the pre-unlock page (readGateSeen); null when unreadable. */
    gateSeen: ReadonlySet<number> | null;
    /** peopleBlocked's reason under these filters, or null. */
    blocked: string | null;
    /** The range's first day. */
    from: string;
    /** The range's last day. */
    to: string;
  }
): PriceTestBlock {
  const blank = (why: string): PriceTestBlock => ({
    test: def.name,
    status: def.status,
    arms: [],
    verdict: "",
    why,
    note: null,
  });
  if (input.blocked) return blank(input.blocked);
  const ended = def.endsAt === null ? null : new Date(def.endsAt);
  const endDay = ended ? reportingDay(ended) : null;
  const endWhen = ended ? whenOf(ended) : "";
  if (input.to < def.from || (endDay && input.from > endDay)) return blank(def.notYet);
  if (!input.rows || !input.choices) {
    return blank("Who is in which half could not be read just now.");
  }

  const armOf = new Map<number, PriceTestArmKey>();
  for (const row of input.rows) {
    // Never a survey bought before it was taken: it meets no pre-unlock page.
    if (isPayToStartTracker(row.utm_tracker)) continue;
    const arm = def.armOf(row);
    if (arm) armOf.set(row.id, arm);
  }
  const seen = input.gateSeen;
  const choices = input.choices;
  // After its end its halves met the next test's pages: what they paid or claimed then isn't its.
  const inTest = (ms: number) => def.endsAt === null || ms < def.endsAt;
  // Before its restart they met its earlier pages: only readers who finished from then on count.
  const restart = def.restart;
  const counted = (s: SubFact) => restart === null || Date.parse(s.at) >= restart.at;
  const arms = def.arms.map((d): PriceTestArm => {
    // Claimed by a completed purchase before the survey (pts): never on a pre-unlock page.
    const xs = input.subs.filter((s) => !s.pts && armOf.get(s.id) === d.arm && counted(s));
    const options = d.picks.map((o): PriceTestOption => ({ ...o, n: 0, revenue: 0 }));
    const noPick: PriceTestOption = { ...NO_PICK, n: 0, revenue: 0 };
    let paid = 0;
    let revenue = 0;
    let free = 0;
    for (const s of xs) {
      const first = preBuysOf(s)[0];
      const pick = choices.get(s.id);
      if (first) {
        if (!inTest(first[0] * 1000)) continue;
        paid += 1;
        revenue += first[1];
        if (options.length > 0) {
          // A sale with no pick was paid on the EUR 1.99 page (NO_PICK), never an own amount.
          const option = pick ? options.find((o) => o.option === pick.option) : noPick;
          if (option) {
            option.n += 1;
            option.revenue += first[1];
          }
        }
      } else if (options.length > 0 && pick?.option === "free" && inTest(pick.at)) {
        free += 1;
      }
    }
    return {
      arm: d.arm,
      letter: d.letter,
      name: d.name,
      sub: d.sub,
      control: d.letter === "A",
      finishers: xs.length,
      reached: seen ? xs.filter((s) => seen.has(s.id)).length : null,
      paid,
      revenue,
      free,
      full: xs.filter((s) => s.full).length,
      options: noPick.n > 0 ? [...options, noPick] : options,
    };
  });
  const [a, b] = arms as [PriceTestArm, PriceTestArm];
  const reachesPast =
    def.endsAt !== null && reportingDayStart(addDays(input.to, 1)).getTime() > def.endsAt;
  // A range that starts before its restart says who it leaves out.
  const restartNote =
    restart !== null && reportingDayStart(input.from).getTime() < restart.at
      ? `Counted from ${whenOf(new Date(restart.at))}, ${restart.why}: readers who finished before it met the earlier pages and are left out.`
      : null;
  return {
    test: def.name,
    status: def.status,
    arms,
    verdict: readout(def, a, b),
    why: null,
    note: reachesPast
      ? `Ended ${endWhen}: from then on both halves choose a price (the test above), so sales and €0 claims after it aren't counted here.`
      : restartNote,
  };
}
