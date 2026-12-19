/**
 * AP-Analytics, Reports › User opt-ins (Marcus's board of 8 Dec 2026): how many people who finish
 * the survey let us reach them again, per channel, as a share of the finished surveys.
 *
 * Email is the survey's last question (16015), stored on the submission (marketing_opt_in). A call
 * is Survey 2.0's expert question (17004), which took a phone number on a Yes: Survey 2.0, half of
 * the new runs while its test (#14) runs, asked it until it was retired in December 2026. WhatsApp
 * is asked nowhere yet, and Mira's sign-up asks for none of the three. Every rule is here, over the
 * range's finishers (ap_facts, so the team, our probes and the filters are as on every AP page) and
 * the opt-ins read beside them (fetchOptIns), so each one is tested.
 */
import { EXPERT_QID, isExpertYes } from "@features/survey/survey2/expert";
import { reportingDayStart } from "@shared/time/reporting-day";

import { fetchAllRows } from "../supabase";
import { head, type PageHead, type Tile } from "./common";
import { addDays } from "./days";
import type { Facts, SubFact } from "./facts";
import {
  bucketCaption,
  buckets,
  comparisonRange,
  grainOf,
  rangeLabel,
  trendBuckets,
  windowOf,
  type ApFilters,
  type Grain,
} from "./filters";
import { fmt } from "./format";
import { launched, peopleBlocked, ratio, subsIn } from "./metrics";
import { SURVEY_2_DAY } from "./survey2-test";

/**
 * The first whole day the survey asked for the email opt-in: 16015 went live at 23:14 Berlin on
 * 21 May 2026 (production, one answer that day). Before it nobody could say yes, so a rate over
 * those days is blank, never 0%.
 */
export const EMAIL_OPT_IN_FROM = "2026-05-22";

/**
 * The first whole day Survey 2.0 asked for a call: it went live at 18:01 Berlin on 28 Nov 2026
 * (the survey_2 switch), for half of the new runs.
 */
export const CALL_OPT_IN_FROM = addDays(SURVEY_2_DAY, 1);

/**
 * The last whole day Survey 2.0 asked for a call: the expert question was retired after it (sync of
 * 16 Dec 2026; HIDDEN_QIDS). A rate over later days is blank, never 0%.
 */
export const CALL_OPT_IN_TO = "2026-12-18";

/** What the page reads beside the finishers, for the same range. */
export interface OptInReads {
  /** The range's finished surveys that said yes to email (survey_submission.marketing_opt_in). */
  email: ReadonlySet<number>;
  /** Survey 2.0's expert question (17004), by survey: the option's words, never the number. */
  expert: ReadonlyMap<number, string>;
}

/**
 * The opt-ins of the range's finished surveys: the email yeses, from the survey's own row, and from
 * Survey 2.0's first whole day the expert question's answer, its option only (the phone number a
 * Yes keeps is never read). Two small reads; one that fails fails the page rather than reading as
 * no opt-ins.
 */
export async function fetchOptIns(from: string, to: string): Promise<OptInReads> {
  const { since, until } = windowOf({ from, to });
  const iso = (d: Date) => encodeURIComponent(d.toISOString());
  const subs = await fetchAllRows<{
    id: number;
    marketing_opt_in: boolean | null;
    created_date_time: string;
  }>(
    "/rest/v1/survey_submission?status=eq.completed" +
      `&created_date_time=gte.${iso(since)}&created_date_time=lt.${iso(until)}` +
      "&select=id,marketing_opt_in,created_date_time&order=id.asc"
  );
  if (!subs) throw new Error("AP opt-ins: the finished surveys could not be read");
  const email = new Set(subs.filter((s) => s.marketing_opt_in === true).map((s) => s.id));
  const callFrom = reportingDayStart(CALL_OPT_IN_FROM).getTime();
  const asked = subs.filter((s) => Date.parse(s.created_date_time) >= callFrom);
  if (!asked.length) return { email, expert: new Map() };
  const answers = await fetchAllRows<{
    survey_submission_id: number;
    answer_option: { option_text: string | null } | null;
  }>(
    `/rest/v1/survey_submission_answer?survey_submission_id=gte.${asked[0]!.id}` +
      `&survey_submission_id=lte.${asked[asked.length - 1]!.id}` +
      `&survey_question.frontend_qid=eq.${EXPERT_QID}` +
      "&select=survey_submission_id,survey_question!inner(frontend_qid)," +
      "answer_option!fk_ssa_answer_option(option_text)&order=id.asc"
  );
  if (!answers) throw new Error("AP opt-ins: the expert question's answers could not be read");
  return {
    email,
    expert: new Map(
      answers.map((a) => [a.survey_submission_id, a.answer_option?.option_text ?? ""])
    ),
  };
}

