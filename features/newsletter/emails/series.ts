/**
 * The newsletter's first six emails, copy and order as on Mark's boards (page "Newsletter
 * Issues", 4 Dec 2026: Email 1 · Welcome to Email 6 · State of Desire). Each takes what is
 * personal to one reader and returns { subject, html, text }.
 *
 * Personal parts: the first name ("Hi there," without one); the reader's archetype, or "your
 * archetype" where the €1.99 step still sells it (the email-journeys rule: no email gives the
 * Core Archetype away); the report links (a chapter opens from ?chapter=); email 3's price line,
 * from the reader's own quote; email 4's day the reader took the test. Everything else is the
 * same for everyone.
 */

import type { KitEmail } from "@features/email-journeys/emails/kit";
import {
  GUIDE_GUARANTEE_DAYS,
  GUIDE_PRICE_CENTS,
  guideEuros,
} from "@features/guide-purchase/logic/journey";
import { LIBRARY, PAPERS, TOP3 } from "@features/guides/content/body-confidence-lists";
import { greetingName } from "@features/unlock-feedback/logic/audience";
import {
  callout,
  chapterList,
  checklist,
  e,
  expectList,
  favour,
  featureGrid,
  guideOffer,
  longRead,
  note,
  nlShell,
  numberedList,
  opening,
  paras,
  partsBox,
  picks,
  practice,
  question,
  quote,
  reportCard,
  signOff,
  statCard,
  statCompact,
  statTriple,
  textFooter,
  titledParas,
  banner,
  type NlImage,
} from "./kit";

const TAGLINE = "A science-led psychometric research and insights platform";
const SOD_NOTE = "LoveIQ State of Desire 2026 · 2,369 adults who finished our test";

export const READING_LINKS = {
  comeAsYouAre: "https://www.amazon.com/dp/1982165316",
  matingInCaptivity: "https://www.amazon.com/dp/0063472341",
  tellMeWhatYouWant: "https://www.amazon.com/dp/0738234966",
  podcastSpotify: "https://open.spotify.com/show/6DCIGjOUaenoKdY71N7NqI",
  podcastApple: "https://podcasts.apple.com/us/podcast/sex-and-psychology-podcast/id1505460817",
} as const;

/** What every email gets: the reader, and the footer's links. */
export interface Common {
  siteUrl: string;
  firstName: string | null;
  /**
   * The topics page, or null for someone with no newsletter row: email 4's one-off goes to them
   * too (Mark, 8 Dec 2026), and the page has nothing of theirs to save.
   */
  prefsUrl: string | null;
  unsubscribeUrl: string;
}

/** The greeting's name as the other emails clean it ("alex" → "Alex"; "j", "user_123" → none). */
function name(firstName: string | null): string | null {
  return greetingName(firstName);
}

function hi(firstName: string | null): string {
  const n = name(firstName);
  return n ? `Hi ${e(n)},` : "Hi there,";
}

const hiText = (firstName: string | null) =>
  name(firstName) ? `Hi ${name(firstName)},` : "Hi there,";

function build(
  c: Common,
  o: {
    subject: string;
    preview: string;
    /** The reading time in the card's head, or null for a promotional email (email 4). */
    minutes: number | null;
    rows: string[];
    footnotes: string[];
    tagline?: string;
    /** Who signs, when the board names someone other than the newsletter's sender. */
    signer?: string;
    text: string[];
  }
): KitEmail {
  const tagline = o.tagline ?? TAGLINE;
  return {
    subject: o.subject,
    html: nlShell({
      siteUrl: c.siteUrl,
      title: o.subject,
      previewText: o.preview,
      readingMinutes: o.minutes,
      rows: o.rows,
      footnotes: o.footnotes,
      tagline,
      prefsUrl: c.prefsUrl,
      unsubscribeUrl: c.unsubscribeUrl,
    }),
    text: [
      ...o.text,
      "",
      ...textFooter(o.footnotes, tagline, c.prefsUrl, c.unsubscribeUrl, o.signer),
    ].join("\n"),
  };
}

// ── Email 1 · Welcome ────────────────────────────────────────────────────────────────────

