/**
 * The call's language: English, German or Bosnian (20 Dec, Eman: "make sure it also does bosnian
 * and german"). Jarvis hears through Meet's live captions, which follow one language at a time,
 * chosen per viewer. Meet has German, and for Bosnian only "Serbian (beta)" (no Bosnian or
 * Croatian, Dec 2026), which may write Cyrillic: `toLatin` turns it back into Bosnian letters.
 * Notes and sources: research_notes/Jarvis multilingual hearing.
 */
export type Lang = "en" | "de" | "bs";

/**
 * Meet's caption language for each: the option's code in Settings > Captions > "Meeting language",
 * and the name the captions bar shows (a live probe, 20 Dec). Meet has no Bosnian or Croatian;
 * Serbian is the closest.
 */
export const CAPTION_LANGUAGE: Record<Lang, { code: string; label: string }> = {
  en: { code: "en-US", label: "English" },
  de: { code: "de-DE", label: "German" },
  bs: { code: "sr-RS", label: "Serbian (Serbia)" },
};

/** The language ElevenLabs is told to speak (Flash v2.5 has Croatian, the closest to Bosnian). */
export const TTS_LANGUAGE: Record<Lang, string | undefined> = { en: undefined, de: "de", bs: "hr" };

export const LANGUAGE_NAME: Record<Lang, string> = { en: "English", de: "German", bs: "Bosnian" };

/** What Jarvis says once it listens in another language. */
export const SWITCHED: Record<Lang, string> = {
  en: "Okay, back to English.",
  de: "Alles klar, ich höre jetzt auf Deutsch zu.",
  bs: "Važi, sada slušam na bosanskom.",
};

/** The chat's labels under an answer, in the call's language (20 Dec). */
export const LABELS: Record<Lang, { sources: string; why: string }> = {
  en: { sources: "Sources", why: "Why" },
  de: { sources: "Quellen", why: "Warum" },
  bs: { sources: "Izvori", why: "Zašto" },
};

/** Said while an answer is on its way, in the call's language. */
export const FILLERS_BY_LANG: Record<Exclude<Lang, "en">, readonly string[]> = {
  de: ["Moment.", "Einen Moment.", "Ich schaue nach.", "Sekunde."],
  bs: ["Sekundu.", "Samo trenutak.", "Da pogledam.", "Momenat."],
};
export const THINK_FILLERS_BY_LANG: Record<Exclude<Lang, "en">, readonly string[]> = {
  de: ["Gute Frage, ich schaue nach.", "Lass mich das kurz prüfen."],
  bs: ["Dobro pitanje, da provjerim.", "Da to pogledam."],
};

const plain = (w: string) =>
  w
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^\p{L}]/gu, "");

/** A language by one of its names in English, German or Bosnian ("German", "Deutsch", "njemački"). */
export function languageWord(word: string): Lang | null {
  const w = plain(word);
  if (/^(?:german|deutsch|deutsche|njemacki|njemackom|nemacki|nemackom)$/.test(w)) return "de";
  if (/^(?:english|englisch|engleski|engleskom|englische)$/.test(w)) return "en";
  if (
    /^(?:bosnian|bosnisch|bosanski|bosanskom|serbian|croatian|srpski|srpskom|hrvatski|hrvatskom|bhs)$/.test(
      w
    )
  )
    return "bs";
  return null;
}

/** A meeting's language from its title: only an explicit mark ("[DE]", "(BS)", "auf Deutsch"). */
export function meetingLanguage(title: string): Lang | null {
  const m = /[[(]\s*(de|bs|bhs|en)\s*[\])]/i.exec(title);
  if (m) return m[1]!.toLowerCase() === "en" ? "en" : m[1]!.toLowerCase() === "de" ? "de" : "bs";
  if (/\b(?:auf deutsch|in german)\b/i.test(title)) return "de";
  if (/\b(?:na bosanskom|in bosnian)\b/i.test(title)) return "bs";
  return null;
}

const CYRILLIC: Record<string, string> = {
  а: "a",
  б: "b",
  в: "v",
  г: "g",
  д: "d",
  ђ: "đ",
  е: "e",
  ж: "ž",
  з: "z",
  и: "i",
  ј: "j",
  к: "k",
  л: "l",
  љ: "lj",
  м: "m",
  н: "n",
  њ: "nj",
  о: "o",
  п: "p",
  р: "r",
  с: "s",
  т: "t",
  ћ: "ć",
  у: "u",
  ф: "f",
  х: "h",
  ц: "c",
  ч: "č",
  џ: "dž",
  ш: "š",
};

/** Serbian Cyrillic in Latin letters (Gaj's alphabet); other text is left as it is. */
export function toLatin(text: string): string {
  if (!/[\u0400-\u04FF]/.test(text)) return text;
  return [...text]
    .map((ch) => {
      const low = ch.toLowerCase();
      const lat = CYRILLIC[low];
      if (lat === undefined) return ch;
      return ch === low ? lat : lat[0]!.toUpperCase() + lat.slice(1);
    })
    .join("");
}
