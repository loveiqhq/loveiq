/**
 * The body confidence guide's lists, word for word from Mark's board "MVP v2 · Body confidence
 * guide (comments actioned)" (Claude Design canvas LWRXbzr1fyaNCoHEPwkgBB, MVP-v2.dc.html, read
 * 2 Dec 2026): the board's own data, so nothing here is retyped. The page's prose is in
 * body-confidence.ts. Paid copy, like that file: no ui/ module may import it (only `import type`;
 * __tests__/security/premium-content-bundle.test.ts), as production serves source maps.
 */

export type TypicalRow = {
  title: string;
  sub: string;
  /** The chips' look: grey, a quote (Lora italic on lilac) or gold. */
  kind: "grey" | "quote" | "gold";
  chips: string[];
};

export type Practice = {
  /** The board's id: the icon and the events use it. */
  id: "notice" | "scan" | "func" | "kind" | "cond" | "touch" | "slow";
  name: string;
  time: string;
  freq: string;
  mode: string;
  /** The stage's theme, as the practice card's band shows it. */
  stage: string;
  desc: string;
  when: string;
  steps: string[];
  expect: string;
  why: string;
  signs: string[];
  basis: { name: string; study: string; src: string };
};

export type ChatNode = { u: string; b: string; next: string[] };

export type LibraryItem = {
  title: string;
  by: string;
  tag: string;
  why: string;
  best: string;
  meta: string;
  url?: string;
  urlLabel?: string;
  cover?: string;
};

export type Paper = { authors: string; journal: string; title: string; found: string };

export type Shift = { shadow: string; shift: string; text: string; src: string };

export type SpecialistExample = {
  id: string;
  name: string;
  ini: string;
  city: string;
  title: string;
  focus: string;
};

export type MatchQuestion = { key: string; label: string; opts: Array<[string, string]> };

export const TYPICAL: TypicalRow[] = [
  {
    title: "Symptoms",
    sub: "What you notice",
    kind: "grey",
    chips: [
      "You watch yourself from the outside during sex",
      "You’d rather keep the lights off or stay covered",
      "You avoid positions where you feel seen",
      "Compliments bounce off: you don’t quite believe them",
    ],
  },
  {
    title: "Feelings & emotions",
    sub: "What sits underneath",
    kind: "grey",
    chips: ["Shame", "self-consciousness", "anxiety", "embarrassment", "comparison"],
  },
  {
    title: "Behaviour",
    sub: "What you tend to do",
    kind: "grey",
    chips: [
      "Hiding or covering up",
      "steering angles and lighting",
      "avoiding sex on “off” days",
      "checking your partner’s reactions",
    ],
  },
  {
    title: "Thoughts",
    sub: "What runs through your head",
    kind: "quote",
    chips: ["“What do I look like right now?”", "“They must be noticing…”"],
  },
  {
    title: "Beliefs",
    sub: "Rules you may live by",
    kind: "quote",
    chips: [
      "“I have to look a certain way to be desirable”",
      "“If they really saw me, they’d lose interest”",
    ],
  },
  {
    title: "Traits & constructs",
    sub: "What we measure",
    kind: "grey",
    chips: [
      "Body image self-consciousness during intimacy",
      "appearance-based distraction",
      "self-objectification",
      "body appreciation",
    ],
  },
  {
    title: "Needs",
    sub: "What may be missing",
    kind: "gold",
    chips: ["Safety", "acceptance", "presence", "permission to enjoy"],
  },
  {
    title: "Life situations",
    sub: "Moments that can trigger it",
    kind: "grey",
    chips: [
      "A new partner",
      "After pregnancy or birth",
      "Changes with age, illness or medication",
      "After a breakup",
    ],
  },
  {
    title: "Other root causes",
    sub: "Working hypotheses",
    kind: "grey",
    chips: [
      "Learning to see your body through other people’s eyes",
      "Comments about your body growing up",
      "Media and comparison culture",
      "Past experiences that felt unsafe",
    ],
  },
];

