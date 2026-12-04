"use client";

import posthog from "posthog-js";
import { useCallback, useEffect, useRef, useState } from "react";
import { getGaMeasurementContext } from "@features/analytics/client";
import { GUIDE_CHECKOUT_API, type GuideCheckoutResponse } from "@features/guide-purchase/logic/api";
import { GUIDE_PATH, type GuideId } from "@features/guide-purchase/logic/journey";
import { getCsrfToken } from "@shared/http/csrf-client";
import { getStoredUtm } from "@shared/url/utm";
import { UNLOCK_COPY } from "./unlockContent";

/** The paywall's two buttons: the price card's and the sticky bar's. */
export type GuideCheckoutPlace = "card" | "sticky";

export interface GuideCheckoutState {
  status: "idle" | "redirecting" | "error";
  message: string | null;
  /** Which button the last attempt came from, so its failure shows beside it. */
  place: GuideCheckoutPlace | null;
}

const IDLE: GuideCheckoutState = { status: "idle", message: null, place: null };

/**
 * The visitor's anonymous PostHog id, so the server's purchase event joins this visit to the
 * buyer (as pay to start sends it). Only while anonymous: an identified browser's id is an
 * email, which has no place in Stripe's metadata.
 */
function anonymousPosthogId(): string | null {
  try {
    if (posthog.get_property("$user_state") !== "anonymous") return null;
    const id = posthog.get_distinct_id();
    return typeof id === "string" && id.length > 0 && id.length <= 200 ? id : null;
  } catch {
    return null;
  }
}

/** A 4xx body is terse and a 5xx one internal, so the reader gets words they can use. */
function messageForStatus(status: number): string {
  if (status === 429) return UNLOCK_COPY.checkout.tooMany;
  if (status === 403) return UNLOCK_COPY.checkout.expired;
  return UNLOCK_COPY.checkout.failed;
}

/**
 * Both buttons share one checkout: one POST to /api/stripe/guide, however often they are
 * pressed, then wherever its answer says.
 *
 *   redirect       → Stripe Checkout (or the status page while a payment settles)
 *   paid           → this browser already owns the guide: open it
 *   price_changed  → the price changed under the page: reload, never charge one not shown
 *   unavailable    → checkout is paused: say so beside the button
 *   404            → the guide stopped selling: it is free, so open it
 *
 * Back from Stripe can restore the page from the back-forward cache with a button still
 * waiting; `pageshow` puts both back.
 */
export function useGuideCheckout({ guide, priceCents }: { guide: GuideId; priceCents: number }) {
  const [state, setState] = useState<GuideCheckoutState>(IDLE);
  // The guard a second click reads before React has drawn the first.
  const inFlight = useRef(false);

  useEffect(() => {
    const onPageShow = (event: PageTransitionEvent) => {
      if (!event.persisted) return;
      inFlight.current = false;
      setState(IDLE);
    };
    window.addEventListener("pageshow", onPageShow);
    return () => window.removeEventListener("pageshow", onPageShow);
  }, []);

  const start = useCallback(
    async (place: GuideCheckoutPlace) => {
      if (inFlight.current) return;
      inFlight.current = true;
      setState({ status: "redirecting", message: null, place });
      const fail = (message: string) => {
        inFlight.current = false;
        setState({ status: "error", message, place });
      };

      try {
        const ga = getGaMeasurementContext();
        const response = await fetch(GUIDE_CHECKOUT_API, {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-csrf-token": getCsrfToken() },
          body: JSON.stringify({
            guide,
            displayedPriceCents: priceCents,
            gaClientId: ga.clientId,
            gaSessionId: ga.sessionId,
            gaConsent: ga.consent,
            posthogDistinctId: anonymousPosthogId(),
            utmTracker: getStoredUtm(),
          }),
        });
        const body = (await response.json().catch(() => null)) as unknown;
        const answer =
          body && typeof body === "object" && "state" in body
            ? (body as GuideCheckoutResponse)
            : null;

        if (answer?.state === "price_changed") {
          window.location.reload();
          return;
        }
        if (answer?.state === "unavailable") return fail(answer.message);
        if (response.status === 404) {
          window.location.assign(GUIDE_PATH);
          return;
        }
        if (!response.ok || !answer) return fail(messageForStatus(response.status));

        if (answer.state === "paid") {
          window.location.assign(GUIDE_PATH);
          return;
        }
        // Stripe's page; our own status page (a payment still settling) is no checkout begun.
        if (new URL(answer.url, window.location.href).origin !== window.location.origin) {
          posthog.capture("checkout_started", {
            currency: "EUR",
            plan: "guide",
            guide,
            price_cents: priceCents,
          });
        }
        window.location.assign(answer.url);
      } catch {
        fail(UNLOCK_COPY.checkout.unreachable);
      }
    },
    [guide, priceCents]
  );

  return { start, state };
}
