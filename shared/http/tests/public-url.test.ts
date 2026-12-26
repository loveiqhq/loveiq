import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { publicUrl } from "../public-url";

const at = (url: string, host?: string) =>
  new Request(url, host ? { headers: { host } } : undefined);

describe("publicUrl", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("keeps the address Next gives where it is the visitor's own (Vercel, next dev)", () => {
    expect(publicUrl(at("https://www.loveiq.org/api/x?a=1", "www.loveiq.org")).href).toBe(
      "https://www.loveiq.org/api/x?a=1"
    );
    expect(publicUrl(at("http://localhost:3000/api/x")).origin).toBe("http://localhost:3000");
  });

  it("behind AWS, swaps the server's listen address for the visitor's host Caddy passes on", () => {
    expect(
      publicUrl(at("https://0.0.0.0:3000/api/mira/auth/google?adult=1", "staging.loveiq.org")).href
    ).toBe("https://staging.loveiq.org/api/mira/auth/google?adult=1");
    // The Libido Blueprint is served on the company's site: Stripe must bring its reader back there.
    expect(
      publicUrl(at("https://0.0.0.0:3000/libido-blueprint/checkout", "appliedpsychometrics.org"))
        .href
    ).toBe("https://appliedpsychometrics.org/libido-blueprint/checkout");
  });

  it("behind AWS without a site's host (a cron call over the bridge), uses the site's address", () => {
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://www.loveiq.org");
    expect(publicUrl(at("https://0.0.0.0:3000/api/cron/x", "jobs:3000")).origin).toBe(
      "https://www.loveiq.org"
    );
    expect(publicUrl(at("https://0.0.0.0:3000/api/cron/x")).origin).toBe("https://www.loveiq.org");
  });

  it("never takes a host that isn't ours: a forged Host gets the site's address", () => {
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://www.loveiq.org");
    for (const host of [
      "evil.example",
      "loveiq.org.evil.example",
      "www.loveiq.org:8443",
      "evil.appliedpsychometrics.org",
    ]) {
      expect(publicUrl(at("https://0.0.0.0:3000/api/mira/auth/google", host)).origin).toBe(
        "https://www.loveiq.org"
      );
    }
  });
});

describe("no address is built from request.url (behind AWS it is https://0.0.0.0:3000)", () => {
  const ROOT = process.cwd();
  const SKIP = /(^|\/)(node_modules|tests|__tests__|ui)(\/|$)|\.test\.tsx?$/;
  const walk = (dir: string): string[] =>
    readdirSync(join(ROOT, dir), { withFileTypes: true }).flatMap((e) => {
      const rel = `${dir}/${e.name}`;
      if (SKIP.test(rel)) return [];
      return e.isDirectory() ? walk(rel) : /\.tsx?$/.test(e.name) ? [rel] : [];
    });
  // Reading the path or the query is fine there: only the origin is wrong.
  const READS =
    /new URL\((?:req|request)\.url\)\.(?:searchParams|pathname)\b|\{\s*(?:pathname|search|searchParams)(?:\s*,\s*(?:pathname|search|searchParams))*\s*\}\s*=\s*new URL\((?:req|request)\.url\)/;

  it("every route, page and the proxy build redirects and links with publicUrl()", () => {
    const offenders: string[] = [];
    for (const rel of ["proxy.ts", ...walk("app"), ...walk("features"), ...walk("shared")]) {
      if (rel === "shared/http/public-url.ts") continue;
      const src = readFileSync(join(ROOT, rel), "utf8");
      src.split("\n").forEach((line, i) => {
        if (
          !/\b(?:req|request)\.url\b/.test(line) ||
          /^\s*(\/\/|\*)/.test(line) ||
          READS.test(line)
        ) {
          return;
        }
        const named = /const (\w+) = new URL\((?:req|request)\.url\);/.exec(line)?.[1];
        const leaks =
          named &&
          new RegExp(
            `\\b${named}\\.(?:origin|host|hostname|href|protocol|toString)\\b|[(,] ?${named}\\)`
          );
        if (leaks && !leaks.test(src)) return;
        offenders.push(`${rel}:${i + 1}`);
      });
    }
    expect(offenders).toEqual([]);
  });
});
