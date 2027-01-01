/**
 * The words of the Libido Blueprint's emails, on Mark's boards of 29 Dec 2026.
 *
 * Two rules hold for all of them. An inbox list shows the subject and the preview text to whoever
 * looks at the screen, so neither names the topic. And no email says what the reader answered or
 * what the report found: that stays behind the private link.
 */
import { eur, GUARANTEE_DAYS } from "@features/email-journeys/emails/facts";
import { e, hiLine, type KitEmail } from "@features/email-journeys/emails/kit";
import { CHOOSE_PRICE_CUSTOM_MIN_CENTS } from "@features/report/logic/choosePrice";
import { rotateReasons, type UnlockReason } from "@features/unlock-feedback/logic/reasons";
import { EMAIL_LINKS, tagEmailLink, type EmailLink } from "@shared/emails/email-link";
import { COMPANY_SITE } from "@shared/env/company-site";

import { HELD_BACK } from "../logic/heldBack";
import { SURVEY_MINUTES } from "../logic/items";
import { rule, type FollowUp } from "../logic/journey";
import type { ReportTexts } from "../logic/report";
import type { ScreenKey } from "../server/reportView";
import {
  GUARANTEE,
  MORE_PAGES,
  answers,
  aside,
  body,
  chapterMap,
  closing,
  companyEmail,
  cta,
  ctaOr,
  hiddenTurnOn,
  inside,
  invite,
  lead,
  note,
  numbered,
  offer,
  paragraphs,
  picks,
  progress,
  questions,
  review,
  stillOpen,
  testOrigin,
  title,
  titleAccent,
  titleEnd,
  whyUnlock,
  type Block,
  type SignOff,
} from "./kit";
import { sampleCard } from "./sample-card";

/** The lowest price the paywall takes. */
const MIN_PRICE = eur(CHOOSE_PRICE_CUSTOM_MIN_CENTS);

/** Where a review goes: LoveIQ's profile (Mark, 30 Dec 2026). */
const TRUSTPILOT = "https://www.trustpilot.com/evaluate/loveiq.org";

/** The footer's reason: what the reader did, by what the email follows. */
const BECAUSE = {
  survey: "You get this email because you finished the test.",
  payment: "You get this email because you bought your full report.",
};

/**
 * A name goes into the greeting only when the whole of it reads as a name (letters, spaces, hyphens
 * and apostrophes, up to 40 characters), and then only its first word. The address isn't verified,
 * so a stranger's link or phrase must never travel in our email to someone else ("Hi Your account is
 * suspended…" greets "Hi Your,").
 */
