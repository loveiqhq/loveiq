import { randomUUID } from "node:crypto";
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";

import { figure, type Metric } from "./dashboard";
import type { Lang } from "./language";
import { teamDay } from "./occasions";
import type { Period } from "./period";
import { dayName, jsonOf } from "./prompts";

/** "Tell me when…", "what are you watching?", "stop watching…", "forget that alarm": maybe about an alarm,
 *  so the model takes a look. */
export const WATCH_ASK = new RegExp(
  "(?<!\\p{L})(?:" +
    // the captions also write "warned me when"
    "(?:tell|warn|notif|messag|ping|text|remind)\\p{L}* (?:me|us) (?:when|if|once|as soon as)|" +
    "(?:let (?:me|us)|(?:want|need|like) to) know (?:when|if|once|as soon as)|" +
    "^watch|keep an eye on|(?:stop|you(?:['’]re)?) watching|" +
    "(?:sag|gib|schreib|melde?|warne?) (?:mir|uns|mich|dich)(?: bitte)?(?: bescheid)?,? (?:wenn|sobald|falls)|" +
    "(?:mir|uns) (?:sagen|schreiben|bescheid (?:geben|sagen)),? (?:wenn|sobald|falls)|" +
    "(?:beobacht|überwach)\\p{L}*|" +
    "(?:javi(?:ti|š)?|re[cć]i|kaži) (?:(?:mi|nam) )?(?:kada?|ako|čim)|" +
    "(?:obav(?:ije|e)sti|upozori) (?:me|nas) (?:kada?|ako|čim)|prati\\p{L}*|" +
    "(?:alarm|alert)\\p{L}*|heads[- ]up" +
    ")(?!\\p{L})",
  "iu"
);

/** "What are you watching?", "which alarms do I have?": plain without the model. */
export const LIST_ASK = new RegExp(
  "^(?:so |and )?(?:(?:what|which) (?:are|do) you watch(?:ing)?|(?:what|which) alarms|" +
    "was (?:beobachtest|überwachst) du|welche alarme|[šs]ta (?:sve )?prati(?:š|te)|koj[ei] alarm[ei])(?!\\p{L})",
  "iu"
);

/** What he can watch: the dashboard's figures, and its Payment CVR. */
export type Watched = Metric | "paid_conversion";
const COMPARISONS = ["below", "above", "reaches"] as const;
/** "today" is the day so far, "yesterday" the last whole day. */
const SPANS = ["today", "yesterday", "7 days", "30 days", "this month"] as const;
type Span = (typeof SPANS)[number];
export type Rule = {
  metric: Watched;
  comparison: (typeof COMPARISONS)[number];
  value: number;
  window: Span;
};
/** An alarm as its file keeps it. */
export type Watch = Rule & {
  id: string;
  /** Who asked, as the captions name them. */
  who: string;
  /** The day they asked, in Berlin. */
  day: string;
  /** Their words; none off the record. */
  said: string;
  /** The call's language, which the message comes in. */
  lang: Lang;
  /** Once it went off: when, for which days and with which figures. */
  rang?: Figures & Period & { at: string };
  /** Hours in a row their phone couldn't be reached; from TRIES on he says it in a call. */
  failed?: number;
  /** When they were told. */
  told?: string;
};
type Figures = { value: number; payers: number | null; surveys: number | null };

const RATES: ReadonlySet<Watched> = new Set(["paid_conversion", "cac"]);
/** Google Analytics brings a day's ad cost in after the day, over some hours. */
const ADS: ReadonlySet<Watched> = new Set(["ad_spend", "cac"]);

/** What he says, in the call's languages; "#" stands for what differs. */
export const SAYS: Record<
  Lang,
  {
    locale: string;
    /** Each figure's name, and what it means. */
    metrics: Record<Watched, [name: string, means: string]>;
    /** Where the figure is, what he checks, and the span in the list. */
    spans: Record<Span, [now: string, check: string, per: string]>;
    limits: Record<Rule["comparison"] | "none", string>;
    offer: (means: string, now: string, check: string, limit: string) => string;
    /** What a rate needs before he goes by it, said where it may not get it: on one day. */
    few: string;
    already: string;
    /** The days an alarm went off for by name, as it may be read days later: one day, a month, or the
     *  last so many. */
    when: [day: string, month: string, last: string];
    /** Paid conversion's headline, and the counts behind it. */
    paid: [headline: string, counts: (when: string, payers: number, surveys: number) => string];
    asked: (day: string, limit: string) => string;
    call: (
      who: string,
      asked: string,
      day: string,
      name: string,
      value: string,
      when: string
    ) => string;
    done: string;
    saved: string;
    dropped: string;
    failed: string;
    /** He needs a number. */
    number: string;
    other: string;
    mine: string;
    nothing: string;
    stopped: string;
    notYours: string;
  }
