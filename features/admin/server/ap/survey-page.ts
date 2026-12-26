/**
 * The Survey page (Marcus's "Assessment A · Survey" artboard): starts, submissions and
 * completion; who finished (country, gender, age, device) against a benchmark; the cards
 * before question 1; and every question with its exits, time and drop-out.
 */
import { assessmentScope } from "./assessment";
import { deviceClass, type Facts, type IntroFact, type SubFact } from "./facts";
import { addDays } from "./days";
import { buildDetailsTest, type DetailsRead, type DetailsReadout } from "./details-test";
import {
  buildMicroRewardsTest,
  type MicroRewardsRead,
  type MicroRewardsReadout,
} from "./micro-rewards-test";
import { withoutGuide } from "./guide";
import {
  bucketCaption,
  type ApFilters,
  dayCount,
  rangeLabel,
  SURVEY_TRACKING_FROM,
  trendBuckets,
} from "./filters";
import { fmt, lowerFirst } from "./format";
import {
  comparableStarts,
  launched,
  median,
  peopleBlocked,
  ratio,
  startsBlocked,
  startsComplete,
  STARTS_INCOMPLETE,
  STEP_DEVICE_FROM,
  subsIn,
  totals,
  trend,
  type Totals,
} from "./metrics";
import { head, type PageHead, type Tile } from "./common";
import { MICRO_REWARD_AP_IDS } from "@features/survey/survey2/microRewards";
import {
  MISS_OUT_SHEET,
  POSTHOG_FROM,
  SHEETS_FROM,
  type ApSheetId,
  type PostHogResult,
  type SurveyIntroClicks,
  type SurveySheetsByOrder,
} from "./posthog";
import type { SurveyQuestions } from "./survey";
import {
  buildSurvey2Test,
  SURVEY_2_DAY,
  type Survey2Read,
  type Survey2Readout,
} from "./survey2-test";
import { isRetiredSheet, type SurveySheetId } from "@features/survey/surveySheets";
import { reportingDay } from "@shared/time/reporting-day";

export type Benchmark = "all" | "same" | "prev";

export interface DemoRow {
  label: string;
  share: number;
  /** null when the benchmark has no finished survey (a period before the data). */
  bench: number | null;
  /** Shown instead of the figures when the range starts before the row was recorded. */
  pending?: string;
}

export interface DemoCard {
  title: string;
  rows: DemoRow[];
  note: string;
}

export type IntroClicks = SurveyIntroClicks;

/** One card before question 1. Every figure is null where it was not recorded. */
export interface IntroCard {
  /** Its funnel_event step: intro_view, intro_slide_1 to intro_slide_4 or consent_view. */
  step: string;
  name: string;
  purpose: string;
  /**
   * Visitors who reached it (every visitor from SURVEY_TRACKING_FROM, before it only those who
   * accepted cookies), and as a share of the first card. The
   * consent's share leaves out its visitors who saw no intro (they started from the landing
   * page's card), so it never passes the intro's reach.
   */
  reached: number | null;
  reachedShare: number | null;
  /** Of those who reached it, went on to the next card that day. */
  cont: number | null;
  /** Median ms from reaching it to the next card; before SURVEY_TRACKING_FROM slide 4's ran to question 1. */
  medianMs: number | null;
  /** Of those who reached it: pressed Skip Intro there (slides only), went back, left there. */
  skip: number | null;
  back: number | null;
  exit: number | null;
}

