"use client";

/**
 * The Libido Blueprint survey: intro with consent, every question in the spec's order with its
 * show/skip rules, then the result. Answers stay in the browser until the end; the server scores them.
 *
 * The question screens wear the main survey's design, built from its own parts in features/survey:
 * the card, answer buttons, ring scale, progress and the Previous / Next footer (LoveIQ Sync,
 * 4 Dec 2026: keep the existing button design for the new survey for now).
 */
import { useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";

import type { SurveyQuestion } from "@/data/survey-data";
import { track } from "@features/analytics/client";
import SurveyControls from "@features/survey/ui/SurveyControls";
import SurveyNav from "@features/survey/ui/SurveyNav";
import SurveyProgress from "@features/survey/ui/SurveyProgress";
import { useAutoAdvance } from "@features/survey/ui/hooks/useAutoAdvance";
import AlertCircleIcon from "@features/survey/ui/questions/AlertCircleIcon";
import ChoiceCard from "@features/survey/ui/questions/ChoiceCard";
import QuestionHeading from "@features/survey/ui/questions/QuestionHeading";
import ScaleQuestion from "@features/survey/ui/questions/ScaleQuestion";
import { getCsrfToken } from "@shared/http/csrf-client";

import { isShown, pruneHidden, toggleC6, type Answers, type Item, type Part } from "../logic/items";
import type { LibidoResult } from "../logic/score";
import Results from "./Results";

const PART_LABEL: Record<Part, string> = {
  intake: "About you",
  sesii: "Part 1 of 6 · Turning on and off",
  sdi2: "Part 2 of 6 · Your desire",
  desire: "Part 3 of 6 · About your desire",
  body: "Part 4 of 6 · Body and feelings",
  lately: "Part 5 of 6 · How you’ve been lately",
  relationship: "Part 6 of 6 · Your relationship",
};

/** The spec writes our own answer labels in lower case ("woman", "medication"); the screen shows sentence case. */
const sentence = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** "About 10 minutes" on the intro: the footer's time left counts down from it. */
const MINUTES = 10;
const NEXT_HINT_ID = "lb-next-hint";
const ANSWER_TYPE = {
  single: "single",
  multi: "multiple",
  number: "open",
  scale: "scale",
} as const;

type Screen = { kind: "part"; part: "sesii" | "sdi2" } | { kind: "item"; item: Item };
type Stage = "intro" | "survey" | "adults" | "sending" | "error" | "done";
type OnAnswer = (value: Answers[string] | undefined, advance?: boolean) => void;

/** The screens for these answers: every shown question, with the two instruments' instructions first. */
function screensFor(items: readonly Item[], a: Answers): Screen[] {
  const out: Screen[] = [];
  let prev: Part | null = null;
  for (const item of items) {
    if (!isShown(item, a)) continue;
    if (item.part !== prev && (item.part === "sesii" || item.part === "sdi2")) {
      out.push({ kind: "part", part: item.part });
    }
    prev = item.part;
    out.push({ kind: "item", item });
  }
  return out;
}

/** An item in the main survey's question shape, for its heading and scale. */
function asQuestion(item: Item): SurveyQuestion {
  return {
    qId: item.id,
    cId: 0,
    chapter: PART_LABEL[item.part],
    question: item.text ?? "",
    answerType: ANSWER_TYPE[item.type],
    options: [],
    required: item.required,
    guide: "",
    supportAndGuidance: "",
    ...(item.scale && {
      scaleLabels: { low: item.scale.minLabel ?? "", high: item.scale.maxLabel ?? "" },
    }),
  };
}

/** The main survey's orange button (its intro's Continue). */
const cta =
  "inline-flex h-[54px] items-center justify-center gap-3 self-start rounded-full bg-[#fe6839] px-8 text-[16px] font-bold uppercase tracking-[0.1em] text-white shadow-[0_15px_22px_rgba(254,104,57,0.2),0_6px_9px_rgba(254,104,57,0.2)] transition hover:-translate-y-[2px] hover:shadow-[0_18px_28px_rgba(254,104,57,0.28),0_8px_12px_rgba(254,104,57,0.24)] focus-visible-ring disabled:pointer-events-none disabled:opacity-40 disabled:shadow-none sm:h-[60px] sm:gap-4 sm:px-9 sm:text-[18px]";
const box =
  "mt-0.5 h-5 w-5 shrink-0 cursor-pointer rounded border-ap-field accent-[rgb(var(--ap-purple))]";
const link = "underline underline-offset-2 hover:text-ap-ink";

const ArrowRight = () => (
  <svg
    aria-hidden
    className="h-5 w-5 sm:h-6 sm:w-6"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2.2"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <path d="M5 12h14" />
    <path d="m12 5 7 7-7 7" />
  </svg>
);

/** The main survey's page: white, with its two soft blurs. */
function Page({ children }: { children: ReactNode }) {
  return (
    <main
      id="main-content"
      className="relative flex min-h-dvh flex-col bg-white font-sans text-ap-body"
    >
      <div aria-hidden className="pointer-events-none fixed inset-0 overflow-hidden">
        <div className="absolute -left-40 -top-40 h-[500px] w-[500px] rounded-full bg-[rgba(167,139,250,0.10)] blur-[120px]" />
        <div className="absolute -bottom-40 -right-40 h-[500px] w-[500px] rounded-full bg-[rgba(254,104,57,0.08)] blur-[120px]" />
      </div>
      {children}
    </main>
  );
}

export default function LibidoBlueprintSurvey({
  items,
  intros,
}: {
  items: readonly Item[];
  intros: { sesii: string; sdi2: string };
}) {
  const [stage, setStage] = useState<Stage>("intro");
  const [ticks, setTicks] = useState({ data: false, terms: false });
  const [answers, setAnswers] = useState<Answers>({});
  const [pos, setPos] = useState(0);
  /** Next was tapped on a required question left empty: the footer says what is missing. */
  const [blocked, setBlocked] = useState(false);
  const [result, setResult] = useState<LibidoResult | null>(null);
  const { autoAdvance, toggleAutoAdvance } = useAutoAdvance();
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const cardRef = useRef<HTMLElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const footRef = useRef<HTMLDivElement>(null);
  const screens = useMemo(() => screensFor(items, answers), [items, answers]);
  const screen = screens[pos];
  const total = screens.filter((s) => s.kind === "item").length;
  const done = screens.slice(0, pos).filter((s) => s.kind === "item").length;

  // Placed as the main survey places its card: from 640px the card sits a little above the middle
  // of the window, on a phone the question a little above the middle of the room over the buttons.
  // Once per screen, so a pick grows the card downward instead of moving what was just pressed.
  // ponytail: a copy of SurveyEngine's effect; share one hook when this survey leaves beta.
  useLayoutEffect(() => {
    if (stage !== "survey") return;
    let placedWidth = -1;
    const place = () => {
      const wrap = wrapRef.current;
      const card = cardRef.current;
      const body = bodyRef.current;
      const foot = footRef.current;
      if (!wrap || !card || !body || !foot) return;
      placedWidth = window.innerWidth;
      const banner =
        parseFloat(
          getComputedStyle(document.documentElement).getPropertyValue("--liq-consent-h")
        ) || 0;
      const room = window.innerHeight - banner;
      wrap.style.paddingTop = "";
      body.style.paddingTop = "";
      if (
        typeof window.matchMedia === "function" &&
        window.matchMedia("(min-width: 640px)").matches
      ) {
        wrap.style.paddingTop = `${Math.max(24, Math.floor((room - card.offsetHeight) * 0.4))}px`;
        return;
      }
      const first = body.firstElementChild;
      const last = body.lastElementChild;
      if (!first || !last) return;
      const content = last.getBoundingClientRect().bottom - first.getBoundingClientRect().top;
      const top = parseFloat(getComputedStyle(body).paddingTop) || 0;
      // 24px always kept between the content and the buttons.
      const free = room - foot.offsetHeight - top - content - 24;
      if (free > 0) body.style.paddingTop = `${top + Math.floor(free * 0.4)}px`;
    };
    const onResize = () => {
      if (window.innerWidth !== placedWidth) place();
    };
    place();
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [stage, pos, total]);

  const stopTimer = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
  };

  async function submit(a: Answers) {
    setStage("sending");
    try {
      const res = await fetch("/api/libido-blueprint", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-csrf-token": getCsrfToken() },
        body: JSON.stringify({ answers: a, consent: true }),
      });
      if (!res.ok) throw new Error(String(res.status));
      const body = (await res.json()) as { result: LibidoResult };
      setResult(body.result);
      setStage("done");
      track("libido_blueprint_finish");
      window.scrollTo(0, 0);
    } catch {
      setStage("error");
    }
  }

  /** Next: a required question needs its answer, under 18 ends here, the last screen sends. */
  function goNext(a: Answers) {
    stopTimer();
    const after = screensFor(items, a);
    const cur = after[pos];
    if (cur?.kind === "item") {
      const v = a[cur.item.id];
      if (v === undefined && cur.item.required) {
        setBlocked(true);
        return;
      }
      if (cur.item.id === "INT.A" && typeof v === "number" && v < 18) {
        setAnswers({});
        setPos(0);
        setStage("adults");
        return;
      }
      if (v !== undefined)
        track("libido_blueprint_answer", { item: cur.item.id, part: cur.item.part });
    }
    setBlocked(false);
    if (pos + 1 < after.length) setPos(pos + 1);
    else void submit(a);
  }

  function goPrev() {
    stopTimer();
    setBlocked(false);
    if (pos === 0) setStage("intro");
    else setPos(pos - 1);
  }

  /**
   * Records an answer, or clears it (L11 then drops the answers it hides). With Auto-advance on, a
   * single choice or a scale point moves on 350 ms later, as in the main survey.
   */
  function setAnswer(item: Item, value: Answers[string] | undefined, advance = false) {
    stopTimer();
    const next = { ...answers };
    if (value === undefined) delete next[item.id];
    else next[item.id] = value;
    const pruned = pruneHidden(next);
    setAnswers(pruned);
    setBlocked(false);
    if (advance && autoAdvance) timer.current = setTimeout(() => goNext(pruned), 350);
  }

  if (stage === "done" && result) return <Results result={result} />;

  if (stage === "survey" && screen) {
    const item = screen.kind === "item" ? screen.item : null;
    const value = item ? answers[item.id] : undefined;
    const hasAnswer = value !== undefined;
    const showHint = blocked && !hasAnswer;
    const label = screen.kind === "part" ? PART_LABEL[screen.part] : "";
    return (
      <Page>
        {/* The main survey's question screen (SurveyEngine): on a phone the card is the screen,
            from 640px a 720px card with a border. */}
        <div
          ref={wrapRef}
          className="relative z-10 mx-auto flex w-full max-w-[768px] flex-1 flex-col sm:flex-none sm:px-6 sm:pb-6"
        >
          <section
            ref={cardRef}
            aria-label={item ? `Question ${done + 1} of ${total}` : label}
            className="relative flex flex-1 flex-col bg-white sm:rounded-[22px] sm:border sm:border-[rgba(22,16,33,0.09)]"
          >
            <p className="sr-only" aria-live="polite">
              {item ? `Question ${done + 1} of ${total}: ${item.text}` : label}
            </p>
            <div className="px-[18.4px] pt-3 sm:px-[35px] sm:pt-[22px]">
              <SurveyControls autoAdvance={autoAdvance} onToggleAutoAdvance={toggleAutoAdvance} />
            </div>
            <div
              key={pos}
              ref={bodyRef}
              className="ph-no-capture flex flex-1 flex-col gap-5 px-[18.4px] pb-3 pt-[22.4px] motion-safe:animate-[survey-fade-up_0.4s_cubic-bezier(0.16,1,0.3,1)_backwards] sm:px-[35px] sm:pt-[33px]"
            >
              {screen.kind === "item" ? (
                <Question
                  item={screen.item}
                  value={value}
                  onAnswer={(v, advance) => setAnswer(screen.item, v, advance)}
                  onEnter={() => goNext(answers)}
                />
              ) : (
                <PartIntro
                  part={screen.part}
                  text={screen.part === "sesii" ? intros.sesii : intros.sdi2}
                />
              )}
            </div>
            <div
              ref={footRef}
              className="sticky bottom-[var(--liq-consent-h,0px)] z-20 bg-white sm:rounded-b-[21px] [@media(max-height:500px)]:static"
            >
              <p
                id={NEXT_HINT_ID}
                aria-live="polite"
                className={
                  showHint
                    ? "flex items-center gap-1.5 px-[18.4px] pt-5 font-sans text-[13px] font-medium text-[#ef4444] sm:px-[35px]"
                    : "sr-only"
                }
              >
                {showHint ? (
                  <>
                    <AlertCircleIcon />
                    Answer this question to continue.
                  </>
                ) : null}
              </p>
              <SurveyNav
                canGoBack
                canGoNext={!item || hasAnswer || !item.required}
                // Drawn ready on an optional question left empty: Next skips it.
                hasAnswer={hasAnswer || !item?.required}
                onPrevious={goPrev}
                onNext={() => goNext(answers)}
                nextHintId={NEXT_HINT_ID}
                progress={<SurveyProgress index={done} total={total} totalMinutes={MINUTES} />}
              />
            </div>
          </section>
        </div>
      </Page>
    );
  }

  return (
    <Page>
      <div className="relative z-10 mx-auto w-full max-w-[560px] px-5 pb-16 pt-10 sm:pt-16">
        {stage === "intro" && (
          <section aria-labelledby="lb-title" className="flex flex-col gap-6">
            <p className="text-[13px] font-semibold uppercase tracking-[0.14em] text-ap-plum">
              LoveIQ · Beta
            </p>
            <h1
              id="lb-title"
              className="font-serif text-[36px] leading-[1.1] text-ap-ink sm:text-[44px]"
            >
              Desire Blueprint
            </h1>
            <p className="text-[18px] leading-relaxed">
              What turns you on, what turns you off, and how much you want right now.
            </p>
            <ul className="flex flex-col gap-1.5 text-[15px] text-ap-muted">
              <li>About 70 questions, about 10 minutes</li>
              <li>No name or email needed</li>
              <li>For adults 18 and over</li>
            </ul>
            <div className="flex flex-col gap-3 rounded-[22px] border border-ap-field px-4 py-4 text-[14px] leading-snug sm:px-5">
              <label className="flex cursor-pointer items-start gap-3">
                <input
                  type="checkbox"
                  checked={ticks.data}
                  onChange={(e) => setTicks({ ...ticks, data: e.target.checked })}
                  className={box}
                />
                <span>
                  I’m 18 or older, and I agree that LoveIQ may store my answers about my sex life
                  and health to show me my results and to improve this test.
                </span>
              </label>
              <label className="flex cursor-pointer items-start gap-3">
                <input
                  type="checkbox"
                  checked={ticks.terms}
                  onChange={(e) => setTicks({ ...ticks, terms: e.target.checked })}
                  className={box}
                />
                <span>
                  I accept the{" "}
                  <a href="/terms-and-conditions" target="_blank" className={link}>
                    Terms &amp; Conditions
                  </a>{" "}
                  and{" "}
                  <a href="/terms-of-use" target="_blank" className={link}>
                    Terms of Use
                  </a>
                  , and I have read the{" "}
                  <a href="/privacy-policy" target="_blank" className={link}>
                    Privacy Policy
                  </a>{" "}
                  and the{" "}
                  <a href="/medical-disclaimer" target="_blank" className={link}>
                    Medical &amp; Psychological Disclaimer
                  </a>
                  .
                </span>
              </label>
            </div>
            <button
              type="button"
              className={cta}
              disabled={!ticks.data || !ticks.terms}
              onClick={() => {
                setStage("survey");
                setPos(0);
                track("libido_blueprint_start");
              }}
            >
              Start
              <ArrowRight />
            </button>
            <p className="text-[13px] text-ap-muted">
              This test screens and describes. It’s not a diagnosis.
            </p>
          </section>
        )}

        {stage === "adults" && (
          <section className="flex flex-col gap-5">
            <h1 className="font-serif text-[30px] text-ap-ink">This one is for adults</h1>
            <p className="text-[17px]">Desire Blueprint is only for people aged 18 and over.</p>
            <button type="button" className={cta} onClick={() => setStage("intro")}>
              Back to start
            </button>
          </section>
        )}

        {(stage === "sending" || stage === "error") && (
          <section className="flex flex-col gap-5" role="status">
            <h1 className="font-serif text-[30px] text-ap-ink">
              {stage === "sending" ? "Working out your results…" : "Your answers didn’t save"}
            </h1>
            {stage === "error" && (
              <button type="button" className={cta} onClick={() => void submit(answers)}>
                Try again
              </button>
            )}
          </section>
        )}
      </div>
    </Page>
  );
}

