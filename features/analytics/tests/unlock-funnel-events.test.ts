// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Hoisted so the vi.mock factory below closes over the same spies.
const ph = vi.hoisted(() => ({
  capture: vi.fn(),
  register: vi.fn(),
  unregister: vi.fn(),
  identify: vi.fn(),
  init: vi.fn(),
}));
vi.mock("posthog-js", () => ({ default: ph }));

const grantAnalyticsConsent = () => {
  document.cookie =
    "cookieyes-consent=consent:yes,action:yes,necessary:yes,analytics:yes,advertisement:no; path=/";
};

type Client = typeof import("@features/analytics/client");
let client: Client;

beforeEach(async () => {
  vi.clearAllMocks();
  // track() gates on isProductionSite() — build-time, replacing the lazyOnload-race
  // window flag. Without these the assertions below would pass on an early return.
  vi.stubEnv("NODE_ENV", "production");
  vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://www.loveiq.org");
  // A production deployment is one Vercel STAMPED as production, not merely one
  // with a production-looking URL — `isProductionSite()` requires it since
  // 2026-09-17, because a CI build bakes that URL too. Without this the guard
  // short-circuits and every assertion below passes on an early return.
  vi.stubEnv("NEXT_PUBLIC_VERCEL_ENV", "production");
  vi.resetModules();
  document.cookie = "cookieyes-consent=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/";
  client = await import("@features/analytics/client");
  window.gtag = vi.fn() as unknown as typeof window.gtag;
  // client.ts holds gtag calls until gtag.js has initialised; this is the marker
  // it sets, and these assertions describe a page where it has loaded.
  window.google_tag_manager = { "G-QTYY69L46N": {} };
  window.dataLayer = [];
  grantAnalyticsConsent();
  // No submission context: keeps durable persistence out of these assertions, which
  // are about what reaches GA4 / PostHog.
  client.setReportSubmissionContext(null);
});

afterEach(() => vi.unstubAllEnvs());

const captured = (name: string) => ph.capture.mock.calls.filter(([n]) => n === name);

/**
 * The two funnel events marketing asked for (2026-08-27), so the drop-off between
 * reading the report and paying is measurable and both can be fed to Google Ads as
 * secondary conversion signals.
 */
