/**
 * How AP-Analytics writes numbers: one place, so a tile, a table and the CSV agree.
 * A missing value is "—" in a cell; the minus sign is the real one (−), as in the design.
 */

export type Unit = "count" | "eur" | "eur3" | "pct" | "mmss" | "days" | "ratio";
export type Tone = "good" | "bad" | "flat";
/** Which way a change is good; "either" for a check whose change is neither (shown grey). */
export type GoodWhen = "up" | "down" | "either";

const MINUS = "−";
export const EMPTY = "—";

/**
 * A sentence carried on after other words: its first letter in lower case, unless the first word
 * is a name or an acronym ("Google Ads…", "Meta's…", "AI assistants…").
 */
export function lowerFirst(t: string): string {
  return /^(?:[A-Z]{2}|Google|Meta|PostHog|Stripe|Resend|Search Console)/.test(t)
    ? t
    : t.charAt(0).toLowerCase() + t.slice(1);
}

const grouped = (v: number, digits = 0) =>
  v.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits });

/** Under a euro once rounded to a tenth of a cent: a sum "eur3" writes with three decimals. */
const subEuro = (a: number) => Math.round(Math.abs(a) * 1000) < 1000;

/**
 * A rate of zero or more in tenths of a percent, as it is written (0.6835 is 684: "68.4%"):
 * rounded half up on the figure in decimals, not on its binary approximation, which toFixed
 * rounds down ("68.3%"). For a highlight that must follow the figure shown.
 */
export function tenths(a: number): number {
  return Math.round(Number((a * 1000).toPrecision(12)));
}

/**
 * A rate with exactly one decimal, as Marcus asked for every conversion rate on 29–30 Oct 2026:
 * "68.3%", "6.4%", "0.2%". A rate above nothing never reads "0.0%" ("<0.1%"), and one short of
 * everyone never reads "100.0%" (">99.9%").
 */
function rate(a: number): string {
  const t = tenths(a);
  if (t === 0 && a > 1e-9) return "<0.1%";
  if (t === 1000 && Number(a.toPrecision(12)) < 1) return ">99.9%";
  return `${(t / 10).toFixed(1)}%`;
}

/**
 * A rate's place as `rate` writes it: its tenth of a percent, with "<0.1%" between "0.0%" and
 * "0.1%" and ">99.9%" between "99.9%" and "100.0%". Rates that read the same tie; no others do.
 */
export function rateRank(a: number): number {
  const t = tenths(a);
  if (t === 0 && a > 1e-9) return 0.5;
  if (t === 1000 && Number(a.toPrecision(12)) < 1) return 999.5;
  return t;
}

/**
 * "12,608", "€1,199", "€29.00", "€0.002", "€2.39", "6.4%", "6:40", "0:02.9", "2.4 days".
 * `digits` sets the decimals of every unit but "pct": a rate always has one.
 */
export function fmt(unit: Unit, v: number | null | undefined, digits?: number): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return EMPTY;
  const out = written(unit, Math.abs(v), digits);
  // A minus only on a figure that isn't written as zero: "−€0" reads as a loss that isn't there.
  return v < 0 && /[1-9]/.test(out) ? MINUS + out : out;
}

function written(unit: Unit, a: number, digits?: number): string {
  switch (unit) {
    case "count":
      return grouped(a, digits ?? 0);
    case "eur":
      return `€${grouped(a, digits ?? (a >= 1000 || Number.isInteger(a) ? 0 : 2))}`;
    case "eur3":
      // A tenth of a cent only under a euro, as drawn ("€0.058"); cents from one ("€2.39").
      return `€${grouped(a, digits ?? (subEuro(a) ? 3 : 2))}`;
    case "pct":
      return rate(a);
    case "mmss": {
      // Whole seconds, as Marcus asked on 21 Oct 2026 ("seconds, no decimals"): "8 s" under a
      // minute, m:ss from one ("6:40"). Under half a second reads "<1 s", never a false "0 s".
      const s = Math.round(a / 1000);
      if (s < 60) return a > 0 && s === 0 ? `<1 s` : `${s} s`;
      return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
    }
    case "days":
      return `${a.toFixed(digits ?? 1)} days`;
    case "ratio":
      return a.toFixed(digits ?? 1);
  }
}

