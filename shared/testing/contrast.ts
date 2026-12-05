/**
 * WCAG 2.2 contrast for the tests that check a colour pair: text on a button, a placeholder on
 * its box. jsdom applies no stylesheet, so these tests read the colours from the CSS or from a
 * class list.
 */

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5]
    .map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}

/** The contrast ratio of two #rrggbb colours (1 to 21). */
export function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
}

/**
 * The #rrggbb colours of the first linear-gradient(…) in a CSS value or a class list (Tailwind's
 * `bg-[linear-gradient(…)]` too). A gradient is never lighter between its colours than at the
 * lighter of them, so its colours are where white words read worst.
 */
export function gradientColours(text: string): string[] {
  const gradient = /linear-gradient\(([^)]*)\)/.exec(text)?.[1] ?? "";
  return gradient.match(/#[0-9a-f]{6}/gi) ?? [];
}
