/**
 * Chaos night's saboteur (25 Dec): loaded before the bot in the weekly test call and nowhere else
 * (scripts/jarvis-meet-selftest.ts --suite chaos), so the bot's own code knows nothing of it. The test
 * speaker's step "[break:brain]" says what fails from then on, "[break:]" that nothing does.
 */
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

import { chromium } from "@playwright/test";

const FILE = join(homedir(), ".local", "share", "jarvis-meet", "chaos");
const broken = () => {
  try {
    return readFileSync(FILE, "utf8");
  } catch {
    return "";
  }
};

const real = globalThis.fetch;
const HOSTS = { brain: "/api/mcp", voice: "elevenlabs" };
globalThis.fetch = async (url, init) => {
  const host = HOSTS[broken()];
  if (host && String(url).includes(host)) throw new TypeError("fetch failed (chaos night)");
  return real(url, init);
};

const launch = chromium.launchPersistentContext.bind(chromium);
chromium.launchPersistentContext = async (...args) => {
  const context = await launch(...args);
  let last = "";
  setInterval(() => {
    const what = broken();
    if (what === last) return;
    last = what;
    const page = context.pages().find((p) => p.url().includes("meet.google.com"));
    if (what === "captions")
      // Meet's own key for them, away from the chat's text field
      void page
        ?.evaluate(() => document.activeElement?.blur())
        .then(() => page.keyboard.press("c"))
        .catch(() => {});
    // as when the tab dies: Meet is back at its join page (its Leave button means he was sent out)
    if (what === "call") void page?.reload().catch(() => {});
  }, 500);
  return context;
};
