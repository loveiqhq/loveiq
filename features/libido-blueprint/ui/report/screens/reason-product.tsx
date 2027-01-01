"use client";

/**
 * The product block at the end of a reason page's What helps (Mia's boards 09 to 11, Daniel's 09 to
 * 12, Clara's 09 and 10):
 * - a guide (its name in the line, from the payload's guides): the book and the line;
 * - Mira (D17, D2): her mark with the WhatsApp badge and the line;
 * - a safety reason (D10, D11): the doctor icon and the line, with no pointer;
 * - nothing to offer (a "None…" note in the library, D0 or D5 without a partner, D13 for a strong
 *   desire): the pointer only;
 * - a therapist (D4, D6, D18 and D8 at its strongest): the three faces and the line.
 * Then the pointer to the next step page (C09-PTR-GUIDE or C09-PTR-NEXT, "Page N" a button), and
 * the card's title (C09-<code>-PTITLE), both once the payload sends them.
 */
import Image from "next/image";
import type { FC, ReactNode } from "react";

import { track } from "@features/analytics/client";
import { GradientText } from "@features/survey/ui/sheets/parts";

import { Md } from "../Md";
import { s, type ScreenProps } from "../types";
import { RING } from "./reason-parts";

type Page = ScreenProps["payload"]["report"]["reason_pages"][number];

/** Reasons whose next step is Mira (the engine's GUIDE). */
const MIRA = new Set(["D17", "D2"]);
/** Reasons whose next step is a therapist (D8 only at its strongest: else its line names a guide). */
const THERAPIST = new Set(["D4", "D6", "D8", "D18"]);

const BODY = "text-[14px] leading-5 text-[#3f3a4d]";

