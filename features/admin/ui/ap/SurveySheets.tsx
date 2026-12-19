"use client";

import type { Table } from "@features/admin/server/ap/common";
import { fmt, lowerFirst } from "@features/admin/server/ap/format";
import { AP_SHEET_IDS, isMicroRewardSheet } from "@features/admin/server/ap/sheet-days";
import type { QuestionRow } from "@features/admin/server/ap/survey";
import type { SurveyPayload } from "@features/admin/server/ap/survey-page";
import { MICRO_REWARDS_REPLACE } from "@features/survey/survey2/microRewards";

import { Info } from "./field-info";
import { AllTraffic, Card, SectionHead, StatBox, TileGrid } from "./kit";
import {
  SHEET_BADGE_BG,
  SHEET_NAMES,
  sheetBounce,
  sheetConversion,
  sheetNumber,
  sheetSpots,
  sheetsShown,
  sheetStatus,
  tapConversion,
} from "./sheets";
import { isRewardsOrder, sheetsOrder, sheetsRunsWords, type SurveyOrder } from "./surveyOrders";
import { overFive } from "./SurveyTimeDrop";

/** The table's columns, as drawn: badge and name, where it sits, then the four figures. */
const GRID = "minmax(220px,2fr) minmax(220px,2fr) 88px 104px 104px 120px";

/**
 * Mark's Sheets section (Survey copy board, 17–18 Nov 2026), above the core demographics: the
 * sheets between the questions, each with how many it opened for, how many left the survey on
 * it, how long it stays open and, for those with something to tap, their conversion. From the
 * sheets' own events in PostHog; where each sits is the order picked above. Mark's micro-rewards
 * follow them, listed from their switch's first switch-on, and stay out of the tiles: those are
 * the sheets'.
 */
