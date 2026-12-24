/**
 * The dates a spoken question is about ("in November", "in the last seven days"), in the form the
 * brain's get_business_numbers tool takes, in English, German and Bosnian. A month that has not come
 * yet this year means last year's; a range never ends after today.
 */
export type Period = { since: string; until: string };

const DAY = 86_400_000;
const iso = (x: Date) => x.toISOString().slice(0, 10);
/** Nothing we count is older than this. */
const FIRST_DAY = "2026-01-01";

/** Counts as Meet writes them (22 Dec live: "the last seven days" was no period, so it meant 30). */
const COUNT = new Map(
  [
    "2 two couple zwei dva dvije",
    "3 three few drei paar tri par",
    "4 four vier četiri",
    "5 five fünf pet",
    "6 six sechs šest",
    "7 seven sieben sedam",
    "8 eight acht osam",
    "9 nine neun devet",
    "10 ten zehn deset",
    "12 twelve zwölf dvanaest",
    "14 fourteen vierzehn četrnaest",
    "30 thirty dreißig trideset",
    "60 sixty sechzig šezdeset",
    "90 ninety neunzig devedeset",
  ].flatMap((row) => {
    const [n, ...words] = row.split(" ");
    return words.map((w): [string, number] => [w, Number(n)]);
  })
);

/** Whole words only: \b does not know that "š" and "ü" are letters. */
const said = (words: string) => new RegExp(`(?<!\\p{L})(?:${words})(?!\\p{L})`, "u");
const LAST_DE = "(?:letzte|vergangene|vorige)[nrs]?";
const LAST_BS = "(?:pro[sš]l|posljednj|zadnj|protekl)\\p{L}*";
const WEEK_BS = "(?:sedmic|nedj?elj)\\p{L}*";
const MONTH_BS = "mj?esec\\p{L}*";

const DAY_BEFORE_YESTERDAY = said("day before yesterday|vorgestern|prekju[cč]er?");
const YESTERDAY = said("yesterday|gestern|ju[cč]er?");
const TODAY = said("today|heute|danas");
const LAST_WEEK = said(`last week|${LAST_DE} woche|${LAST_BS} ${WEEK_BS}`);
const PAST_WEEK = said("past week|the last week");
const THIS_WEEK = said(`this week|diese[nr]? woche|ov\\p{L}* ${WEEK_BS}`);
const LAST_MONTH = said(`last month|${LAST_DE} monat|${LAST_BS} ${MONTH_BS}`);
const THIS_MONTH = said(`this month|diese[nmr]? monat|ov\\p{L}* ${MONTH_BS}`);
const LAST_QUARTER = said(`last quarter|${LAST_DE} quartal|${LAST_BS} kvartal\\p{L}*`);
const THIS_QUARTER = said("this quarter|diese[ms] quartal|ov\\p{L}* kvartal\\p{L}*");
const QUARTER = said("q([1-4])");
const LAST_YEAR = said(`last year|${LAST_DE} jahr|${LAST_BS} godin\\p{L}*`);
const THIS_YEAR = said("this year|year to date|diese[ms] jahr|ov\\p{L}* godin\\p{L}*");
const PAST_YEAR = said("past year|the last year");
const LAST_N = said(
  `(?:last|past|${LAST_DE}|${LAST_BS}) (\\d{1,3}|${[...COUNT.keys()].join("|")}) (?:of )?` +
    `(?:(days?|tage\\p{L}*|dana?)|(weeks?|wochen?|${WEEK_BS})|(?:months?|monat\\p{L}*|${MONTH_BS}))`
);
const WEEKEND = said("weekend|wochenende|vikend\\p{L}*");
/** Sunday first, and only after "on", "since", "last"…: "by Friday" is not a day to count. */
const WEEKDAYS = [
  "sunday|sonntag|nedj?elj[ue]",
  "monday|montag|ponedj?elj(?:ak|ka)",
  "tuesday|dienstag|utor(?:ak|ka)",
  "wednesday|mittwoch|sr(?:ij)?ed[ue]",
  "thursday|donnerstag|[cč]etvrt(?:ak|ka)",
  "friday|freitag|pet(?:ak|ka)",
  "saturday|samstag|subot[ue]",
].map((names) =>
  said(`(?<=(?<!\\p{L})(?:on|last|since|am|seit|u|od|${LAST_DE}|${LAST_BS}) )(?:${names})`)
);
/** Month names, with Bosnian's case endings ("u novembru"); "may" only after "in", "since"… */
const MONTHS = [
  "january|januar\\p{L}*|jänner",
  "february|februar\\p{L}*",
  "march|märz|maerz|mart[au]?",
  "april\\p{L}*",
  "(?<=(?<!\\p{L})(?:in|of|during|for|since|im|seit|u|od) )(?:may|mai|maj\\p{L}*)",
  "june|juni\\p{L}*|jun[au]?",
  "july|juli\\p{L}*|jul[au]?",
  "august\\p{L}*",
  "septemb\\p{L}*",
  "october|oktob\\p{L}*",
  "novemb\\p{L}*",
  "december|dezember|decemb\\p{L}*",
].map(said);
/** Only when no other period is named: "how many did we sell in total last month?" */
const ALL_TIME = said(
  "in total|all[- ]time|ever|since (?:the )?(?:launch|start|beginning)|insgesamt|jemals|ukupno|ikada?"
);
/** Right before a period: from then until today. */
const SINCE = new RegExp(
  `(?<!\\p{L})(?:since|seit|od)(?: (?:the|last|dem|der|${LAST_DE}|${LAST_BS}))? $`,
  "u"
);

