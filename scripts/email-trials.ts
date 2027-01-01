/**
 * Trial sends of the email journeys' emails (features/email-journeys) and of newsletter email 4
 * (features/newsletter): each one as a reader gets it, with sample data and a trial notice on
 * top, to team addresses only. Mark reviews a trial of every new or redesigned email before its
 * switch goes on (#all-loveiq, 6 Nov 2026).
 *
 *   npx tsx scripts/email-trials.ts --to ec@loveiq.org,mo@loveiq.org             # dry run
 *   npx tsx scripts/email-trials.ts --to ec@loveiq.org --only i2,c1 --send      # sends
 *   … --as-sent: without the notice on top, to compare with the board. Only the subject says "Trial".
 *   npx tsx scripts/email-trials.ts --to ec@loveiq.org --libido --send           # the Libido Blueprint's
 *
 * Needs SES_ACCESS_KEY_ID and SES_SECRET_ACCESS_KEY in the environment (`set -a; . ./.env.local; set +a`). Staging's
 * keys also need SES_CONFIGURATION_SET=loveiq-staging, the only set they may send with. Refuses any
 * address outside @loveiq.org. Links are sample links: they show the real shape and open no
 * real report. Tagged `stage=trial` with no submission, so no metric counts them.
 *
 * Images load from www.loveiq.org. An email whose images aren't on production yet (newsletter
 * email 4 until the guide goes live) needs EMAIL_IMAGE_BASE_URL set to a public copy of /public
 * for its trial, such as the staging commit on raw.githubusercontent.com.
 */

import { readFileSync } from "node:fs";

import { fromAddress, getMailer, sesKeysSet } from "@shared/emails/mailer";
import { CARD_TOP, type KitEmail } from "@features/email-journeys/emails/kit";
import {
  giftEmail,
  giftUnopenedEmail,
  reportReadyEmail,
  whatPriceOpensEmail,
} from "@features/email-journeys/emails/free-funnel";
import {
  backIntoReportEmail,
  coreUnlockedEmail,
  fullUnlockedEmail,
  inviteReminderOneEmail,
  inviteReminderTwoEmail,
  withShareOpen,
} from "@features/email-journeys/emails/purchase";
import {
  fifteenMinutesEmail,
  lastSurveyReminderEmail,
  paymentReceivedEmail,
  surveyWaitingEmail,
} from "@features/email-journeys/emails/pay-to-start";
import {
  surveyPausedEmail,
  surveyStillSavedEmail,
} from "@features/email-journeys/emails/survey-reminders";
import { choosePriceEmail, priceReminderEmail } from "@features/email-journeys/emails/choose-price";
import {
  chapterTeaserEmail,
  chapterTeaserFor,
  creditReminderEmail,
  restOfReportEmail,
} from "@features/email-journeys/emails/core-archetype";
import { getOfferDefinition } from "@features/pay-to-start/logic/offer";
import { GUIDE_LANDING_PATH } from "@features/guide-purchase/logic/journey";
import {
  FOLLOW_UP_EMAILS,
  reportPaidEmail,
  reportReadyEmail as libidoReadyEmail,
  retakeReminderEmail,
} from "@features/libido-blueprint/emails/journey";
import { stateOfDesireEmail } from "@features/libido-blueprint/emails/state-of-desire";
import { FOLLOW_UPS, rule, type FollowUp } from "@features/libido-blueprint/logic/journey";
import { FROM as COMPANY_SENDER, FROM_FOUNDERS } from "@features/libido-blueprint/server/emails";
import { reportTextsFromRows } from "@features/libido-blueprint/server/store";
import { bodyConfidenceEmail } from "@features/newsletter/emails/series";
import { SENDER_NAME, SERIES } from "@features/newsletter/logic/catalog";
import { MAIN_LINK, newsletterLink } from "@features/newsletter/logic/links";
import { EMAIL_LINKS, tagEmailLink } from "@shared/emails/email-link";
import { campaignLabel } from "@shared/emails/unsubscribe-token";
import { COMPANY_SITE } from "@shared/env/company-site";
import { escapeHtml } from "@shared/format/html-escape";

