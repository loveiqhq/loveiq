/**
 * The guides' KPI events (Mark's board "MVP v2", 2 Dec 2026; the novelty and play guide since 29
 * Dec 2026). A page sends `{ type: "guide", name, detail?, guide? }` to POST /api/mira/event,
 * which logs it in mira_event as `guide_<name>` (one table with Mira's own events, hence the
 * prefix). The second guide's events name it; the first guide's carry no name. The detail
 * is an id or a number (server/events.ts guideEventProps checks it), never words: a message
 * typed to Mira, a city or an email never leaves the page.
 *
 * Covers the acceptance board's "Analytics events" item (practice opened and tried, steps
 * ticked, resource clicks) and the board's own `data-track` names for the specialist lead
 * survey (specialist_section_view, match_start, match_step, match_submit; variant "v2-lead").
 */
export const GUIDE_EVENTS = [
  // A practice shown in the carousel (by the roadmap, the dots, the arrows or a swipe): "1".."7"
  // (the second guide has 6).
  "practice_opened",
  // A step ticked done: "<practice>-<step>", e.g. "3-2". Unticking sends nothing.
  "practice_step_ticked",
  // "Was this helpful?" on a practice: "<practice>-up" or "<practice>-down".
  "practice_rated",
  // A practice's "Research-backed" note opened: "1".."7".
  "practice_research_opened",
  // A part of "Why it happens" shown: "1".."4" (the second guide has 5).
  "theory_part_opened",
  // The second guide's "Change one thing tonight": an idea shown by a tap, "<part>-<idea>".
  "quick_win",
  // Mira's card: a suggestion sent ("1".."6" of the board's six, "followup" for one of her
  // next suggestions, "intake" for her invitation's buttons and her questions' answers), or a
  // message typed and sent (no detail: never the words).
  "mira_chip",
  "mira_message",
  // The resources: a tab chosen, and a resource opened ("top3-<n>" or "<tab>-<n>").
  "resource_tab",
  "resource_click",
  // The guide rated 1 to 5 stars (a new rating; the same star again isn't counted), and shared:
  // "whatsapp", "email" or "copy", or "sheet" as the share panel opens.
  "rated",
  "shared",
  // The specialist lead survey, as the board names its events.
  "specialist_section_view",
  "match_start",
  "match_step",
  "match_submit",
  // The way in and the way to paying (11 Dec 2026). The landing page shown, and the paywall
  // ("none" or its notice: "cancelled", "refunded", "unpaid", "invalid", "error"); a buy button
  // pressed ("landing-card", "landing-link", "unlock-card", "unlock-sticky", "libido-report"); a
  // checkout that couldn't open, and why; how Stripe's checkout came back; and the guide itself opened.
  "landing_view",
  "unlock_view",
  "buy_click",
  "checkout_failed",
  "checkout_status",
  "opened",
] as const;
export type GuideEvent = (typeof GUIDE_EVENTS)[number];

/** How a guide event is named in mira_event. */
export const guideEventName = (name: GuideEvent) => `guide_${name}` as const;
export type GuideEventName = ReturnType<typeof guideEventName>;
