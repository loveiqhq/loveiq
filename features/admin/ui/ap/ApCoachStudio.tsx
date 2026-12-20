"use client";

import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ComponentProps,
  type ReactNode,
} from "react";

import type { StudioState } from "@features/admin/server/ap/mira-studio";
import {
  MODEL_CHOICES,
  type CoachConfig,
  type CoachExample,
  type CoachQuestion,
  type CoachSource,
} from "@features/mira/coach-config/schema";
import { getCsrfToken } from "@shared/http/csrf-client";

/**
 * AP › AI coach › Coach studio (board 09, "Coach config · Mira (admin)", Marcus and Sanjin; Eman
 * 1 Dec 2026: "lets do 2. do evrtyhing is done that needs to be done"). The team edits a coach's
 * settings, tries them in a test chat, saves them as a draft and publishes them as the version
 * Mira reads from her next reply. What is edited is what Mira reads: her instruction sections as
 * text, and the structured settings the app uses (messages, questions, sources, nudges, models).
 * The board's Do / Don't / Stop lists and the legal table are the team's summary beside the rules
 * Mira reads. Server: features/admin/server/ap/mira-studio.ts.
 */

const API = "/api/admin/ap/mira/studio";
type Cfg = CoachConfig;

const cx = (...xs: Array<string | false | null | undefined>) => xs.filter(Boolean).join(" ");
const RING =
  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ap-purple/40 focus-visible:ring-offset-1";
const INPUT = cx(
  "w-full rounded-xl border border-ap-line bg-white px-3.5 py-2.5 text-[15px] text-ap-ink outline-none transition-colors focus-visible:border-ap-purple",
  RING
);
const AREA = cx(INPUT, "min-h-[104px] resize-y leading-relaxed");
const LABEL = "mb-1.5 block text-[13px] font-semibold text-ap-ink";
const HINT = "mt-1.5 text-[12px] leading-snug text-ap-muted";
const BTN = cx(
  "inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-full px-4 text-[14px] font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-50",
  RING
);
const BTN_DARK = cx(BTN, "bg-ap-ink text-white hover:bg-ap-ink/90");
const BTN_LINE = cx(BTN, "border border-ap-line bg-white text-ap-ink hover:bg-ap-ground");
const BTN_QUIET = cx(BTN, "px-3 text-ap-muted hover:bg-ap-ground hover:text-ap-ink");
const PILL = cx(
  "inline-flex min-h-[36px] items-center rounded-full bg-ap-ground px-3.5 text-[13px] font-semibold text-ap-body transition-colors hover:bg-ap-ink/[0.07] hover:text-ap-ink",
  RING
);

const SECTIONS: Array<[string, string]> = [
  ["who", "Who"],
  ["model", "Model"],
  ["questions", "Questions"],
  ["knowledge", "Training files"],
  ["nudges", "Nudge emails"],
  ["safety", "Safety"],
  ["legal", "Legal"],
  ["style", "Style and memory"],
  ["examples", "Examples"],
];

/** A section's name as its link in the studio's menu reads. */
const sectionName = (id: string, cfg: Cfg) =>
  id === "who" && cfg.identity.name.trim()
    ? "Who " + cfg.identity.name.trim() + " is"
    : (SECTIONS.find(([s]) => s === id)?.[1] ?? "Who");

/** The part of the studio that edits each part of the settings (Mira's own sections: PLACE). */
const SECTION_OF: Record<string, string> = {
  identity: "who",
  model: "model",
  questions: "questions",
  sources: "knowledge",
  nudges: "nudges",
  safety: "safety",
  legal: "legal",
  style: "style",
  examples: "examples",
};

/**
 * Each setting's label on screen, by its key ("types.title": a key under another one). Empty: a
 * group the screen shows no label for. A key not here is shown as it is.
 */
const LABELS: Record<string, string> = {
  name: "Name",
  challenge: "Challenge",
  character: "Character and backstory",
  starterChips: "Starter chips",
  openingMessage: "Opening message",
  intakeInvitation: "Invitation to the intake questions",
  intakeReplyButtons: "",
  "intakeReplyButtons.0": "Reply button: yes",
  "intakeReplyButtons.1": "Reply button: later",
  disclaimer: "Disclaimer shown under the chat",
  question: "Question",
  options: "Answers",
  instruction: "Instruction",
  title: "Title",
  authors: "Authors",
  year: "Year",
  link: "Link",
  citation: "Citation",
  card: "The card Mira reads",
  labels: "",
  type: "Type",
  evidence: "Evidence level",
  priority: "Priority",
  copyright: "Copyright",
  usedFor: "Used for",
  tags: "Tags",
  studiedIn: "Studied in",
  instructions: "Instructions for writing nudge emails",
  senderName: "Sender name",
  preheader: "Preview line",
  subjectSuffix: "Subject line suffix",
  types: "Nudge types",
  "types.title": "Type name",
  teaser: "Subject",
  button: "Button",
  example: "Example",
  do: "Do",
  dont: "Don’t",
  rules: "Stop or hand over",
  topic: "If the user talks about",
  action: "Then Mira",
  area: "Area",
  scales: "",
  label: "Scale name",
  left: "Left end",
  right: "Right end",
  leftInstruction: "What Mira does at the left end",
  rightInstruction: "What Mira does at the right end",
  tag: "Situation",
  source: "Source",
  lead: "The situation, as Mira reads it",
  rationale: "Rationale",
};
/** What names a row on screen: a question's words, a source's title, a rule's topic, … */
const ROW_NAMES = ["question", "title", "name", "label", "topic", "area", "heading"];

/**
 * Where a setting the server refused sits, in the studio's words: "config.safety.rules.8.action"
 * is "Safety › Stop or hand over › row 9 › Then Mira" (the row's topic instead, once it has one).
 */
function fieldName(path: string, cfg: Cfg): string {
  const [root, top = "", ...rest] = path.split(".");
  if (root !== "config") return path;
  if (top === "instructions") {
    const heading = cfg.instructions.sections[Number(rest[1])]?.heading ?? "";
    return [sectionName(PLACE[heading] ?? "who", cfg), "What Mira reads", heading]
      .filter(Boolean)
      .join(" › ");
  }
  const words = [sectionName(SECTION_OF[top] ?? "who", cfg)];
  let at: unknown = cfg[top as keyof Cfg];
  let parent = top;
  for (const key of rest) {
    if (/^\d+$/.test(key)) {
      const item = Array.isArray(at) ? (at as unknown[])[Number(key)] : undefined;
      const own =
        item && typeof item === "object"
          ? ROW_NAMES.map((k) => (item as Record<string, unknown>)[k]).find(
              (v): v is string => typeof v === "string" && v.trim() !== ""
            )
          : undefined;
      words.push(
        LABELS[parent + "." + key] ??
          (own
            ? "“" + own.trim() + "”"
            : (typeof item === "string" ? "item " : "row ") + (Number(key) + 1))
      );
      at = item;
    } else {
      const label = LABELS[parent + "." + key] ?? LABELS[key] ?? key;
      if (label) words.push(label);
      at = at && typeof at === "object" ? (at as Record<string, unknown>)[key] : undefined;
      parent = key;
    }
  }
  return words.join(" › ");
}

/**
 * "+ Add" starts an empty row to fill in. One still empty when the settings are saved or tested
 * holds nothing, so it is left out rather than refused.
 */
function withoutEmptyRows(c: Cfg): Cfg {
  const some = (...xs: string[]) => xs.some((x) => x.trim() !== "");
  return {
    ...c,
    safety: {
      ...c.safety,
      do: c.safety.do.filter((x) => some(x)),
      dont: c.safety.dont.filter((x) => some(x)),
      rules: c.safety.rules.filter((r) => some(r.topic, r.action)),
    },
    legal: c.legal.filter((l) => some(l.area, l.do, l.dont)),
  };
}

/** Where each of Mira's instruction sections is edited (by its heading); the rest go under "Who". */
const PLACE: Record<string, string> = {
  "Who you are": "who",
  "About LoveIQ": "who",
  "Your voice": "who",
  "Coaching principles": "who",
  "How a conversation runs": "who",
  "Length and format": "model",
  "Asking questions": "questions",
  "Using evidence": "knowledge",
  "Products and referrals": "knowledge",
  "Safety rails": "safety",
  "Crisis replies": "safety",
  "Hand-overs": "safety",
  "Your scope": "legal",
  "Style settings": "style",
};

const ANSWER_TYPES: Array<[CoachQuestion["answerType"], string]> = [
  ["single", "Single select"],
  ["multi", "Multi select"],
  ["likert", "Scale 1–7"],
  ["open", "Open answer"],
  ["slots", "Time slot"],
];
const RULE_KINDS: Array<[Cfg["safety"]["rules"][number]["kind"], string]> = [
  ["stop", "Stop"],
  ["refer", "Refer"],
  ["continue", "Continue"],
  ["handover", "Hand over"],
];

const when = (iso: string | null | undefined) =>
  iso
    ? new Date(iso).toLocaleString("en-GB", {
        day: "numeric",
        month: "short",
        hour: "2-digit",
        minute: "2-digit",
      })
    : "";
const slug = (name: string) =>
  name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 32);

/** Sizes a text field to its words (nothing to measure while it is hidden). */
const fit = (el: HTMLTextAreaElement | null) => {
  if (!el?.scrollHeight) return;
  el.style.height = "auto";
  el.style.height = el.scrollHeight + 2 + "px";
};