/** One channel's opt-ins over some days. */
export interface OptInCount {
  /** Said yes. */
  yes: number;
  /** The finished surveys counted: those of the whole days the channel was asked. */
  of: number;
  /** Call only: of those, the ones that were asked (Survey 2.0's). */
  asked?: number;
}

/** A point of the chart and a row of the table: a day, a week or a month of the range. */
export interface OptInPoint {
  label: string;
  from: string;
  to: string;
  /** Cut short by the range. */
  partial: boolean;
  /** Every finished survey of its days. */
  finished: number;
  /** Null for days the channel wasn't asked on. */
  email: OptInCount | null;
  call: OptInCount | null;
}

export type OptInChannel = "email" | "call" | "whatsapp";

export interface OptInTile extends Tile {
  key: OptInChannel;
  /** The card's pill. */
  tag: string;
  /** Asked and counted: its figures are live. */
  live: boolean;
}

export interface OptInsPayload extends PageHead {
  /** Why every figure is blank under the filters, or null. */
  blocked: string | null;
  /** The first whole day each channel was asked, from which it counts. */
  starts: { email: string; call: string };
  /** The last whole day a call was asked for, to which it counts. */
  callEnd: string;
  tiles: OptInTile[];
  grain: Grain;
  points: OptInPoint[];
  total: OptInPoint;
}

const day = (d: string) => rangeLabel(d, d);
const count = (n: number) => fmt("count", n);

/** The notes of head() that concern other pages: nothing here reads visits, starts or steps. */
const OTHER_PAGES = [
  /^The visit log counts every visitor/,
  /^Unfinished survey starts older than/,
  /^Before 18 Sep 2026 the survey steps/,
];
/** How sources are recorded: only a source filter splits the finished surveys by one. */
const SOURCE_NOTE = /^A person's source is recorded from/;

/** The finishers of [from, to] on the days from `start` to `end`; null when it has none of them. */
function askedOn(
  subs: SubFact[],
  from: string,
  to: string,
  start: string,
  end = to
): SubFact[] | null {
  const lo = from > start ? from : start;
  const hi = to < end ? to : end;
  return lo > hi ? null : subs.filter((s) => s.day >= lo && s.day <= hi);
}

/** Each channel's opt-ins over some days, for one period's finishers and reads. */
function counters(subs: SubFact[], r: OptInReads) {
  return {
    email(from: string, to: string): OptInCount | null {
      const xs = askedOn(subs, from, to, EMAIL_OPT_IN_FROM);
      return xs && { yes: xs.filter((s) => r.email.has(s.id)).length, of: xs.length };
    },
    call(from: string, to: string): OptInCount | null {
      const xs = askedOn(subs, from, to, CALL_OPT_IN_FROM, CALL_OPT_IN_TO);
      return (
        xs && {
          yes: xs.filter((s) => isExpertYes(r.expert.get(s.id))).length,
          of: xs.length,
          asked: xs.filter((s) => r.expert.has(s.id)).length,
        }
      );
    },
  };
}

const rate = (c: OptInCount | null) => (c ? ratio(c.yes, c.of) : null);

