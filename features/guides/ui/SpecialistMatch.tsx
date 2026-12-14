"use client";
import { useEffect, useId, useRef, useState } from "react";
import type { SPECIALISTS } from "@features/guides/content/body-confidence";
import type { MatchQuestion } from "@features/guides/content/body-confidence-lists";
import { fill } from "./fill";
import { trackGuide } from "./track";

type Stage = "q" | "city" | "email" | "done";
type Survey = {
  stage: Stage;
  /** The question shown (an index into the questions). */
  qi: number;
  /** Each question's answer, by its key: an option's id. */
  ans: Record<string, string>;
  city: string;
  email: string;
  consent: boolean;
  err: string;
};
const START: Survey = { stage: "q", qi: 0, ans: {}, city: "", email: "", consent: false, err: "" };

/** The six bars: when, help, who, meet (or the city), budget, email. */
const STEPS = 6;
const okEmail = (email: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());

const BACK =
  "inline-flex items-center gap-[6px] min-h-[40px] py-[8px] px-[4px] border-0 bg-transparent text-white text-[14px] font-semibold self-start";
const WHITE_BTN =
  "inline-flex items-center justify-center gap-[8px] box-border rounded-full border-0 bg-white text-ap-ink font-bold w-full";
const FIELD =
  "min-h-[52px] py-[12px] px-[16px] box-border rounded-[14px] border border-white bg-white text-[16px] text-ap-ink w-full placeholder:text-[#757575]";
const LABEL = "font-serif text-[20px] leading-[1.3] text-white";
const ALERT = "text-[14px] font-bold text-[#ffe3d9]";

function Icon({ d }: { d: string }) {
  return (
    <svg
      aria-hidden="true"
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className="flex-none"
    >
      <path d={d} />
    </svg>
  );
}
const ARROW = "M5 12h14M13 6l6 6-6 6";
const ARROW_BACK = "M19 12H5M11 6l-6 6 6 6";

/**
 * The specialist lead survey: five questions (a city when they'd meet in person), then an email
 * and consent, then thanks. As the board, it stores and sends nothing yet: production keeps it
 * off (features/guides/server/access.ts). Its events carry a question's and an option's ids, or
 * which field was used, never what was typed. Each step moves focus to its question or field.
 */