export function greetingName(name: string | null | undefined): string | null {
  const n = name?.trim().replace(/\s+/g, " ") ?? "";
  return /^\p{L}[\p{L}\p{M}' -]{0,39}$/u.test(n) ? n.split(" ")[0]! : null;
}

/** I1: the private link, once the survey is in. */
export function reportReadyEmail(a: {
  name: string | null;
  reportUrl: string;
  unsubscribeUrl?: string;
}): KitEmail {
  const name = greetingName(a.name);
  return companyEmail({
    subject: name ? `${name}, your report is ready` : "Your report is ready",
    previewText: "Start reading for free. The rest opens at a price you choose.",
    blocks: [
      titleEnd("Your report is ready.", "Start reading for free."),
      paragraphs(
        17,
        27,
        [
          `${hiLine(name)}\nYou answered some very personal questions, which took honesty.\nIt shows in your result.`,
        ],
        26
      ),
      body(
        "We read the pattern in your answers: what switches your libido on and off, where your desire is going right now, and what might be behind it.",
        "The first part of your report is free: **your profile and how your libido works**. The full report opens at a price you choose.^^\nThe full report goes further: your turn-ons and turn-offs, what’s behind them, and **your next step**.^^"
      ),
      hiddenTurnOn(),
      cta(tagEmailLink(a.reportUrl, EMAIL_LINKS.libidoReportReady), "Read my free report", [
        // Its board adds "Anonymous by default": not to somebody's own address.
        "The full report at a price you choose",
      ]),
      progress([
        { look: "done", title: "Take the survey", detail: "Done, your answers are in" },
        {
          look: "done",
          title: "Get your free report",
          detail: "Your profile, how your libido works and where your desire goes",
        },
        {
          look: "ring",
          title: "Unlock the full report",
          detail: `At a price you choose, from ${MIN_PRICE}`,
          next: true,
        },
      ]),
      inside(),
    ],
    reason: BECAUSE.survey,
    unsubscribeUrl: a.unsubscribeUrl,
    under: 32,
  });
}

const INVITE_TWO = {
  heading: "Share it with two people you trust",
  body: "Some of the best conversations start with “this part sounds like me”.",
};

/**
 * C1: the full report, once it is paid. Also the contract's written confirmation (§ 312f BGB). The
 * buyer's right of withdrawal ends only once they have it, with their consent and what they
 * confirmed at checkout (§ 356 (6) no. 2): a new design keeps `order` and `consent` word for word. They
 * stand under the card, which is as its board draws it.
 *
 * `reportUrl` is null in the copy for a buyer who paid under another address (the order is theirs,
 * the report may not be), and for a report whose link can't be made again.
 */
export function reportPaidEmail(a: {
  name: string | null;
  amountText: string;
  reportUrl: string | null;
  unsubscribeUrl?: string;
}): KitEmail {
  const name = greetingName(a.name);
  const tag = (url: string) => tagEmailLink(url, EMAIL_LINKS.libidoReportPaid);
  const order = `Your order: the full report of the Libido Blueprint, ${a.amountText} with all taxes included. You pay once, and there’s no subscription. The seller is Applied Psychometrics UG (haftungsbeschränkt), Hasenheide 62, 10967 Berlin, Germany.`;
  const consent =
    "At checkout, you asked us to open it straight away, before the 14 days to withdraw were over. You also confirmed that you knew this ends your right of withdrawal.";
  const guarantee = `If your report doesn’t land, reply to this email within ${GUARANTEE_DAYS} days and we’ll refund you in full, no questions asked.`;
  const terms = [
    { label: "terms & conditions", url: tag(`${COMPANY_SITE}/terms`) },
    { label: "digital content terms", url: tag(`${COMPANY_SITE}/subscription-terms`) },
  ];
  const foot = {
    reason: BECAUSE.payment,
    unsubscribeUrl: a.unsubscribeUrl,
    under: 32,
    terms: {
      html: [
        // Gmail makes a map link of an address; `plain` keeps it as the other words (kit.ts).
        e(order).replace(/Hasenheide [^.]+/, '<span class="plain">$&</span>'),
        `${consent} Our ${terms.map((t) => `<a href="${e(t.url)}" style="color:#6b6678; text-decoration:underline;">${e(t.label)}</a>`).join(" and ")} apply.`,
        e(guarantee),
      ],
      text: [order, consent, terms.map((t) => `Our ${t.label}: ${t.url}`).join("\n"), guarantee],
    },
  };
  if (!a.reportUrl)
    return companyEmail({
      subject: "Your full report is open",
      previewText: "Payment received. Your full report opens with the same link as before.",
      blocks: [
        title("Payment received. Your full report is open."),
        lead(`${hiLine(name)}\nThank you for your payment of **${a.amountText}**.`),
        body(
          "Your full report opens with the same link as before: the button in the email we sent when you finished the survey. In this browser, it’s already open."
        ),
      ],
      ...foot,
    });
  const news = "our full report is open. Here’s where to start";
  return companyEmail({
    subject: name ? `${name}, y${news}` : `Y${news}`,
    previewText: "Every chapter is yours now. Here’s where to begin.",
    blocks: [
      title("Every chapter is yours now"),
      lead(
        `${hiLine(name)}\nThank you for trusting us with something this personal. Your full report is unlocked and waiting for you.`
      ),
      body(
        "It reads the patterns in your answers: what switches your libido on and off, where your desire goes, what might be behind it, and one next step that fits you."
      ),
      cta(tag(a.reportUrl), "Open my full report", [
        "Keep this email. Your link brings you back to your report.",
      ]),
      invite({ ...INVITE_TWO, tag }),
      questions(),
    ],
    ...foot,
  });
}

/** On the day the reader chose: the test again. The report's own link stays in the first email. */
export function retakeReminderEmail(a: { name: string | null }): KitEmail {
  return companyEmail({
    subject: "You asked us to remind you",
    previewText: `The day you picked is here. It takes about ${SURVEY_MINUTES} minutes.`,
    blocks: [
      title("Ready to see what has changed?"),
      lead(
        `${hiLine(greetingName(a.name))}\nWhen you read your Libido Blueprint report, you asked us to remind you to take the test again. Here’s that reminder.`
      ),
      body(
        `It takes about ${SURVEY_MINUTES} minutes, and like last time, your first results are free. Answer for how things are now, even if that’s different from before.`,
        "The report you have stays open, so you can put the two side by side. Its link is in the email we sent when you finished the survey."
      ),
      cta(
        tagEmailLink(`${testOrigin()}/libido-blueprint`, EMAIL_LINKS.libidoRetakeReminder),
        "Take the test again"
      ),
    ],
    reason: "We send this once, because you asked for it in your report.",
  });
}

export interface FollowUpParams {
  name: string | null;
  reportUrl: string;
  unsubscribeUrl: string;
  /** The day the email speaks of was yesterday: the survey's for I3, I3's own for I4. */
  yesterday: boolean;
  /** For I3 only: how many minutes the survey took, where that is known. */
  minutes?: number;
  /** For U3 only: the rows its sample is written from. */
  texts?: ReportTexts;
  /** For U4 only: where a call with the founders is booked. */
  bookingUrl?: string;
}

/** A follow-up: every link opens the report at a story, by name (ui/report/ReportStories.tsx). */
const followUp =
  (
    link: Extract<EmailLink, { campaign: FollowUp }>,
    write: (
      a: FollowUpParams & {
        hi: string;
        tag: (url: string) => string;
        at: (story: ScreenKey) => string;
      }
    ) => Pick<KitEmail, "subject"> & {
      previewText: string;
      blocks: Block[];
      signedBy?: SignOff;
      under?: number;
    }
  ) =>
  (a: FollowUpParams): KitEmail => {
    const name = greetingName(a.name);
    const tag = (url: string) => tagEmailLink(url, link);
    return companyEmail({
      ...write({
        ...a,
        name,
        hi: hiLine(name),
        tag,
        at: (story) => tag(`${a.reportUrl}#${story}`),
      }),
      reason: BECAUSE[rule(link.campaign).after],
      unsubscribeUrl: a.unsubscribeUrl,
    });
  };

const whereYouAre = () =>
  progress([
    { look: "done", title: "Take the survey", detail: "Done, your answers are in" },
    { look: "ring", title: "Read your free report", detail: "Open now, no payment needed" },
    {
      look: "plain",
      title: "Unlock the full report",
      detail: "Turn-ons, turn-offs, what’s behind them and your next step",
      next: true,
    },
  ]);

/** U4 is Mark's and Marcus's own invitation. An answer to it reaches the inbox we read. */
const FOUNDERS: SignOff = {
  team: "Mark and Marcus",
  line: "None of the times work for you? Reply to this email and we’ll find one.",
  thanks: "Thank you for helping us make the test better,",
  role: "Founders of Applied Psychometrics",
};

/** By the email's name in logic/journey.ts, in the order they go out. */
export const FOLLOW_UP_EMAILS: Record<FollowUp, (a: FollowUpParams) => KitEmail> = {
  /** I2 */
  libido_full_report: followUp(EMAIL_LINKS.libidoFullReport, ({ hi, at }) => ({
    subject: "Here’s what the full report opens for you",
    previewText: "What’s behind your answers, and one next step that fits you.",
    blocks: [
      titleAccent("Here’s what ", "the full\nreport", " opens for you"),
      lead(
        `${hi}\nYour free chapters are open. The full report goes further, and you choose what you pay for it, from ${MIN_PRICE}.`
      ),
      lead(
        `You will unlock **${MORE_PAGES}**: your turn-ons and turn-offs, what’s behind them, what helps with each reason, and your next step.`
      ),
      hiddenTurnOn(),
      cta(at("unlock"), "Unlock my full report", [
        `You choose the price, from ${MIN_PRICE} · ${GUARANTEE}`,
      ]),
      chapterMap(),
    ],
  })),

  /** I3 */
  libido_choose_price: followUp(
    EMAIL_LINKS.libidoChoosePrice,
    ({ name, hi, at, yesterday, minutes }) => ({
      subject: `${name ? `${name}, you` : "You"} decide what your full report is worth`,
      previewText: `Pay what feels fair, from ${MIN_PRICE}.`,
      under: 32,
      blocks: [
        title("You decide what it’s worth"),
        lead(
          `${hi}\n${yesterday ? "Yesterday " : ""}${minutes ? `**${yesterday ? "you" : "You"} invested ${minutes} minutes** and` : yesterday ? "you" : "You"} answered some very personal questions. **The rest of your report has been waiting ever since**, and we’d rather you read it than leave it there.`,
          `So **you decide what your full report is worth to you**. Money can be tight these days, so **it starts at ${MIN_PRICE}.**`
        ),
        body(
          "Your free chapters show how your libido works and where your desire goes. The full report shows what’s behind it: your turn-ons and turn-offs, the reasons, and one next step that fits you.",
          "It reads a pattern, not a verdict."
        ),
        hiddenTurnOn(),
        cta(at("unlock"), "Choose my price"),
        whereYouAre(),
        chapterMap(),
        whyUnlock(),
      ],
    })
  ),

  /** I4 */
  libido_price_reminder: followUp(EMAIL_LINKS.libidoPriceReminder, ({ hi, at, yesterday }) => ({
    subject: "The rest of your report is still waiting",
    previewText: `You decide what it’s worth, from ${MIN_PRICE}. It’s one tap away.`,
    blocks: [
      title("The rest of your\nreport is still waiting."),
      lead(
        `${hi}\n${yesterday ? "Yesterday we" : "We"} wrote that you decide what your full report is worth to you.\nIt’s still waiting: pay what feels fair, from ${MIN_PRICE}.`
      ),
      hiddenTurnOn(),
      cta(at("unlock"), "Choose my price"),
      whereYouAre(),
    ],
  })),

  /** U2 */
  libido_rest_of_report: followUp(EMAIL_LINKS.libidoRestOfReport, ({ hi, at }) => ({
    subject: "Your free chapters are only the start",
    previewText: "Every other chapter in full, at a price you choose.",
    blocks: [
      titleAccent("Your free chapters\nare ", "only the start"),
      lead(
        `${hi}\nYour free chapters show how your libido works and where your desire goes right now. The full report shows why: what switches it on and off, what might be behind it, and what helps with each reason.`
      ),
      questions(),
      offer(MIN_PRICE),
      cta(at("unlock"), "Unlock my full report", [`${GUARANTEE} · No subscription`]),
    ],
  })),

  /** U3 */
  libido_chapter_teaser: followUp(EMAIL_LINKS.libidoChapterTeaser, ({ hi, at, texts }) => ({
    subject: "The chapter you haven’t read yet",
    previewText: "How your full report reads, with a card from a sample report.",
    blocks: [
      title("A look inside your full report"),
      lead(
        `${hi}\nThis is how your full report reads. Here’s a card from the **What turns you on** chapter of a sample report. Yours is written from your answers.`
      ),
      sampleCard(texts),
      cta(at("turn_ons"), "Read the full chapter", [
        `The full report opens at a price you choose, from ${MIN_PRICE}`,
      ]),
    ],
  })),

  /** U4 */
  libido_founder_call: followUp(
    EMAIL_LINKS.libidoFounderCall,
    ({ name, hi, tag, reportUrl, bookingUrl }) => {
      if (!bookingUrl) throw new Error("U4 needs a booking page to invite to");
      const why =
        "Mark and Marcus, who built this test, want to hear what your report got right and what it missed.";
      return {
        subject: `${name ? `${name}, your` : "Your"} full report, free for a 20-minute call`,
        previewText: why,
        blocks: [
          titleAccent("Your Full Report, ", "Free", "\nfor a 20-Minute Call", [36, 43]),
          lead(
            `${hi}\n${why} Talk with them on a 20-minute video call, and your full report is on us.`
          ),
          numbered([
            "Pick a time. Google Calendar sends you a Google Meet link.",
            "Talk with Mark and Marcus for 20 minutes.",
            "After the call, we email you a one-time code that opens your full report. It works for 14 days.",
          ]),
          ctaOr(
            {
              href: bookingUrl,
              label: "Book a 20-Minute Call",
              note: "Book with the email you took the test with, so your code reaches you.",
            },
            { href: tag(reportUrl), label: "No thanks, take me to my report" }
          ),
        ],
        signedBy: FOUNDERS,
      };
    }
  ),

  /** U5 */
  libido_still_yours: followUp(EMAIL_LINKS.libidoStillYours, ({ hi, at }) => ({
    subject: "The rest of your report is still yours",
    previewText: `From ${MIN_PRICE}, whenever you’re ready. No deadline.`,
    blocks: [
      titleAccent("The rest of ", "your report", " is still yours"),
      lead(
        `${hi}\nYou choose what you pay for your full report, from ${MIN_PRICE}. There’s no deadline.`
      ),
      offer(MIN_PRICE),
      cta(at("unlock"), "Choose my price"),
      whyUnlock(),
    ],
  })),

  /** U6: opening a link keeps nothing (mail scanners do); the page's script does (ui/LibidoHeldBack). */
  libido_what_held_you_back: followUp(
    EMAIL_LINKS.libidoWhatHeldYouBack,
    ({ hi, at, tag, reportUrl }) => ({
      subject: "One question about your report",
      previewText: "Tell us what held you back. One tap is enough.",
      blocks: [
        title("What held you back?"),
        lead(
          `${hi}\nYou took the test a week ago, and the rest of your report is still locked. We’d like to know why, so we can make the test better.`
        ),
        lead("Tap the answer that fits. It takes one tap, and it helps us decide what to change."),
        answers(
          rotateReasons().map((r) => ({
            label: HELD_BACK[r],
            href: tag(`${reportUrl}/why?r=${r}`),
          }))
        ),
        stillOpen(MIN_PRICE, at("unlock")),
        closing("One tap is enough. This is the last email we send about the full report."),
      ],
    })
  ),

  /** C2: three chapters every paid report has. */
  libido_back_into_report: followUp(EMAIL_LINKS.libidoBackIntoReport, ({ hi, at }) => ({
    subject: "Have you read the part about you yet?",
    previewText: "Your full report is open. Three good places to go next.",
    blocks: [
      title("Pick up where you left off"),
      lead(
        `${hi}\nYour full report is open, and every chapter is yours.\nThese three are good places to go next.`
      ),
      picks("3 Chapters you should read", [
        {
          part: "Full report · The why",
          question: "What switches your libido on?",
          chapter: "Your turn-ons",
          href: at("turn_ons"),
        },
        {
          part: "Full report · The why",
          question: "What might be behind your desire right now?",
          chapter: "What’s behind it",
          href: at("reason_1"),
        },
        {
          part: "Full report · What to do",
          question: "What’s one next step that fits you?",
          chapter: "Your next step",
          href: at("next_step"),
        },
      ]),
      cta(at("turn_ons"), "Continue reading"),
      note("Keep this email", "Your link brings you back to your report."),
    ],
  })),

  /** C3. The boards of C1, C3 and C4 share the report, which is the reader's alone: here it is the test. */
  libido_invite_friend: followUp(EMAIL_LINKS.libidoInviteFriend, ({ hi, tag }) => ({
    subject: "Could this help a friend?",
    previewText: "Someone you know might like to read theirs too.",
    blocks: [
      title("Could this help a friend?"),
      lead(
        `${hi}\nIf your report put words to something you’d felt for a while, there may be someone you know who’d like to find theirs.`
      ),
      invite({
        heading: "Invite a friend to take the test",
        body: "They get their own report. Yours stays private: they don’t see what it says.",
        tag,
      }),
      inside(),
    ],
  })),

  /** C4 */
  libido_invite_again: followUp(EMAIL_LINKS.libidoInviteAgain, ({ hi, tag }) => ({
    subject: "Why keep this to yourself?",
    previewText: "One invite, and someone close to you gets their own report.",
    blocks: [
      title("Why keep this to yourself?"),
      lead(
        `${hi}\nSharing the test with a partner or a friend can make the conversations that matter easier.`
      ),
      invite({ ...INVITE_TWO, tag }),
    ],
  })),

  /**
   * C5, the last one. Its board thanks for a thumbs up, which this report can't give: every buyer is
   * asked, in the same words. No tags on the link: they'd tell Trustpilot which email this was.
   */
  libido_trustpilot_review: followUp(EMAIL_LINKS.libidoTrustpilotReview, ({ name, hi }) => ({
    subject: `${name ? `${name}, would` : "Would"} you tell others how Applied Psychometrics was for you?`,
    previewText:
      "Good or bad, an honest review helps the next person decide. It takes about two minutes.",
    blocks: [
      titleAccent("Would you share how Applied\nPsychometrics was ", "for you", "?", [34, 41]),
      lead(
        `${hi}\nYou got your full report a week ago. We’d like to know how it was.`,
        "Could you take two minutes to share your experience on Trustpilot? Honest reviews, good or bad, help others decide whether Applied Psychometrics is right for them."
      ),
      review({
        href: TRUSTPILOT,
        question: "How would you rate Applied Psychometrics?",
        hint: "Tap a star to start your review",
        label: "Write my review",
        // The page there names LoveIQ only, so the line says why.
        note: "Opens the Trustpilot page of LoveIQ, our other test. You sign in to post.",
      }),
      note(
        "Your privacy comes first",
        "Your review is public, so share only what you’re comfortable with. You don’t need to mention your results or your answers."
      ),
      aside(
        "We’re a small team in Berlin. Your words help someone who is unsure whether a test like this is for them."
      ),
    ],
    signedBy: {
      thanks: "With kindness,",
      team: "Your Applied Psychometrics team",
      line: undefined,
    },
  })),
};
