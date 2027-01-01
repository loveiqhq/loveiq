import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  buildJourneyMessage,
  formatDuration,
  recordingButton,
  type JourneyStep,
} from "@features/attribution/server/slack-journey";
import {
  GATE_STAMPED_AT_SUBMIT_MS,
  type SubmissionJourney,
} from "@features/attribution/server/journey";
import {
  buildPayToStart,
  payToStartPrices,
  STAMPED_AT_SUBMIT_MS,
} from "@features/admin/server/ap/pay-to-start";
import type { SlackBlock } from "@shared/observability/slack";
import { EMAIL_LINKS } from "@shared/emails/email-link";
import { SURVEY_TOTAL_QUESTIONS } from "@features/survey/server/utils";

/**
 * `slack-journey.ts` had NO test file, which is how two defects shipped and
 * survived in front of the whole team:
 *
 *  1. The progress rail's glyphs were inverted — `:white_circle:` meant done and
 *     `:black_circle:` meant not-done, so the solid dot marked the steps that had
 *     NOT happened. The message said the opposite of the truth.
 *  2. In the survey-completion message the rail can only ever show step 1 of 5,
 *     because report-open / paywall / checkout / paid are all sourced from rows
 *     that do not exist yet at submit time.
 *
 * Neither broke anything, neither threw, and nothing failed. So these assert the
 * RENDERED STRING, not the shape.
 */

function journey(overrides: Partial<SubmissionJourney> = {}): SubmissionJourney {
  return {
    submissionId: 1756,
    firstName: "Kitten",
    emailMasked: "a***@gmail.com",
    internal: false,
    arms: { landing: "white", survey: "white", pricing: null, paywall: null },
    traffic: { bucket: "Paid", source: "google", medium: "cpc", campaign: null },
    device: "Desktop",
    country: null,
    countryTier: "tier_2",
    timings: {
      durationMs: 720_000,
      startedAt: "2026-08-24T18:27:00.000Z",
      completedAt: "2026-08-24T18:39:00.000Z",
      msToPurchase: null,
      msCheckoutHesitation: null,
      reportDwellMs: null,
    },
    milestones: {
      reportViewedAt: null,
      paywallInitiatedAt: null,
      checkoutStartedAt: null,
      purchasedAt: null,
    },
    money: null,
    noMoneyTaken: false,
    quoteCount: 0,
    recordingSessionId: null,
    ...overrides,
  };
}

/** Green = reached, red = not reached yet. Named so a recolour is a one-line diff. */
const REACHED = ":large_green_circle:";
const NOT_REACHED = ":red_circle:";

function rail(blocks: SlackBlock[]): string {
  const text = JSON.stringify(blocks);
  const match = new RegExp(`(?:${REACHED}|${NOT_REACHED})[^"]*`).exec(text);
  return match ? match[0] : "";
}

/** The steps rendered as reached, in order. */
function filledSteps(blocks: SlackBlock[]): string[] {
  return rail(blocks)
    .split("\u2192")
    .map((chunk) => chunk.trim())
    .filter((chunk) => chunk.startsWith(REACHED))
    .map((chunk) => chunk.replace(REACHED, "").trim());
}

/** Every dot as drawn, "<glyph> <label>", in order: one dot's exact label, not a prefix. */
function dots(blocks: SlackBlock[]): string[] {
  return rail(blocks).split("  \u2192  ");
}

/**
 * Marcus's rail (#all-loveiq, 9 Dec 2026): "Survey done > Report Wizard > Report Tutorial >
 * Paywall hit > Paywall paid [Amount] > Report unlocked", so the team can see where each reader
 * stops on the new journey and what they paid on Choose your price, EUR 0 included.
 */
describe("journey rail — Marcus's six steps", () => {
  const AT = "2026-12-09T14:37:06.000Z";
  const survey = (j: SubmissionJourney, reachedFloor?: JourneyStep) =>
    buildJourneyMessage(j, {
      kind: "survey_completed",
      questionCount: 59,
      ...(reachedFloor ? { reachedFloor } : {}),
    });
  const milestones = (over: Partial<SubmissionJourney["milestones"]>) => ({
    ...journey().milestones,
    ...over,
  });

  it("fills only the survey and the wizard for a fresh completion", () => {
    const message = survey(journey());
    expect(filledSteps(message.blocks)).toEqual(["Survey done", "Report Wizard"]);
    // The regression that shipped once: the solid marker on everything NOT reached.
    expect(rail(message.blocks)).toContain(`${NOT_REACHED} Report Tutorial`);
    expect(rail(message.blocks)).toContain(`${NOT_REACHED} Paywall paid`);
  });

  it("turns the tutorial green on its own event", () => {
    const message = survey(journey({ milestones: milestones({ tutorialAt: AT }) }));
    expect(filledSteps(message.blocks)).toEqual([
      "Survey done",
      "Report Wizard",
      "Report Tutorial",
    ]);
  });

  it("fills everything before the price page", () => {
    const message = survey(journey({ milestones: milestones({ paywallInitiatedAt: AT }) }));
    expect(filledSteps(message.blocks)).toEqual([
      "Survey done",
      "Report Wizard",
      "Report Tutorial",
      "Paywall hit",
    ]);
    expect(dots(message.blocks)[4]).toBe(`${NOT_REACHED} Paywall paid`);
    expect(dots(message.blocks)[5]).toBe(`${NOT_REACHED} Report unlocked`);
  });

  it("names a payment and its amount", () => {
    const message = survey(
      journey({
        gateCohort: true,
        paywallPayment: { amount: 3.99, currency: "EUR", kind: "money" },
      })
    );
    expect(filledSteps(message.blocks)).toEqual([
      "Survey done",
      "Report Wizard",
      "Report Tutorial",
      "Paywall hit",
      "Paywall paid €3.99",
    ]);
    expect(dots(message.blocks)[5]).toBe(`${NOT_REACHED} Report unlocked`);
  });

  it.each([
    ["chosen", 0, "Paywall paid €0"],
    ["code", 0, "Paywall paid €0 (code)"],
    ["test", 1.99, "Paywall paid €1.99 (test)"],
  ] as const)("names a %s payment of %s as %s", (kind, amount, label) => {
    const message = survey(
      journey({ gateCohort: true, paywallPayment: { amount, currency: "EUR", kind } })
    );
    expect(dots(message.blocks)[4]).toBe(`${REACHED} ${label}`);
  });

  it("says where checkout was left", () => {
    const at699 = survey(
      journey({ checkoutAmount: { amount: 6.99, currency: "EUR" } }),
      "checkout"
    );
    expect(dots(at699.blocks)[4]).toBe(`${NOT_REACHED} Paywall paid (opened checkout at €6.99)`);
    expect(dots(at699.blocks)[3]).toBe(`${REACHED} Paywall hit`);

    const noAmount = survey(journey(), "checkout");
    expect(dots(noAmount.blocks)[4]).toBe(`${NOT_REACHED} Paywall paid (opened checkout)`);

    // The quote's checkout stamp alone, with no stored state yet.
    const fromQuote = survey(journey({ milestones: milestones({ checkoutStartedAt: AT }) }));
    expect(dots(fromQuote.blocks)[4]).toBe(`${NOT_REACHED} Paywall paid (opened checkout)`);
    expect(dots(fromQuote.blocks)[3]).toBe(`${REACHED} Paywall hit`);
  });

  it("fills the payment from the open, behind the price page", () => {
    // Behind the price page the report opens only once it is paid for, EUR 0 included.
    const message = survey(
      journey({ gateCohort: true, milestones: milestones({ reportViewedAt: AT }) })
    );
    expect(filledSteps(message.blocks)).toEqual([
      "Survey done",
      "Report Wizard",
      "Report Tutorial",
      "Paywall hit",
      "Paywall paid",
      "Report unlocked",
    ]);
  });

  it("an older reader who read for free: Report unlocked green, Paywall paid red", () => {
    const message = survey(
      journey({ gateCohort: false, milestones: milestones({ reportViewedAt: AT }) })
    );
    expect(filledSteps(message.blocks)).toEqual([
      "Survey done",
      "Report Wizard",
      "Report unlocked",
    ]);
    expect(dots(message.blocks)[4]).toBe(`${NOT_REACHED} Paywall paid`);
  });

  // An unlock we gave by email is our step, not the reader's (Mark, 23 Dec 2026).
  it.each(["gift", "feedback"] as const)(
    "a reader who opens what our %s unlocked: Report unlocked green, Paywall paid red",
    (kind) => {
      const message = survey(
        journey({
          gateCohort: true,
          freeUnlocks: [kind],
          milestones: milestones({ paywallInitiatedAt: AT, reportViewedAt: AT }),
        })
      );
      expect(filledSteps(message.blocks)).toEqual([
        "Survey done",
        "Report Wizard",
        "Report Tutorial",
        "Paywall hit",
        "Report unlocked",
      ]);
      expect(dots(message.blocks)[4]).toBe(`${NOT_REACHED} Paywall paid`);
    }
  );

  it("a gift proves no price page", () => {
    // It arrives by email the next day, with no tutorial and no price page behind it.
    const message = survey(
      journey({
        gateCohort: true,
        freeUnlocks: ["gift"],
        milestones: milestones({ reportViewedAt: AT }),
      })
    );
    expect(filledSteps(message.blocks)).toEqual([
      "Survey done",
      "Report Wizard",
      "Report unlocked",
    ]);
  });

  // Mark, 28 Dec 2026: "Report unlocked" also asks that the reader passed the tour.
  it.each([
    ["passed the tour", { tutorialAt: AT, tourPassedAt: AT }, null, true],
    ["left the tour midway", { tutorialAt: AT }, null, false],
    ["left the tour, then read for a minute", { tutorialAt: AT }, 60_000, true],
    ["left the tour, then read for less", { tutorialAt: AT }, 59_000, false],
    ["was never shown the tour", {}, null, true],
  ] as const)("a reader who opened the report and %s", (_label, tour, reportDwellMs, green) => {
    const reader = journey({
      gateCohort: true,
      paywallPayment: { amount: 0, currency: "EUR", kind: "chosen" },
      timings: { ...journey().timings, reportDwellMs },
      milestones: milestones({ paywallInitiatedAt: AT, reportViewedAt: AT, ...tour }),
    });
    for (const floor of [undefined, "report_opened"] as const) {
      const drawn = dots(survey(reader, floor).blocks);
      expect(drawn[5]).toBe(`${green ? REACHED : NOT_REACHED} Report unlocked`);
      // The open still proves the steps before it.
      expect(drawn.slice(0, 5).every((dot) => dot.startsWith(REACHED))).toBe(true);
    }
  });

  it("keeps a server-witnessed step green", () => {
    expect(dots(survey(journey(), "paywall").blocks)[3]).toBe(`${REACHED} Paywall hit`);
    expect(dots(survey(journey(), "paid").blocks)[4]).toBe(`${REACHED} Paywall paid`);
    expect(filledSteps(survey(journey({ gateCohort: true }), "report_opened").blocks)).toEqual([
      "Survey done",
      "Report Wizard",
      "Report Tutorial",
      "Paywall hit",
      "Paywall paid",
      "Report unlocked",
    ]);
    // The wizard is green together with the survey, a witnessed completion included.
    const noStamp = journey({ timings: { durationMs: 720_000 } });
    expect(filledSteps(survey(noStamp, "completed").blocks)).toEqual([
      "Survey done",
      "Report Wizard",
    ]);
  });

  it("stops the purchase message at the payment", () => {
    const message = buildJourneyMessage(
      journey({
        milestones: milestones({ purchasedAt: "2026-12-09T14:40:00.000Z" }),
        money: { plan: "full_report", amount: 39.99, currency: "EUR" },
        paywallPayment: { amount: 39.99, currency: "EUR", kind: "money" },
      }),
      {
        kind: "purchase",
        planLabel: "Just a snapshot",
        archetype: "Spark Seeker",
        amountText: "EUR 39.99",
      }
    );
    expect(filledSteps(message.blocks)).toEqual([
      "Survey done",
      "Report Wizard",
      "Report Tutorial",
      "Paywall hit",
      "Paywall paid €39.99",
    ]);
    // Posted the moment the money lands, before the reader can open the report: a red
    // "Report unlocked" beside a payment would read as a failed unlock.
    expect(rail(message.blocks)).not.toContain("Report unlocked");
    expect(rail(message.blocks)).not.toContain(NOT_REACHED);
  });

  it("never uses the old inverted glyph pair", () => {
    expect(JSON.stringify(survey(journey()).blocks)).not.toContain(":black_circle:");
  });
});