export function SpecialistMatch({
  copy,
  questions,
}: {
  copy: Omit<typeof SPECIALISTS, "title" | "intro" | "examplesNote">;
  questions: MatchQuestion[];
}) {
  const [s, setS] = useState<Survey>(START);
  const set = (p: Partial<Survey>) => setS((prev) => ({ ...prev, ...p }));
  const id = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const focusRef = useRef<HTMLElement | null>(null);
  /** Set when the reader moves to another step: the next render focuses its first element. */
  const moved = useRef(false);
  /** The fields counted in this run (once each). */
  const used = useRef(new Set<string>());

  const last = questions.length - 1;
  const meetAt = questions.findIndex((x) => x.key === "meet");
  const q = questions[s.qi]!;
  const a = s.ans;
  const step = s.stage === "email" ? STEPS : s.stage === "city" ? meetAt + 1 : s.qi + 1;

  // The section counts once, the first time it comes into view.
  useEffect(() => {
    const el = rootRef.current?.closest("section") ?? rootRef.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    let seen = false;
    const io = new IntersectionObserver(
      (entries) => {
        if (seen || !entries.some((e) => e.isIntersecting)) return;
        seen = true;
        trackGuide("specialist_section_view");
        io.disconnect();
      },
      { threshold: 0.2 }
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);

  useEffect(() => {
    if (!moved.current) return;
    moved.current = false;
    focusRef.current?.focus();
  }, [s.stage, s.qi]);

  const go = (p: Partial<Survey>) => {
    moved.current = true;
    set(p);
  };
  const pick = (value: string) => {
    trackGuide(s.qi === 0 ? "match_start" : "match_step", `${q.key}=${value}`);
    const ans = { ...a, [q.key]: value };
    if (q.key === "meet" && value === "inperson") go({ ans, stage: "city", err: "" });
    else if (s.qi < last) go({ ans, qi: s.qi + 1 });
    else go({ ans, stage: "email" });
  };
  const back = () => {
    trackGuide("match_step", "back");
    if (s.stage === "email") go({ stage: "q", qi: last, err: "" });
    else if (s.stage === "city") go({ stage: "q", qi: meetAt, err: "" });
    else if (s.qi === meetAt + 1 && a.meet === "inperson") go({ stage: "city" });
    else if (s.qi > 0) go({ qi: s.qi - 1 });
  };
  const usedOnce = (field: "city" | "email") => {
    if (used.current.has(field)) return;
    used.current.add(field);
    trackGuide("match_step", field);
  };
  const cityNext = () => {
    trackGuide("match_step", "city-continue");
    if (s.city.trim().length < 2) return set({ err: copy.cityError });
    go({ stage: "q", qi: meetAt + 1, err: "" });
  };
  const submit = () => {
    if (!okEmail(s.email)) return set({ err: copy.emailError });
    if (!s.consent) return set({ err: copy.consentError });
    trackGuide("match_submit");
    go({ stage: "done", err: "" });
  };
  const restart = () => {
    trackGuide("match_step", "restart");
    used.current = new Set();
    moved.current = true;
    setS(START);
  };

  const summary = questions
    .filter((x) => a[x.key])
    .map((x) => {
      const label = x.opts.find(([v]) => v === a[x.key])?.[1] ?? "";
      return x.key === "meet" && a.meet === "inperson" && s.city ? `${label} (${s.city})` : label;
    })
    .join(" · ");
  const stepText = (
    <span id={`${id}-step`} className="sr-only">
      {fill(copy.step, { n: step })}
    </span>
  );
  const err = s.err ? (
    <span id={`${id}-err`} role="alert" className={ALERT}>
      {s.err}
    </span>
  ) : null;
  const describedBy = (help: string) => `${id}-step ${id}-${help}${s.err ? ` ${id}-err` : ""}`;
  const backButton = (
    <button type="button" className={BACK} onClick={back}>
      <Icon d={ARROW_BACK} />
      {copy.back}
    </button>
  );

  return (
    <div
      ref={rootRef}
      className="fdtile [grid-column:4] [grid-row:1] [transform:translateY(-12px)] rounded-[26px] p-[28px] bg-ap-purple flex flex-col gap-[18px] min-h-[580px] box-border shadow-[0_32px_64px_-24px_rgba(121,95,200,0.9)]"
    >
      <div className="flex flex-col gap-[10px]">
        <h3 className="m-0 font-serif text-[30px] font-medium leading-[1.2] text-white">
          {copy.tileTitle}
        </h3>
        <span className="text-[14px] font-semibold text-white">{copy.tileSub}</span>
      </div>
      <span aria-hidden="true" className="block h-[1px] bg-white/35" />
      <div aria-hidden="true" className="grid grid-cols-6 gap-[6px]">
        {Array.from({ length: STEPS }, (_, i) => {
          const cur = s.stage !== "done" && i + 1 === step;
          const past = s.stage === "done" || i + 1 < step;
          return (
            <span
              key={i}
              className={`block h-[5px] rounded-full ${past || cur ? "bg-white" : "bg-white/25"}`}
              style={{ opacity: cur ? 1 : past ? 0.85 : 0.55 }}
            />
          );
        })}
      </div>

      {s.stage === "q" ? (
        <>
          <p
            ref={(el) => {
              focusRef.current = el;
            }}
            tabIndex={-1}
            className={`m-0 ${LABEL}`}
          >
            {stepText} {q.label}
          </p>
          <div
            role="group"
            aria-label={q.label}
            className="grid grid-cols-[minmax(0,1fr)] gap-[10px]"
          >
            {q.opts.map(([value, label]) => {
              const on = a[q.key] === value;
              return (
                <button
                  key={value}
                  type="button"
                  aria-pressed={on}
                  onClick={() => pick(value)}
                  className={`flex items-center min-h-[52px] py-[10px] px-[16px] box-border rounded-[16px] border text-[15px] font-semibold text-left ${
                    on
                      ? "border-white bg-white text-ap-ink"
                      : "border-white/45 bg-[rgba(22,16,33,0.06)] text-white"
                  }`}
                >
                  {label}
                </button>
              );
            })}
          </div>
          {s.qi > 0 ? backButton : null}
        </>
      ) : null}

      {s.stage === "city" ? (
        <>
          {stepText}
          <label htmlFor={`${id}-city`} className={LABEL}>
            {copy.cityLabel}
          </label>
          <span id={`${id}-city-help`} className="text-[14px] leading-[1.6] text-white">
            {copy.cityHelp}
          </span>
          <input
            ref={(el) => {
              focusRef.current = el;
            }}
            id={`${id}-city`}
            type="text"
            autoComplete="address-level2"
            placeholder={copy.cityPlaceholder}
            value={s.city}
            onChange={(e) => {
              usedOnce("city");
              set({ city: e.target.value, err: "" });
            }}
            aria-describedby={describedBy("city-help")}
            aria-invalid={s.err ? true : undefined}
            className={FIELD}
          />
          {err}
          <button
            type="button"
            className={`${WHITE_BTN} min-h-[52px] py-[12px] px-[24px] text-[16px]`}
            onClick={cityNext}
          >
            {copy.continue}
          </button>
          <button type="button" className={BACK} onClick={back}>
            {copy.back}
          </button>
        </>
      ) : null}

      {s.stage === "email" ? (
        <>
          {stepText}
          <label htmlFor={`${id}-email`} className={LABEL}>
            {copy.emailLabel}
          </label>
          <span className="text-[13px] text-white">
            {copy.answers}
            {summary}
          </span>
          <span id={`${id}-email-help`} className="text-[14px] leading-[1.6] text-white">
            {copy.emailHelp}
          </span>
          <input
            ref={(el) => {
              focusRef.current = el;
            }}
            id={`${id}-email`}
            type="email"
            autoComplete="email"
            placeholder={copy.emailPlaceholder}
            value={s.email}
            onChange={(e) => {
              usedOnce("email");
              set({ email: e.target.value, err: "" });
            }}
            aria-describedby={describedBy("email-help")}
            aria-invalid={s.err === copy.emailError ? true : undefined}
            className={FIELD}
          />
          <label className="flex items-start gap-[10px] text-[14px] leading-[1.5] text-white">
            <input
              type="checkbox"
              checked={s.consent}
              onChange={(e) => {
                trackGuide("match_step", "consent");
                set({ consent: e.target.checked, err: "" });
              }}
              aria-invalid={s.err === copy.consentError ? true : undefined}
              className="w-[20px] h-[20px] mt-[1px] mx-0 mb-0 accent-ap-purple flex-none"
            />
            {copy.consent}
          </label>
          {err}
          <button
            type="button"
            className={`${WHITE_BTN} min-h-[56px] py-[12px] px-[24px] text-[16px] whitespace-nowrap`}
            onClick={submit}
          >
            {copy.submit}
            <Icon d={ARROW} />
          </button>
          {backButton}
        </>
      ) : null}

      {s.stage === "done" ? (
        <div role="status" className="flex flex-col gap-[14px]">
          <span className="inline-flex items-center justify-center w-[48px] h-[48px] rounded-full bg-[#e7f4ee] text-[#2e6b47]">
            <svg
              aria-hidden="true"
              width="24"
              height="24"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              className="flex-none"
            >
              <path d="M20 6 9 17l-5-5" />
            </svg>
          </span>
          <span
            ref={(el) => {
              focusRef.current = el;
            }}
            tabIndex={-1}
            className="font-serif text-[22px] leading-[1.25] text-white"
          >
            {copy.doneTitle}
          </span>
          <span className="text-[15px] leading-[1.65] text-white">
            {copy.doneText[0]}
            <b className="text-white">{s.email}</b>
            {copy.doneText[1]}
          </span>
          <span className="text-[14px] leading-[1.6] text-white">{copy.doneNote}</span>
          <button type="button" className={BACK} onClick={restart}>
            {copy.restart}
          </button>
        </div>
      ) : null}
    </div>
  );
}
