"use client";

/**
 * The price sheet over the Libido Blueprint report: what the paywall's Unlock opens (ReportStories
 * owns it). The main report's "Choose your price" (features/report/ui/gate/GateChoosePrice.tsx) in
 * the report's own dress: the menu that report shows its default half (logic/payment.ts), its tile
 * notes and own-amount words, one button that follows the pick, then Stripe. It sits on the survey's
 * sheet shell, so it rises, holds the focus and closes (scrim, Esc, a swipe down) as those sheets do.
 *
 * The press sends the report's token (from this page's own address) and the price shown; the server
 * checks the price and answers where to go. Before leaving for Stripe the tab keeps its way back
 * (LIBIDO_RETURN_KEY), which the page Stripe returns to reads.
 *
 * What it records: each pick, an own amount once typed, a press with no price, the press
 * (`begin_checkout`), the checkout begun, a failure and why, and how the sheet closed. Its opening
 * is ReportStories'.
 */
import posthog from "posthog-js";
import { useEffect, useId, useLayoutEffect, useRef, useState, type FC } from "react";

import { getGaMeasurementContext, track } from "@features/analytics/client";
import {
  CHOOSE_PRICE_CUSTOM_MAX_CENTS,
  CHOOSE_PRICE_CUSTOM_MIN_CENTS,
  parseAmountCents,
  type ChoosePriceOption,
} from "@features/report/logic/choosePrice";
import { GATE_CHOOSE_COPY, tileNote } from "@features/report/ui/gate/gateChoosePriceContent";
import { euros } from "@features/report/ui/gate/gateContent";
import { useCloseOnBack } from "@features/report/ui/hooks/useCloseOnBack";
import { GradientText } from "@features/survey/ui/sheets/parts";
import SurveySheetShell, {
  OPEN_GUARD_MS,
  SheetBody,
  SheetGrabber,
  type SheetDismissVia,
} from "@features/survey/ui/sheets/SurveySheetShell";
import { getCsrfToken } from "@shared/http/csrf-client";
import { isOnOverlayEntry } from "@shared/ui/overlay-history";
import { getStoredUtm } from "@shared/url/utm";

import {
  LIBIDO_CHECKOUT_API,
  LIBIDO_DEFAULT_OPTION,
  LIBIDO_JOURNEY,
  LIBIDO_MENU,
  LIBIDO_PRICE_ARM,
  LIBIDO_RETURN_KEY,
  libidoPriceCents,
  reportUrl,
  safeReportPath,
  safeStoryHash,
  type LibidoCheckoutResponse,
} from "../../logic/payment";

export const PRICE_SHEET_COPY = {
  title: { lead: "Choose a price that’s ", emph: "fair to you" },
  lead: "Pick one or set your own. Any price opens your full report.",
  close: "Close",
  scrim: "Back to your report",
  oneTime: "One-time payment, no subscription.",
  opening: "Opening the secure checkout…",
  errors: {
    failed: "We couldn’t open the checkout just now. Please try again.",
    tooMany: "Too many tries in a row. Please wait a minute and try again.",
    expired: "This page has been open a while. Please reload it and try again.",
    missing: "We couldn’t find your report. Please reload the page and try again.",
    unreachable: "We couldn’t reach the checkout. Check your connection and try again.",
  },
} as const;

/** A press that hasn't been answered in this long frees the button and says so. */
const CHECKOUT_TIMEOUT_MS = 15_000;

interface Choice {
  option: ChoosePriceOption;
  /** The own amount as typed. */
  amountText: string;
}

interface CheckoutState {
  status: "idle" | "redirecting" | "error";
  message: string | null;
}
const IDLE: CheckoutState = { status: "idle", message: null };

type AmountProblem = "empty" | "unreadable" | "below_min" | "above_max";

/** Why an own amount can't be charged, or null when it can. EUR 0 is below the floor here. */
function amountProblem(text: string): AmountProblem | null {
  if (!text.trim()) return "empty";
  const cents = parseAmountCents(text);
  if (cents === null) return "unreadable";
  if (cents < CHOOSE_PRICE_CUSTOM_MIN_CENTS) return "below_min";
  if (cents > CHOOSE_PRICE_CUSTOM_MAX_CENTS) return "above_max";
  return null;
}

function failureOf(status: number): { message: string; reason: string } {
  if (status === 429) return { message: PRICE_SHEET_COPY.errors.tooMany, reason: "rate_limited" };
  if (status === 403) return { message: PRICE_SHEET_COPY.errors.expired, reason: "csrf" };
  if (status === 404) return { message: PRICE_SHEET_COPY.errors.missing, reason: "not_found" };
  return { message: PRICE_SHEET_COPY.errors.failed, reason: status === 400 ? "invalid" : "http" };
}

