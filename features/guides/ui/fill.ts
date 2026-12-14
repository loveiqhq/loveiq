/** Fills a label's blanks: fill("Practice {n} of 7", { n: 3 }) is "Practice 3 of 7". */
export function fill(template: string, values: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (blank, key: string) =>
    Object.hasOwn(values, key) ? String(values[key]) : blank
  );
}