> = {
  en: {
    locale: "en-GB",
    metrics: {
      sales: ["sales", "are all payments, big or small"],
      revenue: ["revenue", "is what people paid us"],
      visitors: ["visitors", "are people on our site, counted once a day"],
      submissions: ["finished surveys", "are surveys filled in to the end"],
      ad_spend: ["ad spend", "is what we pay Google Ads"],
      cac: ["cost per buyer", "is ad spend per paying customer"],
      paid_conversion: ["paid conversion", "is the share of finished surveys that paid"],
    },
    spans: {
      today: ["It's # so far today.", "the day so far every hour", "in a day"],
      yesterday: ["It was # yesterday.", "each day once it's over", "in a day"],
      "7 days": ["It's # for the last 7 days.", "the last 7 days every hour", "in 7 days"],
      "30 days": ["It's # for the last 30 days.", "the last 30 days every hour", "in 30 days"],
      "this month": ["It's # so far this month.", "this month every hour", "in a month"],
    },
    limits: { below: "below #", above: "above #", reaches: "at #", none: "when there are none" },
    offer: (means, now, check, limit) =>
      `${means}. ${now}I'll check ${check} and message you ${limit}. Save it?`,
    few: ", if at least # surveys were finished",
    already: "That's so already.",
    when: ["on #", "in #", "in the last # days"],
    paid: [
      "Paid conversion is #",
      (when, payers, surveys) => `${when}, ${payers} of ${surveys} finished surveys paid.`,
    ],
    asked: (day, limit) => `You asked me on ${day} to tell you ${limit}.`,
    call: (who, asked, day, name, value, when) =>
      `${who}, the alarm you set on ${asked} went off on ${day}, with ${name} at ${value} ${when}.`,
    done: "That alarm is done now.",
    saved: "Saved.",
    dropped: "Okay, not saved.",
    failed: "Sorry, I couldn't set that alarm. Try again?",
    number: "What number should I watch for?",
    other: "I can't watch that yet. What I can watch: #.",
    mine: "Yours",
    nothing: "I'm not watching anything.",
    stopped: "I've stopped watching #.",
    notYours: "I'm not watching that for you.",
  },
  de: {
    locale: "de-DE",
    metrics: {
      sales: ["Verkäufe", "sind alle Zahlungen, groß oder klein"],
      revenue: ["Umsatz", "ist, was uns die Leute bezahlt haben"],
      visitors: ["Besucher", "sind Leute auf unserer Seite, einmal pro Tag gezählt"],
      submissions: ["beendete Umfragen", "sind bis zum Ende ausgefüllte Umfragen"],
      ad_spend: ["Werbeausgaben", "sind, was wir an Google Ads zahlen"],
      cac: ["Kosten pro Käufer", "sind die Werbeausgaben pro zahlendem Kunden"],
      paid_conversion: [
        "Bezahlquote",
        "ist der Anteil der beendeten Umfragen, nach denen bezahlt wurde",
      ],
    },
    spans: {
      today: ["Heute sind es bisher #.", "jede Stunde den laufenden Tag", "an einem Tag"],
      yesterday: ["Gestern waren es #.", "jeden Tag, sobald er vorbei ist,", "an einem Tag"],
      "7 days": [
        "In den letzten 7 Tagen sind es #.",
        "jede Stunde die letzten 7 Tage",
        "in 7 Tagen",
      ],
      "30 days": [
        "In den letzten 30 Tagen sind es #.",
        "jede Stunde die letzten 30 Tage",
        "in 30 Tagen",
      ],
      "this month": [
        "Diesen Monat sind es bisher #.",
        "jede Stunde diesen Monat",
        "in einem Monat",
      ],
    },
    limits: {
      below: "bei weniger als #",
      above: "bei mehr als #",
      reaches: "bei #",
      none: "bei null",
    },
    offer: (means, now, check, limit) =>
      `${means}. ${now}Ich prüfe ${check} und melde mich ${limit}. Speichern?`,
    few: ", wenn mindestens # Umfragen beendet wurden",
    already: "Das ist schon so.",
    when: ["am #", "im #", "in den letzten # Tagen"],
    paid: [
      "Bezahlquote: #",
      (when, payers, surveys) =>
        `${when} wurde nach ${payers} von ${surveys} beendeten Umfragen bezahlt.`,
    ],
    asked: (day, limit) => `Du wolltest am ${day}, dass ich mich ${limit} melde.`,
    call: (who, asked, day, name, value, when) =>
      `${who}, dein Alarm vom ${asked} ging am ${day} los: ${name} ${value} ${when}.`,
    done: "Der Alarm ist damit erledigt.",
    saved: "Gespeichert.",
    dropped: "Okay, nicht gespeichert.",
    failed: "Das hat leider nicht geklappt. Noch einmal?",
    number: "Auf welche Zahl soll ich achten?",
    other: "Das kann ich noch nicht beobachten. Was ich beobachten kann: #.",
    mine: "Deine",
    nothing: "Ich beobachte gerade nichts.",
    stopped: "Das beobachte ich nicht mehr: #.",
    notYours: "Das beobachte ich nicht für dich.",
  },
  bs: {
    locale: "bs-BA",
    metrics: {
      sales: ["prodaje", "su sve uplate, velike i male"],
      revenue: ["prihod", "je ono što su nam ljudi platili"],
      visitors: ["posjetioci", "su ljudi na našoj stranici, brojani jednom dnevno"],
      submissions: ["završene ankete", "su ankete popunjene do kraja"],
      ad_spend: ["trošak oglasa", "je ono što plaćamo Google Adsu"],
      cac: ["trošak po kupcu", "je trošak oglasa po osobi koja je platila"],
      paid_conversion: ["stopa plaćanja", "je udio završenih anketa nakon kojih je plaćeno"],
    },
    spans: {
      today: ["Danas je zasad #.", "tekući dan svaki sat", "u danu"],
      yesterday: ["Jučer je bilo #.", "svaki dan kad se završi", "u danu"],
      "7 days": ["U zadnjih 7 dana je #.", "zadnjih 7 dana svaki sat", "u 7 dana"],
      "30 days": ["U zadnjih 30 dana je #.", "zadnjih 30 dana svaki sat", "u 30 dana"],
      "this month": ["Ovaj mjesec je zasad #.", "ovaj mjesec svaki sat", "u mjesecu"],
    },
    limits: {
      below: "ako padne ispod #",
      above: "ako pređe #",
      reaches: "kad bude #",
      none: "ako bude nula",
    },
    offer: (means, now, check, limit) =>
      `${means}. ${now}Provjeravat ću ${check} i javiti ti ${limit}. Da sačuvam?`,
    few: ", ako je završeno bar # anketa",
    already: "To je već tako.",
    when: ["#", "u #", "u zadnjih # dana"],
    paid: [
      "Stopa plaćanja: #",
      (when, payers, surveys) =>
        `${when} plaćeno je nakon ${payers} od ${surveys} završenih anketa.`,
    ],
    asked: (day, limit) => `Dogovorili smo ${day} da ti javim ${limit}.`,
    call: (who, asked, day, name, value, when) =>
      `${who}, tvoj alarm od ${asked} javio se ${day}: ${name} ${value} ${when}.`,
    done: "Taj alarm je sada gotov.",
    saved: "Sačuvano.",
    dropped: "U redu, nije sačuvano.",
    failed: "Nažalost nije uspjelo. Možeš li ponoviti?",
    number: "Na koji broj da pazim?",
    other: "To još ne mogu pratiti. Mogu pratiti ovo: #.",
    mine: "Tvoji",
    nothing: "Trenutno ništa ne pratim.",
    stopped: "Ovo više ne pratim: #.",
    notYours: "To ne pratim za tebe.",
  },
};
const WATCHED = Object.keys(SAYS.en.metrics) as Watched[];