export interface SurveyPayload extends PageHead {
  launched: boolean;
  tiles: Tile[];
  demographics: {
    benchmark: Benchmark;
    /** Why the cards are blank under these filters (peopleBlocked), or null. */
    blocked: string | null;
    n: number;
    benchN: number;
    cards: DemoCard[];
    note: string;
  };
  intro: {
    /**
     * The intro, slides 1 to 4 and the consent, in order. Its consent and question 1 rows leave
     * out the short guide's visitors (withoutGuide), who have their own table (`guide`).
     */
    cards: IntroCard[];
    clicks: PostHogResult<IntroClicks> | null;
    /** The day Skip, Back, Exit and the intro's and consent's cards start, when the range starts earlier. */
    recordedFrom: string | null;
    /**
     * The day every run began to see the short guide in the intro's place (survey_guide_all's
     * switch-on, "11 Dec 2026"), once the range reaches it; null before it, or while it is off.
     */
    replacedOn: string | null;
    /**
     * The design's four boxes as headline tiles (16 Oct 2026): saw the intro, agreed to the
     * consent, skipped slides, left before question 1, each against the period before.
     */
    tiles: Tile[];
  };
  /**
   * The short guide, when the range has runs that saw it: its three cards and its consent, and its
   * four headline figures (the intro's, each with the intro's figure for the same range under it).
   * Survey 2.0's runs see it, and every run while survey_guide_all is on: `allSince` is the Berlin
   * day that switch went on ("9 Dec 2026"), null while it is off or unread.
   */
  guide: { cards: IntroCard[]; tiles: Tile[]; allSince: string | null } | null;
  questions: SurveyQuestions | null;
  questionsError: string | null;
  /**
   * The Survey 2.0 test's readout and what it is read beside, once the range reaches its switch-on:
   * from that day to the range's last, whatever the range's first.
   */
  survey2Readout: Survey2Readout | null;
  /** The test of Survey 2.0's last questions (details-test.ts), or null before Survey 2.0. */
  detailsReadout: DetailsReadout | null;
  /** The micro-rewards test (micro-rewards-test.ts), or null before Survey 2.0. */
  microRewardsReadout: MicroRewardsReadout | null;
  /**
   * The sheets between the questions (Mark's Survey copy board, 17 Nov 2026): which are
   * switched on now, and what PostHog saw of each in the range.
   */
  sheets: {
    /**
     * The sheets on now, in Mark's order, then the miss-out sheet, which has no switch; null when
     * the switches can't be read.
     */
    on: ApSheetId[] | null;
    /** Null for a range that ends before the first sheet opened (SHEETS_FROM). */
    seen: PostHogResult<SurveySheetsByOrder> | null;
    /** The day the sheets began, when the range starts earlier: its figures are from then. */
    from: string | null;
    /**
     * The micro-rewards' days (Berlin): their switch's first switch-on, and its switch-off (null
     * while on). Null when it never went on, or the questions couldn't be read.
     */
    microRewards: { from: string; to: string | null } | null;
  };
}

const GENDER: Record<string, string> = {
  Woman: "Women",
  Man: "Men",
  Nonbinary: "Non-binary",
  Other: "Other",
};
/** The design's age bands: the survey's 55–64 and 65+ read as one. */
export const AGE_BANDS = ["18–24", "25–34", "35–44", "45–54", "55+"];

export function ageBand(a: string | null): string {
  if (!a) return "Not stated";
  return a === "55–64" || a === "65+" ? "55+" : a;
}

export function genderLabel(g: string | null): string {
  if (!g) return "Not stated";
  if (/rather not/i.test(g)) return "Rather not label";
  return GENDER[g] ?? g;
}

export function deviceLabel(d: string | null): string {
  const c = deviceClass(d);
  return c === "phone"
    ? "Mobile"
    : c === "computer"
      ? "Desktop"
      : c === "tablet"
        ? "Tablet"
        : "Unknown";
}

/** Relationship answers grouped as the report reads them; the survey's wording changed over time. */
export function relationshipLabel(r: string | null): string {
  if (!r) return "Not stated";
  if (/^single$/i.test(r)) return "Single";
  if (/exclusive|monogam/i.test(r) && !/non-exclusive/i.test(r)) return "Monogamous";
  if (/open|poly|non-exclusive|multiple|solo/i.test(r)) return "Open or polyamorous";
  return "Undefined or other";
}

function shares(values: string[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const v of values) out.set(v, (out.get(v) ?? 0) + 1);
  for (const [k, n] of out) out.set(k, n / values.length);
  return out;
}

/** One card: this range's mix against the benchmark's, in a fixed or a top-N order. */
export function demoCard(
  title: string,
  now: string[],
  bench: string[],
  note: string,
  order?: string[],
  top = 6
): DemoCard {
  const a = shares(now);
  const b = shares(bench);
  let labels = order
    ? order.filter((l) => a.has(l) || b.has(l))
    : [...a.keys()].sort((x, y) => (a.get(y) ?? 0) - (a.get(x) ?? 0));
  const rest = order ? [...a.keys()].filter((k) => !order.includes(k)) : [];
  labels = [...labels, ...rest];
  // An empty benchmark compares with nothing: no tick and no difference, never a false 0%.
  const hasBench = bench.length > 0;
  let rows = labels.map((label) => ({
    label,
    share: a.get(label) ?? 0,
    bench: hasBench ? (b.get(label) ?? 0) : null,
  }));
  if (!order && rows.length > top) {
    const head = rows.slice(0, top - 1);
    const tail = rows.slice(top - 1);
    rows = [
      ...head,
      {
        label: "Other",
        share: tail.reduce((n, r) => n + r.share, 0),
        // The benchmark's other countries: everything not shown by name.
        bench: hasBench ? 1 - head.reduce((n, r) => n + (r.bench ?? 0), 0) : null,
      },
    ];
  }
  return { title, rows, note };
}

/**
 * The device card: Mobile, Desktop and Tablet always, Unknown when any. Tablets are told apart
 * from SURVEY_TRACKING_FROM, so a range starting earlier shows when, and a benchmark starting
 * earlier has no tablet figure. The iPhone and Android split of Mobile is in the note.
 */
