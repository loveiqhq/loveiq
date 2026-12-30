import type { LandingCopy } from "./types";

/**
 * The novelty and play guide's landing page, from Mark's boards "NP-Landing-desktop" (1440) and
 * "NP-Landing-mobile" (390), canvas "Novelty and Play guide", 28 Dec 2026, without Mira. Its
 * figures are the ones of the State of Desire report of 21 Oct 2026, and its research lines say
 * what the named studies found (features/guide-landing/tests/novelty-landing.test.tsx). All of it is
 * public: only the page's server components read it, so none of it ships in the browser's code.
 */

const BODY_CONFIDENCE_IMAGES = "/images/guides/body-confidence";

/** The practices' own icons, as the guide's practice cards draw them. */
const ICON = {
  anticipation: (
    <path d="M5 22h14M5 2h14M17 22v-4.17a2 2 0 0 0-.59-1.42L12 12l-4.41 4.41A2 2 0 0 0 7 17.83V22M7 2v4.17a2 2 0 0 0 .59 1.42L12 12l4.41-4.41A2 2 0 0 0 17 6.17V2" />
  ),
  wanted: (
    <path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1-1.1a5.5 5.5 0 1 0-7.8 7.8l1 1L12 21l7.8-7.6 1-1a5.5 5.5 0 0 0 0-7.8z" />
  ),
  together: (
    <>
      <circle cx="12" cy="12" r="10" />
      <path d="m16.24 7.76-2.12 6.36-6.36 2.12 2.12-6.36z" />
    </>
  ),
  routine: <path d="M16 3h5v5M4 20 21 3M21 16v5h-5M15 15l6 6M4 4l5 5" />,
  touch: (
    <>
      <path d="M18 11V6a2 2 0 0 0-4 0" />
      <path d="M14 10V4a2 2 0 0 0-4 0v2" />
      <path d="M10 10.5V6a2 2 0 0 0-4 0v8" />
      <path d="M18 8a2 2 0 1 1 4 0v6a8 8 0 0 1-8 8h-2c-2.8 0-4.5-.86-6-2.34l-3.6-3.6a2 2 0 0 1 2.83-2.83L7 15" />
    </>
  ),
};

