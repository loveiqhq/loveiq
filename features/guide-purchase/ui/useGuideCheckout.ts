"use client";

import posthog from "posthog-js";
import { useCallback, useEffect, useRef, useState } from "react";
import { getGaMeasurementContext, track } from "@features/analytics/client";
import { GUIDE_CHECKOUT_API, type GuideCheckoutResponse } from "@features/guide-purchase/logic/api";
import { GUIDES, type GuideId } from "@features/guide-purchase/logic/journey";
import { trackGuide } from "@features/guides/ui/track";
import { onCompanySite } from "@shared/env/company-site";
import { getCsrfToken } from "@shared/http/csrf-client";
import { siteUrl } from "@shared/seo/site-url";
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

/** A checkout call that hasn't answered in this long frees the buttons and says so. */
const CHECKOUT_TIMEOUT_MS = 15_000;

/** Why a checkout didn't open, as the guide's checkout_failed event counts it. */
type CheckoutFailure =
  "unavailable" | "rate_limited" | "expired" | "failed" | "unreachable" | "timeout";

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

function reasonForStatus(status: number): CheckoutFailure {
  if (status === 429) return "rate_limited";
  if (status === 403) return "expired";
  return "failed";
}

/**
 * Both buttons share one checkout: one POST to /api/stripe/guide, however often they are
 * pressed, then wherever its answer says.
 *
 *   redirect       → Stripe Checkout (or the status page while a payment settles)
 *   paid           → this browser already owns the guide: open it (from the company's site by way of
 *                    the route, as the purchase cookie is that host's)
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
    // `source` names the button in the guide's events: the paywall's by default, the landing
    // page's ("landing-card", "landing-link") and the Libido Blueprint report's ("libido-report")
    // from their own.
    async (place: GuideCheckoutPlace, source: string = `unlock-${place}`) => {
      if (inFlight.current) return;
      inFlight.current = true;
      setState({ status: "redirecting", message: null, place });
      trackGuide("buy_click", source, guide);
      const euros = priceCents / 100;
      // By its full address: the report also sells the guides on the company's site.
      const guideUrl = siteUrl + GUIDES[guide].path;
      // `track`'s third argument is PostHog's alone. Which guide the report offers follows from
      // what it found, so a press there names it to PostHog only.
      const trackChoice = (
        event: string,
        params: Record<string, unknown>,
        choice: Record<string, unknown>
      ) =>
        source === "libido-report"
          ? track(event, params, choice)
          : track(event, { ...params, ...choice });
      trackChoice(
        "begin_checkout",
        { plan: "guide", place: source, price: euros, currency: "EUR", value: euros },
        { guide, items: [{ item_id: guide, item_name: guide, price: euros, quantity: 1 }] }
      );
      const fail = (message: string, reason: CheckoutFailure) => {
        inFlight.current = false;
        setState({ status: "error", message, place });
        trackGuide("checkout_failed", reason, guide);
        trackChoice("guide_checkout_failed", { place: source, reason }, { guide });
      };
      // No answer in time frees the buttons, which would otherwise wait for the browser's own
      // timeout, minutes away, with no word to the reader.
      const controller = new AbortController();
      const timer = window.setTimeout(() => controller.abort(), CHECKOUT_TIMEOUT_MS);

      try {
        const ga = getGaMeasurementContext();
        const response = await fetch(GUIDE_CHECKOUT_API, {
          method: "POST",
          signal: controller.signal,
          headers: { "Content-Type": "application/json", "x-csrf-token": getCsrfToken() },
          body: JSON.stringify({
            guide,
            displayedPriceCents: priceCents,
            place: source,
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
        if (answer?.state === "unavailable") return fail(answer.message, "unavailable");
        if (response.status === 404) {
          window.location.assign(guideUrl);
          return;
        }
        if (!response.ok || !answer) {
          return fail(messageForStatus(response.status), reasonForStatus(response.status));
        }

        if (answer.state === "paid") {
          window.location.assign(
            onCompanySite(location.hostname) ? `${GUIDE_CHECKOUT_API}?guide=${guide}` : guideUrl
          );
          return;
        }
        // Stripe's page; our own status page (a payment still settling) is no checkout begun.
        if (new URL(answer.url).pathname !== GUIDES[guide].checkoutPath) {
          posthog.capture("checkout_started", {
            currency: "EUR",
            plan: "guide",
            guide,
            price_cents: priceCents,
          });
        }
        window.location.assign(answer.url);
      } catch {
        fail(
          UNLOCK_COPY.checkout.unreachable,
          controller.signal.aborted ? "timeout" : "unreachable"
        );
      } finally {
        window.clearTimeout(timer);
      }
    },
    [guide, priceCents]
  );

  return { start, state };
}
