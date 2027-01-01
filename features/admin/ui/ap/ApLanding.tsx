"use client";

import { useMemo, useState } from "react";

import { rangeLabel } from "@features/admin/server/ap/filters";
import { EMPTY, fmt } from "@features/admin/server/ap/format";
import type {
  ArmRow,
  ArmStatus,
  LandingCounts,
  LandingPayload,
  PayFirstRow,
  VideoStep,
  VideoStepKey,
} from "@features/admin/server/ap/landing";
import type { Table, Tile } from "@features/admin/server/ap/common";
import { useAdminFetch } from "@features/admin/ui/hooks/useAdminFetch";
import { skipsLandingPage } from "@shared/experiments/landingVariant";

import ApFilterBar from "./ApFilterBar";
import { exportTables } from "./csv";
import { Info, type Worked } from "./field-info";
import { bucketTitles, ROW_HOVER, useRowTip, type TipRow } from "./hover";
import {
  AllTraffic,
  Bar,
  BlackButton,
  Busy,
  Card,
  DataTable,
  Failed,
  FilterIcon,
  ICON_BTN,
  InfoLabel,
  KpiTileV2,
  Loading,
  PageHeader,
  RangeLine,
  SectionHead,
  SortIcon,
  STANDING,
  standingOf,
  StatBox,
  TileGrid,
  useHashScroll,
} from "./kit";
import { useApFilters } from "./useApFilters";

const STATUS: Record<ArmStatus, string> = {
  Running: "bg-ap-purple/10 text-ap-violet",
  Winner: "bg-ap-good/10 text-ap-good-ink",
  Ended: "bg-ap-track text-ap-muted",
  Paused: "bg-ap-track text-ap-muted",
};

type MetricKey =
  | "visits"
  | "startCvr"
  | "submitCvr"
  | "preCvr"
  | "fullCvr"
  | "perVisit"
  | "bounce"
  | "medianSeconds";

/** The heat columns: unit, whether lower is better, and their info cards. */
const COLUMNS: Array<{
  key: MetricKey;
  label: string;
  heat: boolean;
  lower?: boolean;
  info: string;
}> = [
  { key: "visits", label: "Visits", heat: false, info: "landing.visits" },
  { key: "startCvr", label: "Start CVR", heat: true, info: "landing.arm-start-cvr" },
  { key: "submitCvr", label: "Submit CVR", heat: true, info: "landing.arm-submit-cvr" },
  { key: "preCvr", label: "Pre-unlock CVR", heat: true, info: "landing.arm-pre-cvr" },
  { key: "fullCvr", label: "Full-unlock CVR", heat: true, info: "landing.arm-full-cvr" },
  { key: "perVisit", label: "€ / visit", heat: true, info: "landing.arm-rev-visit" },
  { key: "bounce", label: "Bounce", heat: true, lower: true, info: "landing.bounce" },
  // A median: the average is many times the typical visit (tabs left open), so it is in the export only.
  { key: "medianSeconds", label: "Median time", heat: true, info: "landing.median-time" },
];

function cell(key: MetricKey, v: number | null): string {
  if (key === "visits") return fmt("count", v);
  if (key === "perVisit") return fmt("eur3", v);
  if (key === "medianSeconds") return fmt("mmss", v === null ? null : v * 1000);
  return fmt("pct", v);
}

/** A cell's number as it reads ("5.4%" is 5.4, "5 s" is 5, "1:05" is 65): the design shades what it shows. */
function shown(text: string): number {
  const [m, s] = text.replace(/[^0-9.:]/g, "").split(":");
  return s === undefined ? Number(m) : Number(m) * 60 + Number(s);
}

/**
 * Each test's lowest and highest value as shown, per column: a test's versions are shaded
 * against each other, never against another test's, which ran on other days.
 */
function spans(
  rows: ArmRow[],
  columns: Array<(r: ArmRow) => number | null>
): Map<string, Array<[number, number] | null>> {
  return new Map(
    [...new Set(rows.map((r) => r.testKey))].map((key) => {
      const mine = rows.filter((r) => r.testKey === key);
      return [
        key,
        columns.map((value) => {
          const vs = mine.map(value).filter((v): v is number => v !== null);
          return vs.length ? [Math.min(...vs), Math.max(...vs)] : null;
        }),
      ];
    })
  );
}

/** Shaded from best (green) to worst (red) among a test's rows, as the design shades it. */
function heat(t: number) {
  const bg =
    t >= 0.5
      ? `rgba(46,125,91,${((t - 0.5) * 0.36).toFixed(3)})`
      : `rgba(214,50,0,${((0.5 - t) * 0.28).toFixed(3)})`;
  const strong = t >= 0.85 || t <= 0.15;
  return {
    background: bg,
    color: t >= 0.85 ? "#1f5c42" : t <= 0.15 ? "#a62700" : "#161021",
    fontWeight: strong ? 700 : 500,
  };
}

