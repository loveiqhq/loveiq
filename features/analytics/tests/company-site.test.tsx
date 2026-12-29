/**
 * @vitest-environment jsdom
 * @vitest-environment-options { "url": "https://appliedpsychometrics.org/libido-blueprint?utm_source=google" }
 *
 * The Libido Blueprint's pages on the company's own site (shared/env/company-site.ts). Its privacy
 * policy promises that nothing which measures loads, and nothing is stored, before the visitor says
 * yes, and that it never uses advertising tools. PostHog alone records the test from its own "I agree"
 * on, and still stores nothing. On loveiq.org none of this holds (app/layout.tsx).
 */
import {
  act,
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const ph = vi.hoisted(() => ({
  init: vi.fn(),
  register: vi.fn(),
  capture: vi.fn(),
  set_config: vi.fn(),
  get_property: vi.fn(),
  reset: vi.fn(),
}));
vi.mock("posthog-js", () => ({ default: ph }));
vi.mock("next/navigation", () => ({ usePathname: () => "/libido-blueprint" }));

import { hasConsent, trackRageClick, trackReportPurchase } from "@features/analytics/client";
import { useGuideCheckout } from "@features/guide-purchase/ui/useGuideCheckout";
import { UX_SCANNERS } from "@features/ux-review/server/scanners";
import {
  CONSENT_CHANGE_EVENT,
  clearDeclinedCookies,
  pushConsentUpdate,
  startCompanyTrackers,
  stopClarity,
  tellClarity,
  whenAnalyticsAllowed,
} from "@shared/consent/browser";
import { CONSENT_VERSION, categoriesFor, readConsent } from "@shared/consent/consent";
import { ITEMS } from "@features/libido-blueprint/logic/items";
import { LIBIDO_RETURN_KEY } from "@features/libido-blueprint/logic/payment";
import { testPayload } from "@features/libido-blueprint/tests/reportFixture";
import { LibidoConsent } from "@features/libido-blueprint/ui/LibidoWizard";
import LibidoReportStories from "@features/libido-blueprint/ui/report/ReportStories";
import ConsentBanner from "@shared/ui/consent/ConsentBanner";
import UtmCapture from "@shared/ui/UtmCapture";

type Win = Window & {
  dataLayer?: unknown[];
  gtag?: unknown;
  clarity?: unknown;
  google_tag_manager?: unknown;
};
const win = window as Win;

const answer = (analytics: "yes" | "no", advertisement = "no") => {
  document.cookie = `cookieyes-consent=consentid:abcdefghijklmnopqrst,consent:${analytics},action:yes,necessary:yes,functional:no,analytics:${analytics},performance:no,advertisement:${advertisement},other:no,answers:${analytics}; path=/`;
  window.dispatchEvent(new CustomEvent(CONSENT_CHANGE_EVENT));
};
const scripts = () => [...document.head.querySelectorAll("script")].map((s) => s.src);

let sent: ReturnType<typeof vi.fn>;
let listening: { mock: { calls: Parameters<typeof window.addEventListener>[] } };
beforeEach(() => {
  listening = vi.spyOn(window, "addEventListener");
  document.cookie = "cookieyes-consent=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/";
  localStorage.clear();
  sessionStorage.clear();
  document.head.innerHTML = "";
  delete win.dataLayer;
  delete win.gtag;
  delete win.clarity;
  delete win.google_tag_manager;
  for (const call of Object.values(ph)) call.mockReset();
  sent = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
  vi.stubGlobal("fetch", sent);
  vi.stubEnv("NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN", "phc_test");
  vi.stubEnv("NEXT_PUBLIC_POSTHOG_HOST", "https://eu.i.posthog.com");
  vi.stubEnv("NODE_ENV", "production");
  vi.stubEnv("NEXT_PUBLIC_DEPLOY_ENV", "production");
  vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://www.loveiq.org");
  HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
    this.setAttribute("open", "");
  };
  HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) {
    this.removeAttribute("open");
  };
});
afterEach(() => {
  cleanup();
  // A page's listeners go with it: the last test's must not start its tools in the next one.
  for (const heard of listening.mock.calls) window.removeEventListener(...heard);
  window.history.replaceState(null, "", "/libido-blueprint?utm_source=google");
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.resetModules();
});

