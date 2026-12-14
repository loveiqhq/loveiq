/**
 * AP › AI coach › Coach studio (board 09, "Coach config · Mira (admin)", Marcus and Sanjin): the
 * team edits a coach's settings as a draft, publishes the draft as the version Mira reads
 * (features/mira/server/coach-config.ts), can bring an older version back into the draft, and can
 * take the published version off so Mira reads the settings in code again. One row per version in
 * mira_coach_config (migration 20261201090000); saving and publishing go through its two
 * functions, which refuse to overwrite what someone else saved in between (PT409, which PostgREST
 * answers with 409 at once; migration 20261213224500).
 */
import { supabaseFetch } from "@features/admin/server/supabase";
import { COACHES } from "@features/mira/content/coaches";
import { composeStable } from "@features/mira/coach-config/compose";
import { bundledCoachConfig } from "@features/mira/coach-config/defaults";
import { CoachConfigSchema, type CoachConfig } from "@features/mira/coach-config/schema";
import { getCoachConfig, resetCoachConfigCache } from "@features/mira/server/coach-config";
import { askModel, type MiraTurn } from "@features/mira/server/model";
import { parseReply } from "@features/mira/server/safety";

/** A coach's id in the studio: lower case, like the roster's (content/coaches.ts). */
export const COACH_ID = /^[a-z][a-z0-9-]{1,31}$/;

export type StudioVersion = {
  version: number;
  status: "draft" | "published" | "archived";
  savedBy: string;
  savedAt: string;
  publishedBy: string | null;
  publishedAt: string | null;
  note: string | null;
};

export type StudioCoach = {
  coach: string;
  name: string;
  challenge: string;
  /** A version is published. */
  live: boolean;
  /** The app talks with this coach (only Mira in the beta). */
  inApp: boolean;
  /** Unpublished changes are saved. */
  draft: boolean;
};

export type StudioState = {
  coaches: StudioCoach[];
  coach: string;
  /** What the studio edits: the draft, else the published version, else the settings in code. */
  config: CoachConfig;
  source: "draft" | "published" | "code";
  draft: { version: number; savedAt: string; savedBy: string } | null;
  published: {
    version: number;
    publishedAt: string | null;
    publishedBy: string | null;
    note: string | null;
  } | null;
  versions: StudioVersion[];
};

type Row = {
  coach: string;
  version: number;
  status: StudioVersion["status"];
  saved_by: string;
  saved_at: string;
  published_by: string | null;
  published_at: string | null;
  note: string | null;
  config?: unknown;
  identity?: { name?: string; challenge?: string } | null;
};

const COLUMNS = "coach,version,status,saved_by,saved_at,published_by,published_at,note";
const BREAKER = "mira-coach-studio";

async function read(path: string): Promise<Row[]> {
  const res = await supabaseFetch(path, { breaker: BREAKER });
  if (!res.ok) throw new Error(`coach studio read failed (${res.status})`);
  return (await res.json()) as Row[];
}

const valid = (raw: unknown): CoachConfig | null => {
  const parsed = CoachConfigSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
};

/**
 * Mira's settings as another coach's start: its own name and challenge, none of her promise or
 * character.
 */
function asCoach(mira: CoachConfig, own: { name: string; challenge: string }): CoachConfig {
  const config = structuredClone(mira);
  const { name, challenge } = own;
  config.identity = { ...config.identity, name, challenge, promise: "", character: "" };
  return config;
}

