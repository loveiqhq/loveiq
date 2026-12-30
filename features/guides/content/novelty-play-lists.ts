import type {
  LibraryItem,
  MatchQuestion,
  Paper,
  Practice,
  SpecialistExample,
  TypicalRow,
} from "./body-confidence-lists";

/**
 * The novelty and play guide's lists: the board's own data ("NP-Guide-desktop", 28 Dec 2026), so
 * nothing is retyped but the lines the fact check of 29 Dec 2026 corrected (novelty-play.ts says
 * how). The page's prose is in novelty-play.ts. Paid copy, like that file: no ui/ module may
 * import it (only `import type`).
 */

export const TYPICAL: TypicalRow[] = [
  {
    title: "Symptoms",
    sub: "What you notice",
    kind: "grey",
    chips: [
      "You enjoy sex when it happens, but rarely look forward to it",
      "Sex follows the same route: same time, same place, same first move",
      "Weeks go by without you thinking about it",
      "You miss the build-up more than the act itself",
    ],
  },
  {
    title: "Feelings & emotions",
    sub: "What sits underneath",
    kind: "grey",
    chips: [
      "Flatness",
      "restlessness",
      "nostalgia for the early days",
      "guilt about wanting more",
      "quiet disappointment",
    ],
  },
  {
    title: "Behaviour",
    sub: "What you tend to do",
    kind: "grey",
    chips: [
      "Sticking to what reliably works",
      "saving sex for the end of the day",
      "waiting to feel desire before starting",
      "keeping wishes to yourself",
    ],
  },
  {
    title: "Thoughts",
    sub: "What runs through your head",
    kind: "quote",
    chips: [
      "“Is this just what long-term sex is like?”",
      "“I don’t want to hurt them by asking for something new.”",
    ],
  },
  {
    title: "Beliefs",
    sub: "Rules you may live by",
    kind: "quote",
    chips: [
      "“If the spark is gone, something is wrong with us”",
      "“Real desire should show up on its own”",
    ],
  },
  {
    title: "Traits & constructs",
    sub: "What we measure",
    kind: "grey",
    chips: [
      "Sexual boredom",
      "self-expansion",
      "responsive desire",
      "sexual-script flexibility",
      "playfulness",
    ],
  },
  {
    title: "Needs",
    sub: "What may be missing",
    kind: "gold",
    chips: ["Anticipation", "discovery", "feeling wanted", "play"],
  },
  {
    title: "Life situations",
    sub: "Moments that can trigger it",
    kind: "grey",
    chips: [
      "A relationship settling into routine",
      "Moving in or getting married",
      "Busy work or study periods",
      "Becoming parents",
    ],
  },
  {
    title: "Other root causes",
    sub: "Working hypotheses",
    kind: "grey",
    chips: [
      "Habituation to a familiar script",
      "Meeting each other mainly in practical roles",
      "Pressure for sex to prove something",
      "Stress and tiredness",
    ],
  },
];