/**
 * A text field as tall as its words, so nothing is cut: fitted again whenever its words change
 * (typing, a load, a restored version). ponytail: not on a window resize; typing fits it again.
 */
function FitText(props: ComponentProps<"textarea">) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => fit(ref.current), [props.value]);
  return <textarea ref={ref} {...props} />;
}

async function post(body: Record<string, unknown>, url = API) {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-csrf-token": getCsrfToken() },
    body: JSON.stringify(body),
  }).catch(() => null);
  const out = res ? ((await res.json().catch(() => ({}))) as Record<string, unknown>) : {};
  return { ok: Boolean(res?.ok), out };
}

export default function ApCoachStudio() {
  const [data, setData] = useState<StudioState | null>(null);
  const [cfg, setCfg] = useState<Cfg | null>(null);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState<null | "load" | "save" | "publish" | "restore" | "new" | "code">(
    "load"
  );
  const [msg, setMsg] = useState<{ tone: "ok" | "bad"; text: string; fields?: string[] } | null>(
    null
  );
  const [panel, setPanel] = useState<null | "versions" | "test" | "new" | "publish" | "code">(null);

  const load = useCallback(async (coach: string, after?: { tone: "ok" | "bad"; text: string }) => {
    setBusy("load");
    const res = await fetch(API + "?coach=" + encodeURIComponent(coach), {
      cache: "no-store",
    }).catch(() => null);
    const body = res?.ok ? ((await res.json().catch(() => null)) as StudioState | null) : null;
    setBusy(null);
    if (!body) {
      setMsg({
        tone: "bad",
        text: "The coach studio couldn’t load. Reload the page to try again.",
      });
      return;
    }
    setData(body);
    setCfg(structuredClone(body.config));
    setDirty(false);
    setMsg(after ?? null);
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load("mira");
  }, [load]);

  // Unsaved changes: the browser asks before the page goes, and the studio before a link opens
  // another AP page (the sidebar's links never unload the page).
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    const leave = (e: MouseEvent) => {
      const href = (e.target as Element).closest?.("a[href]")?.getAttribute("href");
      if (!href || href.startsWith("#") || e.metaKey || e.ctrlKey || e.shiftKey) return;
      if (!window.confirm("Leave the coach studio? Your unsaved changes will be lost.")) {
        e.preventDefault();
      }
    };
    window.addEventListener("beforeunload", warn);
    document.addEventListener("click", leave, true);
    return () => {
      window.removeEventListener("beforeunload", warn);
      document.removeEventListener("click", leave, true);
    };
  }, [dirty]);

  const update = (fn: (c: Cfg) => void) => {
    setCfg((c) => {
      if (!c) return c;
      const next = structuredClone(c);
      fn(next);
      return next;
    });
    setDirty(true);
  };

  if (!data || !cfg) {
    return (
      <div className="px-6 py-10 text-[15px] text-ap-muted">
        {msg ? <p role="alert">{msg.text}</p> : "Loading the coach studio…"}
      </div>
    );
  }
  const coach = data.coach;
  const inApp = data.coaches.find((c) => c.coach === coach)?.inApp ?? false;
  const savedAt = data.draft?.savedAt ?? null;

  async function save(): Promise<string | null> {
    if (!cfg) return null;
    // Off the screen too, so a refused row's number is the one the editor sees.
    const sent = withoutEmptyRows(cfg);
    setCfg(sent);
    setBusy("save");
    const r = await post({ action: "save", coach, config: sent, expectedSavedAt: savedAt });
    setBusy(null);
    if (!r.ok) {
      setMsg({
        tone: "bad",
        text: String(r.out.error ?? "Unable to save. Try again."),
        fields: Array.isArray(r.out.fields)
          ? (r.out.fields as string[]).map((f) => fieldName(f, sent))
          : undefined,
      });
      return null;
    }
    await load(coach, {
      tone: "ok",
      text: "Saved as the draft of version " + String(r.out.version) + ".",
    });
    return String(r.out.savedAt);
  }

  async function publish(note: string) {
    let expected = savedAt;
    if (dirty || !data?.draft) {
      expected = await save();
      if (!expected) return;
    }
    setBusy("publish");
    const r = await post({
      action: "publish",
      coach,
      note: note || undefined,
      expectedSavedAt: expected,
    });
    setBusy(null);
    setPanel(null);
    if (!r.ok) {
      setMsg({ tone: "bad", text: String(r.out.error ?? "Unable to publish. Try again.") });
      return;
    }
    await load(coach, {
      tone: "ok",
      text: inApp
        ? "Published as version " +
          String(r.out.version) +
          ". Mira uses it from her next reply, everywhere within a minute."
        : "Published as version " +
          String(r.out.version) +
          ". This coach isn’t in the app yet, so nobody talks with it.",
    });
  }

  async function restore(version: number) {
    if (dirty) {
      setMsg({ tone: "bad", text: "Save or reload first: restoring replaces the draft." });
      return;
    }
    setBusy("restore");
    const r = await post({ action: "restore", coach, version, expectedSavedAt: savedAt });
    setBusy(null);
    if (!r.ok) {
      setMsg({ tone: "bad", text: String(r.out.error ?? "Unable to restore. Try again.") });
      return;
    }
    setPanel(null);
    await load(coach, {
      tone: "ok",
      text: "Version " + version + " is back as the draft. Publish it to make it live again.",
    });
  }

  /** Back to the settings in code: the published version the screen shows comes off. */
  async function backToCode(version: number) {
    setBusy("code");
    const r = await post({ action: "back-to-code", coach, version });
    setBusy(null);
    setPanel(null);
    if (!r.ok) {
      setMsg({
        tone: "bad",
        text: String(r.out.error ?? "Unable to go back to the settings in code. Try again."),
      });
      return;
    }
    await load(coach, {
      tone: "ok",
      text:
        "Mira is back on the settings in code from her next reply, everywhere within a minute. Version " +
        version +
        " stays in Versions, ready to restore.",
    });
  }

  async function open(next: string) {
    if (next === coach) return;
    if (dirty) {
      setMsg({ tone: "bad", text: "Save your changes first, or reload to drop them." });
      return;
    }
    await load(next);
  }

  async function create(form: { name: string; challenge: string }) {
    const id = slug(form.name);
    if (!/^[a-z][a-z0-9-]{1,31}$/.test(id)) {
      setMsg({ tone: "bad", text: "Give the coach a name that starts with a letter." });
      return;
    }
    setBusy("new");
    const r = await post({ action: "new-coach", coach: id, ...form });
    setBusy(null);
    if (!r.ok) {
      setMsg({
        tone: "bad",
        text: String(r.out.error ?? "Unable to set up the coach. Try again."),
      });
      return;
    }
    setPanel(null);
    await load(id, {
      tone: "ok",
      text: form.name + " is set up as a draft, starting from Mira’s settings.",
    });
  }

  const status = dirty
    ? { label: "Unsaved changes", tone: "bg-[#fff4d6] text-[#7a5200]" }
    : data.draft
      ? { label: "Draft", tone: "bg-ap-ground text-ap-body" }
      : data.published
        ? { label: inApp ? "Live" : "Ready", tone: "bg-[#e3f6ea] text-[#1d6b3a]" }
        : { label: inApp ? "Settings in code" : "Not set up", tone: "bg-ap-ground text-ap-body" };
  const live = data.published;
  const draftLine = data.draft
    ? "Draft of version " +
      data.draft.version +
      " · saved " +
      when(data.draft.savedAt) +
      " by " +
      data.draft.savedBy
    : null;
  // In the app: always which settings Mira uses now, after the draft if there is one.
  const versionLine = inApp
    ? [
        draftLine,
        "Mira uses: " +
          (live
            ? "Version " + live.version + " (published " + when(live.publishedAt) + ")"
            : "Settings in code"),
      ]
        .filter(Boolean)
        .join(" · ")
    : (draftLine ??
      (live
        ? "Version " +
          live.version +
          " · published " +
          when(live.publishedAt) +
          (live.publishedBy ? " by " + live.publishedBy : "")
        : "Not set up yet: starts from Mira’s live settings"));

  return (
    <div className="flex min-h-full flex-col lg:flex-row">
      <CoachList data={data} onOpen={open} onNew={() => setPanel("new")} />
      <div className="min-w-0 flex-1 px-5 pb-24 pt-6 sm:px-8 lg:px-10">
        <div className="mx-auto max-w-[980px]">
          <header className="flex flex-wrap items-start justify-between gap-4">
            <div className="min-w-0">
              <h1 className="font-serif text-[32px] font-medium leading-tight text-ap-ink [overflow-wrap:anywhere] sm:text-[38px]">
                {cfg.identity.name}{" "}
                <span aria-hidden="true" className="text-ap-muted">
                  ·
                </span>{" "}
                <span className="bg-gradient-to-r from-[#d1567a] to-[#8f7cf7] bg-clip-text text-transparent">
                  {cfg.identity.challenge}
                </span>
              </h1>
              <p className="mt-2 flex flex-wrap items-center gap-2 text-[14px] text-ap-muted">
                <span
                  className={cx(
                    "rounded-full px-2.5 py-0.5 text-[12px] font-semibold",
                    status.tone
                  )}
                >
                  {status.label}
                </span>
                <span>{versionLine}</span>
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button type="button" className={BTN_QUIET} onClick={() => setPanel("versions")}>
                Versions
              </button>
              <button type="button" className={BTN_LINE} onClick={() => setPanel("test")}>
                Test in chat
              </button>
              <button
                type="button"
                className={BTN_LINE}
                disabled={!dirty || busy !== null}
                onClick={() => void save()}
              >
                {busy === "save" ? "Saving…" : "Save draft"}
              </button>
              <button
                type="button"
                className={BTN_DARK}
                disabled={busy !== null || (!dirty && !data.draft)}
                onClick={() => setPanel("publish")}
              >
                Publish
              </button>
            </div>
          </header>

          {msg ? (
            <div
              role={msg.tone === "bad" ? "alert" : "status"}
              className={cx(
                "mt-4 rounded-2xl px-4 py-3 text-[14px]",
                msg.tone === "bad" ? "bg-[#fdecec] text-ap-bad-ink" : "bg-[#e9f7ef] text-[#1d6b3a]"
              )}
            >
              {msg.text}
              {msg.fields?.length ? (
                <span className="mt-1 block text-[12px]">Check: {msg.fields.join("; ")}</span>
              ) : null}
            </div>
          ) : null}

          {/* Held just under AP's top bar on phones (--ap-bar, ApShell), and one row high at every
              width, sideways when it doesn't fit: wrapped, it grew to three rows at 390px and hid
              under the bar, and the headings jumped to landed under both (13 Dec 2026). */}
          <nav
            aria-label="Coach settings"
            className="sticky top-[var(--ap-bar,0px)] z-10 -mx-1 mt-6 bg-white/95 py-2 backdrop-blur"
          >
            <ul className="m-0 flex list-none gap-2 overflow-x-auto p-1">
              {SECTIONS.map(([id]) => (
                // last:pr-1: room for the last link's focus ring once the row is scrolled to its end
                <li key={id} className="shrink-0 last:pr-1">
                  <a href={"#" + id} className={cx(PILL, "whitespace-nowrap")}>
                    {sectionName(id, cfg)}
                  </a>
                </li>
              ))}
            </ul>
          </nav>

          <WhoSection cfg={cfg} update={update} />
          <ModelSection cfg={cfg} update={update} />
          <QuestionsSection cfg={cfg} update={update} />
          <KnowledgeSection cfg={cfg} update={update} />
          <NudgesSection cfg={cfg} update={update} />
          <SafetySection cfg={cfg} update={update} />
          <LegalSection cfg={cfg} update={update} />
          <StyleSection cfg={cfg} update={update} />
          <ExamplesSection cfg={cfg} update={update} />
        </div>
      </div>

      {panel === "versions" ? (
        <Drawer title="Versions" onClose={() => setPanel(null)}>
          <VersionList
            data={data}
            busy={busy === "restore"}
            onRestore={(v) => void restore(v)}
            onBackToCode={
              inApp
                ? () => {
                    // Going back reloads the studio, which would drop the edits.
                    if (dirty) {
                      setPanel(null);
                      setMsg({
                        tone: "bad",
                        text: "Save your changes first, or reload to drop them.",
                      });
                      return;
                    }
                    setPanel("code");
                  }
                : undefined
            }
          />
        </Drawer>
      ) : null}
      {panel === "test" ? (
        <Drawer title={"Test " + cfg.identity.name} onClose={() => setPanel(null)}>
          <TestChat cfg={cfg} dirty={dirty} />
        </Drawer>
      ) : null}
      {panel === "publish" ? (
        <PublishDialog
          inApp={inApp}
          first={!data.published}
          name={cfg.identity.name}
          busy={busy === "publish" || busy === "save"}
          onPublish={(note) => void publish(note)}
          onClose={() => setPanel(null)}
        />
      ) : null}
      {panel === "code" && live ? (
        <BackToCodeDialog
          version={live.version}
          busy={busy === "code"}
          onConfirm={() => void backToCode(live.version)}
          onClose={() => setPanel(null)}
        />
      ) : null}
      {panel === "new" ? (
        <NewCoachDialog
          busy={busy === "new"}
          onCreate={(f) => void create(f)}
          onClose={() => setPanel(null)}
        />
      ) : null}
    </div>
  );
}

