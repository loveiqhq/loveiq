"use client";

import { useEffect, useState } from "react";
import { ScrollStrip } from "./ScrollStrip";
import type { FOR_YOU } from "@features/guides/content/body-confidence";
import type { TypicalRow } from "@features/guides/content/body-confidence-lists";
import { fill } from "./fill";

type Copy = Pick<
  typeof FOR_YOU,
  "typicalTitle" | "typicalHint" | "typicalHintPhone" | "showLess" | "more" | "expand" | "collapse"
>;

/** Each kind of row's chips, as the board colours them. */
const CHIP: Record<TypicalRow["kind"], string> = {
  grey: "bg-ap-track text-ap-body",
  quote: "bg-ap-lilac text-ap-ink font-serif italic",
  gold: "bg-[#fbf3e2] text-[#7a4e12]",
};

/**
 * How wide a row's chips may run, and how wide a chip is. The board measures with the page's
 * fonts (a canvas) at the window's width; until the browser can, the server and the first paint
 * use its own fallback (8px a letter, a 1280px window), so both render the same.
 */
type Measure = { budget: number; width: (text: string, font: string) => number };
const fallback = (vw: number): Measure => ({
  budget: vw > 720 ? Math.min(vw - 64, 1056) - 2 - 300 - 98 : vw - 32 - 2 - 98,
  width: (text) => text.length * 8,
});

function useMeasure(): Measure {
  const [m, setM] = useState<Measure>(() => fallback(1280));
  useEffect(() => {
    const ctx = document.createElement("canvas").getContext("2d");
    const update = () => {
      const base = fallback(window.innerWidth);
      if (!ctx) return setM(base);
      setM({
        budget: base.budget,
        width: (text, font) => {
          ctx.font = font;
          return ctx.measureText(text).width;
        },
      });
    };
    update();
    void document.fonts?.ready.then(update);
    window.addEventListener("resize", update);
    return () => window.removeEventListener("resize", update);
  }, []);
  return m;
}

/** How many chips fit on `lines` lines with "+N more" after them (the board's fitCount). */
function fitCount(chips: string[], font: string, lines: number, more: string, m: Measure) {
  const w = chips.map((c) => m.width(c, font) * 1.06 + 34);
  const fits = (k: number) => {
    let line = 1;
    let x = 0;
    const items = w.slice(0, k);
    const rest = chips.length - k;
    if (rest > 0) items.push(m.width(fill(more, { n: rest }), "700 14px Manrope") * 1.06 + 30);
    for (const item of items) {
      const width = Math.min(item, m.budget);
      const add = (x ? 10 : 0) + width;
      if (x + add > m.budget) {
        line++;
        x = width;
      } else x += add;
    }
    return line <= lines;
  };
  let k = chips.length;
  while (k > 1 && !fits(k)) k--;
  return k;
}

const CHEVRON = <path d="M6 9l6 6 6-6" />;

/**
 * "Typical for this challenge": on wider screens each row shows the chips that fit (two lines for
 * the first row, one for the rest) and opens to all; on phones each row is a button that opens a
 * swipeable strip of chips, the first open from the start.
 */
