/**
 * Every word of the new landing page (round 4's `pain_point`), verbatim from Marcus's
 * Claude Design "LoveIQ landing page · pain-point version", final boards "Desktop · Hero 3"
 * and "Mobile · Hero 3" (14 Nov 2026), except where the site's facts or Fatih's calls of
 * 14 Nov change a line. Each change is marked CHANGED with what the board says.
 *
 * Numbers that have a source in the code come from it: the survey's question count, the
 * report's chapter count and the entry price. features/landing/tests/painPointPage.test.tsx
 * prints every line.
 */

/** A survey question the hero asks: its id in data/survey-data.ts and its words there. */
export interface HeroQuestion {
  qId: string;
  text: string;
}

/**
 * The page as released (round 4's B, `pain_point`, paused on 26 Nov 2026): question 1 of the
 * survey (Q01002), beside the film.
 */
export const QUESTION_1: HeroQuestion = {
  qId: "01002",
  text: "Right now, I feel satisfied with my sex life.",
};

/**
 * Version C (`pain_point_c`, LoveIQ Sync 24 Nov 2026): Q01002 loses more people than any
 * other question, so Mark and Marcus picked Q10003, which almost nobody leaves at, asked
 * where B asks Q01002. Q01002 stays the survey's second question.
 */
export const QUESTION_C: HeroQuestion = {
  qId: "10003",
  text: "I'm comfortable expressing what turns me on.",
};

export const HERO = {
  titleLead: "Become a better and ",
  titleAccent: "more intelligent lover.",
  introGrounded: "Grounded in state-of-the-art science & research.",
  // CHANGED: the board says "~9 minutes"; the survey takes 15 (its own estimate, and the
  // whole site's since 27.10: features/landing/tests/survey-length-and-report-size.test.ts).
  introTime: "In just ~15 minutes",
  // CHANGED: full stop added; the board's sentence ends without one.
  introRest:
    ", decode your sexual personality and patterns, so you get clear, practical steps to improve intimacy.",
  scaleLabels: [
    "1, not true at all",
    "2",
    "3",
    "4, neutral",
    "5",
    "6",
    "7, completely true",
  ] as const,
  scaleLow: "Not true at all",
  scaleHigh: "Completely true",
  ctaStart: "Start free test",
  ctaContinue: "Continue free test",
  liveTail: "people are taking the test right now",
  privacyLead: "Your ",
  privacyStrong: "privacy & anonymity",
  privacyTail: " come first. Learn more in our ",
  // CHANGED: the board links "#faq"; it goes to the Trust Center page, as on the video page.
  privacyLink: "Trust Center",
} as const;

/** The gradient band under the hero ("Why people trust LoveIQ"). */
export const TRUST_BAND = {
  label: "Why people trust LoveIQ",
  items: [
    // CHANGED (Fatih, 15 Nov): the board says "have started the test"; AP-Analytics counts
    // about 5,400 starts. The video page's words, its claim already with Marcus for a source.
    {
      icon: "people",
      strong: "10,000+ people",
      muted: "have taken a first step",
      strongFirst: true,
    },
    { icon: "book", muted: "Grounded in", strong: "100+ papers and books", strongFirst: false },
    { icon: "lock", strong: "Anonymous, encrypted,", muted: "never sold", strongFirst: true },
  ],
} as const;

/** The three steps. `{questions}` and `{chapters}` are filled from the code. */
export const HOW_IT_WORKS = {
  // CHANGED: the board says "~9 minutes."
  title: "~15 minutes. 14 archetypes. Your next steps.",
  steps: [
    { title: "Answer {questions} questions", body: "Anonymous, no account needed." },
    // CHANGED (Fatih, 14 and 15 Nov): the board says "Meet your archetype" before "Get your
    // free result", but nothing personal opens before the price page, and the Core Archetype
    // is what it opens; no step may put it before the price (shared/experiments/gateRevealArm.ts).
    // And "7-day money-back guarantee", where the guarantee is 14 days (Fatih, 02.10). Until
    // the landing test ended (21 Dec 2026) the step said "€1.99, with your core motivation.":
    // since Choose your price (#967) the reader picks the amount, so it says so in the FAQ's
    // words (SURVEY_FREE_LINE) and names none, as the FAQ does since #1028.
    {
      title: "Unlock your archetype",
      body: "You choose what you pay. Your core motivation comes with it.",
    },
    {
      title: "Go deeper",
      body: "{chapters} chapters with practices. 14-day money-back guarantee.",
    },
  ],
} as const;