function deviceCard(mine: SubFact[], bench: SubFact[], from: string, benchFrom: string): DemoCard {
  const launch = rangeLabel(SURVEY_TRACKING_FROM, SURVEY_TRACKING_FROM);
  const phones = mine.filter((s) => deviceClass(s.device) === "phone");
  const iphone = ratio(phones.filter((s) => s.device === "iOS").length, phones.length);
  const card = demoCard(
    "Device",
    mine.map((s) => deviceLabel(s.device)),
    bench.map((s) => deviceLabel(s.device)),
    `Mobile is iPhone and Android${iphone === null ? "" : ` (here ${fmt("pct", iphone)} iPhone, ${fmt("pct", 1 - iphone)} Android)`}, from the reader's price quote, else the survey's own steps (recorded from ${rangeLabel(STEP_DEVICE_FROM, STEP_DEVICE_FROM)}). From 13 Dec 2026 a quote Google's ad crawler made isn't the reader's: it opens report links as a computer, and had put 25 phone readers of 12 Nov to 11 Dec 2026 under Desktop. Tablet from the survey's steps, told apart in ranges from ${launch}; in one starting earlier, tablets count as Mobile or Desktop. Unknown: neither has one.`,
    ["Mobile", "Desktop", "Tablet", "Unknown"]
  );
  const rows = ["Mobile", "Desktop", "Tablet"].map(
    (label) =>
      card.rows.find((r) => r.label === label) ?? {
        label,
        share: 0,
        bench: bench.length ? 0 : null,
      }
  );
  const tablet = rows[2]!;
  if (from < SURVEY_TRACKING_FROM)
    rows[2] = { ...tablet, share: 0, bench: null, pending: `Recorded from ${launch}` };
  else if (benchFrom < SURVEY_TRACKING_FROM) rows[2] = { ...tablet, bench: null };
  return { ...card, rows: [...rows, ...card.rows.filter((r) => r.label === "Unknown")] };
}

/** A card before question 1: its funnel_event step and how it is gone back from or skipped. */
interface CardDef {
  step: string;
  name: string;
  purpose: string;
  back?: string;
  skip?: string;
}

/** The cards before question 1, by their funnel_event steps and how each is gone back from or skipped. */
const CARDS: CardDef[] = [
  {
    step: "intro_view",
    name: "Intro · Let’s prepare you to discover your sexual archetypes",
    purpose: "Opening card; start with Continue or a tap on the silhouette",
  },
  {
    step: "intro_slide_1",
    name: "Slide 1 · Quality In → Magic Out",
    purpose: "Accurate answers make an accurate report",
    back: "intro_back_1",
    skip: "intro_skip_1",
  },
  {
    step: "intro_slide_2",
    name: "Slide 2 · Judgment-Free Zone",
    purpose: "No good or bad answers; answer what is true",
    back: "intro_back_2",
    skip: "intro_skip_2",
  },
  {
    step: "intro_slide_3",
    name: "Slide 3 · Your Privacy Matters",
    purpose: "Encryption, alias email, link to the Trust Zone",
    back: "intro_back_3",
    skip: "intro_skip_3",
  },
  {
    step: "intro_slide_4",
    name: "Slide 4 · How the Test Works",
    purpose: "~15 min, one question at a time, Dynamic Guidance",
    back: "intro_back_4",
    skip: "intro_skip_4",
  },
  {
    step: "consent_view",
    name: "Consent · Before we begin",
    purpose: "18+ confirmation and terms; I agree or Return to site",
    back: "consent_back",
  },
];

/**
 * The short guide (Mark's Pre Survey Wizard): three cards, then the consent. Survey 2.0's runs see
 * it, and every run while survey_guide_all is on, each with its own version's consent and minutes.
 */
const GUIDE_CARDS: CardDef[] = [
  {
    step: "guide_card_1",
    name: "Card 1 · Three rules to increase your report quality",
    purpose:
      "Be honest, answer freely, stay to the end (about 9 minutes in Survey 2.0, 15 in the classic survey)",
    skip: "guide_skip_1",
  },
  {
    step: "guide_card_2",
    name: "Card 2 · Answer from the perspective of today",
    purpose: "Answer as you are now, not as before or as you wish to be",
    back: "guide_back_2",
    skip: "guide_skip_2",
  },
  {
    step: "guide_card_3",
    name: "Card 3 · Your Privacy Matters",
    purpose: "Everything encrypted; a nickname and an alias email are fine; the Trust Zone",
    back: "guide_back_3",
    skip: "guide_skip_3",
  },
  {
    step: "consent_view",
    name: "Consent · Before we begin",
    purpose:
      "The run's own version: 2.0's two ticks (18+, the use of the answers) or the classic 18+ and terms; I agree or Return to site",
    back: "consent_back",
  },
];

/**
 * A table of the cards before question 1, the intro's or the short guide's: per card who
 * reached it and as a share of the first card, who went on, the median time to the next card, and
 * Skip, Back and Exit. `known` says whether a card's own figures exist for the range; Skip, Back
 * and Exit need `tracked`.
 */