/**
 * The visitor's anonymous PostHog id, so the server's purchase event joins this visit (the guide's
 * rule). Only while anonymous: an identified browser's id is an email, which has no place at Stripe.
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

/** This tab's way back from Stripe: its report, at the story it is on (both already checked). */
function keepReturn(path: string, hash: string): void {
  try {
    window.sessionStorage.setItem(LIBIDO_RETURN_KEY, `${path}${hash}`);
  } catch {
    // Private mode without storage: the page Stripe returns to says where the report is.
  }
}

const CheckMark: FC = () => (
  <svg width="11" height="11" viewBox="0 0 24 24" fill="none" aria-hidden="true">
    <path
      d="M5 12l4 4 10-10"
      stroke="currentColor"
      strokeWidth="3.2"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
);

const TILE =
  "relative flex min-h-[76px] cursor-pointer flex-col items-start justify-center gap-0.5 rounded-[16px] border-[1.5px] px-3.5 py-3 text-left transition-colors has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-[#795fc8]";
const tileState = (checked: boolean) =>
  checked ? "border-[#795fc8] bg-[#f6f2ff]" : "border-[#e2dde9] bg-white";
const Mark: FC<{ checked: boolean }> = ({ checked }) => (
  <span
    aria-hidden="true"
    className={`absolute right-2.5 top-2.5 flex h-5 w-5 items-center justify-center rounded-full ${
      checked ? "bg-[#795fc8] text-white" : "border-[1.5px] border-[#d6d1e0]"
    }`}
  >
    {checked ? <CheckMark /> : null}
  </span>
);

export interface LibidoPriceSheetProps {
  open: boolean;
  onClose: () => void;
}

