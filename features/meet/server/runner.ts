import type { Meeting } from "./calendar";

/**
 * Which calendar meetings the bot should join now. Invite teamwork@ to a meeting and it comes;
 * a line "jarvis: off" in the invite keeps it out, "jarvis: quiet" (or answer, suggest,
 * correct) sets how much it says. Anyone on the invite from outside the company's domains
 * starts it in the mode where it shares no company records.
 */
export type RunnerConfig = {
  /** Only meetings these people set up (empty = anyone's). */
  organizers: string[];
  /** Email domains of the company; everyone else counts as an outsider. */
  companyDomains: string[];
  /** Save decisions, tasks and research requests from its calls (on after the team knows). */
  writeback?: boolean;
};
export type Join = { key: string; url: string; args: string[] };

const JOIN_EARLY_MS = 60_000;
const MODES = ["quiet", "answer", "suggest", "correct"];
/** Room and group calendars on an invite are not people. */
const NOT_A_PERSON = /\.calendar\.google\.com$/;

export function toJoin(
  meetings: Meeting[],
  now: Date,
  joined: Set<string>,
  cfg: RunnerConfig
): Join[] {
  const t = now.getTime();
  const out: Join[] = [];
  for (const m of meetings) {
    const key = m.uid + "@" + m.start.toISOString();
    if (joined.has(key) || t < m.start.getTime() - JOIN_EARLY_MS || t >= m.end.getTime()) continue;
    if (cfg.organizers.length && !cfg.organizers.includes(m.organizer ?? "")) continue;
    const setting = /^\s*jarvis:\s*(\w+)/im.exec(m.description)?.[1]?.toLowerCase();
    if (setting === "off") continue;
    const args = [m.meetUrl, "--topic", m.summary, "--ends-at", m.end.toISOString()];
    if (setting && MODES.includes(setting)) args.push("--mode", setting);
    const outsiders = m.attendees.some(
      (a) =>
        !NOT_A_PERSON.test(a.email) && !cfg.companyDomains.includes(a.email.split("@")[1] ?? "")
    );
    if (outsiders) args.push("--outsiders");
    if (cfg.writeback && !outsiders) args.push("--write-back");
    out.push({ key, url: m.meetUrl, args });
  }
  return out;
}