export const PRACTICES: Practice[] = [
  {
    id: "notice",
    name: "Notice the watcher",
    time: "2 min a day",
    freq: "Daily for one week",
    mode: "Alone",
    stage: "Get out of your head",
    desc: "A two-minute daily exercise in catching appearance thoughts as they happen: in a hug, in the shower, in bed. You don’t change them yet. You just learn to spot them. Most people are surprised how often the watcher shows up once they start counting, and that’s the first step: you can only bring your attention back once you notice it has left.",
    when: "You catch yourself looking at yourself from the outside, in or out of bed.",
    steps: [
      "Notice when a thought about how you look shows up: in a hug, in the shower, while getting dressed, or in bed.",
      "Label it silently: “there it is.”",
      "Don’t argue with it or fix it. Just count it.",
      "Before sleep, note today’s number. No judgement: a high number means you noticed well.",
    ],
    expect:
      "Many people catch more thoughts in the first days, not fewer. That means it’s working: you’re getting better at spotting the watcher.",
    why: "You can’t move attention you haven’t noticed. Labelling a thought puts a little space between you and it.",
    signs: [
      "You catch the watcher sooner, sometimes mid-thought.",
      "Your daily count goes up at first. That’s progress: you’re noticing more.",
      "There’s a small gap between you and the thought: “there it is” instead of “that’s true”.",
    ],
    basis: {
      name: "Attention retraining (body-awareness instructions)",
      study:
        "In all 9 lab studies reviewed, directing women’s attention to bodily sensation raised how aroused they felt.",
      src: "Seal & Meston (2018), review",
    },
  },
  {
    id: "scan",
    name: "Body scan",
    time: "10–15 min",
    freq: "Daily for 2 weeks",
    mode: "Alone",
    stage: "Get out of your head",
    desc: "A slow sweep of attention through your body, from your toes to your head, noticing sensation without judging it. It sounds simple, but it trains the exact switch sex needs: from looking at your body from the outside to feeling it from the inside. No special skills needed, just 10 to 15 quiet minutes.",
    when: "Your body feels like something you look at, rather than something you feel from the inside.",
    steps: [
      "Lie or sit comfortably, eyes closed or soft.",
      "Move attention slowly from your toes to your head, a few breaths per area.",
      "Name what you find: warm, tight, heavy, tingling, or nothing. “Nothing” counts.",
      "When a judgement shows up, note “judging” and return to the spot you were on.",
      "Finish with three breaths into your whole body.",
    ],
    expect:
      "Your mind will wander, often. That isn’t failure: every time you notice and come back is one repetition of the skill. Some days you’ll feel very little, and that’s normal too.",
    why: "It trains the exact switch sex needs: from evaluating your body to sensing it.",
    signs: [
      "It gets easier to stay with one area for a few breaths.",
      "You notice more neutral or pleasant sensations, not just tension.",
      "When a judgement shows up, you find your way back faster.",
    ],
    basis: {
      name: "Mindfulness-based sex therapy",
      study:
        "Body scans are a core exercise. In 117 women, four group sessions improved desire, arousal and satisfaction, and the gains held at 6 months.",
      src: "Brotto & Basson (2014)",
    },
  },
  {
    id: "func",
    name: "What my body does for me",
    time: "15 min",
    freq: "3 times in one week",
    mode: "Alone · pen and paper",
    stage: "Make peace with your body",
    desc: "Three short writing sessions about what your body lets you do and feel: move, rest, taste, hold someone, feel warmth. The aim isn’t to love how you look. It’s to give your body more roles than “something to be judged”, so appearance stops being the only lens you see it through. All you need is pen and paper.",
    when: "Your body feels like something to be judged rather than something you live in.",
    steps: [
      "Write for 5 minutes about what your body lets you do: senses, movement, rest, closeness.",
      "Choose one function linked to pleasure (warmth, breath, being held, laughing) and write why it matters to you.",
      "Write a short note thanking your body for one thing. Leave looks out of it.",
      "Keep the note and reread it before an intimate moment.",
    ],
    expect:
      "The first session can feel odd or forced. Write anyway: there are no right answers. The second and third usually come more easily.",
    why: "It widens how you relate to your body, so appearance stops being the only lens.",
    signs: [
      "You can name a few things your body does for you without thinking hard.",
      "On some days, how your body feels counts as much as how it looks.",
      "Rereading your note before closeness feels steadying, not silly.",
    ],
    basis: {
      name: "Body functionality writing (Expand Your Horizon)",
      study:
        "In 81 women with negative body image, three 15-minute sessions raised body appreciation and lowered self-objectification. A trial with 261 women found effects lasting a month.",
      src: "Alleva et al. (2015)",
    },
  },
  {
    id: "kind",
    name: "Kindness for body worry",
    time: "10 min",
    freq: "Most days for 3 weeks",
    mode: "Alone",
    stage: "Make peace with your body",
    desc: "A short self-compassion exercise for moments of body worry: name the feeling, remember you’re not the only one, and offer yourself the warmth you’d give a friend. Self-criticism tenses you up, and kindness helps you settle. It may feel awkward or even fake at first. That’s normal, and it gets easier with practice.",
    when: "A wave of body worry hits, before or after intimacy.",
    steps: [
      "Recall a mild moment of body worry, not the worst one.",
      "Name it: “This is a moment of struggle.”",
      "Remind yourself: “Lots of people feel this. I’m not alone in it.”",
      "Place a hand somewhere comforting and say what you would say to a friend: “May I be kind to myself right now.”",
      "Notice any shift, however small.",
    ],
    expect:
      "Kind words to yourself may feel fake at first. You don’t need to believe them yet. The research measured change after three weeks, not after one session.",
    why: "Self-criticism works like stress and presses the brakes. Kindness lowers that threat response.",
    signs: [
      "The inner voice in a moment of body worry gets a little softer.",
      "You recover faster after a wave of worry.",
      "The kind words feel a bit less fake than they did at the start.",
    ],
    basis: {
      name: "Self-compassion meditation",
      study:
        "Three weeks of daily meditation reduced body shame and dissatisfaction and raised body appreciation in a randomised trial with 228 women.",
      src: "Albertson, Neff & Dill-Shackleford (2015)",
    },
  },
  {
    id: "cond",
    name: "Your conditions",
    time: "10 min",
    freq: "Once, then revisit monthly",
    mode: "Alone · optional to share",
    stage: "Make intimacy yours",
    desc: "A short reflection to map what helps your body relax into sex (light, pace, privacy, mood) and what hits the brakes. Body worry is often louder in some settings than in others, so small changes can make a real difference. Do it once, then come back to it every month or so as you learn more about yourself.",
    when: "You want to set things up so your body can relax.",
    steps: [
      "List the settings where your body relaxes: light, temperature, time of day, privacy, music, pace.",
      "List what hits the brakes: rushing, being looked at closely, interruptions, pressure.",
      "Pick one accelerator to add and one brake to remove next time.",
      "Optional: share one line with a partner, starting with “I relax more when…”.",
    ],
    expect:
      "Most people find at least one brake that’s easy to remove, like the lighting, the timing or rushing. Changing the setting makes every other practice easier.",
    why: "Arousal works like an accelerator and brakes. Removing a brake often helps more than adding anything new.",
    signs: [
      "You can name one thing that helps you relax and one that hits the brakes.",
      "You’ve changed one small thing, like light, pace or timing, and noticed a difference.",
      "Saying what you need feels a little easier.",
    ],
    basis: {
      name: "The dual control model of sexual response",
      study:
        "Arousal is a balance between excitation and inhibition. In our survey, 56.74% of women say private, calm and safe settings turn them on.",
      src: "Bancroft & Janssen; LoveIQ survey",
    },
  },
  {
    id: "touch",
    name: "Mindful self-touch, no goal",
    time: "15–20 min",
    freq: "2–3 times a week",
    mode: "Alone",
    stage: "Make intimacy yours",
    desc: "Unhurried touch on your own, with your attention on sensation and no goal, not even orgasm. With no one watching and nothing to perform, it’s the easiest place to practise feeling instead of watching yourself. Start with your arms, neck and belly, and include genital touch only if and when you want to.",
    when: "You want to rediscover what feels good without anyone watching.",
    steps: [
      "Choose a private, warm, unhurried time. Lock the door, phone away.",
      "Start with non-genital touch: arms, neck, belly. Vary pressure and speed.",
      "Rate sensation, not appearance: what feels good, neutral, too much?",
      "If you include genital touch, keep it exploratory. Orgasm is not the goal.",
      "When the watcher shows up, label it and return to your fingertips.",
    ],
    expect:
      "It may feel self-conscious or silly at first, and the watcher can show up even when you’re alone. That’s exactly the moment to practise coming back to your fingertips.",
    why: "No audience and no performance, so you can practise feeling instead of watching where it matters most.",
    signs: [
      "You can stay with touch for longer before the watcher shows up.",
      "You notice what you like, not just how you look.",
      "It feels more like curiosity and less like a test.",
    ],
    basis: {
      name: "Mindfulness-based sex therapy",
      study:
        "Mindful self-touch is part of the mindfulness programmes tested in trials. A meta-analysis of 11 studies found mostly moderate improvements in sexual function.",
      src: "Stephenson & Kerth (2017)",
    },
  },
  {
    id: "slow",
    name: "Slow touch with a partner",
    time: "20–30 min",
    freq: "2 times a week for 3–4 weeks",
    mode: "With a partner · optional",
    stage: "Make intimacy yours",
    desc: "Structured, turn-taking touch with a partner, with intercourse and orgasm off the table. Removing the goal takes away the pressure to perform, so you can both focus on what touch actually feels like. It’s based on sensate focus, a method sex therapists have used since the 1970s. Optional, and only when you both want to.",
    when: "You have a partner and want sex to feel less like a performance.",
    steps: [
      "Agree beforehand: no intercourse or orgasm in this session. That’s the point.",
      "Take turns: one touches, one receives, about 10 minutes each. Start clothed or with non-genital touch.",
      "The toucher touches for their own curiosity: texture, temperature. The receiver only notices sensation.",
      "The receiver can move the toucher’s hand away from anything uncomfortable. In later sessions, try asking for “slower” or “lighter”.",
      "Afterwards, each of you names one sensation you noticed. Not how anyone looked.",
    ],
    expect:
      "The first sessions can feel awkward, even a bit boring. That’s part of it: without a goal, attention has room to settle. Talk briefly afterwards. It gets easier each time.",
    why: "Taking performance off the table leaves attention free to rest on what touch feels like.",
    signs: [
      "You can stay with sensation for most of your turn.",
      "There’s less pressure, and more curiosity, between you.",
      "Talking about what feels good gets easier, during and after.",
    ],
    basis: {
      name: "Sensate focus",
      study:
        "One of the most-studied sex therapy techniques. In a 12-session programme built around it, 74% of women with low desire no longer met diagnostic criteria afterwards.",
      src: "Trudel et al. (2001), reviewed by Seal & Meston (2018)",
    },
  },
];