const fill = (line: string, value: string) => line.replace("#", () => value);
const capital = (s: string) => s[0]!.toUpperCase() + s.slice(1);
const dayAt = (ms: number) => teamDay(new Date(ms));
const oneDay = (s: Span) => s === "today" || s === "yesterday";
/** Something he can't watch, and what he can. */
export const cantWatch = (lang: Lang) =>
  fill(SAYS[lang].other, WATCHED.map((m) => SAYS[lang].metrics[m][0]).join(", "));
/** "3%", "€62.40", "1,204", as the call's language writes them. */
const written = (metric: Watched, v: number, lang: Lang) => {
  const { locale } = SAYS[lang];
  if (metric === "paid_conversion")
    return (v / 100).toLocaleString(locale, { style: "percent", maximumFractionDigits: 2 });
  if (metric === "sales" || metric === "visitors" || metric === "submissions")
    return v.toLocaleString(locale);
  const cents = Number.isInteger(v) ? 0 : 2;
  return v.toLocaleString(locale, {
    style: "currency",
    currency: "EUR",
    minimumFractionDigits: cents,
  });
};
const limit = (r: Rule, lang: Lang) =>
  fill(
    SAYS[lang].limits[
      r.comparison === "below" && r.value === 1 && !RATES.has(r.metric) ? "none" : r.comparison
    ],
    written(r.metric, r.value, lang)
  );
