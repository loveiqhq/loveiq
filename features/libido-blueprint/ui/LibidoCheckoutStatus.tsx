"use client";

/**
 * The page Stripe sends a Libido Blueprint reader back to (/libido-blueprint/checkout): with
 * ?session_id= after paying, ?cancelled=1 after leaving. The guide's return page
 * (features/guide-purchase/ui/GuideCheckoutStatus.tsx) for the report:
 *
 *   verifying → asks the status route, which settles the session with Stripe itself
 *   received  → paid with a method still settling: asks again every 2 s, 15 times
 *   complete  → the purchase is reported once (GA4, Ads) and the report opens, told it was paid
 *
 * The way back to the report is what this tab kept before it left for Stripe (LIBIDO_RETURN_KEY):
 * the server never had the report's token to give, so a session id, leaked or not, opens nothing.
 * A tab without it (a wallet that finished in another browser) is told that the report's own link
 * opens the full report. The session id leaves the address bar once read and is kept for this tab,
 * so a reload still works.
 */
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";

import { gtagQueueSettled, track, trackReportPurchase } from "@features/analytics/client";
import { CHECKOUT_SESSION_ID_REGEX } from "@features/pay-to-start/logic/journey";
import { agreeToRecording } from "@shared/consent/browser";

import {
  LIBIDO_JOURNEY,
  LIBIDO_RETURN_KEY,
  LIBIDO_STATUS_API,
  keptReport,
  reportUrl,
  type LibidoStatusResponse,
} from "../logic/payment";
import { PageColour } from "./LibidoParts";

export const STATUS_COPY = {
  title: "Your payment",
  verifying: "Checking your payment…",
  received: "Payment received. Your full report opens as soon as it’s confirmed…",
  completeLead: "Payment complete.",
  completeRest: " Your full report is open. Taking you there now…",
  completeElsewhere: " Your report’s link now opens the full report.",
  open: "Read my full report",
  back: "Back to my report",
  cancelled: "Checkout was cancelled, so nothing was charged.",
  missing: "We couldn’t find your checkout. If you paid, your report’s link opens the full report.",
  failed: "The payment didn’t go through, so nothing was charged.",
  refunded: "This payment was refunded, so it doesn’t open the full report.",
  slow: "Your payment is still being confirmed. This can take a few minutes. Once it’s done, your report’s link opens the full report.",
  error: "We couldn’t check your payment. Please reload this page in a moment.",
} as const;

const SESSION_KEY = "libido-checkout-session";
const POLL_DELAY_MS = 2_000;
const MAX_POLLS = 15;
const MAX_ERRORS = 3;
const REDIRECT_DELAY_MS = 1_200;
/** The longest the page waits, after that, for Google's tag to take the purchase. */
const GTAG_WAIT_MS = 3_000;
const CANCELLED = "cancelled";

type View =
  | { kind: "verifying" }
  | { kind: "received" }
  | { kind: "complete" }
  /** `retry`: the way back to the report, where nothing was bought. */
  | { kind: "message"; text: string; retry: boolean };

const message = (text: string, retry = true): View => ({ kind: "message", text, retry });

function readStored(key: string): string | null {
  try {
    return window.sessionStorage.getItem(key);
  } catch {
    return null;
  }
}

/** What the page arrived with: a session id, "cancelled", or "" for neither. */
const readArrival = (): string => {
  const query = new URLSearchParams(window.location.search);
  if (query.get("cancelled") === "1") return CANCELLED;
  const candidate = query.get("session_id") ?? readStored(SESSION_KEY);
  return candidate && CHECKOUT_SESSION_ID_REGEX.test(candidate) ? candidate : "";
};
const readKept = () => readStored(LIBIDO_RETURN_KEY);
/** On the server nothing is known yet: the page says it is checking. */
const unknownOnServer = (): undefined => undefined;
const subscribeToNothing = () => () => {};

/** Where the tab's report is, as a link: built from checked parts only, else null. */
const linkTo = (kept: string | null | undefined, paid: boolean): string | null => {
  const report = keptReport(kept);
  return report ? reportUrl(report.path, report.hash, paid) : null;
};

/**
 * The reader's report, loaded in this page's place (Back does not return to a status already read).
 * Only a report's own path and a story's hash, checked here: anything else stays on this page.
 */
const openReport = (kept: string | null | undefined, paid: boolean): void => {
  const report = keptReport(kept);
  // nosemgrep: keptReport() returns only an allowlisted report path and story hash (logic/payment.ts)
  if (report) window.location.replace(reportUrl(report.path, report.hash, paid));
};

