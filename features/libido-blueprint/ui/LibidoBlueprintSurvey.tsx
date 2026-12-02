"use client";

/**
 * The Libido Blueprint survey: intro with consent, every question in the spec's order with its
 * show/skip rules, then the result. Answers stay in the browser until the end; the server scores them.
 */
import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";

import { track } from "@features/analytics/client";
import ChoiceCard from "@features/survey/ui/questions/ChoiceCard";
import { getCsrfToken } from "@shared/http/csrf-client";

import {
  isShown,
  pruneHidden,
  toggleC6,
  type Answers,
  type Item,
  type Part,
  type Value,
} from "../logic/items";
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

type Screen = { kind: "part"; part: "sesii" | "sdi2" } | { kind: "item"; item: Item };
type Stage = "intro" | "survey" | "adults" | "sending" | "error" | "done";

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

const box =
  "mt-0.5 h-5 w-5 shrink-0 cursor-pointer rounded border-ap-field accent-[rgb(var(--ap-purple))]";
const link = "underline underline-offset-2 hover:text-ap-ink";
const primary =
  "inline-flex min-h-[52px] items-center justify-center rounded-full bg-[#f26d4f] px-8 font-sans text-[16px] font-semibold text-white transition-opacity disabled:cursor-not-allowed disabled:opacity-40";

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
  const [result, setResult] = useState<LibidoResult | null>(null);
  const screens = useMemo(() => screensFor(items, answers), [items, answers]);
  const screen = screens[pos];
  const total = screens.filter((s) => s.kind === "item").length;
  const done = screens.slice(0, pos).filter((s) => s.kind === "item").length;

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

  /** Records an answer (or a skip) and moves on; L11 drops answers a change has hidden. */
  function answer(item: Item, value: Answers[string] | undefined) {
    if (item.id === "INT.A" && typeof value === "number" && value < 18) {
      setAnswers({});
      setStage("adults");
      return;
    }
    const next = { ...answers };
    if (value === undefined) delete next[item.id];
    else next[item.id] = value;
    const pruned = pruneHidden(next);
    setAnswers(pruned);
    track("libido_blueprint_answer", { item: item.id, part: item.part });
    const after = screensFor(items, pruned);
    if (pos + 1 < after.length) setPos(pos + 1);
    else void submit(pruned);
  }

  if (stage === "done" && result) return <Results result={result} />;

  return (
    <main className="min-h-screen bg-white px-5 pb-16 pt-10 font-sans text-ap-body sm:pt-16">
      <div className="mx-auto w-full max-w-[560px]">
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
              className={primary}
              disabled={!ticks.data || !ticks.terms}
              onClick={() => {
                setStage("survey");
                setPos(0);
                track("libido_blueprint_start");
              }}
            >
              Start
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
            <button type="button" className={primary} onClick={() => setStage("intro")}>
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
              <button type="button" className={primary} onClick={() => void submit(answers)}>
                Try again
              </button>
            )}
          </section>
        )}

        {stage === "survey" && screen && (
          <section className="flex flex-col gap-6">
            <div className="flex items-center justify-between gap-4">
              <button
                type="button"
                onClick={() => (pos === 0 ? setStage("intro") : setPos(pos - 1))}
                className="min-h-[44px] text-[15px] font-medium text-ap-muted hover:text-ap-ink"
              >
                ← Back
              </button>
              <span className="text-[13px] text-ap-muted">
                {done} of {total}
              </span>
            </div>
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#f0eef4]" aria-hidden>
              <div
                className="h-full rounded-full bg-[rgb(var(--ap-purple))] transition-[width] duration-300"
                style={{ width: `${Math.round((done / Math.max(total, 1)) * 100)}%` }}
              />
            </div>
            {screen.kind === "part" ? (
              <PartIntro
                label={PART_LABEL[screen.part]}
                text={screen.part === "sesii" ? intros.sesii : intros.sdi2}
                onNext={() => setPos(pos + 1)}
              />
            ) : (
              <Question
                key={screen.item.id}
                item={screen.item}
                value={answers[screen.item.id]}
                onAnswer={(v) => answer(screen.item, v)}
              />
            )}
          </section>
        )}
      </div>
    </main>
  );
}

