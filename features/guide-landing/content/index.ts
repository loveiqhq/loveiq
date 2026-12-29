/**
 * The guides' landing pages (/guides/body-confidence, /guides/novelty-and-play): one page
 * (ui/GuideLanding.tsx), each guide's own words. What every guide's page says the same is in the
 * components; the price and the guarantee come from features/guide-purchase/logic/journey.ts.
 */
import type { GuideId } from "@features/guide-purchase/logic/journey";
import { BODY_CONFIDENCE_LANDING } from "./body-confidence";
import { NOVELTY_PLAY_LANDING } from "./novelty-play";
import type { LandingCopy } from "./types";

export const NAV_LINKS = [
  { href: "#inside", label: "What’s inside" },
  { href: "#practices", label: "The practices" },
  { href: "#science", label: "The science" },
  { href: "#faq", label: "FAQ" },
] as const;

export const LANDING: Record<GuideId, LandingCopy> = {
  body_confidence: BODY_CONFIDENCE_LANDING,
  novelty_play: NOVELTY_PLAY_LANDING,
};
