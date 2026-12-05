/**
 * The body confidence guide's landing page, word for word from Mark's board
 * "PGF-Landing-v6x1-improved-statsD" (desktop, 1440) and "PGF-Landing-mobile" (390), canvas
 * "Body Confidence Guide", 5 Dec 2026. All of it is public: the page shows it to everyone. The
 * page's server components read it and hand the interactive parts only their own words, so none of
 * it ships in the browser's code.
 *
 * Mixed-format lines (a bold word, a gradient phrase, a line break) are written in the components.
 * The price and the guarantee come from `features/guide-purchase/logic/journey.ts`.
 */

export const NAV_LINKS = [
  { href: "#inside", label: "What’s inside" },
  { href: "#practices", label: "The practices" },
  { href: "#science", label: "The science" },
  { href: "#faq", label: "FAQ" },
] as const;

/** The three numbers, each with the line that follows it (the last word kept with the one before). */
export const STATS = [
  {
    value: "45%",
    text: "of women who took the LoveIQ test want more body confidence. It’s the most-wanted change of all.",
  },
  {
    value: "29%",
    text: "of men want the same. It’s not only a women’s topic, though it is the biggest gender gap of any change.",
  },
  {
    value: "Attention",
    text: "is what links body worry to a harder time in bed. For women, getting distracted during sex explained the link fully.",
    word: true,
  },
] as const;

export const STATS_SOURCE =
  "Sources: LoveIQ live survey with +2,000 respondents and Journal of Sex Research (2017) with +1,000 respondents";

/** What the watcher says, as the board's speech bubbles. */
export const WATCHER_LINES = [
  "“What do I look like right now?”",
  "“They must be noticing…”",
  "“Why can’t I just relax like everyone else?”",
  "“Keep the T-shirt on. It’s better that way.”",
] as const;

export const INSIDE = [
  {
    title: "Why you watch yourself during sex",
    body: "It has a scientific name and is a habit of attention. Habits can be retrained.",
  },
  {
    title: "Why it turns you off so quickly",
    body: "Every thought about how you look presses your desire brakes.",
  },
  {
    title: "Why it keeps coming back",
    body: "The four-step loop that feeds itself, and where you can step out of it.",
  },
  {
    title: "Why you don’t need a different body",
    body: "Feeling at ease matters more than how you look, and that ease can be built.",
  },
] as const;

/** The three stages, in the board's stage colours (orange, purple, indigo). */
export const STAGE_CARDS = [
  {
    kicker: "STAGE 1 · WEEKS 1–3",
    title: "Get out of your head",
    body: "Learn how to bring your attention back to what you feel.",
    count: "2 practical exercises",
    when: "From 2 min a day",
  },
  {
    kicker: "STAGE 2 · WEEKS 3–5",
    title: "Make peace with your body",
    body: "Quiet the inner critic and meet worry with kindness.",
    count: "2 practical exercises",
    when: "10–15 min each",
  },
  {
    kicker: "STAGE 3 · WEEKS 4–8",
    title: "Make intimacy yours",
    body: "Set your conditions and explore on your own first.",
    count: "3 practical exercises",
    when: "Partner optional",
  },
] as const;

/** The three voices: each quote with its bold part, and who said it. */
export const VOICES = [
  {
    before:
      "At my current age, I am way more sexy than I was at… 29 or even at 18. … Being in an environment where I saw a lot of different body types naked… ",
    strong: "helped me realize that I had my own sex appeal.",
    after: "",
    who: "A woman in her 40s",
    context: "What helped her",
  },
  {
    before: "I’ve gone from repression, self-loathing, shame into feeling like ",
    strong: "this glorious creature that owns her own body",
    after: "… I’m very comfortable with myself.",
    who: "An older woman",
    context: "After a mastectomy",
  },
  {
    before: "You could feel that they kind of ",
    strong: "occupied their bodies",
    after: " as opposed to they just happened to be in their body.",
    who: "A man",
    context: "On extraordinary lovers",
  },
] as const;

const LANDING_IMAGES = "/images/guides/body-confidence/landing";

