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
const db = vi.hoisted(() => ({ fetch: vi.fn() }));
vi.mock("@features/admin/server/supabase", () => ({ supabaseFetch: db.fetch }));

import { greetingName, reportPaidEmail } from "@features/libido-blueprint/emails/journey";
import {
  sendReportPaidEmail,
  sendReportReadyEmail,
  sendRetakeReminderEmail,
} from "@features/libido-blueprint/server/emails";

const READY = {
  to: "mia@example.com",
  name: "Mia",
  reportPath: "/libido-blueprint/report/abc123abc123abc123abc123",
  responseId: "r1",
  hints: false,
};
const PAID = { ...READY, amountText: "€6.99" };

/** What our own record of sent emails was asked to keep. */
const noted = () =>
  db.fetch.mock.calls.map(([path, init]) => [
    init.method,
    path.split("?")[0],
    JSON.parse(init.body ?? "{}"),
  ]);
beforeEach(() => {
  vi.clearAllMocks();
  db.fetch.mockImplementation(async () => new Response('[{"id":7}]', { status: 200 }));
});
afterEach(() => vi.unstubAllEnvs());

describe("Libido Blueprint emails", () => {
  it("send nothing unless LIBIDO_BLUEPRINT_EMAILS is on", async () => {
    expect(await sendReportReadyEmail(READY)).toBe(false);
    expect(await sendReportPaidEmail(PAID)).toBe(false);
    expect(send).not.toHaveBeenCalled();
  });

  it("send nothing to an address that bounced hard or marked our mail as spam", async () => {
    vi.stubEnv("LIBIDO_BLUEPRINT_EMAILS", "true");
    undeliverable.mockResolvedValueOnce(true).mockResolvedValueOnce(true);
    expect(await sendReportReadyEmail(READY)).toBe(false);
    expect(await sendReportPaidEmail(PAID)).toBe(false);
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
      { name: "stage", value: "libido_report_ready" },
      { name: "journey", value: "libido_blueprint" },
      { name: "sub", value: "r1" },
    ]);
  });

  it("the paid email carries it again, to the reader only", async () => {
    vi.stubEnv("LIBIDO_BLUEPRINT_EMAILS", "true");
    await sendReportPaidEmail(PAID);
    await sendReportPaidEmail({ ...PAID, to: "partner@example.com", name: null, reportPath: null });
    const [reader, buyer] = send.mock.calls.map(([payload]) => payload);
    for (const part of [reader.html, reader.text])
      expect(part).toContain(`https://www.loveiq.org${READY.reportPath}?utm_source=email`);
    for (const part of [buyer.html, buyer.text]) {
      expect(part).not.toContain("/report/");
      expect(part).toContain("the email we sent when you finished the survey");
    }
  });

  it("the retake reminder: the test's own link, and never the report's", async () => {
    vi.stubEnv("LIBIDO_BLUEPRINT_EMAILS", "true");
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://www.loveiq.org");
    expect(
      await sendRetakeReminderEmail({ to: "mia@example.com", name: "Mia", responseId: "r1" })
    ).toBe(true);
    const [payload] = send.mock.calls[0]!;
    for (const part of [payload.html, payload.text]) {
      expect(part).toContain("Hi Mia,");
      expect(part).toContain("https://www.loveiq.org/libido-blueprint?utm_source=email");
      expect(part).toContain("utm_campaign=libido_retake_reminder");
      expect(part).not.toContain("/report/");
    }
    expect(payload.tags).toEqual([
      { name: "template", value: "libido_retake_reminder" },
      { name: "stage", value: "libido_retake_reminder" },
      { name: "journey", value: "libido_blueprint" },
      { name: "sub", value: "r1" },
    ]);
  });

  it("each is counted once it went, the receipt's copy to another buyer apart", async () => {
    vi.stubEnv("LIBIDO_BLUEPRINT_EMAILS", "true");
    await sendReportReadyEmail(READY);
    expect(noted()).toEqual([
      [
        "POST",
        "/rest/v1/email_journey_send",
        expect.objectContaining({ email_key: "libido_report_ready", target: "libido:r1" }),
      ],
      ["PATCH", "/rest/v1/email_journey_send", expect.objectContaining({ status: "sent" })],
    ]);
    db.fetch.mockClear();
    await sendReportPaidEmail({ ...PAID, reportPath: null, payer: true });
    expect(noted()[0]![2]).toMatchObject({
      email_key: "libido_report_paid",
      target: "libido:r1-payer",
    });
  });

  it("each goes out all the same when it can't be counted, or was before", async () => {
    vi.stubEnv("LIBIDO_BLUEPRINT_EMAILS", "true");
    db.fetch.mockResolvedValueOnce(new Response("{}", { status: 500 }));
    expect(await sendReportReadyEmail(READY)).toBe(true);
    db.fetch.mockRejectedValueOnce(new Error("timeout"));
    expect(await sendReportPaidEmail(PAID)).toBe(true);
    db.fetch.mockResolvedValueOnce(new Response("[]", { status: 201 }));
    expect(await sendReportPaidEmail(PAID)).toBe(true);
    expect(send).toHaveBeenCalledTimes(3);
    expect(noted().map(([method]) => method)).toEqual(["POST", "POST", "POST"]);
  });

  it("show the way out of our hints to whoever said yes to them, and to nobody else", async () => {
    vi.stubEnv("LIBIDO_BLUEPRINT_EMAILS", "true");
    vi.stubEnv("UNSUBSCRIBE_SECRET", "a-secret-for-the-unsubscribe-links");
    await sendReportReadyEmail({ ...READY, hints: true });
    await sendReportPaidEmail({ ...PAID, hints: true });
    await sendReportReadyEmail(READY);
    await sendReportPaidEmail(PAID);
    const wayOut = "https://www.loveiq.org/api/libido-blueprint/unsubscribe?token=";
    const mails = send.mock.calls.map(([payload]) => payload);
    for (const mail of mails.slice(0, 2))
      for (const part of [mail.html, mail.text]) expect(part).toContain(wayOut);
    for (const mail of mails.slice(2))
      for (const part of [mail.html, mail.text]) expect(part).not.toContain("unsubscribe");
    // What they asked for, not a mailing: no mail app may offer to stop it with one click.
    for (const mail of mails) expect(mail.headers["List-Unsubscribe"]).toBeUndefined();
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

  // § 356 (6) no. 2 d with § 312f (2) and (3) BGB: the 14-day right of withdrawal ends only once the
  // buyer has this confirmation in their hands.
  it.each([
    ["the reader's", "https://x.org/r/abc"],
    ["another buyer's", null],
  ])(
    "%s copy confirms the order, and that opening it straight away ended the right of withdrawal",
    (_who, reportUrl) => {
      const e = reportPaidEmail({ name: null, amountText: "€6.99", reportUrl });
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
    }
  );
});

describe("a name in the greeting (the address isn't verified)", () => {
  it("only when it reads as a name: no links, addresses, digits or long text", () => {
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
