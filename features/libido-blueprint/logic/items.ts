/**
 * The Libido Blueprint survey: every question in order, who sees it, the rules that decide and the
 * lines each screen shows (Sanjin's "Survey Spec · Final", version 1.5 of 17 Dec 2026: sheets
 * Desire_Blueprint_V1, Flow and Logic).
 *
 * The SESII-W/M and SDI-2 are licensed and their wording is confidential, and this repo is public.
 * So it holds only their ids, order, answer values and reversals. Their questions, answer labels and
 * instructions are kept outside the repo and joined to these items by id.
 */

/** How long the survey takes, as its intro, the short guide's first card and the retake email say. */
export const SURVEY_MINUTES = 10;

export type Part =
  | "intake"
  | "sesii"
  | "sdi2"
  | "ai1"
  | "desire"
  | "body"
  | "lately"
  | "relationship"
  | "ai2"
  | "closing";
export type ShownTo =
  | "everyone"
  | "in_relationship"
  | "single"
  | "has_partner"
  | "gap"
  /** Mira's follow-up: only once she has asked it (L16), so never after a skipped AI question. */
  | "ai1_followup"
  | "ai2_followup"
  /** END.7: unless END.6 is "Nothing, I’m just curious" (L17). */
  | "wants_change";
export type Value = number | string;
export type Answers = Partial<Record<string, Value | readonly string[]>>;

export interface Option {
  value: Value;
  /** Absent for licensed items: the label comes with their wording. */
  label?: string;
  /** Only these people see the option (L18: END.6's partner option). */
  shownTo?: ShownTo;
  /** What men (INT.G = man) see instead (L18). */
  labelMen?: string;
}

export interface Item {
  id: string;
  part: Part;
  /** Exact wording. Absent for licensed items (and for Mira's follow-ups: she writes them). */
  text?: string;
  type: "single" | "multi" | "number" | "scale" | "text";
  options?: readonly Option[];
  scale?: {
    min: number;
    max: number;
    minLabel?: string;
    maxLabel?: string;
    /** Part 1: every dot carries its answer label underneath (licensed, so from the database). */
    pointLabels?: readonly string[];
    /** The dots are one size, except on C.9 and C.13 (much less to much more), whose ends are bigger. */
    uniform?: boolean;
  };
  /** A free-text answer: at most this many characters. */
  maxLength?: number;
  required: boolean;
  shownTo: ShownTo;
  /** Scoring uses `reverse - answer`. Answers are stored as given. */
  reverse?: 4 | 5;
  licensed?: true;
  /** The spec's "Info and guidance": one short line under the question. Licensed items' come from the database. */
  guide?: string;
  /** The spec's "Answer format guidance", the purple line ("Tap a dot to answer."). */
  format?: string;
  /** "What the answers mean", our own questions only: each answer's explanation, by its stored value. */
  explain?: Readonly<Record<string, string>>;
}

/**
 * "Why we ask this", one line per section, so it never gives away what one question measures. The
 * questions about you and the closing questions have none (Survey Spec v1.5, Read me).
 */
export const WHY: Readonly<Record<Part, string | null>> = {
  intake: null,
  sesii:
    "Your answers here go into How your libido works, What turns you on and What turns you off.",
  sdi2: "Your answers here go into Your profile and Where your desire goes.",
  ai1: "Not scored and not in your report. It helps us understand what brings people here and what they hope for.",
  desire:
    "Your answers here go into How your libido works, Where your desire goes and What’s getting in the way.",
  body: "Your answers here help us find the reasons behind your desire, in What’s getting in the way.",
  lately:
    "Your answers here help us find your reasons and go into What you can stop worrying about.",
  relationship:
    "Your answers here go into Where your desire goes, your reasons and What you can stop worrying about.",
  ai2: "Not scored and not in your report. It helps us understand what brings people here and what they hope for.",
  closing: null,
};

const TAP = "Tap a dot to answer.";
const ONE = "Select one option.";
/** Free-text answers (AI.1, AI.2 and Mira's follow-ups): at most 500 characters (Data sheet). */
export const TEXT_MAX = 500;

