/** The paid email (server/unlockedEmail.ts): its amount as Stripe counts it, and who gets it. */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@features/libido-blueprint/server/emails", () => ({
  sendReportPaidEmail: vi.fn(async () => true),
}));
const LINK = "/libido-blueprint/report/abc123abc123abc123abc123";
const MIA = { email: "mia@example.com", name: "Mia", newsletter_optin: true };
vi.mock("@features/libido-blueprint/server/store", () => ({
  contactFor: vi.fn(async () => MIA),
  reportPathOf: vi.fn(async () => LINK),
}));

import { sendReportPaidEmail } from "@features/libido-blueprint/server/emails";
import { contactFor, reportPathOf } from "@features/libido-blueprint/server/store";
import { sendLibidoUnlockedEmail } from "@features/libido-blueprint/server/unlockedEmail";

const mail = (stripeEmail: string | null, amountCents = 699, currency = "EUR") =>
  sendLibidoUnlockedEmail({ responseId: "r1", stripeEmail, amountCents, currency });
const amountOf = async (amountCents: number, currency: string) => {
  await mail(null, amountCents, currency);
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
    // Hundredths of a forint are no longer in use, but Stripe can charge them.
    [271_235, "HUF", "HUF 2,712.35"],
    [271_200, "HUF", "HUF 2,712"],
  ])("%i in %s is %s", async (amount, currency, text) => {
    expect(await amountOf(amount, currency)).toBe(text);
  });
});

describe("who gets the paid email", () => {
  const sentTo = () =>
    vi.mocked(sendReportPaidEmail).mock.calls.map(([a]) => [a.to, a.name, a.reportPath]);

  it("the reader alone, when they paid under the same address", async () => {
    vi.mocked(contactFor).mockResolvedValueOnce({ ...MIA, email: "Mia@example.com" });
    expect(await mail("mia@example.com")).toBe(true);
    expect(sentTo()).toEqual([["Mia@example.com", "Mia", LINK]]);
  });

  it("the buyer too, under another address: the order is theirs, the reader's name and link are not", async () => {
    expect(await mail("partner@example.com")).toBe(true);
    expect(sentTo()).toEqual([
      ["mia@example.com", "Mia", LINK],
      ["partner@example.com", null, null],
    ]);
  });

  it("knows the reader's own yes to hints, and marks the other buyer's copy, who gave none", async () => {
    await mail("partner@example.com");
    vi.mocked(contactFor).mockResolvedValueOnce({ ...MIA, newsletter_optin: false });
    await mail(null);
    expect(
      vi.mocked(sendReportPaidEmail).mock.calls.map(([a]) => [a.to, a.hints, a.payer ?? false])
    ).toEqual([
      ["mia@example.com", true, false],
      ["partner@example.com", false, true],
      ["mia@example.com", false, false],
    ]);
  });

  it("the reader even without the link: the order has to be confirmed either way", async () => {
    vi.mocked(reportPathOf).mockResolvedValueOnce(null).mockRejectedValueOnce(new Error("down"));
    expect(await mail(null)).toBe(true);
    expect(await mail(null)).toBe(true);
    expect(sentTo()).toEqual([
      ["mia@example.com", "Mia", null],
      ["mia@example.com", "Mia", null],
    ]);
  });

  it("says when it went to nobody", async () => {
    vi.mocked(sendReportPaidEmail).mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    expect(await mail("partner@example.com")).toBe(true);
    vi.mocked(sendReportPaidEmail).mockResolvedValueOnce(false);
    expect(await mail(null)).toBe(false);
    vi.mocked(contactFor).mockResolvedValueOnce(null);
    expect(await mail(null)).toBe(false);
  });
});