describe("the compact incoming-survey layout", () => {
  /**
   * Marcus's layout, requested in #all-loveiq on 2026-09-11. Asserted as the
   * RENDERED STRING and in ORDER, because the point of the request was the shape
   * of the message, and a shape is exactly what a structural assertion misses.
   *
   * The previous layout put every label on its own line above its value and
   * reflowed into two ragged columns, because it used a Block Kit `fields` grid.
   * These tests exist so a well-meaning return to `fields` fails loudly.
   */
  const soleSection = (blocks: unknown[]) =>
    (blocks as Array<{ type: string; text?: { text?: string } }>).find((b) => b.type === "section")
      ?.text?.text ?? "";

  it("counts a Survey 2.0 run out of its own 61 questions in the notification line", () => {
    const message = buildJourneyMessage(journey({ survey2: true }), {
      kind: "survey_completed",
      questionCount: 59,
    });
    expect(message.text).toContain("59 of 61 questions");
  });

  // Survey 2.0 asks no country since 19 Dec 2026 (#1057): the survey route stores the network's.
  it("says the country came from the network for a Survey 2.0 run begun since", () => {
    const run = (startedAt: string, survey2 = true) =>
      journey({ country: "Germany", survey2, timings: { ...journey().timings, startedAt } });
    const message = buildJourneyMessage(run("2026-12-20T09:00:00.000Z"), {
      kind: "survey_completed",
      questionCount: 61,
    });
    expect(soleSection(message.blocks)).toContain("Country (from network): *Germany*");
    expect(JSON.stringify(message.blocks)).not.toContain("self-reported");
    const purchase = buildJourneyMessage(run("2026-12-20T09:00:00.000Z"), {
      kind: "purchase",
      planLabel: "Full report",
      archetype: null,
      amountText: null,
    });
    expect(JSON.stringify(purchase.blocks)).toContain("Country (from network)");
    expect(JSON.stringify(purchase.blocks)).not.toContain("self-reported");
    // Begun before it, or the classic survey: the reader picked the country.
    for (const picked of [
      run("2026-12-19T20:00:00.000Z"),
      run("2026-12-20T09:00:00.000Z", false),
    ]) {
      const built = buildJourneyMessage(picked, { kind: "survey_completed", questionCount: 61 });
      expect(soleSection(built.blocks)).toContain("Country (self-reported): *Germany*");
    }
  });

  it("counts a run of the A/B test out of its version's screens", () => {
    const message = buildJourneyMessage(journey({ survey2: true, details: "a" }), {
      kind: "survey_completed",
      questionCount: 61,
    });
    expect(message.text).toContain("61 of 63 questions");
  });

  it("renders one section, with Marcus's lines in his order", () => {
    const message = buildJourneyMessage(
      journey({
        country: "United States",
        device: "iOS",
        arms: { landing: "white_prev", survey: null, pricing: null, paywall: null },
        timings: { durationMs: 1_080_000, reportDwellMs: 300_000 },
      }),
      { kind: "survey_completed", questionCount: 58 }
    );

    expect(soleSection(message.blocks).split("\n")).toEqual([
      "Survey submission *#1756* `a***@gmail.com`",
      // The funnel and the money, second (sync 4 Nov); a free survey with no gate stamp.
      "Funnel: *Pay after the report*  |  *Free*",
      "Survey time: *18 min*  |  Report time: *5 min*",
      "Came from: *Paid* — google / cpc",
      "Device: *iOS*",
      // The arm is retired as of 2026-09-19 — the landing test concluded in favour
      // of V2 — and a historical submission that came in on V1 should say so
      // rather than read as if the design were still being served.
      "Landing page design: *Landing Page V1* (First Design) _(retired arm)_",
      "Country (self-reported): *United States*",
      `${NOT_REACHED} Survey done  →  ${NOT_REACHED} Report Wizard  →  ${NOT_REACHED} Report Tutorial  →  ${NOT_REACHED} Paywall hit  →  ${NOT_REACHED} Paywall paid  →  ${NOT_REACHED} Report unlocked`,
    ]);
  });

  /**
   * The rail is the LAST line of the one section the compact layout renders, and
   * `clampBlock` truncates a section from the END at 2,900 characters. So any
   * unbounded value ABOVE the rail can push it off the message entirely — and the
   * old `fields` layout could not do this, because each field was clamped
   * independently at 2,000 and the rail was its own block.
   *
   * `country` is the one such value: it is the visitor's own answer to Q15001,
   * `user_profile.location_primary` is `text` with no length limit and no check
   * constraint, and `surveyAnswersSchema` accepts an array of 20 x 500 characters
   * for any key without a selection cap — 10,000 characters into the column.
   *
   * Asserted on the RAIL surviving rather than on a character count, because the
   * budget is the thing that may legitimately change.
   */
  it("keeps the progress rail even when the country answer is absurdly long", () => {
    const message = buildJourneyMessage(journey({ country: "a".repeat(10_000), device: "iOS" }), {
      kind: "survey_completed",
      questionCount: 58,
    });
    const section = soleSection(message.blocks);
    expect(section).toContain("Survey done");
    expect(section).toContain("Report unlocked");
    // Still inside Slack's cap — the country is what gives, not the message.
    expect(section.length).toBeLessThanOrEqual(2900);
  });

  /**
   * An arm is a RAW string off `utm_tracker` that the survey route stores
   * verbatim when no arm cookie is present, so `constructor` and every other
   * `Object.prototype` member is attacker-reachable. `armLabel` used to hand back
   * that inherited member, whose `short` is `undefined`, and the bolding helper
   * called `.indexOf()` on it and threw.
   *
   * A notification builder must never throw: the survey route builds this inside
   * a fire-and-forget task (so the ping is lost outright, fallback included), and
   * the backfill cron wraps its whole loop in one try/catch, so one poisoned row
   * abandons every remaining submission in the run and re-poisons the next one.
   */
  it.each(["constructor", "__proto__", "toString", "valueOf"])(
    "does not throw on an arm named %s",
    (poisoned) => {
      const j = journey({
        arms: { landing: poisoned, survey: null, pricing: null, paywall: null },
      });
      expect(() =>
        buildJourneyMessage(j, { kind: "survey_completed", questionCount: 58 })
      ).not.toThrow();
      expect(() =>
        buildJourneyMessage(j, {
          kind: "purchase",
          planLabel: "Full report",
          archetype: null,
          amountText: "EUR 39.00",
        })
      ).not.toThrow();
      const section = soleSection(
        buildJourneyMessage(j, { kind: "survey_completed", questionCount: 58 }).blocks
      );
      expect(section).toContain("Landing page design: *Not recorded*");
      expect(section).not.toContain("undefined");
    }
  );

  /**
   * The guard is `typeof ms !== "number" || !Number.isFinite(ms) || ms <= 0`, and
   * the absent-field test above only exercises the FIRST clause. These are the
   * other two: a journey whose dwell arrives as NaN, Infinity, zero or negative
   * must read as unrecorded, never as a confident "NaN min" or a "0s" that
   * asserts a visit nobody measured.
   */
  it.each([
    ["NaN", Number.NaN],
    ["Infinity", Number.POSITIVE_INFINITY],
    ["zero", 0],
    ["negative", -60_000],
  ])("says nothing recorded rather than a number for %s", (_label, ms) => {
    const message = buildJourneyMessage(journey({ timings: { reportDwellMs: ms } }), {
      kind: "survey_completed",
      questionCount: 58,
    });
    expect(soleSection(message.blocks)).toContain("Report time: *—*");
    const rendered = JSON.stringify(message.blocks);
    expect(rendered).not.toContain("NaN");
    expect(rendered).not.toContain("Infinity");
    expect(rendered).not.toContain("Report time: *0");
  });

  /**
   * The Google Ads branch renders ~150 messages a month and had no test at all.
   *
   * Its qualifiers used to print Google's ValueTrack codes verbatim — "(x)",
   * "(p, g)" — in a message whose stated audience is a non-technical reader. Over
   * 30 days the channel got "x" 146 times, "p" 70 and "e" 41.
   */
  describe("Google Ads detail", () => {
    const ads = (over: Record<string, unknown>) =>
      journey({
        traffic: {
          bucket: "Paid",
          source: "google",
          medium: "cpc",
          campaign: "performance_max",
          isGoogleAds: true,
          keyword: null,
          matchType: null,
          network: null,
          ...over,
        } as SubmissionJourney["traffic"],
      });

    const cameFrom = (j: SubmissionJourney) =>
      soleSection(buildJourneyMessage(j, { kind: "survey_completed", questionCount: 58 }).blocks)
        .split("\n")
        .find((l) => l.startsWith("Came from:")) ?? "";

    it.each([
      ["x", "cross-network"],
      ["g", "Google search"],
      ["s", "search partner"],
      ["d", "Display"],
      ["ytv", "YouTube"],
      ["vp", "video partner"],
    ])("says %s in words: %s", (code, words) => {
      expect(cameFrom(ads({ network: code }))).toBe(
        `Came from: *Google Ads* — performance_max (${words})`
      );
    });

    it.each([
      ["e", "exact match"],
      ["p", "phrase match"],
      ["b", "broad match"],
    ])("says match type %s in words: %s", (code, words) => {
      expect(cameFrom(ads({ matchType: code }))).toBe(
        `Came from: *Google Ads* — performance_max (${words})`
      );
    });

    it("keeps the keyword and both qualifiers together, in order", () => {
      expect(cameFrom(ads({ keyword: "couples therapy", matchType: "p", network: "g" }))).toBe(
        'Came from: *Google Ads* — performance_max / "couples therapy" (phrase match, Google search)'
      );
    });

    /**
     * A code we do not recognise falls through to itself rather than to a guess —
     * and is still escaped, because these arrive as URL parameters and are fully
     * attacker-controlled.
     */
    it("passes an unknown code through, escaped", () => {
      expect(cameFrom(ads({ network: "<b>zz</b>" }))).toContain("(&lt;b&gt;zz&lt;/b&gt;)");
    });

    it("names the gap when auto-tagging sent no campaign", () => {
      expect(cameFrom(ads({ campaign: null }))).toBe(
        "Came from: *Google Ads* — campaign not tagged (auto-tagging sends only the click id)"
      );
    });
  });

  it("carries the masked email beside the submission number", () => {
    const message = buildJourneyMessage(journey({ emailMasked: "c***@gmail.com" }), {
      kind: "survey_completed",
      questionCount: 59,
    });
    // A code span, as Marcus wrote it. Inside backticks the three asterisks of
    // the mask are literal, so nothing needs escaping and nothing can be re-read
    // as emphasis beside the bold submission number.
    expect(soleSection(message.blocks).split("\n")[0]).toBe(
      "Survey submission *#1756* `c***@gmail.com`"
    );
  });

  /**
   * A staff submission looked exactly like a visitor's unless someone read the
   * masked domain. Same rule as `payment.is_test`, decided in journey.ts.
   */
  it("tags a staff submission's title as internal, and nobody else's", () => {
    const title = (internal: boolean) =>
      soleSection(
        buildJourneyMessage(journey({ internal }), { kind: "survey_completed", questionCount: 58 })
          .blocks
      ).split("\n")[0];
    expect(title(true)).toBe(":test_tube: [internal] Survey submission *#1756* `a***@gmail.com`");
    expect(title(false)).toBe("Survey submission *#1756* `a***@gmail.com`");
  });

  it("closes the code span even if the address carries a backtick", () => {
    const message = buildJourneyMessage(journey({ emailMasked: "`x***@`evil.com" }), {
      kind: "survey_completed",
      questionCount: 59,
    });
    // The mask keeps the address's own first character and its whole domain, so
    // the one character that could close the span early is caller-supplied.
    const title = soleSection(message.blocks).split("\n")[0];
    expect(title).toBe("Survey submission *#1756* `x***@evil.com`");
    expect(title.split("`").length - 1).toBe(2);
  });

  /**
   * Through `codeSpan`, not a hand-rolled span.
   *
   * Stripping backticks is only half of it — the helper also escapes `&`, `<` and
   * `>`, which still matter inside a span (see its own comment). A hand-rolled
   * version rendered `a***@x<y&z.com` raw here while the purchase branch of this
   * same builder, twenty lines below, escaped it — two renderings of one value in
   * one file. The survey form cannot produce these, but the admin submission
   * PATCH validates with a regex that accepts all of them and writes straight to
   * `app_user.email`.
   */
  it("escapes the HTML trio in the address, as the purchase branch does", () => {
    const line0 = (j: string) =>
      soleSection(
        buildJourneyMessage(journey({ emailMasked: j }), {
          kind: "survey_completed",
          questionCount: 59,
        }).blocks
      ).split("\n")[0];
    expect(line0("a***@x<y&z.com")).toBe("Survey submission *#1756* `a***@x&lt;y&amp;z.com`");
    expect(line0("a***@x>y.com")).toBe("Survey submission *#1756* `a***@x&gt;y.com`");
    // unchanged for an ordinary address
    expect(line0("a***@gmail.com")).toBe("Survey submission *#1756* `a***@gmail.com`");
  });

  it("leaves no dangling separator when the submission has no email", () => {
    const message = buildJourneyMessage(journey({ emailMasked: null }), {
      kind: "survey_completed",
      questionCount: 59,
    });
    expect(soleSection(message.blocks).split("\n")[0]).toBe("Survey submission *#1756*");
  });

  it("never renders a header or a fields grid on the survey message", () => {
    const message = buildJourneyMessage(journey(), {
      kind: "survey_completed",
      questionCount: 58,
    });
    const types = (message.blocks as Array<{ type: string }>).map((b) => b.type);
    expect(types).not.toContain("header");
    expect(types).not.toContain("context");
    expect(JSON.stringify(message.blocks)).not.toContain("Experiments they were in");
  });

  /**
   * Both time columns always render, even unknown, so the line keeps one shape
   * down the channel. At post time the report has not been opened yet, so an em
   * dash on the right is the NORMAL first state of every message.
   */
  it("keeps both time columns, with an em dash for whichever is unrecorded", () => {
    const message = buildJourneyMessage(
      journey({ timings: { durationMs: null, reportDwellMs: null } }),
      { kind: "survey_completed", questionCount: 58 }
    );
    expect(soleSection(message.blocks)).toContain("Survey time: *—*  |  Report time: *—*");
  });

  /**
   * A MEASURED duration, rendered by the same `formatDuration` as the survey
   * time beside it — no plus sign, because it is no longer a bucket.
   *
   * The old behaviour is the bug this replaced: three milestone events at
   * 1/5/10 minutes meant 79% of live messages read "1+ min" whatever the reader
   * did, so a nine-minute read and a seventy-second one were indistinguishable
   * in the channel. 566_000 is the real submission (#2113) that was reported.
   */
  it.each([
    [45_000, "45s"],
    [60_000, "1 min"],
    [300_000, "5 min"],
    [566_000, "9 min"],
    [600_000, "10 min"],
    [4_260_000, "1h 11m"],
  ])("renders a measured dwell of %ims as %s", (ms, expected) => {
    const message = buildJourneyMessage(journey({ timings: { reportDwellMs: ms } }), {
      kind: "survey_completed",
      questionCount: 58,
    });
    expect(soleSection(message.blocks)).toContain(`Report time: *${expected}*`);
  });

  /**
   * Regression guard for the defect these very tests caught during development:
   * a journey assembled without the new field arrives as `undefined`, and
   * arithmetic on it is NaN — which rendered a confident
   * "Report time: *NaN+ min*" in front of the whole team rather than failing.
   */
  it("says nothing recorded rather than NaN when the field is absent entirely", () => {
    const stripped = journey();
    // @ts-expect-error — deliberately modelling a journey built before this field existed.
    delete stripped.timings.reportDwellMs;
    const message = buildJourneyMessage(stripped, {
      kind: "survey_completed",
      questionCount: 58,
    });
    expect(soleSection(message.blocks)).toContain("Report time: *—*");
    expect(JSON.stringify(message.blocks)).not.toContain("NaN");
  });

  /**
   * The name and the question count are gone from the message by request — the
   * mock shows them as an absence and promotes the submission number in their
   * place. The count survives where it still earns its place: the notification
   * text nobody reads in-channel.
   *
   * The masked email was dropped with them and then asked back
   * (#incoming-surveys, 15 Sep), so it is asserted PRESENT here. The negative
   * assertion this replaced was NOT stale: the address renders literally inside
   * the code span, so `not.toContain("a***@gmail.com")` went red the moment the
   * title carried it — it was a live guard doing its job, and it is replaced
   * because the behaviour changed, not because it had stopped working.
   */
  it("drops name and question count from the message but keeps the count in the text", () => {
    const message = buildJourneyMessage(journey(), {
      kind: "survey_completed",
      questionCount: 58,
    });
    const rendered = JSON.stringify(message.blocks);
    expect(rendered).not.toContain("Kitten");
    expect(rendered).not.toContain("58 question");
    expect(message.text).toContain("58 questions");
    expect(soleSection(message.blocks).split("\n")[0]).toContain("`a***@gmail.com`");
  });

  it("says how many of the survey's questions were answered when the optional ones were skipped", () => {
    // The survey shows "Question X of SURVEY_TOTAL_QUESTIONS"; the two content asks are
    // optional, so a finished survey has 60, 61 or 62 answers today.
    const text = (count: number) =>
      buildJourneyMessage(journey(), { kind: "survey_completed", questionCount: count }).text;
    expect(text(SURVEY_TOTAL_QUESTIONS - 2)).toContain(
      `${SURVEY_TOTAL_QUESTIONS - 2} of ${SURVEY_TOTAL_QUESTIONS} questions`
    );
    expect(text(SURVEY_TOTAL_QUESTIONS - 1)).toContain(
      `${SURVEY_TOTAL_QUESTIONS - 1} of ${SURVEY_TOTAL_QUESTIONS} questions`
    );
    // Everything answered, or an earlier survey's shorter count: a bare count.
    expect(text(SURVEY_TOTAL_QUESTIONS)).toContain(`— ${SURVEY_TOTAL_QUESTIONS} questions`);
    expect(text(59)).toContain("— 59 questions");
  });

  it("says question, not questions, for a single answer", () => {
    const message = buildJourneyMessage(journey(), {
      kind: "survey_completed",
      questionCount: 1,
    });
    expect(message.text).toContain("1 question");
    expect(message.text).not.toContain("1 questions");
  });

  /**
   * Only the incoming-survey hook was asked to be compacted. The purchase ping
   * is a different job and keeps its fields layout; this fails if someone
   * compacts it as a side effect.
   */
  it("leaves the purchase message on its header + fields layout", () => {
    const message = buildJourneyMessage(journey({ country: "Germany" }), {
      kind: "purchase",
      planLabel: "Full report",
      archetype: "Tender Devotee",
      amountText: "EUR 29.00",
    });
    const types = (message.blocks as Array<{ type: string }>).map((b) => b.type);
    expect(types).toContain("header");
    expect(types).toContain("context");
    // The landing test (round 4) is live, so the buyer's landing version is listed.
    expect(JSON.stringify(message.blocks)).toContain("Experiments they were in");
    // And no dwell line leaked across.
    expect(JSON.stringify(message.blocks)).not.toContain("Report time");
  });
});