function cardTable(
  defs: CardDef[],
  rows: IntroFact[],
  opts: { tracked: boolean; firstStep: string; known: (step: string) => boolean }
): IntroCard[] {
  const rowsOf = (step: string) => rows.filter((x) => x.step === step);
  const count = (step: string) => rowsOf(step).reduce((n, x) => n + x.n, 0);
  /** Over the days; null when a day lacks the figure (a reader older than it). */
  const sum = (step: string, pick: (x: IntroFact) => number | null): number | null => {
    const v = rowsOf(step).map(pick);
    return v.every((n): n is number => typeof n === "number") ? v.reduce((a, n) => a + n, 0) : null;
  };
  const first = count(opts.firstStep);
  // The consent's visitors who saw no intro that day: they started from the landing page's card.
  const direct = rowsOf("consent_view").reduce((n, x) => n + x.direct, 0);
  return defs.map((c) => {
    const known = opts.known(c.step);
    const reached = count(c.step);
    const of = (n: number | null) => (known ? ratio(n, reached) : null);
    const later = (n: number | null) => (opts.tracked ? of(n) : null);
    return {
      step: c.step,
      name: c.name,
      purpose: c.purpose,
      reached: known ? reached : null,
      reachedShare: known
        ? ratio(c.step === "consent_view" ? reached - direct : reached, first)
        : null,
      cont: of(sum(c.step, (x) => x.wentOn)),
      medianMs: known ? median(rowsOf(c.step).flatMap((x) => x.ms)) : null,
      skip: c.skip ? later(count(c.skip)) : null,
      back: c.back ? later(count(c.back)) : null,
      exit: later(sum(c.step, (x) => x.left)),
    };
  });
}

