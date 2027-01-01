import logger from "@shared/observability/logger";
import { checksForMira } from "./checks";
import { MVP_ONLY } from "./config";
import { goalsForPrompt } from "./goals";
import { journalContext } from "./journal";
import type { PersonContext } from "./prompt";
import { findAssessment, type MiraProfile } from "./store";

/**
 * What Mira may know of a signed-in person when she replies, each part only as they allowed it in
 * Settings: the same on the web and on WhatsApp. A part that can't be read is left out. The MVP
 * hides goals, self-checks and the journal (config.ts): Mira reads none of them.
 */
export async function personFor(profile: MiraProfile, email: string): Promise<PersonContext> {
  const [assessment, checks, goals, journal] = await Promise.all([
    profile.use_assessment ? findAssessment(email).catch(() => null) : null,
    // Self-check bands only with "Mira may use my check results"; a failed read adds none.
    MVP_ONLY ? [] : checksForMira(profile.id).catch(() => []),
    // Challenges & goals: their goals on the go, so Mira can check in.
    MVP_ONLY
      ? []
      : goalsForPrompt(profile.id, profile.time_zone).catch((err: unknown) => {
          logger.warn({ err }, "mira: goals were not read for the chat");
          return [];
        }),
    // The daily journal's last 7 days, only if the person let Mira read it (server/journal.ts).
    MVP_ONLY ? null : journalContext(profile.id).catch(() => null),
  ]);
  return {
    signedIn: true,
    name: profile.name,
    gender: profile.gender,
    country: profile.country,
    archetype: assessment?.archetype ?? null,
    replyLanguage: profile.reply_language,
    goals,
    checks,
    journal,
  };
}
