/**
 * PR gate, the walking lane: the screens a pull request's browser tests run on once more.
 * walk.mjs copies this file to the same place in the checkout it tests, so it builds on that one's own config.
 *
 * Every test normally starts with the cookie banner answered, on an iPhone 15 Pro or a 1280px desktop. So a
 * sheet whose buttons lie under the banner, or are crushed on a short screen, passes. Playwright only clicks
 * what a finger could really reach, which makes the same tests find both.
 */
import { defineConfig } from "@playwright/test";
import base from "../../playwright.config";

const start = base.use?.storageState as { cookies: { name: string }[] } | undefined;
const unanswered = {
  cookies: (start?.cookies ?? []).filter((cookie) => cookie.name !== "cookieyes-consent"),
  origins: [],
};

const MODES = {
  banner: { storageState: unanswered },
  small: { viewport: { width: 320, height: 568 } },
  flat: { viewport: { width: 568, height: 320 } },
  /** A 1280x720 laptop at 200%. */
  zoom: { viewport: { width: 640, height: 360 }, deviceScaleFactor: 2 },
  /** The screen is ordinary: walk.fixture.ts turns taps into double taps. */
  twice: {},
  plain: {},
};
const mode = MODES[process.env.PR_GATE_MODE as keyof typeof MODES];

export default defineConfig({
  ...base,
  testDir: "../../e2e",
  // The project keeps its name: some tests read it to know which device they are on.
  projects: base.projects
    ?.filter((project) => project.name === process.env.PR_GATE_ON)
    .map((project) => ({
      ...project,
      use: { ...project.use, actionTimeout: 15_000, ...mode },
    })) as never,
  reporter: "json",
  retries: Number(process.env.PR_GATE_RETRIES),
  workers: 2,
  // The look before each click takes time (walk.fixture.ts), and a click that can't be done is soon clear.
  timeout: 90_000,
});
