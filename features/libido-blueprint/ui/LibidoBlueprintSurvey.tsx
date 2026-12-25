"use client";

/**
 * The Libido Blueprint survey (Survey Spec v1.5, 17 Dec 2026): intro, the consent screen, every
 * question in the spec's order with its show/skip rules, guide line, "Why we ask this" and "What the
 * answers mean", the two AI questions with Mira's one follow-up each, the short screens, the four
 * closing questions and the details screen, then the private report link. Answers stay in the
 * browser until the end, and stay on the device only once Pause is pressed (logic/draft.ts); the
 * server scores them.
 *
 * The question screens wear the main survey's design, built from its own parts in features/survey:
 * the card, answer buttons, ring scale, progress, Auto-advance and Pause, and the Previous / Next
 * footer (LoveIQ Sync, 4 Dec 2026: keep the existing button design for the new survey for now).
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";

import type { SurveyQuestion } from "@/data/survey-data";
import { track } from "@features/analytics/client";
import { useCloseOnBack } from "@features/report/ui/hooks/useCloseOnBack";
import ConsentScreen, { ConsentLink } from "@features/survey/ui/ConsentScreen";
import { GuideScreen } from "@features/survey/ui/guide/SurveyGuide";
import { GUIDE_CARD_COUNT } from "@features/survey/ui/guide/guideContent";
import { GuidanceRow } from "@features/survey/ui/GuidancePanel";
import SurveyControls from "@features/survey/ui/SurveyControls";
import SurveyNav from "@features/survey/ui/SurveyNav";
import SurveyProgress from "@features/survey/ui/SurveyProgress";
import { useAutoAdvance } from "@features/survey/ui/hooks/useAutoAdvance";
import AlertCircleIcon from "@features/survey/ui/questions/AlertCircleIcon";
import ChoiceCard from "@features/survey/ui/questions/ChoiceCard";
import QuestionHeading from "@features/survey/ui/questions/QuestionHeading";
import ScaleQuestion from "@features/survey/ui/questions/ScaleQuestion";
import { stopClarity } from "@shared/consent/browser";
import { getCsrfToken } from "@shared/http/csrf-client";

import {
  FOLLOW_UP_QUESTION,
  SURVEY_MINUTES,
  TEXT_MAX,
  WHY,
  hasPartner,
  isShown,
  optionsFor,
  pruneHidden,
  textOf,
  toggleNone,
  type Answers,
  type Item,
  type Part,
} from "../logic/items";
import { DRAFT_KEY, openDraft, type Draft } from "../logic/draft";
import LibidoDetails, {
  asContact,
  detailsIssues,
  EMPTY_DETAILS,
  type DetailsValue,
} from "./LibidoDetails";
import {
  DesireSheet,
  ExpertSheet,
  ReportMapSheet,
  ResearchSheet,
  SHEET_AFTER,
  TrustpilotSheet,
  trustpilotSheetReady,
  type LibidoSheetId,
} from "./LibidoSheets";
import { useStepHistory } from "./useStepHistory";

const PART_LABEL: Record<Part, string> = {
  intake: "About you",
  sesii: "Part 1 of 6 · Turning on and off",
  sdi2: "Part 2 of 6 · Your desire",
  ai1: "In your words",
  desire: "Part 3 of 6 · About your desire",
  body: "Part 4 of 6 · Body and feelings",
  lately: "Part 5 of 6 · How you’ve been lately",
  relationship: "Part 6 of 6 · Your relationship",
  ai2: "In your words",
  closing: "Closing questions",
};

/** The spec writes our own answer labels in lower case ("woman", "medication"); the screen shows sentence case. */
const sentence = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** "About 8 seconds a screen" (Flow, Screen behaviour, 16 Dec 2026): minutes left = screens left × 8 s. */
const SECONDS_PER_SCREEN = 8;
const NEXT_HINT_ID = "lb-next-hint";
const ANSWER_TYPE = {
  single: "single",
  multi: "multiple",
  number: "open",
  scale: "scale",
  text: "open",
} as const;

type AiItem = "AI.1" | "AI.2";
type Screen =
  | { kind: "part"; part: "sesii" | "sdi2" }
  | { kind: "item"; item: Item }
  /** Mira asked nothing (an answer about self-harm, abuse or feeling unsafe): her support words. */
  | { kind: "note"; source: AiItem; text: string }
  /** The last screen: name, email and the newsletter switch (Flow step 10). */
  | { kind: "details" };
type Stage = "intro" | "guide" | "consent" | "survey" | "paused" | "adults" | "sending" | "error";

type OnAnswer = (value: Answers[string] | undefined, advance?: boolean) => void;
type Notes = Partial<Record<AiItem, string>>;

