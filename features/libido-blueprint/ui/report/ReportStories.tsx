"use client";

/**
 * The Libido Blueprint report as stories (the Master File's Mia boards, 393 × 844): a bar of one
 * segment per story at the top, the logo with the chapter and "k of n", the story, and a footer
 * naming the next one. The footer's buttons and the arrow keys turn the page, and so does a tap: on
 * the cover anywhere, on the other stories only at the edges, because the rest is for reading. The
 * paywall (story 6) has no top or bottom bar since 18 Dec 2026. Locked stories show their name and
 * the way to the paywall; their texts never reach the browser.
 *
 * The paywall's button opens the price sheet (PriceSheet.tsx), which this owns. Once paid, the pages
 * turn past the paywall, and a reader back from paying (?paid=1, from the page Stripe returns to)
 * lands behind it with a line saying the payment went through.
 */
import Image from "next/image";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type FC,
  type MouseEvent,
} from "react";

import { pingFunnelEvent, track } from "@features/analytics/client";
import { recordTest } from "@shared/consent/browser";
import { onCompanySite } from "@shared/env/company-site";
import CookieSettingsButton from "@shared/ui/consent/CookieSettingsButton";

import { LIBIDO_PAID_PARAM } from "../../logic/payment";
import type { LibidoStepName } from "../../logic/steps";
import { PageColour } from "../LibidoParts";
import { LibidoPriceSheet } from "./PriceSheet";
import { ReportScreenView } from "./screens";
import { PreviousStory } from "./screens/Unlock";
import type { LibidoReportPayload, ScreenKey, ScreenProps } from "./types";

const INTERACTIVE =
  "a, button, input, select, textarea, label, summary, [role='button'], [role='switch'], [data-no-tap]";

/** How far in from each side a tap turns the page (the boards' strips), in px. */
const EDGE = 36;

/** The boards' space around a story's text, where it isn't the pages' usual (8, 26, 120). */
const PAD: Partial<Record<ScreenKey, string>> = {
  cover: "px-7 pb-6 pt-2",
  profile: "px-[26px] pb-7 pt-2.5",
  how: "px-[26px] pb-8 pt-3.5",
  where: "px-[26px] pb-8 pt-2.5",
  teaser: "px-[26px] pt-2.5",
  // These three set their own: the paywall's card and the open tiles stand in the whole window.
  unlock: "",
  turn_ons: "",
  turn_offs: "",
};

const icon = (d: string) => (
  <svg
    width="16"
    height="16"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden
  >
    <path d={d} />
  </svg>
);
const X = icon("M6 6l12 12M18 6L6 18");

export const PAID_NOTE = "Payment complete. Your full report is open.";

