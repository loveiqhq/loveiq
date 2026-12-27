/**
 * Each survey question's drop-off, week by week, for the Notion KPI page
 * "Survey Drop-off Rate per Question %". Eman decided on 2026-10-11 that the
 * drill-down lives there, as a picture refreshed daily, rather than on an admin
 * page; the morning message links to it.
 *
 * The measure is the KPI page's own: `get_survey_friction` -> `by_question`,
 * per question id. Of the people who reached a question, the share whose last
 * survey step EVER was on it and who never finished. Not abandon events (every
 * tab switch sends one) and not screen positions (they shift per person); see
 * the headers of migrations 20261004171500 and 20261004193000. Since 12 Oct the
 * job reads it per person (`dropoff-report.ts`), the same numbers, so the page's
 * filters can cut it by traffic source and by the survey tests.
 */
import { addDays, shortDate } from "@features/admin/server/ap/days";
import { surveyQuestionNames } from "@features/admin/server/friction-metrics";
import { HIDDEN_QIDS } from "@features/survey/questionFlags";
import { orderAskedQuestions } from "@features/survey/ui/questionOrder";
import type { DetailsQuestionsArm } from "@shared/experiments/detailsQuestionsArm";
import type { MicroRewardsArm } from "@shared/experiments/microRewardsArm";
import {
  QUESTION_ORDER_WINNER,
  SURVEY_2_ARM,
  SURVEY_2_TEST_END,
  type QuestionOrderArm,
} from "@shared/experiments/questionOrderArm";
import { reportingDay, reportingDayStart } from "@shared/time/reporting-day";
import { surveyQuestions } from "@/data/survey-data";

// Day arithmetic lives in a module the browser can load (the AP-Analytics filter bar uses it).
export { addDays, shortDate };

/** 📊 KPI › Survey Drop-off Rate per Question %. */
export const DROPOFF_KPI_PAGE_ID = "35500a24-0f11-4911-92dd-ff15ff499d1d";
export const DROPOFF_KPI_URL = "https://www.notion.so/35500a240f11491192ddff15ff499d1d";

/** Fewer people than this reached the question that week: no rate, a blank cell. */
export const DROPOFF_FLOOR = 20;

/**
 * Survey events were consent-gated until 18 Sep 2026 (~09:46 UTC), so the week
 * of 14 Sep is missing people. The first Monday with every survey tracked.
 */
export const FIRST_TRACKED_MONDAY = "2026-09-21";

/** Complete weeks the picture and the page's rows show. */
export const MAX_WEEKS = 8;

export interface DropoffWeek {
  /** Column header: the Monday, "21 Sep". */
  label: string;
  since: Date;
  until: Date;
  /** The week in progress, counted through yesterday. */
  partial: boolean;
}

/** The Monday of a `YYYY-MM-DD` day's week, on the calendar. */
const mondayOf = (day: string) =>
  addDays(day, -((new Date(`${day}T12:00:00Z`).getUTCDay() + 6) % 7));

/**
 * The Monday of the week Survey 2.0 became everyone's survey (its test ended, Survey 2.0 the
 * winner): from that week the pages count Survey 2.0, in its own order and words, and before it
 * the classic survey. A week's people who had the other version are left out of it.
 */
export const SURVEY_2_WEEK = mondayOf(reportingDay(new Date(SURVEY_2_TEST_END)));

/** The survey a week counts, by its Monday: Survey 2.0 from SURVEY_2_WEEK, the classic before. */
export const weekArm = (monday: string): QuestionOrderArm =>
  monday >= SURVEY_2_WEEK ? SURVEY_2_ARM : QUESTION_ORDER_WINNER;

/**
 * Up to `completeWeeks` (eight) complete Monday-to-Sunday weeks (Berlin days) from
 * `firstMonday` on, oldest first, then the week in progress through yesterday. Through
 * yesterday, not now: someone halfway through the survey at this minute would otherwise
 * count as a quit.
 */
export function dropoffWeeks(
  now: Date = new Date(),
  completeWeeks = MAX_WEEKS,
  firstMonday = FIRST_TRACKED_MONDAY
): DropoffWeek[] {
  const today = reportingDay(now);
  const thisMonday = mondayOf(today);
  const weeks: DropoffWeek[] = [];
  for (let i = completeWeeks; i >= 1; i--) {
    const monday = addDays(thisMonday, -7 * i);
    if (monday < firstMonday) continue;
    weeks.push({
      label: shortDate(monday),
      since: reportingDayStart(monday),
      until: reportingDayStart(addDays(monday, 7)),
      partial: false,
    });
  }
  if (today > thisMonday && thisMonday >= firstMonday) {
    weeks.push({
      label: shortDate(thisMonday),
      since: reportingDayStart(thisMonday),
      until: reportingDayStart(today),
      partial: true,
    });
  }
  return weeks;
}