/** "29 December" and "December"; Bosnian names them in another case, "29. decembra" and "u decembru". */
function dated(day: string, lang: Lang): { day: string; month: string } {
  const [, date = "", month = ""] = /^(\S+ )(.+)$/.exec(dayName(day, SAYS[lang].locale)) ?? [];
  if (lang !== "bs") return { day: date + month, month };
  const stem = month.replace(/bar$/, "br").replace(/i$/, "");
  return { day: `${date}${stem}a`, month: stem + "u" };
}
/** What he tells them once it went off: on their phone, or in a call. */
export function message(w: Watch, lang: Lang): { title: string; body: string; call: string } {
  const t = SAYS[lang];
  const { value, payers, surveys, until, at } = w.rang!;
  const { day, month } = dated(until, lang);
  const when = oneDay(w.window)
    ? fill(t.when[0], day)
    : w.window === "this month"
      ? fill(t.when[1], month)
      : fill(t.when[2], String(parseInt(w.window)));
  const name = t.metrics[w.metric][0];
  const figure = written(w.metric, value, lang);
  const asked = dated(w.day, lang).day;
  const why = `${t.asked(asked, limit(w, lang))} ${t.done}`;
  const paid = w.metric === "paid_conversion";
  const rang = dated(dayAt(Date.parse(at)), lang).day;
  return {
    title: paid ? fill(t.paid[0], figure) : `${capital(name)}: ${figure} ${when}`,
    body: paid ? `${t.paid[1](capital(when), payers!, surveys!)} ${why}` : why,
    call: `${t.call(w.who.split(" ")[0]!, asked, rang, name, figure, when)} ${t.done}`,
  };
}
/** One alarm in the list: "paid conversion below 3% in 7 days". */
export const line = (r: Rule, lang: Lang) =>
  `${SAYS[lang].metrics[r.metric][0]} ${limit(r, lang)} ${SAYS[lang].spans[r.window][2]}`;

export type Asked =
  /** "other": a figure he can't watch. "number": one he can, without a number he can use. */
  | { do: "none" | "list" | "other" | "number" }
  | { do: "stop"; alarms: number[] }
  | { do: "watch"; rule: Rule };

/** What someone asked for, from the model's JSON, each field checked; null when it isn't that JSON. */
export function parseAsked(text: string): Asked | null {
  const j = jsonOf(text);
  if (j?.do === "none" || j?.do === "list") return { do: j.do };
  if (j?.do === "stop")
    return { do: "stop", alarms: Array.isArray(j.alarms) ? j.alarms.map(Number) : [] };
  if (j?.do !== "watch") return null;
  const metric = WATCHED.find((m) => m === j.metric);
  if (!metric) return { do: "other" };
  let comparison = COMPARISONS.find((c) => c === j.comparison);
  if (!comparison) return null;
  let value = typeof j.value === "number" ? j.value : NaN;
  const rate = RATES.has(metric);
  // "no sales at all" is fewer than one
  if (value === 0 && !rate && comparison !== "above") [comparison, value] = ["below", 1];
  const most = metric === "paid_conversion" ? 100 : 1e9;
  if (!(value >= 0 && value <= most) || (rate && value === 0)) return { do: "number" };
  const below = comparison === "below";
  let window = SPANS.find((s) => s === j.window) ?? (rate || below ? "7 days" : "this month");
  // a count so far is low every morning and on the first of a month, so "below" waits for whole days
  if (window === "today" && (below || ADS.has(metric))) window = "yesterday";
  if (window === "this month" && below && !rate) window = "30 days";
  return { do: "watch", rule: { metric, comparison, value, window } };
}