/** The period a sentence names first, and the rest of its words; null when it names none. */
function find(text: string, today: string): { period: Period; rest: string } | null {
  const t = text.toLowerCase();
  const d = new Date(today + "T12:00:00Z");
  const [y, mo, day, dow] = [
    d.getUTCFullYear(),
    d.getUTCMonth(),
    d.getUTCDate(),
    d.getUTCDay(),
  ] as const;
  const back = (days: number) => iso(new Date(d.getTime() - days * DAY));
  /** Whole months, the first counted from this January. */
  const months = (from: number, n: number): Period => ({
    since: iso(new Date(Date.UTC(y, from, 1))),
    until: iso(new Date(Date.UTC(y, from + n, 0))),
  });
  const on = (days: number): Period => ({ since: back(days), until: back(days) });
  const quarter = mo - (mo % 3);
  const sinceMonday = (dow + 6) % 7;
  const sinceSaturday = (dow + 1) % 7;
  const periods: [RegExp, (m: RegExpExecArray) => Period][] = [
    [DAY_BEFORE_YESTERDAY, () => on(2)],
    [YESTERDAY, () => on(1)],
    [TODAY, () => on(0)],
    [PAST_WEEK, () => ({ since: back(7), until: back(1) })],
    // Monday to Sunday, as the KPI board counts it (22 Dec live: two visitor counts for "last week")
    [LAST_WEEK, () => ({ since: back(sinceMonday + 7), until: back(sinceMonday + 1) })],
    [THIS_WEEK, () => ({ since: back(sinceMonday), until: today })],
    [LAST_MONTH, () => months(mo - 1, 1)],
    [THIS_MONTH, () => months(mo, 1)],
    [LAST_QUARTER, () => months(quarter - 3, 3)],
    [THIS_QUARTER, () => months(quarter, 3)],
    [
      QUARTER,
      (m) => {
        const from = (Number(m[1]) - 1) * 3;
        return months(from > mo ? from - 12 : from, 3);
      },
    ],
    [PAST_YEAR, () => ({ since: iso(new Date(Date.UTC(y - 1, mo, day))), until: back(1) })],
    [LAST_YEAR, () => months(-12, 12)],
    [THIS_YEAR, () => months(0, 12)],
    [
      LAST_N,
      (m) => {
        const n = COUNT.get(m[1]!) ?? Number(m[1]);
        return {
          since: m[2] ? back(n) : m[3] ? back(7 * n) : iso(new Date(Date.UTC(y, mo - n, day))),
          until: back(1),
        };
      },
    ],
    [WEEKEND, () => ({ since: back(sinceSaturday), until: back(sinceSaturday - 1) })],
    ...WEEKDAYS.map((re, i): [RegExp, () => Period] => [re, () => on((dow - i + 7) % 7 || 7)]),
    ...MONTHS.map((re, i): [RegExp, () => Period] => [re, () => months(i > mo ? i - 12 : i, 1)]),
  ];
  let first: { m: RegExpExecArray; of: (m: RegExpExecArray) => Period } | null = null;
  for (const [re, of] of periods) {
    const m = re.exec(t);
    if (m && (!first || m.index < first.m.index)) first = { m, of };
  }
  const total = first ? null : ALL_TIME.exec(t);
  if (total) first = { m: total, of: () => ({ since: FIRST_DAY, until: today }) };
  if (!first) return null;
  const { m, of } = first;
  const before = t.slice(0, m.index);
  const { since, until } = of(m);
  return {
    period: { since, until: SINCE.test(before) || until > today ? today : until },
    rest: before + t.slice(m.index + m[0].length),
  };
}

