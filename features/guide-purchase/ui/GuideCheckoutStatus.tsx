"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { gtagQueueSettled, trackReportPurchase } from "@features/analytics/client";
import { trackGuide } from "@features/guides/ui/track";
import { GUIDE_STATUS_API, type GuideStatusResponse } from "@features/guide-purchase/logic/api";
import {
  GUIDES,
  GUIDE_JOURNEY,
  GUIDE_SESSION_ID_REGEX,
  type GuideId,
} from "@features/guide-purchase/logic/journey";
import { STATUS_COPY } from "./unlockContent";
import "./guide-unlock.css";

/**
 * The page Stripe sends a guide buyer back to (success_url, the guide's `checkoutPath`):
 * pay to start's return page (PayToStartStatusPage), its look and classes, for the guide.
 *
 *   verifying → asks the status route, which settles the session with Stripe itself
 *   received  → paid with a method still settling: asks again every 2 s, 15 times
 *   complete  → the purchase is reported once (GA4, Ads) and the guide opens
 *
 * The status route sets this browser's purchase cookie on a paid answer, so the guide that opens
 * is the whole guide. The session id leaves the address bar once read (it is kept for this tab,
 * so a reload still works).
 */

const SESSION_KEY = "guide-checkout-session";
const POLL_DELAY_MS = 2_000;
const MAX_POLLS = 15;
const MAX_ERRORS = 3;
const REDIRECT_DELAY_MS = 1_200;
/** The longest the page waits, after that, for Google's tag to take the purchase. */
const GTAG_WAIT_MS = 3_000;

type View =
  | { kind: "verifying" }
  | { kind: "received" }
  | { kind: "complete" }
  /** `retry`: the way back to the paywall, where nothing was bought. */
  | { kind: "message"; text: string; retry: boolean };

function readStoredSession(): string | null {
  try {
    return window.sessionStorage.getItem(SESSION_KEY);
  } catch {
    return null;
  }
}

function storeSession(sessionId: string) {
  try {
    window.sessionStorage.setItem(SESSION_KEY, sessionId);
  } catch {
    // Private mode: a reload then reads the address bar only.
  }
}

// The session as the page loaded: the address bar's, else the one this tab kept.
let arrival: { sessionId: string | null } | undefined;
const readArrivalSession = (): string | null => {
  if (!arrival) {
    const fromUrl = new URLSearchParams(window.location.search).get("session_id");
    const candidate = fromUrl ?? readStoredSession();
    arrival = {
      sessionId: candidate && GUIDE_SESSION_ID_REGEX.test(candidate) ? candidate : null,
    };
  }
  return arrival.sessionId;
};
/** On the server the session is not known yet: the page says it is verifying. */
const noSessionOnServer = (): string | null | undefined => undefined;
const subscribeToNothing = () => () => {};

/** For tests: forget the address this page loaded at. */
export const __resetArrivalSessionForTests = () => {
  arrival = undefined;
};

/** A full page load in this page's place (Back does not return to a status already read). */
const replacePage = (path: string) =>
  window.location.replace(new URL(path, window.location.origin).href);

const message = (text: string, retry = true): View => ({ kind: "message", text, retry });

