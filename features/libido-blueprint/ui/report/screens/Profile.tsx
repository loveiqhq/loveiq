"use client";

import { useId, useState, type FC, type ReactNode } from "react";

import { s, type LibidoReportPayload, type ScreenProps } from "../types";
import { clamp, Lock, parts, Scale, StyleCards, type L3 } from "./profile-parts";

type Report = LibidoReportPayload["report"];

const BAND_FILL = [0.14, 0.28, 0.46, 0.28, 0.14];
// The five bands' edges on the bar as the board draws it (16/22/24/22/16), and as percentiles (z ±1, ±0.5).
const BAR = [0, 16, 38, 62, 84, 100];
const PCT = [0, 15.87, 30.85, 69.15, 84.13, 100];

/**
 * The knob's place on the bar: inside the segment of its own band (band5i), where the percentile
 * falls within that band. At the raw percentile, as the generator drew it, a 34th percentile sat in
 * "Slightly less" with "Average" in bold. Mia's 88 and 89 stay where her board has them.
 */
function barPos(pct: number, band: number): number {
  const t = clamp((pct - PCT[band]!) / (PCT[band + 1]! - PCT[band]!), 0, 1);
  return Math.round(clamp(BAR[band]! + t * (BAR[band + 1]! - BAR[band]!), 4, 96) * 10) / 10;
}

/** One dial on its five bands (C02-SCALE-BANDS), in the map's tip. */
const DialBands: FC<{ title: string; pct: number; me: number; bands: string[] }> = ({
  title,
  pct,
  me,
  bands,
}) => (
  <div className="flex flex-col gap-2">
    <span className="text-[14px] font-bold text-[#161021]">
      {title}
      <span className="sr-only">, {bands[me]}</span>
    </span>
    <span aria-hidden className="relative mt-1 grid h-3 grid-cols-[16fr_22fr_24fr_22fr_16fr]">
      {BAND_FILL.map((a, i) => (
        <span
          key={i}
          className={
            i === 0
              ? "rounded-l-full"
              : `border-l-2 border-white ${i === 4 ? "rounded-r-full" : ""}`
          }
          style={{ background: `rgba(157,138,215,${a})` }}
        />
      ))}
      <span className="absolute -top-[5px] left-[calc(50%-1px)] h-[22px] w-0.5 rounded-sm bg-[rgba(22,16,33,0.38)]" />
      <span
        className="absolute -top-1 h-5 w-5 rounded-full border-[3px] border-white bg-[linear-gradient(135deg,#fe6839_0%,#bf66d9_50%,#958ef6_100%)] shadow-[0_2px_8px_rgba(191,102,217,0.30)]"
        style={{ left: `calc(${barPos(pct, me)}% - 10px)` }}
      />
    </span>
    <span
      aria-hidden
      className="grid grid-cols-[16fr_22fr_24fr_22fr_16fr] text-center text-[11px] leading-[1.3]"
    >
      {bands.map((b, i) => (
        <span
          key={i}
          className={
            i === me
              ? "font-bold text-[#795fc8]"
              : `text-[#6b6678] ${i === 2 ? "font-semibold" : ""}`
          }
        >
          {b}
        </span>
      ))}
    </span>
  </div>
);

/**
 * The map of the two dials (generator: p_profile): turned on up, turned off across, a 30/40/30 grid
 * with most people in the middle square and the reader's dot. The dot opens both dials on their five
 * bands (the board's hover tip, a tap here).
 */
