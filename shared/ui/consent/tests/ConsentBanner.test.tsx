// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { readConsent } from "@shared/consent/consent";
import ConsentBanner, { CONSENT_CHANGE_EVENT, OPEN_SETTINGS_EVENT } from "../ConsentBanner";

type Win = Window & { dataLayer?: unknown[]; clarity?: unknown; google_tag_manager?: unknown };
const win = window as Win;

beforeAll(() => {
  // jsdom has no modal dialogs; the browser's own behaviour is checked end to end.
  HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
    this.setAttribute("open", "");
  };
  HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) {
    this.removeAttribute("open");
  };
});

const wipeCookies = () => {
  for (const part of document.cookie.split(";")) {
    const name = part.split("=")[0]!.trim();
    if (name) document.cookie = `${name}=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/`;
  }
};
const consentH = () => document.documentElement.style.getPropertyValue("--liq-consent-h");

let fetchMock: ReturnType<typeof vi.fn>;
beforeEach(() => {
  wipeCookies();
  delete win.dataLayer;
  delete win.clarity;
  delete win.google_tag_manager;
  document.documentElement.style.removeProperty("--liq-consent-h");
  fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("ConsentBanner", () => {
  it("asks a visitor who has not answered, and makes room for itself at the bottom", () => {
    render(<ConsentBanner offerReviews={false} />);
    expect(screen.getByRole("region", { name: "Cookie choices" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Cookie policy" }).getAttribute("href")).toBe(
      "/cookies"
    );
    expect(consentH()).toMatch(/^\d+px$/);
  });

  it("stays away once the visitor has answered, CookieYes's answers included", () => {
    document.cookie =
      "cookieyes-consent=consentid:abcdefghijklmnopqrst,consent:no,action:yes,necessary:yes,functional:no,analytics:no,performance:no,advertisement:no,other:no; path=/";
    render(<ConsentBanner offerReviews={false} />);
    expect(screen.queryByRole("region", { name: "Cookie choices" })).toBeNull();
    expect(consentH()).toBe("");
  });

  it("offers Reject all and Accept all side by side, as equals", () => {
    render(<ConsentBanner offerReviews={false} />);
    const reject = screen.getByRole("button", { name: "Reject all" });
    const accept = screen.getByRole("button", { name: "Accept all" });
    // The same look for both: German regulators require rejecting to be as easy as accepting.
    expect(reject.className.replace("liq-consent-reject", "")).toBe(
      accept.className.replace("liq-consent-accept", "")
    );
  });

  it("Accept all: stores it, tells Clarity, logs it, announces it and steps aside", () => {
    const clarity = vi.fn();
    win.clarity = clarity;
    const heard = vi.fn();
    window.addEventListener(CONSENT_CHANGE_EVENT, heard);
    render(<ConsentBanner offerReviews={false} />);
    fireEvent.click(screen.getByRole("button", { name: "Accept all" }));
    const state = readConsent(document.cookie);
    expect(state.decided).toBe(true);
    expect(Object.values(state.categories).every(Boolean)).toBe(true);
    expect(clarity).toHaveBeenCalledWith("consentv2", {
      ad_Storage: "granted",
      analytics_Storage: "granted",
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(JSON.parse(fetchMock.mock.calls[0]![1].body).choice).toBe("accept_all");
    expect(heard).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("region", { name: "Cookie choices" })).toBeNull();
    expect(consentH()).toBe("");
    window.removeEventListener(CONSENT_CHANGE_EVENT, heard);
  });

  it("Reject all: stores no to everything and keeps the id of an earlier CookieYes cookie", () => {
    document.cookie =
      "cookieyes-consent=consentid:Q2tZZXNJZENvb2tpZVllc0lk,consent:no,action:,necessary:yes,functional:no,analytics:no,performance:no,advertisement:no,other:no; path=/";
    render(<ConsentBanner offerReviews={false} />);
    fireEvent.click(screen.getByRole("button", { name: "Reject all" }));
    const state = readConsent(document.cookie);
    expect(state.decided).toBe(true);
    expect(state.consentId).toBe("Q2tZZXNJZENvb2tpZVllc0lk");
    expect(Object.values(state.categories).some(Boolean)).toBe(false);
    expect(JSON.parse(fetchMock.mock.calls[0]![1].body).choice).toBe("reject_all");
  });

  it("Settings: the visitor picks analytics only, and that is exactly what is stored", () => {
    render(<ConsentBanner offerReviews={false} />);
    fireEvent.click(screen.getByRole("button", { name: "Settings" }));
    const dialog = document.querySelector("dialog[data-consent-dialog]")!;
    expect(dialog.hasAttribute("open")).toBe(true);
    // Nothing is switched on in advance.
    const analytics = screen.getByRole("switch", { name: /Analytics/ }) as HTMLInputElement;
    const ads = screen.getByRole("switch", { name: /Advertising/ }) as HTMLInputElement;
    expect(analytics.checked).toBe(false);
    expect(ads.checked).toBe(false);
    // Reviews are offered only while the Trustpilot widget can load.
    expect(screen.queryByRole("switch", { name: /Reviews/ })).toBeNull();
    fireEvent.click(analytics);
    fireEvent.click(screen.getByRole("button", { name: "Save choices" }));
    const { categories } = readConsent(document.cookie);
    expect(categories.analytics).toBe(true);
    expect(categories.advertisement).toBe(false);
    expect(dialog.hasAttribute("open")).toBe(false);
    expect(JSON.parse(fetchMock.mock.calls[0]![1].body).choice).toBe("custom");
  });

  it("Cookie settings reopens the choice later, showing what is stored", () => {
    document.cookie =
      "cookieyes-consent=consentid:abcdefghijklmnopqrst,consent:yes,action:yes,necessary:yes,functional:no,analytics:no,performance:no,advertisement:yes,other:no; path=/";
    render(<ConsentBanner offerReviews={true} />);
    act(() => {
      window.dispatchEvent(new Event(OPEN_SETTINGS_EVENT));
    });
    expect(document.querySelector("dialog[data-consent-dialog]")!.hasAttribute("open")).toBe(true);
    expect((screen.getByRole("switch", { name: /Advertising/ }) as HTMLInputElement).checked).toBe(
      true
    );
    expect((screen.getByRole("switch", { name: /Analytics/ }) as HTMLInputElement).checked).toBe(
      false
    );
    expect(screen.getByRole("switch", { name: /Reviews/ })).toBeTruthy();
  });

  it("on a page load tells Google the stored answer, once its tags have started", async () => {
    vi.useFakeTimers();
    win.dataLayer = [];
    render(<ConsentBanner offerReviews={false} />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_000);
    });
    expect(win.dataLayer).toHaveLength(0); // the tags have not started yet
    win.google_tag_manager = { "G-QTYY69L46N": {}, "AW-18068690553": {} };
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_000);
    });
    expect(Array.from(win.dataLayer[0] as IArguments)).toEqual([
      "consent",
      "update",
      expect.objectContaining({ analytics_storage: "denied", ad_storage: "denied" }),
    ]);
    expect(win.dataLayer[1]).toEqual({ event: "cookie_consent_update" });
  });
  it("an answer given before Google's tags start reaches Google only once they have started", async () => {
    vi.useFakeTimers();
    win.dataLayer = [];
    render(<ConsentBanner offerReviews={false} />);
    fireEvent.click(screen.getByRole("button", { name: "Accept all" }));
    // Pushed now, it would land before the tags' first hits and change what they record.
    expect(win.dataLayer).toHaveLength(0);
    win.google_tag_manager = { "G-QTYY69L46N": {}, "AW-18068690553": {} };
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_000);
    });
    expect(win.dataLayer).toHaveLength(2);
    expect(Array.from(win.dataLayer[0] as IArguments)[2]).toMatchObject({
      analytics_storage: "granted",
    });
  });
});
