#!/usr/bin/env node
/**
 * Tell the IndexNow search engines (Bing, Yandex, Seznam, Naver, Yep, Amazon, the Internet
 * Archive; not Google) which URLs a release changed, so they recrawl them soon rather than
 * whenever. Google reads the same news from the sitemap's lastmod dates.
 *
 * It compares the sitemap from before a release with the one after it and sends the URLs that
 * were added, removed or re-dated. IndexNow wants only changed URLs; resubmitting unchanged pages
 * just spends crawl budget. Dates are compared as moments, so 2026-11-03 and
 * 2026-11-03T00:00:00.000Z are the same day.
 *
 *   node scripts/indexnow.mjs --before old.xml                  # dry run against the live sitemap
 *   node scripts/indexnow.mjs --before old.xml --after new.xml  # dry run between two files
 *   node scripts/indexnow.mjs --before old.xml --send           # checks the live key, then submits
 *
 * .github/workflows/deploy.yml saves the live sitemap when a production run starts and runs this
 * with --send after the deploy. Never send by hand: only that run holds the sitemap from just
 * before the release. If its IndexNow job failed, re-run that job while its saved sitemap lasts
 * (one day).
 *
 * The key is the name and the content of public/<key>.txt (protocol: 8–128 characters,
 * a–z, 0–9 and dashes); the engines fetch that file to confirm we own the host.
 */
import { readdirSync, readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

const HOST = "www.loveiq.org";
const ORIGIN = `https://${HOST}`;
const ENDPOINT = "https://api.indexnow.org/indexnow";
// "Bot" in the name keeps our own requests out of the site's visit counts.
const USER_AGENT = `LoveIQIndexNowBot/1.0 (+${ORIGIN})`;
const TIMEOUT_MS = 30_000;

/**
 * Each URL in a sitemap, with its lastmod or null when it has none.
 * @param {string} xml
 * @returns {Map<string, string | null>}
 */
export function sitemapEntries(xml) {
  const entries = new Map();
  for (const [, url] of xml.matchAll(/<url>([\s\S]*?)<\/url>/g)) {
    const loc = /<loc>\s*([^<]*?)\s*<\/loc>/.exec(url)?.[1];
    if (loc) entries.set(loc, /<lastmod>\s*([^<]*?)\s*<\/lastmod>/.exec(url)?.[1] ?? null);
  }
  return entries;
}

// The same moment, however it is written. A URL with no lastmod on either side hasn't moved.
const sameDate = (a, b) => a === b || (a !== null && b !== null && Date.parse(a) === Date.parse(b));

/**
 * The URLs a release added, removed or re-dated, each list sorted. Null when the sitemap from
 * before the release lists no URLs: an empty file or an error page leaves nothing to compare.
 * @param {string} beforeXml
 * @param {string} afterXml
 * @returns {{ added: string[]; removed: string[]; redated: string[] } | null}
 */
export function compareSitemaps(beforeXml, afterXml) {
  const before = sitemapEntries(beforeXml);
  const after = sitemapEntries(afterXml);
  if (after.size === 0) throw new Error("The sitemap after the release lists no URLs.");
  if (before.size === 0) return null;
  return {
    added: [...after.keys()].filter((url) => !before.has(url)).sort(),
    removed: [...before.keys()].filter((url) => !after.has(url)).sort(),
    redated: [...after]
      .filter(([url, lastmod]) => before.has(url) && !sameDate(before.get(url), lastmod))
      .map(([url]) => url)
      .sort(),
  };
}

// GET a file from our own site. Anything but 200 is an error.
async function fetchOwn(url) {
  const res = await fetch(url, {
    headers: { "user-agent": USER_AGENT },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (res.status !== 200) throw new Error(`${url} answered ${res.status}.`);
  return res.text();
}

// The key is read only for a send, so a dry run or an import needs nothing but this file.
function indexNowKey() {
  const keyFiles = readdirSync(new URL("../public/", import.meta.url)).filter((file) =>
    /^[0-9a-f]{32}\.txt$/.test(file)
  );
  if (keyFiles.length !== 1) {
    throw new Error(`Expected one IndexNow key file in public/, found ${keyFiles.length}.`);
  }
  return keyFiles[0].replace(/\.txt$/, "");
}

async function submit(urlList) {
  const key = indexNowKey();
  const keyLocation = `${ORIGIN}/${key}.txt`;
  // The engines reject the batch if they can't read the key from our own host.
  if ((await fetchOwn(keyLocation)).trim() !== key) {
    throw new Error(`${keyLocation} doesn't serve the key: deploy public/${key}.txt first.`);
  }

  const res = await fetch(ENDPOINT, {
    method: "POST",
    headers: { "content-type": "application/json; charset=utf-8" },
    body: JSON.stringify({ host: HOST, key, keyLocation, urlList }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  // 200 or 202: accepted. 400: bad request. 403: key not valid. 422: URLs not on this host.
  // 429: too many requests.
  console.log(`IndexNow answered ${res.status} ${res.statusText}`);
  if (!res.ok) throw new Error(`IndexNow refused the batch (${res.status}).`);
}

// In GitHub Actions a warning also shows on the run's summary page.
const warn = (message) =>
  console.log(process.env.GITHUB_ACTIONS === "true" ? `::warning::${message}` : message);

async function main() {
  const { values } = parseArgs({
    options: {
      before: { type: "string" },
      after: { type: "string" },
      send: { type: "boolean", default: false },
    },
  });
  if (!values.before) {
    throw new Error("Usage: node scripts/indexnow.mjs --before <file> [--after <file>] [--send]");
  }

  const changes = compareSitemaps(
    readFileSync(values.before, "utf8"),
    values.after ? readFileSync(values.after, "utf8") : await fetchOwn(`${ORIGIN}/sitemap.xml`)
  );
  if (changes === null) {
    warn("Nothing to compare against: no sitemap from before the release. Nothing sent.");
    return;
  }

  const { added, removed, redated } = changes;
  console.log(`${added.length} added, ${removed.length} removed, ${redated.length} re-dated`);
  for (const [kind, urls] of Object.entries(changes)) {
    for (const url of urls) console.log(`  ${kind}  ${url}`);
  }
  const urlList = [...added, ...removed, ...redated];
  if (urlList.length === 0) {
    console.log("Nothing changed. Nothing sent.");
    return;
  }
  if (!values.send) {
    console.log("Dry run. Add --send to submit.");
    return;
  }
  await submit(urlList);
}

// Only a direct run (node scripts/indexnow.mjs …) does anything; importing it never does.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