/** The three stages: their theme and their practices (indexes into PRACTICES). */
export const STAGES: Array<{ theme: string; items: number[] }> = [
  {
    theme: "Get out of your head",
    items: [0, 1],
  },
  {
    theme: "Make peace with your body",
    items: [2, 3],
  },
  {
    theme: "Make intimacy yours",
    items: [4, 5, 6],
  },
];

export const WEEKS: string[] = [
  "Week 1",
  "Week 2",
  "Week 3",
  "Week 4",
  "Week 5",
  "Week 6",
  "Week 7",
  "Week 8+",
];

export const WHY_TABS: string[] = [
  "Where it comes from",
  "What it costs you",
  "Why it keeps going",
  "Beliefs to unlearn",
];

export const SHIFTS: Shift[] = [
  {
    shadow: "“I need a different body to enjoy sex.”",
    shift: "“Feeling at ease matters more than how I look.”",
    text: "People who describe extraordinary sex feel at home in their skin, and that ease has nothing to do with conventional attractiveness.",
    src: "Kleinplatz & Ménard, Magnificent Sex",
  },
  {
    shadow: "“They’re judging my body.”",
    shift: "“They’re mostly focused on whether I’m enjoying it.”",
    text: "Almost 2 in 3 people say they focus more on their partner’s pleasure than their own. The judgement you imagine often isn’t the one that’s happening.",
    src: "LoveIQ, State of Desire 2026",
  },
  {
    shadow: "“I have to love my body first.”",
    shift: "“I can enjoy my body without loving how it looks.”",
    text: "Neutral is enough. Noticing what your body feels and does is what quiets the watcher.",
    src: "Body functionality and mindfulness research",
  },
  {
    shadow: "“Confident people were always like this.”",
    shift: "“Confidence is something I can build.”",
    text: "Among people with extraordinary sex lives, “no one told us that they had always felt good about themselves right from the start.”",
    src: "Kleinplatz & Ménard, Magnificent Sex, p. 72",
  },
];

