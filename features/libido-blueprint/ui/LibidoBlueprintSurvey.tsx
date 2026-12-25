"use client";

/**
 * The Libido Blueprint survey (Survey Spec v1.5, 17 Dec 2026): intro, the consent screen, every
 * question in the spec's order with its show/skip rules, guide line, "Why we ask this" and "What the
 * answers mean", the two AI questions with Mira's one follow-up each, the short screens, the four
 * closing questions and the details screen, then the private report link. Answers stay in the
 * browser until the end, and stay on the device only once Pause is pressed (logic/draft.ts); the
 * server scores them.
 *
 * Drawn as on the Master File's boards, from the survey's own parts: the short guide and the consent
 * (LibidoWizard.tsx), the question screens (LibidoParts.tsx) and the short screens (LibidoSheets.tsx).
 */
import posthog from "posthog-js";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";

import { pingFunnelEvent, track } from "@features/analytics/client";
import { useCloseOnBack } from "@features/report/ui/hooks/useCloseOnBack";
import { useAutoAdvance } from "@features/survey/ui/hooks/useAutoAdvance";
import AlertCircleIcon from "@features/survey/ui/questions/AlertCircleIcon";
import { stopClarity } from "@shared/consent/browser";
import { getCsrfToken } from "@shared/http/csrf-client";
import { CLICK_ID_KEYS } from "@shared/url/utm";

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
import { PART_STEP, type LibidoStepName } from "../logic/steps";
import LibidoDetails, {
  asContact,
  detailsIssues,
  EMPTY_DETAILS,
  type DetailsValue,
} from "./LibidoDetails";
import {
  ClosingCard,
  Dots,
  FOCUS,
  Footer,
  GRADIENT,
  HELP_ICONS,
  Heading,
  LINE_FIELD,
  Line,
  PageColour,
  Row,
  Tile,
  TopRow,
  moveByArrows,
} from "./LibidoParts";
import {
  DesireSheet,
  ExpertSheet,
  ReportMapSheet,
  ResearchSheet,
  ReviewSheet,
  SHEET_AFTER,
  trustpilotSheetReady,
  type LibidoSheetId,
} from "./LibidoSheets";
import { GUIDE_CARDS, LibidoConsent, LibidoGuide } from "./LibidoWizard";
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
/** The closing questions answered on cards, not tiles (boards "final, 17 Dec 2026"). */
const ON_CARDS = new Set(["END.6", "END.1"]);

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

/** A question's title: Mira's own question for her follow-ups. */
function titleOf(item: Item, a: Answers): string {
  const source = sourceOf(item);
  return source
    ? splitMira(String(a[FOLLOW_UP_QUESTION[source]!] ?? "")).ask
    : (textOf(item, a) ?? "");
}

/** The AI questions and the closing cards begin at the top, as drawn; the others sit in the middle. */
const beginsAtTop = (s: Screen | undefined) =>
  s?.kind === "note" || (s?.kind === "item" && (s.item.type === "text" || ON_CARDS.has(s.item.id)));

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

/** The boards' gradient button. */
const gradientButton = `rounded-full text-white shadow-[0_10px_26px_-12px_rgba(191,102,217,0.75)] ${GRADIENT} ${FOCUS}`;
/** The start page's. */
const cta = `mt-10 flex h-[54px] min-w-[190px] items-center justify-center gap-3 px-8 text-[15px] font-bold uppercase tracking-[0.12em] ${gradientButton}`;
/** A smaller one, on a page with nothing else to press (Resume, Try again). */
const again = `h-11 px-6 text-[16px] font-semibold ${gradientButton}`;

/** A quiet button that reads as a link ("Skip this question", "Start over"). */
const quiet = `min-h-[44px] text-[14px] font-semibold text-[#6b5b95] underline underline-offset-[3px] ${FOCUS}`;

/** The one-line pages' title (under 18, sending, not saved). */
const pageTitle = "font-serif text-[29px] leading-9 tracking-[-0.01em] text-[#161021]";

const ArrowRight = () => <Line d="M5 12h14M13 6l6 6-6 6" size={16} stroke={2.2} />;