export default function SheetsSection({
  data,
  rows,
  order,
}: {
  data: SurveyPayload;
  /** The question funnel's rows in the order picked, for where each sheet sits. */
  rows: QuestionRow[];
  /** That order: the sheets' figures are its runs', as the funnel's are. */
  order: SurveyOrder;
}) {
  const { on, seen, from } = data.sheets;
  const shown = sheetsShown(data);
  const spots = new Map(sheetSpots(rows, order, shown).map((s) => [s.id, s]));
  const asked = rows.filter((r) => r.n > 0);
  const figures = seen?.ok ? (seen.value[sheetsOrder(order)] ?? null) : null;
  // Without the questions (their read failed) there is nothing to place a sheet against.
  const placed = asked.length > 0;
  const all = figures?.all;
  const taps = tapConversion(figures?.bySheet);
  return (
    <Card id="sheets" labelledBy="h-sheets">
      <SectionHead
        id="h-sheets"
        title="Sheets"
        info="survey.sheets"
        // Which runs these are, when the range has both orders: the funnel's pick, two sections up
        // (review, 22 Nov 2026).
        // More than one order in the range, or the questions unread (the order is then the page's pick).
        description={sheetsRunsWords(order, data.questions)}
      />
      <AllTraffic
        note={
          data.narrowed &&
          "The sheets count all traffic whatever the filters: they are read from PostHog, while the filters narrow the survey runs in our database."
        }
      />
      {seen === null ? (
        <p className="m-0 text-sm text-ap-muted">
          The first sheet went live on 16 Nov 2026: pick a range that reaches that day.
        </p>
      ) : !seen.ok ? (
        <p className="m-0 text-sm text-ap-bad-ink">{seen.error}</p>
      ) : (
        <>
          <TileGrid min={180}>
            <StatBox
              stat={{
                label: "Sheets in the survey",
                unit: "count",
                value: on ? on.filter((id) => !isMicroRewardSheet(id)).length : null,
                info: "survey.sheetsOn",
              }}
            />
            <StatBox
              stat={{
                label: "Bounce rate",
                unit: "pct",
                value: sheetBounce(all),
                info: "survey.sheetBounce",
              }}
            />
            <StatBox
              stat={{
                label: "Median time",
                unit: "mmss",
                value: all?.medianMs ?? null,
                info: "survey.sheetTime",
              }}
            />
            <StatBox
              stat={{
                label: "Conversion",
                unit: "pct",
                value: taps.rate,
                info: "survey.sheetConversion",
                note: figures ? clicks(taps.taps) : undefined,
              }}
            />
          </TileGrid>
          {from && (
            <p className="m-0 text-xs text-ap-muted">
              Read from {from}, when the first sheet went live.
            </p>
          )}
          <div className="overflow-x-auto rounded-[14px] border border-ap-line">
            <div role="table" aria-label="Sheets between the questions" style={{ minWidth: 900 }}>
              <div role="row" className="grid bg-ap-ground" style={{ gridTemplateColumns: GRID }}>
                <Head label="Sheet" />
                <Head label="Where it sits" />
                <Head label="Saw it" info="survey.sheetSaw" right />
                <Head label="Bounce rate" info="survey.sheetBounce" right />
                <Head label="Median time" info="survey.sheetTime" right />
                <Head label="Conversion" info="survey.sheetConversion" right />
              </div>
              {AP_SHEET_IDS.filter(shown).map((id) => {
                const meta = SHEET_NAMES[id];
                const f = figures?.bySheet[id];
                const spot = spots.get(id);
                const q = spot ? asked[spot.q] : undefined;
                const bounce = sheetBounce(f);
                const status = sheetStatus(id, on);
                return (
                  <div
                    key={id}
                    role="row"
                    className="grid items-center border-t border-ap-line bg-white"
                    style={{ gridTemplateColumns: GRID }}
                  >
                    <span
                      role="rowheader"
                      title={meta.kind}
                      className="flex items-center gap-2.5 px-3 py-2.5"
                    >
                      <SheetBadge n={sheetNumber(id)} />
                      <span className="flex flex-col gap-px">
                        <span className="text-[13px] font-bold leading-snug text-ap-ink">
                          {meta.name}
                        </span>
                        {status && <span className="text-[11px] text-ap-muted">{status}</span>}
                      </span>
                    </span>
                    <span role="cell" className="flex flex-col gap-px px-3 py-2.5">
                      <span className="text-xs font-bold uppercase tracking-[0.06em] text-ap-plum">
                        {spot ? spot.where : placed ? "Not in this order" : "—"}
                      </span>
                      <span className="text-[11px] leading-snug text-ap-muted">
                        {q
                          ? `${q.id} · ${q.text}`
                          : !placed
                            ? ""
                            : isMicroRewardSheet(id)
                              ? "Shown only to the runs with micro-rewards, picked in the Question funnel."
                              : isRewardsOrder(order) && id === MICRO_REWARDS_REPLACE
                                ? "Not shown with micro-rewards: Micro-Reward 3 shows 02004's answers instead."
                                : "Its question is not asked here, or comes too early: it never opens."}
                      </span>
                    </span>
                    <span role="cell" className="px-3 py-2.5 text-right text-[13px] tabular-nums">
                      {fmt("count", f ? f.saw : 0)}
                    </span>
                    <span
                      role="cell"
                      className={`px-3 py-2.5 text-right text-[13px] tabular-nums ${overFive(bounce) ? "font-bold text-ap-bad" : "text-ap-body"}`}
                    >
                      {fmt("pct", bounce)}
                    </span>
                    <span role="cell" className="px-3 py-2.5 text-right text-[13px] tabular-nums">
                      {fmt("mmss", f?.medianMs ?? null)}
                    </span>
                    <span role="cell" className="flex flex-col items-end gap-px px-3 py-2.5">
                      {meta.tap ? (
                        <>
                          <span className="text-[13px] font-semibold tabular-nums">
                            {fmt("pct", sheetConversion(f))}
                          </span>
                          <span className="text-[11px] text-ap-muted">
                            {clicks(f?.ticked ?? 0)}
                          </span>
                        </>
                      ) : (
                        <span className="text-[13px] text-ap-muted">—</span>
                      )}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        </>
      )}
    </Card>
  );
}

/**
 * The section's table for the page's CSV, one order's runs: a row per sheet in Mark's order, with
 * where it sits and the figures the table shows, as numbers, then every sheet together (the tiles).
 */
export function sheetsCsvTable(
  data: SurveyPayload,
  rows: QuestionRow[],
  order: SurveyOrder
): Table {
  const figures = data.sheets.seen?.ok ? data.sheets.seen.value[sheetsOrder(order)] : null;
  const asked = rows.filter((r) => r.n > 0);
  const shown = sheetsShown(data);
  const spots = new Map(sheetSpots(rows, order, shown).map((s) => [s.id, s]));
  const on = data.sheets.on;
  const all = figures?.all;
  const taps = tapConversion(figures?.bySheet);
  return {
    columns: [
      { label: "Sheet", unit: "text" },
      { label: "Where it sits", unit: "text" },
      { label: "Saw it", unit: "count" },
      { label: "Bounce rate", unit: "pct" },
      { label: "Median time", unit: "mmss" },
      { label: "Conversion", unit: "pct" },
      { label: "Clicks", unit: "count" },
    ],
    rows: [
      ...AP_SHEET_IDS.filter(shown).map((id) => {
        const f = figures?.bySheet[id];
        const spot = spots.get(id);
        const tap = SHEET_NAMES[id].tap === true;
        const status = sheetStatus(id, on);
        const n = sheetNumber(id);
        return {
          label: `${n === null ? "" : `${n} · `}${SHEET_NAMES[id].name}${status ? ` (${lowerFirst(status)})` : ""}`,
          values: [
            spot
              ? `${spot.where} · ${asked[spot.q]!.id}`
              : asked.length
                ? "Not in this order"
                : null,
            f ? f.saw : 0,
            sheetBounce(f),
            f?.medianMs ?? null,
            tap ? sheetConversion(f) : null,
            tap ? (f?.ticked ?? 0) : null,
          ],
        };
      }),
      // The section's tiles: every sheet together (never the micro-rewards), and the Conversion
      // tile (the State of Desire and miss-out sheets' taps; the upsell's conversion is its own
      // row's).
      {
        label: "All sheets",
        values: [
          null,
          all?.saw ?? 0,
          sheetBounce(all),
          all?.medianMs ?? null,
          taps.rate,
          figures ? taps.taps : null,
        ],
      },
    ],
  };
}

/** "1 click", "3 clicks". */
export const clicks = (n: number) => `${fmt("count", n)} ${n === 1 ? "click" : "clicks"}`;

/**
 * A sheet's number in a small round badge, as on the charts and in the funnel. A micro-reward has
 * none: its place is kept, so the names stay in line.
 */
export function SheetBadge({ n }: { n: number | null }) {
  if (n === null) return <span aria-hidden="true" className="h-[22px] w-[22px] flex-none" />;
  return (
    <span
      aria-hidden="true"
      className={`flex h-[22px] w-[22px] flex-none items-center justify-center rounded-full ${SHEET_BADGE_BG} text-[11px] font-bold text-white`}
    >
      {n}
    </span>
  );
}

function Head({ label, info, right = false }: { label: string; info?: string; right?: boolean }) {
  return (
    <span
      role="columnheader"
      className={`px-3 py-2.5 text-[11px] font-bold uppercase tracking-[0.08em] text-ap-muted ${right ? "text-right" : ""}`}
    >
      {label}
      {info && (
        <>
          {" "}
          <Info k={info} label={label} />
        </>
      )}
    </span>
  );
}
