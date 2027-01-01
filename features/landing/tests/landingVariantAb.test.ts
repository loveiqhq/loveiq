import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { reportingDay } from "@shared/time/reporting-day";
import {
  LANDING_PAIN_POINT_C_LAST_DAY,
  LANDING_PAIN_POINT_C_START_DAY,
  LANDING_PAIN_POINT_LAST_DAY,
  LANDING_PAIN_POINT_START_DAY,
  LANDING_TEST_START_AT,
  LANDING_TEST_START_DAY,
  LANDING_VARIANT_ARMS,
  LANDING_VARIANT_COOKIE,
  isLandingVariant,
  isLiveLandingArm,
  landingExperimentOf,
  normalizeLandingVariant,
  skipsLandingPage,
} from "@shared/experiments/landingVariant";

/**
 * Round 5 of the landing A/B, "Skip the landing page": a third of the people who arrive see the
 * landing page (`lp_shown`), a third go straight to the survey's wizard (`lp_skipped`) and a third
 * straight to its first question (`lp_wizard_skipped`); the proxy's own tests pin who is dealt what. Round 4, the video page against Marcus's new
 * pain-point page, ended on 21 Dec 2026 with the new page kept. The pieces live in
 * several files and a broken link in any one of them loses the test's data without
 * breaking the page — so they are pinned here rather than left to a read-through.
 */
