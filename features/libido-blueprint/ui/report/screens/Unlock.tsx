import type { FC } from "react";

import { GradientText } from "@features/survey/ui/sheets/parts";

import { Md } from "../Md";
import type { ScreenProps } from "../types";

const RING =
  "[background:linear-gradient(#fff,#fff)_padding-box,linear-gradient(135deg,#fe6839_0%,#bf66d9_50%,#958ef6_100%)_border-box]";

/** One story back, in the boards' ring: in the bottom bar, and here, where there is none. */
export const PreviousStory: FC<{ title: string; onClick: () => void }> = ({ title, onClick }) => (
  <button
    type="button"
    aria-label={`Previous story: ${title}`}
    onClick={onClick}
    className={`flex h-11 w-11 flex-none items-center justify-center rounded-full border-[1.5px] border-transparent ${RING} focus-visible-ring`}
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
      <path d="M15 18l-6-6 6-6" />
    </svg>
  </button>
);

/**
 * Story 6, the paywall (board Report-Mia-06c, 18 Dec 2026): one card over a stack of locked pages,
 * no top or bottom bar, so it has its own way back. The page under the card is drawn as blurred
 * shapes: a locked page's texts never reach the browser.
 */
const Unlock: FC<ScreenProps> = ({ payload, go, onUnlock }) => {
  const { ch6 } = payload.report;
  // C06-COUNT is set in two lines, the first in the gradient.
  const words = ch6.title.split(" ");
  const half = Math.ceil(words.length / 2);
  const rest = words.slice(half).join(" ");
  const back = payload.screens.find((sc) => sc.key === "teaser")?.title ?? "";

  return (
    <div className="-mx-[26px] -mb-6 -mt-[35px] flex flex-1 flex-col bg-[linear-gradient(180deg,#faf8fd_0%,#f3eefb_100%)] px-5 pb-10 pt-5">
      <PreviousStory title={back} onClick={() => go("teaser")} />

      <div className="relative mt-5 flex max-h-[80dvh] flex-1 flex-col pr-10">
        {/* The locked pages behind, each 8px further right and fainter (board: 0.92 to 0.60). */}
        {[40, 32, 24, 16, 8].map((x) => (
          <div
            key={x}
            aria-hidden
            className="absolute inset-y-0 left-0 right-10 rounded-[26px] border border-[#e6e1ef] bg-white shadow-[0_10px_24px_-14px_rgba(60,30,110,0.35)]"
            style={{ transform: `translateX(${x}px)`, opacity: 1 - x / 100 }}
          />
        ))}
        <div className="relative flex flex-1 flex-col items-center justify-center gap-3.5 rounded-[26px] border border-[#e6e1ef] bg-white px-4 py-5 shadow-[0_22px_44px_-18px_rgba(60,30,110,0.45)]">
          <div aria-hidden className="absolute inset-0 overflow-hidden rounded-[25px]">
            <div className="flex h-full flex-col gap-3 px-5 pb-4 pt-3 blur-[8px]">
              <div className="h-[3px] rounded-full bg-[#795fc8]" />
              <div className="mt-8 h-6 w-4/5 rounded-md bg-[#161021]/50" />
              <div className="h-6 w-3/5 rounded-md bg-[#161021]/50" />
              <div className="mt-3 h-3 rounded bg-[#3f3a4d]/25" />
              <div className="h-3 w-11/12 rounded bg-[#3f3a4d]/25" />
              <div className="mt-3 h-28 rounded-2xl bg-[#f3ecff]" />
              <div className="h-3 w-4/5 rounded bg-[#3f3a4d]/25" />
              <div className={`mt-3 h-24 rounded-2xl border-2 border-transparent ${RING}`} />
              <div className="mt-3 h-3 rounded bg-[#3f3a4d]/25" />
              <div className="h-3 w-2/3 rounded bg-[#3f3a4d]/25" />
              <div className="mt-auto flex justify-between border-t border-[#e9e6ee] pt-3">
                <div className="h-9 w-9 rounded-full border border-[#e9e6ee]" />
                <div className="h-9 w-9 rounded-full bg-[linear-gradient(135deg,#fe6839_0%,#bf66d9_50%,#958ef6_100%)]" />
              </div>
            </div>
            <div className="absolute inset-0 bg-white/55" />
          </div>

          <span
            aria-hidden
            className="relative flex h-14 w-14 flex-none items-center justify-center rounded-full bg-white shadow-[0_14px_30px_-10px_rgba(103,60,160,0.55)]"
          >
            <svg width="26" height="26" viewBox="0 0 24 24" fill="none">
              <defs>
                <linearGradient
                  id="unlock-lock"
                  x1="3"
                  y1="3"
                  x2="21"
                  y2="21"
                  gradientUnits="userSpaceOnUse"
                >
                  <stop offset="0" stopColor="#fe6839" />
                  <stop offset="0.5" stopColor="#bf66d9" />
                  <stop offset="1" stopColor="#958ef6" />
                </linearGradient>
              </defs>
              <rect
                x="4.5"
                y="10.5"
                width="15"
                height="10"
                rx="2.5"
                stroke="url(#unlock-lock)"
                strokeWidth="2"
              />
              <path
                d="M8 10.5V7.5a4 4 0 0 1 8 0v3"
                stroke="url(#unlock-lock)"
                strokeWidth="2"
                strokeLinecap="round"
              />
              <circle cx="12" cy="15.5" r="1.4" fill="url(#unlock-lock)" />
            </svg>
          </span>

          <div className="relative flex flex-col gap-1.5 text-center">
            <h1 className="font-serif text-[24px] font-semibold leading-[30px] text-[#161021] [text-wrap:balance]">
              <GradientText italic>{words.slice(0, half).join(" ")}</GradientText>
              {rest && (
                <>
                  {" "}
                  <br />
                  {rest}
                </>
              )}
            </h1>
            <Md as="p" text={ch6.subtitle} className="text-[14px] leading-[21px] text-[#3f3a4d]" />
          </div>

          <div className="relative flex w-full flex-col gap-2 rounded-2xl border border-[#ece8f1] bg-white/[0.92] p-3.5 shadow-[0_10px_24px_-16px_rgba(60,30,110,0.4)]">
            <Md as="p" text={ch6.intro} className="pb-0.5 text-[13px] font-bold text-[#161021]" />
            {/* role="list": Safari drops a list's role once its bullets are styled away. */}
            <ul role="list" className="flex flex-col gap-2">
              {ch6.list.map((item, i) => (
                <li
                  key={i}
                  className="flex items-center gap-2.5 text-[14px] leading-5 text-[#3a3444]"
                >
                  <span
                    aria-hidden
                    className="flex h-[22px] w-[22px] flex-none items-center justify-center rounded-full bg-[#e8f4ee]"
                  >
                    <svg
                      width="12"
                      height="12"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="#2e7d5b"
                      strokeWidth="3"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    >
                      <path d="M4 12.5l5 5L20 6.5" />
                    </svg>
                  </span>
                  <Md text={item} />
                </li>
              ))}
            </ul>
          </div>

          <button
            type="button"
            // 19px bold: white on the gradient reaches 3:1, AA for large text (15px fell under 4.5:1).
            onClick={() => onUnlock?.()}
            className="relative flex h-[52px] w-full flex-none items-center justify-center rounded-full bg-[linear-gradient(135deg,#fe6839_0%,#bf66d9_43%,#958ef6_100%)] px-5 text-[19px] font-extrabold leading-6 text-white shadow-[0_10px_26px_-12px_rgba(191,102,217,0.75)] focus-visible-ring"
          >
            {ch6.button}
          </button>
        </div>
      </div>
    </div>
  );
};

export default Unlock;
