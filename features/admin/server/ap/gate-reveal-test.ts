import {
  formatSignalSummary,
  MIN_CELL_COUNT,
  TINY_ARM,
  twoProportionSignal,
} from "@features/admin/server/statistics";
import { isPayToStartTracker } from "@features/pay-to-start/logic/journey";
import {
  assignGateRevealArm,
  GATE_REVEAL_ARM_KEY,
  GATE_REVEAL_END_AT,
  GATE_REVEAL_START_AT,
  isGateRevealArm,
  type GateRevealArm,
} from "@shared/experiments/gateRevealArm";
import { isGateArmStamp } from "@shared/experiments/gatePriceArm";
import { reportingDateTime, reportingDay, reportingDayStart } from "@shared/time/reporting-day";

import { fetchAllRows } from "../supabase";
import { addDays } from "./days";
import { FULL_PLANS, preBuysOf, type SubFact } from "./facts";
import { rangeLabel } from "./filters";
import { fmt } from "./format";

/**
 * AP-Analytics, Funnel and paywall · #11, Mark's new EUR 1.99 page as a 50/50
 * (shared/experiments/gateRevealArm.ts), ended without a call on 26 Nov 2026 at 20:23 Berlin
 * (GATE_REVEAL_END_AT), when Choose your price (#13) took over the same split: half the free
 * finishers met his page, which showed their Core Archetype before payment, half met the EUR 1.99
 * page. It was to be decided on the share of free finishers who paid the EUR 1.99 (the initial
 * unlock), per half; read beside it: who reached the page and full-report purchases.
 *
 * Read from the page's own finishers (ap_facts: the range under its filters, the team and our
 * probes left out): those who finished while it ran, less those who paid before the survey (pay
 * to start), who never met a EUR 1.99 page. A finisher's half is the one stamped on their survey,
 * else the one their session gives, as the report's server worked it out when it built the page.
 * Reached is the server's first view of the page (initial_gate_seen_at); paid is the EUR 1.99
 * tiles' rule (preBuysOf); full is a full unlock bought. Frozen at its end, as AP › Payment reads
 * the price test that replaced it: what a reader paid after it isn't its.
 *
 * The verdict is the shared A/B readouts' (experiment-readouts.ts), worded without their dashes
 * and in the past tense: the same two-proportion signal and floors, never a winner the numbers
 * can't support.
 */

/** The test as the page names it, with its registry number. */
export const GATE_TEST_NAME = "#11 · Core Archetype shown before paying";

/** Each half as the page names it; the EUR 1.99 page was the control. */
const HALVES: ReadonlyArray<{ arm: GateRevealArm; name: string }> = [
  { arm: "control", name: "The €1.99 page" },
  { arm: "reveal", name: "Core Archetype shown" },
];

const START = Date.parse(GATE_REVEAL_START_AT);
const END = Date.parse(GATE_REVEAL_END_AT);

/** "26 Nov 2026, 20:23": a moment as the page names it, in Berlin time. */
function whenOf(ms: number): string {
  const at = new Date(ms);
  const day = reportingDay(at);
  return `${rangeLabel(day, day)}, ${reportingDateTime(at).split(" ")[1] ?? ""}`;
}

/** The pill: when it ended, and that it ended without a call. */
const ENDED = `Ended ${whenOf(END)} · no call`;

/** A survey finished from the switch-on, as read for its half (readGateTestRows). */
export interface GateTestRow {
  id: number;
  session_id: string | null;
  utm_tracker: string | null;
}

/** One half's free finishers and what they did on the EUR 1.99 page while the test ran. */
export interface GateTestArm {
  arm: GateRevealArm;
  name: string;
  control: boolean;
  finishers: number;
  /** Of them, those whose report showed the EUR 1.99 page; null when that couldn't be read. */
  reached: number | null;
  /** Of them, those who paid the EUR 1.99 before the test ended: the decider's count. */
  paid: number;
  /** Of those who reached the page, those who paid it; null with reached. */
  paidReached: number | null;
  /** Of them, those who bought a full unlock before the test ended. */
  full: number;
}