const LibidoReportStories: FC<{
  payload: LibidoReportPayload;
  /** Whom our own count names until the report is paid (reportCounter, server/store.ts). */
  countAs?: { visitor_id: string; day: string } | null;
}> = ({ payload, countAs }) => {
  const screens = payload.screens;
  const n = screens.length;
  const paywall = screens.findIndex((sc) => sc.key === "unlock");
  /** Paid, the paywall is no page to read: whoever comes to it goes on past it (d: which way). */
  const past = useCallback(
    (k: number, d = 1) => (payload.unlocked && k === paywall ? k + d : k),
    [paywall, payload.unlocked]
  );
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
  /** The reader turned a page: from then on each story gets its own history entry. */
  const turned = useRef(false);

  // PostHog records the report as it does the test (shared/consent/browser.ts). Said here, not told
  // from the address: an erased report's link opens a page that says it isn't there. Before the first
  // event.
  useLayoutEffect(() => recordTest(), []);

  // A link may open a given story: #k, or by its name in our emails (emails/journey.ts), because a
  // chapter's number isn't every reader's. Back from paying, the report opens past the paywall (or on
  // the locked story the reader paid from), and ?paid=1 leaves the address.
  useEffect(() => {
    const asked = window.location.hash.slice(1);
    const k = screens.findIndex((sc) => sc.key === asked) + 1 || Number(asked);
    let start = Number.isInteger(k) && k >= 1 && k <= n ? k - 1 : null;
    const url = new URL(window.location.href);
    if (url.searchParams.has(LIBIDO_PAID_PARAM)) {
      url.searchParams.delete(LIBIDO_PAID_PARAM);
      window.history.replaceState(null, "", `${url.pathname}${url.search}${url.hash}`);
      if (payload.unlocked) {
        if (paywall >= 0 && (start ?? 0) <= paywall) start = Math.min(paywall + 1, n - 1);
        setPaidStory(start ?? 0);
        track("libido_report_paid_return", undefined, { index: (start ?? 0) + 1, of: n });
      }
    }
    if (start !== null) setI(past(start));
  }, [n, past, paywall, payload.unlocked, screens]);

  // How far readers get, for AP-Analytics: our own count, cookies or not.
  const count = useCallback(
    (step: LibidoStepName) => {
      if (countAs) pingFunnelEvent(step, countAs);
    },
    [countAs]
  );
  useEffect(() => count("libido_report"), [count]);
  useEffect(() => {
    if (i === paywall) count("libido_paywall");
  }, [count, i, paywall]);

  useEffect(() => {
    const sc = screens[i]!;
    const hash = `#${i + 1}`;
    // Back has already put the address on the story it turns to.
    if (window.location.hash !== hash)
      window.history[turned.current ? "pushState" : "replaceState"](null, "", hash);
    if (scroller.current) scroller.current.scrollTop = 0;
    // Which pages a report has, and how many, tells what it found: PostHog only, never Google.
    track("libido_report_screen", { locked: sc.locked }, { screen: sc.key, index: i + 1, of: n });
  }, [i, n, screens]);

  // Back (a phone's, the browser's) turns to the story read before instead of leaving the report.
  useEffect(() => {
    const onPop = () => {
      const k = Number(window.location.hash.slice(1));
      if (Number.isInteger(k) && k >= 1 && k <= n) setI(past(k - 1));
      // The site's skip link isn't a story: its entry goes at once, as in the survey (useStepHistory).
      else if (window.location.hash === "#main-content") window.history.back();
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, [n, past]);

  // The boards' scroll cue: up until the story's end is near; on the two pages of tiles, until the
  // first scroll. A story changes height by itself too (a tile opened, the phone turned), so its box
  // and content are watched.
  const tiles = screens[i]!.key.startsWith("turn_") && !screens[i]!.locked;
  const [more, setMore] = useState(false);
  useEffect(() => {
    const el = scroller.current!;
    const frame = el.parentElement!;
    const check = () => {
      const below = el.scrollHeight - el.clientHeight - el.scrollTop;
      // The cue is 46px high: in a frame squeezed flatter it would stand on the page's title.
      setMore(frame.clientHeight > 46 && (tiles ? below > 30 && el.scrollTop < 30 : below > 60));
    };
    const ro = new ResizeObserver(check);
    [frame, el, ...el.children].forEach((e) => ro.observe(e));
    el.addEventListener("scroll", check, { passive: true });
    return () => {
      ro.disconnect();
      el.removeEventListener("scroll", check);
    };
  }, [i, payload, tiles]);

  const goTo = useCallback(
    (k: number) => {
      turned.current = true;
      setI(past(Math.max(0, Math.min(n - 1, k))));
    },
    [n, past]
  );
  const go = useCallback(
    (key: ScreenKey) => {
      const k = screens.findIndex((sc) => sc.key === key);
      if (k >= 0) goTo(k);
    },
    [goTo, screens]
  );

  const before = past(i - 1, -1);
  const after = past(i + 1);

  // The arrows step the stories, never while the price sheet is up over them.
  useEffect(() => {
    if (sheetOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLElement && e.target.closest("input, textarea, select")) return;
      if (e.key === "ArrowRight") goTo(after);
      else if (e.key === "ArrowLeft") goTo(before);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [after, before, goTo, sheetOpen]);

  // The paywall's button: the price sheet.
  const onUnlock = useCallback(() => {
    track("libido_price_sheet_opened", undefined, { from: screens[i]!.key, index: i + 1 });
    count("libido_prices");
    setSheetOpen(true);
  }, [count, i, screens]);

  const onTap = (e: MouseEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest(INTERACTIVE)) return;
    if (window.getSelection()?.toString()) return;
    const box = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - box.left;
    if (i === 0 || x > box.width - EDGE) goTo(after);
    else if (x < EDGE) goTo(before);
  };

  const screen = screens[i]!;
  const prev = screens[before];
  const next = screens[after];
  const bars = screen.key !== "unlock";
  const reasonIndex = screen.key.startsWith("reason_")
    ? Number(screen.key.slice(7)) - 1
    : undefined;

  return (
    <main
      id="main-content"
      data-clarity-mask="true"
      // As tall as the window, less the cookie banner while it is up: under it nobody could press
      // Next or Unlock.
      className="flex h-[calc(100dvh-var(--liq-consent-h,0px))] justify-center overflow-hidden bg-[#f6f3fb] font-sans text-[#3f3a4d] [line-height:normal]"
    >
      <PageColour colour="#ffffff" />
      {/* The card look (margins, rounded corners) only where there is height to spare: a phone on
          its side is wide but short, and keeps the whole height for the story. */}
      <div className="relative flex h-full w-full max-w-[430px] flex-col overflow-hidden bg-white [@media(min-width:640px)_and_(min-height:700px)]:my-6 [@media(min-width:640px)_and_(min-height:700px)]:h-[calc(100%-48px)] [@media(min-width:640px)_and_(min-height:700px)]:rounded-[28px] [@media(min-width:640px)_and_(min-height:700px)]:shadow-[0_24px_60px_rgba(22,16,33,0.12)]">
        {i === 0 && (
          <div
            aria-hidden
            className="pointer-events-none absolute inset-0 bg-[radial-gradient(420px_360px_at_100%_8%,rgba(254,104,57,0.2),rgba(254,104,57,0)_70%),radial-gradient(440px_420px_at_0%_62%,rgba(149,142,246,0.26),rgba(149,142,246,0)_70%),radial-gradient(360px_320px_at_70%_52%,rgba(191,102,217,0.16),rgba(191,102,217,0)_70%)]"
          />
        )}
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
                  className="relative flex h-[14px] items-center after:absolute after:-inset-x-0.5 after:-bottom-1.5 after:-top-2 after:content-[''] focus-visible-ring"
                >
                  <span
                    className={`block h-[3px] w-full rounded-full ${k <= i ? "bg-[#795fc8]" : "bg-[rgba(22,16,33,0.12)]"}`}
                  />
                </button>
              ))}
            </nav>
            <header className="relative z-10 mt-1.5 flex min-h-[33px] items-center gap-2.5 px-4">
              <Image
                src="/libido-blueprint/mark.svg"
                alt="Applied Psychometrics"
                width={28}
                height={28}
                unoptimized
                className="flex-none"
              />
              <span className="flex min-w-0 flex-col" aria-live="polite">
                <span className="text-[13px] font-bold text-[#161021]">
                  {screen.chapter ?? screen.title}
                  {screen.chapter && <span className="sr-only">: {screen.title}</span>}
                </span>
                <span className="text-[11px] text-[#6b6678]">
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
        {/* The story's window: the boards' 88px from the top, less on a phone on its side. */}
        <div
          className={`relative z-[1] flex min-h-0 flex-1 flex-col ${
            bars ? "mt-[27px] [@media(max-height:500px)]:mt-2" : ""
          } ${screen.key === "where" || screen.key === "teaser" ? "mb-2.5" : ""}`}
        >
          {/* A tab stop and a name, so a keyboard can scroll a story with nothing else to focus. */}
          <div
            ref={scroller}
            onClick={onTap}
            tabIndex={0}
            role="region"
            aria-label={screen.title}
            className={`flex min-h-0 flex-1 flex-col overflow-y-auto outline-none focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[#795fc8] ${(screen.locked ? undefined : PAD[screen.key]) ?? "px-[26px] pb-[120px] pt-2"}`}
          >
            <ReportScreenView
              payload={{ ...payload, requests }}
              screen={screen}
              reasonIndex={reasonIndex}
              go={go}
              onUnlock={onUnlock}
              onRequest={onRequest}
            />
            {/* The company's other pages have a button for this in their corner. The first page is the
                only one the server draws, and it always has a next one. */}
            {!next && onCompanySite(location.hostname) && (
              <CookieSettingsButton className="mt-[10px] self-start py-3 text-[12.5px] leading-[19px] text-[#6b6678] underline underline-offset-2 focus-visible-ring" />
            )}
          </div>
          <div
            aria-hidden
            className={`pointer-events-none absolute inset-x-0 bottom-0 flex flex-col items-center gap-0.5 pb-2.5 text-[10px] font-bold uppercase leading-3 tracking-[0.8px] text-[#5f6675] transition-opacity duration-300 motion-safe:animate-[cue-bob_1.4s_ease-in-out_infinite] ${more ? "opacity-100" : "opacity-0"}`}
          >
            Scroll
            <svg
              width="22"
              height="22"
              viewBox="0 0 15 15"
              fill="none"
              stroke="#795fc8"
              strokeWidth="1.1"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M3.28 5.39L7.5 9.61L11.72 5.39" />
            </svg>
          </div>
          {screen.key === "profile" && (
            <div
              aria-hidden
              className="pointer-events-none absolute inset-x-0 bottom-0 h-9 bg-gradient-to-t from-white"
            />
          )}
        </div>
        {bars && (
          <footer
            aria-label="Chapter navigation"
            className="relative z-10 flex h-[86px] items-center gap-3 border-t border-[#e9e6ee] bg-white px-4 pb-[26px] pt-3"
          >
            {prev ? (
              <PreviousStory title={prev.title} onClick={() => goTo(before)} />
            ) : (
              // The cover's X leaves the report for the site, on a full page load: a client-side
              // turn would hand the report's private address to the next page's analytics.
              // eslint-disable-next-line @next/next/no-html-link-for-pages
              <a
                href="/"
                aria-label="Close the report"
                className="flex h-11 w-11 flex-none items-center justify-center rounded-full border border-[#e9e6ee] bg-white text-[#3a2a55] focus-visible-ring"
              >
                {X}
              </a>
            )}
            <span
              className={`mx-auto flex min-w-0 flex-col items-start ${next ? "gap-0.5" : "gap-px"}`}
            >
              <span className="flex items-center gap-1.5 text-[10px] font-bold uppercase leading-[14px] tracking-[0.8px] text-[#5f6675]">
                {next && (
                  <svg
                    width="18"
                    height="10"
                    viewBox="0 0 18 10"
                    fill="none"
                    stroke="#795fc8"
                    strokeWidth="1.5"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden
                  >
                    <path d="M1 5H16.5M12.5 1.5L16.5 5L12.5 8.5" />
                  </svg>
                )}
                {next ? "Next chapter" : "In chapter"}
              </span>
              <span className="font-serif text-[16px] font-bold leading-5 text-[#161021]">
                {(next ?? screen).title}
              </span>
            </span>
            <button
              type="button"
              aria-label={next ? `Next story: ${next.title}` : "Back to the start of the report"}
              onClick={() => goTo(next ? after : 0)}
              className={`flex h-11 w-11 flex-none items-center justify-center rounded-full focus-visible-ring ${
                next
                  ? "bg-gradient-to-br from-[#fe6839] via-[#bf66d9] to-[#958ef6] text-white shadow-[0_6px_16px_rgba(191,102,217,0.35)]"
                  : "border border-[#e9e6ee] bg-white text-[#3a2a55]"
              }`}
            >
              {next ? icon("M9 18l6-6-6-6") : X}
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
