import * as FIRST from "./body-confidence";
import type { Rich } from "./body-confidence";
import { PAPERS } from "./novelty-play-lists";

/**
 * The novelty and play guide's copy, from Mark's boards "NP-Guide-desktop" (1280) and
 * "NP-Guide-mobile" (390), canvas "Novelty and Play guide", 28 Dec 2026. It comes without Mira
 * (Mark, 28 Dec: "Lets hold off on Mira for now"), so nothing here names her.
 *
 * Where it differs from the board:
 * - Our own figures are the State of Desire report's of 21 Oct 2026 (2,369 people), newer than the
 *   board's.
 * - A line about a study says what that study found (checked 29 Dec 2026 against the papers'
 *   abstracts), and an exercise nobody has tested says so.
 * - The small labels are in sentence case (Mark, 14 Dec 2026).
 * - Each paper links to its page at doi.org, as the canvas's checklist asks (each address checked
 *   on Crossref, 30 Dec 2026).
 * - The theory's "The research" box has no button that opens it on the board, so its studies are
 *   named in the sources at the page's foot.
 *
 * Labels both guides share (buttons, the specialists' form, the rating) are the first guide's.
 */

export const GUIDE_META = {
  title: "Novelty and Play guide | LoveIQ",
  description:
    "How to bring back anticipation, curiosity and play when sex has become routine: why excitement fades, and six step-by-step practices for it.",
};

export const CREDIBILITY = {
  label: "Why you can trust this guide",
  quote:
    "This guide turns the strongest research on novelty, play and desire into steps people can actually follow.",
  name: "Dr. Dijana Galijašević",
  role: "Business Ethics & Social Science · HHL & ESADE",
  portrait: "/images/guides/body-confidence/dijana-galijasevic.webp",
  portraitAlt: "Portrait of Dr. Dijana Galijašević",
  points: [
    [{ b: "15+ research papers" }, { ink: ", peer-reviewed " }, "studies and reviews"],
    [{ b: "Clinical models " }, { ink: "and" }, " methods therapists use, turned into practices"],
    [{ b: "Foundational books" }, " experts return to, and their key insights"],
  ] as Rich[],
};

export const HEADER = { ...FIRST.HEADER, here: "You’re here" };

export const HERO = {
  title: ["Your guide to ", { g: "more novelty and play" }, " in sex"] as Rich,
  lead: "A science-backed way to bring back anticipation, curiosity and play.",
  ctaPractice: "Start with a 5-minute practice",
  kicker: "You’re not alone",
  figureLabel: "8 of 20 people highlighted: 4 in 10 men",
  /** People lit in each of the figure's rows of 10: 40%, men's share. */
  figureLit: [4, 4],
  stat: "4 in 10 ",
  statTail: "men",
  text: [
    "who took the LoveIQ test want more excitement, freshness or playfulness. ",
    "br",
    "It’s their most-wanted change. For women, it’s 1 in 3.",
  ] as Rich,
  source:
    "Source: LoveIQ live survey, question 16001 (40% of 881 men, 33% of 1,249 women), 2,312 respondents, to 21 Oct 2026.",
};

export const INTRO = {
  label: "About this guide",
  paragraphs: [
    [
      "Welcome, and thank you for your trust. More excitement is one of the changes people most often tell us they want in their sex life.",
    ],
    [
      "This guide helps you get there. It shows you ",
      { b: "why excitement fades" },
      ", even when the love and the attraction are still there. It gives you ",
      { b: "six practices, grounded in research and sex therapy," },
      " to bring it back step by step, and points you to ",
      { b: "the best resources out there" },
      " if you want to go further.",
    ],
    [
      { b: "What you’ll get:" },
      " more anticipation, more curiosity and more play, without turning intimacy into another thing to get right. No gimmicks, no pressure to be “more adventurous”. Just small changes that can make a difference, at your own pace.",
    ],
  ] as Rich[],
  steps: [
    {
      meta: "10 min read",
      title: "Understand",
      text: "Understand why sex can start to feel routine, even when the attraction is still there.",
    },
    {
      meta: "From 5 min",
      title: "Practice",
      text: "Try six practices in three stages, alone or with a partner.",
    },
    {
      meta: "Any time",
      title: "Go further",
      text: "Our top books, podcasts and talks, and how to find a qualified therapist.",
    },
  ],
};