type Edit = { cfg: Cfg; update: (fn: (c: Cfg) => void) => void };

function CoachList({
  data,
  onOpen,
  onNew,
}: {
  data: StudioState;
  onOpen: (coach: string) => void;
  onNew: () => void;
}) {
  return (
    <aside
      aria-label="Coaches"
      className="shrink-0 border-b border-ap-line bg-ap-ground px-4 py-5 lg:min-h-full lg:w-[256px] lg:border-b-0 lg:border-r"
    >
      <p className="px-2 text-[13px] font-semibold text-ap-muted">Coach studio</p>
      <ul className="m-0 mt-3 flex list-none gap-1.5 overflow-x-auto p-0 lg:flex-col lg:overflow-visible">
        {data.coaches.map((c) => {
          const on = c.coach === data.coach;
          return (
            <li key={c.coach} className="shrink-0">
              <button
                type="button"
                onClick={() => onOpen(c.coach)}
                aria-current={on ? "true" : undefined}
                className={cx(
                  "flex w-full min-w-[200px] items-center gap-3 rounded-2xl px-2.5 py-2 text-left transition-colors lg:min-w-0",
                  on ? "bg-white shadow-[0_1px_3px_rgba(22,16,33,0.08)]" : "hover:bg-ap-ink/[0.04]",
                  RING
                )}
              >
                <span
                  aria-hidden="true"
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-ap-lilac font-serif text-[15px] font-semibold text-ap-plum"
                >
                  {c.name.charAt(0)}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[14px] font-semibold text-ap-ink">
                    {c.name}
                  </span>
                  <span className="block truncate text-[12px] text-ap-muted">{c.challenge}</span>
                </span>
                <span className="shrink-0 text-[11px] font-semibold text-ap-muted">
                  {c.inApp
                    ? c.live
                      ? "Live"
                      : "In app"
                    : c.draft
                      ? "Draft"
                      : c.live
                        ? "Ready"
                        : "Not set up"}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      <button
        type="button"
        onClick={onNew}
        className={cx(
          "mt-3 w-full rounded-2xl border border-dashed border-ap-purple/50 px-3 py-2.5 text-left text-[14px] font-semibold text-ap-plum hover:bg-white",
          RING
        )}
      >
        + New coach
      </button>
    </aside>
  );
}

function Section({
  id,
  title,
  intro,
  right,
  children,
}: {
  id: string;
  title: string;
  intro?: string;
  right?: ReactNode;
  children: ReactNode;
}) {
  const head = useId();
  return (
    // A jump puts the section's top 3rem under AP's bar, and its heading 3rem lower (pt-12): clear of
    // the menu (3.75rem, more with a scrollbar the system draws).
    <section
      id={id}
      aria-labelledby={head}
      className="scroll-mt-[calc(var(--ap-bar,0px)_+_3rem)] pt-12"
    >
      <div className="flex flex-wrap items-end justify-between gap-3">
        <h2 id={head} className="font-serif text-[30px] font-medium leading-tight text-ap-ink">
          {title}
        </h2>
        {right}
      </div>
      {intro ? (
        <p className="mt-2 max-w-[68ch] text-[15px] leading-relaxed text-ap-body">{intro}</p>
      ) : null}
      <div className="mt-5 flex flex-col gap-5">{children}</div>
    </section>
  );
}

function Field({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: (id: string) => ReactNode;
}) {
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className={LABEL}>
        {label}
      </label>
      {children(id)}
      {hint ? <p className={HINT}>{hint}</p> : null}
    </div>
  );
}

function Toggle({
  on,
  label,
  onChange,
}: {
  on: boolean;
  label: string;
  onChange: (v: boolean) => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      onClick={() => onChange(!on)}
      className={cx(
        "relative inline-flex h-7 w-12 shrink-0 items-center rounded-full transition-colors",
        on ? "bg-ap-purple" : "bg-ap-ink/[0.18]",
        RING
      )}
    >
      <span
        aria-hidden="true"
        className={cx(
          "inline-block h-5 w-5 rounded-full bg-white shadow transition-transform",
          on ? "translate-x-6" : "translate-x-1"
        )}
      />
    </button>
  );
}

/** Mira's own instruction sections placed in this part of the studio, edited as she reads them. */
function Instructions({
  cfg,
  update,
  place,
  title = "What Mira reads",
}: Edit & { place: string; title?: string }) {
  const here = cfg.instructions.sections
    .map((s, i) => ({ s, i }))
    .filter(({ s }) => !s.generated && (PLACE[s.heading] ?? "who") === place);
  if (!here.length) return null;
  return (
    <details className="group rounded-2xl border border-ap-line bg-white">
      <summary
        className={cx(
          "cursor-pointer list-none rounded-2xl px-4 py-3 text-[14px] font-semibold text-ap-ink",
          RING
        )}
      >
        {title}{" "}
        <span className="font-normal text-ap-muted">
          ({here.map(({ s }) => s.heading).join(", ")})
        </span>
      </summary>
      <div className="flex flex-col gap-4 border-t border-ap-line px-4 py-4">
        {here.map(({ s, i }) => (
          <Field key={s.heading} label={s.heading}>
            {(id) => (
              <textarea
                id={id}
                value={s.body}
                rows={Math.min(18, Math.max(4, s.body.split("\n").length + 1))}
                onChange={(e) =>
                  update((c) => void (c.instructions.sections[i]!.body = e.target.value))
                }
                className={cx(AREA, "font-mono text-[13px]")}
              />
            )}
          </Field>
        ))}
      </div>
    </details>
  );
}

function WhoSection({ cfg, update }: Edit) {
  const id = cfg.identity;
  const [chip, setChip] = useState("");
  return (
    <Section id="who" title={"Who " + id.name + " is"}>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Name">
          {(f) => (
            <input
              id={f}
              value={id.name}
              onChange={(e) => update((c) => void (c.identity.name = e.target.value))}
              className={INPUT}
            />
          )}
        </Field>
        <Field label="Challenge">
          {(f) => (
            <input
              id={f}
              value={id.challenge}
              onChange={(e) => update((c) => void (c.identity.challenge = e.target.value))}
              className={INPUT}
            />
          )}
        </Field>
      </div>
      <Field
        label="Character and backstory"
        hint="The team's short description of the character. Mira reads the full text under “What Mira reads”."
      >
        {(f) => (
          <FitText
            id={f}
            value={id.character}
            onChange={(e) => update((c) => void (c.identity.character = e.target.value))}
            className={AREA}
          />
        )}
      </Field>
      <div>
        <p className={LABEL}>Starter chips</p>
        <ul className="m-0 flex list-none flex-wrap gap-2 p-0">
          {id.starterChips.map((s, i) => (
            <li
              key={s + i}
              className="inline-flex items-center gap-1 rounded-full border border-ap-line bg-white py-1 pl-3.5 pr-1 text-[14px] text-ap-ink"
            >
              {s}
              <button
                type="button"
                aria-label={"Remove " + s}
                onClick={() => update((c) => void c.identity.starterChips.splice(i, 1))}
                className={cx(
                  "flex h-7 w-7 items-center justify-center rounded-full text-ap-muted hover:bg-ap-ground",
                  RING
                )}
              >
                ×
              </button>
            </li>
          ))}
          <li>
            <form
              className="inline-flex items-center gap-1"
              onSubmit={(e) => {
                e.preventDefault();
                const v = chip.trim();
                if (!v) return;
                update((c) => void c.identity.starterChips.push(v));
                setChip("");
              }}
            >
              <input
                aria-label="New starter chip"
                value={chip}
                onChange={(e) => setChip(e.target.value)}
                placeholder="Add a chip"
                maxLength={80}
                className={cx(INPUT, "w-48 rounded-full py-1.5")}
              />
              <button type="submit" className={BTN_QUIET}>
                + Add
              </button>
            </form>
          </li>
        </ul>
      </div>
      <Field
        label="Opening message"
        hint="Not shown in the app yet: a new chat opens with the starter chips."
      >
        {(f) => (
          <FitText
            id={f}
            value={id.openingMessage}
            onChange={(e) => update((c) => void (c.identity.openingMessage = e.target.value))}
            className={AREA}
          />
        )}
      </Field>
      <Field
        label="Invitation to the intake questions"
        hint="Sent right after Mira’s first reply, with the two reply buttons."
      >
        {(f) => (
          <FitText
            id={f}
            value={id.intakeInvitation}
            onChange={(e) => update((c) => void (c.identity.intakeInvitation = e.target.value))}
            className={AREA}
          />
        )}
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        {[0, 1].map((n) => (
          <Field key={n} label={n === 0 ? "Reply button: yes" : "Reply button: later"}>
            {(f) => (
              <input
                id={f}
                value={id.intakeReplyButtons[n]}
                onChange={(e) =>
                  update((c) => void (c.identity.intakeReplyButtons[n] = e.target.value))
                }
                className={INPUT}
              />
            )}
          </Field>
        ))}
      </div>
      <Field label="Disclaimer shown under the chat">
        {(f) => (
          <FitText
            id={f}
            value={id.disclaimer}
            onChange={(e) => update((c) => void (c.identity.disclaimer = e.target.value))}
            className={AREA}
          />
        )}
      </Field>
      <Instructions cfg={cfg} update={update} place="who" />
    </Section>
  );
}

function ModelSection({ cfg, update }: Edit) {
  const m = cfg.model;
  return (
    <Section
      id="model"
      title="Model"
      intro="Which language model Mira runs on, and the one that answers when it is down."
    >
      <div className="grid gap-4 sm:grid-cols-2">
        {(["main", "fallback"] as const).map((k) => (
          <Field key={k} label={k === "main" ? "Main model" : "Fallback if the main model is down"}>
            {(f) => (
              <select
                id={f}
                value={m[k]}
                onChange={(e) =>
                  update((c) => void (c.model[k] = e.target.value as Cfg["model"]["main"]))
                }
                className={INPUT}
              >
                {MODEL_CHOICES.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.label + " · " + o.note}
                  </option>
                ))}
              </select>
            )}
          </Field>
        ))}
      </div>
      <div className="grid gap-4 sm:grid-cols-3">
        <Field label="Longest reply">
          {(f) => (
            <select
              id={f}
              value={m.longestReply}
              onChange={(e) =>
                update(
                  (c) => void (c.model.longestReply = Number(e.target.value) as 150 | 250 | 400)
                )
              }
              className={INPUT}
            >
              {[150, 250, 400].map((w) => (
                <option key={w} value={w}>
                  {w + " words"}
                </option>
              ))}
            </select>
          )}
        </Field>
        <Field label="Creativity" hint="The 5.5 models set this themselves for now.">
          {(f) => (
            <select id={f} value="balanced" disabled className={INPUT}>
              <option value="balanced">Balanced</option>
            </select>
          )}
        </Field>
        <Field
          label="Where data is processed"
          hint="Anthropic may process it in the USA, Europe, Asia or Australia, as Mira’s privacy notice says. Its API was chosen on 19 Nov 2026, to revisit before Mira leaves the beta."
        >
          {(f) => (
            <select id={f} value="eu-us" disabled className={INPUT}>
              <option value="eu-us">Stored in the USA (Anthropic)</option>
            </select>
          )}
        </Field>
      </div>
      <Instructions cfg={cfg} update={update} place="model" />
    </Section>
  );
}