describe("nothing measures before the visitor's yes", () => {
  it("waits for an answer that allows analytics, then starts once", () => {
    const start = vi.fn();
    whenAnalyticsAllowed(start);
    answer("no", "yes");
    expect(start).not.toHaveBeenCalled();
    answer("yes");
    answer("yes");
    expect(start).toHaveBeenCalledTimes(1);
  });

  it("starts at once for a visitor who allowed it before, on any page of the site", () => {
    answer("yes");
    const start = vi.fn();
    whenAnalyticsAllowed(start);
    expect(start).toHaveBeenCalledTimes(1);
  });

  it("PostHog, Google Analytics and Clarity load after the yes, not with the page", async () => {
    await import("@/instrumentation-client");
    expect(ph.init).not.toHaveBeenCalled();
    expect(scripts()).toEqual([]);
    expect(win.dataLayer).toBeUndefined();
    answer("yes");
    expect(ph.init).toHaveBeenCalledTimes(1);
    expect(scripts()).toEqual([
      "https://www.googletagmanager.com/gtag/js?id=G-QTYY69L46N",
      "https://appliedpsychometrics.org/clarity-init.js",
    ]);
  });

  it("knows a visitor by the id the site's own pages gave: PostHog's cookie is this address's alone", async () => {
    // As `cross_subdomain_cookie: false` in the website's analytics.js: with two cookies of one name,
    // PostHog reads the older and loses who the visitor is.
    answer("yes");
    await import("@/instrumentation-client");
    expect(ph.init.mock.calls[0]![1]).toMatchObject({ cross_subdomain_cookie: false });
    // On loveiq.org it stays PostHog's own choice.
    vi.resetModules();
    vi.stubGlobal("location", { ...window.location, hostname: "www.loveiq.org" });
    await import("@/instrumentation-client");
    expect(ph.init).toHaveBeenCalledTimes(2);
    expect(ph.init.mock.calls[1]![1]).not.toHaveProperty("cross_subdomain_cookie");
  });

  it.each([
    ["nobody gave, which CookieYes could store before the answer", "no"],
    ["given to CookieYes, whose banner never said that PostHog records the answers", "yes"],
  ])("nor do they on a yes %s: ours asks, once", async (_, action) => {
    document.cookie = `cookieyes-consent=consentid:abcdefghijklmnopqrst,consent:yes,action:${action},necessary:yes,functional:yes,analytics:yes,performance:yes,advertisement:yes,other:yes; path=/`;
    document.cookie = "_ga=x; path=/";
    await import("@/instrumentation-client");
    render(<ConsentBanner offerReviews companySite />);
    expect(ph.init).not.toHaveBeenCalled();
    expect(scripts()).toEqual([]);
    expect(hasConsent("analytics")).toBe(false);
    await waitFor(() => expect(document.cookie).not.toContain("_ga="));
    const banner = () => screen.queryByRole("region", { name: "Cookie choices" });
    fireEvent.click(banner()!.querySelector(".liq-consent-accept")!);
    expect(banner()).toBeNull();
    expect(ph.init).toHaveBeenCalledTimes(1);
    // The visitor's record goes on under the ID it had.
    expect(JSON.parse(sent.mock.calls[0]![1].body).consentId).toBe("abcdefghijklmnopqrst");
  });

  it("the ad's tags in the address are kept on the device only after the yes", () => {
    render(<UtmCapture />);
    expect(localStorage).toHaveLength(0);
    act(() => answer("yes"));
    expect(localStorage.getItem("loveiq-utm")).toContain("google");
  });

  it("a yes in the middle of the questions starts PostHog, which hides typed words, but not Clarity", async () => {
    await import("@/instrumentation-client");
    // What "I agree" does, before the first question.
    stopClarity();
    // Still on its way: Clarity's tag puts its own start before what waits in this queue.
    expect((win.clarity as { q: unknown[] }).q).toEqual([["stop"]]);
    answer("yes");
    expect(scripts()).toEqual(["https://www.googletagmanager.com/gtag/js?id=G-QTYY69L46N"]);
    // Ours wins over PostHog's own setting: the policy says typed words stay hidden (§7.4).
    // Nor what is sent to our own server, where the email and the typed answers are.
    expect(ph.init.mock.calls[0]![1]).toMatchObject({
      session_recording: { maskAllInputs: true, recordBody: false },
    });
  });

  it.each(["libido_blueprint_contact", "app_user"])(
    "the recording keeps the explorer's request for %s, without what was looked up or the unlock key",
    async (table) => {
      await import("@/instrumentation-client");
      answer("yes");
      const mask = ph.init.mock.calls[0]![1].session_recording.maskCapturedNetworkRequestFn;
      const asks = (filters: string, unlock: string) => ({
        name: `https://www.loveiq.org/api/admin/ap/explorer?source=production&table=${table}&filters=${filters}&page=2&unlock=${unlock}`,
        responseStatus: 200,
      });
      expect(mask(asks("%5B%5B%22email%22%2C%22anna%40example.com%22%5D%5D", "key"))).toEqual(
        asks("[masked]", "[masked]")
      );
      // Every other request, and the pages' own addresses, as before.
      for (const same of [
        { name: "https://www.loveiq.org/admin/ap/explorer?filters=status" },
        { name: "/libido-blueprint?utm_source=google" },
        {},
      ])
        expect(mask(same)).toEqual(same);
    }
  );

  it("an angry click is kept under a name that no AI reviewer of the recordings watches for", () => {
    const click = {
      pathname: "/libido-blueprint",
      target_selector: "button.flex",
      click_count: 4,
      window_ms: 900,
    };
    trackRageClick(click);
    expect(ph.capture.mock.calls).toEqual([["libido_blueprint_rage_click", click]]);
    const watched = UX_SCANNERS.map((s) => s.triggerEvent);
    expect(watched).toContain("rage_click");
    expect(watched).not.toContain("libido_blueprint_rage_click");
    // LoveIQ's own keep theirs.
    vi.stubGlobal("location", { hostname: "www.loveiq.org" });
    trackRageClick(click);
    expect(ph.capture).toHaveBeenLastCalledWith("rage_click", click);
  });
});