const HOUR = 3_600_000;
/** A rate moves with every buyer, so a quiet night is none yet. */
const MIN_SURVEYS = 20;
/** His day begins at eight. Until then he looks at the day before: its last hour is in by then, its ad
 *  spend mostly too, and no phone buzzes in the night for a day that just turned over. */
const MORNING = 8 * HOUR;
const TRIES = 3;
/** An ad spend that isn't in yet reads low. */
const late = (r: Rule) => r.comparison === "below" && ADS.has(r.metric);

const back = (day: string, days: number) =>
  new Date(Date.parse(day) - days * 24 * HOUR).toISOString().slice(0, 10);
/** The days of a span, seen from this one. "7 days" are whole ones, as the dashboard's "Last 7 days". */
const periodOf = (window: Span, day: string): Period =>
  window === "today"
    ? { since: day, until: day }
    : window === "this month"
      ? { since: day.slice(0, 8) + "01", until: day }
      : { since: back(day, window === "yesterday" ? 1 : parseInt(window)), until: back(day, 1) };

/** Paid conversion is the dashboard's Payment CVR: a survey that paid twice counts once. */
const PAID = /Payment CVR: ([\d.]+)% · of submissions · ([\d,]+) paid/;
/** An alarm's figure in the dashboard's summary; null without one. */
function read(metric: Watched, summary: string): Figures | null {
  const [, rate, paid] = PAID.exec(summary) ?? [];
  const value =
    metric !== "paid_conversion"
      ? figure(summary, metric)
      : rate === undefined
        ? null
        : Number(rate);
  const payers = paid === undefined ? null : Number(paid.replace(/,/g, ""));
  return value === null ? null : { value, payers, surveys: figure(summary, "submissions") };
}
const passes = (r: Rule, { value, surveys }: Figures) =>
  !(RATES.has(r.metric) && (surveys ?? 0) < MIN_SURVEYS) &&
  (r.comparison === "below"
    ? value < r.value
    : r.comparison === "above"
      ? value > r.value
      : value >= r.value);

export type Store = { read(): string; write(text: string): void };
/** The alarms' file, replaced whole by a new one: after a crash it's the old one or the new, never half. */
export const watchFile = (path: string): Store => ({
  read: () => (existsSync(path) ? readFileSync(path, "utf8") : "[]"),
  write(text) {
    const next = `${path}.${process.pid}`;
    writeFileSync(next, text, { mode: 0o600, flush: true });
    renameSync(next, path);
  },
});

/** The dashboard's summary for a period (get_business_numbers). */
type Numbers = (p: Period) => Promise<string>;
type Push = (key: string, title: string, body: string) => Promise<void>;

