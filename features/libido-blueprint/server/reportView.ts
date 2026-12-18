/**
 * What a report page sends to the browser for one private link: the engine's report with every text
 * filled in, the screen order, and the fixed design texts of the chapters this reader may open.
 *
 * Before payment only the free part goes out: the cover, the profile, chapters 3 to 5 and the paywall
 * (chapter 6). Chapters 7 to 16 stay on the server, texts included, so nothing locked can be read
 * from the page source (as the main report's tourFirstReport does).
 */
import {
  buildReport,
  engineProfile,
  resolveText,
  type EngineProfile,
  type LibidoReport,
  type ReportTexts,
} from "../logic/report";
import type { StoredResponse } from "./store";

export type ScreenKey =
  | "cover"
  | "profile"
  | "how"
  | "where"
  | "teaser"
  | "unlock"
  | "turn_ons"
  | "turn_offs"
  | `reason_${number}`
  | "stop_worrying"
  | "in_the_way"
  | "next_step"
  | "track"
  | "sources";

export interface ReportScreen {
  key: ScreenKey;
  /** The chapter's name, for the "Next chapter" bar and the story list. */
  title: string;
  /** Behind the paywall: drawn as a locked page until the report is unlocked. */
  locked: boolean;
}

type Locked = "ch7" | "ch8" | "ch12";
export interface LibidoReportPayload {
  unlocked: boolean;
  gender: EngineProfile["gender"];
  hasPartner: boolean;
  screens: ReportScreen[];
  /** The engine's report; before payment, chapters 7 to 16 are left out (empty or null). */
  report: Omit<LibidoReport, Locked> & { [K in Locked]: LibidoReport[K] | null };
  /** Fixed design texts by Text Library id, for the chapters this reader may open. */
  statics: Record<string, string>;
}

/** Chapters whose fixed texts are free (01 cover, 02 profile, 06 paywall), then the paid ones. */
const FREE_STATICS = ["C01-", "C02-", "C06-"];
const PAID_STATICS = ["C14-", "C15-", "C16-"];

export function libidoReportPayload(
  stored: Pick<StoredResponse, "answers" | "result" | "unlocked_at">,
  texts: ReportTexts
): LibidoReportPayload {
  return payloadFor(
    engineProfile(stored.answers, stored.result),
    stored.unlocked_at !== null,
    texts
  );
}

/** The payload for an engine profile: the same for a stored survey and for a test person. */
export function payloadFor(
  profile: EngineProfile,
  unlocked: boolean,
  texts: ReportTexts
): LibidoReportPayload {
  const report = buildReport(profile, texts);
  const T = (id: string) => resolveText(profile.gender, texts, id);
  const title = (id: string, fallback: string) => (texts.blocks.has(id) ? T(id) : fallback);

  const all: ReportScreen[] = [
    { key: "cover", title: "Cover", locked: false },
    { key: "profile", title: title("C02-TITLE", "Your profile"), locked: false },
    { key: "how", title: "How your libido works", locked: false },
    { key: "where", title: "Where your desire goes", locked: false },
    {
      key: "teaser",
      title:
        report.shown[0] === "D0" ? "What keeps your desire going" : "What’s getting in the way",
      locked: false,
    },
    { key: "unlock", title: title("C06-CHAPTER", "Your full report"), locked: false },
    { key: "turn_ons", title: "What turns you on", locked: true },
    { key: "turn_offs", title: "What turns you off", locked: true },
    ...report.reason_pages.map((p, i): ReportScreen => ({
      key: `reason_${i + 1}`,
      title: p.name,
      locked: true,
    })),
  ];
  if (!report.ch12.skip)
    all.push({ key: "stop_worrying", title: "What you can stop worrying about", locked: true });
  if (report.ch13) all.push({ key: "in_the_way", title: "What’s in the way", locked: true });
  all.push(
    { key: "next_step", title: "Your next step", locked: true },
    { key: "track", title: "Track your change", locked: true },
    { key: "sources", title: "Sources", locked: true }
  );
  const screens = all.map((s) => ({ ...s, locked: s.locked && !unlocked }));

  const prefixes = unlocked ? [...FREE_STATICS, ...PAID_STATICS] : FREE_STATICS;
  const statics = Object.fromEntries(
    [...texts.blocks.keys()]
      .filter((id) => prefixes.some((p) => id.startsWith(p)))
      .map((id) => [id, T(id)])
  );

  return {
    unlocked,
    gender: profile.gender,
    hasPartner: profile.partner,
    screens,
    // The teaser names the reasons in its own lines and the paywall counts the pages behind it, so
    // `shown` stays; the pages' own texts do not go out.
    report: unlocked
      ? report
      : { ...report, ch7: null, ch8: null, reason_pages: [], ch12: null, ch13: null, guides: [] },
    statics,
  };
}
