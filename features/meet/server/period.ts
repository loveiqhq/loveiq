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

/** The same in German and Bosnian (20 Dec: "letzten Monat" fetched the last 30 days). */
const YESTERDAY = /\b(?:yesterday|gestern|ju[cč]er|ju[cč]e)(?![\p{L}])/u;
const TODAY = /\b(?:today|heute|danas)(?![\p{L}])/u;
const LAST_WEEK =
  /\b(?:last week|(?:letzte|vergangene|vorige)[nr]? woche|pro[sš]l\p{L}* (?:sedmic|nedjelj)\p{L}*)/u;
const THIS_WEEK = /\b(?:this week|diese[nr]? woche|ov\p{L}* (?:sedmic|nedjelj)\p{L}*)/u;
const LAST_MONTH =
  /\b(?:last month|(?:letzte|vergangene|vorige)[nr]? monat|pro[sš]l\p{L}* mjesec\p{L}*)/u;
const THIS_MONTH = /\b(?:this month|diese[nr]? monat|in diesem monat|ov\p{L}* mjesec\p{L}*)/u;
const LAST_DAYS =
  /\b(?:(?:last|past) (\d{1,3}) days|letzten (\d{1,3}) tage\p{L}*|(?:posljednjih|zadnjih) (\d{1,3}) dana)/u;
/** Month names in English, German and Bosnian (with its case endings: "u novembru"). */
const MONTH_WORDS: RegExp[] = [
  /\b(?:january|januar\p{L}*|jänner)(?![\p{L}])/u,
  /\b(?:february|februar\p{L}*)(?![\p{L}])/u,
  /\b(?:march|märz|maerz|mart(?:a|u)?)(?![\p{L}])/u,
  /\b(?:april\p{L}*)(?![\p{L}])/u,
  /\b(?:in|of|during|for|since|im|seit|u) (?:may|mai|maj\p{L}*)(?![\p{L}])/u,
  /\b(?:june|juni\p{L}*|jun(?:a|u)?)(?![\p{L}])/u,
  /\b(?:july|juli\p{L}*|jul(?:a|u)?)(?![\p{L}])/u,
  /\b(?:august\p{L}*)(?![\p{L}])/u,
  /\b(?:september|septemb\p{L}*)(?![\p{L}])/u,
  /\b(?:october|oktober|oktob\p{L}*)(?![\p{L}])/u,
  /\b(?:november|novemb\p{L}*)(?![\p{L}])/u,
  /\b(?:december|dezember|decemb\p{L}*)(?![\p{L}])/u,
];

export function parsePeriod(text: string, today: string): { since: string; until: string } | null {
  const t = text.toLowerCase();
  const d = new Date(today + "T12:00:00Z");
  const iso = (x: Date) => x.toISOString().slice(0, 10);
  const shift = (days: number) => iso(new Date(d.getTime() + days * DAY));
  const y = d.getUTCFullYear();
  const mo = d.getUTCMonth();
  if (YESTERDAY.test(t)) return { since: shift(-1), until: shift(-1) };
  if (TODAY.test(t)) return { since: today, until: today };
  if (LAST_WEEK.test(t)) return { since: shift(-7), until: shift(-1) };
  if (THIS_WEEK.test(t)) return { since: shift(-((d.getUTCDay() + 6) % 7)), until: today };
  if (LAST_MONTH.test(t))
    return {
      since: iso(new Date(Date.UTC(y, mo - 1, 1))),
      until: iso(new Date(Date.UTC(y, mo, 0))),
    };
  if (THIS_MONTH.test(t)) return { since: iso(new Date(Date.UTC(y, mo, 1))), until: today };
  const days = LAST_DAYS.exec(t);
  const n = days ? (days[1] ?? days[2] ?? days[3]) : undefined;
  if (n) return { since: shift(-Number(n)), until: shift(-1) };
  const m = MONTH_WORDS.findIndex((re) => re.test(t));
  if (m < 0) return null;
  const year = m > mo ? y - 1 : y;
  const end = iso(new Date(Date.UTC(year, m + 1, 0)));
  return { since: iso(new Date(Date.UTC(year, m, 1))), until: end > today ? today : end };
}

/** "And the month before?", "der Monat davor", "mjesec prije": the period just before `prev`. */
const BEFORE =
  /\b(?:the )?(month|week) before\b|\bprevious (month|week)\b|\b(monat|woche) davor\b|\b(vormonat|vorwoche)\b|\b(mjesec|sedmic)\w* prije\b|\bprethodn\w* (mjesec|sedmic)/i;

/** The period before the one asked about last, when the question asks for it; else null (20 Dec). */
export function periodBefore(
  text: string,
  prev: { since: string; until: string } | null
): { since: string; until: string } | null {
  const m = BEFORE.exec(text);
  if (!m || !prev) return null;
  const unit = m.slice(1).find(Boolean)!.toLowerCase();
  const iso = (x: Date) => x.toISOString().slice(0, 10);
  const at = (s: string) => new Date(s + "T12:00:00Z");
  if (/^(week|woche|vorwoche|sedmic)/.test(unit)) {
    const back = (s: string) => iso(new Date(at(s).getTime() - 7 * 86_400_000));
    return { since: back(prev.since), until: back(prev.until) };
  }
  const y = at(prev.since).getUTCFullYear();
  const mo = at(prev.since).getUTCMonth();
  return { since: iso(new Date(Date.UTC(y, mo - 1, 1))), until: iso(new Date(Date.UTC(y, mo, 0))) };
}