const SITE = "https://www.loveiq.org";
/** The guide's landing page lives here until it's on production. */
const STAGING = "https://staging.loveiq.org";
const NL4 = SERIES.find((s) => s.step === 4)!;
const UNSUB = `${SITE}/unsubscribe?trial=1`;
const report = (link: (typeof EMAIL_LINKS)[keyof typeof EMAIL_LINKS]) =>
  tagEmailLink(`${SITE}/report/trial-sample?from=email`, link);
const survey = (link: (typeof EMAIL_LINKS)[keyof typeof EMAIL_LINKS]) =>
  tagEmailLink(`${SITE}/survey`, link);
const continueLink = (link: (typeof EMAIL_LINKS)[keyof typeof EMAIL_LINKS]) =>
  tagEmailLink(`${SITE}/sexual-archetype/continue?t=trial-sample`, link);

interface Trial {
  key: string;
  code: string;
  name: string;
  when: string;
  build: () => KitEmail;
  /** The sender's name readers see, when it isn't LoveIQ's (the newsletter's "Marcus at LoveIQ"). */
  fromName?: string;
  /** The whole sender, for an email that isn't LoveIQ's. */
  from?: string;
  /** The notice's last line, when the sample links line doesn't fit. */
  note?: string;
}

/** Every email, in the canvas's order, with when it goes out. */
export const TRIALS: Trial[] = [
  {
    key: "s2-199",
    code: "S2",
    name: "Payment received (€1.99)",
    when: "Pay to start: the moment the payment is confirmed, survey not started.",
    build: () =>
      paymentReceivedEmail({
        offer: "pre",
        continueUrl: continueLink(EMAIL_LINKS.payToStart),
        siteUrl: SITE,
        unsubscribeUrl: UNSUB,
      }),
  },
  {
    key: "s2-2999",
    code: "S2",
    name: "Payment received (€29.99)",
    when: "Pay to start: the moment the payment is confirmed, survey not started.",
    build: () =>
      paymentReceivedEmail({
        offer: "full",
        continueUrl: continueLink(EMAIL_LINKS.payToStart),
        siteUrl: SITE,
        unsubscribeUrl: UNSUB,
      }),
  },
  {
    key: "s3",
    code: "S3",
    name: "Your survey is waiting",
    when: "Pay to start: 24 h after paying, if the survey hasn't started.",
    build: () =>
      surveyWaitingEmail({
        offer: "pre",
        continueUrl: continueLink(EMAIL_LINKS.ptsSurveyWaiting),
        siteUrl: SITE,
        unsubscribeUrl: UNSUB,
      }),
  },
  {
    key: "s4",
    code: "S4",
    name: "Fifteen minutes, whenever suits you",
    when: "Pay to start: day 2, still not started, after S3.",
    build: () =>
      fifteenMinutesEmail({
        offer: "pre",
        continueUrl: continueLink(EMAIL_LINKS.ptsFifteenMinutes),
        siteUrl: SITE,
        unsubscribeUrl: UNSUB,
      }),
  },
  {
    key: "s5",
    code: "S5",
    name: "One last reminder",
    when: "Pay to start: day 4, still not started, after S4. The last one.",
    build: () =>
      lastSurveyReminderEmail({
        offer: "pre",
        continueUrl: continueLink(EMAIL_LINKS.ptsLastReminder),
        siteUrl: SITE,
        unsubscribeUrl: UNSUB,
        daysSincePayment: 4,
      }),
  },
  {
    key: "r1",
    code: "R1",
    name: "Survey paused",
    when: "1 h after a reader stops the survey (free survey).",
    build: () =>
      surveyPausedEmail({
        firstName: "Alex",
        answered: 37,
        resumeUrl: survey(EMAIL_LINKS.surveyPaused),
        siteUrl: SITE,
        unsubscribeUrl: UNSUB,
      }),
  },
  {
    key: "r1-pts",
    code: "R1",
    name: "Survey paused (pay to start)",
    when: "1 h after a buyer stops the survey, to the address they paid with.",
    build: () =>
      surveyPausedEmail({
        firstName: "Alex",
        answered: 37,
        resumeUrl: continueLink(EMAIL_LINKS.ptsSurveyPaused),
        siteUrl: SITE,
        unsubscribeUrl: UNSUB,
        paidOffer: "pre",
        paidCents: getOfferDefinition("pre").defaultPriceCents,
      }),
  },
  {
    key: "r2",
    code: "R2",
    name: "Your answers are still saved",
    when: "Day 2 after the last saved answer, after R1, still not finished. The last one.",
    build: () =>
      surveyStillSavedEmail({
        firstName: "Alex",
        answered: 37,
        resumeUrl: survey(EMAIL_LINKS.surveyPaused2),
        siteUrl: SITE,
        unsubscribeUrl: UNSUB,
      }),
  },
  {
    key: "r2-pts",
    code: "R2",
    name: "Your answers are still saved (pay to start)",
    when: "Day 2 after the buyer's last saved answer, after R1, to the paid address.",
    build: () =>
      surveyStillSavedEmail({
        firstName: "Alex",
        answered: 37,
        resumeUrl: continueLink(EMAIL_LINKS.ptsSurveyPaused2),
        siteUrl: SITE,
        unsubscribeUrl: UNSUB,
        paidOffer: "pre",
      }),
  },
  {
    key: "i1",
    code: "I1",
    name: "Your report is ready",
    when: "The moment a reader the gate will stop submits the survey. Choose your price is on: €0 first.",
    build: () =>
      reportReadyEmail({
        firstName: "Alex",
        reportUrl: report(EMAIL_LINKS.reportReady),
        siteUrl: SITE,
        unsubscribeUrl: UNSUB,
        choosePrice: true,
      }),
  },
  {
    key: "i2",
    code: "I2",
    name: "What €1.99 opens",
    when: "3 h after I1, if they still haven't paid.",
    build: () =>
      whatPriceOpensEmail({
        firstName: "Alex",
        reportUrl: report(EMAIL_LINKS.whatPriceOpens),
        siteUrl: SITE,
        unsubscribeUrl: UNSUB,
      }),
  },
  {
    key: "i3",
    code: "I3",
    name: "Core Archetype gift (E07)",
    when: "Day 1 after the survey, to the gift group (80%) of readers who didn't pay.",
    build: () =>
      giftEmail({
        firstName: "Alex",
        reportUrl: report(EMAIL_LINKS.initialGift),
        siteUrl: SITE,
        unsubscribeUrl: UNSUB,
        answeredYesterday: true,
        surveyMinutes: 14,
      }),
  },
  {
    key: "i4",
    code: "I4",
    name: "Gift still unopened",
    when: "A day after I3, if they haven't opened their report since.",
    build: () =>
      giftUnopenedEmail({
        firstName: "Alex",
        reportUrl: report(EMAIL_LINKS.giftUnopened),
        siteUrl: SITE,
        unsubscribeUrl: UNSUB,
      }),
  },
  // Mark's Choose to Pay journey (7 Dec 2026): I3 and I4 again, without the gift.
  {
    key: "i3Price",
    code: "I3",
    name: "You choose the price",
    when: "A day after the survey, to readers the price page stopped who haven't chosen a price. While it's on, nobody gets the gift.",
    build: () =>
      choosePriceEmail({
        firstName: "Alex",
        reportUrl: report(EMAIL_LINKS.chooseYourPrice),
        siteUrl: SITE,
        unsubscribeUrl: UNSUB,
        answeredYesterday: true,
        surveyMinutes: 14,
      }),
  },
  {
    key: "i4Price",
    code: "I4",
    name: "Price reminder",
    when: "A day after You choose the price, if they still haven't chosen a price.",
    build: () =>
      priceReminderEmail({
        firstName: "Alex",
        reportUrl: report(EMAIL_LINKS.priceReminder),
        siteUrl: SITE,
        unsubscribeUrl: UNSUB,
        wroteYesterday: true,
      }),
  },
  {
    key: "u1",
    code: "U1",
    name: "Core Archetype unlocked (€1.99)",
    when: "The moment a reader pays €1.99, or a €1.99 pay-to-start buyer finishes the survey.",
    build: () =>
      coreUnlockedEmail({
        firstName: "Alex",
        reportUrl: report(EMAIL_LINKS.receipt),
        siteUrl: SITE,
        unsubscribeUrl: UNSUB,
      }),
  },
  // Mark's Choose to Pay journey (7 Dec 2026): after the Core Archetype, at any price chosen.
  {
    key: "u2",
    code: "U2",
    name: "The rest of your report",
    when: "3 hours after the Core Archetype opens, at any price chosen, €0 included. Not once they've bought the full report.",
    build: () =>
      restOfReportEmail({
        firstName: "Alex",
        reportUrl: report(EMAIL_LINKS.restOfYourReport),
        siteUrl: SITE,
        unsubscribeUrl: UNSUB,
      }),
  },
  {
    key: "u3",
    code: "U3",
    name: "A chapter from your full report",
    when: "A day after the Core Archetype opens. It quotes the reader's own Accelerators & Brakes (here a Spark Seeker's).",
    build: () =>
      chapterTeaserEmail({
        firstName: "Alex",
        reportUrl: report(EMAIL_LINKS.chapterTeaser),
        siteUrl: SITE,
        unsubscribeUrl: UNSUB,
        teaser: chapterTeaserFor("Spark Seeker")!,
      }),
  },
  {
    key: "u5",
    code: "U5",
    name: "Your €10 credit",
    when: "Five days after the Core Archetype opens, if they haven't bought the full report.",
    build: () =>
      creditReminderEmail({
        firstName: "Alex",
        reportUrl: report(EMAIL_LINKS.creditReminder),
        siteUrl: SITE,
        unsubscribeUrl: UNSUB,
      }),
  },
  {
    key: "c1",
    code: "C1",
    name: "Full report unlocked",
    when: "The moment a full-report purchase succeeds, or a €29.99 buyer finishes the survey.",
    build: () =>
      fullUnlockedEmail({
        firstName: "Alex",
        reportUrl: report(EMAIL_LINKS.receipt),
        shareUrl: withShareOpen(report(EMAIL_LINKS.receipt)),
        siteUrl: SITE,
        unsubscribeUrl: UNSUB,
      }),
  },
  {
    key: "c2",
    code: "C2",
    name: "Back into your report",
    when: "Day 1 after a full-report purchase.",
    build: () =>
      backIntoReportEmail({
        firstName: "Alex",
        reportUrl: report(EMAIL_LINKS.backIntoReport),
        siteUrl: SITE,
        unsubscribeUrl: UNSUB,
      }),
  },
  {
    key: "c3",
    code: "C3",
    name: "Invite reminder 1",
    when: "Day 3 after a full-report purchase, if they haven't invited anyone.",
    build: () =>
      inviteReminderOneEmail({
        firstName: "Alex",
        inviteUrl: tagEmailLink(
          `${SITE}/report/trial-sample?invite=1&from=email`,
          EMAIL_LINKS.inviteReminder1
        ),
        siteUrl: SITE,
        unsubscribeUrl: UNSUB,
      }),
  },
  {
    key: "c4",
    code: "C4",
    name: "Invite reminder 2",
    when: "Day 5, still no invite. The last invite reminder.",
    build: () =>
      inviteReminderTwoEmail({
        firstName: "Alex",
        inviteUrl: tagEmailLink(
          `${SITE}/report/trial-sample?invite=1&from=email`,
          EMAIL_LINKS.inviteReminder2
        ),
        siteUrl: SITE,
        unsubscribeUrl: UNSUB,
      }),
  },
  {
    key: "nl4",
    code: "NL4",
    name: "Newsletter email 4 · Body Confidence Guide",
    when: "Once, apart from the newsletter series: to everyone whose newest test picked “Feeling more confident in my own body”. Newsletter readers see this footer; everyone else gets only the unsubscribe link.",
    fromName: `${SENDER_NAME} at LoveIQ`,
    note: "Sample data (Alex). The button opens the guide’s landing page on staging until it goes live.",
    build: () =>
      bodyConfidenceEmail({
        siteUrl: SITE,
        firstName: "Alex",
        prefsUrl: `${SITE}/api/email-preferences/open?t=trial&from=topics`,
        unsubscribeUrl: `${SITE}/api/email-preferences/open?t=trial`,
        guideUrl: newsletterLink(`${STAGING}${GUIDE_LANDING_PATH}`, NL4.stage, MAIN_LINK),
        testedAt: "2026-11-03T10:00:00.000Z",
        timeZone: "Europe/Berlin",
        nowMs: Date.now(),
      }),
  },
];

