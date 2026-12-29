/**
 * Written text, the way the voice should say it. ElevenLabs reads "€57.71" or a URL
 * literally, so money, percents and ISO dates become words, links become "the link in the
 * chat" (the chat copy has them), and our own words get spelled the way we say them. The
 * team can add names to ~/.config/jarvis-meet/pronunciations.json ({"Dželila": "Jeh-lee-la"}).
 */
const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

export const PRONOUNCE: Record<string, string> = {
  LoveIQ: "Love I Q",
  AP: "A P",
  KPI: "K P I",
  KPIs: "K P Is",
  GA4: "G A 4",
  DPIA: "D P I A",
  CTA: "C T A",
};

const DE_ONES = [
  "null",
  "eins",
  "zwei",
  "drei",
  "vier",
  "fünf",
  "sechs",
  "sieben",
  "acht",
  "neun",
  "zehn",
  "elf",
  "zwölf",
  "dreizehn",
  "vierzehn",
  "fünfzehn",
  "sechzehn",
  "siebzehn",
  "achtzehn",
  "neunzehn",
];
const DE_TENS = [
  "",
  "",
  "zwanzig",
  "dreißig",
  "vierzig",
  "fünfzig",
  "sechzig",
  "siebzig",
  "achtzig",
  "neunzig",
];
/** A whole number in German words (57 → "siebenundfünfzig"), up to 999 999. */
export function deutsch(n: number): string {
  if (n < 20) return DE_ONES[n] ?? String(n);
  if (n < 100) {
    const o = n % 10;
    const t = DE_TENS[Math.floor(n / 10)]!;
    return o ? (o === 1 ? "ein" : DE_ONES[o]) + "und" + t : t;
  }
  if (n < 1000) {
    const h = Math.floor(n / 100);
    return (h === 1 ? "ein" : DE_ONES[h]) + "hundert" + (n % 100 ? deutsch(n % 100) : "");
  }
  if (n < 1_000_000) {
    const k = Math.floor(n / 1000);
    return (k === 1 ? "ein" : deutsch(k)) + "tausend" + (n % 1000 ? deutsch(n % 1000) : "");
  }
  return String(n);
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const unit = (n: string, one: string, many: string) => (n === "1" ? one : many);

/** The same words in German and Bosnian, for a call in those (20 Dec). */
const WORDS: Record<
  "en" | "de" | "bs",
  {
    link: string;
    euro: [string, string];
    dollar: [string, string];
    percent: string;
    months: string[];
    date: (d: number, month: string, y: string) => string;
    /** An amount in euros (and cents) as the voice says it best: a round trip through speech-to-text. */
    money: (euros: string, cents?: string) => string;
  }
> = {
  en: {
    link: "the link in the chat",
    euro: ["euro", "euros"],
    dollar: ["dollar", "dollars"],
    percent: "percent",
    months: MONTHS,
    date: (d, m, y) => `${d} ${m} ${y}`,
    // "0 euros" came out as "yo-yuros" (Meet's captions, 24 Dec)
    money: (a, c) =>
      a !== "0"
        ? `${a} ${unit(a, "euro", "euros")}${c ? " " + c : ""}`
        : Number(c)
          ? `${Number(c)} ${unit(String(Number(c)), "cent", "cents")}`
          : "zero euros",
  },
  de: {
    link: "dem Link im Chat",
    euro: ["Euro", "Euro"],
    dollar: ["Dollar", "Dollar"],
    percent: "Prozent",
    months: [
      "Januar",
      "Februar",
      "März",
      "April",
      "Mai",
      "Juni",
      "Juli",
      "August",
      "September",
      "Oktober",
      "November",
      "Dezember",
    ],
    date: (d, m, y) => `${d}. ${m} ${y}`,
    // digits after "Euro" came back garbled ("14 Euro 46" as "14 Euro Sepette"); words came back right
    money: (a, c) => {
      const n = Number(a.replace(/[.,]/g, ""));
      return `${n === 1 ? "ein" : deutsch(n)} Euro${c ? " " + deutsch(Number(c)) : ""}`;
    },
  },
  bs: {
    link: "linku u chatu",
    euro: ["euro", "eura"],
    dollar: ["dolar", "dolara"],
    percent: "posto",
    months: [
      "januar",
      "februar",
      "mart",
      "april",
      "maj",
      "juni",
      "juli",
      "august",
      "septembar",
      "oktobar",
      "novembar",
      "decembar",
    ],
    date: (d, m, y) => `${d}. ${m} ${y}`,
    money: (a, c) => `${a} ${unit(a, "euro", "eura")}${c ? ` i ${c} cent` : ""}`,
  },
};

export function speakable(
  text: string,
  extra: Record<string, string> = {},
  lang: "en" | "de" | "bs" = "en"
): string {
  const w = WORDS[lang];
  let s = text.replace(/https?:\/\/\S+?(?=[\s,)]|\.(?:\s|$)|$)/g, w.link);
  s = s.replace(/€\s?(\d[\d,]*)\.(\d{2})\b/g, (_m, a: string, c: string) => w.money(a, c));
  s = s.replace(/€\s?(\d[\d,]*)\b/g, (_m, a: string) => w.money(a));
  // "EUR 1.99" as "€1.99"; in German or Bosnian "1.384,97 €" and "57,71 Euro" too (20 Dec round trip)
  s = s.replace(/\bEUR\s?(\d[\d,]*)\.(\d{2})\b/g, (_m, a: string, c: string) => w.money(a, c));
  if (lang !== "en")
    s = s.replace(
      /(?:(?:€|\bEUR)\s?)?\b(\d{1,3}(?:\.\d{3})+|\d+),(\d{2})\s?(?:€|Euro\b|EUR\b|eura?\b)/g,
      (_m, a: string, c: string) => w.money(a.replace(/\./g, ""), c)
    );
  s = s.replace(/\bEUR\s?(\d[\d,]*)\b(?![.,]\d)/g, (_m, a: string) => w.money(a));
  // whole euros in a German answer ("29 Euro"), in words too
  if (lang === "de")
    s = s.replace(/\b(\d{1,3}(?:\.\d{3})+|\d+)\s?(?:€|Euro\b)/g, (_m, a: string) =>
      w.money(a.replace(/\./g, ""))
    );
  s = s.replace(
    /\$\s?(\d[\d,]*)\.(\d{2})\b/g,
    (_m, a: string, c: string) => `${a} ${unit(a, ...w.dollar)} ${c}`
  );
  s = s.replace(/\$\s?(\d[\d,]*)\b/g, (_m, a: string) => `${a} ${unit(a, ...w.dollar)}`);
  s = s.replace(/(\d)\s?%/g, "$1 " + w.percent);
  // "9,7 Prozent": a German decimal, in words
  if (lang === "de")
    s = s.replace(/\b(\d+),(\d+) Prozent\b/g, (_m, a: string, b: string) =>
      [deutsch(Number(a)), "Komma", ...[...b].map((d) => deutsch(Number(d))), "Prozent"].join(" ")
    );
  s = s.replace(/\b(20\d\d)-(\d\d)-(\d\d)\b/g, (_m, y: string, m: string, d: string) =>
    w.date(Number(d), w.months[Number(m) - 1] ?? m, y)
  );
  // the team's spellings are for the English voice: the German and Croatian ones say names natively
  for (const [word, said] of Object.entries({ ...PRONOUNCE, ...(lang === "en" ? extra : {}) })) {
    s = s.replace(new RegExp(`(?<![\\p{L}\\p{N}])${escapeRe(word)}(?![\\p{L}\\p{N}])`, "gu"), said);
  }
  return s;
}