/**
 * A rate with the decimals a section asks for, where the one-decimal rule is lifted: the Report
 * view funnel's two (Marcus, 24 Nov 2026). Never "<0.1%" or ">99.9%": its shares are written as is.
 */
export function pctDigits(v: number | null | undefined, digits: number): string {
  return v === null || v === undefined || !Number.isFinite(v)
    ? EMPTY
    : `${(v * 100).toFixed(digits)}%`;
}

export interface Delta {
  text: string;
  tone: Tone;
}

/**
 * The change against the comparison: a percentage for counts and money, points for rates,
 * the plain difference when the comparison is zero. `goodWhen` says which way is good.
 */
export function delta(
  unit: Unit,
  now: number | null,
  before: number | null,
  goodWhen: GoodWhen = "up",
  /** "abs": the plain difference ("−€3.25") rather than a percentage, as the design does for prices. */
  as?: "abs"
): Delta | null {
  if (now === null || before === null || !Number.isFinite(now) || !Number.isFinite(before))
    return null;
  const diff = now - before;
  const tone: Tone =
    Math.abs(diff) < 1e-9 || goodWhen === "either"
      ? "flat"
      : diff > 0 === (goodWhen === "up")
        ? "good"
        : "bad";
  const sign = diff > 0 ? "+" : diff < 0 ? MINUS : "±";
  if (unit === "pct") {
    // Points with one decimal, as the rates themselves ("−2.1 pt", "+3.0 pt", "+0.5 pt"); a
    // change that rounds to nothing is "±0.0 pt", in grey.
    const pt = (tenths(Math.abs(diff)) / 10).toFixed(1);
    return pt === "0.0" ? { text: "±0.0 pt", tone: "flat" } : { text: `${sign}${pt} pt`, tone };
  }
  if (unit === "mmss") return { text: `${sign}${fmt("mmss", Math.abs(diff))}`, tone };
  // Cents once the change is ten cents or more, as the design writes them ("−€0.25"), or when
  // both sums are written in cents (from €1); a smaller change between small sums keeps its
  // third decimal ("−€0.009"), or it would read as no change.
  if (unit === "eur3") {
    const cents = Math.round(Math.abs(diff) * 100) >= 10 || (!subEuro(now) && !subEuro(before));
    return { text: `${sign}${fmt("eur3", Math.abs(diff), cents ? 2 : 3)}`, tone };
  }
  if (before === 0 || as === "abs") {
    return {
      text:
        unit === "eur"
          ? // Cents only on small sums, as the design writes them ("−€3.25", "+€899").
            `${sign}€${grouped(Math.abs(diff), Number.isInteger(diff) || Math.abs(diff) >= 100 ? 0 : 2)}`
          : `${sign}${grouped(Math.abs(diff))}`,
      tone,
    };
  }
  const rel = (diff / Math.abs(before)) * 100;
  // A small swing reads flat: under 1% is noise on these volumes.
  return { text: `${sign}${Math.abs(rel).toFixed(1)}%`, tone: Math.abs(rel) < 1 ? "flat" : tone };
}

/**
 * The change as the design's tiles write it since 16 Oct 2026: always relative ("+5.8%",
 * "−7.7%"), rates and times too. From nothing to something is "New"; nothing to nothing is
 * no change. Green or red however small, as the design colours them; grey only at ±0.0%.
 */
export function deltaRel(
  now: number | null,
  before: number | null,
  goodWhen: GoodWhen = "up"
): Delta | null {
  if (now === null || before === null || !Number.isFinite(now) || !Number.isFinite(before))
    return null;
  const diff = now - before;
  const tone: Tone =
    Math.abs(diff) < 1e-12 || goodWhen === "either"
      ? "flat"
      : diff > 0 === (goodWhen === "up")
        ? "good"
        : "bad";
  if (before === 0) return now === 0 ? { text: "±0%", tone: "flat" } : { text: "New", tone };
  const rel = (diff / Math.abs(before)) * 100;
  // Every change in green or red, as drawn; grey only when it rounds to nothing.
  const none = Math.abs(rel) < 0.05;
  const sign = none ? "±" : rel > 0 ? "+" : MINUS;
  return { text: `${sign}${Math.abs(rel).toFixed(1)}%`, tone: none ? "flat" : tone };
}