const DialMap: FC<{ payload: LibidoReportPayload }> = ({ payload }) => {
  const [open, setOpen] = useState(false);
  const tipId = useId();
  const { pct, band3, band5i, map } = payload.report.results;
  const on = s(payload, "C02-MAP-ON");
  const off = s(payload, "C02-MAP-OFF");
  // More than most · Like most · Less than most: top to bottom, and the other way along the bottom.
  const levels = parts(s(payload, "C02-MAP-LEVELS"));
  const level = (b: L3) => levels[{ high: 0, middle: 1, low: 2 }[b]];
  const accBand = band3.ACC as L3;
  const brkBand = band3.BRK as L3;
  const { x, y } = map;
  // Far right, the name goes left of the dot so it stays on the map.
  const flip = x > 85;
  const bands = parts(s(payload, "C02-SCALE-BANDS"));
  // Manrope has no arrow: the system font's, as on the board, not the Arial of our fallback face.
  const arrow = <span className="font-[Manrope,system-ui] text-[#795fc8]">→</span>;

  return (
    <div className="pb-2.5 pt-1.5">
      <div className="grid grid-cols-[18px_50px_minmax(0,245px)] justify-center gap-2">
        <span aria-hidden className="relative">
          <span className="absolute inset-0 flex rotate-180 items-center justify-center whitespace-nowrap text-[13px] font-bold leading-[1.2] text-[#161021] [writing-mode:vertical-rl]">
            {on}
            {arrow}
          </span>
        </span>
        <span aria-hidden className="grid grid-rows-[30fr_40fr_30fr]">
          {levels.map((l, i) => (
            <span
              key={i}
              className="flex items-center justify-end text-right text-[11px] leading-[1.2] text-[#6b6678]"
            >
              {l}
            </span>
          ))}
        </span>
        <div className="relative aspect-square border-b-[1.5px] border-l-[1.5px] border-[#6b6678] bg-white">
          <div
            role="img"
            aria-label={`${on}: ${level(accBand)}. ${off}: ${level(brkBand)}.`}
            className="grid h-full grid-cols-[30fr_40fr_30fr] grid-rows-[30fr_40fr_30fr]"
          >
            {Array.from({ length: 9 }, (_, i) => (
              <span
                key={i}
                className={`flex items-center justify-center border border-[rgba(22,16,33,0.04)] ${
                  i === 4
                    ? "bg-[radial-gradient(ellipse_at_center,rgba(157,138,215,0.5)_0%,rgba(157,138,215,0.22)_45%,rgba(157,138,215,0)_75%)]"
                    : ""
                }`}
              >
                {i === 4 && (
                  // Body ink, not the board's muted grey: 10px text on the lilac centre needs it for AA.
                  <span className="text-[10px] font-bold uppercase tracking-[0.12em] text-[#3f3a4d]">
                    {s(payload, "C02-MAP-CENTER")}
                  </span>
                )}
              </span>
            ))}
          </div>
          <button
            type="button"
            title={s(payload, "C02-MAP-HINT")}
            aria-expanded={open}
            aria-controls={open ? tipId : undefined}
            onClick={() => setOpen((o) => !o)}
            className={`absolute z-[6] flex h-11 items-center gap-1 rounded-full focus-visible-ring ${
              flip ? "flex-row-reverse pl-2 pr-3" : "pl-3 pr-2"
            }`}
            style={{
              top: `calc(${y}% - 22px)`,
              ...(flip
                ? { right: `calc(${Math.round((100 - x) * 10) / 10}% - 22px)` }
                : { left: `calc(${x}% - 22px)` }),
            }}
          >
            <span
              aria-hidden
              className="h-5 w-5 flex-none rounded-full border-[3px] border-white bg-[linear-gradient(135deg,#fe6839_0%,#bf66d9_50%,#958ef6_100%)] shadow-[0_2px_8px_rgba(191,102,217,0.30)]"
            />
            <span className="text-[13px] font-bold text-[#161021]">
              {s(payload, "C02-MAP-YOU")}
            </span>
          </button>
          {open && (
            <div
              id={tipId}
              data-no-tap
              className="absolute right-[-6px] z-[5] flex w-[min(321px,calc(100vw-40px))] flex-col gap-4 rounded-[20px] border border-[#e9e6ee] bg-white p-4 shadow-[0_12px_32px_rgba(22,16,33,0.12)]"
              style={{ top: `calc(${y}% + 24px)` }}
            >
              <DialBands
                title={s(payload, "C02-SCALE-ON")}
                pct={pct.ACC!}
                me={band5i.ACC!}
                bands={bands}
              />
              <span aria-hidden className="h-px bg-[#e9e6ee]" />
              <DialBands
                title={s(payload, "C02-SCALE-OFF")}
                pct={pct.BRK!}
                me={band5i.BRK!}
                bands={bands}
              />
            </div>
          )}
        </div>
        <span
          aria-hidden
          className="col-start-3 grid grid-cols-[30fr_40fr_30fr] text-center text-[11px] leading-[1.2] text-[#6b6678]"
        >
          {[...levels].reverse().map((l, i) => (
            <span key={i}>{l}</span>
          ))}
        </span>
        <span
          aria-hidden
          className="col-start-3 pt-0.5 text-center text-[13px] font-bold leading-[1.2] text-[#161021]"
        >
          {off}&nbsp;{arrow}
        </span>
      </div>
    </div>
  );
};