const values = (lo: number, hi: number): Option[] =>
  Array.from({ length: hi - lo + 1 }, (_, i) => ({ value: lo + i }));

/** SESII-W/M items in the order of the original form (1 to 30). */
export const SESII_ORDER = [
  "A2.3",
  "B1.1",
  "B3.1",
  "A1.1",
  "A2.1",
  "A3.1",
  "B2.1",
  "A1.3",
  "B3.2",
  "A2.5",
  "B1.2",
  "B1.3",
  "A1.5",
  "B1.7",
  "A3.4",
  "B3.5",
  "B2.3",
  "B1.4",
  "B1.5",
  "A2.4",
  "A1.2",
  "B3.3",
  "A3.3",
  "B3.4",
  "A1.4",
  "A2.2",
  "B1.6",
  "B1.8",
  "A3.2",
  "B2.2",
] as const;
const SESII_REVERSED = new Set<string>(["A3.1", "B3.3", "A3.2"]);
/** SDI-2 frequency items, answered 0 to 7. C.3 to C.13 otherwise use a 0 to 8 scale. C.14 is not asked (8 Dec 2026). */
const SDI_FREQUENCY = new Set<string>(["C.1", "C.2", "C.10"]);
/** C.9 and C.13 run from much less to much more: the only scales whose end dots are bigger. */
const SDI_WIDE_ENDS = new Set<string>(["C.9", "C.13"]);

/** Part 1: four dots, each with its licensed answer label underneath; stored 1 to 4 as answered. */
const sesii = SESII_ORDER.map((id): Item => ({
  id,
  part: "sesii",
  type: "scale",
  scale: { min: 1, max: 4, uniform: true },
  format: TAP,
  required: true,
  shownTo: "everyone",
  licensed: true,
  ...(SESII_REVERSED.has(id) ? { reverse: 5 as const } : {}),
}));

const sdi2 = Array.from({ length: 13 }, (_, i): Item => {
  const id = `C.${i + 1}`;
  const base = {
    id,
    part: "sdi2" as const,
    required: true,
    shownTo: "everyone" as const,
    licensed: true as const,
  };
  if (SDI_FREQUENCY.has(id)) return { ...base, type: "single", options: values(0, 7), format: ONE };
  return {
    ...base,
    type: "scale",
    scale: { min: 0, max: 8, uniform: !SDI_WIDE_ENDS.has(id) },
    format: TAP,
  };
});

/** Answer labels and their explanations share these shapes on several of our own questions. */
const NEVER_TO_VERY_OFTEN = [
  { value: 0, label: "Never" },
  { value: 1, label: "Rarely" },
  { value: 2, label: "Sometimes" },
  { value: 3, label: "Often" },
  { value: 4, label: "Very often" },
] as const;
const PHQ_GAD = [
  { value: 0, label: "Not at all" },
  { value: 1, label: "Several days" },
  { value: 2, label: "More than half the days" },
  { value: 3, label: "Nearly every day" },
] as const;
const PSS = [
  { value: 0, label: "Never" },
  { value: 1, label: "Almost never" },
  { value: 2, label: "Sometimes" },
  { value: 3, label: "Fairly often" },
  { value: 4, label: "Very often" },
] as const;
const NEVER_TO_OFTEN = [
  { value: "never", label: "never" },
  { value: "rarely", label: "rarely" },
  { value: "sometimes", label: "sometimes" },
  { value: "often", label: "often" },
] as const;
const DESIRE_START_EXPLAIN = {
  "0": "This doesn’t happen to you.",
  "1": "It happens now and then.",
  "2": "It happens fairly regularly.",
  "3": "It happens much of the time.",
  "4": "This is how your desire usually works.",
};
const OPEN = "Write as much or as little as you like.";
const FOLLOW_UP = "Answer in a few words, or skip.";