export const MORE_BELIEFS: string[] = [
  "“If they really saw me, they’d lose interest.”",
  "“They only say I look good to be nice.”",
  "“It’s safer to keep the lights off.”",
  "“Sex can wait until I feel better about how I look.”",
  "“My body has changed, so I’m less desirable now.”",
];

/** Mira's scripted preview: its first words, first chips and every reply. */
export const CHAT_START =
  "Hi, I’m Mira. No lectures and no “just love yourself”. Pick what fits, or type in your own words.";
export const CHAT_START_CHIPS: string[] = ["watch", "lights", "compl", "quick", "dare", "science"];
export const CHAT: Record<string, ChatNode> = {
  watch: {
    u: "I keep watching myself during sex",
    b: "That has a name: spectatoring. It’s one of the most common patterns there is, and it isn’t vanity. It’s a trained habit of attention, which means it can be retrained.\n\nWant a 30-second trick for the moment, or the practice that trains it over time?",
    next: ["trick", "train"],
  },
  trick: {
    u: "Give me the 30-second trick",
    b: "Next time it happens:\n1. Notice: “there it is.”\n2. Pick one sensation: warm skin, your breath, the weight of a hand.\n3. Stay with it for three breaths.\n\nYou’re not fighting the thought. You’re moving the spotlight.",
    next: ["line", "dare", "science"],
  },
  train: {
    u: "How do I train it over time?",
    b: "Your gym for this is the body scan: 10 minutes, daily for two weeks. It trains the switch from judging your body to sensing it. You’ll find it as practice 2 below.",
    next: ["trick", "dare"],
  },
  lights: {
    u: "I only feel okay with the lights off",
    b: "Totally allowed. Dim light can be a real accelerator, not just a hiding place. The question is whether you choose it, or it chooses you.\n\nTry a “light dial”: one notch brighter than usual, once. Then notice what you feel, not how you look.",
    next: ["dare", "cond"],
  },
  compl: {
    u: "They say I’m beautiful but I don’t believe it",
    b: "Very common. A compliment about looks lands on the same part of you that’s busy judging.\n\nTry asking for sensation feedback instead: “Tell me what you like touching.” It’s easier to believe a hand than an adjective.",
    next: ["line", "science"],
  },
  quick: {
    u: "Give me a 2-minute exercise",
    b: "Two-minute reset: a hand on your chest or belly. Breathe in for 4, out for 6, five times. On each out-breath, name one thing you feel: warm, heavy, tingly, nothing. “Nothing” counts.\n\nDone. That was attention training.",
    next: ["dare", "train"],
  },
  dare: {
    u: "Dare me to something small",
    b: "Today’s dare: in the shower, wash slowly for one minute and notice only temperature and pressure. If a looks-thought shows up, wave at it and go back to the water.\n\nReport back tomorrow?",
    next: ["dare2", "science"],
  },
  dare2: {
    u: "Another dare",
    b: "Next dare: write down three things your body did today that have nothing to do with how it looks. Bonus point if one of them felt good.",
    next: ["quick", "line"],
  },
  science: {
    u: "What does the science say?",
    b: "Short version: worrying about your body during sex goes with lower desire, arousal and satisfaction, and the link runs through attention. When women focused on bodily sensation, arousal rose in all 9 lab studies reviewed.\n\nThe fix is the spotlight, not the body.",
    next: ["trick", "watch"],
  },
  line: {
    u: "What could I say to a partner?",
    b: "Two lines that work:\n“Can we slow down? I want to feel this.”\n“Tell me what you like touching right now.”\n\nBoth pull you, and them, into sensation.",
    next: ["dare", "quick"],
  },
  cond: {
    u: "Help me set the mood for me",
    b: "Quick conditions list: what relaxes you (light, warmth, privacy, time) and what hits the brakes (rushing, being stared at, pressure). Add one accelerator, remove one brake. Practice 5 walks you through it.",
    next: ["line", "dare"],
  },
  safety: {
    u: "",
    b: "Thank you for telling me. If sex hurts, if closeness feels unsafe because of something in the past, or if body worries weigh on you far beyond sex, you deserve more than a guide. A doctor or licensed sex therapist can help, and the section “When a guide isn’t enough” has a first step.\n\nYou can skip any exercise here, any time.",
    next: ["quick"],
  },
  fallback: {
    u: "",
    b: "I hear you. One small thing that helps almost everyone: name one sensation right now, your feet on the floor or the air on your skin.\n\nWant a dare, a 2-minute exercise or the science?",
    next: ["dare", "quick", "science"],
  },
};

