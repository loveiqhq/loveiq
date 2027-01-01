/**
 * Story 16's list of studies and books: Sanjin's sources_for and p_sources (Engine · Final, gen.py, and
 * the story list in run.py), line by line. Each story the reader saw lists the Evidence rows behind
 * what it said, in the sheet's order; a study already listed under an earlier story is shortened to
 * "Author (year). See story N."; then the two groups every report shows. Links are left out.
 *
 * Another gender ("O", which Sanjin's seven people don't have) sees the sources written for women and
 * for men alike.
 */
import {
  resolveText,
  SRC_KEY,
  stylePool,
  type EngineProfile,
  type EvidenceRow,
  type LibidoReport,
  type ReportTexts,
} from "./report";

export interface SourceGroup {
  group: string;
  entries: string[];
}
export interface ReportSources {
  groups: SourceGroup[];
  /** Each study once, however many stories it backs (C15-SOURCES-COUNT's {n}). */
  count: number;
}

type Gender = EngineProfile["gender"];

/** Whether an Evidence row backs any of a story's keys (a block id, or a reason's code). */
function backs(
  row: EvidenceRow,
  keys: readonly string[],
  g: Gender,
  myths: ReadonlyMap<string, string>
) {
  const used = row.usedIn.replaceAll("·", ",");
  let hit = false;
  for (const k of keys) {
    // A myth's sources are the evidence ids on its TRUE block, each with its own (W) or (M).
    if (k.startsWith("C04-MYTH-")) {
      for (const tok of (myths.get(`${k}-TRUE`) ?? "").split("·")) {
        const m = /^\s*(E-[A-Z0-9-]+)\s*(\((W|M)\))?/.exec(tok);
        if (m && m[1] === row.id && !(m[3] && g !== "O" && m[3] !== g)) hit = true;
      }
      continue;
    }
    if (k.startsWith("C")) {
      const level = k.split("-").at(-1)!;
      for (const raw of used.split(/[,;]/)) {
        const tok = raw.trim();
        const pool = k.startsWith("C03-RES-") && tok.startsWith("C03-RES-");
        if (!tok.startsWith(k) && !(pool && new RegExp(`\\b${level}\\b`).test(tok))) continue;
        if (tok.includes("(men)") && g === "W") continue;
        if (tok.includes("(W)") && g === "M") continue;
        hit = true;
      }
      continue;
    }
    // A reason: the gender is read per token, so a (M) source no longer shows to women.
    let current: string | null = null;
    for (const tok of used.split(",")) {
      const m = /\bD\d+(?::high)?/.exec(tok);
      if (m) current = m[0];
      if (current !== k) continue;
      if (tok.includes("(W)") && g === "M") continue;
      if ((tok.includes("(M)") || tok.includes("(men)")) && g === "W") continue;
      hit = true;
    }
  }
  return hit;
}

/** p_sources' short form of a study listed before: the first author et al. from three names on. */
function shortSource(source: string, story: number): string {
  const m = /\((\d{4}[a-z]?)\)/.exec(source);
  const authors = m ? source.slice(0, m.index).trim().replace(/,+$/, "") : source;
  const names =
    authors.match(
      /[A-Z][\p{L}\p{N}_’'-]+(?: [A-Z][\p{L}\p{N}_’'-]+)*, (?:[A-Z]\.(?:[ -]?[A-Z]\.)*)/gu
    ) ?? [];
  const who = names.length > 2 ? `${names[0]} et al.` : authors;
  return `${who} (${m ? m[1] : "n.d."}). See story ${story}.`;
}

export function sourcesFor(
  P: EngineProfile,
  report: LibidoReport,
  screens: readonly { key: string; title: string }[],
  texts: ReportTexts
): ReportSources {
  const evidence = texts.evidence ?? [];
  if (!evidence.length) return { groups: [], count: 0 };
  const myths = texts.mythEvidence ?? new Map<string, string>();
  const T = (id: string, vars?: Record<string, string | number>) =>
    resolveText(P.gender, texts, id, vars);

  // run.py's story list: the keys that say what each story backs.
  const stories: { n: number; title: string; keys: string[] }[] = [];
  const add = (key: string, keys: string[]) => {
    const i = screens.findIndex((s) => s.key === key);
    if (i >= 0) stories.push({ n: i + 1, title: screens[i]!.title, keys });
  };
  add("how", ["C03-EXPL", ...stylePool(P).map((l) => `C03-RES-${l}`)]);
  if (report.ch4.myth[0]) add("where", [`C04-MYTH-${report.ch4.myth[0]}`]);
  add(
    "turn_ons",
    report.ch7.boxes.map((b) => `C07-RES-${SRC_KEY[b.src]}`)
  );
  add(
    "turn_offs",
    report.ch8.boxes.map((b) => `C08-RES-${SRC_KEY[b.src]}`)
  );
  report.reason_pages.forEach((p, i) =>
    add(`reason_${i + 1}`, [p.high ? `${p.code}:high` : p.code])
  );
  if (!report.ch12.skip) add("stop_worrying", ["C12-RO"]);

  const sections: { title: string; story: number | null; found: string[] }[] = [];
  for (const st of stories) {
    const found: string[] = [];
    for (const row of evidence)
      if (backs(row, st.keys, P.gender, myths) && !found.includes(row.source))
        found.push(row.source);
    if (found.length)
      sections.push({
        title: T("C16-STORY", { n: st.n, "story title": st.title }),
        story: st.n,
        found,
      });
  }
  for (const [key, used] of [
    ["C16-GROUP-MEASURE", "Sources · How we measured"],
    ["C16-GROUP-BACKGROUND", "Sources · Background research"],
  ] as const) {
    const found = evidence.filter((r) => r.usedIn.trim() === used).map((r) => r.source);
    if (found.length) sections.push({ title: T(key), story: null, found });
  }

  const first = new Map<string, number>();
  const groups = sections.map(({ title, story, found }) => ({
    group: title,
    entries: found.map((raw) => {
      const x = raw.replace(/\s*https?:\/\/\S+/g, "").trim();
      const seen = first.get(x);
      if (seen !== undefined) return shortSource(x, seen);
      if (story !== null) first.set(x, story);
      return x;
    }),
  }));
  return { groups, count: new Set(sections.flatMap((s) => s.found)).size };
}
