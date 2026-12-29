"use client";

import { useEffect, useRef } from "react";
import { miraApi } from "@features/mira/ui/api";
import { GUIDES, NOVELTY_PLAY_GUIDE, type GuideId } from "@features/guide-purchase/logic/journey";
import type { GuideEvent } from "@features/guides/events";

/**
 * Counts one of the guide's moments (features/guides/events.ts) through Mira's event route, as
 * the coaches' `track` does. The detail is an id or a number, never words. Fire and forget:
 * miraApi never throws, and a lost count never stops the page. The second guide's pages all sit
 * under its landing page's address, which says whose event it is; a page elsewhere that sells a
 * guide names it.
 */
export function trackGuide(name: GuideEvent, detail?: string | number, guide?: GuideId): void {
  const second = guide
    ? guide === NOVELTY_PLAY_GUIDE
    : window.location.pathname.startsWith(GUIDES[NOVELTY_PLAY_GUIDE].landingPath);
  void miraApi("/api/mira/event", {
    body: {
      type: "guide",
      name,
      ...(detail === undefined ? {} : { detail: String(detail) }),
      ...(second ? { guide: NOVELTY_PLAY_GUIDE } : {}),
    },
  });
}

/**
 * Counts `name` once a picked card (a theory part, a practice) has stayed in view for `ms`: not
 * the cards a swipe passes on its way, and not the one the page opens on.
 */
export function useSettledEvent(
  name: GuideEvent,
  value: number,
  detail: string | number,
  ms = 400
) {
  const counted = useRef(value);
  useEffect(() => {
    if (value === counted.current) return;
    const t = window.setTimeout(() => {
      counted.current = value;
      trackGuide(name, detail);
    }, ms);
    return () => window.clearTimeout(t);
  }, [name, value, detail, ms]);
}
