import type { FC } from "react";

import { Md } from "../Md";
import type { ScreenProps } from "../types";

/**
 * Story 5 (board Report-Mia-05): the head and intro (C05-HEAD/INTRO, for the reasons or for D0),
 * one locked line per reason the full report explains, and the closing line (C05-CLOSE).
 */
const Teaser: FC<ScreenProps> = ({ payload }) => {
  const { ch5 } = payload.report;
  return (
    <div className="flex flex-col gap-3.5 px-0.5 pb-2">
      <h1 className="font-serif text-[24px] font-semibold leading-[1.18] tracking-[-0.3px] text-[#161021] [text-wrap:balance]">
        {ch5.head}
      </h1>
      <Md
        as="p"
        text={ch5.intro}
        className="text-[15px] leading-[23px] text-[#3f3a4d] [text-wrap:pretty]"
      />
      {/* role="list": Safari drops a list's role once its bullets are styled away. */}
      <ul role="list">
        {ch5.lines.map((line, i) => (
          <li key={i} className="flex items-center gap-3 border-t border-[#e9e6ee] py-3">
            <span
              aria-hidden
              className="flex h-6 w-6 flex-none items-center justify-center rounded-full bg-[linear-gradient(135deg,#fe6839_0%,#bf66d9_50%,#958ef6_100%)]"
            >
              <svg
                width="12"
                height="12"
                viewBox="0 0 24 24"
                fill="none"
                stroke="#ffffff"
                strokeWidth="2.4"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <rect x="3" y="11" width="18" height="11" rx="2" />
                <path d="M7 11V7a5 5 0 0 1 10 0v4" />
              </svg>
            </span>
            <Md text={line} className="text-[15px] font-bold leading-[21px] text-[#161021]" />
          </li>
        ))}
      </ul>
      <div className="rounded-[18px] border-[1.5px] border-transparent px-4 py-3.5 [background:linear-gradient(#fff,#fff)_padding-box,linear-gradient(135deg,#fe6839_0%,#bf66d9_43%,#958ef6_100%)_border-box]">
        <Md
          as="p"
          text={ch5.close}
          className="font-serif text-[17px] italic leading-6 text-[#161021] [text-wrap:pretty]"
        />
      </div>
    </div>
  );
};

export default Teaser;
