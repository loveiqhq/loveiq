"use client";

import { useState } from "react";
import type { QUICK_WINS } from "@features/guides/content/novelty-play";
import { fill } from "./fill";
import { RichText } from "./RichText";
import { BODY, H3 } from "./Theory";
import { CARD_SHADOW, GRAD_TEXT } from "./styles";
import { trackGuide } from "./track";

const CARD = `min-w-0 bg-white rounded-[27px] p-[36px] flex flex-col gap-[22px] ${CARD_SHADOW}`;
const LABEL = "text-[12px] font-bold text-ap-plum";
const LIST = "m-0 pl-[18px] list-disc flex flex-col gap-[6px] text-[14px] leading-[1.5]";
const SMALL = "m-0 text-[13px] leading-[1.6] text-ap-muted";

/**
 * "Not ready to start a full practice yet?" (#practices, under the cards), as "NP-Guide-desktop"
 * draws it: one small start outside the bedroom, and one inside it that suggests an idea. A part
 * of the routine shows its first idea; "Show me another" draws any idea but the one on show.
 */
export function QuickWins({
  copy,
  ideas,
}: {
  copy: typeof QUICK_WINS;
  ideas: Array<{ part: string; ideas: string[] }>;
}) {
  const [shown, setShown] = useState({ part: 0, idea: 0 });
  const { outside, inside } = copy;
  const current = ideas[shown.part]!;
  const show = (part: number, idea: number) => {
    setShown({ part, idea });
    trackGuide("quick_win", `${part + 1}-${idea + 1}`);
  };
  const another = () => {
    const part = Math.floor(Math.random() * ideas.length);
    const count = ideas[part]!.ideas.length;
    const idea = Math.floor(Math.random() * count);
    const same = part === shown.part && idea === shown.idea;
    show(part, same ? (idea + 1) % count : idea);
  };
  return (
    <>
      <div className="mt-[56px] max-w-[720px] flex flex-col gap-[8px]">
        <h3 className="m-0 font-serif font-medium text-[32px] leading-[1.2] text-ap-ink text-balance">
          {copy.title}
        </h3>
        <p className="m-0 text-[16px] leading-[1.7] text-ap-body">{copy.lead}</p>
      </div>
      <div className="g2 gap-[20px] items-stretch mt-[20px]">
        <article className={CARD}>
          <div className="flex flex-col gap-[8px]">
            <div className={LABEL}>{outside.label}</div>
            <h3 className={H3}>
              <RichText parts={outside.title} />
            </h3>
            <p className={BODY}>
              <RichText parts={outside.text} />
            </p>
          </div>
          <div className="g2 gap-[12px]">
            <div className="flex flex-col gap-[8px] p-[18px] rounded-[18px] bg-[#f5f6f8]">
              <div className="text-[13px] font-bold text-ap-muted">{outside.pleasant.title}</div>
              <ul className={`${LIST} text-ap-body`}>
                {outside.pleasant.items.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            </div>
            <div className="flex flex-col gap-[8px] p-[18px] rounded-[18px] bg-ap-lilac">
              <div className={`text-[13px] font-extrabold ${GRAD_TEXT}`}>
                {outside.exciting.title}
              </div>
              <ul className={`${LIST} text-ap-ink`}>
                {outside.exciting.items.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            </div>
          </div>
          <div className="grid grid-cols-3 gap-[10px] pt-[18px] border-0 border-t border-solid border-ap-line">
            {outside.stats.map((s) => (
              // 20px on phones: at the board's 28px "4 months" is wider than its column, which cuts it.
              <div key={s.figure} className="min-w-0 flex flex-col gap-[4px]">
                <span
                  className={`font-serif font-semibold text-[28px] max-[640px]:text-[20px] leading-none ${GRAD_TEXT}`}
                >
                  {s.figure}
                </span>
                <span className="text-[13px] leading-[1.4] text-ap-body">{s.text}</span>
              </div>
            ))}
          </div>
          <p className={SMALL}>{outside.source}</p>
        </article>

        <article className={CARD}>
          <div className="flex flex-col gap-[8px]">
            <div className={LABEL}>{inside.label}</div>
            <h3 className={H3}>
              <RichText parts={inside.title} />
            </h3>
            <p className={BODY}>{inside.text}</p>
          </div>
          <div className="flex flex-wrap gap-[6px]" role="group" aria-label={inside.partsLabel}>
            {ideas.map(({ part }, i) => (
              <button
                key={part}
                type="button"
                aria-pressed={i === shown.part}
                onClick={() => show(i, 0)}
                className={`min-h-[44px] py-[8px] px-[16px] rounded-full border font-bold text-[14px] ${i === shown.part ? "border-ap-ink bg-ap-ink text-white" : "border-[#e4e0ea] bg-white text-ap-body"}`}
              >
                {part}
              </button>
            ))}
          </div>
          <div
            aria-live="polite"
            className="flex-1 flex flex-col justify-center gap-[10px] min-h-[150px] p-[26px] rounded-[22px] bg-[#fbf3e2]"
          >
            <div className="text-[12px] font-bold text-[#7a4e12]">
              {fill(inside.tonight, { part: current.part })}
            </div>
            <p className="m-0 font-serif text-[23px] leading-[1.35] text-ap-ink text-balance">
              {current.ideas[shown.idea]}
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-[12px]">
            <button
              type="button"
              onClick={another}
              className="inline-flex items-center gap-[8px] min-h-[44px] py-[10px] px-[20px] rounded-full border-0 bg-ap-ink text-white font-bold text-[15px]"
            >
              <svg
                aria-hidden="true"
                width="18"
                height="18"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M16 3h5v5M4 20 21 3M21 16v5h-5M15 15l6 6M4 4l5 5" />
              </svg>
              {inside.another}
            </button>
            <span className="text-[13px] text-ap-muted">
              {fill(inside.count, { n: ideas.reduce((n, p) => n + p.ideas.length, 0) })}
            </span>
          </div>
          <p className={SMALL}>{inside.partner}</p>
        </article>
      </div>
    </>
  );
}