/** The page: white, with the start board's two soft glows, and on a wide screen the main survey's blurs. */
function Page({ glow = false, children }: { glow?: boolean; children: ReactNode }) {
  return (
    <main
      id="main-content"
      className="relative flex min-h-dvh flex-col bg-white font-sans text-ap-body"
    >
      <PageColour colour="#ffffff" />
      <div aria-hidden className="pointer-events-none fixed inset-0 overflow-hidden">
        {glow && (
          <div className="absolute left-1/2 top-[60px] h-[760px] w-[553px] -translate-x-1/2 bg-[radial-gradient(ellipse_260px_300px_at_50%_72%,rgba(255,184,150,0.18)_0%,rgba(255,184,150,0)_70%),radial-gradient(ellipse_280px_260px_at_50%_30%,rgba(196,168,255,0.12)_0%,rgba(196,168,255,0)_70%)]" />
        )}
        <div className="absolute -left-40 -top-40 hidden h-[500px] w-[500px] rounded-full bg-[rgba(167,139,250,0.10)] blur-[120px] sm:block" />
        <div className="absolute -bottom-40 -right-40 hidden h-[500px] w-[500px] rounded-full bg-[rgba(254,104,57,0.08)] blur-[120px] sm:block" />
      </div>
      {children}
    </main>
  );
}

interface SurveyProps {
  items: readonly Item[];
  intros: { sesii: string; sdi2: string };
}

/**
 * What brought this visit: the link's tags. An ad click only Google marked counts as Google's, as
 * proxy.ts counts LoveIQ's visits, and a visit with neither as the site's that linked here (the
 * landing page passes its own visit's on, libido-test.js).
 */
const cameFrom = () => {
  const link = new URLSearchParams(location.search);
  const tag = (name: string) => link.get(name) ?? undefined;
  const site = new URL(document.referrer || location.href).hostname.replace(/^www\./, "");
  const from = CLICK_ID_KEYS.some((id) => link.has(id)) ? "google" : site;
  return {
    utm_source: tag("utm_source") ?? (from === location.hostname ? undefined : from),
    utm_medium: tag("utm_medium"),
    utm_campaign: tag("utm_campaign"),
  };
};

/** How far people get, for AP-Analytics: our own count, cookies or not, with what brought them. */
const countStep = (step: LibidoStepName) => pingFunnelEvent(step, cameFrom());

/** The step a screen counts as reached, if it is one (logic/steps.ts). */
const stepOf = (screen?: Screen): LibidoStepName | undefined => {
  if (screen?.kind === "details") return "libido_details";
  if (screen?.kind === "part") return PART_STEP[screen.part];
  return screen?.kind === "item" ? PART_STEP[screen.item.part] : undefined;
};

/** Back on the start page a new run begins, with nothing of the last one: it may be someone else's. */
export default function LibidoBlueprintSurvey(props: SurveyProps) {
  const [run, setRun] = useState(0);
  useEffect(() => countStep("libido_view"), []);
  return <Run key={run} {...props} toStart={() => setRun(run + 1)} />;
}

