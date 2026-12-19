"use client";

/**
 * Stories 7 and 8 (boards Report-Mia-07-Turn-Ons, Report-Mia-08-Turn-Offs): the chapter's head and
 * intro, then one tile per source in the engine's order, strongest first. A tile shows its icon, its
 * name and where the reader sits on the scale (the knob at their percentile); opened, the scale's
 * labels, the source line, the strongest kind or the close-second sentence, two research lines and
 * the pointer. One tile is open at a time, the first to start, as on the board at rest; the board
 * opens them as the page scrolls, here a tap does. Every word comes from the payload.
 */
import { useId, useRef, useState, type FC, type ReactNode } from "react";
import { flushSync } from "react-dom";

import { track } from "@features/analytics/client";
import { prefersReducedMotion } from "@features/survey/ui/sheets/SurveySheetShell";

import { Md } from "../Md";
import { s, type ScreenProps } from "../types";

type Box = NonNullable<ScreenProps["payload"]["report"]["ch7"]>["boxes"][number];

/** The board's slider labels (design.py), not Text Library rows; the reader's band is in bold. */
const SCALE = ["Less", "Average", "More"];
/** The same three for a screen reader, after the percentile. */
const SAY = ["less than most", "average", "more than most"];
const LEVEL = { low: 0, middle: 1, high: 2 } as const;

const ORDINAL = new Intl.PluralRules("en", { type: "ordinal" });
const SUFFIX: Partial<Record<Intl.LDMLPluralRule, string>> = { one: "st", two: "nd", few: "rd" };
const ordinal = (n: number) => `${n}${SUFFIX[ORDINAL.select(n)] ?? "th"}`;

/** The board's icon per source, on its 34 × 34 grid. */
const ICON: Record<Box["src"], ReactNode> = {
  A1: (
    <>
      <path d="M9 22c-3 0-5-2.2-5-5 0-2.5 1.8-4.5 4.2-4.9C9 8.6 11.8 6 15.2 6c3 0 5.6 2 6.5 4.8 3 .2 5.3 2.7 5.3 5.7 0 3.1-2.5 5.5-5.6 5.5H9z" />
      <circle cx="10" cy="27.5" r="1.8" fill="#795fc8" stroke="none" />
      <circle cx="6" cy="31" r="1.2" fill="#795fc8" stroke="none" />
    </>
  ),
  A2: (
    <>
      <circle cx="12" cy="13" r="5" />
      <circle cx="23" cy="13" r="5" />
      <path d="M4 30c0-4.5 3.6-8 8-8 2.2 0 4.2.9 5.5 2.3M31 30c0-4.5-3.6-8-8-8-2.2 0-4.2.9-5.5 2.3" />
    </>
  ),
  A3: (
    <path d="M4 11h6c6 0 9 13 15 13h5M26 20l4 4-4 4M4 24h6c2.2 0 3.9-1.6 5.3-3.6M19.7 14.6C21.1 12.6 22.8 11 25 11h5M26 7l4 4-4 4" />
  ),
  B1: (
    <>
      <path d="M8 29v-5.5C5.6 21.6 4 18.6 4 15.3 4 9 9.4 4 16 4s12 5 12 11.3c0 1.3-.2 2.4-.6 3.5L30 23h-3v3.5c0 1.4-1.1 2.5-2.5 2.5H20" />
      <path d="M12.5 15.5c0-2 1.6-3.5 3.5-3.5s3.5 1.5 3.5 3.5-1.6 3.5-3.5 3.5c-1 0-1.8-.8-1.8-1.8s.8-1.7 1.8-1.7" />
    </>
  ),
  B2: (
    <>
      <path d="M3 12c3.5-5 7-5 10.5 0s7 5 10.5 0 5-4 7-2" />
      <path d="M3 24c3.5 5 7 5 10.5 0s7-5 10.5 0 5 4 7 2" strokeDasharray="0.1 4.6" />
    </>
  ),
  B3: (
    <>
      <path d="M17 4l11 4v8c0 7-4.7 12.3-11 14-6.3-1.7-11-7-11-14V8l11-4z" />
      <path d="M12.5 17l3.2 3.2 6-6.4" />
    </>
  ),
};