const libidoReader = {
  name: "Alex",
  reportUrl: `${COMPANY_SITE}/libido-blueprint/report/trial-sample-trial-sample`,
  unsubscribeUrl: `${COMPANY_SITE}/api/libido-blueprint/unsubscribe?trial=1`,
};
/** The private rows U3's sample is written from: LIBIDO_TEXTS names their file. */
const libidoTexts = () =>
  process.env.LIBIDO_TEXTS
    ? reportTextsFromRows(JSON.parse(readFileSync(process.env.LIBIDO_TEXTS, "utf8")))
    : undefined;
/** By its label, "Libido Blueprint I2 · What the full report opens". */
const libido = (
  label: string,
  when: string,
  build: () => KitEmail,
  from = COMPANY_SENDER
): Trial => {
  const [code = "", name = ""] = label.replace("Libido Blueprint ", "").split(" · ");
  return {
    key: code.toLowerCase(),
    code: `Libido ${code}`,
    name,
    when,
    build,
    from,
  };
};
const libidoFollowUps = (after: "survey" | "payment") =>
  (Object.keys(FOLLOW_UPS) as FollowUp[])
    .filter((email) => rule(email).after === after)
    .map((email) => {
      const { hours } = rule(email);
      const days = hours / 24;
      const time = days < 1 ? `${hours} hours` : `${days} day${days > 1 ? "s" : ""}`;
      return libido(
        campaignLabel(email),
        `${time} after the ${after}${after === "survey" ? ", while the report is locked" : ""}.`,
        () =>
          FOLLOW_UP_EMAILS[email]({
            ...libidoReader,
            yesterday: true,
            minutes: 12,
            texts: libidoTexts(),
            bookingUrl: `${SITE}/`,
          }),
        email === "libido_founder_call" ? FROM_FOUNDERS : undefined
      );
    });

