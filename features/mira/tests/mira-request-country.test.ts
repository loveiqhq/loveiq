import { afterEach, describe, expect, it, vi } from "vitest";

import { requestCountry } from "@features/mira/server/crisis";

/**
 * Mira picks the crisis-line list by the visitor's country. Each hosting platform sets ONE
 * trusted country header and overwrites any copy a visitor sends: Vercel's
 * `x-vercel-ip-country`, CloudFront's `cloudfront-viewer-country` (AWS move, Nov 2026). The
 * platform's own header must win, so a visitor can't pick their list by sending the other one.
 */
function req(headers: Record<string, string>) {
  return new Request("https://www.loveiq.org/api/mira/chat", { headers });
}

describe("requestCountry", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("reads Vercel's header on Vercel, even if a visitor also sends CloudFront's", () => {
    vi.stubEnv("VERCEL", "1");
    expect(
      requestCountry(req({ "x-vercel-ip-country": "DE", "cloudfront-viewer-country": "US" }))
    ).toBe("DE");
  });

  it("reads CloudFront's header off Vercel, even if a visitor also sends Vercel's", () => {
    vi.stubEnv("VERCEL", "");
    expect(
      requestCountry(req({ "x-vercel-ip-country": "US", "cloudfront-viewer-country": "GB" }))
    ).toBe("GB");
  });

  it("falls back to the other header when the platform's own is missing", () => {
    vi.stubEnv("VERCEL", "");
    expect(requestCountry(req({ "x-vercel-ip-country": "CA" }))).toBe("CA");
  });

  it("ignores anything that isn't a two-letter code", () => {
    vi.stubEnv("VERCEL", "");
    expect(requestCountry(req({ "cloudfront-viewer-country": "germany" }))).toBeNull();
    expect(requestCountry(req({}))).toBeNull();
  });
});
