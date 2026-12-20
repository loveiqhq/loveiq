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

export function speakable(text: string, extra: Record<string, string> = {}): string {
  let s = text.replace(/https?:\/\/\S+?(?=[\s,)]|\.(?:\s|$)|$)/g, "the link in the chat");
  s = s.replace(
    /€\s?(\d[\d,]*)\.(\d{2})\b/g,
    (_m, a: string, c: string) => `${a} ${unit(a, "euro", "euros")} ${c}`
  );
  s = s.replace(/€\s?(\d[\d,]*)\b/g, (_m, a: string) => `${a} ${unit(a, "euro", "euros")}`);
  s = s.replace(
    /\$\s?(\d[\d,]*)\.(\d{2})\b/g,
    (_m, a: string, c: string) => `${a} ${unit(a, "dollar", "dollars")} ${c}`
  );
  s = s.replace(/\$\s?(\d[\d,]*)\b/g, (_m, a: string) => `${a} ${unit(a, "dollar", "dollars")}`);
  s = s.replace(/(\d)\s?%/g, "$1 percent");
  s = s.replace(
    /\b(20\d\d)-(\d\d)-(\d\d)\b/g,
    (_m, y: string, m: string, d: string) => `${Number(d)} ${MONTHS[Number(m) - 1] ?? m} ${y}`
  );
  for (const [word, said] of Object.entries({ ...PRONOUNCE, ...extra })) {
    s = s.replace(new RegExp(`(?<![\\p{L}\\p{N}])${escapeRe(word)}(?![\\p{L}\\p{N}])`, "gu"), said);
  }
  return s;
}
