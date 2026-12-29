/**
 * What every Libido Blueprint email holds to (Mark's boards of 29 Dec 2026): discreet in an inbox list,
 * the company's own logo, pictures and small labels, prices from the code that charges them, and
 * nothing of the reader's answers.
 */
import { existsSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  reportPaidEmail,
  reportReadyEmail,
  retakeReminderEmail,
} from "@features/libido-blueprint/emails/journey";

const REPORT = `https://appliedpsychometrics.org/libido-blueprint/report/${"a".repeat(32)}`;
const TEST = "https://appliedpsychometrics.org/libido-blueprint";

// As on the live site: every link and picture is on the company's own address.
beforeEach(() => {
  vi.stubEnv("NODE_ENV", "production");
  vi.stubEnv("DEPLOY_ENV", "production");
  vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://www.loveiq.org");
});

/** Each email, and the link its button opens (null: it has none). */
const EMAILS = {
  libido_report_ready: {
    email: (name: string | null) => reportReadyEmail({ name, reportUrl: REPORT }),
    opens: REPORT,
  },
  libido_report_paid: {
    email: (name: string | null) =>
      reportPaidEmail({ name, amountText: "€6.99", reportUrl: REPORT }),
    opens: REPORT,
  },
  libido_report_paid_without_link: {
    email: (name: string | null) => reportPaidEmail({ name, amountText: "€6.99", reportUrl: null }),
    opens: null,
  },
  libido_retake_reminder: {
    email: (name: string | null) => retakeReminderEmail({ name }),
    opens: TEST,
  },
};
const ALL = Object.entries(EMAILS);
const words = (html: string) =>
  html
    .replace(/<style[\s\S]*?<\/style>|<!--[\s\S]*?-->/g, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/&[a-z#0-9]+;/gi, " ")
    .replace(/\s+/g, " ");
const previewOf = (html: string) => /<div style="display:none[^>]*>([^&]*)/.exec(html)?.[1] ?? "";

describe("every Libido Blueprint email", () => {
  it.each(ALL)("%s: an inbox list gives nothing away", (_key, { email }) => {
    const { subject, html } = email("Mia");
    expect(previewOf(html).length).toBeGreaterThan(20);
    expect(`${subject} ${previewOf(html)}`).not.toMatch(/libido|turn-?o|sex|desire|arous/i);
  });

  it.each(ALL)("%s: its button, Outlook's twin and the line under it open one link", (_key, t) => {
    const { html, text } = t.email("Mia");
    if (!t.opens) {
      expect(html).not.toContain('class="btn"');
      expect(html + text).not.toContain("/report/");
      return;
    }
    const href = /<a class="btn" href="([^"]+)"/.exec(html)![1]!;
    expect(href.startsWith(`${t.opens}?utm_source=email&amp;`)).toBe(true);
    expect(html).toContain(`xmlns:w="urn:schemas-microsoft-com:office:word" href="${href}"`);
    expect(html).toContain(`Or paste this link into your browser: <a href="${href}"`);
    expect(text).toContain(href.replaceAll("&amp;", "&"));
  });

  it.each(ALL)("%s: comes from the company, with its own logo and pictures", (_key, { email }) => {
    const { html, text } = email("Mia");
    const pictures = [...html.matchAll(/<img src="([^"]+)"[^>]* alt="([^"]*)"/g)];
    expect(pictures[0]![2]).toBe("Applied Psychometrics");
    for (const [, src] of pictures) {
      // The company's site hands the app only what is under /libido-blueprint.
      const path = src!.replace("https://appliedpsychometrics.org", "");
      expect(path).toMatch(/^\/libido-blueprint\/images\/email\/[a-z-]+\.png$/);
      expect(existsSync(`public${path}`)).toBe(true);
    }
    for (const part of [words(html), text]) {
      expect(part).toContain("Your Applied Psychometrics team");
      expect(part.replaceAll("hello@loveiq.org", "")).not.toMatch(/loveiq/i);
    }
  });

  it.each(ALL)("%s: no label in capitals (Mark, 14 Dec 2026)", (_key, { email }) => {
    const { html, text } = email("Mia");
    expect(html).not.toMatch(/text-transform/);
    expect(`${words(html)} ${text}`).not.toMatch(/\b[A-Z]{4,}\b/);
  });

  it.each(ALL)("%s: promises nothing we don't keep", (_key, { email }) => {
    const { html, text } = email("Mia");
    for (const part of [words(html), text]) {
      expect(part).not.toMatch(/guarantee|money.?back|anonymous/i);
      // Chapters and pages differ from reader to reader.
      expect(part).not.toMatch(/\d+ (more )?(pages|chapters)/i);
      expect(part).not.toMatch(/[–—[\]]/);
    }
  });

  it.each(ALL)("%s: greets by name only when it reads as one", (_key, { email }) => {
    expect(email("Mia").html).toContain("Hi Mia,");
    expect(email("Mia").text).toContain("Hi Mia,");
    for (const name of [null, "<b>x</b>", "visit evil.com"]) {
      const { subject, html, text } = email(name);
      expect(html).toContain("Hi there,");
      expect(subject + html + text).not.toMatch(/<b>x|evil\.com/);
    }
  });
});

