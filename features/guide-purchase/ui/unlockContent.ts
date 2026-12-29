import {
  GUIDE_GUARANTEE_DAYS,
  GUIDES,
  guideEuros,
  type GuideId,
} from "@features/guide-purchase/logic/journey";

/** A line of a guide's "What's included"; `specialists`: only where its specialist finder shows. */
type Feature = { text: string; specialists?: true };
type WhyCard = { green?: string; lead?: string; emph: string; body: string };

const MONEY_BACK: WhyCard = {
  green: "Money-back guarantee.",
  emph: "Zero risk.",
  body: `If the guide isn’t right for you, reply to your confirmation email within ${GUIDE_GUARANTEE_DAYS} days and we’ll refund you in full.`,
};

/**
 * What each guide's paywall (/mira/guide/unlock, /guides/novelty-and-play/unlock) says about that
 * guide. The "What's included" lines are Mark's (the first guide's from his review of 7 Dec 2026,
 * the second's from its landing board of 28 Dec), and the landing page's offer shows the same
 * list. Mira is "your body confidence trained AI companion" wherever she's named (Mark, 7 Dec);
 * the second guide comes without her. The rest is proposed wording. Sales copy, none of the
 * guides' own words: safe for the browser.
 */
export const UNLOCK_GUIDE_COPY: Record<
  GuideId,
  {
    badge: string;
    /** The guide's own title, its second line in the brand gradient. */
    headline: { lead: string; emph: string };
    features: readonly Feature[];
    why: readonly WhyCard[];
  }
> = {
  body_confidence: {
    badge: GUIDES.body_confidence.name,
    headline: { lead: "Your guide to", emph: "more body confidence in sex" },
    features: [
      { text: "The science on low body confidence, explained simply" },
      { text: "Seven step-by-step practices to more body confidence" },
      { text: "Our top books and talks on how to gain more body confidence" },
      { text: "A specialist and therapist finder", specialists: true },
      { text: "Mira, your body confidence trained AI companion" },
    ],
    why: [
      MONEY_BACK,
      {
        lead: "Built on ",
        emph: "the research",
        body: "The guide draws on peer-reviewed studies and leading books on body image and sex, and names every source.",
      },
      {
        lead: "Small steps, ",
        emph: "from 2 minutes a day",
        body: "Seven short practices, alone or with a partner, in an order that builds week by week.",
      },
      {
        lead: "Mira, ",
        emph: "your body confidence trained AI companion",
        body: "She comes with the guide. Ask her about a practice, or about what comes up while you try it.",
      },
    ],
  },
  novelty_play: {
    badge: GUIDES.novelty_play.name,
    headline: { lead: "Your guide to", emph: "more novelty and play in sex" },
    features: [
      { text: "The science, in plain words" },
      { text: "Six step-by-step practices" },
      { text: "A four-week roadmap" },
      { text: "Our top books and talks" },
      { text: "A specialist finder", specialists: true },
    ],
    why: [
      MONEY_BACK,
      {
        lead: "Built on ",
        emph: "the research",
        body: "The guide draws on peer-reviewed studies and leading books on desire, novelty and play, and names every source.",
      },
      {
        lead: "Small steps, ",
        emph: "from 5 minutes",
        body: "Six practices, alone or with a partner, in an order that builds week by week.",
      },
    ],
  },
};

/**
 * What every guide's paywall says the same. The page is the EUR 1.99 report gate's
 * (features/report/ui/gate), so its parts say what the gate's say, for the guide. The guarantee
 * line is Mark's landing board's (PGF-Landing, 4 Dec), the card's badge his review's (5 Dec).
 */
export const UNLOCK_COPY = {
  back: "Back to the guide",
  card: {
    badge: "Your personalised Guide",
    title: "The full guide",
    description: "Opens here straight away, and on any device from the link we email you.",
    priceSuffix: "one time payment",
    cta: "Unlock now",
    guarantee: `${GUIDE_GUARANTEE_DAYS}-day money-back guarantee.`,
  },
  /**
   * Under the offer. The guide opens only for buyers (Mark, 8 Dec 2026), and a buyer on another
   * device has no cookie: their email's link opens it there too.
   */
  alreadyBought: "Already bought it? Use the link in your confirmation email.",
  paymentsLabel: "Guaranteed Safe & Secure Checkout",
  whyTitle: { lead: "Why get the ", emph: "full guide", tail: "?" },
  /** The sticky bar is the gate's own (GateStickyBar), its guarantee lines too; only its button reads here. */
  sticky: {
    cta: (priceCents: number) => `Unlock for ${guideEuros(priceCents)} now`,
  },
  checkout: {
    starting: "Opening secure checkout…",
    failed: "We couldn’t prepare secure checkout right now. Please try again.",
    unreachable: "We couldn’t reach Stripe right now. Please try again.",
    tooMany: "Too many attempts in a row. Please wait a minute and try again.",
    expired: "This page has expired. Please reload it and try again.",
  },
  /** Why the reader is here: the email's link didn't open the guide, or checkout was left. */
  notices: {
    invalid:
      "That link didn’t open the guide. Use the whole link from your confirmation email, or get the guide below.",
    refunded: "This purchase was refunded, so the guide is locked again.",
    unpaid:
      "Your payment hasn’t gone through yet. Once it has, the link in your email opens the guide.",
    error: "We couldn’t open the guide just now. Please try your link again in a moment.",
    cancelled: "Checkout was cancelled, so nothing was charged.",
  },
} as const;

export type UnlockNotice = keyof typeof UNLOCK_COPY.notices;

/** The notice a `?open=` (from the email's link) or `?checkout=cancelled` asks for, or null. */
export function unlockNoticeOf(query: {
  open?: string | string[];
  checkout?: string | string[];
}): UnlockNotice | null {
  if (query.checkout === "cancelled") return "cancelled";
  const open = query.open;
  return open === "invalid" || open === "refunded" || open === "unpaid" || open === "error"
    ? open
    : null;
}

/**
 * Every word on the page Stripe sends a guide's buyer back to (its `checkoutPath`), as pay to
 * start's return page says them.
 */
export const STATUS_COPY = {
  title: "Checkout status",
  back: "Back to the guide",
  verifying: "Verifying your payment…",
  received: "Payment received. Your guide opens as soon as it’s confirmed…",
  completeLead: "Payment complete.",
  completeRest: " Your guide is open. Taking you there now…",
  open: "Open my guide",
  tryAgain: "Try again",
  /** No session to ask about: the page can't know whether this reader paid. */
  missing:
    "We couldn’t find your checkout. If you paid, the link in your confirmation email opens the guide.",
  failed: "The payment didn’t go through, so nothing was charged.",
  refunded: "This payment was refunded, so it no longer opens the guide.",
  unknown:
    "We couldn’t find this checkout. If you paid, the link in your confirmation email opens the guide.",
  slow: "Your payment is still being confirmed. We’ll email you the moment it is; you can close this page.",
  error: "We couldn’t verify the payment. Please reload this page in a moment.",
} as const;
