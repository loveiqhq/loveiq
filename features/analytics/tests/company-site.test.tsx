/**
 * @vitest-environment jsdom
 * @vitest-environment-options { "url": "https://appliedpsychometrics.org/libido-blueprint?utm_source=google" }
 *
 * The Libido Blueprint's pages on the company's own site (shared/env/company-site.ts). Its privacy
 * policy promises that nothing which measures loads, and nothing is stored, before the visitor says
 * yes, and that it never uses advertising tools. On loveiq.org neither holds (app/layout.tsx).
 */
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const ph = vi.hoisted(() => ({
  config: {} as { capture_heatmaps?: boolean },
  init: vi.fn(),
  register: vi.fn(),
  capture: vi.fn(),
}));
vi.mock("posthog-js", () => ({ default: ph }));
vi.mock("next/navigation", () => ({ usePathname: () => "/libido-blueprint" }));

import { trackReportPurchase } from "@features/analytics/client";
import {
  CONSENT_CHANGE_EVENT,
  pushConsentUpdate,
  startCompanyTrackers,
  stopClarity,
  tellClarity,
  whenAnalyticsAllowed,
} from "@shared/consent/browser";
import { CONSENT_VERSION, categoriesFor, readConsent } from "@shared/consent/consent";
import { LibidoConsent } from "@features/libido-blueprint/ui/LibidoWizard";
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
  document.cookie = `cookieyes-consent=consentid:abcdefghijklmnopqrst,consent:${analytics},action:yes,necessary:yes,functional:no,analytics:${analytics},performance:no,advertisement:${advertisement},other:no; path=/`;
  window.dispatchEvent(new CustomEvent(CONSENT_CHANGE_EVENT));
};
const scripts = () => [...document.head.querySelectorAll("script")].map((s) => s.src);

let sent: ReturnType<typeof vi.fn>;
beforeEach(() => {
  document.cookie = "cookieyes-consent=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/";
  localStorage.clear();
  document.head.innerHTML = "";
  delete win.dataLayer;
  delete win.gtag;
  delete win.clarity;
  delete win.google_tag_manager;
  ph.config = {};
  ph.init.mockClear();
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

  it("the ad's tags in the address are kept on the device only after the yes", () => {
    render(<UtmCapture />);
    expect(localStorage).toHaveLength(0);
    act(() => answer("yes"));
    expect(localStorage.getItem("loveiq-utm")).toContain("google");
  });

  it("a yes in the middle of the questions starts nothing that sees which answer is tapped", async () => {
    await import("@/instrumentation-client");
    // What "I agree" does, before the first question.
    stopClarity();
    ph.config.capture_heatmaps = false;
    // Still on its way: Clarity's tag puts its own start before what waits in this queue.
    expect((win.clarity as { q: unknown[] }).q).toEqual([["stop"]]);
    answer("yes");
    expect(scripts()).toEqual(["https://www.googletagmanager.com/gtag/js?id=G-QTYY69L46N"]);
    expect(ph.init.mock.calls[0]![1]).toMatchObject({ capture_heatmaps: false });
  });
});

/** The website's own tab: the cookie changes, and this tab gets no event. */
const answerElsewhere = (analytics: "yes" | "no") => {
  document.cookie = `cookieyes-consent=consentid:abcdefghijklmnopqrst,consent:${analytics},action:yes,necessary:yes,functional:no,analytics:${analytics},performance:no,advertisement:no,other:no; path=/`;
};

describe("a yes taken back in another tab", () => {
  it("ends what this tab still sends, without a reload that would lose a survey's answers", async () => {
    await import("@/instrumentation-client");
    answer("yes");
    const { before_send: beforeSend } = ph.init.mock.calls[0]![1];
    const off = () => (window as unknown as Record<string, unknown>)["ga-disable-G-QTYY69L46N"];
    const clarity = vi.fn();
    win.clarity = clarity;
    const event = { event: "$snapshot", properties: { a: 1 } };
    document.dispatchEvent(new Event("visibilitychange"));
    expect(beforeSend(event)).toBe(event);
    expect(off()).toBe(false);
    expect(clarity).not.toHaveBeenCalled();

    answerElsewhere("no");
    expect(beforeSend(event)).toBeNull();
    expect(off()).toBe(true);
    // Back in this tab.
    document.dispatchEvent(new Event("visibilitychange"));
    expect(clarity).toHaveBeenCalledWith("stop");
  });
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

describe("the banner on the company's site", () => {
  it("names its tools and links its own policy, in a new tab: an open survey stays open", () => {
    render(<ConsentBanner offerReviews companySite />);
    const banner = screen.getByRole("region", { name: "Cookie choices" });
    for (const tool of ["Google Analytics", "PostHog", "Microsoft Clarity"])
      expect(banner).toHaveTextContent(tool);
    expect(document.body.textContent).not.toMatch(/LoveIQ|\bads?\b|advertis|Trustpilot/i);
    for (const link of document.querySelectorAll("a")) {
      expect(["/privacy#cookies", "/cookie-settings"]).toContain(link.getAttribute("href"));
      expect(link).toHaveAttribute("target", "_blank");
    }
    fireEvent.click(screen.getByRole("button", { name: "Settings" }));
    expect(screen.getAllByRole("switch")).toHaveLength(1);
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
    expect(reload).toHaveBeenCalledTimes(1);
  });
});