export const FOR_YOU = {
  ...FIRST.FOR_YOU,
  title: "About sex that has started to feel routine",
  cards: [
    {
      icon: "heart",
      title: "How it feels",
      text: [
        "You still love the person beside you, and you may enjoy sex when it happens. But you rarely look forward to it, and you miss the feeling of being pulled toward it.",
      ] as Rich,
    },
    {
      icon: "clock",
      title: "When it shows up",
      text: [
        "Once routines settle in: the same time, the same setting, the same first move and ending. Busy weeks, tiredness and practical roles make it more likely.",
      ] as Rich,
    },
    {
      icon: "people",
      title: "Who it affects",
      text: [
        "Adults of any age, mostly in partnerships. ",
        "br",
        "It’s men’s most-wanted change (40%) and the top pick of people in exclusive relationships (39%).",
      ] as Rich,
    },
  ] as const,
};

/** The five theory parts; ui/NoveltyTheory.tsx draws them. */
export const THEORY = {
  title: "The Theory",
  lead: "Often love isn’t the problem. Predictability is.",
  paragraphs: [
    [
      "You can love someone, enjoy their company and feel completely at home with them, and still notice that sex has become strangely predictable. Often nothing is wrong. There’s no big argument and no obvious loss of attraction. The excitement just seems to take more effort than it once did.",
    ],
    ["So what’s really happening beneath the routine? Let’s have a look."],
  ] as Rich[],
  navLabel: "What’s happening, in five parts",
  back: FIRST.THEORY.back,
  next: FIRST.THEORY.next,
  toPractices: FIRST.THEORY.toPractices,
  prevPart: FIRST.THEORY.prevPart,
  nextPart: FIRST.THEORY.nextPart,
  part: FIRST.THEORY.part,
  slide: "Part {n} of 5",
  one: {
    title: ["Your brain gets used to ", { g: "what it can predict" }] as Rich,
    paragraphs: [
      [
        "At the beginning, attention comes on its own. You don’t quite know how a kiss will unfold, what the other person will say, or when you’ll see them next. Small moments carry possibility.",
      ],
      [
        "Later, the familiar becomes easy to predict. In everyday life that’s useful: it saves your attention for new things. But what makes your morning commute efficient can make sex feel less absorbing. Researchers call this ",
        { i: "habituation" },
        ".",
      ],
      [
        "It doesn’t have to mean your partner has become less attractive, or that you need constant thrills. ",
        { b: "Often it’s the sequence that has become familiar," },
        " not the person. Sex can still be pleasant. It can just stop feeling exciting.",
      ],
    ] as Rich[],
    listTitle: "The usual sequence",
    list: [
      { icon: "clock", label: "The same moment, often late at night" },
      { icon: "eye", label: "The same signals: the same look, the same first move" },
      { icon: "list", label: "The same order of things" },
      { icon: "flag", label: "The same expected ending" },
    ] as const,
    stat: "77%",
    statText: "of people in our data want more variety in sex.",
    statSource: "LoveIQ, State of Desire 2026 (2,369 people)",
  },
  two: {
    title: ["Love and desire ask for ", { g: "slightly different things" }] as Rich,
    paragraphs: [
      [
        "Here’s the paradox. Love wants reassurance, closeness and the comfort of being known. Desire feeds on surprise, imagination and the sense that the other person isn’t completely predictable.",
      ],
      [
        "So the closer and more settled you become, the more predictable things get. Two lives merge into one routine, and it’s easy to start seeing your partner as a teammate or a household manager, and forget the person with their own inner world. ",
        {
          b: "When closeness turns into sameness, it can quietly take some of the chemistry out of desire.",
        },
      ],
      [
        "That doesn’t mean the answer is to become cold or distant. ",
        { b: "Feeling understood and valued by your partner actually increases desire." },
        " What helps is keeping that safety and understanding, while still leaving room for something new: new sides of each other, new experiences, things you haven’t discovered yet.",
      ],
    ] as Rich[],
    love: {
      title: "Love wants",
      items: ["Reassurance", "Closeness", "The comfort of being known"],
    },
    desire: {
      title: "Desire wants",
      items: ["Surprise", "Imagination", "Someone not entirely predictable"],
    },
    note: [
      "Think of watching someone you know well light up while explaining a passion, or talking confidently with new people. Attraction can return, not because they changed, but because ",
      { b: "your view of them did" },
      ".",
    ] as Rich,
  },
  three: {
    title: ["More sex doesn’t automatically mean ", { g: "more excitement" }] as Rich,
    paragraphs: [
      [
        "When the spark feels quieter, it’s tempting to aim for more: more often, more effort. But ",
        { b: "frequency and excitement are different things." },
        " A frequent encounter can feel repetitive, while an infrequent one can feel meaningful and charged.",
      ],
      [
        "We see five ingredients of excitement. They’re related, but ",
        { b: "one can’t replace another." },
        " New positions can’t make someone feel wanted if they feel ignored. A romantic evening may not help if the mind is overloaded. And someone who needs play and freedom may feel less interested when every encounter comes with an expectation to deliver.",
      ],
      [
        "So the useful question isn’t “How do we do more?” but ",
        { b: "“Which ingredient is missing for us?”" },
      ],
    ] as Rich[],
    listTitle: "The ingredients of excitement",
    list: [
      {
        title: "Something to look forward to",
        text: "Anticipation, the build-up before anything happens",
      },
      { title: "Genuine attention", text: "Being present, not on autopilot" },
      { title: "Room for surprise", text: "Not everything known in advance" },
      { title: "Feeling wanted", text: "Desire you can actually see" },
      {
        title: "Freedom from pressure",
        text: "Being able to respond, or not, without having to deliver",
      },
    ],
  },
  four: {
    title: ["Trying to be exciting can ", { g: "take the excitement away" }] as Rich,
    paragraphs: [
      [
        "Some things invite desire: curiosity, pleasure, a welcoming atmosphere. Others hold it back: stress, watching yourself, worrying about disappointing someone, or the feeling that sex has to go perfectly. Both can be there at the same time.",
      ],
      ["So sometimes the spark isn’t missing at all. ", { b: "Too much is holding it back." }],
      [
        "This matters most when novelty itself becomes another task to perform. “We need to spice things up” sounds helpful, but it can quietly be heard as “What we have isn’t enough.” Play works differently: it leaves room for pauses, awkward moments, laughter and changing your mind. There’s nothing to prove.",
      ],
    ] as Rich[],
    said: { label: "What gets said", quote: "“We need to spice things up.”" },
    heard: { label: "What can be heard", quote: "“What we have isn’t enough.”" },
    invites: {
      title: "Invites desire",
      text: "Curiosity · pleasure · a welcoming atmosphere · play",
    },
    holds: {
      title: "Holds it back",
      text: "Stress · watching yourself · fear of disappointing · sex that must go perfectly",
    },
    stat: "42%",
    statText: "of people in our data shut down when there’s pressure during sex.",
    statSource: "LoveIQ, State of Desire 2026",
  },
  five: {
    title: ["Novelty is less about what you do, ", { g: "and more about how" }] as Rich,
    paragraphs: [
      [
        "Novelty is often sold as a shopping list of new things to try. But the most useful change is often in the experience around what you do: who makes the first move, slowing down a familiar sequence, saying a preference you’ve never said, or meeting a familiar person in a new setting.",
      ],
      [
        "Research on ",
        { i: "self-expansion" },
        " shows that doing interesting, slightly challenging things helps people feel that they, and their relationship, are growing rather than repeating. ",
        {
          b: "Couples who do new things together report more sexual desire and more satisfying sex",
        },
        ", and the activity doesn’t have to be sexual. What seems to help is attention, discovery and a little emotional energy.",
      ],
      [
        "It means each of you is a person in your own right, rather than one of you having to supply all the excitement.",
      ],
    ] as Rich[],
    listTitle: "Instead of … try",
    list: [
      { from: "A new position", to: "The other person makes the first move" },
      { from: "A bigger thrill", to: "Slowing down a sequence you know by heart" },
      { from: "Guessing what they’d like", to: "Saying a preference you’ve never said" },
      { from: "The same evening, but fancier", to: "Seeing each other somewhere new" },
    ],
    note: [
      "Small changes in ",
      { b: "how" },
      " can do more than big changes in ",
      { b: "what" },
      ". The practices below are built on this.",
    ] as Rich,
  },
  /** What switches desire on: the State of Desire's shares, in percent. */
  data: {
    label: "In our data",
    title: ["What switches desire on, ", { g: "for women and for men" }] as Rich,
    text: [
      "Being wanted, pursued and a little charged lights women up more. ",
      { b: "Play and something new light men up more." },
      " Most people want both, which is why the practices start with anticipation and feeling wanted, then add discovery and play.",
    ] as Rich,
    source:
      "Share who say this reliably makes them want sex; people could pick several. LoveIQ, State of Desire 2026: 1,278 women, 900 men.",
    listLabel: "What makes women and men want sex",
    women: "Women",
    men: "Men",
    rows: [
      { label: "Feeling wanted, desired or chosen", women: 65, men: 51 },
      { label: "Fun and play", women: 38, men: 49 },
      { label: "Strong charge, tension or edge", women: 33, men: 21 },
      { label: "Trying something new", women: 9, men: 19 },
    ],
  },
  takeaways: {
    title: "What to take away from this",
    items: [
      [
        "It’s often ",
        { b: "the sequence that has become predictable" },
        ", not the person you’re with.",
      ],
      [
        { b: "Closeness isn’t the enemy." },
        " Desire can grow with safety, as long as each of you keeps a little room to be your own person.",
      ],
      [
        { b: "Excitement isn’t more sex or bigger thrills." },
        " It’s a little anticipation, attention or surprise. It’s feeling wanted, without any pressure to deliver.",
      ],
    ] as Rich[],
  },
};

