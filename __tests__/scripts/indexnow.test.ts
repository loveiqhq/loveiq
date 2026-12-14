import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const SCRIPT = path.join(process.cwd(), "scripts/indexnow.mjs");

// Importing the script must do nothing: only a direct run fetches or sends. The import runs with
// arguments that make a run fetch the live sitemap at once, through a fetch that never answers:
// a script that ran on import would call it, stay off the network and never reach its exit. The
// calls are counted right after the import, because the mock's record is cleared before each test.
const neverAnswers = vi.fn(() => new Promise<Response>(() => undefined));
const loadScript = () => import("../../scripts/indexnow.mjs");
let indexNow: Awaited<ReturnType<typeof loadScript>>;
let fetchesOnImport: number;

let fixtures: string;
const fixture = (name: string) => path.join(fixtures, name);

beforeAll(async () => {
  fixtures = mkdtempSync(path.join(tmpdir(), "indexnow-"));
  writeFileSync(
    fixture("before.xml"),
    urlset([ABOUT, "2026-12-06T23:48:33.841Z"], [GLOSSARY, "2026-12-04"])
  );
  writeFileSync(fixture("after.xml"), urlset([ABOUT, "2026-07-05"], [TERM, "2026-11-03"]));
  writeFileSync(fixture("empty.xml"), "");

  vi.stubGlobal("fetch", neverAnswers);
  const argv = process.argv;
  process.argv = [process.execPath, "vitest", "--before", fixture("before.xml")];
  try {
    indexNow = await loadScript();
  } finally {
    process.argv = argv;
  }
  fetchesOnImport = neverAnswers.mock.calls.length;
});

afterAll(() => {
  vi.unstubAllGlobals();
  rmSync(fixtures, { recursive: true, force: true });
});

// A sitemap as Next prints it, with an optional lastmod per URL.
const urlset = (...urls: Array<[loc: string, lastmod?: string]>) =>
  [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ...urls.map(([loc, lastmod]) =>
      [
        "<url>",
        `<loc>${loc}</loc>`,
        ...(lastmod ? [`<lastmod>${lastmod}</lastmod>`] : []),
        "<changefreq>monthly</changefreq>",
        "<priority>0.8</priority>",
        "</url>",
      ].join("\n")
    ),
    "</urlset>",
  ].join("\n");

const ABOUT = "https://www.loveiq.org/about";
const GLOSSARY = "https://www.loveiq.org/glossary";
const TERM = "https://www.loveiq.org/glossary/aftercare";
const NOTHING = { added: [], removed: [], redated: [] };

