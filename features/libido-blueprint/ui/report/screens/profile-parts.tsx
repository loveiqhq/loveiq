"use client";

/**
 * What stories 2 and 3 share (Master File boards Report-Mia-02 and Report-Mia-03, in the Applied
 * Psychometrics design): a score on a slider, and the two desire-style cards. Every word comes from
 * the payload; a Text Library list cell ("A · B · C") is split here.
 */
import { useId, type FC, type ReactNode } from "react";

import { s, type LibidoReportPayload } from "../types";

export type L3 = "low" | "middle" | "high";

/** A Text Library list cell, "A · B · C", as its parts. */
export const parts = (text: string): string[] => text.split(/\s*·\s*/);

export const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), hi);

/** The boards' slider labels (design.py); the library's fuller ones go to screen readers. */
export const SCALE_WORDS = ["Less", "Average", "More"];

/** The boards' padlock, white on violet: what the free pages hold back. */
export const Lock: FC<{ size: number; stroke: number; open?: boolean }> = ({
  size,
  stroke,
  open,
}) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="#ffffff"
    strokeWidth={stroke}
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden
  >
    <rect x="3" y="11" width="18" height="11" rx="2" />
    <path d={open ? "M7 11V7a5 5 0 0 1 9.9-1" : "M7 11V7a5 5 0 0 1 10 0v4"} />
  </svg>
);

/**
 * One score on a slider: the knob at the percentile (kept 3 points off the ends, as the generator's
 * xpos), and the label of the person's band in bold. Screen readers get the name and the band in the
 * library's words (`labels`: low, middle, high); the drawing is hidden from them. `locked` puts the
 * padlock on the knob (the free view of a turn-on or turn-off).
 */
export const Scale: FC<{
  name: ReactNode;
  pct: number;
  band: L3;
  labels: string[];
  locked?: boolean;
}> = ({ name, pct, band, labels, locked }) => {
  const me = { low: 0, middle: 1, high: 2 }[band];
  return (
    <li className="flex flex-col gap-2.5">
      <span className="text-[14px] font-semibold text-[#161021]">
        {name}
        <span className="sr-only">, {labels[me]}</span>
      </span>
      <span aria-hidden className="relative block h-4">
        <span className="absolute inset-x-0 top-1.5 h-1 rounded-sm bg-[linear-gradient(90deg,#f3ecff_0%,#ddd0f7_50%,#bfaaf0_100%)]" />
        <span
          className={`absolute rounded-full border-white bg-[#795fc8] shadow-[0_0_0_4px_rgba(121,95,200,0.18)] ${
            locked
              ? "-top-[3px] -ml-[11px] flex h-[22px] w-[22px] items-center justify-center border-2"
              : "top-0 -ml-2 h-4 w-4 border-[2.5px]"
          }`}
          style={{ left: `${clamp(pct, 3, 97)}%` }}
        >
          {locked && <Lock size={10} stroke={2.8} />}
        </span>
      </span>
      <span aria-hidden className="flex text-[12px]">
        {SCALE_WORDS.map((l, i) => (
          <span
            key={i}
            className={`flex-1 ${["text-left", "text-center", "text-right"][i]} ${
              i === me ? "font-bold text-[#161021]" : "text-[#6b6678]"
            }`}
          >
            {l}
          </span>
        ))}
      </span>
    </li>
  );
};

/** "Spontaneous. Your desire starts …" (C02-STYLE-SPONT): the card's name is the first sentence. */
const lead = (text: string) => text.split(". ")[0];

const CARD_ON =
  "border-2 border-transparent [background:linear-gradient(#fff,#fff)_padding-box,linear-gradient(135deg,#fe6839_0%,#bf66d9_43%,#958ef6_100%)_border-box]";
// The board dims an unlit card to 60 %; 75 % keeps its small text at AA contrast.
const CARD_OFF =
  "border border-[#e9e6ee] bg-white opacity-75 shadow-[0_2px_5px_rgba(20,15,33,0.05)]";

/**
 * The two desire-style cards (generator: style_hl). A card the person's style includes gets the
 * gradient border and aria-current; "Both" lights both, "Neither" none. Names from C02-STYLE-SPONT
 * and -RESP, texts from chapter 3's C03-CARD-SPON and -RESP.
 */
export const StyleCards: FC<{ payload: LibidoReportPayload; pad?: string }> = ({
  payload,
  pad = "p-3.5",
}) => {
  const { highlight, card_spon, card_resp } = payload.report.ch3;
  const g = useId();
  const cards = [
    {
      on: highlight === "Spontaneous" || highlight === "Both",
      name: lead(s(payload, "C02-STYLE-SPONT")),
      text: card_spon,
      icon: (
        <path d="M18 3 L21 15 L33 18 L21 21 L18 33 L15 21 L3 18 L15 15 Z" fill={`url(#${g}s)`} />
      ),
      grad: `${g}s`,
    },
    {
      on: highlight === "Responsive" || highlight === "Both",
      name: lead(s(payload, "C02-STYLE-RESP")),
      text: card_resp,
      icon: (
        <>
          <circle cx="18" cy="18" r="4" fill={`url(#${g}r)`} />
          <circle cx="18" cy="18" r="9.5" fill="none" stroke="#795fc8" strokeWidth="2" />
          <circle
            cx="18"
            cy="18"
            r="15.5"
            fill="none"
            stroke="#795fc8"
            strokeWidth="2"
            strokeOpacity="0.5"
          />
        </>
      ),
      grad: `${g}r`,
    },
  ];
  return (
    // Side by side, as the board; stacked only where both no longer fit (200 % zoom on a phone).
    <ul className="flex flex-wrap gap-2.5">
      {cards.map((c) => (
        <li
          key={c.grad}
          aria-current={c.on ? "true" : undefined}
          className={`flex flex-1 flex-col gap-1.5 rounded-[20px] ${pad} ${c.on ? CARD_ON : CARD_OFF}`}
        >
          <svg width="28" height="28" viewBox="0 0 36 36" aria-hidden>
            <defs>
              <linearGradient id={c.grad} x1="0" y1="0" x2="1" y2="1">
                <stop offset="0" stopColor="#fe6839" />
                <stop offset="0.5" stopColor="#bf66d9" />
                <stop offset="1" stopColor="#958ef6" />
              </linearGradient>
            </defs>
            {c.icon}
          </svg>
          <span className="font-serif text-[17px] font-semibold text-[#161021]">{c.name}</span>
          <span className="text-[12.5px] leading-[1.45] text-[#3f3a4d]">{c.text}</span>
        </li>
      ))}
    </ul>
  );
};
