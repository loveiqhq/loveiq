/**
 * Landing-page variant.
 *
 * ROUND 1 (concluded 2026-06-19): dark landing ("control") vs the white redesign
 * ("white"), 50/50. White won on visitor->survey (~7.9% vs ~4.9%), the dark
 * landing was retired and white served 100% of traffic. `"control"` is retained
 * below because historical analytics / Stripe metadata rows still carry it; no
 * new traffic is ever tagged with it.
 *
 * ROUND 2 (2026-08-21 to 2026-09-19): the white landing rebuilt to the "Landing E"
 * frame on 2026-08-10 (question 1 in the hero, new hero, trust strip, find-out
 * block, sticky CTA) against the white landing that preceded it:
 *   - `"white"`      — the rebuild, "Landing Page V2", features/landing/ui/white/
 *   - `"white_prev"` — the one before it, "V1", features/landing/ui/white-v1/
 * Settled on V2 (see proxy.ts). Both values stay valid because stored rows carry
 * them; neither is assigned to a visitor any more.
 *
 * ROUND 3 (from LANDING_HERO_VIDEO_LAUNCH_DAY): the V2 page with two different
 * heroes, 50/50 (decided at the 2026-10-06 sync; Figma Report-3.0 `1503:1341`):
 *   - `"white_card"`  — arm A, question 1 in the hero: V2 exactly as it was
 *   - `"white_video"` — arm B, the presenter video in that slot instead (V3)
 * New values rather than `"white"` for arm A. Every visitor since 2026-09-19 holds
 * a one-year `white` cookie and a live arm's cookie is sticky, so reusing `white`
 * would have kept every returning visitor in arm A and only new visitors could
 * reach B. New values re-roll those cookies, and keep round 2's rows from pooling
 * into round 3's (Pricing 3.0 took new letters, A3/B3, for the same reason).
 * Its readouts restarted on LANDING_HERO_RESTART_DAY, when the phone hero was condensed so
 * the slot is on the first screen and the page took the 12.10 copy (both arms, same arms
 * and cookies). Closed at the 2026-11-10 sync: the video stays (registry #6 ends on
 * LANDING_HERO_LAST_DAY).
 *
 * ROUND 4 (from the 2026-11-17 release; Marcus, #all-loveiq 2026-11-12, "it will replace
 * the version without the video and run against the current video version 50/50"):
 *   - `"video"`      — arm A, the control: round 3's video page exactly (V3)
 *   - `"pain_point"` — arm B, Marcus's new page (Claude Design "LoveIQ landing page ·
 *     pain-point version", board Hero 3; features/landing/ui/painpoint/)
 * Two new values again, for round 3's reason: a live arm's cookie is sticky, so keeping
 * `white_video` live would have parked every returning round-3 video visitor in arm A.
 * New values re-roll every round-3 cookie and keep round 3's rows apart from round 4's.
 * Crawlers now get `white_video` (the video page, no longer an arm): the card page is
 * nobody's page any more, and the index should show what half of all visitors see.
 * A against B ran from LANDING_PAIN_POINT_START_DAY to LANDING_PAIN_POINT_LAST_DAY.
 *
 * ROUND 4, VERSION C (LoveIQ Sync 2026-11-24): B's hero question, "Right now, I feel
 * satisfied with my sex life." (Q01002), loses more people than any other, so Mark and
 * Marcus swapped it for Q10003, "I'm comfortable expressing what turns me on." (almost no
 * drop-off, a short median time; Mark's DM of the same morning names the id). It is asked
 * where B asks its question, and the privacy line moves under the film (Marcus, 24 Nov).
 * C also carries the page's v2 sections (the pain points as a carousel, four tiles, the
 * video page's stat cards, Hana's animations), as on staging, where Marcus approved it; B
 * ran with v1's. It runs as a new version rather than a change to B, so B's numbers stay
 * as they were (Mark):
 *   - `"video"`        — arm A, the control, unchanged
 *   - `"pain_point_c"` — arm C, the pain-point page asking Q10003, privacy line under the film
 * `"pain_point"` (B) is paused: never assigned any more, its cookie re-rolled like an
 * earlier round's, and still rendered for `?variant=pain_point`. The experiment id stays
 * the same, as A does. C's readouts start at LANDING_PAIN_POINT_C_START_DAY.
 *
 * ROUND 4 ENDED (called on 2026-12-21 for C, the new pain-point page): over 27 Nov to 19 Dec,
 * 6.2% of its visits finished the survey against the video page's 5.3% (+15%, 76% confidence:
 * ahead, not proven; the #all-loveiq readout of 20 Dec 2026). From the release that followed,
 * every visitor gets `"pain_point_c"`, crawlers included, and nobody is dealt `"video"` any
 * more. `"video"` stays valid for stored rows and still renders for `?variant=video`. The
 * test's days are LANDING_PAIN_POINT_C_START_DAY to LANDING_PAIN_POINT_C_LAST_DAY.
 *
 * ROUND 5, "SKIP THE LANDING PAGE" (Mark's card; Marcus's proposal at the 2026-12-18 sync): does
 * the landing page earn its place, and the wizard after it? (Mark, 2026-12-30: "a third variant
 * where we skip the entire pre-survey wizard".) The people who arrive are dealt evenly:
 *   - `"lp_shown"`          — the control: the page `"pain_point_c"` renders, unchanged
 *   - `"lp_skipped"`        — proxy.ts answers `/` with a temporary redirect to /survey: the wizard
 *   - `"lp_wizard_skipped"` — the same redirect, and /survey opens on its first question; the
 *     consent page comes once the survey has asked the name
 * New values again, for round 3's reason: round 4's one-year cookies must not park a returning
 * visitor in one version. The switch `landing_skip_test` starts and stops it; off, everyone gets
 * `"pain_point_c"`, as crawlers always do. All of them render the same page: the two that skip it
 * still reach it through our logo and "Return to site". Its readouts start at
 * LANDING_TEST_START_DAY.
 *
 * The variant flows through the funnel for attribution:
 *   - `LandingPageTracker` sets it as a GA4 user property and PostHog
 *     super-property, and fires `experiment_exposure` for landingExperimentOf's test.
 *   - `persistAnalyticsEvent` (features/analytics/client.ts) auto-stamps
 *     `landing_variant` (read from this cookie) onto every durable event.
 *   - `/api/survey` and `/api/survey-partial` read the cookie server-side and pack
 *     it into the `utm_tracker` JSON (shared/experiments/stampArm.ts) — the source
 *     of truth the readouts group by; `funnel_event.landing_variant` gets it too.
 *   - `/api/stripe/checkout-session` stamps it into Stripe session metadata.
 */