function QuestionsSection({ cfg, update }: Edit) {
  const qs = cfg.questions;
  const move = (i: number, by: number) =>
    update((c) => {
      const j = i + by;
      if (j < 0 || j >= c.questions.length) return;
      const [q] = c.questions.splice(i, 1);
      c.questions.splice(j, 0, q!);
    });
  return (
    <Section
      id="questions"
      title={"Questions " + cfg.identity.name + " clarifies"}
      intro="What Mira needs to know before giving personal advice. She asks one at a time, in her own words."
      right={
        <button
          type="button"
          className={BTN_LINE}
          onClick={() =>
            update((c) => {
              let n = c.questions.length + 1;
              while (c.questions.some((q) => q.id === "question_" + n)) n++;
              c.questions.push({
                id: "question_" + n,
                question: "New question",
                answerType: "open",
                instruction: "",
              });
            })
          }
        >
          + Add question
        </button>
      }
    >
      <ol className="m-0 flex list-none flex-col divide-y divide-ap-line rounded-2xl border border-ap-line p-0">
        {qs.map((q, i) => (
          <li
            key={q.id}
            className="grid gap-3 px-4 py-4 lg:grid-cols-[auto_minmax(0,2fr)_minmax(0,1.2fr)_minmax(0,1.2fr)_auto] lg:items-start"
          >
            <div className="flex gap-1 lg:flex-col">
              <button
                type="button"
                aria-label={"Move up: " + q.question}
                disabled={i === 0}
                onClick={() => move(i, -1)}
                className={BTN_QUIET}
              >
                ↑
              </button>
              <button
                type="button"
                aria-label={"Move down: " + q.question}
                disabled={i === qs.length - 1}
                onClick={() => move(i, 1)}
                className={BTN_QUIET}
              >
                ↓
              </button>
            </div>
            <div className="min-w-0">
              <FitText
                aria-label="Question"
                value={q.question}
                rows={1}
                onChange={(e) =>
                  update(
                    (c) =>
                      void (c.questions[i]!.question = e.target.value.replace(/\s*\n\s*/g, " "))
                  )
                }
                className={cx(INPUT, "resize-none font-semibold")}
              />
              <p className={HINT}>Marker: {q.id}</p>
            </div>
            <div className="min-w-0">
              <select
                aria-label={"Answer type for " + q.id}
                value={q.answerType}
                onChange={(e) =>
                  update(
                    (c) =>
                      void (c.questions[i]!.answerType = e.target
                        .value as CoachQuestion["answerType"])
                  )
                }
                className={INPUT}
              >
                {ANSWER_TYPES.map(([v, l]) => (
                  <option key={v} value={v}>
                    {l}
                  </option>
                ))}
              </select>
              {q.answerType === "single" || q.answerType === "multi" || q.answerType === "slots" ? (
                <FitText
                  aria-label={"Answers for " + q.id}
                  value={(q.options ?? []).join(" · ")}
                  rows={1}
                  onChange={(e) =>
                    update(
                      (c) =>
                        void (c.questions[i]!.options = e.target.value
                          .split(/[·\n]/)
                          .map((s) => s.trim())
                          .filter(Boolean))
                    )
                  }
                  placeholder="Answers, split by ·"
                  className={cx(INPUT, "mt-2 resize-none text-[13px]")}
                />
              ) : null}
            </div>
            <FitText
              aria-label={"Instruction for " + q.id}
              value={q.instruction ?? ""}
              onChange={(e) => update((c) => void (c.questions[i]!.instruction = e.target.value))}
              placeholder="e.g. Only ask if it came up"
              className={cx(AREA, "min-h-[64px] text-[13px]")}
            />
            <button
              type="button"
              aria-label={"Remove: " + q.question}
              onClick={() => update((c) => void c.questions.splice(i, 1))}
              className={cx(BTN_QUIET, "justify-self-start")}
            >
              ×
            </button>
          </li>
        ))}
      </ol>
      <Instructions cfg={cfg} update={update} place="questions" />
    </Section>
  );
}