/** Per question id: the people who reached it, and those of them who left there. */
export type QuestionEnds = Map<string, { sessions: number; quits: number }>;

/**
 * The questions a survey asks, in the order it asks them, numbered the way the survey counts
 * them: by default the classic survey's (the new order, which every classic run gets since the
 * question-order test ended). Hidden questions are still defined but no longer asked, so they are
 * left out.
 *
 * Survey 2.0's screens (`arm` "survey2") are named as 2.0 asks them: Mark's simpler wording, and
 * its own screens (the 16016 areas, the details page), which the survey's data doesn't hold. A
 * name is one line: version A's email heading breaks in two only on screen.
 */
export function askedQuestions(
  nameLength: number,
  /** The order to give: C13's arms, or Survey 2.0's; the survey's own by default. */
  arm: QuestionOrderArm = QUESTION_ORDER_WINNER,
  /** Survey 2.0's version of the test of its last questions; null: today's last page. */
  details: DetailsQuestionsArm | null = null,
  /** Survey 2.0's half of the micro-rewards test: "on" asks three questions later. */
  rewards: MicroRewardsArm | null = null
): Array<{ qId: string; n: number; name: string }> {
  const names = surveyQuestionNames(nameLength);
  const shortened = (text: string) => {
    const line = text.replace(/\s*\n\s*/g, " ");
    return line.length > nameLength ? `${line.slice(0, nameLength - 1)}…` : line;
  };
  return orderAskedQuestions(surveyQuestions, arm, details, rewards)
    .filter((q) => q.qId && !HIDDEN_QIDS.has(q.qId))
    .map((q, i) => ({
      qId: q.qId,
      n: i + 1,
      name:
        arm === SURVEY_2_ARM && q.question ? shortened(q.question) : (names.get(q.qId) ?? q.qId),
    }));
}

/**
 * The questions a week's pages list: askedQuestions, and in Survey 2.0's weeks also the last
 * screens of each version of the test of its last questions (survey_2_details), after today's
 * last page, numbered as their version asks them and named with it ("A · …", `version` "A"). The
 * newsletter question is both versions': one row. A row shows only once someone reached it.
 */
export function weeklyQuestions(
  nameLength: number,
  arm: QuestionOrderArm
): Array<{ qId: string; n: number; name: string; version?: "A" | "B" | "A and B" }> {
  const today = askedQuestions(nameLength, arm);
  if (arm !== SURVEY_2_ARM) return today;
  const asked = new Set(today.map((q) => q.qId));
  const own = (version: DetailsQuestionsArm) =>
    askedQuestions(nameLength, arm, version).filter((q) => !asked.has(q.qId));
  const a = own("a");
  const b = own("b");
  const inB = new Set(b.map((q) => q.qId));
  const tagged = (q: (typeof a)[number], version: "A" | "B" | "A and B") => ({
    ...q,
    version,
    name: `${version} · ${q.name}`,
  });
  const endings = [
    ...a.map((q) => tagged(q, inB.has(q.qId) ? "A and B" : "A")),
    ...b.filter((q) => !a.some((x) => x.qId === q.qId)).map((q) => tagged(q, "B")),
  ];
  return [...today, ...endings.sort((x, y) => x.n - y.n)];
}

export interface DropoffWeeklyPayload {
  kind: "dropout-weekly";
  weeks: string[];
  /** Whether the last column is the week in progress. */
  partialLast: boolean;
  /** n = the question's number in the survey's order; r = % per week, null under the floor. */
  rows: Array<{ n: number; q: string; r: Array<number | null> }>;
  floor: number;
  updated: string;
}

/**
 * One row per question a survey asks, in its order (`askedQuestions`): the classic survey's by
 * default, Survey 2.0's for `SURVEY_2_ARM`, with a version's own last screens once someone in the
 * weeks shown reached them (weeklyQuestions). `ends` must be that survey's runs, per week.
 */
export function buildDropoffWeeklyPayload(
  weeks: DropoffWeek[],
  ends: QuestionEnds[],
  updated: string,
  arm: QuestionOrderArm = QUESTION_ORDER_WINNER
): DropoffWeeklyPayload {
  return {
    kind: "dropout-weekly",
    weeks: weeks.map((w) => w.label),
    partialLast: weeks.at(-1)?.partial ?? false,
    rows: weeklyQuestions(46, arm)
      .filter((q) => !q.version || ends.some((week) => (week.get(q.qId)?.sessions ?? 0) > 0))
      .map((q) => ({
        n: q.n,
        q: q.name,
        r: ends.map((week) => {
          const e = week.get(q.qId);
          return e && e.sessions >= DROPOFF_FLOOR
            ? Math.round((e.quits / e.sessions) * 1000) / 10
            : null;
        }),
      })),
    floor: DROPOFF_FLOOR,
    updated,
  };
}