function TestsTable({ data }: { data: LandingPayload }) {
  const [sort, setSort] = useState<{ key: MetricKey; dir: 1 | -1 } | null>(null);
  const [filtering, setFiltering] = useState(false);
  const [testFilter, setTestFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState<"all" | ArmStatus>("all");
  const tests = [...new Set(data.rows.map((r) => r.testKey))];
  // A test chosen for an earlier range, and gone from this one, filters nothing.
  const test = tests.includes(testFilter) ? testFilter : "all";
  const rows = useMemo(() => {
    const kept = data.rows.filter(
      (r) =>
        (test === "all" || r.testKey === test) &&
        (statusFilter === "all" || r.status === statusFilter)
    );
    if (!sort) return kept;
    return [...kept].sort((a, b) => {
      const x = a[sort.key];
      const y = b[sort.key];
      if (x === null) return 1;
      if (y === null) return -1;
      return (x - y) * sort.dir;
    });
  }, [data.rows, sort, test, statusFilter]);
  // Each test's versions shaded against each other, among the rows the filters leave.
  const ranges = useMemo(
    () =>
      spans(
        rows,
        COLUMNS.map((c) => (r: ArmRow) => {
          const v = r[c.key];
          return v === null ? null : shown(cell(c.key, v));
        })
      ),
    [rows]
  );
  const filterButton = (label: string) => (
    <button
      type="button"
      aria-label={`Filter ${label}`}
      aria-expanded={filtering}
      onClick={() => setFiltering(!filtering)}
      className={`${ICON_BTN} ${
        filtering || test !== "all" || statusFilter !== "all" ? "text-ap-violet" : "text-ap-muted"
      }`}
    >
      <FilterIcon />
    </button>
  );
  // The design's columns: on a phone the test and status leave part of Visits in view.
  const gtc = "minmax(200px, 2fr) minmax(90px, 0.8fr) repeat(8, minmax(84px, 1fr))";
  return (
    <Card id="tests" labelledBy="h-tests">
      <SectionHead
        id="h-tests"
        title="Tests and variants"
        info="landing.tests"
        description="Each test's versions are shaded against each other, from best (green) to worst (red). Lower is better for bounce."
      />
      {filtering && data.rows.length > 0 && (
        <div className="flex flex-wrap items-center gap-3 text-xs font-semibold text-ap-body">
          <label className="flex items-center gap-2">
            Test
            <select
              value={test}
              onChange={(e) => setTestFilter(e.target.value)}
              className="min-h-9 rounded-full border border-ap-line bg-white px-3 text-[13px] text-ap-ink"
            >
              <option value="all">All tests</option>
              {tests.map((k) => (
                <option key={k} value={k}>
                  {data.rows.find((r) => r.testKey === k)?.test ?? k}
                </option>
              ))}
            </select>
          </label>
          <label className="flex items-center gap-2">
            Status
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as "all" | ArmStatus)}
              className="min-h-9 rounded-full border border-ap-line bg-white px-3 text-[13px] text-ap-ink"
            >
              <option value="all">All</option>
              <option value="Running">Running</option>
              <option value="Winner">Winner</option>
              <option value="Ended">Ended</option>
              <option value="Paused">Paused</option>
            </select>
          </label>
        </div>
      )}
      {data.rows.length === 0 ? (
        <p className="m-0 text-sm text-ap-muted">No landing test ran in this range.</p>
      ) : (
        // A keyboard reaches what scrolls, as on the page's other tables.
        <div
          tabIndex={0}
          role="region"
          aria-label="Landing tests and variants, scrolls sideways"
          className="overflow-x-auto rounded-[14px] border border-ap-line"
        >
          <div role="table" aria-label="Landing tests and variants" style={{ minWidth: 1040 }}>
            {/* A heading's icons wrap under its words when the column is narrow, never into the
                column beside it. */}
            <div role="row" className="grid bg-ap-ground" style={{ gridTemplateColumns: gtc }}>
              <span
                role="columnheader"
                className="flex flex-wrap items-center gap-1 px-3.5 py-2.5 text-[11px] font-bold uppercase tracking-[0.08em] text-ap-muted"
              >
                Test · variant
                {filterButton("Test · variant")}
              </span>
              <span
                role="columnheader"
                className="flex flex-wrap items-center gap-1 px-3.5 py-2.5 text-[11px] font-bold uppercase tracking-[0.08em] text-ap-muted"
              >
                Status
                {filterButton("Status")}
              </span>
              {COLUMNS.map((c) => (
                <span
                  key={c.key}
                  role="columnheader"
                  aria-sort={
                    sort?.key === c.key ? (sort.dir === 1 ? "ascending" : "descending") : "none"
                  }
                  className="flex flex-wrap items-center justify-end gap-1 px-3.5 py-2.5 text-right text-[11px] font-bold uppercase tracking-[0.08em] text-ap-muted"
                >
                  {c.label}
                  <Info k={c.info} label={c.label} />
                  <button
                    type="button"
                    aria-label={`Sort by ${c.label}`}
                    onClick={() =>
                      setSort((s) =>
                        s?.key === c.key
                          ? { key: c.key, dir: s.dir === 1 ? -1 : 1 }
                          : { key: c.key, dir: -1 }
                      )
                    }
                    className={`${ICON_BTN} ${sort?.key === c.key ? "text-ap-violet" : "text-ap-muted"}`}
                  >
                    <SortIcon dir={sort?.key === c.key ? sort.dir : null} />
                  </button>
                </span>
              ))}
            </div>
            {rows.length === 0 && (
              <p className="m-0 border-t border-ap-line px-3.5 py-3 text-sm text-ap-muted">
                No variant matches the filters.
              </p>
            )}
            {rows.map((r) => (
              <div
                key={`${r.testKey}-${r.arm}`}
                role="row"
                className={`grid items-center border-t border-ap-line ${tests.indexOf(r.testKey) % 2 ? "bg-white" : "bg-[#fcfbfe]"}`}
                style={{ gridTemplateColumns: gtc }}
              >
                <span role="cell" className="flex min-w-0 flex-col gap-0.5 px-3.5 py-2.5">
                  <span className="text-sm font-semibold text-ap-ink">{r.test}</span>
                  <span className="text-xs text-ap-muted">{r.label}</span>
                </span>
                <span role="cell" className="flex items-center px-3.5 py-3">
                  <span
                    className={`rounded-full px-2.5 py-1 text-xs font-bold ${STATUS[r.status]}`}
                  >
                    {r.status}
                  </span>
                </span>
                {COLUMNS.map((c, i) => {
                  const v = r[c.key];
                  const text = cell(c.key, v);
                  const range = ranges.get(r.testKey)?.[i];
                  let style = {};
                  if (c.heat && v !== null && range) {
                    const [mn, mx] = range;
                    let t = mx === mn ? 0.5 : (shown(text) - mn) / (mx - mn);
                    if (c.lower) t = 1 - t;
                    style = heat(t);
                  }
                  return (
                    <span
                      key={c.key}
                      role="cell"
                      className={`flex items-center justify-end px-2.5 py-2 text-right text-sm tabular-nums ${v === null ? "text-ap-muted" : "text-ap-ink"}`}
                    >
                      <span className="rounded-lg px-2 py-1.5" style={style}>
                        {text}
                      </span>
                    </span>
                  );
                })}
              </div>
            ))}
          </div>
        </div>
      )}
      {/* Each test's number and state, dated, with what became of it. */}
      {data.tests.length > 0 && (
        <div className="flex flex-col gap-1.5 text-xs leading-relaxed text-ap-muted">
          {data.tests.map((t) => (
            <p key={t} className="m-0">
              {t}
            </p>
          ))}
        </div>
      )}
      {data.unread.length > 0 && (
        <div className="flex flex-col gap-1.5 text-xs leading-relaxed">
          {data.unread.map((u) => (
            <p key={u} className="m-0 text-ap-bad-ink">
              {u}
            </p>
          ))}
        </div>
      )}
    </Card>
  );
}