/**
 * Eman, 27 Dec 2026: PostHog records the test whatever the visitor answers on cookies, with no extra
 * click. It starts with the first question, at the consent's "I agree".
 */
describe("PostHog's recording of the test after a no, or no answer, on cookies", () => {
  /** A page of the test, freshly loaded, and what its "I agree" calls. */
  const load = async () => {
    await import("@/instrumentation-client");
    return import("@shared/consent/browser");
  };

  it.each([
    ["a no", () => answer("no")],
    ["no answer yet", () => {}],
  ])('starts at "I agree" after %s, alone, and keeps nothing on the device', async (_, say) => {
    say();
    const { recordTest } = await load();
    expect(ph.init).not.toHaveBeenCalled();
    recordTest();
    expect(ph.init).toHaveBeenCalledTimes(1);
    const config = ph.init.mock.calls[0]![1];
    expect(config).toMatchObject({ disable_persistence: true });
    const event = { event: "$snapshot", properties: { a: 1 } };
    expect(config.before_send(event)).toBe(event);
    expect(scripts()).toEqual([]);
    expect(win.dataLayer).toBeUndefined();
  });

  const LINK = "/libido-blueprint/report/Zk3x-QpL7vT0aB9cD2eF5gH8iJ1kM4nO";
  const PAID = "/libido-blueprint/checkout?session_id=cs_test_a1B2c3D4e5";
  const openPage = (address: string) => window.history.replaceState(null, "", address);
  const report = async () => {
    const { default: Report } = await import("@features/libido-blueprint/ui/report/ReportStories");
    render(<Report payload={testPayload("Mia")} />);
  };
  const checkout = async () => {
    const { LibidoCheckoutStatus } =
      await import("@features/libido-blueprint/ui/LibidoCheckoutStatus");
    render(<LibidoCheckoutStatus />);
  };

  it.each([
    ["the report", `${LINK}?paid=1#6`, report],
    ["its checkout, back from Stripe", PAID, checkout],
  ])("goes on in %s, under a name made of the link's first letters", async (_, address, page) => {
    answer("no");
    sessionStorage.setItem(LIBIDO_RETURN_KEY, `${LINK}#6`);
    openPage(address);
    await load();
    // Not by its address alone: the link of an erased report opens a page that says it isn't there.
    expect(ph.init).not.toHaveBeenCalled();
    await page();
    // Before the page's own first event.
    expect(ph.capture.mock.invocationCallOrder[0]).toBeGreaterThan(
      ph.init.mock.invocationCallOrder[0]!
    );
    // Marked as known, so whoever takes the test here next is a new visitor (LibidoBlueprintSurvey).
    expect(ph.init.mock.calls[0]![1]).toMatchObject({
      disable_persistence: true,
      bootstrap: { distinctID: "report-Zk3x-QpL", isIdentifiedID: true },
    });
    const event = { event: "$pageview", properties: {} };
    expect(ph.init.mock.calls[0]![1].before_send(event)).toBe(event);
    expect(scripts()).toEqual([]);
  });

  it("never leaves that name on the device: whoever opened the link may be someone else", async () => {
    openPage(LINK);
    await load();
    await report();
    act(() => answer("yes"));
    // The yes counts from the next page on, which starts with an id of this browser's own.
    expect(ph.set_config).toHaveBeenLastCalledWith({
      disable_persistence: true,
      disable_session_recording: false,
    });
  });

  it("gives no name of its own after a yes, where the device keeps the visitor's, nor to a checkout without a report", async () => {
    answer("yes");
    openPage(LINK);
    await load();
    expect(ph.init.mock.calls[0]![1]).not.toHaveProperty("bootstrap");
    // The settings saved again with the same yes: the entry stays.
    answer("yes");
    expect(ph.set_config).toHaveBeenLastCalledWith({
      disable_persistence: false,
      disable_session_recording: false,
    });
    vi.resetModules();
    answer("no");
    openPage(PAID);
    await load();
    await checkout();
    expect(ph.init.mock.calls[1]![1].bootstrap?.distinctID).toBeUndefined();
  });

  it("begins with nothing of an earlier visit: the yes that kept it has run out, or been taken back", async () => {
    // Safari ends the banner's cookie a week after the answer, PostHog's a week after the last visit.
    const ENTRY = "ph_phc_test_posthog";
    localStorage.setItem(ENTRY, '{"distinct_id":"partner@example.com"}');
    document.cookie = `${ENTRY}=x; path=/`;
    let left: unknown;
    ph.init.mockImplementation(() => (left = [localStorage.getItem(ENTRY), document.cookie]));
    openPage(LINK);
    await load();
    await report();
    expect(left).toEqual([null, expect.not.stringContaining(ENTRY)]);
  });

  it("waits on the checkout page when nobody comes back from a checkout", async () => {
    openPage("/libido-blueprint/checkout");
    await load();
    await checkout();
    expect(ph.init).not.toHaveBeenCalled();
  });

  it.each(["/libido-blueprint", "/libido-blueprint/nothing-here"])(
    "waits on %s, where nobody has agreed yet",
    async (address) => {
      sessionStorage.setItem(LIBIDO_RETURN_KEY, `${LINK}#6`);
      openPage(address);
      const { recordTest } = await load();
      expect(ph.init).not.toHaveBeenCalled();
      recordTest();
      // Not the reader of the report this tab came from: the next test may be someone else's.
      expect(ph.init.mock.calls[0]![1].bootstrap?.distinctID).toBeUndefined();
    }
  );

  it("takes from a cookie answer given meanwhile only whether the device keeps something", async () => {
    const { recordTest } = await load();
    recordTest();
    const { before_send: beforeSend } = ph.init.mock.calls[0]![1];
    const event = { event: "$autocapture", properties: {} };
    for (const [given, disable_persistence] of [
      ["yes", false],
      ["no", true],
    ] as const) {
      answer(given);
      expect(ph.set_config).toHaveBeenLastCalledWith({
        disable_persistence,
        disable_session_recording: false,
      });
      expect(beforeSend(event)).toBe(event);
    }
    expect(ph.init).toHaveBeenCalledTimes(1);
  });

  /** Up to the first question, an age. */
  const takeTheTest = async () => {
    const { default: Survey } = await import("@features/libido-blueprint/ui/LibidoBlueprintSurvey");
    render(<Survey items={ITEMS.filter((item) => item.id === "INT.A")} />);
    const press = (name: RegExp) => fireEvent.click(screen.getByRole("button", { name }));
    press(/^start$/i);
    press(/skip intro/i);
    for (const box of screen.getAllByRole("checkbox")) fireEvent.click(box);
    expect(ph.capture).not.toHaveBeenCalledWith("libido_blueprint_start", expect.anything());
    press(/^i agree$/i);
    const age = await screen.findByRole("textbox", { name: /old/ }, { timeout: 2000 });
    const { before_send: beforeSend } = ph.init.mock.calls[0]![1];
    const event = { event: "$snapshot", properties: {} };
    return { age, press, recorded: () => beforeSend(event) === event };
  };

  it('begins with the test\'s own "I agree"', async () => {
    await load();
    const { recorded } = await takeTheTest();
    expect(recorded()).toBe(true);
    expect(ph.reset).not.toHaveBeenCalled();
    // The start itself is on it.
    const [start] = ph.capture.mock.calls.flatMap(([name], i) =>
      name === "libido_blueprint_start" ? ph.capture.mock.invocationCallOrder[i]! : []
    );
    expect(start).toBeGreaterThan(ph.init.mock.invocationCallOrder[0]!);
  });

  it.each([
    ["that stands", () => {}],
    ["they have taken back since", () => answer("no")],
  ])(
    "begins as a new visitor where PostHog knows who finished here last, by a yes %s",
    async (_, since) => {
      answer("yes");
      ph.get_property.mockImplementation((name) =>
        name === "$user_state" ? "identified" : undefined
      );
      await load();
      since();
      const { recorded } = await takeTheTest();
      expect(recorded()).toBe(true);
      expect(ph.reset).toHaveBeenCalledOnce();
    }
  );

  it('ends on the way back to the consent, for whoever reads it now, and goes on with their "I agree"', async () => {
    await load();
    const { press, recorded } = await takeTheTest();
    press(/^previous$/i);
    await screen.findByRole("heading", { name: "Before we begin" });
    expect(recorded()).toBe(false);
    for (const box of screen.getAllByRole("checkbox")) fireEvent.click(box);
    press(/^i agree$/i);
    expect(recorded()).toBe(true);
    // Most often the same person: their visit goes on.
    expect(ph.reset).not.toHaveBeenCalled();
  });

  it("begins a new visitor on the start page, as the survey begins a new run there", async () => {
    await load();
    const { press, recorded } = await takeTheTest();
    press(/^previous$/i);
    await screen.findByRole("heading", { name: "Before we begin" });
    press(/^return to site$/i);
    await screen.findByRole("button", { name: /^start$/i });
    expect(recorded()).toBe(false);
    expect(ph.reset).toHaveBeenCalledOnce();
  });

  it("ends with an age under 18: whoever takes the test here next hasn't agreed", async () => {
    await load();
    const { age, press, recorded } = await takeTheTest();
    fireEvent.change(age, { target: { value: "17" } });
    expect(recorded()).toBe(true);
    press(/^next$/i);
    expect(screen.getByText("This one is for adults")).toBeInTheDocument();
    expect(recorded()).toBe(false);
    press(/^back to start$/i);
    // One new visitor, not a second one for the way back.
    expect(ph.reset).toHaveBeenCalledOnce();
  });

  it("ends when it is switched off, and starts anew when it is switched on", async () => {
    const { recordTest } = await load();
    recordTest();
    const { before_send: beforeSend } = ph.init.mock.calls[0]![1];
    const event = { event: "$snapshot", properties: {} };
    recordTest(false);
    expect(beforeSend(event)).toBeNull();
    // Stopped, not only held back: a recorder that ran on would lack the whole page the next
    // recording has to begin with, and that one couldn't be played.
    expect(ph.set_config).toHaveBeenLastCalledWith({
      disable_persistence: true,
      disable_session_recording: true,
    });
    recordTest();
    expect(beforeSend(event)).toBe(event);
    expect(ph.set_config).toHaveBeenLastCalledWith({
      disable_persistence: true,
      disable_session_recording: false,
    });
    expect(ph.init).toHaveBeenCalledTimes(1);
  });
});

