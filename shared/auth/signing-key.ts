import { createHmac } from "node:crypto";

/**
 * The key for one use of ours ("mira-nudge-links/v1"), derived from the server's base secret with that
 * label, so it never equals a key used anywhere else. The base is UNSUBSCRIBE_SECRET, else
 * SHARE_VERIFY_SECRET, else the service-role key; null when none has 16 characters.
 */
export function signingKey(use: string): Buffer | null {
  for (const v of [
    process.env.UNSUBSCRIBE_SECRET,
    process.env.SHARE_VERIFY_SECRET,
    process.env.SUPABASE_SERVICE_ROLE_KEY,
  ]) {
    const s = v?.trim();
    if (s && s.length >= 16) return createHmac("sha256", s).update(use).digest();
  }
  return null;
}