export const PAIN_POINTS = {
  titleLead: "Is your sex life stuck in one of these ",
  titleAccent: "patterns",
  titleTail: "?",
  // CHANGED (v2, Fatih, 23 Nov): no phone intro over the cards. Mark (12 Nov): "Isn't that
  // clear from the cards? Do we need this?"
  cards: [
    {
      quote: "“I want sex more than my partner does, and asking has started to feel like begging.”",
      lead: "You'll understand",
      rest: " your desire gap, and how to talk about it without keeping score.",
    },
    {
      quote: "“I love them. I just don't want sex the way I used to.”",
      lead: "You'll understand",
      rest: " whether your desire is responsive, and what it needs before it shows up.",
    },
    {
      quote: "“The second it feels like pressure, I shut down.”",
      lead: "You'll understand",
      rest: " your brakes: the specific things that switch your desire off.",
    },
    {
      quote: "“It's safe and kind, and somehow not exciting anymore.”",
      lead: "You'll understand",
      rest: " your accelerators: the kind of novelty that works for you, not for everyone.",
    },
    {
      quote: "“I know something's missing. I just can't say what.”",
      lead: "You'll get",
      rest: " the vocabulary for what you want, in plain words you can use.",
    },
    {
      quote: "“We keep having the same argument about how often.”",
      lead: "You'll see",
      rest: " the pattern behind the argument, so you can stop repeating it.",
    },
  ],
} as const;

export const PROMISE = {
  titleLead: "What ",
  titleAccent: "changes",
  titleTail: " with LoveIQ.",
  // CHANGED (v2, Fatih, 23 Nov): "calmer" for "kinder". Mark asked "Why kinder?"; Marcus meant
  // "less emotional and more clear".
  body: "You can't ask for what you can't describe. Once your pattern has words, the conversation you've been avoiding gets a lot shorter, and a lot calmer.",
  rows: [
    // Each change's ring icon (v2, Mark, 12 Nov: "use an icon for each").
    {
      icon: "message",
      before: "Hoping your partner will guess",
      after: "Ask for what you want in one clear sentence.",
    },
    {
      icon: "thermometer",
      before: "Wondering what's going on with you",
      after: "Know the conditions your desire needs, and create them on purpose.",
    },
    {
      icon: "rings",
      before: "The same argument about frequency",
      after: "Talk about the gap between you without blame on either side.",
    },
    {
      icon: "flame",
      before: "Sex on autopilot",
      after: "Know which new things are worth trying for you, and which aren't.",
    },
  ],
} as const;

export const WORDS = {
  title: "Sentences you can actually say.",
  body: "Your report turns your answers into plain language: the terms researchers use for what you feel, and the words to bring it up with a partner without it turning into a fight.",
  // `slug`: the glossary page a chip links to, the fullest page for its idea ("novelty", not the
  // thinner "novelty seeking"). Since the landing test ended (21 Dec 2026) these are the home
  // page's only links into the glossary's term pages, as the video page's terms were (WVocab):
  // they help crawlers find and rank them (e2e/glossary-crawl.spec.ts).
  chips: [
    { label: "responsive desire", slug: "responsive-desire" },
    { label: "accelerators and brakes", slug: "dual-control-model-of-sexual-response" },
    { label: "desire discrepancy", slug: "desire-discrepancy" },
    { label: "initiation style", slug: "initiation-pattern" },
    { label: "novelty seeking", slug: "novelty" },
    { label: "aftercare", slug: "aftercare" },
  ],
  frameUrl: "loveiq.org/report",
  imageAlt:
    "A page from the LoveIQ report: your constellation of top three archetypes, the core archetype card and the summary",
  caption: "A look inside a real LoveIQ report. Yours is written for your own pattern.",
} as const;

export const STATS = {
  title: "Sex problems are common. Talking about them isn't.",
  cards: [
    // Shares in percent: the dots light that many of 100, and the number rolls up to it.
    { share: 47, body: "of adults have a sexual concern they've never raised with a partner." },
    {
      share: 56,
      body: "of people who take our test need emotional closeness before desire shows up.",
    },
    { share: 42, body: "shut down when sex starts to feel like pressure." },
    // CHANGED (Fatih, 14 Nov): the board says 76%; LoveIQ State of Desire 2026 says 77%.
    { share: 77, body: "want more variety in their sex life than they have now." },
  ],
  // CHANGED (v2, 23 Nov): no sources line under the numbers. Mark (12 Nov): "Do we really want
  // to show this?" Marcus: "will take out". 47% is LoveHoney Global Sex Survey 2023's (as on
  // the video page); 56%, 42% and 77% are LoveIQ State of Desire 2026's agreement shares.
} as const;

export const FAQ_TITLE = "The questions people actually ask.";

export const READY = {
  titleLead: "Ready to",
  titleAccent: "better understand yourself?",
  note: "Anonymous by default · ~15 minutes · No account required",
} as const;

export const FOOTER = {
  line: "© 2026 Applied Psychometrics UG · Berlin · Democratizing sexual psychology",
  // CHANGED: the board's links are placeholders ("#top"); these are the real pages, and the
  // three the board leaves out join them, as on the video page (Fatih, 15 Nov).
  links: [
    { label: "Privacy", href: "/privacy-policy" },
    { label: "Cookies", href: "/cookies" },
    { label: "Imprint", href: "/imprint" },
    { label: "Terms & Conditions", href: "/terms-and-conditions" },
    { label: "Terms of Use", href: "/terms-of-use" },
    { label: "Digital content terms", href: "/digital-content-terms" },
    { label: "Medical disclaimer", href: "/medical-disclaimer" },
  ],
} as const;

/** Fill `{questions}` and `{chapters}` in a line. */
export const fillFacts = (line: string, facts: { questions: number; chapters: number }): string =>
  line
    .replace("{questions}", String(facts.questions))
    .replace("{chapters}", String(facts.chapters));
