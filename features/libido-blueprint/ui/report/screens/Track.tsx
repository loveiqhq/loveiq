import { useId, useState, type FC } from "react";

import { isoDay, remindAction } from "../actions";
import { NotSaved, useSavedSwitch } from "../savedSwitch";
import { s, type ScreenProps } from "../types";

/** The board's retake times for its three options (4 weeks, 3 months, 6 months), in weeks. */
const RETAKE_WEEKS = [4, 13, 26];
const WEEK_MS = 7 * 86_400_000;
const inWeeks = (n: number) => {
  const d = new Date();
  d.setDate(d.getDate() + 7 * n);
  return d;
};

const shortDate = (d: Date) =>
  d.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "long" });

const ICON = {
  width: 20,
  height: 20,
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "#795fc8",
  strokeWidth: 2,
  strokeLinecap: "round",
  strokeLinejoin: "round",
  "aria-hidden": true,
} as const;

const TILE =
  "flex h-9 w-9 flex-none items-center justify-center rounded-[13px] bg-[#f3ecff] text-[#795fc8]";

const CARD =
  "rounded-[20px] border border-[#e9e6ee] bg-white shadow-[0_2px_5px_rgba(20,15,33,0.05)]";

/**
 * Story 15 (board Report-Mia-15): take the test again (4 weeks, 3 months or 6 months), a reminder
 * for that day, when to get help, and the ways to the sources and back to the report's start. The
 * library's "Retake on {date}" line (C15-CHECKIN-WHEN) is on none of the boards.
 *
 * The reminder is stored with its day (ui/report/actions.ts): `onRemind` gets the date when it is
 * set and null when it is taken off, and answers false when that couldn't be stored.
 */