export function welcomeEmail(c: Common): KitEmail {
  const n = name(c.firstName);
  const subject = "Welcome to LoveIQ. The science of better sex, in your inbox.";
  // Two lines, as on the board since Mark's 7 Dec edit: a line break after "behind LoveIQ."
  const intro = [
    "I’m Marcus, one of the people behind LoveIQ.",
    "You took the LoveIQ test and asked for hints and insights. Before the first newsletter, here’s who we are and why we do this.",
  ];
  const who = [
    "LoveIQ is made by Applied Psychometrics, a small team in Berlin. Psychometrics simply means measuring how people think, feel and act. We believe measuring the mind should become as normal as tracking your sleep or your steps.",
    "So we build tests that help you understand how you think, feel and love, based on real research. Each one comes with a report and small steps you can try in daily life.",
  ];
  const tests = [
    "From stress and anxiety to self-worth and relationships",
    "Built on well-established questionnaires therapists and psychiatrists use",
    "Turned into clear, educational reports you can act on",
    "Suggested only when they fit what you care about",
  ];
  const expect = [
    {
      icon: "understand" as const,
      title: "Understand yourself better",
      text: "With findings from more than 12,000 people who took our tests.",
    },
    {
      icon: "talk" as const,
      title: "Talk about sex more easily",
      text: "With research and words you can borrow.",
    },
    {
      icon: "change" as const,
      title: "Change one thing at a time",
      text: "Small practices, books and podcasts we trust.",
    },
  ];
  const goal =
    "Through this newsletter, we want you to understand yourself better and learn how to lead a more fulfilled sex life, one short email at a time.";
  const ps =
    "Next Tuesday: what over 2,000 people told us turns them on, and why a fantasy isn’t a plan.";
  const footnotes = ["1) Laumann, Paik & Rosen, JAMA, 1999 · 3,159 US adults aged 18–59"];
  return build(c, {
    subject,
    preview: "Who we are, what to expect, and one quick question.",
    minutes: 3,
    tagline: "Understand yourself. Grow measurably.",
    footnotes,
    rows: [
      opening([n ? `Welcome, ${e(n)}.` : "Welcome."], [intro.map(e).join("<br>")], 16),
      paras(who.map(e)),
      favour(c.siteUrl),
      checklist(c.siteUrl, "How we build our tests", tests.map(e)),
      paras([
        `<span style="display:block; margin:0 0 14px; font-family:Lora, Georgia, 'Times New Roman', serif; font-size:24px; line-height:30px; font-weight:500; letter-spacing:-0.24px; color:#161021;">Why we started with sex</span>In a large US study of adults, a struggle with sexuality was one of the things most closely linked to being unhappy.`,
      ]),
      statCard(
        "2×",
        `Men and women with low desire were over twice as likely to be unhappy.${note(1)}`
      ),
      paras([
        "As the topic of sex is rarely taught well, we made sexuality one of our first topics.",
      ]),
      expectList(c.siteUrl, "What you can expect from us", expect),
      paras([e(goal)]),
      partsBox(),
      question({
        lead: "And every email ends like this:",
        kicker: "One question for you",
        text: "What would you most like to understand about yourself?",
        noteText: "Hit reply and tell us. We read the answers.",
      }),
      signOff(ps),
    ],
    text: [
      n ? `Welcome, ${n}.` : "Welcome.",
      "",
      ...intro,
      "",
      ...who.flatMap((p) => [p, ""]),
      "ONE QUICK FAVOUR: MOVE US TO YOUR MAIN INBOX",
      "In Gmail, drag this email to the Primary tab. In Apple Mail or Outlook, add us to your contacts. Then our emails won’t get lost.",
      "",
      "HOW WE BUILD OUR TESTS",
      ...tests.map((t) => `- ${t}`),
      "",
      "WHY WE STARTED WITH SEX",
      "In a large US study of adults, a struggle with sexuality was one of the things most closely linked to being unhappy.",
      "2×: Men and women with low desire were over twice as likely to be unhappy. (1)",
      "As the topic of sex is rarely taught well, we made sexuality one of our first topics.",
      "",
      "WHAT YOU CAN EXPECT FROM US",
      ...expect.map((x) => `- ${x.title}: ${x.text}`),
      "",
      goal,
      "",
      "HOW YOUR EMAILS WILL LOOK",
      "From next Tuesday, every email follows the same three parts, so you know where to look.",
      "1. Today’s number: one finding from our own survey data, with where it comes from.",
      "2. What it means: the research behind it, in plain words, with its source.",
      "3. Try this: one small thing to try that week.",
      "",
      "And every email ends like this. ONE QUESTION FOR YOU: What would you most like to understand about yourself? Hit reply and tell us. We read the answers.",
      "",
      `P.S. ${ps}`,
    ],
  });
}

// ── Email 2 · What 2,000+ people told us ─────────────────────────────────────────────────

export interface ChapterEmailInput extends Common {
  /** The reader's archetype, or null where it must not be named. */
  archetype: string | null;
  /** The chapter, opened from the report (the main call to action). */
  chapterUrl: string;
}

