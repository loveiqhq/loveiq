"use client";

import { addDays } from "@features/admin/server/ap/days";
import { rangeLabel, type Grain } from "@features/admin/server/ap/filters";
import { delta, EMPTY, fmt, quarterTop } from "@features/admin/server/ap/format";
import type {
  OptInChannel,
  OptInCount,
  OptInPoint,
  OptInsPayload,
  OptInTile,
} from "@features/admin/server/ap/opt-ins";
import { useAdminFetch } from "@features/admin/ui/hooks/useAdminFetch";

import ApFilterBar from "./ApFilterBar";
import { bucketTitles, IndexHover, periodTitle, type TipRow } from "./hover";
import {
  Busy,
  Card,
  Eyebrow,
  Failed,
  InfoLabel,
  Loading,
  PageHeader,
  RangeLine,
  SectionHead,
  Spark,
  TileGrid,
  useHashScroll,
} from "./kit";
import { useApFilters } from "./useApFilters";

type Data = OptInsPayload;

/** Each channel's colour, as Marcus's board draws it: the card's edge and dot, its line. */
const COLOR: Record<OptInChannel, string> = {
  email: "#5a42a6",
  call: "#c2650a",
  whatsapp: "#2e7d5b",
};
/** The card's pill: asked of everyone, or not asked (any more, or yet). */
const TAG: Record<OptInChannel, string> = {
  email: "bg-ap-good/10 text-ap-good-ink",
  call: "bg-ap-track text-ap-label",
  whatsapp: "bg-ap-track text-ap-label",
};
/** Each card's info card (fields/opt-ins.ts). */
const INFO: Record<OptInChannel, { k: string }> = {
  email: { k: "optins.email" },
  call: { k: "optins.call" },
  whatsapp: { k: "optins.whatsapp" },
};
const LINES: Array<{ key: OptInChannel; label: string; style: "solid" | "dashed" }> = [
  { key: "email", label: "Email", style: "solid" },
  { key: "call", label: "Call · no longer asked", style: "solid" },
  // No line: nothing asks for it yet.
  { key: "whatsapp", label: "WhatsApp · not asked yet", style: "dashed" },
];
const COLUMNS = [
  { label: "Finished surveys", info: { k: "optins.finished" } },
  { label: "Email opt-in", info: { k: "optins.email" } },
  { label: "Call opt-in", info: { k: "optins.call" } },
  { label: "WhatsApp opt-in", info: { k: "optins.whatsapp" } },
];
const GRAIN_TITLE: Record<Grain, string> = {
  day: "Day by day",
  week: "Week by week",
  month: "Month by month",
};
const GRAIN_NAME: Record<Grain, string> = { day: "Day", week: "Week", month: "Month" };
const TONE = { good: "text-ap-good", bad: "text-ap-bad", flat: "text-ap-muted" };
const QUARTERS = [0, 0.25, 0.5, 0.75, 1];
/** The board's note under the table: a reading width, its last line never one word. */
const NOTE = "m-0 max-w-[72ch] text-pretty text-xs leading-relaxed text-ap-muted";
const HEAD = "px-3 py-2.5 text-[11px] font-bold uppercase tracking-[0.06em] text-ap-muted";
const GRID = "minmax(140px,1.2fr) repeat(4, minmax(110px,1fr))";

const day = (d: string) => rangeLabel(d, d);
const count = (n: number) => fmt("count", n);
/** The share that said yes; none without a finished survey to count. */
const rate = (c: OptInCount | null) => (c && c.of > 0 ? c.yes / c.of : null);
/** A cell as the board writes it: "250 · 50.3%". */
const cell = (c: OptInCount | null) =>
  c && c.of > 0 ? `${count(c.yes)} · ${fmt("pct", rate(c))}` : EMPTY;

/** Where and when each channel is asked, from the page's own first and last days. */
function footnote({ starts: { email, call }, callEnd }: Data): string {
  return `Email: the survey's last question (16015), first asked on the evening of ${day(addDays(email, -1))}, so it counts from ${day(email)}. Call: Survey 2.0's expert question (17004) took a phone number on a Yes. Survey 2.0 went live on the evening of ${day(addDays(call, -1))} for half of the new surveys (test #14) and no longer asks it, so it counts from ${day(call)} to ${day(callEnd)}. WhatsApp: not asked yet. Mira's sign-up asks for none of the three. The team and our own test runs are left out, as on every AP page.`;
}