/** Where the free view blurs the top two names: what stands there instead, as the names aren't sent. */
const HELD = ["In your full report", "Also in your full report"];
const Blurred: FC<{ children: ReactNode }> = ({ children }) => (
  <span className="inline-block min-w-0 select-none blur-[3px] [text-shadow:0_0_0.5px_currentColor]">
    {children}
  </span>
);

/**
 * Turn-ons or turn-offs in the reader's order (ch2.on_rank / off_rank), each on its slider. Before
 * payment the top two are blurred and locked (board Report-Mia-02-Profile-Locked).
 */
const Ranked: FC<{
  head: string;
  rank: Report["ch2"]["on_rank"];
  labels: string[];
}> = ({ head, rank, labels }) => (
  <div className="flex flex-col gap-3.5">
    <h2 className="font-sans text-[15px] font-bold text-[#161021]">{head}</h2>
    <ol className="flex flex-col gap-5">
      {rank.map(({ name, pct, band }, i) => (
        <Scale
          key={i}
          name={name ? `${i + 1}. ${name}` : <Blurred>{`${i + 1}. ${HELD[i]}`}</Blurred>}
          pct={pct}
          band={band}
          labels={labels}
          locked={!name}
        />
      ))}
    </ol>
    {/* The board names them once more as a list; the sliders above already say it to a screen reader. */}
    <ol aria-hidden className="flex flex-col">
      {rank.map(({ name }, i) => (
        <li
          key={i}
          className={`flex items-center gap-3 py-3 ${i ? "border-t border-[#e9e6ee]" : ""}`}
        >
          <span className="flex w-6 flex-none justify-center text-[13px] font-extrabold text-[#795fc8]">
            {i + 1}
          </span>
          <span
            className={`flex min-w-0 flex-1 items-center justify-between gap-2 text-[14px] leading-[1.35] text-[#161021] ${i ? "font-semibold" : "font-bold"}`}
          >
            {name ?? (
              <>
                <Blurred>{HELD[i]}</Blurred>
                <span className="flex h-6 w-6 flex-none items-center justify-center rounded-full bg-[#795fc8]">
                  <Lock size={11} stroke={2.59} />
                </span>
              </>
            )}
          </span>
        </li>
      ))}
    </ol>
  </div>
);

const CARD =
  "flex flex-col rounded-[18px] border border-[#e9e6ee] bg-white px-4 py-[18px] shadow-[0_2px_5px_rgba(20,15,33,0.05)]";

/**
 * Story 2, Your profile (board Report-Mia-02-Profile): the dial map, how desire starts, the ranked
 * turn-ons and turn-offs, and the three desire lines (P, O, S) with their norm note.
 */
const Profile: FC<ScreenProps> = ({ payload }) => {
  const { results, ch2 } = payload.report;
  const scale = parts(s(payload, "C02-LINES-SCALE"));
  const lines = parts(s(payload, "C02-LINES-NAMES"));
  return (
    <div className="flex flex-col gap-3.5">
      <h1 className="font-serif text-[24px] font-semibold leading-[1.18] tracking-[-0.3px] text-[#161021] [text-wrap:balance]">
        {s(payload, "C02-TITLE")}
      </h1>
      <DialMap payload={payload} />
      <section className={`${CARD} gap-[22px]`}>
        <div className="flex flex-col gap-2.5">
          <h2 className="font-sans text-[15px] font-bold text-[#161021]">
            {s(payload, "C02-STYLE-HEAD")}
          </h2>
          <StyleCards payload={payload} />
        </div>
        <div aria-hidden className="h-px bg-[#e9e6ee]" />
        <Ranked head={s(payload, "C02-ON-HEAD")} rank={ch2.on_rank} labels={scale} />
      </section>
      <section className={CARD}>
        <Ranked head={s(payload, "C02-OFF-HEAD")} rank={ch2.off_rank} labels={scale} />
      </section>
      <section className={`${CARD} gap-3`}>
        <h2 className="font-serif text-[20px] font-semibold text-[#161021]">
          {s(payload, "C02-LINES-HEAD")}
        </h2>
        <ul className="flex flex-col gap-5">
          {(["P", "O", "S"] as const).map((k, i) => (
            <Scale
              key={k}
              name={lines[i]}
              pct={results.pct[k]!}
              band={results.level3[k]!}
              labels={scale}
            />
          ))}
        </ul>
      </section>
      <p className="mb-[22px] text-[14px] leading-[1.6] text-[#3f3a4d]">
        {s(payload, "C02-LINES-NORM")}
      </p>
    </div>
  );
};

export default Profile;
