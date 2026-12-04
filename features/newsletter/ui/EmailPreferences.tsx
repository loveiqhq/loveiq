"use client";

/**
 * The email preferences page (Mark's opt-out flow, boards Unsubscribe 2, 3, 4a and 4b): "Want
 * less, not nothing?" first, then "What made you leave?" for a reader who leaves anyway, and the
 * page that confirms either. Reached from a newsletter email's footer with its signed link.
 */

import Link from "next/link";
import { useEffect, useRef, useState, type FC } from "react";
import { getCsrfToken } from "@shared/http/csrf-client";
import { LoveIQMark, LoveIQWordmark } from "@shared/ui/branding/LoveIQBrand";

type Topic = "sexuality" | "anxiety" | "assessments" | "guides" | "product";
type Reason =
  "too_many" | "not_relevant" | "not_useful" | "dont_remember" | "other_channel" | "something_else";

export interface PreferencesState {
  frequency: "all" | "weekly";
  topics: Topic[];
  pausedUntil: string | null;
  unsubscribed: boolean;
  nextEmail: string | null;
}

const TOPICS: Array<{ key: Topic; label: string }> = [
  { key: "sexuality", label: "Sexuality" },
  { key: "anxiety", label: "Anxiety" },
  { key: "assessments", label: "New assessments" },
  { key: "guides", label: "Guides" },
  { key: "product", label: "Product updates" },
];

const REASONS: Array<{ key: Reason; label: string }> = [
  { key: "too_many", label: "Too many emails" },
  { key: "not_relevant", label: "Not relevant to my topics" },
  { key: "not_useful", label: "Content isn’t useful to me" },
  { key: "dont_remember", label: "I don’t remember signing up" },
  { key: "other_channel", label: "I prefer another channel" },
  { key: "something_else", label: "Something else" },
];

const GRADIENT = "linear-gradient(135deg, #fe6839 0%, #bf66d9 43%, #958ef6 100%)";

type Screen = "prefs" | "reason" | "unsubscribed" | "saved";
type Choice = "weekly" | "pause" | "topics";

interface Props {
  /**
   * The id of the signed link this page was opened with (its token waits in a cookie, out of the
   * page's address), sent back with every change; null for a link that is not ours or expired.
   */
  linkId: string | null;
  initial: PreferencesState | null;
  /** "topics" from the footer's "Choose your topics" link. */
  from: string | null;
}

const Header: FC = () => (
  <header className="flex items-center justify-between border-b border-[#e9e6ee] px-5 py-4">
    <Link href="/" className="flex items-center gap-2" aria-label="LoveIQ home">
      <LoveIQMark width={27} height={24} className="h-6 w-[27px]" />
      <LoveIQWordmark className="text-[20px]" loveClassName="text-[#161021]" />
    </Link>
    <span className="text-[12px] font-semibold text-[#6b6678]">Email preferences</span>
  </header>
);

const PrimaryButton: FC<{
  onClick?: () => void;
  children: string;
  busy?: boolean;
  dark?: boolean;
  href?: string;
}> = ({ onClick, children, busy, dark, href }) => {
  const cls =
    "flex h-[52px] w-full items-center justify-center rounded-full border-0 text-[16px] font-semibold text-white focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-offset-[3px] focus-visible:outline-[#795fc8] disabled:opacity-60";
  const style = dark
    ? { background: "#000000" }
    : { background: GRADIENT, boxShadow: "0 10px 26px -12px rgba(191,102,217,0.75)" };
  return href ? (
    <a href={href} className={cls} style={style}>
      {children}
    </a>
  ) : (
    <button
      type="button"
      onClick={onClick}
      disabled={busy}
      aria-busy={busy}
      className={cls}
      style={style}
    >
      {busy ? "One moment…" : children}
    </button>
  );
};

