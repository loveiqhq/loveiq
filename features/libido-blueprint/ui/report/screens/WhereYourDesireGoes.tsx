"use client";

import { useLayoutEffect, useRef, useState, type FC, type RefObject } from "react";

import { prefersReducedMotion } from "@features/survey/ui/sheets/SurveySheetShell";

import { Md } from "../Md";
import { s, type ScreenProps } from "../types";
import { clamp, SCALE_WORDS } from "./profile-parts";

/** The desire lines in the order of C02-LINES-NAMES: towards a partner, towards others, on your own. */
const LINES = ["P", "O", "S"] as const;
const BAND = { low: 0, middle: 1, high: 2 } as const;
const ALIGN = ["text-left", "text-center", "text-right"];

const BODY = "text-[15px] leading-[23px] text-[#3f3a4d]";
const CLOSE = "font-serif text-[17px] italic leading-6 text-[#161021]";

/**
 * How far the myth has come in, 0 to 1: the board's script starts when its top passes three quarters
 * of the story's window and ends at 0.3 of it, or, on a page that stops scrolling sooner, at the
 * page's end. Whole at once with reduced motion.
 */
function useMythIn(box: RefObject<HTMLDivElement | null>): number {
  const [p, setP] = useState(1);
  useLayoutEffect(() => {
    const el = box.current?.closest<HTMLElement>("[role='region']");
    if (!el || prefersReducedMotion()) return;
    const look = () => {
      const view = el.clientHeight;
      const top = box.current!.getBoundingClientRect().top - el.getBoundingClientRect().top;
      const from = view * 0.75;
      const to = Math.max(view * 0.3, top - (el.scrollHeight - view - el.scrollTop));
      setP(to < from ? clamp((from - top) / (from - to), 0, 1) : 1);
    };
    look();
    el.addEventListener("scroll", look, { passive: true });
    window.addEventListener("resize", look);
    return () => {
      el.removeEventListener("scroll", look);
      window.removeEventListener("resize", look);
    };
  }, [box]);
  return p;
}

const mix = (from: string, to: string, t: number) =>
  `color-mix(in srgb, ${to} ${100 * t}%, ${from})`;

/**
 * Story 4 (board Report-Mia-04): the headline, the three desire lines on one scale, the "normal"
 * question and answer (C04-NORMAL-Q/A), the number sentence, the myth, which comes in as the reader
 * scrolls to it, the gap line and the closing box. A line the engine leaves out (other lines,
 * reassurance, gap, relationship) is not drawn (gen.py's p_ch4).
 */
