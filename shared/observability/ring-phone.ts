import { fetchWithTimeout } from "@shared/http/fetch-with-timeout";
import logger from "@shared/observability/logger";

/**
 * Rings the on-call iPhone through silent mode (docs/runbooks/PHONE_ALARM.md): a push to the Bark app,
 * marked critical, that loops its sound for 30 seconds. Bark has no "I'm up" button, so it rings again
 * every two minutes, five times. Without BARK_KEY (everywhere but production) nothing rings.
 *
 * The text goes through a public server: say what is broken, never who it happened to.
 */
const RINGS = 5;
const GAP_MS = 2 * 60_000;
/** One failed checkout can be a hiccup at Stripe; a second one this soon is a broken checkout. */
const WINDOW_MS = 30 * 60_000;

// ponytail: counted per process, and a deploy starts again at zero. Redis if we ever run several.
let failedAt = -Infinity;
let ringing = false;

async function ring(title: string, body: string): Promise<void> {
  const res = await fetchWithTimeout("https://api.day.app/push", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      device_key: process.env.BARK_KEY,
      title,
      body,
      level: "critical",
      volume: 10,
      call: "1",
      group: "LoveIQ",
    }),
    timeoutMs: 10_000,
  });
  if (!res.ok) throw new Error(`bark answered ${res.status}`);
}

/** A buyer could not pay because of us or Stripe. Two of them within half an hour ring the phone. */
export function noteFailedCheckout(): void {
  const again = Date.now() - failedAt < WINDOW_MS;
  failedAt = Date.now();
  if (!again || ringing || !process.env.BARK_KEY) return;
  ringing = true;
  void (async () => {
    for (let i = 0; i < RINGS; i++) {
      if (i) await new Promise((r) => setTimeout(r, GAP_MS));
      await ring(
        "Checkout is failing",
        "Two buyers could not pay within 30 minutes. Look at #prod-alerts and Stripe's status page."
      ).catch((err) => logger.error({ err }, "ring-phone: the push did not go out"));
    }
  })().finally(() => {
    ringing = false;
  });
}
