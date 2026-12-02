// @vitest-environment jsdom
import type { ReactElement } from "react";
import { renderToString } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn() }) }));

import { PRACTICES } from "@features/guides/content/body-confidence-lists";
import { PRACTICE_OUTLINE } from "@features/guides/outline";
import { GUIDE_PRACTICES, SKIP_IT } from "@features/mira/content/guide";
import { MIRA_SYSTEM_PROMPT } from "@features/mira/content/system-prompt";
import { STABLE_INSTRUCTIONS } from "@features/mira/server/prompt";
import MiraHome from "@features/mira/ui/MiraHome";

// The whole product (config.ts MVP_ONLY off): these tests cover what the MVP hides.
vi.mock("@features/mira/server/config", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@features/mira/server/config")>()),
  MVP_ONLY: false,
  MIRA_HOME: "/mira/home",
}));

/**
 * Mira and the body confidence guide (/mira/guide, Mark's board "MVP v2"): the practices she
 * gives are the page's, word for word. The page itself: features/guides/tests.
 */

const dom = (el: ReactElement) => new DOMParser().parseFromString(renderToString(el), "text/html");

describe("The guide's practices, as Mira gives them", () => {
  it("are Mira's seven, by her numbers and names, in her three stages", () => {
    expect(GUIDE_PRACTICES.map((p) => p.number)).toEqual([1, 2, 3, 4, 5, 6, 7]);
    for (const p of GUIDE_PRACTICES) expect(MIRA_SYSTEM_PROMPT).toContain(`${p.number} ${p.name}`);
    const stages = [...new Set(PRACTICE_OUTLINE.map((p) => p.stage))];
    expect(
      stages.map((st) => PRACTICE_OUTLINE.filter((p) => p.stage === st).map((p) => p.number))
    ).toEqual([
      [1, 2],
      [3, 4],
      [5, 6, 7],
    ]);
    expect(MIRA_SYSTEM_PROMPT).toContain(
      "get out of your head: 1 and 2; make peace with your body: 3 and 4; make intimacy yours: 5 to 7"
    );
  });

  it("are the page's: name, time, when it helps, 3 to 5 steps, what to expect and why", () => {
    GUIDE_PRACTICES.forEach((p, i) => {
      const page = PRACTICES[i]!;
      expect(p).toMatchObject({
        name: page.name,
        time: page.time,
        steps: page.steps,
        why: page.why,
      });
      expect(p.bestFor).toBe(page.when.replace(/\.$/, ""));
      expect(p.after[0]).toBe(page.expect);
      expect(p.steps.length).toBeGreaterThanOrEqual(3);
      expect(p.steps.length).toBeLessThanOrEqual(5);
    });
  });

  it("keep Mira's touch rule on the two practices with touch", () => {
    const withRule = GUIDE_PRACTICES.filter((p) =>
      p.after.some((line) => line.includes("If any touch hurts, stop and leave that area out."))
    );
    expect(withRule.map((p) => p.number)).toEqual([6, 7]);
  });
});

describe("Wired in", () => {
  it("the menu on every signed-in page opens /mira/guide", () => {
    vi.stubEnv("NEXT_PUBLIC_MIRA_GUIDE_URL", "");
    const home = dom(<MiraHome />);
    vi.unstubAllEnvs();
    const nav = home.querySelector('nav[aria-label="Mira"]')!;
    expect(nav.querySelector('a[href="/mira/guide"]')).not.toBeNull();
  });

  it("Mira knows the guide is published at /mira/guide and gives its steps as the page writes them", () => {
    expect(MIRA_SYSTEM_PROMPT).toContain("loveiq.org/mira/guide");
    expect(MIRA_SYSTEM_PROMPT).not.toMatch(/not published|on its way/i);
    expect(STABLE_INSTRUCTIONS).toContain("THE GUIDE'S PRACTICES");
    for (const p of GUIDE_PRACTICES) {
      expect(STABLE_INSTRUCTIONS).toContain(
        `Practice ${p.number}: ${p.name} (${p.time}; best for: ${p.bestFor}; loveiq.org/mira/guide#practice-${p.number})`
      );
      p.steps.forEach((s, i) => expect(STABLE_INSTRUCTIONS).toContain(`${i + 1}. ${s}`));
      expect(STABLE_INSTRUCTIONS).toContain(`Why it works: ${p.why} ${SKIP_IT}`);
    }
  });
});