/** The Libido Blueprint's (features/libido-blueprint/emails), in the order of Mark's board: --libido. */
export const LIBIDO_TRIALS: Trial[] = [
  libido(campaignLabel("libido_report_ready"), "At once, when the survey is in.", () =>
    libidoReadyEmail(libidoReader)
  ),
  ...libidoFollowUps("survey"),
  libido(campaignLabel("libido_report_paid"), "At once, when the full report is paid.", () =>
    reportPaidEmail({ ...libidoReader, amountText: "€6.99" })
  ),
  ...libidoFollowUps("payment"),
  libido(
    campaignLabel("libido_state_of_desire"),
    "10 to 70 minutes after the survey, to a reader who ticked for the code.",
    () =>
      stateOfDesireEmail({
        ...libidoReader,
        code: "SOD5-SAMPLE",
        validUntil: new Date(Date.now() + 14 * 24 * 3_600_000),
        shopUrl: `${SITE}/`,
      })
  ),
  libido("RT · Retake reminder", "On the day the reader asked to be reminded.", () =>
    retakeReminderEmail(libidoReader)
  ),
];

/** Who a trial comes from: its own sender's name, as the newsletter's fromAs writes it, else LoveIQ. */
export function trialFrom(trial: Trial): string {
  if (trial.from) return trial.from;
  if (!trial.fromName) return fromAddress();
  const address = /<([^>]+)>/.exec(fromAddress())?.[1] ?? fromAddress();
  return `${trial.fromName.replace(/[^\p{L}\p{N} .'-]/gu, "")} <${address}>`;
}