const TextLink: FC<{ onClick: () => void; children: string; busy?: boolean }> = ({
  onClick,
  children,
  busy,
}) => (
  <button
    type="button"
    onClick={onClick}
    disabled={busy}
    className="min-h-[44px] px-2.5 text-[14px] font-bold text-[#3f3a4d] underline underline-offset-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#795fc8] disabled:opacity-60"
  >
    {children}
  </button>
);

function IconCircle({ kind }: { kind: "mail" | "check" }) {
  return (
    <span
      aria-hidden="true"
      className="flex h-[72px] w-[72px] items-center justify-center rounded-full"
      style={{
        border: "2px solid transparent",
        background: `linear-gradient(#fcf9ff,#fcf9ff) padding-box, ${GRADIENT} border-box`,
      }}
    >
      {kind === "check" ? (
        <svg
          width="26"
          height="26"
          viewBox="0 0 24 24"
          fill="none"
          stroke="#3a2a55"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M5 12.5l4.5 4.5L19 7.5" />
        </svg>
      ) : (
        <svg
          width="28"
          height="28"
          viewBox="0 0 24 24"
          fill="none"
          stroke="#3a2a55"
          strokeWidth="1.7"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <rect x="3" y="5" width="18" height="14" rx="2" />
          <path d="M3.5 6.5l8.5 6 8.5-6" />
          <path d="M16 15l3 3m0-3l-3 3" />
        </svg>
      )}
    </span>
  );
}

async function post(
  body: Record<string, unknown>
): Promise<{ ok: boolean; data: Record<string, unknown> }> {
  try {
    const res = await fetch("/api/email-preferences", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-csrf-token": getCsrfToken() },
      body: JSON.stringify(body),
    });
    const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    return { ok: res.ok, data };
  } catch {
    return { ok: false, data: { error: "No connection. Please try again." } };
  }
}

function savedCopy(state: PreferencesState, choice: Choice): { title: string; body: string } {
  if (choice === "pause" && state.pausedUntil) {
    const until = new Date(state.pausedUntil).toLocaleDateString("en-GB", {
      day: "numeric",
      month: "long",
    });
    return {
      title: "Saved. A month off.",
      body: `No emails until ${until}. Then we pick up where we left off.`,
    };
  }
  if (choice === "topics") {
    return state.topics.includes("sexuality")
      ? {
          title: "Saved. Only what you care about.",
          body: "From now on you’ll get emails on your topics only.",
        }
      : {
          title: "Saved. Only what you care about.",
          body: "You won’t get our emails on sexuality any more. We’ll write when there’s something on your topics.",
        };
  }
  return {
    title: "Saved. Less, but better.",
    body: "From now on you’ll get one email a week: the issue that fits your topics best.",
  };
}