const isProduction = process.env.NODE_ENV === "production";

export type LandingVariant =
  | "control"
  | "white"
  | "white_prev"
  | "white_card"
  | "white_video"
  | "video"
  | "pain_point"
  | "pain_point_c"
  | "lp_shown"
  | "lp_skipped"
  | "lp_wizard_skipped";

/**
 * The test a landing page's `experiment_exposure` names. A new name every round, so GA4 and PostHog
 * keep the tests apart: `landing-white-ab` is round 1 (dark vs white), `landing-white-rebuild-ab`
 * round 2 (V2 vs V1), `landing-hero-video-ab` round 3 (question card vs video),
 * `landing-pain-point-ab` round 4 (video page vs the new pain-point page), `landing-skip-ab`
 * round 5 (the landing page vs straight to the survey). Only round 5's own versions name it: the page
 * everyone gets outside it keeps round 4's name, so with the switch off no event changes. Its two
 * versions that skip the landing page never load it, so they send no `experiment_exposure`: split
 * it by `landing_variant`.
 */
export function landingExperimentOf(variant: LandingVariant): string {
  return isLiveLandingArm(variant) ? "landing-skip-ab" : "landing-pain-point-ab";
}

/**
 * The day round 3 started assigning arms on production (Berlin day). Its readouts
 * start here: the axis trend and the conversion digest cut the landing comparison at
 * this day, so a window that reaches back before it is never read as days of a test
 * that was not running. Staging ran it from 2026-10-06. If the release lands on a
 * later day than this, move it to that day: a day too early only shows as an empty
 * first day, but a day too late would drop real data from the readouts.
 */
export const LANDING_HERO_VIDEO_LAUNCH_DAY = "2026-10-07";

/**
 * Round 3's restart, registry #6's first day: the first whole Berlin day after the phone hero
 * was condensed (PR #573, live 2026-10-13 19:05 Berlin; Figma Report-3.0 `1604:5505`). The
 * readouts that show round 3 count its second run from here.
 */
export const LANDING_HERO_RESTART_DAY = "2026-10-14";

/**
 * Round 3's last day in the registry (#6 runs 2026-10-14 to 2026-11-11). The 2026-11-10 sync
 * kept the video; its arms were still served until round 4's release, outside any test.
 */
export const LANDING_HERO_LAST_DAY = "2026-11-11";

/**
 * Round 4's first whole (Berlin) reporting day, registry #10's start: the video page (A)
 * against the pain-point page (B), released on Tue 2026-11-17.
 */
export const LANDING_PAIN_POINT_START_DAY = "2026-11-18";

/**
 * B's last whole day in the readouts: the day before C went live. C took B's half early on
 * 26 Nov 2026 (its first visit 01:42 Berlin), leaving B 7 visits that day against the video
 * page's 83, so that day is in neither readout: A against B is read from
 * LANDING_PAIN_POINT_START_DAY to this day, A against C from LANDING_PAIN_POINT_C_START_DAY. It
 * never moves again.
 */
