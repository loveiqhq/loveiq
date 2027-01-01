import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Whether a visit to /survey opens on its first question, with no wizard before it: the third
 * version of "Skip the landing page" (Mark, 30 Dec 2026). The browser's landing cookie says so
 * while the test's switch is on; `?variant=` decides for a check of one version, switch or not, as
 * it does on the landing page (proxy.ts).
 */
const env = vi.hoisted(() => ({ on: new Set<string>(), fail: false }));
vi.mock("@shared/flags/system-flags", () => ({
  isFeatureEnabled: async (key: string, fallback: boolean) => {
    if (env.fail) throw new Error("supabase down");
    return env.on.has(key) ? true : fallback;
  },
}));

import { skipsWizardForVisit } from "@features/survey/server/wizardSkip";
import { LANDING_VARIANT_COOKIE } from "@shared/experiments/landingVariant";

const holds = (version: string) => `theme=x; ${LANDING_VARIANT_COOKIE}=${version}; other=1`;

beforeEach(() => {
  env.on = new Set(["landing_skip_test"]);
  env.fail = false;
});

describe("whether a visit skips the wizard", () => {
  it("does for a browser dealt that version, while the test runs", async () => {
    expect(await skipsWizardForVisit(undefined, holds("lp_wizard_skipped"))).toBe(true);
  });

  it.each(["lp_shown", "lp_skipped", "pain_point_c"])(
    "does not for a browser holding %s",
    async (version) => {
      expect(await skipsWizardForVisit(undefined, holds(version))).toBe(false);
    }
  );

  it("does not for a browser with no cookie", async () => {
    expect(await skipsWizardForVisit(undefined, null)).toBe(false);
    expect(await skipsWizardForVisit(undefined, "")).toBe(false);
  });

  it("stops with the test: the switch off, or unreadable", async () => {
    env.on = new Set();
    expect(await skipsWizardForVisit(undefined, holds("lp_wizard_skipped"))).toBe(false);
    env.fail = true;
    expect(await skipsWizardForVisit(undefined, holds("lp_wizard_skipped"))).toBe(false);
  });

  it("follows ?variant= over the cookie and the switch, as the landing page does", async () => {
    env.on = new Set();
    expect(await skipsWizardForVisit("lp_wizard_skipped", null)).toBe(true);
    expect(await skipsWizardForVisit(["lp_wizard_skipped", "x"], null)).toBe(true);
    env.on = new Set(["landing_skip_test"]);
    expect(await skipsWizardForVisit("lp_skipped", holds("lp_wizard_skipped"))).toBe(false);
    expect(await skipsWizardForVisit("nonsense", holds("lp_wizard_skipped"))).toBe(true);
  });
});