export function TypicalRows({ rows, copy }: { rows: TypicalRow[]; copy: Copy }) {
  const [open, setOpen] = useState<Record<number, boolean>>({});
  const [openPhone, setOpenPhone] = useState<Record<number, boolean>>({ 0: true });
  const m = useMeasure();

  return (
    <>
      <div className="flex flex-wrap justify-between items-baseline gap-y-[4px] gap-x-[12px] pt-[20px] px-[26px] pb-[10px] [border-top:1px_solid_#ece8f1]">
        <span className="text-[15px] font-bold text-ap-ink">{copy.typicalTitle}</span>
        <span className="text-[13px] text-ap-muted max-[640px]:hidden">{copy.typicalHint}</span>
        <span className="text-[13px] text-ap-muted hidden max-[640px]:inline">
          {copy.typicalHintPhone}
        </span>
      </div>

      <div className="max-[640px]:hidden">
        {rows.map((row, ri) => {
          const isOpen = !!open[ri];
          const font = row.kind === "quote" ? "italic 15px Lora" : "15px Manrope";
          const nFit = fitCount(row.chips, font, ri === 0 ? 2 : 1, copy.more, m);
          const shown = isOpen ? row.chips : row.chips.slice(0, nFit);
          const hasMore = isOpen ? row.chips.length > 1 : row.chips.length > nFit;
          const toggle = () => setOpen((o) => ({ ...o, [ri]: !o[ri] }));
          return (
            <div key={row.title} className={`trow ${ri ? "border-t border-ap-line" : ""}`}>
              <div className="flex flex-col gap-[2px] py-[20px] px-[26px] bg-ap-ground text-ap-ink">
                <span className="font-bold text-[16px]">{row.title}</span>
                <span className="text-[14px] text-ap-muted">{row.sub}</span>
              </div>
              <div className="relative pt-[18px] pr-[72px] pb-[18px] pl-[26px] flex flex-wrap gap-[10px] items-center content-center">
                <button
                  className="absolute top-[16px] right-[20px] w-[40px] h-[40px] p-0 rounded-full border border-[#1610211f] bg-white inline-flex items-center justify-center"
                  type="button"
                  onClick={toggle}
                  aria-expanded={isOpen}
                  aria-label={fill(isOpen ? copy.collapse : copy.expand, { title: row.title })}
                >
                  <svg
                    className={`motion-safe:[transition:transform_.2s] ${isOpen ? "rotate-180" : ""}`}
                    width="18"
                    height="18"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="#6b5b95"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    {CHEVRON}
                  </svg>
                </button>
                {shown.map((c) => (
                  <span
                    key={c}
                    className={`py-[9px] px-[16px] rounded-full text-[15px] leading-[1.3] ${CHIP[row.kind]}`}
                  >
                    {c}
                  </span>
                ))}
                {hasMore && (
                  <button
                    className="py-[8px] px-[14px] rounded-full [border:1px_dashed_#c3bbd8] bg-white text-[14px] font-bold text-ap-plum"
                    type="button"
                    onClick={toggle}
                    aria-expanded={isOpen}
                  >
                    {isOpen ? copy.showLess : fill(copy.more, { n: row.chips.length - nFit })}
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* Mark, 4 Dec: back to the rows as toggles, as his phone board draws them (every row open,
          tried on 3 Dec, went). The space under an open row's strip is the row's own padding: the
          board's margin collapsed out of the row, leaving a white band above the next row's line. */}
      <div className="hidden max-[640px]:block">
        {rows.map((row, ri) => {
          const isOpen = !!openPhone[ri];
          return (
            <div
              key={row.title}
              className={`${ri ? "border-t border-ap-line" : ""} ${isOpen ? "bg-[#faf8fd] pb-[14px]" : "bg-white"}`}
            >
              <button
                className="w-full flex items-center justify-between gap-[12px] min-h-[64px] py-[14px] px-[20px] box-border border-0 bg-transparent text-left text-ap-ink"
                type="button"
                onClick={() => setOpenPhone((o) => ({ ...o, [ri]: !o[ri] }))}
                aria-expanded={isOpen}
              >
                <span className="flex flex-col gap-[2px] min-w-0">
                  <span className="font-bold text-[16px]">{row.title}</span>
                  <span className="text-[13px] text-ap-muted">{row.sub}</span>
                </span>
                <span
                  className="flex-none w-[32px] h-[32px] box-content rounded-full border border-[#1610211f] bg-white inline-flex items-center justify-center"
                  aria-hidden="true"
                >
                  <svg
                    className={`motion-safe:[transition:transform_.2s] ${isOpen ? "rotate-180" : ""}`}
                    width="16"
                    height="16"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="#6b5b95"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    {CHEVRON}
                  </svg>
                </span>
              </button>
              {isOpen && (
                <div className="mx-[12px] py-[12px] rounded-[16px] bg-white border border-[#ece6f5]">
                  <ScrollStrip
                    label={row.title}
                    className="m-swipe flex gap-[8px] overflow-x-auto [scroll-snap-type:x_mandatory] [scroll-padding:0_12px] px-[12px]"
                  >
                    {row.chips.map((c) => (
                      <span
                        key={c}
                        className={`flex-[0_0_72%] box-border py-[10px] px-[14px] rounded-[12px] text-[14px] leading-[1.4] flex items-center [scroll-snap-align:start] ${CHIP[row.kind]}`}
                      >
                        {c}
                      </span>
                    ))}
                  </ScrollStrip>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </>
  );
}
