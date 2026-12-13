/**
 * A PostHog session id we will put in a link: short, and safe in a URL path. The rule
 * /api/survey applies to the id it stores (`posthogSessionId`), kept as an opaque shape
 * rather than a UUID because PostHog's format is its own and has changed before.
 *
 * Pure, with no posthog-js import, so the server can check an id the browser sent.
 */
export const isPosthogSessionId = (value: unknown): value is string =>
  typeof value === "string" && /^[A-Za-z0-9_-]{1,100}$/.test(value);