export const LIBRARY: Record<"books" | "listen" | "watch" | "people", LibraryItem[]> = {
  books: [
    {
      title: "Come As You Are",
      by: "Emily Nagoski · 2015, revised 2021",
      tag: "Start here",
      why: "Accelerators and brakes in plain language, and why self-criticism is one of the strongest brakes.",
      best: "Understanding why your body reacts the way it does",
      meta: "Book · about 10 hours",
      cover: "/images/guides/body-confidence/book-01.jpg",
    },
    {
      title: "Better Sex Through Mindfulness",
      by: "Lori A. Brotto · Greystone, 2018",
      tag: "Start here",
      why: "The tested mindfulness exercises behind much of this guide, written for you to do at home.",
      best: "A step-by-step programme you can follow",
      meta: "Book · with exercises",
      cover: "/images/guides/body-confidence/book-02.jpg",
    },
    {
      title: "Magnificent Sex",
      by: "Peggy J. Kleinplatz & A. Dana Ménard · Routledge, 2020",
      tag: "Perspective",
      why: "What people with extraordinary sex lives have in common. Spoiler: comfort, not beauty.",
      best: "Seeing what great sex is really made of",
      meta: "Book · research-based",
      cover: "/images/guides/body-confidence/book-03.jpg",
    },
    {
      title: "More Than a Body",
      by: "Lindsay & Lexie Kite · 2020",
      tag: "Body image",
      why: "Two body image researchers on building resilience against appearance pressure, so your body is something you live in, not something you display.",
      best: "Loosening the habit of watching yourself",
      meta: "Book · with reflections",
      cover: "/images/guides/body-confidence/book-04.jpg",
    },
    {
      title: "The Mindful Self-Compassion Workbook",
      by: "Kristin Neff & Christopher Germer · Guilford, 2018",
      tag: "Practice",
      why: "The step-by-step version of the self-compassion programme behind practice 4.",
      best: "Practising kindness instead of self-criticism",
      meta: "Workbook · 8 chapters",
      cover: "/images/guides/body-confidence/book-05.webp",
    },
    {
      title: "Self-Compassion",
      by: "Kristin Neff",
      tag: "Practice",
      why: "The research and practice of treating yourself like a friend, including when you look in the mirror.",
      best: "Understanding why kindness works better than criticism",
      meta: "Book",
      cover: "/images/guides/body-confidence/book-06.jpg",
    },
    {
      title: "The Body Image Workbook",
      by: "Thomas F. Cash · 2nd edition, 2008",
      tag: "Practice",
      why: "The classic CBT programme for body image, by one of the founders of the field.",
      best: "A structured, therapy-style programme on your own",
      meta: "Workbook · 8 steps",
      cover: "/images/guides/body-confidence/book-07.jpg",
    },
    {
      title: "Sensate Focus in Sex Therapy: The Illustrated Manual",
      by: "Linda Weiner & Constance Avery-Clark · Routledge, 2017",
      tag: "Couples",
      why: "The step-by-step method behind practice 7, for couples who want the full programme.",
      best: "Couples who want to go further with slow touch",
      meta: "Manual · illustrated",
      cover: "/images/guides/body-confidence/book-08.jpg",
    },
    {
      title: "Becoming Orgasmic",
      by: "Julia R. Heiman & Joseph LoPiccolo",
      tag: "Practice",
      why: "A tested self-help programme for exploring your own pleasure, step by step.",
      best: "Building on practice 6 on your own",
      meta: "Book · self-help programme",
      cover: "/images/guides/body-confidence/book-09.jpg",
    },
    {
      title: "The Body Is Not an Apology",
      by: "Sonya Renee Taylor · 2nd edition, 2021",
      tag: "Perspective",
      why: "A bold, widely read case for radical self-love, and for questioning where body shame comes from.",
      best: "Readers who want a powerful, personal voice",
      meta: "Book · activist",
      cover: "/images/guides/body-confidence/book-10.jpg",
    },
  ],
  listen: [
    {
      title: "Where Should We Begin?",
      by: "Esther Perel",
      tag: "Couples",
      why: "Real couples in real therapy sessions. Hearing others name what you feel makes it feel smaller, and less lonely.",
      best: "Desire, intimacy and couples",
      meta: "Podcast",
      url: "https://www.estherperel.com",
      urlLabel: "estherperel.com",
    },
    {
      title: "Sex With Emily",
      by: "Emily Morse",
      tag: "Practical",
      why: "One of the most popular sex podcasts: frank, warm episodes on confidence, communication and pleasure.",
      best: "Everyday, practical tips",
      meta: "Podcast",
      url: "https://www.sexwithemily.com",
      urlLabel: "sexwithemily.com",
    },
    {
      title: "Brave Love, Great Sex (formerly Foreplay Radio)",
      by: "Laurie Watson, sex therapist",
      tag: "Couples",
      why: "A sex therapist talks through couples’ sexual struggles, including pressure and self-consciousness.",
      best: "Couples who want a therapist’s view",
      meta: "Podcast",
      url: "https://podcasts.apple.com/podcast/id1083324677",
      urlLabel: "Apple Podcasts",
    },
    {
      title: "Maintenance Phase",
      by: "Aubrey Gordon & Michael Hobbes",
      tag: "Body image",
      why: "Takes apart the diet and wellness myths that feed body shame, with research and humour.",
      best: "Questioning the messages behind the watcher",
      meta: "Podcast",
      url: "https://maintenancephase.buzzsprout.com",
      urlLabel: "maintenancephase.buzzsprout.com",
    },
    {
      title: "Food Psych",
      by: "Christy Harrison",
      tag: "Body image",
      why: "Long-running conversations on diet culture, body image and making peace with your body.",
      best: "Body image beyond the bedroom",
      meta: "Podcast",
      url: "https://apple.co/3Mh0qyg",
      urlLabel: "Apple Podcasts",
    },
  ],
  watch: [
    {
      title: "The truth about unwanted arousal",
      by: "Emily Nagoski · TED",
      tag: "Start here",
      why: "A short, eye-opening talk on how arousal really works, from the author of Come As You Are.",
      best: "Understanding arousal in 15 minutes",
      meta: "Talk · about 15 min",
      url: "https://www.ted.com/talks/emily_nagoski_the_truth_about_unwanted_arousal",
      urlLabel: "ted.com",
    },
    {
      title: "The space between self-esteem and self-compassion",
      by: "Kristin Neff · TEDx",
      tag: "Practice",
      why: "Why chasing self-esteem keeps you comparing, and what self-compassion does instead.",
      best: "Understanding the idea behind practice 4",
      meta: "Talk · about 20 min",
      url: "https://www.youtube.com/watch?v=IvtZBUSplr4",
      urlLabel: "YouTube",
    },
    {
      title: "Sexplanations",
      by: "Dr. Lindsey Doe · YouTube",
      tag: "Science",
      why: "A sexologist’s short, evidence-based videos on bodies, pleasure and sex.",
      best: "Quick, trustworthy answers",
      meta: "Video channel",
      url: "https://www.youtube.com/channel/UCkxMlA7rt-mnIc1AjbyAsPw",
      urlLabel: "YouTube",
    },
    {
      title: "Hannah Witton",
      by: "YouTube",
      tag: "Perspective",
      why: "Frank, warm videos on bodies, sex and disability, from a UK creator with a large following.",
      best: "Feeling less alone",
      meta: "Video channel",
      url: "https://www.hannahwitton.com",
      urlLabel: "hannahwitton.com",
    },
  ],
  people: [
    {
      title: "Dr. Lori Brotto",
      by: "Psychologist · University of British Columbia",
      tag: "Science",
      why: "Developed and tested mindfulness-based sex therapy for women.",
      best: "Mindfulness and desire",
      meta: "Researcher",
      url: "https://brottolab.med.ubc.ca",
      urlLabel: "brottolab.med.ubc.ca",
    },
    {
      title: "Dr. Emily Nagoski",
      by: "Sex educator & author",
      tag: "Science",
      why: "Brought the accelerator and brakes model to a wide audience.",
      best: "Understanding arousal",
      meta: "Educator",
      url: "https://www.emilynagoski.com",
      urlLabel: "emilynagoski.com",
    },
    {
      title: "Dr. Kristin Neff",
      by: "Psychologist · University of Texas at Austin",
      tag: "Practice",
      why: "Pioneer of self-compassion research and co-founder of the Mindful Self-Compassion programme.",
      best: "Self-compassion",
      meta: "Researcher",
      url: "https://self-compassion.org",
      urlLabel: "self-compassion.org",
    },
    {
      title: "Dr. Peggy J. Kleinplatz",
      by: "Sex therapist · University of Ottawa",
      tag: "Perspective",
      why: "Leads research on what makes sex extraordinary.",
      best: "Optimal sexual experience",
      meta: "Researcher",
      url: "https://www.uottawa.ca/faculte-education/peggy-kleinplatz",
      urlLabel: "uottawa.ca",
    },
    {
      title: "Dr. Jessica Alleva",
      by: "Body image researcher · Maastricht University",
      tag: "Body image",
      why: "Developed Expand Your Horizon, the body functionality programme behind practice 3.",
      best: "Body functionality",
      meta: "Researcher",
      url: "https://www.everybodyconsulting.com/everybody-team/jessica-alleva",
      urlLabel: "everybodyconsulting.com",
    },
    {
      title: "Dr. Tracy Tylka",
      by: "Psychologist · Ohio State University",
      tag: "Body image",
      why: "Leading researcher on positive body image and body appreciation.",
      best: "Positive body image",
      meta: "Researcher",
      url: "https://psychology.osu.edu/people/tylka.2",
      urlLabel: "psychology.osu.edu",
    },
    {
      title: "Lindsay & Lexie Kite",
      by: "Beauty Redefined",
      tag: "Body image",
      why: "Body image researchers turned public educators, with a large following.",
      best: "Everyday body image resilience",
      meta: "Educators",
      url: "https://beautyredefined.org",
      urlLabel: "beautyredefined.org",
    },
    {
      title: "Esther Perel",
      by: "Psychotherapist & author",
      tag: "Couples",
      why: "The best-known voice on desire in long-term relationships.",
      best: "Desire and couples",
      meta: "Therapist",
      url: "https://www.estherperel.com",
      urlLabel: "estherperel.com",
    },
  ],
};

