"use client";

import { BODY_CONFIDENCE_GUIDE } from "@features/guide-purchase/logic/journey";
import { UNLOCK_COPY } from "@features/guide-purchase/ui/unlockContent";
import { useGuideCheckout } from "@features/guide-purchase/ui/useGuideCheckout";

/**
 * The offer card's button: the guide's one checkout (the paywall's, useGuideCheckout), drawn as
 * the board's gradient pill. Its status line is for screen readers and sits outside the card's
 * flow, so the card keeps the board's spacing; a failure shows under the button. The price is
 * its own element, as the board draws it: the pill's 10px gap stands before it.
 */
export function OfferButton({ priceCents, price }: { priceCents: number; price: string }) {
  const { start, state } = useGuideCheckout({ guide: BODY_CONFIDENCE_GUIDE, priceCents });
  const busy = state.status === "redirecting";
  const error = state.status === "error" ? state.message : null;

  return (
    <>
      <button
        type="button"
        className="glp-offer__cta"
        disabled={busy}
        aria-busy={busy || undefined}
        onClick={() => void start("card")}
      >
        Get my guide · <span>{price}</span>
        <svg
          aria-hidden="true"
          width="17"
          height="17"
          viewBox="0 0 17 17"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.42"
        >
          <path d="M3.54 8.5h9.92M9.21 12.75 13.46 8.5 9.21 4.25" />
        </svg>
      </button>
      <p role="status" className="glp-sr-only">
        {busy ? UNLOCK_COPY.checkout.starting : ""}
      </p>
      {error ? (
        <p role="alert" className="glp-offer__error">
          {error}
        </p>
      ) : null}
    </>
  );
}
