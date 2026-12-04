/**
 * The body confidence guide's prose, word for word from Mark's board "MVP v2 · Body confidence
 * guide (comments actioned)" (Claude Design canvas LWRXbzr1fyaNCoHEPwkgBB: MVP-v2.dc.html at
 * 1280 px and MVP-v2-mobile.dc.html at 390 px, read 2 Dec 2026). The lists (practices, chat,
 * library, papers, specialist questions) are the board's own data, in body-confidence-lists.ts.
 *
 * Paid copy: the guide goes behind a paywall, and production serves source maps, so no ui/ module
 * may import this (only `import type`); the page hands each part its words as props.
 * __tests__/security/premium-content-bundle.test.ts holds every module under features/guides/content
 * to that.
 *
 * Mark's answers (3 Dec 2026): "almost half" of women, not "1 in 2" (the figure lights 9 of 20,
 * 45%); 46% shut down under pressure (State of Desire's share, not its 42 average); matches
 * within 3 days; "100+", "100M+" and the three named specialists stay as drawn. One fix:
 * "25–34 ." lost its stray space.
 */
/**
 * A line with the board's inline styles: plain text, bold in ink, ink without bold, italic, the
 * brand gradient, or a line break.
 */
export type RichPart =
  string | { b: string } | { ink: string } | { i: string } | { g: string } | "br";
export type Rich = RichPart[];

/*
 * Labels with a blank: `{n}`, `{name}`… are filled in where they are shown (ui/fill.ts), as the
 * page hands its parts plain data.
 */

export const GUIDE_META = {
  title: "Body confidence guide | LoveIQ",
  description:
    "How to stop feeling self-conscious during sex: why it happens, and seven short practices to get out of your head and back into what you feel.",
};

export const HEADER = {
  contents: "Guide contents",
  contentsShort: "Contents",
  navLabel: "Guide sections",
  start: "Start practising",
  share: "Share this guide",
  here: "YOU’RE HERE",
  /** The contents menu's groups: title, ink, fill, and the NAV_SECTIONS they hold. */
  groups: [
    { title: "Understand the Theory", ink: "#6b5b95", bg: "#f3ecff", items: [0, 1] },
    { title: "Put it into Practice", ink: "#8a5a12", bg: "#faf6f4", items: [2, 3] },
    { title: "Get support", ink: "#3f3a4d", bg: "#f5f3f8", items: [4] },
  ],
};

export const HERO = {
  title: ["Your guide to ", { g: "more body confidence" }, " in sex"] as Rich,
  lead: "A science-backed way to get out of your head and back into what you feel, with Mira, your private body-confidence companion, there for any question along the way.",
  ctaPractice: "Start with a 2-minute practice",
  ctaMira: "Talk to Mira",
  kicker: "You’re not alone",
  figureLabel: "9 of 20 people highlighted: almost half",
  /** People lit in the figure's 20: 45%, the survey's share. */
  figureLit: 9,
  stat: "Almost half ",
  statTail: "of women",
  text: [
    "who took the LoveIQ test want more body confidence. ",
    "br",
    "It’s the most-wanted change of all.",
  ] as Rich,
};

export const CREDIBILITY = {
  label: "Why you can trust this guide",
  quote:
    "This guide turns the strongest research on attention and body image into steps people can actually follow.",
  name: "Dr. Dijana Galijašević",
  role: "Business Ethics & Social Science · HHL & ESADE",
  portrait: "/images/guides/body-confidence/dijana-galijasevic.webp",
  portraitAlt: "Portrait of Dr. Dijana Galijašević",
  points: [
    [{ b: "100+ research papers" }, { ink: ", peer-reviewed " }, "studies and reviews"],
    [{ b: "Clinical models " }, { ink: "and" }, " methods therapists use, turned into practices"],
    [{ b: "Foundational books" }, " experts return to, and their key insights"],
  ] as Rich[],
};

export const INTRO = {
  label: "About this guide",
  paragraphs: [
    [
      "Welcome, and thank you for your trust. Feeling self-conscious about your body during sex is one of the most common things people want to change.",
    ],
    [
      "This guide helps you do just that. It explains ",
      { b: "why it happens" },
      ", gives you ",
      { b: "seven short practices you can start today" },
      ", and points you to ",
      { b: "the best resources out there" },
      " if you want to go further.",
    ],
    [
      { b: "What you’ll get:" },
      " less watching, more feeling, and a body that feels like home during sex. No lectures, no “just love yourself”. Just practical steps, at your own pace.",
    ],
  ] as Rich[],
  steps: [
    {
      meta: "10 min read",
      title: "Understand",
      text: "Learn and understand what stands in the way of your body confidence in sex.",
    },
    {
      meta: "From 2 min a day",
      title: "Practice",
      text: "Try seven short practices alone or with a partner.",
    },
    {
      meta: "Any time",
      title: "Go further",
      text: "Our top books, podcasts and talks, and how to find a qualified therapist.",
    },
  ],
};

