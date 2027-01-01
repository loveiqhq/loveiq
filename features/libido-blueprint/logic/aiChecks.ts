/**
 * The checks every AI paragraph passes before a reader sees it: Sanjin's checks.py (Engine · Final),
 * rule for rule, plus what the AI Prompt's §2 lists for code ("Checks by code": only full stops and
 * commas, no test name, no gender mistakes, one plain paragraph), no "your partner" for someone without
 * one, and no years together or past year that the card doesn't give. A paragraph that fails is written
 * again, at most twice; then our stand-in sentences show (server/aiParagraphs.ts).
 */
import { addsTime, type ReasonFacts } from "./aiFacts";

/** checks.py's STOP: small or expected words that may come three times. */
const STOP = new Set(
  "about their there which would could should other partner partners desire women men’s women’s your with that this than when what more most from they them have into just only".split(
    " "
  )
);
const SIGNPOST = /\b(In short|In essence|Put simply|Interestingly)\b/g;

/** The model's reply as one plain paragraph: no wrapping quotes, typographic apostrophes as in the library, our own closing line never twice. */
export function cleanParagraph(raw: string, closing: string | null = null): string {
  let t = raw
    .trim()
    .replace(/^["“”']+|["“”']+$/g, "")
    .replace(/'/g, "’")
    .replace(/[ \t]+/g, " ")
    .trim();
  if (closing && t.endsWith(closing)) t = t.slice(0, -closing.length).trim();
  return t;
}

function repeats(t: string): string[] {
  const n = new Map<string, number>();
  for (const w of t.toLowerCase().match(/[a-z’']{5,}/g) ?? [])
    if (!STOP.has(w)) n.set(w, (n.get(w) ?? 0) + 1);
  return [...n].filter(([, c]) => c >= 3).map(([w, c]) => `${w} ×${c}`);
}

/**
 * What is wrong with a paragraph for this card: an empty list means it may be shown. The model reads
 * these lines before its next try, so each says what to do.
 */
export function paragraphFailures(
  t: string,
  f: Pick<ReasonFacts, "shape" | "closing" | "gender" | "partner" | "card">
): string[] {
  // checks.py counts the safety reasons' closing line with the paragraph.
  const full = f.closing ? `${t} ${f.closing}` : t;
  const words = full.split(/\s+/).filter(Boolean).length;
  const safety = f.shape === "S";
  const rep = repeats(t);
  const stray = full.replace(/([A-Za-z])-(?=[A-Za-z])/g, "$1").replace(/[A-Za-zÀ-ÿ0-9\s’'.,]/g, "");
  const genderOk =
    f.gender === "M"
      ? !/\bwomen\b/i.test(full) && (!/sex drive/i.test(f.card) || /sex drive/i.test(t))
      : f.gender === "W"
        ? !/\bmen\b|sex drive/i.test(full)
        : !/\b(wo)?men\b|sex drive/i.test(full);
  const rules: [boolean, string][] = [
    [words >= 45 && words <= (safety ? 115 : 95), `45 to ${safety ? 115 : 95} words (${words})`],
    [!/[:;—–]/.test(full), "no colon, semicolon or dash"],
    [!/\d/.test(full), "no digits"],
    [!/\b(he|she|him|her|his|hers)\b/i.test(full), "no he or she"],
    [!/your (answers|results)|you scored/i.test(full), "no “your answers”"],
    [(full.match(/most (women|men|people)/g) ?? []).length <= 1, "“most women/men” at most once"],
    [!rep.length, `no word more than twice: ${rep.join(", ")}`],
    // The AI Prompt's own list (§2) and the gaps it leaves.
    [!/\n/.test(t), "one plain paragraph"],
    [!stray, `only full stops and commas (${stray})`],
    [!/\b(SESII|SDI|PHQ|GAD|PSS)\b|Libido Blueprint/i.test(full), "no test name"],
    [
      genderOk,
      f.gender === "M"
        ? "compare with men, never women, and say “sex drive” for how much he wants sex"
        : `compare with ${f.gender === "W" ? "women, never men" : "people, never women or men"}, and say “desire”, never “sex drive”`,
    ],
    [!/\b(husband|wife|boyfriend|girlfriend)\b/i.test(full), "the partner never gendered"],
    [f.partner || !/\byour partner\b/i.test(full), "no “your partner” without a partner"],
    [!addsTime(t, f.card), "nothing about how long or since when, the card doesn’t say it"],
  ];
  if (f.shape === "A") rules.push([t.startsWith("For you"), "shape A opens with “For you”"]);
  if (f.shape === "B" || f.shape === "C")
    rules.push([!t.startsWith("For you, it’s mostly about"), "not the shape A opening"]);
  if (safety) {
    rules.push(
      [!/\b(in short|in essence|put simply|interestingly)\b/i.test(t), "no signpost"],
      [
        !/(depress|anxiety|disorder|dysfunction|diagnos|menopause|testosterone)/i.test(t),
        "no clinical words",
      ],
      [!t.startsWith("You mentioned"), "no “You mentioned” opening"]
    );
  }
  if (f.shape === "D0") {
    rules.push(
      [t.startsWith("What feeds your"), "opens with what feeds their desire"],
      [!/nothing (is )?wrong|problem/i.test(t), "no problem framing"]
    );
  }
  if (!safety)
    rules.push([
      (t.match(SIGNPOST) ?? []).length === 1,
      "exactly one of “In short”, “In essence”, “Put simply” and “Interestingly”",
    ]);
  return rules.filter(([ok]) => !ok).map(([, rule]) => rule);
}