/** The instructions before the SESII-W/M and the SDI-2, from their licensed wording. */
function PartIntro({ part, text }: { part: "sesii" | "sdi2"; text: string }) {
  return (
    <div className="flex flex-col gap-[8.8px]">
      <h2 className="break-words font-serif text-[22.4px] font-medium leading-[1.2] text-[#161021] sm:text-[32px]">
        {PART_LABEL[part].split(" · ")[1]}
      </h2>
      <p className="whitespace-pre-line font-sans text-[15px] leading-[1.6] text-[#4a4458]">
        {text}
      </p>
    </div>
  );
}

function Question({
  item,
  value,
  onAnswer,
  onEnter,
}: {
  item: Item;
  value: Answers[string];
  onAnswer: OnAnswer;
  onEnter: () => void;
}) {
  const question = asQuestion(item);
  if (item.type === "scale")
    return (
      <ScaleQuestion
        question={question}
        value={typeof value === "number" ? value : null}
        onChange={(v) => onAnswer(v, true)}
        min={item.scale!.min}
        max={item.scale!.max}
      />
    );
  const picked: readonly string[] = Array.isArray(value) ? value : [];

  return (
    <div className="flex flex-col gap-5">
      <QuestionHeading question={question} />

      {item.type === "single" && (
        <div className="flex flex-col gap-3" role="radiogroup" aria-label={item.text}>
          {item.options!.map((o) => (
            <ChoiceCard
              key={String(o.value)}
              label={sentence(o.label ?? String(o.value))}
              selected={value === o.value}
              dimmed={value !== undefined && value !== o.value}
              onClick={() => onAnswer(o.value, true)}
            />
          ))}
        </div>
      )}

      {item.type === "multi" && (
        <div className="flex flex-col gap-3" role="group" aria-label={item.text}>
          {item.options!.map((o) => (
            <ChoiceCard
              key={String(o.value)}
              multi
              label={sentence(o.label ?? String(o.value))}
              selected={picked.includes(String(o.value))}
              onClick={() => {
                const next = toggleC6(picked, String(o.value));
                onAnswer(next.length ? next : undefined);
              }}
            />
          ))}
        </div>
      )}

      {item.type === "number" && (
        <NumberField label={item.text ?? ""} value={value} onAnswer={onAnswer} onEnter={onEnter} />
      )}
    </div>
  );
}

/** The age, in the main survey's text field: digits only, kept once it reads as an age. Enter is Next. */
function NumberField({
  label,
  value,
  onAnswer,
  onEnter,
}: {
  label: string;
  value: Answers[string];
  onAnswer: OnAnswer;
  onEnter: () => void;
}) {
  const [text, setText] = useState(typeof value === "number" ? String(value) : "");
  return (
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        onEnter();
      }}
    >
      <input
        type="text"
        inputMode="numeric"
        autoComplete="off"
        maxLength={3}
        aria-label={label}
        placeholder="Type your answer…"
        value={text}
        onChange={(e) => {
          const digits = e.target.value.replace(/\D/g, "");
          setText(digits);
          const n = Number(digits);
          onAnswer(digits && n >= 1 && n <= 120 ? n : undefined);
        }}
        className="w-full border-b-2 border-[rgba(107,91,149,0.2)] bg-transparent pb-3 pt-2 font-sans text-[22px] text-[#161021] placeholder:text-black/30 focus:border-[rgba(107,91,149,0.4)] focus:outline-none sm:text-[24px]"
      />
    </form>
  );
}
