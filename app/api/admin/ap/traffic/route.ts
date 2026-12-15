import { NextResponse } from "next/server";

import { fetchAdsSplit } from "@features/admin/server/ap/ads";
import { allTrafficBlocked, splitBlocked } from "@features/admin/server/ap/common";
import { AI_SOURCES, fetchFactsFor } from "@features/admin/server/ap/facts";
import {
  fetchInfluencerClicks,
  fetchInfluencerLinks,
  fetchInfluencerSpend,
} from "@features/admin/server/ap/influencers";
import { liveRows } from "@features/admin/server/ap/google-live";
import {
  beforeData,
  comparisonRange,
  grainOf,
  parseFilters,
} from "@features/admin/server/ap/filters";
import { ageMatched, sameAge, spendBlocked } from "@features/admin/server/ap/metrics";
import {
  fetchGlossary,
  fetchSearchAiLandings,
  fetchSessionGroups,
  fetchVisitAudience,
  markVisitors,
  postHogFailed,
} from "@features/admin/server/ap/posthog";
import { fetchVisitNetworks } from "@features/admin/server/ap/networks";
import { apGuard, NO_STORE } from "@features/admin/server/ap/route-guard";
import { fetchRobotFetches, fetchVisitReferrals } from "@features/admin/server/ap/search-ai";
import { buildTraffic, type AdsBy } from "@features/admin/server/ap/traffic";
import { freeAdsOnly } from "@features/admin/server/ap/pay-to-start";
import { adCostByDay } from "@features/brain/server/ingest/analytics";
import { readInitialUnlockGateSwitch } from "@features/report/server/initialGateState";
import { reportingDay } from "@shared/time/reporting-day";
import logger from "@shared/observability/logger";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** AP-Analytics, Assessment A · Traffic: every source, campaign and keyword, and what it brings. */
export async function GET(request: Request) {
  const admin = await apGuard(request, { bucket: "admin-ap-traffic" });
  if (admin instanceof NextResponse) return admin;

  const now = new Date();
  const today = reportingDay(now);
  const filters = parseFilters(new URL(request.url).searchParams, today);
  const cmp = comparisonRange(filters);
  // PostHog's visits are split over all traffic: under a narrowing filter they aren't read.
  const posthogOff = splitBlocked(filters) !== null;
  // Google Ads' spend per device and per country, where its spend applies to the rows. Under
  // "Free survey" it is read too: the page shows it only when the spend is the free survey's.
  const adsByOn =
    spendBlocked({ ...filters, funnel: "all" }) === null &&
    (filters.source === "all" || filters.source === "google_ads");
  // "Free survey" sells the Initial plan only through the pre-unlock page: its switch, for the
  // pre-unlock columns (null when it can't be read, and the tables say so).
  const gateRead =
    filters.funnel === "free"
      ? readInitialUnlockGateSwitch().catch(() => null)
      : Promise.resolve(null);

  // The AI influencer pilot: its short links' clicks and the spend recorded for it, read beside
  // the rest. A failed read leaves its columns blank and says so; the page still loads.
  const influencerReads = Promise.all([
    fetchInfluencerLinks().catch((err: unknown) => {
      logger.warn({ err }, "AP traffic: short links unavailable");
      return null;
    }),
    fetchInfluencerSpend(filters.from, filters.to).catch((err: unknown) => {
      logger.warn({ err }, "AP traffic: influencer spend unavailable");
      return null;
    }),
    fetchInfluencerClicks(filters.from, filters.to).catch((err: unknown) => {
      logger.warn({ err }, "AP traffic: short-link clicks by day unavailable");
      return null;
    }),
  ]);

  // Search & AI, the glossary and Networks are of all traffic: under a narrowing filter they are
  // blank, so nothing is read. Each read fails alone (its part says so); the page still loads.
  const allOff = allTrafficBlocked(filters) !== null;
  const searchAiReads = allOff
    ? null
    : Promise.all([
        fetchVisitReferrals(filters.from, filters.to, [...AI_SOURCES]).catch((err: unknown) => {
          logger.warn({ err }, "AP traffic: visit referrers unavailable");
          return null;
        }),
        fetchRobotFetches(filters.from, filters.to).catch((err: unknown) => {
          logger.warn({ err }, "AP traffic: AI robot fetches unavailable");
          return null;
        }),
        fetchSearchAiLandings(filters.from, filters.to, [...AI_SOURCES]).catch(postHogFailed),
        fetchGlossary(filters.from, filters.to).catch(postHogFailed),
        Promise.resolve(liveRows("search_console_query_daily", filters.from, filters.to))
          .then((rows) => (rows ? { rows } : { why: "Search Console could not be read." }))
          .catch((err: unknown) => {
            logger.warn({ err }, "AP traffic: Search Console unavailable");
            return { why: "Search Console could not be read just now." };
          }),
        fetchVisitNetworks(filters.from, filters.to).catch((err: unknown) => {
          logger.warn({ err }, "AP traffic: visit networks unavailable");
          return null;
        }),
      ]);

  try {
    const [facts, previousRaw, ad, sessions, audience, ads, adsBy] = await Promise.all([
      fetchFactsFor(filters.from, filters.to, filters),
      cmp && !beforeData(cmp) ? fetchFactsFor(cmp.from, cmp.to, filters) : Promise.resolve(null),
      // "Free survey": the account's spend is the free survey's when no ad landed on a
      // pay-to-start page (freeAdsOnly); its reason otherwise.
      Promise.all([
        adCostByDay(),
        filters.funnel === "free"
          ? freeAdsOnly(cmp && cmp.from < filters.from ? cmp.from : filters.from, filters.to)
          : null,
      ]).then(([cost, freeAds]) => ({ ...cost, freeAds })),
      posthogOff
        ? Promise.resolve(null)
        : fetchSessionGroups(filters.from, filters.to, grainOf(filters.from, filters.to)).catch(
            postHogFailed
          ),
      posthogOff
        ? Promise.resolve(null)
        : fetchVisitAudience(filters.from, filters.to).catch(postHogFailed),
      fetchAdsSplit(filters.from, filters.to),
      adsByOn
        ? Promise.all([
            liveRows("device_daily", filters.from, filters.to)!,
            liveRows("geo_daily", filters.from, filters.to)!,
          ]).then(
            ([device, geo]): AdsBy => ({ ok: true, device, geo }),
            (err: unknown): AdsBy => {
              logger.warn({ err }, "AP traffic: Google Ads per device and country unavailable");
              return { ok: false, error: "Google Ads could not be read just now." };
            }
          )
        : Promise.resolve(null),
    ]);
    // New or returning for every finisher, for that breakdown; unknown when PostHog fails.
    await markVisitors(facts.subs, (s) => s.startAt).catch((err: unknown) => {
      logger.warn({ err }, "AP traffic: new or returning unavailable");
    });
    // The earlier period at the same age, so "so far" purchases compare like with like.
    const previous = previousRaw ? ageMatched(previousRaw, sameAge(facts, previousRaw, now)) : null;
    const [shortLinks, influencerSpend, influencerClicks] = await influencerReads;
    const [visitLog, robots, landings, glossary, searchConsole, networks] =
      (await searchAiReads) ?? [];
    return NextResponse.json(
      buildTraffic({
        facts,
        previous,
        ad,
        filters,
        today,
        now,
        sessions,
        audience,
        ads,
        adsBy,
        gateOn: await gateRead,
        shortLinks,
        influencerSpend,
        influencerClicks,
        visitLog,
        robots,
        landings,
        glossary,
        searchConsole,
        networks,
      }),
      { headers: NO_STORE }
    );
  } catch (err) {
    logger.error({ err }, "AP traffic failed");
    return NextResponse.json({ error: "Unable to load the traffic page." }, { status: 500 });
  }
}