export const PRACTICES: Practice[] = [
  {
    id: "antic",
    name: "Build anticipation",
    time: "5 min to plan",
    freq: "Twice a week",
    mode: "Alone or with a partner",
    stage: "Build the wanting",
    desc: "A lot of desire can build before anything starts, in the looking forward. When sex only ever begins late at night, out of habit, that part disappears. This practice brings it back: you decide on something to look forward to early in the day, and then let the idea sit. No promises, no fixed ending.",
    when: "Sex mostly happens late at night, out of habit, and you rarely look forward to it.",
    steps: [
      "In the morning, decide on one unhurried moment for later: an evening with more time, a long kiss, a bath together, a massage.",
      "With a partner, send an invitation that leaves room to say no: “I’d love some unhurried time with you tonight. Would that appeal?”",
      "During the day, let yourself think about what you’d enjoy, without planning how it ends.",
      "When the time comes, start slowly. You’re building a sense of possibility, not booking an outcome.",
    ],
    expect:
      "The first invitation can feel a bit staged. That fades. Notice whether the hours in between feel different: that pull is the point, whatever happens later.",
    why: "Wanting and enjoying run on different systems in the brain. So sex can still be enjoyable when the pull towards it has faded. Anticipation is one way to feed that pull.",
    signs: [
      "The hours before feel different: a little charged, not just busy.",
      "You catch yourself thinking about later, without planning to.",
      "Starting feels easier, because some of the wanting has already happened.",
    ],
    basis: {
      name: "Reward research: wanting vs enjoying",
      study:
        "Reward research separates the motivation to approach something from the pleasure of having it. People who describe extraordinary sex talk about building anticipation and taking their time. In our data, 80% are turned on by tension and being pursued. Specific anticipation routines haven’t been tested as a treatment.",
      src: "Berridge & Robinson (2016); Kleinplatz & Ménard (2020), Magnificent Sex; LoveIQ, State of Desire 2026",
    },
  },
  {
    id: "wanted",
    name: "Make feeling wanted visible",
    time: "5–10 min",
    freq: "A few times a week",
    mode: "Alone or with a partner",
    stage: "Build the wanting",
    desc: "In our data, feeling wanted is the top thing that makes people want sex (for men, it’s level with fun and play). But in long relationships, interest often goes quiet: you assume your partner knows. This practice makes desire visible again, in both directions, without turning it into a demand.",
    when: "You feel more like teammates than lovers, or one of you always has to start things.",
    steps: [
      "Ask yourself what actually makes you feel desired: being approached first, a specific compliment, undivided attention, an unprompted touch.",
      "With a partner, swap concrete examples. “When you tell me you were thinking about me, I feel wanted” works better than “be more passionate”.",
      "Once a day, show interest with nothing attached: a specific compliment about how they look or move, a long hug, a message.",
      "If one of you usually starts sex, swap roles for two weeks.",
    ],
    expect:
      "Saying it plainly can feel exposing at first. Keep it small and specific. It’s an offer, not a test, so it doesn’t need the “right” response.",
    why: "Being seen and valued by a partner increases desire. Interest that stays invisible can’t do its work.",
    signs: [
      "You hear or say “I want you” more often than “Did you book the dentist?”",
      "Starting sex feels less one-sided.",
      "You feel a little more seen, or your partner says they do.",
    ],
    basis: {
      name: "Partner responsiveness and feeling desired",
      study:
        "In three studies, a responsive partner increased sexual desire, more strongly in women, by making people feel special. In interviews with 30 men in long relationships, feeling desired was one of the strongest sparks for their own desire, and being turned down one of the biggest dampeners. In our data, feeling wanted is the top trigger: 65% of women, 51% of men. The exercise itself hasn’t been tested.",
      src: "Birnbaum et al. (2016); Murray et al. (2017); LoveIQ, State of Desire 2026",
    },
  },
  {
    id: "new",
    name: "Do something new together",
    time: "60–90 min",
    freq: "Once a week for 4 weeks",
    mode: "With a partner · solo version",
    stage: "Bring in something new",
    desc: "This is the best-tested practice in the guide. Couples who regularly do new, slightly challenging things together feel more excitement and more desire. It happens outside the bedroom: a class where you’re both beginners, a place you’ve never been, a dish neither of you can cook. You get to see each other from a new angle, which is often where attraction comes back.",
    when: "Your time together runs on autopilot: same restaurants, same evenings, same conversations.",
    steps: [
      "Together, list ten things that are new to both of you and a little challenging: a dance class, climbing, a part of town you don’t know, cooking without a recipe.",
      "Choose new over merely nice. Your favourite restaurant is pleasant; a new kind of evening is exciting.",
      "Do one for 60 to 90 minutes each week, for four weeks. Take turns choosing.",
      "Don’t make sex the goal of the evening. Just notice how you see each other.",
      "Solo version: once a week, do something that brings out a less routine side of you, and notice how it feels to be in your element.",
    ],
    expect:
      "Some activities will flop, and laughing about it counts. Give it a few weeks before you judge it.",
    why: "New and slightly challenging experiences make you feel you’re growing, and when you share them, some of that energy attaches to your partner.",
    signs: [
      "You talk about something other than logistics afterwards.",
      "You see a side of your partner you hadn’t noticed in a while.",
      "You feel more awake and playful on the evenings you do it.",
    ],
    basis: {
      name: "Self-expansion: shared exciting activities",
      study:
        "In a randomised trial of 101 couples, half did exciting activities together for 90 minutes a week. After four weeks they reported more excitement and satisfaction than the half still waiting. Four months later, they were still above where they started. In daily diary and experimental studies, new shared activities went with higher sexual desire and more satisfying sex. The solo version is a reasonable extension, not the tested intervention.",
      src: "Coulter & Malouff (2013); Muise et al. (2019); Aron et al. (2000)",
    },
  },
  {
    id: "script",
    name: "Change one part of your routine in bed",
    time: "15–30 min",
    freq: "Once a week",
    mode: "Alone or with a partner",
    stage: "Bring in something new",
    desc: "When sex always follows the same route (same time, same place, same first move, same ending), your attention can drift, even if it’s still pleasant. You don’t need to overhaul anything. Keep what you like and change just one part, so the experience isn’t completely known in advance.",
    when: "You could describe exactly how sex will go before it starts.",
    steps: [
      "Think of your usual route: when, where, who starts, what comes first, how it ends.",
      "Pick one part to change: a different time of day, a different room, the other person starts, the first ten minutes at half speed, or starting by talking instead of touching.",
      "Keep everything else as it is.",
      "Afterwards, talk about what felt different, not whether it was “better”. If a change felt forced, that’s useful to know too.",
    ],
    expect:
      "One change can feel small, even a bit awkward. That’s enough. Over a few weeks, the routine can become something you choose rather than something that just happens.",
    why: "The brain pays less attention to what it can predict. One unknown element can help bring it back.",
    signs: [
      "Something about sex isn’t known in advance any more.",
      "You’re curious what you’ll change next week.",
      "Your attention stays in the moment more easily.",
    ],
    basis: {
      name: "Habituation and sexual-script flexibility",
      study:
        "Repeated, identical stimulation draws a smaller response over time. In a study of 74 long-term couples, those who changed their usual routine more when sex got hard were more satisfied at the time. Four months later, that hadn’t turned into a gain. This one-change exercise is a practical adaptation, not a separately tested treatment.",
      src: "Dawson et al. (2013) and Bouchard et al. (2023), The Journal of Sexual Medicine",
    },
  },
  {
    id: "touch",
    name: "Touch without a goal",
    time: "15–20 min",
    freq: "2–3 times a week, for 2 weeks",
    mode: "With a partner · solo version",
    stage: "Take the pressure off",
    desc: "Based on sensate focus, one of the most widely used methods in sex therapy. For two weeks, you take turns touching each other with intercourse and orgasm off the table. Without a finish line, there’s nothing to perform and nothing to get right, so attention can move back to what actually feels good. Some couples find desire comes back once the pressure goes.",
    when: "Sex has started to feel like a task, or a test of how you’re doing as a couple.",
    steps: [
      "Agree beforehand: for the next two weeks, intercourse and orgasm are off the table during these sessions.",
      "Take turns: one gives touch for 10 minutes, the other receives, then swap. Start with back, shoulders, arms, hair.",
      "The person receiving says what feels good, in a word or a sound. Either of you can pause or stop at any time.",
      "Notice sensations: warmth, pressure, texture. When your mind asks “Is this working?”, come back to “What do I notice right now?”",
      "Solo version: 15 minutes of exploring touch on your own body, with no aim of arousal.",
    ],
    expect:
      "The first sessions can feel slow or even a bit silly. That’s fine: laughter is a good sign the pressure is off. Success isn’t arousal. It’s being present without judging.",
    why: "Pressure and self-monitoring press the brakes on arousal. Taking the goal away can ease the brake.",
    signs: [
      "You laugh more, and check less whether it’s “working”.",
      "Arousal sometimes shows up on its own, without being chased.",
      "Touch feels like time together again, not a lead-up to a task.",
    ],
    basis: {
      name: "Sensate focus",
      study:
        "Developed by Masters and Johnson and still a standard part of sex therapy, sensate focus is designed to reduce performance pressure and move attention to sensation. An app that included sensate focus showed early promise in small studies without a comparison group. In our data, 42% shut down when there’s pressure during sex. This is a simplified version, not a substitute for therapy.",
      src: "Masters & Johnson (1970); dual control model, Bancroft & Janssen (2000); Vowels (2023); LoveIQ, State of Desire 2026",
    },
  },
  {
    id: "menu",
    name: "Share what you’re curious about",
    time: "20 min",
    freq: "Once, then every few months",
    mode: "Alone first · then optional to share",
    stage: "Take the pressure off",
    desc: "Many people have things they’d like to try, but never say them, out of fear of shocking or hurting their partner. A yes / maybe / no list is a tool sex therapists use to make this safe: you each fill it in privately, and only the overlap gets discussed. Nobody is put on the spot, and nobody has to defend a no.",
    when: "You’d like something new but don’t know what, or how to bring it up.",
    steps: [
      "On your own, make three columns: Yes (I already love this), Maybe (I’m curious), No (not for me).",
      "Include moods, settings and kinds of touch, not only sexual acts: slow mornings, more playfulness, being undressed more slowly, no surprises without warning.",
      "If you share with a partner, compare lists and talk only about what you both put under Yes or Maybe.",
      "Pick one shared “maybe” that feels easy and welcome to both of you, and try it.",
      "A “no” is final, and either of you can change your mind at any time.",
    ],
    expect:
      "Your lists won’t match, and that’s fine: you’re looking for one small overlap, not agreement. Tastes change, so come back to it every few months.",
    why: "Novelty is more likely to help when it fits the person. Clear boundaries make it safe to be curious.",
    signs: [
      "You have at least one shared “maybe” to try.",
      "Bringing up something new feels less risky.",
      "A “no” lands as information, not as rejection.",
    ],
    basis: {
      name: "Sexual communication and tailored novelty",
      study:
        "In one trial, 398 women put their low desire down to sexual boredom. Adding a tailored novelty plan to therapy doubled their gain in desire over six months. In a survey of 38,747 people in long relationships, those who kept passion alive talked about sex and tried new things more. In our data, 24% of people in exclusive relationships say their partner isn’t on the same page. The list itself hasn’t been tested.",
      src: "Bhat et al. (2025); Frederick et al. (2017); LoveIQ, State of Desire 2026",
    },
  },
];