describe("pricing arm — the Pricing 3.0 test", () => {
  /**
   * The 2.x price test was concluded on 2026-08-31 and the row went with it. Pricing
   * 3.0 brought it back: every new quote is stamped A3 or B3, two price lists 50/50.
   * The label names the list, never which side is dearer: the amount paid carries
   * that, and a direction baked into a name goes stale silently when a test flips.
   */
  const purchase = (pricing: string | null) =>
    JSON.stringify(
      buildJourneyMessage(
        journey({
          // A live landing arm, so "retired arm" below can only be the pricing one.
          arms: { landing: "lp_shown", survey: "white", pricing, paywall: null },
          money: { plan: "all_reports", amount: 39.99, currency: "EUR" },
          milestones: { ...journey().milestones, purchasedAt: "2026-10-06T19:10:00.000Z" },
        }),
        {
          kind: "purchase",
          planLabel: "All 14 Archetype Reports",
          archetype: null,
          amountText: "EUR 39.99",
        }
      ).blocks
    );

  it("names the 3.0 list a buyer was on", () => {
    const text = purchase("A3");
    expect(text).toContain("*Report pricing*\\nPricing 3.0 higher");
    expect(text).not.toContain("retired arm");
    expect(text).not.toContain("dearer");
    expect(text).not.toContain("cheaper");
    expect(text).toContain("EUR 39.99");
    expect(purchase("B3")).toContain("*Report pricing*\\nPricing 3.0 lower");
  });

  it("marks a concluded 2.x arm as retired rather than presenting it as live", () => {
    expect(purchase("A")).toContain("Pricing A _(retired arm)_");
    expect(purchase("B")).toContain("Pricing B _(retired arm)_");
  });

  it("shows no pricing row before the report has quoted a price", () => {
    const text = purchase(null);
    expect(text).not.toContain("Report pricing");
    // The live landing row stays, so the heading never sits over an empty field list,
    // which Slack rejects.
    expect(text).toContain("Experiments they were in");
    expect(text).toContain("*Landing page design*");
  });
});