export const PRACTICE_COPY = {
  ...FIRST.PRACTICE_COPY,
  lead: "Six practices you can start today.",
  intro: [
    "Six practices in three stages, over about four weeks. ",
    "br",
    "They work on three things: ",
    { b: "building the wanting" },
    ", ",
    { b: "bringing in something new" },
    " and ",
    { b: "taking the pressure off" },
    ".",
  ] as Rich,
  // Not "backed": four of the six exercises build on research, but weren't tested themselves.
  researchBacked: "Research-informed:",
  slide: "Practice {n} of 6",
};

/** The two small starts under the practices (ui/QuickWins.tsx). */
export const QUICK_WINS = {
  title: "Not ready to start a full practice yet?",
  lead: "Here are two quick wins to get you started.",
  outside: {
    label: "Quick win 1 · Outside the bedroom",
    title: ["Exciting, ", { g: "not just pleasant" }] as Rich,
    text: [
      "Married couples spent 90 minutes a week together for 10 weeks. Those who did things they found ",
      { b: "exciting" },
      " ended up happier with their marriage than those who did pleasant things.",
    ] as Rich,
    pleasant: {
      title: "Pleasant",
      items: ["Your favourite restaurant", "The usual film night", "A walk on your usual route"],
    },
    exciting: {
      title: "Exciting",
      items: [
        "A dish neither of you has cooked",
        "A class where you’re both beginners",
        "A part of town you’ve never explored",
      ],
    },
    stats: [
      { figure: "101", text: "couples in another trial: exciting activities or a waiting list" },
      { figure: "90 min", text: "of exciting activity a week, for 4 weeks" },
      { figure: "4 months", text: "later, excitement and satisfaction were still up" },
    ],
    source:
      "Reissman, Aron & Bergen (1993), Journal of Social and Personal Relationships; the other trial: Coulter & Malouff (2013), Couple and Family Psychology.",
  },
  inside: {
    label: "Quick win 2 · Inside the bedroom",
    title: ["Change ", { g: "one thing" }, " tonight"] as Rich,
    text: "Your brain gets used to a familiar routine, and that’s the part you can change. Keep everything that feels good, and change just one part of how sex usually goes.",
    partsLabel: "Parts of the routine",
    tonight: "Tonight · {part}",
    another: "Show me another",
    count: "{n} ideas · keep it to one",
    partner: "Check with your partner first: a change should feel welcome to both of you.",
  },
};

