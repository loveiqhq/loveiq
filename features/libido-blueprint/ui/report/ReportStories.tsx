"use client";

/**
 * The Libido Blueprint report as stories (the Master File's Mia boards, 393 × 844): a bar of one
 * segment per story at the top, "Your results · k of n", the story, and a footer naming the next
 * chapter. A tap on the left third goes back, anywhere else forward (not on a link or a button), and
 * so do the arrow keys. The paywall (story 6) has no top or bottom bar since 18 Dec 2026. Locked
 * stories show their name and the way to the paywall; their texts never reach the browser.
 *
 * The paywall's button opens the price sheet (PriceSheet.tsx), which this owns. Paid, the same button
 * goes on to the next chapter, and a reader back from paying (?paid=1, from the page Stripe returns
 * to) lands past the paywall with a line saying the payment went through.
 */
import { useCallback, useEffect, useRef, useState, type FC, type MouseEvent } from "react";

import { track } from "@features/analytics/client";

import { LIBIDO_PAID_PARAM } from "../../logic/payment";
import { LibidoPriceSheet } from "./PriceSheet";
import { ReportScreenView } from "./screens";
import type { LibidoReportPayload, ScreenKey, ScreenProps } from "./types";

const INTERACTIVE =
  "a, button, input, select, textarea, label, summary, [role='button'], [role='switch'], [data-no-tap]";

export const PAID_NOTE = "Payment complete. Your full report is open.";