export const SCIENCE_STEPS = [
  {
    icon: `${LANDING_IMAGES}/icon-papers.webp`,
    title: "100+ research papers",
    body: "Peer-reviewed studies and reviews on attention, body image and arousal, explained plainly and named at the end.",
  },
  {
    icon: `${LANDING_IMAGES}/icon-methods.webp`,
    title: "Clinical methods, turned into practices",
    body: "Mindfulness-based sex therapy, sensate focus, self-compassion and body functionality writing, made doable at home.",
  },
  {
    icon: `${LANDING_IMAGES}/icon-books.webp`,
    title: "The books experts return to",
    body: "Our top picks, with what each one is best for, so you know where to go next.",
  },
] as const;

export const BOOKS = [
  {
    src: "/images/guides/body-confidence/book-01.jpg",
    alt: "Cover of Come As You Are by Emily Nagoski",
  },
  {
    src: "/images/guides/body-confidence/book-02.jpg",
    alt: "Cover of Better Sex Through Mindfulness by Lori A. Brotto",
  },
  {
    src: "/images/guides/body-confidence/book-03.jpg",
    alt: "Cover of Magnificent Sex by Peggy J. Kleinplatz and A. Dana Ménard",
  },
] as const;

export const FACES = [
  `${LANDING_IMAGES}/face-1.webp`,
  `${LANDING_IMAGES}/face-2.webp`,
  `${LANDING_IMAGES}/face-3.webp`,
] as const;

/** What the offer card lists. The specialist finder only where the guide shows it. */
export const INCLUDED = [
  { text: "The science, in plain words" },
  { text: "Seven step-by-step practices" },
  { text: "An eight-week roadmap" },
  { text: "Our top books and talks" },
  { text: "A specialist finder", specialists: true },
  { text: "Mira, for questions along the way" },
] as const;

/** The questions, in the board's order; every one starts open. */
export function faqItems(price: string, guaranteeDays: number) {
  return [
    {
      q: "What is the Body Confidence Guide?",
      a: "A short, science-backed guide for feeling less self-conscious about your body during sex. A 10-minute read explains why it happens, then seven practices help you shift your attention from how you look to what you feel.",
    },
    {
      q: "Who is it for?",
      a: "Anyone who catches themselves watching from the outside during sex. Single or partnered, any orientation. Every practice works on your own, and partner steps are optional.",
    },
    {
      q: "Do I need to love my body first?",
      a: "No. The guide doesn’t ask you to love how you look, or to change it. It helps you get out of your head and back into what you feel.",
    },
    {
      q: "How long does it take?",
      a: "The reading takes about 10 minutes. The practices start at 2 minutes a day, in three stages over about eight weeks, at your own pace.",
    },
    {
      q: "What does it cost?",
      a: `One payment of ${price}. No subscription. The guide is yours to come back to whenever you like.`,
    },
    {
      q: "What if it isn’t for me?",
      a: `You have a ${guaranteeDays}-day money-back guarantee, no questions asked. One link in your receipt is all it takes.`,
    },
    {
      q: "Is it private?",
      a: "Yes. Your guide opens on a private page that only you can see, and your answers stay private.",
    },
    {
      q: "Is this therapy?",
      a: "No. It’s an educational and practical guide built on methods therapists use. If you need more support, it shows you how to find a qualified specialist near you.",
    },
  ];
}

export const FOOTER = {
  blurb:
    "Democratizing sexual psychology. We translate complex research into actionable insights for everyday life.",
  explore: [
    { label: "Home", href: "/" },
    { label: "About us", href: "/about" },
    { label: "Glossary", href: "/glossary" },
    { label: "Trust Center", href: "/trust-zone" },
    { label: "Test", href: "/survey" },
  ],
  company: ["Applied Psychometrics UG", "Hasenheide 62, 10967 Berlin", "hello@loveiq.org"],
  /**
   * The board marks its footer "same as loveiq.org", so the Legal column is the site's
   * (features/landing/ui/FooterSection.tsx), in its order: the drawing leaves out Cookie Policy
   * and Terms of Use. The cookie settings button goes under Cookie Policy, as on the site.
   */
  legal: [
    { label: "Privacy Policy", href: "/privacy-policy" },
    { label: "Cookie Policy", href: "/cookies" },
    { label: "Imprint", href: "/imprint" },
    { label: "Terms & Conditions", href: "/terms-and-conditions" },
    { label: "Terms of Use", href: "/terms-of-use" },
    { label: "Digital Content Terms", href: "/digital-content-terms" },
    { label: "Medical & Psychological Disclaimer", href: "/medical-disclaimer" },
  ],
  note: "This guide is educational and does not replace medical or psychological care. © 2026 Applied Psychometrics UG.",
} as const;