export const Product: FC<Pick<ScreenProps, "payload" | "screen" | "go"> & { page: Page }> = ({
  payload,
  screen,
  go,
  page,
}) => {
  const prod = page.texts.PROD ?? "";
  const pageNo = payload.screens.findIndex((sc) => sc.key === "next_step") + 1;

  /** "You’ll find … on {page}." with "Page N" as the way there; nothing while the payload lacks it. */
  const pointer = (id: string, muted: boolean, gradient = false): ReactNode => {
    const text = s(payload, id);
    if (!text.includes("{page}") || pageNo < 1) return null;
    const [before, after] = text.split("{page}");
    const label = `Page ${pageNo}`;
    return (
      <p className={`text-[13px] leading-[18px] ${muted ? "text-[#6b6678]" : "text-[#3f3a4d]"}`}>
        {before}
        <button
          type="button"
          onClick={() => {
            // The reason is a finding of the report: PostHog's recording shows it, Google never gets it.
            track("libido_report_next_step_link", undefined, {
              screen: screen.key,
              reason: page.code,
            });
            go("next_step");
          }}
          className={`relative after:absolute after:-inset-3 after:content-[''] focus-visible-ring ${
            gradient
              ? "bg-[linear-gradient(135deg,#fe6839_0%,#bf66d9_50%,#958ef6_100%)] bg-clip-text font-extrabold text-transparent"
              : "font-bold text-[#3f3a4d]"
          }`}
        >
          {label}
        </button>
        {after}
      </p>
    );
  };

  const title = s(payload, `C09-${page.code}-PTITLE`);

  if (page.safety) {
    // The first sentence, then the rest (the crisis line on D10) under it.
    const k = prod.indexOf(". ");
    const [first, rest] = k < 0 ? [prod, ""] : [prod.slice(0, k + 1), prod.slice(k + 2)];
    return (
      <div className="flex items-center gap-3.5">
        <span
          aria-hidden
          className={`flex h-14 w-14 flex-none items-center justify-center rounded-full border-2 border-transparent ${RING}`}
        >
          <svg
            width="26"
            height="26"
            viewBox="0 0 24 24"
            fill="none"
            stroke="#795fc8"
            strokeWidth="1.9"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M5 3v5a4 4 0 0 0 8 0V3" />
            <path d="M9 12v3a5 5 0 0 0 10 0v-2" />
            <circle cx="19" cy="11" r="2" />
          </svg>
        </span>
        <div className="flex min-w-0 flex-1 flex-col gap-[5px]">
          <Md as="p" text={first} className={BODY} />
          {rest && <Md as="p" text={rest} className="text-[13px] leading-[18px] text-[#6b6678]" />}
        </div>
      </div>
    );
  }

  if (!prod || /^None\b/.test(prod)) return pointer("C09-PTR-NEXT", true, true);

  const guide = payload.report.guides.map(([g]) => g).find((g) => prod.includes(g));
  if (guide) {
    const [before = "", after = ""] = prod.split(guide);
    return (
      <div className="flex items-center gap-3">
        <Book />
        <div className="flex min-w-0 flex-col gap-[22px]">
          <p className="text-[14px] leading-[19px] text-[#3f3a4d] [overflow-wrap:anywhere]">
            <Md text={before} />
            {/* The boards set the name on its own line when the words before it are few. */}
            {before.trim().length <= 20 && <br />}
            <span className="font-serif text-[15px] font-semibold italic leading-[19px] text-[#161021]">
              {guide}
            </span>
            <Md text={after} />
          </p>
          {pointer("C09-PTR-GUIDE", false)}
        </div>
      </div>
    );
  }

  const head = title && <Title text={title} />;
  if (MIRA.has(page.code)) {
    return (
      <div className="flex items-center gap-3.5">
        <MiraAvatar />
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          {head}
          <Md as="p" text={prod} className={BODY} />
          {pointer("C09-PTR-NEXT", true)}
        </div>
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-2.5">
      <div className="flex items-center gap-2.5">
        {THERAPIST.has(page.code) && <Faces shadow="shadow-[0_0_0_1px_#e9e6ee]" />}
        {head}
      </div>
      <div className="flex flex-col gap-1.5">
        <Md as="p" text={prod} className="text-[14px] leading-[1.55] text-[#3f3a4d]" />
        {pointer("C09-PTR-NEXT", true)}
      </div>
    </div>
  );
};

/** A card title: the words after its last comma in the gradient ("Slow down, with Mira"). */
const Title: FC<{ text: string }> = ({ text }) => {
  const k = text.lastIndexOf(", ");
  return (
    <p className="font-serif text-[18px] font-medium leading-[23px] text-[#161021]">
      {k < 0 ? (
        text
      ) : (
        <>
          {text.slice(0, k + 2)}
          <GradientText italic>{text.slice(k + 2)}</GradientText>
        </>
      )}
    </p>
  );
};

/** The guide as a small book (the boards' BOOK). */
const Book: FC = () => (
  <span
    aria-hidden
    className="relative box-content h-16 w-[38px] flex-none overflow-hidden rounded-[7px] border border-[#e9e6ee] bg-white shadow-[0_4px_10px_rgba(22,16,33,0.08)]"
  >
    <span className="absolute inset-x-[5px] top-[5px] h-0.5 rounded-sm bg-[#ebe8f0]" />
    <span className="absolute left-[5px] right-3 top-[11px] h-[3px] rounded-sm bg-[#c9c3d3]" />
    <span className="absolute inset-x-1 top-[19px] h-[30px] rounded-[5px] border border-[#baa2fa] bg-[#f5f6ff]" />
    <span className="absolute left-2 right-3.5 top-[25px] h-[3px] rounded-sm bg-[#c9c3d3]" />
    <span className="absolute left-2 right-[9px] top-[31px] h-0.5 rounded-sm bg-[#e2dde9]" />
    <span className="absolute left-2 right-3 top-9 h-0.5 rounded-sm bg-[#e2dde9]" />
  </span>
);

/**
 * The three therapist faces as the boards draw them (44 px, each over the next; `shadow` is the
 * board's ring, not the same on both pages). Mark, 21 Dec 2026 (M8): AI-made pictures we hold the
 * rights to, so they are decoration and nothing names them as our therapists. Cropped from the
 * Master File's photos to 176 px squares.
 */
export const Faces: FC<{ shadow: string }> = ({ shadow }) => (
  <span aria-hidden className="flex flex-none items-center">
    {["z-[3]", "-ml-3 z-[2]", "-ml-3 z-[1]"].map((place, k) => (
      <Image
        key={place}
        src={`/libido-blueprint/therapist-${k + 1}.webp`}
        alt=""
        width={44}
        height={44}
        unoptimized
        className={`relative h-11 w-11 rounded-full border-2 border-white object-cover ${shadow} ${place}`}
      />
    ))}
  </span>
);

// Mira's mark (the boards' 132 dots): a ring on a hexagonal grid, each dot sized by its distance
// from the ring's middle and coloured by its angle from the top, orange to pink to violet. Built
// from the board's numbers; within 0.15 of its radii.
const ORANGE = [254, 104, 57];
const PINK = [191, 102, 217];
const VIOLET = [149, 142, 246];
const mix = (a: number[], b: number[], f: number) =>
  `rgb(${a.map((v, k) => Math.round(v + (b[k]! - v) * f)).join(",")})`;
const MIRA_DOTS = Array.from({ length: 15 }, (_, row) => {
  const y = 100 + 9.09 * (row - 7);
  return Array.from({ length: 29 }, (_, j) => j - 14)
    .filter((k) => ((k + row + 1) & 1) === 0)
    .map((k) => {
      const x = 100 + 5.25 * k;
      const d = Math.hypot(x - 100, y - 100);
      const r = 4.6 * Math.exp(-(((d - 43.5) / 20.4) ** 2));
      const angle = (Math.atan2(Math.abs(x - 100), 100 - y) * 180) / Math.PI;
      const fill =
        angle <= 80 ? mix(ORANGE, PINK, angle / 80) : mix(PINK, VIOLET, (angle - 80) / 100);
      return { x, y, r, fill, d };
    })
    .filter((dot) => dot.d >= 29 && dot.r >= 0.9);
}).flat();

/** Mira as on the boards: her mark in a white circle, with the WhatsApp badge; `small` on page 14. */
export const MiraAvatar: FC<{ small?: boolean }> = ({ small = false }) => (
  <div className="relative flex-none">
    <span
      role="img"
      aria-label="Mira"
      className={`flex items-center justify-center rounded-full border bg-white shadow-[0_6px_14px_-6px_rgba(60,30,110,0.35)] ${
        small ? "h-14 w-14 border-[#e6e3eb]" : "h-16 w-16 border-[#e9e6ee]"
      }`}
    >
      <svg
        viewBox="28 28 144 144"
        width={small ? 44 : 50}
        height={small ? 44 : 50}
        aria-hidden
        className="block"
      >
        {MIRA_DOTS.map((dot) => (
          <circle
            key={`${dot.x},${dot.y}`}
            cx={dot.x.toFixed(2)}
            cy={dot.y.toFixed(2)}
            r={dot.r.toFixed(2)}
            fill={dot.fill}
          />
        ))}
      </svg>
    </span>
    <span
      role="img"
      aria-label="On WhatsApp"
      className={`absolute -bottom-0.5 -right-1 flex h-6 w-6 items-center justify-center rounded-full border-2 border-white bg-[#25d366] ${
        small ? "shadow-[0_2px_6px_-2px_rgba(0,0,0,0.3)]" : ""
      }`}
    >
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden>
        <path
          d="M12 3.2a8.8 8.8 0 0 0-7.6 13.2L3.3 20.7l4.4-1.1A8.8 8.8 0 1 0 12 3.2z"
          stroke="#fff"
          strokeWidth="1.9"
          strokeLinejoin="round"
        />
        <path
          d="M9.1 7.9c.2-.4.5-.4.7-.4h.5c.2 0 .4.1.5.4l.7 1.7c.1.2 0 .5-.1.6l-.5.6c-.1.2-.1.4 0 .5.6 1 1.4 1.8 2.4 2.4.2.1.4.1.5 0l.6-.6c.2-.2.4-.2.6-.1l1.6.8c.2.1.3.3.3.5v.5c0 .3-.1.6-.4.8-.5.4-1.2.6-1.9.5-2.6-.4-5.1-2.9-5.5-5.5-.1-.7.1-1.4.5-1.9z"
          fill="#fff"
        />
      </svg>
    </span>
  </div>
);
