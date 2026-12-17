import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@shared/observability/logger", () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

const mockSend = vi.fn();
vi.mock("@shared/emails/mailer", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@shared/emails/mailer")>()),
  getMailer: () => ({ emails: { send: (...args: unknown[]) => mockSend(...args) } }),
}));

// S2's switch (features/email-journeys): off unless a test turns it on.
const mockSwitchOn = vi.fn(async (_key: string) => false);
vi.mock("@features/email-journeys/logic/catalog", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@features/email-journeys/logic/catalog")>()),
  isEmailSwitchOn: (key: string) => mockSwitchOn(key),
}));

import {
  buildContinueUrl,
  payToStartConfirmationEmail,
  resolveEmailOrigin,
  sendPayToStartConfirmationEmail,
} from "@features/pay-to-start/server/emails/confirmation";

const TOKEN = `rpp_${"d".repeat(32)}`;

describe("resolveEmailOrigin", () => {
  const originalSiteUrl = process.env.NEXT_PUBLIC_SITE_URL;
  afterEach(() => {
    if (originalSiteUrl === undefined) delete process.env.NEXT_PUBLIC_SITE_URL;
    else process.env.NEXT_PUBLIC_SITE_URL = originalSiteUrl;
  });

  it("keeps our own hosts, so a staging purchase links back to staging", () => {
    expect(resolveEmailOrigin("https://www.loveiq.org")).toBe("https://www.loveiq.org");
    expect(resolveEmailOrigin("https://staging.loveiq.org")).toBe("https://staging.loveiq.org");
  });

  it("allows localhost outside production, for a local sandbox walk", () => {
    expect(resolveEmailOrigin("http://localhost:3107")).toBe("http://localhost:3107");
  });

  it("falls back to the production site for anything else", () => {
    delete process.env.NEXT_PUBLIC_SITE_URL;
    for (const origin of [
      "https://evil.example",
      "http://www.loveiq.org",
      "https://loveiq.org.evil.example",
      "not a url",
      null,
    ]) {
      expect(resolveEmailOrigin(origin)).toBe("https://www.loveiq.org");
    }
  });
});

