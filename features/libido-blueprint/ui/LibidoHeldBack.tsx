"use client";

/**
 * "What held you back?" (/libido-blueprint/report/<token>/why): keeps the answer the reader tapped in our
 * last email, and lets them change it. Mail scanners open every link, so only this script sends it.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";

import { track } from "@features/analytics/client";
import type { UnlockReason } from "@features/unlock-feedback/logic/reasons";
import { recordTest } from "@shared/consent/browser";

import { HELD_BACK } from "../logic/heldBack";
import { PageColour } from "./LibidoParts";
import { postRequest } from "./report/actions";

export const HELD_BACK_COPY = {
  title: "What held you back?",
  ask: "Pick the answer that fits. It helps us decide what to change.",
  saving: "Saving your answer…",
  thanks: "Thank you.",
  saved: (answer: string) => ` We have your answer: “${answer}”.`,
  failed: "We couldn’t save your answer. Please try again.",
  retry: "Try again",
  label: "Your answer",
  choose: "Choose an answer",
  wrong: "Tapped the wrong one?",
  another: "Change my answer",
  offer: "If you change your mind, your full report is still there, at a price you choose, from ",
  prices: "Choose my price",
  back: "Back to my report",
} as const;

const PILL =
  "flex min-h-[48px] w-full items-center justify-center rounded-full px-6 text-[15px] font-semibold focus-visible-ring";
const OUTLINED = `${PILL} border border-[#e2dde9] text-[#161021]`;

export default function LibidoHeldBack({
  token,
  tapped,
  kept,
  from,
}: {
  token: string;
  /** The answer tapped in the email, not kept yet. */
  tapped: UnlockReason | null;
  /** The one we have, when there is no tap to keep. */
  kept: UnlockReason | null;
  /** The lowest price, while the report is locked. */
  from: string | null;
}) {
  const [answer, setAnswer] = useState(tapped ?? kept);
  const [state, setState] = useState<"ask" | "saving" | "saved" | "failed">(
    tapped ? "saving" : kept ? "saved" : "ask"
  );
  const report = `/libido-blueprint/report/${token}`;

  // PostHog records this page as it does the report it belongs to (ReportStories).
  useLayoutEffect(() => recordTest(), []);

  /** One after another, so the last answer given is the last to arrive. */
  const latest = useRef<Promise<unknown>>(Promise.resolve());
  const send = useCallback(
    (reason: UnlockReason) => {
      // What kept someone from paying is for us alone: PostHog gets it, Google and Clarity don't
      // (the mask below, and proxy.ts for the address).
      track("libido_held_back", undefined, { reason });
      const mine = latest.current.then(() =>
        postRequest(token, { kind: "held_back", answer: reason })
      );
      latest.current = mine;
      void mine.then((arrived) => {
        if (latest.current === mine) setState(arrived ? "saved" : "failed");
      });
    },
    [token]
  );

  useEffect(() => {
    if (tapped) send(tapped);
  }, [send, tapped]);

  const give = (reason: UnlockReason) => {
    setAnswer(reason);
    setState("saving");
    send(reason);
  };

  return (
    <main
      id="main-content"
      data-clarity-mask="true"
      className="flex min-h-[calc(100dvh-var(--liq-consent-h,0px))] items-center justify-center bg-[#f6f3fb] px-5 py-10 font-sans text-[#3f3a4d]"
    >
      <PageColour colour="#f6f3fb" />
      <div className="w-full max-w-[430px] rounded-[28px] bg-white px-6 py-8 shadow-[0_24px_60px_rgba(22,16,33,0.12)]">
        <h1 className="font-serif text-[28px] font-semibold leading-[1.15] text-[#161021]">
          {HELD_BACK_COPY.title}
        </h1>
        <p role="status" className="mt-3 text-[16px] leading-[25px]">
          {state === "saved" ? (
            <>
              <strong className="font-bold text-[#1f5c43]">{HELD_BACK_COPY.thanks}</strong>
              {HELD_BACK_COPY.saved(HELD_BACK[answer!])}
            </>
          ) : (
            HELD_BACK_COPY[state]
          )}
        </p>
        {state === "failed" ? (
          <button type="button" onClick={() => give(answer!)} className={`mt-4 ${OUTLINED}`}>
            {HELD_BACK_COPY.retry}
          </button>
        ) : null}

        {/* The line above names the answer in full; on a phone this field would cut it short. */}
        <label className="mt-6 block text-[14px] font-semibold text-[#161021]">
          {answer ? HELD_BACK_COPY.wrong : HELD_BACK_COPY.label}
          <span className="relative mt-2 block">
            <select
              value=""
              onChange={(event) => give(event.target.value as UnlockReason)}
              className="min-h-[48px] w-full cursor-pointer appearance-none rounded-[14px] border border-[#8f8a9b] bg-white pl-4 pr-10 text-[16px] font-normal text-[#161021] focus-visible-ring"
            >
              <option value="" disabled>
                {answer ? HELD_BACK_COPY.another : HELD_BACK_COPY.choose}
              </option>
              {Object.entries(HELD_BACK).map(([code, label]) => (
                <option key={code} value={code}>
                  {label}
                </option>
              ))}
            </select>
            <svg
              aria-hidden="true"
              viewBox="0 0 12 8"
              className="pointer-events-none absolute right-4 top-1/2 h-2 w-3 -translate-y-1/2 fill-none stroke-[#161021] stroke-[1.75]"
            >
              <path d="M1 1.5 6 6.5 11 1.5" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </span>
        </label>

        {from ? (
          <div className="mt-6 rounded-[20px] bg-[#f3ecff] p-5">
            <p className="text-[15px] leading-[23px]">
              {HELD_BACK_COPY.offer}
              <strong className="font-bold text-[#161021]">{from}</strong>.
            </p>
            <a href={`${report}#unlock`} className={`mt-4 bg-[#161021] text-white ${PILL}`}>
              {HELD_BACK_COPY.prices}
            </a>
          </div>
        ) : null}
        <a href={report} className={`mt-4 ${OUTLINED}`}>
          {HELD_BACK_COPY.back}
        </a>
      </div>
    </main>
  );
}