export const ITEMS: readonly Item[] = [
  {
    id: "INT.G",
    part: "intake",
    text: "How do you describe your gender?",
    type: "single",
    options: [
      { value: "woman", label: "woman" },
      { value: "man", label: "man" },
      { value: "other", label: "another gender" },
    ],
    guide: "Pick what fits you best.",
    format: ONE,
    required: true,
    shownTo: "everyone",
  },
  {
    id: "INT.A",
    part: "intake",
    text: "How old are you?",
    type: "number",
    format: "Enter your age in years.",
    required: true,
    shownTo: "everyone",
  },
  {
    id: "INT.S",
    part: "intake",
    text: "Are you currently in a relationship?",
    type: "single",
    options: [
      { value: "yes", label: "yes" },
      { value: "no", label: "no" },
    ],
    guide: "Living together or not.",
    format: ONE,
    required: true,
    shownTo: "everyone",
  },
  {
    id: "INT.R",
    part: "intake",
    text: "How long have you been in your current relationship?",
    type: "single",
    options: [
      { value: "<1", label: "less than a year" },
      { value: "1-3", label: "1–3 years" },
      { value: "3-5", label: "3–5 years" },
      { value: "5-10", label: "5–10 years" },
      { value: "10+", label: "10+ years" },
    ],
    guide: "Roughly is fine.",
    format: ONE,
    required: true,
    shownTo: "in_relationship",
  },
  {
    id: "INT.P",
    part: "intake",
    text: "Do you have a regular sexual partner?",
    type: "single",
    options: [
      { value: "yes", label: "yes" },
      { value: "no", label: "no" },
    ],
    guide: "Someone you have sex with, without being in a relationship.",
    format: ONE,
    required: true,
    shownTo: "single",
  },
  ...sesii,
  ...sdi2,
  {
    id: "AI.1",
    part: "ai1",
    text: "What made you take this test now, and how is your desire affecting you?",
    type: "text",
    maxLength: TEXT_MAX,
    format: OPEN,
    required: false,
    shownTo: "everyone",
  },
  {
    id: "AI.1.M",
    part: "ai1",
    type: "text",
    maxLength: TEXT_MAX,
    format: FOLLOW_UP,
    required: false,
    shownTo: "ai1_followup",
  },
  {
    id: "D.1",
    part: "desire",
    text: "Right now, how much does your level of sexual desire bother you?",
    type: "single",
    options: [
      { value: 1, label: "Not at all" },
      { value: 2, label: "A little" },
      { value: 3, label: "Somewhat" },
      { value: 4, label: "Quite a bit" },
      { value: 5, label: "Very much" },
    ],
    guide: "Think of these days, not your best or worst day.",
    format: ONE,
    explain: {
      "1": "Your level of desire doesn’t bother you.",
      "2": "It bothers you now and then, but not much.",
      "3": "It bothers you some of the time.",
      "4": "It bothers you often.",
      "5": "It bothers you a lot, most of the time.",
    },
    required: true,
    shownTo: "everyone",
  },
  {
    id: "C1",
    part: "desire",
    text: "For you, your level of desire right now is…",
    type: "single",
    options: [
      { value: "too_low", label: "too low" },
      { value: "about_right", label: "about right" },
      { value: "too_high", label: "too high" },
    ],
    guide: "Go with your own sense, not what seems normal.",
    format: ONE,
    explain: {
      too_low: "You’d like to want sex more than you do.",
      about_right: "Your desire feels right for you.",
      too_high: "You’d like to want sex less than you do, or it feels hard to manage.",
    },
    required: true,
    shownTo: "everyone",
  },
  {
    id: "C2",
    part: "desire",
    text: "Has your desire always been like this?",
    type: "single",
    options: [
      { value: "always", label: "always" },
      { value: "past_year", label: "changed in the past year" },
      { value: "longer_ago", label: "changed longer ago" },
    ],
    guide: "Compare it with how it used to be.",
    format: ONE,
    explain: {
      always: "Your desire has been at about this level for as long as you can remember.",
      past_year: "It’s different from how it was a year ago.",
      longer_ago: "It changed, but more than a year ago.",
    },
    required: true,
    shownTo: "everyone",
  },
  {
    id: "DS1",
    part: "desire",
    text: "How often do you feel like having sex out of the blue, before anything has happened?",
    type: "single",
    options: NEVER_TO_VERY_OFTEN,
    guide: "Go with what’s usual for you.",
    format: ONE,
    explain: DESIRE_START_EXPLAIN,
    required: true,
    shownTo: "everyone",
  },
  {
    id: "DS2",
    part: "desire",
    text: "How often does wanting sex start once you’re being touched or kissed?",
    type: "single",
    options: NEVER_TO_VERY_OFTEN,
    guide: "Go with what’s usual for you.",
    format: ONE,
    explain: DESIRE_START_EXPLAIN,
    required: true,
    shownTo: "everyone",
  },
  {
    id: "C7",
    part: "body",
    text: "During sex, how often do you worry about how your body looks?",
    type: "single",
    options: [
      { value: 0, label: "Never" },
      { value: 1, label: "Rarely" },
      { value: 2, label: "Sometimes" },
      { value: 3, label: "Often" },
      { value: 4, label: "Always" },
    ],
    guide: "Think of sex in general these days.",
    format: ONE,
    explain: {
      "0": "It doesn’t cross your mind.",
      "1": "Now and then, but it passes.",
      "2": "It comes up fairly regularly.",
      "3": "It’s on your mind much of the time.",
      "4": "It’s there almost every time.",
    },
    required: true,
    shownTo: "everyone",
  },
  {
    id: "G1",
    part: "body",
    text: "I feel guilty about my sexual thoughts or desires.",
    type: "single",
    options: NEVER_TO_VERY_OFTEN,
    guide: "Answer for most of the time.",
    format: ONE,
    explain: {
      "0": "You don’t feel guilty about them.",
      "1": "Now and then.",
      "2": "Fairly regularly.",
      "3": "Much of the time.",
      "4": "Almost always.",
    },
    required: true,
    shownTo: "everyone",
  },
  {
    id: "G2",
    part: "body",
    text: "Wanting sex feels like something to be ashamed of.",
    type: "single",
    options: NEVER_TO_VERY_OFTEN,
    guide: "Answer for most of the time.",
    format: ONE,
    explain: {
      "0": "It doesn’t feel shameful.",
      "1": "Now and then.",
      "2": "Fairly regularly.",
      "3": "Much of the time.",
      "4": "Almost always.",
    },
    required: true,
    shownTo: "everyone",
  },
  {
    id: "G3",
    part: "body",
    text: "Growing up, sex was mostly talked about as…",
    type: "single",
    options: [
      { value: "negative", label: "something negative" },
      { value: "not_talked", label: "not talked about" },
      { value: "neutral", label: "neutral" },
      { value: "positive", label: "something positive" },
    ],
    guide: "Think of your family and the people around you as a child.",
    format: ONE,
    explain: {
      negative: "Sex was talked about as something bad, dangerous or shameful.",
      not_talked: "Sex was hardly or never talked about.",
      neutral: "Sex was talked about matter-of-factly.",
      positive: "Sex was talked about as something good and natural.",
    },
    required: true,
    shownTo: "everyone",
  },
  {
    id: "PHQ-2.1",
    part: "lately",
    text: "Over the last 2 weeks, how often have you been bothered by little interest or pleasure in doing things?",
    type: "single",
    options: PHQ_GAD,
    guide: "Count how often, not how strong it felt.",
    format: ONE,
    required: true,
    shownTo: "everyone",
  },
  {
    id: "PHQ-2.2",
    part: "lately",
    text: "Over the last 2 weeks, how often have you been bothered by feeling down, depressed or hopeless?",
    type: "single",
    options: PHQ_GAD,
    guide: "Count how often, not how strong it felt.",
    format: ONE,
    required: true,
    shownTo: "everyone",
  },
  {
    id: "GAD-2.1",
    part: "lately",
    text: "Over the last 2 weeks, how often have you been bothered by feeling nervous, anxious or on edge?",
    type: "single",
    options: PHQ_GAD,
    guide: "Count how often, not how strong it felt.",
    format: ONE,
    required: true,
    shownTo: "everyone",
  },
  {
    id: "GAD-2.2",
    part: "lately",
    text: "Over the last 2 weeks, how often have you been bothered by not being able to stop or control worrying?",
    type: "single",
    options: PHQ_GAD,
    guide: "Count how often, not how strong it felt.",
    format: ONE,
    required: true,
    shownTo: "everyone",
  },
  {
    id: "PSS.1",
    part: "lately",
    text: "In the past month, how often have you felt that you were unable to control the important things in your life?",
    type: "single",
    options: PSS,
    guide: "Think of the past month as a whole.",
    format: ONE,
    required: true,
    shownTo: "everyone",
  },
  {
    id: "PSS.2",
    part: "lately",
    text: "In the past month, how often have you felt sure you could handle your personal problems?",
    type: "single",
    options: PSS,
    guide: "Think of the past month as a whole.",
    format: ONE,
    required: true,
    shownTo: "everyone",
    reverse: 4,
  },
  {
    id: "PSS.3",
    part: "lately",
    text: "In the past month, how often have you felt that things were going well for you?",
    type: "single",
    options: PSS,
    guide: "Think of the past month as a whole.",
    format: ONE,
    required: true,
    shownTo: "everyone",
    reverse: 4,
  },
  {
    id: "PSS.4",
    part: "lately",
    text: "In the past month, how often have you felt that problems were piling up too high to deal with?",
    type: "single",
    options: PSS,
    guide: "Think of the past month as a whole.",
    format: ONE,
    required: true,
    shownTo: "everyone",
  },
  {
    id: "C6",
    part: "lately",
    text: "Is anything affecting your desire right now?",
    type: "multi",
    options: [
      { value: "medication", label: "medication" },
      { value: "illness_pain", label: "illness or pain" },
      { value: "pregnancy_birth", label: "pregnancy or a recent birth" },
      { value: "hormonal", label: "hormonal changes (e.g. menopause, low testosterone)" },
      {
        value: "arousal_trouble",
        label: "trouble getting or staying aroused (e.g. erections, lubrication)",
      },
      { value: "poor_sleep", label: "poor sleep" },
      { value: "big_change", label: "a big life change (e.g. a move, job loss, losing someone)" },
      { value: "alcohol", label: "alcohol or other substances" },
      { value: "none", label: "none of these" },
    ],
    guide: "If nothing applies, choose None of these.",
    format: "Select all that apply.",
    required: true,
    shownTo: "everyone",
  },
  {
    id: "R1",
    part: "relationship",
    text: "How happy are you with things between you and your partner overall?",
    type: "single",
    options: [
      { value: 1, label: "Very unhappy" },
      { value: 2, label: "Unhappy" },
      { value: 3, label: "Mixed" },
      { value: 4, label: "Happy" },
      { value: 5, label: "Very happy" },
    ],
    guide: "Think of your relationship as a whole.",
    format: ONE,
    explain: {
      "1": "Things between you feel bad most of the time.",
      "2": "More is hard than good right now.",
      "3": "Some things are good, some are hard.",
      "4": "Things are mostly good between you.",
      "5": "Things are good between you.",
    },
    required: true,
    shownTo: "has_partner",
  },
  {
    id: "R2",
    part: "relationship",
    text: "Compared with your partner, how much do you want sex?",
    type: "single",
    options: [
      { value: "much_less", label: "much less" },
      { value: "bit_less", label: "a bit less" },
      { value: "same", label: "about the same" },
      { value: "bit_more", label: "a bit more" },
      { value: "much_more", label: "much more" },
    ],
    guide: "Go with your general sense.",
    format: ONE,
    explain: {
      much_less: "You want sex a lot less often than your partner.",
      bit_less: "You want sex somewhat less often.",
      same: "You want it about as often as each other.",
      bit_more: "You want sex somewhat more often.",
      much_more: "You want sex a lot more often than your partner.",
    },
    required: true,
    shownTo: "has_partner",
  },
  {
    id: "R3",
    part: "relationship",
    text: "How much does this difference cause tension?",
    type: "scale",
    scale: { min: 1, max: 5, minLabel: "Not at all", maxLabel: "A lot", uniform: true },
    guide: "Think of tension, arguments or hurt feelings.",
    format: TAP,
    explain: {
      "1": "The difference doesn’t cause tension.",
      "2": "It causes a little tension now and then.",
      "3": "It causes some tension.",
      "4": "It causes a lot of tension.",
      "5": "It’s a constant source of tension.",
    },
    required: true,
    shownTo: "gap",
  },
  {
    id: "R4",
    part: "relationship",
    text: "How often do you have sex mainly to avoid tension or disappointment?",
    type: "single",
    options: NEVER_TO_OFTEN,
    guide: "Answer as honestly as you can. Your answers stay private.",
    format: ONE,
    explain: {
      never: "This doesn’t happen.",
      rarely: "It has happened once or twice.",
      sometimes: "It happens now and then.",
      often: "It happens regularly.",
    },
    required: true,
    shownTo: "gap",
  },
  {
    id: "R5",
    part: "relationship",
    text: "How often do you and your partner end up in tension or arguments?",
    type: "single",
    options: NEVER_TO_OFTEN,
    guide: "Any tension counts, not only big arguments.",
    format: ONE,
    explain: {
      never: "Things stay calm between you.",
      rarely: "Once in a while.",
      sometimes: "Now and then.",
      often: "It happens regularly.",
    },
    required: true,
    shownTo: "has_partner",
  },
  {
    id: "R6",
    part: "relationship",
    text: "Is there something between you that still hurts or bothers you, and hasn’t been resolved?",
    type: "single",
    options: [
      { value: "no", label: "no" },
      { value: "a_little", label: "a little" },
      { value: "a_lot", label: "a lot" },
    ],
    guide: "Big or small, recent or long ago.",
    format: ONE,
    explain: {
      no: "Nothing is left unresolved.",
      a_little: "Something small still bothers you.",
      a_lot: "Something still hurts a lot.",
    },
    required: true,
    shownTo: "has_partner",
  },
  {
    id: "AI.2",
    part: "ai2",
    text: "If one thing about your desire could be different, what would it be?",
    type: "text",
    maxLength: TEXT_MAX,
    format: OPEN,
    required: false,
    shownTo: "everyone",
  },
  {
    id: "AI.2.M",
    part: "ai2",
    type: "text",
    maxLength: TEXT_MAX,
    format: FOLLOW_UP,
    required: false,
    shownTo: "ai2_followup",
  },
  // The four closing questions (17 Dec 2026), not scored. END.2, END.4 and END.5 are gone.
  {
    id: "END.6",
    part: "closing",
    text: "What would you most like to change right now?",
    type: "single",
    options: [
      { value: "more_desire", label: "Feel more desire", labelMen: "Have more sex drive" },
      { value: "less_pressure", label: "Feel less pressure around sex" },
      {
        value: "match_partner",
        label: "Want sex about as much as my partner does",
        shownTo: "has_partner",
      },
      { value: "understand", label: "Understand my desire better" },
      { value: "body", label: "Feel better in my body during sex" },
      { value: "nothing", label: "Nothing, I’m just curious" },
    ],
    guide: "Choose the one that matters most to you.",
    format: ONE,
    required: true,
    shownTo: "everyone",
  },
  {
    id: "END.7",
    part: "closing",
    // textOf names the change chosen in END.6, which comes first and is required: this is a fallback.
    text: "How important is this change to you?",
    type: "scale",
    scale: {
      min: 1,
      max: 7,
      minLabel: "Not at all important",
      maxLabel: "Extremely important",
      uniform: true,
    },
    guide: "Think about the next few months.",
    format: TAP,
    required: true,
    shownTo: "wants_change",
  },
  {
    id: "END.1",
    part: "closing",
    text: "If you could get help with what you want to work on, which would you choose?",
    type: "multi",
    options: [
      { value: "guide", label: "A short guide (read at your own pace, with steps to improve)" },
      {
        value: "program_4w",
        label: "A 4-week program (guided weekly exercises, alone or with a partner)",
      },
      {
        value: "ai_coach",
        label: "An AI coach (talk it through any time and get tips that fit you)",
      },
      {
        value: "expert_session",
        label: "A session with an expert (one hour, one-to-one, with a sex therapist or coach)",
      },
      {
        value: "small_group",
        label: "A small group (four live sessions with a few others and a facilitator)",
      },
      { value: "none", label: "None of these" },
    ],
    format: "Select all that apply.",
    required: true,
    shownTo: "everyone",
  },
  {
    id: "END.3",
    part: "closing",
    text: "How much did you enjoy taking this survey?",
    type: "scale",
    scale: { min: 1, max: 7, minLabel: "Not at all", maxLabel: "Extremely", uniform: true },
    guide: "Go with your overall feeling, not just the last few questions.",
    format: TAP,
    required: true,
    shownTo: "everyone",
  },
];

