/**
 * The Libido Blueprint's emails: nothing goes out unless LIBIDO_BLUEPRINT_EMAILS is on (staging sends
 * real email), the first carries the private link, names are escaped, and each send names its template.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const send = vi.fn().mockResolvedValue({ data: { id: "m1" }, error: null, headers: null });
vi.mock("@shared/emails/mailer", () => ({
  getMailer: () => ({ emails: { send } }),
  sesKeysSet: () => true,
}));
vi.mock("@shared/observability/logger", () => ({ default: { error: vi.fn(), info: vi.fn() } }));
const undeliverable = vi.hoisted(() => vi.fn(async (_email: string) => false));
vi.mock("@shared/emails/suppression", () => ({ isUndeliverable: undeliverable }));

import {
  reportPaidEmail,
  reportReadyEmail,
  retakeReminderEmail,
  sendReportPaidEmail,
  sendReportReadyEmail,
  sendRetakeReminderEmail,
} from "@features/libido-blueprint/server/emails";

const READY = {
  to: "mia@example.com",
  name: "Mia",
  reportPath: "/libido-blueprint/report/abc123abc123abc123abc123",
  responseId: "r1",
};

beforeEach(() => send.mockClear());
afterEach(() => vi.unstubAllEnvs());

describe("Libido Blueprint emails", () => {
  it("send nothing unless LIBIDO_BLUEPRINT_EMAILS is on", async () => {
    expect(await sendReportReadyEmail(READY)).toBe(false);
    expect(
      await sendReportPaidEmail({ to: "a@b.co", name: null, amountText: "€6.99", responseId: "r1" })
    ).toBe(false);
    expect(send).not.toHaveBeenCalled();
  });

  it("send nothing to an address that bounced hard or marked our mail as spam", async () => {
    vi.stubEnv("LIBIDO_BLUEPRINT_EMAILS", "true");
    undeliverable.mockResolvedValueOnce(true).mockResolvedValueOnce(true);
    expect(await sendReportReadyEmail(READY)).toBe(false);
    expect(
      await sendReportPaidEmail({ to: "a@b.co", name: null, amountText: "€6.99", responseId: "r1" })
    ).toBe(false);
    expect(send).not.toHaveBeenCalled();
    expect(undeliverable).toHaveBeenCalledWith("mia@example.com");
  });

  it("the first email carries the private link, from Applied Psychometrics, tagged", async () => {
    vi.stubEnv("LIBIDO_BLUEPRINT_EMAILS", "true");
    expect(await sendReportReadyEmail(READY)).toBe(true);
    const [payload] = send.mock.calls[0]!;
    expect(payload.to).toBe("mia@example.com");
    expect(payload.from).toBe("Applied Psychometrics <hello@appliedpsychometrics.org>");
    // Nobody reads that address: an answer goes to our own inbox.
    expect(payload.replyTo).toBe("hello@loveiq.org");
    const link = "https://www.loveiq.org/libido-blueprint/report/abc123abc123abc123abc123";
    expect(payload.html).toContain(link);
    expect(payload.text).toContain(link);
    expect(payload.tags).toEqual([
      { name: "template", value: "libido_report_ready" },
      { name: "journey", value: "libido_blueprint" },
      { name: "sub", value: "r1" },
    ]);
  });

  it("its link says the visit came from this email", () => {
    const { html, text } = reportReadyEmail({ name: null, reportUrl: "https://x.org/r/abc" });
    const tags = "?utm_source=email&utm_medium=report&utm_campaign=libido_report_ready";
    expect(text).toContain(`https://x.org/r/abc${tags}`);
    expect(html).toContain(`href="https://x.org/r/abc${tags.replaceAll("&", "&amp;")}"`);
  });

  it("the retake reminder: a discreet subject, the test's own link, and never the report's", async () => {
    vi.stubEnv("LIBIDO_BLUEPRINT_EMAILS", "true");
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://www.loveiq.org");
    expect(
      await sendRetakeReminderEmail({ to: "mia@example.com", name: "Mia", responseId: "r1" })
    ).toBe(true);
    const [payload] = send.mock.calls[0]!;
    // An inbox list shows both to anyone looking at the screen.
    expect(`${payload.subject} ${retakeReminderEmail({ name: null }).previewText}`).not.toMatch(
      /libido|desire|sex/i
    );
    for (const part of [payload.html, payload.text]) {
      expect(part).toContain("Hi Mia,");
      expect(part).toContain("https://www.loveiq.org/libido-blueprint?utm_source=email");
      expect(part).toContain("utm_campaign=libido_retake_reminder");
      expect(part).not.toContain("/report/");
    }
    expect(payload.tags).toEqual([
      { name: "template", value: "libido_retake_reminder" },
      { name: "journey", value: "libido_blueprint" },
      { name: "sub", value: "r1" },
    ]);
  });

  it("on production both links open the test on the company's own site", async () => {
    vi.stubEnv("LIBIDO_BLUEPRINT_EMAILS", "true");
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("DEPLOY_ENV", "production");
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://www.loveiq.org");
    await sendReportReadyEmail(READY);
    await sendRetakeReminderEmail({ to: "mia@example.com", name: "Mia", responseId: "r1" });
    const [ready, reminder] = send.mock.calls.map(([payload]) => payload);
    for (const part of [ready.html, ready.text])
      expect(part).toContain(`https://appliedpsychometrics.org${READY.reportPath}`);
    for (const part of [reminder.html, reminder.text])
      expect(part).toContain("https://appliedpsychometrics.org/libido-blueprint?utm_source=email");
  });

  it("escapes a name, and greets without one", () => {
    // Markup never reaches the email: not a name, so it greets "there".
    expect(reportReadyEmail({ name: "<b>x</b>", reportUrl: "https://x" }).html).toContain(
      "Hi there,"
    );
    expect(reportReadyEmail({ name: "Mia", reportUrl: "https://x" }).html).toContain("Hi Mia,");
    expect(reportReadyEmail({ name: null, reportUrl: "https://x" }).html).toContain("Hi there,");
  });

  it("the paid email names the amount and where the link is, never a token", () => {
    const e = reportPaidEmail({ name: null, amountText: "€6.99" });
    expect(e.html).toContain("€6.99");
    expect(e.text).toContain("the email we sent when you finished the survey");
    expect(e.html).not.toMatch(/report\/[A-Za-z0-9_-]{20,}/);
  });

  // § 356 (6) no. 2 d with § 312f (2) and (3) BGB: the 14-day right of withdrawal ends only once the
  // buyer has this confirmation in their hands.
  it("the paid email confirms the order, and that opening it straight away ended the right of withdrawal", () => {
    const e = reportPaidEmail({ name: null, amountText: "€6.99" });
    for (const part of [e.html.replace(/<[^>]+>/g, "").replace(/\s+/g, " "), e.text]) {
      // Not "including VAT": a buyer outside the EU pays none.
      expect(part).toContain(
        "the full report of the Libido Blueprint, €6.99 with all taxes included"
      );
      expect(part).toContain("Applied Psychometrics UG (haftungsbeschränkt), Hasenheide 62");
      expect(part).toContain(
        "you asked us to open it straight away, before the 14 days to withdraw"
      );
      expect(part).toContain("you knew this ends your right of withdrawal");
    }
    const tags = "?utm_source=email&utm_medium=purchase&utm_campaign=libido_report_paid";
    for (const part of [e.html.replaceAll("&amp;", "&"), e.text])
      for (const page of ["terms", "subscription-terms"])
        expect(part).toContain(`https://appliedpsychometrics.org/${page}${tags}`);
  });
});

describe("a name in the greeting (the address isn't verified)", () => {
  it("only when it reads as a name: no links, addresses, digits or long text", async () => {
    const { greetingName } = await import("@features/libido-blueprint/server/emails");
    expect(greetingName("Mia")).toBe("Mia");
    expect(greetingName("  Anne-Marie  O'Neil ")).toBe("Anne-Marie");
    // Only the first word: a stranger's phrase never rides in our greeting.
    expect(greetingName("Your account is suspended call us now")).toBe("Your");
    expect(greetingName("Željka")).toBe("Željka");
    for (const bad of [
      "visit evil.com",
      "http://x.co",
      "a@b.co",
      "Mia 2",
      "Call: now",
      "x".repeat(41),
      "",
      null,
    ])
      expect(greetingName(bad)).toBeNull();
    expect(reportReadyEmail({ name: "click evil.com", reportUrl: "https://x" }).text).toMatch(
      /^Hi there,/
    );
  });

  it("keeps the topic out of the subject line", () => {
    expect(reportReadyEmail({ name: null, reportUrl: "https://x" }).subject).toBe(
      "Your report is ready"
    );
    expect(reportPaidEmail({ name: null, amountText: "€1" }).subject).toBe(
      "Your full report is open"
    );
  });
});

describe("mailboxKey (the daily cap counts one mailbox once)", () => {
  it("ignores case, +tags and Gmail's dots, and keeps other domains' dots", async () => {
    const { mailboxKey } = await import("@features/libido-blueprint/server/emails");
    expect(mailboxKey(" Mia+one@Example.com ")).toBe("mia@example.com");
    expect(mailboxKey("m.i.a+x@gmail.com")).toBe("mia@gmail.com");
    expect(mailboxKey("mia@googlemail.com")).toBe("mia@gmail.com");
    expect(mailboxKey("m.ia@example.com")).toBe("m.ia@example.com");
  });
});