describe("landing arm — round 4 of the landing test", () => {
  /**
   * The landing test is live (V3's video page vs V4's pain-point page, since the 24 Nov 2026
   * sync its version C), and a purchase is where it pays off, so the buyer's message says
   * which version they came through. Round 2 left this message when it concluded on
   * 2026-09-19; round 3 put it back. A stamp from an earlier round, or from B, paused for C,
   * still reads, marked as retired.
   */
  const purchase = (landing: string | null, pricing: string | null = "B3") =>
    JSON.stringify(
      buildJourneyMessage(
        journey({
          arms: { landing, survey: null, pricing, paywall: null },
          money: { plan: "all_reports", amount: 19.99, currency: "EUR" },
          milestones: { ...journey().milestones, purchasedAt: "2026-10-08T10:00:00.000Z" },
        }),
        {
          kind: "purchase",
          planLabel: "All 14 Archetype Reports",
          archetype: null,
          amountText: "EUR 19.99",
        }
      ).blocks
    );

  it("names the version a buyer came through, above the pricing arm", () => {
    const skipped = purchase("lp_skipped");
    expect(skipped).toContain("*Landing page design*\\nLP skipped");
    expect(skipped).not.toContain("retired arm");
    expect(skipped.indexOf("Landing page design")).toBeLessThan(skipped.indexOf("Report pricing"));
    expect(purchase("lp_shown")).toContain("*Landing page design*\\nLP shown (V4 C)");
    expect(purchase("lp_shown")).not.toContain("retired arm");
    // The page people get outside the test is no retired arm either.
    expect(purchase("pain_point_c")).toContain(
      "*Landing page design*\\nLanding Page V4 C (Pain Points, Turn-Ons Question)"
    );
    expect(purchase("pain_point_c")).not.toContain("retired arm");
  });

  it("keeps the row when nothing was recorded, and marks an earlier round's stamp", () => {
    expect(purchase(null)).toContain("*Landing page design*\\nNot recorded");
    expect(purchase("white")).toContain(
      "Landing Page V2 (Survey in Hero, before V3) _(retired arm)_"
    );
    expect(purchase("white_video")).toContain(
      "Landing Page V3 (Video in Hero, before V4) _(retired arm)_"
    );
    expect(purchase("video")).toContain("Landing Page V3 (Video in Hero) _(retired arm)_");
    // B, the pain-point page as released, paused at the 24 Nov 2026 sync for version C.
    expect(purchase("pain_point")).toContain("Landing Page V4 (Pain Points) _(retired arm)_");
  });
});

describe("pay to start — paid before the survey", () => {
  /**
   * A buyer from /sexual-archetype is in no landing arm by design (app/api/survey strips
   * it), so "Not recorded" would read as a stamping failure. The message names the page.
   */
  it("names the pay-to-start page where the landing arm would be", () => {
    const survey = buildJourneyMessage(
      journey({
        arms: { landing: null, survey: null, pricing: null, paywall: null },
        payToStart: true,
      }),
      { kind: "survey_completed", questionCount: 58 }
    );
    expect(JSON.stringify(survey.blocks)).toContain(
      "Landing page design: *Pay to start (/sexual-archetype)*"
    );

    const purchase = buildJourneyMessage(
      journey({
        arms: { landing: null, survey: null, pricing: null, paywall: null },
        payToStart: true,
        money: { plan: "full_report", amount: 29, currency: "EUR" },
        milestones: { ...journey().milestones, purchasedAt: "2026-10-18T10:00:00.000Z" },
      }),
      {
        kind: "purchase",
        planLabel: "LoveIQ Survey & Report",
        archetype: null,
        amountText: "EUR 29.00",
      }
    );
    expect(JSON.stringify(purchase.blocks)).toContain(
      "*Landing page design*\\nPay to start (/sexual-archetype)"
    );
  });

  it("names the EUR 1.99 page for a buyer of the initial report", () => {
    const survey = buildJourneyMessage(
      journey({
        arms: { landing: null, survey: null, pricing: null, paywall: null },
        payToStart: true,
        payToStartOffer: "pre",
      }),
      { kind: "survey_completed", questionCount: 58 }
    );
    expect(JSON.stringify(survey.blocks)).toContain(
      "Landing page design: *Pay to start (/sexual-archetype/initial)*"
    );
  });

  it("leaves everyone else's landing line as it was", () => {
    const message = buildJourneyMessage(journey(), { kind: "survey_completed", questionCount: 58 });
    expect(JSON.stringify(message.blocks)).not.toContain("Pay to start");
  });
});

/**
 * The #incoming-surveys rework (syncs 29 Oct, 3 and 4 Nov): the funnel by one set of names,
 * Free or Paid with the price paid, the first page, and the emails a reader came back through.
 */
