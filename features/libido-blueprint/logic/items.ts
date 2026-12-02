/**
 * The Libido Blueprint survey: every question in order, who sees it, and the rules that decide
 * (Sanjin's "Libido-Blueprint-Survey-Spec-v1.2", 2 Dec 2026, sheets Items, Flow and Logic).
 *
 * The SESII-W/M and SDI-2 are licensed and their wording is confidential, and this repo is public.
 * So it holds only their ids, order, answer values and reversals. Their questions, answer labels and
 * instructions are kept outside the repo and joined to these items by id.
 */

export type Part = "intake" | "sesii" | "sdi2" | "desire" | "body" | "lately" | "relationship";
export type ShownTo = "everyone" | "in_relationship" | "single" | "has_partner" | "gap";
export type Value = number | string;
export type Answers = Partial<Record<string, Value | readonly string[]>>;

export interface Option {
  value: Value;
  /** Absent for licensed items: the label comes with their wording. */
  label?: string;
}

export interface Item {
  id: string;
  part: Part;
  /** Exact wording. Absent for licensed items. */
  text?: string;
  type: "single" | "multi" | "number" | "scale";
  options?: readonly Option[];
  scale?: { min: number; max: number; minLabel?: string; maxLabel?: string };
  required: boolean;
  shownTo: ShownTo;
  /** Scoring uses `reverse - answer`. Answers are stored as given. */
  reverse?: 4 | 5;
  licensed?: true;
}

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
/** SDI-2 frequency items, answered 0 to 7. C.3 to C.13 otherwise use a 0 to 8 scale; C.14 is a 0 to 8 choice. */
const SDI_FREQUENCY = new Set<string>(["C.1", "C.2", "C.10"]);

const sesii = SESII_ORDER.map((id): Item => ({
  id,
  part: "sesii",
  type: "single",
  options: values(1, 4),
  required: true,
  shownTo: "everyone",
  licensed: true,
  ...(SESII_REVERSED.has(id) ? { reverse: 5 as const } : {}),
}));