export function buildSurveyPage(input: {
  facts: Facts;
  previous: Facts | null;
  benchmark: Facts;
  benchmarkKind: Benchmark;
  filters: ApFilters;
  today: string;
  now: Date;
  questions: SurveyQuestions | null;
  questionsError: string | null;
  introClicks: PostHogResult<IntroClicks> | null;
  /** The period before's, for the intro tiles' change while they come from PostHog. */
  prevIntroClicks?: PostHogResult<IntroClicks> | null;
  /** The sheets' switches now (null: unreadable) and PostHog's figures (null: not read). */
  sheetsOn?: SurveySheetId[] | null;
  sheetsSeen?: PostHogResult<SurveySheetsByOrder> | null;
  /**
   * The short guide, the range's and the period before's (ap_guide_facts; null: not read). Its
   * visitors also leave the intro's consent and question 1 rows.
   */
  guide?: IntroFact[] | null;
  prevGuide?: IntroFact[] | null;
  /**
   * When every run began to see the guide: survey_guide_all's last change while it is on
   * (fetchGuideAllSince, an ISO time); null while it is off or unread.
   */
  guideAllSince?: string | null;
  /**
   * The intro's rows and the guide's for guideCompareRange's days, the intro wizard's last ones
   * before every run saw the guide (null: not needed, or not read).
   */
  beforeAll?: { intro: IntroFact[]; guide: IntroFact[] | null } | null;
  /** The Survey 2.0 test's reads, its switch-on's day to its last (readSurvey2Test); null parts: unread. */
  survey2?: Survey2Read | null;
  /** The test of Survey 2.0's last questions' reads, from Survey 2.0's switch-on's day (readDetailsTest). */
  details?: DetailsRead | null;
  /**
   * The micro-rewards test's finished surveys and their facts, from its switch-on
   * (readMicroRewardsTest); its runs are the last questions test's. Null when nothing was read.
   */
  micro?: MicroRewardsRead | null;
}): SurveyPayload {
  const { filters: f, today, now } = input;
  // The intro's rows are the intro's visitors' (and the landing card's): ap_facts counts every
  // visitor's consent and question 1, Survey 2.0's guide visitors' too.
  const facts = { ...input.facts, intro: withoutGuide(input.facts.intro, input.guide ?? null) };
  const introPrevious = input.previous && {
    ...input.previous,
    intro: withoutGuide(input.previous.intro, input.prevGuide ?? null),
  };
  const scope = assessmentScope(f);
  // The micro-rewards' switch, read with the questions (switchSpell).
  const rewardsSince = input.questions?.rewardsSince ?? null;
  const rewardsUntil = input.questions?.rewardsUntil ?? null;
  // An earlier period the filters can't follow (tablets before they were told apart, sources
  // before they were recorded, new or returning before finishers kept their visit) is not
  // compared.
  const previous =
    input.previous && !peopleBlocked(scope, input.previous.from) ? input.previous : null;
  const t = totals(facts, scope);
  const pRaw = previous ? totals(previous, scope) : null;
  const p: Totals | null = comparableStarts(pRaw, facts.from, previous?.from ?? null, today, scope);
  const caption = bucketCaption(facts.from, facts.to);
  // Starts the filters can't follow, or that read low (before 18 Sep, drafts cleared): blank, as
  // on Assessment A, rather than a low count and a high completion.
  const stB =
    startsBlocked(scope, facts.from, today) ??
    (startsComplete(facts.from, today, scope) ? null : `${STARTS_INCOMPLETE}.`);
  // Why the earlier period's starts can't be compared: its days before the steps recorded the
  // device (under a device filter), else its starts are incomplete.
  const prevWhy = previous ? startsBlocked(scope, previous.from, today) : null;
  const noCmpWhy =
    p && p.starts === null && t.starts !== null
      ? prevWhy
        ? prevWhy.replace(/\.$/, "")
        : "earlier starts incomplete"
      : null;
  const noCmp = noCmpWhy ? `no comparison: ${lowerFirst(noCmpWhy)}` : null;
  // The headline tile says it in grey where the change would stand.
  const noCmpNote = noCmp
    ? { note: `No comparison: ${noCmp.slice("no comparison: ".length)}` }
    : {};
  // The design's Completion (502 ÷ 752): the range's submissions over its starts, as Landing's
  // "Survey complete CVR" and Focus's survey completion read it.
  const prevCompletion = p ? ratio(p.subs, p.starts) : null;
  const tiles: Tile[] = [
    {
      key: "starts",
      label: "Survey starts",
      unit: "count",
      value: t.starts,
      prev: p?.starts ?? null,
      goodWhen: "up",
      spark: trend(facts, scope, (x, from) =>
        startsComplete(from, today, scope) ? x.starts : null
      ),
      foot:
        noCmp ??
        (p?.starts != null
          ? `vs ${p.starts.toLocaleString("en-US")}`
          : "answered at least the first question"),
      blocked: stB,
      trend: caption,
      ...noCmpNote,
    },
    {
      key: "subs",
      label: "Submissions",
      unit: "count",
      value: t.subs,
      prev: p?.subs ?? null,
      goodWhen: "up",
      spark: trend(facts, scope, (x) => x.subs),
      foot: p ? `vs ${p.subs.toLocaleString("en-US")}` : "finished surveys",
      blocked: peopleBlocked(scope, facts.from),
      trend: caption,
    },
    {
      key: "completion",
      label: "Completion",
      unit: "pct",
      value: ratio(t.subs, t.starts),
      prev: prevCompletion,
      goodWhen: "up",
      spark: trend(facts, scope, (x, from) =>
        startsComplete(from, today, scope) ? ratio(x.subs, x.starts) : null
      ),
      foot:
        noCmp ??
        `submissions per start${prevCompletion === null ? "" : ` · vs ${fmt("pct", prevCompletion)}`}`,
      blocked: stB,
      trend: caption,
      ...noCmpNote,
    },
  ];

  const mine = subsIn(facts, scope);
  const bench = subsIn(input.benchmark, {
    ...scope,
    source: "all",
    device: "all",
    tier: "all",
    visitor: "all",
  });
  const benchNote =
    input.benchmarkKind === "all"
      ? "all completed surveys since launch"
      : input.benchmarkKind === "prev"
        ? `all surveys in the previous period, ${rangeLabel(input.benchmark.from, input.benchmark.to)}`
        : "all surveys in the same period";
  // Under a filter the records can't follow, the cards are blank with the reason, never bars
  // of a filtered-out nobody.
  const demoBlocked = peopleBlocked(scope, facts.from);
  const demographics = {
    benchmark: input.benchmarkKind,
    blocked: demoBlocked,
    n: mine.length,
    benchN: bench.length,
    cards: demoBlocked
      ? []
      : [
          // The design's four countries by name, then Other.
          demoCard(
            "Country",
            mine.map((s) => s.country ?? "Not stated"),
            bench.map((s) => s.country ?? "Not stated"),
            "From the country question (15001).",
            undefined,
            5
          ),
          demoCard(
            "Gender",
            mine.map((s) => genderLabel(s.gender)),
            bench.map((s) => genderLabel(s.gender)),
            "From the gender question (15010).",
            ["Women", "Men", "Non-binary", "Other", "Rather not label", "Not stated"]
          ),
          demoCard(
            "Age",
            mine.map((s) => ageBand(s.age)),
            bench.map((s) => ageBand(s.age)),
            "From the age question (15003); 55+ is its 55–64 and 65+.",
            [...AGE_BANDS, "Not stated"]
          ),
          deviceCard(mine, bench, facts.from, input.benchmark.from),
        ],
    note: `This range: ${mine.length.toLocaleString("en-US")} completed surveys. Benchmark: ${benchNote} (${bench.length.toLocaleString("en-US")}). While only Assessment A is live, "all surveys" is this survey.`,
  };

  const on = launched(scope);
  // Skip, Back, Exit and the intro's and consent's own rows start on SURVEY_TRACKING_FROM: a
  // range starting earlier would read them low, so the page says when they start instead.
  const tracked = facts.from >= SURVEY_TRACKING_FROM;
  const cards = cardTable(CARDS, on ? facts.intro : [], {
    tracked,
    firstStep: tracked ? "intro_view" : "intro_slide_1",
    known: (step) => on && (tracked || step.startsWith("intro_slide_")),
  });
  // The short guide: its own cards, recorded from its first day (Skip, Back, Exit too).
  const guideRows = on ? (input.guide ?? []) : [];
  const guide = hasGuideCards(guideRows)
    ? {
        cards: cardTable(GUIDE_CARDS, guideRows, {
          tracked: true,
          firstStep: "guide_card_1",
          known: () => true,
        }),
        tiles: buildGuideTiles(
          facts,
          guideRows,
          input.prevGuide ?? null,
          introCompare(f, facts, input.guideAllSince ?? null, input.beforeAll ?? null)
        ),
        allSince: berlinDayLabel(input.guideAllSince ?? null),
      }
    : null;
  // The day every run began to see the guide (survey_guide_all), while it is on.
  const guideDay =
    input.guideAllSince && Number.isFinite(Date.parse(input.guideAllSince))
      ? reportingDay(new Date(input.guideAllSince))
      : null;
  const introTiles = buildIntroTiles(
    facts,
    introPrevious,
    input.introClicks,
    input.prevIntroClicks ?? null,
    on
  );

  return {
    ...head(f, today, now),
    launched: on,
    tiles,
    demographics,
    intro: {
      cards,
      // PostHog starts on POSTHOG_FROM: a range reaching back before it gets no partial counts,
      // only the reason, as the intro tiles do.
      clicks:
        input.facts.from < POSTHOG_FROM
          ? {
              ok: false,
              error: `From PostHog, which starts on ${rangeLabel(POSTHOG_FROM, POSTHOG_FROM)}: pick a range from that day on.`,
            }
          : input.introClicks,
      recordedFrom: on && !tracked ? rangeLabel(SURVEY_TRACKING_FROM, SURVEY_TRACKING_FROM) : null,
      replacedOn: guideDay !== null && guideDay <= f.to ? rangeLabel(guideDay, guideDay) : null,
      tiles: introTiles,
    },
    guide,
    questions: input.questions,
    questionsError: input.questionsError,
    survey2Readout: buildSurvey2Test({
      questions: input.survey2?.questions ?? null,
      questionsError: input.survey2?.questions ? null : "The questions could not be read.",
      subs: input.survey2?.facts ? subsIn(input.survey2.facts, scope) : [],
      // Without the finishers' facts nobody can be placed: blank, never noughts.
      rows: input.survey2?.facts ? input.survey2.rows : null,
      expert: input.survey2?.expert ?? null,
      blocked: peopleBlocked(scope, SURVEY_2_DAY),
      from: f.from,
      to: f.to,
    }),
    detailsReadout: buildDetailsTest({
      questions: input.details?.questions ?? null,
      questionsError: input.details?.error ?? null,
      from: f.from,
      to: f.to,
    }),
    microRewardsReadout: buildMicroRewardsTest({
      questions: input.details?.questions ?? null,
      questionsError: input.details?.error ?? null,
      // Without the finished surveys' facts none can be placed: blank, never noughts.
      subs: input.micro?.facts ? subsIn(input.micro.facts, scope) : null,
      rows: input.micro?.rows ?? null,
      from: f.from,
      to: f.to,
    }),
    sheets: {
      // A sheet taken out opens for nobody, whatever its switch says (surveySheetsForVisit). The
      // micro-rewards count as on while their switch is.
      on: input.sheetsOn
        ? [
            ...input.sheetsOn.filter((id) => !isRetiredSheet(id)),
            MISS_OUT_SHEET,
            ...(rewardsSince && !rewardsUntil ? MICRO_REWARD_AP_IDS : []),
          ]
        : null,
      seen: f.to < SHEETS_FROM ? null : (input.sheetsSeen ?? null),
      from:
        f.to >= SHEETS_FROM && f.from < SHEETS_FROM ? rangeLabel(SHEETS_FROM, SHEETS_FROM) : null,
      microRewards: rewardsSince
        ? {
            from: reportingDay(new Date(rewardsSince)),
            to: rewardsUntil ? reportingDay(new Date(rewardsUntil)) : null,
          }
        : null,
    },
  };
}