export const LIBRARY_COPY = {
  ...FIRST.LIBRARY_COPY,
  intro: [
    "There’s a lot of “spice it up” content out there, and much of it is noise. We’ve gone through the books, podcasts, talks and research so you don’t have to. ",
    { b: "Start with our top 3" },
    ", or browse more below.",
  ] as Rich,
  research:
    "The ten studies this guide leans on most. Useful if you want to check our claims, or share them with a therapist.",
};

export const HELP = {
  title: "When a guide isn’t enough",
  text: "A guide can offer ideas, but it can’t respond to everything you may be carrying. If distress extends well beyond sex, if sex is physically uncomfortable, or if closeness feels unsafe because of past experiences, a qualified healthcare or mental-health professional can help. Getting help doesn’t require waiting for a crisis. A GP, gynaecologist or urologist, or a licensed sex or couples therapist is a good first step.",
};

export const SOURCES = {
  title: "Sources",
  text: "LoveIQ data: live survey, question 16001 “Which changes would actually improve your sex life over the next 3 months?”, all time to 21 Oct 2026, staff excluded (2,312 respondents; 1,249 women, 881 men; “More excitement, freshness, or playfulness”: 33% of women, 40% of men, 39% of people in exclusive relationships) · State of Desire 2026 report, Applied Psychometrics, data as of 14 Oct 2026 (2,369 people; 1,278 women, 900 men): want more variety in sex 77%; turned on by tension and being pursued 80%; shut down under pressure 42%; what makes me want sex: feeling wanted 65% vs 51%, fun and play 38% vs 49%, strong charge 33% vs 21%, trying something new 9% vs 19% (women vs men); partner not on the same page 24% of exclusive couples. Research:",
  papers: [
    ...PAPERS,
    {
      authors: "Reissman, Aron & Bergen (1993)",
      journal: "Journal of Social and Personal Relationships",
      doi: "10.1177/026540759301000205",
    },
    {
      authors: "Dawson, Suschinsky & Lalumière (2013)",
      journal: "The Journal of Sexual Medicine",
      doi: "10.1111/jsm.12032",
    },
    {
      authors: "Bouchard et al. (2023)",
      journal: "The Journal of Sexual Medicine",
      doi: "10.1093/jsxmed/qdad067",
    },
    {
      authors: "Bancroft & Janssen (2000)",
      journal: "Neuroscience & Biobehavioral Reviews",
      doi: "10.1016/S0149-7634(00)00024-5",
    },
    {
      authors: "Basson (2000)",
      journal: "Journal of Sex & Marital Therapy",
      doi: "10.1080/009262300278641",
    },
    {
      authors: "Berridge & Robinson (2016)",
      journal: "American Psychologist",
      doi: "10.1037/amp0000059",
    },
    {
      authors: "Vowels (2023)",
      journal: "Sexual and Relationship Therapy",
      doi: "10.1080/14681994.2022.2026316",
    },
  ],
  books:
    "Masters & Johnson (1970), Human Sexual Inadequacy · Perel, Mating in Captivity, and TED · Kleinplatz & Ménard (2020), Magnificent Sex · Nagoski, Come As You Are.",
  note: FIRST.SOURCES.note,
};

export const SHARE = {
  ...FIRST.SHARE,
  waText: "I thought of you when I read this: LoveIQ’s Novelty and Play guide. ",
  mailBody: "I found LoveIQ’s Novelty and Play guide and thought of you: ",
};