const PAGE = 8;

function KnowledgeSection({ cfg, update }: Edit) {
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(0);
  const [openId, setOpenId] = useState<string | null>(null);
  const hits = useMemo(() => {
    const q = query.trim().toLowerCase();
    return cfg.sources
      .map((s, i) => ({ s, i }))
      .filter(
        ({ s }) =>
          !q ||
          [
            s.id,
            s.title,
            s.authors,
            s.labels.type,
            s.labels.evidence,
            ...s.labels.tags,
            ...s.labels.usedFor,
          ]
            .join(" ")
            .toLowerCase()
            .includes(q)
      );
  }, [cfg.sources, query]);
  const pages = Math.max(1, Math.ceil(hits.length / PAGE));
  const shown = hits.slice(page * PAGE, page * PAGE + PAGE);
  const words = cfg.sources
    .filter((s) => s.active)
    .reduce((n, s) => n + s.card.split(/\s+/).length, 0);

  function add(card = "") {
    update((c) => {
      let n = 1;
      while (c.sources.some((s) => s.id === "N" + String(n).padStart(2, "0"))) n++;
      const id = "N" + String(n).padStart(2, "0");
      c.sources.push({
        id,
        title: "New source",
        authors: "",
        year: new Date().getFullYear(),
        citation: "",
        link: null,
        labels: {
          type: "Paper",
          evidence: "Medium",
          priority: "Medium",
          copyright: "Own words",
          usedFor: [],
          tags: [],
          studiedIn: "",
        },
        quoteAllowed: false,
        basis: "summary",
        card: card || "What it found: …",
        active: false,
      });
      setOpenId(id);
    });
  }

  return (
    <Section
      id="knowledge"
      title="Training files"
      intro="The research Mira may draw on: one card per source, in our own words, with its labels. Only active cards reach her."
    >
      <div className="grid gap-3 sm:grid-cols-3">
        {[
          [cfg.sources.length, "sources"],
          [cfg.sources.filter((s) => s.active).length, "active"],
          [words.toLocaleString("en-GB"), "words on active cards"],
        ].map(([n, l]) => (
          <div key={String(l)} className="rounded-2xl border border-ap-line px-4 py-3">
            <p className="font-serif text-[26px] text-ap-ink">{n}</p>
            <p className="text-[13px] text-ap-muted">{l}</p>
          </div>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-dashed border-ap-purple/50 bg-[#faf8ff] px-4 py-4">
        <p className="grow basis-60 text-[14px] text-ap-body">
          <span className="block font-semibold text-ap-ink">Add a source</span>
          From a text file (TXT or Markdown: its words become the card), or by hand. A PDF: paste
          its summary for now.
        </p>
        <label className={cx(BTN_LINE, "cursor-pointer")}>
          Choose a text file
          <input
            type="file"
            accept=".txt,.md,text/plain,text/markdown"
            className="sr-only"
            onChange={async (e) => {
              const f = e.target.files?.[0];
              if (!f) return;
              add((await f.text()).slice(0, 8000));
              e.target.value = "";
            }}
          />
        </label>
        <button type="button" className={BTN_DARK} onClick={() => add()}>
          + Add by hand
        </button>
      </div>
      <input
        type="search"
        aria-label="Search sources"
        placeholder="Search by name, type or tag"
        value={query}
        onChange={(e) => {
          setQuery(e.target.value);
          setPage(0);
        }}
        className={cx(INPUT, "max-w-md rounded-full")}
      />
      <div className="overflow-x-auto rounded-2xl border border-ap-line">
        <table className="w-full min-w-[760px] border-collapse text-left text-[14px]">
          <thead>
            <tr className="border-b border-ap-line text-[12px] text-ap-muted">
              <th className="px-4 py-2.5 font-semibold">Source</th>
              <th className="px-3 py-2.5 font-semibold">Type</th>
              <th className="px-3 py-2.5 font-semibold">Evidence</th>
              <th className="px-3 py-2.5 font-semibold">Priority</th>
              <th className="px-3 py-2.5 font-semibold">Copyright</th>
              <th className="px-3 py-2.5 font-semibold">Used for</th>
              <th className="px-3 py-2.5 font-semibold">Active</th>
            </tr>
          </thead>
          <tbody>
            {shown.map(({ s, i }) => (
              <SourceRow
                key={s.id}
                s={s}
                open={openId === s.id}
                onOpen={() => setOpenId(openId === s.id ? null : s.id)}
                set={(fn) => update((c) => fn(c.sources[i]!))}
                remove={() => update((c) => void c.sources.splice(i, 1))}
              />
            ))}
          </tbody>
        </table>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3 text-[13px] text-ap-muted">
        <span>
          {hits.length
            ? "Showing " +
              (page * PAGE + 1) +
              "–" +
              Math.min(hits.length, page * PAGE + PAGE) +
              " of " +
              hits.length
            : "No source matches."}
        </span>
        <span className="flex gap-2">
          <button
            type="button"
            className={BTN_LINE}
            disabled={page === 0}
            onClick={() => setPage(page - 1)}
          >
            Previous
          </button>
          <button
            type="button"
            className={BTN_LINE}
            disabled={page >= pages - 1}
            onClick={() => setPage(page + 1)}
          >
            Next
          </button>
        </span>
      </div>
      <Instructions cfg={cfg} update={update} place="knowledge" />
    </Section>
  );
}

function SourceRow({
  s,
  open,
  onOpen,
  set,
  remove,
}: {
  s: CoachSource;
  open: boolean;
  onOpen: () => void;
  set: (fn: (s: CoachSource) => void) => void;
  remove: () => void;
}) {
  const label = (k: keyof CoachSource["labels"], name: string) => (
    <Field label={name}>
      {(f) => (
        <input
          id={f}
          value={
            Array.isArray(s.labels[k]) ? (s.labels[k] as string[]).join(", ") : String(s.labels[k])
          }
          onChange={(e) =>
            set((x) => {
              const v = e.target.value;
              (x.labels as Record<string, unknown>)[k] = Array.isArray(x.labels[k])
                ? v
                    .split(",")
                    .map((t) => t.trim())
                    .filter(Boolean)
                : v;
            })
          }
          className={INPUT}
        />
      )}
    </Field>
  );
  return (
    <>
      <tr className="border-b border-ap-line last:border-b-0 align-top">
        <td className="max-w-[300px] px-4 py-3">
          <button
            type="button"
            onClick={onOpen}
            aria-expanded={open}
            className={cx(
              "text-left font-semibold text-ap-ink underline-offset-2 hover:underline",
              RING
            )}
          >
            {s.title}
          </button>
          <span className="block text-[12px] text-ap-muted">
            {[s.id, s.authors, s.year].filter(Boolean).join(", ")}
          </span>
        </td>
        <td className="px-3 py-3 text-ap-body">{s.labels.type}</td>
        <td className="px-3 py-3 text-ap-body">{s.labels.evidence}</td>
        <td className="px-3 py-3 text-ap-body">{s.labels.priority}</td>
        <td className="px-3 py-3 text-ap-body">{s.labels.copyright}</td>
        <td className="px-3 py-3 text-[13px] text-ap-body">{s.labels.usedFor.join(", ")}</td>
        <td className="px-3 py-3">
          <Toggle
            on={s.active}
            label={"Active: " + s.title}
            onChange={(v) => set((x) => void (x.active = v))}
          />
        </td>
      </tr>
      {open ? (
        <tr className="border-b border-ap-line bg-ap-ground/60">
          <td colSpan={7} className="px-4 py-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Title">
                {(f) => (
                  <input
                    id={f}
                    value={s.title}
                    onChange={(e) => set((x) => void (x.title = e.target.value))}
                    className={INPUT}
                  />
                )}
              </Field>
              <Field label="Authors">
                {(f) => (
                  <input
                    id={f}
                    value={s.authors}
                    onChange={(e) => set((x) => void (x.authors = e.target.value))}
                    className={INPUT}
                  />
                )}
              </Field>
              <Field label="Year">
                {(f) => (
                  <input
                    id={f}
                    type="number"
                    value={s.year}
                    onChange={(e) => set((x) => void (x.year = Number(e.target.value) || x.year))}
                    className={INPUT}
                  />
                )}
              </Field>
              <Field label="Link">
                {(f) => (
                  <input
                    id={f}
                    value={s.link ?? ""}
                    onChange={(e) => set((x) => void (x.link = e.target.value.trim() || null))}
                    className={INPUT}
                  />
                )}
              </Field>
              {label("type", "Type")}
              {label("evidence", "Evidence level")}
              {label("priority", "Priority")}
              {label("copyright", "Copyright")}
              {label("usedFor", "Used for (comma-separated)")}
              {label("tags", "Tags (comma-separated)")}
              {label("studiedIn", "Studied in")}
              <Field label="Citation">
                {(f) => (
                  <input
                    id={f}
                    value={s.citation}
                    onChange={(e) => set((x) => void (x.citation = e.target.value))}
                    className={INPUT}
                  />
                )}
              </Field>
            </div>
            <div className="mt-4">
              <Field
                label="The card Mira reads"
                hint="In our own words. Only a source marked “quote allowed” (an open CC BY paper) may be quoted."
              >
                {(f) => (
                  <textarea
                    id={f}
                    value={s.card}
                    rows={8}
                    onChange={(e) => set((x) => void (x.card = e.target.value))}
                    className={AREA}
                  />
                )}
              </Field>
            </div>
            <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
              <label className="inline-flex items-center gap-2 text-[14px] text-ap-body">
                <input
                  type="checkbox"
                  checked={s.quoteAllowed}
                  onChange={(e) => set((x) => void (x.quoteAllowed = e.target.checked))}
                  className="h-[18px] w-[18px] accent-ap-purple"
                />
                Quote allowed
              </label>
              <button type="button" onClick={remove} className={cx(BTN_QUIET, "text-ap-bad-ink")}>
                Remove this source
              </button>
            </div>
          </td>
        </tr>
      ) : null}
    </>
  );
}

function NudgesSection({ cfg, update }: Edit) {
  const n = cfg.nudges;
  const subject = (teaser: string) => teaser + (n.subjectSuffix ? " " + n.subjectSuffix : "");
  return (
    <Section
      id="nudges"
      title="Daily nudges by email"
      intro="How Mira checks in between chats: once a day, at the time each person picked in Settings, to everyone who hasn't switched nudges off (they're on for every new account). None go out while the server's daily send is off (MIRA_NUDGES_ENABLED)."
      right={
        <Toggle
          on={n.enabled}
          label="Daily nudges on"
          onChange={(v) => update((c) => void (c.nudges.enabled = v))}
        />
      }
    >
      <Field label="Instructions for writing nudge emails">
        {(f) => (
          <FitText
            id={f}
            value={n.instructions}
            onChange={(e) => update((c) => void (c.nudges.instructions = e.target.value))}
            className={AREA}
          />
        )}
      </Field>
      <div className="grid gap-4 sm:grid-cols-3">
        <Field label="Sender name">
          {(f) => (
            <input
              id={f}
              value={n.senderName}
              onChange={(e) => update((c) => void (c.nudges.senderName = e.target.value))}
              className={INPUT}
            />
          )}
        </Field>
        <Field label="Preview line">
          {(f) => (
            <input
              id={f}
              value={n.preheader}
              onChange={(e) => update((c) => void (c.nudges.preheader = e.target.value))}
              className={INPUT}
            />
          )}
        </Field>
        <Field
          label="Subject line suffix"
          hint="Empty keeps subjects neutral on lock screens (decided 20 Nov 2026)."
        >
          {(f) => (
            <input
              id={f}
              value={n.subjectSuffix}
              onChange={(e) => update((c) => void (c.nudges.subjectSuffix = e.target.value))}
              placeholder="e.g. – Mira"
              className={INPUT}
            />
          )}
        </Field>
      </div>
      <p className={LABEL}>Nudge types</p>
      {/* One shrinkable column under 768px, and a name field that gives way to its switch: a
          320px phone's cards ran 28px past the section (round 4, 13 Dec 2026). */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        {n.types.map((t, i) => (
          <div key={t.id} className="rounded-2xl border border-ap-line p-4">
            <div className="flex items-start justify-between gap-3">
              <input
                aria-label="Type name"
                value={t.title}
                onChange={(e) => update((c) => void (c.nudges.types[i]!.title = e.target.value))}
                className={cx(
                  INPUT,
                  "min-w-0 border-transparent px-0 py-0 text-[16px] font-semibold"
                )}
              />
              <Toggle
                on={t.on}
                label={"Send: " + t.title}
                onChange={(v) => update((c) => void (c.nudges.types[i]!.on = v))}
              />
            </div>
            <p className="mt-1 text-[13px] text-ap-muted">
              <b className="font-semibold text-ap-body">When:</b> {t.when}
            </p>
            <div className="mt-3 overflow-hidden rounded-xl border border-ap-line">
              <div className="bg-ap-ground px-3 py-2 text-[12px] text-ap-muted">
                From <b className="text-ap-ink">{n.senderName}</b>
                <input
                  aria-label={"Subject for " + t.title}
                  value={t.teaser}
                  onChange={(e) => update((c) => void (c.nudges.types[i]!.teaser = e.target.value))}
                  className="mt-1 block w-full bg-transparent text-[13px] font-semibold text-ap-ink outline-none"
                />
                {n.subjectSuffix ? (
                  <span className="text-[12px] text-ap-muted">{subject("")}</span>
                ) : null}
              </div>
              <FitText
                aria-label={"Example for " + t.title}
                value={t.example}
                onChange={(e) => update((c) => void (c.nudges.types[i]!.example = e.target.value))}
                className="block min-h-[84px] w-full resize-y px-3 py-2.5 text-[13px] leading-relaxed text-ap-body outline-none"
              />
              <div className="px-3 pb-3">
                <input
                  aria-label={"Button for " + t.title}
                  value={t.button}
                  onChange={(e) => update((c) => void (c.nudges.types[i]!.button = e.target.value))}
                  className="rounded-full bg-ap-ink px-3.5 py-1.5 text-[12px] font-semibold text-white outline-none"
                />
              </div>
            </div>
          </div>
        ))}
      </div>
    </Section>
  );
}

function ListEditor({
  title,
  items,
  tone,
  onChange,
}: {
  title: string;
  items: string[];
  tone: "do" | "dont";
  onChange: (items: string[]) => void;
}) {
  return (
    <div
      className={cx(
        "rounded-2xl border-t-4 px-4 py-4",
        tone === "do" ? "border-[#2f855a] bg-[#f1f8f4]" : "border-[#c2410c] bg-[#fdf4f1]"
      )}
    >
      <p
        className={cx(
          "font-serif text-[20px]",
          tone === "do" ? "text-[#276749]" : "text-[#b4400f]"
        )}
      >
        {title}
      </p>
      <ul className="m-0 mt-3 flex list-none flex-col gap-2 p-0">
        {items.map((it, i) => (
          <li key={i} className="flex items-start gap-2">
            <span aria-hidden="true" className="mt-2.5 text-[13px] text-ap-muted">
              {tone === "do" ? "✓" : "✕"}
            </span>
            <FitText
              aria-label={title + " " + (i + 1)}
              value={it}
              rows={1}
              onChange={(e) => onChange(items.map((x, j) => (j === i ? e.target.value : x)))}
              className={cx(INPUT, "resize-none")}
            />
            <button
              type="button"
              aria-label={"Remove: " + it}
              onClick={() => onChange(items.filter((_, j) => j !== i))}
              className={BTN_QUIET}
            >
              ×
            </button>
          </li>
        ))}
      </ul>
      <button
        type="button"
        onClick={() => onChange([...items, ""])}
        className={cx(BTN_QUIET, "mt-2")}
      >
        + Add
      </button>
    </div>
  );
}

function SafetySection({ cfg, update }: Edit) {
  const s = cfg.safety;
  return (
    <Section
      id="safety"
      title="Safety and boundaries"
      intro="The team’s summary of Mira’s own rules: what she always does, never does, and when she stops, refers or hands over. Mira reads the full rules under “What Mira reads”; keep both in step."
    >
      <ListEditor
        title="Do"
        tone="do"
        items={s.do}
        onChange={(v) => update((c) => void (c.safety.do = v))}
      />
      <ListEditor
        title="Don’t"
        tone="dont"
        items={s.dont}
        onChange={(v) => update((c) => void (c.safety.dont = v))}
      />
      <div className="rounded-2xl border-t-4 border-[#dc2626] bg-[#fdf2f2] px-4 py-4">
        <p className="font-serif text-[20px] text-ap-ink">Stop or hand over</p>
        <ul className="m-0 mt-3 flex list-none flex-col gap-2 p-0">
          {s.rules.map((r, i) => (
            <li
              key={i}
              className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_auto_minmax(0,1.4fr)_auto] sm:items-center"
            >
              <FitText
                aria-label="If the user talks about"
                value={r.topic}
                rows={1}
                onChange={(e) => update((c) => void (c.safety.rules[i]!.topic = e.target.value))}
                className={cx(INPUT, "resize-none font-semibold")}
              />
              <select
                aria-label={"Mira, for " + r.topic}
                value={r.kind}
                onChange={(e) =>
                  update((c) => void (c.safety.rules[i]!.kind = e.target.value as typeof r.kind))
                }
                className={cx(INPUT, "w-auto")}
              >
                {RULE_KINDS.map(([v, l]) => (
                  <option key={v} value={v}>
                    {l}
                  </option>
                ))}
              </select>
              <FitText
                aria-label={"Then Mira, for " + r.topic}
                value={r.action}
                rows={1}
                onChange={(e) => update((c) => void (c.safety.rules[i]!.action = e.target.value))}
                className={cx(INPUT, "resize-none")}
              />
              <button
                type="button"
                aria-label={"Remove: " + r.topic}
                onClick={() => update((c) => void c.safety.rules.splice(i, 1))}
                className={BTN_QUIET}
              >
                ×
              </button>
            </li>
          ))}
        </ul>
        <button
          type="button"
          onClick={() =>
            update((c) => void c.safety.rules.push({ topic: "", kind: "refer", action: "" }))
          }
          className={cx(BTN_QUIET, "mt-2")}
        >
          + Add a rule
        </button>
      </div>
      <p className="text-[13px] leading-relaxed text-ap-muted">
        The crisis, under-18 and refusal replies stay fixed in code: the app recognises past crisis
        replies by their words, so a change needs a developer.
      </p>
      <Instructions cfg={cfg} update={update} place="safety" />
    </Section>
  );
}

function LegalSection({ cfg, update }: Edit) {
  return (
    <Section
      id="legal"
      title="Key legal do’s & don’ts"
      intro="The scope every prompt, source, output and campaign is checked against. A draft for review by our legal counsel. Mira reads “Your scope” below."
      right={
        <button
          type="button"
          className={BTN_LINE}
          onClick={() => update((c) => void c.legal.push({ area: "", do: "", dont: "" }))}
        >
          + Add rule
        </button>
      }
    >
      <ul className="m-0 flex list-none flex-col divide-y divide-ap-line rounded-2xl border border-ap-line p-0">
        {cfg.legal.map((l, i) => (
          <li
            key={i}
            className="grid gap-2 px-4 py-3 md:grid-cols-[11rem_minmax(0,1fr)_minmax(0,1fr)_auto] md:items-start"
          >
            <input
              aria-label="Area"
              value={l.area}
              onChange={(e) => update((c) => void (c.legal[i]!.area = e.target.value))}
              className={cx(INPUT, "font-semibold")}
            />
            <FitText
              aria-label={"Do, " + l.area}
              value={l.do}
              onChange={(e) => update((c) => void (c.legal[i]!.do = e.target.value))}
              className={cx(AREA, "min-h-[72px] text-[13px] text-[#276749]")}
            />
            <FitText
              aria-label={"Don’t, " + l.area}
              value={l.dont}
              onChange={(e) => update((c) => void (c.legal[i]!.dont = e.target.value))}
              className={cx(AREA, "min-h-[72px] text-[13px] text-[#b4400f]")}
            />
            <button
              type="button"
              aria-label={"Remove: " + l.area}
              onClick={() => update((c) => void c.legal.splice(i, 1))}
              className={BTN_QUIET}
            >
              ×
            </button>
          </li>
        ))}
      </ul>
      <Instructions cfg={cfg} update={update} place="legal" />
    </Section>
  );
}

function StyleSection({ cfg, update }: Edit) {
  const st = cfg.style;
  return (
    <Section
      id="style"
      title="Default coaching style and memory"
      intro="Each scale’s words and what Mira does at each end. Every person moves their own scales in Settings; a scale left in the middle adds nothing."
    >
      <div className="grid gap-4 md:grid-cols-2">
        {st.scales.map((s, i) => (
          <div key={s.key} className="rounded-2xl border border-ap-line p-4">
            <input
              aria-label="Scale name"
              value={s.label}
              onChange={(e) => update((c) => void (c.style.scales[i]!.label = e.target.value))}
              className={cx(INPUT, "border-transparent px-0 py-0 text-[15px] font-semibold")}
            />
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              {(["left", "right"] as const).map((side) => (
                <div key={side}>
                  <input
                    aria-label={s.label + ", " + side + " end"}
                    value={s[side]}
                    onChange={(e) =>
                      update((c) => void (c.style.scales[i]![side] = e.target.value))
                    }
                    className={cx(INPUT, "text-[13px]")}
                  />
                  <FitText
                    aria-label={"What Mira does at the " + side + " end of " + s.label}
                    value={side === "left" ? s.leftInstruction : s.rightInstruction}
                    onChange={(e) =>
                      update((c) => {
                        if (side === "left") c.style.scales[i]!.leftInstruction = e.target.value;
                        else c.style.scales[i]!.rightInstruction = e.target.value;
                      })
                    }
                    className={cx(AREA, "mt-2 min-h-[80px] text-[13px]")}
                  />
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>
      <div className="rounded-2xl border border-ap-line p-4">
        <p className={LABEL}>What Mira may use</p>
        <p className="text-[14px] leading-relaxed text-ap-body">
          Each person chooses in Settings; nothing here changes it. Mira remembers past chats unless
          they switch it off. She uses their LoveIQ result only if they tick it at sign-up or turn
          it on later.
        </p>
        <p className={HINT}>
          Chats are kept 12 months after the last message (the daily clean-up).
        </p>
      </div>
      <Instructions cfg={cfg} update={update} place="style" />
    </Section>
  );
}

function ExamplesSection({ cfg, update }: Edit) {
  const add = (transcript?: string) =>
    update((c) => {
      let n = c.examples.length + 1;
      while (c.examples.some((e) => e.id === "example-" + n)) n++;
      c.examples.push({
        id: "example-" + n,
        name: "New example",
        tag: "",
        kind: "positive",
        source: transcript ? "Uploaded chat" : "Coach-written",
        active: false,
        lead: "A new situation",
        instruction: "what Mira should do.",
        rationale: "",
        ...(transcript ? { transcript: transcript.slice(0, 20000) } : {}),
      });
    });
  return (
    <Section
      id="examples"
      title="Example conversations"
      intro="Model chats Mira uses as reference points for tone, pacing and tricky moments. Active ones become her lessons, a negative one as “Never do this”."
    >
      <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-dashed border-ap-purple/50 bg-[#faf8ff] px-4 py-4">
        <p className="grow basis-60 text-[14px] text-ap-body">
          <span className="block font-semibold text-ap-ink">Add a conversation</span>
          TXT or JSONL, one chat per file, with “User:” and “Mira:” lines. It is kept with the
          example for the team; Mira reads the lesson you write.
        </p>
        <label className={cx(BTN_LINE, "cursor-pointer")}>
          Upload a chat
          <input
            type="file"
            accept=".txt,.jsonl,text/plain"
            className="sr-only"
            onChange={async (e) => {
              const f = e.target.files?.[0];
              if (!f) return;
              add(await f.text());
              e.target.value = "";
            }}
          />
        </label>
        <button type="button" className={BTN_DARK} onClick={() => add()}>
          + Add by hand
        </button>
      </div>
      <ul className="m-0 flex list-none flex-col divide-y divide-ap-line rounded-2xl border border-ap-line p-0">
        {cfg.examples.map((ex, i) => (
          <ExampleRow
            key={ex.id}
            ex={ex}
            set={(fn) => update((c) => fn(c.examples[i]!))}
            remove={() => update((c) => void c.examples.splice(i, 1))}
          />
        ))}
      </ul>
      <p className="text-[13px] text-ap-muted">
        Real chats are only used anonymised and with the person’s consent. Mira learns the approach
        and never repeats details from an example.
      </p>
    </Section>
  );
}

function ExampleRow({
  ex,
  set,
  remove,
}: {
  ex: CoachExample;
  set: (fn: (e: CoachExample) => void) => void;
  remove: () => void;
}) {
  const reads =
    ex.kind === "negative"
      ? "Never do this: " +
        ex.lead +
        ". " +
        [ex.rationale, ex.instruction].filter(Boolean).join(" ")
      : ex.lead + ": " + [ex.instruction, ex.rationale].filter(Boolean).join(" ");
  return (
    <li className="px-4 py-4">
      <div className="grid gap-3 md:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)_auto_minmax(0,1fr)_auto_auto] md:items-center">
        <input
          aria-label="Name"
          value={ex.name}
          onChange={(e) => set((x) => void (x.name = e.target.value))}
          className={cx(INPUT, "font-semibold")}
        />
        <input
          aria-label={"Situation, " + ex.name}
          value={ex.tag}
          onChange={(e) => set((x) => void (x.tag = e.target.value))}
          placeholder="Situation"
          className={INPUT}
        />
        <select
          aria-label={"Type, " + ex.name}
          value={ex.kind}
          onChange={(e) => set((x) => void (x.kind = e.target.value as CoachExample["kind"]))}
          className={cx(INPUT, "w-auto")}
        >
          <option value="positive">Positive example</option>
          <option value="negative">Negative example</option>
        </select>
        <input
          aria-label={"Source, " + ex.name}
          value={ex.source}
          onChange={(e) => set((x) => void (x.source = e.target.value))}
          className={INPUT}
        />
        <Toggle
          on={ex.active}
          label={"Active: " + ex.name}
          onChange={(v) => set((x) => void (x.active = v))}
        />
        <button
          type="button"
          aria-label={"Remove: " + ex.name}
          onClick={remove}
          className={BTN_QUIET}
        >
          ×
        </button>
      </div>
      <div className="mt-3 grid gap-3 md:grid-cols-3">
        <Field label="The situation, as Mira reads it">
          {(f) => (
            <FitText
              id={f}
              value={ex.lead}
              rows={1}
              onChange={(e) => set((x) => void (x.lead = e.target.value.replace(/\s*\n\s*/g, " ")))}
              className={cx(INPUT, "resize-none")}
            />
          )}
        </Field>
        <Field label="Instruction">
          {(f) => (
            <FitText
              id={f}
              value={ex.instruction}
              onChange={(e) => set((x) => void (x.instruction = e.target.value))}
              className={cx(AREA, "min-h-[72px] text-[13px]")}
            />
          )}
        </Field>
        <Field label="Rationale">
          {(f) => (
            <FitText
              id={f}
              value={ex.rationale}
              onChange={(e) => set((x) => void (x.rationale = e.target.value))}
              className={cx(AREA, "min-h-[72px] text-[13px]")}
            />
          )}
        </Field>
      </div>
      <p className="mt-2 text-[12px] leading-snug text-ap-muted">
        {ex.active ? "Mira reads: " : "Not active. Would read: "}
        <span className="text-ap-body">{reads}</span>
      </p>
    </li>
  );
}

function VersionList({
  data,
  busy,
  onRestore,
  onBackToCode,
}: {
  data: StudioState;
  busy: boolean;
  onRestore: (v: number) => void;
  /** For the coach in the app; shown while a version is published. */
  onBackToCode?: () => void;
}) {
  if (!data.versions.length)
    return (
      <p className="text-[14px] text-ap-muted">No versions yet: Mira uses the settings in code.</p>
    );
  return (
    <>
      {data.published && onBackToCode ? (
        <div className="mb-4 rounded-2xl bg-ap-ground px-4 py-3">
          <p className="text-[14px] leading-relaxed text-ap-body">
            Mira uses version {data.published.version} as it was published, so changes in our code,
            like prices, don’t reach her.
          </p>
          <button type="button" className={cx(BTN_LINE, "mt-3")} onClick={onBackToCode}>
            Back to settings in code
          </button>
        </div>
      ) : null}
      <ol className="m-0 flex list-none flex-col gap-3 p-0">
        {data.versions.map((v) => (
          <li key={v.version} className="rounded-2xl border border-ap-line px-4 py-3">
            <div className="flex items-center justify-between gap-3">
              <p className="text-[15px] font-semibold text-ap-ink">
                Version {v.version}{" "}
                <span className="ml-1 rounded-full bg-ap-ground px-2 py-0.5 text-[12px] font-semibold text-ap-body">
                  {v.status === "published" ? "Live" : v.status === "draft" ? "Draft" : "Earlier"}
                </span>
              </p>
              {v.status !== "draft" ? (
                <button
                  type="button"
                  className={BTN_LINE}
                  disabled={busy}
                  onClick={() => onRestore(v.version)}
                >
                  Restore as draft
                </button>
              ) : null}
            </div>
            <p className="mt-1 text-[13px] text-ap-muted">
              {v.publishedAt
                ? "Published " + when(v.publishedAt) + (v.publishedBy ? " by " + v.publishedBy : "")
                : "Saved " + when(v.savedAt) + " by " + v.savedBy}
            </p>
            {v.note ? <p className="mt-1 text-[13px] text-ap-body">{v.note}</p> : null}
          </li>
        ))}
      </ol>
    </>
  );
}

function TestChat({ cfg, dirty }: { cfg: Cfg; dirty: boolean }) {
  const [turns, setTurns] = useState<Array<{ role: "user" | "assistant"; content: string }>>([]);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function send() {
    const words = text.trim();
    if (!words || busy) return;
    const next = [...turns, { role: "user" as const, content: words }];
    setTurns(next);
    setText("");
    setBusy(true);
    setError(null);
    const r = await post({ config: withoutEmptyRows(cfg), turns: next.slice(-16) }, API + "/test");
    setBusy(false);
    if (!r.ok) {
      setError(String(r.out.error ?? "Mira couldn’t answer. Try again."));
      return;
    }
    setTurns([...next, { role: "assistant", content: String(r.out.reply) }]);
  }
  return (
    <div className="flex h-full flex-col">
      <p className="text-[13px] leading-snug text-ap-muted">
        {dirty ? "With your unsaved changes. " : ""}Nothing here is kept, but each reply counts
        toward Mira’s monthly AI budget.
      </p>
      <ol
        aria-live="polite"
        className="m-0 mt-4 flex min-h-0 flex-1 list-none flex-col gap-3 overflow-y-auto p-0"
      >
        {turns.map((t, i) => (
          <li
            key={i}
            className={
              t.role === "user"
                ? "self-end rounded-2xl bg-ap-ground px-3.5 py-2 text-[14px]"
                : "whitespace-pre-wrap text-[14px] leading-relaxed text-ap-ink"
            }
          >
            {t.content}
          </li>
        ))}
        {busy ? <li className="text-[13px] text-ap-muted">Mira is writing…</li> : null}
      </ol>
      {error ? (
        <p role="alert" className="mt-2 text-[13px] text-ap-bad-ink">
          {error}
        </p>
      ) : null}
      <form
        className="mt-3 flex items-end gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          void send();
        }}
      >
        <textarea
          aria-label="Message for the test"
          value={text}
          onChange={(e) => setText(e.target.value)}
          rows={2}
          className={cx(AREA, "min-h-[52px]")}
        />
        <button type="submit" className={BTN_DARK} disabled={busy || !text.trim()}>
          Send
        </button>
      </form>
      {turns.length ? (
        <button
          type="button"
          className={cx(BTN_QUIET, "mt-2 self-start")}
          onClick={() => setTurns([])}
        >
          Start again
        </button>
      ) : null}
    </div>
  );
}

/** Escape closes the drawer or dialog on top. */
function useEscape(onClose: () => void) {
  useEffect(() => {
    const key = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [onClose]);
}

function Drawer({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const head = useId();
  useEscape(onClose);
  return (
    <div className="fixed inset-0 z-40 flex justify-end bg-ap-ink/30" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={head}
        onClick={(e) => e.stopPropagation()}
        className="flex h-full w-full max-w-[440px] flex-col bg-white px-5 py-5 shadow-2xl"
      >
        <div className="mb-4 flex items-center justify-between gap-3">
          <h2 id={head} className="font-serif text-[24px] text-ap-ink">
            {title}
          </h2>
          <button type="button" aria-label="Close" onClick={onClose} className={BTN_QUIET}>
            ×
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto">{children}</div>
      </div>
    </div>
  );
}

function Dialog({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const head = useId();
  useEscape(onClose);
  return (
    <div
      className="fixed inset-0 z-40 flex items-center justify-center bg-ap-ink/30 px-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={head}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-[460px] rounded-3xl bg-white p-6 shadow-2xl"
      >
        <h2 id={head} className="font-serif text-[24px] text-ap-ink">
          {title}
        </h2>
        {children}
      </div>
    </div>
  );
}

function PublishDialog({
  inApp,
  first,
  name,
  busy,
  onPublish,
  onClose,
}: {
  inApp: boolean;
  /** Nothing is published now: Mira runs on the settings in code until this. */
  first: boolean;
  name: string;
  busy: boolean;
  onPublish: (note: string) => void;
  onClose: () => void;
}) {
  const [note, setNote] = useState("");
  return (
    <Dialog title={"Publish " + name + "?"} onClose={onClose}>
      <p className="mt-2 text-[15px] leading-relaxed text-ap-body">
        {!inApp
          ? "This coach isn’t in the app yet, so publishing changes nothing people see."
          : "Mira uses these settings from her next reply, everywhere within a minute. Publishing freezes her instructions as they are now, so later changes in our code, like prices, won’t reach her until someone goes back to the settings in code." +
            (first ? "" : " The last version stays in Versions, ready to restore.")}
      </p>
      <Field label="What changed (optional)">
        {(f) => (
          <input
            id={f}
            value={note}
            autoFocus
            maxLength={500}
            onChange={(e) => setNote(e.target.value)}
            className={cx(INPUT, "mt-1")}
          />
        )}
      </Field>
      <div className="mt-5 flex justify-end gap-2">
        <button type="button" className={BTN_QUIET} onClick={onClose}>
          Not now
        </button>
        <button
          type="button"
          className={BTN_DARK}
          disabled={busy}
          onClick={() => onPublish(note.trim())}
        >
          {busy ? "Publishing…" : "Publish"}
        </button>
      </div>
    </Dialog>
  );
}

/** Asks before Mira goes back to the settings in code. */
function BackToCodeDialog({
  version,
  busy,
  onConfirm,
  onClose,
}: {
  version: number;
  busy: boolean;
  onConfirm: () => void;
  onClose: () => void;
}) {
  return (
    <Dialog title="Back to the settings in code?" onClose={onClose}>
      <p className="mt-2 text-[15px] leading-relaxed text-ap-body">
        From her next reply, Mira goes back to the instructions in our code, everywhere within a
        minute. Version {version} stays in Versions, so you can restore it later.
      </p>
      <div className="mt-5 flex flex-wrap justify-end gap-2">
        <button type="button" className={BTN_QUIET} autoFocus onClick={onClose}>
          Not now
        </button>
        <button type="button" className={BTN_DARK} disabled={busy} onClick={onConfirm}>
          {busy ? "Going back…" : "Back to settings in code"}
        </button>
      </div>
    </Dialog>
  );
}

function NewCoachDialog({
  busy,
  onCreate,
  onClose,
}: {
  busy: boolean;
  onCreate: (f: { name: string; challenge: string }) => void;
  onClose: () => void;
}) {
  const [name, setName] = useState("");
  const [challenge, setChallenge] = useState("");
  return (
    <Dialog title="New coach" onClose={onClose}>
      <p className="mt-2 text-[14px] leading-relaxed text-ap-body">
        Starts from Mira’s live settings. It stays in the studio: only Mira talks in the app until a
        coach of its own is built.
      </p>
      <form
        className="mt-4 flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (name.trim() && challenge.trim())
            onCreate({ name: name.trim(), challenge: challenge.trim() });
        }}
      >
        <Field label="Name">
          {(f) => (
            <input
              id={f}
              value={name}
              autoFocus
              maxLength={40}
              onChange={(e) => setName(e.target.value)}
              className={INPUT}
            />
          )}
        </Field>
        <Field label="Challenge">
          {(f) => (
            <input
              id={f}
              value={challenge}
              maxLength={80}
              onChange={(e) => setChallenge(e.target.value)}
              className={INPUT}
            />
          )}
        </Field>
        <div className="flex justify-end gap-2">
          <button type="button" className={BTN_QUIET} onClick={onClose}>
            Not now
          </button>
          <button
            type="submit"
            className={BTN_DARK}
            disabled={busy || !name.trim() || !challenge.trim()}
          >
            {busy ? "Setting up…" : "Set up coach"}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