/**
 * Pay to start's two landing pages (the price before the survey), switched off on 27 Nov 2026:
 * each page's figures step by step, the better page green and the other red where higher is
 * better. "Saw the price" was no step on these pages: the price was on screen from the first
 * moment on every device, as the note under the table says.
 */
const PAY_FIRST_COLUMNS: Array<{
  label: string;
  info?: string;
  cell: (r: PayFirstRow) => string;
  value?: (r: PayFirstRow) => number | null;
}> = [
  { label: "Visitors", info: "landing.pf-visitors", cell: (r) => fmt("count", r.visitors) },
  { label: "Saw the price", cell: () => EMPTY },
  {
    label: "Started checkout",
    info: "landing.pf-checkout",
    cell: (r) => fmt("count", r.checkout),
    value: (r) => r.checkout,
  },
  {
    label: "Paid",
    info: "landing.pf-paid",
    cell: (r) => fmt("count", r.paid),
    value: (r) => r.paid,
  },
  {
    label: "Visitor → paid",
    info: "landing.pf-v2p",
    cell: (r) => fmt("pct", r.v2p),
    value: (r) => r.v2p,
  },
  // A count, not coloured: as drawn (the page with more buyers starts more surveys).
  { label: "Started survey", info: "landing.pf-started", cell: (r) => fmt("count", r.started) },
  {
    label: "Paid → completed",
    info: "landing.pf-p2c",
    cell: (r) => fmt("pct", r.p2c),
    value: (r) => r.p2c,
  },
];

/** What a cell's colour says on pay to start's two pages, for a screen reader and on hover. */
const PAGE_WORD = {
  best: "the better of the two pages",
  worst: "the worse of the two pages",
} as const;

