/**
 * The GA4 session id from the `_ga_<stream>` cookie, which the purchase event sent from the server
 * needs to join the buyer's visit (and so its source and the ad that brought them). Both formats:
 * `GS1.1.<session id>.<count>…` and, since 2025, `GS2.1.s<session id>$o<count>$g…$t<time>…`. It also
 * takes the bare third segment, which checkouts opened before 4 Dec 2026 stored. Null when neither
 * shape fits: a session id GA4 cannot join attributes the purchase to nothing.
 */
export function gaSessionId(value: string | null | undefined): string | null {
  if (!value) return null;
  const parts = value.split(".");
  const segment = /^GS\d$/.test(parts[0] ?? "") ? (parts[2] ?? "") : value;
  return /^s?(\d+)(?:\$|$)/.exec(segment)?.[1] ?? null;
}