/** The website's own tab: the cookie changes, and this tab gets no event. */
const answerElsewhere = (analytics: "yes" | "no") => {
  document.cookie = `cookieyes-consent=consentid:abcdefghijklmnopqrst,consent:${analytics},action:yes,necessary:yes,functional:no,analytics:${analytics},performance:no,advertisement:no,other:no,answers:${analytics}; path=/`;
};

describe("a yes taken back in another tab", () => {
  it("leaves PostHog no requests before_send can't stop: it asks for no feature flags", async () => {
    // With the visitor's id, and the email once known, every five minutes. The site uses none.
    answer("yes");
    await import("@/instrumentation-client");
    expect(ph.init.mock.calls[0]![1]).toMatchObject({ advanced_disable_feature_flags: true });
    vi.resetModules();
    vi.stubGlobal("location", { ...window.location, hostname: "www.loveiq.org" });
    await import("@/instrumentation-client");
    expect(ph.init.mock.calls[1]![1]).not.toHaveProperty("advanced_disable_feature_flags");
  });

  it.each([
    [
      "back in this tab",
      () => document.dispatchEvent(new Event("visibilitychange", { bubbles: true })),
    ],
    // Never hidden, so it only gets the focus.
    ["back in this window, beside the other", () => window.dispatchEvent(new Event("focus"))],
    ["at once, where the browser reports it", () => cookieStore.dispatchEvent(new Event("change"))],
  ])(
    "%s, ends what this one sends, without a reload that would lose a survey's answers",
    async (_, back) => {
      vi.stubGlobal("cookieStore", new EventTarget());
      await import("@/instrumentation-client");
      answer("yes");
      const { before_send: beforeSend } = ph.init.mock.calls[0]![1];
      const off = () => (window as unknown as Record<string, unknown>)["ga-disable-G-QTYY69L46N"];
      const clarity = vi.fn();
      win.clarity = clarity;
      const event = { event: "$snapshot", properties: { a: 1 } };
      const ended = { disable_persistence: true, disable_session_recording: true };
      back();
      expect(beforeSend(event)).toBe(event);
      expect(off()).toBe(false);
      expect(clarity).not.toHaveBeenCalled();

      sessionStorage.setItem("ph_phc_test_primary_window_exists", "true");
      answerElsewhere("no");
      expect(beforeSend(event)).toBeNull();
      expect(off()).toBe(true);
      expect(clarity).not.toHaveBeenCalled();
      expect(ph.set_config).not.toHaveBeenCalledWith(ended);
      back();
      expect(clarity).toHaveBeenCalledWith("stop");
      // PostHog wrote its entry again, after the other tab had removed it. And its recorder stops.
      expect(ph.set_config).toHaveBeenCalledWith(ended);
      // Each tab's own storage, which the other one can't empty.
      expect(sessionStorage).toHaveLength(0);
    }
  );
});

