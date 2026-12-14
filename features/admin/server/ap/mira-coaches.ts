/**
 * AP › Mira, "Coaches & picks" (22 Nov 2026, features/mira/content/coaches.ts): who people want
 * to talk to next (Notify me per coming-soon coach, the demand signal), the coaches page and
 * "Find my challenge" with its outcomes, Home's picks and their clicks, and searches that found
 * nothing. Read from mira.ts's prepared events, so the team is left out exactly as everywhere on
 * the page. Every detail is an id or a number (the events never carry words).
 */
import { COACH_EVENTS, COACHES, coachIdFor } from "@features/mira/content/coaches";

/**
 * The events this card reads, which mira.ts asks mira_ap_events for (EVENT_NAMES). Not the guide's
 * "Ask Mira about this" (guide_ask): the guide rebuilt on 2 Dec 2026 has no such link, and
 * production never logged one.
 */
export const COACH_KPI_EVENTS = ["notify_me", ...COACH_EVENTS.filter((e) => e !== "guide_ask")];

/** One counted event (mira.ts `Counted`): `who` is the account, or `anon:` and the browser id. */
interface Ev {
  name: string;
  at: number;
  detail: string | null;
  who: string | null;
}

export interface CoachesKpi {
  roster: { views: number; people: number };
  /** Per coming-soon coach: people who asked in the range, and since the beta began (to its end). */
  notify: Array<{ id: string; name: string; challenge: string; inRange: number; allTime: number }>;
  /** People who opened the finder and who reached a result; per outcome, people in the range. */
  finder: {
    started: number;
    done: number;
    outcomes: Array<{ id: string; label: string; people: number }>;
  };
  /** Home views that showed picks (from chats or the starter), and clicks on them. */
  picks: {
    views: number;
    personal: number;
    clicks: number;
    practiceClicks: number;
    coachClicks: number;
  };
  emptySearches: { home: number; roster: number };
}

const people = (list: Ev[]) => new Set(list.flatMap((e) => (e.who ? [e.who] : []))).size;

export function coachesKpi(events: Ev[], w: { since: number; until: number }): CoachesKpi {
  const inRange = events.filter((e) => e.at >= w.since && e.at < w.until);
  const named = (name: string, list = inRange) => list.filter((e) => e.name === name);
  const toEnd = events.filter((e) => e.at < w.until);

  const asked = (list: Ev[], id: string) =>
    people(named("notify_me", list).filter((e) => coachIdFor(e.detail ?? "") === id));
  const notify = COACHES.filter((c) => !c.live)
    .map((c) => ({
      id: c.id,
      name: c.name,
      challenge: c.challenge,
      inRange: asked(inRange, c.id),
      allTime: asked(toEnd, c.id),
    }))
    .sort((a, b) => b.allTime - a.allTime || b.inRange - a.inRange);

  const done = named("finder_done");
  const outcomes = [
    ...COACHES.map((c) => ({ id: c.id as string, label: `${c.name}, ${c.challenge}` })),
    { id: "none", label: "No coach yet" },
  ].map((o) => ({ ...o, people: people(done.filter((e) => e.detail === o.id)) }));

  const shown = named("picks_shown");
  const clicks = named("pick_clicked");
  const empty = named("search_empty");

  return {
    roster: { views: named("coaches_viewed").length, people: people(named("coaches_viewed")) },
    notify,
    finder: { started: people(named("finder_started")), done: people(done), outcomes },
    picks: {
      views: shown.length,
      personal: shown.filter((e) => e.detail === "chats").length,
      clicks: clicks.length,
      practiceClicks: clicks.filter((e) => e.detail?.startsWith("practice-")).length,
      coachClicks: clicks.filter((e) => e.detail?.startsWith("coach-")).length,
    },
    emptySearches: {
      home: empty.filter((e) => e.detail === "home").length,
      roster: empty.filter((e) => e.detail === "roster").length,
    },
  };
}