export function parsePeriod(text: string, today: string): Period | null {
  return find(text, today)?.period ?? null;
}

const LITTLE_WORDS = new RegExp(
  "^(?:and|or|no|so|but|what|how|about|for|in|on|over|during|the|this|last|just|only|since|from|" +
    `und|oder|nein|was|ist|wie|mit|im|den|der|die|das|am|seit|für|${LAST_DE}|` +
    `a|i|ili|ne|[šs]ta|je|sa|s|za|u|na|od|tokom|samo|${LAST_BS})$`,
  "u"
);
/** A line that is only a period: "In the last seven days.", "And in October?" (live, 22 Dec). */
export function onlyPeriod(text: string, today: string): boolean {
  const found = find(text, today);
  return !!found && (found.rest.match(/[\p{L}\d]+/gu) ?? []).every((w) => LITTLE_WORDS.test(w));
}

/** "And the month before?", "der Monat davor", "mjesec prije": the period just before `prev`. */
const BEFORE =
  /\b(?:the )?(day|month|week) before\b(?! yesterday)|\bprevious (day|month|week)\b|\b(tag|monat|woche) davor\b|\b(vormonat|vorwoche)\b|\b(dan) prije\b|\b(mjesec|sedmic)\w* prije\b|\bprethodn\w* (dan|mjesec|sedmic)/i;

/** The period before the one asked about last, when the question asks for it; else null (20 Dec). */
export function periodBefore(text: string, prev: Period | null): Period | null {
  const m = BEFORE.exec(text);
  if (!m || !prev) return null;
  const unit = m.slice(1).find(Boolean)!.toLowerCase();
  const at = (s: string) => new Date(s + "T12:00:00Z");
  const earlier = (days: number): Period => ({
    since: iso(new Date(at(prev.since).getTime() - days * DAY)),
    until: iso(new Date(at(prev.until).getTime() - days * DAY)),
  });
  if (/^(week|woche|vorwoche|sedmic)/.test(unit)) return earlier(7);
  if (/^(day|tag|dan)/.test(unit)) return earlier(1);
  // "the last 30 days" and the month before: the 30 days before them
  const days = Math.round((at(prev.until).getTime() - at(prev.since).getTime()) / DAY) + 1;
  if (days >= 28 && !prev.since.endsWith("-01")) return earlier(days);
  const y = at(prev.since).getUTCFullYear();
  const mo = at(prev.since).getUTCMonth();
  return { since: iso(new Date(Date.UTC(y, mo - 1, 1))), until: iso(new Date(Date.UTC(y, mo, 0))) };
}