export function buildOptInsPage(input: {
  facts: Facts;
  /** The period before's finishers and opt-ins, for the cards' change; null: not read. */
  previous: Facts | null;
  reads: OptInReads;
  prevReads: OptInReads | null;
  filters: ApFilters;
  today: string;
  now: Date;
}): OptInsPayload {
  const { facts, filters: f, today, now } = input;
  const blocked = launched(f)
    ? peopleBlocked(f, f.from)
    : `${f.assessment === "b" ? "Assessment B" : "Assessment C"} has not launched yet: nothing to show.`;
  const subs = blocked ? [] : subsIn(facts, f);
  const cur = counters(subs, input.reads);
  const cmp = comparisonRange(f);
  const before =
    cmp && input.previous && input.prevReads && !blocked && !peopleBlocked(f, cmp.from)
      ? counters(subsIn(input.previous, f), input.prevReads)
      : null;

  const grain = grainOf(f.from, f.to);
  const point = (label: string, from: string, to: string, partial: boolean): OptInPoint => ({
    label,
    from,
    to,
    partial,
    finished: subs.filter((s) => s.day >= from && s.day <= to).length,
    email: cur.email(from, to),
    call: cur.call(from, to),
  });
  const points = buckets(f.from, f.to, grain).map((b) => point(b.label, b.from, b.to, !b.full));
  const total = point("Total", f.from, f.to, false);
  const trend = bucketCaption(f.from, f.to);

  type Of = (from: string, to: string) => OptInCount | null;
  const channel = (
    key: "email" | "call",
    label: string,
    tag: string,
    start: string,
    /** Where it was first asked, after its day ("" for every survey). */
    where: string,
    of: Of,
    prevOf: Of | null,
    /** Its last whole day, once it is no longer asked. */
    end?: string
  ): OptInTile => {
    const c = of(f.from, f.to);
    // The period before is compared only when the channel was asked all through it.
    const late = cmp !== null && cmp.from < start;
    const prev = cmp && prevOf && !late ? rate(prevOf(cmp.from, cmp.to)) : null;
    return {
      key,
      label,
      tag,
      live: !end,
      unit: "pct",
      value: blocked ? null : rate(c),
      prev,
      goodWhen: "up",
      spark: blocked ? [] : trendBuckets(f.from, f.to).map((b) => rate(of(b.from, b.to))),
      foot: c
        ? `${count(c.yes)} of ${count(c.of)} finished surveys${f.from < start ? ` from ${day(start)}` : ""}${end && f.to > end ? ` to ${day(end)}` : ""}`
        : "",
      blocked:
        blocked ??
        (c
          ? null
          : end && f.from > end
            ? `Survey 2.0 asked for it until ${day(end)}: pick a range that reaches it.`
            : `First asked on the evening of ${day(addDays(start, -1))}${where}, so it counts from ${day(start)}: pick a range that reaches it.`),
      trend,
      ...(late && c && !blocked
        ? { note: "No comparison: the period before starts before it was asked." }
        : {}),
    };
  };
  const email = channel(
    "email",
    "Email",
    "Live",
    EMAIL_OPT_IN_FROM,
    "",
    cur.email,
    before?.email ?? null
  );
  const call = channel(
    "call",
    "Call",
    "No longer asked",
    CALL_OPT_IN_FROM,
    ", in Survey 2.0",
    cur.call,
    before?.call ?? null,
    CALL_OPT_IN_TO
  );
  const asked = total.call?.asked ?? 0;
  if (total.call && !blocked) {
    call.share = asked
      ? `Asked in Survey 2.0 only: ${count(total.call.yes)} of the ${count(asked)} asked said yes (${fmt("pct", ratio(total.call.yes, asked))})`
      : "Asked in Survey 2.0 only: none of these were asked.";
  }
  const whatsapp: OptInTile = {
    key: "whatsapp",
    label: "WhatsApp",
    tag: "Not asked yet",
    live: false,
    unit: "pct",
    value: null,
    prev: null,
    goodWhen: "up",
    spark: [],
    foot: "",
    blocked: "No survey or sign-up asks for it yet.",
    trend: "",
  };

  const pageHead = head(f, today, now, true, facts);
  const notes = pageHead.notes.filter(
    (n) => !OTHER_PAGES.some((re) => re.test(n)) && (f.source !== "all" || !SOURCE_NOTE.test(n))
  );
  if (f.from < EMAIL_OPT_IN_FROM && f.to >= EMAIL_OPT_IN_FROM) {
    notes.push(
      `Email opt-ins count from ${day(EMAIL_OPT_IN_FROM)}, the first whole day the survey asked for them: finished surveys before it are left out of the email rate.`
    );
  }
  if (total.call && (f.from < CALL_OPT_IN_FROM || f.to > CALL_OPT_IN_TO)) {
    notes.push(
      `Call opt-ins count from ${day(CALL_OPT_IN_FROM)} to ${day(CALL_OPT_IN_TO)}, the whole days Survey 2.0 asked for them: finished surveys outside those days are left out of the call rate.`
    );
  }
  return {
    ...pageHead,
    notes,
    blocked,
    starts: { email: EMAIL_OPT_IN_FROM, call: CALL_OPT_IN_FROM },
    callEnd: CALL_OPT_IN_TO,
    tiles: [email, call, whatsapp],
    grain,
    points,
    total,
  };
}