export function fantasyEmail(c: ChapterEmailInput): KitEmail {
  const subject = "What over 2,000 people told us about what turns them on";
  const teaser = [
    "A sexual fantasy can feel like evidence. If a scene keeps returning, it’s easy to assume it reveals something you secretly want. But fantasy and real-world desire are not the same experience.",
    "Fantasy is closer to a private mental movie. Reality comes with everything fantasy can edit out: another person’s needs, an actual body, boundaries and consequences.",
    "This matters because sexuality becomes much easier to understand",
  ];
  const practiceLead = "Ask what the scene is doing for you.";
  const practiceBody =
    "The next time a fantasy comes back, skip “is this normal?” Ask “what is this giving me?” Feeling wanted, trying something new, letting go of control. Often that need can be met in a simpler way.";
  const bridge =
    "Your report has a chapter on this for your archetype. It may explain a fantasy that has puzzled you, the need behind it, and practical pointers to understand whether to keep it in your imagination or share and live it.";
  const ps = "Next Tuesday: why desire disappears, even when you love them.";
  const footnotes = [`1) ${SOD_NOTE}`, "2) Hicks & Leitenberg (2001), Journal of Sex Research"];
  return build(c, {
    subject,
    preview: "77% want more variety in sex. Here’s what that does and doesn’t mean.",
    minutes: 3,
    footnotes,
    rows: [
      opening(
        ["What turns people on?", "Learn what over 2,000 answers reveal."],
        [
          hi(c.firstName),
          "A scene plays in your head of something you’ve never tried, maybe with someone who isn’t your partner. And then you wonder if you secretly want this.",
          "You’re far from the only one wondering.",
        ]
      ),
      banner("number"),
      statTriple([
        { value: "77%", textHtml: `want more variety in sex.${note(1)}` },
        { value: "80%", textHtml: `are turned on by tension and being pursued.${note(1)}` },
        {
          value: "38%",
          textHtml: `say sex can feel flat without something a bit taboo.${note(1)}`,
        },
      ]),
      banner("means"),
      paras([
        'Wanting more doesn’t mean something is missing. Even among people in one exclusive relationship, <b style="color:#161021;">75% want more variety</b>.',
        `Fantasies about someone else are common too.<br>In one study, <b>98% of men and 80% of women in relationships</b> had fantasized about someone other than their partner${note(2)}.<br>Researchers see this as normal, not as a wish to cheat.`,
      ]),
      callout("Fantasies are private movies with the awkward parts cut out."),
      banner("try"),
      practice(2, practiceLead, practiceBody),
      paras([e(bridge)]),
      longRead({
        minutes: 3,
        chapter: "Fantasy vs. Reality",
        archetype: c.archetype,
        teaser,
        cta: { href: c.chapterUrl, label: "Read the full chapter" },
        owner: { href: c.chapterUrl, label: "Open Fantasy vs. Reality" },
      }),
      question({
        kicker: "One question",
        text: "Which fantasy would you keep to yourself, and which might you share?",
        noteText: "You don’t have to answer anyone. Just notice what comes up.",
      }),
      signOff(ps),
    ],
    text: [
      "What turns people on? Learn what over 2,000 answers reveal.",
      "",
      hiText(c.firstName),
      "A scene plays in your head of something you’ve never tried, maybe with someone who isn’t your partner. And then you wonder if you secretly want this.",
      "You’re far from the only one wondering.",
      "",
      "TODAY’S NUMBER",
      "77% want more variety in sex. (1)",
      "80% are turned on by tension and being pursued. (1)",
      "38% say sex can feel flat without something a bit taboo. (1)",
      "",
      "WHAT IT MEANS",
      "Wanting more doesn’t mean something is missing. Even among people in one exclusive relationship, 75% want more variety.",
      "Fantasies about someone else are common too. In one study, 98% of men and 80% of women in relationships had fantasized about someone other than their partner (2). Researchers see this as normal, not as a wish to cheat.",
      "Fantasies are private movies with the awkward parts cut out.",
      "",
      "TRY THIS (about 2 minutes)",
      `${practiceLead} ${practiceBody}`,
      "Tried it? Hit reply with one word on how it went.",
      "",
      bridge,
      `Read the full chapter, Fantasy vs. Reality: ${c.chapterUrl}`,
      "",
      "ONE QUESTION: Which fantasy would you keep to yourself, and which might you share? You don’t have to answer anyone. Just notice what comes up.",
      "",
      `P.S. ${ps}`,
    ],
  });
}

// ── Email 3 · Two pedals of desire ───────────────────────────────────────────────────────

