/**
 * Consent to the newsletter is the person's latest answer to 16015 ("hints and insights"): a
 * retake that said no withdraws an earlier yes (GDPR Art. 7(3)); a survey that left the question
 * unanswered changes nothing. Read at enrolment, before every send, and by the preferences page.
 */

import { supabaseFetch } from "@features/admin/server/supabase";

/** People per read: a short address. */
const CHUNK = 200;
/** PostgREST's max-rows: a read that fills it is paged on. */
const PAGE = 1000;

/** The people, of these, whose latest answer to 16015 is yes. */
export async function stillYes(userIds: number[]): Promise<Set<number>> {
  const yes = new Set<number>();
  for (let i = 0; i < userIds.length; i += CHUNK) {
    const ids = userIds.slice(i, i + CHUNK).join(",");
    const seen = new Set<number>();
    // Newest first, page by page: each person's first row is their latest answer.
    for (let offset = 0; ; offset += PAGE) {
      const res = await supabaseFetch(
        `/rest/v1/survey_submission?user_id=in.(${ids})&marketing_opt_in=not.is.null` +
          `&select=user_id,marketing_opt_in&order=id.desc&limit=${PAGE}&offset=${offset}`
      );
      if (!res.ok) throw new Error(`newsletter_consent_read_failed:${res.status}`);
      const rows = (await res.json()) as Array<{ user_id: number; marketing_opt_in: boolean }>;
      for (const r of rows) {
        if (seen.has(r.user_id)) continue;
        seen.add(r.user_id);
        if (r.marketing_opt_in) yes.add(r.user_id);
      }
      if (rows.length < PAGE) break;
    }
  }
  return yes;
}