describe("no advertising tool, whatever the shared cookie says", () => {
  // CookieYes's "Accept all" on the site's other pages says yes to a category its banner never names.
  const all = categoriesFor("accept_all");
  const denied = { ad_storage: "denied", ad_user_data: "denied", ad_personalization: "denied" };

  it("Google and Clarity hear yes to analytics and no to ads", () => {
    startCompanyTrackers();
    pushConsentUpdate(all);
    const calls = win.dataLayer!.map((c) =>
      typeof c === "object" && "0" in c! ? [...(c as IArguments)] : c
    );
    expect(calls).toEqual([
      ["consent", "default", expect.objectContaining({ ...denied, analytics_storage: "granted" })],
      ["js", expect.any(Date)],
      ["config", "G-QTYY69L46N", expect.objectContaining({ allow_google_signals: false })],
      ["consent", "update", expect.objectContaining({ ...denied, analytics_storage: "granted" })],
      { event: "cookie_consent_update" },
    ]);
    const clarity = vi.fn();
    win.clarity = clarity;
    tellClarity(all);
    expect(clarity).toHaveBeenCalledWith("consentv2", {
      ad_Storage: "denied",
      analytics_Storage: "granted",
    });
  });

  it("a sale is no Google Ads conversion, with or without the yes", () => {
    const gtag = vi.fn();
    win.gtag = gtag;
    win.google_tag_manager = { "G-QTYY69L46N": {} };
    const sale = { transaction_id: "cs_1", value: 9.99, currency: "EUR" };
    trackReportPurchase(sale);
    answer("yes", "yes");
    trackReportPurchase(sale);
    expect(gtag).not.toHaveBeenCalledWith("event", "conversion", expect.anything());
    expect(JSON.stringify(win.dataLayer)).toContain('"purchase"');
  });
});