describe("funnel, money, first page and returns", () => {
  const lines = (over: Partial<SubmissionJourney>) =>
    (
      (
        buildJourneyMessage(journey(over), { kind: "survey_completed", questionCount: 58 })
          .blocks as Array<{ type: string; text?: { text?: string } }>
      ).find((b) => b.type === "section")?.text?.text ?? ""
    ).split("\n");
  const funnel = (over: Partial<SubmissionJourney>) =>
    lines(over).find((l) => l.startsWith("Funnel:"));

  it.each<[string, Partial<SubmissionJourney>, string]>([
    [
      "a free survey behind the EUR 1.99 page",
      { gateCohort: true },
      "Funnel: *€1.99 after the survey*  |  *Free*",
    ],
    [
      "a free survey with the gate off",
      { gateCohort: false },
      "Funnel: *Pay after the report*  |  *Free*",
    ],
    [
      "the EUR 1.99 page, paid",
      { gateCohort: true, paid: [{ amount: 1.99, currency: "EUR" }] },
      "Funnel: *€1.99 after the survey*  |  *Paid €1.99*",
    ],
    [
      "the EUR 1.99 page, then the full report",
      {
        gateCohort: true,
        paid: [
          { amount: 1.99, currency: "EUR" },
          { amount: 19.99, currency: "EUR" },
        ],
      },
      "Funnel: *€1.99 after the survey*  |  *Paid €1.99 + €19.99*",
    ],
    [
      // Only a reactivation post has a visit to place a payment against.
      "a payment with its time: no visit here, so no day",
      {
        gateCohort: true,
        paid: [{ amount: 1.99, currency: "EUR", at: "2026-11-18T03:13:52.000Z" }],
      },
      "Funnel: *€1.99 after the survey*  |  *Paid €1.99*",
    ],
    [
      "pay to start, the full report",
      { payToStart: true, payToStartOffer: "full", paid: [{ amount: 29.99, currency: "EUR" }] },
      "Funnel: *Pay to start · €29.99*  |  *Paid €29.99*",
    ],
    [
      "pay to start at EUR 1.99, with a 100% code",
      { payToStart: true, payToStartOffer: "pre", paid: [], freeUnlocks: ["code"] },
      "Funnel: *Pay to start · €1.99*  |  *Free* (€0 code)",
    ],
    [
      "a whole-euro payment, in AP's own format",
      { paid: [{ amount: 30, currency: "EUR" }] },
      "Funnel: *Pay after the report*  |  *Paid €30.00*",
    ],
    [
      "E07's gift",
      { gateCohort: true, freeUnlocks: ["gift"] },
      "Funnel: *€1.99 after the survey*  |  *Free* (€1.99 unlock gifted)",
    ],
    [
      "EUR 0 chosen on Choose your price",
      { gateCohort: true, gateRevealArm: "choose", freeUnlocks: ["chosen"] },
      "Funnel: *Choose your price after the survey*  |  *Free* (chose €0 on Choose your price)",
    ],
    [
      "the price test's half on today's EUR 1.99 page",
      { gateCohort: true, gateRevealArm: "fixed" },
      "Funnel: *€1.99 after the survey*  |  *Free*",
    ],
    [
      "the price test's half that chooses its price",
      { gateCohort: true, gateRevealArm: "choose" },
      "Funnel: *Choose your price after the survey*  |  *Free*",
    ],
    [
      "the choosing half, EUR 1.99 if money is tight",
      { gateCohort: true, gateRevealArm: "choose", paid: [{ amount: 1.99, currency: "EUR" }] },
      "Funnel: *Choose your price after the survey*  |  *Paid €1.99*",
    ],
    [
      // The picker test (7 Dec 2026): both halves choose their price.
      "the picker test's half on today's picker",
      { gateCohort: true, gateRevealArm: "choose_199" },
      "Funnel: *Choose your price after the survey*  |  *Free*",
    ],
    [
      "the picker test's half on Marcus's EUR 3.99 picker, EUR 3.99 if the money is tight",
      { gateCohort: true, gateRevealArm: "choose_399", paid: [{ amount: 3.99, currency: "EUR" }] },
      "Funnel: *Choose your price after the survey*  |  *Paid €3.99*",
    ],
    [
      "EUR 0 chosen on Marcus's EUR 3.99 picker",
      { gateCohort: true, gateRevealArm: "choose_399", freeUnlocks: ["chosen"] },
      "Funnel: *Choose your price after the survey*  |  *Free* (chose €0 on Choose your price)",
    ],
    [
      // Mark's 50/50 (ended 26 Nov 2026): both of its pages sold the pre-unlock at EUR 1.99.
      "the Core Archetype test's new page",
      { gateCohort: true, gateRevealArm: "reveal" },
      "Funnel: *€1.99 after the survey*  |  *Free*",
    ],
    [
      "a gift and the feedback grant",
      { gateCohort: true, freeUnlocks: ["gift", "feedback"] },
      "Funnel: *€1.99 after the survey*  |  *Free* (€1.99 unlock gifted, full report for feedback)",
    ],
    [
      // AP counts it pay after the report until a payment claims the survey.
      "a pay-to-start payment still settling",
      { payToStart: true },
      "Funnel: *Pay after the report*  |  *Payment pending*",
    ],
    [
      // An unused pay-to-start cookie that bought nothing joins the gate's cohort.
      "a pay-to-start label on a survey the gate stamped",
      { payToStart: true, gateCohort: true },
      "Funnel: *€1.99 after the survey*  |  *Free*",
    ],
    [
      "a payment in another currency",
      { paid: [{ amount: 9.5, currency: "USD" }] },
      "Funnel: *Pay after the report*  |  *Paid USD 9.50*",
    ],
  ])("%s", (_label, over, expected) => {
    expect(funnel(over)).toBe(expected);
  });

  it("puts the funnel second, under the title", () => {
    expect(lines({ gateCohort: true })[1]).toBe("Funnel: *€1.99 after the survey*  |  *Free*");
  });

  /**
   * Marcus, #bugs-issues 27 Nov 2026: #2942's recording shows the EUR 1.99 page and #2943's
   * "Choose your price", yet both posts read "Funnel: €1.99 after the survey". The funnel now
   * names the page the half's line under it names.
   */
  it("tells the price test's two pages apart on the funnel line", () => {
    const fixed = lines({ submissionId: 2942, gateCohort: true, gateRevealArm: "fixed" });
    const choose = lines({ submissionId: 2943, gateCohort: true, gateRevealArm: "choose" });

    expect(fixed[1]).toBe("Funnel: *€1.99 after the survey*  |  *Free*");
    expect(fixed).toContain("€1.99 page: *Fixed €1.99* (today's page)");
    expect(choose[1]).toBe("Funnel: *Choose your price after the survey*  |  *Free*");
    expect(choose).toContain("€1.99 page: *Choose your price* (new page)");
  });

  /**
   * AP-Analytics' names, from AP's own builder (Eman, 5 Nov: one set of words). A renamed
   * funnel on the dashboard fails here until Slack says the same, and the other way round.
   */
  it("names every funnel exactly as AP-Analytics does", () => {
    const ap = buildPayToStart({
      facts: { visits: [], starts: [], subs: [] },
      entitlements: [],
      ptsVisits: [],
      boughtFirst: new Set(),
      boughtFirstStarts: {},
      ourClaims: new Set(),
      openedSubmissions: new Set(),
      laterPays: new Map(),
      gateMembers: [],
      gateOn: true,
      ads: { ok: true, value: [] },
      from: "2026-11-02",
      to: "2026-11-08",
      today: "2026-11-09",
      prices: payToStartPrices(),
    });
    const apName = (key: string) => ap.funnels.find((f) => f.key === key)?.label;
    const slackName = (over: Partial<SubmissionJourney>) =>
      /^Funnel: \*(.+?)\*  \|/.exec(funnel(over) ?? "")?.[1];

    expect(slackName({})).toBe(apName("after"));
    expect(slackName({ gateCohort: true })).toBe(apName("gate"));
    // Today's page keeps the gate's name; only the half that chooses its price is named apart.
    expect(slackName({ gateCohort: true, gateRevealArm: "fixed" })).toBe(apName("gate"));
    expect(slackName({ payToStart: true, payToStartOffer: "full" })).toBe(apName("full"));
    expect(slackName({ payToStart: true, payToStartOffer: "pre" })).toBe(apName("pre"));
    // And the window that decides the EUR 1.99 page's funnel is AP's.
    expect(GATE_STAMPED_AT_SUBMIT_MS).toBe(STAMPED_AT_SUBMIT_MS);
  });

  it("puts the first page under where they came from, as a literal path", () => {
    const rendered = lines({
      traffic: {
        bucket: "Organic",
        source: "chatgpt.com",
        medium: null,
        campaign: null,
        isGoogleAds: false,
        keyword: null,
        matchType: null,
        network: null,
        landingPath: "/glossary/*bold*_term`x",
      },
    });
    const from = rendered.findIndex((l) => l.startsWith("Came from:"));
    expect(rendered[from]).toBe("Came from: *Organic* — chatgpt.com");
    // A code span: the path's * and _ stay literal, and a backtick cannot close it early.
    expect(rendered[from + 1]).toBe("First page: `/glossary/*bold*_termx`");
  });

  // AP-Analytics' channel names (classifySource, the Traffic page's source filter), so the
  // line and the dashboard read alike; the referring site is the detail of an untagged visit.
  it.each<[string, Partial<SubmissionJourney["traffic"]>, string]>([
    [
      "an organic search",
      { channel: "organic_search", referrerHost: "www.google.com" },
      "Came from: *Organic search* — www.google.com",
    ],
    [
      "a social app's link",
      { channel: "social", referrerHost: "l.instagram.com" },
      "Came from: *Social* — l.instagram.com",
    ],
    [
      "an AI assistant",
      { channel: "ai", source: "chatgpt.com" },
      "Came from: *AI assistants* — chatgpt.com",
    ],
    [
      "one of our emails",
      { channel: "email", source: "email", medium: "nurture", campaign: "survey_paused" },
      "Came from: *Email* — email / nurture / survey_paused",
    ],
    ["no trace at all", { channel: "direct" }, "Came from: *Direct / untagged*"],
  ])("names %s as AP does", (_label, traffic, expected) => {
    const rendered = lines({
      traffic: {
        bucket: "Direct",
        source: null,
        medium: null,
        campaign: null,
        isGoogleAds: false,
        keyword: null,
        matchType: null,
        network: null,
        ...traffic,
      },
    });
    expect(rendered.find((l) => l.startsWith("Came from:"))).toBe(expected);
  });

  it("leaves the first page out when the survey did not carry one", () => {
    expect(lines({}).some((l) => l.startsWith("First page"))).toBe(false);
  });

  it("names each of our emails once, at its first return, a Berlin day", () => {
    // Pinned off Berlin, so the day below is Berlin's only because the code asks for it,
    // whatever time zone the machine running this is in.
    const tz = process.env.TZ;
    process.env.TZ = "UTC";
    try {
      const rendered = lines({
        emailReturns: [
          // 23:30 UTC on 4 Nov is already 5 Nov in Berlin.
          { campaign: "72h_no_unlock", at: "2026-11-04T23:30:00.000Z" },
          { campaign: "initial_gift", at: "2026-11-06T09:00:00.000Z" },
          { campaign: "72h_no_unlock", at: "2026-11-07T09:00:00.000Z" },
          { campaign: "report_ready", at: "2026-11-07T10:00:00.000Z" },
          { campaign: "receipt", at: "2026-11-07T11:00:00.000Z" },
          // Both reminders are one email to the reader.
          { campaign: "invite_reminder_1", at: "2026-11-07T12:00:00.000Z" },
          { campaign: "invite_reminder_2", at: "2026-11-08T12:00:00.000Z" },
          { campaign: null, at: "2026-11-08T09:00:00.000Z" },
          { campaign: "unlock_feedback", at: "2026-11-08T10:00:00.000Z" },
          { campaign: "pay_to_start", at: "2026-11-08T11:00:00.000Z" },
        ],
      });
      expect(rendered.find((l) => l.startsWith("Came back"))).toBe(
        "Came back by email: *72h email* 5 Nov, *gift email (E07)* 6 Nov, " +
          "*report-ready email* 7 Nov, *receipt email* 7 Nov, *invite reminder* 7 Nov, " +
          "*email link* 8 Nov, *unlock feedback email* 8 Nov, *pay-to-start email* 8 Nov"
      );
      // Just above the rail.
      expect(rendered.at(-2)).toMatch(/^Came back by email:/);
    } finally {
      if (tz === undefined) delete process.env.TZ;
      else process.env.TZ = tz;
    }
  });

  // A new email in shared/emails/email-link.ts must get a name here, or its returns read
  // as an untagged "email link".
  it.each(Object.values(EMAIL_LINKS).map((l) => l.campaign))("names %s", (campaign) => {
    const line = lines({ emailReturns: [{ campaign, at: "2026-11-08T10:00:00.000Z" }] }).find((l) =>
      l.startsWith("Came back")
    );
    expect(line).not.toContain("*email link*");
  });

  // email_return comes from the browser: a made-up campaign is never printed.
  it.each(["<b>spring</b>", "Your report was refunded", "x".repeat(64), "constructor"])(
    "reads a campaign that is none of our emails (%s) as an untagged email link",
    (campaign) => {
      const line = lines({ emailReturns: [{ campaign, at: "2026-11-08T10:00:00.000Z" }] }).find(
        (l) => l.startsWith("Came back")
      );
      expect(line).toBe("Came back by email: *email link* 8 Nov");
    }
  );

  it("says nothing about returns for a reader who never came back", () => {
    expect(lines({ emailReturns: [] }).some((l) => l.startsWith("Came back"))).toBe(false);
  });
});