/** The four figures over the cards before question 1: saw, agreed, skipped and left. */
type CardFigures = {
  saw: number | null;
  agreed: number | null;
  skipped: number | null;
  left: number | null;
};

/**
 * The four figures from our own records for one table's cards, the intro's or the short guide's
 * (`defs`, the first card first): visitors on the first card; of those who began (them, and the
 * consent's visitors who saw no card that day: the landing card's), the share who went on from the
 * consent to question 1; Skip intro presses per visitor on the first card; and the share who left
 * on a card or the consent.
 */
function ownFigures(rows: IntroFact[], defs: CardDef[]): CardFigures {
  const rowsOf = (step: string) => rows.filter((r) => r.step === step);
  const count = (step: string) => rowsOf(step).reduce((n, r) => n + r.n, 0);
  const saw = count(defs[0]!.step);
  const direct = rowsOf("consent_view").reduce((n, r) => n + r.direct, 0);
  const began = saw + direct;
  const wentOn = rowsOf("consent_view").map((r) => r.wentOn);
  const agreed = wentOn.every((n): n is number => typeof n === "number")
    ? ratio(
        wentOn.reduce((a, n) => a + n, 0),
        began
      )
    : null;
  const skipped = ratio(
    defs.reduce((n, d) => n + (d.skip ? count(d.skip) : 0), 0),
    saw
  );
  // Everyone who began and never reached question 1 left on one of the cards.
  const left = defs
    .flatMap((d) => rowsOf(d.step).map((r) => r.left))
    .reduce<number | null>((a, n) => (a === null || n === null ? null : a + n), 0);
  return { saw, agreed, skipped, left: left === null ? null : ratio(left, began) };
}

