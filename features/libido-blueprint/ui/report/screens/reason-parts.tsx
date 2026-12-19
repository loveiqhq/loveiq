"use client";

/**
 * Parts of the reason pages and chapters 12 and 13: the "**Title.** Body" split, the meter and
 * Mark's diagram for "Familiar, not faded" (board Report-Mia-10-R2-D7). Every word comes from the
 * payload; a design text it doesn't send yet (C09-METER-*, C09-D7-DIAG-*) is left out.
 */
import { useId, useState, type FC } from "react";

import { track } from "@features/analytics/client";

import { Md } from "../Md";

/** A library line set as "**Title.** Body": the title without its full stop, then the body. */
export const titled = (text: string): [string, string] | null => {
  const m = /^\*\*(.+?)\.\*\*\s+([\s\S]*)$/.exec(text);
  return m ? [m[1]!, m[2]!] : null;
};

/**
 * The meter (Mia's reason boards): the label, a pale-to-violet track with the reader's dot at
 * Medium (partly) or High (clearly), and the three level words under it, the reader's in bold.
 * `words` are Low, Medium and High as the payload has them; a screen reader hears "label, level".
 */
export const Meter: FC<{ label: string; at: 1 | 2; words: string[] }> = ({ label, at, words }) => {
  const id = useId();
  return (
    <div className="flex flex-col rounded-[20px] border border-[#e9e6ee] bg-white px-4 py-3.5 shadow-[0_2px_5px_rgba(20,15,33,0.05)]">
      <p id={id} className="font-serif text-[18px] font-bold leading-[21.6px] text-[#161021]">
        <Md text={label} />
      </p>
      <div
        role="meter"
        aria-labelledby={id}
        aria-valuemin={0}
        aria-valuemax={2}
        aria-valuenow={at}
        aria-valuetext={words[at]}
        className="relative mt-3 h-4"
      >
        <span className="absolute inset-x-0 top-1.5 h-1 rounded-sm bg-gradient-to-r from-[#f3ecff] via-[#ddd0f7] to-[#bfaaf0]" />
        <span
          className="absolute top-0 -ml-2 h-4 w-4 rounded-full border-[2.5px] border-white bg-[#795fc8] shadow-[0_0_0_4px_rgba(121,95,200,0.18)]"
          style={{ left: `${((2 * at + 1) * 100) / 6}%` }}
        />
      </div>
      <div aria-hidden className="mt-2.5 flex text-[12px] leading-4">
        {words.map((w, k) => (
          <span
            key={k}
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
};

// Mark's curves (board Report-Mia-10-R2-D7, viewBox 341 × 170), sampled at 101 points from x 8
// to 333: desire settles as things grow familiar, familiarity rises, and each new experience
// lifts desire for a while. LIFT is one lift around its peak (index 10); the board's curves are
// these lifts added up, within 0.3 of its paths.
const X = (i: number) => 8 + 3.25 * i;
const LIFT = [
  0.1, 0.2, 0.9, 2.5, 6.4, 13.4, 23.7, 35.7, 45.7, 49.5, 51.3, 41.1, 29, 18.4, 11.2, 7.2, 5.3, 4.5,
  4.1, 3.9, 3.8, 3.6, 3.5, 3.3, 3.2, 3.1, 2.9, 2.9, 2.7, 2.7, 2.5, 2.4, 2.3, 2.2, 2.2, 2.1, 1.9,
  1.9, 1.8, 1.7, 1.6, 1.6, 1.6, 1.5, 1.4, 1.3, 1.3, 1.3, 1.2, 1.2, 1.1, 1, 1, 0.9, 0.9,
];
const PEAKS = [56, 73, 89];
const desire = (i: number, n: number) =>
  106 -
  80.2 * Math.exp(-(X(i) - 8) / 52) -
  PEAKS.slice(0, n).reduce((sum, p) => sum + (LIFT[i - p + 10] ?? 0), 0);
const familiar = (i: number) => 33 + 84.8 * Math.exp(-(X(i) - 8) / 97.3);
const path = (y: (i: number) => number) =>
  `M${Array.from({ length: 101 }, (_, i) => `${X(i).toFixed(1)} ${y(i).toFixed(1)}`).join(" L")}`;

const LABEL = { fontSize: 10.5, fontWeight: 700 } as const;
const AXIS = { fontSize: 10, fontWeight: 500, fill: "#6b6678" } as const;

/**
 * "Familiar, not faded": the diagram's title (C09-D7-DIAG), the curves, and, once the payload sends
 * them, the axis words, one caption per step and the button that adds a new experience (up to
 * three, then starts again). The curve's own label is the reason's meter label (Familiarity).
 * "Desire" and "new" are the board's chart labels, not library rows.
 */
export const D7Diagram: FC<{
  title: string;
  curve: string;
  axis: string;
  captions: string[];
  button: string;
  screenKey: string;
}> = ({ title, curve, axis, captions, button, screenKey }) => {
  const [n, setN] = useState(0);
  const uid = useId().replace(/[^\w-]/g, "");
  const [newLove, firstMonths, yearsTogether] = axis ? axis.split(" · ") : [];
  const [add, again = add] = button ? button.split(" · ") : [];
  const caption = captions[n] ?? "";
  const step = () => {
    const next = n < 3 ? n + 1 : 0;
    setN(next);
    track("libido_report_diagram", { screen: screenKey, step: next });
  };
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
        <path d={`${path((i) => desire(i, n))} L333 132 L8 132 Z`} fill={`url(#${uid}-a)`} />
        <path
          d={path(familiar)}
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
          d={path((i) => desire(i, n))}
          fill="none"
          stroke="#795fc8"
          strokeWidth="3"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        {PEAKS.slice(0, n).map((p) => (
          <g key={p}>
            <circle cx={X(p)} cy={desire(p, n)} r="9" fill="#795fc8" fillOpacity="0.18" />
            <circle
              cx={X(p)}
              cy={desire(p, n)}
              r="6"
              fill="#795fc8"
              stroke="#fff"
              strokeWidth="2"
            />
            <text
              x={X(p)}
              y={desire(p, n) - 9}
              textAnchor="middle"
              fontSize="9.5"
              fontWeight="700"
              fill="#161021"
            >
              new
            </text>
          </g>
        ))}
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
          textAnchor="middle"
          fontSize="11"
          fontWeight="700"
          fill="#161021"
        >
          Desire <tspan fill="#795fc8">→</tspan>
        </text>
      </svg>
      {caption && (
        <p
          id={`${uid}-c`}
          aria-live="polite"
          className="text-[13.5px] leading-[1.5] text-[#3f3a4d]"
        >
          <Md text={caption} />
        </p>
      )}
      {add && (
        <button
          type="button"
          onClick={step}
          className="inline-flex min-h-11 items-center self-start rounded-full border border-[#e9e6ee] bg-white px-4 text-[13px] font-bold text-[#795fc8] focus-visible-ring"
        >
          {n < 3 ? add : again}
        </button>
      )}
    </div>
  );
};
