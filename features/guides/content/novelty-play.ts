import type { Rich } from "./body-confidence";

/**
 * The novelty and play guide's copy, from Mark's boards "NP-Guide-desktop" (1280) and
 * "NP-Guide-mobile" (390), canvas "Novelty and Play guide", 28 Dec 2026. It comes without Mira
 * (Mark, 28 Dec: "Lets hold off on Mira for now"), so nothing here names her.
 *
 * Where it differs from the board:
 * - Our own figures are the State of Desire report's of 21 Oct 2026 (2,369 people), newer than the
 *   board's.
 * - A line about a study says what that study found (checked 29 Dec 2026 against the papers'
 *   abstracts), and an exercise nobody has tested says so.
 * - The small labels are in sentence case (Mark, 14 Dec 2026).
 */

export const GUIDE_META = {
  title: "Novelty and Play guide | LoveIQ",
  description:
    "How to bring back anticipation, curiosity and play when sex has become routine: why excitement fades, and six step-by-step practices for it.",
};

export const CREDIBILITY = {
  label: "Why you can trust this guide",
  quote:
    "This guide turns the strongest research on novelty, play and desire into steps people can actually follow.",
  name: "Dr. Dijana Galijašević",
  role: "Business Ethics & Social Science · HHL & ESADE",
  portrait: "/images/guides/body-confidence/dijana-galijasevic.webp",
  portraitAlt: "Portrait of Dr. Dijana Galijašević",
  points: [
    [{ b: "15+ research papers" }, { ink: ", peer-reviewed " }, "studies and reviews"],
    [{ b: "Clinical models " }, { ink: "and" }, " methods therapists use, turned into practices"],
    [{ b: "Foundational books" }, " experts return to, and their key insights"],
  ] as Rich[],
};
