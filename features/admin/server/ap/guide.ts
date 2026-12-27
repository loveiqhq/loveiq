/**
 * The short guide in AP-Analytics (Mark's Pre Survey Wizard: Survey 2.0's runs see it, behind the
 * `survey_2` switch, and every run while `survey_guide_all` is on): its steps per day from
 * ap_guide_facts (20261123140000), shaped as ap_facts' intro rows, so the Survey page shows its
 * three cards and its consent as it shows the intro's.
 */
import { supabaseFetch } from "@features/admin/server/supabase";
import logger from "@shared/observability/logger";

import type { IntroFact } from "./facts";

const num = (v: unknown): number => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

/** The function's rows as the intro's: the guide has no "skipped to question 1" and no direct. */
export function parseGuideFacts(json: unknown): IntroFact[] {
  if (!Array.isArray(json)) return [];
  return json.flatMap((r): IntroFact[] => {
    if (!r || typeof r !== "object") return [];
    const o = r as Record<string, unknown>;
    return [
      {
        day: String(o.day),
        step: String(o.step),
        n: num(o.n),
        ms: Array.isArray(o.ms) ? o.ms.map(num) : [],
        skipped: 0,
        wentOn: num(o.wentOn),
        left: num(o.left),
        direct: 0,
      },
    ];
  });
}

/**
 * The guide's rows for a range, or null when they can't be read (the function not applied yet, a
 * timeout): the page then leaves the guide's table out and the intro's rows as ap_facts gives them.
 */
export async function fetchGuideFacts(from: string, to: string): Promise<IntroFact[] | null> {
  try {
    const res = await supabaseFetch("/rest/v1/rpc/ap_guide_facts", {
      method: "POST",
      body: JSON.stringify({ p_from: from, p_to: to }),
      timeoutMs: 20_000,
    });
    if (!res.ok) {
      logger.warn({ status: res.status }, "AP survey: the short guide's steps could not be read");
      return null;
    }
    return parseGuideFacts(await res.json());
  } catch (err) {
    logger.warn({ err }, "AP survey: the short guide's steps could not be read");
    return null;
  }
}

/**
 * Since when a switch is on: its last change (`updated_at`, which the admin switch API stamps on
 * every change) while it is on; null while it is off, has no row, or can't be read. A change made
 * by hand in SQL leaves `updated_at` as it was, and a switch forced on in a deployment's settings
 * (its SYSTEM_FLAG_ variable) has no row to show.
 */
export async function switchOnSince(key: string): Promise<string | null> {
  try {
    const res = await supabaseFetch(
      `/rest/v1/system_flags?key=eq.${encodeURIComponent(key)}&select=enabled,updated_at&limit=1`
    );
    if (!res.ok) return null;
    const rows: unknown = await res.json();
    const row = Array.isArray(rows) ? (rows[0] as Record<string, unknown> | undefined) : undefined;
    return row?.enabled === true && typeof row.updated_at === "string" ? row.updated_at : null;
  } catch (err) {
    logger.warn({ err, key }, "AP survey: a switch could not be read");
    return null;
  }
}

/**
 * When a test's switch was on, kept after it goes off: `since`, its first switch-on from the admin
 * page (whose log of switch changes, admin_audit_log, records each change's new value), else, for
 * one switched on by hand in SQL, its row's last change while on; `until`, its switch-off (the
 * row's last change while off), null while on; `gaps`, each time it was off in between, from a
 * switch-off on the admin page to the next switch-on there, or, switched on again by hand, to its
 * row's last change. Null when it never went on, has no row, or can't be read. The test of the last
 * questions reads only `since` and `until` (a run is placed by its last screens); the micro-rewards
 * test leaves out the runs begun in a gap.
 */