function PayToStart({ data }: { data: LandingPayload }) {
  const gtc = "minmax(230px, 2fr) repeat(7, minmax(96px, 1fr))";
  const pf = data.payFirst;
  return (
    <Card id="pay-first" labelledBy="h-pay-first">
      <SectionHead
        id="h-pay-first"
        title="Pay to start (retired 27 Nov 2026)"
        description="Two landing pages that showed the price before the survey: the visitor paid first, then took the survey. Switched off on 27 Nov 2026, so these are the range's days up to then."
      />
      {pf && pf.rows.length === 0 ? null : pf ? (
        // `relative`: the cells' sr-only words are placed absolutely, and without a placed box
        // to hold them they widen the page on a phone.
        <div
          tabIndex={0}
          role="region"
          aria-label="Pay to start's pages, scrolls sideways"
          className="relative overflow-x-auto rounded-[14px] border border-ap-line"
        >
          <div role="table" aria-label="Pay to start's pages" className="min-w-[980px]">
            <div role="row" className="grid bg-ap-ground" style={{ gridTemplateColumns: gtc }}>
              <span
                role="columnheader"
                className="px-3 py-2.5 text-left text-[11px] font-bold uppercase tracking-[0.06em] text-ap-muted"
              >
                Landing page
              </span>
              {PAY_FIRST_COLUMNS.map((c) => (
                <span
                  key={c.label}
                  role="columnheader"
                  className="px-3 py-2.5 text-right text-[11px] font-bold uppercase tracking-[0.06em] text-ap-muted"
                >
                  {c.label}
                  {c.info && <Info k={c.info} label={c.label} />}
                </span>
              ))}
            </div>
            {pf.rows.map((r) => (
              <div
                key={r.key}
                role="row"
                className="grid border-t border-ap-line"
                style={{ gridTemplateColumns: gtc }}
              >
                <span role="rowheader" className="flex flex-col gap-0.5 px-3 py-2.5">
                  <span className="text-[13px] font-bold">{r.name}</span>
                  <span className="text-[11px] text-ap-muted">{r.sub}</span>
                </span>
                {PAY_FIRST_COLUMNS.map((c) => {
                  const tone = c.value
                    ? standingOf(pf.rows.map(c.value), c.value(r), "high")
                    : "plain";
                  return (
                    <span
                      key={c.label}
                      role="cell"
                      title={tone === "plain" ? undefined : PAGE_WORD[tone]}
                      className={`px-3 py-2.5 text-right text-[13px] tabular-nums ${STANDING[tone]}`}
                    >
                      {c.cell(r)}
                      {tone !== "plain" && <span className="sr-only"> ({PAGE_WORD[tone]})</span>}
                    </span>
                  );
                })}
              </div>
            ))}
          </div>
        </div>
      ) : (
        <p className="m-0 text-sm text-ap-muted">
          Pay to start&rsquo;s figures could not be read just now. Try again in a minute.
        </p>
      )}
      {pf && pf.rows.length > 0 && (
        <p className="m-0 text-xs text-ap-muted">
          Saw the price: the price was on screen from the first moment on every device (the card
          beside the text on a computer, the bar at the bottom on a phone), so it was no step of its
          own. Started survey: paying buyers whose survey saved an answer or was finished (recorded
          from 28 Oct 2026). Paid → completed: of the paying buyers, those who finished. Green is
          the better of the two pages in a column, red the other.
        </p>
      )}
      {(pf?.notes ?? []).map((x) => (
        <p key={x} className="m-0 text-xs text-ap-muted">
          {x}
        </p>
      ))}
    </Card>
  );
}

/** The design's engagement columns: Bounce, the median time, CTA clicks, then scroll depth. */
const ENG_COLUMNS: Array<{ label: string; info: string }> = [
  { label: "Bounce", info: "landing.bounce" },
  { label: "Median time", info: "landing.median-time" },
  { label: "CTA clicks", info: "landing.cta" },
  { label: "25%", info: "landing.scroll-25" },
  { label: "50%", info: "landing.scroll-50" },
  { label: "75%", info: "landing.scroll-75" },
  { label: "100%", info: "landing.scroll-100" },
];

/**
 * The all-pages row: every landing visit together, its time the median of every view (medians
 * don't average across versions), so never "Weighted average".
 */
const ALL_PAGES = "Every visit together · median time";

/** One row's values in those columns: shares 0..1, seconds for the time; null where unread. */
function engagementValues(r: ArmRow): Array<number | null> {
  return [r.bounce, r.medianSeconds, r.cta, ...(r.scroll ?? [null, null, null, null])];
}

/** As written on every row: rates with a tenth ("61.4%", "8.6%"), the time as "5 s". */
function engagementText(i: number, v: number | null): string {
  if (i === 1) return fmt("mmss", v === null ? null : v * 1000);
  return fmt("pct", v);
}

