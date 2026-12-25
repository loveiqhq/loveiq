import { NextResponse } from "next/server";
import { getReport2Section } from "@/data/report2";
import { REPORT_V4_LEARN_MORE } from "@/data/report3-learn-more";
import { buildTypicalBeliefs } from "@/data/report3-typical-beliefs";
import { buildAccelerators } from "@/data/report3-accelerators";
import { buildPartnership } from "@/data/report3-partnership";
import { buildFantasy } from "@/data/report3-fantasy";
import { buildArchetypeCard } from "@/data/report3-archetype-card";
import { buildSummary } from "@/data/report3-summary";
import { listenableChapters } from "@features/report/server/chapterAudio";
import { buildChapterReadingTimes } from "@features/report/server/chapterReadingTimes";
import {
  buildArchetypeContentForUser,
  buildPracticeTendenciesForUser,
  splitArticleForReader,
  stripLockedEduBodyFromPayload,
} from "@features/report/server/contentGating";
import {
  isSectionUnlockedForPlan,
  isReportPurchasePlan,
  mayReadChapter,
} from "@features/report/server/access";
import { buildPartnershipCopy } from "@features/report/server/partnershipCopy";
import { buildFantasyCopy } from "@features/report/server/fantasyCopy";
import { buildReport2ChapterCopies, forV4Page } from "@features/report/server/report2ChapterCopies";
import type { ReportAccessPlan } from "@features/report/server/access";
import { KNOWN_ARCHETYPES } from "@features/report/server/archetypeSlug";
import { buildPreviewQuotes } from "@/app/report-v4-preview/previewQuotes";
import { isInitialUnlockPlan } from "@features/report/logic/initialUnlock";
import { buildInitialUnlockGatePayload } from "@features/report/logic/initialUnlockGate";
import type { GateRevealArm } from "@shared/experiments/gateRevealArm";
import type { GatePickerArm } from "@shared/experiments/gatePriceArm";
import { buildTourFirstReportPayload } from "@features/report/server/tourFirstReport";
import { buildGateReveal } from "@features/report/server/gateReveal";

/**
 * A report with no reader behind it — for looking at the design on a laptop.
 *
 * WHY THIS EXISTS. /api/report answers for a real person: it resolves a token or
 * session to a survey_submission, reads their scoring_result, and gates the copy
 * against what they bought. That makes it impossible to open the report on a
 * machine with no database — which is every developer machine, since staging got
 * its own Supabase on 2026-09-21 and .env.local is not pointed at it.
 *
 * It is also the wrong dependency for the job. Checking a layout at 360px does not
 * need anyone's real answers; it needs the page. The whole report body already
 * lives in this repository — report-practice-tendencies.ts alone is 9,015 lines —
 * and the database only supplies WHO you are. So this route invents the who and
 * lets every other line of the real report render itself.
 *
 * WHAT MAKES IT SAFE. It never touches the database, so it cannot read or write a
 * real person's answers, and there is no token to forge. It 404s on production by
 * the same NEXT_PUBLIC_SITE_URL check app/report-v4-preview/page.tsx uses. And it
 * is additive: /api/report is untouched, so a reader with a real report reaches
 * exactly the code they reached yesterday.
 *
 * WHAT IS FAKE. The archetype, the percentages and the name. Nothing else —
 * the copy, the gating, the prices and the components are the real ones, through
 * the same helpers the real route calls.
 */

/** Matches app/report-v4-preview/page.tsx. Staging and local yes, production no. */
function isProduction(): boolean {
  const siteUrl = process.env.NEXT_PUBLIC_SITE_URL ?? "";
  return /\/\/(www\.)?loveiq\.org\b/.test(siteUrl) && !siteUrl.includes("staging");
}

/**
 * The frame's own numbers for the top three (43.4 / 39.5 / 36.2), then a descending
 * tail for the other eleven. Every list that ranks all fourteen — 2.0's Other
 * Archetypes (review 24.09: "the larger list of other archetypes of the Report V2"),
 * V1's probabilities — then has all fourteen rows to draw, as a real report does;
 * with only three, staging drew a repeat of the top-three card. The requested
 * archetype takes the top value, so it is the reader's own and never a tie.
 */
/** The gate preview's survey time: the default of Marcus's canvas (Main, "Survey time"). */
const PREVIEW_SURVEY_MINUTES = 14;

