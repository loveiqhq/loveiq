"use client";

/**
 * Parts of the reason pages and chapters 12 and 13: the "**Title.** Body" split, the meter and
 * Mark's diagram for "Familiar, not faded" (board Report-Mia-10-R2-D7). Every word comes from the
 * payload; a design text it doesn't send yet (C09-METER-*, C09-D7-DIAG-*) is left out.
 */
import { useId, type FC } from "react";

import { Md } from "../Md";

/** The boards' gradient ring around white. */
export const RING =
  "[background:linear-gradient(#fff,#fff)_padding-box,linear-gradient(135deg,#fe6839_0%,#bf66d9_50%,#958ef6_100%)_border-box]";

/** A library line set as "**Title.** Body": the title without its full stop, then the body. */
export const titled = (text: string): [string, string] | null => {
  const m = /^\*\*(.+?)\.\*\*\s+([\s\S]*)$/.exec(text);
  return m ? [m[1]!, m[2]!] : null;
};

/**
 * The meter (Mia's reason boards): the label, a pale-to-violet track with the reader's dot at
 * Medium (partly) or High (clearly), and the three level words under it, the reader's in bold.
 * `words` are Low, Medium and High as the payload has them; a screen reader hears "label, level",
 * from the words themselves: an aria-value attribute would reach Clarity past the report's mask.
 */
export const Meter: FC<{ label: string; at: 1 | 2; words: string[] }> = ({ label, at, words }) => (
  <div className="flex flex-col rounded-[20px] border border-[#e9e6ee] bg-white px-4 py-3.5 shadow-[0_2px_5px_rgba(20,15,33,0.05)]">
    <p className="font-serif text-[18px] font-bold leading-[21.6px] text-[#161021] [text-wrap:balance]">
      <Md text={label} />
    </p>
    <div aria-hidden className="relative mt-3 h-4">
      <span className="absolute inset-x-0 top-1.5 h-1 rounded-sm bg-gradient-to-r from-[#f3ecff] via-[#ddd0f7] to-[#bfaaf0]" />
      <span
        className="absolute top-0 -ml-2 h-4 w-4 rounded-full border-[2.5px] border-white bg-[#795fc8] shadow-[0_0_0_4px_rgba(121,95,200,0.18)]"
        style={{ left: `${((2 * at + 1) * 100) / 6}%` }}
      />
    </div>
    <div className="mt-2.5 flex text-[12px]">
      {words.map((w, k) => (
        <span
          key={k}
          aria-hidden={k !== at || undefined}
          className={`flex-1 ${["text-left", "text-center", "text-right"][k]} ${
            k === at ? "font-bold text-[#161021]" : "text-[#6b6678]"
          }`}
        >
          {w}
        </span>
      ))}
    </div>
  </div>
);

// Mark's curves (boards Report-Mia-10-R2-D7 and Report-Clara-11-R3-D7, viewBox 341 × 170), sampled
// at 101 points from x 8 to 333: desire settles as things grow familiar, and familiarity rises.
const X = (i: number) => 8 + 3.25 * i;
const path = (y: (x: number) => number) =>
  `M${Array.from({ length: 101 }, (_, i) => `${X(i).toFixed(1)} ${y(X(i)).toFixed(1)}`).join(" L")}`;
const DESIRE = path((x) => 106 - 80.2 * Math.exp(-(x - 8) / 52));
const FAMILIAR = path((x) => 33 + 84.8 * Math.exp(-(x - 8) / 97.3));

const LABEL = { fontSize: 10.5, fontWeight: 700 } as const;
const AXIS = { fontSize: 10, fontWeight: 500, fill: "#6b6678" } as const;

/**
 * "Familiar, not faded": the diagram's title (C09-D7-DIAG), the curves, and, once the payload sends
 * them, the axis words and the caption (C09-D7-DIAG-CAP1). The library also has a button that adds
 * new experiences and three more captions; the boards draw neither. The curve's own label is the
 * reason's meter label (Familiarity). "Desire" is the board's chart label, not a library row.
 */
export const D7Diagram: FC<{ title: string; curve: string; axis: string; caption: string }> = ({
  title,
  curve,
  axis,
  caption,
}) => {
  const uid = useId().replace(/[^\w-]/g, "");
  const [newLove, firstMonths, yearsTogether] = axis ? axis.split(" · ") : [];
  return (
    <div className="flex flex-col gap-3 rounded-[20px] border border-[#e9e6ee] bg-white p-4 shadow-[0_2px_5px_rgba(20,15,33,0.05)]">
      <p id={`${uid}-t`} className="font-serif text-[18px] font-bold leading-[23px] text-[#161021]">
        <Md text={title} />
      </p>
      <svg
        viewBox="0 0 341 170"
        role="img"
        aria-labelledby={`${uid}-t`}
        aria-describedby={caption ? `${uid}-c` : undefined}
        className="block w-full overflow-visible font-sans"
      >
        <defs>
          <linearGradient id={`${uid}-a`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#ddd0f7" stopOpacity="0.7" />
            <stop offset="1" stopColor="#f3ecff" stopOpacity="0" />
          </linearGradient>
        </defs>
        <line x1="8" y1="132" x2="333" y2="132" stroke="#e9e6ee" strokeWidth="1.5" />
        <line x1="8" y1="8" x2="8" y2="132" stroke="#e9e6ee" strokeWidth="1.5" />
        <rect x="8" y="8" width="97" height="124" fill="#795fc8" fillOpacity="0.06" rx="4" />
        {newLove && (
          <text x="14" y="21" fill="#795fc8" {...LABEL}>
            {newLove}
          </text>
        )}
        <path d={`${DESIRE} L333 132 L8 132 Z`} fill={`url(#${uid}-a)`} />
        <path
          d={FAMILIAR}
          fill="none"
          stroke="#bfaaf0"
          strokeWidth="2.5"
          strokeDasharray="1 6"
          strokeLinecap="round"
        />
        <text x="333" y="26.9" textAnchor="end" fill="#6b6678" {...LABEL}>
          {curve}
        </text>
        <path
          d={DESIRE}
          fill="none"
          stroke="#795fc8"
          strokeWidth="3"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        {firstMonths && (
          <text x="8" y="150" {...AXIS}>
            {firstMonths}
          </text>
        )}
        {yearsTogether && (
          <text x="333" y="150" textAnchor="end" {...AXIS}>
            {yearsTogether}
          </text>
        )}
        <text
          transform="rotate(-90)"
          x="-73"
          y="-3"
          className="font-[Manrope,system-ui]"
          textAnchor="middle"
          fontSize="11"
          fontWeight="700"
          fill="#161021"
        >
          Desire <tspan fill="#795fc8">→</tspan>
        </text>
      </svg>
      {caption && (
        <p id={`${uid}-c`} className="text-[13.5px] leading-[1.5] text-[#3f3a4d]">
          <Md text={caption} />
        </p>
      )}
    </div>
  );
};