function EngagementTable({ data }: { data: LandingPayload }) {
  const rows = data.rows;
  // Each test's versions shaded against each other, best green to worst red; lower is better
  // for bounce.
  const ranges = spans(
    rows,
    ENG_COLUMNS.map((_, i) => (r: ArmRow) => {
      const v = engagementValues(r)[i];
      return v === null || v === undefined ? null : shown(engagementText(i, v));
    })
  );
  const e = data.engagement;
  const avg: Array<number | null> | null =
    e && e.ok
      ? [e.value.bounce, e.value.medianSeconds, e.value.cta, ...e.value.scroll.map((x) => x.share)]
      : null;
  const gtc = "minmax(220px, 2fr) repeat(7, minmax(80px, 1fr))";
  const tests = [...new Set(rows.map((r) => r.testKey))];
  // A version that skips the page has nothing to read on it, however many visits it has.
  const skipped = rows.some((r) => skipsLandingPage(r.arm));
  const unreadArms = rows.filter((r) => r.phSessions === null && !skipsLandingPage(r.arm)).length;
  return (
    <Card labelledBy="h-engage">
      <SectionHead
        id="h-engage"
        title="Engagement per landing page"
        info="landing.engagement"
        description="Bounce, time on page, CTA clicks and how far visitors scroll. Each test's versions are shaded against each other, from best (green) to worst (red)."
      />
      {rows.length === 0 && !avg ? (
        <p className="m-0 text-sm text-ap-muted">No landing test ran in this range.</p>
      ) : (
        <div
          tabIndex={0}
          role="region"
          aria-label="Engagement per landing page, scrolls sideways"
          className="overflow-x-auto rounded-[14px] border border-ap-line"
        >
          <div role="table" aria-label="Engagement per landing page" style={{ minWidth: 900 }}>
            <div
              role="row"
              className="grid border-b border-ap-line bg-white"
              style={{ gridTemplateColumns: gtc }}
            >
              <span role="columnheader" className="col-span-4 px-3 py-2" aria-hidden="true" />
              <span
                role="columnheader"
                className="col-span-4 border-l border-ap-line px-3 py-2 text-[11px] font-bold uppercase tracking-[0.08em] text-ap-plum"
              >
                Scroll depth reached
              </span>
            </div>
            <div role="row" className="grid bg-ap-ground" style={{ gridTemplateColumns: gtc }}>
              <span
                role="columnheader"
                className="px-3 py-2.5 text-left text-[11px] font-bold uppercase leading-[1.3] tracking-[0.06em] text-ap-muted"
              >
                Landing page · variant
              </span>
              {ENG_COLUMNS.map((c) => (
                <span
                  key={c.label}
                  role="columnheader"
                  className="flex items-center justify-end gap-1 px-3 py-2.5 text-right text-[11px] font-bold uppercase leading-[1.3] tracking-[0.06em] text-ap-muted"
                >
                  {c.label}
                  <Info k={c.info} label={c.label} />
                </span>
              ))}
            </div>
            {rows.map((r) => {
              const values = engagementValues(r);
              return (
                <div
                  key={`${r.testKey}-${r.arm}`}
                  role="row"
                  className={`grid border-t border-ap-line ${tests.indexOf(r.testKey) % 2 ? "bg-white" : "bg-[#fcfbfe]"}`}
                  style={{ gridTemplateColumns: gtc }}
                >
                  <span role="cell" className="flex min-w-0 flex-col gap-0.5 px-3 py-2.5">
                    <span className="text-[13px] font-bold text-ap-ink">{r.test}</span>
                    <span className="text-xs text-ap-muted">{r.label}</span>
                  </span>
                  {values.map((v, i) => {
                    const text = engagementText(i, v);
                    const range = ranges.get(r.testKey)?.[i];
                    let style = {};
                    if (v !== null && range) {
                      const [mn, mx] = range;
                      let t = mx === mn ? 0.5 : (shown(text) - mn) / (mx - mn);
                      if (i === 0) t = 1 - t;
                      style = heat(t);
                    }
                    return (
                      <span
                        key={ENG_COLUMNS[i]!.label}
                        role="cell"
                        className={`flex items-center justify-end px-2 py-1.5 text-[13px] tabular-nums ${v === null ? "text-ap-muted" : "text-ap-ink"}`}
                      >
                        <span className="rounded-lg px-2 py-1.5" style={style}>
                          {text}
                        </span>
                      </span>
                    );
                  })}
                </div>
              );
            })}
            <div
              role="row"
              className="grid border-t border-ap-line bg-ap-ground"
              style={{ gridTemplateColumns: gtc }}
            >
              <span role="cell" className="flex flex-col gap-0.5 px-3 py-2.5">
                <span className="text-[13px] font-bold text-ap-ink">All landing pages</span>
                <span className="text-xs text-ap-muted">{ALL_PAGES}</span>
              </span>
              {ENG_COLUMNS.map((c, i) => (
                <span
                  key={c.label}
                  role="cell"
                  className="flex items-center justify-end px-2 py-1.5 text-[13px] font-bold tabular-nums text-ap-ink"
                >
                  <span className="px-2 py-1.5">
                    {engagementText(i, avg ? (avg[i] ?? null) : null)}
                  </span>
                </span>
              ))}
            </div>
          </div>
        </div>
      )}
      {/* What each column counts is in its info card (the call moved the explanations there). */}
      {e && !e.ok && <p className="m-0 text-xs text-ap-bad-ink">{e.error}</p>}
      {unreadArms > 0 && (
        <p className="m-0 text-xs text-ap-muted">
          A version shows no figures where PostHog saw too few of its visits (under 30).
        </p>
      )}
      {skipped && (
        <p className="m-0 text-xs text-ap-muted">
          The versions that skip the page have no figures: they go straight to the survey.
        </p>
      )}
    </Card>
  );
}

/** Each hero video step's info card. */
const VIDEO_ROWS: Array<{ key: VideoStepKey; info: string }> = [
  { key: "saw", info: "landing.video-saw" },
  { key: "tapped", info: "landing.video-tapped" },
  { key: "started", info: "landing.video-started" },
  { key: "p25", info: "landing.video-25" },
  { key: "p50", info: "landing.video-50" },
  { key: "p75", info: "landing.video-75" },
  { key: "finished", info: "landing.video-finished" },
  { key: "failed", info: "landing.video-failed" },
];

/** The steps of a watch: each is read out as a share of the people whose film started, too. */
const WATCHED: ReadonlySet<VideoStepKey> = new Set(["p25", "p50", "p75", "finished"]);

/** The block's columns: the step, its people and its share; from a tablet up, the bar after. */
const VIDEO_COLS =
  "grid-cols-[minmax(0,1fr)_56px_96px] sm:grid-cols-[200px_72px_120px_minmax(0,1fr)]";

/**
 * The video page's presenter video (its hero), step by step from PostHog: the people who had it
 * on screen, then how many of them tapped play, saw it start, reached each quarter and watched it
 * to the end, and whose start failed, each with its share of those who saw it.
 */
