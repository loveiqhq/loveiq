/**
 * Ask LoveIQ, a design preview for staging (2 Jan 2027). Every number here is made up: the shape of an
 * answer is real, the figures are examples, and the page says so. The live version would read counts from
 * the survey and keep the rule below, that a number needs at least MIN people behind it.
 */
export const MIN = 100;

/** Shares per answer, 1 "Not true at all" to 7 "Completely true"; `says` completes "62% of women say…". */
export const QUESTIONS = [
  {
    id: "close",
    ask: "Who needs to feel close first?",
    item: "I need to feel emotionally close before I want sex.",
    says: "they need to feel emotionally close before they want sex",
    words: "close closeness emotional connection trust love intimacy feel first",
    base: [6, 8, 9, 15, 20, 23, 19],
    lean: { women: 0.13, men: -0.13, under30: -0.05, mid: 0.02, over45: 0.08 },
  },
  {
    id: "planned",
    ask: "Is planned sex better?",
    item: "I enjoy sex more when it’s planned ahead than when it just happens.",
    says: "they enjoy sex more when it’s planned ahead",
    words: "plan planned schedule spontaneous spontaneity date night better",
    base: [17, 21, 17, 20, 12, 8, 5],
    lean: { women: 0.06, men: -0.06, under30: -0.16, mid: 0.11, over45: 0.05 },
  },
  {
    id: "variety",
    ask: "Who wants more variety?",
    item: "I want more variety: new positions, places, fantasies, or kinds of sex.",
    says: "they want more variety in their sex life",
    words: "variety new novelty boring routine fantasy fantasies positions bored",
    base: [5, 8, 10, 17, 21, 22, 17],
    lean: { women: -0.08, men: 0.1, under30: 0.05, mid: 0.06, over45: -0.12 },
  },
  {
    id: "say",
    ask: "Who can say what turns them on?",
    item: "I’m comfortable expressing what turns me on.",
    says: "they’re comfortable telling someone what turns them on",
    words: "say talk tell express communicate turn turns comfortable shy ask",
    base: [6, 11, 14, 17, 20, 19, 13],
    lean: { women: -0.04, men: 0.05, under30: -0.02, mid: 0.02, over45: 0.03 },
  },
  {
    id: "pressure",
    ask: "What does pressure do?",
    item: "When I feel pressure during sex, I tend to shut down or want to pull away.",
    says: "pressure during sex makes them shut down or pull away",
    words: "pressure stress perform performance anxiety shut down pull away",
    base: [8, 10, 9, 15, 20, 21, 17],
    lean: { women: 0.16, men: -0.17, under30: 0.05, mid: 0, over45: -0.08 },
  },
  {
    id: "happy",
    ask: "Who is happy with their sex life?",
    item: "Right now, I feel satisfied with my sex life.",
    says: "they’re satisfied with their sex life right now",
    words: "happy satisfied satisfaction good enough sex life content",
    base: [14, 17, 15, 18, 15, 13, 8],
    lean: { women: 0.03, men: -0.04, under30: 0.02, mid: -0.06, over45: 0.03 },
  },
] as const;

export const GROUPS = [
  { id: "all", label: "Everyone", of: "adults", people: 1942 },
  { id: "women", label: "Women", of: "women", people: 1096 },
  { id: "men", label: "Men", of: "men", people: 808 },
  { id: "under30", label: "Under 30", of: "people under 30", people: 701 },
  { id: "mid", label: "30 to 44", of: "people aged 30 to 44", people: 846 },
  { id: "over45", label: "45 and over", of: "people aged 45 and over", people: 395 },
  { id: "nonbinary", label: "Nonbinary", of: "nonbinary people", people: 38 },
] as const;

export type Question = (typeof QUESTIONS)[number];
export type QuestionId = Question["id"];
export type Group = (typeof GROUPS)[number];
export type GroupId = Group["id"];

export const question = (id: unknown): Question =>
  QUESTIONS.find((q) => q.id === id) ?? QUESTIONS[0];
export const group = (id: unknown): Group => GROUPS.find((g) => g.id === id) ?? GROUPS[0];

/** What one group answered: whole percents that add up to 100, or null when too few people did. */
export function shares(q: Question, g: Group): number[] | null {
  if (g.people < MIN) return null;
  const lean = (q.lean as Partial<Record<GroupId, number>>)[g.id] ?? 0;
  const weights = q.base.map((w, i) => w * Math.exp(lean * (i - 3)));
  const sum = weights.reduce((a, w) => a + w, 0);
  // largest remainders get the last points, so the seven always make 100
  const exact = weights.map((w) => (100 * w) / sum);
  const whole = exact.map(Math.floor);
  const order = exact.map((x, i) => [x - whole[i]!, i] as const).sort((a, b) => b[0] - a[0]);
  let missing = 100 - whole.reduce((a, w) => a + w, 0);
  for (const [, i] of order) if (missing-- > 0) whole[i]! += 1;
  return whole;
}

/** "Say so" is 5, 6 or 7. */
export const sayingSo = (s: number[]): number => s[4]! + s[5]! + s[6]!;

/** The sentence a journalist can quote. */
export const quote = (q: Question, g: Group, s: number[]): string =>
  `${sayingSo(s)}% of ${g.of} say ${q.says}.`;

const plain = (s: string) => s.toLowerCase().replace(/[^a-z ]/g, " ");

/** The questions that fit what someone typed, best first; all of them for an empty field. */
export function find(text: string): Question[] {
  const typed = plain(text)
    .split(" ")
    .filter((w) => w.length > 2);
  if (!typed.length) return [...QUESTIONS];
  return QUESTIONS.map((q) => {
    const has = plain(`${q.ask} ${q.item} ${q.words}`).split(" ");
    return [typed.filter((w) => has.some((h) => h.startsWith(w))).length, q] as const;
  })
    .filter(([n]) => n > 0)
    .sort((a, b) => b[0] - a[0])
    .map(([, q]) => q);
}
