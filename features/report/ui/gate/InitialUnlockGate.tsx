"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  setGatePickerArm,
  setReportSubmissionContext,
  trackExperimentExposure,
  trackInitialGateAmountInvalid,
  trackInitialGateCta,
  trackInitialGateViewed,
  trackInitialGateZeroSheetOpened,
} from "@features/analytics/client";
import ScrollAnimator from "@features/landing/ui/ScrollAnimator";
import { GATE_REVEAL_EXPERIMENT, isGateRevealArm } from "@shared/experiments/gateRevealArm";
import { GATE_PICKER_EXPERIMENT, isGatePickerArm } from "@shared/experiments/gatePriceArm";
import {
  CHOOSE_PRICE_CUSTOM_MIN_CENTS,
  CHOOSE_PRICE_DEFAULT,
  parseAmountCents,
} from "@features/report/logic/choosePrice";
import { isGateReveal } from "@features/report/logic/gateReveal";
import type { InitialUnlockGatePayload } from "@features/report/logic/initialUnlockGate";
import { shieldTaps } from "./exit/exitHistory";
import { GateChapterMap } from "./GateChapterMap";
import {
  choiceCents,
  choiceStickyCta,
  GateChoosePriceCard,
  GateWhyChoose,
  GateZeroConfirm,
  isFreeChoice,
  type PriceChoice,
} from "./GateChoosePrice";
import {
  GATE_CHOOSE_COPY,
  GATE_PICK_PRICE_EVENT,
  GATE_ZERO_SHEET_EVENT,
} from "./gateChoosePriceContent";
import { GateHero } from "./GateHero";
import { GateReveal } from "./GateReveal";
import { GATE_REVEAL_COPY } from "./gateRevealContent";
import { GatePayments, GatePriceCard } from "./GatePriceCard";
import { GateStickyBar } from "./GateStickyBar";
import { TrustpilotBadge } from "./TrustpilotBadge";
import { GateReviews, GateWhyUnlock } from "./GateWhyUnlock";
import { useInitialUnlockCheckout, type GateCtaPlace } from "./useInitialUnlockCheckout";
import { hasConsentDecision } from "@features/report/logic/guidedTour";
import { CONSENT_CHANGE_EVENT } from "@shared/ui/consent/ConsentBanner";
import "../paygate.css";
import "./initial-unlock-gate.css";

export interface InitialUnlockGateProps {
  gate: InitialUnlockGatePayload;
  reportToken: string | null;
  reportSessionId: string | null;
  /** `?preview=1`: nothing to buy, so its buttons open the report's preview after the EUR 1.99. */
  preview?: boolean;
  /**
   * I1's "Open it for €0" (`?free=1`, logic/choosePrice.ts, read by ReportPage): a picker's page
   * opens with its "Are you sure?" sheet up. Read once, as the page opens.
   */
  openZeroSheet?: boolean;
}

/** What opened "Are you sure?": a button, by its place, or I1's link as the page opened. */
type ZeroOpener = GateCtaPlace | "link";

/**
 * The EUR 1.99 pre-unlock gate (Notion "RFD > Pre-Unlock", Figma Report-3.0 1604:2374, its
 * sticky bar 1650:2667), drawn by ReportPage in place of the report for a reader it stops.
 * A page of its own, never a pop-up over the report: there is no report behind it, so
 * nothing of the report's (its pop-ups, offers, tour or sticky bar) can open over it, and
 * there is nothing to close. Everything below the card flies in as it is scrolled to, as on
 * the landing (ScrollAnimator); the price and the buttons never move.
 */
