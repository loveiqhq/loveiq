/**
 * Which cards "Your next step" (chapter 14) shows: Sanjin's gen.py, `offer_for` and `next_step_cards`
 * (15 Dec 2026), ported line by line. The team follows gen.py here; engine.py's older `guides` list
 * (payload.report.guides) is not used for the cards. The C14 rows' "Shown when" column says the same.
 */
import type { LibidoReport, Reason } from "../../../logic/report";

/** gen.py GUIDE_OF: the guide a reason leads to (BC Body Confidence, NP Novelty and Play). */
const GUIDE_OF: Partial<Record<Reason, "BC" | "NP">> = {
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

/** gen.py offer_for: every shown reason leads to a guide, Mira, a coming soon card or explore. */
function offerFor(c: Reason, fired: LibidoReport["fired"], partner: boolean): Offer {
  const guide = GUIDE_OF[c];
  if (guide) return { kind: "guide", key: guide };
  if (c === "D0") return partner ? { kind: "guide", key: "NP" } : { kind: "explore", key: null };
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
  /** Ticked points: a guide's three, Mira's two. */
  points?: string[];
  /** The card's button: a guide's "Get my guide for {price}", the coming soon and explore buttons. */
  button?: string;
  foot?: string;
  /** A guide's "A GUIDE FOR YOU", the stress guide's "Soon". */
  badge?: string;
  /** A guide's price picker: the button that opens it, its headline, line and prices. */
  open?: string;
  priceHead?: string;
  priceText?: string;
  prices?: string;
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
      points: [`${g}-B1`, `${g}-B2`, `${g}-B3`],
      open: "C14-GUIDE-OPEN-BTN",
      priceHead: "C14-GUIDE-PWYW-HEAD",
      priceText: "C14-GUIDE-PWYW-TEXT",
      prices: "C14-GUIDE-PRICES",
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
export function nextStepCards(
  shown: readonly Reason[],
  fired: LibidoReport["fired"],
  hasPartner: boolean
): NextStepCard[] {
  const offers = shown.map((c) => ({ c, o: offerFor(c, fired, hasPartner) }));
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
