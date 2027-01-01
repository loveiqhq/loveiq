import type { LandingCopy } from "./types";

/**
 * The body confidence guide's landing page, word for word from Mark's board
 * "PGF-Landing-v6x1-improved-statsD" (desktop, 1440) and "PGF-Landing-mobile" (390), canvas
 * "Body Confidence Guide", 5 Dec 2026. All of it is public: the page shows it to everyone. Only
 * the page's server components read it, so none of it ships in the browser's code.
 */

const LANDING_IMAGES = "/images/guides/body-confidence/landing";

export const BODY_CONFIDENCE_LANDING: LandingCopy = {
  title: (
    <>
      Your guide to <span className="glp-grad">more body confidence</span> in sex
    </>
  ),
  lede: (
    <>
      A science-backed guide to getting out of your head and back into what you feel, with{" "}
      <strong>Mira</strong>, your body confidence trained AI companion.{" "}
    </>
  ),
  faces: [
    `${LANDING_IMAGES}/face-1.webp`,
    `${LANDING_IMAGES}/face-2.webp`,
    `${LANDING_IMAGES}/face-3.webp`,
  ],
  proof: (
    <>
      <strong>Nearly 1 in 2 women</strong> who took the LoveIQ test
      <br />
      want this exact change. You’re in good company.
    </>
  ),
  theory: {
    claim: (
      <>
        It’s not your body. <span className="glp-grad">It’s your attention.</span>
      </>
    ),
    paragraphs: [
      "During sex, part of your mind can step outside to check how you look. Researchers call this spectatoring. It isn’t vanity. It’s a habit of attention, and like any habit, it can be retrained.",
      "When your attention is on how you look, it isn’t on what you feel, and arousal quickly fades. Most advice says to simply love your body. If that doesn’t work for you, it becomes one more thing to feel bad about.",
      "In this chapter you’ll learn where the habit comes from, why it turns your arousal down, and the point where you can step out of the loop.",
    ],
  },
  roadmap: {
    weeks: ["Week 1", "Week 2", "Week 3", "Week 4", "Week 5"],
    stages: [
      {
        name: "Get out of your head",
        chips: [
          {
            name: "Notice the watcher",
            time: "2 min a day",
            icon: (
              <>
                <path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12Z" />
                <circle cx="12" cy="12" r="3" />
              </>
            ),
          },
          {
            name: "Body scan",
            time: "10 to 15 min",
            icon: (
              <path d="M4 8V6a2 2 0 0 1 2-2h2M16 4h2a2 2 0 0 1 2 2v2M20 16v2a2 2 0 0 1-2 2h-2M8 20H6a2 2 0 0 1-2-2v-2M7 12h10" />
            ),
          },
        ],
      },
      {
        name: "Make peace with your body",
        chips: [
          {
            name: "What my body does for me",
            time: "15 min",
            icon: (
              <>
                <path d="M12 20h9" />
                <path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z" />
              </>
            ),
          },
          {
            name: "Kindness for body worry",
            time: "10 min",
            icon: <path d="M12 21s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 11c0 5.6-7 10-7 10Z" />,
          },
        ],
      },
      {
        name: "Make intimacy yours",
        chips: [
          {
            name: "Your conditions",
            time: "10 min",
            icon: (
              <path d="M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M1 14h6M9 8h6M17 16h6" />
            ),
          },
        ],
      },
    ],
  },
  mira: true,
  stats: {
    title: [
      "Body confidence is the change people want most.",
      "And the problem is rarely the body itself.",
    ],
    rows: [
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
    ],
    source:
      "Sources: LoveIQ live survey with +2,000 respondents and Journal of Sex Research (2017) with +1,000 respondents",
  },
  feel: {
    title: "The voice that joins you in bed",
    name: (
      <>
        That voice has a name. Researchers call it <b>spectatoring</b>. We call it{" "}
        <b>the watcher</b>.
      </>
    ),
    turn: (
      <>
        It isn’t the truth about your body. It’s a habit,{" "}
        <span className="glp-grad-90">and you can learn to turn it down.</span>
      </>
    ),
    lines: [
      "“What do I look like right now?”",
      "“They must be noticing…”",
      "“Why can’t I just relax like everyone else?”",
      "“Keep the T-shirt on. It’s better that way.”",
    ],
  },
  inside: [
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
  ],
  stages: {
    title: "Seven practices. Three stages.",
    grad: "From 2 minutes a day.",
    cards: [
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
    ],
    note: "Every practice works on your own. Partner steps are always optional.",
  },
  voices: {
    title: (
      <>
        What people with extraordinary sex lives share:{" "}
        <span className="glp-grad-90 glp-italic">ease in their body, not a perfect one.</span>
      </>
    ),
    items: [
      {
        quote: (
          <>
            {
              "At my current age, I am way more sexy than I was at… 29 or even at 18. … Being in an environment where I saw a lot of different body types naked… "
            }
            <strong>helped me realize that I had my own sex appeal.</strong>
          </>
        ),
        who: "A woman in her 40s",
        context: "What helped her",
      },
      {
        quote: (
          <>
            {"I’ve gone from repression, self-loathing, shame into feeling like "}
            <strong>this glorious creature that owns her own body</strong>
            {"… I’m very comfortable with myself."}
          </>
        ),
        who: "An older woman",
        context: "After a mastectomy",
      },
      {
        quote: (
          <>
            {"You could feel that they kind of "}
            <strong>occupied their bodies</strong>
            {" as opposed to they just happened to be in their body."}
          </>
        ),
        who: "A man",
        context: "On extraordinary lovers",
      },
    ],
  },
  science: [
    {
      title: "100+ research papers",
      body: "Peer-reviewed studies and reviews on attention, body image and arousal, explained plainly and named at the end.",
    },
    {
      title: "Clinical methods, turned into practices",
      body: "Mindfulness-based sex therapy, sensate focus, self-compassion and body functionality writing, made doable at home.",
    },
    {
      title: "The books experts return to",
      body: "Our top picks, with what each one is best for, so you know where to go next.",
    },
  ],
  books: [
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
  ],
  quote: (
    <>
      “This guide turns the strongest research on attention and body image into{" "}
      <span className="glp-grad-90">steps people can actually follow</span>.”
    </>
  ),
  offer: {
    title: (
      <>
        From watching yourself to{" "}
        <span className="glp-grad glp-italic">feeling it, starting tonight</span>
      </>
    ),
    pitch:
      "Learn to get out of your head and into what you feel, with a few minutes of practice a day.",
    includedLabel: "WHAT’S INCLUDED",
  },
  preview: {
    kicker: "STAGE 1 · PRACTICE 2",
    name: "Body scan",
    tags: ["10–15 min", "Daily for 2 weeks", "Alone"],
    desc: "A slow sweep of attention through your body, from your toes to your head, noticing sensation without judging it. It trains the exact switch sex needs.",
    when: "Try this when your body feels like something you look at",
    lock: "All seven practices are in your guide",
  },
  /** The questions, in the board's order; every one starts open. */
  faq: ({ price, guaranteeDays, specialists }) => [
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
      a: `You have a ${guaranteeDays}-day money-back guarantee, no questions asked. One reply to your confirmation email is all it takes.`,
    },
    {
      q: "Is it private?",
      a: "Yes. Your guide opens on a private page that only you can see, and your answers stay private.",
    },
    {
      q: "Is this therapy?",
      // The specialist finder only where the guide shows it (guide_specialists), as INCLUDED.
      a: specialists
        ? "No. It’s an educational and practical guide built on methods therapists use. If you need more support, it shows you how to find a qualified specialist near you."
        : "No. It’s an educational and practical guide built on methods therapists use. If you need more support, it shows you where to start.",
    },
  ],
  help: (
    <>
      <strong>When a guide isn’t enough.</strong> If thoughts about your body cause distress well
      beyond sex, if sex is painful, or if closeness feels unsafe because of something in the past,
      a professional can help more than a guide can. The guide shows you where to start.
    </>
  ),
  final: {
    title: (
      <>
        Ready to feel at home
        <br />
        <span>in your body?</span>
      </>
    ),
    lede: "Start with the first practice tonight. It takes two minutes.",
  },
};