/** The top three (indexes into LIBRARY.books) and their labels; "More recommendations" starts after them. */
export const TOP3: Array<{ i: number; label: string }> = [
  {
    i: 0,
    label: "Start here",
  },
  {
    i: 1,
    label: "Step by step",
  },
  {
    i: 2,
    label: "Perspective",
  },
];

export const LIBRARY_TABS: Array<{
  id: "books" | "listen" | "watch" | "people" | "research";
  label: string;
}> = [
  {
    id: "books",
    label: "Books",
  },
  {
    id: "listen",
    label: "Podcasts",
  },
  {
    id: "watch",
    label: "Talks & video",
  },
  {
    id: "people",
    label: "People to follow",
  },
  {
    id: "research",
    label: "Research",
  },
];

export const PAPERS: Paper[] = [
  {
    authors: "Seal & Meston (2018)",
    journal: "Sexual Medicine Reviews",
    title: "The impact of body awareness on women’s sexual health: a comprehensive review",
    found:
      "Focusing on bodily sensation raised women’s arousal in all 9 lab studies reviewed. The best single summary on attention and arousal.",
  },
  {
    authors: "Woertman & van den Brink (2012)",
    journal: "Journal of Sex Research",
    title: "Body image and female sexual functioning and behavior: a review",
    found:
      "Self-consciousness during sex and negative appearance thoughts are the key factors linking body image to sexual functioning.",
  },
  {
    authors: "Pujols, Meston & Seal (2010)",
    journal: "Journal of Sexual Medicine",
    title: "The association between sexual satisfaction and body image in women",
    found:
      "Fewer appearance thoughts during sex predicted higher satisfaction in 154 women, even after accounting for sexual function.",
  },
  {
    authors: "Meana & Nunnink (2006)",
    journal: "Journal of Sex Research",
    title: "Gender differences in the content of cognitive distraction during sex",
    found:
      "Women reported more appearance-based distraction than men; performance distraction was similar.",
  },
  {
    authors: "Wiederman (2000)",
    journal: "Journal of Sex Research",
    title: "Women’s body image self-consciousness during physical intimacy with a partner",
    found: "Defined and measured the core construct this guide works on.",
  },
  {
    authors: "Brotto & Basson (2014)",
    journal: "Behaviour Research and Therapy",
    title: "Group mindfulness-based therapy significantly improves sexual desire in women",
    found: "Four group sessions improved desire, arousal and satisfaction; gains held at 6 months.",
  },
  {
    authors: "Albertson, Neff & Dill-Shackleford (2015)",
    journal: "Mindfulness",
    title:
      "Self-compassion and body dissatisfaction in women: a randomized controlled trial of a brief meditation intervention",
    found: "Three weeks of meditation reduced body shame and raised body appreciation.",
  },
  {
    authors: "Alleva et al. (2015)",
    journal: "Body Image",
    title:
      "Expand Your Horizon: a programme that improves body image and reduces self-objectification by training women to focus on body functionality",
    found:
      "Writing about what the body does improved body appreciation and lowered self-objectification.",
  },
  {
    authors: "Fredrickson & Roberts (1997)",
    journal: "Psychology of Women Quarterly",
    title: "Objectification theory",
    found: "Why so many women learn to watch their own bodies from the outside.",
  },
  {
    authors: "Tylka & Wood-Barcalow (2015)",
    journal: "Body Image",
    title: "What is and what is not positive body image?",
    found:
      "The field’s definition of body appreciation: respect for the body regardless of ideals.",
  },
];

