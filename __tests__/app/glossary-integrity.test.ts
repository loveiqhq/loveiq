import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  GLOSSARY_REVISED,
  getAllSlugs,
  glossaryTerms,
  resolveRelatedTerms,
} from "@/data/glossary-data";
import redirectsConfig from "@features/glossary/glossary-redirects.constants.js";

const { GLOSSARY_MERGED, GLOSSARY_REMOVED } = redirectsConfig;
// Old URLs the redirect and 404 tests request on purpose; they must stay dead.
const RETIRED = new Set([...Object.keys(GLOSSARY_MERGED), ...GLOSSARY_REMOVED]);
// Never a term: e2e/crawler-tags.spec.ts opens it to check an unknown term answers 404.
const UNKNOWN_ON_PURPOSE = new Set(["no-such-term"]);

// data/glossary-data.ts is edited by hand since the CSV generator was retired
// (3 Nov 2026). These checks stop a hand edit from breaking links: related-term
// chips resolve by name (resolveRelatedTerms), and a few pages and tests
// hard-code term URLs.

const SOURCE_DIRS = ["app", "features", "shared", "data", "e2e", "scripts", "__tests__"];
const SKIP_DIRS = new Set([
  "node_modules",
  ".next",
  "coverage",
  "test-results",
  "playwright-report",
]);
const SOURCE_FILE = /\.(ts|tsx|js|mjs|cjs)$/;
// A term URL inside a string literal ("/glossary/<slug>"), not a file path such
// as app/glossary/page.tsx or a regex like /glossary/i.
const TERM_URL = /["'`]\/glossary\/([a-z0-9][a-z0-9-]*)(?=["'`?#)])/g;

// YYYY-MM-DD that names a real day: 2026-02-30 and 2026-13-01 fail instead of throwing.
function isCalendarDay(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const time = Date.parse(`${value}T00:00:00Z`);
  return !Number.isNaN(time) && new Date(time).toISOString().slice(0, 10) === value;
}

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    if (SKIP_DIRS.has(entry.name)) return [];
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(full);
    return SOURCE_FILE.test(entry.name) ? [full] : [];
  });
}