const sdi2 = Array.from({ length: 14 }, (_, i): Item => {
  const id = `C.${i + 1}`;
  const base = {
    id,
    part: "sdi2" as const,
    required: true,
    shownTo: "everyone" as const,
    licensed: true as const,
  };
  if (SDI_FREQUENCY.has(id)) return { ...base, type: "single", options: values(0, 7) };
  if (id === "C.14") return { ...base, type: "single", options: values(0, 8) };
  return { ...base, type: "scale", scale: { min: 0, max: 8 } };
});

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
    required: true,
    shownTo: "everyone",
  },
  {
    id: "INT.A",
    part: "intake",
    text: "How old are you?",
    type: "number",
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
    required: false,
    shownTo: "in_relationship",
  },
  {
    id: "INT.P",
    part: "intake",
    text: "Do you have a regular sexual partner?",
    type: "single",
    options: [
      { value: "yes", label: "yes" },
      { value: "sometimes", label: "sometimes" },
      { value: "no", label: "no" },
    ],
    required: false,
    shownTo: "single",
  },
  ...sesii,
  ...sdi2,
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
    required: true,
    shownTo: "everyone",
  },
  {
    id: "DS1",
    part: "desire",
    text: "How often do you feel like having sex out of the blue, before anything has happened?",
    type: "single",
    options: [
      { value: 0, label: "Never" },
      { value: 1, label: "Rarely" },
      { value: 2, label: "Sometimes" },
      { value: 3, label: "Often" },
      { value: 4, label: "Very often" },
    ],
    required: true,
    shownTo: "everyone",
  },
  {
    id: "DS2",
    part: "desire",
    text: "How often does wanting sex start once you’re being touched or kissed?",
    type: "single",
    options: [
      { value: 0, label: "Never" },
      { value: 1, label: "Rarely" },
      { value: 2, label: "Sometimes" },
      { value: 3, label: "Often" },
      { value: 4, label: "Very often" },
    ],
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
    required: true,
    shownTo: "everyone",
  },
  {
    id: "G1",
    part: "body",
    text: "I feel guilty about my sexual thoughts or desires.",
    type: "single",
    options: [
      { value: 0, label: "Never" },
      { value: 1, label: "Rarely" },
      { value: 2, label: "Sometimes" },
      { value: 3, label: "Often" },
      { value: 4, label: "Very often" },
    ],
    required: true,
    shownTo: "everyone",
  },
  {
    id: "G2",
    part: "body",
    text: "Wanting sex feels like something to be ashamed of.",
    type: "single",
    options: [
      { value: 0, label: "Never" },
      { value: 1, label: "Rarely" },
      { value: 2, label: "Sometimes" },
      { value: 3, label: "Often" },
      { value: 4, label: "Very often" },
    ],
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
    required: true,
    shownTo: "everyone",
  },
  {
    id: "PHQ-2.1",
    part: "lately",
    text: "Over the last 2 weeks, how often have you been bothered by little interest or pleasure in doing things?",
    type: "single",
    options: [
      { value: 0, label: "Not at all" },
      { value: 1, label: "Several days" },
      { value: 2, label: "More than half the days" },
      { value: 3, label: "Nearly every day" },
    ],
    required: true,
    shownTo: "everyone",
  },
  {
    id: "PHQ-2.2",
    part: "lately",
    text: "Over the last 2 weeks, how often have you been bothered by feeling down, depressed or hopeless?",
    type: "single",
    options: [
      { value: 0, label: "Not at all" },
      { value: 1, label: "Several days" },
      { value: 2, label: "More than half the days" },
      { value: 3, label: "Nearly every day" },
    ],
    required: true,
    shownTo: "everyone",
  },
  {
    id: "GAD-2.1",
    part: "lately",
    text: "Over the last 2 weeks, how often have you been bothered by feeling nervous, anxious or on edge?",
    type: "single",
    options: [
      { value: 0, label: "Not at all" },
      { value: 1, label: "Several days" },
      { value: 2, label: "More than half the days" },
      { value: 3, label: "Nearly every day" },
    ],
    required: true,
    shownTo: "everyone",
  },
  {
    id: "GAD-2.2",
    part: "lately",
    text: "Over the last 2 weeks, how often have you been bothered by not being able to stop or control worrying?",
    type: "single",
    options: [
      { value: 0, label: "Not at all" },
      { value: 1, label: "Several days" },
      { value: 2, label: "More than half the days" },
      { value: 3, label: "Nearly every day" },
    ],
    required: true,
    shownTo: "everyone",
  },
  {
    id: "PSS.1",
    part: "lately",
    text: "In the past month, how often have you felt that you were unable to control the important things in your life?",
    type: "single",
    options: [
      { value: 0, label: "Never" },
      { value: 1, label: "Almost never" },
      { value: 2, label: "Sometimes" },
      { value: 3, label: "Fairly often" },
      { value: 4, label: "Very often" },
    ],
    required: true,
    shownTo: "everyone",
  },
  {
    id: "PSS.2",
    part: "lately",
    text: "In the past month, how often have you felt sure you could handle your personal problems?",
    type: "single",
    options: [
      { value: 0, label: "Never" },
      { value: 1, label: "Almost never" },
      { value: 2, label: "Sometimes" },
      { value: 3, label: "Fairly often" },
      { value: 4, label: "Very often" },
    ],
    required: true,
    shownTo: "everyone",
    reverse: 4,
  },
  {
    id: "PSS.3",
    part: "lately",
    text: "In the past month, how often have you felt that things were going well for you?",
    type: "single",
    options: [
      { value: 0, label: "Never" },
      { value: 1, label: "Almost never" },
      { value: 2, label: "Sometimes" },
      { value: 3, label: "Fairly often" },
      { value: 4, label: "Very often" },
    ],
    required: true,
    shownTo: "everyone",
    reverse: 4,
  },
  {
    id: "PSS.4",
    part: "lately",
    text: "In the past month, how often have you felt that problems were piling up too high to deal with?",
    type: "single",
    options: [
      { value: 0, label: "Never" },
      { value: 1, label: "Almost never" },
      { value: 2, label: "Sometimes" },
      { value: 3, label: "Fairly often" },
      { value: 4, label: "Very often" },
    ],
    required: true,
    shownTo: "everyone",
  },
  {
    id: "C6",
    part: "lately",
    text: "Is anything affecting your desire right now? Choose any that apply.",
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
      { value: "none", label: "none" },
    ],
    required: false,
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
      { value: "na", label: "doesn’t apply" },
    ],
    required: true,
    shownTo: "has_partner",
  },
  {
    id: "R3",
    part: "relationship",
    text: "How much does this difference cause tension?",
    type: "scale",
    scale: { min: 1, max: 5, minLabel: "Not at all", maxLabel: "A lot" },
    required: true,
    shownTo: "gap",
  },
  {
    id: "R4",
    part: "relationship",
    text: "How often do you have sex mainly to avoid tension or disappointment?",
    type: "single",
    options: [
      { value: "never", label: "never" },
      { value: "rarely", label: "rarely" },
      { value: "sometimes", label: "sometimes" },
      { value: "often", label: "often" },
    ],
    required: false,
    shownTo: "gap",
  },
  {
    id: "R5",
    part: "relationship",
    text: "How often do you and your partner end up in tension or arguments?",
    type: "single",
    options: [
      { value: "never", label: "never" },
      { value: "rarely", label: "rarely" },
      { value: "sometimes", label: "sometimes" },
      { value: "often", label: "often" },
    ],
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
    required: true,
    shownTo: "has_partner",
  },
];

