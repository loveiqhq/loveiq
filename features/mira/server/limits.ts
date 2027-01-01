import { checkRateLimit } from "@shared/http/ratelimit";
import { alertDailyCeiling } from "./alerts";
import { DAILY_MESSAGES, GLOBAL_DAILY_MESSAGES } from "./config";

/** The caps the web chat and WhatsApp share, so a message counts the same wherever it is sent. */
export const DAY_MS = 24 * 60 * 60 * 1000;

/** A paying-attention daily ceiling per account: model cost and abuse, not a product limit. */
export const DAILY = { bucket: "mira-daily", limit: DAILY_MESSAGES, windowMs: DAY_MS };

/**
 * Everyone's model calls together, per UTC day (so resting ends at midnight UTC; the team is
 * alerted once that day). Checked only for a message that goes to the model: after the person's
 * own daily caps and, without an account, after the free message, so someone at a cap or past
 * the free message can't spend everyone's (round-4 security SEC-R4-1).
 */
export async function everyoneMayAsk(): Promise<boolean> {
  const { allowed } = await checkRateLimit(`all:${new Date().toISOString().slice(0, 10)}`, {
    bucket: "mira-global-day",
    limit: GLOBAL_DAILY_MESSAGES,
    windowMs: DAY_MS,
  });
  if (!allowed) alertDailyCeiling();
  return allowed;
}