export const STAGES: Array<{ weeks: string; theme: string; items: number[] }> = [
  {
    weeks: "Weeks 1–2",
    theme: "Build the wanting",
    items: [0, 1],
  },
  {
    weeks: "Weeks 2–3",
    theme: "Bring in something new",
    items: [2, 3],
  },
  {
    weeks: "Weeks 3–4 and beyond",
    theme: "Take the pressure off",
    items: [4, 5],
  },
];

export const WEEKS: string[] = ["Week 1", "Week 2", "Week 3", "Week 4+"];

export const WHY_TABS: string[] = [
  "The routine, not the person",
  "Love vs. desire",
  "More sex isn’t the answer",
  "When trying backfires",
  "What novelty really is",
];

/** Quick win 2's ideas, by the part of the routine they change. */
export const QUICK_IDEAS: Array<{ part: string; ideas: string[] }> = [
  {
    part: "When",
    ideas: [
      "Make it a morning, or a lazy weekend afternoon, instead of the end of the day.",
      "Decide in the morning, then let the idea sit until evening.",
      "Pick a night that isn’t your usual night.",
    ],
  },
  {
    part: "Where",
    ideas: [
      "Start somewhere that isn’t the bed: the sofa, the shower, blankets on the floor.",
      "Same room, new feel: lights low, phones out, music on.",
      "Let the first kiss happen in the kitchen, not the bedroom.",
    ],
  },
  {
    part: "Who starts",
    ideas: [
      "Whoever usually waits, starts. Clearly and warmly.",
      "Start with words: say what you’ve been thinking about all day.",
      "Start with a question: “What would feel good tonight?”",
    ],
  },
  {
    part: "Pace",
    ideas: [
      "Take the first ten minutes at half speed.",
      "Kissing only for the first fifteen minutes. No rushing past it.",
      "Take turns: one of you leads for ten minutes, then swap.",
    ],
  },
  {
    part: "How it ends",
    ideas: [
      "Decide that tonight there’s no finish line.",
      "Stay close afterwards and tell each other the best moment.",
      "End by naming one thing you’d both like to try another time.",
    ],
  },
];

