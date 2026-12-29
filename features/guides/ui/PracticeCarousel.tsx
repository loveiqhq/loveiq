"use client";

import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import type { PRACTICE_COPY } from "@features/guides/content/body-confidence";
import type { Practice } from "@features/guides/content/body-confidence-lists";
import { fill } from "./fill";
import { PRACTICE_ICON_MASKS } from "./practice-icons";
import { CARD_SHADOW, INK_PILL, ROUND_BTN, STAGE_BG, STAGE_DOT, STAGE_INK } from "./styles";
import { trackGuide, useSettledEvent } from "./track";
import { useSwipeTrack } from "./useSwipeTrack";

type Copy = Omit<typeof PRACTICE_COPY, "title" | "lead" | "intro">;
type Rating = "up" | "down";

const LINE = {
  fill: "none",
  strokeLinecap: "round",
  strokeLinejoin: "round",
  "aria-hidden": true,
} as const;
/** The card's 22px gradient line icons. */
const GRAD_ICON = {
  ...LINE,
  className: "flex-none",
  width: 22,
  height: 22,
  viewBox: "0 0 24 24",
  stroke: "url(#lgb)",
  strokeWidth: 1.8,
} as const;

const FLASK = (
  <svg
    {...LINE}
    className="flex-none"
    width="16"
    height="16"
    viewBox="0 0 24 24"
    stroke="#bf66d9"
    strokeWidth="1.9"
  >
    <path d="M9 3h6" />
    <path d="M10 3v6L4.5 18.5A2 2 0 0 0 6.2 21.5h11.6a2 2 0 0 0 1.7-3L14 9V3" />
    <path d="M7 15h10" />
  </svg>
);

const arrow = (d: string, size: number, stroke = "currentColor") => (
  <svg {...LINE} width={size} height={size} viewBox="0 0 24 24" stroke={stroke} strokeWidth="2">
    <path d={d} />
  </svg>
);
const BACK = "M19 12H5M11 6l-6 6 6 6";
const FORWARD = "M5 12h14M13 6l6 6-6 6";

const GLANCE_LI = "inline-flex items-center gap-[8px] text-[15px] font-bold text-ap-ink";
const STEP_ROW =
  "w-full flex gap-[14px] items-start text-left py-[14px] px-[4px] border-0 bg-transparent";
const THUMB =
  "w-[36px] h-[36px] p-0 border-0 rounded-full bg-transparent inline-flex items-center justify-center";

/**
 * The practices' roadmap and cards, as the board runs them: the roadmap's tiles and the arrows
 * and dots pick a practice; wide screens show its card with the next one peeking in at the
 * right and the one before, fainter, at the left; phones swipe through them all. Steps tick and
 * the thumbs rate in this tab only (the board keeps them in memory); each tick, rating and
 * research look is counted with its numbers.
 * A link to #practice-N (Mira's replies, her search) opens that practice and brings it into view.
 */