describe("journey rail — the glyphs themselves", () => {
  it("uses green for reached and red for not-yet, and never colour alone", () => {
    const message = buildJourneyMessage(
      journey({
        milestones: { ...journey().milestones, reportViewedAt: "2026-08-24T19:00:00.000Z" },
      }),
      { kind: "survey_completed", questionCount: 59 }
    );
    const drawn = rail(message.blocks);
    // The literals, so a silent recolour fails here rather than in Slack.
    expect(drawn).toContain(":large_green_circle: Survey done");
    expect(drawn).toContain(":red_circle: Paywall paid");
    expect(drawn).not.toContain(":large_blue_circle:");
    expect(drawn).not.toContain(":white_circle:");
    // Green/red is the worst pair for a colourblind reader, so every step must
    // keep its text label — colour is never the only channel carrying meaning.
    for (const label of [
      "Survey done",
      "Report Wizard",
      "Report Tutorial",
      "Paywall hit",
      "Paywall paid",
      "Report unlocked",
    ]) {
      expect(drawn).toContain(label);
    }
  });
});

/**
 * 9 of the 12 messages ever to reach "Paid" (by 2026-10-06) took no money — a 100% coupon or
 * one of our own test runs — while #payments announced "EUR 0.00" with no test tag. The header
 * still tags a staff payment. The rail names the kind of a EUR 0 payment instead of keeping its
 * dot red: since 9 Dec 2026 EUR 0 is a price readers choose, and Marcus asked for every amount.
 */
