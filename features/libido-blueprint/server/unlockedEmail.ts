import { sendReportPaidEmail } from "./emails";
import { contactFor, reportPathOf } from "./store";

/**
 * The email once a payment opens the full Libido Blueprint report: the reader's news, and the written
 * confirmation of the order that the buyer is owed. This is the one place it goes out from: the first
 * payment's effects (server/confirm.ts) call it once per payment, after the payment is confirmed, and
 * never for a refund or an expired checkout.
 *
 * The email itself is `sendReportPaidEmail` in server/emails.ts (behind LIBIDO_BLUEPRINT_EMAILS). It goes
 * to the details screen's address (libido_blueprint_contact by `responseId`), where the first email with
 * the link went, and to the buyer's if they typed another on Stripe's page: the order is theirs, the
 * reader's name and the private link aren't.
 */
export interface LibidoUnlockedEmail {
  responseId: string;
  /** The address the buyer typed on Stripe's page, lower case; may differ from the contact's. */
  stripeEmail: string | null;
  /** What was paid, in the currency's smallest unit, and that currency (upper case). */
  amountCents: number;
  currency: string;
}

/** Stripe counts these whole and all others we can meet in hundredths (docs.stripe.com/currencies). */
const WHOLE = /^(BIF|CLP|DJF|GNF|JPY|KMF|KRW|MGA|PYG|RWF|VND|VUV|XAF|XOF|XPF)$/;

/** Resolves to whether it went to anyone. */
export async function sendLibidoUnlockedEmail(email: LibidoUnlockedEmail): Promise<boolean> {
  const [contact, reportPath] = await Promise.all([
    contactFor(email.responseId),
    // The order has to be confirmed with or without the link.
    reportPathOf(email.responseId).catch(() => null),
  ]);
  const to: Omit<Parameters<typeof sendReportPaidEmail>[0], "amountText" | "responseId">[] = contact
    ? [{ to: contact.email, name: contact.name, reportPath, hints: contact.newsletter_optin }]
    : [];
  if (email.stripeEmail && email.stripeEmail !== contact?.email.toLowerCase())
    to.push({ to: email.stripeEmail, name: null, reportPath: null, hints: false, payer: true });
  const amount = email.amountCents / (WHOLE.test(email.currency) ? 1 : 100);
  const amountText = new Intl.NumberFormat("en-IE", {
    style: "currency",
    currency: email.currency || "EUR",
    // Some currencies are written without hundredths, which Stripe may still charge.
    minimumFractionDigits: Number.isInteger(amount) ? undefined : 2,
  }).format(amount);
  const sent = await Promise.all(
    to.map((who) => sendReportPaidEmail({ ...who, amountText, responseId: email.responseId }))
  );
  return sent.includes(true);
}
