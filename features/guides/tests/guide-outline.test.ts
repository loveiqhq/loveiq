import { describe, expect, it } from "vitest";
import { NAV_SECTIONS, PRACTICES, STAGES } from "@features/guides/content/body-confidence-lists";
import { GUIDE_SECTIONS, PRACTICE_OUTLINE } from "@features/guides/outline";

/**
 * The outline is the one part of the guide a browser may load (Mira's search, picks and checks
 * name the practices). It is generated from Mark's board; these keep it equal to the guide itself,
 * so Mira never names a practice, a time or a stage the page doesn't show.
 */
describe("the guide's public outline", () => {
  it("names each practice, its time, its moment and its stage word for word", () => {
    expect(PRACTICE_OUTLINE).toEqual(
      PRACTICES.map((p, i) => ({
        number: i + 1,
        id: p.id,
        name: p.name,
        time: p.time,
        when: p.when,
        stage: STAGES.find((s) => s.items.includes(i))?.theme,
      }))
    );
  });

  it("gives every practice one of the three stages, in the guide's order", () => {
    expect(PRACTICE_OUTLINE.map((p) => p.stage)).toEqual([
      "Get out of your head",
      "Get out of your head",
      "Make peace with your body",
      "Make peace with your body",
      "Make intimacy yours",
      "Make intimacy yours",
      "Make intimacy yours",
    ]);
  });

  it("lists the menu's sections, without the specialists (they can be switched off)", () => {
    expect(GUIDE_SECTIONS).toEqual(
      NAV_SECTIONS.filter(([id]) => id !== "experts").map(([id, title]) => ({ id, title }))
    );
    expect(GUIDE_SECTIONS.map((s) => s.id)).not.toContain("experts");
  });
});