const EmailPreferences: FC<Props> = ({ linkId, initial, from }) => {
  const [screen, setScreen] = useState<Screen>(initial?.unsubscribed ? "unsubscribed" : "prefs");
  const [state, setState] = useState<PreferencesState | null>(initial);
  const [choice, setChoice] = useState<Choice>(from === "topics" ? "topics" : "weekly");
  const [topics, setTopics] = useState<Topic[]>(
    initial?.topics?.length ? initial.topics : ["sexuality"]
  );
  const [reason, setReason] = useState<Reason | null>(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const firstScreen = useRef(true);

  // A new screen replaces the button the reader used: move focus to its title, so a screen
  // reader says where they are now.
  useEffect(() => {
    if (firstScreen.current) firstScreen.current = false;
    else titleRef.current?.focus();
  }, [screen]);

  if (!linkId) {
    return (
      <div className="mx-auto flex min-h-screen max-w-[420px] flex-col bg-white font-sans text-[#161021]">
        <Header />
        <main id="main-content" className="flex flex-col gap-3 px-5 py-7">
          <h1 className="font-serif text-[30px] font-semibold leading-[1.2]">
            This link has expired
          </h1>
          <p className="text-[15px] leading-[1.6] text-[#3f3a4d]">
            Open the link at the bottom of your latest LoveIQ email to change your emails, or write
            to{" "}
            <a className="font-semibold text-[#6b5b95] underline" href="mailto:hello@loveiq.org">
              hello@loveiq.org
            </a>
            .
          </p>
        </main>
      </div>
    );
  }

  const toggleTopic = (t: Topic) =>
    setTopics((cur) => (cur.includes(t) ? cur.filter((x) => x !== t) : [...cur, t]));

  async function save() {
    if (choice === "topics" && topics.length === 0) {
      setError("Pick at least one topic, or unsubscribe from everything below.");
      return;
    }
    setBusy(true);
    setError(null);
    const r = await post({
      action: "save",
      link: linkId,
      choice: choice === "topics" ? { kind: "topics", topics } : { kind: choice },
    });
    setBusy(false);
    if (!r.ok) return setError(String(r.data.error ?? "Something went wrong. Please try again."));
    setState(r.data.state as PreferencesState);
    setScreen("saved");
    window.scrollTo({ top: 0 });
  }

  async function leave(withReason: boolean) {
    // "Skip and unsubscribe" sends no reason, so the page must not thank them for one.
    if (!withReason) setReason(null);
    setBusy(true);
    setError(null);
    const r = await post({
      action: "unsubscribe",
      link: linkId,
      reason: withReason ? reason : null,
      note: withReason && note.trim() ? note.trim().slice(0, 1000) : null,
    });
    setBusy(false);
    if (!r.ok) return setError(String(r.data.error ?? "Something went wrong. Please try again."));
    setScreen("unsubscribed");
    window.scrollTo({ top: 0 });
  }

  async function comeBack() {
    setBusy(true);
    setError(null);
    const r = await post({ action: "resubscribe", link: linkId });
    setBusy(false);
    if (!r.ok) return setError(String(r.data.error ?? "Something went wrong. Please try again."));
    if (r.data.state) setState(r.data.state as PreferencesState);
    setChoice("weekly");
    setScreen("prefs");
    window.scrollTo({ top: 0 });
  }

  const errorBox = error ? (
    <p
      role="alert"
      className="rounded-xl bg-[#fff0eb] px-4 py-3 text-[14px] leading-[1.5] text-[#9a3412]"
    >
      {error}
    </p>
  ) : null;

  const shell = (children: React.ReactNode) => (
    <div className="mx-auto flex min-h-screen max-w-[420px] flex-col bg-white font-sans text-[#161021]">
      <Header />
      <main id="main-content" className="flex flex-1 flex-col gap-5 px-5 pb-6 pt-7">
        {children}
      </main>
    </div>
  );

  if (screen === "prefs") {
    const card = (key: Choice, title: string, text: string, extra?: React.ReactNode) => {
      const on = choice === key;
      return (
        <label
          className="flex cursor-pointer items-start gap-3.5 rounded-[18px] p-4 focus-within:outline focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-[#795fc8]"
          style={{
            border: on ? "1.5px solid #795fc8" : "1px solid #e9e6ee",
            background: on ? "#f3ecff" : "#ffffff",
          }}
        >
          <input
            type="radio"
            name="choice"
            value={key}
            checked={on}
            onChange={() => setChoice(key)}
            className="mt-0.5 h-5 w-5 flex-none"
            style={{ accentColor: "#795fc8" }}
          />
          <span className="flex flex-col gap-1">
            <span className="text-[15px] font-bold">{title}</span>
            <span className="text-[13px] leading-[1.5] text-[#3f3a4d]">{text}</span>
            {extra}
          </span>
        </label>
      );
    };
    const chips = (
      <span className="flex flex-wrap gap-1.5 pt-1.5" role="group" aria-label="Your topics">
        {TOPICS.map((t) => {
          const on = topics.includes(t.key);
          return (
            <button
              key={t.key}
              type="button"
              aria-pressed={on}
              onClick={() => {
                setChoice("topics");
                toggleTopic(t.key);
              }}
              className="min-h-[32px] rounded-full px-3 py-1.5 text-[12px] font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#795fc8]"
              style={{
                border: on ? "1.5px solid #795fc8" : "1px solid #e9e6ee",
                background: "#ffffff",
                color: on ? "#4000b6" : "#3f3a4d",
              }}
            >
              {t.label}
            </button>
          );
        })}
      </span>
    );
    return shell(
      <>
        <div className="flex flex-col gap-2.5">
          <h1
            ref={titleRef}
            tabIndex={-1}
            className="font-serif text-[30px] font-semibold leading-[1.2] tracking-[-0.01em] outline-none"
          >
            Want less, not nothing?
          </h1>
          <p className="text-[15px] leading-[1.6] text-[#3f3a4d]">
            Most people who leave just want fewer or different emails. Pick what suits you.
          </p>
        </div>
        <fieldset className="flex flex-col gap-2.5 border-0 p-0">
          <legend className="sr-only">Your email choice</legend>
          {card(
            "weekly",
            "One email a week",
            "Only the best issue of the week, matched to your topics."
          )}
          {card(
            "pause",
            "Pause for 30 days",
            "No emails for a month, then we pick up where we left off."
          )}
          {card("topics", "Change my topics", "Keep only what you care about.", chips)}
        </fieldset>
        {errorBox}
        <div className="mt-auto flex flex-col items-center gap-3.5 pt-4">
          <PrimaryButton onClick={save} busy={busy}>
            Save my choice
          </PrimaryButton>
          <TextLink
            onClick={() => {
              setError(null);
              setScreen("reason");
              window.scrollTo({ top: 0 });
            }}
            busy={busy}
          >
            Unsubscribe from everything
          </TextLink>
        </div>
      </>
    );
  }

  if (screen === "reason") {
    return shell(
      <>
        <div className="flex flex-col gap-2.5">
          <h1
            ref={titleRef}
            tabIndex={-1}
            className="font-serif text-[30px] font-semibold leading-[1.2] tracking-[-0.01em] outline-none"
          >
            What made you leave?
          </h1>
          <p className="text-[15px] leading-[1.6] text-[#3f3a4d]">
            One tap helps us write better emails. It’s optional.
          </p>
        </div>
        <fieldset className="flex flex-col gap-2 border-0 p-0">
          <legend className="sr-only">Reason for unsubscribing</legend>
          {REASONS.map((r) => {
            const on = reason === r.key;
            return (
              <label
                key={r.key}
                className="flex min-h-[50px] cursor-pointer items-center gap-3 rounded-full px-4 focus-within:outline focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-[#795fc8]"
                style={{
                  border: on ? "1.5px solid #795fc8" : "1px solid #e9e6ee",
                  background: on ? "#f3ecff" : "#ffffff",
                }}
              >
                <input
                  type="radio"
                  name="reason"
                  value={r.key}
                  checked={on}
                  onChange={() => setReason(r.key)}
                  className="h-5 w-5 flex-none"
                  style={{ accentColor: "#795fc8" }}
                />
                <span className="text-[15px] font-semibold">{r.label}</span>
              </label>
            );
          })}
        </fieldset>
        <label className="flex flex-col gap-2">
          <span className="text-[13px] font-semibold text-[#3f3a4d]">
            Anything else? (optional)
          </span>
          <textarea
            value={note}
            onChange={(e) => setNote(e.target.value)}
            maxLength={1000}
            rows={3}
            placeholder="Tell us in your own words"
            className="rounded-xl border border-[#d6d2de] px-3 py-2.5 text-[16px] text-[#161021] placeholder:text-[#6b6678] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#795fc8]"
          />
        </label>
        {errorBox}
        <div className="mt-auto flex flex-col items-center gap-3.5 pt-4">
          <PrimaryButton onClick={() => leave(true)} busy={busy} dark>
            Unsubscribe
          </PrimaryButton>
          <TextLink onClick={() => leave(false)} busy={busy}>
            Skip and unsubscribe
          </TextLink>
        </div>
      </>
    );
  }

  if (screen === "unsubscribed") {
    return shell(
      <>
        <div className="flex flex-col gap-4 pt-2">
          <IconCircle kind="mail" />
          <h1
            ref={titleRef}
            tabIndex={-1}
            className="font-serif text-[30px] font-semibold leading-[1.2] tracking-[-0.01em] outline-none"
          >
            You’re unsubscribed
          </h1>
          <p className="text-[15px] leading-[1.6] text-[#3f3a4d]">
            You won’t get any more newsletters from us. Thank you for reading
            {reason ? ", and for telling us why" : ""}.
          </p>
        </div>
        <div className="flex flex-col gap-1.5 rounded-2xl bg-[#f5f6f8] p-[18px]">
          <span className="text-[15px] font-bold">Your results stay yours</span>
          <span className="text-[13px] leading-[1.6] text-[#3f3a4d]">
            Unsubscribing doesn’t touch your test results or reports.
          </span>
        </div>
        <div className="flex flex-col gap-1.5 rounded-2xl border border-[#e9e6ee] p-[18px]">
          <span className="text-[15px] font-bold">Prefer reading on your own terms?</span>
          <span className="text-[13px] leading-[1.6] text-[#3f3a4d]">
            Our long reads live on Substack, whenever you want them.
          </span>
          <a
            href="https://loveiq.substack.com"
            target="_blank"
            rel="noopener noreferrer"
            className="mt-1 text-[14px] font-bold text-[#6b5b95] underline underline-offset-2"
          >
            Visit loveiq.substack.com
          </a>
        </div>
        {errorBox}
        <div className="mt-auto flex justify-center pt-4">
          <TextLink onClick={comeBack} busy={busy}>
            Unsubscribed by mistake? Resubscribe
          </TextLink>
        </div>
      </>
    );
  }

  const copy = savedCopy(state ?? (initial as PreferencesState), choice);
  const topicLabels = (state?.topics ?? topics)
    .map((t) => TOPICS.find((x) => x.key === t)?.label)
    .filter(Boolean)
    .join(", ");
  const frequency = state?.pausedUntil
    ? `Paused until ${new Date(state.pausedUntil).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}`
    : "1 per week";
  const rows: Array<[string, string]> = [
    ["Frequency", frequency],
    ["Topics", topicLabels || "None"],
    ["Next email", state?.nextEmail ?? "When there’s something on your topics"],
  ];
  return shell(
    <>
      <div className="flex flex-col gap-4 pt-2">
        <IconCircle kind="check" />
        <h1
          ref={titleRef}
          tabIndex={-1}
          className="font-serif text-[30px] font-semibold leading-[1.2] tracking-[-0.01em] outline-none"
        >
          {copy.title}
        </h1>
        <p className="text-[15px] leading-[1.6] text-[#3f3a4d]">{copy.body}</p>
      </div>
      <dl className="m-0">
        {rows.map(([k, v]) => (
          <div
            key={k}
            className="flex items-center justify-between gap-4 border-b border-[#e9e6ee] py-3.5"
          >
            <dt className="text-[14px] text-[#3f3a4d]">{k}</dt>
            <dd className="m-0 text-right text-[14px] font-bold">{v}</dd>
          </div>
        ))}
      </dl>
      <div className="mt-auto flex flex-col items-center gap-3.5 pt-4">
        <PrimaryButton href="/">Back to LoveIQ</PrimaryButton>
        <TextLink
          onClick={() => {
            setScreen("prefs");
            window.scrollTo({ top: 0 });
          }}
        >
          Change again
        </TextLink>
      </div>
    </>
  );
};

export default EmailPreferences;