describe("the report-ready email", () => {
  it("names the reader in the subject when they gave a name", () => {
    expect(reportReadyEmail({ name: "Mia", reportUrl: REPORT }).subject).toBe(
      "Mia, your report is ready"
    );
    expect(reportReadyEmail({ name: null, reportUrl: REPORT }).subject).toBe(
      "Your report is ready"
    );
  });

  it("names the paywall's own lowest price", async () => {
    vi.resetModules();
    vi.doMock("@features/report/logic/choosePrice", async (original) => ({
      ...(await original<object>()),
      CHOOSE_PRICE_CUSTOM_MIN_CENTS: 199,
    }));
    const { reportReadyEmail: ready } = await import("@features/libido-blueprint/emails/journey");
    const { html, text } = ready({ name: null, reportUrl: REPORT });
    for (const part of [html, text]) expect(part).toContain("a price you choose, from €1.99");
    vi.doUnmock("@features/report/logic/choosePrice");
  });
});

describe("the paid email", () => {
  it("opens the report again, and tells nobody else where it is", () => {
    const theirs = reportPaidEmail({ name: "Mia", amountText: "€6.99", reportUrl: REPORT });
    expect(theirs.subject).toBe("Mia, your full report is open. Here’s where to start");
    expect(theirs.text).toContain("Keep this email. Your link brings you back to your report.");
    // Another payer's copy, or a report whose link can't be made again.
    const without = reportPaidEmail({ name: null, amountText: "€6.99", reportUrl: null });
    expect(without.subject).toBe("Your full report is open");
    for (const part of [words(without.html), without.text])
      expect(part).toContain("the email we sent when you finished the survey");
  });

  it("invites two people to take the test, and never to open the report", () => {
    const { html, text } = reportPaidEmail({ name: null, amountText: "€6.99", reportUrl: REPORT });
    const page = "https://appliedpsychometrics.org/libido-test";
    for (const part of [html, text]) {
      expect(part).toContain(page);
      expect(part).toContain("they don’t see what it says");
    }
    // The other links: the test's page and our terms, all tagged as this email's.
    const others = [...html.matchAll(/ href="(https[^"]+)"/g)].map(([, href]) => href!);
    expect(others.filter((href) => !href.startsWith(REPORT)).map((h) => h.split("?")[0])).toEqual([
      page,
      "https://appliedpsychometrics.org/terms",
      "https://appliedpsychometrics.org/subscription-terms",
    ]);
    for (const href of others) expect(href).toContain("&amp;utm_campaign=libido_report_paid");
  });
});
