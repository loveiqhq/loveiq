import { supabaseFetch } from "@features/admin/server/supabase";
import miraConfig from "../content/mira-config.json";

const enc = encodeURIComponent;

/**
 * Whether one of the account's saved chats already holds Sanjin's intake invitation. It is
 * offered once, in the first chat, not in every new one (round-2 audit CHAT-2): Mira carries no
 * answers from one chat to the next, so each new chat asked the same 12 questions again. With
 * "Remember our conversations" off nothing is saved, so every chat is a first one.
 */
export async function invitationShown(
  userId: string,
  /** Every wording the invitation may have had (the coach studio can change it). */
  texts: readonly string[] = [miraConfig.intakeInvitation]
): Promise<boolean> {
  // PostgREST in(): each value quoted, so commas and brackets in the words stay inside it.
  const list = texts.map((t) => enc('"' + t.replace(/["\\]/g, "\\$&") + '"')).join(",");
  const res = await supabaseFetch(
    `/rest/v1/mira_message?role=eq.assistant&content=in.(${list})&select=id,mira_chat!inner(user_id)&mira_chat.user_id=eq.${enc(userId)}&limit=1`
  );
  if (!res.ok) throw new Error(`mira intake read failed (${res.status})`);
  return ((await res.json()) as unknown[]).length > 0;
}
