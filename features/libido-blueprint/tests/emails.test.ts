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
vi.mock("@shared/observability/logger", () => ({ default: { error: vi.fn() } }));

import {
  reportPaidEmail,
  reportReadyEmail,
  sendReportPaidEmail,
  sendReportReadyEmail,
} from "@features/libido-blueprint/server/emails";

const READY = {
  to: "mia@example.com",
  name: "Mia",
  origin: "https://staging.loveiq.org",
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

  it("the first email carries the private link, from Applied Psychometrics, tagged", async () => {
    vi.stubEnv("LIBIDO_BLUEPRINT_EMAILS", "true");
    expect(await sendReportReadyEmail(READY)).toBe(true);
    const [payload] = send.mock.calls[0]!;
    expect(payload.to).toBe("mia@example.com");
    expect(payload.from).toBe("Applied Psychometrics <hello@loveiq.org>");
    const link = "https://staging.loveiq.org/libido-blueprint/report/abc123abc123abc123abc123";
    expect(payload.html).toContain(link);
    expect(payload.text).toContain(link);
    expect(payload.tags).toEqual([
      { name: "template", value: "libido_report_ready" },
      { name: "journey", value: "libido_blueprint" },
      { name: "sub", value: "r1" },
    ]);
  });

  it("escapes a name, and greets without one", () => {
    expect(reportReadyEmail({ name: "<b>x</b>", reportUrl: "https://x" }).html).toContain(
      "Hi &lt;b&gt;x&lt;/b&gt;,"
    );
    expect(reportReadyEmail({ name: null, reportUrl: "https://x" }).html).toContain("Hi there,");
  });

  it("the paid email names the amount and where the link is, never a token", () => {
    const e = reportPaidEmail({ name: null, amountText: "€6.99" });
    expect(e.html).toContain("€6.99");
    expect(e.text).toContain("the email we sent when you finished the survey");
    expect(e.html).not.toMatch(/report\/[A-Za-z0-9_-]{20,}/);
  });
});