/**
 * Least squares over equally spaced points. A null is a gap that keeps its place (a chart's
 * missing day), so the line fits the points where they are drawn, and it is read over the
 * points that exist: `from` and `to` are its values at the first and last of them (`i0`, `i1`).
 * A range reaching back before the data no longer stretches the line, or its change, across
 * days with no figure (where the extrapolated start sat near nothing and read "rising"). Here
 * rather than in focus.ts so that the pages can draw it too.
 */
export function linearFit(
  values: Array<number | null>
): { from: number; to: number; i0: number; i1: number } | null {
  const pts = values.flatMap((v, i) => (v === null || !Number.isFinite(v) ? [] : [{ i, v }]));
  if (pts.length < 2) return null;
  const mx = pts.reduce((a, p) => a + p.i, 0) / pts.length;
  const my = pts.reduce((a, p) => a + p.v, 0) / pts.length;
  let sxx = 0;
  let sxy = 0;
  for (const p of pts) {
    sxx += (p.i - mx) ** 2;
    sxy += (p.i - mx) * (p.v - my);
  }
  const b = sxx ? sxy / sxx : 0;
  const a = my - b * mx;
  const i0 = pts[0]!.i;
  const i1 = pts[pts.length - 1]!.i;
  return { from: a + b * i0, to: a + b * i1, i0, i1 };
}

/**
 * The smallest round step (1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 7.5 or 8 times a power of ten) of
 * at least `v` that is a whole number of `unit`, the smallest figure an axis writes (1 for
 * counts, 0.01 for cents): an axis stepping by it writes every line exactly.
 */
export function roundStep(v: number, unit = 1): number {
  if (!Number.isFinite(v) || v <= 0) return unit;
  for (let k = 0; ; k++) {
    for (const s of [1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 7.5, 8]) {
      const q = s * unit * 10 ** k;
      const whole = Math.abs(q / unit - Math.round(q / unit)) < 1e-6;
      if (whole && q >= v - 1e-9) return Number(q.toPrecision(12));
    }
  }
}

/**
 * An axis top whose quarter lines all land on values the axis writes exactly, at least `v`:
 * so never 50 with lines written "13" and "38" for 12.5 and 37.5.
 */
export function quarterTop(v: number, unit = 1): number {
  return Number((4 * roundStep(v / 4, unit)).toPrecision(12));
}

/**
 * A sparkline in a 120 × `height` box: a line per run of points, so a gap (null) breaks it
 * rather than being bridged by a straight line across days with no figure (a lone point is a
 * dot), and the scale, so a page can mark a point on it. Null when there is nothing to draw.
 */
export function sparkGeometry(
  values: Array<number | null>,
  height = 36
): { runs: string[]; x: (i: number) => number; y: (v: number) => number } | null {
  const real = values.filter((v): v is number => v !== null && Number.isFinite(v));
  if (real.length === 0) return null;
  const max = Math.max(...real);
  const min = Math.min(...real);
  const range = max - min || 1;
  const step = values.length > 1 ? 120 / (values.length - 1) : 0;
  const top = 4;
  const usable = height - top * 2;
  const x = (i: number) => (values.length > 1 ? i * step : 60);
  const y = (v: number) => height - top - ((v - min) / range) * usable;
  const out: string[][] = [[]];
  values.forEach((v, i) => {
    if (v === null || !Number.isFinite(v)) out.push([]);
    else out[out.length - 1]!.push(`${x(i).toFixed(1)},${y(v).toFixed(1)}`);
  });
  const runs = out
    .filter((r) => r.length)
    .map((r) => (r.length === 1 ? `${r[0]} ${r[0]}` : r.join(" ")));
  return { runs, x, y };
}