export function pedalsEmail(
  c: ChapterEmailInput & { priceNote: string | null; bookUrl: string }
): KitEmail {
  const subject = "Why desire disappears, even when you love your partner";
  const teaser = [
    "Sexual desire is often talked about as if you simply have more or less of it. A high libido. A low libido. A strong sex drive. A low sex drive.",
    "But real sexuality is rarely that simple. You can be intensely attracted to someone and still struggle to become aroused. You can fantasise throughout the day and feel strangely blank when sex actually becomes possible.",
    "You can love your partner, enjoy sex once it begins,",
  ];
  const practiceLead = "Map your pedals.";
  const practiceBody =
    "Write down three things that turn you on and three that turn you off. Don’t judge the list. Just notice which side is longer this week.";
  // Email 4 goes once, apart (Mark, 8 Dec 2026): email 5 is next, as the old email 4's P.S. said.
  const ps = "Next Tuesday: what to read next about desire.";
  const footnotes = [
    `1) ${SOD_NOTE}`,
    "2) Bancroft & Janssen (2000), Neuroscience & Biobehavioral Reviews",
  ];
  const openingLines = [
    hi(c.firstName),
    "A lot of our readers share the same struggle.",
    "Half-way through sex, you become self-conscious.",
    "“Do I look okay from this angle? Am I taking too long?”",
    "Arousal and desire fade, and you can’t say why. Something pressed your brake.",
  ];
  return build(c, {
    subject,
    preview: "Often it’s not low libido. It’s your desire brakes.",
    minutes: 3,
    footnotes,
    rows: [
      opening(
        ["Desire has two pedals.", "Most people only focus on one."],
        [openingLines.join("<br>")],
        16
      ),
      banner("number"),
      statCard(
        "46%",
        `of women say pressure during sex makes them shut down. For men it’s 32%.${note(1)}`
      ),
      banner("means"),
      paras([
        `Researchers John Bancroft and Erick Janssen say desire has two pedals${note(2)}.<br>The ${bold("accelerator")} reacts to your turn-ons. The ${bold("brake")} reacts to turn-offs.<br>So when desire fades, the brake is often pressed hard. Easing the brake often helps more than pushing the gas.`,
      ]),
      paras([
        "One strong brake sits in your own head.<br>Instead of feeling the moment, your attention moves to how you’re perceived. For many women, it’s about how their body looks. For many men, it’s about how well they perform.",
      ]),
      callout("Arousal is hard to feel while you’re grading yourself."),
      banner("try"),
      practice(5, practiceLead, practiceBody),
      paras([
        "Your turn-ons and turn-offs are deeply personal.<br>Your report shows the ones that matter most for your archetype with practical insights on what tends to ease your brakes most effectively.",
      ]),
      longRead({
        minutes: 3,
        chapter: "Accelerators & Brakes",
        archetype: c.archetype,
        teaser,
        cta: { href: c.chapterUrl, label: "Read the full chapter" },
        priceNote: c.priceNote,
        owner: { href: c.chapterUrl, label: "Open Accelerators & Brakes" },
      }),
      picks(c.siteUrl, "One book to read on this", [
        {
          image: "bookComeAsYouAre",
          title: "Come As You Are",
          by: "by Emily Nagoski",
          text: "The most readable book on the accelerator and brake model of understanding sexual desire.",
          href: c.bookUrl,
        },
      ]),
      question({
        kicker: "One question",
        text: "What presses your brake most often: stress, pressure, or how you think you look?",
        noteText: "Once you know your brake, it gets easier to release it.",
      }),
      signOff(ps),
    ],
    text: [
      "Desire has two pedals. Most people only focus on one.",
      "",
      hiText(c.firstName),
      "A lot of our readers share the same struggle. Half-way through sex, you become self-conscious. “Do I look okay from this angle? Am I taking too long?” Arousal and desire fade, and you can’t say why. Something pressed your brake.",
      "",
      "TODAY’S NUMBER",
      "46% of women say pressure during sex makes them shut down. For men it’s 32%. (1)",
      "",
      "WHAT IT MEANS",
      "Researchers John Bancroft and Erick Janssen say desire has two pedals (2). The accelerator reacts to your turn-ons. The brake reacts to turn-offs. So when desire fades, the brake is often pressed hard. Easing the brake often helps more than pushing the gas.",
      "One strong brake sits in your own head. Instead of feeling the moment, your attention moves to how you’re perceived. For many women, it’s about how their body looks. For many men, it’s about how well they perform.",
      "Arousal is hard to feel while you’re grading yourself.",
      "",
      "TRY THIS (about 5 minutes)",
      `${practiceLead} ${practiceBody}`,
      "Tried it? Hit reply with one word on how it went.",
      "",
      "Your turn-ons and turn-offs are deeply personal. Your report shows the ones that matter most for your archetype with practical insights on what tends to ease your brakes most effectively.",
      `Read the full chapter, Accelerators & Brakes: ${c.chapterUrl}`,
      ...(c.priceNote ? [c.priceNote] : []),
      "",
      `ONE BOOK TO READ ON THIS: Come As You Are, by Emily Nagoski. The most readable book on the accelerator and brake model of understanding sexual desire. ${c.bookUrl}`,
      "",
      "ONE QUESTION: What presses your brake most often: stress, pressure, or how you think you look? Once you know your brake, it gets easier to release it.",
      "",
      `P.S. ${ps}`,
    ],
  });
}

// ── Email 4 · The guides · Promotional ───────────────────────────────────────────────────

/** A word or line set in bold, in the card's ink, as email 4's board sets it. */
const bold = (html: string) => `<b style="color:#161021;">${html}</b>`;

/**
 * The day the reader took the test, in their own time zone: "3 November", or "20 June 2025" when
 * it was another year than the email's. Null when we don't know it, or can't read their zone.
 */
