#!/usr/bin/env node
/**
 * PRODUCTION MIRROR: every screen a customer can see on www.loveiq.org, captured into Claude
 * Design canvases (one per journey step), so design work starts from what is live.
 *
 *   node scripts/production-mirror/capture.mjs [--out tmp/production-mirror] [--only <regex>] [--release <sha>]
 *
 * Per canvas it writes <out>/<canvas>/project/ (canvas.json, one .dc.html per board, css/,
 * assets/): the files the Claude Design canvas serves. Beside it, ref/ holds the live page's own
 * screenshot (check.mjs compares against it) and meta/ records what each capture did. The
 * loveiq-design-artifacts skill publishes project/ to Claude.
 *
 * ZERO-WRITE (CLAUDE.md "Testing without touching real data"): only the site, Google Fonts, flag
 * images and reCAPTCHA load, every other host is aborted; inside the page, fetch/XHR writes are
 * answered locally and sendBeacon only records; the probe cookie turns visit rows and PostHog off;
 * consent is "reject all" unless a screen needs the banner. A non-GET that still reaches the site
 * fails the run.
 */
import { chromium } from "@playwright/test";
import { createHash } from "node:crypto";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { redactReportToken } from "../lib/redact-report-token.mjs";
import { pmFreeze } from "./freeze.mjs";
import { CANVASES, DEVICES, SCREENS } from "./screens.mjs";

const arg = (name, fallback) => {
  const i = process.argv.indexOf("--" + name);
  return i > 0 ? process.argv[i + 1] : fallback;
};
/** A staging sign-in (Playwright storage state): this run captures the staging-only screens, nothing else. */
const STAGING = process.env.MIRROR_STAGING_STATE;
const ORIGIN = (
  arg("base") || (STAGING ? "https://staging.loveiq.org" : "https://www.loveiq.org")
).replace(/\/$/, "");
/** The staging boards' meta, committed, so a run without the sign-in still lays them out. */
const KEPT = join(dirname(fileURLToPath(import.meta.url)), "kept");
const OUT = resolve(arg("out", "tmp/production-mirror"));
const ONLY = arg("only") ? new RegExp(arg("only")) : null;
const RELEASE = arg("release", "");
const HOST = new URL(ORIGIN).hostname;
/** Claude Design draws an artboard at most 8000 px tall; a longer page is split into parts. */
const MAX_BOARD_H = 8000;

const ALLOW = new Set([
  HOST,
  "loveiq.org",
  "fonts.googleapis.com",
  "fonts.gstatic.com",
  "flagcdn.com",
  "images.unsplash.com",
]);
const isRecaptcha = (u) =>
  (u.hostname === "www.google.com" || u.hostname === "www.gstatic.com") &&
  u.pathname.startsWith("/recaptcha/");

const EXT = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "image/avif": "avif",
  "image/gif": "gif",
  "image/svg+xml": "svg",
  "image/x-icon": "ico",
  "image/vnd.microsoft.icon": "ico",
  "font/woff2": "woff2",
  "font/woff": "woff",
  "font/ttf": "ttf",
  "font/otf": "otf",
  "application/font-woff2": "woff2",
  "application/font-woff": "woff",
  "application/x-font-woff": "woff",
};

/** Europe/Berlin day, the clock of the liq_dv/liq_ds visit cookies (shared/time/reporting-day.ts). */
const berlinDay = () =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Berlin" }).format(new Date());

const consentValue = (yes) =>
  encodeURIComponent(
    "consentid:production-mirror,consent:" +
      (yes ? "yes" : "no") +
      ",action:yes,necessary:yes," +
      ["functional", "analytics", "performance", "advertisement", "other"]
        .map((c) => c + ":" + (yes ? "yes" : "no"))
        .join(",")
  );

function baseCookies(consent, probe = true) {
  const c = { domain: HOST, path: "/", secure: true, sameSite: "Lax" };
  const list = [
    ...(probe ? [{ ...c, name: "loveiq_probe", value: "1", httpOnly: true }] : []),
    { ...c, name: "liq_dv", value: berlinDay() },
    { ...c, name: "liq_ds", value: berlinDay() },
  ];
  if (consent !== "unanswered")
    list.push({
      ...c,
      name: "cookieyes-consent",
      value: consentValue(consent === "accept"),
      sameSite: "Strict",
    });
  return list;
}

