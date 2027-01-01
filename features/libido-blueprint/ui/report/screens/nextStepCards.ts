/**
 * Which cards "Your next step" (chapter 14) shows: Sanjin's gen.py, `offer_for` and `next_step_cards`
 * (15 Dec 2026), ported line by line. The team follows gen.py here; engine.py's older `guides` list
 * (payload.report.guides) is not used for the cards. The C14 rows' "Shown when" column says the same.
 * One rule since (Sanjin, 28 Dec 2026, S9): a guide's reason whose own page names no product leads to
 * the other assessments here too. As in gen.py, three cards at most: a fourth is left out.
 */
import type { LibidoReport, Reason } from "../../../logic/report";

/** gen.py GUIDE_OF: the guide a reason leads to (BC Body Confidence, NP Novelty and Play). */
const GUIDE_OF: Partial<Record<Reason, "BC" | "NP">> = {
  D0: "NP",
  D1: "BC",
  D3: "NP",
  D5: "NP",
  D7: "NP",
  D13: "NP",
};

type Offer =
  | { kind: "guide"; key: "BC" | "NP" }
  | { kind: "mira"; key: "D2" | "D17" }
  | { kind: "soon"; key: "A" | "B" }
  | { kind: "explore"; key: null };

/** What the cards read of a report. */
interface Findings {
  fired: LibidoReport["fired"];
  reason_pages: readonly { code: Reason; texts: Readonly<Record<string, string>> }[];
}

/** gen.py offer_for: every shown reason leads to a guide, Mira, a coming soon card or explore. */
function offerFor(
  { code: c, texts }: Findings["reason_pages"][number],
  fired: Findings["fired"]
): Offer {
  const guide = GUIDE_OF[c];
  if (guide) return texts.PROD ? { kind: "guide", key: guide } : { kind: "explore", key: null };
  if (c === "D8")
    return fired.D8?.strength === 1 ? { kind: "guide", key: "NP" } : { kind: "soon", key: "A" };
  if (c === "D2" || c === "D17") return { kind: "mira", key: c };
  if (c === "D4" || c === "D18" || c === "D6" || c === "D10" || c === "D11")
    return { kind: "soon", key: "A" };
  if (c === "D9") return { kind: "soon", key: "B" };
  return { kind: "explore", key: null }; // D12, D16
}

/** The Text Library rows a card draws, by their place on it (the C14 "Slot" column). */
export interface CardIds {
  head: string;
  text: string;
  /** Ticked points: a guide's two or three, Mira's two. */
  points?: string[];
  /** The card's button: a guide's "Get my guide for {price}", the coming soon and explore buttons. */
  button?: string;
  foot?: string;
  /** A guide's "A GUIDE FOR YOU", the stress guide's "Soon". */
  badge?: string;
  /** The stress guide's cover and pitch. */
  cover?: string;
  pitch?: string;
}

function idsFor(o: Offer): CardIds {
  if (o.kind === "guide") {
    const g = `C14-GUIDE-${o.key}`;
    return {
      badge: "C14-GUIDE-BADGE",
      head: `${g}-HEAD`,
      text: `${g}-TEXT`,
      // Mira (B3) comes with Body Confidence only, for now (Mark, 28 Dec 2026).
      points: [`${g}-B1`, `${g}-B2`, ...(o.key === "BC" ? [`${g}-B3`] : [])],
      button: "C14-GUIDE-BTN",
      foot: "C14-GUIDE-FOOT",
    };
  }
  if (o.kind === "mira") {
    const m = `C14-MIRA-${o.key}`;
    return {
      head: `${m}-HEAD`,
      text: `${m}-TEXT`,
      points: ["C14-MIRA-B1", `${m}-B2`],
      foot: "C14-MIRA-FOOT",
    };
  }
  if (o.kind === "explore")
    return { head: "C14-EXPLORE-HEAD", text: "C14-EXPLORE-TEXT", button: "C14-EXPLORE-BTN" };
  const p = `C14-SOON-${o.key}`;
  const soon = { head: `${p}-HEAD`, text: `${p}-TEXT`, button: `${p}-BTN` };
  return o.key === "A"
    ? soon
    : { ...soon, badge: `${p}-BADGE`, cover: `${p}-COVER`, pitch: `${p}-PITCH` };
}

export type NextStepCard = Offer & { reasons: Reason[]; ids: CardIds };

/**
 * gen.py next_step_cards: three cards at most. Guides first (rank order, one card per guide), then
 * Mira (named after the first reason that leads to her), then the coming soon cards (each once, in
 * the order their reasons come), then explore.
 */
export function nextStepCards({ fired, reason_pages }: Findings): NextStepCard[] {
  const offers = reason_pages.map((page) => ({ c: page.code, o: offerFor(page, fired) }));
  const cards: NextStepCard[] = [];
  for (const kind of ["guide", "mira", "soon", "explore"] as const) {
    for (const { c, o } of offers) {
      if (o.kind !== kind) continue;
      // Mira is one card, whichever reasons lead to her; the others group by guide or soon key.
      const same = cards.find((x) => x.kind === kind && (kind === "mira" || x.key === o.key));
      if (same) same.reasons.push(c);
      else cards.push({ ...o, reasons: [c], ids: idsFor(o) });
    }
  }
  return cards.slice(0, 3);
}
