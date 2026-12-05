import {
  BasicTracerProvider,
  InMemorySpanExporter,
  SimpleSpanProcessor,
} from "@opentelemetry/sdk-trace-base";
import { describe, expect, it, vi } from "vitest";

import {
  stripUrlQuery,
  stripUrlQueryDeep,
  queryStrippingSpanProcessor,
} from "@shared/observability/strip-url-query";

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
  it("strips relative URLs embedded mid-string", () => {
    expect(stripUrlQuery("fetch failed for /api/unsubscribe?email=a@b.c")).toBe(
      "fetch failed for /api/unsubscribe"
    );
    expect(stripUrlQuery("(see /docs/x?t=1) and url=/a?b=2#c")).toBe("(see /docs/x and url=/a");
    expect(stripUrlQuery('{"u":"/a?b=2","v":"https://h.test/p?q=1"}')).toBe(
      '{"u":"/a","v":"https://h.test/p"}'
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

describe("secrets and tokens in the path", () => {
  it("redacts the whole path of webhook hosts", () => {
    expect(stripUrlQuery("https://hooks.slack.com/services/T000/B000/sEcReT")).toBe(
      "https://hooks.slack.com/[redacted]"
    );
    expect(stripUrlQuery("POST https://discord.com/api/webhooks/123/sEcReT?wait=1 failed")).toBe(
      "POST https://discord.com/api/webhooks/[redacted] failed"
    );
  });
  it("masks bearer tokens and private ids in known routes, keeping the rest", () => {
    const cases: [string, string][] = [
      ["/report/tok123", "/report/[token]"],
      ["https://www.loveiq.org/report/tok123?promo=x", "https://www.loveiq.org/report/[token]"],
      ["GET /report/tok123", "GET /report/[token]"],
      ["/api/report/share/abc-1", "/api/report/share/[id]"],
      ["/api/mira/chats/c1/messages", "/api/mira/chats/[id]/messages"],
      ["/api/admin/submissions/42/timeline", "/api/admin/submissions/[id]/timeline"],
      ["/admin/submissions/42", "/admin/submissions/[id]"],
    ];
    for (const [i, o] of cases) expect(stripUrlQuery(i)).toBe(o);
  });
  it("leaves static and already-masked routes alone", () => {
    for (const u of [
      "/report/[token]",
      "/api/report/preview",
      "/api/report",
      "/api/admin/submissions/bulk-delete",
      "/api/admin/submissions",
      "GET /api/mira/chats/[id]",
    ])
      expect(stripUrlQuery(u)).toBe(u);
  });
  it("masks span name and url attributes", () => {
    const span = {
      name: "GET /report/tok123",
      attributes: {
        "http.url": "https://h.test/report/tok123?x=1",
        "url.path": "/report/tok123",
        "http.target": "/api/mira/chats/c9",
        "http.route": "/report/[token]",
      } as Record<string, unknown>,
    };
    queryStrippingSpanProcessor.onEnd(span);
    expect(JSON.stringify(span)).not.toMatch(/tok123|c9/);
    expect(span.attributes["http.route"]).toBe("/report/[token]");
  });
});

describe("deep stripping", () => {
  it("handles URL objects, class instances and the depth cap without leaking", () => {
    class Req {
      url = "https://h.test/a?token=1";
    }
    const deep = { a: { b: { c: { d: { e: { f: { g: "https://h.test/z?token=9" } } } } } } };
    const out = JSON.stringify(
      stripUrlQueryDeep({
        u: new URL("https://h.test/u?email=a@b.c"),
        r: new Req(),
        e: new Error("x https://h.test/e?token=2"),
        deep,
      })
    );
    expect(out).not.toMatch(/token=|email=|a@b\.c/);
    expect(out).toContain("https://h.test/u");
  });
});

describe("queryStrippingSpanProcessor on a real tracer", () => {
  it("cleans name, attributes, events, status and links in what the exporter receives", async () => {
    const exporter = new InMemorySpanExporter();
    const provider = new BasicTracerProvider({
      spanProcessors: [queryStrippingSpanProcessor, new SimpleSpanProcessor(exporter)],
    });
    const tracer = provider.getTracer("t");
    const linked = tracer.startSpan("other");
    const span = tracer.startSpan("GET /unsubscribe?email=a@b.c&token=t", {
      attributes: { "http.url": "https://h.test/u?email=a@b.c" },
      links: [{ context: linked.spanContext(), attributes: { href: "/r?t=1" } }],
    });
    span.addEvent("exception", { "exception.message": "failed https://h.test/p?token=1" });
    span.setStatus({ code: 2, message: "bad /api/x?token=1" });
    span.end();
    const [done] = exporter.getFinishedSpans();
    expect(
      JSON.stringify([done.name, done.attributes, done.events, done.status, done.links])
    ).not.toMatch(/token=|email=|a@b\.c|\?t=1/);
    expect(done.name).toBe("GET /unsubscribe");
  });
});

describe("logger", () => {
  it("strips a string err and a plain-object err", async () => {
    vi.resetModules();
    const lines: string[] = [];
    const spy = vi.spyOn(process.stdout, "write").mockImplementation((c: unknown) => {
      lines.push(String(c));
      return true;
    });
    const { default: logger } = await import("@shared/observability/logger");
    logger.warn({ err: "failed https://x.test/?token=abc" }, "a");
    logger.warn({ err: { url: "https://x.test/?t=1", message: "m /p?q=2" } }, "b");
    spy.mockRestore();
    const out = lines.join("");
    expect(out).toContain("failed https://x.test/");
    expect(out).not.toMatch(/token=|t=1|q=2/);
  });

  it("strips every printf argument and URL-like objects", async () => {
    vi.resetModules();
    const lines: string[] = [];
    const spy = vi.spyOn(process.stdout, "write").mockImplementation((c: unknown) => {
      lines.push(String(c));
      return true;
    });
    const { default: logger } = await import("@shared/observability/logger");
    logger.info(
      "a %s b %s c %s d %j",
      "/x?t=1",
      "https://h.test/p?e=a@b.c",
      new URL("https://h.test/q?z=1"),
      {
        u: "/r?k=2",
      }
    );
    spy.mockRestore();
    expect(lines.join("")).not.toMatch(/t=1|e=a@b|z=1|k=2/);
  });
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
    // the error keeps pino's shape (type Error, not flattened or redacted)
    expect(out).toContain('"type":"Error"');
    expect(out).not.toContain("[REDACTED]");
  });
});

describe("logger redaction", () => {
  it("redacts a skipped recipient's address, as test-link and invite log it", async () => {
    vi.resetModules();
    const lines: string[] = [];
    const spy = vi.spyOn(process.stdout, "write").mockImplementation((c: unknown) => {
      lines.push(String(c));
      return true;
    });
    const { default: logger } = await import("@shared/observability/logger");
    logger.info({ recipient: "reader@example.com" }, "test-link: skip suppressed recipient");
    logger.info({ send: { recipient: "friend@example.com" } }, "nested");
    spy.mockRestore();
    const out = lines.join("");
    expect(out).not.toMatch(/reader@example\.com|friend@example\.com/);
    expect(out).toContain('"recipient":"[REDACTED]"');
  });
});
