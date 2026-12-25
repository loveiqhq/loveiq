"use client";

/**
 * "What you can stop worrying about" (board Report-Mia-12-Stop-Worrying): the intro with the count
 * line, then each rule-out with its tick, which fills as the item scrolls up past 72% of the page
 * (all at once at the end, or with reduced motion), and the closing lines when there are reasons
 * (none for D0). Every word comes from the payload.
 */
import { useEffect, useRef, useState, type FC } from "react";

import { prefersReducedMotion } from "@features/survey/ui/sheets/SurveySheetShell";

import { Md } from "../Md";
import type { ScreenProps } from "../types";
import { titled } from "./reason-parts";

const PARA = "text-[15px] leading-[23px] text-[#3f3a4d] [text-wrap:pretty]";

const StopWorrying: FC<ScreenProps> = ({ payload }) => {
  const ch = payload.report.ch12;
  const list = useRef<HTMLUListElement>(null);
  const [seen, setSeen] = useState(1);

  useEffect(() => {
    const items = [...(list.current?.children ?? [])];
    if (prefersReducedMotion() || typeof IntersectionObserver === "undefined") {
      const frame = requestAnimationFrame(() => setSeen(items.length));
      return () => cancelAnimationFrame(frame);
    }
    // Whatever scrolls (the page or the story), an item counts once its top is above 72% of the
    // screen, and all of them once the last is wholly in view (a short list, the end of the page).
    const line = new IntersectionObserver(
      (entries) => {
        for (const e of entries)
          if (e.isIntersecting) setSeen((s) => Math.max(s, items.indexOf(e.target) + 1));
      },
      { rootMargin: "0px 0px -28% 0px" }
    );
    const end = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.intersectionRatio >= 0.98)) setSeen(items.length);
      },
      { threshold: 0.98 }
    );
    items.forEach((it) => line.observe(it));
    if (items.length) end.observe(items[items.length - 1]!);
    return () => {
      line.disconnect();
      end.disconnect();
    };
  }, []);

  // Nothing ruled out: the report has no such page.
  if (!ch || ch.skip) return null;
  // The boards draw the intro's second sentence a touch larger, the three kept together.
  const cut = ch.intro.indexOf(". ") + 1;
  return (
    <div className="flex flex-col gap-[22px]">
      <h1 className="font-serif text-[24px] font-semibold leading-[1.18] tracking-[-0.3px] text-[#161021] [text-wrap:balance]">
        <Md text={ch.head} />
      </h1>
      <p className={PARA}>
        {ch.intro.slice(0, cut)}&nbsp;
        <span className="text-[16px]">{ch.intro.slice(cut).trim()}&nbsp;</span>
        <Md text={ch.count} />
      </p>
      <ul ref={list} role="list" className="flex flex-col">
        {ch.items.map((text, k) => {
          const on = k < seen;
          const parts = titled(text);
          return (
            <li
              key={ch.item_ids[k] ?? k}
              className="flex gap-3.5 border-t border-[#e9e6ee] py-[18px]"
            >
              <span
                aria-hidden
                className={`flex h-[30px] w-[30px] flex-none items-center justify-center rounded-full border-[1.5px] transition-[border-color,transform] duration-[350ms] motion-reduce:transition-none ${
                  on
                    ? "scale-100 border-[#bf66d9] bg-gradient-to-br from-[#fe6839] via-[#bf66d9] to-[#958ef6]"
                    : "scale-[0.86] border-[#e2dde9] bg-white"
                }`}
              >
                <svg
                  width="15"
                  height="15"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke={on ? "#ffffff" : "#d6d0de"}
                  strokeWidth="3"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <path d="M5 12.5l4.5 4.5L19 7.5" />
                </svg>
              </span>
              <div className="flex min-w-0 flex-col gap-2.5">
                {parts && (
                  <h2 className="font-serif text-[18px] font-semibold leading-6 text-[#161021]">
                    {parts[0]}
                  </h2>
                )}
                <div
                  className={`flex items-baseline gap-2.5 transition-[opacity,transform] duration-500 motion-reduce:transition-none ${
                    on ? "translate-y-0 opacity-100" : "translate-y-2.5 opacity-25"
                  }`}
                >
                  <span
                    aria-hidden
                    className="h-[5px] w-[5px] flex-none -translate-y-0.5 rounded-full bg-[#795fc8]"
                  />
                  <Md
                    text={parts ? parts[1] : text}
                    className="text-[14px] leading-[1.55] text-[#3f3a4d]"
                  />
                </div>
              </div>
            </li>
          );
        })}
      </ul>
      {ch.close_fix && ch.close_2 && (
        <Md as="p" text={`${ch.close_fix} ${ch.close_2}`} className={PARA} />
      )}
    </div>
  );
};

export default StopWorrying;
