"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type MouseEvent,
  type ReactNode,
} from "react";
import { BODY_CONFIDENCE_GUIDE } from "@features/guide-purchase/logic/journey";
import {
  useGuideCheckout,
  type GuideCheckoutState,
} from "@features/guide-purchase/ui/useGuideCheckout";
import { trackGuide } from "@features/guides/ui/track";

/** A buy button on this page: the offer card's, or a link above or below the offer. */
export type BuyButton = "card" | "link";

interface LandingCheckout {
  /** Opens the checkout, from that button. */
  open: (from: BuyButton) => void;
  state: GuideCheckoutState;
  /** The button the last checkout was opened from. */
  from: BuyButton | null;
}

const CheckoutContext = createContext<LandingCheckout | null>(null);

/**
 * The page's one checkout (the paywall's, useGuideCheckout), shared by its four buy buttons: the
 * top bar's, the hero's, the offer card's and the closing one. A press opens it once; the
 * others wait with it, and a failure shows in one place, under the offer card's button.
 */
export function LandingCheckoutProvider({
  priceCents,
  children,
}: {
  priceCents: number;
  children: ReactNode;
}) {
  const { start, state } = useGuideCheckout({ guide: BODY_CONFIDENCE_GUIDE, priceCents });
  const [from, setFrom] = useState<BuyButton | null>(null);
  // The landing page shown, once a load (features/guides/events.ts).
  useEffect(() => trackGuide("landing_view"), []);
  const open = useCallback(
    (button: BuyButton) => {
      setFrom(button);
      // The hook's places are the paywall's; on this page every failure shows at the card.
      void start("card", `landing-${button}`);
    },
    [start]
  );
  const value = useMemo(() => ({ open, state, from }), [open, state, from]);
  return <CheckoutContext.Provider value={value}>{children}</CheckoutContext.Provider>;
}

export function useLandingCheckout(): LandingCheckout {
  const checkout = useContext(CheckoutContext);
  if (!checkout) throw new Error("The landing page's buy buttons need its LandingCheckoutProvider");
  return checkout;
}

/**
 * A buy button above or below the offer (the top bar's, the hero's, the closing one). It opens
 * the checkout as the offer card's button does (Mark, 9 Dec 2026: "Clicking on the main CTA
 * should go to the payment page and not scroll down to the paywall element"). It stays a link to
 * the offer, so a tap before the page is ready, or a new tab, still lands there; a checkout that
 * can't open sends the reader there too (OfferButton), where its button says why.
 */
export function BuyLink({ className, children }: { className: string; children: ReactNode }) {
  const { open, state } = useLandingCheckout();
  const busy = state.status === "redirecting";

  const onClick = (event: MouseEvent<HTMLAnchorElement>) => {
    // A new tab or window (ctrl, cmd, shift) keeps the link's own way to the offer.
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
      return;
    }
    event.preventDefault();
    // On desktop, Lenis (SmoothScroll, anchors: true) glides to a #link's target from its own
    // window listener even after preventDefault; stopped here, the click never reaches it.
    event.stopPropagation();
    // A press while a checkout opens waits with it, and leaves where it came from as it was.
    if (!busy) open("link");
  };

  return (
    <a
      href="#offer"
      className={className}
      aria-busy={busy || undefined}
      aria-disabled={busy || undefined}
      onClick={onClick}
    >
      {children}
    </a>
  );
}
