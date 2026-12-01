/**
 * Source of the CloudFront viewer-request function (cloudfront-js-2.0), one per distribution.
 * Kept to ES5 and free of dependencies; test/edge-function.test.ts runs it in Node.
 *
 * - Host in `redirect`: 308 to the canonical host with the same path and query (Vercel today).
 * - Host not in `serve`: 403. Blocks the *.cloudfront.net name and any stray Host.
 * - `/relay/...` (PostHog proxy): strip the prefix; PostHog's origin supplies its own Host.
 * - Anything else: pass the viewer's Host on as X-Forwarded-Host. CloudFront sends the ORIGIN
 *   name as Host (TLS to Caddy), and Caddy restores the real one for Next.js.
 *   (X-Real-IP can't be set here: CloudFront forbids it. Caddy derives it from
 *   CloudFront-Viewer-Address instead.)
 */
export interface EdgeRouting {
  readonly canonical: string;
  readonly serve: readonly string[];
  readonly redirect: readonly string[];
}

export function viewerRequestSource(r: EdgeRouting): string {
  const set = (hosts: readonly string[]) =>
    JSON.stringify(Object.fromEntries(hosts.map((h) => [h.toLowerCase(), 1])));
  return `var SERVE = ${set(r.serve)};
var REDIRECT = ${set(r.redirect)};
var CANONICAL = ${JSON.stringify(r.canonical)};
function query(q) {
  var out = [];
  for (var k in q) {
    var vals = q[k].multiValue ? q[k].multiValue : [q[k]];
    for (var i = 0; i < vals.length; i++) out.push(vals[i].value === "" ? k : k + "=" + vals[i].value);
  }
  return out.length ? "?" + out.join("&") : "";
}
function handler(event) {
  var req = event.request;
  var host = req.headers.host ? req.headers.host.value.toLowerCase() : "";
  if (REDIRECT[host]) {
    return {
      statusCode: 308,
      statusDescription: "Permanent Redirect",
      headers: { location: { value: "https://" + CANONICAL + req.uri + query(req.querystring) } }
    };
  }
  if (!SERVE[host]) return { statusCode: 403, statusDescription: "Forbidden" };
  if (req.uri.indexOf("/relay/") === 0) {
    req.uri = req.uri.substring(6);
    return req;
  }
  req.headers["x-forwarded-host"] = { value: host };
  return req;
}
`;
}