export const LibidoPriceSheet: FC<LibidoPriceSheetProps> = ({ open, onClose }) => {
  const titleId = useId();
  const groupName = useId();
  const hintId = useId();
  const headingRef = useRef<HTMLHeadingElement | null>(null);
  const amountRef = useRef<HTMLInputElement | null>(null);
  const [choice, setChoice] = useState<Choice>({ option: LIBIDO_DEFAULT_OPTION, amountText: "" });
  const [state, setState] = useState<CheckoutState>(IDLE);
  // The press waiting for its answer: the guard a second one reads before React has drawn the first.
  const inFlight = useRef<AbortController | null>(null);
  const openedAt = useRef(0);
  // Arrows through the group stay in it; only a tap on the own amount's words moves into its field.
  const viaKeys = useRef(false);

  // Armed before the sheet is painted: it rises under the thumb that pressed Unlock, and a second
  // tap must never start a checkout unseen (the shell's rule for its own buttons).
  useLayoutEffect(() => {
    if (open) openedAt.current = Date.now();
  }, [open]);

  // Back from Stripe can restore this page from the back-forward cache with the button waiting.
  useEffect(() => {
    const onPageShow = (event: PageTransitionEvent) => {
      if (!event.persisted) return;
      inFlight.current = null;
      setState(IDLE);
    };
    window.addEventListener("pageshow", onPageShow);
    return () => window.removeEventListener("pageshow", onPageShow);
  }, []);

  const custom = choice.option === "custom";
  const typed = choice.amountText.trim() !== "";
  const problem = custom ? amountProblem(choice.amountText) : null;
  const cents = libidoPriceCents(
    choice.option,
    custom ? parseAmountCents(choice.amountText) : null
  );
  const busy = state.status === "redirecting";
  const own = GATE_CHOOSE_COPY.card;

  /** Another price, or a closed sheet, ends the last press: its error goes, its wait is called off. */
  const settle = () => {
    inFlight.current?.abort();
    inFlight.current = null;
    setState(IDLE);
  };

  const pick = (option: ChoosePriceOption) => {
    settle();
    setChoice((c) => ({ ...c, option }));
    const tile = LIBIDO_MENU.find((t) => t.option === option);
    track("libido_price_picked", {
      price_option: option,
      ...(tile ? { amount_cents: tile.cents } : {}),
    });
  };

  const close = (via: SheetDismissVia | "close" | "back") => {
    track("libido_price_sheet_closed", { via, price_option: choice.option });
    settle();
    onClose();
  };
  useCloseOnBack(open, () => close("back"));

  const press = async () => {
    if (inFlight.current || Date.now() - openedAt.current < OPEN_GUARD_MS) return;
    if (cents === null) {
      track("libido_price_amount_invalid", { reason: problem ?? "empty" });
      amountRef.current?.focus();
      return;
    }
    // Only this page's own report path and a story's hash go on: every redirect below is built from
    // them, never from the raw address.
    const path = safeReportPath(window.location.pathname);
    const hash = safeStoryHash(window.location.hash);
    const token = path?.slice(path.lastIndexOf("/") + 1);
    const picked = { price_option: choice.option, amount_cents: cents };
    const fail = (message: string, reason: string, status?: number) => {
      inFlight.current = null;
      setState({ status: "error", message });
      track("libido_checkout_failed", {
        place: "sheet",
        reason,
        ...(status ? { status } : {}),
        ...picked,
      });
    };
    if (!path || !token) return fail(PRICE_SHEET_COPY.errors.missing, "no_report");

    const controller = new AbortController();
    inFlight.current = controller;
    setState({ status: "redirecting", message: null });
    const value = cents / 100;
    track("begin_checkout", {
      plan: LIBIDO_JOURNEY,
      ...picked,
      price: value,
      currency: "EUR",
      value,
      items: [{ item_id: LIBIDO_JOURNEY, item_name: LIBIDO_JOURNEY, price: value, quantity: 1 }],
    });
    keepReturn(path, hash);

    const timer = window.setTimeout(() => controller.abort(), CHECKOUT_TIMEOUT_MS);
    try {
      const ga = getGaMeasurementContext();
      const response = await fetch(LIBIDO_CHECKOUT_API, {
        method: "POST",
        signal: controller.signal,
        headers: { "Content-Type": "application/json", "x-csrf-token": getCsrfToken() },
        body: JSON.stringify({
          token,
          priceOption: choice.option,
          amountCents: cents,
          gaClientId: ga.clientId,
          gaSessionId: ga.sessionId,
          gaConsent: ga.consent,
          posthogDistinctId: anonymousPosthogId(),
          utmTracker: getStoredUtm(),
        }),
      });
      const body = (await response.json().catch(() => null)) as unknown;
      if (inFlight.current !== controller) return; // called off meanwhile
      const answer =
        body && typeof body === "object" && "state" in body
          ? (body as LibidoCheckoutResponse)
          : null;

      if (answer?.state === "price_changed") {
        window.location.reload();
        return;
      }
      if (answer?.state === "paid") {
        // Already open (paid in another tab, say): the report, told it was paid.
        // nosemgrep: path passed safeReportPath and hash safeStoryHash above (logic/payment.ts allowlist)
        window.location.replace(reportUrl(path, hash, true));
        return;
      }
      if (answer?.state === "unavailable") return fail(answer.message, "unavailable");
      if (!response.ok || answer?.state !== "redirect") {
        const { message, reason } = failureOf(response.status);
        return fail(message, reason, response.status);
      }
      // Stripe's page; our own status page (a payment still settling) is no checkout begun.
      if (new URL(answer.url, window.location.href).origin !== window.location.origin) {
        track("libido_checkout_started", picked);
      }
      // In place of the entry Back closes the sheet with, so none is left under Stripe's page
      // (as the main report's hand-off, startReportCheckout.ts).
      if (isOnOverlayEntry()) window.location.replace(answer.url);
      else window.location.assign(answer.url);
    } catch {
      if (inFlight.current !== controller) return;
      fail(
        PRICE_SHEET_COPY.errors.unreachable,
        controller.signal.aborted ? "timeout" : "unreachable"
      );
    } finally {
      window.clearTimeout(timer);
    }
  };

  return (
    <SurveySheetShell
      open={open}
      rootAttributes={{ "data-libido-price-sheet": true }}
      labelledBy={titleId}
      initialFocusRef={headingRef}
      scrimLabel={PRICE_SHEET_COPY.scrim}
      onDismiss={(via) => close(via)}
      exitOnClose
      panelClassName="max-h-[calc(100%-var(--liq-consent-h,0px)-8px)] gap-4"
    >
      <SheetGrabber />
      <SheetBody className="gap-4">
        <div className="flex items-start gap-2">
          <h2
            id={titleId}
            ref={headingRef}
            tabIndex={-1}
            className="flex-1 pt-1 font-serif text-[22px] font-semibold leading-[1.2] tracking-[-0.2px] text-[#161021] outline-none [text-wrap:balance]"
          >
            {PRICE_SHEET_COPY.title.lead}
            <GradientText italic>{PRICE_SHEET_COPY.title.emph}</GradientText>
          </h2>
          <button
            type="button"
            aria-label={PRICE_SHEET_COPY.close}
            onClick={() => close("close")}
            className="-mr-2 flex h-11 w-11 flex-none items-center justify-center rounded-full text-[#3a2a55] focus-visible-ring"
          >
            <svg
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              aria-hidden="true"
            >
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          </button>
        </div>
        <p className="-mt-2 text-[15px] leading-[22px] text-[#3f3a4d]">{PRICE_SHEET_COPY.lead}</p>

        <fieldset
          className="grid grid-cols-2 gap-2.5"
          onKeyDown={() => (viaKeys.current = true)}
          onPointerDown={() => (viaKeys.current = false)}
        >
          <legend className="sr-only">{own.group}</legend>
          {LIBIDO_MENU.map((tile) => {
            const checked = choice.option === tile.option;
            return (
              <label
                key={tile.option}
                className={`${TILE} ${tileState(checked)}`}
                data-option={tile.option}
              >
                <input
                  type="radio"
                  name={groupName}
                  className="sr-only"
                  checked={checked}
                  onChange={() => pick(tile.option)}
                />
                <span className="text-[19px] font-extrabold leading-6 text-[#161021]">
                  {euros(tile.cents)}
                </span>
                <span className="pr-5 text-[12.5px] leading-4 text-[#5f6675]">
                  {tileNote(LIBIDO_PRICE_ARM, tile.option)}
                </span>
                <Mark checked={checked} />
              </label>
            );
          })}
          {/* The fourth tile: the own amount's field over its words. A tap anywhere on it lands in the
            field, which picks it. */}
          <div
            className={`${TILE} ${tileState(custom)}`}
            data-option="custom"
            onClick={(event) => {
              if (event.target instanceof Element && event.target.closest("label")) return;
              amountRef.current?.focus();
            }}
          >
            <label className="flex items-baseline gap-1 pr-6">
              <span aria-hidden="true" className="text-[19px] font-extrabold text-[#161021]">
                €
              </span>
              <input
                ref={amountRef}
                type="text"
                inputMode="decimal"
                autoComplete="off"
                enterKeyHint="go"
                placeholder={own.ownPlaceholder}
                aria-label={own.ownAria}
                aria-invalid={(custom && typed && problem !== null) || undefined}
                aria-describedby={custom && typed && problem ? hintId : undefined}
                value={choice.amountText}
                onFocus={() => {
                  if (!custom) pick("custom");
                }}
                onChange={(event) => {
                  settle();
                  setChoice({ option: "custom", amountText: event.target.value });
                }}
                onBlur={() => {
                  if (!typed) return;
                  track("libido_price_custom_amount", {
                    amount_cents: parseAmountCents(choice.amountText),
                    valid: problem === null,
                    ...(problem ? { reason: problem } : {}),
                  });
                }}
                onKeyDown={(event) => {
                  if (event.key === "Enter") void press();
                }}
                className="w-full min-w-0 bg-transparent text-[19px] font-extrabold leading-6 text-[#161021] outline-none placeholder:text-[#a7a1b3]"
              />
            </label>
            <label className="pr-5 text-[12.5px] leading-4 text-[#5f6675]">
              <input
                type="radio"
                name={groupName}
                className="sr-only"
                checked={custom}
                onChange={() => {
                  pick("custom");
                  if (!viaKeys.current) amountRef.current?.focus();
                }}
              />
              {own.own}
            </label>
            <Mark checked={custom} />
          </div>
        </fieldset>
        {custom && typed && problem ? (
          <p id={hintId} role="status" className="-mt-2 text-[13px] leading-[18px] text-[#b42318]">
            {/* Our own words: the gate's (`ownRange`) offer €0 first, which this sheet doesn't sell. */}
            Your own amount can be from {euros(CHOOSE_PRICE_CUSTOM_MIN_CENTS)} to{" "}
            {euros(CHOOSE_PRICE_CUSTOM_MAX_CENTS)}.
          </p>
        ) : null}

        <button
          type="button"
          disabled={busy}
          aria-busy={busy || undefined}
          onClick={() => void press()}
          className="flex min-h-[52px] w-full items-center justify-center gap-2.5 rounded-full bg-[linear-gradient(135deg,#d54203_0%,#a950c2_43%,#7268cd_100%)] px-6 text-[16px] font-semibold text-white shadow-[0_10px_26px_-12px_rgba(191,102,217,0.75)] focus-visible-ring disabled:opacity-70"
        >
          {cents === null ? own.cta.empty : own.cta.paid(cents)}
          <span aria-hidden="true">→</span>
        </button>
        <p className="-mt-1 text-center text-[12.5px] leading-[18px] text-[#5f5a6e]">
          {PRICE_SHEET_COPY.oneTime}
        </p>
        <p role="status" className="sr-only">
          {busy ? PRICE_SHEET_COPY.opening : ""}
        </p>
        {state.status === "error" ? (
          <p role="alert" className="-mt-2 text-center text-[14px] leading-5 text-[#b42318]">
            {state.message}
          </p>
        ) : null}
      </SheetBody>
    </SurveySheetShell>
  );
};
