/**
 * Which cards "Your next step" (chapter 14) shows, against Sanjin's gen.py (next_step_cards, offer_for):
 * the expected lists are gen.py's own output for the seven test people (expected/<name>.json), run on
 * 18 Dec 2026, its guide names written as the Text Library's BC and NP.
 */
import { describe, expect, it } from "vitest";

import type { LibidoReport, Reason } from "@features/libido-blueprint/logic/report";
import { nextStepCards } from "@features/libido-blueprint/ui/report/screens/nextStepCards";

import { testPayload, type TestPerson } from "./reportFixture";

const F1 = { strength: 1 as const, signal: 0 };
const F2 = { strength: 2 as const, signal: 0 };

/**
 * The card rows of chapter 14 in the Text Library (IDs only): every C14 row but the headline, the
 * intros, the "(component)" notes and the newsletter and "After this test" rows, which gen.py
 * does not draw.
 */
const LIBRARY_CARD_ROWS = [
  "C14-MIRA-D2-HEAD",
  "C14-MIRA-D2-TEXT",
  "C14-MIRA-D17-HEAD",
  "C14-MIRA-D17-TEXT",
  "C14-SOON-A-HEAD",
  "C14-SOON-A-TEXT",
  "C14-SOON-B-HEAD",
  "C14-SOON-B-TEXT",
  "C14-EXPLORE-HEAD",
  "C14-EXPLORE-TEXT",
  "C14-EXPLORE-BTN",
  "C14-GUIDE-BC-HEAD",
  "C14-GUIDE-BC-TEXT",
  "C14-GUIDE-BC-B1",
  "C14-GUIDE-BC-B2",
  "C14-GUIDE-BC-B3",
  "C14-GUIDE-NP-HEAD",
  "C14-GUIDE-NP-TEXT",
  "C14-GUIDE-NP-B1",
  "C14-GUIDE-NP-B2",
  "C14-GUIDE-NP-B3",
  "C14-GUIDE-BADGE",
  "C14-GUIDE-OPEN-BTN",
  "C14-GUIDE-PWYW-HEAD",
  "C14-GUIDE-PWYW-TEXT",
  "C14-GUIDE-PRICES",
  "C14-GUIDE-BTN",
  "C14-GUIDE-FOOT",
  "C14-MIRA-B1",
  "C14-MIRA-D2-B2",
  "C14-MIRA-D17-B2",
  "C14-MIRA-FOOT",
  "C14-SOON-A-BTN",
  "C14-SOON-B-BADGE",
  "C14-SOON-B-COVER",
  "C14-SOON-B-PITCH",
  "C14-SOON-B-BTN",
];

const args = (name: TestPerson) => {
  const p = testPayload(name);
  return [p.report.shown, p.report.fired, p.hasPartner] as const;
};

const cardsOf = (name: TestPerson) =>
  nextStepCards(...args(name)).map((c) => [c.kind, c.key, c.reasons]);

describe("next step cards, as gen.py picks them", () => {
  it("Mia: both guides in rank order, then Mira", () => {
    expect(cardsOf("Mia")).toEqual([
      ["guide", "BC", ["D1"]],
      ["guide", "NP", ["D7"]],
      ["mira", "D2", ["D2"]],
    ]);
  });

  it.each<[TestPerson, unknown[]]>([
    // D4 and D10 share the therapist card; D9 has the stress guide.
    [
      "Lena",
      [
        ["guide", "NP", ["D3"]],
        ["soon", "A", ["D4", "D10"]],
        ["soon", "B", ["D9"]],
      ],
    ],
    // The guide comes before Mira although D17 ranks first; D8 clearly goes to the therapist.
    [
      "Jonas",
      [
        ["guide", "NP", ["D7"]],
        ["mira", "D17", ["D17"]],
        ["soon", "A", ["D8", "D11"]],
      ],
    ],
    // No partner: D12 has nothing to buy yet, so explore.
    [
      "Sara",
      [
        ["soon", "A", ["D18"]],
        ["explore", null, ["D12"]],
      ],
    ],
    ["Elif", [["soon", "A", ["D6"]]]],
    ["Tom", [["guide", "NP", ["D13"]]]],
    // No reason found, with a partner: Novelty and Play.
    ["Nina", [["guide", "NP", ["D0"]]]],
  ])("%s", (name, want) => {
    expect(cardsOf(name)).toEqual(want);
  });

  // Made-up reports, run through gen.py the same day.
  const cards = (shown: Reason[], fired: LibidoReport["fired"], partner: boolean) =>
    nextStepCards(shown, fired, partner).map((c) => [c.kind, c.key, c.reasons]);

  it("three cards at most: a fourth offer is left out", () => {
    expect(cards(["D1", "D3", "D2", "D9"], { D1: F2, D3: F2, D2: F1, D9: F2 }, true)).toEqual([
      ["guide", "BC", ["D1"]],
      ["guide", "NP", ["D3"]],
      ["mira", "D2", ["D2"]],
    ]);
  });

  it("D8 partly is a Novelty and Play reason; Mira is named after her first reason", () => {
    expect(cards(["D8", "D5", "D17", "D2"], { D8: F1, D5: F2, D17: F2, D2: F1 }, true)).toEqual([
      ["guide", "NP", ["D8", "D5"]],
      ["mira", "D17", ["D17", "D2"]],
    ]);
  });

  it("each card names the Text Library rows it draws, and together they draw every card row", () => {
    const [bc, , miraD2] = nextStepCards(...args("Mia"));
    expect(bc!.ids).toEqual({
      badge: "C14-GUIDE-BADGE",
      head: "C14-GUIDE-BC-HEAD",
      text: "C14-GUIDE-BC-TEXT",
      points: ["C14-GUIDE-BC-B1", "C14-GUIDE-BC-B2", "C14-GUIDE-BC-B3"],
      open: "C14-GUIDE-OPEN-BTN",
      priceHead: "C14-GUIDE-PWYW-HEAD",
      priceText: "C14-GUIDE-PWYW-TEXT",
      prices: "C14-GUIDE-PRICES",
      button: "C14-GUIDE-BTN",
      foot: "C14-GUIDE-FOOT",
    });
    expect(miraD2!.ids).toEqual({
      head: "C14-MIRA-D2-HEAD",
      text: "C14-MIRA-D2-TEXT",
      points: ["C14-MIRA-B1", "C14-MIRA-D2-B2"],
      foot: "C14-MIRA-FOOT",
    });
    // The seven people meet every kind of card between them.
    const PEOPLE: TestPerson[] = ["Mia", "Lena", "Jonas", "Sara", "Elif", "Tom", "Nina"];
    const used = new Set(
      PEOPLE.flatMap((n) => nextStepCards(...args(n))).flatMap((c) => Object.values(c.ids).flat())
    );
    expect([...used].sort()).toEqual([...LIBRARY_CARD_ROWS].sort());
  });

  it("D0 without a partner explores; coming soon cards keep their reasons' order", () => {
    expect(cards(["D0"], {}, false)).toEqual([["explore", null, ["D0"]]]);
    expect(cards(["D16", "D12", "D10"], { D16: F1, D12: F2, D10: F2 }, false)).toEqual([
      ["soon", "A", ["D10"]],
      ["explore", null, ["D16", "D12"]],
    ]);
    expect(cards(["D9", "D18", "D11"], { D9: F2, D18: F2, D11: F1 }, true)).toEqual([
      ["soon", "B", ["D9"]],
      ["soon", "A", ["D18", "D11"]],
    ]);
  });
});