export interface GateTestBlock {
  test: string;
  /** "Ended 26 Nov 2026, 20:23 · no call", and whether the range cuts it or misses it. */
  note: string;
  /** The EUR 1.99 page, then the new one; empty when the section is blank (why). */
  arms: GateTestArm[];
  /** The readout in plain words, in the past tense. */
  verdict: string;
  /** Why the section is blank, or null. */
  why: string | null;
  /**
   * The range starts after the switch-on, so its figures are the range's, not the whole test's
   * ("cut to this range"): the page says "in this range", never "during the test".
   */
  startsLater?: boolean;
}

/**
 * The surveys finished while the test ran (from the range's first day, when later), with their
 * session id and tracker: each one's half and pay-to-start label. Null when the read fails: a
 * partial read is never counted.
 */
export async function readGateTestRows(from: string): Promise<GateTestRow[] | null> {
  const since = Math.max(START, reportingDayStart(from).getTime());
  const rows = await fetchAllRows<GateTestRow>(
    "/rest/v1/survey_submission?status=eq.completed" +
      `&created_date_time=gte.${encodeURIComponent(new Date(since).toISOString())}` +
      `&created_date_time=lt.${encodeURIComponent(new Date(END).toISOString())}` +
      "&select=id,session_id,utm_tracker&order=id.asc"
  );
  return rows ?? null;
}

/**
 * A survey's half: the one its server stamped (gate_reveal_arm in utm_tracker), else the one its
 * session id gives, as the report's server works it out when it builds the page (no session:
 * today's page). The two agree by construction; a survey without a tracker, or with no room
 * left in it, has no stamp.
 */
export function gateArmOf(row: Pick<GateTestRow, "session_id" | "utm_tracker">): GateRevealArm {
  const stamped = gateStampOf(row);
  return isGateRevealArm(stamped) ? stamped : assignGateRevealArm(row.session_id);
}

/** The value stamped under gate_reveal_arm, whichever test wrote it, or null. */
function gateStampOf(row: Pick<GateTestRow, "utm_tracker">): unknown {
  let stamped: unknown = null;
  try {
    const j: unknown = JSON.parse(row.utm_tracker ?? "null");
    if (j && typeof j === "object" && !Array.isArray(j)) {
      // eslint-disable-next-line security/detect-object-injection -- a constant key, read only.
      stamped = (j as Record<string, unknown>)[GATE_REVEAL_ARM_KEY];
    }
  } catch {
    // Not JSON: no stamp.
  }
  // The price tests that replaced this one write their own halves under the same key
  // (shared/experiments/gatePriceArm.ts): those are kept apart by buildGateTest, never hashed.
  return isGateArmStamp(stamped) ? stamped : null;
}

interface Half {
  name: string;
  /** Finishers, and those who paid the EUR 1.99. */
  n: number;
  k: number;
}

/**
 * The readout in words, by buildReadout's rules (experiment-readouts.ts), in the past tense: the
 * test is over. Nobody in the range, a half empty, too few in all, a half under TINY_ARM, too few
 * payments for the test (MIN_CELL_COUNT), no clear winner, or a winner the test supports.
 */
function readout(a: Half, b: Half): string {
  const finishers = (n: number) => `${fmt("count", n)} ${n === 1 ? "finisher" : "finishers"}`;
  if (a.n === 0 && b.n === 0) return "No finisher of the test in this range.";
  if (a.n === 0 || b.n === 0) {
    const only = a.n > 0 ? a : b;
    return `Only ${only.name} had finishers in this range, so there was nothing to compare against.`;
  }
  const rate = (h: Half) => h.k / h.n;
  // The leader by rate, the EUR 1.99 page on a tie, as buildReadout sorts them.
  const [leader, runnerUp] = rate(b) > rate(a) ? [b, a] : [a, b];
  const smallest = b.n < a.n ? b : a;
  if (a.n + b.n < 50) {
    return `Ended without a call: the smaller half had ${finishers(smallest.n)}, too few to tell the halves apart.`;
  }
  if (smallest.n < TINY_ARM) {
    return `Ended without a call: ${smallest.name} had only ${finishers(smallest.n)}, too few to compare.`;
  }
  const signal = twoProportionSignal(runnerUp.n, runnerUp.k, leader.n, leader.k);
  if (signal.significance === "insufficient-data") {
    const k = a.k + b.k;
    return `Ended without a call: ${fmt("count", k)} ${k === 1 ? "finisher" : "finishers"} paid the €1.99 across both halves, too few to compare. Each half needed at least ${MIN_CELL_COUNT} who paid and ${MIN_CELL_COUNT} who didn't.`;
  }
  const [hi, lo] = [fmt("pct", rate(leader)), fmt("pct", rate(runnerUp))];
  if (signal.significance === "inconclusive") {
    return hi === lo
      ? `Ended without a call: both halves were at ${hi}.`
      : `Ended without a call: ${leader.name} was ahead (${hi} vs ${lo}), but the gap could be chance.`;
  }
  return `${leader.name} was genuinely ahead: ${hi} vs ${lo} (${formatSignalSummary(signal)}).`;
}