export const ITEM = new Map(ITEMS.map((i) => [i.id, i]));

const GAP = new Set(["much_less", "bit_less", "bit_more", "much_more"]);

/** "Has a partner" (L4): in a relationship, or a regular sexual partner. */
export const hasPartner = (a: Answers): boolean => a["INT.S"] === "yes" || a["INT.P"] === "yes";

/**
 * Mira's follow-up question, stored with the answer to it (L16, Data sheet): `AI.1.M_question`
 * holds what she asked. Not an item: nobody answers it, and scoring never reads it.
 */
export const FOLLOW_UP_QUESTION: Readonly<Record<string, string>> = {
  "AI.1": "AI.1.M_question",
  "AI.2": "AI.2.M_question",
};
const QUESTION_KEYS = new Set(Object.values(FOLLOW_UP_QUESTION));
/** Keys stored with the answers that are not items: Mira's follow-up questions. */
export const isFollowUpQuestionKey = (key: string): boolean => QUESTION_KEYS.has(key);

const asked = (a: Answers, key: string): boolean =>
  typeof a[key] === "string" && (a[key] as string).trim() !== "";

/** L1: under 18 ends the survey and nothing is stored. */
export const isAdult = (a: Answers): boolean => typeof a["INT.A"] === "number" && a["INT.A"] >= 18;