describe("landing A/B — the running test's versions", () => {
  it("deals the running test's three versions; every earlier round's value stays valid", () => {
    // The landing page (the control), then the two that skip it.
    expect([...LANDING_VARIANT_ARMS]).toEqual(["lp_shown", "lp_skipped", "lp_wizard_skipped"]);
    expect(LANDING_VARIANT_ARMS.filter(skipsLandingPage)).toEqual([
      "lp_skipped",
      "lp_wizard_skipped",
    ]);
    expect(skipsLandingPage(undefined)).toBe(false);
    for (const half of LANDING_VARIANT_ARMS) {
      expect(isLandingVariant(half)).toBe(true);
      expect(isLiveLandingArm(half)).toBe(true);
    }
    // Stored rows and one-year cookies carry these, so they must still parse, and none is a
    // half of this test: a returning visitor holding one is dealt again.
    for (const old of [
      "control",
      "white",
      "white_prev",
      "white_card",
      "white_video",
      "video",
      "pain_point",
      "pain_point_c",
    ]) {
      expect(isLandingVariant(old)).toBe(true);
      expect(isLiveLandingArm(old)).toBe(false);
    }
    expect(isLandingVariant("purple")).toBe(false);
    expect(isLiveLandingArm("purple")).toBe(false);
    expect(isLiveLandingArm(undefined)).toBe(false);
  });

  it("defaults an absent or unknown value to a page outside the test, never to either arm", () => {
    // "white" renders question 1's page, but it is not an arm: a buyer with no cookie
    // (checkout-session's Stripe metadata) is credited to neither side.
    expect(normalizeLandingVariant(null)).toBe("white");
    expect(normalizeLandingVariant("nonsense")).toBe("white");
    expect(isLiveLandingArm(normalizeLandingVariant(null))).toBe(false);
    expect(normalizeLandingVariant("pain_point")).toBe("pain_point");
    expect(normalizeLandingVariant("pain_point_c")).toBe("pain_point_c");
    expect(normalizeLandingVariant("video")).toBe("video");
    expect(normalizeLandingVariant("white_video")).toBe("white_video");
    expect(normalizeLandingVariant("white_prev")).toBe("white_prev");
  });

  it("names the running test for its own halves only, so the rounds stay apart in GA4 and PostHog", () => {
    for (const half of LANDING_VARIANT_ARMS)
      expect(landingExperimentOf(half)).toBe("landing-skip-ab");
    // The page everyone gets while the switch is off keeps the name it had before the test.
    expect(landingExperimentOf("pain_point_c")).toBe("landing-pain-point-ab");
  });

  it("reads A against B over B's own days, and A against C from C's first whole day", () => {
    // B was released Tue 17 Nov 2026, so its first whole day is Wed 18 Nov. C went live early on
    // Thu 26 Nov: its first whole day is Fri 27 Nov, whose Berlin midnight (CET, UTC+1) is 23:00
    // UTC the evening before, and B's last whole day is Wed 25 Nov, the day before C went live.
    expect(LANDING_PAIN_POINT_START_DAY).toBe("2026-11-18");
    expect(LANDING_PAIN_POINT_LAST_DAY).toBe("2026-11-25");
    expect(LANDING_PAIN_POINT_C_START_DAY).toBe("2026-11-27");
    // No overlap: the day C went live (B had 7 visits) is in neither readout, so C starts two
    // days after B's last whole day.
    const twoAfterB = new Date(`${LANDING_PAIN_POINT_LAST_DAY}T12:00:00Z`);
    twoAfterB.setUTCDate(twoAfterB.getUTCDate() + 2);
    expect(twoAfterB.toISOString().slice(0, 10)).toBe(LANDING_PAIN_POINT_C_START_DAY);
  });

  it("ends A against C on the last whole day before every visitor got C", () => {
    // The release reaches production on Tue 22 Dec 2026 at the earliest: that day is part
    // test, part everyone on C, so the test's last day is Mon 21 Dec, the last whole day of
    // the split.
    expect(LANDING_PAIN_POINT_C_LAST_DAY).toBe("2026-12-21");
    expect(LANDING_PAIN_POINT_C_LAST_DAY > LANDING_PAIN_POINT_C_START_DAY).toBe(true);
  });

  it("reads the running test from its first whole day, after round 4's last", () => {
    // Switched on in the evening of Tue 5 Jan 2027, so its first whole day is Wed 6 Jan, whose
    // Berlin midnight (CET, UTC+1) is 23:00 UTC the evening before.
    expect(LANDING_TEST_START_DAY).toBe("2027-01-06");
    expect(LANDING_TEST_START_AT).toBe("2027-01-05T23:00:00Z");
    expect(reportingDay(new Date(LANDING_TEST_START_AT))).toBe(LANDING_TEST_START_DAY);
    expect(LANDING_TEST_START_DAY > LANDING_PAIN_POINT_C_LAST_DAY).toBe(true);
  });

  it("renders one arm per variant, chosen from the proxy's header", () => {
    const page = readFileSync(join(process.cwd(), "app/page.tsx"), "utf8");
    // Read from the REQUEST HEADER, not cookies(): on the visit that mints the
    // cookie, cookies() cannot see it yet and the first render would flip.
    expect(page).toContain("LANDING_VARIANT_HEADER");
    // ...and not by importing next/headers' cookies (the comment explains why).
    expect(page).not.toMatch(/^import \{[^}]*\bcookies\b/m);
    // The pain-point page for B, C and every version of the running test (the two that skip it reach
    // it by our logo and "Return to site"), round 2's V1 for QA, and the white page for the rest.
    expect(page).toMatch(
      /variant === "pain_point" \|\|\s*variant === "pain_point_c" \|\|\s*variant === "lp_shown" \|\|\s*skipsLandingPage\(variant\) \? \(\s*<LandingPagePainPoint variant=\{variant\} \/>\s*\) : variant === "white_prev" \? \(\s*<LandingPageWhiteV1 \/>\s*\) : \(\s*<LandingPageWhite variant=\{variant\} \/>\s*\)/
    );
    // ...and the white page shows the video for the control and round 3's video arm.
    const current = readFileSync(
      join(process.cwd(), "features/landing/ui/white/LandingPageWhite.tsx"),
      "utf8"
    );
    expect(current).toMatch(
      /<WHero\s+media=\{variant === "video" \|\| variant === "white_video" \? "video" : "card"\}\s*\/>/
    );
  });

  it("stamps the arm on every durable event, the submission and the Stripe session", () => {
    // The cookie is the single source the funnel reads downstream.
    const analytics = readFileSync(join(process.cwd(), "features/analytics/client.ts"), "utf8");
    // Guarded by the shared type guard: a literal list here silently dropped the
    // new arm's stamp from every persisted event.
    expect(analytics).toMatch(/isLandingVariant\(v\)/);
    expect(analytics).toContain("landing_variant: landingVariant");

    /**
     * Both write paths go through the one shared stamp.
     *
     * This used to grep for the literal `base.landing_variant = landingVariantRaw`
     * inside the submit route, which had two problems. It broke when the stamp
     * moved into a helper, despite the behaviour being identical — and, worse, it
     * only ever covered SUBMIT. The partial-save route had no stamp at all until
     * 2026-09-19, so the arm was recorded for everyone who finished the survey and
     * nobody who dropped out, and this test was green throughout.
     *
     * Behaviour is covered properly in shared/experiments/tests/stampArm.test.ts,
     * features/survey/tests/survey-arm-stamp.test.ts and the partial-save suite.
     * What is asserted HERE is only that both routes are wired to it, which is the
     * thing a future refactor can silently drop.
     */
    for (const route of ["app/api/survey/route.ts", "app/api/survey-partial/route.ts"]) {
      const src = readFileSync(join(process.cwd(), route), "utf8");
      expect(src, `${route} must stamp the landing arm`).toContain("stampLandingArm(");
    }

    const checkout = readFileSync(
      join(process.cwd(), "app/api/stripe/checkout-session/route.ts"),
      "utf8"
    );
    expect(checkout).toContain("normalizeLandingVariant");

    const tracker = readFileSync(
      join(process.cwd(), "features/landing/ui/LandingPageTracker.tsx"),
      "utf8"
    );
    expect(tracker).toContain("setLandingVariant(variant)");
    expect(tracker).toContain("trackExperimentExposure");
  });

  it("names the cookie per environment, with the __Host- prefix in production", () => {
    expect(LANDING_VARIANT_COOKIE).toBe("__liq_lv");
  });

  it("gives each arm its own tracker variant", () => {
    const current = readFileSync(
      join(process.cwd(), "features/landing/ui/white/LandingPageWhite.tsx"),
      "utf8"
    );
    const previous = readFileSync(
      join(process.cwd(), "features/landing/ui/white-v1/LandingPageWhiteV1.tsx"),
      "utf8"
    );
    const painPoint = readFileSync(
      join(process.cwd(), "features/landing/ui/painpoint/LandingPagePainPoint.tsx"),
      "utf8"
    );
    // The page registers the arm it was served, not a hard-coded one.
    expect(current).toContain("<LandingPageTracker variant={variant} />");
    expect(painPoint).toContain("<LandingPageTracker variant={variant} />");
    expect(previous).toContain('<LandingPageTracker variant="white_prev" />');
  });

  it("themes the archetype cards light on BOTH arms", () => {
    /**
     * `ArchetypeCard` defaults to `variant="dark"` — it was written for the retired
     * dark landing, whose S06 carousel is now dead code. Both live landings are
     * white, so every call site on them has to opt in explicitly, and forgetting to
     * is silent: no error, no failing render, just black cards on a white page.
     * That is exactly what shipped on the previous arm in 6f231825 and was only
     * noticed on 2026-08-28.
     *
     * Asserted per arm rather than by diffing the two files, because the arms are
     * deliberately different designs — the card THEME is not one of the differences
     * under test.
     */
    for (const arm of [
      "features/landing/ui/white/WArchetypeCards.tsx",
      "features/landing/ui/white-v1/WArchetypeCards.tsx",
    ]) {
      const src = readFileSync(join(process.cwd(), arm), "utf8");
      const calls = src.match(/<ArchetypeCard[^>]*\/>/g) ?? [];
      expect(calls.length, `${arm} renders no ArchetypeCard`).toBeGreaterThan(0);
      for (const call of calls) {
        expect(call, `${arm}: light landing must pass variant="white"`).toContain(
          'variant="white"'
        );
      }
    }
  });

  it("keeps the previous arm's own hero, carousel, FAQ and CTA pinned", () => {
    const previous = readFileSync(
      join(process.cwd(), "features/landing/ui/white-v1/LandingPageWhiteV1.tsx"),
      "utf8"
    );
    // The four sections the rebuild redesigned come from this folder...
    for (const local of [
      'from "./WHero"',
      'from "./WArchetypeCards"',
      'import("./WFAQ")',
      'import("./WCTA")',
    ]) {
      expect(previous).toContain(local);
    }
    // ...and the rest are shared, so a fix lands on both arms.
    for (const shared of ["../white/WNavSection", "../white/WHowItWorks", "../white/WGlossary"]) {
      expect(previous).toContain(shared);
    }
  });
});

