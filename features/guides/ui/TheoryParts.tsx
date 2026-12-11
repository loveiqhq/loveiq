"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import type { THEORY } from "@features/guides/content/body-confidence";
import { fill } from "./fill";
import { CARD_SHADOW, ROUND_BTN } from "./styles";
import { useSettledEvent } from "./track";
import { useScrollTabStop } from "./useScrollTabStop";
import { PHONE, useSwipeTrack } from "./useSwipeTrack";

type Copy = Pick<
  typeof THEORY,
  "navLabel" | "back" | "next" | "toPractices" | "prevPart" | "nextPart" | "part" | "slide"
>;

const ARROW = {
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 2,
  strokeLinecap: "round",
  strokeLinejoin: "round",
  "aria-hidden": true,
} as const;

const TO_PRACTICES =
  "inline-flex items-center min-h-[44px] box-content py-[10px] rounded-full bg-ap-ink text-white font-bold text-[15px] no-underline";

/**
 * The four parts of "Why it happens": the tabs pick a part (a column beside the card on wide
 * screens, a strip of pills on phones). Wider screens show one part with Back / Next under it;
 * phones swipe through the parts, with a pager and, on the last part, the way to the practices.
 */
export function TheoryParts({
  tabs,
  copy,
  parts,
}: {
  tabs: string[];
  copy: Copy;
  parts: ReactNode[];
}) {
  const [tab, setTab] = useState(0);
  const last = parts.length - 1;
  const root = useRef<HTMLDivElement>(null);
  const nav = useRef<HTMLElement>(null);
  const { ref: trackRef, glide } = useSwipeTrack(tab, setTab, root);
  useScrollTabStop(trackRef);
  /** A tab, Back / Next, a dot or an arrow: the part shows, and on phones the strip glides to it. */
  const show = (i: number) => {
    setTab(i);
    glide(i);
  };
  const nextButton = useRef<HTMLButtonElement>(null);
  const toPractices = useRef<HTMLAnchorElement>(null);
  /** Where focus goes once the Back or Next it was on has gone with the part. */
  const refocus = useRef<"next" | "practices" | null>(null);
  useEffect(() => {
    const to = refocus.current;
    refocus.current = null;
    if (to === "next") nextButton.current?.focus();
    if (to === "practices") toPractices.current?.focus();
  }, [tab]);
  useSettledEvent("theory_part_opened", tab, tab + 1);

  // On phones the pills run past the screen's edge: the part on show brings its pill into view,
  // at the pill's own snap place (after the row's 16px gutter), unless it shows whole already.
  useEffect(() => {
    const row = nav.current;
    const pill = row?.children[tab] as HTMLElement | undefined;
    if (!row || !pill || !window.matchMedia?.(PHONE).matches) return;
    const box = row.getBoundingClientRect();
    if (box.right <= box.left) return;
    const r = pill.getBoundingClientRect();
    const gutter = parseFloat(getComputedStyle(row).paddingLeft) || 0;
    if (r.left >= box.left + gutter - 1 && r.right <= box.right - gutter + 1) return;
    const left = row.scrollLeft + r.left - box.left - gutter;
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (typeof row.scrollTo === "function")
      row.scrollTo({ left, behavior: still ? "auto" : "smooth" });
    else row.scrollLeft = left;
  }, [tab]);

  return (
    <div
      ref={root}
      className="mt-[40px] grid grid-cols-[260px_minmax(0,1fr)] gap-[32px] items-start max-[900px]:grid-cols-1"
    >
      {/* scroll-padding-inline: a pill snaps after the row's 16px gutter, not flush against the
          screen's edge (the report's "lost left gutter", reportV3.css). */}
      <nav
        ref={nav}
        className="m-whynav flex flex-col gap-[6px] max-[640px]:flex-row max-[640px]:overflow-x-auto max-[640px]:gap-[8px] max-[640px]:-mx-[16px] max-[640px]:py-[8px] max-[640px]:px-[16px] max-[640px]:bg-ap-lilac max-[640px]:[scroll-snap-type:x_mandatory] max-[640px]:[scroll-padding-inline:16px]"
        aria-label={copy.navLabel}
      >
        {tabs.map((label, i) => {
          const on = tab === i;
          return (
            <button
              key={label}
              className={`flex items-center gap-[14px] text-left min-h-[60px] py-[12px] px-[16px] rounded-[18px] border text-ap-ink max-[640px]:flex-none max-[640px]:min-h-[46px] max-[640px]:py-[8px] max-[640px]:px-[14px] max-[640px]:rounded-full max-[640px]:[scroll-snap-align:start] max-[640px]:whitespace-nowrap ${on ? "bg-white border-white" : "bg-transparent border-[#16102117]"}`}
              type="button"
              onClick={() => show(i)}
              aria-current={on ? "step" : undefined}
            >
              <span
                className={`flex-none min-w-[28px] font-serif font-semibold text-[20px] ${on ? "text-[#a056b7]" : "text-ap-muted"}`}
              >
                {`0${i + 1}`}
              </span>
              <span className="font-bold text-[15px] leading-[1.35]">{label}</span>
            </button>
          );
        })}
      </nav>

      <div
        className={`min-w-0 bg-white rounded-[27px] p-[40px] flex flex-col gap-[28px] ${CARD_SHADOW} max-[640px]:bg-transparent max-[640px]:shadow-none max-[640px]:p-0 max-[640px]:rounded-none max-[640px]:gap-[16px]`}
      >
        <div className="m-wtrack" ref={trackRef} tabIndex={0}>
          {parts.map((part, i) => (
            <div
              key={i}
              className="m-wslide"
              role="group"
              aria-label={fill(copy.slide, { n: i + 1 })}
              data-on={tab === i}
            >
              {part}
            </div>
          ))}
        </div>

        <div className="flex flex-wrap justify-between items-center gap-[12px] pt-[20px] [border-top:1px_solid_#e9e6ee] max-[640px]:hidden">
          {tab > 0 && (
            <button
              className="inline-flex items-center gap-[6px] min-h-[40px] py-[8px] px-[16px] rounded-full border border-[#1610211f] bg-white text-ap-body font-semibold text-[14px]"
              type="button"
              onClick={(e) => {
                if (tab === 1 && e.currentTarget === document.activeElement)
                  refocus.current = "next";
                show(tab - 1);
              }}
            >
              <svg {...ARROW} width="14" height="14">
                <path d="M19 12H5M11 6l-6 6 6 6" />
              </svg>
              {copy.back}
              {tabs[tab - 1]}
            </button>
          )}
          {tab < last && (
            <button
              className="ml-auto inline-flex items-center gap-[8px] min-h-[44px] py-[10px] px-[20px] rounded-full border border-[#1610212e] bg-white text-ap-ink font-bold text-[15px]"
              ref={nextButton}
              type="button"
              onClick={(e) => {
                if (tab + 1 === last && e.currentTarget === document.activeElement)
                  refocus.current = "practices";
                show(tab + 1);
              }}
            >
              {copy.next}
              <span>{tabs[tab + 1]}</span>
              <svg {...ARROW} width="16" height="16">
                <path d="M5 12h14M13 6l6 6-6 6" />
              </svg>
            </button>
          )}
          {tab === last && (
            <a ref={toPractices} className={`ml-auto px-[20px] ${TO_PRACTICES}`} href="#practices">
              {copy.toPractices}
            </a>
          )}
        </div>

        <div className="hidden max-[640px]:flex items-center justify-center gap-[16px]">
          <button
            className={`w-[44px] h-[44px] text-ap-ink ${ROUND_BTN} ${tab > 0 ? "" : "opacity-[0.35]"}`}
            type="button"
            onClick={() => tab > 0 && show(tab - 1)}
            aria-label={copy.prevPart}
            aria-disabled={tab === 0}
          >
            <svg {...ARROW} width="18" height="18">
              <path d="M15 18l-6-6 6-6" />
            </svg>
          </button>
          <div className="flex items-center gap-[6px]">
            {tabs.map((label, i) => {
              const on = tab === i;
              return (
                <button
                  key={label}
                  className="w-[24px] h-[24px] p-0 border-0 bg-transparent inline-flex items-center justify-center"
                  type="button"
                  onClick={() => show(i)}
                  aria-label={fill(copy.part, { n: i + 1, label })}
                  aria-current={on ? "step" : undefined}
                >
                  <span
                    className={`block h-[8px] rounded-full motion-safe:[transition:width_.2s] ${on ? "w-[28px] bg-[#bf66d9]" : "w-[8px] bg-[#d8d3dc]"}`}
                  />
                </button>
              );
            })}
          </div>
          <button
            className={`w-[44px] h-[44px] text-ap-ink ${ROUND_BTN} ${tab < last ? "" : "opacity-[0.35]"}`}
            type="button"
            onClick={() => tab < last && show(tab + 1)}
            aria-label={copy.nextPart}
            aria-disabled={tab === last}
          >
            <svg {...ARROW} width="18" height="18">
              <path d="M9 18l6-6-6-6" />
            </svg>
          </button>
        </div>
        {tab === last && (
          <a
            className={`hidden max-[640px]:inline-flex self-center px-[22px] ${TO_PRACTICES}`}
            href="#practices"
          >
            {copy.toPractices}
          </a>
        )}
      </div>
    </div>
  );
}
