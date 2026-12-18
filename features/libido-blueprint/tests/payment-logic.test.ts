/**
 * The payment's pure rules (logic/payment.ts): the price a pick charges (the main report's default
 * menu, never EUR 0) and the only places a redirect may lead (the reader's own report).
 */
import { describe, expect, it } from "vitest";

import {
  LIBIDO_MENU,
  keptReport,
  libidoPriceCents,
  reportUrl,
  safeReportPath,
  safeStoryHash,
} from "@features/libido-blueprint/logic/payment";
import { CHOOSE_PRICE_MENUS } from "@features/report/logic/choosePrice";

const PATH = `/libido-blueprint/report/Tk_${"q".repeat(29)}`;

describe("the price", () => {
  it("is the menu the main report shows its default half: 6.99 first, 3.99, 19.99", () => {
    expect(LIBIDO_MENU).toBe(CHOOSE_PRICE_MENUS.choose_399);
    expect(LIBIDO_MENU.map((t) => [t.option, t.cents])).toEqual([
      ["fair", 699],
      ["tight399", 399],
      ["support", 1999],
    ]);
  });

  it("charges a tile its own price, whatever amount is sent with it", () => {
    expect(libidoPriceCents("fair", 1)).toBe(699);
    expect(libidoPriceCents("tight399", null)).toBe(399);
    expect(libidoPriceCents("support", undefined)).toBe(1999);
  });

  it("charges nothing for a tile the menu doesn't show, nor EUR 0", () => {
    expect(libidoPriceCents("tight", 199)).toBeNull();
    expect(libidoPriceCents("free", 0)).toBeNull();
    expect(libidoPriceCents("custom", 0)).toBeNull();
  });

  it("takes an own amount from EUR 0.50 to 100, in whole cents", () => {
    expect(libidoPriceCents("custom", 50)).toBe(50);
    expect(libidoPriceCents("custom", 10_000)).toBe(10_000);
    expect(libidoPriceCents("custom", 49)).toBeNull();
    expect(libidoPriceCents("custom", 10_001)).toBeNull();
    expect(libidoPriceCents("custom", 6.5)).toBeNull();
    expect(libidoPriceCents("custom", null)).toBeNull();
  });
});

describe("where a redirect may lead", () => {
  it("only to a report's own path", () => {
    expect(safeReportPath(PATH)).toBe(PATH);
    for (const bad of [
      "//evil.com",
      "/\\evil.com",
      "https://evil.com",
      "/libido-blueprint/report/../../x",
      `${PATH}/`,
      `${PATH}?x=1`,
      `${PATH}#6`,
      `//evil.com${PATH}`,
      `https://evil.com${PATH}`,
      "/libido-blueprint/report/short",
      "",
      null,
      undefined,
    ]) {
      expect(safeReportPath(bad), String(bad)).toBeNull();
    }
  });

  it("with a story's hash only when it is one", () => {
    expect(safeStoryHash("#6")).toBe("#6");
    expect(safeStoryHash("#16")).toBe("#16");
    for (const bad of ["", "#", "#123", "#6/../x", "6", "#//evil.com", null]) {
      expect(safeStoryHash(bad), String(bad)).toBe("");
    }
  });

  it("reads what a tab kept into checked parts, and nothing else", () => {
    expect(keptReport(`${PATH}#6`)).toEqual({ path: PATH, hash: "#6" });
    expect(keptReport(PATH)).toEqual({ path: PATH, hash: "" });
    for (const bad of [
      "//evil.com",
      "/\\evil.com",
      "https://evil.com",
      "/libido-blueprint/report/../../x",
      `//evil.com#6`,
      `${PATH}#//evil.com`,
      `${PATH}#6#7`,
      `${PATH}?paid=1#6`,
      null,
    ]) {
      expect(keptReport(bad), String(bad)).toBeNull();
    }
  });

  it("builds the address from those parts and known values only", () => {
    expect(reportUrl(PATH, "#6", true)).toBe(`${PATH}?paid=1#6`);
    expect(reportUrl(PATH, "", false)).toBe(PATH);
  });
});