/** Whether the rows hold any of the short guide's cards. */
function hasGuideCards(rows: IntroFact[] | null): rows is IntroFact[] {
  return !!rows?.some((r) => r.step.startsWith("guide_card_"));
}

/** An ISO time as its Berlin day's label ("9 Dec 2026"); null for none or an unreadable one. */
function berlinDayLabel(iso: string | null): string | null {
  if (!iso || !Number.isFinite(Date.parse(iso))) return null;
  const day = reportingDay(new Date(iso));
  return rangeLabel(day, day);
}

/**
 * The days the short guide's tiles read the intro wizard's figures from (Mark, 8 Dec 2026: "We can
 * compare with the previous wizard that was live in the last weeks"). Null: the range's own dates,
 * while survey_guide_all is off or the range ends before the Berlin day it went on (`allSince`, an
 * ISO time). Once the range reaches that day only the landing card's visitors skip the guide, so
 * the intro's figures come from as many days as the range has, just before that day, and from
 * SURVEY_TRACKING_FROM (the intro's own records) at the earliest.
 */
export function guideCompareRange(
  range: Pick<ApFilters, "from" | "to">,
  allSince: string | null
): { from: string; to: string } | null {
  if (!allSince || !Number.isFinite(Date.parse(allSince))) return null;
  const on = reportingDay(new Date(allSince));
  if (range.to < on) return null;
  const to = addDays(on, -1);
  const start = addDays(on, -dayCount(range.from, range.to));
  const from = start < SURVEY_TRACKING_FROM ? SURVEY_TRACKING_FROM : start;
  return from <= to ? { from, to } : null;
}

/** The intro wizard's figures the guide's tiles show under theirs, and how the line names them. */
type IntroCompare = { label: string; figures: CardFigures | null };

/**
 * What the guide's tiles set their figures beside: the intro wizard's for guideCompareRange's days
 * once every run sees the guide (no figures when those days couldn't be read), else for the same
 * dates while the intro's come from our own records; null when there is nothing to set beside them.
 */
function introCompare(
  range: Pick<ApFilters, "from" | "to">,
  facts: Facts,
  allSince: string | null,
  beforeAll: { intro: IntroFact[]; guide: IntroFact[] | null } | null
): IntroCompare | null {
  const days = guideCompareRange(range, allSince);
  if (days) {
    // "the 7 days before 12 Dec 2026": the switch-on's day is the one after the last of them.
    const n = dayCount(days.from, days.to);
    const on = addDays(days.to, 1);
    return {
      label: `Intro wizard, ${n === 1 ? "the day" : `the ${n} days`} before ${rangeLabel(on, on)}`,
      figures: beforeAll ? ownFigures(withoutGuide(beforeAll.intro, beforeAll.guide), CARDS) : null,
    };
  }
  return facts.from >= SURVEY_TRACKING_FROM
    ? { label: "Intro wizard, same dates", figures: ownFigures(facts.intro, CARDS) }
    : null;
}

/**
 * The intro's four figures for a period: from our own records once the period starts on
 * SURVEY_TRACKING_FROM (every visitor), else from PostHog's clicks (a share of its survey
 * sessions). Null where neither can say.
 */
function introFigures(x: Facts, clicks: PostHogResult<IntroClicks> | null): CardFigures {
  if (x.from >= SURVEY_TRACKING_FROM) return ownFigures(x.intro, CARDS);
  const c = clicks && clicks.ok ? clicks.value : null;
  if (!c || !c.opened) return { saw: c ? c.opened : null, agreed: null, skipped: null, left: null };
  // Left before question 1: the sessions that never reached the questions (the engine never
  // started and nothing was answered), not those that only answered nothing.
  return {
    saw: c.opened,
    agreed: c.agreed / c.opened,
    skipped: c.skipped / c.opened,
    left: 1 - c.reachedQ1 / c.opened,
  };
}