export const FOR_YOU = {
  title: "About low body confidence in sex",
  cards: [
    {
      icon: "heart",
      title: "How it feels",
      text: [
        "In the middle of sex, your mind jumps to how you look: your stomach, the light, what your partner can see. You stop feeling what’s happening, your arousal drops, and then you start worrying about that too.",
      ] as Rich,
    },
    {
      icon: "clock",
      title: "When it shows up",
      text: [
        "Undressing, bright light, a new partner, positions where you feel seen, after life changes in your body, or on days you already feel “off”.",
      ] as Rich,
    },
    {
      icon: "people",
      title: "Who it affects",
      text: [
        "Single or partnered, in any orientation. ",
        "br",
        "In our data it peaks for women at 25–34.",
      ] as Rich,
    },
  ] as const,
  typicalTitle: "Typical for this challenge",
  typicalHint: "Open a row to see all",
  typicalHintPhone: "Tap a row to open it",
  showLess: "Show less",
  more: "+{n} more",
  expand: "Expand {title}",
  collapse: "Collapse {title}",
};

export const THEORY = {
  title: "The Theory",
  lead: "It’s not your body. It’s your attention.",
  paragraphs: [
    [
      "You’re kissing someone you’re attracted to, enjoying every second. Then a thought slips in: ",
      { i: "How do I look right now?" },
      " Nothing in the moment has changed, but you’re no longer in it. You’re watching it.",
    ],
    [
      "Sex researchers call this ",
      { i: "spectatoring" },
      ": becoming an observer of your own sex life instead of being in it. In this guide, we call it ",
      { b: "the watcher" },
      ". It isn’t a verdict on your body. It’s a ",
      { b: "habit of attention" },
      ", and habits can change.",
    ],
  ] as Rich[],
  navLabel: "Why it happens, in four parts",
  back: "Back: ",
  next: "Next: ",
  toPractices: "Go to the practices",
  prevPart: "Previous part",
  nextPart: "Next part",
  part: "Part {n}: {label}",
  slide: "Part {n} of 4",
  one: {
    title: ["You learned to see your body ", { g: "from the outside" }] as Rich,
    paragraphs: [
      [
        "From an early age, most of us, and girls especially, learn that bodies are there to be looked at and judged. Ads, films, social media and comments growing up all send the same message. Over time, it moves inside: we start watching ourselves the way we imagine others see us.",
      ],
      [
        "That habit takes attention away from what’s happening ",
        { b: "inside the body" },
        ", which is exactly the attention arousal needs. And sex is the moment you feel most seen, so it’s ",
        { b: "where the habit fires hardest" },
        ".",
      ],
    ] as Rich[],
    sourcesTitle: "Where the outside view comes from",
    sources: [
      { icon: "screen", label: "Ads and films" },
      { icon: "phone", label: "Social media" },
      { icon: "bubble", label: "Comments about your body growing up" },
      { icon: "users", label: "Comparing with others" },
    ] as const,
    merge: [
      "Over time, these voices merge into one inside your head: ",
      { b: "the watcher" },
      ".",
    ] as Rich,
  },
  two: {
    title: ["Wanting sex and feeling aroused ", { g: "aren’t the same thing" }] as Rich,
    paragraphs: [
      [
        "Think of driving with one foot on the accelerator and the other on the brake. You can press the accelerator as hard as you like, but you won’t get far.",
      ],
      [
        "Arousal works the same way. ",
        {
          b: "Attraction, touch, closeness and feeling safe press the accelerator. Worry, pressure and feeling judged press the brake.",
        },
        " Both can be active at once. That’s why you can really want your partner and still struggle to get into it.",
      ],
      [
        "Every thought about how you look is a small press on the brake. And here’s the paradox: ",
        { b: "trying hard to look good, feel confident and enjoy every moment adds pressure too" },
        ", so it presses the brake as well.",
      ],
    ] as Rich[],
    accelerator: "Accelerator: what turns you on",
    accelerators: [
      "Touch you enjoy",
      "Closeness",
      "Feeling safe",
      "Privacy and calm",
      "Time, no rush",
    ],
    brakes: "Brakes: what turns you off",
    brakeItems: [
      "Self-judgement",
      "Being looked at closely",
      "Comparing",
      "Pressure to perform",
      "Rushing",
    ],
    stat: "46%",
    statText: "of people say pressure during sex makes them shut down.",
    statSource: "LoveIQ, State of Desire 2026",
    simply: "Put simply: the problem is rarely too little desire. It’s too much brake.",
  },
  three: {
    title: ["Why it ", { g: "keeps itself going" }] as Rich,
    intro:
      "What makes the watcher so sticky is that it feeds itself. The more often it shows up, the faster it comes back. Here’s the loop:",
    loop: [
      {
        title: ["You ", { b: "feel seen" }] as Rich,
        text: "The light goes on, clothes come off, a position feels exposed.",
      },
      {
        title: ["The ", { b: "watcher" }, " switches on"] as Rich,
        text: "Your attention jumps from what you feel to how you look.",
      },
      {
        title: ["The ", { b: "brakes" }, " go on"] as Rich,
        text: "With your attention elsewhere, arousal fades, and you notice that too.",
      },
      {
        title: ["Worry ", { b: "confirms" }, " it"] as Rich,
        text: "Next time you brace earlier, and the watcher starts sooner.",
      },
    ],
    after: [
      "This is why trying to look better, or hearing “you look beautiful”, rarely helps for long. ",
      { b: "The loop doesn’t run on your body. It runs on attention." },
    ] as Rich,
    stat: "9 of 9",
    statText:
      "lab studies found that when women focused on physical sensations, they felt more aroused.",
    statSource: "Seal & Meston, research review",
  },
  four: {
    title: ["The beliefs that ", { g: "keep the loop running" }] as Rich,
    intro:
      "A few beliefs can quietly keep the watcher in charge. They feel true because they’re everywhere, but the research tells a different story.",
    shift: "The shift",
    moreTitle: "Other beliefs that keep the watcher in charge",
  },
  takeaways: {
    title: "What to take away from this",
    items: [
      ["The watcher is ", { b: "a habit of attention" }, ", not a fact about your body."],
      [
        { b: "The problem is rarely a lack of desire." },
        " Judging how you look presses the brakes on arousal, however much you want your partner.",
      ],
      [
        { b: "You don’t need a different body to enjoy sex." },
        " Feeling at ease matters more than how you look, and that ease can be built.",
      ],
    ] as Rich[],
  },
};