const LibidoReportStories: FC<{ payload: LibidoReportPayload }> = ({ payload }) => {
  const screens = payload.screens;
  const n = screens.length;
  const paywall = screens.findIndex((sc) => sc.key === "unlock");
  const [i, setI] = useState(0);
  const [sheetOpen, setSheetOpen] = useState(false);
  /** The story a reader back from paying landed on: it says the payment went through. */
  const [paidStory, setPaidStory] = useState<number | null>(null);
  /** What the reader has on: a story is drawn anew each time they come back to it. */
  const [requests, setRequests] = useState(payload.requests);
  const onRequest = useCallback<NonNullable<ScreenProps["onRequest"]>>(
    (kind, on, remindOn) =>
      setRequests((all) => [
        ...all.filter((r) => r.kind !== kind),
        ...(on
          ? [{ kind, remind_on: remindOn ?? null, updated_at: new Date().toISOString() }]
          : []),
      ]),
    []
  );
  const scroller = useRef<HTMLDivElement>(null);

  // A link may open a given story: #k. Back from paying, the report opens past the paywall (or on
  // the locked story the reader paid from), and ?paid=1 leaves the address.
  useEffect(() => {
    const k = Number(window.location.hash.slice(1));
    let start = Number.isInteger(k) && k >= 1 && k <= n ? k - 1 : null;
    const url = new URL(window.location.href);
    if (url.searchParams.has(LIBIDO_PAID_PARAM)) {
      url.searchParams.delete(LIBIDO_PAID_PARAM);
      window.history.replaceState(null, "", `${url.pathname}${url.search}${url.hash}`);
      if (payload.unlocked) {
        if (paywall >= 0 && (start ?? 0) <= paywall) start = Math.min(paywall + 1, n - 1);
        setPaidStory(start ?? 0);
        track("libido_report_paid_return", { index: (start ?? 0) + 1, of: n });
      }
    }
    if (start !== null) setI(start);
  }, [n, paywall, payload.unlocked]);

  useEffect(() => {
    const sc = screens[i]!;
    window.history.replaceState(null, "", `#${i + 1}`);
    if (scroller.current) scroller.current.scrollTop = 0;
    track("libido_report_screen", { screen: sc.key, index: i + 1, of: n, locked: sc.locked });
  }, [i, n, screens]);

  const goTo = useCallback((k: number) => setI(Math.max(0, Math.min(n - 1, k))), [n]);
  const go = useCallback(
    (key: ScreenKey) => {
      const k = screens.findIndex((sc) => sc.key === key);
      if (k >= 0) goTo(k);
    },
    [goTo, screens]
  );

  // The arrows step the stories, never while the price sheet is up over them.
  useEffect(() => {
    if (sheetOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLElement && e.target.closest("input, textarea, select")) return;
      if (e.key === "ArrowRight") goTo(i + 1);
      else if (e.key === "ArrowLeft") goTo(i - 1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [goTo, i, sheetOpen]);

  // The paywall's button: the price sheet, or once paid, the next chapter.
  const onUnlock = useCallback(() => {
    if (payload.unlocked) {
      goTo(paywall + 1);
      return;
    }
    track("libido_price_sheet_opened", { from: screens[i]!.key, index: i + 1 });
    setSheetOpen(true);
  }, [goTo, i, payload.unlocked, paywall, screens]);

  const onTap = (e: MouseEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest(INTERACTIVE)) return;
    if (window.getSelection()?.toString()) return;
    const box = e.currentTarget.getBoundingClientRect();
    goTo(e.clientX - box.left < box.width * 0.3 ? i - 1 : i + 1);
  };

  const screen = screens[i]!;
  const next = screens[i + 1];
  const bars = screen.key !== "unlock";
  const reasonIndex = screen.key.startsWith("reason_")
    ? Number(screen.key.slice(7)) - 1
    : undefined;

  return (
    <main
      id="main-content"
      className="flex h-dvh justify-center overflow-hidden bg-[#f6f3fb] font-sans text-[#3f3a4d]"
    >
      {/* The card look (margins, rounded corners) only where there is height to spare: a phone on
          its side is wide but short, and keeps the whole height for the story. */}
      <div className="relative flex h-dvh w-full max-w-[430px] flex-col overflow-hidden bg-white [@media(min-width:640px)_and_(min-height:700px)]:my-6 [@media(min-width:640px)_and_(min-height:700px)]:h-[calc(100dvh-48px)] [@media(min-width:640px)_and_(min-height:700px)]:rounded-[28px] [@media(min-width:640px)_and_(min-height:700px)]:shadow-[0_24px_60px_rgba(22,16,33,0.12)]">
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0 bg-[radial-gradient(420px_360px_at_100%_8%,rgba(254,104,57,0.14),rgba(254,104,57,0)_70%),radial-gradient(440px_420px_at_0%_62%,rgba(149,142,246,0.18),rgba(149,142,246,0)_70%)]"
        />
        {bars && (
          <>
            <nav
              aria-label="Stories"
              className="relative z-10 grid gap-1 px-3 pt-2"
              style={{ gridTemplateColumns: `repeat(${n}, minmax(0, 1fr))` }}
            >
              {screens.map((sc, k) => (
                <button
                  key={sc.key}
                  type="button"
                  aria-label={`Go to story ${k + 1}: ${sc.title}${sc.locked ? " (in the full report)" : ""}`}
                  aria-current={k === i ? "step" : undefined}
                  onClick={() => goTo(k)}
                  className="flex h-[14px] items-center focus-visible-ring"
                >
                  <span
                    className={`block h-[3px] w-full rounded-full ${k <= i ? "bg-[#795fc8]" : "bg-[rgba(22,16,33,0.12)]"}`}
                  />
                </button>
              ))}
            </nav>
            <header className="relative z-10 flex items-center gap-2.5 px-4 pt-1.5">
              <span className="flex min-w-0 flex-col">
                <span className="text-[13px] font-bold text-[#161021]">Your results</span>
                <span className="text-[11px] text-[#6b6678]" aria-live="polite">
                  {i + 1} of {n}
                </span>
              </span>
            </header>
          </>
        )}
        {paidStory === i && (
          <p
            role="status"
            className="relative z-10 mx-4 mt-3 flex items-center gap-2 rounded-[14px] border border-[#cfe8dc] bg-[#eef8f2] px-3.5 py-2.5 text-[14px] font-semibold leading-5 text-[#1f5c43]"
          >
            <svg
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.6"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden
              className="flex-none"
            >
              <path d="M20 6 9 17l-5-5" />
            </svg>
            {PAID_NOTE}
          </p>
        )}
        {/* A tab stop and a name, so a keyboard can scroll a story with nothing else to focus. */}
        <div
          ref={scroller}
          onClick={onTap}
          tabIndex={0}
          role="region"
          aria-label={screen.title}
          className="relative z-[1] flex min-h-0 flex-1 flex-col overflow-y-auto px-6 py-6 outline-none focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[#795fc8]"
        >
          <ReportScreenView
            payload={{ ...payload, requests }}
            screen={screen}
            reasonIndex={reasonIndex}
            go={go}
            onUnlock={onUnlock}
            onRequest={onRequest}
          />
        </div>
        {bars && (
          <footer
            aria-label="Chapter navigation"
            className="relative z-10 flex h-[86px] items-center gap-3 border-t border-[#e9e6ee] bg-white px-4 pb-[26px] pt-3"
          >
            <button
              type="button"
              aria-label="Back to the start of the report"
              onClick={() => goTo(0)}
              className="flex h-11 w-11 flex-none items-center justify-center rounded-full border border-[#e9e6ee] bg-white focus-visible-ring"
            >
              <svg
                width="16"
                height="16"
                viewBox="0 0 24 24"
                fill="none"
                stroke="#3a2a55"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden
              >
                <path d="M6 6l12 12M18 6L6 18" />
              </svg>
            </button>
            <span className="mx-auto flex min-w-0 flex-col items-start gap-0.5">
              {next ? (
                <>
                  <span className="text-[10px] font-bold uppercase leading-[14px] tracking-[0.8px] text-[#5f6675]">
                    Next chapter
                  </span>
                  <span className="max-w-full truncate font-serif text-[16px] font-bold leading-5 text-[#161021]">
                    {next.title}
                  </span>
                </>
              ) : (
                <span className="font-serif text-[16px] font-bold leading-5 text-[#161021]">
                  The end of your report
                </span>
              )}
            </span>
            <button
              type="button"
              aria-label={next ? `Next story: ${next.title}` : "Back to the start of the report"}
              onClick={() => goTo(next ? i + 1 : 0)}
              className="flex h-11 w-11 flex-none items-center justify-center rounded-full bg-gradient-to-br from-[#fe6839] via-[#bf66d9] to-[#958ef6] shadow-[0_6px_16px_rgba(191,102,217,0.35)] focus-visible-ring"
            >
              <svg
                width="16"
                height="16"
                viewBox="0 0 24 24"
                fill="none"
                stroke="#ffffff"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden
              >
                <path d="M9 18l6-6-6-6" />
              </svg>
            </button>
          </footer>
        )}
      </div>
      {/* Outside the story's tap area: a portal's clicks still bubble through React's tree. */}
      {!payload.unlocked && (
        <LibidoPriceSheet open={sheetOpen} onClose={() => setSheetOpen(false)} />
      )}
    </main>
  );
};

export default LibidoReportStories;
