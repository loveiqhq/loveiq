/**
 * Google reCAPTCHA v2 (the "I'm not a robot" tick): asks Google whether a widget's token is a
 * passed check. One key for every form (RECAPTCHA_SECRET_KEY): /api/contact and
 * /api/novutalent/brief. Google answers a token once, within about two minutes of the tick.
 *
 * `hosts`, when given, are the only sites the tick may come from (siteverify's `hostname`): the
 * key serves more than one site, so a token ticked on one must not pass on another.
 *
 * The answer is "passed" (Google's yes), "failed" (anything else), or "unchecked": the circuit is
 * open (Google failed three times in a row), so Google wasn't asked. Each route decides what an
 * unchecked form does: /api/contact lets it through, /api/novutalent/brief sends it without its
 * paid AI work and says so in the email. Each route passes its own breaker, so one form's outage
 * doesn't open the other's circuit.
 */
import { CircuitOpenError, getBreaker } from "@shared/http/circuit-breaker";
import { fetchWithTimeout } from "@shared/http/fetch-with-timeout";
import logger from "@shared/observability/logger";

export type CaptchaCheck = "passed" | "failed" | "unchecked";

export async function verifyCaptcha(
  token: string,
  ip: string,
  { hosts, breaker = "recaptcha" }: { hosts?: ReadonlySet<string>; breaker?: string } = {}
): Promise<CaptchaCheck> {
  const secret = process.env.RECAPTCHA_SECRET_KEY;
  if (!secret) {
    logger.error("Missing RECAPTCHA_SECRET_KEY");
    return "failed";
  }

  try {
    const params = new URLSearchParams({ secret, response: token });
    if (ip) params.set("remoteip", ip);

    const res = await getBreaker(breaker).fire(() =>
      fetchWithTimeout("https://www.google.com/recaptcha/api/siteverify", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: params.toString(),
        cache: "no-store",
        // 5s: gives APAC / high-latency mobile users real headroom. The Google siteverify
        // endpoint is US-hosted so non-US RTT is 150–400ms. The previous 3s caused legitimate
        // APAC submissions to hit timeout and trip the circuit breaker, which fails open —
        // degrading the security posture rather than the UX.
        timeoutMs: 5000,
      })
    );

    if (!res.ok) {
      logger.error({ status: res.status }, "reCAPTCHA verify failed");
      return "failed";
    }

    const json = (await res.json()) as {
      success?: boolean;
      hostname?: string;
      "error-codes"?: string[];
    };
    if (json.success && (!hosts || hosts.has(json.hostname ?? ""))) return "passed";
    logger.warn(
      { codes: json["error-codes"], hostname: json.hostname },
      "reCAPTCHA refused the token"
    );
    return "failed";
  } catch (err) {
    if (err instanceof CircuitOpenError) {
      logger.warn({ err, breaker }, "reCAPTCHA circuit open: the form wasn't checked");
      return "unchecked";
    }
    logger.error({ err }, "reCAPTCHA verify error");
    return "failed";
  }
}
