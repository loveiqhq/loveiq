/**
 * What a report page sends to the browser for one private link: the engine's report with every text
 * filled in, the screen order, and the fixed design texts of the chapters this reader may open.
 *
 * Before payment only the free part goes out: the cover, the profile, chapters 3 to 5 and the paywall
 * (chapter 6). Chapters 7 to 16 stay on the server, texts included, so nothing locked can be read
 * from the page source (as the main report's tourFirstReport does).
 *
 * Each reason page carries its paragraph "How it shows up for you" as `ai`: the stored one
 * (server/aiParagraphs.ts) or, until it is written, our stand-in sentences, with D10's and D11's
 * fixed closing line after it.
 */
import { aiFacts } from "../logic/aiFacts";
import { sourcesFor, type SourceGroup } from "../logic/sources";
import {
  buildReport,
  engineProfile,
  resolveText,
  type EngineProfile,
  type LibidoReport,
  type ReportTexts,
} from "../logic/report";
import type { HeldRequest, StoredAi, StoredResponse } from "./store";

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
  /** The story's name, for the "Next chapter" bar and the story list. */
  title: string;
  /** Its chapter's, for the top bar, where the boards name the two apart. */
  chapter?: string;
  /** Behind the paywall: drawn as a locked page until the report is unlocked. */
  locked: boolean;
}

type Locked = "ch7" | "ch8" | "ch12";
/** A reason page, with its paragraph "How it shows up for you" once the report is unlocked. */
export type ReasonPage = LibidoReport["reason_pages"][number] & { ai?: string };
export interface LibidoReportPayload {
  unlocked: boolean;
  gender: EngineProfile["gender"];
  hasPartner: boolean;
  screens: ReportScreen[];
  /** The engine's report; before payment, chapters 7 to 16 are left out (empty or null). */
  report: Omit<LibidoReport, Locked | "reason_pages"> & {
    [K in Locked]: LibidoReport[K] | null;
  } & { reason_pages: ReasonPage[] };
  /** Fixed design texts by Text Library id, for the chapters this reader may open. */
  statics: Record<string, string>;
  /** Story 16's studies and books, story by story; empty before payment. */
  sources: SourceGroup[];
  /** How many studies and books that is, each once (C15-SOURCES-COUNT's {n}); 0 before payment. */
  sourceCount: number;
  /** The "notify me"s and the reminder this reader has on; none before payment. */
  requests: HeldRequest[];
}

/** Chapters whose fixed texts are free (01 cover, 02 profile, 06 paywall), then the paid ones. */
const FREE_STATICS = ["C01-", "C02-", "C03-RES-HEAD", "C06-", "C04-MYTH-LABEL", "NAV-"];
/** After payment: chapters 14 to 16, and the fixed labels of the paid pages (exact ids, not chapters). */
const PAID_STATICS = [
  "C14-",
  "C15-",
  "C16-",
  "C07-KIND-LABEL",
  "C09-COUNT",
  "C09-METER-",
  "C09-PTR-",
  "C09-D7-DIAG",
  ...["D2", "D4", "D6", "D8", "D17", "D18"].map((d) => `C09-${d}-PTITLE`),
  "C13-TEASER",
];

/** Stories 7 and 8 share a chapter. */
const TURNS = "Turn-ons and turn-offs";

export function libidoReportPayload(
  stored: Pick<StoredResponse, "answers" | "result" | "unlocked_at"> &
    Partial<Pick<StoredResponse, "ai" | "libido_blueprint_request">>,
  texts: ReportTexts
): LibidoReportPayload {
  const unlocked = stored.unlocked_at !== null;
  const today = new Date().toISOString().slice(0, 10);
  return {
    ...payloadFor(engineProfile(stored.answers, stored.result), unlocked, texts, stored.ai ?? null),
    // A reminder whose day has passed is done.
    requests: unlocked
      ? (stored.libido_blueprint_request ?? []).filter((r) => !r.remind_on || r.remind_on > today)
      : [],
  };
}

/** The payload for an engine profile: the same for a stored survey and for a test person. */
export function payloadFor(
  profile: EngineProfile,
  unlocked: boolean,
  texts: ReportTexts,
  ai: StoredAi | null = null
): LibidoReportPayload {
  const report = buildReport(profile, texts);
  const T = (id: string) => resolveText(profile.gender, texts, id);
  const title = (id: string, fallback: string) => (texts.blocks.has(id) ? T(id) : fallback);

  const all: ReportScreen[] = [
    { key: "cover", title: "Cover", chapter: "Your results", locked: false },
    { key: "profile", title: "Your profile", locked: false },
    { key: "how", title: "How your libido works", locked: false },
    { key: "where", title: "Where your desire goes", locked: false },
    {
      key: "teaser",
      title:
        report.shown[0] === "D0" ? "What keeps your desire going" : "What’s getting in the way",
      locked: false,
    },
    { key: "unlock", title: title("C06-CHAPTER", "Your full report"), locked: false },
    { key: "turn_ons", title: "What turns you on", chapter: TURNS, locked: true },
    { key: "turn_offs", title: "What turns you off", chapter: TURNS, locked: true },
    ...report.reason_pages.map((p, i): ReportScreen => ({
      key: `reason_${i + 1}`,
      title: p.name,
      chapter: "What’s behind it",
      locked: true,
    })),
  ];
  if (!report.ch12.skip)
    all.push({
      key: "stop_worrying",
      title: "What you can stop worrying about",
      chapter: "What it doesn’t point to",
      locked: true,
    });
  if (report.ch13) all.push({ key: "in_the_way", title: "What’s in the way", locked: true });
  all.push(
    { key: "next_step", title: "Your next step", locked: true },
    { key: "track", title: "Track your change", locked: true },
    { key: "sources", title: "Sources", locked: true }
  );
  const screens = all.map((s) => ({ ...s, locked: s.locked && !unlocked }));
  const sources = unlocked ? sourcesFor(profile, report, all, texts) : { groups: [], count: 0 };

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
      ? { ...report, reason_pages: withParagraphs(profile, report, texts, ai) }
      : { ...report, ch7: null, ch8: null, reason_pages: [], ch12: null, ch13: null, guides: [] },
    statics,
    sources: sources.groups,
    sourceCount: sources.count,
    requests: [],
  };
}

/** Each reason page with its paragraph: the stored one, else the stand-in, then the closing line. */
function withParagraphs(
  profile: EngineProfile,
  report: LibidoReport,
  texts: ReportTexts,
  ai: StoredAi | null
): ReasonPage[] {
  const facts = aiFacts(profile, report, texts);
  return report.reason_pages.map((page, i) => {
    const f = facts[i];
    const text = ai?.[page.code]?.text || f?.standIn;
    if (!text) return page;
    return { ...page, ai: f?.closing ? `${text} ${f.closing}` : text };
  });
}