/**
 * The screens for these answers: every shown question, the two instruments' instructions first, and
 * the details screen last.
 */
function screensFor(items: readonly Item[], a: Answers, notes: Notes): Screen[] {
  const out: Screen[] = [];
  let prev: Part | null = null;
  for (const item of items) {
    if (!isShown(item, a)) continue;
    if (item.part !== prev && (item.part === "sesii" || item.part === "sdi2")) {
      out.push({ kind: "part", part: item.part });
    }
    prev = item.part;
    out.push({ kind: "item", item });
    const note = notes[item.id as AiItem];
    if (note && a[item.id] !== undefined)
      out.push({ kind: "note", source: item.id as AiItem, text: note });
  }
  out.push({ kind: "details" });
  return out;
}

/** A screen's name in a draft. Mira's words never are one: a draft doesn't keep them. */
const keyOf = (s: Screen): string =>
  s.kind === "item" ? s.item.id : s.kind === "part" ? `part:${s.part}` : s.kind;

/** The draft Pause kept on this device, or null. One that can't be used any more is removed. */
function loadDraft(): Draft | null {
  try {
    const draft = openDraft(localStorage.getItem(DRAFT_KEY), Date.now());
    if (!draft) localStorage.removeItem(DRAFT_KEY);
    return draft;
  } catch {
    return null;
  }
}

function saveDraft(draft: Draft) {
  try {
    localStorage.setItem(DRAFT_KEY, JSON.stringify(draft));
  } catch {
    // Storage refused (private mode): the run goes on, only without a draft.
  }
}

function dropDraft() {
  try {
    localStorage.removeItem(DRAFT_KEY);
  } catch {
    // Storage refused: nothing was kept.
  }
}

/**
 * The progress count: the screens this person will see, worked out from their answers (Flow,
 * Counts: 74, 78 or 80 with the details screen). Questions and Mira's words count, the instructions
 * don't, and her follow-up counts while its AI question is still ahead: she may yet ask it.
 */
function progressOf(screens: readonly Screen[], pos: number): { done: number; total: number } {
  const counted = (s: Screen) => s.kind !== "part";
  const pending = (["AI.1", "AI.2"] as const).filter((id) => {
    const at = screens.findIndex((s) => s.kind === "item" && s.item.id === id);
    const followed = screens.some(
      (s) =>
        (s.kind === "item" && s.item.id === `${id}.M`) || (s.kind === "note" && s.source === id)
    );
    return at >= pos && !followed;
  }).length;
  return {
    done: screens.slice(0, pos).filter(counted).length,
    total: screens.filter(counted).length + pending,
  };
}

/** Mira's two sentences: the warm one, then her question (the beta shows them apart). */
export function splitMira(text: string): { empathy: string; ask: string } {
  const m = /^([\s\S]*[.!])\s+([^.!?]*\?)$/.exec(text.trim());
  return m ? { empathy: m[1]!, ask: m[2]! } : { empathy: "", ask: text.trim() };
}

/** Mira's follow-up item (AI.1.M) to the AI question it follows (AI.1), and back. */
const sourceOf = (item: Item): AiItem | null =>
  item.id === "AI.1.M" ? "AI.1" : item.id === "AI.2.M" ? "AI.2" : null;

/** An item in the main survey's question shape, for its heading, guide lines and scale. */
function asQuestion(item: Item, a: Answers): SurveyQuestion {
  const source = sourceOf(item);
  const asked = source ? String(a[FOLLOW_UP_QUESTION[source]!] ?? "") : "";
  return {
    qId: item.id,
    cId: 0,
    chapter: PART_LABEL[item.part],
    question: source ? splitMira(asked).ask : (textOf(item, a) ?? ""),
    answerType: ANSWER_TYPE[item.type],
    options: [],
    required: item.required,
    guide: item.guide ?? "",
    supportAndGuidance: "",
    formatGuidance: item.format,
    howAnswerIsUsed: WHY[item.part] ?? "",
    ...(item.scale && {
      scaleLabels: { low: item.scale.minLabel ?? "", high: item.scale.maxLabel ?? "" },
    }),
  };
}

/** "What the answers mean": each answer with its explanation, our own questions only. */
function meanings(item: Item): string {
  const explain = item.explain;
  if (!explain) return "";
  if (item.scale) {
    const { min, max, minLabel, maxLabel } = item.scale;
    return Array.from({ length: max - min + 1 }, (_, i) => {
      const v = min + i;
      const end = v === min ? minLabel : v === max ? maxLabel : undefined;
      return `${end ? `${v} = ${end}` : v} · ${explain[String(v)] ?? ""}`;
    }).join("\n");
  }
  return (item.options ?? [])
    .filter((o) => explain[String(o.value)])
    .map((o) => `${sentence(o.label ?? String(o.value))} · ${explain[String(o.value)]}`)
    .join("\n");
}

