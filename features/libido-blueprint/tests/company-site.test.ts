/**
 * The test lives on the company's site, appliedpsychometrics.org, served by this app
 * (shared/env/company-site.ts): its old address on LoveIQ sends people there, and a link to it
 * previews as Applied Psychometrics, not as LoveIQ.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  getRedirectUrl,
  unstable_getResponseFromNextConfig as responseFor,
} from "next/experimental/testing/server";
import { describe, expect, it } from "vitest";

import { metadata } from "@/app/libido-blueprint/layout";
import { companyOrigin } from "@shared/env/company-site";

const nextConfig = require(join(process.cwd(), "next.config.js"));
const at = async (host: string, path: string) => {
  const res = await responseFor({ url: `https://${host}${path}`, headers: { host }, nextConfig });
  return { status: res.status, to: getRedirectUrl(res) };
};

describe("the Libido Blueprint's address", () => {
  it("LoveIQ's sends every page of it on to the company's site, query and all", async () => {
    for (const path of [
      "/libido-blueprint",
      "/libido-blueprint?utm_source=email&utm_campaign=x",
      "/libido-blueprint/report/abc123?utm_source=email",
      "/libido-blueprint/checkout?session_id=cs_1",
    ])
      expect(await at("www.loveiq.org", path), path).toEqual({
        // Not permanent: a browser would never ask loveiq.org again.
        status: 307,
        to: `https://appliedpsychometrics.org${path}`,
      });
  });

  it("nothing else moves: the company's site itself, staging, and LoveIQ's other pages", async () => {
    for (const [host, path] of [
      ["appliedpsychometrics.org", "/libido-blueprint"],
      ["staging.loveiq.org", "/libido-blueprint"],
      ["localhost:3000", "/libido-blueprint"],
      ["www.loveiq.org", "/api/stripe/libido-blueprint/status"],
      ["www.loveiq.org", "/survey"],
    ])
      expect((await at(host!, path!)).to, host! + path).toBeNull();
  });

  it("doesn't name LoveIQ's app manifest, which this site doesn't serve", () => {
    expect(metadata.manifest).toBeNull();
  });

  it("its link previews as Applied Psychometrics", () => {
    const site = "https://appliedpsychometrics.org";
    expect(metadata.openGraph).toMatchObject({ siteName: "Applied Psychometrics" });
    for (const block of [metadata.openGraph, metadata.twitter])
      expect(JSON.stringify(block?.images)).toContain(`${site}/og.jpg`);
    expect(JSON.stringify(metadata)).not.toMatch(/loveiq/i);
    // Next hands a page its layout's preview whole, so a page that sets its own would lose it.
    for (const page of ["page", "checkout/page", "report/[token]/page", "report/[token]/why/page"])
      expect(
        readFileSync(join(process.cwd(), `app/libido-blueprint/${page}.tsx`), "utf8")
      ).not.toMatch(/openGraph|twitter|description:/);
  });
});

describe("the company's own pages, the terms among them", () => {
  it("open on the site the reader is on, and on the live one from any other address", () => {
    expect(companyOrigin("appliedpsychometrics.org")).toBe("https://appliedpsychometrics.org");
    expect(companyOrigin("staging.appliedpsychometrics.org")).toBe(
      "https://staging.appliedpsychometrics.org"
    );
    for (const host of ["localhost", "staging.loveiq.org", "evil.example"])
      expect(companyOrigin(host), host).toBe("https://appliedpsychometrics.org");
  });
});
