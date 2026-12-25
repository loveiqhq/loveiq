import Image from "next/image";
import type { FC } from "react";

import { GradientText } from "@features/survey/ui/sheets/parts";

import { Md } from "../Md";
import type { ScreenProps } from "../types";
import InTheWay from "./InTheWay";
import { RING } from "./reason-parts";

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
 * The page under the card, as the boards blur it: the one before "Your next step". A locked page's
 * texts never reach the browser, so its layout is filled with the teaser's words, just seen.
 */
const LockedPage: FC<ScreenProps> = (props) => {
  const { report, screens } = props.payload;
  const { ch5 } = report;
  const [page, next] = screens.slice(-4);
  const some = ch5.close.slice(0, 41);
  const ch13 = {
    head: page!.title,
    intro: some,
    lines: ch5.lines.map((line) => `**${line.split(" ").slice(0, 5).join(" ")}.** ${line} ${some}`),
    gn_head: ch5.close,
    gn_body: ch5.intro,
  };
  return (
    <div
      aria-hidden
      inert
      className="flex h-[125%] w-[125%] origin-top-left scale-[0.8] flex-col bg-white blur-[8px]"
    >
      <div className="flex gap-1 px-3 pt-[13.5px]">
        {screens.map((sc, k) => (
          <span
            key={sc.key}
            className={`h-[3px] flex-1 rounded-full ${k < screens.length - 3 ? "bg-[#795fc8]" : "bg-[#161021]/[0.12]"}`}
          />
        ))}
      </div>
      <div className="mt-3.5 flex items-center gap-2.5 px-4 text-[13px] font-bold text-[#161021]">
        <Image src="/libido-blueprint/mark.svg" alt="" width={28} height={28} unoptimized />
        {page!.title}
      </div>
      <div className="min-h-0 flex-1 overflow-hidden px-[26px] pt-[37px]">
        <InTheWay {...props} payload={{ ...props.payload, report: { ...report, ch13 } }} />
      </div>
      <div className="flex h-[86px] flex-none justify-between border-t border-[#e9e6ee] bg-white px-4 pt-3 font-serif text-[16px] font-bold leading-[56px] text-[#161021]">
        <span className={`h-11 w-11 rounded-full border-[1.5px] border-transparent ${RING}`} />
        {next!.title}
        <span className="h-11 w-11 rounded-full bg-[linear-gradient(135deg,#fe6839_0%,#bf66d9_50%,#958ef6_100%)] shadow-[0_6px_16px_rgba(191,102,217,0.35)]" />
      </div>
    </div>
  );
};

/**
 * Story 6, the paywall (board Report-Mia-06c, 18 Dec 2026): one card over a stack of locked pages,
 * no top or bottom bar, so it has its own way back.
 */
const Unlock: FC<ScreenProps> = (props) => {
  const { payload, go, onUnlock } = props;
  const { ch6 } = payload.report;
  // C06-COUNT is set in two lines, the first in the gradient.
  const words = ch6.title.split(" ");
  const half = Math.ceil(words.length / 2);
  const rest = words.slice(half).join(" ");
  const back = payload.screens.find((sc) => sc.key === "teaser")?.title ?? "";

  return (
    <div className="flex flex-1 flex-col bg-[linear-gradient(180deg,#faf8fd_0%,#f3eefb_100%)] px-[19.5px] pb-10 pt-5">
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
        {/* The board's front card is 2px wider and taller than the ones behind it. */}
        <div className="relative -mb-0.5 -mr-0.5 flex flex-1 flex-col items-center justify-center gap-3.5 rounded-[26px] border border-[#e6e1ef] bg-white px-4 py-5 shadow-[0_22px_44px_-18px_rgba(60,30,110,0.45)]">
          <div aria-hidden className="absolute inset-0 overflow-hidden rounded-[25px]">
            <LockedPage {...props} />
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
            onClick={() => onUnlock?.()}
            className="relative flex h-[52px] w-full flex-none items-center justify-center rounded-full bg-[linear-gradient(135deg,#fe6839_0%,#bf66d9_43%,#958ef6_100%)] px-5 text-[15px] font-extrabold text-white shadow-[0_10px_26px_-12px_rgba(191,102,217,0.75)] focus-visible-ring"
          >
            {ch6.button}
          </button>
        </div>
      </div>
    </div>
  );
};

export default Unlock;
