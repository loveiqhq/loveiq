/**
 * Whether AP-Analytics still matches what is live. Most of what the 12 Dec 2026 audit found stale
 * on AP changed with no code change: a switch turned off, a registry test completed, a decision
 * date passed. The push check (scripts/ap-push-check.mjs) can't see those, so every AP page's
 * status (/api/admin/ap/status) reads the registry (admin_experiment) and the switches
 * (system_flags) and compares them with what AP's pages assume, listed here. A difference is one
 * amber line at the top of every page. When AP follows a change, change these lists in the same
 * branch; ap-tests-current.test.ts holds RUNNING_TESTS to the tests' dates in shared/experiments.
 */
import { supabaseFetch } from "@features/admin/server/supabase";
import { LANDING_TEST_ID, LANDING_TEST_START_DAY } from "@shared/experiments/landingVariant";
import logger from "@shared/observability/logger";
import { reportingDateTime, reportingDay } from "@shared/time/reporting-day";

import { rangeLabel } from "./filters";

/**
 * The registry tests AP's pages read as running: the picker (#1015) and "Skip the landing page"
 * (LANDING_TEST_ID). The landing test before it (#12) ended with round 4
 * (LANDING_PAIN_POINT_C_LAST_DAY), the new pain-point page kept; the Survey 2.0 test (#14) ended
 * on 17 Dec 2026, Survey 2.0 the winner.
 */
export const RUNNING_TESTS: readonly number[] = [1015, LANDING_TEST_ID];

/**
 * Each switch whose state AP's pages assume: its key, on or off, its name for the team, and, for a
 * test that ships before it starts, the (Berlin) day from which they do.
 */
export const SWITCHES: ReadonlyArray<
  readonly [key: string, on: boolean, name: string, from?: string]
> = [
  ["pay_to_start_checkout", false, "pay to start"],
  ["unlock_feedback", false, "the “Why didn't you unlock?” email"],
  ["report_gate_archetype_reveal", false, "Mark's Core Archetype €1.99 page (#11)"],
  ["report_gate_choose_price", true, "Choose your price"],
  ["report_initial_unlock_gate", true, "the pre-unlock page"],
  ["survey_2", true, "Survey 2.0"],
  // Mark's test of Survey 2.0's last questions (card "New Survey 2.0 iteration"), built switched off.
  ["survey_2_details", false, "the test of Survey 2.0's last questions"],
  // Mark's six micro-rewards (card "Six micro-rewards in survey"), built switched off.
  ["survey_2_micro_rewards", false, "the micro-rewards test"],
  ["survey_guide_all", true, "the short guide for every survey run"],
  ["landing_skip_test", true, "the skip-the-landing-page test", LANDING_TEST_START_DAY],
  ["guide_paywall", true, "the guides' sale"],
  ["initial_unlock_gift_email", true, "the gift email (E07)"],
  ["nurture_sequence", true, "the 72-hour email"],
  ["survey_sheet_science", true, "survey sheet 1 (science)"],
  ["survey_sheet_trustpilot", true, "survey sheet 2 (Trustpilot)"],
  ["survey_sheet_expert", true, "survey sheet 3 (expert)"],
  ["survey_sheet_desire", true, "survey sheet 5 (State of Desire)"],
  ["survey_sheet_upsell", true, "survey sheet 7 (premium survey upsell)"],
  ["email_i1_v2", true, "email I1"],
  ["email_i2", true, "email I2"],
  ["email_i3_v2", true, "email I3"],
  ["email_i4", true, "email I4"],
  // Mark's Choose to Pay emails (16 Dec 2026), built switched off.
  ["email_i3_price", false, "the “You choose the price” email"],
  ["email_i4_price", false, "the “Price reminder” email"],
  ["email_r1_v2", true, "email R1"],
  ["email_r2", true, "email R2"],
  ["email_u1_v2", true, "email U1"],
  ["email_u2", false, "the “Rest of your report” email"],
  ["email_u3", false, "the “Chapter from your full report” email"],
  ["email_u5", false, "the “Your €10 credit” email"],
  ["email_c1_v2", true, "email C1"],
  ["email_c2", true, "email C2"],
  ["email_c3_c4_v2", true, "emails C3 and C4"],
  ["email_s2_v2", true, "email S2"],
  ["email_s3_s5", true, "emails S3 to S5"],
  ["email_pts_reminders", true, "pay to start's reminders R1 and R2"],
  // The newsletter (features/newsletter): emails 1, 2, 3 and 5 on since 14 Dec 2026; email 4 went
  // once (14 to 16 Dec) and is off since 17 Dec; email 6 waits for the State of Desire page, the
  // Novelty and Play guide's (7) for that guide's release.
  ["email_nl_1", true, "newsletter email 1"],
  ["email_nl_2", true, "newsletter email 2"],
  ["email_nl_3", true, "newsletter email 3"],
  ["email_nl_4", false, "newsletter email 4"],
  ["email_nl_5", true, "newsletter email 5"],
  ["email_nl_6", false, "newsletter email 6"],
  ["email_nl_7", false, "the Novelty and Play guide's email"],
  // The Libido Blueprint's follow-ups (features/libido-blueprint/logic/journey.ts), built 29 Dec 2026.
  ["email_libido_i2", false, "Libido Blueprint email I2"],
  ["email_libido_i3", false, "Libido Blueprint email I3"],
  ["email_libido_i4", false, "Libido Blueprint email I4"],
  ["email_libido_u2", false, "Libido Blueprint email U2"],
  ["email_libido_u3", false, "Libido Blueprint email U3"],
  ["email_libido_u4", false, "Libido Blueprint email U4"],
  ["email_libido_u5", false, "Libido Blueprint email U5"],
  ["email_libido_u6", false, "Libido Blueprint email U6"],
  ["email_libido_c2", false, "Libido Blueprint email C2"],
  ["email_libido_c3", false, "Libido Blueprint email C3"],
  ["email_libido_c4", false, "Libido Blueprint email C4"],
  ["email_libido_c5", false, "Libido Blueprint email C5"],
  ["email_libido_sd", false, "the State of Desire code by email"],
];