/** Whether these answers put a person in a "Shown to" group (L2 to L6, L16 to L18). */
function audience(to: ShownTo, a: Answers): boolean {
  switch (to) {
    case "everyone":
      return true;
    case "in_relationship":
      return a["INT.S"] === "yes";
    case "single":
      return a["INT.S"] === "no";
    case "has_partner":
      return hasPartner(a);
    case "gap":
      return hasPartner(a) && GAP.has(String(a.R2));
    case "ai1_followup":
      return asked(a, "AI.1") && asked(a, "AI.1.M_question");
    case "ai2_followup":
      return asked(a, "AI.2") && asked(a, "AI.2.M_question");
    case "wants_change":
      return a["END.6"] !== "nothing";
  }
}

/** Whether an item is shown, given the answers so far. */
export const isShown = (item: Item, a: Answers): boolean => audience(item.shownTo, a);

/** The options this person sees, in the words for them (L18). */
export function optionsFor(item: Item, a: Answers): Option[] {
  const man = a["INT.G"] === "man";
  return (item.options ?? [])
    .filter((o) => !o.shownTo || audience(o.shownTo, a))
    .map((o) => (man && o.labelMen ? { ...o, label: o.labelMen } : o));
}

/** END.7 names the END.6 choice (L17). */
const CHANGE: ReadonlyMap<unknown, string> = new Map([
  ["more_desire", "feel more desire"],
  ["less_pressure", "feel less pressure around sex"],
  ["match_partner", "want sex about as much as your partner does"],
  ["understand", "understand your desire better"],
  ["body", "feel better in your body during sex"],
]);

