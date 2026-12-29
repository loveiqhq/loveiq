/**
 * Lora and Manrope for the inboxes that load a web font (Apple Mail and iPhone Mail, Outlook for
 * Mac, Samsung Mail, Thunderbird). Gmail and Outlook on Windows never do and draw the Georgia and
 * Arial behind them (Mark, 7 Dec 2026: "Fonts dont match"). Hidden from Outlook on Windows, which
 * draws Times New Roman for a font it sees declared but can't load, and in a <style> of its own, so
 * a client that drops it keeps the layout rules. The files need Access-Control-Allow-Origin
 * (next.config.js): Chromium and Firefox refuse a font without it.
 *
 * ponytail: the newsletter's kit still has its own copy of this list (with one more family); have it
 * import this one the next time that kit changes.
 */
const LATIN =
  "U+0-FF, U+131, U+152-153, U+2BB-2BC, U+2C6, U+2DA, U+2DC, U+304, U+308, U+329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD";
const LATIN_EXT =
  "U+100-2BA, U+2BD-2C5, U+2C7-2CC, U+2CE-2D7, U+2DD-2FF, U+304, U+308, U+329, U+1D00-1DBF, U+1E00-1E9F, U+1EF2-1EFF, U+2020, U+20A0-20AB, U+20AD-20C0, U+2113, U+2C60-2C7F, U+A720-A7FF";

/** The site's own files and ranges (app/fonts.css), the latin alphabets only. */
const FONT_FACES = [
  ["Manrope", "normal", "300 800", "manrope-latin.e310b55a.woff2", LATIN],
  ["Manrope", "normal", "300 800", "manrope-latin-ext.ce093b34.woff2", LATIN_EXT],
  ["Lora", "normal", "400 700", "lora-normal-latin.6b102ab3.woff2", LATIN],
  ["Lora", "normal", "400 700", "lora-normal-latin-ext.55606fbc.woff2", LATIN_EXT],
  ["Lora", "italic", "400 700", "lora-italic-latin.3d536d49.woff2", LATIN],
  ["Lora", "italic", "400 700", "lora-italic-latin-ext.9568adfa.woff2", LATIN_EXT],
] as const;

export function fontFaces(origin: string): string {
  const rules = FONT_FACES.map(
    ([family, style, weight, file, range]) =>
      `@font-face { font-family: "${family}"; font-style: ${style}; font-weight: ${weight}; font-display: swap; src: url("${origin}/fonts/${file}") format("woff2"); unicode-range: ${range}; }`
  ).join("\n  ");
  return `<!--[if !mso]><!-->\n<style>\n  ${rules}\n</style>\n<!--<![endif]-->`;
}