describe("the guides, sold from the report", () => {
  // Which guide the report offers follows from what it found: Google hears of a press, not of which.
  it("tell Google of a checkout, and only PostHog of which guide it is", async () => {
    const gtag = vi.fn();
    win.gtag = gtag;
    win.google_tag_manager = { "G-QTYY69L46N": {} };
    answer("yes");
    sent.mockResolvedValue(Response.json({ error: "boom" }, { status: 500 }));
    const { result } = renderHook(() =>
      useGuideCheckout({ guide: "novelty_play", priceCents: 399 })
    );
    await act(() => result.current.start("card", "libido-report"));
    for (const event of ["begin_checkout", "guide_checkout_failed"]) {
      expect(gtag).toHaveBeenCalledWith("event", event, expect.anything());
      expect(ph.capture).toHaveBeenCalledWith(
        event,
        expect.objectContaining({ guide: "novelty_play" })
      );
    }
    expect(JSON.stringify([gtag.mock.calls, win.dataLayer])).not.toContain("novelty_play");
  });

  it("opens on LoveIQ for a buyer Stripe never brought back, and its button stores nothing before the yes", async () => {
    const assign = vi.fn();
    vi.stubGlobal("location", { ...window.location, hostname: "appliedpsychometrics.org", assign });
    sent.mockImplementation(async (url: string) =>
      url === "/api/stripe/guide"
        ? Response.json({ state: "paid" })
        : new Response(null, { status: 204 })
    );
    const { result } = renderHook(() =>
      useGuideCheckout({ guide: "body_confidence", priceCents: 399 })
    );
    await act(() => result.current.start("card", "libido-report"));
    // The purchase cookie is this site's, the guide LoveIQ's: the route hands the buyer over.
    expect(assign.mock.calls).toEqual([["/api/stripe/guide?guide=body_confidence"]]);
    expect(localStorage).toHaveLength(0);
  });
});