export function buildGateTest(input: {
  /** The page's finishers: the range under its filters, the team and our probes left out. */
  subs: SubFact[];
  /** readGateTestRows; null when it couldn't be read. */
  rows: GateTestRow[] | null;
  /** The surveys whose report saw the EUR 1.99 page (readGateSeen); null when unreadable. */
  gateSeen: ReadonlySet<number> | null;
  /** peopleBlocked's reason under these filters, or null. */
  blocked: string | null;
  /** The range's first and last day. */
  from: string;
  to: string;
}): GateTestBlock {
  const rangeFrom = reportingDayStart(input.from).getTime();
  const rangeUntil = reportingDayStart(addDays(input.to, 1)).getTime();
  const inRange = Math.max(START, rangeFrom) < Math.min(END, rangeUntil);
  // As the price tests: a range starting after the switch-on, or ending before the end, cuts it.
  const startsLater = rangeFrom > START;
  const cut = startsLater || rangeUntil < END;
  const note = `${ENDED}${!inRange ? " · not in this range" : cut ? " · cut to this range" : ""}`;
  const blank = (why: string): GateTestBlock => ({
    test: GATE_TEST_NAME,
    note,
    arms: [],
    verdict: "",
    why,
  });
  if (input.blocked) return blank(input.blocked);
  if (!inRange) {
    return blank(
      `Not running in this range: the test ran from ${whenOf(START)} until ${whenOf(END)}. Pick a range that reaches it.`
    );
  }
  if (!input.rows) return blank("Who is in which half could not be read just now.");

  const rowOf = new Map(input.rows.map((r) => [r.id, r]));
  const halves = new Map<GateRevealArm, SubFact[]>(HALVES.map((h) => [h.arm, []]));
  for (const s of input.subs) {
    const row = rowOf.get(s.id);
    const at = Date.parse(s.at);
    // While it ran only, and never a survey bought before it was taken: claimed by a completed
    // purchase (pts), or carrying the journey's label. A finisher the read missed (finished
    // between the two reads) is counted on the next load.
    if (at < START || at >= END || s.pts || !row || isPayToStartTracker(row.utm_tracker)) continue;
    // A finisher of the price tests that retired this one (from 26 Nov 2026) is in neither half:
    // its stamp is `fixed` or `choose` (from the picker test, `choose_199` or `choose_399`), and
    // its session's hash would file it here by mistake.
    const stamp = gateStampOf(row);
    if (stamp !== null && !isGateRevealArm(stamp)) continue;
    halves.get(gateArmOf(row))!.push(s);
  }
  const seen = input.gateSeen;
  // Frozen at its end: after it, its halves met the next test's pages.
  const sold = (s: SubFact) => (s.pays ?? []).filter(([t]) => t * 1000 < END);
  const paid = (s: SubFact) => preBuysOf({ pays: sold(s) }).length > 0;
  const full = (s: SubFact) => sold(s).some(([, , plan]) => FULL_PLANS.has(plan ?? ""));
  const arms = HALVES.map(({ arm, name }): GateTestArm => {
    const xs = halves.get(arm)!;
    const reached = seen ? xs.filter((s) => seen.has(s.id)) : null;
    return {
      arm,
      name,
      control: arm === "control",
      finishers: xs.length,
      reached: reached ? reached.length : null,
      paid: xs.filter(paid).length,
      paidReached: reached ? reached.filter(paid).length : null,
      full: xs.filter(full).length,
    };
  });
  const [c, r] = arms as [GateTestArm, GateTestArm];
  return {
    test: GATE_TEST_NAME,
    note,
    arms,
    verdict: readout(
      { name: c.name, n: c.finishers, k: c.paid },
      { name: r.name, n: r.finishers, k: r.paid }
    ),
    why: null,
    startsLater,
  };
}