function testDay(testedAt: string | null, timeZone: string, nowMs: number): string | null {
  const at = testedAt ? Date.parse(testedAt) : NaN;
  if (!Number.isFinite(at)) return null;
  try {
    const year = (ms: number) =>
      new Intl.DateTimeFormat("en-GB", { year: "numeric", timeZone }).format(ms);
    return new Intl.DateTimeFormat("en-GB", {
      day: "numeric",
      month: "long",
      ...(year(at) === year(nowMs) ? {} : { year: "numeric" }),
      timeZone,
    }).format(at);
  } catch {
    return null;
  }
}

export interface GuideEmailInput extends Common {
  guideUrl: string;
  /** When the reader said yes to our emails in the test (newsletter_subscriber.opted_in_at). */
  testedAt: string | null;
  /** The reader's own time zone, which dates the test. */
  timeZone: string;
  /** The send's time: the test's year shows only when it was another year. */
  nowMs: number;
}

/** What one guide's email says; `**…**` is set in bold. */
interface GuideEmailCopy {
  subject: string;
  preview: string;
  /** Its two lines, where the board's balanced headline (text-wrap: balance) breaks. */
  headline: readonly [string, string];
  /** "… told us you'd like to <wish>." */
  wish: string;
  goodNews: string;
  stat: { lead: string; value: string; html: string; text: string };
  why: readonly [string, string];
  features: ReadonlyArray<{ icon: NlImage; title: string; text: string }>;
  quote: string;
  offer: {
    name: string;
    lead: readonly [string, string];
    points: ReadonlyArray<readonly [string, string]>;
    capitals: boolean;
  };
  footnotes: readonly [string, string];
}

/**
 * A guide's promotional email, as Mark's boards draw them (NL-Email4-Promo, 7 Dec 2026, and
 * NP-Email4-Promo, 28 Dec 2026). It says what the guide's landing page and paywall say, at the
 * guide's own price and guarantee. The boards' "*Test-taker price" footnote has no price to
 * explain, so it isn't here.
 */
function guideEmail(c: GuideEmailInput, copy: GuideEmailCopy): KitEmail {
  const day = testDay(c.testedAt, c.timeZone, c.nowMs);
  const told = (wish: string) =>
    day
      ? `On ${day} you took the LoveIQ test and told us you’d like to ${wish}.`
      : `When you took the LoveIQ test, you told us you’d like to ${wish}.`;
  const thanks =
    "Thank you for the trust and honesty. We took it seriously, and wrote a guide for exactly this.";
  const rich = (line: string) => line.replace(/\*\*(.+?)\*\*/g, (_, words: string) => bold(words));
  const plain = (line: string) => line.replaceAll("**", "");
  const { stat, why, features, offer } = copy;
  const quoted = {
    words: copy.quote,
    name: "Dr. Dijana Galijašević",
    role: "Business Ethics & Social Science · HHL & ESADE",
  };
  return build(c, {
    subject: copy.subject,
    preview: copy.preview,
    minutes: null,
    footnotes: copy.footnotes.map((line, i) => `${i + 1}) ${line}`),
    signer: "Your LoveIQ team",
    rows: [
      opening(
        [...copy.headline],
        [
          `${hi(c.firstName)}<br>${told(bold(copy.wish))} ${thanks}<br><br>The good news: ${bold(copy.goodNews)} <br>The guide will show you how.`,
        ],
        16,
        "24px 40px 20px"
      ),
      statCompact(stat.lead, stat.value, `${stat.html}${note(1)}`, "0 40px 28px"),
      titledParas("Why it works", [rich(why[0]), `${rich(why[1])}${note(2)}`]),
      featureGrid(c.siteUrl, "What you get", [...features]),
      quote(
        c.siteUrl,
        { portrait: "portraitDijana", alt: "Portrait of Dr. Dijana Galijašević", ...quoted },
        "4px 42px 74px"
      ),
      guideOffer(c.siteUrl, c.guideUrl, {
        ...offer,
        items: offer.points.map(
          ([head, line]) =>
            `<strong style="font-weight:700; color:#161021;">${e(head)}</strong><br>${e(line)}`
        ),
      }),
      signOff(undefined, { signer: "Your LoveIQ team", padding: "0 40px 40px" }),
    ],
    text: [
      copy.headline.join(" "),
      "",
      hiText(c.firstName),
      `${told(copy.wish)} ${thanks}`,
      "",
      `The good news: ${copy.goodNews} The guide will show you how.`,
      "",
      `${stat.text} (1)`,
      "",
      "WHY IT WORKS",
      plain(why[0]),
      `${plain(why[1])} (2)`,
      "",
      "WHAT YOU GET",
      ...features.map((f) => `- ${f.title}: ${f.text}`),
      "",
      `${quoted.words} ${quoted.name} · ${quoted.role}`,
      "",
      `NEW GUIDE: ${offer.name}`,
      offer.lead.join(" "),
      ...offer.points.map(([head, line]) => `- ${head} ${line}`),
      "",
      `Get my guide: ${c.guideUrl}`,
      `${guideEuros(GUIDE_PRICE_CENTS)}, paid once · ${GUIDE_GUARANTEE_DAYS}-day money-back guarantee`,
    ],
  });
}

