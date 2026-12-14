/**
 * What the newsletter's two senders share about a reader: the series (run.ts) and email 4's
 * one-off send (one-off.ts). Reading rows, the suppression check, the reader's time zone and
 * the footer's signed links.
 */

import { supabaseFetch } from "@features/admin/server/supabase";
import { getEmailSiteUrl } from "@shared/emails/site-url";
import { suppressionState } from "@shared/emails/suppression";
import { buildUnsubscribeUrl, generateUnsubscribeToken } from "@shared/emails/unsubscribe-token";
import { isTimeZone } from "../logic/schedule";
import { DEFAULT_TIME_ZONE, timeZoneFor } from "../logic/time-zone";

export const LIST_ID = "LoveIQ Newsletter <newsletter.send.loveiq.org>";

export async function getJson<T>(path: string): Promise<T> {
  const r = await supabaseFetch(path);
  if (!r.ok) throw new Error(`newsletter_query_failed:${r.status}:${path.split("?")[0]}`);
  return (await r.json()) as T;
}

/** Only an address the suppression list clears (an unreadable list is no answer: skip). */
export async function mayEmail(email: string): Promise<boolean> {
  return (await suppressionState(email)) === "clear";
}

/**
 * zoneOf for many surveys at once (email 4's run): two reads for a few hundred, not one each.
 */
export async function zonesOf(submissionIds: number[]): Promise<Map<number, string>> {
  const zones = new Map<number, string>();
  for (let i = 0; i < submissionIds.length; i += 200) {
    const part = submissionIds.slice(i, i + 200);
    const rows = await getJson<
      Array<{
        survey_submission_id: number;
        answer_text: string | null;
        survey_question?: { frontend_qid?: string } | null;
        answer_option?: { option_text?: string | null } | null;
      }>
    >(
      `/rest/v1/survey_submission_answer?survey_submission_id=in.(${part.join(",")})` +
        "&select=survey_submission_id,answer_text,survey_question!inner(frontend_qid),answer_option!fk_ssa_answer_option(option_text)" +
        "&survey_question.frontend_qid=in.(15001,15002)"
    );
    for (const id of part) {
      const mine = rows.filter((r) => r.survey_submission_id === id);
      const answer = (qid: string) => {
        const r = mine.find((x) => x.survey_question?.frontend_qid === qid);
        return r?.answer_option?.option_text ?? r?.answer_text ?? null;
      };
      const zone = timeZoneFor(answer("15001"), answer("15002"));
      zones.set(id, isTimeZone(zone) ? zone : DEFAULT_TIME_ZONE);
    }
  }
  return zones;
}

/** The reader's zone, from their country and postcode answers. */
export async function zoneOf(submissionId: number): Promise<string> {
  const rows = await getJson<
    Array<{
      answer_text: string | null;
      survey_question?: { frontend_qid?: string } | null;
      answer_option?: { option_text?: string | null } | null;
    }>
  >(
    `/rest/v1/survey_submission_answer?survey_submission_id=eq.${submissionId}` +
      "&select=answer_text,survey_question!inner(frontend_qid),answer_option!fk_ssa_answer_option(option_text)" +
      "&survey_question.frontend_qid=in.(15001,15002)"
  );
  const answer = (qid: string) => {
    const r = rows.find((x) => x.survey_question?.frontend_qid === qid);
    return r?.answer_option?.option_text ?? r?.answer_text ?? null;
  };
  const zone = timeZoneFor(answer("15001"), answer("15002"));
  return isTimeZone(zone) ? zone : DEFAULT_TIME_ZONE;
}

/** The footer's two links and the one-click header's, each signed for this reader and email. */
export function readerLinks(
  email: string,
  stage: string
): { prefsUrl: string; unsubscribeUrl: string; oneClick: string } | null {
  const secret = process.env.UNSUBSCRIBE_SECRET;
  if (!secret) return null;
  const site = getEmailSiteUrl();
  const token = encodeURIComponent(generateUnsubscribeToken(email, secret, stage));
  return {
    // Through /api/email-preferences/open, which keeps the token out of the page's address.
    prefsUrl: `${site}/api/email-preferences/open?t=${token}&from=topics`,
    unsubscribeUrl: `${site}/api/email-preferences/open?t=${token}`,
    oneClick: buildUnsubscribeUrl(email, site, secret, stage),
  };
}