export const LANDING_PAIN_POINT_LAST_DAY = "2026-11-25";

/**
 * The first whole (Berlin) reporting day of version C's test (#12), where its readouts start:
 * the pain-point page asking Q10003 against the video page. A against B kept its own days
 * (LANDING_PAIN_POINT_START_DAY to LANDING_PAIN_POINT_LAST_DAY); round 3's restart is
 * LANDING_HERO_RESTART_DAY.
 */
export const LANDING_PAIN_POINT_C_START_DAY = "2026-11-27";

/**
 * The test's last whole (Berlin) day, registry #12's end. On 2026-12-21 the new pain-point page
 * was kept (ahead, not proven), and every visitor gets it from the release that follows, which
 * reaches production on 22 Dec at the earliest: 21 Dec was still a whole day of the split. The
 * release day is part split, part everyone on C, so it is in no readout, as B's last day was
 * not. If the release goes live after 22 Dec, this may move up to the day before it, never onto
 * the day it went live.
 */
export const LANDING_PAIN_POINT_C_LAST_DAY = "2026-12-21";

/**
 * The running test's first whole (Berlin) reporting day: the day after the switch
 * `landing_skip_test` goes on, planned for the evening of Tue 2027-01-05. The axis trend and the
 * conversion digest's landing blocks and verdict start here, and the /admin readout at
 * LANDING_TEST_START_AT. The brain's experiments tool reads a test from its registry entry's own
 * start date. If the switch goes on another day, move this to the first whole day after it, with
 * the moment below. No last day while it runs.
 */
export const LANDING_TEST_START_DAY = "2027-01-06";

/**
 * The /admin readout's cut: the start of LANDING_TEST_START_DAY in Berlin (CET, UTC+1, in
 * January).
 */
export const LANDING_TEST_START_AT = "2027-01-05T23:00:00Z";

/** The running test's registry number (admin_experiment.id), as AP and the brain name it. */
export const LANDING_TEST_ID = 1016;

/**
 * Sticky assignment cookie. `__Host-` prefix in production (requires Secure +
 * Path=/ + no Domain — all satisfied below). Plain name in dev so it works over
 * http://localhost. Mirrors the CSRF / visitor-id cookie naming in `proxy.ts`.
 */
export const LANDING_VARIANT_COOKIE = isProduction ? "__Host-liq_lv" : "__liq_lv";

/**
 * Request header `proxy.ts` sets so `app/page.tsx` renders the correct arm on
 * the same request that mints the cookie (see module doc above).
 */
export const LANDING_VARIANT_HEADER = "x-landing-variant";

/** Type guard for a raw cookie/header/string value. */
export function isLandingVariant(value: string | null | undefined): value is LandingVariant {
  return (
    value === "control" ||
    value === "white" ||
    value === "white_prev" ||
    value === "white_card" ||
    value === "white_video" ||
    value === "video" ||
    value === "pain_point" ||
    value === "pain_point_c" ||
    value === "lp_shown" ||
    value === "lp_skipped" ||
    value === "lp_wizard_skipped"
  );
}

/**
 * The running test's versions, in reading order (the control first), dealt evenly. Every other
 * value is history, valid on stored rows and for `?variant=`; `pain_point_c` is also what crawlers
 * get, and everyone while the test's switch is off (proxy.ts).
 */
export const LANDING_VARIANT_ARMS = [
  "lp_shown",
  "lp_skipped",
  "lp_wizard_skipped",
] as const satisfies readonly LandingVariant[];

/** The running test's versions that go straight to the survey, past the landing page. */
export function skipsLandingPage(
  value: string | null | undefined
): value is "lp_skipped" | "lp_wizard_skipped" {
  return value === "lp_skipped" || value === "lp_wizard_skipped";
}

/**
 * The way back to the page for who skipped it: our logo on the survey, and its "Return to site".
 * `lp=skipped` tells proxy.ts that the page was asked for, however a browser loads it again.
 */
export const SKIPPED_WAY_BACK = "/?lp=skipped";

/** Whether a stored value is a version of the running test: a cookie holding any other is dealt again. */
export function isLiveLandingArm(
  value: string | null | undefined
): value is (typeof LANDING_VARIANT_ARMS)[number] {
  return (LANDING_VARIANT_ARMS as readonly string[]).includes(value ?? "");
}

/**
 * Normalize any raw value to a variant. Defaults to `"white"`: it renders the question-card
 * page, and it is NOT a live arm, so an absent or unrecognised value is never credited to
 * either side of the test. Defaulting to a live arm would hand every buyer without a cookie
 * (checkout-session's Stripe metadata) to that arm.
 */
export function normalizeLandingVariant(value: string | null | undefined): LandingVariant {
  return isLandingVariant(value) ? value : "white";
}