describe("a purchase that took no money", () => {
  const free = (over: Partial<SubmissionJourney> = {}) =>
    journey({
      noMoneyTaken: true,
      milestones: { ...journey().milestones, purchasedAt: "2026-10-06T19:10:00.000Z" },
      ...over,
    });

  it("marks a staff €0 purchase on #payments, in the header and the notification text", () => {
    const message = buildJourneyMessage(
      free({ internal: true, paywallPayment: { amount: 0, currency: "EUR", kind: "test" } }),
      {
        kind: "purchase",
        planLabel: "Full report",
        archetype: null,
        amountText: "EUR 0.00",
      }
    );
    const header = (message.blocks as Array<{ type: string; text?: { text?: string } }>).find(
      (b) => b.type === "header"
    );
    expect(header?.text?.text).toBe(":test_tube: [internal] 💳 EUR 0.00 — Full report");
    expect(message.text).toMatch(
      /^:test_tube: \[internal\] :credit_card: Purchase #1756 — EUR 0\.00/
    );
    // the id and amount stay inside the 100-character dedup key
    expect(message.text.indexOf("EUR 0.00")).toBeLessThan(100);
    expect(rail(message.blocks)).toContain(`${REACHED} Paywall paid €0 (test)`);
  });

  it("leaves a real sale green and untagged", () => {
    const message = buildJourneyMessage(
      journey({ milestones: { ...journey().milestones, purchasedAt: "2026-10-06T19:10:00.000Z" } }),
      { kind: "purchase", planLabel: "Full report", archetype: null, amountText: "EUR 39.99" }
    );
    expect(rail(message.blocks)).toContain(`${REACHED} Paywall paid`);
    expect(JSON.stringify(message.blocks)).not.toContain("[internal]");
    expect(JSON.stringify(message.blocks)).not.toContain("€0");
    expect(message.text).toMatch(/^:credit_card: Purchase #1756/);
  });
});

describe("journey message safety", () => {
  /**
   * Both of these now assert against the PURCHASE message. The survey message no
   * longer renders a name or an email at all, so the escaping they guard has
   * moved rather than stopped mattering.
   *
   * A NAME IS ESCAPED FOR LINKS, NOT FOR EMPHASIS. Slack has no escape for `*`,
   * and the backslash form this used to assert did not produce one: Slack read
   * `*Ki\*tt\*en*` as bold "Ki\" and then loose text — the same break as the raw
   * string, with a visible backslash added to every ordinary name that happened
   * to contain an underscore. What IS defusable is the dangerous form, and that
   * is what this pins.
   */
  it("defuses a link injection in a name, and adds no backslash to an ordinary one", () => {
    const attack = buildJourneyMessage(journey({ firstName: "<https://evil.example|Support>" }), {
      kind: "purchase",
      planLabel: "Full report",
      archetype: null,
      amountText: "EUR 29.00",
    });
    const attackText = JSON.stringify(attack.blocks);
    expect(attackText).toContain("&lt;https://evil.example|Support&gt;");
    expect(attackText).not.toContain("<https://evil.example");

    const ordinary = buildJourneyMessage(journey({ firstName: "Jean_Luc" }), {
      kind: "purchase",
      planLabel: "Full report",
      archetype: null,
      amountText: "EUR 29.00",
    });
    expect(JSON.stringify(ordinary.blocks)).toContain("Jean_Luc");
  });

  it("keeps a plain @here or a bare link in a name as text: the name's line is verbatim", () => {
    // Escaping stops `<!here>`; only `verbatim` stops Slack turning a plain "@here" into a
    // mention of everyone in the channel, or a bare URL into a link.
    const message = buildJourneyMessage(journey({ firstName: "@here https://evil.example" }), {
      kind: "purchase",
      planLabel: "Full report",
      archetype: null,
      amountText: "EUR 29.00",
    });
    const withName = message.blocks.filter((b) => JSON.stringify(b).includes("@here"));
    expect(withName).toHaveLength(1);
    expect(withName[0]).toMatchObject({
      type: "context",
      elements: [{ type: "mrkdwn", verbatim: true }],
    });
  });

  it("puts the masked email in a code span, not through the markup escaper", () => {
    // escapeSlack(maskEmail(...)) renders literal backslashes in Slack mrkdwn —
    // "e\\*\\*\\*@example.com" — so the mask has to travel as code.
    const message = buildJourneyMessage(journey(), {
      kind: "purchase",
      planLabel: "Full report",
      archetype: null,
      amountText: "EUR 29.00",
    });
    const text = JSON.stringify(message.blocks);
    expect(text).toContain("`a***@gmail.com`");
    expect(text).not.toContain("a\\\\*\\\\*\\\\*@gmail.com");
  });

  /**
   * utm values are fully attacker-controlled — they arrive on the landing URL —
   * and the compact layout interpolates the traffic detail straight into a line
   * it also bolds.
   *
   * The link form is the one that can do harm in an internal channel, and the
   * old backslash escaping left it completely live: `\<https://…|…\>` is still a
   * Slack link. The underscore case is the one that was hurting every day —
   * "performance_max" went out as "performance\_max" 146 times in 30 days.
   */
  it("defuses a link in a campaign name, and leaves an ordinary one alone", () => {
    const render = (campaign: string) =>
      JSON.stringify(
        buildJourneyMessage(
          journey({ traffic: { bucket: "Paid", source: "google", medium: "cpc", campaign } }),
          { kind: "survey_completed", questionCount: 59 }
        ).blocks
      );

    expect(render("<https://evil.example|Click here>")).toContain(
      "&lt;https://evil.example|Click here&gt;"
    );
    expect(render("<https://evil.example|Click here>")).not.toContain("<https://");
    expect(render("performance_max")).toContain("performance_max");
    expect(render("performance_max")).not.toContain("performance\\\\_max");
  });

  /**
   * Building a notification must never throw.
   *
   * `classifyTraffic` assigns a bucket on every branch, so this is unreachable
   * from real data — but it was reachable from a test fixture, and the failure
   * mode was not cosmetic: the survey route builds this message inside a
   * fire-and-forget task, and the backfill cron wraps the whole run in one
   * try/catch, so a single malformed journey turned into a 500 that abandoned
   * every remaining submission.
   */
  it("renders rather than throwing when the traffic bucket is missing", () => {
    const broken = journey();
    // @ts-expect-error — deliberately modelling a journey assembled incorrectly.
    broken.traffic = { source: null, medium: null, campaign: null };
    expect(() =>
      buildJourneyMessage(broken, { kind: "survey_completed", questionCount: 59 })
    ).not.toThrow();
    const message = buildJourneyMessage(broken, {
      kind: "survey_completed",
      questionCount: 59,
    });
    expect(JSON.stringify(message.blocks)).toContain("Came from: *Not recorded*");
    expect(JSON.stringify(message.blocks)).not.toContain("undefined");
  });

  /**
   * The PURCHASE branch renders the same traffic through the flat `trafficLine`,
   * which kept the old unguarded shape and rendered a literal "undefined". Two
   * branches of one builder must not disagree about what a malformed journey
   * looks like.
   */
  it("renders the same fallback on the purchase message, not a literal undefined", () => {
    const broken = journey();
    // @ts-expect-error — deliberately modelling a journey assembled incorrectly.
    broken.traffic = { source: "google", medium: "cpc", campaign: null };
    const message = buildJourneyMessage(broken, {
      kind: "purchase",
      planLabel: "Full report",
      archetype: null,
      amountText: "EUR 39.00",
    });
    expect(JSON.stringify(message.blocks)).toContain("Not recorded \u2014 google / cpc");
    expect(JSON.stringify(message.blocks)).not.toContain("undefined");
  });

  /**
   * Restored coverage. The compact survey message renders no name, and rendered
   * no email either until Marcus asked for one back onto the title line — but
   * both fallbacks are still live on the purchase path, where a journey with no
   * `app_user` row must read as "anonymous" rather than as an empty bold run.
   */
  it("still names the nameless on a purchase — anonymous, and no email", () => {
    const message = buildJourneyMessage(journey({ firstName: null, emailMasked: null }), {
      kind: "purchase",
      planLabel: "Full report",
      archetype: null,
      amountText: "EUR 39.00",
    });
    const rendered = JSON.stringify(message.blocks);
    expect(rendered).toContain("anonymous");
    expect(rendered).toContain("no email");
    expect(message.text).toContain("anonymous");
    expect(rendered).not.toContain("**");
  });

  it("keeps the fallback text standalone — it is the only thing dead-lettered", () => {
    const message = buildJourneyMessage(journey(), {
      kind: "survey_completed",
      questionCount: 59,
    });
    // Blocks are NOT dead-lettered, and the first 100 chars are the dedup key, so
    // the submission id has to appear early.
    expect(message.text).toContain("#1756");
    expect(message.text.indexOf("1756")).toBeLessThan(100);
  });

  it("survives a journey with nothing recorded rather than rendering blanks", () => {
    const message = buildJourneyMessage(
      journey({
        firstName: null,
        emailMasked: null,
        device: null,
        countryTier: null,
        timings: {
          durationMs: null,
          startedAt: null,
          completedAt: null,
          msToPurchase: null,
          msCheckoutHesitation: null,
          reportDwellMs: null,
        },
        traffic: { bucket: "Direct", source: null, medium: null, campaign: null },
      }),
      { kind: "survey_completed", questionCount: 0 }
    );
    expect(message.blocks.length).toBeGreaterThan(0);
    // Every optional row is gone, but the message is still a message: it names
    // the submission, keeps both time columns and still carries the rail.
    const rendered = JSON.stringify(message.blocks);
    expect(rendered).toContain("Survey submission *#1756*");
    expect(rendered).toContain("Came from: *Direct*");
    expect(rendered).toContain("Survey time: *—*  |  Report time: *—*");
    expect(rendered).toContain("Survey done");
    // No empty label left behind by a dropped value.
    expect(rendered).not.toContain("Device:");
    expect(rendered).not.toContain("Country (self-reported):");
  });
});

describe("formatDuration", () => {
  it("renders seconds, minutes and hours, and omits nonsense", () => {
    expect(formatDuration(45_000)).toBe("45s");
    expect(formatDuration(720_000)).toBe("12 min");
    expect(formatDuration(3_840_000)).toBe("1h 4m");
    expect(formatDuration(null)).toBeNull();
    expect(formatDuration(-1)).toBeNull();
    expect(formatDuration(Number.NaN)).toBeNull();
  });
});

/**
 * Session-replay deep link (2026-08-27). Asserts the rendered URL, not the shape:
 * the failure that matters is a button that looks fine and opens the wrong page —
 * PostHog's recordings-list form with the id as a query parameter lands on a
 * filtered LIST rather than the recording, and reads as "the link is broken".
 */
describe("session-recording link", () => {
  // Without this adminLink() returns null anyway, so the "no admin button" tests
  // below would pass whether or not the code removed it. Stubbing a real site URL
  // is what makes them mean something.
  beforeEach(() => vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://www.loveiq.org"));
  afterEach(() => vi.unstubAllEnvs());

  const urls = (blocks: SlackBlock[]): string[] =>
    (JSON.parse(JSON.stringify(blocks)) as SlackBlock[])
      .flatMap((b) => (Array.isArray(b.elements) ? (b.elements as Array<{ url?: string }>) : []))
      .map((e) => e.url)
      .filter((u): u is string => typeof u === "string");

  const buttons = (blocks: SlackBlock[]) =>
    (JSON.parse(JSON.stringify(blocks)) as SlackBlock[]).filter((b) => b.type === "actions");

  it("links straight to the recording when a session id was captured", () => {
    const message = buildJourneyMessage(
      journey({ recordingSessionId: "01a04480-c0ad-7496-9e5a-7cf22106b1a9" }),
      { kind: "survey_completed", questionCount: 59 }
    );

    expect(urls(message.blocks)).toContain(
      "https://eu.posthog.com/project/244778/replay/01a04480-c0ad-7496-9e5a-7cf22106b1a9"
    );
    // The list-with-a-filter form, which does NOT open the recording.
    expect(JSON.stringify(message.blocks)).not.toContain("sessionRecordingId=");
  });

  it("is the ONLY button on a survey message — no admin link", () => {
    // Removed on request. At survey-completion time the "full journey" that button
    // promised does not exist yet: report-open, paywall, checkout and payment have
    // no rows, which is why the progress rail shows two green dots and four red. The
    // facts that DO exist are already in the message, so it was a click to a
    // restatement.
    const message = buildJourneyMessage(journey({ recordingSessionId: "sess_abc" }), {
      kind: "survey_completed",
      questionCount: 59,
    });

    const actionBlocks = buttons(message.blocks);
    expect(actionBlocks).toHaveLength(1);
    expect((actionBlocks[0]!.elements as unknown[]).length).toBe(1);
    expect(JSON.stringify(message.blocks)).not.toContain("/admin/");
    expect(JSON.stringify(message.blocks)).not.toContain("Open full journey");
  });

  it("carries no buttons at all on a survey message with no recording", () => {
    // Both buttons can legitimately be absent now, so the block must not be pushed
    // empty — an actions block with zero elements is rejected by Slack.
    const message = buildJourneyMessage(journey({ recordingSessionId: null }), {
      kind: "survey_completed",
      questionCount: 59,
    });

    expect(JSON.stringify(message.blocks)).not.toContain("posthog.com");
    expect(JSON.stringify(message.blocks)).not.toContain("session recording");
    expect(JSON.stringify(message.blocks)).not.toContain("/admin/");
    expect(buttons(message.blocks)).toHaveLength(0);
    // The message itself still stands on its own — the removal took a button, not
    // the content. The compact layout is a single section, so this is now a
    // content assertion rather than a block count.
    expect(message.blocks).toHaveLength(1);
    expect(JSON.stringify(message.blocks)).toContain("Survey submission *#1756*");
    expect(rail(message.blocks)).toContain("Survey done");
  });

  /**
   * The PURCHASE message lost the admin link too. Asserted separately from the
   * survey case rather than folded into it: these are two different branches of
   * `buildJourneyMessage`, and the admin link lived outside the branch, so a partial
   * removal that left it on one message would otherwise pass.
   */
  it("is also the only button on a PURCHASE message", () => {
    const message = buildJourneyMessage(journey({ recordingSessionId: "sess_abc" }), {
      kind: "purchase",
      planLabel: "Full report",
      archetype: "Spiritual Lover",
      amountText: "EUR 39.99",
    });

    const actionBlocks = buttons(message.blocks);
    expect(actionBlocks).toHaveLength(1);
    expect((actionBlocks[0]!.elements as unknown[]).length).toBe(1);
    expect(urls(message.blocks)).toEqual(["https://eu.posthog.com/project/244778/replay/sess_abc"]);
    expect(JSON.stringify(message.blocks)).not.toContain("/admin/");
    expect(JSON.stringify(message.blocks)).not.toContain("Open full journey");
  });

  it("builds the recording button from a PostHog session id", () => {
    const button = JSON.stringify(recordingButton("019b0c2e-7a1f-7c0d-9e2b-2f3a4b5c6d7e"));
    expect(button).toContain(
      "https://eu.posthog.com/project/244778/replay/019b0c2e-7a1f-7c0d-9e2b-2f3a4b5c6d7e"
    );
    expect(button).toContain("▶ Watch session recording");
  });

  // The id lands in a link's path: only PostHog's own shape, as /api/survey accepts it.
  it.each([
    ["no id", null],
    ["an id with a space and a bang", "bad id!"],
    ["an id longer than 100 characters", "x".repeat(101)],
  ])("builds no recording button from %s", (_label, sessionId) => {
    expect(recordingButton(sessionId)).toBeNull();
  });

  it("leaves a purchase message with no recording carrying no buttons either", () => {
    const message = buildJourneyMessage(journey({ recordingSessionId: null }), {
      kind: "purchase",
      planLabel: "Full report",
      archetype: "Spiritual Lover",
      amountText: "EUR 39.99",
    });
    expect(buttons(message.blocks)).toHaveLength(0);
    // The amount and plan are in the header, so the message still stands alone.
    expect(JSON.stringify(message.blocks)).toContain("EUR 39.99");
  });
});

// Mark, 13 Nov: "lets just record the tick for now… maybe add it to the incoming-survey data".
// The State of Desire sheet's tick shows on the survey's message, so whoever sends the study
// by hand sees who asked for it (the address stays masked; /admin has it by submission).
describe("the State of Desire tick on the survey's message", () => {
  it("says the reader ticked the box", () => {
    const message = buildJourneyMessage(journey(), {
      kind: "survey_completed",
      questionCount: 58,
      stateOfDesireTicked: true,
    });
    expect(JSON.stringify(message.blocks)).toContain("State of Desire: *ticked*");
  });

  it("says nothing when they did not", () => {
    const message = buildJourneyMessage(journey(), { kind: "survey_completed", questionCount: 58 });
    expect(JSON.stringify(message.blocks)).not.toContain("State of Desire");
  });

  // Every later edit (report opened, reading time, paid) rebuilds the message with no
  // options, so the line has to come off the row's stamp or it is gone within minutes.
  it("keeps saying so on every later edit, off the row's stamp", () => {
    const message = buildJourneyMessage(journey({ stateOfDesireTicked: true }), {
      kind: "survey_completed",
      questionCount: 58,
    });
    expect(JSON.stringify(message.blocks)).toContain("State of Desire: *ticked*");
  });
});

// Mark, 17 Nov: "do we show the 50/50 test split? … whether the Core Archetype was shown or
// not". The half rides on the journey, read off the survey's own stamp, so the line survives
// every edit of the message (report opened, paid), not only the first post.
describe("the EUR 1.99 page's 50/50 on the survey's message", () => {
  const lines = (over: Partial<SubmissionJourney>) =>
    (
      (
        buildJourneyMessage(journey(over), { kind: "survey_completed", questionCount: 58 })
          .blocks as Array<{ type: string; text?: { text?: string } }>
      ).find((b) => b.type === "section")?.text?.text ?? ""
    ).split("\n");
  const half = (over: Partial<SubmissionJourney>) =>
    lines(over).find((l) => l.startsWith("€1.99 page:"));

  it("says the new page showed the Core Archetype", () => {
    expect(half({ gateCohort: true, gateRevealArm: "reveal" })).toBe(
      "€1.99 page: *Core Archetype shown* (new page)"
    );
  });

  it("says today's page did not", () => {
    expect(half({ gateCohort: true, gateRevealArm: "control" })).toBe(
      "€1.99 page: *Core Archetype not shown* (today's page)"
    );
  });

  it("sits with the test arms, under the landing line, above the rail", () => {
    const all = lines({ gateCohort: true, gateRevealArm: "reveal" });
    const at = all.findIndex((l) => l.startsWith("€1.99 page:"));
    expect(at).toBe(all.findIndex((l) => l.startsWith("Landing page design:")) + 1);
  });

  it("stays after they paid, when the message is edited", () => {
    expect(
      half({
        gateCohort: true,
        gateRevealArm: "control",
        paid: [{ amount: 1.99, currency: "EUR" }],
        milestones: { ...journey().milestones, purchasedAt: "2026-11-17T20:00:00.000Z" },
      })
    ).toBe("€1.99 page: *Core Archetype not shown* (today's page)");
  });

  it("says nothing when no half was stamped (the switch was off)", () => {
    expect(half({ gateCohort: true })).toBeUndefined();
  });

  // Marcus, 24 Nov 2026: the price test replaced the 50/50, its halves as his board names them.
  it("names the price test's halves", () => {
    expect(half({ gateCohort: true, gateRevealArm: "choose" })).toBe(
      "€1.99 page: *Choose your price* (new page)"
    );
    expect(half({ gateCohort: true, gateRevealArm: "fixed" })).toBe(
      "€1.99 page: *Fixed €1.99* (today's page)"
    );
  });

  // Marcus, 7 Dec 2026: the picker test replaced the price test, and nobody meets a EUR 1.99
  // page while it runs, so its halves sit under a title of their own.
  it("names the picker test's halves under their own title", () => {
    const picker = (over: Partial<SubmissionJourney>) =>
      lines(over).find((l) => l.startsWith("Choose your price:"));
    expect(picker({ gateCohort: true, gateRevealArm: "choose_199" })).toBe(
      "Choose your price: *With €1.99* (today's version)"
    );
    expect(picker({ gateCohort: true, gateRevealArm: "choose_399" })).toBe(
      "Choose your price: *With €3.99* (new version)"
    );
    expect(half({ gateCohort: true, gateRevealArm: "choose_399" })).toBeUndefined();
    const all = lines({ gateCohort: true, gateRevealArm: "choose_399" });
    expect(all.findIndex((l) => l.startsWith("Choose your price:"))).toBe(
      all.findIndex((l) => l.startsWith("Landing page design:")) + 1
    );
  });

  it("says nothing for a reader who never meets the EUR 1.99 page", () => {
    expect(half({ gateCohort: false, gateRevealArm: "reveal" })).toBeUndefined();
    expect(half({ payToStart: true, payToStartOffer: "full", gateRevealArm: "reveal" })).toBe(
      undefined
    );
  });
});

/**
 * The experiments a reader was in, on every post (sync, 23 Nov 2026). Before, #payments named
 * only the landing page, the EUR 1.99 page's half reached no post but #incoming-surveys, a
 * reader who came straight to /survey read "Not recorded", and E07 showed nowhere.
 */
describe("the experiments a reader was in, on every post", () => {
  const surveyLines = (over: Partial<SubmissionJourney>) =>
    (
      (
        buildJourneyMessage(journey(over), { kind: "survey_completed", questionCount: 58 })
          .blocks as Array<{ type: string; text?: { text?: string } }>
      ).find((b) => b.type === "section")?.text?.text ?? ""
    ).split("\n");
  const purchaseText = (over: Partial<SubmissionJourney>) =>
    JSON.stringify(
      buildJourneyMessage(journey(over), {
        kind: "purchase",
        planLabel: "Your Core Archetype",
        archetype: null,
        amountText: "EUR 1.99",
      }).blocks
    );
  // #2891: came straight to /survey, no campaign, no landing cookie.
  const straightToSurvey: Partial<SubmissionJourney> = {
    arms: { landing: null, survey: null, pricing: null, paywall: null },
    traffic: {
      ...journey().traffic,
      bucket: "Direct",
      source: null,
      medium: null,
      landingPath: "/survey",
    },
  };

  it("says a reader who came straight to /survey saw no landing page", () => {
    expect(surveyLines(straightToSurvey)).toContain(
      "Landing page design: *No landing page* (started on `/survey`)"
    );
  });

  it("still says Not recorded when the first page was the landing page itself", () => {
    expect(
      surveyLines({
        ...straightToSurvey,
        traffic: { ...straightToSurvey.traffic!, landingPath: "/" },
      })
    ).toContain("Landing page design: *Not recorded*");
  });

  // Mark's card "Skip the Landing Page": a card says which half its reader came through.
  it.each([
    ["lp_shown", "*LP shown* (V4 C)"],
    ["lp_skipped", "*LP skipped*"],
    // Outside the test (its switch off, or here before it began) people get this page, so it is
    // no retired arm.
    ["pain_point_c", "*Landing Page V4 C* (Pain Points, Turn-Ons Question)"],
    ["video", "*Landing Page V3* (Video in Hero) _(retired arm)_"],
  ])("names the landing half %s", (arm, line) => {
    const lines = surveyLines({ arms: { ...straightToSurvey.arms!, landing: arm } });
    expect(lines).toContain(`Landing page design: ${line}`);
  });

  it("names the E07 gift email's arm once it is drawn", () => {
    expect(surveyLines({ giftArm: "gift" })).toContain(
      "Gift email (E07): *Gifted* (Core Archetype free on day 1)"
    );
    expect(surveyLines({ giftArm: "holdout" })).toContain(
      "Gift email (E07): *Held out* (no gift email)"
    );
    expect(surveyLines({}).some((l) => l.startsWith("Gift email"))).toBe(false);
  });

  it("lists the EUR 1.99 page's half under the buyer's experiments on #payments", () => {
    const text = purchaseText({ gateCohort: true, gateRevealArm: "reveal" });
    expect(text).toContain("Experiments they were in");
    expect(text).toContain("*€1.99 page*\\nCore Archetype shown (new page)");
  });

  it("lists the landing page and E07 on #payments the same way", () => {
    const text = purchaseText({ ...straightToSurvey, giftArm: "holdout" });
    expect(text).toContain("*Landing page design*\\nNo landing page (started on `/survey`)");
    expect(text).toContain("*Gift email (E07)*\\nHeld out (no gift email)");
  });
});
