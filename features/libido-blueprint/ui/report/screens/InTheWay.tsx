"use client";

/**
 * "What’s in the way" (board Report-Mia-13-Whats-In-The-Way; no page for D0): the reasons
 * together, numbered on one card, then the good news (headline and the reasons' clauses) with the
 * quiet link to the next step page once the payload sends its words (C13-TEASER). Every word comes
 * from the payload but the card's label, "The good news", the library's slot name.
 */
import { useId, type FC } from "react";

import { track } from "@features/analytics/client";
import { GRADIENT_RING } from "@features/survey/ui/sheets/parts";

import { Md } from "../Md";
import { s, type ScreenProps } from "../types";
import { titled } from "./reason-parts";

const InTheWay: FC<ScreenProps> = ({ payload, screen, go }) => {
  const id = useId();
  const ch = payload.report.ch13;
  if (!ch) return null;
  const teaser = s(payload, "C13-TEASER");
  return (
    <div className="flex flex-col gap-[22px] px-0.5">
      <h1 className="font-serif text-[24px] font-semibold leading-[1.18] tracking-[-0.3px] text-[#161021] [text-wrap:balance]">
        <Md text={ch.head} />
      </h1>
      <Md
        as="p"
        text={ch.intro}
        className="text-[15px] leading-[23px] text-[#3f3a4d] [text-wrap:pretty]"
      />
      <ol
        role="list"
        className="flex flex-col gap-3.5 rounded-[20px] border border-[#e9e6ee] bg-white p-4 shadow-[0_2px_5px_rgba(20,15,33,0.05)]"
      >
        {ch.lines.map((line, k) => {
          const parts = titled(line);
          return (
            <li key={k} className="flex items-start gap-3">
              <span
                aria-hidden
                className="flex h-6 w-6 flex-none items-center justify-center rounded-full border-2 border-transparent text-[11px] font-bold text-[#795fc8]"
                style={GRADIENT_RING}
              >
                {k + 1}
              </span>
              <span className="flex min-w-0 flex-col gap-0.5">
                {parts && (
                  <span className="text-[14.5px] font-bold leading-[1.35] text-[#161021]">
                    {parts[0]}
                  </span>
                )}
                <Md
                  text={parts ? parts[1] : line}
                  className="text-[13.5px] leading-[1.5] text-[#3f3a4d]"
                />
              </span>
            </li>
          );
        })}
      </ol>
      <section
        aria-labelledby={id}
        className="flex flex-col gap-2.5 rounded-[20px] border-2 border-transparent p-[18px]"
        style={{
          background:
            "linear-gradient(#fff, #fff) padding-box, linear-gradient(135deg, #fe6839 0%, #bf66d9 43%, #958ef6 100%) border-box",
        }}
      >
        <p className="text-[10px] font-bold uppercase leading-[14px] tracking-[0.8px] text-[#5f6675]">
          The good news
        </p>
        <h2 id={id} className="font-serif text-[19px] font-semibold leading-[25px] text-[#161021]">
          <Md text={ch.gn_head} />
        </h2>
        <Md as="p" text={ch.gn_body} className="text-[14.5px] leading-[1.55] text-[#3f3a4d]" />
        {teaser && (
          <button
            type="button"
            onClick={() => {
              track("libido_report_next_step_link", { screen: screen.key });
              go("next_step");
            }}
            className="mt-1.5 self-center text-[13px] font-semibold italic leading-[18px] text-[#6b6678] focus-visible-ring"
          >
            {teaser}
          </button>
        )}
      </section>
    </div>
  );
};

export default InTheWay;