export interface RegistryRow {
  id: number;
  name: string;
  status: string;
  start_date: string | null;
  decision_date: string | null;
  updated_at: string;
}

export interface SwitchRow {
  key: string;
  enabled: boolean;
  updated_at: string;
}

/** "11 Dec 2026". */
const dayOf = (day: string) => rangeLabel(day, day);
/** The Berlin day of a moment, as dayOf writes it. */
const dayAt = (iso: string) => dayOf(reportingDay(new Date(iso)));

/**
 * What changed that AP's pages don't follow yet, as one line for the team, or null when nothing
 * did: a test AP reads as running that the registry has ended or paused, or whose decision date
 * has passed (`today`, a Berlin day); a running test AP doesn't read; a switch in the other state.
 * A switch with no row, or a test AP reads that the registry lacks, says nothing: neither has a
 * date to give. Nor does a planned test, or its switch, before its first day: AP shows nothing of
 * it yet. A switch's date is its `updated_at`, which the admin's switch API stamps; a change made
 * by hand in SQL keeps the one before.
 */
export function staleLine(
  tests: RegistryRow[],
  switches: SwitchRow[],
  today: string
): string | null {
  const said: string[] = [];
  for (const t of tests) {
    const name = `#${t.id} “${t.name}”`;
    const read = RUNNING_TESTS.includes(t.id);
    if (read && t.status === "draft" && t.start_date && t.start_date > today) continue;
    if (read && t.status !== "active") {
      said.push(`${name} is ${t.status} in the registry (changed ${dayAt(t.updated_at)})`);
    } else if (read && t.decision_date && t.decision_date < today) {
      said.push(`${name} passed its decision date (${dayOf(t.decision_date)})`);
    } else if (!read && t.status === "active") {
      const from = t.start_date ? dayOf(t.start_date) : dayAt(t.updated_at);
      said.push(`${name} is running in the registry (from ${from}), and AP doesn't read it`);
    }
  }
  // Switches turned at the same moment are one change, named together.
  const turned = new Map<string, string[]>();
  for (const [key, on, name, from] of SWITCHES) {
    const row = switches.find((s) => s.key === key);
    if (!row || row.enabled === on || (from && today < from)) continue;
    const at = new Date(row.updated_at);
    const when = `${row.enabled ? "on" : "off"} (${dayOf(reportingDay(at))}, ${reportingDateTime(at).split(" ")[1]})`;
    turned.set(when, [...(turned.get(when) ?? []), name]);
  }
  for (const [when, names] of turned) {
    said.push(`${names.join(", ")} ${names.length > 1 ? "were" : "was"} switched ${when}`);
  }
  return said.length ? `AP may be out of date: ${said.join("; ")}.` : null;
}

/** A table's rows; throws when they can't be read. */
async function rowsOf<T>(path: string): Promise<T[]> {
  const res = await supabaseFetch(path);
  if (!res.ok) throw new Error(`${path.split("?")[0]}: ${res.status}`);
  return (await res.json()) as T[];
}

/** The status strip's line (staleLine), read now; null when it can't be read: never an error. */
export async function fetchStaleLine(now = new Date()): Promise<string | null> {
  try {
    const [tests, switches] = await Promise.all([
      rowsOf<RegistryRow>(
        "/rest/v1/admin_experiment?select=id,name,status,start_date,decision_date,updated_at&order=id"
      ),
      rowsOf<SwitchRow>("/rest/v1/system_flags?select=key,enabled,updated_at"),
    ]);
    return staleLine(tests, switches, reportingDay(now));
  } catch (err) {
    logger.warn({ err }, "AP status: the registry or the switches could not be read");
    return null;
  }
}