export const LIBRARY: Record<"books" | "listen" | "watch" | "people", LibraryItem[]> = {
  books: [
    {
      title: "Mating in Captivity",
      by: "Esther Perel · 2006",
      tag: "Start here",
      why: "Why love seeks closeness while desire needs a little distance, and how couples bring mystery back to the familiar.",
      best: "Understanding why excitement fades in safe, loving relationships",
      meta: "Book",
      cover: "/images/guides/novelty-and-play/mating-in-captivity.webp",
    },
    {
      title: "Come As You Are",
      by: "Emily Nagoski · 2015, revised 2021",
      tag: "The science",
      why: "Accelerators and brakes in plain language, and why pressure can flatten desire even when the attraction is there.",
      best: "Understanding why pressure works against excitement",
      meta: "Book · about 11 hours on audio",
      cover: "/images/guides/body-confidence/book-01.jpg",
    },
    {
      title: "Magnificent Sex",
      by: "Peggy J. Kleinplatz & A. Dana Ménard · Routledge, 2020",
      tag: "Perspective",
      why: "What people with extraordinary sex lives have in common. Spoiler: discovery and presence, not gimmicks.",
      best: "Seeing what great sex is really made of",
      meta: "Book · research-based",
      cover: "/images/guides/body-confidence/book-03.jpg",
    },
    {
      title: "Tell Me What You Want",
      by: "Justin J. Lehmiller · 2018",
      tag: "Research",
      why: "Built on what the author calls the largest survey of sexual fantasies in America, with advice on talking about yours with a partner.",
      best: "Finding words for what you’re curious about",
      meta: "Book · survey-based",
      cover: "/images/guides/novelty-and-play/tell-me-what-you-want.webp",
    },
    {
      title: "Not Always in the Mood",
      by: "Sarah Hunter Murray · 2019",
      tag: "For men",
      why: "The new science of men’s desire, and why feeling wanted matters as much for men as for women.",
      best: "Understanding the role of feeling desired",
      meta: "Book · research-based",
      cover: "/images/guides/novelty-and-play/not-always-in-the-mood.webp",
    },
    {
      title: "Come Together",
      by: "Emily Nagoski · 2024",
      tag: "Couples",
      why: "How couples keep a good sex life going for the long term, with pleasure, not frequency, as the measure.",
      best: "Long-term couples",
      meta: "Book",
      cover: "/images/guides/novelty-and-play/come-together.webp",
    },
    {
      title: "The Erotic Mind",
      by: "Jack Morin · 1995",
      tag: "Perspective",
      why: "A sex therapist on peak erotic experiences, and why a little longing and anticipation feed excitement.",
      best: "Mapping what excites you",
      meta: "Book",
      cover: "/images/guides/novelty-and-play/the-erotic-mind.webp",
    },
    {
      title: "Play",
      by: "Stuart Brown · 2009",
      tag: "Practice",
      why: "A psychiatrist on why adults need play, and what happens to relationships without it.",
      best: "Bringing lightness back",
      meta: "Book",
      cover: "/images/guides/novelty-and-play/play.webp",
    },
    {
      title: "Eight Dates",
      by: "John & Julie Gottman · 2019",
      tag: "Couples",
      why: "Eight structured conversations for couples, including one on fun and adventure and one on sex.",
      best: "Couples who like a plan",
      meta: "Book · with exercises",
      cover: "/images/guides/novelty-and-play/eight-dates.webp",
    },
  ],
  listen: [
    {
      title: "Where Should We Begin?",
      by: "Esther Perel",
      tag: "Couples",
      why: "Real couples in real therapy sessions, many about desire, routine and boredom.",
      best: "Desire, intimacy and couples",
      meta: "Podcast",
      url: "https://www.estherperel.com",
      urlLabel: "estherperel.com",
    },
    {
      title: "Sex and Psychology Podcast",
      by: "Justin Lehmiller, Kinsey Institute",
      tag: "Science",
      why: "A researcher interviews scientists on desire, fantasy and keeping passion alive.",
      best: "The research, explained",
      meta: "Podcast",
      url: "https://www.sexandpsychology.com",
      urlLabel: "sexandpsychology.com",
    },
    {
      title: "Sex With Emily",
      by: "Emily Morse",
      tag: "Practical",
      why: "One of the most popular sex podcasts: frank, warm episodes on communication, play and pleasure.",
      best: "Everyday, practical ideas",
      meta: "Podcast",
    },
    {
      title: "Brave Love Great Sex (was Foreplay Radio)",
      by: "Laurie Watson, sex therapist, and George Faller, couples therapist",
      tag: "Couples",
      why: "A sex therapist talks through couples’ sexual struggles, including routine and different levels of desire.",
      best: "Couples who want a therapist’s view",
      meta: "Podcast",
    },
  ],
  watch: [
    {
      title: "The secret to desire in a long-term relationship",
      by: "Esther Perel · TED",
      tag: "Start here",
      why: "Why we’re most drawn to a partner when we see them anew: apart, reunited, or in their element.",
      best: "A first look at the idea of this guide",
      meta: "TED talk",
      url: "https://www.ted.com/talks/esther_perel_the_secret_to_desire_in_a_long_term_relationship",
      urlLabel: "ted.com",
    },
    {
      title: "Play is more than just fun",
      by: "Stuart Brown · TED",
      tag: "Practice",
      why: "Why play is a basic need for adults, not a luxury.",
      best: "Bringing lightness back",
      meta: "TED talk",
      url: "https://www.ted.com/talks/stuart_brown_play_is_more_than_just_fun",
      urlLabel: "ted.com",
    },
    {
      title: "The brain in love",
      by: "Helen Fisher · TED",
      tag: "Science",
      why: "What brain scans show about being in love.",
      best: "Understanding the early spark",
      meta: "TED talk",
      url: "https://www.ted.com/talks/helen_fisher_the_brain_in_love",
      urlLabel: "ted.com",
    },
  ],
  people: [
    {
      title: "Esther Perel",
      by: "Psychotherapist & author",
      tag: "Couples",
      why: "The best-known voice on desire in long relationships.",
      best: "Desire and distance",
      meta: "Therapist",
      url: "https://www.estherperel.com",
      urlLabel: "estherperel.com",
    },
    {
      title: "Dr. Amy Muise",
      by: "Psychologist · York University",
      tag: "Science",
      why: "Leads research on how couples keep desire alive, including through new shared experiences.",
      best: "Self-expansion and desire",
      meta: "Researcher",
    },
    {
      title: "Dr. Justin Lehmiller",
      by: "Social psychologist · Kinsey Institute",
      tag: "Science",
      why: "Researches fantasies and novelty; author of Tell Me What You Want.",
      best: "Fantasy and curiosity",
      meta: "Researcher",
      url: "https://www.sexandpsychology.com",
      urlLabel: "sexandpsychology.com",
    },
    {
      title: "Dr. Emily Nagoski",
      by: "Sex educator & author",
      tag: "Science",
      why: "Brought the accelerator and brakes model to a wide audience; Come Together is about long-term couples.",
      best: "Understanding desire",
      meta: "Educator",
      url: "https://www.emilynagoski.com",
      urlLabel: "emilynagoski.com",
    },
    {
      title: "Dr. Peggy Kleinplatz",
      by: "Clinical psychologist · University of Ottawa",
      tag: "Science",
      why: "Studies what makes sex extraordinary, rather than what goes wrong.",
      best: "Optimal sexual experience",
      meta: "Researcher",
    },
    {
      title: "Dr. Sarah Hunter Murray",
      by: "Researcher & couples therapist",
      tag: "Science",
      why: "Researches men’s desire and the role of feeling wanted.",
      best: "Men’s desire",
      meta: "Researcher",
    },
  ],
};

