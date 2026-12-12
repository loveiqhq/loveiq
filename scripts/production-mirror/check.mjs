#!/usr/bin/env node
/**
 * Proves each captured board renders like the live page. Serves a canvas folder with Claude
 * Design's own runtime as support.js (the canvas serves the same file), opens part 1 of every
 * board with the canvas's part offset switched off, and compares a full-page screenshot with
 * the live page's own (ref/).
 *
 *   node scripts/production-mirror/check.mjs --runtime <dc-runtime.js> [--out tmp/production-mirror] [--only <regex>] [--max 0.5]
 *
 * The runtime is the Design type's artifact-type/dc-runtime.js (the skill fetches it). One line
 * per board; diff/<board>.png marks differing pixels in red. Exit 1 when a board differs by more
 * than --max percent of its pixels, or its height changed.
 */
import { chromium } from "@playwright/test";
import {
  createReadStream,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import { extname, join, resolve } from "node:path";
import sharp from "sharp";
import { DEVICES } from "./screens.mjs";

const arg = (name, fallback) => {
  const i = process.argv.indexOf("--" + name);
  return i > 0 ? process.argv[i + 1] : fallback;
};
const OUT = resolve(arg("out", "tmp/production-mirror"));
const RUNTIME = arg("runtime");
const ONLY = arg("only") ? new RegExp(arg("only")) : null;
const MAX = Number(arg("max", "0.5"));
if (!RUNTIME || !existsSync(RUNTIME)) {
  console.error("--runtime <path to artifact-type/dc-runtime.js> is required");
  process.exit(2);
}

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".webp": "image/webp",
  ".avif": "image/avif",
  ".gif": "image/gif",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".ttf": "font/ttf",
  ".otf": "font/otf",
};

function serve(root) {
  const server = createServer((req, res) => {
    const p = decodeURIComponent(new URL(req.url, "http://x").pathname);
    const file = p === "/support.js" ? RUNTIME : join(root, p);
    if (!file.startsWith(root) && file !== RUNTIME) return res.writeHead(403).end();
    if (!existsSync(file) || !statSync(file).isFile()) return res.writeHead(404).end();
    res.writeHead(200, { "content-type": TYPES[extname(file)] || "application/octet-stream" });
    createReadStream(file).pipe(res);
  });
  return new Promise((ok) => server.listen(0, "127.0.0.1", () => ok(server)));
}

async function compare(refBuf, shotBuf, diffFile) {
  const a = await sharp(refBuf).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const b = await sharp(shotBuf).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const w = Math.min(a.info.width, b.info.width);
  const h = Math.min(a.info.height, b.info.height);
  const out = Buffer.alloc(w * h * 4);
  let diff = 0;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const ia = (y * a.info.width + x) * 4;
      const ib = (y * b.info.width + x) * 4;
      const io = (y * w + x) * 4;
      const d = Math.max(
        Math.abs(a.data[ia] - b.data[ib]),
        Math.abs(a.data[ia + 1] - b.data[ib + 1]),
        Math.abs(a.data[ia + 2] - b.data[ib + 2])
      );
      if (d > 48) {
        diff++;
        out[io] = 255;
        out[io + 1] = 0;
        out[io + 2] = 0;
        out[io + 3] = 255;
      } else {
        const g = 255 - (255 - (a.data[ia] + a.data[ia + 1] + a.data[ia + 2]) / 3) * 0.25;
        out[io] = out[io + 1] = out[io + 2] = g;
        out[io + 3] = 255;
      }
    }
  }
  const share = (diff / (w * h)) * 100;
  if (share > 0)
    await sharp(out, { raw: { width: w, height: h, channels: 4 } })
      .png()
      .toFile(diffFile);
  return {
    share,
    refSize: a.info.width + "x" + a.info.height,
    renderSize: b.info.width + "x" + b.info.height,
    sizeMatch: a.info.width === b.info.width && a.info.height === b.info.height,
    heightMatch: a.info.height === b.info.height,
  };
}

const browser = await chromium.launch();
const results = [];
let bad = 0;
for (const canvas of readdirSync(OUT).filter((d) => existsSync(join(OUT, d, "meta")))) {
  const root = join(OUT, canvas, "project");
  const server = await serve(root);
  const port = server.address().port;
  mkdirSync(join(OUT, canvas, "diff"), { recursive: true });
  for (const n of readdirSync(join(OUT, canvas, "meta")).filter((x) => x.endsWith(".json"))) {
    const m = JSON.parse(readFileSync(join(OUT, canvas, "meta", n), "utf8"));
    const stem = n.replace(/\.json$/, "");
    if (ONLY && !ONLY.test(stem) && !ONLY.test(canvas)) continue;
    const dev = DEVICES[m.device];
    const ctx = await browser.newContext({
      ...dev,
      viewport: { width: m.width, height: m.viewportHeight },
    });
    await ctx.route("**/*", (r) => {
      const h = new URL(r.request().url()).hostname;
      return h === "127.0.0.1" || h === "fonts.googleapis.com" || h === "fonts.gstatic.com"
        ? r.continue()
        : r.abort();
    });
    const page = await ctx.newPage();
    const errors = [];
    page.on("pageerror", (e) => errors.push(String(e.message).slice(0, 160)));
    let row;
    try {
      await page.goto("http://127.0.0.1:" + port + "/" + m.parts[0].file, {
        waitUntil: "networkidle",
        timeout: 60000,
      });
      await page.waitForSelector(".pm-html", { timeout: 30000 });
      await page.addStyleTag({ content: ".pm-html{transform:none!important}" });
      await page.evaluate(() => document.fonts.ready);
      await page
        .waitForFunction(() => Array.from(document.images).every((i) => i.complete), null, {
          timeout: 20000,
        })
        .catch(() => {});
      await page.waitForTimeout(600);
      const shot = await page.screenshot({
        fullPage: m.mode !== "viewport",
        animations: "disabled",
        timeout: 120000,
      });
      writeFileSync(join(OUT, canvas, "diff", stem + ".render.png"), shot);
      const c = await compare(
        readFileSync(join(OUT, canvas, "ref", stem + ".png")),
        shot,
        join(OUT, canvas, "diff", stem + ".png")
      );
      row = { canvas, board: stem, ...c, errors };
      // A live page wider than its screen (sideways scroll) is a site bug, not a board error: only height drift fails.
      if (c.share > MAX || !c.heightMatch) bad++;
      if (!c.sizeMatch && c.heightMatch) row.siteOverflow = c.refSize;
    } catch (e) {
      bad++;
      row = { canvas, board: stem, error: String(e.message).split("\n")[0], errors };
    }
    results.push(row);
    console.log(
      (row.error || row.share > MAX || !row.heightMatch ? "DIFF " : "ok   ") +
        canvas +
        "/" +
        stem +
        "  " +
        (row.error
          ? row.error
          : row.share.toFixed(3) + "% px  ref " + row.refSize + " render " + row.renderSize) +
        (errors.length ? "  page errors: " + errors.length : "")
    );
    await ctx.close();
  }
  server.close();
}
await browser.close();
writeFileSync(join(OUT, "check.json"), JSON.stringify(results, null, 2));
process.exit(bad ? 1 : 0);