/**
 * The Body Confidence Guide's email. Where its board has a placeholder or a claim we can't stand
 * behind, it says: Mira is "your body confidence trained AI companion" (Mark, 7 Dec); "Nearly 1 in
 * 2", as the landing page does (45%; "1 in 2" alone rounds it up, Mark 3 Dec); the library's real
 * size; "How to improve it, step by step" for "permanently improve".
 */
export function bodyConfidenceEmail(c: GuideEmailInput): KitEmail {
  const resources = Object.values(LIBRARY).flat().length + PAPERS.length - TOP3.length;
  return guideEmail(c, {
    subject: "You said you want more body confidence. So we built you a guide.",
    preview: "With just 2 minutes a day to more body confidence in sex.",
    headline: ["Your guide to more", "body confidence in sex"],
    wish: "feel more confident in your own body",
    goodNews:
      "The underlying problem is a habit of where you point your attention, and attention can be trained.",
    stat: {
      lead: "Nearly",
      value: "1 in 2",
      html: `women want to feel more confident in their bodies.&nbsp;<b>The&nbsp;</b>${bold("most-wanted change of all")}.`,
      text: "Nearly 1 in 2 women want to feel more confident in their bodies. The most-wanted change of all.",
    },
    why: [
      "Sex researchers call it **spectatoring**: watching yourself from the outside during sex instead of feeling it. When your attention is on how you look, it isn’t on what you feel.",
      "**Attention can be trained.** In a controlled study, women with low desire who practised bringing their attention back to body sensations reported more desire and arousal in just a few weeks.",
    ],
    features: [
      {
        icon: "tileTheory",
        title: "The theory",
        text: "Why low body confidence happens, distilled from 100+ scientific papers.",
      },
      {
        icon: "tilePractices",
        title: "7 practices",
        text: "Short, step-by-step exercises to do alone or with a partner, from 2 minutes a day.",
      },
      { icon: "tileMira", title: "Mira", text: "Your body confidence trained AI companion." },
      {
        icon: "tileReading",
        title: "Further reading",
        text: `Our top 3 books, plus ${resources} more resources.`,
      },
    ],
    quote:
      "“This guide turns the strongest research on attention and body image into steps people can actually follow.”",
    offer: {
      name: "The Body Confidence Guide",
      lead: [
        "Learn how to get out of your head and back into what you feel.",
        "The leading research distilled into practices that work.",
      ],
      points: [
        [
          "Why low body confidence happens.",
          "The leading research on body confidence explained in plain words.",
        ],
        [
          "How to improve it, step by step.",
          "Easy-to-try practices, with the research explaining why they work.",
        ],
        ["Works alone or together.", "Partner steps are always optional."],
      ],
      capitals: true,
    },
    footnotes: [
      `${SOD_NOTE} (to 14 Oct 2026) · multiple choice`,
      "Brotto & Basson (2014), Behaviour Research and Therapy",
    ],
  });
}

/**
 * The Novelty and Play guide's email, without its board's Mira tile (Mark, 28 Dec 2026: no Mira for
 * now). Where the board says more than its study found, it says what the study found: the couples of
 * Coulter & Malouff rated their relationship, not their sex life, and a change can help, it isn't
 * certain to.
 */
export function noveltyPlayEmail(c: GuideEmailInput): KitEmail {
  return guideEmail(c, {
    subject: "You said you want more excitement. So we made you a guide.",
    preview: "Small practical pointers that bring back anticipation, curiosity and play.",
    headline: ["Your guide to more", "novelty and play in sex"],
    wish: "bring more excitement, freshness or playfulness into your sex life",
    goodNews:
      "It doesn’t have to mean the attraction is gone. Often the routine has become predictable, and routines can change.",
    stat: {
      lead: "",
      value: "4 in 10",
      html: `men want more excitement, freshness or playfulness.&nbsp;<b>It’s&nbsp;</b>${bold("their most-wanted change")}.`,
      text: "4 in 10 men want more excitement, freshness or playfulness. It’s their most-wanted change.",
    },
    why: [
      "Researchers call it **habituation**: your brain gets used to what it can predict. When sex follows the same route every time, your attention can drift, even when it’s still pleasant.",
      "**Something new can help bring it back.** In a controlled study, couples who did new, exciting things together for 90 minutes a week reported more excitement and satisfaction with their relationship after four weeks, and were still above where they started four months later.",
    ],
    features: [
      {
        icon: "tileTheory",
        title: "The theory",
        text: "Why sex starts to feel routine, distilled from 15+ research papers.",
      },
      {
        icon: "tilePractices",
        title: "6 practices",
        text: "Short, step-by-step practices to do alone or with a partner, from 5 minutes.",
      },
      {
        icon: "tileReading",
        title: "Further reading",
        text: "Our top 3 books, plus podcasts, talks and people to follow.",
      },
    ],
    quote:
      "“This guide turns the strongest research on novelty, play and desire into steps people can actually follow.”",
    offer: {
      name: "The Novelty and Play guide",
      lead: [
        "Learn how to bring back anticipation, curiosity and play.",
        "The leading research, and practices built on it.",
      ],
      points: [
        [
          "Why sex starts to feel routine.",
          "The leading research on novelty and desire, explained in plain words.",
        ],
        [
          "How to bring the excitement back.",
          "Easy-to-try practices, with the research explaining why they may help.",
        ],
        ["Works alone or together.", "Every practice has a solo version."],
      ],
      capitals: false,
    },
    footnotes: [
      "LoveIQ live survey, question 16001 · 2,312 respondents (881 men), to 21 Oct 2026 · multiple choice",
      "Coulter & Malouff (2013), Couple and Family Psychology: Research and Practice",
    ],
  });
}

