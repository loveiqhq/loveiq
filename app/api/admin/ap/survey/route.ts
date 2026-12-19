import { NextResponse } from "next/server";

import { assessmentScope } from "@features/admin/server/ap/assessment";
import { fetchFacts, fetchFactsFor } from "@features/admin/server/ap/facts";
import { fetchGuideAllSince, fetchGuideFacts } from "@features/admin/server/ap/guide";
import {
  DATA_START,
  beforeData,
  comparisonRange,
  parseFilters,
  previousRange,
  SURVEY_TRACKING_FROM,
} from "@features/admin/server/ap/filters";
import {
  fetchSurveyIntroClicks,
  fetchSurveySheets,
  POSTHOG_FROM,
  postHogFailed,
  SHEETS_FROM,
} from "@features/admin/server/ap/posthog";
import { apGuard, NO_STORE } from "@features/admin/server/ap/route-guard";
import { fetchSurveyQuestions } from "@features/admin/server/ap/survey";
import {
  buildSurveyPage,
  guideCompareRange,
  type Benchmark,
} from "@features/admin/server/ap/survey-page";
import { readDetailsTest } from "@features/admin/server/ap/details-test";
import { readMicroRewardsTest } from "@features/admin/server/ap/micro-rewards-test";
import { readSurvey2Test } from "@features/admin/server/ap/survey2-test";
import { addDays } from "@features/admin/server/dropoff-weekly";
import { enabledSurveySheets } from "@features/survey/server/sheetSwitches";
import { reportingDay } from "@shared/time/reporting-day";
import logger from "@shared/observability/logger";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** AP-Analytics, the survey page: tiles, demographics, the intro and every question. */
export async function GET(request: Request) {
  const admin = await apGuard(request, { bucket: "admin-ap-survey" });
  if (admin instanceof NextResponse) return admin;

  const now = new Date();
  const today = reportingDay(now);
  const params = new URL(request.url).searchParams;
  const filters = parseFilters(params, today);
  const cmp = comparisonRange(filters);
  const bm = params.get("benchmark");
  const benchmarkKind: Benchmark = bm === "prev" || bm === "same" ? bm : "all";
  const scope = assessmentScope(filters);

  try {
    const [
      facts,
      previous,
      questions,
      introClicks,
      prevIntroClicks,
      sheetsSeen,
      sheetsOn,
      guide,
      prevGuide,
      guideAllSince,
      survey2,
      details,
      micro,
    ] = await Promise.all([
      fetchFactsFor(filters.from, filters.to, filters),
      cmp && !beforeData(cmp) ? fetchFactsFor(cmp.from, cmp.to, filters) : Promise.resolve(null),
      fetchSurveyQuestions(filters.from, filters.to, scope).then(
        (q) => ({ q, error: null as string | null }),
        (err: unknown) => {
          logger.warn({ err }, "AP survey: questions unavailable");
          return { q: null, error: "The questions could not be read." };
        }
      ),
      fetchSurveyIntroClicks(filters.from, filters.to).catch(postHogFailed),
      // The intro tiles' change while they come from PostHog: the same clicks a period earlier,
      // when PostHog saw all of it.
      cmp && !beforeData(cmp) && filters.from < SURVEY_TRACKING_FROM && cmp.from >= POSTHOG_FROM
        ? fetchSurveyIntroClicks(cmp.from, cmp.to).catch(postHogFailed)
        : Promise.resolve(null),
      // The sheets between the questions, from the first one's first day (16 Nov 2026).
      filters.to >= SHEETS_FROM
        ? fetchSurveySheets(filters.from, filters.to).catch(postHogFailed)
        : Promise.resolve(null),
      enabledSurveySheets().catch((err: unknown) => {
        logger.warn({ err }, "AP survey: the sheets' switches could not be read");
        return null;
      }),
      // The short guide (null when unreadable: the page leaves it out), and since when every run
      // sees it (its switch, survey_guide_all; null while off or unread).
      fetchGuideFacts(filters.from, filters.to),
      cmp && !beforeData(cmp) ? fetchGuideFacts(cmp.from, cmp.to) : Promise.resolve(null),
      fetchGuideAllSince(),
      // The Survey 2.0 test from its switch-on to its end, or the range's when that is sooner,
      // whatever the range's start: its runs, its finishers (their version, opt-in, price-test
      // half and expert answer).
      readSurvey2Test(filters, scope),
      // The test of Survey 2.0's last questions: Survey 2.0's runs from the day today's last page
      // took its current form to the range's last, whatever the range's start (Before counts from then).
      readDetailsTest(filters, scope),
      // The micro-rewards test's finished surveys from its switch-on (its runs are the last
      // questions test's); nothing while its switch never went on.
      readMicroRewardsTest(filters),
    ]);
    // Once the range reaches the day every run began to see the guide, its tiles read the intro
    // wizard's figures from as many days just before that day (null: not needed, or unreadable).
    const compare = guideCompareRange(filters, guideAllSince);
    const beforeAll = compare
      ? await Promise.all([
          fetchFacts(compare.from, compare.to),
          fetchGuideFacts(compare.from, compare.to),
        ]).then(
          // Unread guide records (null) would leave the guide's visitors in the intro's rows, so
          // no figures then rather than wrong ones.
          ([f, g]) => (g === null ? null : { intro: f.intro, guide: g }),
          (err: unknown) => {
            logger.warn({ err }, "AP survey: the intro wizard's days before the guide's switch-on");
            return null;
          }
        )
      : null;
    // The previous period as the benchmark (the comparison's own facts when it has them).
    const prevRange = previousRange(filters);
    const benchmark =
      benchmarkKind === "prev"
        ? previous
          ? previous
          : beforeData(prevRange)
            ? { ...facts, from: prevRange.from, to: prevRange.to, subs: [] }
            : await fetchFacts(prevRange.from, prevRange.to)
        : benchmarkKind === "same"
          ? facts
          : await fetchFacts(DATA_START, addDays(today, -1));
    return NextResponse.json(
      buildSurveyPage({
        facts,
        previous,
        benchmark,
        benchmarkKind,
        filters,
        today,
        now,
        questions: questions.q,
        questionsError: questions.error,
        introClicks,
        prevIntroClicks,
        sheetsOn,
        sheetsSeen,
        guide,
        prevGuide,
        guideAllSince,
        beforeAll,
        survey2,
        details,
        micro,
      }),
      { headers: NO_STORE }
    );
  } catch (err) {
    logger.error({ err }, "AP survey page failed");
    return NextResponse.json({ error: "Unable to load the survey page." }, { status: 500 });
  }
}