export function PracticeCarousel({
  copy,
  practices,
  stages,
  weeks,
}: {
  copy: Copy;
  practices: Practice[];
  stages: Array<{ weeks: string; theme: string; items: number[] }>;
  weeks: string[];
}) {
  const [index, setIndex] = useState(0);
  const [ticked, setTicked] = useState<Record<string, boolean>>({});
  const [rated, setRated] = useState<Record<number, Rating | null>>({});
  const [studyOpen, setStudyOpen] = useState(false);
  /** The shown card's research button: focus goes back to it as its research closes. */
  const studyButton = useRef<HTMLButtonElement>(null);
  const studyId = useId();
  const [jump, setJump] = useState<{ to: number } | null>(null);
  const last = practices.length - 1;
  const upNext = practices[index + 1];
  const before = index > 0 ? practices[index - 1] : undefined;
  const stageOf = (i: number) =>
    Math.max(
      0,
      stages.findIndex((s) => s.items.includes(i))
    );

  /**
   * Arrows, the Next buttons and swipes move on and close the research; the roadmap's tiles and
   * the dots only pick, as the board's do (its pick sets the practice and nothing else). Every
   * tap also glides the phones' strip to the card; a swipe moves it already.
   */
  const { ref: trackRef, glide } = useSwipeTrack(index, (i) => {
    setIndex(i);
    setStudyOpen(false);
  });
  const go = (i: number) => {
    const k = Math.min(last, Math.max(0, i));
    setIndex(k);
    setStudyOpen(false);
    glide(k);
  };
  const pick = (k: number) => {
    setIndex(k);
    glide(k);
  };
  useSettledEvent("practice_opened", index, index + 1);

  useEffect(() => {
    const fromHash = () => {
      let hash: string;
      try {
        hash = decodeURIComponent(window.location.hash);
      } catch {
        return; // not valid percent-encoding, so no practice's anchor
      }
      const m = /^#practice-([1-9])$/.exec(hash);
      if (!m) return;
      const to = Number(m[1]) - 1;
      if (to > last) return;
      setIndex(to);
      setStudyOpen(false);
      glide(to, false);
      setJump({ to });
    };
    const frame = requestAnimationFrame(fromHash);
    window.addEventListener("hashchange", fromHash);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("hashchange", fromHash);
    };
  }, [glide, last]);

  // Once the practice shows, its card comes to the top; again when the fonts and the page are in
  // (desktop Safari sometimes skips a fresh load's jump: GuideHashScroll, 21 Nov 2026).
  useEffect(() => {
    if (!jump) return;
    const card = () => document.getElementById(`practice-${jump.to + 1}`);
    const toCard = () => card()?.scrollIntoView({ block: "start", behavior: "instant" });
    toCard();
    void document.fonts?.ready.then(toCard);
    window.addEventListener("load", toCard, { once: true });
    return () => window.removeEventListener("load", toCard);
  }, [jump]);

  const tick = (i: number, si: number) => {
    const p = practices[i];
    if (!p) return;
    const key = `${p.id}-${si}`;
    const on = !ticked[key];
    setTicked((t) => ({ ...t, [key]: on }));
    if (on) trackGuide("practice_step_ticked", `${i + 1}-${si + 1}`);
  };
  const rate = (i: number, value: Rating) => {
    const next = rated[i] === value ? null : value;
    setRated((r) => ({ ...r, [i]: next }));
    if (next) trackGuide("practice_rated", `${i + 1}-${next}`);
  };
  const toggleStudy = () => {
    if (!studyOpen) trackGuide("practice_research_opened", index + 1);
    setStudyOpen(!studyOpen);
  };
  const closeStudy = () => {
    setStudyOpen(false);
    studyButton.current?.focus();
  };
  const onStudyKey = (e: KeyboardEvent) => {
    if (e.key !== "Escape" || !studyOpen) return;
    e.preventDefault();
    closeStudy();
  };

  /** A practice card's inside; `peek` draws the faded, inert copy of the next one. */
  const body = (i: number, peek: boolean): ReactNode => {
    const p = practices[i];
    if (!p) return null;
    const after = practices[i + 1];
    const s = stageOf(i);
    const rating = peek ? null : (rated[i] ?? null);
    const showStudy = !peek && studyOpen && i === index;
    return (
      <>
        <div className="flex flex-col gap-[10px]">
          <div
            className="sband flex justify-between items-center gap-[12px] -mt-[36px] -mx-[36px] mb-[18px] py-[16px] px-[36px] min-h-[72px] box-border rounded-[27px_27px_0_0]"
            style={{ background: STAGE_BG[s] }}
          >
            <div className="flex flex-wrap items-baseline gap-y-[4px] gap-x-[14px]">
              <span className="text-[15px] font-bold leading-[1.3]" style={{ color: STAGE_INK[s] }}>
                {p.stage}
              </span>
            </div>
            {!peek && (
              <div className="pcar-top flex gap-[8px] flex-none">
                <button
                  className={`w-[40px] h-[40px] text-ap-ink ${ROUND_BTN} ${i > 0 ? "" : "opacity-[0.35]"}`}
                  type="button"
                  onClick={() => go(i - 1)}
                  aria-label={copy.prev}
                  aria-disabled={i === 0}
                >
                  {arrow(BACK, 18)}
                </button>
                <button
                  className={`w-[40px] h-[40px] text-ap-ink ${ROUND_BTN} ${i < last ? "" : "opacity-[0.35]"}`}
                  type="button"
                  onClick={() => go(i + 1)}
                  aria-label={copy.nextPractice}
                  aria-disabled={i === last}
                >
                  {arrow(FORWARD, 18)}
                </button>
              </div>
            )}
          </div>
          <h3 className="m-0 font-serif text-[32px] font-medium text-ap-ink">{p.name}</h3>
          <ul
            className="mt-[2px] mx-0 mb-[6px] p-0 list-none flex flex-wrap gap-y-[12px] gap-x-[28px]"
            aria-label={copy.glance}
          >
            <li className={GLANCE_LI}>
              <svg {...GRAD_ICON}>
                <title>{copy.timeTitle}</title>
                <circle cx="12" cy="12" r="9" />
                <path d="M12 7v5l3 2" />
              </svg>
              {p.time}
            </li>
            <li className={GLANCE_LI}>
              <svg {...GRAD_ICON}>
                <title>{copy.freqTitle}</title>
                <path d="M17 2l4 4-4 4" />
                <path d="M3 11V9a3 3 0 0 1 3-3h15" />
                <path d="M7 22l-4-4 4-4" />
                <path d="M21 13v2a3 3 0 0 1-3 3H3" />
              </svg>
              {p.freq}
            </li>
            <li className={GLANCE_LI}>
              <svg {...GRAD_ICON}>
                <title>{copy.modeTitle}</title>
                <circle cx="12" cy="8" r="4" />
                <path d="M4 21a8 8 0 0 1 16 0" />
              </svg>
              {p.mode}
            </li>
          </ul>
          <p className="m-0 text-[16px] leading-[1.65] text-ap-body">{p.desc}</p>
        </div>

        <div className="g2 gap-y-[20px] gap-x-[32px] mt-[8px]">
          <div className="flex flex-col gap-[6px]">
            <div className="flex items-center gap-[10px]">
              <svg {...GRAD_ICON}>
                <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z" />
                <circle cx="12" cy="12" r="3" />
              </svg>
              <span className="text-[15px] font-bold text-ap-ink">{copy.expect}</span>
            </div>
            <span className="text-[15px] leading-[1.6] text-ap-body">{p.expect}</span>
          </div>
          <div className="flex flex-col gap-[6px]">
            <div className="flex items-center gap-[10px]">
              <svg {...GRAD_ICON}>
                <path d="M9 18h6" />
                <path d="M10 22h4" />
                <path d="M12 2a7 7 0 0 0-4 12.7c.6.5 1 1.2 1 2V17h6v-.3c0-.8.4-1.5 1-2A7 7 0 0 0 12 2z" />
              </svg>
              <span className="text-[15px] font-bold text-ap-ink">{copy.why}</span>
            </div>
            <span className="text-[15px] leading-[1.6] text-ap-body">{p.why}</span>
          </div>
        </div>

        <div className="flex flex-col gap-[4px] mt-[12px]">
          <div className="text-[15px] font-bold text-ap-ink">{copy.steps}</div>
          <ol className="m-0 p-0 list-none flex flex-col">
            {p.steps.map((text, si) => {
              const on = !peek && !!ticked[`${p.id}-${si}`];
              const inner = (
                <>
                  <span
                    className={`flex-none w-[28px] h-[28px] rounded-full inline-flex items-center justify-center text-[13px] font-bold ${on ? "bg-ap-purple text-white" : "bg-ap-track text-ap-body"}`}
                  >
                    {on ? "✓" : si + 1}
                  </span>
                  <span className="text-[15px] leading-[1.6] pt-[2px]">{text}</span>
                </>
              );
              return (
                <li key={si} className="[border-bottom:1px_solid_#f0edf4]">
                  {peek ? (
                    <div className={`${STEP_ROW} box-content text-ap-ink`} role="presentation">
                      {inner}
                    </div>
                  ) : (
                    <button
                      className={`${STEP_ROW} ${on ? "text-ap-muted" : "text-ap-ink"}`}
                      type="button"
                      onClick={() => tick(i, si)}
                      aria-pressed={on}
                    >
                      {inner}
                    </button>
                  )}
                </li>
              );
            })}
          </ol>
        </div>

        <div className="flex flex-col gap-[10px] mt-[8px] py-[18px] px-[22px] rounded-[18px] bg-[#eef7f1]">
          <span className="inline-flex items-center gap-[8px] text-[15px] font-bold text-ap-ink">
            <svg
              {...LINE}
              className="flex-none"
              width="20"
              height="20"
              viewBox="0 0 24 24"
              stroke="#2e6b47"
              strokeWidth="2"
            >
              <path d="m3 17 6-6 4 4 8-8" />
              <path d="M14 7h7v7" />
            </svg>
            {copy.signs}
          </span>
          <ul className="m-0 p-0 list-none flex flex-col gap-[8px]">
            {p.signs.map((sign) => (
              <li
                key={sign}
                className="flex gap-[10px] items-start text-[15px] leading-[1.55] text-[#1f3d2c]"
              >
                <svg
                  {...LINE}
                  className="flex-none mt-[3px]"
                  width="18"
                  height="18"
                  viewBox="0 0 24 24"
                  stroke="#2e6b47"
                  strokeWidth="2.4"
                >
                  <path d="M20 6 9 17l-5-5" />
                </svg>
                <span>{sign}</span>
              </li>
            ))}
          </ul>
        </div>

        <div className="flex flex-wrap justify-end items-center gap-[10px] mt-[16px]">
          {!peek && after && (
            <button className={INK_PILL} type="button" onClick={() => go(i + 1)}>
              {copy.next}
              <span>{after.name}</span>
              {arrow(FORWARD, 18, "#ffffff")}
            </button>
          )}
        </div>

        <div className="relative pt-[16px] [border-top:1px_solid_#f0edf4] flex flex-wrap items-center gap-y-[8px] gap-x-[16px]">
          {peek ? (
            <div
              className="inline-flex flex-wrap items-center gap-[8px] min-h-[40px] box-content py-[2px] px-0 text-ap-body text-[14px]"
              role="presentation"
            >
              <span className="inline-flex items-center gap-[6px] pt-[6px] pr-[12px] pb-[6px] pl-[8px] rounded-full bg-ap-lilac text-ap-plum text-[13px] font-bold">
                {FLASK}
                {copy.researchBacked}
              </span>
              <span className="underline decoration-[#c9b8f5] underline-offset-[3px]">
                {p.basis.name}
              </span>
            </div>
          ) : (
            <>
              <button
                ref={i === index ? studyButton : undefined}
                className="inline-flex flex-wrap items-center gap-[8px] min-h-[40px] py-[2px] px-0 border-0 bg-transparent text-left text-ap-body text-[14px]"
                type="button"
                onClick={toggleStudy}
                onKeyDown={onStudyKey}
                aria-expanded={showStudy}
                aria-controls={`${studyId}-${i}`}
              >
                <span className="inline-flex items-center gap-[6px] pt-[6px] pr-[12px] pb-[6px] pl-[8px] rounded-full bg-ap-lilac text-ap-plum text-[13px] font-bold">
                  {FLASK}
                  {copy.researchBacked}
                </span>
                <span className="underline decoration-[#c9b8f5] underline-offset-[3px]">
                  {p.basis.name}
                </span>
              </button>
              {showStudy && (
                <div
                  className="absolute left-0 bottom-[calc(100%_-_6px)] z-[3] w-[min(400px,100%)] box-border p-[20px] rounded-[18px] bg-white border border-ap-line shadow-[0_22px_44px_-18px_rgba(22,16,33,0.35)] flex flex-col gap-[10px]"
                  id={`${studyId}-${i}`}
                  role="group"
                  aria-label={copy.researchDialog}
                >
                  <span className="inline-flex items-center gap-[8px] text-[12px] font-extrabold tracking-[.08em] uppercase text-ap-plum">
                    {FLASK}
                    {copy.research}
                  </span>
                  <span className="text-[14px] font-bold text-ap-ink">{p.basis.name}</span>
                  <span className="text-[14px] leading-[1.55] text-ap-body">{p.basis.study}</span>
                  <span className="text-[13px] text-ap-muted">{p.basis.src}</span>
                  <button
                    className="self-start py-[6px] px-0 border-0 bg-transparent text-ap-link text-[13px] font-bold underline"
                    type="button"
                    onClick={closeStudy}
                    onKeyDown={onStudyKey}
                  >
                    {copy.close}
                  </button>
                </div>
              )}
            </>
          )}
          <div className="ml-auto flex items-center gap-[4px]">
            <span className="text-[12px] text-[#787282] mr-[4px]">
              {rating ? copy.thanks : copy.helpful}
            </span>
            <button
              className={THUMB}
              type="button"
              aria-label={copy.yes}
              aria-pressed={rating === "up"}
              onClick={peek ? undefined : () => rate(i, "up")}
            >
              <svg
                {...LINE}
                width="18"
                height="18"
                viewBox="0 0 24 24"
                fill={rating === "up" ? "#e7f4ee" : "none"}
                stroke={rating === "up" ? "#2e6b47" : "#6b6678"}
                strokeWidth="1.6"
              >
                <path d="M7 10v12" />
                <path d="M15 5.88 14 10h5.83a2 2 0 0 1 1.92 2.56l-2.33 8A2 2 0 0 1 17.5 22H4a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2h2.76a2 2 0 0 0 1.79-1.11L12 2a3.13 3.13 0 0 1 3 3.88Z" />
              </svg>
            </button>
            <button
              className={THUMB}
              type="button"
              aria-label={copy.no}
              aria-pressed={rating === "down"}
              onClick={peek ? undefined : () => rate(i, "down")}
            >
              <svg
                {...LINE}
                width="18"
                height="18"
                viewBox="0 0 24 24"
                fill={rating === "down" ? "#fdeee9" : "none"}
                stroke={rating === "down" ? "#b4532a" : "#6b6678"}
                strokeWidth="1.6"
              >
                <path d="M17 14V2" />
                <path d="M9 18.12 10 14H4.17a2 2 0 0 1-1.92-2.56l2.33-8A2 2 0 0 1 6.5 2H20a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-2.76a2 2 0 0 0-1.79 1.11L12 22a3.13 3.13 0 0 1-3-3.88Z" />
              </svg>
            </button>
          </div>
        </div>
      </>
    );
  };

  return (
    <>
      <div className="bg-white rounded-[22px] py-[18px] px-[24px] flex flex-col gap-[8px]">
        <div className="flex flex-wrap justify-between items-center gap-y-[6px] gap-x-[24px]">
          <div className="flex flex-wrap items-baseline gap-y-[4px] gap-x-[12px]">
            <h3 className="m-0 font-serif font-medium text-[20px] leading-[1.25] text-ap-ink">
              {copy.roadmap}
            </h3>
          </div>
        </div>
        <div
          className={`rmt grid ${weeks.length === 4 ? "rmt--4 grid-cols-[repeat(4,minmax(0,1fr))]" : "grid-cols-[repeat(8,minmax(0,1fr))]"} gap-x-[6px] gap-y-[12px] mt-[8px]`}
        >
          {weeks.map((week) => (
            <span
              key={week}
              className="rmt-wk [grid-row:1] text-[12px] font-semibold text-ap-muted text-center pb-[6px] [border-bottom:1px_solid_#16102114]"
              aria-hidden="true"
            >
              {week}
            </span>
          ))}
          {stages.map((stage, wi) => (
            <div
              key={stage.theme}
              className={`rmt-bar rmt-s${wi + 1} bg-white rounded-[20px] p-[10px] flex flex-col gap-[8px] min-w-0 box-border`}
              style={{ gridRow: wi + 2, border: `2px solid ${STAGE_DOT[wi]}73` }}
            >
              {/* Mark, 3 Dec: the phones' roadmap has no week columns, so each bar says its
                  weeks, styled as the columns' labels. Wider screens draw the columns instead and
                  keep this for screen readers, which the columns' labels skip. (not-sr-only
                  zeroes padding and margin, so they're set under the same width.) */}
              <span className="sr-only max-[900px]:not-sr-only max-[900px]:px-[4px] max-[900px]:-mb-[4px] text-[12px] font-semibold text-ap-muted">
                {stage.weeks}
              </span>
              <div
                className="py-0 px-[4px] text-[15px] font-bold leading-[1.3]"
                style={{ color: STAGE_INK[wi] }}
              >
                {stage.theme}
              </div>
              <div className="grid grid-cols-[repeat(auto-fit,minmax(140px,1fr))] gap-[8px]">
                {stage.items.map((i) => {
                  const p = practices[i];
                  if (!p) return null;
                  const on = i === index;
                  const mask = `url("${PRACTICE_ICON_MASKS[p.id]}") center / contain no-repeat`;
                  return (
                    <button
                      key={p.id}
                      className="relative min-w-0 flex items-center gap-[10px] text-left py-[10px] px-[12px] rounded-[14px] text-ap-ink box-border"
                      style={{
                        border: `2px solid ${on ? STAGE_DOT[wi] : "transparent"}`,
                        background: STAGE_BG[wi],
                      }}
                      type="button"
                      onClick={() => pick(i)}
                      aria-pressed={on}
                      aria-controls="practice-detail"
                    >
                      <span
                        className="block w-[22px] h-[22px] flex-none"
                        style={{ background: STAGE_INK[wi], WebkitMask: mask, mask }}
                        aria-hidden="true"
                      />
                      <span className="flex flex-col gap-[2px] min-w-0">
                        <span className="text-[13.5px] font-bold leading-[1.25]">{p.name}</span>
                        <span className="text-[11.5px] text-ap-muted">{p.time}</span>
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      </div>

      <div className="flex flex-col gap-[20px]">
        <div className="pcar relative flex gap-[24px] items-start">
          {/* Mark, 3 Dec: the previous practice is hinted too, fainter, at the window's left edge.
              Before the card in the page, so Tab and a screen reader meet it where it's drawn. */}
          {before && (
            <>
              <div
                className="pcar-prevpeek absolute top-0 bottom-0 left-0 w-[calc(var(--pm)_-_24px)] overflow-hidden rounded-[0_27px_27px_0] bg-white [-webkit-mask-image:linear-gradient(270deg,rgba(0,0,0,.3)_0%,rgba(0,0,0,.04)_100%)] [mask-image:linear-gradient(270deg,rgba(0,0,0,.3)_0%,rgba(0,0,0,.04)_100%)] pointer-events-none"
                aria-hidden="true"
                inert
              >
                <div className="absolute top-0 right-0 w-[1008px] box-border p-[36px] flex flex-col gap-[26px]">
                  {body(index - 1, true)}
                </div>
              </div>
              <button
                className="pcar-prev absolute top-[50%] -mt-[32px] z-[2] w-[64px] h-[64px] rounded-full border-0 bg-ap-ink inline-flex items-center justify-center shadow-[0_14px_30px_-12px_rgba(22,16,33,0.6)]"
                type="button"
                onClick={() => go(index - 1)}
                aria-label={fill(copy.prevNamed, { name: before.name })}
              >
                {arrow(BACK, 26, "#ffffff")}
              </button>
            </>
          )}
          <div className="m-ptrack" id="practice-detail" ref={trackRef}>
            {practices.map((p, i) => (
              <article
                key={p.id}
                id={`practice-${i + 1}`}
                className={`min-w-0 box-border bg-white rounded-[27px] p-[36px] flex flex-col gap-[26px] ${CARD_SHADOW}`}
                aria-label={fill(copy.slide, { n: i + 1 })}
                data-on={i === index}
              >
                {body(i, false)}
              </article>
            ))}
          </div>
          {upNext && (
            <>
              <div
                className="pcar-peek absolute top-0 bottom-0 right-0 left-[calc(100%_-_var(--pm)_-_24px)] overflow-hidden rounded-[27px_0_0_27px] bg-white [-webkit-mask-image:linear-gradient(90deg,rgba(0,0,0,.55)_0%,rgba(0,0,0,.08)_100%)] [mask-image:linear-gradient(90deg,rgba(0,0,0,.55)_0%,rgba(0,0,0,.08)_100%)] pointer-events-none"
                aria-hidden="true"
                inert
              >
                <div className="w-[1008px] box-border p-[36px] flex flex-col gap-[26px]">
                  {body(index + 1, true)}
                </div>
              </div>
              <button
                className="pcar-next absolute top-[50%] -mt-[32px] z-[2] w-[64px] h-[64px] rounded-full border-0 bg-ap-ink inline-flex items-center justify-center shadow-[0_14px_30px_-12px_rgba(22,16,33,0.6)]"
                type="button"
                onClick={() => go(index + 1)}
                aria-label={fill(copy.nextNamed, { name: upNext.name })}
              >
                {arrow(FORWARD, 26, "#ffffff")}
              </button>
            </>
          )}
        </div>
        {/* Which practice shows, read out as it changes; the cards themselves aren't a live
            region, so a move doesn't read a whole card and a ticked step reads nothing. */}
        <p role="status" className="sr-only">
          {fill(copy.dot, { n: index + 1, name: practices[index]?.name ?? "" })}
        </p>

        <div className="pcar-nav flex items-center justify-center gap-[16px]">
          <button
            className={`w-[44px] h-[44px] text-ap-ink ${ROUND_BTN} ${index > 0 ? "" : "opacity-[0.35]"}`}
            type="button"
            onClick={() => go(index - 1)}
            aria-label={copy.prev}
            aria-disabled={index === 0}
          >
            {arrow(BACK, 18)}
          </button>
          <div className="flex items-center gap-[6px]">
            {practices.map((p, k) => {
              const on = k === index;
              return (
                <button
                  key={p.id}
                  className="w-[24px] h-[24px] p-0 border-0 bg-transparent inline-flex items-center justify-center"
                  type="button"
                  onClick={() => pick(k)}
                  aria-label={fill(copy.dot, { n: k + 1, name: p.name })}
                  aria-current={on ? "step" : undefined}
                >
                  <span
                    className="block h-[8px] rounded-full motion-safe:[transition:width_.25s,background-color_.25s]"
                    style={{
                      width: on ? 28 : 8,
                      background: on ? STAGE_DOT[stageOf(k)] : "#d8d3dc",
                    }}
                  />
                </button>
              );
            })}
          </div>
          <button
            className={`w-[44px] h-[44px] text-ap-ink ${ROUND_BTN} ${index < last ? "" : "opacity-[0.35]"}`}
            type="button"
            onClick={() => go(index + 1)}
            aria-label={copy.nextPractice}
            aria-disabled={index === last}
          >
            {arrow(FORWARD, 18)}
          </button>
        </div>
      </div>
    </>
  );
}