const Track: FC<ScreenProps & { onRemind?: (date: Date | null) => void | Promise<boolean> }> = ({
  payload,
  go,
  onRequest,
  onRemind = remindAction,
}) => {
  const t = (id: string) => s(payload, id);
  const uid = useId();
  const held = payload.requests.find((r) => r.kind === "retake_reminder");
  const [k, setK] = useState(() => {
    if (!held?.remind_on) return 0;
    const weeks = Math.round((Date.parse(held.remind_on) - Date.parse(held.updated_at)) / WEEK_MS);
    return Math.max(0, RETAKE_WEEKS.indexOf(weeks));
  });
  const next = inWeeks(RETAKE_WEEKS[k] ?? 4);
  const { on, failed, set } = useSavedSwitch(Boolean(held), async (turnOn) => {
    const saved = (await onRemind(turnOn ? next : null)) !== false;
    if (saved) onRequest?.("retake_reminder", turnOn, turnOn ? isoDay(next) : undefined);
    return saved;
  });
  // A reminder set on an earlier visit keeps its own day.
  const date = shortDate(on && held?.remind_on ? new Date(`${held.remind_on}T12:00:00`) : next);
  // "Remind me · Reminder set for {date} ✓": the button before and after it is pressed.
  const [remind = "", reminded = remind] = t("C15-REMIND").split(" · ");

  const pick = async (i: number) => {
    setK(i);
    // Couldn't be taken off: the reminder still stands, and so does its day.
    if (on && !(await set(false))) setK(k);
  };

  return (
    <div className="flex flex-col gap-[22px]">
      <h1 className="font-serif text-[24px] font-semibold leading-[1.18] tracking-[-0.3px] text-[#161021] [text-wrap:balance]">
        {t("C15-HEAD")}
      </h1>
      <p className="text-[15px] leading-[23px] text-[#3f3a4d] [text-wrap:pretty]">
        {t("C15-INTRO")}
      </p>

      <section aria-labelledby={`${uid}-checkin`} className={`flex flex-col gap-3 p-4 ${CARD}`}>
        <div className="flex items-center gap-3">
          <span aria-hidden className={TILE}>
            <svg {...ICON}>
              <rect x="3" y="5" width="18" height="16" rx="2.5" />
              <path d="M3 10h18M8 3v4M16 3v4" />
              <path d="M9 15.5l2 2 4-4" />
            </svg>
          </span>
          <h2
            id={`${uid}-checkin`}
            className="font-serif text-[18px] font-bold leading-[21.6px] tracking-[-0.01em] text-[#161021] [text-wrap:balance]"
          >
            {t("C15-CHECKIN-HEAD")}
          </h2>
        </div>
        <p className="text-[14px] leading-[1.55] text-[#3f3a4d]">{t("C15-CHECKIN-TEXT")}</p>
        <div
          role="radiogroup"
          aria-labelledby={`${uid}-checkin`}
          className="flex flex-wrap gap-[3px] rounded-[25px] bg-[#f3f1f6] p-[3px]"
        >
          {t("C15-CHECKIN-OPTIONS")
            .split(" · ")
            .map((option, i) => (
              <label key={option} className="flex flex-1 basis-[4.5rem]">
                <input
                  type="radio"
                  name={`${uid}-retake`}
                  checked={i === k}
                  onChange={() => void pick(i)}
                  className="peer sr-only"
                />
                <span className="flex flex-1 cursor-pointer items-center justify-center rounded-full px-1 py-2 text-center text-[13px] font-bold text-[#6b6678] peer-checked:bg-white peer-checked:text-[#795fc8] peer-focus-visible:ring-2 peer-focus-visible:ring-[#795fc8] motion-safe:transition-colors">
                  {option}
                </span>
              </label>
            ))}
        </div>
        <button
          type="button"
          aria-pressed={on}
          onClick={() => void set(!on)}
          className={`rounded-full border-[1.5px] bg-white px-5 py-[13px] text-[14.5px] font-extrabold focus-visible-ring motion-safe:transition-colors ${
            on ? "border-[#bf66d9] text-[#795fc8]" : "border-[#d9d3e3] text-[#3a2a55]"
          }`}
        >
          {(on ? reminded : remind).replace("{date}", date)}
        </button>
        {failed && <NotSaved />}
      </section>

      <section
        aria-labelledby={`${uid}-help`}
        className="mt-[22px] flex flex-col gap-1 rounded-[14px] bg-[#f7f6f9] px-3.5 py-3"
      >
        <h2
          id={`${uid}-help`}
          className="font-sans text-[10.5px] font-bold uppercase leading-[14px] tracking-[0.8px] text-[#5f6675]"
        >
          {t("C15-HELP-HEAD")}
        </h2>
        <p className="text-[13.5px] leading-5 text-[#3f3a4d]">{t("C15-HELP-TEXT")}</p>
      </section>

      <button
        type="button"
        onClick={() => go("sources")}
        className={`flex flex-wrap items-center gap-3 px-4 py-3.5 text-left focus-visible-ring ${CARD}`}
      >
        <span aria-hidden className={TILE}>
          <svg {...ICON}>
            <path d="M9 3h6" />
            <path d="M10 3v6.2L4.6 18.4A1.7 1.7 0 0 0 6.1 21h11.8a1.7 1.7 0 0 0 1.5-2.6L14 9.2V3" />
            <path d="M7.2 15h9.6" />
            <circle cx="10.5" cy="18" r="0.6" />
            <circle cx="13.8" cy="17.2" r="0.6" />
          </svg>
        </span>
        <span className="flex min-w-0 flex-1 basis-[7rem] flex-col gap-0.5">
          <span className="text-[15px] font-bold text-[#161021]">{t("C15-SOURCES-HEAD")}</span>
          {payload.sourceCount > 0 && (
            <span className="text-[12.5px] text-[#6b6678]">
              {t("C15-SOURCES-COUNT").replace("{n}", String(payload.sourceCount))}
            </span>
          )}
        </span>{" "}
        <span className="ml-auto inline-flex flex-none items-center gap-1 rounded-full bg-[#f3f1f6] px-2.5 py-1.5 text-[12.5px] font-bold text-[#3f3a4d]">
          {t("C15-SOURCES-BTN")}
          <svg {...ICON} width={14} height={14} stroke="#3f3a4d" strokeWidth={2.2}>
            <path d="M9 18l6-6-6-6" />
          </svg>
        </span>
      </button>

      <button
        type="button"
        onClick={() => go("cover")}
        className="min-h-12 rounded-full border-[1.5px] border-[#d9d3e3] bg-white px-5 text-[15px] font-extrabold text-[#3a2a55] focus-visible-ring"
      >
        Back to your report
      </button>
    </div>
  );
};

export default Track;
