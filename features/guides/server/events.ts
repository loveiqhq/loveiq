import {
  CHAT_START_CHIPS,
  LIBRARY,
  MATCH_QUESTIONS,
  PAPERS,
  TOP3,
} from "@features/guides/content/body-confidence-lists";
import type { GuideEvent } from "@features/guides/events";

/** The lead survey's variant, as the board tags its events (`data-variant="v2-lead"`). */
const VARIANT = { variant: "v2-lead" } as const;
const PRACTICE = /^[1-7]$/;
/** Each practice's steps: the board's practices have 3 to 5. */
const STEPS = /^([1-7])-([1-5])$/;

/** How many resources each list holds, for "<list>-<n>". */
const LISTS: Record<string, number> = {
  top3: TOP3.length,
  books: LIBRARY.books.length,
  listen: LIBRARY.listen.length,
  watch: LIBRARY.watch.length,
  people: LIBRARY.people.length,
  research: PAPERS.length,
};
const TABS = new Set(["books", "listen", "watch", "people", "research"]);
const SHARES = new Set(["whatsapp", "email", "copy", "sheet"]);
/** The paywall's notices (features/guide-purchase/ui/unlockContent.ts), or "none". */
const UNLOCK_VIEWS = new Set(["none", "cancelled", "refunded", "unpaid", "invalid", "error"]);
/**
 * The buy buttons: the landing page's offer card and its links, the paywall's card and bar, and the
 * card in the Libido Blueprint's report.
 */
const BUY_PLACES = new Set([
  "landing-card",
  "landing-link",
  "unlock-card",
  "unlock-sticky",
  "libido-report",
]);
/** Why a checkout didn't open (features/guide-purchase/ui/useGuideCheckout.ts). */
const CHECKOUT_FAILURES = new Set([
  "unavailable",
  "rate_limited",
  "expired",
  "failed",
  "unreachable",
  "timeout",
]);
/** How the checkout came back (features/guide-purchase/ui/GuideCheckoutStatus.tsx). */
const CHECKOUT_STATES = new Set([
  "paid",
  "expired",
  "failed",
  "refunded",
  "unavailable",
  "slow",
  "error",
  "unknown",
]);

/**
 * An event's props from the one detail the browser may send: ids and numbers only, so no words
 * reach the log. Null when the detail doesn't fit the event, and the route refuses it.
 */
export function guideEventProps(
  name: GuideEvent,
  detail?: string
): Record<string, string | number> | null {
  const d = detail ?? "";
  switch (name) {
    case "practice_opened":
    case "practice_research_opened":
      return PRACTICE.test(d) ? { practice: Number(d) } : null;
    case "practice_step_ticked": {
      const m = STEPS.exec(d);
      return m ? { practice: Number(m[1]), step: Number(m[2]) } : null;
    }
    case "practice_rated": {
      const m = /^([1-7])-(up|down)$/.exec(d);
      return m ? { practice: Number(m[1]), rating: m[2] === "up" ? 1 : -1 } : null;
    }
    case "theory_part_opened":
      return /^[1-4]$/.test(d) ? { part: Number(d) } : null;
    case "mira_chip": {
      // A suggestion of the six by its place, or one of Mira's own (her next suggestions, her
      // invitation's buttons and her questions' answers) by its kind: never its words.
      if (d === "followup" || d === "intake") return { chip: d };
      const n = /^[1-9]$/.test(d) ? Number(d) : 0;
      return n >= 1 && n <= CHAT_START_CHIPS.length ? { chip: n } : null;
    }
    case "mira_message":
      // Counted bare: nothing about a typed message, which would say what the words were about.
      return detail === undefined ? {} : null;
    case "resource_tab":
      return TABS.has(d) ? { tab: d } : null;
    case "resource_click": {
      const m = /^([a-z0-9]+)-([1-9]\d?)$/.exec(d);
      const size = m && Object.hasOwn(LISTS, m[1]!) ? LISTS[m[1]!]! : 0;
      return m && Number(m[2]) <= size ? { list: m[1]!, item: Number(m[2]) } : null;
    }
    case "rated":
      return /^[1-5]$/.test(d) ? { stars: Number(d) } : null;
    case "shared":
      return SHARES.has(d) ? { via: d } : null;
    case "specialist_section_view":
    case "match_submit":
      return detail === undefined ? { ...VARIANT } : null;
    case "match_start":
    case "match_step":
      return matchProps(name, d);
    case "landing_view":
    case "opened":
      return detail === undefined ? {} : null;
    case "unlock_view":
      return UNLOCK_VIEWS.has(d) ? { notice: d } : null;
    case "buy_click":
      return BUY_PLACES.has(d) ? { place: d } : null;
    case "checkout_failed":
      return CHECKOUT_FAILURES.has(d) ? { reason: d } : null;
    case "checkout_status":
      return CHECKOUT_STATES.has(d) ? { state: d } : null;
  }
}

/**
 * The lead survey's steps: an option picked ("<question>=<option id>"), a field used ("city",
 * "email", "consent"; never its value), "city-continue", "back" and "restart".
 */
function matchProps(name: "match_start" | "match_step", d: string) {
  const pick = /^([a-z]+)=([a-z0-9-]+)$/.exec(d);
  if (pick) {
    const q = MATCH_QUESTIONS.find((x) => x.key === pick[1]);
    return q?.opts.some(([id]) => id === pick[2])
      ? { question: q.key, value: pick[2]!, ...VARIANT }
      : null;
  }
  if (name === "match_start") return null;
  if (d === "city" || d === "email" || d === "consent") return { question: d, ...VARIANT };
  if (d === "city-continue") return { question: "city", step: "continue", ...VARIANT };
  if (d === "back" || d === "restart") return { step: d, ...VARIANT };
  return null;
}
