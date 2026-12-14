import { describe, expect, it } from "vitest";
import {
  categoriesFor,
  clarityConsent,
  consentCookieValue,
  googleConsent,
  readConsent,
} from "../consent";

// Values exactly as CookieYes wrote them on www.loveiq.org (zero-write probe, 4 Dec 2026).
const ACCEPTED =
  "consentid:dGVzdGlkdGVzdGlkdGVzdGlk,consent:yes,action:yes,necessary:yes,functional:yes,analytics:yes,performance:yes,advertisement:yes,other:yes";
const REJECTED =
  "consentid:dGVzdGlkdGVzdGlkdGVzdGlk,consent:no,action:yes,necessary:yes,functional:no,analytics:no,performance:no,advertisement:no,other:no";
const CUSTOM_ANALYTICS =
  "consentid:dGVzdGlkdGVzdGlkdGVzdGlk,consent:yes,action:yes,necessary:yes,functional:no,analytics:yes,performance:no,advertisement:no,other:no";
const UNANSWERED =
  "consentid:dGVzdGlkdGVzdGlkdGVzdGlk,consent:no,action:,necessary:yes,functional:no,analytics:no,performance:no,advertisement:no,other:no";

const header = (value: string) => `_ga=GA1.1.1.2; cookieyes-consent=${value}; other=x`;

describe("readConsent", () => {
  it("reads an answer CookieYes stored, so earlier visitors are not asked again", () => {
    const state = readConsent(header(CUSTOM_ANALYTICS));
    expect(state.decided).toBe(true);
    expect(state.consentId).toBe("dGVzdGlkdGVzdGlkdGVzdGlk");
    expect(state.categories).toEqual({
      functional: false,
      analytics: true,
      performance: false,
      advertisement: false,
      other: false,
    });
  });

  it("treats CookieYes's pre-answer cookie (action empty) as no answer yet", () => {
    const state = readConsent(header(UNANSWERED));
    expect(state.decided).toBe(false);
    expect(state.categories.analytics).toBe(false);
  });

  it("reads Accept all and Reject all", () => {
    expect(readConsent(header(ACCEPTED)).categories.advertisement).toBe(true);
    expect(readConsent(header(REJECTED)).decided).toBe(true);
    expect(readConsent(header(REJECTED)).categories.analytics).toBe(false);
  });

  it("reads a URI-encoded value the same way", () => {
    expect(readConsent(header(encodeURIComponent(ACCEPTED))).categories.analytics).toBe(true);
  });

  describe("consentCookieValue", () => {
    // The exact strings CookieYes wrote for the same answers, so every reader (and an old CookieYes
    // cookie read by our code) sees one format.
    it("writes Accept all, Reject all and a custom answer as CookieYes did", () => {
      const id = "dGVzdGlkdGVzdGlkdGVzdGlk";
      expect(consentCookieValue(id, categoriesFor("accept_all"))).toBe(ACCEPTED);
      expect(consentCookieValue(id, categoriesFor("reject_all"))).toBe(REJECTED);
      expect(consentCookieValue(id, categoriesFor("custom", { analytics: true }))).toBe(
        CUSTOM_ANALYTICS
      );
    });

    it("round-trips through readConsent", () => {
      const custom = categoriesFor("custom", { advertisement: true, functional: true });
      const state = readConsent(header(consentCookieValue("abcdefghijklmnopqrst", custom)));
      expect(state).toEqual({
        consentId: "abcdefghijklmnopqrst",
        decided: true,
        categories: custom,
      });
    });

    it("never turns on performance or other in a custom answer (no toggle offers them)", () => {
      const c = categoriesFor("custom", { analytics: true, advertisement: true, functional: true });
      expect(c.performance).toBe(false);
      expect(c.other).toBe(false);
    });
  });

  describe("googleConsent", () => {
    // As CookieYes pushed them to the dataLayer on production (baseline, 4 Dec 2026).
    it("maps advertisement to the three ad signals and functional to the two storage ones", () => {
      expect(googleConsent(categoriesFor("reject_all"))).toEqual({
        ad_storage: "denied",
        ad_user_data: "denied",
        ad_personalization: "denied",
        analytics_storage: "denied",
        functionality_storage: "denied",
        personalization_storage: "denied",
        security_storage: "granted",
      });
      expect(googleConsent(categoriesFor("accept_all"))).toEqual({
        ad_storage: "granted",
        ad_user_data: "granted",
        ad_personalization: "granted",
        analytics_storage: "granted",
        functionality_storage: "granted",
        personalization_storage: "granted",
        security_storage: "granted",
      });
      expect(googleConsent(categoriesFor("custom", { analytics: true }))).toEqual({
        ad_storage: "denied",
        ad_user_data: "denied",
        ad_personalization: "denied",
        analytics_storage: "granted",
        functionality_storage: "denied",
        personalization_storage: "denied",
        security_storage: "granted",
      });
    });
  });

  describe("clarityConsent", () => {
    it("tells Clarity the ad and analytics answers, with Clarity's own key spelling", () => {
      expect(clarityConsent(categoriesFor("custom", { analytics: true }))).toEqual({
        ad_Storage: "denied",
        analytics_Storage: "granted",
      });
      expect(clarityConsent(categoriesFor("accept_all"))).toEqual({
        ad_Storage: "granted",
        analytics_Storage: "granted",
      });
    });
  });

  describe("readConsent, robustness", () => {
    it("is safe on no cookie, garbage and a malformed escape", () => {
      for (const h of [
        null,
        undefined,
        "",
        "cookieyes-consent=%E0%A4%A",
        "cookieyes-consent=;;",
        "x=1",
      ]) {
        const state = readConsent(h);
        expect(state.decided).toBe(false);
        expect(state.consentId).toBeNull();
        expect(Object.values(state.categories).every((v) => v === false)).toBe(true);
      }
    });
  });
});
