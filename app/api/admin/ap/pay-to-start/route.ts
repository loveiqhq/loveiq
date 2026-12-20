import { NextResponse } from "next/server";

import { fetchFacts } from "@features/admin/server/ap/facts";
import { parseFilters } from "@features/admin/server/ap/filters";
import {
  buildPriceTest,
  GATE_PRICE_FROM,
  PICKER_TEST,
  PRICE_TEST,
  readPriceTestChoices,
  readPriceTestRows,
} from "@features/admin/server/ap/gate-price-test";
import { buildGateTest, readGateTestRows } from "@features/admin/server/ap/gate-reveal-test";
import { ALL, subsIn } from "@features/admin/server/ap/metrics";
import {
  BEFORE_PAYWALL,
  buildPayToStart,
  fetchAdsByLanding,
  fetchPayToStartRecords,
  funnelAndPaywall,
  payToStartPrices,
} from "@features/admin/server/ap/pay-to-start";
import { readGateSeen } from "@features/admin/server/ap/gate-seen";
import { apGuard, NO_STORE } from "@features/admin/server/ap/route-guard";
import { GATE_REVEAL_END_AT, GATE_REVEAL_START_AT } from "@shared/experiments/gateRevealArm";
import { reportingDay } from "@shared/time/reporting-day";
import logger from "@shared/observability/logger";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * AP-Analytics, Assessment A · Funnel and paywall (the Pay to start page, renamed by Marcus on
 * 19 Nov 2026): the paywall tests on top (the running Choose your price test, #1015, and #13
 * before it, as AP › Payment builds them; #11, ended), and the free funnel before the paywall
 * (BEFORE_PAYWALL) beside the pre-unlock page's funnel over the range.
 */
export async function GET(request: Request) {
  const admin = await apGuard(request, { bucket: "admin-ap-pay-to-start" });
  if (admin instanceof NextResponse) return admin;

  const today = reportingDay(new Date());
  const filters = parseFilters(new URL(request.url).searchParams, today);

  const before = parseFilters(
    { period: "custom", from: BEFORE_PAYWALL.from, to: BEFORE_PAYWALL.to },
    today
  );
  // #11's halves only for a range that reaches its days; the price tests' from the first day
  // either could stamp a survey, as AP › Payment reads them. Both read who saw the page.
  const revealOn =
    filters.to >= reportingDay(new Date(GATE_REVEAL_START_AT)) &&
    filters.from <= reportingDay(new Date(GATE_REVEAL_END_AT));
  const priceOn = filters.to >= GATE_PRICE_FROM;
  // Each test's section says so when its read fails, and the page still loads.
  const orNull = <T>(read: Promise<T | null>, what: string) =>
    read.catch((err: unknown) => {
      logger.warn({ err }, `AP funnel and paywall: ${what} could not be read`);
      return null;
    });
  try {
    const [
      facts,
      records,
      ads,
      beforeFacts,
      beforeRecords,
      beforeAds,
      gateRows,
      gateSeen,
      priceRows,
      priceChoices,
    ] = await Promise.all([
      fetchFacts(filters.from, filters.to),
      fetchPayToStartRecords(filters),
      fetchAdsByLanding(filters.from, filters.to),
      fetchFacts(before.from, before.to),
      fetchPayToStartRecords(before),
      fetchAdsByLanding(before.from, before.to),
      revealOn ? orNull(readGateTestRows(filters.from), "#11's halves") : null,
      revealOn || priceOn
        ? orNull(readGateSeen(filters.from), "the pre-unlock page's viewers")
        : null,
      priceOn
        ? orNull(readPriceTestRows(GATE_PRICE_FROM, filters.to), "the price tests' halves")
        : null,
      priceOn ? orNull(readPriceTestChoices(filters.from), "the price tests' picks") : null,
    ]);
    const prices = payToStartPrices();
    const range = { from: filters.from, to: filters.to, today, prices };
    // As on AP › Payment, over every free finisher: this page's filters are fixed.
    const subs = subsIn(facts, ALL);
    const tested = { subs, gateSeen, blocked: null, from: filters.from, to: filters.to };
    const priced = { ...tested, rows: priceRows, choices: priceChoices };
    return NextResponse.json(
      funnelAndPaywall(
        buildPayToStart({ ...records, facts, ads, ...range }),
        buildPayToStart({
          ...beforeRecords,
          facts: beforeFacts,
          ads: beforeAds,
          ...range,
          from: before.from,
          to: before.to,
        }),
        {
          gateTest: buildGateTest({ ...tested, rows: gateRows }),
          pickerTest: buildPriceTest(PICKER_TEST, priced),
          priceTest: buildPriceTest(PRICE_TEST, priced),
        }
      ),
      { headers: NO_STORE }
    );
  } catch (err) {
    logger.error({ err }, "AP funnel and paywall failed");
    return NextResponse.json(
      { error: "Unable to load the funnel and paywall page." },
      { status: 500 }
    );
  }
}
