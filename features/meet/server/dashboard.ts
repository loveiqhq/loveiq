/**
 * The AP dashboard's own figures, read from the summary get_business_numbers returns: the accuracy
 * bench checks answers against them, and the "what moved" opener compares two weeks with them.
 */
export type Metric = "sales" | "revenue" | "visitors" | "submissions" | "ad_spend" | "cac";

/** Where each figure stands in the dashboard's summary. */
export const FIGURES: Record<Metric, RegExp> = {
  sales: /Avg\. payment: €[\d.,]+ · (\d[\d,]*) sales/,
  revenue: /Revenue: €([\d,]+\.\d{2})/,
  visitors: /Visitors: ([\d,]+)/,
  submissions: /· ([\d,]+) submissions/,
  ad_spend: /Google Ads spend €([\d,]+\.\d{2})/,
  cac: /CAC \(paid\): €([\d,]+\.\d{2})/,
};

/** A figure from the summary as a number ("1,384.97" is 1384.97), or null when it isn't there. */
export function figure(summary: string, m: Metric): number | null {
  const s = FIGURES[m].exec(summary)?.[1];
  return s ? Number(s.replace(/,/g, "")) : null;
}

const show = (m: Metric, v: number) =>
  m === "revenue" || m === "ad_spend" || m === "cac"
    ? "€" + v.toLocaleString("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 })
    : v.toLocaleString("en-GB");

/** Each figure of one period against another: "sales 9 (was 4)"; none it can't read. */
export function moved(week: string, before: string): string[] {
  return (["sales", "revenue", "visitors", "submissions"] as const).flatMap((m) => {
    const a = figure(week, m);
    const b = figure(before, m);
    return a === null || b === null
      ? []
      : [`${m === "submissions" ? "surveys" : m} ${show(m, a)} (was ${show(m, b)})`];
  });
}

/** "What moved": the last 7 days against the 7 before, one line for the chat; null without figures. */
export function whatMoved(week: string, before: string): string | null {
  const parts = moved(week, before);
  return parts.length
    ? `What moved, the last 7 days against the 7 before: ${parts.join(", ")}. From the AP dashboard.`
    : null;
}