export const NOVELTY_PLAY_LANDING: LandingCopy = {
  title: (
    <>
      Your guide to <span className="glp-grad">more novelty and play</span> in sex
    </>
  ),
  lede: "A science-backed guide to bringing back anticipation, curiosity and play.",
  faces: [
    `${BODY_CONFIDENCE_IMAGES}/landing/face-1.webp`,
    `${BODY_CONFIDENCE_IMAGES}/landing/face-2.webp`,
    `${BODY_CONFIDENCE_IMAGES}/landing/face-3.webp`,
  ],
  proof: (
    <>
      <strong>4 in 10 men</strong> who took the LoveIQ test
      <br />
      want this exact change. So do 1 in 3 women.
    </>
  ),
  theory: {
    claim: (
      <>
        Often it’s not the person. <span className="glp-grad">It’s&nbsp;the&nbsp;routine.</span>
      </>
    ),
    paragraphs: [
      "Your brain gets used to what it can predict. When sex follows the same route (same time, same place, same first move), your attention can drift, even when it’s still pleasant. Researchers call this habituation.",
      "Most advice says to spice things up. But pressure to be more exciting can quietly take the excitement away, and “we need to spice things up” is easily heard as “what we have isn’t enough”.",
      "In this chapter you’ll learn why excitement fades, what love and desire each need, and which ingredient may be missing for you.",
    ],
  },
  roadmap: {
    weeks: ["Week 1", "Week 2", "Week 3", "Week 4+"],
    stages: [
      {
        name: "Build the wanting",
        chips: [
          { name: "Build anticipation", time: "5 min to plan", icon: ICON.anticipation },
          { name: "Make feeling wanted visible", time: "5–10 min", icon: ICON.wanted },
        ],
      },
      {
        name: "Bring in something new",
        chips: [
          { name: "Do something new together", time: "60–90 min", icon: ICON.together },
          { name: "Change one part of your routine", time: "15–30 min", icon: ICON.routine },
        ],
      },
      {
        name: "Take the pressure off",
        chips: [{ name: "Touch without a goal", time: "15–20 min", icon: ICON.touch }],
      },
    ],
  },
  stats: {
    title: [
      "More excitement is men’s most-wanted change.",
      "And the problem often isn’t the attraction itself.",
    ],
    rows: [
      {
        value: "40%",
        text: "of men who took the LoveIQ test want more excitement, freshness or playfulness. It’s their most-wanted change.",
      },
      {
        value: "33%",
        text: "of women want the same. It’s also the top pick of people in exclusive relationships (39%).",
      },
      {
        value: "77%",
        text: "of people in our data want more variety in sex. Often it’s the sequence that has become familiar, not the person.",
      },
    ],
    source:
      "Sources: LoveIQ live survey, question 16001 (2,312 respondents, to 21 Oct 2026) and LoveIQ State of Desire 2026 (2,369 people)",
  },
  feel: {
    title: "The thoughts that come with routine",
    name: (
      <>
        Researchers call it <b>habituation</b>. Your brain gets used to <b>the script</b>.
      </>
    ),
    turn: (
      <>
        It doesn’t have to mean the spark is gone. It’s a pattern,{" "}
        <span className="glp-grad-90">and patterns can change.</span>
      </>
    ),
    lines: [
      "“Is this just what long-term sex is like?”",
      "“I don’t want to hurt them by asking for something new.”",
      "“Real desire should show up on its own.”",
      "“Let’s just stick to what works.”",
    ],
  },
  inside: [
    {
      title: "Why sex starts to feel routine",
      body: "Your brain gets used to a familiar sequence. That’s habituation, and a change can help.",
    },
    {
      title: "Why love and desire want different things",
      body: "Love wants closeness and the comfort of being known. Desire needs some surprise.",
    },
    {
      title: "Why more sex isn’t the answer",
      body: "We see five ingredients of excitement, and one can’t replace another.",
    },
    {
      title: "Why trying to be exciting can backfire",
      body: "Pressure holds desire back. Play leaves room for pauses, laughter and changing your mind.",
    },
  ],
  stages: {
    title: "Six practices. Three\u00a0stages.",
    grad: "From\u00a0just\u00a05\u00a0minutes per\u00a0exercise.",
    cards: [
      {
        kicker: "Stage 1 · weeks 1–2",
        title: "Build the wanting",
        count: "2 practical exercises",
        when: "From 5 min",
      },
      {
        kicker: "Stage 2 · weeks 2–3",
        title: "Bring in something new",
        count: "2 practical exercises",
        when: "Once a week each",
      },
      {
        kicker: "Stage 3 · weeks 3–4 and beyond",
        title: "Take the pressure off",
        count: "2 practical exercises",
        when: "Solo versions included",
      },
    ],
    note: "Every practice has a solo version, and any change in bed is agreed by both of you.",
  },
  voices: {
    title: (
      <>
        Three beliefs that keep sex routine,{" "}
        <span className="glp-grad-90 glp-italic">and what the research says instead.</span>
      </>
    ),
    items: [
      {
        quote: (
          <>
            If the spark faded, <strong>something must be wrong with us.</strong>
          </>
        ),
        who: "Belief",
        context: "Research: excitement often fades over time, and it can grow again",
      },
      {
        quote: (
          <>
            Real desire should <strong>show up before anything happens.</strong>
          </>
        ),
        who: "Belief",
        context: "Research: for many people, desire grows once things begin",
      },
      {
        quote: (
          <>
            Asking for something new <strong>will hurt their feelings.</strong>
          </>
        ),
        who: "Belief",
        context: "Research: people who keep passion alive talk more about sex",
      },
    ],
  },
  science: [
    {
      title: "15+ research papers",
      body: "Peer-reviewed studies on novelty, play and desire, explained plainly and named at the end.",
    },
    {
      title: "Research and clinical methods, turned into practices",
      body: "Sensate focus, shared new experiences, partner responsiveness and the yes / maybe / no list, made doable at home.",
    },
    {
      title: "The books experts return to",
      body: "Our top picks, with what each one is best for, so you know where to go next.",
    },
  ],
  books: [
    {
      src: `${BODY_CONFIDENCE_IMAGES}/book-01.jpg`,
      alt: "Cover of Come As You Are by Emily Nagoski",
    },
    {
      src: `${BODY_CONFIDENCE_IMAGES}/book-03.jpg`,
      alt: "Cover of Magnificent Sex by Peggy J. Kleinplatz and A. Dana Ménard",
    },
    {
      src: "/images/guides/novelty-and-play/mating-in-captivity.webp",
      alt: "Cover of Mating in Captivity by Esther Perel",
    },
  ],
  quote: (
    <>
      “This guide turns the strongest research on novelty, play and desire into{" "}
      <span className="glp-grad-90">steps people can actually follow</span>.”
    </>
  ),
  offer: {
    title: (
      <>
        From routine to <span className="glp-grad glp-italic">looking forward again</span>
      </>
    ),
    pitch:
      "Bring back anticipation, curiosity and play, with small changes that fit into a normal week.",
    includedLabel: "What’s included",
  },
  preview: {
    kicker: "Stage 2 · practice 3",
    name: "Do something new together",
    tags: ["60–90 min", "Once a week for 4 weeks", "With a partner · solo version"],
    desc: "The best-tested practice in the guide. Couples who regularly do new, slightly challenging things together feel more excitement and more desire.",
    when: "Try this when your time together runs on autopilot",
    lock: "All six practices are in your guide",
  },
  faq: ({ price, guaranteeDays, specialists }) => [
    {
      q: "What is the Novelty and Play guide?",
      a: "A short, science-backed guide for when sex has started to feel routine. A 10-minute read explains why excitement fades, then six practices help you bring back anticipation, curiosity and play.",
    },
    {
      q: "Who is it for?",
      a: "Anyone who still loves their partner but rarely looks forward to sex. Adults of any age, any orientation. Every practice has a solo version, and partner steps are always agreed together.",
    },
    {
      q: "Do we need bigger thrills?",
      a: "No. The guide doesn’t ask you to be more adventurous. Small changes in how and when things happen count, and nothing is done without both of you agreeing.",
    },
    {
      q: "How long does it take?",
      a: "The reading takes about 10 minutes. The practices start at 5 minutes, in three stages over about four weeks, at your own pace.",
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
      a: specialists
        ? "No. It’s an educational and practical guide built on methods therapists use. If you need more support, it shows you how to find a qualified specialist near you."
        : "No. It’s an educational and practical guide built on methods therapists use. If you need more support, it shows you where to start.",
    },
  ],
  help: (
    <>
      <strong>When a guide isn’t enough.</strong> If distress reaches well beyond sex, if sex is
      physically uncomfortable, or if closeness feels unsafe because of something in the past, a
      professional can help more than a guide can. The guide shows you where to start.
    </>
  ),
  final: {
    title: (
      <>
        Ready to look forward
        <br />
        <span>to sex again?</span>
      </>
    ),
    lede: "Start with the first practice this week. It takes five minutes to plan.",
  },
};