/** The question as this person reads it: END.7 names the change chosen in END.6 (L17). */
export function textOf(item: Item, a: Answers): string | undefined {
  if (item.id !== "END.7") return item.text;
  const change =
    a["END.6"] === "more_desire" && a["INT.G"] === "man"
      ? "have more sex drive"
      : CHANGE.get(a["END.6"]);
  return change ? `How important is it to you to ${change}?` : item.text;
}

/**
 * L11: after a changed answer, drop every answer whose "Shown to" rule no longer holds. Mira's
 * question goes with the AI answer it was written for.
 */
export function pruneHidden(a: Answers): Answers {
  let cur = a;
  for (;;) {
    const next = Object.fromEntries(
      Object.entries(cur).filter(([id]) => {
        if (isFollowUpQuestionKey(id)) {
          const source = Object.keys(FOLLOW_UP_QUESTION).find((k) => FOLLOW_UP_QUESTION[k] === id);
          return source !== undefined && asked(cur, source);
        }
        const item = ITEM.get(id);
        if (!item) return true;
        // An option that is no longer offered goes too (L18: END.6's partner option).
        const v = cur[id];
        return (
          isShown(item, cur) &&
          !item.options?.some((o) => o.value === v && o.shownTo && !audience(o.shownTo, cur))
        );
      })
    );
    if (Object.keys(next).length === Object.keys(cur).length) return next;
    cur = next;
  }
}