const PREVIEW_LEADERS = ["Spark Seeker", "Explorer of Edges", "Emotional Voyeur"] as const;
const PREVIEW_ORDER: readonly string[] = [
  ...PREVIEW_LEADERS,
  ...KNOWN_ARCHETYPES.filter((name) => !(PREVIEW_LEADERS as readonly string[]).includes(name)),
];
const PREVIEW_VALUES: readonly number[] = [
  43.4, 39.5, 36.2, 33.1, 30.2, 27.6, 25.1, 22.9, 20.8, 18.9, 17.1, 15.4, 13.8, 12.3,
];

function previewPercentages(primary: string): Record<string, number> {
  const order = [primary, ...PREVIEW_ORDER.filter((name) => name !== primary)];
  return Object.fromEntries(order.map((name, i) => [name, PREVIEW_VALUES.at(i) ?? 0]));
}

export async function GET(request: Request) {
  if (isProduction()) {
    return NextResponse.json({ error: "Not found." }, { status: 404 });
  }

  const url = new URL(request.url);

  const requested = url.searchParams.get("archetype") || "Spark Seeker";
  // ReportPage forwards the raw ?archetype= slug, so match on letters alone:
  // "spark-seeker" and "Spark Seeker" both reduce to "sparkseeker".
  const flatten = (v: string) => v.toLowerCase().replace(/[^a-z]/g, "");
  const archetype =
    KNOWN_ARCHETYPES.find((a) => flatten(a) === flatten(requested)) ?? "Spark Seeker";

  // `&reveal=1` with a gate: Mark's redesigned page (gateReveal.ts), the archetype and its
  // cards on the gate, as its switch (report_gate_archetype_reveal) will give it.
  const reveal =
    url.searchParams.get("reveal") === "1"
      ? buildGateReveal(archetype, previewPercentages(archetype))
      : null;
  // And which half of Mark's 50/50 the preview shows (reveal=1 his new page's, reveal=0 today's
  // page's), so the tour's menu tells that half's offer (features/report/logic/lightReportMap.ts).
  const revealParam = url.searchParams.get("reveal");
  // `&price=1` with a gate: Choose your price on today's picker, `&price=2` on Marcus's EUR 3.99
  // one (the picker test's halves, gatePriceArm.ts); `&price=0`, or none, the EUR 1.99 page, as
  // with its switch off. A picker retired the reveal, so it shows none, as its switch does.
  const priceParam = url.searchParams.get("price");
  const priceArm: GatePickerArm | null =
    priceParam === "1" ? "choose_199" : priceParam === "2" ? "choose_399" : null;
  const revealArm: GateRevealArm | null = priceArm
    ? null
    : revealParam === "1"
      ? "reveal"
      : revealParam === "0"
        ? "control"
        : null;
  const gateReveal = priceArm ? null : reveal;

  // `?gate=1`: the EUR 1.99 gate as a gated owner meets it, its payload and nothing else
  // (features/report/logic/initialUnlockGate.ts). Its survey time is the canvas's sample.
  if (url.searchParams.get("gate") === "1") {
    return NextResponse.json(
      buildInitialUnlockGatePayload({
        reportToken: null,
        submissionId: null,
        surveyMinutes: PREVIEW_SURVEY_MINUTES,
        reveal: gateReveal,
        revealArm,
        priceArm,
      }),
      { headers: { "Cache-Control": "no-store" } }
    );
  }

  // `?gate=tour`: the gate's first open since 30.10, the report under the guided tour with
  // who the reader is left out, then the gate (features/report/server/tourFirstReport.ts).
  if (url.searchParams.get("gate") === "tour") {
    return NextResponse.json(
      buildTourFirstReportPayload({
        submissionId: null,
        userName: null,
        reportDate: new Date().toISOString(),
        archetype,
        gate: buildInitialUnlockGatePayload({
          reportToken: null,
          submissionId: null,
          surveyMinutes: PREVIEW_SURVEY_MINUTES,
          reveal: gateReveal,
          revealArm,
          priceArm,
        }),
      }),
      { headers: { "Cache-Control": "no-store" } }
    );
  }

  const planParam = url.searchParams.get("plan") ?? "";
  // As on the real route, V4's chapters go only to the V4 page (final review 26.09).
  const isV4Request = url.searchParams.get("v4") === "1";
  const accessPlan: ReportAccessPlan = isReportPurchasePlan(planParam) ? planParam : null;
  // `?plan=initial`: the initial unlock (EUR 1.99), as its buyer sees the report: no plan,
  // the card and Summary in full, and the full report EUR 10 off on the pay screen.
  const initialUnlock = isInitialUnlockPlan(planParam);
  // `&gift=1` with it: the same unlock as E07's gift, which the full report's exit page words
  // differently ("It's yours toward your Full Report", not "You earned it with your €1.99").
  const initialUnlockSource = initialUnlock
    ? url.searchParams.get("gift") === "1"
      ? ("gift" as const)
      : ("paid" as const)
    : null;

  // A paid preview owns its own archetype, exactly as a real purchase does.
  const unlockedArchetypes = accessPlan ? [archetype] : [];
  const archetypeTiers: Record<string, "essentials" | "full_report"> = accessPlan
    ? { [archetype]: accessPlan === "essentials" ? "essentials" : "full_report" }
    : {};
  // eslint-disable-next-line security/detect-object-injection -- archetype is resolved from KNOWN_ARCHETYPES above, never raw input.
  const archetypeTier = archetypeTiers[archetype] ?? null;

  const unlocked = (sectionId: string, isPremium = true) =>
    isSectionUnlockedForPlan({ accessPlan, archetypeTier, isPremium, sectionId });

  // Part II of the slimmed report: the card and the Summary, half-locked behind the
  // Summary's own gate (Essentials), as on the real route.
  const mayRead = (sectionId: string) =>
    mayReadChapter({ sectionId, accessPlan, archetypeTier, initialUnlock });
  const summaryUnlocked = mayRead("summary");
  const beliefsUnlocked = unlocked("typical_beliefs");
  const beliefsSection = getReport2Section(archetype, "beliefs");
  const accelUnlocked = unlocked("typical_arousal_accelerators_turn_ons_of_the_core_archetype");
  const accelSection = getReport2Section(archetype, "accel");
  const accelerators = isV4Request
    ? buildAccelerators(archetype, { locked: !accelUnlocked })
    : null;
  const accelArticle =
    REPORT_V4_LEARN_MORE.typical_arousal_accelerators_turn_ons_of_the_core_archetype;
  // Challenges in Partnership shares Libido's full-report gate, as on the real route.
  const partnershipUnlocked = unlocked("libido_challenges_in_relationships");
  const { partnershipCopy, partnershipLoop } = buildPartnershipCopy(archetype, partnershipUnlocked);
  // Fantasy vs. Reality — section 27, full report only, as on the real route.
  const fantasyUnlocked = unlocked("typical_sexual_fantasy_amp_practice_tendencies");
  const { fantasyCopy, fantasyDots } = buildFantasyCopy(archetype, fantasyUnlocked);
  const fantasy = isV4Request ? buildFantasy(archetype, { locked: !fantasyUnlocked }) : null;
  const fantasyArticle = REPORT_V4_LEARN_MORE.typical_sexual_fantasy_amp_practice_tendencies;
  // Every other Report 2.0 chapter, Attachment Style through Confidence Level, through
  // the real route's own builder. Without them each opened onto an empty body under
  // ?preview=1 — the chapters Mark asked to see in their 2.0 version (review 27.09).
  // As the real route: a V4 page is sent none of the three chapters it no longer draws.
  const report2Copies = buildReport2ChapterCopies(archetype, unlocked);
  const report2Chapters = isV4Request ? forV4Page(report2Copies) : report2Copies;

  const payload = stripLockedEduBodyFromPayload({
    submissionId: null,
    accessPlan,
    // No reader behind a preview, so no name: Refer a friend starts empty (Marcus, 04.10).
    userName: null,
    userEmail: null,
    ownerFirstName: null,
    ownerToken: null,
    viewMode: "owner" as const,
    primaryArchetype: archetype,
    contentArchetype: archetype,
    percentages: previewPercentages(archetype),
    // Every archetype's motto, exactly as app/api/report/route.ts builds them, so the
    // Other Archetypes rows carry their line under each name.
    constellationMottos: Object.fromEntries(
      KNOWN_ARCHETYPES.map((name) => [name, getReport2Section(name, "constellation").motto ?? null])
    ),
    reportDate: new Date().toISOString(),
    diagnostics: null,
    snapshotAnswers: { currentSexualSatisfaction: 3, importanceOfSex: 5 },
    pricingQuotes: buildPreviewQuotes(new Date(), { initialCredit: initialUnlock }),
    initialUnlock,
    initialUnlockSource,
    unlockedArchetypes,
    archetypeTiers,

    // The report body, through the same two helpers the real route uses — so a
    // section that is gated here is gated there, for the same reason.
    archetypeContent: buildArchetypeContentForUser(accessPlan, unlockedArchetypes),
    practiceTendencies: buildPracticeTendenciesForUser(
      accessPlan,
      unlockedArchetypes,
      archetypeTiers
    ),

    archetypeCard: isV4Request ? buildArchetypeCard(archetype, { locked: !summaryUnlocked }) : null,
    summaryChapter: isV4Request ? buildSummary(archetype, { locked: !summaryUnlocked }) : null,
    chapterReadingTimes: isV4Request ? buildChapterReadingTimes(archetype) : null,
    // As on the real route, its switch included (AGENT_README.md, "Listen to your report").
    chapterAudio: isV4Request ? await listenableChapters(archetype, mayRead) : undefined,

    beliefsCopy: {
      "edu.eyebrow": beliefsSection["edu.eyebrow"] ?? null,
      "edu.teaser": beliefsSection["edu.teaser"] ?? null,
      "edu.body.p1": beliefsSection["edu.body.p1"] ?? null,
      "edu.body.p2": beliefsSection["edu.body.p2"] ?? null,
      "edu.body.p3": beliefsSection["edu.body.p3"] ?? null,
      "body.p1": beliefsUnlocked ? (beliefsSection["body.p1"] ?? null) : null,
      keep: Array.from(
        { length: beliefsUnlocked ? 9 : 5 },
        (_, i) => beliefsSection[`keep.${i + 1}`] ?? null
      ),
      loosen: Array.from({ length: beliefsUnlocked ? 10 : 3 }, (_, i) => ({
        belief: beliefsSection[`loosen.${i + 1}.belief`] ?? null,
        shift: beliefsSection[`loosen.${i + 1}.shift`] ?? null,
      })),
      "learn.eyebrow": beliefsSection["learn.eyebrow"] ?? null,
      "learn.body": beliefsSection["learn.body"] ?? null,
      locked: !beliefsUnlocked,
    },

    // Report 3.0, gated identically to the chapter it replaces.
    typicalBeliefs: isV4Request
      ? buildTypicalBeliefs(archetype, { locked: !beliefsUnlocked })
      : null,
    typicalBeliefsArticle:
      isV4Request && REPORT_V4_LEARN_MORE.typical_beliefs
        ? {
            article: splitArticleForReader(REPORT_V4_LEARN_MORE.typical_beliefs, !beliefsUnlocked),
            locked: !beliefsUnlocked,
          }
        : null,

    // Attachment Style to Confidence Level, copy and chart configs, as the real route
    // builds them (report2ChapterCopies.ts).
    ...report2Chapters,

    // V2's Accelerators & Brakes copy, exactly as the real route builds it. Without
    // it the V2 section rendered nothing under ?preview=1, leaving the chapter an
    // empty head in Report 2.0, and in V4's fallback for a name with no V4 copy.
    accelCopy: {
      "edu.eyebrow": accelSection["edu.eyebrow"] ?? null,
      "edu.teaser": accelSection["edu.teaser"] ?? null,
      "edu.body.p1": accelSection["edu.body.p1"] ?? null,
      "edu.body.p2": accelSection["edu.body.p2"] ?? null,
      "edu.body.p3": accelSection["edu.body.p3"] ?? null,
      takeaway: accelUnlocked ? (accelSection.takeaway ?? null) : null,
      "learn.eyebrow": accelSection["learn.eyebrow"] ?? null,
      "learn.body": accelSection["learn.body"] ?? null,
      locked: !accelUnlocked,
    },

    // Report 3.0's Accelerator & Brakes, gated identically to the chapter it
    // replaces, and its article only alongside it.
    accelerators,
    acceleratorsArticle:
      accelerators && accelArticle
        ? { article: splitArticleForReader(accelArticle, !accelUnlocked), locked: !accelUnlocked }
        : null,

    // V2's Challenges in Partnership copy and loop, through the real route's own
    // builder. Without them the V2 section rendered nothing under ?preview=1 — the
    // chapter an empty head in Report 2.0, and in V4's fallback for a name with no V4
    // copy.
    partnershipCopy,
    partnershipLoop,

    // Report 3.0's Challenges in Partnerships, gated identically to the chapter it
    // replaces.
    partnership: isV4Request ? buildPartnership(archetype, { locked: !partnershipUnlocked }) : null,

    // V2's Fantasy vs. Reality copy and map dots, through the real route's own
    // builder, so Report 2.0's section, and V4's fallback for a name with no V4 copy,
    // is not an empty head in the preview.
    fantasyCopy,
    fantasyDots,

    // Report 3.0's Fantasy vs. Reality, gated identically to the chapter it
    // replaces, and its article only alongside it.
    fantasy,
    fantasyArticle:
      fantasy && fantasyArticle
        ? {
            article: splitArticleForReader(fantasyArticle, !fantasyUnlocked),
            locked: !fantasyUnlocked,
          }
        : null,
  });

  // No caching: the answer changes with every ?archetype= and ?plan=, and it is
  // never worth a CDN hop on a route that does no work.
  return NextResponse.json(payload, {
    headers: { "Cache-Control": "no-store" },
  });
}