/** Mira's follow-up for one AI answer, or null: the survey then simply moves on. */
async function askMira(
  item: AiItem,
  answer: string,
  partner: boolean
): Promise<{ kind: "question" | "support"; text: string } | null> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 12_000);
  try {
    const res = await fetch("/api/libido-blueprint/follow-up", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-csrf-token": getCsrfToken() },
      body: JSON.stringify({ item, answer, hasPartner: partner }),
      signal: ctrl.signal,
    });
    if (!res.ok) return null;
    const body = (await res.json()) as {
      followUp?: { kind: "question" | "support"; text: string } | null;
    };
    return body.followUp ?? null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** The main survey's orange button (its intro's Continue). */
const cta =
  "inline-flex h-[54px] items-center justify-center gap-3 self-start rounded-full bg-[#fe6839] px-8 text-[16px] font-bold uppercase tracking-[0.1em] text-white shadow-[0_15px_22px_rgba(254,104,57,0.2),0_6px_9px_rgba(254,104,57,0.2)] transition hover:-translate-y-[2px] hover:shadow-[0_18px_28px_rgba(254,104,57,0.28),0_8px_12px_rgba(254,104,57,0.24)] focus-visible-ring disabled:pointer-events-none disabled:opacity-40 disabled:shadow-none sm:h-[60px] sm:gap-4 sm:px-9 sm:text-[18px]";

