// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { REPORT_ADDRESS_GUARD } from "@features/analytics/report-address-guard";

// What leaves the page is what counts: Google's script puts the page's address in its requests by
// itself, whatever it was told, so the guard is tested on the requests, not on gtag.
const KEY = "rpt_a1b2c3d4e5f6g7h8i9j0";
const SHARE = "rpts_a1b2c3d4e5f6g7h8i9j0";
const GA = "https://www.google-analytics.com/g/collect?v=2&dl=";
const page = (path: string) => encodeURIComponent("https://www.loveiq.org" + path);

const realFetch = window.fetch;
const realSrc = [HTMLImageElement, HTMLScriptElement, HTMLIFrameElement].map(
  (Tag) => [Tag.prototype, Object.getOwnPropertyDescriptor(Tag.prototype, "src")!] as const
);
const realBeacon = Object.getOwnPropertyDescriptor(navigator, "sendBeacon");
let left: string[];

beforeEach(() => {
  left = [];
  window.fetch = (async (url: unknown, init?: RequestInit) => {
    left.push(String(url) + " " + String(init?.body ?? ""));
    return new Response();
  }) as typeof window.fetch;
  Object.defineProperty(navigator, "sendBeacon", {
    configurable: true,
    writable: true,
    value: (url: string, body?: unknown) => {
      left.push(url + " " + String(body ?? ""));
      return true;
    },
  });
  new Function(REPORT_ADDRESS_GUARD)();
});
afterEach(() => {
  window.fetch = realFetch;
  for (const [proto, src] of realSrc) Object.defineProperty(proto, "src", src);
  if (realBeacon) Object.defineProperty(navigator, "sendBeacon", realBeacon);
  else delete (navigator as { sendBeacon?: unknown }).sendBeacon;
});

describe("report keys in what Google's tags send", () => {
  it("are wiped from a request's address and body, on any Google host", async () => {
    await window.fetch(
      GA + page("/report/" + KEY) + "&dr=" + page("/checkout/return?token=" + KEY),
      {
        method: "POST",
        body: "en=scroll_depth_50&ep.pathname=" + page("/report/" + KEY),
      }
    );
    navigator.sendBeacon(
      "https://www.google.ba/ads/ga-audiences?dl=" + page("/report/" + SHARE),
      "top=" + page("/report/" + SHARE)
    );
    await window.fetch(
      new URL(
        "https://googleads.g.doubleclick.net/pagead/viewthroughconversion/1/?url=" +
          page("/report/" + KEY)
      )
    );
    await window.fetch("https://www.googletagmanager.com/td?id=G-1&dl=" + page("/report/" + KEY));
    expect(left).toHaveLength(4);
    for (const request of left) {
      expect(request).not.toMatch(/rpts?_/);
      expect(request).toContain("[token]");
    }
  });

  it("are wiped from the images and scripts Google Ads measures with, not from our own", () => {
    for (const tag of ["img", "script", "iframe"] as const) {
      const ours = document.createElement(tag);
      ours.src = "/media/a?token=" + KEY;
      expect(ours.src, tag).toContain(KEY);
      const ads = document.createElement(tag);
      ads.src =
        "https://googleads.g.doubleclick.net/pagead/viewthroughconversion/1/?url=" +
        page("/report/" + KEY);
      expect(ads.src, tag).toContain(
        "url=" + page("/report/[token]").replace(/%5B/g, "[").replace(/%5D/g, "]")
      );
    }
  });

  it("stay in our own requests, which need them, and in a request to Google without one", async () => {
    await window.fetch("/api/report?token=" + KEY);
    navigator.sendBeacon("/api/report-session-end", "token=" + KEY);
    await window.fetch(GA + page("/survey"));
    expect(left).toEqual([
      "/api/report?token=" + KEY + " ",
      "/api/report-session-end token=" + KEY,
      GA + page("/survey") + " ",
    ]);
  });

  it("are wiped before Google's script runs: the guard comes first in the root layout", () => {
    const layout = readFileSync(join(process.cwd(), "app/layout.tsx"), "utf8");
    const guard = layout.indexOf("${REPORT_ADDRESS_GUARD}");
    expect(guard).toBeGreaterThan(0);
    expect(guard).toBeLessThan(layout.indexOf("window.gtag('config', 'G-QTYY69L46N'"));
    expect(guard).toBeLessThan(layout.indexOf("gtag/js?id=G-QTYY69L46N"));
    // The address GA's config names itself carries no key either.
    expect(layout).not.toMatch(/page_path: window\.location\.pathname,/);
  });
});
