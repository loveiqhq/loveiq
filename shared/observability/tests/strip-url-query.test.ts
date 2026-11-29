import { describe, expect, it, vi } from "vitest";

import { stripUrlQuery, queryStrippingSpanProcessor } from "@shared/observability/strip-url-query";

describe("stripUrlQuery", () => {
  it("drops query and fragment from an email-bearing unsubscribe URL, keeping host and path", () => {
    expect(stripUrlQuery("https://www.loveiq.org/unsubscribe?email=a%40b.com&token=abc123#x")).toBe(
      "https://www.loveiq.org/unsubscribe"
    );
  });
  it("handles relative targets", () => {
    expect(stripUrlQuery("/api/x?token=secret")).toBe("/api/x");
  });
  it("leaves URLs without a query alone", () => {
    expect(stripUrlQuery("https://loveiq.org/about")).toBe("https://loveiq.org/about");
  });
  it("strips a URL embedded in an error message", () => {
    expect(stripUrlQuery("timeout calling https://h.test/p?a=1 after 5s")).toBe(
      "timeout calling https://h.test/p after 5s"
    );
  });
  it("passes garbage through", () => {
    expect(stripUrlQuery("what?is=this")).toBe("what?is=this");
    expect(stripUrlQuery("")).toBe("");
    expect(stripUrlQuery(undefined)).toBeUndefined();
    expect(stripUrlQuery(42)).toBe(42);
  });
});

describe("queryStrippingSpanProcessor", () => {
  it("rewrites URL attributes before export without network", () => {
    const span = {
      attributes: {
        "http.url": "https://api.test/v1?email=a@b.com",
        "url.full": "https://api.test/v1?email=a@b.com",
        "http.target": "/x?token=t",
        "url.query": "email=a@b.com",
        "url.fragment": "f",
        "http.method": "GET",
        "http.status_code": 200,
      } as Record<string, unknown>,
    };
    queryStrippingSpanProcessor.onEnd(span);
    expect(span.attributes).toEqual({
      "http.url": "https://api.test/v1",
      "url.full": "https://api.test/v1",
      "http.target": "/x",
      "http.method": "GET",
      "http.status_code": 200,
    });
  });
});

describe("logger", () => {
  it("strips a query from a logged URL field, message and error", async () => {
    vi.resetModules();
    const lines: string[] = [];
    const spy = vi.spyOn(process.stdout, "write").mockImplementation((c: unknown) => {
      lines.push(String(c));
      return true;
    });
    const { default: logger } = await import("@shared/observability/logger");
    logger.info(
      { url: "https://x.test/unsubscribe?email=a@b.com&token=zzz", nested: { href: "/r?t=1" } },
      "fetched https://x.test/p?q=1"
    );
    logger.warn({ err: new Error("failed https://y.test/z?token=abc") }, "boom");
    spy.mockRestore();
    const out = lines.join("");
    expect(out).toContain("https://x.test/unsubscribe");
    expect(out).toContain("fetched https://x.test/p");
    expect(out).not.toMatch(/token=|email=|a@b\.com|\?q=1|\?t=1/);
  });
});
