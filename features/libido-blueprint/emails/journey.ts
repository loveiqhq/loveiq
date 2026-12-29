/**
 * The words of the Libido Blueprint's emails, on Mark's boards of 29 Dec 2026.
 *
 * Two rules hold for all of them. An inbox list shows the subject and the preview text to whoever
 * looks at the screen, so neither names the topic. And no email says what the reader answered or
 * what the report found: that stays behind the private link.
 */
import { eur } from "@features/email-journeys/emails/facts";
import { e, hiLine, type KitEmail } from "@features/email-journeys/emails/kit";
import { CHOOSE_PRICE_CUSTOM_MIN_CENTS } from "@features/report/logic/choosePrice";
import { EMAIL_LINKS, tagEmailLink } from "@shared/emails/email-link";
import { COMPANY_SITE } from "@shared/env/company-site";

import { SURVEY_MINUTES } from "../logic/items";
import {
  body,
  companyEmail,
  cta,
  hiddenTurnOn,
  inside,
  invite,
  lead,
  progress,
  questions,
  smallPrint,
  testOrigin,
  title,
  titleEnd,
} from "./kit";

/** The lowest price the paywall takes. */
const MIN_PRICE = eur(CHOOSE_PRICE_CUSTOM_MIN_CENTS);

const KEEP = "Keep this email. Your link brings you back to your report.";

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
export function reportReadyEmail(a: { name: string | null; reportUrl: string }): KitEmail {
  const name = greetingName(a.name);
  return companyEmail({
    subject: name ? `${name}, your report is ready` : "Your report is ready",
    previewText: "Start reading for free. The rest opens at a price you choose.",
    blocks: [
      titleEnd("Your report is ready.", "Start reading for free."),
      lead(
        `${hiLine(name)}\nYou answered some very personal questions, which took honesty.\nIt shows in your result.`
      ),
      body(
        "We read the pattern in your answers: what switches your libido on and off, where your desire is going right now, and what might be behind it.",
        "The first part of your report is free: **your profile and how your libido works**. The full report opens at a price you choose.\nThe full report goes further: your turn-ons and turn-offs, what’s behind them, and **your next step**."
      ),
      hiddenTurnOn(),
      cta(tagEmailLink(a.reportUrl, EMAIL_LINKS.libidoReportReady), "Read my free report", [KEEP]),
      progress([
        { state: "done", title: "Take the survey", detail: "Done, your answers are in" },
        {
          state: "done",
          title: "Get your free report",
          detail: "Your profile, how your libido works and where your desire goes",
        },
        {
          state: "next",
          title: "Unlock the full report",
          detail: `At a price you choose, from ${MIN_PRICE}`,
        },
      ]),
      inside(),
    ],
    reason: "You get this email because you finished the test.",
  });
}

/**
 * C1: the full report, once it is paid. Also the contract's written confirmation (§ 312f BGB). The
 * buyer's right of withdrawal ends only once they have it, with their consent and what they
 * confirmed at checkout (§ 356 (6) no. 2): a new design keeps `order` and `consent` word for word.
 *
 * `reportUrl` is null in the copy for a buyer who paid under another address (the order is theirs,
 * the report may not be), and for a report whose link can't be made again.
 */
export function reportPaidEmail(a: {
  name: string | null;
  amountText: string;
  reportUrl: string | null;
}): KitEmail {
  const name = greetingName(a.name);
  const tag = (url: string) => tagEmailLink(url, EMAIL_LINKS.libidoReportPaid);
  const order = `Your order: the full report of the Libido Blueprint, ${a.amountText} with all taxes included. You pay once, and there’s no subscription. The seller is Applied Psychometrics UG (haftungsbeschränkt), Hasenheide 62, 10967 Berlin, Germany.`;
  const consent =
    "At checkout, you asked us to open it straight away, before the 14 days to withdraw were over. You also confirmed that you knew this ends your right of withdrawal.";
  const terms = [
    { label: "terms & conditions", url: tag(`${COMPANY_SITE}/terms`) },
    { label: "digital content terms", url: tag(`${COMPANY_SITE}/subscription-terms`) },
  ];
  const receipt = smallPrint(
    [
      e(order),
      `${consent} Our ${terms.map((t) => `<a href="${e(t.url)}" style="color:#6b5b95;">${e(t.label)}</a>`).join(" and ")} apply.`,
    ],
    [order, consent, terms.map((t) => `Our ${t.label}: ${t.url}`).join("\n")]
  );
  const reason = "You get this email because you bought the full report.";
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
        receipt,
      ],
      reason,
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
      cta(tag(a.reportUrl), "Open my full report", [KEEP]),
      invite({
        heading: "Invite two people you trust",
        body: "Some of the best conversations start with “this part sounds like me”. They take the test and get their own report. Yours stays private: they don’t see what it says.",
        tag,
      }),
      questions(),
      receipt,
    ],
    reason,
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
