/**
 * Coach studio: the settings Mira runs on (board 09, "Coach config · Mira (admin)"). Mira reads
 * the published version of her settings (mira_coach_config, migration 20261201090000) and falls
 * back to the settings in code (coach-config/defaults.ts) when none is published, the read fails
 * or the version doesn't pass the schema, so a broken save never stops her. Read at most once a
 * minute per server instance: a publish reaches every reply within a minute.
 */
import { supabaseFetch } from "@features/admin/server/supabase";
import logger from "@shared/observability/logger";

import { bundledCoachConfig } from "../coach-config/defaults";
import { CoachConfigSchema, type CoachConfig } from "../coach-config/schema";
import miraConfig from "../content/mira-config.json";
import type { MiraScreenSettings } from "../ui/MiraScreenSettings";

/** The settings in use and their published version (null: the settings in code). */
export type LiveCoachConfig = { config: CoachConfig; version: number | null };

export const COACH_CONFIG_CACHE_MS = 60_000;
const cache = new Map<string, { at: number; value: Promise<LiveCoachConfig> }>();
let missingTableSaid = false;

/** Forget what was read (tests, and this instance right after a publish). */
export function resetCoachConfigCache(): void {
  cache.clear();
}

async function readPublished(coach: string): Promise<LiveCoachConfig> {
  const inCode = (): LiveCoachConfig => ({ config: bundledCoachConfig(), version: null });
  try {
    const res = await supabaseFetch(
      `/rest/v1/mira_coach_config?coach=eq.${encodeURIComponent(coach)}&status=eq.published&select=version,config&limit=1`,
      { breaker: "mira-coach-config" }
    );
    if (res.status === 404) {
      // The table isn't on this database yet (a deployment ahead of its migration).
      if (!missingTableSaid)
        logger.warn({ coach }, "mira coach config: no table yet, using the settings in code");
      missingTableSaid = true;
      return inCode();
    }
    if (!res.ok) {
      logger.error(
        { status: res.status, coach },
        "mira coach config: read failed, using the settings in code"
      );
      return inCode();
    }
    const rows = (await res.json()) as Array<{ version: number; config: unknown }>;
    const row = rows[0];
    if (!row) return inCode();
    const parsed = CoachConfigSchema.safeParse(row.config);
    if (!parsed.success) {
      logger.error(
        { coach, version: row.version, issues: parsed.error.issues.slice(0, 5) },
        "mira coach config: the published version is invalid, using the settings in code"
      );
      return inCode();
    }
    return { config: parsed.data, version: row.version };
  } catch (err) {
    logger.error({ err, coach }, "mira coach config: read failed, using the settings in code");
    return inCode();
  }
}

/** What the chat screen shows of the settings (ui/MiraScreenSettings.tsx), for app/mira/layout.tsx. */
export function screenSettingsOf(config: CoachConfig): MiraScreenSettings {
  const id = config.identity;
  return {
    starterChips: id.starterChips,
    intakeInvitation: id.intakeInvitation,
    invitationTexts: [...new Set([id.intakeInvitation, miraConfig.intakeInvitation])],
    intakeReplyButtons: id.intakeReplyButtons,
    questions: config.questions,
    styleScales: config.style.scales.map(({ key, label, left, right }) => ({
      key,
      label,
      left,
      right,
    })),
    disclaimer: id.disclaimer,
  };
}

/** The settings Mira uses now: the published version, or the settings in code. */
export function getCoachConfig(coach = "mira", now = Date.now()): Promise<LiveCoachConfig> {
  const hit = cache.get(coach);
  if (hit && now - hit.at < COACH_CONFIG_CACHE_MS) return hit.value;
  const value = readPublished(coach);
  cache.set(coach, { at: now, value });
  return value;
}