/** The three books shown first (their place in LIBRARY.books). */
export const TOP3: Array<{ i: number; label: string }> = [
  {
    i: 0,
    label: "Start here",
  },
  {
    i: 1,
    label: "The science",
  },
  {
    i: 2,
    label: "Perspective",
  },
];

export const PAPERS: Paper[] = [
  {
    authors: "Coulter & Malouff (2013)",
    doi: "10.1037/a0031719",
    journal: "Couple and Family Psychology",
    title:
      "Effects of an intervention designed to enhance romantic relationship excitement: a randomized-control trial",
    found:
      "In a trial of 101 couples, half spent 90 minutes a week on exciting activities. Their excitement and satisfaction rose in four weeks and were still up four months later.",
  },
  {
    authors: "Muise et al. (2019)",
    doi: "10.1037/pspi0000148",
    journal: "Journal of Personality and Social Psychology",
    title:
      "Broadening your horizons: self-expanding activities promote desire and satisfaction in established romantic relationships",
    found:
      "On days with more self-expanding activities, people reported more desire, were likelier to have sex and found it more satisfying.",
  },
  {
    authors: "Aron et al. (2000)",
    doi: "10.1037/0022-3514.78.2.273",
    journal: "Journal of Personality and Social Psychology",
    title:
      "Couples’ shared participation in novel and arousing activities and experienced relationship quality",
    found:
      "A short, novel and arousing task done together raised relationship quality compared with a mundane one.",
  },
  {
    authors: "Tsapelas, Aron & Orbuch (2009)",
    doi: "10.1111/j.1467-9280.2009.02332.x",
    journal: "Psychological Science",
    title: "Marital boredom now predicts less satisfaction 9 years later",
    found: "Boredom in year 7 of marriage predicted lower satisfaction in year 16, in 123 couples.",
  },
  {
    authors: "O’Leary et al. (2012)",
    doi: "10.1177/1948550611417015",
    journal: "Social Psychological and Personality Science",
    title: "Is long-term love more than a rare phenomenon? If so, what are its correlates?",
    found:
      "In a US national sample, 40% of people married over 10 years said they’re very intensely in love (29% in a New York sample). Doing new things together went with it.",
  },
  {
    authors: "Birnbaum et al. (2016)",
    doi: "10.1037/pspi0000069",
    journal: "Journal of Personality and Social Psychology",
    title:
      "Intimately connected: the importance of partner responsiveness for experiencing sexual desire",
    found:
      "A responsive partner raised sexual desire, more strongly in women, by making people feel special.",
  },
  {
    authors: "Murray et al. (2017)",
    doi: "10.1080/00224499.2016.1168352",
    journal: "Journal of Sex Research",
    title:
      "A qualitative exploration of factors that affect sexual desire among men aged 30 to 65 in long-term relationships",
    found:
      "In interviews with 30 men, feeling desired by a partner was one of the strongest sparks for their own desire, and feeling rejected one of the biggest dampeners.",
  },
  {
    authors: "Sims & Meana (2010)",
    doi: "10.1080/0092623X.2010.498727",
    journal: "Journal of Sex & Marital Therapy",
    title:
      "Why did passion wane? A qualitative study of married women’s attributions for declines in sexual desire",
    found:
      "19 married women who’d lost desire pointed to marriage becoming an institution, over-familiarity and de-sexualised roles.",
  },
  {
    authors: "Bhat et al. (2025)",
    doi: "10.1038/s41443-025-01187-3",
    journal: "International Journal of Impotence Research",
    title:
      "Evaluation of efficacy of sexual novelty as a novel therapeutic strategy to treat Hypoactive Sexual Desire Disorder in women in monogamous heterosexual relationships attributing reduced sexual desire to sexual boredom: A prospective randomized study",
    found:
      "In a trial of 398 women who put low desire down to boredom, adding a tailored novelty plan to therapy doubled the gain in desire.",
  },
  {
    authors: "Frederick et al. (2017)",
    doi: "10.1080/00224499.2015.1137854",
    journal: "Journal of Sex Research",
    title:
      "What keeps passion alive? Sexual satisfaction is associated with sexual communication, mood setting, sexual variety, oral sex, orgasm, and sex frequency",
    found:
      "In 38,747 people together three years or more, those who kept passion alive set the mood, talked about sex and tried new things more.",
  },
];