function HeroVideoCard({ data }: { data: LandingPayload }) {
  const v = data.heroVideo;
  const rowTip = useRowTip();
  const steps = v.steps?.ok ? v.steps.value : null;
  const people = (key: VideoStepKey) => steps?.find((s) => s.key === key)?.people ?? 0;
  const saw = people("saw");
  const started = people("started");
  // A range starting before 13 Oct is read from then: the cards' queries are written for it.
  const span = v.days && v.days.from !== data.range.from ? v.days : undefined;
  const row = (s: VideoStep) => {
    const ofStarted = WATCHED.has(s.key) && started > 0 ? s.people / started : null;
    const color = s.key === "failed" ? "#d63200" : "#795fc8";
    const worked: Worked =
      s.key === "saw"
        ? { value: fmt("count", s.people), span }
        : {
            num: fmt("count", s.people),
            den: fmt("count", saw),
            value: fmt("pct", s.share),
            span,
          };
    const tip: TipRow[] = [
      { label: "People", value: fmt("count", s.people), strong: true },
      ...(s.key === "saw"
        ? []
        : [
            {
              label: "Of those who saw it",
              value: fmt("pct", s.share),
              color,
              mark: "square" as const,
              muted: s.share === null,
            },
          ]),
      ...(WATCHED.has(s.key)
        ? [
            {
              label: "Of those who started it",
              value: fmt("pct", ofStarted),
              muted: ofStarted === null,
            },
          ]
        : []),
    ];
    return (
      <div
        key={s.key}
        role="row"
        className={`grid items-center gap-x-3 py-1.5 text-[13px] ${VIDEO_COLS} ${ROW_HOVER}`}
        {...rowTip.bind(() => ({
          title: s.label,
          rows: tip,
          note: s.key === "saw" ? "Every row below is a share of these people." : null,
        }))}
      >
        <span role="rowheader" className="min-w-0 font-semibold text-ap-ink">
          <InfoLabel
            label={s.label}
            info={{ k: VIDEO_ROWS.find((r) => r.key === s.key)!.info, worked }}
          />
        </span>
        <span role="cell" className="text-right font-bold tabular-nums text-ap-ink">
          {fmt("count", s.people)}
        </span>
        <span role="cell" className="text-right font-bold tabular-nums text-ap-muted">
          {s.key === "saw" ? "" : fmt("pct", s.share)}
          {/* What the row's read-out adds, for a screen reader. */}
          {ofStarted !== null && (
            <span className="sr-only">, {fmt("pct", ofStarted)} of those who started it</span>
          )}
        </span>
        <span aria-hidden="true" className="hidden items-center sm:flex">
          <span className="w-full">
            <Bar pct={s.share} color={color} height={10} minWidth={s.people > 0 ? 3 : 0} />
          </span>
        </span>
      </div>
    );
  };
  return (
    <Card id="hero-video" labelledBy="h-video">
      {rowTip.card}
      <SectionHead
        id="h-video"
        title="Hero video"
        info="landing.hero-video"
        description="The presenter video in the video page's hero (#6's version B; the control, A, of #10 and #12), step by step: of the people who had it on screen, how many tapped play, saw it start and watched on. People, not visits, from PostHog."
      />
      {steps ? (
        <div role="table" aria-label="Hero video, step by step" className="flex flex-col">
          <div role="row" className={`grid gap-x-3 border-b border-ap-line pb-2 ${VIDEO_COLS}`}>
            {["Step", "People", "Of those who saw it"].map((h, i) => (
              <span
                key={h}
                role="columnheader"
                className={`text-[11px] font-bold uppercase leading-[1.3] tracking-[0.06em] text-ap-muted ${i ? "text-right" : ""}`}
              >
                {h}
              </span>
            ))}
            <span aria-hidden="true" className="hidden sm:block" />
          </div>
          <div role="rowgroup" className="flex flex-col pt-1">
            {steps.filter((s) => s.key !== "failed").map(row)}
          </div>
          {/* A failed start is no step of a watch: apart, under them. */}
          <div role="rowgroup" className="mt-1 flex flex-col border-t border-ap-line pt-1">
            {steps.filter((s) => s.key === "failed").map(row)}
          </div>
        </div>
      ) : v.steps && !v.steps.ok ? (
        <p className="m-0 text-xs text-ap-bad-ink">{v.steps.error}</p>
      ) : v.days ? (
        <p className="m-0 text-sm text-ap-muted">
          PostHog&rsquo;s video figures could not be read just now. Try again in a minute.
        </p>
      ) : null}
      {v.notes.map((n) => (
        <p key={n} className="m-0 text-xs leading-relaxed text-ap-muted">
          {n}
        </p>
      ))}
    </Card>
  );
}

/** A table's name column and its value columns from..to (to left out), as a table of its own. */
function columnsOf(t: Table, from: number, to: number): Table {
  return {
    ...t,
    columns: [t.columns[0]!, ...t.columns.slice(from + 1, to + 1)],
    rows: t.rows.map((r) => ({ ...r, values: r.values.slice(from, to) })),
  };
}

/**
 * Our own cookie banner, in CookieYes's place since 4 Dec 2026 (cookie-consent.ts): loveiq.org's
 * first answers and what they allowed, then the later answers, per day, week or month.
 */