/**
 * Mark, 4 Dec: the Mira block "as we now show Mira", /mira's welcome as built (MiraChat.tsx): her
 * photo before her name in the title, what she's trained on, the box with Talk and send, the
 * suggestions under it, and the line /mira closes with.
 */
export const MIRA_PREVIEW = {
  title: "Talk to Mira about your body confidence",
  trained: [
    "Trained on ",
    { b: "100+ scientific papers" },
    " & ",
    { b: "100M+ words" },
    " of research on body confidence",
  ] as Rich,
  name: "Mira",
  inputLabel: "Message Mira",
  placeholder: "Ask Mira anything…",
  send: "Send message",
  talk: "Talk",
  talkLabel: "Talk to Mira",
  talkTitle: "Talk to Mira out loud",
  foot: "Mira is an AI and can be wrong. She is not a therapist ·",
};

export const PRACTICE_COPY = {
  title: "The Practice",
  lead: "Seven practices you can start today.",
  intro: [
    "Seven short practices in three stages. ",
    "br",
    "They train two things: ",
    { b: "bringing your attention back to what you feel" },
    ", and ",
    { b: "feeling at home in your body" },
    ".",
  ] as Rich,
  roadmap: "Your roadmap",
  glance: "At a glance",
  timeTitle: "Time",
  freqTitle: "How often",
  modeTitle: "How",
  expect: "What to expect",
  why: "Why it works",
  steps: "Step by step",
  signs: "How you’ll know it’s working",
  next: "Next: ",
  researchBacked: "Research-backed:",
  research: "The research",
  researchDialog: "The research behind this practice",
  close: "Close",
  helpful: "Was this helpful?",
  thanks: "Thanks for letting us know",
  yes: "Yes, this was helpful",
  no: "No, this was not helpful",
  prev: "Previous practice",
  prevNamed: "Previous practice: {name}",
  nextPractice: "Next practice",
  nextNamed: "Next practice: {name}",
  dot: "Practice {n}: {name}",
  slide: "Practice {n} of 7",
};

export const LIBRARY_COPY = {
  title: ["The best of what’s out there, ", { g: "in one place" }] as Rich,
  intro: [
    "There’s a lot of content on body confidence, and much of it is noise. We’ve gone through the books, podcasts, talks and research so you don’t have to. ",
    { b: "Start with our top 3" },
    ", or browse more below.",
  ] as Rich,
  top3: "Our top 3 to start with",
  more: "More recommendations",
  tabsLabel: "Resource types",
  bestFor: "Best for:",
  cover: "Cover of {title}",
  goTo: "Go to {label}",
  bigNext: "More recommendations",
  prev: "Previous recommendations",
  next: "Next recommendations",
  showing: "Showing {from}–{to} of {n}",
  dot: "Show recommendations {from} to {to}",
  research:
    "The ten studies and reviews this guide leans on most. Useful if you want to check our claims, or share them with a therapist.",
};