function Run({ items, intros, toStart }: SurveyProps & { toStart: () => void }) {
  const [stage, setStage] = useState<Stage>("intro");
  /** The short guide's card, from 0. */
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
  /** Waiting for Mira's follow-up after an AI answer, and which wait: one that has ended is ignored. */
  const [asking, setAsking] = useState(false);
  const wait = useRef<object | null>(null);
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

  const step = stepOf(screen);
  useEffect(() => {
    if (step) countStep(step);
  }, [step]);

  const atTop = beginsAtTop(screen);
  // From 640px the card sits a little above the middle of the window, as the main survey's; on a phone
  // the question sits in the middle of the room between the top row and the buttons, as drawn.
  // Once per screen, so what opens under a question grows downward instead of moving what was pressed.
  // ponytail: a copy of SurveyEngine's effect; share one hook when this survey leaves beta.
  useLayoutEffect(() => {
    if (stage !== "survey" && stage !== "paused") return;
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
      if (stage === "paused" || atTop || !first || !last) return;
      const content = last.getBoundingClientRect().bottom - first.getBoundingClientRect().top;
      const { paddingTop, paddingBottom } = getComputedStyle(body);
      const top = parseFloat(paddingTop) || 0;
      const free =
        room -
        body.offsetTop -
        top -
        content -
        (parseFloat(paddingBottom) || 0) -
        foot.offsetHeight;
      if (free > 0) body.style.paddingTop = `${top + free / 2}px`;
    };
    const onResize = () => {
      if (window.innerWidth !== placedWidth) place();
    };
    place();
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [stage, pos, total, atTop]);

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

  // Until they are sent, or Pause keeps them, the answers live in this page alone: closing it or
  // loading it again asks first, and pulling it down on a phone no longer loads it again.
  const unsent =
    !keepDraft && (stage === "survey" || stage === "error") && Object.keys(answers).length > 0;
  useEffect(() => {
    if (!unsent) return;
    const root = document.documentElement;
    const ask = (e: BeforeUnloadEvent) => e.preventDefault();
    root.style.overscrollBehaviorY = "none";
    window.addEventListener("beforeunload", ask);
    return () => {
      root.style.overscrollBehaviorY = "";
      window.removeEventListener("beforeunload", ask);
    };
  }, [unsent]);

  // PostHog's recordings hide the question, but not the pointer's trail over it, which ends on the
  // answer: the card's pointer moves stop at the window, before its recorder on the document.
  useEffect(() => {
    const hide = (e: Event) => {
      if (cardRef.current?.contains(e.target as Node)) e.stopPropagation();
    };
    const moves = ["mousemove", "pointermove", "touchmove"];
    for (const type of moves) window.addEventListener(type, hide, true);
    return () => {
      for (const type of moves) window.removeEventListener(type, hide, true);
    };
  }, []);

  /** Nothing moves on by itself any more: not Auto-advance, nor Mira's follow-up. */
  const stopWaiting = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    wait.current = null;
    setAsking(false);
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
          // How long ago, by this phone's clock alone: one set wrong would name a day we refuse.
          consentAgo: Math.max(0, Date.now() - Date.parse(consentAt!)),
          contact: asContact(details),
          ...(stateOfDesire && { stateOfDesire: true }),
          cameFrom: cameFrom(),
        }),
      });
      const body = (await res.json()) as { reportUrl?: string; error?: string };
      if (body.error === "Invalid email") {
        setRefused(true);
        setStage("survey");
        void steps.unwind(1);
        track("libido_blueprint_details_refused");
        return;
      }
      // Without a report to open, the answers stay here to be sent again.
      if (!body.reportUrl) throw new Error("no report");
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
    if (wait.current) return;
    stopWaiting();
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
        // Under 18 keeps nothing (L1), on this device either. The run ends here.
        dropDraft();
        setAnswers({});
        setStage("adults");
        return;
      }
      if (v !== undefined)
        track("libido_blueprint_answer", { item: cur.item.id, part: cur.item.part });
      const asked = FOLLOW_UP_QUESTION[cur.item.id];
      const source = cur.item.id as AiItem;
      if (asked && typeof v === "string" && v.trim() && !a[asked] && !notes[source]) {
        const mine = (wait.current = {});
        setAsking(true);
        const got = await askMira(source, v, hasPartner(a));
        // They changed or skipped the answer, paused or went back: her words are too late.
        if (wait.current !== mine) return;
        stopWaiting();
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
   * One screen back, by Previous or Back (useStepHistory). Not while the answers are being sent: the
   * report is already on its way.
   */
  function goBack() {
    if (stage === "sending") return;
    stopWaiting();
    setBlocked(false);
    if (stage === "paused") track("libido_blueprint_resume", { via: "pause" });
    if (stage === "paused" || stage === "error") setStage("survey");
    else if (stage === "survey" && pos > 0) setPos(pos - 1);
    else if (stage === "survey") setStage("consent");
    else if (stage === "consent" && !resumeFrom) setStage("guide");
    else if (stage === "guide" && guideCard > 0) setGuideCard(guideCard - 1);
    else toStart();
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
    stopWaiting();
    const pruned = withAnswer(item, value);
    setAnswers(pruned);
    setBlocked(false);
    if (advance && autoAdvance) timer.current = setTimeout(() => void goNext(pruned), 350);
  }

  /** "Skip this question" on an AI question: nothing is kept, and Mira asks nothing. */
  function skip(item: Item) {
    stopWaiting();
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
    stopWaiting();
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
      <LibidoGuide
        card={guideCard}
        onNext={() => {
          if (guideCard === GUIDE_CARDS - 1) return toConsent();
          steps.forward();
          setGuideCard(guideCard + 1);
        }}
        onBack={steps.back}
        onSkip={() => {
          track("libido_blueprint_guide_skip", { card: guideCard + 1 });
          toConsent();
        }}
      />
    );

  if (stage === "consent")
    return (
      <LibidoConsent
        onAgree={() => {
          // Before the first question: Clarity and PostHog's heatmap would see which answer is
          // tapped, masked or not. Until the next full page load, both.
          stopClarity();
          posthog.set_config({ capture_heatmaps: false });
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
          countStep("libido_start");
        }}
        onReturn={toStart}
      />
    );

  if ((stage === "survey" || stage === "paused") && screen) {
    const paused = stage === "paused";
    const item = screen.kind === "item" ? screen.item : null;
    const value = item ? answers[item.id] : undefined;
    const onDetails = screen.kind === "details";
    const hasAnswer = onDetails ? detailsIssues(details).length === 0 : value !== undefined;
    // The details screen names what is missing under each field, not in the footer.
    const showHint = blocked && !hasAnswer && !onDetails;
    const label = paused
      ? "Paused"
      : screen.kind === "part"
        ? PART_LABEL[screen.part]
        : screen.kind === "note"
          ? "Mira"
          : onDetails
            ? "Your details"
            : `Question ${done + 1} of ${total}`;
    const meaning = item ? meanings(item) : "";
    const opened = (section: "why" | "meanings", expanded: boolean) =>
      track("libido_blueprint_guidance", { item: item?.id ?? null, section, expanded });
    return (
      <Page>
        {/* On a phone the card is the screen, from 640px a 720px card with a border. */}
        <div
          ref={wrapRef}
          className="relative z-10 mx-auto flex w-full max-w-[768px] flex-1 flex-col sm:flex-none sm:px-6 sm:pb-6"
        >
          <section
            ref={cardRef}
            aria-label={label}
            data-clarity-mask="true"
            className="relative flex flex-1 flex-col bg-white sm:rounded-[22px] sm:border sm:border-[rgba(22,16,33,0.09)]"
          >
            {/* PostHog leaves this copy of the question out too: END.7's names the END.6 answer. */}
            <p className="ph-no-capture sr-only" aria-live="polite">
              {item && !paused ? `${label}: ${titleOf(item, answers)}` : label}
            </p>
            <TopRow
              autoAdvance={autoAdvance}
              onAutoAdvance={toggleAutoAdvance}
              paused={paused}
              onPause={paused ? steps.back : pause}
            />
            <div
              key={paused ? "paused" : pos}
              ref={bodyRef}
              className={`ph-no-capture flex flex-1 flex-col px-5 motion-safe:animate-[survey-fade-up_0.4s_cubic-bezier(0.16,1,0.3,1)_backwards] sm:px-[35px] ${
                paused
                  ? "items-center justify-center gap-3 text-center sm:py-16"
                  : `sm:pt-[33px] ${atTop ? "pb-6 pt-7" : "pb-9 pt-4"}`
              }`}
            >
              {paused ? (
                <>
                  <h1 className="font-serif text-[22.5px] font-medium leading-[27px] tracking-[-0.01em] text-[#161021]">
                    Paused
                  </h1>
                  <p id="lb-paused-kept" className="max-w-[326px] text-[13.5px] leading-5">
                    Your answers so far are kept on this device, so you can pick up within 7 days.
                  </p>
                  <button
                    type="button"
                    className={`mt-2.5 ${again}`}
                    onClick={steps.back}
                    aria-describedby="lb-paused-kept"
                    autoFocus
                  >
                    Resume
                  </button>
                </>
              ) : screen.kind === "item" ? (
                <>
                  <Question
                    item={screen.item}
                    answers={answers}
                    value={value}
                    onAnswer={(v, advance) => setAnswer(screen.item, v, advance)}
                    onEnter={() => void goNext(answers)}
                    onSkip={() => skip(screen.item)}
                  />
                  {(WHY[screen.item.part] || meaning) && (
                    <div className="mt-5 flex flex-col gap-3">
                      {WHY[screen.item.part] && (
                        <Row
                          label="Why we ask this"
                          text={WHY[screen.item.part]!}
                          onToggle={(expanded) => opened("why", expanded)}
                        />
                      )}
                      {meaning && (
                        <Row
                          label="What the answers mean"
                          text={meaning}
                          onToggle={(expanded) => opened("meanings", expanded)}
                        />
                      )}
                    </div>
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
                    <p role="alert" className="mt-4 text-[13px] font-medium text-[#d93a3a]">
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
              // The page scrolls a focused answer clear of a footer marked like this (globals.css).
              data-survey-footer
              className="sticky bottom-[var(--liq-consent-h,0px)] z-20 bg-white sm:rounded-b-[21px] [@media(max-height:500px)]:static"
            >
              <p
                id={NEXT_HINT_ID}
                aria-live="polite"
                className={
                  showHint || asking
                    ? "flex items-center gap-1.5 px-5 pt-5 text-[13px] font-medium text-[#d93a3a] sm:px-[35px]"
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
              <Footer
                done={done}
                total={total}
                minutes={minutes}
                hintId={NEXT_HINT_ID}
                // An optional question left empty is ready: Next skips it.
                nextOff={asking || ((onDetails || !!item?.required) && !hasAnswer)}
                onPrevious={steps.back}
                onNext={paused ? undefined : () => void goNext(answers)}
              />
            </div>
          </section>
        </div>
        <ReviewSheet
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
    <Page glow={stage === "intro"}>
      <div className="relative z-10 mx-auto flex w-full max-w-[560px] flex-1 flex-col items-center px-8 text-center">
        {stage === "intro" && (
          <section
            aria-labelledby="lb-title"
            className="flex flex-1 flex-col items-center sm:my-auto sm:flex-none"
          >
            <p className="mt-[72px] text-[13px] font-semibold leading-[14px] text-[#6b6678] sm:mt-10">
              Applied Psychometrics · Beta
            </p>
            <h1
              id="lb-title"
              className="mt-5 text-balance font-serif text-[36px] leading-[42px] tracking-[-0.01em] text-[#161021] sm:text-[44px] sm:leading-[1.15]"
            >
              Discover{" "}
              <span className="bg-[linear-gradient(90deg,#ff5f33_0%,#e2607a_35%,#b06fe0_70%,#d9c6ff_100%)] bg-clip-text text-transparent">
                your Libido Blueprint
              </span>
            </h1>
            <p className="mt-[26px] text-balance text-[15px] leading-6 text-[#4a4558]">
              What turns you on, what turns you off, and how much you want right now.
            </p>
            {draft ? (
              <>
                <p className="mt-6 text-balance text-[15px] leading-6 text-[#161021]">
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
                <button type="button" className={`mt-4 ${quiet}`} onClick={startOver}>
                  Start over
                </button>
              </>
            ) : (
              <button type="button" className={cta} onClick={toGuide}>
                Start
                <ArrowRight />
              </button>
            )}
            <div className="mb-9 mt-auto w-full pt-10">
              <div className="flex flex-col gap-1.5 rounded-[14px] border border-[#e8e8ee] bg-[#f3f4f7] px-4 py-3.5 text-left text-[12.5px] leading-[19px] text-[#3f3a4d]">
                <p>About {SURVEY_MINUTES} minutes. For adults 18 and over.</p>
                <p>This test describes how your desire works. It’s not a diagnosis.</p>
              </div>
            </div>
          </section>
        )}

        {stage === "adults" && (
          <section className="my-auto flex flex-col items-center gap-3.5">
            <h1 className={pageTitle}>This one is for adults</h1>
            <p className="text-[15px] leading-6 text-[#4a4558]">
              This survey is only for people aged 18 and over.
            </p>
            <button
              type="button"
              className={`mt-4 h-11 rounded-full border border-[#ebeaeb] bg-white px-[22px] text-[14.5px] font-medium text-[#3f3a4d] [line-height:normal] ${FOCUS}`}
              onClick={toStart}
            >
              Back to start
            </button>
          </section>
        )}

        {(stage === "sending" || stage === "error") && (
          <section className="my-auto flex flex-col items-center gap-3.5" role="status">
            <h1 className={pageTitle}>
              {stage === "sending" ? "Working out your results…" : "Your answers didn’t save"}
            </h1>
            {stage === "error" && (
              <>
                <p className="text-[15px] leading-6 text-[#4a4558]">
                  They’re still here. Check your connection, then try again.
                </p>
                <button
                  type="button"
                  className={`mt-4 ${again}`}
                  onClick={() => void submit(answers)}
                >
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
    <>
      <Heading text={PART_LABEL[part].split(" · ")[1]!} />
      <p className="mt-3 whitespace-pre-line text-[15px] leading-6 text-[#3f3a4d]">{text}</p>
    </>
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
  const title = titleOf(item, answers);
  const source = sourceOf(item);
  const onCards = ON_CARDS.has(item.id);
  const several = item.type === "multi";
  const picked: readonly string[] = Array.isArray(value) ? value : [];
  const Answer = onCards ? ClosingCard : Tile;
  return (
    <>
      {source ? (
        <MiraAsks
          wrote={String(answers[source] ?? "")}
          text={String(answers[FOLLOW_UP_QUESTION[source]!] ?? "")}
        />
      ) : (
        <Heading
          text={title}
          guide={item.guide}
          format={onCards ? undefined : item.format}
          closing={onCards || item.type === "text"}
        />
      )}

      {(several || item.type === "single") && (
        <div
          role={several ? "group" : "radiogroup"}
          aria-label={title}
          onKeyDown={several ? undefined : moveByArrows}
          className={`flex flex-col ${onCards ? "mt-5 gap-2" : "mt-[22px] gap-3.5"}`}
        >
          {optionsFor(item, answers).map((o) => {
            const id = String(o.value);
            return (
              <Answer
                key={id}
                multi={several}
                label={sentence(o.label ?? id)}
                icon={HELP_ICONS[id]}
                picked={several ? picked.includes(id) : value === o.value}
                onPick={() => {
                  if (!several) return onAnswer(o.value, true);
                  const next = toggleNone(picked, id);
                  onAnswer(next.length ? next : undefined);
                }}
              />
            );
          })}
        </div>
      )}

      {item.scale && (
        <div className="mt-6">
          <Dots
            name={title}
            min={item.scale.min}
            max={item.scale.max}
            labels={item.scale.pointLabels}
            ends={[item.scale.minLabel ?? "", item.scale.maxLabel ?? ""]}
            value={typeof value === "number" ? value : null}
            onPick={(v) => onAnswer(v, true)}
          />
        </div>
      )}

      {item.type === "number" && (
        <NumberField label={title} value={value} onAnswer={onAnswer} onEnter={onEnter} />
      )}

      {item.type === "text" && (
        <>
          <TextAnswer
            label={title}
            value={value}
            onAnswer={onAnswer}
            max={item.maxLength}
            low={!!source}
          />
          <button type="button" onClick={onSkip} className={`mt-3.5 self-start ${quiet}`}>
            Skip this question
          </button>
        </>
      )}
    </>
  );
}

/** A free-text answer (the AI questions): up to 500 characters, counted under the box. Empty is no answer. */
function TextAnswer({
  label,
  value,
  onAnswer,
  max = TEXT_MAX,
  low,
}: {
  label: string;
  value: Answers[string];
  onAnswer: OnAnswer;
  max?: number;
  /** The lower box under Mira's question. It still grows with a longer answer. */
  low: boolean;
}) {
  const text = typeof value === "string" ? value : "";
  return (
    <div className="mt-5">
      <textarea
        aria-label={label}
        value={text}
        maxLength={max}
        placeholder="Type your answer"
        onChange={(e) => onAnswer(e.target.value.trim() ? e.target.value : undefined)}
        className={`block w-full resize-none rounded-[12px] border-2 border-[#795fc8] bg-white px-4 py-3.5 text-[16px] leading-[25px] text-[#161021] [field-sizing:content] placeholder:text-[#6b6678] ${low ? "min-h-[112px]" : "min-h-[160px]"} ${FOCUS}`}
      />
      <p className="mt-1.5 text-right text-[12px] tabular-nums leading-4 text-[#6b6678]">
        {text.length} / {max}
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
function MiraAsks({ wrote, text }: { wrote: string; text: string }) {
  const { empathy, ask } = splitMira(text);
  return (
    <>
      {wrote && (
        <div className="mb-6 flex flex-col items-end gap-1.5">
          <span className="text-[12px] font-semibold leading-4 text-[#6b6678]">You wrote</span>
          <p className="box-content max-w-[82%] whitespace-pre-line break-words rounded-[18px_18px_4px_18px] bg-[#f5f6f8] px-3.5 py-2.5 text-[14px] leading-[21px] text-[#3f3a4d]">
            {wrote}
          </p>
        </div>
      )}
      <MiraBadge />
      {empathy && (
        <p className="mt-3.5 font-serif text-[16px] italic leading-6 text-[#3f3a4d]">{empathy}</p>
      )}
      <div className="mt-2">
        <Heading closing text={ask} />
      </div>
    </>
  );
}

/** Mira asked nothing: her answer was about self-harm, abuse or feeling unsafe (AI Prompt §10). */
function MiraNote({ text }: { text: string }) {
  return (
    <div className="flex flex-col gap-3.5" role="note">
      <MiraBadge />
      <p className="text-[16px] leading-[25px] text-[#161021]">{text}</p>
    </div>
  );
}

/** The age: digits only, kept once it reads as an age. Enter is Next. */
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
        placeholder="e.g. 34"
        value={text}
        onChange={(e) => {
          const digits = e.target.value.replace(/\D/g, "");
          setText(digits);
          const n = Number(digits);
          onAnswer(digits && n >= 1 && n <= 120 ? n : undefined);
        }}
        className={`mt-[38px] ${LINE_FIELD}`}
      />
    </form>
  );
}