/** Reports › User opt-ins (Marcus's board, 8 Dec 2026). */
export default function ApOptIns() {
  const { params } = useApFilters();
  const { data, loading, error, refetch } = useAdminFetch<Data>("/api/admin/ap/opt-ins", params);
  useHashScroll(Boolean(data));
  return (
    <>
      <PageHeader
        crumbs={["Reports", "User opt-ins"]}
        title="User opt-ins"
        description="How many people who finish the survey let us reach them again, per channel: email, a call and WhatsApp. The goal is a high share for each."
      />
      <ApFilterBar />
      {loading && !data && <Loading label="the opt-ins page" />}
      {error && <Failed message={error} onRetry={refetch} />}
      {data && (
        <Busy busy={loading}>
          <RangeLine data={data} sources="Production database" />
          <TileGrid min={240}>
            {data.tiles.map((t) => (
              <OptInCard
                key={t.key}
                tile={t}
                titles={bucketTitles(data.range.from, data.range.to)}
              />
            ))}
          </TileGrid>
          <OverTime data={data} />
          <ByPeriod data={data} />
        </Busy>
      )}
    </>
  );
}

/** The board's card: the channel, its pill, its share, its count, its change and its line. */
function OptInCard({ tile: t, titles }: { tile: OptInTile; titles: string[] }) {
  const c = COLOR[t.key];
  const d = t.blocked || t.note !== undefined ? null : delta("pct", t.value, t.prev, t.goodWhen);
  return (
    <div
      role="group"
      aria-label={`${t.label} opt-ins`}
      className="flex flex-col gap-2 rounded-[20px] border border-ap-line bg-white px-[18px] py-4 text-ap-ink shadow-ap"
      style={{ borderTop: `4px solid ${c}` }}
    >
      <span className="flex items-center justify-between gap-2">
        <Eyebrow>
          <span
            aria-hidden="true"
            className="mr-2 inline-block h-2 w-2 rounded-full align-middle"
            style={{ background: c }}
          />
          <InfoLabel label={t.label} info={INFO[t.key]} />
        </Eyebrow>
        <span
          data-testid="tag"
          className={`whitespace-nowrap rounded-full px-[9px] py-[3px] text-[11px] font-bold ${TAG[t.key]}`}
        >
          {t.tag}
        </span>
      </span>
      <span className="font-serif text-[32px] font-semibold leading-none tabular-nums">
        {t.blocked ? EMPTY : fmt("pct", t.value)}
      </span>
      <span
        className={`text-sm font-bold leading-snug tabular-nums ${t.blocked ? "text-ap-muted" : "text-ap-body"}`}
      >
        {t.blocked ?? t.foot}
      </span>
      {d && (
        <span className={`text-[13px] font-bold ${TONE[d.tone]}`}>
          {d.text} vs the period before
        </span>
      )}
      {t.note && !t.blocked && (
        <span className="text-[13px] font-bold text-ap-muted">{t.note}</span>
      )}
      {t.share && <span className="text-xs leading-snug text-ap-muted">{t.share}</span>}
      <Spark
        values={t.spark}
        color={c}
        titles={titles}
        name={`${t.label} opt-in rate`}
        unit="pct"
      />
    </div>
  );
}

function OverTime({ data }: { data: Data }) {
  return (
    <Card id="over-time" labelledBy="h-rate">
      <SectionHead
        id="h-rate"
        title="Opt-in rate per survey submission"
        info="optins.over-time"
        description={`Share of finished surveys each ${data.grain} that gave the opt-in. Call and WhatsApp lines start once they are collected.`}
      />
      {data.blocked ? (
        <p className="m-0 text-sm text-ap-muted">{data.blocked}</p>
      ) : (
        <>
          <ul
            aria-label="Lines"
            className="m-0 flex list-none flex-wrap gap-x-5 gap-y-2 p-0 text-xs text-ap-body"
          >
            {LINES.map((l) => (
              <li key={l.key} className="inline-flex items-center gap-1.5">
                <span
                  aria-hidden="true"
                  className="h-0 w-[18px] border-t-[3px]"
                  style={{ borderTopColor: COLOR[l.key], borderTopStyle: l.style }}
                />
                {l.label}
              </li>
            ))}
          </ul>
          {data.points.length > 0 && (
            <RateChart points={data.points} starts={data.starts} callEnd={data.callEnd} />
          )}
        </>
      )}
    </Card>
  );
}