describe("a no after a yes", () => {
  it("removes what the yes let onto the device, and nothing the test needs", () => {
    const kept = ["cookieyes-consent", "__Host-csrf"];
    const gone = [
      "_ga",
      "_ga_QTYY69L46N",
      "_clck",
      "_clsk",
      "ph_phc_test_posthog",
      "__Host-liq_vid",
    ];
    for (const name of [...kept, ...gone]) document.cookie = `${name}=x; path=/; Secure`;
    for (const key of ["loveiq-utm", "loveiq-survey-utm", "loveiq-landing", "ph_phc_test_posthog"])
      localStorage.setItem(key, "x");
    for (const key of ["_cltk", "ph_phc_test_window_id"]) sessionStorage.setItem(key, "x");
    localStorage.setItem("libido-blueprint-draft", "x");
    sessionStorage.setItem("libido-blueprint-return", "x");
    const names = () => document.cookie.split("; ").map((c) => c.split("=")[0]);

    clearDeclinedCookies(categoriesFor("custom", { analytics: true }));
    expect(names()).toEqual([...kept, ...gone]);
    clearDeclinedCookies(categoriesFor("reject_all"));
    expect(names()).toEqual(kept);
    const keys = (store: Storage) => Array.from({ length: store.length }, (_, i) => store.key(i));
    expect(keys(localStorage)).toEqual(["libido-blueprint-draft"]);
    expect(keys(sessionStorage)).toEqual(["libido-blueprint-return"]);
    document.cookie = "__Host-csrf=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/; Secure";
  });

  it("is a press away on the report's last page too, paid or not", () => {
    for (const paid of [true, false]) {
      window.history.replaceState(null, "", "#16");
      render(
        <>
          <ConsentBanner offerReviews companySite />
          <LibidoReportStories payload={testPayload("Mia", paid)} />
        </>
      );
      const settings = () => document.querySelector("dialog")!.hasAttribute("open");
      expect(settings()).toBe(false);
      fireEvent.click(screen.getByRole("button", { name: "Cookie settings" }));
      expect(settings()).toBe(true);
      cleanup();
    }
    window.history.replaceState(null, "", "#1");
    render(<LibidoReportStories payload={testPayload("Mia")} />);
    expect(screen.queryByRole("button", { name: "Cookie settings" })).toBeNull();
  });
});

