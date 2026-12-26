import { sendReportPaidEmail } from "./emails";
import { contactFor } from "./store";

/**
 * The email a reader gets once their payment opens the full Libido Blueprint report. This is the
 * one place it goes out from: the first payment's effects (server/confirm.ts) call it once per
 * payment, after the payment is confirmed, and never for a refund or an expired checkout.
 *
 * The email itself is `sendReportPaidEmail` in server/emails.ts (behind LIBIDO_BLUEPRINT_EMAILS), to
 * the details screen's address (libido_blueprint_contact by `responseId`), else Stripe's. Not the
 * private link: only its sha256 is stored, so the email can say where the report is but not open it.
 */
export interface LibidoUnlockedEmail {
  paymentId: string;
  responseId: string;
  /** The address the buyer typed on Stripe's page, lower case; may differ from the contact's. */
  stripeEmail: string | null;
  /** What was paid, in cents, and its currency (upper case). */
  amountCents: number;
  currency: string;
  /** The site the checkout was made on, for the email's links. */
  origin: string | null;
  isTest: boolean;
}

export async function sendLibidoUnlockedEmail(email: LibidoUnlockedEmail): Promise<void> {
  // The details screen's address first: it's the one the first email (with the link) went to.
  const contact = await contactFor(email.responseId);
  const to = contact?.email ?? email.stripeEmail;
  if (!to) return;
  const amountText = new Intl.NumberFormat("en-IE", {
    style: "currency",
    currency: email.currency || "EUR",
  }).format(email.amountCents / 100);
  await sendReportPaidEmail({
    to,
    name: contact?.name ?? null,
    amountText,
    responseId: email.responseId,
  });
}
