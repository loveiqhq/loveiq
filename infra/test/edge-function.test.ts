import { describe, expect, it } from "vitest";

import { viewerRequestSource } from "../lib/edge-function";

type Req = {
  uri: string;
  headers: Record<string, { value: string }>;
  querystring: Record<string, unknown>;
};
type Res = { statusCode?: number; headers?: Record<string, { value: string }> } & Partial<Req>;

function load(serve: string[], redirect: string[]): (e: { request: Req }) => Res {
  // Runs the exact source CloudFront gets.
  return new Function(
    `${viewerRequestSource({ canonical: "www.loveiq.org", serve, redirect })}\nreturn handler;`
  )();
}
const req = (
  host: string | null,
  uri = "/",
  querystring: Record<string, unknown> = {}
): { request: Req } => ({
  request: { uri, querystring, headers: host === null ? {} : { host: { value: host } } },
});

describe("viewer-request function", () => {
  const site = load(["www.loveiq.org", "api.loveiq.org"], []);
  const aliases = load([], ["loveiq.org", "loveiq.de"]);

  it("passes a served host on as X-Forwarded-Host and keeps the path", () => {
    const out = site(req("WWW.LoveIQ.org", "/report/abc"));
    expect(out.statusCode).toBeUndefined();
    expect(out.uri).toBe("/report/abc");
    expect(out.headers?.["x-forwarded-host"]).toEqual({ value: "www.loveiq.org" });
  });

  it("refuses the cloudfront.net name, unknown hosts and a missing Host", () => {
    for (const host of ["d111.cloudfront.net", "evil.example", "www.loveiq.org:443", null]) {
      expect(site(req(host)).statusCode).toBe(403);
    }
  });

  it("strips /relay for the PostHog proxy and sets no forwarded host", () => {
    const out = site(req("www.loveiq.org", "/relay/i/v0/e/"));
    expect(out.uri).toBe("/i/v0/e/");
    expect(out.headers?.["x-forwarded-host"]).toBeUndefined();
    expect(site(req("www.loveiq.org", "/relayed")).uri).toBe("/relayed");
  });

  it("308s alias domains to www with the same path and query", () => {
    const out = aliases(
      req("loveiq.de", "/a/b", {
        x: { value: "1", multiValue: [{ value: "1" }, { value: "2" }] },
        flag: { value: "" },
        e: { value: "a%40b.c" },
      })
    );
    expect(out.statusCode).toBe(308);
    expect(out.headers?.location.value).toBe("https://www.loveiq.org/a/b?x=1&x=2&flag&e=a%40b.c");
    expect(aliases(req("loveiq.org")).headers?.location.value).toBe("https://www.loveiq.org/");
    expect(aliases(req("www.loveiq.org")).statusCode).toBe(403);
  });
});