export const NAV_SECTIONS: Array<[string, string]> = [
  ["for-you", "Is this you?"],
  ["why", "Why it happens"],
  ["practices", "The 6 practices"],
  ["library", "Books & more"],
  ["experts", "Find a specialist"],
];

export const SPECIALIST_EXAMPLES: SpecialistExample[] = [
  {
    id: "banjac",
    name: "Kostana Banjac",
    ini: "KB",
    city: "London, UK",
    title: "COSRT-accredited sex therapist; ESSM & ISSM member",
    focus: "Sexual and relationship therapy, for individuals and couples",
  },
  {
    id: "barnett",
    name: "Sonya JF Barnett",
    ini: "SB",
    city: "Toronto, Canada",
    title: "Registered Psychotherapist (Ontario), MA Counselling Psychology",
    focus: "Sex therapy, in person in Toronto or online",
  },
  {
    id: "tara-lee",
    name: "Dr. Martha Tara Lee",
    ini: "ML",
    city: "Singapore",
    title: "Clinical sexologist and relationship counsellor (Eros Coaching)",
    focus: "Sex therapy and sexuality counselling",
  },
];

export const MATCH_QUESTIONS: MatchQuestion[] = [
  {
    key: "ready",
    label: "How soon would you like to talk to someone?",
    opts: [
      ["asap", "As soon as possible"],
      ["weeks", "In the next few weeks"],
      ["exploring", "Not sure yet, just exploring"],
    ],
  },
  {
    key: "help",
    label: "What would you most like help with?",
    opts: [
      ["routine", "Sex that feels routine or predictable"],
      ["desire", "Different levels of desire between us"],
      ["talk", "Talking about what we each want"],
      ["other", "Something else"],
    ],
  },
  {
    key: "who",
    label: "Who would the sessions be for?",
    opts: [
      ["solo", "Just me"],
      ["couple", "Me and my partner"],
    ],
  },
  {
    key: "meet",
    label: "How would you like to meet?",
    opts: [
      ["online", "Online"],
      ["inperson", "In person"],
      ["any", "No preference"],
    ],
  },
  {
    key: "budget",
    label: "What could you spend per session?",
    opts: [
      ["u80", "Under €80"],
      ["80-150", "€80–150"],
      ["o150", "Over €150"],
      ["insurance", "I’d need insurance to cover it"],
    ],
  },
];