export const Tiles: FC<ScreenProps & { ch: "ch7" | "ch8" }> = ({ payload, screen, ch }) => {
  const [open, setOpen] = useState(0);
  const heads = useRef<(HTMLButtonElement | null)[]>([]);
  const id = useId();
  const chapter = payload.report[ch];
  if (!chapter) return null;
  // "What stands out for you" (both chapters); "" while the payload doesn't send it.
  const kindLabel = s(payload, "C07-KIND-LABEL");

  const toggle = (k: number, b: Box) => {
    const opening = open !== k;
    flushSync(() => setOpen(opening ? k : -1));
    // Closing the open tile above moves this one up: keep it in view (the board glides the stack).
    heads.current[k]?.scrollIntoView({
      block: "nearest",
      behavior: prefersReducedMotion() ? "auto" : "smooth",
    });
    track("libido_report_tile", { screen: screen.key, source: b.src, index: k + 1, open: opening });
  };

  return (
    <div className="flex flex-col gap-3">
      <div>
        <Md
          as="h1"
          text={chapter.head}
          className="font-serif text-[24px] font-semibold leading-[1.18] tracking-[-0.3px] text-[#161021] [text-wrap:balance]"
        />
        <Md
          as="p"
          text={chapter.intro}
          className="mt-1.5 text-[13.5px] leading-[1.45] text-[#6b6678] [text-wrap:pretty]"
        />
      </div>
      {/* A tap inside a tile never turns the story (the board's tiles are buttons, whole). Long
          words break rather than spill at a big page zoom (200% on a phone is ~195px wide). */}
      <ol role="list" data-no-tap className="flex flex-col gap-3.5 [overflow-wrap:anywhere]">
        {chapter.boxes.map((b, k) => {
          const on = open === k;
          const level = LEVEL[b.band];
          return (
            <li key={b.src} className="rounded-[20px] border border-[#e9e6ee] bg-white shadow-ap">
              <h2>
                <button
                  ref={(el) => {
                    heads.current[k] = el;
                  }}
                  type="button"
                  aria-expanded={on}
                  aria-controls={`${id}-${k}`}
                  onClick={() => toggle(k, b)}
                  className="flex w-full scroll-mt-3 flex-col gap-3.5 rounded-[20px] px-4 py-3.5 text-left outline-none focus-visible:outline-[#795fc8]"
                >
                  <span className="flex items-center gap-2.5">
                    <span
                      aria-hidden
                      className="flex h-9 w-9 flex-none items-center justify-center rounded-[13px] bg-[#f3ecff] max-[240px]:hidden"
                    >
                      <svg
                        width="22"
                        height="22"
                        viewBox="0 0 34 34"
                        fill="none"
                        stroke="#795fc8"
                        strokeWidth="2.2"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      >
                        {ICON[b.src]}
                      </svg>
                    </span>
                    <span
                      className={`min-w-0 flex-1 font-serif font-bold leading-[1.25] text-[#161021] ${k === 0 ? "text-[16px]" : "text-[15px]"}`}
                    >
                      {b.name}
                      <span className="sr-only">{`: ${ordinal(b.pct)} percentile, ${SAY[level]}`}</span>
                    </span>
                    <svg
                      aria-hidden
                      width="16"
                      height="16"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="#6b6678"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      className={`flex-none transition-transform duration-200 motion-reduce:transition-none ${on ? "rotate-180" : ""}`}
                    >
                      <path d="M6 9l6 6 6-6" />
                    </svg>
                  </span>
                  {/* The scale: the knob at the reader's percentile, kept on the track. */}
                  <span aria-hidden className="relative mb-0.5 block h-4">
                    <span className="absolute inset-x-0 top-1.5 h-1 rounded-[2px] bg-[linear-gradient(90deg,#f3ecff_0%,#ddd0f7_50%,#bfaaf0_100%)]" />
                    <span
                      className="absolute top-0 -ml-2 h-4 w-4 rounded-full border-[2.5px] border-white bg-[#795fc8] shadow-[0_0_0_4px_rgba(121,95,200,0.18)]"
                      style={{ left: `clamp(8px, ${b.pct}%, calc(100% - 8px))` }}
                    />
                  </span>
                </button>
              </h2>
              <div
                id={`${id}-${k}`}
                hidden={!on}
                className="px-4 pb-3.5 motion-safe:animate-expert-phone-in"
              >
                <div className="flex flex-col gap-3.5">
                  <span aria-hidden className="grid grid-cols-[1fr_auto_1fr] text-[12px]">
                    {SCALE.map((word, i) => (
                      <span
                        key={word}
                        className={`${["text-left", "text-center", "text-right"][i]} ${
                          i === level ? "font-bold text-[#161021]" : "text-[#6b6678]"
                        }`}
                      >
                        {word}
                      </span>
                    ))}
                  </span>
                  <Md
                    as="p"
                    text={b.src_line}
                    className="text-[14px] leading-[1.5] text-[#3f3a4d]"
                  />
                  <div className="flex gap-3">
                    <span aria-hidden className="w-[3px] flex-none rounded-[3px] bg-[#9d8ad7]" />
                    <div className="flex flex-col gap-1.5">
                      {kindLabel && (
                        <h3 className="font-serif text-[18px] font-bold leading-[21.6px] tracking-[-0.01em] text-[#161021] [text-wrap:balance]">
                          {kindLabel}
                        </h3>
                      )}
                      <Md
                        as="p"
                        text={b.kind_text}
                        className="text-[14px] leading-[1.5] text-[#161021]"
                      />
                    </div>
                  </div>
                  <ul role="list" className="flex flex-col gap-2">
                    {b.research.map((line, i) => (
                      <li key={i} className="flex items-baseline gap-2.5">
                        <span
                          aria-hidden
                          className="h-[5px] w-[5px] flex-none -translate-y-0.5 rounded-full bg-[#795fc8]"
                        />
                        <Md text={line} className="text-[13.5px] leading-[1.5] text-[#3f3a4d]" />
                      </li>
                    ))}
                  </ul>
                  <Md
                    as="p"
                    text={b.pointer}
                    className="rounded-[14px] border-2 border-transparent px-3.5 py-3 font-serif text-[15px] italic leading-[22px] text-[#161021] [background:linear-gradient(#fff,#fff)_padding-box,linear-gradient(135deg,#fe6839_0%,#bf66d9_43%,#958ef6_100%)_border-box]"
                  />
                </div>
              </div>
            </li>
          );
        })}
      </ol>
    </div>
  );
};