async function harden(ctx, log, s = {}) {
  await ctx.addInitScript((stubs) => {
    window.__pmWrites = [];
    const note = (m, u) => window.__pmWrites.push(m + " " + String(u));
    const realFetch = window.fetch.bind(window);
    const stubFor = (url, method) => {
      let p = "";
      try {
        p = new URL(String(url), location.href).pathname;
      } catch (e) {
        return null;
      }
      return (
        (stubs || []).find((x) => (!x.method || x.method === method) && p.startsWith(x.path)) ||
        null
      );
    };
    window.fetch = (input, init) => {
      const method = String(
        (init && init.method) || (input && typeof input === "object" && input.method) || "GET"
      ).toUpperCase();
      const url = typeof input === "string" ? input : input && input.url;
      const st = stubFor(url, method);
      if (st) {
        if (method !== "GET" && method !== "HEAD") note(method, url);
        const reply = () =>
          new Response(JSON.stringify(st.json === undefined ? {} : st.json), {
            status: st.status || 200,
            headers: { "content-type": "application/json" },
          });
        return new Promise((ok) => setTimeout(() => ok(reply()), st.delayMs || 0));
      }
      if (method !== "GET" && method !== "HEAD") {
        note(method, typeof input === "string" ? input : input && input.url);
        return Promise.resolve(
          new Response("{}", { status: 200, headers: { "content-type": "application/json" } })
        );
      }
      return realFetch(input, init);
    };
    navigator.sendBeacon = (u) => {
      note("BEACON", u);
      return true;
    };
    const open = XMLHttpRequest.prototype.open;
    const send = XMLHttpRequest.prototype.send;
    XMLHttpRequest.prototype.open = function (m, u, ...rest) {
      this.__pm = [String(m).toUpperCase(), u];
      return open.call(this, m, u, ...rest);
    };
    XMLHttpRequest.prototype.send = function (b) {
      if (this.__pm && this.__pm[0] !== "GET" && this.__pm[0] !== "HEAD") {
        note(this.__pm[0], this.__pm[1]);
        return undefined;
      }
      return send.call(this, b);
    };
    try {
      Object.defineProperty(Navigator.prototype, "webdriver", { get: () => false });
    } catch (e) {
      /* already defined */
    }
  }, s.stubs || []);
  await ctx.route("**/*", (route) => {
    const req = route.request();
    let u;
    try {
      u = new URL(req.url());
    } catch {
      return route.abort();
    }
    if (u.protocol === "data:" || u.protocol === "blob:" || u.protocol === "file:")
      return route.continue();
    const own = u.hostname === HOST || u.hostname === "loveiq.org";
    if (!ALLOW.has(u.hostname) && !isRecaptcha(u)) {
      log.aborted.add(u.hostname);
      return route.abort();
    }
    const m = req.method();
    if (m !== "GET" && m !== "HEAD") {
      if (own) log.escaped.push(m + " " + u.pathname);
      return own
        ? route.fulfill({ status: 200, contentType: "application/json", body: "{}" })
        : route.abort();
    }
    if (own && u.pathname.startsWith("/api/")) log.apiGets.push(u.pathname);
    if (own && s.serve) {
      const key = Object.keys(s.serve).find((p) => u.pathname.startsWith(p));
      if (key)
        return s.serve[key](u.href).then((r) =>
          route.fulfill({
            status: r.status,
            contentType: r.contentType || "application/json",
            body: r.body,
          })
        );
    }
    return route.continue();
  });
}