/** The sections the header's contents menu lists, in the board's three groups. */
export const NAV_SECTIONS: Array<[string, string]> = [
  ["for-you", "Is this you?"],
  ["why", "Why it happens"],
  ["practices", "The 7 practices"],
  ["library", "Books & more"],
  ["experts", "Find a specialist"],
];

export const SPECIALIST_EXAMPLES: SpecialistExample[] = [
  {
    id: "gesing",
    name: "Christina Gesing",
    ini: "CG",
    city: "Berlin, Germany",
    title: "Sex therapist, MSc (Groningen), registered with Psychotherapeutenkammer Berlin",
    focus: "Body image, shame and self-esteem; English & German",
  },
  {
    id: "banjac",
    name: "Kostana Banjac",
    ini: "KB",
    city: "London, UK",
    title: "COSRT-accredited sex therapist; ESSM & ISSM member",
    focus: "Sex therapy including “gender and body image issues”",
  },
  {
    id: "herman",
    name: "Dr. Emma Herman",
    ini: "EH",
    city: "USA",
    title: "LCSW, AASECT-certified sex therapist, PhD in clinical sexology",
    focus:
      "Doctoral research on sexual self-esteem and body image in women; works with low sexual self-esteem and self-objectification",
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
      ["watched", "Feeling watched or self-conscious during sex"],
      ["shame", "Shame or worry about my body"],
      ["changes", "Body changes after birth, illness or age"],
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
