/**
 * The AP dashboard's own figures, read from the summary get_business_numbers returns: the accuracy
 * bench checks answers against them, and the "what moved" opener compares two weeks with them.
 */
export type Metric = "sales" | "revenue" | "visitors" | "submissions" | "ad_spend" | "cac";

/** Where each figure stands in the dashboard's summary. It writes "—" for the average of no sale,
 *  "1 sale", and whole euros without cents. */
export const FIGURES: Record<Metric, RegExp> = {
  sales: /Avg\. payment: \S+ · (\d[\d,]*) sales?\b/,
  revenue: /Revenue: €([\d,]+(?:\.\d{2})?)/,
  visitors: /Visitors: ([\d,]+)/,
  submissions: /· ([\d,]+) submissions/,
  ad_spend: /Google Ads spend €([\d,]+\.\d{2})/,
  cac: /CAC \(paid\): €([\d,]+(?:\.\d{2})?)/,
};

/** A figure from the summary as a number ("1,384.97" is 1384.97), or null when it isn't there. */
export function figure(summary: string, m: Metric): number | null {
  const s = FIGURES[m].exec(summary)?.[1];
  return s ? Number(s.replace(/,/g, "")) : null;
}

const NUMBER_WORDS: Record<string, number> = Object.fromEntries([
  ..."zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen"
    .split(" ")
    .map((w, i) => [w, i]),
  ..."twenty thirty forty fifty sixty seventy eighty ninety"
    .split(" ")
    .map((w, i) => [w, (i + 2) * 10]),
]);
const WORD = `(?:${Object.keys(NUMBER_WORDS).join("|")}|hundred|thousand)`;
const SPELLED = new RegExp(`\\b${WORD}(?:(?:[\\s-]+and)?[\\s-]+${WORD})*\\b`, "gi");
const spelled = (run: string): string => {
  let total = 0;
  let part = 0;
  for (const w of run.toLowerCase().split(/[\s-]+/)) {
    if (w === "hundred") part = (part || 1) * 100;
    else if (w === "thousand") {
      total += (part || 1) * 1000;
      part = 0;
    } else part += NUMBER_WORDS[w] ?? 0;
  }
  return String(total + part);
};

/** The digits of every number in an answer, however it is given: "€1,384.97", "57,71", "Twenty-nine". */
export const numbersIn = (text: string): string[] =>
  (text.replace(SPELLED, spelled).match(/\d[\d.,]*/g) ?? []).map((n) => n.replace(/\D/g, ""));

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

/** "How will the month end": the month so far at its pace, against last month, as a straight line (20 Dec). */
export function forecast(
  soFar: string,
  lastMonth: string,
  daysGone: number,
  daysInMonth: number
): string | null {
  if (daysGone < 3) return null;
  const parts = (["sales", "revenue", "visitors"] as const).flatMap((m) => {
    const a = figure(soFar, m);
    const b = figure(lastMonth, m);
    if (a === null) return [];
    const p = Math.round((a / daysGone) * daysInMonth);
    const v = m === "revenue" ? "€" + p.toLocaleString("en-GB") : p.toLocaleString("en-GB");
    return [`${m} about ${v}${b === null ? "" : ` (last month ${show(m, b)})`}`];
  });
  return parts.length
    ? `At this month's pace so far (${daysGone} of ${daysInMonth} days), it ends at ${parts.join(", ")}. A straight-line estimate from the AP dashboard, not a promise.`
    : null;
}

/** "What moved": the last 7 days against the 7 before, one line for the chat; null without figures. */
export function whatMoved(week: string, before: string): string | null {
  const parts = moved(week, before);
  return parts.length
    ? `What moved, the last 7 days against the 7 before: ${parts.join(", ")}. From the AP dashboard.`
    : null;
}