describe("glossary data integrity", () => {
  const live = new Set(getAllSlugs());

  it("has unique ids and slugs", () => {
    expect(new Set(glossaryTerms.map((t) => t.id)).size).toBe(glossaryTerms.length);
    expect(live.size).toBe(glossaryTerms.length);
  });

  it("redirects every merged duplicate to a live term, never to another redirect", () => {
    for (const [from, to] of Object.entries(GLOSSARY_MERGED)) {
      expect(live.has(from), `${from} should have no page`).toBe(false);
      expect(live.has(to), `${to} should be live`).toBe(true);
    }
  });

  it("keeps removed terms removed, and never also redirects them", () => {
    expect(GLOSSARY_REMOVED.filter((slug) => live.has(slug))).toEqual([]);
    expect(GLOSSARY_REMOVED.filter((slug) => slug in GLOSSARY_MERGED)).toEqual([]);
  });

  it("has no placeholder definitions", () => {
    const placeholders = glossaryTerms.filter((t) => /^a glossary entry for\b/i.test(t.definition));
    expect(placeholders.map((t) => t.slug)).toEqual([]);
  });

  it("resolves every related-term name to a live term", () => {
    const unresolved = glossaryTerms.flatMap((t) =>
      resolveRelatedTerms(t.relatedTerms)
        .filter((related) => related.slug === null)
        .map((related) => `${t.slug} → ${related.name}`)
    );
    expect(unresolved).toEqual([]);
  });

  // Term names are Title Case with the small words in lowercase ("Trust and Safety Insecurity").
  // Related-term lists repeat the names, and the page shows them as link labels.
  it("writes the small words in term names in lowercase", () => {
    const smallWord = / (And|Or|Of|The|Vs|In|For|To|With|On|At)(?= )/;
    const names = glossaryTerms.flatMap((t) => [t.term, ...t.relatedTerms]);
    expect([...new Set(names.filter((name) => smallWord.test(name)))]).toEqual([]);
  });

  it("keeps at least two related terms per page, without repeats or self-links", () => {
    const problems = glossaryTerms.flatMap((t) => {
      const names = t.relatedTerms.map((n) => n.toLowerCase());
      const issues: string[] = [];
      if (names.length < 2) issues.push(`${t.slug}: ${names.length} related`);
      if (new Set(names).size !== names.length) issues.push(`${t.slug}: repeated related term`);
      if (names.includes(t.term.toLowerCase())) issues.push(`${t.slug}: lists itself`);
      return issues;
    });
    expect(problems).toEqual([]);
  });

  // In the GEO run of 17 Dec 2026 the pages ChatGPT linked name their questionnaire, its
  // authors and the studies. These nine explain the same ideas and named none of them.
  it("lists its sources on the pages about turn-ons, turn-offs and desire", () => {
    const pages = [
      "dual-control-model-of-sexual-response",
      "sexual-excitation-system-ses",
      "sexual-inhibition-system-sis",
      "arousal-accelerator",
      "arousal-brake",
      "responsive-desire",
      "spontaneous-desire",
      "desire-discrepancy",
      "libido",
    ];
    const bySlug = new Map(glossaryTerms.map((t) => [t.slug, t]));
    expect(pages.filter((slug) => !bySlug.get(slug)?.sources?.length)).toEqual([]);
  });

  it("names a study's year only when the reader can open that study", () => {
    const problems = glossaryTerms.flatMap((t) => {
      const sources = t.sources ?? [];
      const text = [t.definition, t.extendedNotes, ...t.examples, ...t.reality].join(" ");
      const years = text.match(/\b(19|20)\d{2}\b/g) ?? [];
      return [
        ...years.filter((year) => !sources.some((s) => String(s.year) === year)),
        ...sources.filter((s) => !s.url.startsWith("https://")).map((s) => s.title),
      ].map((what) => `${t.slug}: ${what}`);
    });
    expect(problems).toEqual([]);
  });

  // Reads every source file; a cold Windows disk needs well over the 15 s default.
  it("only hard-codes term URLs that exist", { timeout: 90_000 }, () => {
    const root = process.cwd();
    const dead = SOURCE_DIRS.flatMap((dir) => sourceFiles(path.join(root, dir))).flatMap((file) =>
      [...readFileSync(file, "utf8").matchAll(TERM_URL)]
        .map((match) => match[1]!)
        .filter((slug) => !live.has(slug) && !RETIRED.has(slug) && !UNKNOWN_ON_PURPOSE.has(slug))
        .map((slug) => `${path.relative(root, file)}: /glossary/${slug}`)
    );
    expect(dead).toEqual([]);
  });

  it("keeps the term page the e2e and visual specs open", () => {
    expect(live.has("abandonment-insecurity")).toBe(true);
  });

  // Until 3 Nov 2026, 33 later-added terms showed only copied filler: lines prefixed
  // "Example:" / "Another example:" and texts pasted onto up to 12 unrelated terms
  // ("Feeling close after repair"). A few genuine examples fit up to three related
  // terms (e.g. "Needing time alone after conflict"), so the cap is above that.
  it("shows no placeholder or mass-copied examples", () => {
    const prefixed = glossaryTerms.filter((t) =>
      t.examples.some((e) => /^(another\s+)?example:/i.test(e))
    );
    expect(prefixed.map((t) => t.slug)).toEqual([]);

    const usedBy = new Map<string, string[]>();
    for (const t of glossaryTerms) {
      for (const example of new Set(t.examples.map((e) => e.trim().toLowerCase()))) {
        usedBy.set(example, [...(usedBy.get(example) ?? []), t.slug]);
      }
    }
    const massCopied = [...usedBy].filter(([, slugs]) => slugs.length > 3);
    expect(massCopied).toEqual([]);
  });

  // The full data is ~690 KB. A client component importing it (statically or with
  // import()) ships it to every visitor; the index used to do exactly that, which is
  // also why its server HTML had no term links. Type-only imports are fine.
  it("keeps the full term data out of client components", { timeout: 90_000 }, () => {
    const root = process.cwd();
    const valueImport =
      /import\s+(?!type\b)[^;]*?from\s+["']@\/data\/glossary-data["']|import\(\s*["']@\/data\/glossary-data["']\s*\)/;
    const offenders = ["app", "features", "shared"]
      .flatMap((dir) => sourceFiles(path.join(root, dir)))
      .filter((file) => {
        const src = readFileSync(file, "utf8");
        return /^\s*["']use client["']/.test(src) && valueImport.test(src);
      })
      .map((file) => path.relative(root, file));
    expect(offenders).toEqual([]);
  });

  // A term's `updated` day is its page's lastmod in the sitemap, and a production deploy tells
  // IndexNow when it moves. A mistyped, earlier or future day would announce a change that
  // never happened.
  it("dates a term only with a real day after the glossary's revision, never the future", () => {
    const today = new Date().toISOString().slice(0, 10);
    const badDays = glossaryTerms
      .filter(
        ({ updated }) =>
          updated !== undefined &&
          (!isCalendarDay(updated) || updated <= GLOSSARY_REVISED || updated > today)
      )
      .map(({ slug, updated }) => `${slug}: ${updated}`);
    expect(badDays).toEqual([]);
  });
});

// "Common Misunderstandings" pairs each myth with a "Reality" line. The lines that came with the
// glossary sheet in February 2026 were made from templates: the definition pasted in (often cut
// off mid-sentence), the myth repeated back, or one filler sentence with only the term's name
// swapped ("…, and context still matters"). On 20 Dec 2026 that was 1,031 of the 1,076 lines.
// These checks keep every answer written for its own myth and its own page.
describe("glossary myths and realities", () => {
  const words = (text: string) =>
    text
      .toLowerCase()
      .replace(/’/g, "'")
      .match(/[a-z0-9']+/g) ?? [];
  const runs = (list: readonly string[], size: number) =>
    Array.from({ length: Math.max(0, list.length - size + 1) }, (_, at) =>
      list.slice(at, at + size).join(" ")
    );
  const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  // The term's name, and the name without its brackets ("Autonomic Nervous System (ANS)").
  const withoutName = (text: string, term: string) =>
    [term, term.replace(/\s*\(.*?\)\s*/g, " ").trim()]
      .sort((a, b) => b.length - a.length)
      .reduce((out, name) => out.replace(new RegExp(escape(name), "gi"), " TERM "), text);
  const pairs = glossaryTerms.flatMap(({ slug, term, definition, misinterpretations, reality }) =>
    reality.map((answer, at) => ({ slug, term, definition, myth: misinterpretations[at], answer }))
  );

  it("pairs every myth with exactly one reality", () => {
    const uneven = glossaryTerms
      .filter(({ misinterpretations, reality }) => misinterpretations.length !== reality.length)
      .map(({ slug }) => slug);
    expect(uneven).toEqual([]);
  });

  it("answers a myth in its own words, never with the definition pasted in", () => {
    const pasted = pairs
      .filter(({ definition, answer }) => {
        const fromDefinition = new Set(runs(words(definition), 7));
        return runs(words(answer), 7).some((run) => fromDefinition.has(run));
      })
      .map(({ slug, answer }) => `${slug}: ${answer}`);
    expect(pasted).toEqual([]);
  });

  it("never answers a myth by repeating it back", () => {
    const echoed = pairs
      .filter(({ myth, answer }) => {
        const fromMyth = new Set(runs(words(myth), 5));
        return runs(words(answer), 5).some((run) => fromMyth.has(run));
      })
      .map(({ slug, answer }) => `${slug}: ${answer}`);
    expect(echoed).toEqual([]);
  });

  it("writes each answer for its own page, not one sentence with the name swapped", () => {
    const pagesByRun = new Map<string, Set<string>>();
    for (const { slug, term, answer } of pairs) {
      for (const run of new Set(runs(words(withoutName(answer, term)), 6))) {
        pagesByRun.set(run, (pagesByRun.get(run) ?? new Set()).add(slug));
      }
    }
    const shared = pairs
      .filter(({ term, answer }) =>
        runs(words(withoutName(answer, term)), 6).some(
          (run) => (pagesByRun.get(run)?.size ?? 0) >= 3
        )
      )
      .map(({ slug, answer }) => `${slug}: ${answer}`);
    expect(shared).toEqual([]);
  });

  it("keeps the templates' stock phrases out", () => {
    // Each filled hundreds of lines in February 2026 with only the name or the myth changed.
    const stock = [
      "more accurately,",
      "doesn't follow from that",
      "is a misunderstanding",
      "it doesn't imply that",
      "context still matters",
      "with context and timing",
      "all-the-time rule",
      "won't look the same every time",
      "conditions like safety and stress",
      "when those are respected",
      "safety stays the priority",
      "is secondary to that",
      "claims don't hold up",
      "is in the picture",
      "clear boundaries still apply",
      "limits should be respected",
      "guarantee outcomes like that",
      "doesn't prove that result",
      "can influence experiences, but",
    ];
    const stale = pairs
      .filter(({ answer }) => {
        const text = answer.toLowerCase().replace(/’/g, "'");
        return stock.some((phrase) => text.includes(phrase));
      })
      .map(({ slug, answer }) => `${slug}: ${answer}`);
    expect(stale).toEqual([]);
  });

  // The page prints each myth after "Myth:" and each example on its own card, like list items,
  // so all of them read the same way.
  const listItems = glossaryTerms.flatMap(({ slug, misinterpretations, examples }) =>
    [...misinterpretations, ...examples].map((text) => ({ slug, text }))
  );

  it("starts every myth and example with a capital letter", () => {
    const lower = listItems.filter(({ text }) => /^[a-z]/.test(text));
    expect(lower.map(({ slug, text }) => `${slug}: ${text}`)).toEqual([]);
  });

  it("ends no myth or example with a full stop", () => {
    const stopped = listItems.filter(({ text }) => /\.["”’']?$/.test(text.trim()));
    expect(stopped.map(({ slug, text }) => `${slug}: ${text}`)).toEqual([]);
  });

  it("uses curly quotes and apostrophes in every myth, answer and example", () => {
    const straight = glossaryTerms.flatMap(({ slug, misinterpretations, reality, examples }) =>
      [...misinterpretations, ...reality, ...examples]
        .filter((text) => /["']/.test(text))
        .map((text) => `${slug}: ${text}`)
    );
    expect(straight).toEqual([]);
  });

  // The sheet pasted the same few myths onto unrelated pages ("It can’t change" on 12 of them).
  it("keeps each myth to two pages at most", () => {
    const pagesByMyth = new Map<string, string[]>();
    for (const { slug, misinterpretations } of glossaryTerms) {
      for (const myth of misinterpretations) {
        const key = myth.toLowerCase();
        pagesByMyth.set(key, [...(pagesByMyth.get(key) ?? []), slug]);
      }
    }
    const copied = [...pagesByMyth]
      .filter(([, slugs]) => slugs.length > 2)
      .map(([myth, slugs]) => `${myth}: ${slugs.join(", ")}`);
    expect(copied).toEqual([]);
  });

  it("ends every answer as a whole sentence", () => {
    const cutOff = pairs
      .filter(
        ({ answer }) =>
          !/[.!?]["”’)]?$/.test(answer.trim()) ||
          /\b(such as|for|and|or|the|of|to|with|in|a|an)[.!?]$/i.test(answer.trim())
      )
      .map(({ slug, answer }) => `${slug}: ${answer}`);
    expect(cutOff).toEqual([]);
  });
});

// The notes paragraph under each definition came with the same sheet. On 20 Dec 2026, 142 pages
// carried sentences meant for our report writers ("Reports should…"), product framing ("Within a
// relationship assessment platform, … is inferred from…") or one sentence repeated across dozens
// of pages ("The concept helps explain compatibility dynamics by…").
describe("glossary notes", () => {
  const words = (text: string) =>
    text
      .toLowerCase()
      .replace(/’/g, "'")
      .match(/[a-z0-9']+/g) ?? [];
  const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const withoutName = (text: string, term: string) =>
    [term, term.replace(/\s*\(.*?\)\s*/g, " ").trim()]
      .sort((a, b) => b.length - a.length)
      .reduce((out, name) => out.replace(new RegExp(escape(name), "gi"), " TERM "), text);

  it("keeps text written for our team off the page", () => {
    const forTheTeam =
      /(?<!self-)(?<!you )(?<!your )(?<!people )(?<!they )(?<!we )\b(reports?|reporting)\b|assessment platform|\bgeo\b|geo-|\bseo\b|\bllms?\b|copywriting|should be framed|compatibility dynamics/i;
    const leaks = glossaryTerms
      .filter(({ extendedNotes }) => forTheTeam.test(extendedNotes))
      .map(({ slug, extendedNotes }) => `${slug}: …${extendedNotes.match(forTheTeam)?.[0]}…`);
    expect(leaks).toEqual([]);
  });

  // The sheet's filler sentences, some broken ("It often improves when responsiveness, conflict
  // repair, and daily habits.") and some on pages they don't fit (a privacy term "changes how it
  // feels"). On 20 Dec 2026 they were on 46 pages.
  it("keeps the sheet's template sentences out of the notes", () => {
    const stock = [
      "changes how it feels",
      "it often improves when",
      "it tends to shift with",
      "relationship insights",
      "supports understanding relationship patterns",
      "tailor recommendations",
      "medically neutral language",
      "consent-relevant",
    ];
    const templated = glossaryTerms.flatMap(({ slug, extendedNotes }) => {
      const notes = extendedNotes.toLowerCase().replace(/’/g, "'");
      return stock.filter((phrase) => notes.includes(phrase)).map((phrase) => `${slug}: ${phrase}`);
    });
    expect(templated).toEqual([]);
  });

  it("writes each page's notes for that page, not one paragraph with the name swapped", () => {
    const runsOf = ({ term, extendedNotes }: (typeof glossaryTerms)[number]) => {
      const list = words(withoutName(extendedNotes, term));
      return new Set(
        list.slice(0, Math.max(0, list.length - 6)).map((_, at) => list.slice(at, at + 7).join(" "))
      );
    };
    const pagesByRun = new Map<string, Set<string>>();
    for (const term of glossaryTerms) {
      for (const run of runsOf(term))
        pagesByRun.set(run, (pagesByRun.get(run) ?? new Set()).add(term.slug));
    }
    const templated = glossaryTerms
      .filter((term) => [...runsOf(term)].some((run) => (pagesByRun.get(run)?.size ?? 0) >= 6))
      .map(({ slug }) => slug);
    expect(templated).toEqual([]);
  });
});

describe("glossary examples", () => {
  // On 20 Dec 2026, 61 pages had an example about our product ("A relationship report highlights…").
  it("shows moments from life, not our product", () => {
    const product = /relationship report|^(a|an) (report|assessment)\b|\ba user\b/i;
    const fromProduct = glossaryTerms.flatMap(({ slug, examples }) =>
      examples.filter((example) => product.test(example)).map((example) => `${slug}: ${example}`)
    );
    expect(fromProduct).toEqual([]);
  });
});

describe("glossary punctuation", () => {
  // House style: a full stop, comma, colon or brackets where a long dash would go.
  it("writes no long dashes anywhere on a term's page", () => {
    const dashed = glossaryTerms
      .filter((term) =>
        [
          term.definition,
          term.extendedNotes,
          ...term.misinterpretations,
          ...term.reality,
          ...term.examples,
        ].some((text) => /[—–]/.test(text))
      )
      .map(({ slug }) => slug);
    expect(dashed).toEqual([]);
  });

  // The page's own words, such as its closing line, appear on every term page. Comments don't.
  it("writes no long dashes in the term page's own words", () => {
    const source = readFileSync(
      path.join(process.cwd(), "features/glossary/ui/GlossaryTermPage.tsx"),
      "utf8"
    )
      .replace(/\{\/\*[\s\S]*?\*\/\}/g, "")
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/^\s*\/\/.*$/gm, "");
    expect(source.match(/^.*[—–].*$/gm) ?? []).toEqual([]);
  });
});
