import { BODY_CONFIDENCE_GUIDE, type GuideId } from "@features/guide-purchase/logic/journey";
import * as FIRST from "@features/guides/content/body-confidence-lists";
import * as NOVELTY from "@features/guides/content/novelty-play-lists";
import type { GuideEvent } from "@features/guides/events";

/** The lead survey's variant, as the board tags its events (`data-variant="v2-lead"`). */
const VARIANT = { variant: "v2-lead" } as const;
/** Each practice's steps: the boards' practices have 3 to 5. */
const MAX_STEPS = 5;

/** How many resources each of a guide's lists holds, for "<list>-<n>". */
const resources = (
  g: Pick<typeof FIRST, "LIBRARY" | "PAPERS" | "TOP3">
): Record<string, number> => ({
  top3: g.TOP3.length,
  books: g.LIBRARY.books.length,
  listen: g.LIBRARY.listen.length,
  watch: g.LIBRARY.watch.length,
  people: g.LIBRARY.people.length,
  research: g.PAPERS.length,
});

/** What each guide holds, so a detail names something that's on its page. */
const HOLDS: Record<
  GuideId,
  {
    practices: number;
    parts: number;
    resources: Record<string, number>;
    questions: typeof FIRST.MATCH_QUESTIONS;
    /** Mira's suggestions; 0 on a guide without her. */
    chips: number;
    /** Quick win 2's ideas per part of the routine; none on the first guide. */
    ideas: number[];
  }
> = {
  body_confidence: {
    practices: FIRST.PRACTICES.length,
    parts: FIRST.WHY_TABS.length,
    resources: resources(FIRST),
    questions: FIRST.MATCH_QUESTIONS,
    chips: FIRST.CHAT_START_CHIPS.length,
    ideas: [],
  },
  novelty_play: {
    practices: NOVELTY.PRACTICES.length,
    parts: NOVELTY.WHY_TABS.length,
    resources: resources(NOVELTY),
    questions: NOVELTY.MATCH_QUESTIONS,
    chips: 0,
    ideas: NOVELTY.QUICK_IDEAS.map((p) => p.ideas.length),
  },
};

/** "3" as 3 when it's one of 1 to `max`; 0 for anything else. */
const upTo = (d: string | undefined, max: number) =>
  d && /^[1-9]\d?$/.test(d) && Number(d) <= max ? Number(d) : 0;
const TABS = new Set(["books", "listen", "watch", "people", "research"]);
const SHARES = new Set(["whatsapp", "email", "copy", "sheet"]);
/** The paywall's notices (features/guide-purchase/ui/unlockContent.ts), or "none". */
const UNLOCK_VIEWS = new Set(["none", "cancelled", "refunded", "unpaid", "invalid", "error"]);
/**
 * The buy buttons: the landing page's offer card and its links, the paywall's card and bar, and the
 * card in the Libido Blueprint's report.
 */
export const BUY_PLACES = new Set([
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
 * reach the log. Null when the detail doesn't fit the event, and the route refuses it. The second
 * guide's rows name it (`guide`); a row without a name is the body confidence guide's, as all were
 * before 29 Dec 2026.
 */
export function guideEventProps(
  name: GuideEvent,
  detail?: string,
  guide: GuideId = BODY_CONFIDENCE_GUIDE
): Record<string, string | number> | null {
  const props = eventProps(name, detail, HOLDS[guide]);
  return props && guide !== BODY_CONFIDENCE_GUIDE ? { ...props, guide } : props;
}

function eventProps(
  name: GuideEvent,
  detail: string | undefined,
  holds: (typeof HOLDS)[GuideId]
): Record<string, string | number> | null {
  const d = detail ?? "";
  const [first, second, more] = d.split("-");
  const practice = upTo(first, holds.practices);
  switch (name) {
    case "practice_opened":
    case "practice_research_opened":
      return practice && second === undefined ? { practice } : null;
    case "practice_step_ticked": {
      const step = upTo(second, MAX_STEPS);
      return practice && step && more === undefined ? { practice, step } : null;
    }
    case "practice_rated":
      return practice && (second === "up" || second === "down") && more === undefined
        ? { practice, rating: second === "up" ? 1 : -1 }
        : null;
    case "theory_part_opened": {
      const part = upTo(d, holds.parts);
      return part ? { part } : null;
    }
    case "quick_win": {
      const part = upTo(first, holds.ideas.length);
      const idea = part ? upTo(second, holds.ideas[part - 1]!) : 0;
      return idea && more === undefined ? { part, idea } : null;
    }
    case "mira_chip": {
      // A suggestion of the six by its place, or one of Mira's own (her next suggestions, her
      // invitation's buttons and her questions' answers) by its kind: never its words.
      if (holds.chips && (d === "followup" || d === "intake")) return { chip: d };
      const chip = upTo(d, holds.chips);
      return chip ? { chip } : null;
    }
    case "mira_message":
      // Counted bare: nothing about a typed message, which would say what the words were about.
      return holds.chips && detail === undefined ? {} : null;
    case "resource_tab":
      return TABS.has(d) ? { tab: d } : null;
    case "resource_click": {
      const m = /^([a-z0-9]+)-([1-9]\d?)$/.exec(d);
      const size = m && Object.hasOwn(holds.resources, m[1]!) ? holds.resources[m[1]!]! : 0;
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
      return matchProps(name, d, holds.questions);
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
function matchProps(
  name: "match_start" | "match_step",
  d: string,
  questions: typeof FIRST.MATCH_QUESTIONS
) {
  const pick = /^([a-z]+)=([a-z0-9-]+)$/.exec(d);
  if (pick) {
    const q = questions.find((x) => x.key === pick[1]);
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
