"use client";

import { useEffect, useRef } from "react";
import { UNLOCK_COPY } from "@features/guide-purchase/ui/unlockContent";
import { useLandingCheckout } from "./LandingCheckout";

/**
 * The offer card's button: the page's checkout (LandingCheckout), drawn as the board's gradient
 * pill. Its status line is for screen readers and sits outside the card's flow, so the card keeps
 * the board's spacing. A failure shows under the button, whichever buy button it came from; when
 * a buy link's checkout can't open, the page brings the reader here, to the reason and a button
 * that tries again. The price is its own element, as the board draws it: the pill's 10px gap
 * stands before it.
 */
export function OfferButton({ price }: { price: string }) {
  const { open, state, from } = useLandingCheckout();
  const button = useRef<HTMLButtonElement>(null);
  const busy = state.status === "redirecting";
  const error = state.status === "error" ? state.message : null;

  useEffect(() => {
    if (state.status !== "error" || from !== "link") return;
    // To the top, under the sticky header (scroll-padding-top): on a phone the cookie banner can
    // still cover the screen's lower half, and the reason shows under the button.
    button.current?.scrollIntoView({ block: "start" });
    button.current?.focus({ preventScroll: true });
  }, [state, from]);

  return (
    <>
      <button
        ref={button}
        type="button"
        className="glp-offer__cta"
        disabled={busy}
        aria-busy={busy || undefined}
        onClick={() => open("card")}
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
