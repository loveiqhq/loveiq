// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CONSENT_VERSION, categoriesFor, readConsent } from "../consent";
import {
  clearDeclinedCookies,
  logConsent,
  newConsentId,
  pushConsentUpdate,
  tellClarity,
  whenTagsReady,
  writeConsentCookie,
} from "../browser";

type Win = Window & { dataLayer?: unknown[]; clarity?: unknown; google_tag_manager?: unknown };
const win = window as Win;

const cookieNames = () =>
  document.cookie
    .split(";")
    .map((c) => c.split("=")[0]!.trim())
    .filter(Boolean);
const wipeCookies = () => {
  for (const name of cookieNames()) {
    document.cookie = `${name}=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/`;
  }
};

beforeEach(() => {
  wipeCookies();
  delete win.dataLayer;
  delete win.clarity;
  delete win.google_tag_manager;
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("newConsentId", () => {
  it("is random, url-safe and a length the consent log accepts", () => {
    const a = newConsentId();
    expect(a).not.toBe(newConsentId());
    expect(a).toMatch(/^[A-Za-z0-9_-]{16,64}$/);
  });
});

describe("writeConsentCookie", () => {
  it("stores the answer where every reader finds it", () => {
    writeConsentCookie("abcdefghijklmnopqrst", categoriesFor("custom", { analytics: true }));
    const state = readConsent(document.cookie);
    expect(state.decided).toBe(true);
    expect(state.consentId).toBe("abcdefghijklmnopqrst");
    expect(state.categories.analytics).toBe(true);
    expect(state.categories.advertisement).toBe(false);
    expect(document.cookie).not.toContain("answers"); // the company site's own mark
  });
});

describe("pushConsentUpdate", () => {
  it("pushes Google's consent update as gtag() would, then the event GTM saw from CookieYes", () => {
    win.dataLayer = [];
    pushConsentUpdate(categoriesFor("reject_all"));
    expect(win.dataLayer).toHaveLength(2);
    const command = win.dataLayer[0] as IArguments;
    expect(Object.prototype.toString.call(command)).toBe("[object Arguments]");
    expect(Array.from(command)).toEqual([
      "consent",
      "update",
      expect.objectContaining({ analytics_storage: "denied", ad_storage: "denied" }),
    ]);
    expect(win.dataLayer[1]).toEqual({ event: "cookie_consent_update" });
  });

  it("does nothing where there is no dataLayer (every build but production)", () => {
    pushConsentUpdate(categoriesFor("accept_all"));
    expect(win.dataLayer).toBeUndefined();
  });
});

describe("tellClarity", () => {
  it("sends Clarity the answer when Clarity is on the page", () => {
    const clarity = vi.fn();
    win.clarity = clarity;
    tellClarity(categoriesFor("accept_all"));
    expect(clarity).toHaveBeenCalledWith("consentv2", {
      ad_Storage: "granted",
      analytics_Storage: "granted",
    });
  });

  it("is quiet when Clarity is not there", () => {
    expect(() => tellClarity(categoriesFor("reject_all"))).not.toThrow();
  });
});

describe("clearDeclinedCookies", () => {
  it("removes Google Analytics' cookies when analytics is declined, and nothing else", () => {
    document.cookie = "_ga=GA1.1.1.2; path=/";
    document.cookie = "_ga_QTYY69L46N=GS1.1.1; path=/";
    document.cookie = "_gcl_au=1.1.1; path=/";
    document.cookie = "_clck=1; path=/";
    document.cookie = "__csrf=tok; path=/";
    localStorage.setItem("loveiq-utm", "{}");
    clearDeclinedCookies(categoriesFor("reject_all"));
    expect(cookieNames()).not.toContain("_ga");
    expect(cookieNames()).not.toContain("_ga_QTYY69L46N");
    // CookieYes's list never held these, so it never removed them either.
    expect(cookieNames()).toContain("_gcl_au");
    expect(cookieNames()).toContain("_clck");
    expect(cookieNames()).toContain("__csrf");
    expect(localStorage.getItem("loveiq-utm")).toBe("{}");
    localStorage.clear();
  });

  it("keeps them when analytics is allowed", () => {
    document.cookie = "_ga=GA1.1.1.2; path=/";
    clearDeclinedCookies(categoriesFor("custom", { analytics: true }));
    expect(cookieNames()).toContain("_ga");
  });
});

describe("logConsent", () => {
  const answer = {
    consentId: "abcdefghijklmnopqrst",
    choice: "custom" as const,
    categories: categoriesFor("custom", { analytics: true }),
  };

  it("posts the answer with the CSRF token and survives a navigation", () => {
    document.cookie = "__csrf=tok123; path=/";
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
    vi.stubGlobal("fetch", fetchMock);
    logConsent(answer);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe("/api/consent");
    expect(init.method).toBe("POST");
    expect(init.keepalive).toBe(true);
    expect(init.headers["x-csrf-token"]).toBe("tok123");
    expect(JSON.parse(init.body)).toEqual({
      consentId: "abcdefghijklmnopqrst",
      choice: "custom",
      functional: false,
      analytics: true,
      advertisement: false,
      version: CONSENT_VERSION,
      path: "/",
    });
  });

  it("sends only the first part of the page's path (a report link holds its access token)", () => {
    window.history.pushState({}, "", "/report/rpt_secret123?x=1");
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
    vi.stubGlobal("fetch", fetchMock);
    logConsent(answer);
    expect(JSON.parse(fetchMock.mock.calls[0]![1].body).path).toBe("/report");
    window.history.pushState({}, "", "/");
  });

  it("sends nothing from one of our own probes", () => {
    document.cookie = "loveiq_probe=1; path=/";
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    logConsent(answer);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("never throws when the network fails", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("offline")));
    expect(() => logConsent(answer)).not.toThrow();
    await Promise.resolve();
  });
});

describe("whenTagsReady", () => {
  it("is ready at once where there is no dataLayer (no Google tags to wait for)", async () => {
    await expect(whenTagsReady()).resolves.toBeUndefined();
  });
});