export async function switchSpell(
  key: string
): Promise<{ since: string; until: string | null; gaps: Array<[string, string]> } | null> {
  const changes = supabaseFetch(
    `/rest/v1/admin_audit_log?action=eq.toggle_system_flag&resource_id=eq.${encodeURIComponent(key)}&select=created_at,next:metadata->>next&order=created_at.asc`
  )
    .then(async (res) => {
      const rows: unknown = res.ok ? await res.json() : null;
      return Array.isArray(rows)
        ? rows.flatMap((r: { created_at?: unknown; next?: unknown } | null) =>
            typeof r?.created_at === "string" ? [{ at: r.created_at, on: r.next === "true" }] : []
          )
        : [];
    })
    .catch((err: unknown) => {
      logger.warn({ err, key }, "AP survey: a switch's changes could not be read");
      return [];
    });
  try {
    const res = await supabaseFetch(
      `/rest/v1/system_flags?key=eq.${encodeURIComponent(key)}&select=enabled,updated_at&limit=1`
    );
    if (!res.ok) return null;
    const rows: unknown = await res.json();
    const row = Array.isArray(rows) ? (rows[0] as Record<string, unknown> | undefined) : undefined;
    if (typeof row?.updated_at !== "string") return null;
    const on = row.enabled === true;
    const updatedAt = row.updated_at;
    const log = await changes;
    const since = log.find((c) => c.on)?.at ?? (on ? updatedAt : null);
    if (!since) return null;
    const gaps = log
      .filter((c) => !c.on && Date.parse(c.at) > Date.parse(since))
      .flatMap((c): Array<[string, string]> => {
        const back =
          log.find((n) => n.on && Date.parse(n.at) > Date.parse(c.at))?.at ??
          (on && Date.parse(updatedAt) > Date.parse(c.at) ? updatedAt : null);
        return back ? [[c.at, back]] : [];
      });
    if (on) return { since, until: null, gaps };
    return {
      since,
      until: Date.parse(updatedAt) > Date.parse(since) ? updatedAt : since,
      gaps,
    };
  } catch (err) {
    logger.warn({ err, key }, "AP survey: a switch could not be read");
    return null;
  }
}

/** Since when every run sees the guide: survey_guide_all's switch-on (switchOnSince). */
export const fetchGuideAllSince = (): Promise<string | null> => switchOnSince("survey_guide_all");

/** The steps the guide shares with the intro: ap_facts counts them for every visitor. */
const SHARED = new Set(["consent_view", "consent_back", "survey_engine_mount"]);

/**
 * The intro's rows without the guide's visitors. ap_facts counts every visitor's consent and
 * question 1, a guide visitor's too (as "direct": they saw no intro that day), so the guide's own
 * rows for those steps come off, day by day: what stays is the intro's visitors and the landing
 * card's. Exact, as both read the same funnel_event rows by the same rules.
 */
export function withoutGuide(intro: IntroFact[], guide: IntroFact[] | null): IntroFact[] {
  if (!guide?.length) return intro;
  const theirs = new Map(
    guide.filter((g) => SHARED.has(g.step)).map((g) => [`${g.day}|${g.step}`, g] as const)
  );
  return intro.map((r) => {
    const g = theirs.get(`${r.day}|${r.step}`);
    if (!g) return r;
    return {
      ...r,
      n: Math.max(0, r.n - g.n),
      ms: withoutValues(r.ms, g.ms),
      wentOn: r.wentOn === null ? null : Math.max(0, r.wentOn - (g.wentOn ?? 0)),
      left: r.left === null ? null : Math.max(0, r.left - (g.left ?? 0)),
      direct: r.step === "consent_view" ? Math.max(0, r.direct - g.n) : r.direct,
    };
  });
}

/** `all` without one of each value in `some` (the guide's times among every visitor's). */
function withoutValues(all: number[], some: number[]): number[] {
  const owed = new Map<number, number>();
  for (const v of some) owed.set(v, (owed.get(v) ?? 0) + 1);
  return all.filter((v) => {
    const k = owed.get(v) ?? 0;
    if (k === 0) return true;
    owed.set(v, k - 1);
    return false;
  });
}
