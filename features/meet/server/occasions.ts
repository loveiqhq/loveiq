/**
 * What today means for someone joining the call: their birthday, or another year at LoveIQ (Eman,
 * 17 Dec: birthdays and work anniversaries in greetings; 19 Dec: "find them"). The dates live in a
 * private file on the Mac Studio (~/.config/jarvis-meet/people.json), never in this public
 * repository, and come only from the company's own records or from the people themselves.
 * Jarvis never says an age.
 */
export interface Occasion {
  name: string;
  /** MM-DD */
  birthday?: string;
  /** YYYY-MM-DD, their first working day at LoveIQ */
  started?: string;
}

/** Today where the team is, as YYYY-MM-DD. */
export const teamDay = (d: Date) => d.toLocaleDateString("en-CA", { timeZone: "Europe/Berlin" });

/** A line for the greeting prompt, or null on an ordinary day. */
export function occasionFor(name: string, today: Date, people: readonly Occasion[]): string | null {
  const want = name.trim().toLowerCase();
  const first = (s: string) => s.trim().toLowerCase().split(/\s+/)[0] ?? "";
  const sameFirst = people.filter((p) => first(p.name) === first(want));
  const p =
    people.find((x) => x.name.toLowerCase() === want) ??
    (sameFirst.length === 1 ? sameFirst[0] : undefined);
  if (!p) return null;
  const who = p.name.trim().split(/\s+/)[0]!;
  const day = teamDay(today);
  if (p.birthday === day.slice(5))
    return `It is ${who}'s birthday today: wish them a happy birthday warmly, and never mention an age.`;
  if (p.started && p.started.slice(5) === day.slice(5)) {
    const years = Number(day.slice(0, 4)) - Number(p.started.slice(0, 4));
    if (years >= 1)
      return `Today ${who} has been at LoveIQ for ${years} year${years === 1 ? "" : "s"}: congratulate them warmly in a few words.`;
  }
  return null;
}