function PartIntro({ label, text, onNext }: { label: string; text: string; onNext: () => void }) {
  return (
    <div className="flex flex-col gap-5">
      <p className="text-[13px] font-semibold uppercase tracking-[0.12em] text-ap-plum">{label}</p>
      <p className="whitespace-pre-line text-[16px] leading-relaxed">{text}</p>
      <button type="button" className={primary} onClick={onNext}>
        Continue
      </button>
    </div>
  );
}

function Question({
  item,
  value,
  onAnswer,
}: {
  item: Item;
  value: Answers[string];
  onAnswer: (v: Answers[string] | undefined) => void;
}) {
  const [age, setAge] = useState(typeof value === "number" ? String(value) : "");
  const [picked, setPicked] = useState<string[]>(Array.isArray(value) ? [...value] : []);
  const pick = (v: Value) => setTimeout(() => onAnswer(v), 180);
  // A new question takes the focus, so keyboard and screen-reader users start at its heading.
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), []);

  return (
    <div className="ph-no-capture flex flex-col gap-5">
      <p className="text-[13px] font-semibold uppercase tracking-[0.12em] text-ap-plum">
        {PART_LABEL[item.part]}
      </p>
      <h1
        ref={heading}
        tabIndex={-1}
        className="font-serif text-[24px] leading-snug text-ap-ink outline-none sm:text-[28px]"
      >
        {item.text}
      </h1>

      {item.type === "single" && (
        <div className="flex flex-col gap-3" role="radiogroup" aria-label={item.text}>
          {item.options!.map((o) => (
            <ChoiceCard
              key={String(o.value)}
              label={sentence(o.label ?? String(o.value))}
              selected={value === o.value}
              dimmed={value !== undefined && value !== o.value}
              onClick={() => pick(o.value)}
            />
          ))}
        </div>
      )}

      {item.type === "scale" && (
        <div className="flex flex-col gap-2">
          <div className="flex justify-between gap-1" role="radiogroup" aria-label={item.text}>
            {Array.from(
              { length: item.scale!.max - item.scale!.min + 1 },
              (_, k) => item.scale!.min + k
            ).map((v) => (
              <button
                key={v}
                type="button"
                role="radio"
                aria-checked={value === v}
                onClick={() => pick(v)}
                className={`h-11 min-w-0 flex-1 rounded-[12px] border text-[15px] font-medium transition-colors ${
                  value === v
                    ? "border-[rgba(107,91,149,0.7)] bg-[rgba(107,91,149,0.1)] text-ap-ink"
                    : "border-black/[0.08] bg-[#f5f6f8] text-[#4a4458] hover:bg-[#eef0f4]"
                }`}
              >
                {v}
              </button>
            ))}
          </div>
          <div className="flex justify-between text-[13px] text-ap-muted">
            <span>{item.scale!.minLabel}</span>
            <span className="text-right">{item.scale!.maxLabel}</span>
          </div>
        </div>
      )}

      {item.type === "number" && (
        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            const n = Number(age);
            if (Number.isInteger(n) && n > 0 && n <= 120) onAnswer(n);
          }}
        >
          <input
            type="number"
            inputMode="numeric"
            min={1}
            max={120}
            value={age}
            onChange={(e) => setAge(e.target.value)}
            aria-label={item.text}
            className="w-32 rounded-[12px] border border-black/[0.12] bg-[#f5f6f8] px-4 py-3 text-[18px] text-ap-ink focus:border-[rgba(107,91,149,0.6)] focus:outline-none"
          />
          <button type="submit" className={primary} disabled={!age}>
            Continue
          </button>
        </form>
      )}

      {item.type === "multi" && (
        <div className="flex flex-col gap-3">
          {item.options!.map((o) => (
            <ChoiceCard
              key={String(o.value)}
              multi
              label={sentence(o.label ?? String(o.value))}
              selected={picked.includes(String(o.value))}
              onClick={() => setPicked(toggleC6(picked, String(o.value)))}
            />
          ))}
          <button
            type="button"
            className={primary}
            onClick={() => onAnswer(picked.length ? picked : undefined)}
          >
            Continue
          </button>
        </div>
      )}

      {!item.required && item.type !== "multi" && (
        <button
          type="button"
          onClick={() => onAnswer(undefined)}
          className="min-h-[44px] self-start text-[15px] text-ap-muted underline underline-offset-2 hover:text-ap-ink"
        >
          Skip this question
        </button>
      )}
    </div>
  );
}
