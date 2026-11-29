/**
 * No URL query string or fragment may reach traces or logs: unsubscribe,
 * promo and pricing links carry emails, tokens, codes and session ids.
 * One sanitizer, applied centrally (span processor in instrumentation.ts,
 * pino config in logger.ts), so call sites need no changes.
 *
 * Keeps scheme, host and path, except: (1) webhook hosts whose secret IS the path lose
 * it entirely, and (2) the table below masks bearer tokens / private ids in known routes.
 * Routing is untouched; only what is recorded changes. Add a row when a new route carries
 * a token in its path.
 */

const SEG = `[^/\\s?#"'<>\\[]+`; // one path segment that is not already a [placeholder]
const PATH_MASKS: [RegExp, string][] = [
  [/(hooks\.slack\.com)\/[^\s?#"'<>]*/gi, "$1/[redacted]"],
  [/(discord(?:app)?\.com\/api\/webhooks)\/[^\s?#"'<>]*/gi, "$1/[redacted]"],
  [new RegExp(`(?<!\\/api)(\\/report\\/)${SEG}`, "g"), "$1[token]"],
  [new RegExp(`(\\/api\\/report\\/share\\/)${SEG}`, "g"), "$1[id]"],
  [new RegExp(`(\\/api\\/mira\\/chats\\/)${SEG}`, "g"), "$1[id]"],
  [
    new RegExp(
      `(\\/(?:api\\/)?admin\\/submissions\\/)(?!bulk-delete(?:[/?#\\s"'<>]|$))${SEG}`,
      "g"
    ),
    "$1[id]",
  ],
];

// An absolute (or protocol-relative) URL, or a relative path that starts the string or follows
// whitespace, ( = : or a quote; then ? or # and everything up to whitespace/quote.
const URL_WITH_QUERY =
  /((?:[a-z][a-z0-9+.-]*:)?\/\/[^\s?#"'<>]*|(?<![^\s(=:"'])\/[^\s?#"'<>]*)[?#][^\s"'<>]*/gi;

export function stripUrlQuery<T>(value: T): T {
  if (typeof value !== "string") return value;
  let out: string = value;
  if (out.includes("/")) for (const [re, to] of PATH_MASKS) out = out.replace(re, to);
  if (/[?#]/.test(out)) out = out.replace(URL_WITH_QUERY, "$1");
  return out as T;
}

/**
 * Deep-copies any value for logging, stripping query strings from every string.
 * URL-like objects (URL, NextURL: anything with a string href) become their stripped
 * href; Errors and class instances are flattened to own enumerable props (what
 * JSON.stringify would emit); toJSON is honoured. Past the depth cap a placeholder is
 * returned, never the raw value.
 */
export function stripUrlQueryDeep(value: unknown, depth = 0): unknown {
  if (typeof value === "string") return stripUrlQuery(value);
  if (!value || typeof value !== "object") return value;
  if (depth >= 5) return "[truncated]";
  const o = value as Record<string, unknown>;
  if (typeof o.href === "string") return stripUrlQuery(o.href);
  if (typeof o.toJSON === "function")
    return stripUrlQueryDeep((o.toJSON as () => unknown)(), depth + 1);
  if (Array.isArray(value)) return value.map((v) => stripUrlQueryDeep(v, depth + 1));
  const entries = Object.entries(value);
  if (value instanceof Error)
    entries.push(["name", value.name], ["message", value.message], ["stack", value.stack]);
  return Object.fromEntries(entries.map(([k, v]) => [k, stripUrlQueryDeep(v, depth + 1)]));
}

type Attrs = Record<string, unknown>;
type SpanLike = {
  name: string;
  attributes: Attrs;
  events?: { name: string; attributes?: Attrs }[];
  links?: { attributes?: Attrs }[];
  status?: { message?: string };
};

function cleanAttrs(attrs: Attrs | undefined) {
  if (!attrs) return;
  delete attrs["url.query"];
  delete attrs["url.fragment"];
  for (const [k, v] of Object.entries(attrs)) {
    if (typeof v === "string") attrs[k] = stripUrlQuery(v);
    else if (Array.isArray(v)) attrs[k] = v.map((x) => stripUrlQuery(x));
  }
}

/**
 * Span processor that rewrites the whole span in place in onEnd: name, attributes,
 * event attributes and names, link attributes, status message. It must be listed BEFORE
 * the exporting processors: @vercel/otel calls processors in order and the batch
 * processors serialise the same (mutated) span object later, so the exporter only ever
 * sees clean data. (Wrapping the exporter instead would mean rebuilding @vercel/otel's
 * env-driven OTLP exporter config by hand.)
 */
export const queryStrippingSpanProcessor = {
  onStart() {},
  onEnd(span: SpanLike) {
    span.name = stripUrlQuery(span.name);
    cleanAttrs(span.attributes);
    for (const ev of span.events ?? []) {
      ev.name = stripUrlQuery(ev.name);
      cleanAttrs(ev.attributes);
    }
    for (const link of span.links ?? []) cleanAttrs(link.attributes);
    if (span.status?.message) span.status.message = stripUrlQuery(span.status.message);
  },
  forceFlush: () => Promise.resolve(),
  shutdown: () => Promise.resolve(),
};