/**
 * The server write path for per-arm visitor counts.
 *
 * `recordUniqueVisit` is the only writer of `funnel_event.landing_variant`, and
 * it used to store `variant === "white" ? "white" : "control"` — filing round-2's
 * `white_prev` under round-1's retired `control` label. Nothing broke and nothing
 * failed; the arm was simply destroyed at write time, leaving one column that
 * conflated June's dark traffic with today's `white_prev`. Measured in production
 * before the fix: 19,136 `white`, 1,058 `control`, zero `white_prev` ever.
 *
 * These assert the write BODY rather than grepping the source, because the whole
 * failure mode is a value that is wrong while the code reads fine.
 */
describe("landing A/B — the arm survives the funnel_event write", () => {
  const originalUrl = process.env.SUPABASE_URL;
  const originalKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  beforeEach(() => {
    vi.resetModules();
    process.env.SUPABASE_URL = "https://test.supabase.co";
    process.env.SUPABASE_SERVICE_ROLE_KEY = "test-service-role-key";
  });

  afterEach(() => {
    process.env.SUPABASE_URL = originalUrl;
    process.env.SUPABASE_SERVICE_ROLE_KEY = originalKey;
    vi.doUnmock("@shared/http/fetch-with-timeout");
  });

  async function writtenBodyFor(variant: string): Promise<Record<string, unknown>> {
    const calls: Array<{ body?: string }> = [];
    // Reset per CALL, not per test: `doMock` does not rebind a module that has
    // already been imported, so two calls in one test would otherwise both land
    // on the first mock and the second would record nothing.
    vi.resetModules();
    vi.doMock("@shared/http/fetch-with-timeout", () => ({
      fetchWithTimeout: async (_url: string, init: { body?: string }) => {
        calls.push(init);
        return { ok: true, clone: () => ({ text: async () => "" }) } as unknown as Response;
      },
    }));
    const { recordUniqueVisit } = await import("@shared/observability/recordVisit");
    await recordUniqueVisit(variant);
    expect(calls).toHaveLength(1);
    return JSON.parse(calls[0]!.body ?? "{}") as Record<string, unknown>;
  }

  it("stores white_prev as itself, not as the retired control arm", async () => {
    const body = await writtenBodyFor("white_prev");
    expect(body.landing_variant).toBe("white_prev");
    expect(body.landing_variant).not.toBe("control");
  });

  it("stores white as white", async () => {
    expect((await writtenBodyFor("white")).landing_variant).toBe("white");
  });

  it("records an unrecognised value as unknown, never as a live arm", async () => {
    // The value arrives on a header copied from an inbound request in proxy.ts,
    // so it is not trusted. It used to clamp to "white" — which quietly credited
    // one arm with every visit that could not be attributed, and that column is
    // the DENOMINATOR of the landing→survey-start comparison, so the bias landed
    // straight on the headline number.
    for (const bad of ["'; drop table --", "", "purple"]) {
      const arm = (await writtenBodyFor(bad)).landing_variant;
      expect(arm).toBe("unknown");
      expect(arm).not.toBe("white");
    }
  });

  it("covers every live arm, so adding an arm without updating the writer fails here", async () => {
    for (const arm of LANDING_VARIANT_ARMS) {
      expect((await writtenBodyFor(arm)).landing_variant).toBe(arm);
    }
  });
});