/** A quiet button that reads as a link ("Skip this question", "Start over"). */
const quiet =
  "min-h-[44px] self-start font-sans text-[14px] font-semibold text-[#6b5b95] underline underline-offset-[3px] focus-visible-ring";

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
  /** The short guide's card (Mark, 21 Dec 2026, M5: the Pre-Survey Wizard, the main survey's guide). */
  const [guideCard, setGuideCard] = useState(0);
  /** When "I agree" was pressed: stored with the answers (L14). */
  const [consentAt, setConsentAt] = useState<string | null>(null);
  /** The kept draft "Continue" picks up once its reader has agreed again. */
  const [resumeFrom, setResumeFrom] = useState<Draft | null>(null);
  const [answers, setAnswers] = useState<Answers>({});
  /** Mira's support words, by the AI question they answer, when she asked nothing. */
  const [notes, setNotes] = useState<Notes>({});
  const [pos, setPos] = useState(0);
  /** Next was tapped on a required question left empty: the footer says what is missing. */
  const [blocked, setBlocked] = useState(false);
  /** Waiting for Mira's follow-up after an AI answer. */
  const [asking, setAsking] = useState(false);
  const [sheet, setSheet] = useState<LibidoSheetId | null>(null);
  const seenSheets = useRef(new Set<LibidoSheetId>());
  /** The State of Desire box was ticked (the sheet after C7): sent with the answers. */
  const [stateOfDesire, setStateOfDesire] = useState(false);
  /** Pause was pressed in this run, or it picked up a draft: the draft follows every move. */
  const [keepDraft, setKeepDraft] = useState(false);
  /** A draft found on this device as the page opened: the intro offers it. */
  const [draft, setDraft] = useState<Draft | null>(null);
  const [details, setDetails] = useState<DetailsValue>(EMPTY_DETAILS);
  /** The server refused the details (its email check is stricter): back on the details screen. */
  const [refused, setRefused] = useState(false);
  const { autoAdvance, toggleAutoAdvance } = useAutoAdvance();
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const cardRef = useRef<HTMLElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const footRef = useRef<HTMLDivElement>(null);
  const screens = useMemo(() => screensFor(items, answers, notes), [items, answers, notes]);
  const screen = screens[pos];
  const { done, total } = progressOf(screens, pos);
  const minutes = Math.max(1, Math.round(((total - done) * SECONDS_PER_SCREEN) / 60));
  const steps = useStepHistory(goBack);
  // Back closes a sheet as Esc does: it slides away, and the State of Desire tick is kept.
  useCloseOnBack(sheet !== null, () =>
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }))
  );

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

  // Every screen opens at its top, as the main survey's do: on a phone on its side the next question
  // opened as far down as the last one had been read. At once, not in the site's smooth scroll: a
  // sheet opening over it holds the page where it is.
  useLayoutEffect(() => {
    window.scrollTo({ top: 0, behavior: "instant" });
  }, [stage, pos, guideCard]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- this device's storage, after mount
    setDraft(loadDraft());
  }, []);

  // Once Pause was pressed, the draft keeps up: the answers, the screen (past Mira's words, which it
  // doesn't keep) and when consent was given. Nothing else: not the State of Desire tick, which on a
  // shared device the next person never gave.
  useEffect(() => {
    if (!keepDraft || !consentAt || (stage !== "survey" && stage !== "paused")) return;
    const at = screens.slice(pos).find((s) => s.kind !== "note");
    saveDraft({
      answers,
      at: at ? keyOf(at) : "details",
      consentAt,
    });
  }, [keepDraft, stage, screens, pos, answers, consentAt]);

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
        body: JSON.stringify({
          answers: a,
          consent: true,
          consentAt,
          contact: asContact(details),
          ...(stateOfDesire && { stateOfDesire: true }),
        }),
      });
      if (res.status === 400) {
        setRefused(true);
        setStage("survey");
        void steps.unwind(1);
        track("libido_blueprint_details_refused");
        return;
      }
      if (!res.ok) throw new Error(String(res.status));
      const body = (await res.json()) as { reportUrl: string };
      dropDraft();
      track("libido_blueprint_finish");
      // The report takes the survey's place, so Back from it leaves: an iPhone brought back "Working
      // out your results…", which then never ended.
      await steps.unwind();
      window.location.replace(body.reportUrl);
    } catch {
      setStage("error");
    }
  }

  /**
   * Next: a required question needs its answer, under 18 ends here, an AI answer asks Mira for her
   * follow-up first, a short screen may open over the next question, and the last screen sends.
   */
  async function goNext(a: Answers) {
    stopTimer();
    if (asking) return;
    let cur = screensFor(items, a, notes)[pos];
    let nextNotes = notes;
    if (cur?.kind === "details") {
      const issues = detailsIssues(details);
      if (issues.length) {
        setBlocked(true);
        track("libido_blueprint_details_missing", { fields: issues.join(",") });
        return;
      }
      setRefused(false);
    }
    if (cur?.kind === "item") {
      const v = a[cur.item.id];
      if (v === undefined && cur.item.required) {
        setBlocked(true);
        return;
      }
      if (cur.item.id === "INT.A" && typeof v === "number" && v < 18) {
        setAnswers({});
        setNotes({});
        setPos(0);
        // Under 18 keeps nothing (L1), on this device either.
        dropDraft();
        setKeepDraft(false);
        setStateOfDesire(false);
        setStage("adults");
        return;
      }
      if (v !== undefined)
        track("libido_blueprint_answer", { item: cur.item.id, part: cur.item.part });
      const asked = FOLLOW_UP_QUESTION[cur.item.id];
      const source = cur.item.id as AiItem;
      if (asked && typeof v === "string" && v.trim() && !a[asked] && !notes[source]) {
        setAsking(true);
        const got = await askMira(source, v, hasPartner(a));
        setAsking(false);
        if (got?.kind === "question") {
          a = { ...a, [asked]: got.text };
          setAnswers(a);
        } else if (got?.kind === "support") {
          nextNotes = { ...notes, [source]: got.text };
          setNotes(nextNotes);
        }
        // How it ended says something about what they wrote ("support": self-harm or feeling unsafe).
        track("libido_blueprint_follow_up", { item: source }, { outcome: got?.kind ?? "none" });
      }
      const opens = SHEET_AFTER[cur.item.id];
      // The review opens only where the main survey's would: Trustpilot on, and its numbers set.
      if (
        opens &&
        !seenSheets.current.has(opens) &&
        (opens !== "review" || trustpilotSheetReady())
      ) {
        seenSheets.current.add(opens);
        setSheet(opens);
        track("libido_blueprint_sheet", { sheet: opens, action: "open" });
      }
    }
    cur = undefined;
    setBlocked(false);
    const after = screensFor(items, a, nextNotes);
    steps.forward();
    if (pos + 1 < after.length) setPos(pos + 1);
    else void submit(a);
  }

  /**
   * One screen back, by Previous or Back (useStepHistory). Not while Mira reads an answer or the
   * answers are being sent: what comes next is already on its way.
   */
  function goBack() {
    if (asking || stage === "sending") return;
    stopTimer();
    setBlocked(false);
    if (stage === "paused") track("libido_blueprint_resume", { via: "pause" });
    if (stage === "paused" || stage === "error") setStage("survey");
    else if (stage === "survey" && pos > 0) setPos(pos - 1);
    else if (stage === "survey") setStage("consent");
    else if (stage === "consent" && !resumeFrom) setStage("guide");
    else if (stage === "guide" && guideCard > 0) setGuideCard(guideCard - 1);
    else toStart();
  }

  /** The start page, with none of the run's entries left over it. */
  function toStart() {
    setResumeFrom(null);
    setStage("intro");
    void steps.unwind();
  }

  /**
   * The answers with one changed or cleared (L11 then drops what it hides). A changed AI answer
   * drops Mira's follow-up to it, so she asks again about what was actually written.
   */
  function withAnswer(item: Item, value: Answers[string] | undefined): Answers {
    const next = { ...answers };
    if (value === undefined) delete next[item.id];
    else next[item.id] = value;
    // L17: END.7's question named the earlier END.6 choice.
    if (item.id === "END.6" && value !== answers["END.6"]) delete next["END.7"];
    const asked = FOLLOW_UP_QUESTION[item.id];
    if (asked && value !== answers[item.id]) {
      delete next[asked];
      delete next[`${item.id}.M`];
      if (notes[item.id as AiItem]) {
        const rest = { ...notes };
        delete rest[item.id as AiItem];
        setNotes(rest);
      }
    }
    return pruneHidden(next);
  }

  /** Records an answer. With Auto-advance on, a single choice or a scale point moves on 350 ms later. */
  function setAnswer(item: Item, value: Answers[string] | undefined, advance = false) {
    stopTimer();
    const pruned = withAnswer(item, value);
    setAnswers(pruned);
    setBlocked(false);
    if (advance && autoAdvance) timer.current = setTimeout(() => void goNext(pruned), 350);
  }

  /** "Skip this question" on an AI question: nothing is kept, and Mira asks nothing. */
  function skip(item: Item) {
    const pruned = withAnswer(item, undefined);
    setAnswers(pruned);
    track("libido_blueprint_skip", { item: item.id });
    void goNext(pruned);
  }

  /** A sheet closed; the State of Desire sheet says whether its box was ticked, however it closed. */
  function closeSheet(id: LibidoSheetId, via: string, ticked?: boolean) {
    setSheet(null);
    if (ticked !== undefined) setStateOfDesire(ticked);
    track("libido_blueprint_sheet", {
      sheet: id,
      action: "close",
      via,
      ...(ticked !== undefined && { ticked }),
    });
  }

  /** Pause: the draft is kept on this device from now on, and the survey waits. */
  function pause() {
    stopTimer();
    setBlocked(false);
    setKeepDraft(true);
    steps.forward();
    setStage("paused");
    track("libido_blueprint_pause", { item: screen ? keyOf(screen) : null, done, total });
  }

  /** "Continue" on a draft kept on this device, once its reader agreed again: its answers and screen. */
  function pickUp(d: Draft) {
    const restored = screensFor(items, d.answers, {});
    const at = Math.max(
      0,
      restored.findIndex((s) => keyOf(s) === d.at)
    );
    // The short screens before it were seen: they don't open again.
    for (const s of restored.slice(0, at)) {
      const seen = s.kind === "item" ? SHEET_AFTER[s.item.id] : undefined;
      if (seen) seenSheets.current.add(seen);
    }
    setAnswers(d.answers);
    setPos(at);
    setKeepDraft(true);
    setDraft(null);
    setStage("survey");
    track("libido_blueprint_resume", { via: "draft", item: d.at });
  }

  /** A new run begins at the short guide, whichever button began it. */
  function toGuide() {
    steps.forward();
    setGuideCard(0);
    setStage("guide");
  }

  function toConsent() {
    steps.forward();
    setStage("consent");
  }

  /** "Start over" on a kept draft: it goes, and a new run begins at the short guide. */
  function startOver() {
    dropDraft();
    setDraft(null);
    toGuide();
    track("libido_blueprint_start_over");
  }

  if (stage === "guide")
    return (
      <GuideScreen
        cardIndex={guideCard}
        minutes={SURVEY_MINUTES}
        onContinue={() => {
          if (guideCard === GUIDE_CARD_COUNT - 1) return toConsent();
          steps.forward();
          setGuideCard(guideCard + 1);
        }}
        onBack={steps.back}
        onSkip={() => {
          track("libido_blueprint_guide_skip", { card: guideCard + 1 });
          toConsent();
        }}
        ping={(event) => track(`libido_blueprint_${event}`)}
      />
    );

  if (stage === "consent")
    return (
      <ConsentScreen
        survey2
        dataConsent={
          <>
            I agree that Applied Psychometrics processes my answers, including answers about my sex
            life and my mood, worry and stress, to create my report. I can withdraw my consent at
            any time.{" "}
            <ConsentLink href="/privacy-policy" nowrap>
              Privacy Policy
            </ConsentLink>
          </>
        }
        onView={() => track("libido_blueprint_consent_view")}
        onAgree={() => {
          // Before the first question: Clarity would see which answer is tapped, masked or not.
          stopClarity();
          setConsentAt(new Date().toISOString());
          steps.forward();
          if (resumeFrom) {
            pickUp(resumeFrom);
            setResumeFrom(null);
            return;
          }
          setStage("survey");
          setPos(0);
          track("libido_blueprint_start");
        }}
        onReturn={toStart}
      />
    );

  if (stage === "survey" && screen) {
    const item = screen.kind === "item" ? screen.item : null;
    const value = item ? answers[item.id] : undefined;
    const onDetails = screen.kind === "details";
    const hasAnswer = onDetails ? detailsIssues(details).length === 0 : value !== undefined;
    // The details screen names what is missing under each field, not in the footer.
    const showHint = blocked && !hasAnswer && !onDetails;
    const label =
      screen.kind === "part"
        ? PART_LABEL[screen.part]
        : screen.kind === "note"
          ? "Mira"
          : onDetails
            ? "Your details"
            : "";
    const spoken = item ? asQuestion(item, answers).question : label;
    const meaning = item ? meanings(item) : "";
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
            data-clarity-mask="true"
            className="relative flex flex-1 flex-col bg-white sm:rounded-[22px] sm:border sm:border-[rgba(22,16,33,0.09)]"
          >
            {/* PostHog leaves this copy of the question out too: END.7's names the END.6 answer. */}
            <p className="ph-no-capture sr-only" aria-live="polite">
              {item ? `Question ${done + 1} of ${total}: ${spoken}` : label}
            </p>
            <div className="px-[18.4px] pt-3 sm:px-[35px] sm:pt-[22px]">
              <SurveyControls
                onPause={pause}
                autoAdvance={autoAdvance}
                onToggleAutoAdvance={toggleAutoAdvance}
              />
            </div>
            <div
              key={pos}
              ref={bodyRef}
              className="ph-no-capture flex flex-1 flex-col gap-5 px-[18.4px] pb-3 pt-[22.4px] motion-safe:animate-[survey-fade-up_0.4s_cubic-bezier(0.16,1,0.3,1)_backwards] sm:px-[35px] sm:pt-[33px]"
            >
              {screen.kind === "item" ? (
                <>
                  <Question
                    item={screen.item}
                    answers={answers}
                    value={value}
                    onAnswer={(v, advance) => setAnswer(screen.item, v, advance)}
                    onEnter={() => void goNext(answers)}
                    onSkip={() => skip(screen.item)}
                  />
                  {WHY[screen.item.part] && (
                    <GuidanceRow
                      label="Why we ask this"
                      text={WHY[screen.item.part]!}
                      questionId={screen.item.id}
                      onToggle={(expanded) =>
                        track("libido_blueprint_guidance", {
                          item: screen.item.id,
                          section: "why",
                          expanded,
                        })
                      }
                    />
                  )}
                  {meaning && (
                    <GuidanceRow
                      label="What the answers mean"
                      text={meaning}
                      questionId={screen.item.id}
                      onToggle={(expanded) =>
                        track("libido_blueprint_guidance", {
                          item: screen.item.id,
                          section: "meanings",
                          expanded,
                        })
                      }
                    />
                  )}
                </>
              ) : screen.kind === "note" ? (
                <MiraNote text={screen.text} />
              ) : screen.kind === "details" ? (
                <>
                  <LibidoDetails
                    value={details}
                    onChange={(d) => {
                      setDetails(d);
                      setBlocked(false);
                    }}
                    onEnter={() => void goNext(answers)}
                    showIssues={blocked}
                  />
                  {refused && (
                    <p role="alert" className="font-sans text-[13px] font-medium text-[#d93a3a]">
                      That email address didn’t go through. Check it and try again.
                    </p>
                  )}
                </>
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
                  showHint || asking
                    ? "flex items-center gap-1.5 px-[18.4px] pt-5 font-sans text-[13px] font-medium text-[#ef4444] sm:px-[35px]"
                    : "sr-only"
                }
              >
                {asking ? (
                  <span className="text-[#6b5b95]">Mira is reading your answer…</span>
                ) : showHint ? (
                  <>
                    <AlertCircleIcon />
                    Answer this question to continue.
                  </>
                ) : null}
              </p>
              <SurveyNav
                canGoBack={!asking}
                canGoNext={!asking && (!item || hasAnswer || !item.required)}
                // Drawn ready on an optional question left empty: Next skips it. The details
                // screen is drawn ready once its email is there.
                hasAnswer={onDetails ? hasAnswer : hasAnswer || !item?.required}
                onPrevious={steps.back}
                onNext={() => void goNext(answers)}
                nextHintId={NEXT_HINT_ID}
                progress={<SurveyProgress index={done} total={total} minutes={minutes} />}
              />
            </div>
          </section>
        </div>
        <TrustpilotSheet
          open={sheet === "review"}
          onKeepGoing={() => closeSheet("review", "keep_going")}
          onDismiss={(via) => closeSheet("review", via)}
        />
        <ResearchSheet open={sheet === "research"} onClose={(via) => closeSheet("research", via)} />
        <ExpertSheet open={sheet === "expert"} onClose={(via) => closeSheet("expert", via)} />
        <DesireSheet
          open={sheet === "desire"}
          onKeepGoing={(extra) => closeSheet("desire", "keep_going", extra?.ticked === true)}
          onDismiss={(via, extra) => closeSheet("desire", via, extra?.ticked === true)}
        />
        <ReportMapSheet
          open={sheet === "reportmap"}
          onClose={(via) => closeSheet("reportmap", via)}
        />
      </Page>
    );
  }

  return (
    <Page>
      <div className="relative z-10 mx-auto w-full max-w-[560px] px-5 pb-16 pt-10 sm:pt-16">
        {stage === "intro" && (
          <section aria-labelledby="lb-title" className="flex flex-col gap-6">
            <p className="text-[13px] font-semibold uppercase tracking-[0.14em] text-ap-plum">
              Applied Psychometrics · Beta
            </p>
            <h1
              id="lb-title"
              className="font-serif text-[36px] leading-[1.1] text-ap-ink sm:text-[44px]"
            >
              Libido Blueprint
            </h1>
            <p className="text-[18px] leading-relaxed">
              What turns you on, what turns you off, and how much you want right now.
            </p>
            <ul className="flex flex-col gap-1.5 text-[15px] text-ap-muted">
              <li>About {SURVEY_MINUTES} minutes</li>
              <li>For adults 18 and over</li>
            </ul>
            {draft ? (
              <div className="flex flex-col gap-3">
                <p className="text-[15px] text-ap-ink">
                  <span className="font-semibold">
                    Your answers so far are kept on this device.
                  </span>{" "}
                  Not yours? Start over removes them.
                </p>
                {/* Whoever continues agrees first: on a shared device it may be someone else. */}
                <button
                  type="button"
                  className={cta}
                  onClick={() => {
                    setResumeFrom(draft);
                    toConsent();
                  }}
                >
                  Continue
                  <ArrowRight />
                </button>
                <button type="button" className={quiet} onClick={startOver}>
                  Start over
                </button>
              </div>
            ) : (
              <button type="button" className={cta} onClick={toGuide}>
                Start
                <ArrowRight />
              </button>
            )}
            <p className="text-[13px] text-ap-muted">
              This test describes how your desire works. It’s not a diagnosis.
            </p>
          </section>
        )}

        {stage === "paused" && (
          <section aria-labelledby="lb-paused" className="flex flex-col gap-5">
            <h1 id="lb-paused" className="font-serif text-[30px] text-ap-ink">
              Paused
            </h1>
            <p id="lb-paused-kept" className="text-[17px]">
              Your answers so far are kept on this device, so you can pick up within 7 days.
            </p>
            {/* Focus on Resume: the Pause button that had it is gone. */}
            <button
              type="button"
              className={cta}
              onClick={steps.back}
              aria-describedby="lb-paused-kept"
              autoFocus
            >
              Resume
              <ArrowRight />
            </button>
          </section>
        )}

        {stage === "adults" && (
          <section className="flex flex-col gap-5">
            <h1 className="font-serif text-[30px] text-ap-ink">This one is for adults</h1>
            <p className="text-[17px]">This survey is only for people aged 18 and over.</p>
            <button type="button" className={cta} onClick={toStart}>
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
              <>
                <p className="text-[17px]">
                  They’re still here. Check your connection, then try again.
                </p>
                <button type="button" className={cta} onClick={() => void submit(answers)}>
                  Try again
                </button>
              </>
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
  answers,
  value,
  onAnswer,
  onEnter,
  onSkip,
}: {
  item: Item;
  answers: Answers;
  value: Answers[string];
  onAnswer: OnAnswer;
  onEnter: () => void;
  onSkip: () => void;
}) {
  const question = asQuestion(item, answers);
  if (item.type === "text") {
    const source = sourceOf(item);
    return (
      <div className="flex flex-col gap-5">
        {source ? (
          <MiraAsks
            wrote={String(answers[source] ?? "")}
            text={String(answers[FOLLOW_UP_QUESTION[source]!] ?? "")}
            format={item.format}
          />
        ) : (
          <QuestionHeading question={question} />
        )}
        <TextAnswer
          label={question.question}
          value={value}
          onAnswer={onAnswer}
          max={item.maxLength}
        />
        <button type="button" onClick={onSkip} className={quiet}>
          Skip this question
        </button>
      </div>
    );
  }
  if (item.type === "scale")
    return (
      <ScaleQuestion
        question={question}
        value={typeof value === "number" ? value : null}
        onChange={(v) => onAnswer(v, true)}
        min={item.scale!.min}
        max={item.scale!.max}
        uniform={item.scale!.uniform}
        pointLabels={item.scale!.pointLabels}
      />
    );
  const picked: readonly string[] = Array.isArray(value) ? value : [];

  return (
    <div className="flex flex-col gap-5">
      <QuestionHeading question={question} />

      {item.type === "single" && (
        <div className="flex flex-col gap-3" role="radiogroup" aria-label={question.question}>
          {optionsFor(item, answers).map((o) => (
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
        <div className="flex flex-col gap-3" role="group" aria-label={question.question}>
          {optionsFor(item, answers).map((o) => (
            <ChoiceCard
              key={String(o.value)}
              multi
              label={sentence(o.label ?? String(o.value))}
              selected={picked.includes(String(o.value))}
              onClick={() => {
                const next = toggleNone(picked, String(o.value));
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

/** A free-text answer (the AI questions): up to 500 characters, counted under the box. Empty is no answer. */
function TextAnswer({
  label,
  value,
  onAnswer,
  max = TEXT_MAX,
}: {
  label: string;
  value: Answers[string];
  onAnswer: OnAnswer;
  max?: number;
}) {
  const text = typeof value === "string" ? value : "";
  return (
    <div>
      <textarea
        aria-label={label}
        value={text}
        maxLength={max}
        placeholder="Type your answer"
        onChange={(e) => onAnswer(e.target.value.trim() ? e.target.value : undefined)}
        className="block min-h-[150px] w-full resize-y rounded-[14px] border border-[#e8e8ee] bg-[#f3f4f7] px-4 py-[14px] font-sans text-[16.5px] leading-[26px] text-[#161021] placeholder:text-[#6b6678] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#795fc8]"
      />
      <p className="mt-1.5 text-right font-sans text-[12px] tabular-nums text-[#6b6678]">
        {text.length}/{max}
      </p>
    </div>
  );
}

/** Mira's name and line, as on the beta's AI follow-up screens. */
function MiraBadge() {
  return (
    <div className="flex items-center gap-3">
      <div
        aria-hidden
        className="flex h-8 w-8 flex-none items-center justify-center rounded-full bg-gradient-to-br from-[#fe6839] via-[#bf66d9] to-[#958ef6] p-[2px]"
      >
        <span className="flex h-full w-full items-center justify-center rounded-full bg-[#fcf9ff] text-[#3a2a55]">
          <svg
            width="15"
            height="15"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M12 3l1.8 4.7L18.5 9.5l-4.7 1.8L12 16l-1.8-4.7L5.5 9.5l4.7-1.8z" />
            <path d="M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z" />
          </svg>
        </span>
      </div>
      <div className="flex flex-col">
        <span className="font-sans text-[14px] font-bold leading-5 text-[#161021]">Mira</span>
        <span className="font-sans text-[12px] leading-4 text-[#6b6678]">
          Our AI · one follow-up, then back to the survey
        </span>
      </div>
    </div>
  );
}

/** Mira's follow-up: what the person wrote, her warm sentence, then her question (L16). */
function MiraAsks({ wrote, text, format }: { wrote: string; text: string; format?: string }) {
  const { empathy, ask } = splitMira(text);
  return (
    <div className="flex flex-col">
      {wrote && (
        <div className="mb-6 flex flex-col items-end gap-1.5">
          <span className="font-sans text-[12px] font-semibold leading-4 text-[#6b6678]">
            You wrote
          </span>
          <p className="max-w-[82%] whitespace-pre-line rounded-[18px_18px_4px_18px] bg-[#f5f6f8] px-[14px] py-2.5 font-sans text-[14px] leading-[21px] text-[#3f3a4d]">
            {wrote}
          </p>
        </div>
      )}
      <MiraBadge />
      {empathy && (
        <p className="mt-[14px] font-serif text-[16px] italic leading-6 text-[#3f3a4d]">
          {empathy}
        </p>
      )}
      <h2 className="mt-2 break-words font-serif text-[22.4px] font-medium leading-[1.2] text-[#161021] sm:text-[28px]">
        {ask}
      </h2>
      {format && (
        <p className="mt-2 font-sans text-[13px] font-medium leading-[18.583px] text-[#a78bfa]">
          {format}
        </p>
      )}
    </div>
  );
}

/** Mira asked nothing: her answer was about self-harm, abuse or feeling unsafe (AI Prompt §10). */
function MiraNote({ text }: { text: string }) {
  return (
    <div className="flex flex-col gap-[14px]" role="note">
      <MiraBadge />
      <p className="font-sans text-[16px] leading-[25px] text-[#161021]">{text}</p>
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
