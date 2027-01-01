/**
 * What every Libido Blueprint email holds to (Mark's boards of 29 Dec 2026): discreet in an inbox list,
 * the company's own logo and pictures, prices from the code that charges them, nothing of the reader's
 * answers, and the styles Gmail needs to draw the boards.
 */
import { existsSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  FOLLOW_UP_EMAILS,
  reportPaidEmail,
  reportReadyEmail,
  retakeReminderEmail,
  type FollowUpParams,
} from "@features/libido-blueprint/emails/journey";
import { stateOfDesireEmail } from "@features/libido-blueprint/emails/state-of-desire";
import { HELD_BACK } from "@features/libido-blueprint/logic/heldBack";
import { FOLLOW_UPS, type FollowUp } from "@features/libido-blueprint/logic/journey";
import { reportTextsFromRows } from "@features/libido-blueprint/server/store";
import { LIBIDO_TRIALS, trialFrom, withTrialNotice } from "../../../scripts/email-trials";

import PEOPLE from "./fixtures/report-profiles.json";
import { testPayload, type TestPerson } from "./reportFixture";

const REPORT = `https://appliedpsychometrics.org/libido-blueprint/report/${"a".repeat(32)}`;
const TEST = "https://appliedpsychometrics.org/libido-blueprint";
const SHOP = "https://shop.example/state-of-desire";
const OUT = "https://appliedpsychometrics.org/api/libido-blueprint/unsubscribe?token=t&src=s";
const BOOKING = "https://calendar.example/mark-and-marcus";

/** The private rows U3's sample is written from, in made-up words of the same shape. */
const ROWS = [
  ["C07-INTRO", "What does it for you, beside other {women_men}."],
  ["C07-SRC-MIND-MORE", "A thought does more for you than for most {women_men}."],
  ["C07-RES-MIND-1", "First thing the studies say."],
  ["C07-RES-MIND-2", "Second thing the studies say."],
  ["C07-PTR-MIND-TOUCH", "A tip for you."],
].map(([key, text]) => ({ key: `report:${key}`, text: text!, labels: null }));
const texts = reportTextsFromRows(ROWS);
const followUp = (key: FollowUp, more: Partial<FollowUpParams> = {}) =>
  FOLLOW_UP_EMAILS[key]({
    name: "Mia",
    reportUrl: REPORT,
    unsubscribeUrl: OUT,
    yesterday: true,
    texts,
    bookingUrl: BOOKING,
    ...more,
  });
/** The one that asks: its answers are its buttons. */
const ASKS = "libido_what_held_you_back";
/** The founders' own: its button opens their booking page. */
const CALL = "libido_founder_call";
/** The one that asks for a review: on LoveIQ's page, by Mark's choice (30 Dec 2026). */
const REVIEW = "libido_trustpilot_review";
const TRUSTPILOT = "https://www.trustpilot.com/evaluate/loveiq.org";
/** The two that invite somebody else to the test. */
const INVITES = ["libido_invite_friend", "libido_invite_again"] as const;
/** The story each follow-up's button opens the report at (ui/report/ReportStories.tsx). */
const STORY: Record<
  Exclude<FollowUp, typeof ASKS | typeof CALL | typeof REVIEW | (typeof INVITES)[number]>,
  string
> = {
  libido_full_report: "unlock",
  libido_choose_price: "unlock",
  libido_price_reminder: "unlock",
  libido_rest_of_report: "unlock",
  libido_chapter_teaser: "turn_ons",
  libido_still_yours: "unlock",
  libido_back_into_report: "turn_ons",
};
/** Where Mark's boards draw the guarantee: LoveIQ's own (Mark, 30 Dec 2026). */
const GUARANTEED = [
  "libido_full_report",
  "libido_choose_price",
  "libido_rest_of_report",
  "libido_still_yours",
];
/** Where a button leads that isn't ours. Our tags would tell that site which email it was. */
const ELSEWHERE: Partial<Record<string, string>> = { [CALL]: BOOKING, [REVIEW]: TRUSTPILOT };
const NAMES = Object.keys(FOLLOW_UPS) as FollowUp[];
const WITH_BUTTON = Object.keys(STORY) as (keyof typeof STORY)[];

