/**
 * The body confidence guide's outline: what may be shown outside the guide, and so may reach the
 * browser. Mira's search, picks, checks and replies name the practices and link to them
 * (/mira/guide#practice-N), so each practice's number, name, time, when to try it and stage are
 * here, word for word from Mark's board "MVP v2" (2 Dec 2026), as are the page's sections. The
 * rest of the guide is paid copy in features/guides/content, which no browser code may import.
 * tests/guide-outline.test.ts keeps this equal to the board's lists.
 */

export type PracticeId = "notice" | "scan" | "func" | "kind" | "cond" | "touch" | "slow";

export type PracticeOutline = {
  /** Mira's number for it, and its anchor on the page: #practice-1 to #practice-7. */
  number: number;
  id: PracticeId;
  name: string;
  time: string;
  /** The board's "when": the moment the practice is for, one sentence. */
  when: string;
  /** The stage it belongs to, one of the three. */
  stage: string;
};

export const PRACTICE_OUTLINE: PracticeOutline[] = [
  {
    number: 1,
    id: "notice",
    name: "Notice the watcher",
    time: "2 min a day",
    when: "You catch yourself looking at yourself from the outside, in or out of bed.",
    stage: "Get out of your head",
  },
  {
    number: 2,
    id: "scan",
    name: "Body scan",
    time: "10–15 min",
    when: "Your body feels like something you look at, rather than something you feel from the inside.",
    stage: "Get out of your head",
  },
  {
    number: 3,
    id: "func",
    name: "What my body does for me",
    time: "15 min",
    when: "Your body feels like something to be judged rather than something you live in.",
    stage: "Make peace with your body",
  },
  {
    number: 4,
    id: "kind",
    name: "Kindness for body worry",
    time: "10 min",
    when: "A wave of body worry hits, before or after intimacy.",
    stage: "Make peace with your body",
  },
  {
    number: 5,
    id: "cond",
    name: "Your conditions",
    time: "10 min",
    when: "You want to set things up so your body can relax.",
    stage: "Make intimacy yours",
  },
  {
    number: 6,
    id: "touch",
    name: "Mindful self-touch, no goal",
    time: "15–20 min",
    when: "You want to rediscover what feels good without anyone watching.",
    stage: "Make intimacy yours",
  },
  {
    number: 7,
    id: "slow",
    name: "Slow touch with a partner",
    time: "20–30 min",
    when: "You have a partner and want sex to feel less like a performance.",
    stage: "Make intimacy yours",
  },
];

/** The page's sections Mira's search may open (the specialist section can be switched off). */
export const GUIDE_SECTIONS: Array<{ id: string; title: string }> = [
  { id: "for-you", title: "Is this you?" },
  { id: "why", title: "Why it happens" },
  { id: "practices", title: "The 7 practices" },
  { id: "library", title: "Books & more" },
];