/** The trial notice: which email, when it goes, and that the data and links are samples. */
export function withTrialNotice(
  trial: Trial,
  email: KitEmail,
  index: number,
  total: number
): KitEmail {
  const note = trial.note ?? "Sample data (Alex). Buttons open sample links, not a real report.";
  const textNote = trial.note ?? "Sample data (Alex). Links are sample links.";
  const notice = `<tr><td style="padding:16px 40px 0;"><div style="padding:12px 16px; border-radius:12px; background-color:#fff7e6; border:1px solid #f2d39b; font-family:Arial, Helvetica, sans-serif; font-size:13px; line-height:19px; color:#5c4410;"><strong>Trial ${index}/${total} · ${escapeHtml(trial.code)} · ${escapeHtml(trial.name)}</strong><br>${escapeHtml(trial.when)}<br>${escapeHtml(note)}</div></td></tr>`;
  if (!email.html.includes(CARD_TOP)) throw new Error(`${trial.key}: no card-top marker`);
  return {
    subject: `[Trial ${trial.code}] ${email.subject}`,
    html: email.html.replace(CARD_TOP, notice),
    text: `TRIAL ${index}/${total} · ${trial.code} · ${trial.name}\n${trial.when}\n${textNote}\n\n${email.text}`,
  };
}

