/**
 * The dates a spoken question is about ("in November", "last week"), in the form the
 * brain's get_business_numbers tool takes. A month that has not come yet this year means
 * last year's; a range never ends after today. Returns null when no period is named.
 */
const MONTHS = [
  "january",
  "february",
  "march",
  "april",
  "may",
  "june",
  "july",
  "august",
  "september",
  "october",
  "november",
  "december",
];
const DAY = 86_400_000;

export function parsePeriod(text: string, today: string): { since: string; until: string } | null {
  const t = text.toLowerCase();
  const d = new Date(today + "T12:00:00Z");
  const iso = (x: Date) => x.toISOString().slice(0, 10);
  const shift = (days: number) => iso(new Date(d.getTime() + days * DAY));
  const y = d.getUTCFullYear();
  const mo = d.getUTCMonth();
  if (/\byesterday\b/.test(t)) return { since: shift(-1), until: shift(-1) };
  if (/\btoday\b/.test(t)) return { since: today, until: today };
  if (/\blast week\b/.test(t)) return { since: shift(-7), until: shift(-1) };
  if (/\bthis week\b/.test(t)) return { since: shift(-((d.getUTCDay() + 6) % 7)), until: today };
  if (/\blast month\b/.test(t))
    return {
      since: iso(new Date(Date.UTC(y, mo - 1, 1))),
      until: iso(new Date(Date.UTC(y, mo, 0))),
    };
  if (/\bthis month\b/.test(t)) return { since: iso(new Date(Date.UTC(y, mo, 1))), until: today };
  const days = /\b(?:last|past) (\d{1,3}) days\b/.exec(t);
  if (days) return { since: shift(-Number(days[1])), until: shift(-1) };
  const m = MONTHS.findIndex((name) =>
    (name === "may" ? /\b(in|of|during|for|since) may\b/ : new RegExp("\\b" + name + "\\b")).test(t)
  );
  if (m < 0) return null;
  const year = m > mo ? y - 1 : y;
  const end = iso(new Date(Date.UTC(year, m + 1, 0)));
  return { since: iso(new Date(Date.UTC(year, m, 1))), until: end > today ? today : end };
}
