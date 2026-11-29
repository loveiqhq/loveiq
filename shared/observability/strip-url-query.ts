/**
 * No URL query string or fragment may reach traces or logs: unsubscribe,
 * promo and pricing links carry emails, tokens, codes and session ids.
 * One sanitizer, applied centrally (span processor in instrumentation.ts,
 * pino config in logger.ts), so call sites need no changes.
 *
 * Keeps scheme, host and path. Paths themselves are NOT touched (a token in
 * the path, e.g. /report/<token>, is a routing matter, not handled here).
 */

// An absolute URL, or a string that starts with "/" (relative target), followed by ? or #.
const URL_WITH_QUERY = /([a-z][a-z0-9+.-]*:\/\/[^\s?#"'<>]*|^\/[^\s?#]*)[?#][^\s"'<>]*/gi;

export function stripUrlQuery<T>(value: T): T {
  if (typeof value !== "string" || !/[?#]/.test(value)) return value;
  return value.replace(URL_WITH_QUERY, "$1") as T;
}

/** Deep-copies plain objects/arrays, stripping query strings from every string. ponytail: depth-capped at 5. */
export function stripUrlQueryDeep(value: unknown, depth = 0): unknown {
  if (typeof value === "string") return stripUrlQuery(value);
  if (!value || typeof value !== "object" || depth >= 5) return value;
  if (Array.isArray(value)) return value.map((v) => stripUrlQueryDeep(v, depth + 1));
  const proto = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) return value; // Errors, Dates, class instances
  return Object.fromEntries(
    Object.entries(value).map(([k, v]) => [k, stripUrlQueryDeep(v, depth + 1)])
  );
}

type SpanLike = { attributes: Record<string, unknown> };

/**
 * Span processor that rewrites attributes in place in onEnd. Must be listed BEFORE
 * the exporting processors: @vercel/otel calls them in order and the batch processor
 * serialises the (mutated) span later.
 */
export const queryStrippingSpanProcessor = {
  onStart() {},
  onEnd(span: SpanLike) {
    const attrs = span.attributes;
    delete attrs["url.query"];
    delete attrs["url.fragment"];
    for (const [k, v] of Object.entries(attrs)) {
      if (typeof v === "string") attrs[k] = stripUrlQuery(v);
      else if (Array.isArray(v)) attrs[k] = v.map((x) => stripUrlQuery(x));
    }
  },
  forceFlush: () => Promise.resolve(),
  shutdown: () => Promise.resolve(),
};
