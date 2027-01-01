import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const send = vi.fn();

vi.mock("@shared/emails/mailer", () => ({
  getMailer: () => ({ emails: { send: (...args: unknown[]) => send(...args) } }),
  sesKeysSet: () => Boolean(process.env.SES_ACCESS_KEY_ID && process.env.SES_SECRET_ACCESS_KEY),
  fromAddress: () => "LoveIQ <hello@loveiq.org>",
}));

vi.mock("@shared/observability/logger", () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

import {
  buildGuideOpenUrl,
  guideConfirmationEmail,
  sendGuideConfirmationEmail,
} from "@features/guide-purchase/server/emails/confirmation";

const TOKEN = `gde_${"b".repeat(32)}`;
const OPEN = `https://www.loveiq.org/mira/guide/open?t=${TOKEN}`;

beforeEach(() => {
  send.mockReset();
  delete process.env.SES_ACCESS_KEY_ID;
  delete process.env.SES_SECRET_ACCESS_KEY;
});

afterEach(() => {
  delete process.env.SES_ACCESS_KEY_ID;
  delete process.env.SES_SECRET_ACCESS_KEY;
});

describe("guideConfirmationEmail", () => {
  it("says the guide is open, gives the private link and the 14-day promise", () => {
    const email = guideConfirmationEmail({
      guide: "body_confidence",
      amountText: "€3.99",
      openUrl: OPEN,
      siteUrl: "https://www.loveiq.org",
    });
    expect(email.subject).toBe("Your body confidence guide is open");
    for (const part of [email.html, email.text]) {
      expect(part).toContain("Body confidence guide");
      expect(part).toContain("14 days");
    }
    expect(email.html).toContain(`href="${OPEN}"`);
    expect(email.html).toContain("€3.99");
    expect(email.text).toContain(`Open my guide: ${OPEN}`);
    expect(email.text).toContain("€3.99");
  });

  it("names the novelty and play guide to its buyer", () => {
    const email = guideConfirmationEmail({
      guide: "novelty_play",
      amountText: "€3.99",
      openUrl: OPEN,
      siteUrl: "https://www.loveiq.org",
    });
    expect(email.subject).toBe("Your novelty and play guide is open");
    for (const part of [email.html, email.text]) {
      expect(part).toContain("Novelty and Play guide");
      expect(part.toLowerCase()).not.toContain("body confidence");
    }
  });

  it("escapes what it prints", () => {
    const email = guideConfirmationEmail({
      guide: "body_confidence",
      amountText: "<b>€3.99</b>",
      openUrl: OPEN,
      siteUrl: "https://www.loveiq.org",
    });
    expect(email.html).not.toContain("<b>€3.99</b>");
    expect(email.html).toContain("&lt;b&gt;");
  });
});

describe("buildGuideOpenUrl", () => {
  it("is the guides' open route with the token, and the guide a broken link falls back to", () => {
    expect(buildGuideOpenUrl("https://staging.loveiq.org", "body_confidence", TOKEN)).toBe(
      `https://staging.loveiq.org/mira/guide/open?g=body_confidence&t=${TOKEN}`
    );
    expect(buildGuideOpenUrl("https://staging.loveiq.org", "novelty_play", TOKEN)).toBe(
      `https://staging.loveiq.org/mira/guide/open?g=novelty_play&t=${TOKEN}`
    );
  });
});

describe("sendGuideConfirmationEmail", () => {
  const input = {
    guide: "novelty_play" as const,
    amountText: "€3.99",
    email: "buyer@example.com",
    origin: "https://staging.loveiq.org",
    purchaseId: 7,
    token: TOKEN,
  };

  it("reports false without a Resend key, and sends nothing", async () => {
    expect(await sendGuideConfirmationEmail(input)).toBe(false);
    expect(send).not.toHaveBeenCalled();
  });

  it("sends to the buyer, from the stamped origin, tagged as the guide", async () => {
    process.env.SES_ACCESS_KEY_ID = "test-key-id";
    process.env.SES_SECRET_ACCESS_KEY = "test-secret";
    send.mockResolvedValue({ data: { id: "e1" }, error: null });
    expect(await sendGuideConfirmationEmail(input)).toBe(true);
    const message = send.mock.calls[0][0] as {
      to: string;
      html: string;
      tags: Array<{ name: string; value: string }>;
    };
    expect(message.to).toBe("buyer@example.com");
    expect(message.html).toContain(
      `https://staging.loveiq.org/mira/guide/open?g=novelty_play&amp;t=${TOKEN}`
    );
    expect(message.tags).toEqual(
      expect.arrayContaining([
        { name: "journey", value: "guide" },
        { name: "email", value: "guide_confirmation" },
      ])
    );
  });

  it("falls back to the site's own address for an origin that is not ours", async () => {
    process.env.SES_ACCESS_KEY_ID = "test-key-id";
    process.env.SES_SECRET_ACCESS_KEY = "test-secret";
    send.mockResolvedValue({ data: { id: "e1" }, error: null });
    await sendGuideConfirmationEmail({ ...input, origin: "https://evil.example" });
    const message = send.mock.calls[0][0] as { html: string };
    expect(message.html).not.toContain("evil.example");
  });

  it("reports false when the mailer refuses or throws", async () => {
    process.env.SES_ACCESS_KEY_ID = "test-key-id";
    process.env.SES_SECRET_ACCESS_KEY = "test-secret";
    send.mockResolvedValue({ data: null, error: { message: "nope" } });
    expect(await sendGuideConfirmationEmail(input)).toBe(false);
    send.mockRejectedValue(new Error("down"));
    expect(await sendGuideConfirmationEmail(input)).toBe(false);
  });
});