// ── Email 5 · Reading and listening picks ────────────────────────────────────────────────

export function readingEmail(
  c: Common & {
    archetype: string | null;
    chaptersUrl: string;
    reportUrl: string;
    links: {
      matingInCaptivity: string;
      tellMeWhatYouWant: string;
      podcastSpotify: string;
      podcastApple: string;
    };
  }
): KitEmail {
  const subject = "The best books on desire";
  const practiceLead = "Pick one thing for this week.";
  const practiceBody =
    "Choose one book, one podcast episode or one chapter, and give it twenty minutes.";
  const ps = "Next Tuesday: where women and men really differ, and the last email of this series.";
  const footnotes = [`1) ${SOD_NOTE} (to 14 Oct 2026)`];
  const chapters = [
    {
      title: "Typical Beliefs",
      text: "The ideas about sex you may have picked up without noticing.",
    },
    {
      title: "Challenges in Partnerships",
      text: "Where your pattern tends to rub against a partner’s.",
    },
    { title: "Accelerators & Brakes", text: "What turns your desire on, and what shuts it off." },
    {
      title: "Fantasy vs. Reality",
      text: "Which fantasies may be worth sharing, and which to keep to yourself.",
    },
  ];
  const intro =
    "When something about sex feels off, most people don’t book a therapist immediately. They read with the hope to find answers to their experiences and a clear way on how to improve their sex life.";
  return build(c, {
    subject,
    preview: "Two books we trust, and one podcast worth your time.",
    minutes: 2,
    footnotes,
    rows: [
      opening(["What to read next"], [`${hi(c.firstName)}<br>${e(intro)}`], 16),
      banner("number"),
      statCard("58%", "would start by reading, watching or listening on their own.", [
        "Only 8% would turn to a therapist or coach first.",
        `This list gives you recommendations on where to start.${note(1)}`,
      ]),
      banner("try"),
      practice(20, practiceLead, practiceBody),
      picks(c.siteUrl, "Two books to read", [
        {
          image: "bookMatingInCaptivity",
          title: "Mating in Captivity",
          by: "by Esther Perel",
          text: "Why closeness and desire can pull in opposite directions, and how couples keep both.",
          href: c.links.matingInCaptivity,
        },
        {
          image: "bookTellMeWhatYouWant",
          title: "Tell Me What You Want",
          by: "by Justin Lehmiller",
          text: "A survey of more than 4,000 Americans about their sexual fantasies. Often reassuring.",
          href: c.links.tellMeWhatYouWant,
        },
      ]),
      picks(
        c.siteUrl,
        "One podcast to listen to",
        [
          {
            title: "The Sex and Psychology Podcast",
            by: "with Justin Lehmiller",
            text: "New research on sexuality easily explained.",
            href: c.links.podcastSpotify,
            links: [
              { href: c.links.podcastSpotify, label: "Spotify" },
              { href: c.links.podcastApple, label: "Apple Podcasts" },
            ],
          },
        ],
        true
      ),
      chapterList({
        minutes: 12,
        archetype: c.archetype,
        chapters,
        cta: { href: c.chaptersUrl, label: "Read my chapters" },
        owner: { href: c.reportUrl, label: "Open my report" },
      }),
      question({
        kicker: "One question",
        text: "Which book, podcast or account changed how you think about sex?",
        noteText: "Hit reply and tell us. We may share the best picks in a future email.",
      }),
      signOff(ps),
    ],
    text: [
      "What to read next",
      "",
      hiText(c.firstName),
      intro,
      "",
      "TODAY’S NUMBER",
      "58% would start by reading, watching or listening on their own. Only 8% would turn to a therapist or coach first. This list gives you recommendations on where to start. (1)",
      "",
      "TRY THIS (about 20 minutes)",
      `${practiceLead} ${practiceBody}`,
      "Tried it? Hit reply with one word on how it went.",
      "",
      "TWO BOOKS TO READ",
      `- Mating in Captivity, by Esther Perel. Why closeness and desire can pull in opposite directions, and how couples keep both. ${c.links.matingInCaptivity}`,
      `- Tell Me What You Want, by Justin Lehmiller. A survey of more than 4,000 Americans about their sexual fantasies. Often reassuring. ${c.links.tellMeWhatYouWant}`,
      "",
      "ONE PODCAST TO LISTEN TO",
      `The Sex and Psychology Podcast, with Justin Lehmiller. New research on sexuality easily explained. Spotify: ${c.links.podcastSpotify} Apple Podcasts: ${c.links.podcastApple}`,
      "",
      `FOUR CHAPTERS, WRITTEN FOR ${c.archetype ? `THE ${c.archetype.toUpperCase()}` : "YOUR ARCHETYPE"}`,
      ...chapters.map((ch) => `- ${ch.title}: ${ch.text}`),
      `Read my chapters: ${c.chaptersUrl}`,
      "",
      "ONE QUESTION: Which book, podcast or account changed how you think about sex? Hit reply and tell us. We may share the best picks in a future email.",
      "",
      `P.S. ${ps}`,
    ],
  });
}