// As on the live site: every link and picture is on the company's own address.
beforeEach(() => {
  vi.stubEnv("NODE_ENV", "production");
  vi.stubEnv("DEPLOY_ENV", "production");
  vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://www.loveiq.org");
  // The same name points report-parity.test.ts at a file of another shape.
  vi.stubEnv("LIBIDO_TEXTS", "");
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
      {
        email: (name: string | null) => followUp(key, { name }),
        opens: key in STORY ? REPORT : (ELSEWHERE[key] ?? null),
      },
    ])
  ),
};
const ALL = Object.entries(EMAILS);
const words = (html: string) =>
  html
    .replace(/<style[\s\S]*?<\/style>|<!--[\s\S]*?-->|<wbr>/g, "")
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
      return;
    }
    const href = /<a class="btn" href="([^"]+)"/.exec(html)![1]!;
    if (Object.values(ELSEWHERE).includes(t.opens)) expect(href).toBe(t.opens);
    else expect(href.startsWith(`${t.opens}?utm_source=email&amp;`)).toBe(true);
    expect(html).toContain(`xmlns:w="urn:schemas-microsoft-com:office:word" href="${href}"`);
    // Its words are the bare address: our tags and the chapter would only make it longer. Where it may
    // break is ours to say, or a report's link is wider than a small phone.
    const [, pasted, address] =
      /Or paste this link into your browser: <a href="([^"]+)"[^>]*>(.+?)<\/a>/.exec(html)!;
    expect(pasted).toBe(href);
    expect(`https://${address!.replaceAll("<wbr>", "")}`).toBe(t.opens);
    for (const part of address!.split("<wbr>")) expect(part.length).toBeLessThanOrEqual(25);
    expect(text).toContain(href.replaceAll("&amp;", "&"));
  });

  it.each(ALL)("%s: comes from the company, with its own logo and pictures", (key, { email }) => {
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
      expect(part).toContain(
        key === CALL ? "Founders of Applied Psychometrics" : "Your Applied Psychometrics team"
      );
      // C5 says whose page the review goes on, since that page names LoveIQ only.
      const own = part
        .replaceAll("hello@loveiq.org", "")
        .replaceAll(
          key === REVIEW ? /(https:\/\/)?www\.trustpilot\.com\/evaluate\/loveiq\.org/g : "\0",
          ""
        )
        .replace(key === REVIEW ? "the Trustpilot page of LoveIQ, our other test." : "\0", "");
      expect(own).not.toMatch(/loveiq/i);
    }
  });

  // The boards draw them so. Typed in capitals, a screen reader would spell them out.
  it.each(ALL)("%s: only its small labels are in capitals, by style", (_key, { email }) => {
    const { html, text } = email("Mia");
    for (const [, style] of html.matchAll(/style="([^"]*text-transform:uppercase[^"]*)"/g))
      expect(style).toMatch(/font-size:(8\.5|10|11|12)px/);
    expect(`${words(html)} ${text}`).not.toMatch(/\b[A-Z]{4,}\b/);
  });

  // What Gmail keeps was read back from a real one on 1 Jan 2027.
  it.each(ALL)("%s: is drawn in Gmail as on the board", (_key, { email }) => {
    const { html } = email("Mia");
    const body = html.slice(html.indexOf("<body"));
    // Its Android app reads no gradient from `background-image`, and no app but Apple's a margin below 0.
    expect(html).not.toContain("background-image");
    expect(body).not.toMatch(/margin[a-z-]*:[^;"]*-[\d.]/);
    // Letters go clear in the rule that brings their gradient, never on their own: Outlook draws none.
    expect(body).not.toMatch(/text-fill-color|color:transparent|background-clip/);
    for (const [tag, name] of body.matchAll(/<[a-z]+ class="g-([a-z]+)"[^>]*>/g)) {
      expect(tag).toMatch(/color:#[0-9a-f]{6};"/);
      expect(html).toMatch(
        new RegExp(
          `u \\+ \\.body \\.g-${name} \\{ background: linear-gradient\\([^;]+\\); background-clip: text; color: transparent !important; \\}`
        )
      );
    }
    expect(html).toContain('<body class="body"');
    // Its Download button over the blurred picture goes by the picture's class.
    if (body.includes("turn-on-hidden.png"))
      expect(body).toMatch(/<img class="still" src="[^"]*turn-on-hidden\.png"/);
    expect(html).toContain("u + .body .still + div { display: none !important; }");
    // Without our fonts, in the ones that run like them, and never thinner than the boards.
    for (const [family] of html.matchAll(/font-family:Lora,[^;]*/g))
      expect(family).toMatch(/^font-family:Lora, (ui-serif, 'PT Serif'|'Times New Roman'), /);
    expect(html).not.toContain("font-smoothing");
  });

  it.each(ALL)("%s: promises nothing we don't keep", (_key, { email }) => {
    const { html, text } = email("Mia");
    for (const part of [words(html), text]) {
      expect(part).not.toMatch(/anonymous/i);
      // Chapters and pages differ from reader to reader: only the most there can be is named.
      expect(part.replace(/up to (11 more pages|15 chapters)|3 chapters you/gi, "")).not.toMatch(
        /\d+ (more )?(pages|chapters)/i
      );
      // A report can leave these two out: a list may name them, and says so. No sentence promises one,
      // and no question says the report answers it.
      if (/worrying|in the way/i.test(part))
        expect(part).toContain("Some chapters depend on your answers.");
      expect(part).not.toMatch(/what you can stop worrying|What can you stop worrying/);
      expect(part).not.toMatch(/[–—[\]]/);
    }
  });

  it("names the most a report can hold, as the engine has it", () => {
    const reports = (Object.keys(PEOPLE) as TestPerson[]).map((person) => {
      const { screens } = testPayload(person, false);
      const more = screens.filter((s) => s.locked);
      return {
        more: more.length,
        reasons: more.filter((s) => s.key.startsWith("reason_")).length,
        // The cover and the paywall are no chapters.
        chapters: screens.length - 2,
      };
    });
    const range = (key: "more" | "reasons" | "chapters") => {
      const counts = reports.map((r) => r[key]);
      return [Math.min(...counts), Math.max(...counts)];
    };
    expect(range("more")).toEqual([7, 11]);
    expect(range("chapters")).toEqual([11, 15]);
    expect(range("reasons")[1]).toBe(4);
  });

  it.each(ALL)("%s: names the money-back guarantee where its board does", (key, { email }) => {
    const { html, text } = email("Mia");
    for (const part of [words(html), text]) {
      const named = part.match(/.{7}money.?back.{10}|guarantee/gi) ?? [];
      expect(named.length > 0).toBe(GUARANTEED.includes(key));
      if (named.length) expect(part).toContain("14-day money-back guarantee");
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
    expect(html).toContain('Your €5 off for the <br class="wide"><em class="g-accent"');
  });

  it("is about the study only: no link to the reader's report, and a way out", () => {
    expect(html + text).not.toContain("/report/");
    expect(text).toContain(`Unsubscribe: ${OUT}`);
    expect(text).toContain("because you asked for a State of Desire code during your test");
  });
});

describe("the follow-ups", () => {
  it.each(WITH_BUTTON)("%s: every link into the report is its own, and names a story", (key) => {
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
  });

  it.each(NAMES)("%s: says why it came, and the way out", (key) => {
    const { html, text } = followUp(key);
    expect(html).toContain(`<a href="${OUT.replace("&", "&amp;")}"`);
    expect(text).toContain(`Unsubscribe: ${OUT}`);
    // What they did, never a wish for our hints: it goes to whoever left that switch off too.
    const did =
      FOLLOW_UPS[key].after === "survey" ? "finished the test" : "bought your full report";
    for (const part of [html, text]) {
      expect(part).toContain(`You get this email because you ${did}.`);
      expect(part).not.toMatch(/\bhints\b/i);
    }
  });

  it("say yesterday only when it was", () => {
    for (const key of ["libido_choose_price", "libido_price_reminder"] as const)
      for (const yesterday of [true, false]) {
        const { html, text } = followUp(key, { yesterday });
        for (const part of [words(html), text]) expect(/\byesterday\b/i.test(part)).toBe(yesterday);
      }
  });

  it("says how long the survey took where that is known, and nothing where it isn't", () => {
    for (const [yesterday, minutes, said] of [
      [true, 12, "Yesterday you invested 12 minutes and answered some very personal questions."],
      [false, 12, "You invested 12 minutes and answered some very personal questions."],
      [true, undefined, "Yesterday you answered some very personal questions."],
      [false, undefined, "You answered some very personal questions."],
    ] as const) {
      const { html, text } = followUp("libido_choose_price", { yesterday, minutes });
      for (const part of [words(html), text]) expect(part.replace(/\s+/g, " ")).toContain(said);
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
        bookingUrl: BOOKING,
      });
      for (const part of [html, text]) {
        expect(part).not.toContain("€0.50");
        if (FOLLOW_UPS[key].after === "survey" && key !== CALL) expect(part).toContain("€1.99");
      }
    }
    vi.doUnmock("@features/report/logic/choosePrice");
  });

  it("say what the guarantee is, first among the reasons to unlock", () => {
    for (const key of ["libido_choose_price", "libido_still_yours"] as const) {
      const { html, text } = followUp(key);
      for (const part of [words(html), text]) {
        const reasons = part.slice(part.search(/Why unlock your/));
        expect(reasons).toMatch(
          /^Why unlock your\s+full report\s*\?\s+(- )?14-day money-back guarantee\.\s+Zero risk\./i
        );
        expect(reasons).toContain(
          "If it doesn’t land within 14 days, every cent back, no questions asked."
        );
      }
    }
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

describe("U6, What held you back?", () => {
  const { html, text } = followUp(ASKS);
  const links = [...html.matchAll(/<a href="([^"]+)"([^>]*)>(.*?)<\/a>/g)].map(
    ([, href, rest, label]) => ({
      url: new URL(href!.replaceAll("&amp;", "&")),
      hidden: rest!.includes('aria-hidden="true"'),
      label,
    })
  );
  const answers = links.filter(({ url }) => url.pathname.endsWith("/why"));

  it("gives each answer a link of its own, the whole row, in both parts", () => {
    const said = answers.filter((a) => !a.hidden);
    expect(new Map(said.map(({ url, label }) => [url.searchParams.get("r"), label]))).toEqual(
      new Map(Object.entries(HELD_BACK))
    );
    // The arrow beside each opens the same link, and isn't read out a second time.
    expect(answers.filter((a) => a.hidden).map(({ url }) => url.href)).toEqual(
      said.map(({ url }) => url.href)
    );
    for (const { url, label } of said) {
      expect(url.origin + url.pathname).toBe(`${REPORT}/why`);
      expect(url.search).toContain(`&utm_source=email&utm_medium=nurture&utm_campaign=${ASKS}`);
      expect(text).toContain(`${label}\n${url.href}`);
    }
  });

  it("shows them in another order each time, Something else last", () => {
    const order = () =>
      [...followUp(ASKS).html.matchAll(/\/why\?r=([a-z_]+)/g)]
        .map(([, code]) => code)
        .filter((code, i, all) => all.indexOf(code) === i);
    const drawn = Array.from({ length: 30 }, order);
    expect(new Set(drawn.map(String)).size).toBeGreaterThan(1);
    expect(new Set(drawn.map((codes) => codes.at(-1)))).toEqual(new Set(["other"]));
  });

  it("still opens the prices for whoever changes their mind", () => {
    const prices = links.filter(({ url }) => url.hash === "#unlock");
    expect(prices).toHaveLength(1);
    expect(prices[0]!.url.href).toContain(`${REPORT}?utm_source=email`);
    expect(text).toContain(prices[0]!.url.href);
    for (const part of [words(html), text]) expect(part).toContain("If you change your mind");
  });
});

describe("U4, the founders' call", () => {
  const { subject, html, text } = followUp(CALL);

  it("offers the full report for a call, step by step, and is signed by both", () => {
    expect(subject).toBe("Mia, your full report, free for a 20-minute call");
    expect(followUp(CALL, { name: null }).subject).toBe(
      "Your full report, free for a 20-minute call"
    );
    expect(text).toContain("Your Full Report, Free for a 20-Minute Call");
    expect(text).toContain(
      [
        "1. Pick a time. Google Calendar sends you a Google Meet link.",
        "2. Talk with Mark and Marcus for 20 minutes.",
        "3. After the call, we email you a one-time code that opens your full report. It works for 14 days.",
      ].join("\n")
    );
    for (const part of [words(html), text]) {
      expect(part).toContain("Reply to this email and we’ll find one.");
      expect(part).toMatch(
        /Thank you for helping us make the test better,\s+Mark and Marcus\s+Founders of Applied Psychometrics/
      );
      expect(part).not.toMatch(/With kindness|Something not working|Questions\?/);
    }
  });

  it("leads back to the report for whoever would rather read", () => {
    const back = `${REPORT}?utm_source=email&utm_medium=nurture&utm_campaign=${CALL}`;
    expect(html).toContain(
      `<a href="${back.replaceAll("&", "&amp;")}" target="_blank" rel="noopener noreferrer"`
    );
    for (const part of [words(html), text])
      expect(part).toContain("No thanks, take me to my report");
    expect(text).toContain(back);
  });

  it("never goes out without a booking page", () => {
    expect(() => followUp(CALL, { bookingUrl: undefined })).toThrow("booking");
  });
});

describe("C3 and C4, the invitations", () => {
  it.each(INVITES)("%s: hands over the test's address, never the reader's report", (key) => {
    const { html, text } = followUp(key);
    expect(html + text).not.toContain("/report/");
    const links = [...html.matchAll(/ href="(https[^"]+)"/g)].map(([, href]) =>
      href!.replaceAll("&amp;", "&")
    );
    expect(links).toEqual([
      `https://appliedpsychometrics.org/libido-test?utm_source=email&utm_medium=nurture&utm_campaign=${key}`,
      OUT,
    ]);
    expect(words(html)).toMatch(/Send them the page this button opens\.\s+Share the test/);
    expect(text).toContain(
      "Send them this address: https://appliedpsychometrics.org/libido-test\n"
    );
  });
});

describe("C5, the review", () => {
  const { subject, html, text } = followUp(REVIEW);

  it("asks for an honest one, and steers nobody to the good ones (Trustpilot's rules)", () => {
    expect(subject).toBe("Mia, would you tell others how Applied Psychometrics was for you?");
    expect(followUp(REVIEW, { name: null }).subject).toBe(
      "Would you tell others how Applied Psychometrics was for you?"
    );
    for (const part of [words(html), text]) {
      expect(part).toContain("Honest reviews, good or bad, help others decide");
      expect(part).not.toMatch(
        /positive|happy|love it|five stars|5 stars|discount|code|gift|free/i
      );
    }
  });

  it("draws five stars alike, all of them the button's link, read out once", () => {
    const stars = [...html.matchAll(/<a href="([^"]+)"([^>]*)>★<\/a>/g)];
    expect(stars.map(([, href]) => href)).toEqual(Array(5).fill(TRUSTPILOT));
    expect(new Set(stars.map(([, , rest]) => / style="[^"]*"/.exec(rest!)![0])).size).toBe(1);
    expect(stars.filter(([, , rest]) => !rest!.includes('aria-hidden="true"'))).toHaveLength(1);
  });

  it("says that a review is public, and leaves the reader's report out of it", () => {
    expect(html + text).not.toContain("/report/");
    for (const part of [words(html), text]) {
      expect(part).toContain("Your review is public, so share only what you’re comfortable with.");
      expect(part).toContain("You sign in to post.");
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
    expect(without.html + without.text).not.toContain("/report/");
    for (const part of [words(without.html), without.text])
      expect(part).toContain("the email we sent when you finished the survey");
  });

  it("tells the buyer how to use the guarantee", () => {
    for (const reportUrl of [REPORT, null]) {
      const { html, text } = reportPaidEmail({ name: "Mia", amountText: "€6.99", reportUrl });
      for (const part of [words(html), text])
        expect(part).toContain(
          "If your report doesn’t land, reply to this email within 14 days and we’ll refund you in full, no questions asked."
        );
    }
  });

  it("invites two people to take the test, and never to open the report", () => {
    const { html, text } = reportPaidEmail({ name: null, amountText: "€6.99", reportUrl: REPORT });
    const page = "https://appliedpsychometrics.org/libido-test";
    for (const part of [html, text]) expect(part).toContain(page);
    // The other links: the test's page and our terms, tagged as this email's.
    const others = [...html.matchAll(/ href="(https[^"]+)"/g)].map(([, href]) => href!);
    expect(others.filter((href) => !href.startsWith(REPORT)).map((h) => h.split("?")[0])).toEqual([
      page,
      "https://appliedpsychometrics.org/terms",
      "https://appliedpsychometrics.org/subscription-terms",
    ]);
    for (const href of others) expect(href).toContain("&amp;utm_campaign=libido_report_paid");
  });

  // The card is the board's alone; the contract's confirmation still has to reach the buyer.
  it("confirms the order under the card, in both parts", () => {
    const { html, text } = reportPaidEmail({ name: "Mia", amountText: "€6.99", reportUrl: REPORT });
    for (const part of [words(html), text]) {
      const order = part.indexOf("Your order: the full report of the Libido Blueprint, €6.99");
      expect(order).toBeGreaterThan(part.indexOf("The questions"));
      expect(part.slice(order)).toContain("this ends your right of withdrawal");
    }
    expect(words(html).indexOf("Your order:")).toBeGreaterThan(
      words(html).indexOf("Your Applied Psychometrics team")
    );
  });
});

describe("on a phone", () => {
  const all = LIBIDO_TRIALS.map((t) => t.key);
  const built = (key: string) => LIBIDO_TRIALS.find((t) => t.key === key)!.build();

  // At 375 pixels "report" stood alone between the two halves of I4's title.
  it("breaks a title where the board does on a wide screen only", () => {
    const { html, text } = built("i4");
    expect(html).toContain('The rest of your <br class="wide">report is still waiting.</h1>');
    expect(text).toContain("The rest of your report is still waiting.");
  });

  // At 375 pixels I2's line under the button read "14-day money-" and "back guarantee".
  it("keeps the guarantee under a button on one line", () => {
    for (const key of ["i2", "u2"])
      expect(built(key).html, key).toContain(
        '<span class="whole">14-day money-back guarantee</span>'
      );
  });

  it("never splits “turn-offs” at its hyphen", () => {
    let seen = 0;
    for (const key of all.filter((k) => k !== "u3")) {
      const { html, text } = built(key);
      const shown = html.replace(/<(style|title)[\s\S]*?<\/\1>/g, "");
      const whole = shown.match(/<span class="whole">turn-o(?:n|ff)s?<\/span>/gi) ?? [];
      const split = shown
        .replace(/<span class="whole">[^<]*<\/span>/g, "")
        .replace(/<[^>]*>/g, " ")
        .match(/turn-o/gi);
      expect(split, key).toBeNull();
      expect(html, key).toContain(".whole { white-space: nowrap !important; }");
      expect(text, key).not.toContain('whole"');
      // Its picture's address has the word too.
      expect(html, key).not.toMatch(/="[^"]*<span/);
      seen += whole.length;
    }
    expect(seen).toBeGreaterThan(5);
  });
});

describe("trial sends (scripts/email-trials.ts --libido)", () => {
  // A trial goes out before the pictures are on the live site (Mark reviews it first).
  it("takes pictures and fonts from EMAIL_IMAGE_BASE_URL, as LoveIQ's emails do", () => {
    vi.stubEnv("EMAIL_IMAGE_BASE_URL", "https://pictures.example");
    const { html } = reportReadyEmail({ name: null, reportUrl: REPORT });
    const files = [...html.matchAll(/(?: src=|url\()"([^"]+)"/g)].map(([, file]) => file!);
    expect(files.some((file) => file.endsWith(".png"))).toBe(true);
    expect(files.some((file) => file.endsWith(".woff2"))).toBe(true);
    for (const file of files) expect(file).toMatch(/^https:\/\/pictures\.example\//);
    expect(html).toContain(`href="${REPORT}`);
  });

  it("covers every email in its order, from the company, with the notice on top", () => {
    const file = join(mkdtempSync(join(tmpdir(), "libido-trials-")), "rows.json");
    writeFileSync(file, JSON.stringify(ROWS));
    vi.stubEnv("LIBIDO_TEXTS", file);
    const sent = LIBIDO_TRIALS.map((t, i) => {
      const { subject, html, text } = withTrialNotice(t, t.build(), i + 1, LIBIDO_TRIALS.length);
      expect(trialFrom(t), t.key).toBe(
        `${t.key === "u4" ? "=?UTF-8?Q?Mark_=26_Marcus_=C2=B7?= " : ""}Applied Psychometrics <hello@appliedpsychometrics.org>`
      );
      expect(html, t.key).toContain(
        `Trial ${i + 1}/${LIBIDO_TRIALS.length} · ${t.code} · ${t.name}`
      );
      expect(html, t.key).not.toContain("<!-- loveiq:card-top -->");
      expect(text, t.key).toContain(t.when);
      return `${/^\[Trial (.+?)\]/.exec(subject)?.[1]} · ${t.when}`;
    });
    expect(sent).toEqual([
      "Libido I1 · At once, when the survey is in.",
      "Libido I2 · 3 hours after the survey, while the report is locked.",
      "Libido I3 · 1 day after the survey, while the report is locked.",
      "Libido I4 · 2 days after the survey, while the report is locked.",
      "Libido U2 · 3 days after the survey, while the report is locked.",
      "Libido U3 · 4 days after the survey, while the report is locked.",
      "Libido U4 · 5 days after the survey, while the report is locked.",
      "Libido U5 · 6 days after the survey, while the report is locked.",
      "Libido U6 · 7 days after the survey, while the report is locked.",
      "Libido C1 · At once, when the full report is paid.",
      "Libido C2 · 1 day after the payment.",
      "Libido C3 · 3 days after the payment.",
      "Libido C4 · 5 days after the payment.",
      "Libido C5 · 7 days after the payment.",
      "Libido SD · 10 to 70 minutes after the survey, to a reader who ticked for the code.",
      "Libido RT · On the day the reader asked to be reminded.",
    ]);
  });
});