export type Watches = ReturnType<typeof createWatches>;
export function createWatches(o: { file: Store; now: () => number }) {
  const all = () => JSON.parse(o.file.read()) as Watch[];
  // ponytail: read and written in one breath, as a call and the runner share the file. Two writes in the
  // same millisecond could still lose one: a lock file, if that is ever seen
  const change = (f: (all: Watch[]) => Watch[]) =>
    o.file.write(JSON.stringify(f(all()), null, 2) + "\n");
  const note = (id: string, more: Partial<Watch>) =>
    change((ws) => ws.map((w) => (w.id === id ? { ...w, ...more } : w)));
  const open = () => all().filter((w) => !w.rang);
  const time = () => new Date(o.now()).toISOString();
  const told = (id: string) => note(id, { told: time() });

  return {
    /** What he says before he saves one: what the figure means, where it is and what he'll check. Not ok
     *  when it's so already: then there is nothing to wait for. */
    async offer(r: Rule, lang: Lang, numbers: Numbers): Promise<{ ok: boolean; text: string }> {
      const { metrics, spans, offer, few, already } = SAYS[lang];
      const look = async (window: Span) => {
        const p = periodOf(window, dayAt(o.now()));
        const f = read(r.metric, await numbers(p).catch(() => ""));
        return f && { f, said: fill(spans[window][0], written(r.metric, f.value, lang)) };
      };
      // people know a rate by its month, and a day by the last whole one
      const known =
        r.window === "today"
          ? "yesterday"
          : r.window === "7 days" && RATES.has(r.metric)
            ? "30 days"
            : r.window;
      const first = look(known);
      const [usual, now] = await Promise.all([first, known === r.window ? first : look(r.window)]);
      if (now && !late(r) && passes(r, now.f)) return { ok: false, text: `${already} ${now.said}` };
      const means = capital(metrics[r.metric].join(" "));
      const where = usual ? usual.said + " " : "";
      const needs = RATES.has(r.metric) && oneDay(r.window) ? fill(few, String(MIN_SURVEYS)) : "";
      return { ok: true, text: offer(means, where, spans[r.window][1], limit(r, lang) + needs) };
    },
    add(w: Omit<Watch, "id" | "day">) {
      change((ws) => [...ws, { id: randomUUID(), day: dayAt(o.now()), ...w }]);
    },
    mine: (who: string) => open().filter((w) => w.who === who),
    /** What he watches, the asker's own first. */
    listed(who: string, lang: Lang): string {
      const ws = open();
      const by = [...new Set([who, ...ws.map((w) => w.who)])].flatMap((name) => {
        const lines = ws.filter((w) => w.who === name).map((w) => line(w, lang));
        const whose = name === who ? SAYS[lang].mine : name.split(" ")[0];
        return lines.length ? [`${whose}: ${lines.join("; ")}.`] : [];
      });
      return by.join(" ") || SAYS[lang].nothing;
    },
    /** Ends these, and says which. */
    stop(these: Watch[], lang: Lang): string {
      if (!these.length) return SAYS[lang].notYours;
      change((ws) => ws.filter((w) => !these.some((x) => x.id === w.id)));
      return fill(SAYS[lang].stopped, these.map((w) => line(w, lang)).join("; "));
    },
    /** Went off, and their phone couldn't be reached. */
    unheard: () => all().filter((w) => w.rang && !w.told && (w.failed ?? 0) >= TRIES),
    told,

    /** The hourly look: what went off is in the file before anyone is told, so a runner that stops in
     *  between neither loses it nor looks at it again. */
    async look(r: {
      numbers: Numbers;
      /** Phone keys by name, full or first. */
      keys: () => Record<string, string>;
      push: Push;
      log: (line: string) => void;
    }) {
      const summaries = new Map<string, string>();
      for (const w of open()) {
        const day = dayAt(o.now() - MORNING - (late(w) ? 24 * HOUR : 0));
        // asked after midnight: the evening before isn't what they meant
        if (day < w.day) continue;
        const p = periodOf(w.window, day);
        const days = `${p.since} to ${p.until}`;
        if (!summaries.has(days))
          summaries.set(
            days,
            await r.numbers(p).catch((err: unknown) => {
              r.log(`alarms: no look at ${days}, again in an hour: ${String(err).slice(0, 160)}`);
              return "";
            })
          );
        const summary = summaries.get(days)!;
        const f = read(w.metric, summary);
        if (!f && summary) r.log(`alarms: no ${w.metric} for ${days}`);
        if (f && passes(w, f)) note(w.id, { rang: { at: time(), ...p, ...f } });
      }
      const keys = new Map(Object.entries(r.keys()).map(([who, key]) => [who.toLowerCase(), key]));
      for (const w of all().filter((x) => x.rang && !x.told && (x.failed ?? 0) < TRIES)) {
        const who = w.who.toLowerCase();
        const key = keys.get(who) ?? keys.get(who.split(" ")[0]!);
        const { title, body } = message(w, w.lang);
        const sent =
          !!key &&
          (await r.push(key, title, body).then(
            () => true,
            (err: unknown) => {
              r.log("alarms: a push failed: " + String(err).slice(0, 160));
              return false;
            }
          ));
        if (sent) told(w.id);
        // without a key there is nothing to try again
        else note(w.id, { failed: key ? (w.failed ?? 0) + 1 : TRIES });
      }
    },
  };
}

/** Runs the job once an hour when it is asked every minute, and never at :41 to :46, when the hourly
 *  imports write to the same database. */
export function hourly(job: () => Promise<void>, now: () => number) {
  let done = -1;
  return async () => {
    const hour = Math.floor(now() / HOUR);
    const minute = Math.floor((now() % HOUR) / 60_000);
    if (hour === done || (minute >= 41 && minute <= 46)) return;
    done = hour;
    await job();
  };
}

/** A push to someone's phone through the Bark app. Its answer stays out of the error: it names the key. */
export async function bark(key: string, title: string, body: string, send = fetch): Promise<void> {
  const res = await send("https://api.day.app/push", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ device_key: key, title, body, level: "timeSensitive", group: "Jarvis" }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new Error("Bark: HTTP " + res.status);
}
