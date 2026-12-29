/**
 * What every Libido Blueprint email holds to (Mark's boards of 29 Dec 2026): discreet in an inbox list,
 * the company's own logo, pictures and small labels, prices from the code that charges them, and
 * nothing of the reader's answers.
 */
import { existsSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  FOLLOW_UP_EMAILS,
  reportPaidEmail,
  reportReadyEmail,
  retakeReminderEmail,
  type FollowUpParams,
} from "@features/libido-blueprint/emails/journey";
import { stateOfDesireEmail } from "@features/libido-blueprint/emails/state-of-desire";
import { FOLLOW_UPS, type FollowUp } from "@features/libido-blueprint/logic/journey";
import { reportTextsFromRows } from "@features/libido-blueprint/server/store";

const REPORT = `https://appliedpsychometrics.org/libido-blueprint/report/${"a".repeat(32)}`;
const TEST = "https://appliedpsychometrics.org/libido-blueprint";
const SHOP = "https://shop.example/state-of-desire";
const OUT = "https://appliedpsychometrics.org/api/libido-blueprint/unsubscribe?token=t&src=s";

/** The private rows U3's sample is written from, in made-up words of the same shape. */
const texts = reportTextsFromRows(
  [
    ["C07-INTRO", "What does it for you, beside other {women_men}."],
    ["C07-SRC-MIND-MORE", "A thought does more for you than for most {women_men}."],
    ["C07-RES-MIND-1", "First thing the studies say."],
    ["C07-RES-MIND-2", "Second thing the studies say."],
    ["C07-PTR-MIND-TOUCH", "A tip for you."],
  ].map(([key, text]) => ({ key: `report:${key}`, text: text!, labels: null }))
);
const followUp = (key: FollowUp, more: Partial<FollowUpParams> = {}) =>
  FOLLOW_UP_EMAILS[key]({
    name: "Mia",
    reportUrl: REPORT,
    unsubscribeUrl: OUT,
    yesterday: true,
    texts,
    ...more,
  });
/** The story each follow-up's button opens the report at (ui/report/ReportStories.tsx). */
const STORY: Record<FollowUp, string> = {
  libido_full_report: "unlock",
  libido_choose_price: "unlock",
  libido_price_reminder: "unlock",
  libido_rest_of_report: "unlock",
  libido_chapter_teaser: "turn_ons",
  libido_still_yours: "unlock",
  libido_back_into_report: "turn_ons",
};
const NAMES = Object.keys(FOLLOW_UPS) as FollowUp[];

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
  libido_state_of_desire: {
    email: (name: string | null) =>
      stateOfDesireEmail({
        name,
        code: "SOD5-A2B3C4",
        validUntil: new Date("2027-01-18T11:00:00Z"),
        shopUrl: SHOP,
        unsubscribeUrl: OUT,
      }),
    opens: SHOP,
  },
  ...Object.fromEntries(
    NAMES.map((key) => [
      key,
      { email: (name: string | null) => followUp(key, { name }), opens: REPORT },
    ])
  ),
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
      expect(path).toMatch(/^\/libido-blueprint\/images\/email\/[a-z-]+\.(png|jpg)$/);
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

describe("SD, the State of Desire code", () => {
  const { subject, html, text } = EMAILS.libido_state_of_desire.email("Mia");

  it("names the code, the day it ends and what it takes off the price on the survey's sheet", () => {
    for (const part of [words(html), text]) {
      expect(part).toContain("SOD5-A2B3C4");
      expect(part).toContain("valid until 18 January 2027");
      expect(part).toContain("€4.99");
      expect(part).toContain("€9.99");
      expect(part).toContain("Enter your code at checkout. It works once.");
    }
    // The subject is Mark's own second choice: his first names the study.
    expect(subject).toBe("What 2,369 adults told us, now €5 off");
    expect(text).toContain("Your €5 off for the State of Desire 2026 report");
    expect(html).toContain("Your €5 off for the<br><em");
  });

  it("is about the study only: no link to the reader's report, and a way out", () => {
    expect(html + text).not.toContain("/report/");
    expect(text).toContain(`Unsubscribe: ${OUT}`);
    expect(text).toContain("because you asked for a State of Desire code during your test");
  });
});

describe("the follow-ups", () => {
  it.each(NAMES)("%s: every link into the report is its own, and names a story", (key) => {
    const { html, text } = followUp(key);
    const links = [...html.matchAll(/ href="(https[^"]+)"/g)].map(([, href]) => href!);
    const into = links.filter((href) => href !== OUT.replace("&", "&amp;"));
    expect(into.length).toBeGreaterThanOrEqual(3);
    for (const href of into) {
      const url = new URL(href.replaceAll("&amp;", "&"));
      expect(url.origin + url.pathname).toBe(REPORT);
      expect(url.search).toBe(`?utm_source=email&utm_medium=nurture&utm_campaign=${key}`);
      expect(url.hash).toMatch(/^#(unlock|turn_ons|reason_1|next_step)$/);
    }
    expect(into[0]).toMatch(new RegExp(`#${STORY[key]}$`));
    // The way out, in both parts, and why it came.
    expect(html).toContain(`<a href="${OUT.replace("&", "&amp;")}"`);
    expect(text).toContain(`Unsubscribe: ${OUT}`);
    for (const part of [html, text])
      expect(part).toContain(
        "because you asked for our hints and insights when you took the test."
      );
  });

  it("say yesterday only when it was", () => {
    for (const key of ["libido_choose_price", "libido_price_reminder"] as const)
      for (const yesterday of [true, false]) {
        const { html, text } = followUp(key, { yesterday });
        for (const part of [words(html), text]) expect(/\byesterday\b/i.test(part)).toBe(yesterday);
      }
  });

  it("name the paywall's own lowest price", async () => {
    vi.resetModules();
    vi.doMock("@features/report/logic/choosePrice", async (original) => ({
      ...(await original<object>()),
      CHOOSE_PRICE_CUSTOM_MIN_CENTS: 199,
    }));
    const { FOLLOW_UP_EMAILS: emails } = await import("@features/libido-blueprint/emails/journey");
    for (const key of NAMES) {
      const { html, text } = emails[key]({
        name: null,
        reportUrl: REPORT,
        unsubscribeUrl: OUT,
        yesterday: true,
        texts,
      });
      for (const part of [html, text]) {
        expect(part).not.toContain("€0.50");
        if (key !== "libido_back_into_report") expect(part).toContain("€1.99");
      }
    }
    vi.doUnmock("@features/report/logic/choosePrice");
  });

  it("show a card of the report's own words, marked as a sample", () => {
    const { html, text } = followUp("libido_chapter_teaser");
    expect(words(html)).toContain("Sample report");
    expect(text).toContain("A card from a sample report:");
    for (const part of [words(html), text])
      for (const line of [
        "What does it for you, beside other women.",
        "A thought does more for you than for most women.",
        "First thing the studies say.",
        "Second thing the studies say.",
        "A tip for you.",
      ])
        expect(part).toContain(line);
  });

  it("send no sample with a hole in it", () => {
    expect(() => followUp("libido_chapter_teaser", { texts: undefined })).toThrow("C07-INTRO");
    const blocks = new Map(texts.blocks);
    blocks.delete("C07-RES-MIND-2");
    expect(() => followUp("libido_chapter_teaser", { texts: { ...texts, blocks } })).toThrow(
      "C07-RES-MIND-2"
    );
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
