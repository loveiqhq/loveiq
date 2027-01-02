"use client";

import { useRef, useState, type FormEvent } from "react";
import WNavSection from "@features/landing/ui/white/WNavSection";
import WFooterSection from "@features/landing/ui/white/WFooterSection";
import {
  find,
  group,
  GROUPS,
  MIN,
  question,
  quote,
  sayingSo,
  shares,
  type GroupId,
  type QuestionId,
} from "@features/ask/logic/examples";
import "./ask.css";

const SCALE = [
  "Not true at all",
  "Mostly not true",
  "Slightly not true",
  "Mixed",
  "Slightly true",
  "Mostly true",
  "Completely true",
];
const SOURCE = "LoveIQ survey, March to October 2026";

/** Seven rings, one for each answer on the survey's scale: the more people picked it, the bigger. */
function Rings({ s }: { s: number[] | null }) {
  return (
    <div className="ask-chart">
      <svg
        viewBox="0 0 700 150"
        role="img"
        aria-label={
          s
            ? s.map((n, i) => `${SCALE[i]}: ${n}%`).join(", ")
            : "Seven empty rings: too few people answered"
        }
      >
        <line x1="50" x2="650" y1="75" y2="75" />
        {SCALE.map((label, i) => (
          <circle
            key={label}
            cx={50 + i * 100}
            cy="75"
            r="10"
            className={s && i > 3 ? "on" : undefined}
            style={{
              transform: `scale(${s ? Math.max(0.7, Math.sqrt(s[i]!) * 0.88).toFixed(3) : 0.9})`,
              transitionDelay: `${i * 22}ms`,
            }}
          />
        ))}
      </svg>
      <ol aria-hidden="true">
        {SCALE.map((label, i) => (
          <li key={label} data-on={s ? i > 3 : undefined}>
            {s ? `${s[i]}%` : "?"}
          </li>
        ))}
      </ol>
      <p aria-hidden="true">
        <span>{SCALE[0]}</span>
        <span>{SCALE[6]}</span>
      </p>
    </div>
  );
}

/** Ask LoveIQ: a journalist's question, one number to quote, and what stands behind it. */
export default function AskPage({ q, who }: { q?: string; who?: string }) {
  const [asked, setAsked] = useState<QuestionId>(question(q).id);
  const [forWhom, setForWhom] = useState<GroupId>(group(who).id);
  const [text, setText] = useState("");
  const [copied, setCopied] = useState<"quote" | "link" | "failed" | null>(null);
  const answerRef = useRef<HTMLElement>(null);

  const Q = question(asked);
  const G = group(forWhom);
  const s = shares(Q, G);
  const found = find(text);
  const line = s && quote(Q, G, s);

  const show = (id: QuestionId, g: GroupId) => {
    setAsked(id);
    setForWhom(g);
    setCopied(null);
    window.history.replaceState(null, "", `?q=${id}&for=${g}`);
  };
  const pick = (id: QuestionId) => {
    show(id, forWhom);
    setText("");
    const top = answerRef.current?.getBoundingClientRect().top ?? 0;
    if (top > window.innerHeight * 0.6)
      answerRef.current?.scrollIntoView({
        block: "start",
        behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth",
      });
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (text.trim() && found[0]) pick(found[0].id);
  };
  const copy = (what: "quote" | "link", value: string) =>
    navigator.clipboard.writeText(value).then(
      () => setCopied(what),
      () => setCopied("failed")
    );

  return (
    <main id="main-content" className="ask">
      <WNavSection />
      <p className="ask-note">
        <strong>Design preview.</strong> Every number on this page is an example, not a result.
      </p>

      <div className="ask-shell">
        <section className="ask-left" aria-labelledby="ask-title">
          <h1 id="ask-title">Ask our survey a question.</h1>
          <p className="ask-lead">
            You get one number to quote, who answered, and how to name the source.
          </p>
          <form onSubmit={submit} role="search">
            <label htmlFor="ask-field">What would you like to know?</label>
            <div className="ask-field">
              <input
                id="ask-field"
                type="text"
                autoComplete="off"
                enterKeyHint="search"
                placeholder="Who wants more variety?"
                value={text}
                onChange={(e) => setText(e.target.value)}
                aria-controls="ask-list"
              />
              <button type="submit">Ask</button>
            </div>
          </form>
          {found.length ? (
            <ul id="ask-list" className="ask-list">
              {found.map((x) => (
                <li key={x.id}>
                  <button
                    type="button"
                    aria-current={x.id === asked || undefined}
                    onClick={() => pick(x.id)}
                  >
                    {x.ask}
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p id="ask-list" className="ask-none" role="status">
              We haven&rsquo;t asked that yet, so there&rsquo;s no number. Write to{" "}
              <a href="mailto:hello@loveiq.org">hello@loveiq.org</a> and we&rsquo;ll tell you what
              we do know.
            </p>
          )}
        </section>

        <section className="ask-answer" ref={answerRef} aria-labelledby="ask-quote">
          <fieldset>
            <legend>Who should it be about?</legend>
            {GROUPS.map((g) => (
              <button
                key={g.id}
                type="button"
                aria-pressed={g.id === forWhom}
                onClick={() => show(asked, g.id)}
              >
                {g.label}
              </button>
            ))}
          </fieldset>

          <div aria-live="polite">
            <h2 id="ask-quote" key={asked + forWhom}>
              {s ? (
                <>
                  <b>{sayingSo(s)}%</b> of {G.of} say {Q.says}.
                </>
              ) : (
                <>Too few people to give you a number.</>
              )}
            </h2>
          </div>

          <Rings s={s} />

          <dl>
            <div>
              <dt>Who answered</dt>
              <dd>
                {G.people.toLocaleString("en-GB")} {G.of}
              </dd>
            </div>
            <div>
              <dt>What they rated</dt>
              <dd>&ldquo;{Q.item}&rdquo;</dd>
            </div>
            <div>
              <dt>{s ? "What counts" : "Why no number"}</dt>
              <dd>
                {s
                  ? "The filled rings: a 5, 6 or 7 on a scale of 7."
                  : `We show one from ${MIN} people up, so nobody can be worked out.`}
              </dd>
            </div>
            <div>
              <dt>Keep in mind</dt>
              <dd>They chose to take part, in English. They aren&rsquo;t a whole country.</dd>
            </div>
          </dl>

          <div className="ask-actions">
            <button
              type="button"
              className="main"
              disabled={!line}
              onClick={() =>
                line &&
                copy("quote", `[Example, not a result] ${line} (${SOURCE}, ${G.people} ${G.of})`)
              }
            >
              {copied === "quote" ? "Copied" : "Copy quote and source"}
            </button>
            <button type="button" onClick={() => copy("link", window.location.href)}>
              {copied === "link" ? "Copied" : "Copy link"}
            </button>
            <span role="status">
              {copied === "failed" ? "Couldn\u2019t copy. Please select the text instead." : ""}
            </span>
          </div>
        </section>
      </div>

      <section className="ask-how" aria-labelledby="ask-how">
        <h2 id="ask-how">What stands behind a number</h2>
        <ul>
          <li>
            <h3>At least {MIN} people</h3>
            <p>With fewer, you get no number. That keeps every single answer private.</p>
          </li>
          <li>
            <h3>Counts only</h3>
            <p>This page knows how many people picked an answer. It never sees who they are.</p>
          </li>
          <li>
            <h3>The exact words</h3>
            <p>You see the sentence people rated, so you can judge the number yourself.</p>
          </li>
        </ul>
      </section>
      <WFooterSection />
    </main>
  );
}