/** L7 (C6) and END.1: "none" clears every other option, and any other option clears "none". */
export function toggleNone(current: readonly string[], code: string): string[] {
  if (current.includes(code)) return current.filter((c) => c !== code);
  return code === "none" ? ["none"] : [...current.filter((c) => c !== "none"), code];
}

function isValid(item: Item, v: Answers[string], a: Answers): boolean {
  if (v === undefined) return false;
  if (item.type === "text")
    return typeof v === "string" && v.trim() !== "" && v.length <= (item.maxLength ?? TEXT_MAX);
  if (item.type === "number")
    return Number.isInteger(v) && (v as number) >= 18 && (v as number) <= 120;
  if (item.type === "scale")
    return (
      Number.isInteger(v) && (v as number) >= item.scale!.min && (v as number) <= item.scale!.max
    );
  const allowed = new Set(optionsFor(item, a).map((o) => o.value));
  if (item.type === "multi") return Array.isArray(v) && v.every((c) => allowed.has(c));
  return allowed.has(v as Value);
}

/** L12: shown, required items without a valid answer. Shown, optional items with an invalid one count too. */
export function invalidAnswers(a: Answers): string[] {
  return ITEMS.filter(
    (i) => isShown(i, a) && (i.required || a[i.id] !== undefined) && !isValid(i, a[i.id], a)
  ).map((i) => i.id);
}