export function LibidoCheckoutStatus() {
  const arrival = useSyncExternalStore<string | undefined>(
    subscribeToNothing,
    readArrival,
    unknownOnServer
  );
  const kept = useSyncExternalStore<string | null | undefined>(
    subscribeToNothing,
    readKept,
    unknownOnServer
  );
  const [view, setView] = useState<View>({ kind: "verifying" });
  const reported = useRef<string | null>(null);
  const backTo = linkTo(kept, false);
  const paidTo = linkTo(kept, true);

  // As in the report this comes from (ReportStories): only for whoever comes back from a checkout.
  useLayoutEffect(() => {
    if (arrival) agreeToRecording();
  }, [arrival]);

  // Back from a cancelled checkout: to the report, at the story the reader left.
  useEffect(() => {
    if (arrival !== CANCELLED || kept === undefined) return;
    track("libido_checkout_returned", { via: "cancel", has_report: !!keptReport(kept) });
    openReport(kept, false);
  }, [arrival, kept]);

  useEffect(() => {
    if (!arrival || arrival === CANCELLED || kept === undefined) return;
    const sessionId = arrival;
    try {
      window.sessionStorage.setItem(SESSION_KEY, sessionId);
    } catch {
      // Private mode: a reload then reads the address bar only.
    }
    const url = new URL(window.location.href);
    if (url.searchParams.has("session_id")) {
      url.searchParams.delete("session_id");
      window.history.replaceState(window.history.state, "", `${url.pathname}${url.search}`);
    }
    track("libido_checkout_returned", { via: "success", has_report: !!keptReport(kept) });

    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let polls = 0;
    let errors = 0;
    const again = () => {
      timer = setTimeout(() => void ask(), POLL_DELAY_MS);
    };
    const end = (reason: string, next: View) => {
      track("libido_checkout_failed", { place: "status", reason });
      setView(next);
    };

    async function ask() {
      let body: LibidoStatusResponse | null = null;
      let ok = false;
      try {
        const response = await fetch(
          `${LIBIDO_STATUS_API}?session_id=${encodeURIComponent(sessionId)}`,
          { cache: "no-store" }
        );
        ok = response.ok;
        body = (await response.json().catch(() => null)) as LibidoStatusResponse | null;
      } catch {
        ok = false;
      }
      if (cancelled) return;

      if (!ok || !body || !("state" in body)) {
        errors += 1;
        if (errors < MAX_ERRORS) return again();
        return end("error", message(STATUS_COPY.error, false));
      }

      switch (body.state) {
        case "paid":
          if (reported.current !== body.purchase.transaction_id) {
            reported.current = body.purchase.transaction_id;
            track("libido_checkout_confirmed", {
              transaction_id: body.purchase.transaction_id,
              value: body.purchase.value,
              currency: body.purchase.currency,
            });
            trackReportPurchase({ ...body.purchase, journey: LIBIDO_JOURNEY });
          }
          setView({ kind: "complete" });
          if (!keptReport(kept)) return;
          timer = setTimeout(() => {
            // gtag.js loads late on a page Stripe just returned to, and until then the purchase
            // waits in this page's memory: leaving earlier loses the Ads sale.
            void gtagQueueSettled(GTAG_WAIT_MS).then(() => {
              if (!cancelled) openReport(kept, true);
            });
          }, REDIRECT_DELAY_MS);
          return;
        case "processing":
        case "open":
          polls += 1;
          if (body.state === "processing") setView({ kind: "received" });
          if (polls < MAX_POLLS) return again();
          return body.state === "processing"
            ? end("slow", message(STATUS_COPY.slow, false))
            : end("open", message(STATUS_COPY.failed));
        case "expired":
        case "failed":
          return end(body.state, message(STATUS_COPY.failed));
        case "refunded":
          return end("refunded", message(STATUS_COPY.refunded));
        case "unavailable":
          return end("unavailable", message(body.message));
        default:
          return end("unknown", message(STATUS_COPY.missing));
      }
    }

    void ask();
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [arrival, kept]);

  const shown: View =
    arrival === ""
      ? message(STATUS_COPY.missing)
      : arrival === CANCELLED
        ? kept !== undefined && !backTo
          ? message(STATUS_COPY.cancelled, false)
          : { kind: "verifying" }
        : view;

  return (
    <main
      id="main-content"
      className="flex min-h-dvh items-center justify-center bg-[#f6f3fb] px-5 py-10 font-sans text-[#3f3a4d]"
    >
      <PageColour colour="#f6f3fb" />
      <div className="w-full max-w-[430px] rounded-[28px] bg-white px-6 py-8 shadow-[0_24px_60px_rgba(22,16,33,0.12)]">
        <h1 className="font-serif text-[28px] font-semibold leading-[1.15] text-[#161021]">
          {STATUS_COPY.title}
        </h1>
        <p role="status" className="mt-3 text-[16px] leading-[25px]" data-status-copy="">
          {shown.kind === "verifying" ? (
            STATUS_COPY.verifying
          ) : shown.kind === "received" ? (
            STATUS_COPY.received
          ) : shown.kind === "complete" ? (
            <>
              <strong className="font-bold text-[#1f5c43]">{STATUS_COPY.completeLead}</strong>
              {paidTo ? STATUS_COPY.completeRest : STATUS_COPY.completeElsewhere}
            </>
          ) : (
            shown.text
          )}
        </p>
        {shown.kind === "complete" && paidTo ? (
          <a
            href={paidTo}
            className="mt-6 flex min-h-[48px] items-center justify-center rounded-full bg-[#161021] px-6 text-[15px] font-semibold text-white focus-visible-ring"
          >
            {STATUS_COPY.open}
          </a>
        ) : shown.kind === "message" && shown.retry && backTo ? (
          <a
            href={backTo}
            className="mt-6 flex min-h-[48px] items-center justify-center rounded-full border border-[#e2dde9] px-6 text-[15px] font-semibold text-[#161021] focus-visible-ring"
          >
            {STATUS_COPY.back}
          </a>
        ) : null}
      </div>
    </main>
  );
}