function arg(name: string): string | null {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? (process.argv[i + 1] ?? null) : null;
}

async function main(): Promise<void> {
  const to = (arg("to") ?? "")
    .split(",")
    .map((a) => a.trim().toLowerCase())
    .filter(Boolean);
  if (to.length === 0) throw new Error("--to <addresses> is required");
  const outside = to.filter((a) => !/^[^@\s]+@loveiq\.org$/.test(a));
  if (outside.length) throw new Error(`team addresses only (@loveiq.org): ${outside.join(", ")}`);
  const only = (arg("only") ?? "")
    .split(",")
    .map((k) => k.trim())
    .filter(Boolean);
  const trials = process.argv.includes("--libido") ? LIBIDO_TRIALS : TRIALS;
  const unknown = only.filter((k) => !trials.some((t) => t.key === k));
  if (unknown.length)
    throw new Error(
      `unknown email: ${unknown.join(", ")} (keys: ${trials.map((t) => t.key).join(", ")})`
    );
  const picked = only.length ? trials.filter((t) => only.includes(t.key)) : trials;
  const send = process.argv.includes("--send");
  const asSent = process.argv.includes("--as-sent");
  const resend = send ? getMailer() : null;
  if (send && !sesKeysSet())
    throw new Error("SES_ACCESS_KEY_ID or SES_SECRET_ACCESS_KEY is not set");

  for (const [i, trial] of picked.entries()) {
    const built = trial.build();
    const noticed = withTrialNotice(trial, built, i + 1, picked.length);
    const email = asSent ? { ...built, subject: noticed.subject } : noticed;
    for (const address of to) {
      if (!resend) {
        console.log(`dry run · ${address} · ${email.subject} · ${Buffer.byteLength(email.html)} B`);
        continue;
      }
      const { data, error } = await resend.emails.send({
        from: trialFrom(trial),
        to: address,
        replyTo: process.env.RESEND_REPLY_TO || "hello@loveiq.org",
        subject: email.subject,
        html: email.html,
        text: email.text,
        tags: [
          { name: "template", value: "trial" },
          { name: "stage", value: "trial" },
        ],
      });
      console.log(
        error
          ? `FAILED · ${address} · ${email.subject} · ${error.message}`
          : `sent · ${address} · ${email.subject} · ${data?.id}`
      );
      await new Promise((r) => setTimeout(r, 600));
    }
  }
}

if (process.argv[1]?.endsWith("email-trials.ts")) {
  main().catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