/** Walk down the page so scroll reveals and lazy images run, then settle at the screen's own scroll. */
async function settle(page, s) {
  await page.evaluate(() => document.fonts && document.fonts.ready);
  await page.evaluate(async () => {
    const H = () => Math.max(document.documentElement.scrollHeight, document.body.scrollHeight);
    const step = Math.max(200, Math.floor(innerHeight * 0.6));
    for (let y = 0; y < H(); y += step) {
      window.scrollTo({ top: y, behavior: "instant" });
      await new Promise((r) => setTimeout(r, 150));
    }
    window.scrollTo({ top: H(), behavior: "instant" });
    await new Promise((r) => setTimeout(r, 400));
  });
  await page.evaluate(scrollBack, { y: s.scrollY || 0, sel: s.scrollTo || null });
  await page.waitForTimeout(800);
  await page
    .waitForFunction(() => Array.from(document.images).every((i) => i.complete), null, {
      timeout: 20000,
    })
    .catch(() => {});
  await page.evaluate(() => {
    for (const a of document.getAnimations()) {
      const t = a.effect && a.effect.getComputedTiming ? a.effect.getComputedTiming() : null;
      if (t && t.iterations !== Infinity) {
        try {
          a.finish();
        } catch (e) {
          /* not finishable */
        }
      }
    }
  });
  await page.waitForTimeout(400);
}

/** Video, iframe and canvas boxes become stills (a board has no players, embeds or scripts). */
async function markStills(page, s) {
  const out = {};
  const handles = await page.$$("video, iframe, canvas");
  let i = 0;
  for (const h of handles) {
    const visible = await h.evaluate((el) => {
      const r = el.getBoundingClientRect();
      const cs = getComputedStyle(el);
      return (
        r.width > 1 &&
        r.height > 1 &&
        cs.display !== "none" &&
        cs.visibility !== "hidden" &&
        Number(cs.opacity) > 0
      );
    });
    if (!visible) continue;
    const id = String(i++);
    await h.evaluate((el, v) => el.setAttribute("data-pm-shot", v), id);
    out[id] = await h.screenshot({ timeout: 15000 }).catch(() => null);
  }
  if (i) await page.evaluate(scrollBack, { y: s.scrollY || 0, sel: s.scrollTo || null });
  return out;
}

/** Where a viewport board looks: scrollY, or the element scrollTo names, centred on the screen. */
function scrollBack({ y, sel }) {
  const el = sel && document.querySelector(sel);
  const r = el && el.getBoundingClientRect();
  const top = r ? Math.max(0, r.top + window.scrollY - (innerHeight - r.height) / 2) : y;
  window.scrollTo({ top, behavior: "instant" });
}

/**
 * Rewrites one stylesheet for a board: every url() becomes an asset placeholder, vh units are
 * pinned through --pm-vh, and each html/body selector gains a .pm-html/.pm-body twin. A small
 * tokenizer, not regexes over the whole file, so data: URIs and nested rules stay intact.
 */