export const SPECIALISTS = {
  title: ["Find a qualified specialist, ", { g: "wherever you are" }] as Rich,
  intro:
    "Here are three examples of the specialists on our list. Tell us what you need, and we’ll match you with the ones who fit and email you.",
  examplesNote:
    "These are examples. Use the form to tell us what you need, and we’ll match you with the right people from our list.",
  tileTitle: "We’ll find the right specialist for you",
  tileSub: "Free · 1 minute · Receive your matches by email",
  /** Read out only (the board draws the step as six bars). */
  step: "Step {n} of 6",
  back: "Back",
  cityLabel: "Where would you like to meet?",
  cityHelp: "Your city or area, so we only suggest people you can reach.",
  cityPlaceholder: "e.g. Berlin",
  cityError: "Add your city or area, or go back and choose online.",
  continue: "Continue",
  emailLabel: "Where should we send your matches?",
  answers: "Your answers: ",
  emailHelp: "Matches arrive by email within 3 days. Nothing is booked.",
  emailPlaceholder: "you@example.com",
  consent: "Email me about matching. No newsletter.",
  emailError: "Add your email so we can send you your matches.",
  consentError: "Tick the box so we’re allowed to email you about matching.",
  submit: "Send me my matches",
  doneTitle: "Thanks, you’re on the list.",
  doneText: [
    "We’ll match you with specialists from our list who fit your answers and email ",
    ", usually within 3 days.",
  ] as [string, string],
  doneNote: "Nothing has been booked, and no specialist has your details yet.",
  restart: "Start again",
};

export const HELP = {
  title: "When a guide isn’t enough",
  text: "If thoughts about your body cause distress well beyond sex, if sex is physically uncomfortable or painful, or if closeness feels unsafe because of something in the past, a professional can help more than a guide can. That isn’t a failure. It’s the right tool for the job. A GP, gynaecologist or urologist, or a licensed sex therapist is a good first step.",
};

export const SOURCES = {
  title: "Sources",
  text: "LoveIQ data: live survey, question 16001 “Which changes would actually improve your sex life over the next 3 months?”, all time to 21 Oct 2026, staff excluded (2,312 respondents; 1,249 women, 881 men) · State of Desire 2026 report, Applied Psychometrics, data as of 14 Oct 2026. Research: Seal & Meston (2018), Sexual Medicine Reviews · Meana & Nunnink (2006), Journal of Sex Research · Body dissatisfaction and distressing sexual difficulties among men and women (2017), Journal of Sex Research · Brotto & Basson (2014), Behaviour Research and Therapy · Stephenson & Kerth (2017) · Trudel et al. (2001) · Albertson, Neff & Dill-Shackleford (2015), Mindfulness · Alleva et al. (2015), Body Image · Alleva et al. (2015), PLoS One · Fredrickson & Roberts (1997), Psychology of Women Quarterly · Woertman & van den Brink (2012), Journal of Sex Research · Kleinplatz & Ménard, Magnificent Sex · Nagoski, Come As You Are.",
  note: "Science-backed, not a horoscope. This guide is educational and does not replace medical or psychological care. © Applied Psychometrics UG, Berlin.",
};

export const SHARE = {
  title: "Know someone this could help?",
  text: "Send them the guide. They’ll only see that you shared it, never your answers.",
  whatsapp: "WhatsApp",
  email: "Email",
  copy: "Copy link",
  copied: "Link copied",
  open: "Share with a friend",
  sheet: "Share the guide",
  closeSheet: "Close sharing",
  close: "Close",
  waText: "I thought of you when I read this: LoveIQ’s guide to more body confidence in sex. ",
  mailSubject: "A guide I think you’ll like",
  mailBody: "I found this guide to more body confidence in sex and thought of you: ",
};

export const RATE = {
  label: "Rate this guide",
  thanks: "Thanks for rating",
  star: "Rate {n} of 5",
  phoneTitle: "Was this guide helpful?",
  phoneNote: "Tap a star to rate it.",
  phoneThanks: "Thanks, that helps us make the guide better.",
};

/**
 * The guide's free half, for a reader who hasn't bought it (option A, Fatih 4 Dec 2026): what
 * each locked section holds, told without its words, and the way to the paywall. The page adds
 * the price on sale to `unlock`. Proposed wording, Fatih's to change.
 */
export const LOCKED = {
  badge: "In the full guide",
  unlock: "Unlock the full guide",
  why: "Where the outside view of your body comes from, why it switches on during sex, and the beliefs that keep it going. Mira is there for your questions along the way.",
  practices:
    "Seven short practices in three stages, step by step, alone or with a partner. Each one says when it helps most.",
  library:
    "Our top books, podcasts and talks, the people worth following, and the research behind this guide.",
  experts:
    "Answer a few questions and we’ll help you find a qualified specialist, wherever you are.",
};