export const ITEM = new Map(ITEMS.map((i) => [i.id, i]));

const GAP = new Set(["much_less", "bit_less", "bit_more", "much_more"]);

/** "Has a partner" (L4): in a relationship, or a regular sexual partner yes or sometimes. */
export const hasPartner = (a: Answers): boolean =>
  a["INT.S"] === "yes" || a["INT.P"] === "yes" || a["INT.P"] === "sometimes";

/** L1: under 18 ends the survey and nothing is stored. */
export const isAdult = (a: Answers): boolean => typeof a["INT.A"] === "number" && a["INT.A"] >= 18;

/** L2 to L6: whether an item is shown, given the answers so far. */
export function isShown(item: Item, a: Answers): boolean {
  switch (item.shownTo) {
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
  }
}

/** L11: after a changed answer, drop every answer whose "Shown to" rule no longer holds. */
export function pruneHidden(a: Answers): Answers {
  let cur = a;
  for (;;) {
    const next = Object.fromEntries(
      Object.entries(cur).filter(([id]) => {
        const item = ITEM.get(id);
        return !item || isShown(item, cur);
      })
    );
    if (Object.keys(next).length === Object.keys(cur).length) return next;
    cur = next;
  }
}

/** L7: "none" clears every other C6 option, and any other option clears "none". */
export function toggleC6(current: readonly string[], code: string): string[] {
  if (current.includes(code)) return current.filter((c) => c !== code);
  return code === "none" ? ["none"] : [...current.filter((c) => c !== "none"), code];
}

function isValid(item: Item, v: Answers[string]): boolean {
  if (v === undefined) return false;
  if (item.type === "number")
    return Number.isInteger(v) && (v as number) >= 18 && (v as number) <= 120;
  if (item.type === "scale")
    return (
      Number.isInteger(v) && (v as number) >= item.scale!.min && (v as number) <= item.scale!.max
    );
  const allowed = new Set(item.options!.map((o) => o.value));
  if (item.type === "multi") return Array.isArray(v) && v.every((c) => allowed.has(c));
  return allowed.has(v as Value);
}

/** L12: shown, required items without a valid answer. Shown, optional items with an invalid one count too. */
export function invalidAnswers(a: Answers): string[] {
  return ITEMS.filter(
    (i) => isShown(i, a) && (i.required || a[i.id] !== undefined) && !isValid(i, a[i.id])
  ).map((i) => i.id);
}

export interface Wording {
  text: string;
  /** Answer labels in value order; for a scale, its two ends. */
  labels: string[] | null;
}

/** Joins the licensed wording (kept outside the repo) to its items by id. Throws if any is missing. */
export function withWording(items: readonly Item[], wording: ReadonlyMap<string, Wording>): Item[] {
  const out = items.map((item): Item => {
    const w = wording.get(item.id);
    if (!item.licensed || !w) return item;
    if (item.scale) {
      return {
        ...item,
        text: w.text,
        scale: { ...item.scale, minLabel: w.labels?.[0], maxLabel: w.labels?.[1] },
      };
    }
    return {
      ...item,
      text: w.text,
      options: item.options?.map((o, k) => ({ ...o, label: w.labels?.[k] })),
    };
  });
  const missing = out.filter(
    (i) =>
      !i.text ||
      i.options?.some((o) => !o.label) ||
      (i.scale && (!i.scale.minLabel || !i.scale.maxLabel))
  );
  if (missing.length)
    throw new Error(`Libido Blueprint wording missing for: ${missing.map((i) => i.id).join(", ")}`);
  return out;
}
