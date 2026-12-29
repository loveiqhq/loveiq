/** The paid email's amount (server/unlockedEmail.ts), as Stripe counts it in each currency. */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@features/libido-blueprint/server/emails", () => ({ sendReportPaidEmail: vi.fn() }));
vi.mock("@features/libido-blueprint/server/store", () => ({
  contactFor: vi.fn(async () => ({ email: "mia@example.com", name: "Mia" })),
}));

import { sendReportPaidEmail } from "@features/libido-blueprint/server/emails";
import { sendLibidoUnlockedEmail } from "@features/libido-blueprint/server/unlockedEmail";

const amountOf = async (amountCents: number, currency: string) => {
  await sendLibidoUnlockedEmail({
    paymentId: "p1",
    responseId: "r1",
    stripeEmail: null,
    amountCents,
    currency,
    origin: null,
    isTest: false,
  });
  return vi.mocked(sendReportPaidEmail).mock.lastCall?.[0].amountText.replace(/\u00a0/g, " ");
};

beforeEach(() => vi.clearAllMocks());

describe("the paid email's amount", () => {
  it.each([
    [699, "EUR", "€6.99"],
    [777, "USD", "US$7.77"],
    [1423, "BAM", "BAM 14.23"],
    // Stripe counts yen whole, and the króna in hundredths though it has none.
    [1200, "JPY", "JP¥1,200"],
    [110_000, "ISK", "ISK 1,100"],
  ])("%i in %s is %s", async (amount, currency, text) => {
    expect(await amountOf(amount, currency)).toBe(text);
  });
});
