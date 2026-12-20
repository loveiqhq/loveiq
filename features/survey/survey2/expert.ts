/**
 * Survey 2.0's expert question (17004; Mark's board "Q-new-expert", placed on 24 Nov 2026 right
 * after the price question): would the reader like a free talk with one of our experts? On a Yes
 * the board asks for the phone number the expert calls (Marcus): a country code and the number.
 * Retired at the sync of 16 Dec 2026 (HIDDEN_QIDS): only a run that had answered it still shows it.
 *
 * The number travels as the question's text box, the way an "Other" box's words do: under
 * `17004_other`, which submit_survey files as the Yes answer's answer_text. The server keeps it
 * only with a Yes (features/survey/server/answersSchema.ts). It is personal: the team copy and
 * AP's explorer mask it (features/admin/server/team-export.ts), and the field is kept out of
 * session recordings.
 */

import { COUNTRY_CODE_MAP } from "@/data/countries";
import { DIAL_CODES, ZONE_COUNTRY } from "@features/survey/survey2/phoneCodes";

export const EXPERT_QID = "17004";

/** Where the number is kept: the question's text box, an "Other" box's slot. */
export const EXPERT_PHONE_KEY = `${EXPERT_QID}_other`;

/** Mark's board turns Next solid once the number has at least six digits. */
export const EXPERT_PHONE_MIN_DIGITS = 6;

/** The longest number the field takes: E.164 allows 15 digits, with room for spaces. */
export const EXPERT_PHONE_MAX_LENGTH = 24;

/**
 * Every country's calling code, A to Z by name (Eman, 28 Nov 2026: Mark's board listed 17, and 9%
 * of the readers who finished in the 90 days before came from elsewhere, New Zealand the most).
 * Keyed by country, not code: the US, Canada and the Caribbean all dial +1.
 */
export const EXPERT_COUNTRIES: ReadonlyArray<{ iso: string; name: string; code: string }> =
  Object.entries(COUNTRY_CODE_MAP)
    .map(([name, iso]) => ({ iso, name, code: DIAL_CODES[iso] ?? "" }))
    .filter((c) => c.code)
    .sort((a, b) => a.name.localeCompare(b.name, "en"));

/** Germany's when the browser names no country (Mark's board). */
export const EXPERT_DEFAULT_COUNTRY = "DE";
export const EXPERT_DEFAULT_CODE = "+49";

/** The country a code was most likely picked for, when the stored number can't say: +1 is the US. */
const PRIMARY_FOR_CODE: Readonly<Record<string, string>> = { "+1": "US", "+7": "RU", "+39": "IT" };

export function expertDialCode(iso: string): string {
  return DIAL_CODES[iso] ?? EXPERT_DEFAULT_CODE;
}

/** The closed field's short label, as Mark's board writes it: "DE +49", "UK +44". */
export function expertCountryLabel(iso: string): string {
  return `${iso === "GB" ? "UK" : iso} ${expertDialCode(iso)}`;
}

/** Which country a stored code shows: the one the reader is in or picked when it dials that code. */
export function expertCountryFor(code: string, prefer: string): string {
  if (expertDialCode(prefer) === code) return prefer;
  return PRIMARY_FOR_CODE[code] ?? EXPERT_COUNTRIES.find((c) => c.code === code)?.iso ?? prefer;
}

/** A language tag's country, or the likely one for a bare language ("fa" is Iran's). */
function regionOf(tag: string): string | undefined {
  const region = /-([A-Za-z]{2})(?:-|$)/.exec(tag)?.[1]?.toUpperCase();
  if (region) return region;
  try {
    return new Intl.Locale(tag).maximize().region;
  } catch {
    return undefined;
  }
}

/**
 * The country the field starts with (Mark, 24 Nov: "pre-set based on their browser country"). The
 * question comes before the details page's country, so the browser tells it: its time zone first
 * (where the phone is), then its languages' country. A language says "US" for most English
 * set-ups, so a +1 country needs an American time zone too. Germany's when nothing matches.
 */
export function guessExpertCountry(
  timeZone: string | undefined,
  languages: readonly string[]
): string {
  const byZone = timeZone ? ZONE_COUNTRY[timeZone] : undefined;
  if (byZone) return byZone;
  for (const tag of languages) {
    const region = regionOf(tag);
    if (!region || !DIAL_CODES[region]) continue;
    if (DIAL_CODES[region] === "+1" && !timeZone?.startsWith("America/")) continue;
    return region;
  }
  return EXPERT_DEFAULT_COUNTRY;
}

/** A Yes: the answer the phone number goes with. */
export function isExpertYes(answer: unknown): boolean {
  return typeof answer === "string" && /^yes\b/i.test(answer.trim());
}

/** The code and the number as typed, as one string: "+49 151 2345678". */
export function joinExpertPhone(code: string, number: string): string {
  return `${code} ${number}`;
}

/** The stored string back into its code and number; nothing stored yet reads as `fallback`. */
export function splitExpertPhone(
  value: unknown,
  fallback: string = EXPERT_DEFAULT_CODE
): { code: string; number: string } {
  const text = typeof value === "string" ? value : "";
  const match = /^(\+\d{1,4}) (.*)$/.exec(text);
  if (!match) return { code: fallback, number: text };
  return { code: match[1]!, number: match[2]! };
}

/** Whether the number has enough digits for a call (the country code not counted). */
export function expertPhoneValid(value: unknown): boolean {
  return splitExpertPhone(value).number.replace(/\D/g, "").length >= EXPERT_PHONE_MIN_DIGITS;
}

/** The screen's words: Mark's board, and our line for a number that is missing. */
export const EXPERT_COPY = {
  /** The helper's first words, bold on the board. */
  guideLead: "It's free.",
  freeTag: "Free",
  phoneLabel: "Your phone number",
  codeLabel: "Country code",
  phonePlaceholder: "Phone number",
  /** The board's line, then how to take the number back (DPO, 28 Nov 2026; privacy policy §3.6). */
  phoneHelper:
    "So one of our experts can call you to set up your free talk. You can ask us to delete your number any time at hello@loveiq.org.",
  phoneMissing: "Add your phone number so an expert can call you.",
} as const;