export default function InitialUnlockGate({
  gate,
  reportToken,
  reportSessionId,
  preview = false,
  openZeroSheet = false,
}: InitialUnlockGateProps) {
  // The page takes the focus as it opens, unless something holds it: it may have just replaced
  // the report the guided tour ran over (tour first), whose bubble had it, and a screen reader
  // then hears the page change rather than nothing.
  const mainRef = useRef<HTMLElement | null>(null);
  useEffect(() => {
    const active = document.activeElement;
    if (!active || active === document.body) mainRef.current?.focus({ preventScroll: true });
  }, []);
  // Choose your price (shared/experiments/gatePriceArm.ts): the reader picks the price on
  // Marcus's card (GateChoosePrice.tsx), on their half's picker, EUR 6.99 picked as the page
  // opens. With no picker (its switch off, or a half from before the picker test) the reader
  // meets the EUR 1.99 page as it always was.
  const priceArm = isGatePickerArm(gate.priceArm) ? gate.priceArm : null;
  const choosing = priceArm !== null;
  const [choice, setChoice] = useState<PriceChoice>({
    option: CHOOSE_PRICE_DEFAULT,
    amountText: "",
  });
  const chosenCents = priceArm ? choiceCents(priceArm, choice) : null;
  const checkoutChoice = useMemo(
    () => (choosing && chosenCents !== null ? { option: choice.option, cents: chosenCents } : null),
    [choosing, choice.option, chosenCents]
  );
  const { start, state } = useInitialUnlockCheckout({
    priceCents: gate.priceCents,
    reportSessionId,
    reportToken,
    preview,
    choice: checkoutChoice,
  });
  const amountRef = useRef<HTMLInputElement | null>(null);

  // The "Are you sure?" sheet (GateZeroConfirm, Marcus's hotfix of 27 Nov): open from the button
  // that asked for the result with an own amount of EUR 0, which takes the focus back when it
  // closes, or from the exit page's "Unlock for €0" (`exit_zero`) or I1's link (`link`), whose
  // focus goes to the card's button.
  const [zeroFrom, setZeroFrom] = useState<ZeroOpener | null>(null);
  const refocus = useRef<ZeroOpener | null>(null);
  // Each opening counted once, with what opened it (I1's link is no press, so nothing else counts it).
  useEffect(() => {
    if (zeroFrom !== null) trackInitialGateZeroSheetOpened({ from: zeroFrom });
  }, [zeroFrom]);
  const closeZero = useCallback(() => {
    refocus.current = zeroFrom;
    setZeroFrom(null);
  }, [zeroFrom]);
  useEffect(() => {
    const place = refocus.current;
    if (zeroFrom !== null || !place) return;
    refocus.current = null;
    mainRef.current
      ?.querySelector<HTMLElement>(place === "sticky" ? ".iug-sticky__cta" : ".iug-choose__cta")
      ?.focus({ preventScroll: true });
  }, [zeroFrom]);

  // The submission is bound while the gate is on screen, and let go when it goes: "Not ready
  // to unlock yet" leaves for the landing page in the same tab, whose signals are not this
  // report's. It is bound first, or the viewed event below is not persisted.
  useEffect(() => {
    setReportSubmissionContext(gate.submissionId);
    return () => setReportSubmissionContext(null);
  }, [gate.submissionId]);

  // Seen once per page. While Mark's 50/50 runs (shared/experiments/gateRevealArm.ts), the
  // reader's half is counted here too, in both halves, so its readout compares readers who
  // reached the gate (the pay pop-up's pattern, popupArm.ts).
  const viewedRef = useRef(false);
  const revealArm = isGateRevealArm(gate.revealArm) ? gate.revealArm : null;
  useEffect(() => {
    if (viewedRef.current) return;
    viewedRef.current = true;
    // The picker test's half rides on every PostHog event from here on, this view's included;
    // the EUR 1.99 page drops one an earlier page registered.
    setGatePickerArm(priceArm);
    trackInitialGateViewed({ submission_id: gate.submissionId });
    // The picker test replaced the 50/50 (by way of the price test) and has its own name, so its
    // exposure never joins the reveal's (one or the other, never both).
    if (priceArm) {
      trackExperimentExposure({
        experiment: GATE_PICKER_EXPERIMENT,
        variant: priceArm,
        surface: "gate",
      });
    } else if (revealArm) {
      trackExperimentExposure({
        experiment: GATE_REVEAL_EXPERIMENT,
        variant: revealArm,
        surface: "gate",
      });
    }
  }, [gate.submissionId, priceArm, revealArm]);

  // Mark's redesigned page (logic/gateReveal.ts), when its switch sent the archetype along.
  const reveal = isGateReveal(gate.reveal) ? gate.reveal : null;
  const pricingRef = useRef<HTMLElement | null>(null);
  // A locked aspect card's lock: down to the plan that opens it, its button focused.
  const toPricing = () => {
    const section = pricingRef.current;
    if (!section) return;
    const reduce =
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    section.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "center" });
    section.querySelector<HTMLButtonElement>("button")?.focus({ preventScroll: true });
  };

  // The picker in view with its pick focused: an own amount that can't be charged yet, or the
  // exit page's "Choose your price" (GATE_PICK_PRICE_EVENT). It reads only the page itself.
  const toPicker = useCallback((focusAmount: boolean) => {
    const section = pricingRef.current;
    if (!section) return;
    const reduce =
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    section.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "center" });
    const target = focusAmount
      ? amountRef.current
      : section.querySelector<HTMLInputElement>('input[type="radio"]:checked');
    target?.focus({ preventScroll: true });
  }, []);
  useEffect(() => {
    if (!choosing) return;
    const onPick = () => toPicker(false);
    window.addEventListener(GATE_PICK_PRICE_EVENT, onPick);
    return () => window.removeEventListener(GATE_PICK_PRICE_EVENT, onPick);
  }, [choosing, toPicker]);
  // The picker brought into view under a sheet about to open, so it is there as the sheet closes.
  // Instantly, or the page glides (html { scroll-behavior: smooth }, on every engine) and the
  // sheet's scroll lock pins it where the glide began, the picker out of view as the sheet
  // closes. An inline `scroll-behavior: auto` outranks the stylesheet for the one call, as in
  // shared/ui/restore-scroll.ts.
  const pickerUnderSheet = useCallback(() => {
    const html = document.documentElement;
    const previous = html.style.scrollBehavior;
    html.style.scrollBehavior = "auto";
    pricingRef.current?.scrollIntoView({ block: "center", behavior: "instant" });
    html.style.scrollBehavior = previous;
  }, []);
  // The exit page's "Unlock for €0" (GATE_ZERO_SHEET_EVENT): the sheet opens over the picker. The
  // pick stays the reader's; shielded, as the sheet opens under the finger that pressed.
  useEffect(() => {
    if (!choosing) return;
    const onZero = () => {
      pickerUnderSheet();
      shieldTaps();
      setZeroFrom("exit_zero");
    };
    window.addEventListener(GATE_ZERO_SHEET_EVENT, onZero);
    return () => window.removeEventListener(GATE_ZERO_SHEET_EVENT, onZero);
  }, [choosing, pickerUnderSheet]);
  // I1's "Open it for €0" (`openZeroSheet`): the same sheet as the page opens, once. Nothing on
  // the page was pressed, so nothing is counted, and no finger is there to shield. It waits for
  // the cookie question, as the tour does: on a phone the banner sits over the sheet's buttons,
  // and a reader opening the email on another device meets it first.
  const zeroOnArrival = useRef(openZeroSheet);
  const [cookieAnswered, setCookieAnswered] = useState(
    () => typeof document !== "undefined" && hasConsentDecision(document.cookie)
  );
  useEffect(() => {
    if (cookieAnswered || !zeroOnArrival.current) return;
    const answered = () => setCookieAnswered(hasConsentDecision(document.cookie));
    window.addEventListener(CONSENT_CHANGE_EVENT, answered);
    return () => window.removeEventListener(CONSENT_CHANGE_EVENT, answered);
  }, [cookieAnswered]);
  useEffect(() => {
    if (!choosing || !zeroOnArrival.current || !cookieAnswered) return;
    zeroOnArrival.current = false;
    pickerUnderSheet();
    setZeroFrom("link");
  }, [choosing, pickerUnderSheet, cookieAnswered]);

  // Both buttons: an own amount of EUR 0 asks "Are you sure?" first, and one that can't be
  // charged sends the reader to its field instead, named with why.
  const unlock = (place: GateCtaPlace) => {
    if (choosing && isFreeChoice(choice)) {
      // Counted as any Unlock press is (AP's "pressed Unlock"), and shielded: a double tap's
      // second tap would land on the sheet's buttons, which open under the finger.
      trackInitialGateCta({ place, price_option: choice.option, amount_cents: 0 });
      shieldTaps();
      setZeroFrom(place);
      return;
    }
    if (choosing && chosenCents === null) {
      const typed = parseAmountCents(choice.amountText);
      trackInitialGateAmountInvalid({
        place,
        reason:
          typed === null
            ? choice.amountText.trim()
              ? "unreadable"
              : "empty"
            : typed < CHOOSE_PRICE_CUSTOM_MIN_CENTS
              ? "below_min"
              : "above_max",
      });
      toPicker(true);
      return;
    }
    void start(place);
  };

  // The shell is the page's ground (the status pages' wash on a desktop); the frame is the column.
  return (
    <div className="iug-shell">
      <main ref={mainRef} className="iug-page" tabIndex={-1} inert={zeroFrom !== null}>
        <ScrollAnimator />
        <GateHero
          headline={!reveal}
          lead={priceArm ? GATE_CHOOSE_COPY.head[priceArm].headline.lead : undefined}
          emph={priceArm ? GATE_CHOOSE_COPY.head[priceArm].headline.emph : undefined}
        />
        {reveal ? <GateReveal reveal={reveal} onLocked={toPricing} /> : null}
        <section
          ref={pricingRef}
          className={`iug-pricing${reveal ? " iug-pricing--reveal" : ""}`}
          aria-label="Your Core Archetype"
        >
          {priceArm ? (
            <>
              <GateChoosePriceCard
                gate={gate}
                arm={priceArm}
                choice={choice}
                onChoice={setChoice}
                onUnlock={unlock}
                state={state}
                amountRef={amountRef}
              />
              {/* Marcus's boards "copy 3" and "copy 4" (9 Dec 2026): Trustpilot under the card. */}
              <TrustpilotBadge />
              <GateWhyChoose arm={priceArm} />
            </>
          ) : (
            <GatePriceCard
              gate={gate}
              onUnlock={start}
              state={state}
              title={reveal ? GATE_REVEAL_COPY.cardTitle : undefined}
              description={reveal ? null : undefined}
            />
          )}
        </section>
        <GatePayments />
        <div className="iug-divider" aria-hidden="true" />
        <div className="iug-sections">
          <GateChapterMap />
          <GateWhyUnlock />
        </div>
        <div className="iug-divider" aria-hidden="true" />
        <GateReviews />
        <GateStickyBar
          guaranteeDays={gate.guaranteeDays}
          onUnlock={choosing ? unlock : start}
          priceCents={gate.priceCents}
          state={state}
          ctaLabel={priceArm ? choiceStickyCta(priceArm, choice) : undefined}
        />
      </main>
      {priceArm && zeroFrom !== null ? (
        <GateZeroConfirm
          arm={priceArm}
          state={state}
          onChoose={(pick) => void start("zero_sheet", pick)}
          onClose={closeZero}
        />
      ) : null}
    </div>
  );
}