/** The points of a line, in runs between the points that have none ("x,y" in a 100 × 100 box). */
function runs(values: Array<number | null>, x: (i: number) => number, y: (v: number) => number) {
  const out: string[][] = [[]];
  values.forEach((v, i) => {
    if (v === null) out.push([]);
    else out[out.length - 1]!.push(`${x(i).toFixed(2)},${(100 - y(v)).toFixed(2)}`);
  });
  return out.filter((r) => r.length);
}

/** The read-out's line for a channel at a point, or why it has none. */
function tipRow(label: string, c: OptInCount | null, color: string, why = "not asked yet"): TipRow {
  if (!c) return { label, value: why, color, mark: "line", muted: true };
  if (!c.of) return { label, value: EMPTY, color, mark: "line", muted: true };
  return {
    label,
    value: `${count(c.yes)} of ${count(c.of)} · ${fmt("pct", rate(c))}`,
    color,
    mark: "line",
  };
}

/**
 * Each point's opt-in rate, a line per channel on one axis, its quarter lines on figures it
 * writes exactly (0 to 60% as drawn). The email line carries its figures, as drawn; the call's
 * are in the read-out and the table under it. Scrolls sideways where narrow.
 */
function RateChart({
  points,
  starts,
  callEnd,
}: { points: OptInPoint[] } & Pick<Data, "starts" | "callEnd">) {
  const n = points.length;
  const email = points.map((p) => rate(p.email));
  const call = points.map((p) => rate(p.call));
  const seen = [...email, ...call].filter((v): v is number => v !== null);
  const top = quarterTop(Math.max(4, Math.max(0, ...seen) * 110)) / 100;
  const x = (i: number) => ((i + 0.5) / n) * 100;
  const y = (v: number) => (Math.min(v, top) / top) * 100;
  const lines = [
    { key: "email" as const, values: email },
    { key: "call" as const, values: call },
  ];
  const margin = "0 12px 0 48px";
  return (
    <div className="overflow-x-auto">
      <div className="pt-4" style={{ minWidth: n * 56 + 60 }}>
        <div className="relative h-[240px] border-b border-ap-line" style={{ margin }}>
          {QUARTERS.map((f) => (
            <span key={f}>
              <span
                aria-hidden="true"
                className="absolute inset-x-0 border-t border-ap-track"
                style={{ bottom: `${f * 100}%` }}
              />
              <span
                className="absolute -left-12 w-10 translate-y-1/2 text-right text-[11px] tabular-nums text-ap-muted"
                style={{ bottom: `${f * 100}%` }}
              >
                {fmt("pct", f * top)}
              </span>
            </span>
          ))}
          <svg
            viewBox="0 0 100 100"
            preserveAspectRatio="none"
            aria-hidden="true"
            className="absolute inset-0 h-full w-full overflow-visible"
          >
            {lines.flatMap(({ key, values }) =>
              runs(values, x, y).map((r) => (
                <polyline
                  key={`${key}-${r[0]}`}
                  // A lone point is a dot: the same point twice, with round ends.
                  points={r.length === 1 ? `${r[0]} ${r[0]}` : r.join(" ")}
                  fill="none"
                  stroke={COLOR[key]}
                  strokeWidth={r.length === 1 ? 6 : 2.5}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  vectorEffect="non-scaling-stroke"
                />
              ))
            )}
          </svg>
          {email.map((v, i) =>
            v === null ? null : (
              <span
                key={points[i]!.from}
                className="pointer-events-none absolute -translate-x-1/2 -translate-y-2 whitespace-nowrap rounded bg-white/90 px-[3px] text-[11px] font-bold tabular-nums text-ap-violet"
                style={{ left: `${x(i)}%`, bottom: `${y(v)}%` }}
              >
                {fmt("pct", v)}
              </span>
            )
          )}
          <IndexHover
            xs={points.map((_, i) => x(i))}
            label="Opt-in rate per survey submission"
            markers={(i) =>
              lines.flatMap(({ key, values }) => {
                const v = values[i];
                return v === null || v === undefined ? [] : [{ y: y(v), color: COLOR[key] }];
              })
            }
            tip={(i) => {
              const p = points[i]!;
              const cut = [
                p.email && p.from < starts.email ? `Email counts from ${day(starts.email)}.` : "",
                p.call && p.from < starts.call ? `Call counts from ${day(starts.call)}.` : "",
                p.call && p.to > callEnd ? `Call counts to ${day(callEnd)}.` : "",
              ].filter(Boolean);
              return {
                title: periodTitle(p, p.partial),
                rows: [
                  { label: "Finished surveys", value: count(p.finished), strong: true },
                  tipRow("Email opt-in", p.email, COLOR.email),
                  tipRow(
                    "Call opt-in",
                    p.call,
                    COLOR.call,
                    p.from > callEnd ? "no longer asked" : undefined
                  ),
                  {
                    label: "WhatsApp opt-in",
                    value: "not asked yet",
                    color: COLOR.whatsapp,
                    mark: "dashed",
                    muted: true,
                  },
                ],
                note: cut.length ? cut.join(" ") : null,
              };
            }}
          />
        </div>
        <div className="flex pt-2.5" style={{ margin }}>
          {points.map((p) => (
            <span key={p.from} className="min-w-0 flex-1 text-center text-xs text-ap-muted">
              {p.label}
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}

/** The board's table: each point's finished surveys and each channel's yeses, then the total. */
function ByPeriod({ data }: { data: Data }) {
  const title = GRAIN_TITLE[data.grain];
  return (
    <Card id="by-period" labelledBy="h-table">
      <SectionHead id="h-table" title={title} />
      {data.blocked ? (
        <p className="m-0 text-sm text-ap-muted">{data.blocked}</p>
      ) : (
        <div className="overflow-x-auto rounded-[14px] border border-ap-line">
          <div role="table" aria-label={title} style={{ minWidth: 640 }}>
            <div role="row" className="grid bg-ap-ground" style={{ gridTemplateColumns: GRID }}>
              <span role="columnheader" className={`${HEAD} text-left`}>
                {GRAIN_NAME[data.grain]}
              </span>
              {COLUMNS.map((c) => (
                <span key={c.label} role="columnheader" className={`${HEAD} text-right`}>
                  <InfoLabel label={c.label} info={c.info} />
                </span>
              ))}
            </div>
            {[...data.points, data.total].map((r) => {
              const total = r === data.total;
              const weight = total ? "font-bold" : "font-medium";
              return (
                <div
                  key={total ? "total" : r.from}
                  role="row"
                  className={`grid border-t border-ap-line ${total ? "bg-ap-ground/60" : ""}`}
                  style={{ gridTemplateColumns: GRID }}
                >
                  <span role="rowheader" className="px-3 py-2.5 text-[13px] font-bold">
                    {r.label}
                  </span>
                  <span
                    role="cell"
                    className={`px-3 py-2.5 text-right text-[13px] tabular-nums ${weight}`}
                  >
                    {count(r.finished)}
                  </span>
                  {[r.email, r.call].map((c, i) => (
                    <span
                      key={i}
                      role="cell"
                      className={`px-3 py-2.5 text-right text-[13px] tabular-nums ${
                        rate(c) === null ? "text-ap-quiet" : `${weight} text-ap-violet`
                      }`}
                    >
                      {cell(c)}
                    </span>
                  ))}
                  <span
                    role="cell"
                    className="px-3 py-2.5 text-right text-[13px] tabular-nums text-ap-quiet"
                  >
                    {EMPTY}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      )}
      <p className={NOTE}>{footnote(data)}</p>
    </Card>
  );
}