// ── Email 6 · State of Desire ────────────────────────────────────────────────────────────

export function stateOfDesireEmail(c: Common & { reportUrl: string }): KitEmail {
  const subject = "Women and men want mostly the same in sex. Except 3 things.";
  const practiceLead = "Guess before you look.";
  const practiceBody =
    "For each of the three, guess which way round it goes for women and men. Write your guesses down, then check them in the report.";
  const footnotes = [
    `1) ${SOD_NOTE} (to 14 Oct 2026) · 1,278 women, 900 men · 0 to 100 agreement scale`,
  ];
  const items = [
    {
      title: "Feeling wanted or having fun",
      textHtml:
        "What puts women and men in the mood isn’t quite the same. Our State of Desire report shows exactly where they split.",
    },
    {
      title: "Desire out of nowhere",
      textHtml:
        "For some people, desire just shows up. For others, it starts later. Women and men land in very different places here.",
    },
    {
      title: "The care paradox",
      textHtml:
        "One group checks in more often during sex. The other cares more about emotional connection before sex is initiated.<br>It may not be the way round you’d expect.",
    },
  ];
  const openingLines = [
    hi(c.firstName),
    "Most of what we hear about women and men in bed starts from the idea that they want different things.",
    "Our data mostly says the opposite.",
  ];
  return build(c, {
    subject,
    preview: "Three differences, and the story they tell.",
    minutes: 3,
    footnotes,
    rows: [
      opening(
        ["Women and men want mostly the same in sex. Except three things."],
        [openingLines.join("<br>")],
        16
      ),
      banner("number"),
      statCard(
        "67%",
        `of the statements about desire got roughly the same answers from women and men.${note(1)}`
      ),
      banner("means"),
      paras([
        "So when it comes to desire, women and men are far more alike than different. A few gaps do stand out, though. They’re less about how much desire people have, and more about what sparks it and how it shows up.",
      ]),
      numberedList("Three differences that stand out", items),
      banner("try"),
      practice(3, practiceLead, practiceBody),
      paras([
        "Want to know how these three play out, and where you fit in?<br>It’s all in our <b>State of Desire report</b>, built on what over 2,000 adults told us.",
      ]),
      reportCard(c.siteUrl, c.reportUrl),
      question({
        kicker: "One question",
        text: "What should we look at next?",
        noteText:
          "Hit reply with one topic. We read the answers, and the most asked topics go first.",
      }),
      signOff(),
    ],
    text: [
      "Women and men want mostly the same in sex. Except three things.",
      "",
      hiText(c.firstName),
      "Most of what we hear about women and men in bed starts from the idea that they want different things. Our data mostly says the opposite.",
      "",
      "TODAY’S NUMBER",
      "67% of the statements about desire got roughly the same answers from women and men. (1)",
      "",
      "WHAT IT MEANS",
      "So when it comes to desire, women and men are far more alike than different. A few gaps do stand out, though. They’re less about how much desire people have, and more about what sparks it and how it shows up.",
      "",
      "THREE DIFFERENCES THAT STAND OUT",
      ...items.map((it, i) => `${i + 1}. ${it.title}: ${it.textHtml.replace("<br>", " ")}`),
      "",
      "TRY THIS (about 3 minutes)",
      `${practiceLead} ${practiceBody}`,
      "Tried it? Hit reply with one word on how it went.",
      "",
      "Want to know how these three play out, and where you fit in? It’s all in our State of Desire report, built on what over 2,000 adults told us.",
      `Get the report (sent as a PDF to your inbox): ${c.reportUrl}`,
      "",
      "ONE QUESTION: What should we look at next? Hit reply with one topic. We read the answers, and the most asked topics go first.",
    ],
  });
}