function CookieBannerCard({ data }: { data: LandingPayload }) {
  const c = data.cookieBanner;
  return (
    <Card id="cookie-banner" labelledBy="h-cookies">
      <SectionHead
        id="h-cookies"
        title="Cookie banner"
        info="landing.cookie-banner"
        description="Who sees our own cookie banner on loveiq.org and how many answer and accept, then each browser's first answer and the answers saved later in Cookie settings."
      />
      {c.days && !c.read && (
        <p className="m-0 text-sm text-ap-bad-ink">
          The cookie banner&rsquo;s answers could not be read just now. Try again in a minute.
        </p>
      )}
      {c.days && c.read && (
        <>
          <AllTraffic note={data.narrowed} />
          {/* The banner's reach (PostHog): of the people who saw it, how many answered it and how
              many chose Accept all, the figure Google Ads and Analytics depend on. */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            {c.reach.map((s) => (
              <StatBox key={s.label} stat={s} />
            ))}
          </div>
          {/* How they answered (the three choices add up to the answers), then what they
              allowed and the later answers: two full rows from a tablet up. */}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {c.stats.slice(0, 4).map((s) => (
              <StatBox key={s.label} stat={s} />
            ))}
          </div>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            {c.stats.slice(4).map((s) => (
              <StatBox key={s.label} stat={s} />
            ))}
          </div>
          {/* Two tables, so neither scrolls on a laptop: PostHog's people who saw the banner, then
              the answers our own log counts per browser. The export keeps them as one. */}
          <DataTable table={columnsOf(c.table, 0, c.reach.length)} />
          <DataTable table={columnsOf(c.table, c.reach.length, c.table.columns.length - 1)} />
          <p className="m-0 text-xs leading-relaxed text-ap-muted">
            Saw the banner, Answered and Accepted all are PostHog&rsquo;s people, recorded from
            20:20 on 4 Dec 2026: the share of those who saw the banner who answered it, and who
            chose Accept all. Answers: each browser&rsquo;s first answer, counted once by what it
            chose, so Accept all, Reject all and own choice add up to them; analytics and ads
            allowed include Accept all. Later answers are saved in Cookie settings, whether the
            choice changed or not, and counted apart. Counted from 4 Dec 2026, when our own banner
            replaced CookieYes: CookieYes&rsquo;s answers weren&rsquo;t brought over, and a visitor
            who answered it isn&rsquo;t asked again. Our probes aren&rsquo;t recorded; the
            team&rsquo;s own answers can&rsquo;t be told apart, so they&rsquo;re in.
          </p>
        </>
      )}
      {c.notes.map((n) => (
        <p key={n} className="m-0 text-sm text-ap-muted">
          {n}
        </p>
      ))}
    </Card>
  );
}

function toCsv(data: LandingPayload): Array<{ name: string; table: Table }> {
  const tests: Table = {
    columns: [
      { label: "Test · variant", unit: "text" },
      { label: "Days", unit: "text" },
      { label: "Status", unit: "text" },
      { label: "Visits", unit: "count" },
      { label: "Starts", unit: "count" },
      { label: "Submissions", unit: "count" },
      { label: "Payments", unit: "count" },
      { label: "Revenue", unit: "eur" },
      { label: "Start CVR", unit: "pct" },
      { label: "Submit CVR", unit: "pct" },
      { label: "Payment CVR (anyone who paid)", unit: "pct" },
      { label: "Pre-unlock CVR", unit: "pct" },
      { label: "Full-unlock CVR", unit: "pct" },
      { label: "€ / visit", unit: "eur3" },
      { label: "Bounce (PostHog)", unit: "pct" },
      { label: "Avg. time (PostHog, each view up to 30 min)", unit: "mmss" },
      { label: "Median time (PostHog)", unit: "mmss" },
    ],
    rows: data.rows.map((r: ArmRow) => ({
      label: `${r.test} · ${r.label}`,
      values: [
        r.from === r.to ? r.from : `${r.from} to ${r.to}`,
        r.status,
        r.visits,
        r.starts,
        r.subs,
        r.paid,
        r.revenue,
        r.startCvr,
        r.submitCvr,
        r.paymentCvr,
        r.preCvr,
        r.fullCvr,
        r.perVisit,
        r.bounce,
        r.meanSeconds === null ? null : r.meanSeconds * 1000,
        r.medianSeconds === null ? null : r.medianSeconds * 1000,
      ],
    })),
  };
  const out = [
    {
      name: "Headline figures",
      table: {
        columns: [
          { label: "Figure", unit: "text" as const },
          { label: "Value", unit: "text" as const },
          { label: "Previous period", unit: "text" as const },
        ],
        rows: data.tiles.map((t) => ({
          label: t.label,
          values: [
            t.blocked ? `blank: ${t.blocked}` : fmt(t.unit, t.value),
            t.note ?? fmt(t.unit, t.prev),
          ],
        })),
      },
    },
    { name: "Tests and variants", table: tests },
  ];
  // The page shows the median time; the export keeps the average beside it.
  const avgTime = (s: number | null) => fmt("mmss", s === null ? null : s * 1000);
  out.push({
    name: "Engagement per landing page (PostHog)",
    table: {
      columns: [
        { label: "Landing page · variant", unit: "text" },
        ...ENG_COLUMNS.map((c) => ({ label: c.label, unit: "text" as const })),
        { label: "Avg. time (each view up to 30 min)", unit: "text" },
      ],
      rows: [
        ...data.rows.map((r) => ({
          label: `${r.test} · ${r.label}`,
          values: [
            ...engagementValues(r).map((v, i) => engagementText(i, v)),
            avgTime(r.meanSeconds),
          ],
        })),
        ...(data.engagement && data.engagement.ok
          ? [
              {
                label: `All landing pages · ${ALL_PAGES.toLowerCase()}`,
                values: [
                  ...[
                    data.engagement.value.bounce,
                    data.engagement.value.medianSeconds,
                    data.engagement.value.cta,
                    ...data.engagement.value.scroll.map((x) => x.share),
                  ].map((v, i) => engagementText(i, v)),
                  avgTime(data.engagement.value.meanSeconds),
                ],
              },
            ]
          : []),
      ],
    },
  });
  // The presenter video's steps, over the days the block read.
  const video = data.heroVideo;
  if (video.days && video.steps?.ok) {
    const steps: Table = {
      columns: [
        { label: "Step", unit: "text" },
        { label: "People", unit: "count" },
        { label: "Of those who saw it", unit: "pct" },
      ],
      rows: video.steps.value.map((s) => ({ label: s.label, values: [s.people, s.share] })),
    };
    out.push({
      name: `Hero video (PostHog, ${rangeLabel(video.days.from, video.days.to)})`,
      table: steps,
    });
  }
  // The cookie banner's answers, as its table shows them.
  if (data.cookieBanner.table.rows.length)
    out.push({ name: "Cookie banner (loveiq.org)", table: data.cookieBanner.table });
  return out;
}

/** Each headline tile's info card: its field key, and what its worked line divides. */
const TILE_INFO: Record<
  string,
  { k: string; num?: (c: LandingCounts) => string; den?: (c: LandingCounts) => string }
> = {
  "start-cvr": {
    k: "landing.start-cvr",
    num: (c) => fmt("count", c.starts),
    den: (c) => fmt("count", c.visits),
  },
  "complete-cvr": {
    k: "landing.complete-cvr",
    num: (c) => fmt("count", c.subs),
    den: (c) => fmt("count", c.starts),
  },
  "pre-cvr": { k: "landing.pre-cvr" },
  "full-cvr": {
    k: "landing.full-cvr",
    num: (c) => fmt("count", c.fullBuyers),
    den: (c) => fmt("count", c.subs),
  },
  "rev-visit": {
    k: "landing.rev-visit",
    num: (c) => fmt("eur", c.revenue, 2),
    den: (c) => fmt("count", c.visits),
  },
  "rev-sub": {
    k: "landing.rev-sub",
    num: (c) => fmt("eur", c.revenue, 2),
    den: (c) => fmt("count", c.subs),
  },
};

/** The design's decimals: revenue per visitor to a hundredth of a cent, per survey to the cent. */
const tileDigits = (t: Tile) => (t.key === "rev-visit" ? 4 : t.key === "rev-sub" ? 2 : undefined);

/** A tile's info card, with this range's numbers when it shows a figure, and its 12 weeks. */
function tileInfo(t: Tile, c: LandingCounts) {
  const i = TILE_INFO[t.key];
  if (!i) return undefined;
  const worked: Worked | undefined =
    !t.blocked && t.value !== null && i.num && i.den
      ? { num: i.num(c), den: i.den(c), value: fmt(t.unit, t.value, tileDigits(t)) }
      : undefined;
  // A tile with a weekly line (every one but the Initial plan's) shows its last 12 weeks.
  const trend = t.spark.length ? { route: "landing", tile: t.key, unit: t.unit } : undefined;
  return { k: i.k, worked, trend };
}

export default function ApLanding() {
  const { params } = useApFilters();
  const { data, loading, error, refetch } = useAdminFetch<LandingPayload>(
    "/api/admin/ap/landing",
    params
  );
  useHashScroll(Boolean(data));
  return (
    <>
      <PageHeader
        crumbs={["Assessments", "Assessment A", "Landing page"]}
        title="Landing & assessment page"
        description="Which page version turns visits into survey starts, submissions and payments."
        actions={
          <BlackButton
            disabled={!data}
            onClick={() =>
              data && exportTables(`ap-landing-${data.range.from}-${data.range.to}`, toCsv(data))
            }
          >
            Export CSV
          </BlackButton>
        }
      />
      <ApFilterBar
        scope="assessment"
        fixed={["source", "device", "tier", "visitor"]}
        fixedNote="This page compares test arms over all traffic: the visit log has no source, device, tier or visitor history, and arms are compared with each other, not with another period."
      />
      {loading && !data && <Loading label="the landing page" />}
      {error && <Failed message={error} onRetry={refetch} />}
      {data && (
        <Busy busy={loading}>
          <RangeLine data={data} sources="Production database and PostHog" />
          <TileGrid min={170}>
            {data.tiles.map((t) => (
              <KpiTileV2
                key={t.key}
                tile={t}
                digits={tileDigits(t)}
                titles={bucketTitles(data.range.from, data.range.to)}
                info={tileInfo(t, data.counts)}
              />
            ))}
          </TileGrid>
          <TestsTable data={data} />
          {/* History: only for a range reaching back to pay to start's days. */}
          {data.payFirst !== undefined && <PayToStart data={data} />}
          {/* Assessment A starts on the landing page: its assessment page is this page. */}
          <section
            id="assessment-page"
            aria-labelledby="h-engage"
            className="flex scroll-mt-20 flex-col gap-4 lg:scroll-mt-6"
          >
            <EngagementTable data={data} />
          </section>
          <HeroVideoCard data={data} />
          <CookieBannerCard data={data} />
        </Busy>
      )}
    </>
  );
}
