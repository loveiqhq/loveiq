// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import ReportMapScreen from "@features/survey/ui/sheets/ReportMapScreen";

/**
 * Hana's "How to read your report" (her board "V1 · option 3 · Filled badge = unlocked"), which
 * Mark asked for on 11 Dec 2026 in place of his own: "Can we please go with Hana's design". She
 * redrew the map card: no dashed outlines and every row 28px; the Light Report's chapters dark and
 * semibold with their price tag, the featured chapters with a filled badge (the part the price
 * opens), the full report's grey with a light lock; the card 214px in Plus Jakarta Sans; and no
 * lock beside "You choose the price". The heading, the legend's words and the footer are as before.
 */

const LIGHT_REPORT = [
  "introduction",
  "what_shaped_this_report",
  "top_archetypes",
  "core_archetype",
];
const FEATURED = [
  "typical_beliefs",
  "typical_arousal_accelerators_turn_ons_of_the_core_archetype",
  "challenges_in_partnership",
  "typical_sexual_fantasy_amp_practice_tendencies",
];

function openMap(): HTMLElement {
  render(
    <ReportMapScreen
      open
      left={3}
      progressIndex={58}
      total={62}
      onNext={() => {}}
      onPrevious={() => {}}
      onDismiss={() => {}}
    />
  );
  return screen.getByRole("dialog");
}

const classesOf = (el: Element) => (el.getAttribute("class") ?? "").split(/\s+/);
const rowsOf = (map: HTMLElement, kind: "priced" | "featured" | "locked") =>
  Array.from(map.querySelectorAll<HTMLElement>(`[data-map-row="${kind}"]`));

afterEach(cleanup);

describe("Hana's report map", () => {
  it("draws the Light Report's four chapters dark and semibold, each with its price tag", () => {
    const map = openMap();
    const rows = rowsOf(map, "priced");
    expect(rows.map((row) => row.dataset.mapRowId)).toEqual(LIGHT_REPORT);
    for (const row of rows) {
      expect(classesOf(row)).toEqual(expect.arrayContaining(["font-semibold", "text-[#161021]"]));
      expect(within(row).getByRole("img", { name: "Choose your price" })).toBeInTheDocument();
    }
  });

  it("keeps the Core Archetype's lilac tint and dot, on that row alone", () => {
    const map = openMap();
    const tinted = Array.from(map.querySelectorAll("[data-map-row]")).filter((row) =>
      classesOf(row).includes("bg-[#f6f1fd]")
    );
    expect(tinted.map((row) => row.getAttribute("data-map-row-id"))).toEqual(["core_archetype"]);
    expect(classesOf(tinted[0]!)).toContain("rounded-[9px]");
    const dots = Array.from(tinted[0]!.querySelectorAll("span")).filter((span) =>
      classesOf(span).includes("bg-[#b48cf0]")
    );
    expect(dots).toHaveLength(1);
  });

  it("marks the four featured chapters with the filled badge: a violet lock opening in a lilac circle", () => {
    const map = openMap();
    const rows = rowsOf(map, "featured");
    expect(rows.map((row) => row.dataset.mapRowId)).toEqual(FEATURED);
    for (const row of rows) {
      expect(classesOf(row)).toEqual(expect.arrayContaining(["font-medium", "text-[#161021]"]));
      const badge = within(row).getByRole("img", { name: "Partly opens with your price" });
      expect(classesOf(badge)).toEqual(
        expect.arrayContaining(["h-4", "w-4", "rounded-full", "bg-[#ece3fd]", "mr-[4.5px]"])
      );
      const lock = badge.querySelector("svg")!;
      expect(lock.getAttribute("width")).toBe("9");
      expect(lock.getAttribute("stroke")).toBe("#6b5b95");
      expect(lock.getAttribute("stroke-width")).toBe("2.8");
      // Its shackle lifts: the price opens part of the chapter.
      expect(lock.querySelector("path")!.getAttribute("d")).toBe("M8 11V8a4 4 0 0 1 7.5-1.9");
    }
  });

  it("draws the full report's eleven chapters grey, each with a light lock", () => {
    const map = openMap();
    const rows = rowsOf(map, "locked");
    expect(rows).toHaveLength(11);
    for (const row of rows) {
      expect(classesOf(row)).toEqual(expect.arrayContaining(["font-normal", "text-[#77727f]"]));
      const lock = within(row).getByRole("img", { name: "Locked" });
      expect(classesOf(lock)).toEqual(expect.arrayContaining(["w-4", "mr-[4.5px]"]));
      expect(lock.querySelector("svg")!.getAttribute("stroke")).toBe("#b5b1be");
    }
  });

  it("draws every row 28px high, with no outline", () => {
    const map = openMap();
    const rows = Array.from(map.querySelectorAll("[data-map-row]"));
    expect(rows).toHaveLength(19);
    for (const row of rows) {
      expect(classesOf(row)).toContain("h-[28px]");
      expect(classesOf(row).filter((name) => /(^|:)border/.test(name))).toEqual([]);
    }
  });

  it("draws the card 214px wide in Plus Jakarta Sans: 169px on a phone, 156px under 375px", () => {
    const map = openMap();
    const zoomed = map.querySelector<HTMLElement>("[data-report-map]")!;
    const card = zoomed.firstElementChild as HTMLElement;
    expect(classesOf(card)).toContain("w-[214px]");
    expect(classesOf(card).filter((name) => name.startsWith("sm:w-"))).toEqual([]);
    // Its featured chapters are medium (500), a weight the site's own Jakarta faces leave out:
    // the card asks first for the same variable files declared over their whole weight range.
    expect(card.style.fontFamily).toMatch(/^"Plus Jakarta Sans Variable", var\(--font-jakarta\)/);
    // 214px at the board's 0.7872 fills its 169px slot. Under 375px the legend needs today's
    // width, so the map keeps 156px there (0.729). Scaled with a transform, as her board is: iOS
    // Safari does not shrink text under CSS zoom.
    expect(classesOf(zoomed)).toEqual(
      expect.arrayContaining(["[--map-s:0.7872]", "[@media(max-width:374px)]:[--map-s:0.729]"])
    );
    expect(classesOf(card)).toContain("[transform:scale(var(--map-s))]");
    expect(classesOf(zoomed.parentElement!)).toEqual(
      expect.arrayContaining(["w-[169px]", "[@media(max-width:374px)]:w-[156px]"])
    );
  });

  it("leaves the legend's price pill on its own, with no lock beside it", () => {
    const map = openMap();
    const pill = within(map).getByText("You choose the price");
    expect(pill.parentElement!.children).toHaveLength(1);
    // Neither the gradient locks on the rows nor the one beside the pill are left.
    expect(map.querySelector("linearGradient")).toBeNull();
  });
});
