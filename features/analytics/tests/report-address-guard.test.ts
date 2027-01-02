// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { REPORT_ADDRESS_GUARD } from "@features/analytics/report-address-guard";

// A report's address is its key, so Google Analytics must get it without. It sends whatever `set`
// last gave it for page_location and page_referrer, so what the guard sets is what it gets.
const KEY = "rpt_a1b2c3d4e5f6g7h8i9j0";
const ORIGIN = window.location.origin;

const { pushState, replaceState } = window.history;
let sent: unknown[][];

beforeEach(() => {
  sent = [];
  (window as unknown as { gtag: (...args: unknown[]) => void }).gtag = (...args) => sent.push(args);
});
afterEach(() => {
  window.history.pushState = pushState;
  window.history.replaceState = replaceState;
});

function open(path: string, referrer = "") {
  replaceState.call(window.history, null, "", path);
  Object.defineProperty(document, "referrer", { value: referrer, configurable: true });
  new Function(REPORT_ADDRESS_GUARD)();
}

/** What gtag was last told, and never with the key anywhere. */
function told() {
  expect(JSON.stringify(sent)).not.toContain(KEY);
  const sets = sent.filter(([command]) => command === "set");
  return sets.length ? Object.assign({}, ...sets.map(([, params]) => params)) : null;
}

describe("the address Google Analytics gets", () => {
  it("is a report's without its key", () => {
    open(`/report/${KEY}?promo=LOVE50`, "https://www.google.com/");
    expect(told()).toEqual({
      page_location: `${ORIGIN}/report/[token]?promo=LOVE50`,
      page_referrer: "https://www.google.com/",
    });
  });

  it("is left alone on every other page", () => {
    open("/survey", "https://www.google.com/");
    expect(told()).toBeNull();
  });

  it("names no key as the page a reader came from", () => {
    open("/mira", `${ORIGIN}/report/${KEY}`);
    expect(told()).toEqual({
      page_location: `${ORIGIN}/mira`,
      page_referrer: `${ORIGIN}/report/[token]`,
    });
  });

  it("is cleaned before a move inside the app to a report, and after one from it", () => {
    open("/survey");
    window.history.pushState(null, "", `/report/${KEY}`);
    expect(told()).toEqual({
      page_location: `${ORIGIN}/report/[token]`,
      page_referrer: `${ORIGIN}/survey`,
    });
    window.history.pushState(null, "", "/glossary");
    expect(told()).toEqual({
      page_location: `${ORIGIN}/glossary`,
      page_referrer: `${ORIGIN}/report/[token]`,
    });
    expect(window.location.pathname).toBe("/glossary");
  });

  it("is set before GA's config in the root layout", () => {
    const layout = readFileSync(join(process.cwd(), "app/layout.tsx"), "utf8");
    const guard = layout.indexOf("${REPORT_ADDRESS_GUARD}");
    const config = layout.indexOf("window.gtag('config', 'G-QTYY69L46N'");
    expect(guard).toBeGreaterThan(0);
    expect(config).toBeGreaterThan(guard);
    // GA's own page_path named the key too.
    expect(layout).not.toMatch(/page_path: window\.location\.pathname,/);
  });
});