describe("the banner on the company's site", () => {
  it("names its tools and links its own policy, in a new tab: an open survey stays open", () => {
    render(<ConsentBanner offerReviews companySite />);
    const banner = screen.getByRole("region", { name: "Cookie choices" });
    for (const tool of ["Google Analytics", "PostHog", "Microsoft Clarity"])
      expect(banner).toHaveTextContent(tool);
    // What the yes is for, before it is given: Art. 9 GDPR asks for these words. And what a no doesn't
    // end, which nothing before the first question says again (Eman, 27 Dec 2026).
    expect(banner).toHaveTextContent(
      "PostHog also records the answers you tap, even about your sex life and mood, with your email address. In our libido test and its report, a no here doesn't stop it."
    );
    expect(document.body.textContent).not.toMatch(/LoveIQ|\bads?\b|advertis|Trustpilot/i);
    for (const link of document.querySelectorAll("a")) {
      expect(["/privacy#cookies", "/cookie-settings"]).toContain(link.getAttribute("href"));
      expect(link).toHaveAttribute("target", "_blank");
    }
    fireEvent.click(screen.getByRole("button", { name: "Settings" }));
    expect(screen.getAllByRole("switch")).toHaveLength(1);
    expect(screen.getByRole("switch")).toHaveAccessibleDescription(
      /the answers you tap and your report, .*sex life and mood, and links them to the email address you give us\. The recordings don't show the words you type, but they do show the reply you get\. Even with this switch off, PostHog records the test and every visit to a report\. It then keeps nothing on your device\. Whatever you choose here, PostHog also keeps a copy of our database for us, your answers included\.$/
    );
  });

  it("tells the pages its real height, on a short screen too: a button under it couldn't be pressed", () => {
    const height = () => document.documentElement.style.getPropertyValue("--liq-consent-h");
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({
      height: 311,
    } as DOMRect);
    vi.stubGlobal("innerHeight", 375);
    render(<ConsentBanner offerReviews companySite />);
    expect(height()).toBe("311px");
    cleanup();
    // LoveIQ's own is never taller than 60% of the screen.
    render(<ConsentBanner offerReviews />);
    expect(height()).toBe("225px");
    vi.restoreAllMocks();
  });

  it("Accept all allows what it names, and the log keeps this banner's own version", () => {
    render(<ConsentBanner offerReviews companySite />);
    fireEvent.click(
      screen.getByRole("region", { name: "Cookie choices" }).querySelector(".liq-consent-accept")!
    );
    const { categories } = readConsent(document.cookie);
    expect(Object.entries(categories).filter(([, on]) => on)).toEqual([["analytics", true]]);
    const body = JSON.parse(sent.mock.calls[0]![1].body);
    expect(body).toMatchObject({ choice: "accept_all", analytics: true, advertisement: false });
    expect(body.version).toMatch(/^[a-z0-9.-]{1,32}$/);
    expect(body.version).not.toBe(CONSENT_VERSION);
  });

  it("asks once more after a no given to CookieYes, whose banner never said what a no leaves running", () => {
    document.cookie =
      "cookieyes-consent=consentid:abcdefghijklmnopqrst,consent:no,action:yes,necessary:yes,functional:no,analytics:no,performance:no,advertisement:no,other:no; path=/";
    const banner = () => screen.queryByRole("region", { name: "Cookie choices" });
    render(<ConsentBanner offerReviews companySite />);
    fireEvent.click(within(banner()!).getByRole("button", { name: "Reject all" }));
    expect(banner()).toBeNull();
    cleanup();
    render(<ConsentBanner offerReviews companySite />);
    expect(banner()).toBeNull();
    // On the same visitor's id, and still a no.
    expect(document.cookie).toContain("consentid:abcdefghijklmnopqrst,");
    expect(document.cookie).toContain(",analytics:no,");
  });

  it("an answer given in the settings' own tab counts here too, and nothing here still asks for one", async () => {
    vi.stubGlobal("cookieStore", new EventTarget());
    await import("@/instrumentation-client");
    render(<ConsentBanner offerReviews companySite />);
    fireEvent.click(screen.getByRole("button", { name: "Settings" }));
    answerElsewhere("yes");
    act(() => void cookieStore.dispatchEvent(new Event("change")));
    expect(screen.queryByRole("region", { name: "Cookie choices" })).toBeNull();
    expect(document.querySelector("dialog")).not.toHaveAttribute("open");
    expect(ph.init).toHaveBeenCalledTimes(1);
  });

  it("a yes can be taken back from the test's own pages, and the page starts again without them", () => {
    const reload = vi.fn();
    vi.stubGlobal("location", { ...window.location, hostname: "appliedpsychometrics.org", reload });
    answer("yes");
    render(
      <>
        <ConsentBanner offerReviews companySite />
        <LibidoConsent onAgree={() => {}} onReturn={() => {}} />
      </>
    );
    const save = () => fireEvent.click(screen.getByRole("button", { name: "Save choices" }));
    fireEvent.click(screen.getByRole("button", { name: "Cookie settings" }));
    save();
    expect(reload).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Cookie settings" }));
    fireEvent.click(screen.getByRole("switch", { name: /Analytics/ }));
    save();
    expect(readConsent(document.cookie).categories.analytics).toBe(false);
    expect(document.cookie).not.toContain("answers:yes");
    expect(reload).toHaveBeenCalledTimes(1);
  });
});