export interface Wording {
  text: string;
  /** Answer labels in value order; for a scale, its two ends. */
  labels: string[] | null;
}

/** The database key of a licensed item's guide line (its examples come from the licensed wording). */
export const guideKey = (id: string): string => `guide:${id}`;

/**
 * Joins the licensed wording (kept outside the repo) to its items by id: the question, its answer
 * labels (Part 1: one under every dot; a 0 to 8 scale: its two ends) and its guide line. Throws if a
 * question or a label is missing; a missing guide line only leaves the line out.
 */
export function withWording(items: readonly Item[], wording: ReadonlyMap<string, Wording>): Item[] {
  const out = items.map((item): Item => {
    const w = wording.get(item.id);
    if (!item.licensed || !w) return item;
    const guide = wording.get(guideKey(item.id))?.text || undefined;
    if (item.scale) {
      const every = item.part === "sesii";
      return {
        ...item,
        text: w.text,
        guide,
        scale: every
          ? { ...item.scale, pointLabels: w.labels ?? undefined }
          : { ...item.scale, minLabel: w.labels?.[0], maxLabel: w.labels?.[1] },
      };
    }
    return {
      ...item,
      text: w.text,
      guide,
      options: item.options?.map((o, k) => ({ ...o, label: w.labels?.[k] })),
    };
  });
  const missing = out.filter(
    (i) =>
      (!i.text && i.shownTo !== "ai1_followup" && i.shownTo !== "ai2_followup") ||
      i.options?.some((o) => !o.label) ||
      (i.scale &&
        (i.scale.pointLabels
          ? i.scale.pointLabels.length !== i.scale.max - i.scale.min + 1 ||
            i.scale.pointLabels.some((l) => !l)
          : !i.scale.minLabel || !i.scale.maxLabel))
  );
  if (missing.length)
    throw new Error(`Libido Blueprint wording missing for: ${missing.map((i) => i.id).join(", ")}`);
  return out;
}