function buildIntroTiles(
  facts: Facts,
  previous: Facts | null,
  clicks: PostHogResult<IntroClicks> | null,
  prevClicks: PostHogResult<IntroClicks> | null,
  on: boolean
): Tile[] {
  const now = introFigures(facts, clicks);
  const own = facts.from >= SURVEY_TRACKING_FROM;
  // PostHog's clicks are whole only from POSTHOG_FROM: a period starting earlier is partial.
  const complete = (x: Facts) => x.from >= POSTHOG_FROM;
  // PostHog's clicks stop at the short guide's start (posthog.ts GUIDE_FROM): said under each tile.
  const cut = !own && clicks?.ok ? (clicks.value.until ?? null) : null;
  // Compared only like with like: both periods from our records, or both from PostHog, whole.
  const prev =
    previous !== null &&
    previous.from >= SURVEY_TRACKING_FROM === own &&
    complete(previous) &&
    complete(facts) &&
    !cut
      ? introFigures(previous, prevClicks)
      : null;
  // Our own records give a line per week; PostHog's clicks are read for the whole range only.
  const points = trendBuckets(facts.from, facts.to);
  const spark = (pick: (f: ReturnType<typeof introFigures>) => number | null) =>
    own
      ? points.map((b) =>
          pick(
            introFigures(
              {
                ...facts,
                from: b.from,
                to: b.to,
                intro: facts.intro.filter((r) => r.day >= b.from && r.day <= b.to),
              },
              null
            )
          )
        )
      : [];
  const why = !on
    ? "Not launched."
    : !complete(facts)
      ? `From PostHog, which starts on ${rangeLabel(POSTHOG_FROM, POSTHOG_FROM)}: pick a range from that day on.`
      : now.saw === null
        ? clicks && !clicks.ok
          ? clicks.error
          : "PostHog could not be read just now."
        : null;
  const tile = (
    key: string,
    label: string,
    unit: Tile["unit"],
    pick: (f: ReturnType<typeof introFigures>) => number | null,
    goodWhen: Tile["goodWhen"]
  ): Tile => ({
    key,
    label,
    unit,
    value: pick(now),
    prev: prev ? pick(prev) : null,
    goodWhen,
    spark: spark(pick),
    foot: "",
    blocked: why,
    trend: "",
    // In the change's place, grey: the comparison is off for a cut period.
    ...(cut ? { note: `PostHog's visits to ${cut}` } : {}),
  });
  return [
    tile("intro-saw", "Saw the intro", "count", (x) => x.saw, "up"),
    tile("intro-agreed", "Agreed to consent", "pct", (x) => x.agreed, "up"),
    tile("intro-skipped", "Skipped slides", "pct", (x) => x.skipped, "down"),
    tile("intro-left", "Left before Q1", "pct", (x) => x.left, "down"),
  ];
}

/**
 * The short guide's four figures as headline tiles, as the intro's are, from its own records (it
 * has no PostHog days). Under each, the intro wizard's figure `compare` names (introCompare: the
 * same dates, or once every run sees the guide, as many days just before that); the change is
 * against the period before's guide, when that period had one.
 */
function buildGuideTiles(
  facts: Facts,
  rows: IntroFact[],
  prevRows: IntroFact[] | null,
  compare: IntroCompare | null
): Tile[] {
  const now = ownFigures(rows, GUIDE_CARDS);
  const prev = hasGuideCards(prevRows) ? ownFigures(prevRows, GUIDE_CARDS) : null;
  const points = trendBuckets(facts.from, facts.to);
  const tile = (
    key: string,
    label: string,
    unit: Tile["unit"],
    pick: (f: CardFigures) => number | null,
    goodWhen: Tile["goodWhen"]
  ): Tile => ({
    key,
    label,
    unit,
    value: pick(now),
    prev: prev ? pick(prev) : null,
    goodWhen,
    spark: points.map((b) =>
      pick(
        ownFigures(
          rows.filter((r) => r.day >= b.from && r.day <= b.to),
          GUIDE_CARDS
        )
      )
    ),
    // The change beside the value is against the guide's own period before, not the intro named
    // after it: said so, as "+40.6% · Intro wizard … 141" read as a gap between the two.
    foot: [
      prev && pick(prev) !== null && pick(now) !== null ? "vs the period before" : null,
      compare
        ? `${compare.label}: ${fmt(unit, compare.figures ? pick(compare.figures) : null)}`
        : null,
    ]
      .filter(Boolean)
      .join(" · "),
    blocked: null,
    trend: "",
  });
  return [
    tile("guide-saw", "Saw the guide", "count", (x) => x.saw, "up"),
    tile("guide-agreed", "Agreed to consent", "pct", (x) => x.agreed, "up"),
    tile("guide-skipped", "Skipped cards", "pct", (x) => x.skipped, "down"),
    tile("guide-left", "Left before Q1", "pct", (x) => x.left, "down"),
  ];
}