const WhereYourDesireGoes: FC<ScreenProps> = ({ payload }) => {
  const { ch4, results } = payload.report;
  const names = s(payload, "C02-LINES-NAMES").split(" · ");
  const mythBox = useRef<HTMLDivElement>(null);
  const p = useMythIn(mythBox);
  /** The board's steps: 0 until `p` is `a`, 1 from `b` on. */
  const step = (a: number, b: number) => clamp((p - a) / (b - a), 0, 1);
  const mythLabel = s(payload, "C04-MYTH-LABEL");
  const [, myth, mythTrue] = ch4.myth;
  // The number of people goes in bold, as gen.py's num_html sets it: from the number to the end
  // of its sentence.
  const num = ch4.num.replace(/\b\d+\b[^.]*/, "**$&**");

  return (
    <div className="flex flex-col gap-3.5 [&_strong]:font-extrabold">
      <h1 className="font-serif text-[24px] font-semibold leading-[1.18] tracking-[-0.3px] text-[#161021] [text-wrap:balance]">
        {ch4.head}
      </h1>

      <div className="rounded-[18px] border border-[#e9e6ee] bg-white px-4 pb-3 pt-4 shadow-[0_2px_5px_rgba(20,15,33,0.05)]">
        <div
          role="img"
          aria-label={LINES.map((k, i) => `${names[i] ?? ""}: ${results.band5[k]}`).join(", ")}
          className="flex flex-col gap-5"
        >
          {LINES.map((k, i) => (
            <div key={k} className="flex flex-col gap-2.5">
              <div className="text-[14px] font-semibold text-[#161021]">{names[i]}</div>
              <div className="relative h-4">
                <div className="absolute inset-x-0 top-1.5 h-1 rounded-sm bg-[linear-gradient(90deg,#f3ecff_0%,#ddd0f7_50%,#bfaaf0_100%)]" />
                <div
                  data-line={k}
                  className="absolute top-0 -ml-2 h-4 w-4 rounded-full border-[2.5px] border-white bg-[#795fc8] shadow-[0_0_0_4px_rgba(121,95,200,0.18)]"
                  style={{ left: `${Math.min(97, Math.max(3, results.pct[k] ?? 50))}%` }}
                />
              </div>
              <div className="flex text-[12px]">
                {SCALE_WORDS.map((label, b) => (
                  <span
                    key={b}
                    className={`flex-1 ${ALIGN[b]} ${
                      b === BAND[results.band3[k] ?? "middle"]
                        ? "font-bold text-[#161021]"
                        : "text-[#6b6678]"
                    }`}
                  >
                    {label}
                  </span>
                ))}
              </div>
            </div>
          ))}
        </div>
      </div>

      <div className="flex flex-col gap-1.5">
        <h2 className="font-serif text-[18px] font-semibold leading-6 text-[#161021]">
          {ch4.normal_q}
        </h2>
        <Md as="p" text={ch4.normal_a} className={BODY} />
      </div>
      <Md as="p" text={ch4.others ? `${num} ${ch4.others}` : num} className={BODY} />
      <Md as="p" text={ch4.love ? `${ch4.changed} ${ch4.love}` : ch4.changed} className={BODY} />

      <div ref={mythBox} data-myth className="flex flex-col gap-2.5">
        {mythLabel && (
          <h2
            className="font-serif text-[18px] font-bold leading-[21.6px] tracking-[-0.01em] text-[#161021] [text-wrap:balance]"
            style={{ opacity: step(0, 0.15) }}
          >
            {mythLabel}
          </h2>
        )}
        <div
          className="flex items-start gap-3 border-t border-[#e9e6ee] py-3"
          style={{ opacity: step(0.05, 0.3) }}
        >
          <span
            aria-hidden
            className="flex h-6 w-6 flex-none items-center justify-center rounded-full bg-[#ebe8f0]"
          >
            <svg
              width="12"
              height="12"
              viewBox="0 0 24 24"
              fill="none"
              stroke="#8a8494"
              strokeWidth="3"
              strokeLinecap="round"
            >
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          </span>
          <p
            className="text-[15px] leading-[23px] text-[#6b6678]"
            style={{ color: mix("#3f3a4d", "#6b6678", step(0.3, 0.55)) }}
          >
            <span className="sr-only">Myth: </span>
            <Md text={myth} />
          </p>
        </div>
        <div
          className="flex items-start gap-3 border-y border-[#e9e6ee] py-3"
          style={{
            opacity: step(0.45, 0.75),
            transform: `translateY(${16 * (1 - step(0.45, 0.75))}px)`,
          }}
        >
          <span
            aria-hidden
            className="relative flex h-6 w-6 flex-none items-center justify-center rounded-full bg-[#ebe8f0]"
          >
            <span
              className="absolute inset-0 rounded-full bg-[linear-gradient(135deg,#fe6839_0%,#bf66d9_50%,#958ef6_100%)]"
              style={{ opacity: step(0.7, 0.95) }}
            />
            <svg
              width="12"
              height="12"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="3.2"
              strokeLinecap="round"
              strokeLinejoin="round"
              className="relative text-white"
              style={{ color: mix("#8a8494", "#ffffff", step(0.7, 0.95)) }}
            >
              <path d="M5 12.5l4.5 4.5L19 7.5" />
            </svg>
          </span>
          <p className={BODY}>
            <span className="sr-only">What’s true: </span>
            <Md text={mythTrue} />
          </p>
        </div>
      </div>

      {ch4.gap && <Md as="p" text={ch4.gap} className={BODY} />}

      <div className="flex flex-col gap-1.5 rounded-[18px] border-[1.5px] border-transparent px-4 py-3.5 [background:linear-gradient(#fff,#fff)_padding-box,linear-gradient(135deg,#fe6839_0%,#bf66d9_43%,#958ef6_100%)_border-box]">
        {ch4.rel && <Md as="p" text={ch4.rel} className={CLOSE} />}
        <Md as="p" text={ch4.bridge} className={CLOSE} />
      </div>
    </div>
  );
};

export default WhereYourDesireGoes;
