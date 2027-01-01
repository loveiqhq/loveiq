import { fromAddress, getMailer, sesKeysSet, type Mailer } from "@shared/emails/mailer";
import {
  EMAIL_FONT,
  escapeHtml,
  renderBrandFooterText,
  renderCtaButton,
  wrapEmailShell,
} from "@shared/emails/shared";
import { getEmailSiteUrl } from "@shared/emails/site-url";
import logger from "@shared/observability/logger";
import {
  GUIDES,
  GUIDE_GUARANTEE_DAYS,
  GUIDE_JOURNEY,
  GUIDE_OPEN_PATH,
  type GuideId,
} from "@features/guide-purchase/logic/journey";
import { resolveEmailOrigin } from "@features/pay-to-start/server/emails/confirmation";

/**
 * The email a guide's buyer gets once the payment is confirmed. Stripe's receipt cannot carry a
 * link; this one carries the private link that opens the guide in any browser (the open route sets
 * the purchase cookie there). Copy is a proposal, Fatih's to change.
 */

export function buildGuideOpenUrl(origin: string, guide: GuideId, token: string): string {
  return `${origin}${GUIDE_OPEN_PATH}?g=${guide}&t=${encodeURIComponent(token)}`;
}

export function guideConfirmationEmail({
  guide,
  amountText,
  openUrl,
  siteUrl,
}: {
  guide: GuideId;
  /** "€3.99": what was actually paid. */
  amountText: string;
  openUrl: string;
  siteUrl: string;
}) {
  const { name } = GUIDES[guide];
  const subject = `Your ${name.toLowerCase()} is open`;
  const previewText = "Keep this email: its button opens your guide on any device.";
  const days = GUIDE_GUARANTEE_DAYS;
  const paragraph = `margin:0 0 16px 0; font-family:${EMAIL_FONT}; font-size:17px; line-height:1.55; color:#000000;`;
  const safeAmount = escapeHtml(amountText);
  const safeProduct = escapeHtml(name);

  const bodyHtml = `
  <tr>
    <td style="padding:24px 32px 8px;">
      <h1 style="margin:0; font-family:${EMAIL_FONT}; font-size:26px; font-weight:600; line-height:1.35; color:#000000; letter-spacing:-0.3px;">
        Payment received. Your guide is open.
      </h1>
    </td>
  </tr>
  <tr>
    <td style="padding:16px 32px 0;">
      <p style="${paragraph}">Hi there,</p>
      <p style="${paragraph}">
        Thank you for your purchase: <strong style="font-weight:700;">${safeAmount}</strong> for the <strong style="font-weight:700;">${safeProduct}</strong>.
      </p>
      <p style="${paragraph}">
        Your guide is open in the browser you bought it in. Keep this email: its button opens your guide on any phone or computer, any time.
      </p>
      <p style="margin:0 0 24px 0; font-family:${EMAIL_FONT}; font-size:17px; line-height:1.55; color:#000000;">
        If the guide isn&rsquo;t right for you, reply to this email within ${days} days and we&rsquo;ll refund you in full.
      </p>
    </td>
  </tr>
  <tr>
    <td align="center" style="padding:8px 32px 24px;">
      ${renderCtaButton({ href: openUrl, label: "Open my guide" })}
    </td>
  </tr>
  <tr>
    <td align="center" style="padding:16px 32px 32px;">
      <p style="margin:0 0 12px 0; font-family:${EMAIL_FONT}; font-size:16px; line-height:1.55; color:#000000; text-align:center;">
        If anything gets in the way, reach out to us at
        <a href="mailto:hello@loveiq.org" style="color:#1a73e8; text-decoration:underline;">hello@loveiq.org</a>.
      </p>
      <p style="margin:0; font-family:${EMAIL_FONT}; font-size:16px; line-height:1.55; color:#000000; text-align:center;">
        With kindness,<br />Your LoveIQ team
      </p>
    </td>
  </tr>`;

  const html = wrapEmailShell({ bodyHtml, previewText, siteUrl, title: subject });

  const text = [
    subject,
    "",
    "Hi there,",
    "",
    `Thank you for your purchase: ${amountText} for the ${name}.`,
    "",
    "Your guide is open in the browser you bought it in. Keep this email: its link opens your guide on any phone or computer, any time.",
    "",
    `If the guide isn't right for you, reply to this email within ${days} days and we'll refund you in full.`,
    "",
    `Open my guide: ${openUrl}`,
    "",
    "If anything gets in the way, reach out to us at hello@loveiq.org.",
    "",
    "With kindness,",
    "Your LoveIQ team",
    ...renderBrandFooterText(),
  ].join("\n");

  return { subject, html, text };
}

let _resend: Mailer | null = null;
function getResend(): Mailer | null {
  if (!sesKeysSet()) return null;
  if (!_resend) _resend = getMailer();
  return _resend;
}

/**
 * Send it. Never throws: the payment is confirmed whether or not the mail goes out. The caller
 * tells #ops when it did not go, since it is the buyer's way back in from another browser.
 */
export async function sendGuideConfirmationEmail({
  guide,
  amountText,
  email,
  origin,
  purchaseId,
  token,
}: {
  guide: GuideId;
  amountText: string;
  email: string;
  /** The origin stamped on the Stripe session (see `resolveEmailOrigin`). */
  origin: string | null;
  purchaseId: number;
  token: string;
}): Promise<boolean> {
  const resend = getResend();
  if (!resend) {
    logger.warn({ purchaseId }, "guide purchase: SES keys missing, confirmation not sent");
    return false;
  }
  const tpl = guideConfirmationEmail({
    guide,
    amountText,
    openUrl: buildGuideOpenUrl(resolveEmailOrigin(origin), guide, token),
    siteUrl: getEmailSiteUrl(),
  });
  try {
    const { error } = await Promise.race([
      resend.emails.send({
        from: fromAddress(),
        to: email,
        replyTo: process.env.RESEND_REPLY_TO || "hello@loveiq.org",
        subject: tpl.subject,
        html: tpl.html,
        text: tpl.text,
        tags: [
          { name: "template", value: "guide_confirmation" },
          { name: "journey", value: GUIDE_JOURNEY },
          { name: "email", value: "guide_confirmation" },
        ],
      }),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error("Email send timeout")), 8_000)
      ),
    ]);
    if (error) {
      logger.error(
        { error, purchaseId, slack: false },
        "guide purchase: confirmation email failed"
      );
      return false;
    }
    logger.info({ purchaseId }, "guide purchase: confirmation email sent");
    return true;
  } catch (err) {
    logger.error({ err, purchaseId, slack: false }, "guide purchase: confirmation email error");
    return false;
  }
}