describe("the confirmation email", () => {
  it("links the button to the continue route with the token", () => {
    const url = buildContinueUrl("https://www.loveiq.org", TOKEN);
    expect(url).toBe(`https://www.loveiq.org/sexual-archetype/continue?t=${TOKEN}`);
    const tpl = payToStartConfirmationEmail({
      amountText: "€29.00",
      continueUrl: url,
      productName: "LoveIQ Survey & Report",
      siteUrl: "https://www.loveiq.org",
    });
    expect(tpl.html).toContain(`href="${url}"`);
    expect(tpl.text).toContain(url);
    expect(tpl.html).toContain("LoveIQ Survey &amp; Report");
    expect(tpl.text).toContain("€29.00 for the LoveIQ Survey & Report");
    expect(tpl.subject).toBe("Payment received: your survey is ready");
    expect(tpl.text).toContain("Start my survey");
  });

  it("tells a buyer whose survey is already done that the report is unlocked", () => {
    const url = buildContinueUrl("https://www.loveiq.org", TOKEN);
    const tpl = payToStartConfirmationEmail({
      amountText: "€29.00",
      continueUrl: url,
      productName: "LoveIQ Survey & Report",
      siteUrl: "https://www.loveiq.org",
      variant: "report",
    });
    expect(tpl.subject).toBe("Payment received: your report is unlocked");
    expect(tpl.html).toContain("Your report is unlocked.");
    expect(tpl.html).toContain(`href="${url}"`);
    expect(tpl.text).toContain(`Open my report: ${url}`);
    for (const body of [tpl.html, tpl.text]) {
      expect(body).not.toContain("Start my survey");
      expect(body).not.toContain("Take the survey");
      expect(body).not.toContain("stop halfway");
    }
  });

  // The initial report (EUR 1.99): what opens is the Core Archetype, with EUR 10 off the rest
  // (the Pre-Paywall board's E06), never "your full report".
  it("tells a buyer of the initial report what opens, and what the rest costs less", () => {
    const url = buildContinueUrl("https://www.loveiq.org", TOKEN);
    const survey = payToStartConfirmationEmail({
      amountText: "€1.99",
      continueUrl: url,
      offer: "pre",
      productName: "LoveIQ Survey & Initial Report",
      siteUrl: "https://www.loveiq.org",
    });
    expect(survey.subject).toBe("Payment received: your survey is ready");
    expect(survey.text).toContain("€1.99 for the LoveIQ Survey & Initial Report");
    expect(survey.text).toContain("your Core Archetype in full, and €10 off the full report");
    expect(survey.html).toContain("&euro;10 off the full report");
    expect(survey.text).toContain(`Start my survey: ${url}`);

    const report = payToStartConfirmationEmail({
      amountText: "€1.99",
      continueUrl: url,
      offer: "pre",
      productName: "LoveIQ Survey & Initial Report",
      siteUrl: "https://www.loveiq.org",
      variant: "report",
    });
    expect(report.subject).toBe("Payment received: your Core Archetype is unlocked");
    expect(report.text).toContain(`Open my report: ${url}`);
    for (const body of [survey.html, survey.text, report.html, report.text]) {
      expect(body).not.toContain("full report unlocks");
      expect(body).not.toContain("nothing more to pay");
    }
  });

  describe("sending", () => {
    beforeEach(() => {
      mockSend.mockReset();
      process.env.SES_ACCESS_KEY_ID = "test";
      process.env.SES_SECRET_ACCESS_KEY = "test";
    });
    afterEach(() => {
      delete process.env.SES_SECRET_ACCESS_KEY;
    });

    it("sends to the buyer, tagged as this journey", async () => {
      mockSend.mockResolvedValue({ error: null });
      const sent = await sendPayToStartConfirmationEmail({
        amountText: "€29.00",
        email: "buyer@example.com",
        entitlementId: 7,
        origin: "https://staging.loveiq.org",
        productName: "LoveIQ Survey & Report",
        token: TOKEN,
      });
      expect(sent).toBe(true);
      const payload = mockSend.mock.calls[0]?.[0] as Record<string, unknown>;
      expect(payload.to).toBe("buyer@example.com");
      expect(payload.tags).toEqual([
        { name: "template", value: "pts_confirmation" },
        { name: "journey", value: "pay_to_start" },
        { name: "offer", value: "full" },
        { name: "email", value: "pts_confirmation" },
      ]);
      expect(String(payload.html)).toContain(
        `https://staging.loveiq.org/sexual-archetype/continue?t=${TOKEN}`
      );
    });

    it.each([
      ["pre", "Payment received. Your survey is ready when you are"],
      ["full", "Payment received. Your full report is waiting for you."],
    ] as const)(
      "sends the redesigned S2 (%s) when its switch is on, tagged with its stage",
      async (offer, subject) => {
        mockSwitchOn.mockImplementation(async (key: string) => key === "s2");
        try {
          mockSend.mockResolvedValue({ error: null });
          await sendPayToStartConfirmationEmail({
            amountText: offer === "pre" ? "€1.99" : "€29.99",
            email: "buyer@example.com",
            entitlementId: 7,
            offer,
            origin: "https://www.loveiq.org",
            productName: "LoveIQ",
            token: TOKEN,
          });
          const payload = mockSend.mock.calls[0]?.[0] as {
            subject: string;
            html: string;
            tags: unknown;
          };
          expect(payload.subject).toBe(subject);
          expect(payload.html).toContain(
            `https://www.loveiq.org/sexual-archetype/continue?t=${TOKEN}`
          );
          expect(payload.html).toContain("Or paste this link into your browser");
          expect(payload.tags).toEqual([
            { name: "template", value: "pts_payment_received" },
            { name: "stage", value: "pts_payment_received" },
            { name: "journey", value: "pay_to_start" },
            { name: "offer", value: offer },
            { name: "email", value: "pts_confirmation" },
          ]);
        } finally {
          mockSwitchOn.mockImplementation(async () => false);
        }
      }
    );

    it("keeps today's email for a survey finished before the payment settled, switch or not", async () => {
      mockSwitchOn.mockImplementation(async () => true);
      try {
        mockSend.mockResolvedValue({ error: null });
        await sendPayToStartConfirmationEmail({
          amountText: "€29.99",
          email: "buyer@example.com",
          entitlementId: 7,
          origin: null,
          productName: "LoveIQ",
          token: TOKEN,
          variant: "report",
        });
        const payload = mockSend.mock.calls[0]?.[0] as { subject: string };
        expect(payload.subject).toBe("Payment received: your report is unlocked");
      } finally {
        mockSwitchOn.mockImplementation(async () => false);
      }
    });

    it("never throws, whatever Resend does", async () => {
      mockSend.mockRejectedValue(new Error("network"));
      expect(
        await sendPayToStartConfirmationEmail({
          amountText: "€29.00",
          email: "buyer@example.com",
          entitlementId: 7,
          origin: null,
          productName: "LoveIQ Survey & Report",
          token: TOKEN,
        })
      ).toBe(false);
    });
  });
});