export function GuideCheckoutStatus({ guide }: { guide: GuideId }) {
  const sessionId = useSyncExternalStore<string | null | undefined>(
    subscribeToNothing,
    readArrivalSession,
    noSessionOnServer
  );
  const [view, setView] = useState<View>({ kind: "verifying" });
  const reportedPurchase = useRef<string | null>(null);

  useEffect(() => {
    if (!sessionId) return;
    storeSession(sessionId);
    const url = new URL(window.location.href);
    if (url.searchParams.has("session_id")) {
      url.searchParams.delete("session_id");
      window.history.replaceState(window.history.state, "", `${url.pathname}${url.search}`);
    }

    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let polls = 0;
    let errors = 0;

    const again = () => {
      timer = setTimeout(() => void ask(), POLL_DELAY_MS);
    };

    async function ask() {
      let body: GuideStatusResponse | null = null;
      let ok = false;
      try {
        const response = await fetch(
          `${GUIDE_STATUS_API}?session_id=${encodeURIComponent(sessionId!)}`,
          { cache: "no-store" }
        );
        ok = response.ok;
        body = (await response.json().catch(() => null)) as GuideStatusResponse | null;
      } catch {
        ok = false;
      }
      if (cancelled) return;

      if (!ok || !body || !("state" in body)) {
        errors += 1;
        if (errors < MAX_ERRORS) return again();
        trackGuide("checkout_status", "error");
        return setView(message(STATUS_COPY.error, false));
      }

      switch (body.state) {
        case "paid":
          if (reportedPurchase.current !== body.purchase.transaction_id) {
            reportedPurchase.current = body.purchase.transaction_id;
            trackGuide("checkout_status", "paid");
            if (body.measured !== false)
              trackReportPurchase({ ...body.purchase, journey: GUIDE_JOURNEY });
          }
          setView({ kind: "complete" });
          timer = setTimeout(() => {
            // gtag.js loads late on a page Stripe just returned to, and until then the purchase
            // waits in this page's memory: leaving earlier loses the Ads sale.
            void gtagQueueSettled(GTAG_WAIT_MS).then(() => {
              if (!cancelled) replacePage(GUIDES[guide].path);
            });
          }, REDIRECT_DELAY_MS);
          return;
        case "processing":
        case "open":
          polls += 1;
          if (body.state === "processing") setView({ kind: "received" });
          if (polls < MAX_POLLS) return again();
          trackGuide("checkout_status", body.state === "processing" ? "slow" : "failed");
          return setView(
            body.state === "processing"
              ? message(STATUS_COPY.slow, false)
              : message(STATUS_COPY.failed)
          );
        case "expired":
        case "failed":
          trackGuide("checkout_status", body.state);
          return setView(message(STATUS_COPY.failed));
        case "refunded":
          trackGuide("checkout_status", "refunded");
          return setView(message(STATUS_COPY.refunded));
        case "unavailable":
          trackGuide("checkout_status", "unavailable");
          return setView(message(body.message));
        default:
          trackGuide("checkout_status", "unknown");
          return setView(message(STATUS_COPY.unknown));
      }
    }

    void ask();
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [guide, sessionId]);

  const shown: View = sessionId === null ? message(STATUS_COPY.missing) : view;

  return (
    <main id="main-content" className="checkout-page checkout-page--return gup">
      <div className="checkout-page__shell">
        <a href={GUIDES[guide].path} className="checkout-page__back">
          <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden>
            <path d="M9.75 3.25 5 8l4.75 4.75" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
          {STATUS_COPY.back}
        </a>

        <div className="checkout-return">
          <h1 className="checkout-return__title">{STATUS_COPY.title}</h1>

          <p className="checkout-return__copy" role="status">
            {shown.kind === "verifying" ? (
              STATUS_COPY.verifying
            ) : shown.kind === "received" ? (
              STATUS_COPY.received
            ) : shown.kind === "complete" ? (
              <>
                <strong className="checkout-return__done">{STATUS_COPY.completeLead}</strong>
                {STATUS_COPY.completeRest}
              </>
            ) : (
              shown.text
            )}
          </p>

          {shown.kind === "complete" ? (
            <div className="checkout-return__actions">
              <a href={GUIDES[guide].path} className="checkout-submit checkout-submit--secondary">
                {STATUS_COPY.open}
              </a>
            </div>
          ) : shown.kind === "message" && shown.retry ? (
            <div className="checkout-return__actions">
              <a
                href={GUIDES[guide].unlockPath}
                className="checkout-submit checkout-submit--secondary"
              >
                {STATUS_COPY.tryAgain}
              </a>
            </div>
          ) : null}
        </div>
      </div>
    </main>
  );
}