/** The studio's view of one coach, and the list of coaches beside it. */
export async function studioState(coach: string): Promise<StudioState> {
  const [current, list, history] = await Promise.all([
    read(
      `/rest/v1/mira_coach_config?status=neq.archived&select=coach,status,identity:config->identity`
    ),
    read(
      `/rest/v1/mira_coach_config?coach=eq.${coach}&status=in.(draft,published)&select=${COLUMNS},config`
    ),
    read(
      `/rest/v1/mira_coach_config?coach=eq.${coach}&select=${COLUMNS}&order=version.desc&limit=100`
    ),
  ]);
  const draftRow = list.find((r) => r.status === "draft");
  const publishedRow = list.find((r) => r.status === "published");
  const fromDraft = draftRow ? valid(draftRow.config) : null;
  const fromPublished = publishedRow ? valid(publishedRow.config) : null;
  const inCode = bundledCoachConfig();
  const roster = COACHES.find((c) => c.id === coach);
  // A roster coach with nothing saved opens under its own name, never as Mira (12 Dec 2026).
  const config =
    fromDraft ??
    fromPublished ??
    (coach === "mira" || !roster ? inCode : asCoach((await getCoachConfig("mira")).config, roster));
  const source = fromDraft ? "draft" : fromPublished ? "published" : "code";

  const byCoach = new Map<
    string,
    { live: boolean; draft: boolean; name?: string; challenge?: string }
  >();
  for (const r of current) {
    const seen = byCoach.get(r.coach) ?? { live: false, draft: false };
    if (r.status === "published") seen.live = true;
    if (r.status === "draft") seen.draft = true;
    // The draft names the coach where there is one, as the studio opens the draft.
    if (r.status === "draft" || seen.name === undefined) {
      seen.name = r.identity?.name ?? seen.name;
      seen.challenge = r.identity?.challenge ?? seen.challenge;
    }
    byCoach.set(r.coach, seen);
  }
  const coaches: StudioCoach[] = COACHES.map((c) => {
    const seen = byCoach.get(c.id);
    byCoach.delete(c.id);
    // Nothing saved: named as the studio opens it, Mira by her settings in code, the rest by the
    // roster.
    const own = c.id === "mira" ? inCode.identity : c;
    return {
      coach: c.id,
      name: seen?.name ?? own.name,
      challenge: seen?.challenge ?? own.challenge,
      live: seen?.live ?? false,
      inApp: c.id === "mira",
      draft: seen?.draft ?? false,
    };
  });
  for (const [id, seen] of byCoach) {
    coaches.push({
      coach: id,
      name: seen.name ?? id,
      challenge: seen.challenge ?? "",
      live: seen.live,
      inApp: false,
      draft: seen.draft,
    });
  }

  return {
    coaches,
    coach,
    config,
    source,
    draft: draftRow
      ? { version: draftRow.version, savedAt: draftRow.saved_at, savedBy: draftRow.saved_by }
      : null,
    published: publishedRow
      ? {
          version: publishedRow.version,
          publishedAt: publishedRow.published_at,
          publishedBy: publishedRow.published_by,
          note: publishedRow.note,
        }
      : null,
    versions: history.map((r) => ({
      version: r.version,
      status: r.status,
      savedBy: r.saved_by,
      savedAt: r.saved_at,
      publishedBy: r.published_by,
      publishedAt: r.published_at,
      note: r.note,
    })),
  };
}

export type SaveResult =
  { ok: true; version: number; savedAt: string } | { ok: false; reason: "stale" };
export type PublishResult =
  { ok: true; version: number; publishedAt: string } | { ok: false; reason: "stale" | "no-draft" };

async function rpc(name: string, body: Record<string, unknown>) {
  const res = await supabaseFetch(`/rest/v1/rpc/${name}`, {
    method: "POST",
    body: JSON.stringify(body),
    breaker: BREAKER,
  });
  if (res.ok) return { ok: true as const, data: (await res.json()) as Record<string, unknown> };
  const err = (await res.json().catch(() => ({}))) as { code?: string };
  return { ok: false as const, code: err.code ?? "", status: res.status };
}

/** Saves the coach's draft (the next version when there is none). */
export async function saveDraft(
  coach: string,
  config: CoachConfig,
  by: string,
  expectedSavedAt: string | null
): Promise<SaveResult> {
  const out = await rpc("mira_save_coach_draft", {
    p_coach: coach,
    p_config: config,
    p_by: by,
    p_expected_saved_at: expectedSavedAt,
  });
  if (out.ok)
    return { ok: true, version: Number(out.data.version), savedAt: String(out.data.saved_at) };
  if (out.code === "PT409") return { ok: false, reason: "stale" };
  throw new Error(`coach studio save failed (${out.status} ${out.code})`);
}