describe("begin_checkout carries a monetary value", () => {
  it("sends GA4's value + items alongside the original price", () => {
    client.trackBeginCheckout("full_report", 39.99, "EUR");

    const [[, params]] = captured("begin_checkout") as Array<[string, Record<string, unknown>]>;
    // The defect this pins: GA4 and Google Ads read `value`. Sending only `price`
    // made every begin_checkout arrive counted but worth nothing.
    expect(params.value).toBe(39.99);
    expect(params.currency).toBe("EUR");
    // `price` stays — the admin submission timeline renders metadata.price.
    expect(params.price).toBe(39.99);
    expect(params.items).toEqual([
      { item_id: "full_report", item_name: "full_report", price: 39.99, quantity: 1 },
    ]);
  });

  it("still fires when the price is unknown — the value drops, the event does not", () => {
    /**
     * The regression this pins, measured 2026-08-27.
     *
     * Every checkout surface used to read
     *     const quote = quotes?.[plan];
     *     if (quote) trackBeginCheckout(...)
     *     onUnlock(plan)          // ← ran regardless
     * so a click on a plan missing from the client-side quote map sent the buyer to
     * Stripe and recorded nothing at all. When pricing 2.0 split one plan into three
     * on 3 Aug, GA4 begin_checkout fell 137 -> 22 and our analytics_event fell ~78 ->
     * 10 in the same week that price_shown DOUBLED and payments held steady. Two
     * independent pipelines agreeing is what ruled out a persistence bug.
     *
     * An unpriced checkout start is still a checkout start. Counting it is the whole
     * point of the event; the money is secondary.
     */
    client.trackBeginCheckout("all_reports", null, null);

    const [[, params]] = captured("begin_checkout") as Array<[string, Record<string, unknown>]>;
    expect(params.plan).toBe("all_reports");
    // No invented money: absent rather than 0, which would understate revenue.
    expect(params).not.toHaveProperty("value");
    expect(params).not.toHaveProperty("price");
    expect(params).not.toHaveProperty("items");
    expect(params.currency).toBe("EUR");
  });

  /**
   * Source-level, following the pattern in ReportPage.paywallTrigger.test.ts and for
   * the same reason: the pricing modal is always mounted and only styled open, which
   * jsdom cannot distinguish. The behaviour is covered in a real browser by
   * `npm run qa:report`.
   *
   * These are deliberately sharp rather than "does the call exist". Mutation testing
   * killed the first version: re-adding `if (quote)` in front of the call — the exact
   * bug that collapsed the metric on 3 Aug — left it passing.
   */
  it("counts begin_checkout UNCONDITIONALLY at the only door to Stripe", () => {
    const { readFileSync } = require("node:fs") as typeof import("node:fs");
    const { join } = require("node:path") as typeof import("node:path");
    const src = readFileSync(join(process.cwd(), "features/report/ui/ReportPage.tsx"), "utf8");

    // Isolate the beginCheckout function body by brace matching.
    const at = src.indexOf("const beginCheckout = (plan: ReportPurchasePlanId");
    expect(at, "ReportPage.beginCheckout not found").toBeGreaterThan(-1);
    let depth = 0;
    let i = src.indexOf("{", at);
    const bodyStart = i;
    for (; i < src.length; i++) {
      if (src[i] === "{") depth++;
      else if (src[i] === "}" && --depth === 0) break;
    }
    let body = src.slice(bodyStart, i);

    // The one branch allowed before the count: a shared viewer is sent to the recipient
    // screen and NEVER reaches Stripe (free sharing, Marcus 2026-10-05). It may come first
    // only because it returns without checking out; the rest is held to the rule below.
    const recipientGuard = body.match(
      /^\{\s*(?:\/\/[^\n]*\n\s*)*if \(viewMode === "shared"\) \{([^}]*)\}/
    );
    if (recipientGuard) {
      expect(recipientGuard[1]).toContain("return;");
      expect(recipientGuard[1]).not.toMatch(/startReportCheckout|router\.push|location/);
      body = body.slice(recipientGuard[0].length);
    }

    const callAt = body.indexOf("trackBeginCheckout(");
    expect(callAt, "beginCheckout must count the event").toBeGreaterThan(-1);

    // THE assertion. Nothing conditional may precede it: an unpriced or
    // unrecognised plan still reached Stripe, so it must still be counted.
    const firstBranch = body.search(/\bif\s*\(/);
    if (firstBranch !== -1) {
      expect(
        callAt,
        "trackBeginCheckout must not sit behind a condition — that is the 3 Aug regression"
      ).toBeLessThan(firstBranch);
    }

    // And it must pass a null-tolerant price rather than reading through the quote.
    const call = body.slice(callAt, body.indexOf(";", callAt));
    expect(call).toContain("null");

    // The surfaces must NOT count it themselves — per-surface counting is what
    // let it be forgotten when pricing 2.0 split one plan into three.
    for (const f of [
      "features/report/ui/ReportPricingModal.tsx",
      "features/report/ui/ReportStickyUnlockBar.tsx",
    ]) {
      expect(
        readFileSync(join(process.cwd(), f), "utf8"),
        `${f} must not fire begin_checkout itself`
      ).not.toContain("trackBeginCheckout(");
    }
  });

  it("reaches gtag with the value, not just the dataLayer", () => {
    client.trackBeginCheckout("essentials", 19, "EUR");
    expect(window.gtag).toHaveBeenCalledWith(
      "event",
      "begin_checkout",
      expect.objectContaining({ value: 19, currency: "EUR" })
    );
  });

  // The pre-unlock gate's Choose your price: the pick rides on the event and on our own row.
  it("carries the gate's pick to PostHog and GA4, and to its stored row", () => {
    const beacons = beaconsFor(1648);
    client.trackBeginCheckout("initial", 3.99, "EUR", {
      price_option: "tight399",
      amount_cents: 399,
    });
    const [[, params]] = captured("begin_checkout") as Array<[string, Record<string, unknown>]>;
    expect(params).toMatchObject({ value: 3.99, price_option: "tight399", amount_cents: 399 });
    expect(window.gtag).toHaveBeenCalledWith(
      "event",
      "begin_checkout",
      expect.objectContaining({ price_option: "tight399", amount_cents: 399 })
    );
    const [row] = beacons.map((b) => JSON.parse(b) as { metadata: Record<string, unknown> });
    expect(row!.metadata).toMatchObject({
      plan: "initial",
      price: 3.99,
      price_option: "tight399",
      amount_cents: 399,
    });
    expect(row!.metadata).not.toHaveProperty("items");
  });
});

/** Every beacon sent to our own table, for a page bound to `submissionId`. */
function beaconsFor(submissionId: number): string[] {
  const beacons: string[] = [];
  Object.defineProperty(navigator, "sendBeacon", {
    value: (_url: string, body: string) => {
      beacons.push(body);
      return true;
    },
    configurable: true,
  });
  document.cookie = "__csrf=tok; path=/";
  client.setReportSubmissionContext(submissionId);
  return beacons;
}

// The picker test (7 Dec 2026): the picker met rides on every later PostHog event under its own
// key, never the survey's stamp (gate_reveal_arm), which a reader stamped before the test keeps
// (review of #967); the gate's new events are stored too.
describe("the pre-unlock gate's picker test", () => {
  it.each(["choose_199", "choose_399"] as const)("registers %s under gate_picker_arm", (arm) => {
    client.setGatePickerArm(arm);
    expect(ph.register.mock.calls).toEqual([[{ gate_picker_arm: arm }]]);
    expect(ph.unregister).not.toHaveBeenCalled();
  });

  it("drops the half on the EUR 1.99 page, so an earlier one rides on no later event", () => {
    client.setGatePickerArm("choose_399");
    client.setGatePickerArm(null);
    expect(ph.unregister.mock.calls).toEqual([["gate_picker_arm"]]);
    expect(ph.register).toHaveBeenCalledTimes(1);
  });

  it("names a refused amount, the sheet's prices and ways out, and a failed checkout, and stores each", () => {
    const beacons = beaconsFor(1648);
    client.trackInitialGateAmountInvalid({ place: "card", reason: "empty" });
    client.trackInitialGateZeroSheetPrice({ price_option: "fair", amount_cents: 699 });
    client.trackInitialGateZeroSheetClosed({ via: "escape" });
    client.trackInitialGateCheckoutFailed({
      place: "zero_sheet",
      reason: "unreachable",
      price_option: "free",
      amount_cents: 0,
    });
    const names = [
      "initial_gate_amount_invalid",
      "initial_gate_zero_sheet_price",
      "initial_gate_zero_sheet_closed",
      "initial_gate_checkout_failed",
    ];
    for (const name of names) expect(captured(name), name).toHaveLength(1);
    expect(beacons.map((b) => (JSON.parse(b) as { event_type: string }).event_type)).toEqual(names);
  });
});

describe("unlock_click is one canonical event across every unlock surface", () => {
  it("fires for a locked-section click, tagged with the surface", () => {
    client.trackPaywallInitiated({
      source: "lock_click",
      section_id: "beliefs",
      archetype: "Spiritual Lover",
      plan_needed: "full_report",
    });

    expect(captured("paywall_initiated")).toHaveLength(1);
    const [[, params]] = captured("unlock_click") as Array<[string, Record<string, unknown>]>;
    expect(params).toEqual({
      surface: "lock_click",
      section_id: "beliefs",
      archetype: "Spiritual Lover",
      plan_needed: "full_report",
    });
  });

  it("fires for the sticky bar, which never calls trackPaywallInitiated", () => {
    // The sticky bar is the one unlock CTA that does not route through
    // trackPaywallInitiated. It opens the plans since 09.10 (it went straight to
    // checkout before), so calling that too would count one tap twice.
    client.trackStickyUnlockClicked({ variant: "mobile", archetype: "Loyal Ritualist" });

    const [[, params]] = captured("unlock_click") as Array<[string, Record<string, unknown>]>;
    expect(params).toEqual({
      surface: "sticky_bar",
      variant: "mobile",
      archetype: "Loyal Ritualist",
    });
  });

  it("fires exactly once per click, never twice", () => {
    // The reason it hangs off trackPaywallInitiated and trackStickyUnlockClicked
    // and NOT off trackLockIconClicked: a locked-section click fires the lock-icon
    // event AND paywall_initiated, so hooking all three would double-count the
    // step that Google Ads would be bidding on.
    client.trackLockIconClicked({ section_id: "beliefs", plan_needed: "full_report" });
    client.trackPaywallInitiated({ source: "lock_click", section_id: "beliefs" });

    expect(captured("lock_icon_clicked")).toHaveLength(1);
    expect(captured("unlock_click")).toHaveLength(1);
  });

  it("covers every paywall-initiated source, so a new CTA cannot be forgotten", () => {
    const sources = [
      "lock_click",
      "archetype_unlock",
      "offer_link",
      "archetype_breakdown_footer",
    ] as const;
    for (const source of sources) {
      ph.capture.mockClear();
      client.trackPaywallInitiated({ source });
      const [[, params]] = captured("unlock_click") as Array<[string, Record<string, unknown>]>;
      expect(params.surface, source).toBe(source);
    }
  });

  it("is not written to analytics_event — the granular events already are", async () => {
    // Persisting it too would put two rows on the same click and double the step in
    // the internal funnel that the digest's leak scoring reads.
    const beacons: string[] = [];
    Object.defineProperty(navigator, "sendBeacon", {
      value: (_url: string, body: string) => {
        beacons.push(body);
        return true;
      },
      configurable: true,
    });
    document.cookie = "__csrf=tok; path=/";
    client.setReportSubmissionContext(1648);

    client.trackPaywallInitiated({ source: "lock_click" });

    const types = beacons.map((b) => (JSON.parse(b) as { event_type: string }).event_type);
    // The click DID persist — under its granular name, exactly once.
    expect(types).toEqual(["paywall_initiated"]);
    expect(types).not.toContain("unlock_click");
  });
});

/**
 * A `purchase` in the dataLayer becomes a GA4 purchase and then a Google Ads
 * conversion the bidding algorithm optimises on. Measured 2026-09-09: 34 of
 * these landed on a single day carrying `value: 0` — device-matrix test
 * purchases redeemed with a 100%-off code — because nothing excluded them.
 */
describe("trackReportPurchase refuses to report a sale that carried no money", () => {
  const purchases = () =>
    (window.dataLayer as Array<Record<string, unknown>>).filter((e) => e.event === "purchase");

  const base = {
    transaction_id: "cs_live_abc",
    value: 29,
    currency: "EUR",
    item_name: "Full Report",
  };

  it("pushes a real paid purchase", () => {
    client.trackReportPurchase({ ...base });
    expect(purchases()).toHaveLength(1);
    expect(purchases()[0]!.value).toBe(29);
  });

  it("drops a zero-value purchase — the test and 100%-off comp case", () => {
    client.trackReportPurchase({ ...base, value: 0 });
    expect(purchases()).toHaveLength(0);
  });

  it("drops a negative value rather than reporting it as revenue", () => {
    client.trackReportPurchase({ ...base, value: -1 });
    expect(purchases()).toHaveLength(0);
  });
});