describe("scripts/indexnow.mjs", () => {
  it("does nothing when imported", () => {
    expect(fetchesOnImport).toBe(0);
  });

  it("reads each URL with its lastmod", () => {
    expect(indexNow.sitemapEntries(urlset([ABOUT, "2026-07-05"], [GLOSSARY]))).toEqual(
      new Map([
        [ABOUT, "2026-07-05"],
        [GLOSSARY, null],
      ])
    );
  });

  it("finds nothing when the release changed nothing", () => {
    const sitemap = urlset([ABOUT, "2026-07-05"], [GLOSSARY], [TERM, "2026-11-03"]);
    expect(indexNow.compareSitemaps(sitemap, sitemap)).toEqual(NOTHING);
  });

  it("sends a page whose date moved", () => {
    expect(
      indexNow.compareSitemaps(
        urlset([ABOUT, "2026-12-06T23:48:33.841Z"], [TERM, "2026-11-03"]),
        urlset([ABOUT, "2026-07-05"], [TERM, "2026-11-03"])
      )
    ).toEqual({ ...NOTHING, redated: [ABOUT] });
  });

  it("sends pages the release added or removed", () => {
    expect(
      indexNow.compareSitemaps(
        urlset([ABOUT, "2026-07-05"], [GLOSSARY, "2026-12-04"]),
        urlset([ABOUT, "2026-07-05"], [TERM, "2026-12-05"])
      )
    ).toEqual({ added: [TERM], removed: [GLOSSARY], redated: [] });
  });

  it("does not count the same day written another way", () => {
    expect(
      indexNow.compareSitemaps(
        urlset([TERM, "2026-11-03T00:00:00.000Z"]),
        urlset([TERM, "2026-11-03"])
      )
    ).toEqual(NOTHING);
  });

  it("has nothing to compare against when the old sitemap is empty or an error page", () => {
    const after = urlset([ABOUT, "2026-07-05"]);
    expect(indexNow.compareSitemaps("", after)).toBeNull();
    expect(indexNow.compareSitemaps("<html><body>502 Bad Gateway</body></html>", after)).toBeNull();
  });

  it("refuses a new sitemap that lists no URLs", () => {
    expect(() => indexNow.compareSitemaps(urlset([ABOUT, "2026-07-05"]), "")).toThrow(
      "The sitemap after the release lists no URLs."
    );
  });

  // .github/workflows/deploy.yml checks out only this script and the key file to run it.
  it("needs nothing from the repo but itself", () => {
    const source = readFileSync(path.join(process.cwd(), "scripts/indexnow.mjs"), "utf8");
    const specifiers = [...source.matchAll(/\bfrom\s+["']([^"']+)["']/g)].map((m) => m[1]);
    expect(specifiers.filter((specifier) => !specifier?.startsWith("node:"))).toEqual([]);
    expect(source).not.toMatch(/\brequire\(/);
  });
});

// The command deploy.yml runs, on the fixture files. Every run gets --after, so it stays off the
// network, and no --send, so it never sends.
const run = (args: string[], env: Record<string, string> = {}) => {
  const result = spawnSync(process.execPath, [SCRIPT, ...args], {
    encoding: "utf8",
    env: { ...process.env, GITHUB_ACTIONS: "", ...env },
    timeout: 30_000,
  });
  return { status: result.status, output: result.stdout + result.stderr };
};

describe("node scripts/indexnow.mjs, as deploy.yml runs it", () => {
  it("prints what the release changed, and sends nothing without --send", () => {
    const { status, output } = run([
      "--before",
      fixture("before.xml"),
      "--after",
      fixture("after.xml"),
    ]);
    expect(status).toBe(0);
    expect(output).toContain("1 added, 1 removed, 1 re-dated");
    expect(output).toContain(`added  ${TERM}`);
    expect(output).toContain(`removed  ${GLOSSARY}`);
    expect(output).toContain(`redated  ${ABOUT}`);
    expect(output).toContain("Dry run. Add --send to submit.");
  });

  it("says so when the release changed nothing", () => {
    const { status, output } = run([
      "--before",
      fixture("after.xml"),
      "--after",
      fixture("after.xml"),
    ]);
    expect(status).toBe(0);
    expect(output).toContain("Nothing changed. Nothing sent.");
  });

  it("warns, and still exits cleanly, when there is no sitemap from before the release", () => {
    const { status, output } = run(
      ["--before", fixture("empty.xml"), "--after", fixture("after.xml")],
      { GITHUB_ACTIONS: "true" }
    );
    expect(status).toBe(0);
    expect(output).toContain("::warning::Nothing to compare against");
  });

  it("fails when the new sitemap lists no URLs", () => {
    const { status, output } = run([
      "--before",
      fixture("before.xml"),
      "--after",
      fixture("empty.xml"),
    ]);
    expect(status).toBe(1);
    expect(output).toContain("The sitemap after the release lists no URLs.");
  });

  it("fails on a mistyped option instead of running", () => {
    const { status, output } = run([
      "--before",
      fixture("before.xml"),
      "--after",
      fixture("after.xml"),
      "--sned",
    ]);
    expect(status).toBe(1);
    expect(output).toContain("--sned");
  });
});