/** Publishes the draft: Mira uses it from her next reply (within a minute everywhere). */
export async function publishDraft(
  coach: string,
  by: string,
  note: string | null,
  expectedSavedAt: string | null
): Promise<PublishResult> {
  const out = await rpc("mira_publish_coach_config", {
    p_coach: coach,
    p_by: by,
    p_note: note,
    p_expected_saved_at: expectedSavedAt,
  });
  if (out.ok) {
    resetCoachConfigCache();
    return {
      ok: true,
      version: Number(out.data.version),
      publishedAt: String(out.data.published_at),
    };
  }
  if (out.code === "PT409") return { ok: false, reason: "stale" };
  if (out.code === "P0002") return { ok: false, reason: "no-draft" };
  throw new Error(`coach studio publish failed (${out.status} ${out.code})`);
}

/**
 * Back to the settings in code: archives the published version, so none is published and Mira
 * composes her instructions from the code again (this server at once, every other within its
 * minute's cache). The version stays in Versions, to restore. Only while it is still the one the
 * screen saw: one conditional update, never retried, and no row changed means the screen is out
 * of date (someone published another version, or went back already).
 */
export async function backToCode(
  coach: string,
  version: number
): Promise<{ ok: true; version: number } | { ok: false; reason: "stale" }> {
  const res = await supabaseFetch(
    `/rest/v1/mira_coach_config?coach=eq.${coach}&status=eq.published&version=eq.${version}&select=version`,
    {
      method: "PATCH",
      body: JSON.stringify({ status: "archived" }),
      headers: { Prefer: "return=representation" },
      breaker: BREAKER,
    }
  );
  if (!res.ok) throw new Error(`coach studio back to code failed (${res.status})`);
  if (!((await res.json()) as unknown[]).length) return { ok: false, reason: "stale" };
  resetCoachConfigCache();
  return { ok: true, version };
}

/** Brings an older version back as the draft (publish it to make it live again). */
export async function restoreVersion(
  coach: string,
  version: number,
  by: string,
  expectedSavedAt: string | null
): Promise<SaveResult | { ok: false; reason: "missing" }> {
  const [row] = await read(
    `/rest/v1/mira_coach_config?coach=eq.${coach}&version=eq.${version}&select=config&limit=1`
  );
  const config = row ? valid(row.config) : null;
  if (!config) return { ok: false, reason: "missing" };
  return saveDraft(coach, config, by, expectedSavedAt);
}

/**
 * A new coach, started from Mira's live settings with its own name and challenge. It stays in the
 * studio: only Mira talks in the app until a coach of its own is built.
 */
export async function newCoach(
  coach: string,
  identity: { name: string; challenge: string },
  by: string
): Promise<SaveResult | { ok: false; reason: "exists" }> {
  const taken = await read(`/rest/v1/mira_coach_config?coach=eq.${coach}&select=coach&limit=1`);
  if (taken.length || coach === "mira") return { ok: false, reason: "exists" };
  return saveDraft(coach, asCoach((await getCoachConfig("mira")).config, identity), by, null);
}

/**
 * "Test in chat": one reply from the settings on screen, saved or not; nothing is stored. Its
 * tokens count toward Mira's monthly AI spend like any reply (model.ts records every one).
 */
export async function testReply(
  config: CoachConfig,
  turns: MiraTurn[]
): Promise<{ ok: true; reply: string } | { ok: false; reason: string }> {
  // The conversation opens with the person, as in the chat (a long test's oldest turns are cut).
  const from = turns.slice(turns.findIndex((t) => t.role === "user"));
  const stable = composeStable(config, { goalOffer: "" });
  const personal = [
    "ABOUT THIS CONVERSATION",
    "This is a test chat by the team in the coach studio, not a real person. Answer exactly as you would answer a person.",
    "Reply in the language of the person's own latest words (English when you can't tell).",
  ].join("\n");
  const out = await askModel(stable, personal, from, undefined, {
    main: config.model.main,
    fallback: config.model.fallback,
  });
  if (!out.ok) return { ok: false, reason: out.reason };
  return { ok: true, reply: parseReply(out.text).text };
}
