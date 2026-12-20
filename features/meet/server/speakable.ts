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
  }
> = {
  en: {
    link: "the link in the chat",
    euro: ["euro", "euros"],
    dollar: ["dollar", "dollars"],
    percent: "percent",
    months: MONTHS,
    date: (d, m, y) => `${d} ${m} ${y}`,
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
  },
};

export function speakable(
  text: string,
  extra: Record<string, string> = {},
  lang: "en" | "de" | "bs" = "en"
): string {
  const w = WORDS[lang];
  let s = text.replace(/https?:\/\/\S+?(?=[\s,)]|\.(?:\s|$)|$)/g, w.link);
  s = s.replace(
    /€\s?(\d[\d,]*)\.(\d{2})\b/g,
    (_m, a: string, c: string) => `${a} ${unit(a, ...w.euro)} ${c}`
  );
  s = s.replace(/€\s?(\d[\d,]*)\b/g, (_m, a: string) => `${a} ${unit(a, ...w.euro)}`);
  s = s.replace(
    /\$\s?(\d[\d,]*)\.(\d{2})\b/g,
    (_m, a: string, c: string) => `${a} ${unit(a, ...w.dollar)} ${c}`
  );
  s = s.replace(/\$\s?(\d[\d,]*)\b/g, (_m, a: string) => `${a} ${unit(a, ...w.dollar)}`);
  s = s.replace(/(\d)\s?%/g, "$1 " + w.percent);
  s = s.replace(/\b(20\d\d)-(\d\d)-(\d\d)\b/g, (_m, y: string, m: string, d: string) =>
    w.date(Number(d), w.months[Number(m) - 1] ?? m, y)
  );
  for (const [word, said] of Object.entries({ ...PRONOUNCE, ...extra })) {
    s = s.replace(new RegExp(`(?<![\\p{L}\\p{N}])${escapeRe(word)}(?![\\p{L}\\p{N}])`, "gu"), said);
  }
  return s;
}
