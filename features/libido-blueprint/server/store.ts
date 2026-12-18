/**
 * The Libido Blueprint's tables: the licensed wording (libido_blueprint_text, filled from Sanjin's sheet,
 * never from this public repo) and finished surveys (libido_blueprint_response).
 */
import { supabaseFetch } from "@features/admin/server/supabase";

import type { Answers } from "../logic/items";
import type { LibidoResult } from "../logic/score";

/** Staging only until launch: the page and the submit route answer 404 unless this is "true". */
export const libidoBlueprintEnabled = (): boolean =>
  process.env.LIBIDO_BLUEPRINT_ENABLED === "true";

/** Sanjin's "Survey Spec · Final", version 1.5 (17 Dec 2026). */
export const SPEC_VERSION = "1.5";
/**
 * The consent screen's wording, stored as `consent_version` with the time it was given (L14). Bump
 * when the words change: 17 Dec 2026, "Applied Psychometrics processes my answers, including
 * answers about my sex life and my mood, worry and stress, to create my report. I can withdraw my
 * consent at any time.", and under the ticks the research line (Flow, step 1).
 */
export const CONSENT_VERSION = "libido-consent-2026-12-17";

export interface LicensedText {
  text: string;
  /** Answer labels in value order; for a 0 to 8 scale, its two ends. */
  labels: string[] | null;
}

const TTL_MS = 5 * 60_000;
let cache: { at: number; rows: Map<string, LicensedText> } | null = null;

/** The licensed questions, labels and instructions, by item id or "intro.sesii" / "intro.sdi2". */
export async function licensedText(): Promise<Map<string, LicensedText>> {
  if (cache && Date.now() - cache.at < TTL_MS) return cache.rows;
  const res = await supabaseFetch("/rest/v1/libido_blueprint_text?select=key,text,labels");
  if (!res.ok) throw new Error(`libido_blueprint_text read failed: ${res.status}`);
  const rows = (await res.json()) as { key: string; text: string; labels: string[] | null }[];
  cache = {
    at: Date.now(),
    rows: new Map(rows.map((r) => [r.key, { text: r.text, labels: r.labels }])),
  };
  return cache.rows;
}

/** Stores one finished survey, with when its consent was given, and returns its id. */
export async function saveResponse(
  answers: Answers,
  result: LibidoResult,
  consentAt: string
): Promise<string> {
  const res = await supabaseFetch("/rest/v1/libido_blueprint_response?select=id", {
    method: "POST",
    headers: { Prefer: "return=representation" },
    body: JSON.stringify({
      spec_version: SPEC_VERSION,
      consent_version: CONSENT_VERSION,
      consent_at: consentAt,
      answers,
      result,
    }),
  });
  if (!res.ok) throw new Error(`libido_blueprint_response insert failed: ${res.status}`);
  const [row] = (await res.json()) as { id: string }[];
  if (!row) throw new Error("libido_blueprint_response insert returned no row");
  return row.id;
}