export function transformCss(src, base, asset) {
  src = src.replace(/\/\*[\s\S]*?\*\//g, "");
  const urls = (t) =>
    t.replace(/url\(\s*(['"]?)(.*?)\1\s*\)/g, (m, q, u) => {
      const v = u.trim();
      if (!v || v.startsWith("#") || /^data:/i.test(v)) return m;
      let a;
      try {
        a = new URL(v, base).href;
      } catch {
        return m;
      }
      return 'url("' + asset(a) + '")';
    });
  const vh = (t) =>
    t.replace(
      /(^|[^\w.\-])(-?\d*\.?\d+)(?:d|s|l)?vh\b/g,
      (m, pre, n) => pre + "calc(" + n + " * var(--pm-vh))"
    );
  const twins = (prelude) => {
    const p = prelude.trim();
    if (!p || p.startsWith("@")) return prelude;
    const parts = [];
    let depth = 0;
    let cur = "";
    for (const ch of p) {
      if (ch === "(" || ch === "[") depth++;
      if (ch === ")" || ch === "]") depth--;
      if (ch === "," && depth === 0) {
        parts.push(cur);
        cur = "";
      } else cur += ch;
    }
    parts.push(cur);
    const extra = [];
    for (const s of parts) {
      const t = s
        .replace(/(^|[\s>+~(,]):root(?![\w-])/gi, "$1.pm-html")
        // div:where(...) weighs exactly what the html/body type selector weighed, so .bg-white still beats body {...}.
        .replace(/(^|[\s>+~(,])html(?![\w-])/gi, "$1div:where(.pm-html)")
        .replace(/(^|[\s>+~(,])body(?![\w-])/gi, "$1div:where(.pm-body)");
      if (t !== s) extra.push(t.trim());
    }
    return extra.length ? p + "," + extra.join(",") : p;
  };
  let out = "";
  let seg = "";
  let quote = null;
  let paren = 0;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (c === "\\") {
      // An escape (Tailwind's .content-\[\'\'\] or .w-\[calc\(100\%\)\]) is never a quote, paren or brace.
      seg += c + (src[i + 1] ?? "");
      i++;
      continue;
    }
    if (quote) {
      seg += c;
      if (c === quote) quote = null;
      continue;
    }
    if (c === '"' || c === "'") {
      quote = c;
      seg += c;
      continue;
    }
    if (c === "(") paren++;
    if (c === ")") paren = Math.max(0, paren - 1);
    if (paren === 0 && (c === "{" || c === "}" || c === ";")) {
      out += c === "{" ? twins(seg) + "{" : vh(urls(seg)) + c;
      seg = "";
      continue;
    }
    seg += c;
  }
  return out + vh(urls(seg));
}

function saveBuffer(dir, buf, ext) {
  const name = createHash("sha1").update(buf).digest("hex").slice(0, 16) + "." + ext;
  const file = join(dir, name);
  if (!existsSync(file)) writeFileSync(file, buf);
  return name;
}

async function saveAsset(ctx, url, dir, warnings) {
  let buf;
  let type = "";
  if (/^data:/i.test(url)) {
    const m = /^data:([^;,]*)((?:;[^,]*)*),([\s\S]*)$/i.exec(url);
    if (!m) return null;
    type = (m[1] || "").toLowerCase();
    buf = /;base64/i.test(m[2])
      ? Buffer.from(m[3], "base64")
      : Buffer.from(decodeURIComponent(m[3]), "utf8");
  } else if (/^file:/i.test(url)) {
    // A local page's own picture (the Stripe checkout still): read from disk.
    buf = readFileSync(fileURLToPath(url));
    type = /\.png$/i.test(url) ? "image/png" : /\.jpe?g$/i.test(url) ? "image/jpeg" : "";
  } else {
    const r = await ctx.request
      .get(url, { timeout: 30000, failOnStatusCode: false })
      .catch((e) => e);
    if (!r || typeof r.ok !== "function" || !r.ok()) {
      warnings.push(
        "asset failed: " +
          url.slice(0, 120) +
          " (" +
          (r && r.status ? r.status() : r && r.message) +
          ")"
      );
      return null;
    }
    buf = await r.body();
    type = (r.headers()["content-type"] || "").split(";")[0].trim().toLowerCase();
  }
  const fromPath = (url.split(/[?#]/)[0].match(/\.([a-z0-9]{2,5})$/i) || [])[1];
  return saveBuffer(dir, buf, EXT[type] || (fromPath ? fromPath.toLowerCase() : "bin"));
}

const esc = (t) => String(t).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const escAttr = (t) => esc(t).replace(/"/g, "&quot;");

function boardHtml(f, o) {
  const links = o.css.map((n) => '<link rel="stylesheet" href="./css/' + n + '">').join("\n");
  // The page's own html style first (a scroll lock may set height or position), the board's frame after it, so the frame wins.
  const htmlStyle = [
    f.htmlStyle,
    "--pm-vh:" + o.vhPx + "px",
    "width:" + f.width + "px",
    "position:relative",
    "transform:translateY(" + -o.offset + "px)",
    o.viewport ? "height:" + f.viewportHeight + "px;overflow:hidden" : "",
  ]
    .filter(Boolean)
    .join(";");
  const bodyStyle = [f.bodyStyle, o.viewport && f.scrollY ? "margin-top:" + -f.scrollY + "px" : ""]
    .filter(Boolean)
    .join(";");
  return (
    "<!doctype html>\n" +
    '<html lang="' +
    escAttr(f.lang) +
    '">\n<head>\n<meta charset="utf-8">\n<title>' +
    esc(o.title) +
    "</title>\n" +
    '<meta name="viewport" content="width=device-width, initial-scale=1">\n<script src="./support.js"></script>\n</head>\n<body>\n<x-dc>\n<helmet>\n' +
    links +
    "\n" +
    "<style>\n:root{--pm-vh:" +
    o.vhPx +
    "px}\nbody{margin:0}\n</style>\n</helmet>\n" +
    '<div class="pm-html ' +
    escAttr(f.htmlClass) +
    '" style="' +
    escAttr(htmlStyle) +
    '">' +
    '<div class="pm-body ' +
    escAttr(f.bodyClass) +
    '" style="' +
    escAttr(bodyStyle) +
    '">' +
    f.bodyHtml +
    "</div></div>\n" +
    "</x-dc>\n" +
    '<script type="text/x-dc" data-dc-script data-props=\'' +
    JSON.stringify({ $preview: { width: f.width, height: o.height } }) +
    "'>\n" +
    SCROLL_LOGIC +
    "</script>\n</body>\n</html>\n"
  );
}

const cap = (d) => d[0].toUpperCase() + d.slice(1);

/** What a screen's setup(page, h) can use to reach its state. */
function helpers(page, device) {
  return {
    device,
    wait: (ms) => page.waitForTimeout(ms),
    clickText: (re) => page.getByText(re).first().click({ timeout: 10000 }),
    clickButton: (re) => page.getByRole("button", { name: re }).first().click({ timeout: 10000 }),
    /** Picks an answer on a survey question: the fifth dot of a scale, else the first choice. */
    answer: async () => {
      const scale = page.locator('button[aria-label*=" of 7"]');
      if (await scale.count()) return scale.nth(4).click();
      const radio = page.locator("[role=radio]");
      if (await radio.count()) return radio.first().click();
      throw new Error("no answer control on this question");
    },
    /** Next, when the screen did not move on by itself. */
    next: async () => {
      await page.waitForTimeout(700);
      const b = page.getByRole("button", { name: /^Next/ }).first();
      if (await b.isVisible().catch(() => false)) await b.click({ timeout: 5000 }).catch(() => {});
      await page.waitForTimeout(1200);
    },
  };
}

/** A carousel or panel scrolled on the live page keeps that scroll on the board (markup can't hold it). */
const SCROLL_LOGIC = [
  "class Component extends DCLogic {",
  "  componentDidMount() {",
  "    const put = () =>",
  '      document.querySelectorAll("[data-pm-scroll]").forEach((el) => {',
  '        const [x, y] = el.getAttribute("data-pm-scroll").split(",").map(Number);',
  "        el.scrollLeft = x;",
  "        el.scrollTop = y;",
  "      });",
  "    put();",
  "    setTimeout(put, 300);",
  "    setTimeout(put, 1500);",
  "  }",
  "  renderVals() {",
  "    return {};",
  "  }",
  "}",
  "",
].join("\n");

async function captureOne(browser, s, device, order) {
  const dev = DEVICES[device];
  const log = { aborted: new Set(), escaped: [], apiGets: [] };
  const warnings = [];
  const ctx = await browser.newContext({
    ...dev,
    locale: "en-US",
    timezoneId: "Europe/Berlin",
    colorScheme: "light",
    serviceWorkers: "block",
  });
  try {
    await harden(ctx, log, s);
    await ctx.addCookies([
      ...baseCookies(s.consent || "reject", s.probe !== false),
      ...(s.cookies || []).map((c) => ({
        domain: HOST,
        path: "/",
        secure: true,
        sameSite: "Lax",
        ...c,
      })),
    ]);
    if (s.local || s.session) {
      await ctx.addInitScript(
        ({ local, session }) => {
          try {
            // "@@NOW@@" (screens.mjs NOW) is this page load's time.
            const at = new Date().toISOString();
            const put = (v) =>
              (typeof v === "string" ? v : JSON.stringify(v)).split("@@NOW@@").join(at);
            for (const [k, v] of Object.entries(local || {})) localStorage.setItem(k, put(v));
            for (const [k, v] of Object.entries(session || {})) sessionStorage.setItem(k, put(v));
          } catch (e) {
            /* storage blocked */
          }
        },
        { local: s.local, session: s.session }
      );
    }
    const page = await ctx.newPage();
    const path = typeof s.path === "function" ? await s.path({ device }) : s.path;
    await page.goto(/^(https?|file):/.test(path) ? path : ORIGIN + path, {
      waitUntil: "networkidle",
      timeout: 90000,
    });
    if (s.setup) await s.setup(page, helpers(page, device));
    await settle(page, s);
    if (s.expect) {
      const text = await page.evaluate(() => document.body.innerText);
      for (const re of [].concat(s.expect))
        if (!re.test(text))
          throw new Error("expected " + re + " on the page, not found (wrong state?)");
    }
    // Scrolling through can start late requests (reviews, lazy images): let them land first, so the
    // screenshot and the board are taken from the same page.
    await page.waitForLoadState("networkidle", { timeout: 15000 }).catch(() => {});
    const stills = await markStills(page, s);
    // Stop JS-driven motion (rAF loops such as the archetype carousel) so the screenshot and the board hold the same frame.
    await page.evaluate(() => {
      window.requestAnimationFrame = () => 0;
    });
    await page.waitForTimeout(150);
    const viewport = s.mode === "viewport";
    const ref = await page.screenshot({
      fullPage: !viewport,
      animations: "disabled",
      timeout: 120000,
    });
    const f = await page.evaluate(pmFreeze, {});
    const stubbed = await page.evaluate(() => window.__pmWrites || []);
    warnings.push(...f.warnings);
    if (f.holes)
      warnings.push(f.holes + " text(s) hold {{ or }}, which the canvas reads as a template hole");

    const canvasDir = join(OUT, s.canvas);
    const proj = join(canvasDir, "project");
    for (const d of [
      join(proj, "css"),
      join(proj, "assets"),
      join(canvasDir, "ref"),
      join(canvasDir, "meta"),
    ])
      mkdirSync(d, { recursive: true });

    const assetFiles = new Map();
    const pending = new Set(f.assets);
    const cssTexts = [];
    for (const c of f.css) {
      let text = c.text || "";
      let base = c.base;
      if (c.href) {
        const r = await ctx.request.get(c.href, { timeout: 30000 });
        if (!r.ok()) throw new Error("stylesheet " + r.status() + " " + c.href);
        text = await r.text();
        base = c.href;
      }
      if (/@import\b/.test(text))
        warnings.push("stylesheet uses @import (not followed): " + (c.href || "inline"));
      let out = transformCss(text, base, (u) => {
        pending.add(u);
        return "@@ASSET:" + u + "@@";
      });
      if (c.media && c.media !== "all") out = "@media " + c.media + "{" + out + "}";
      cssTexts.push(out);
    }
    for (const u of pending)
      assetFiles.set(u, await saveAsset(ctx, u, join(proj, "assets"), warnings));
    for (const [id, buf] of Object.entries(stills))
      if (buf) assetFiles.set("SHOT:" + id, saveBuffer(join(proj, "assets"), buf, "png"));

    const fill = (text, prefix) =>
      text
        .replace(/@@ASSET:([\s\S]*?)@@/g, (m, u) => {
          const k = u.replace(/&amp;/g, "&").replace(/&quot;/g, '"');
          const name = assetFiles.get(k) ?? assetFiles.get(u);
          if (!name) warnings.push("no file for asset " + k.slice(0, 120));
          return name ? prefix + name : "";
        })
        .replace(/@@SHOT:(\d+)@@/g, (m, id) =>
          assetFiles.get("SHOT:" + id) ? prefix + assetFiles.get("SHOT:" + id) : ""
        );
    const scrub = (t) => {
      // A report token is a credential: swap it for a fixed placeholder, leaving the markup around it intact
      // (redactReportToken is built for bare paths and eats an attribute's closing quote). Local email renders hold only the sample.
      let o = /^file:/.test(path) ? t : t.replace(/rpt_[A-Za-z0-9_-]+/g, "REPORT-TOKEN");
      for (const x of s.scrub || [])
        if (x instanceof RegExp) o = o.replace(x, s.scrubWith || "Alex");
        else if (x) o = o.split(x).join(s.scrubWith || "Alex");
      return o;
    };
    const cssNames = cssTexts.map((t) => {
      const body = scrub(fill(t, "../assets/"));
      const name = createHash("sha1").update(body).digest("hex").slice(0, 16) + ".css";
      if (!existsSync(join(proj, "css", name))) writeFileSync(join(proj, "css", name), body);
      return name;
    });
    const frozen = {
      ...f,
      bodyHtml: scrub(fill(f.bodyHtml, "./assets/")),
      htmlStyle: fill(f.htmlStyle, "./assets/"),
      bodyStyle: fill(f.bodyStyle, "./assets/"),
    };
    const vhPx = dev.viewport.height / 100;
    const total = viewport ? f.viewportHeight : f.fullHeight;
    const nParts = viewport ? 1 : Math.max(1, Math.ceil(total / MAX_BOARD_H));
    const stem = cap(device) + "-" + s.id;
    const parts = [];
    for (let k = 0; k < nParts; k++) {
      const offset = k * MAX_BOARD_H;
      const height = Math.min(MAX_BOARD_H, total - offset);
      const file = stem + (nParts > 1 ? "-p" + (k + 1) : "") + ".dc.html";
      const title =
        s.title +
        " · " +
        (dev.label || cap(device)) +
        (nParts > 1 ? " · part " + (k + 1) + " of " + nParts : "");
      writeFileSync(
        join(proj, file),
        boardHtml(frozen, { title, css: cssNames, vhPx, offset, height, viewport })
      );
      parts.push({ file, offset, height, title });
    }
    writeFileSync(join(canvasDir, "ref", stem + ".png"), ref);
    const meta = {
      id: s.id,
      device,
      canvas: s.canvas,
      group: s.group,
      title: s.title,
      note: s.note || "",
      order,
      path: redactReportToken(path),
      mode: viewport ? "viewport" : "page",
      capturedAt: new Date().toISOString(),
      release: RELEASE,
      width: f.width,
      viewportHeight: f.viewportHeight,
      fullHeight: f.fullHeight,
      scrollY: f.scrollY,
      dpr: dev.deviceScaleFactor,
      parts,
      css: cssNames,
      warnings,
      writesStubbed: stubbed.map((w) => redactReportToken(w)),
      escaped: log.escaped,
      aborted: [...log.aborted].sort(),
      apiGets: [...new Set(log.apiGets)].sort(),
    };
    writeFileSync(join(canvasDir, "meta", stem + ".json"), JSON.stringify(meta, null, 2));
    return meta;
  } finally {
    await ctx.close();
  }
}

/** One canvas.json per canvas, from every meta/ file on disk, so --only runs keep the rest. */
function buildCanvas(key) {
  const def = CANVASES[key];
  const dir = join(OUT, key);
  const jsons = (d) => (existsSync(d) ? readdirSync(d).filter((n) => n.endsWith(".json")) : []);
  const own = jsons(join(dir, "meta"));
  const metas = [
    ...own.map((n) => join(dir, "meta", n)),
    ...jsons(join(KEPT, key))
      .filter((n) => !own.includes(n))
      .map((n) => join(KEPT, key, n)),
  ]
    .map((f) => JSON.parse(readFileSync(f, "utf8")))
    .sort((a, b) => a.order - b.order);
  const known = new Set(SCREENS.map((s) => s.id));
  const live = metas.filter((m) => known.has(m.id));
  const indexFile = join(dir, "project", "canvas.json");
  const prev = existsSync(indexFile) ? JSON.parse(readFileSync(indexFile, "utf8")) : null;
  const boards = {};
  const order = [];
  const notes = {};
  const pages = [];
  for (const device of [...new Set(live.map((m) => m.device))]) {
    const mine = live.filter((m) => m.device === device);
    if (!mine.length) continue;
    pages.push({ id: device, name: DEVICES[device].label || cap(device) });
    const groups = [];
    for (const m of mine) {
      let g = groups.find((x) => x.name === m.group);
      if (!g) groups.push((g = { name: m.group, metas: [] }));
      g.metas.push(m);
    }
    let y = 0;
    groups.forEach((g, gi) => {
      let x = 0;
      let rowH = 0;
      for (const m of g.metas) {
        for (const p of m.parts) {
          boards[p.file] = { x, y, w: m.width, h: p.height, title: p.title, page: device };
          order.push(p.file);
          x += m.width + 80;
          rowH = Math.max(rowH, p.height);
        }
      }
      notes[device + "-row-" + gi] = {
        x: 0,
        y: y - 300,
        text: g.name,
        kind: "title1",
        maxW: Math.max(400, x - 80),
        page: device,
      };
      y += rowH + 120 + 300;
    });
    notes[device + "-readme"] = {
      x: -760,
      y: 0,
      w: 600,
      size: "m",
      fill: "yellow",
      page: device,
      text: def.readme(live, RELEASE),
    };
  }
  const index = {
    v: 3,
    createdOnFiles: prev?.createdOnFiles || {
      v: 1,
      at: new Date().toISOString().replace(/\.\d{3}Z$/, "Z"),
    },
    title: def.title,
    launch: { view: "canvas", page: pages[0]?.id || "phone" },
    pages,
    boards,
    order,
    notes,
    designSystems: prev?.designSystems || [],
  };
  writeFileSync(indexFile, JSON.stringify(index, null, 2));
  return { key, boards: order.length, stale: metas.length - live.length };
}

const todo = SCREENS.map((s, i) => ({ s, i })).filter(
  ({ s }) => !!s.staging === !!STAGING && (!ONLY || ONLY.test(s.id) || ONLY.test(s.canvas))
);
if (!todo.length) {
  console.error("no screen matches --only " + arg("only"));
  process.exit(2);
}
const browser = await chromium.launch();
let failed = 0;
const jobs = todo.flatMap(({ s, i }) =>
  (s.devices || ["phone", "desktop"]).map((device, d) => ({ s, device, order: i * 4 + d }))
);
const worker = async () => {
  for (let j = jobs.shift(); j; j = jobs.shift()) {
    const { s, device, order } = j;
    try {
      const m = await captureOne(browser, s, device, order);
      const flag = m.escaped.length ? "  ESCAPED " + m.escaped.join(", ") : "";
      console.log(
        "ok   " +
          s.canvas +
          "/" +
          cap(device) +
          "-" +
          s.id +
          "  " +
          m.width +
          "x" +
          m.fullHeight +
          "  parts " +
          m.parts.length +
          "  warnings " +
          m.warnings.length +
          flag
      );
      if (m.escaped.length) failed++;
    } catch (e) {
      failed++;
      console.log(
        "FAIL " +
          s.canvas +
          "/" +
          cap(device) +
          "-" +
          s.id +
          "  " +
          String(e.message).split("\n")[0]
      );
    }
  }
};
await Promise.all(Array.from({ length: Number(arg("workers", "4")) }, worker));
await browser.close();
if (STAGING && !failed)
  for (const { s } of todo)
    for (const device of s.devices || ["phone", "desktop"]) {
      const n = cap(device) + "-" + s.id + ".json";
      mkdirSync(join(KEPT, s.canvas), { recursive: true });
      copyFileSync(join(OUT, s.canvas, "meta", n), join(KEPT, s.canvas, n));
    }
for (const key of new Set(todo.map(({ s }) => s.canvas))) {
  const r = buildCanvas(key);
  console.log(
    "canvas " +
      key +
      ": " +
      r.boards +
      " boards" +
      (r.stale ? ", " + r.stale + " stale meta file(s) ignored" : "")
  );
}
process.exit(failed ? 1 : 0);
