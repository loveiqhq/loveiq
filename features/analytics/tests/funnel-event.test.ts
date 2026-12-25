import { readFileSync } from "node:fs";
import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@shared/http/csrf", () => ({
  verifyCsrfToken: vi.fn().mockResolvedValue(true),
  verifyCsrfTokenFromBody: vi.fn().mockResolvedValue(true),
  verifyCsrfHeaderOrBody: vi.fn().mockResolvedValue(true),
}));

vi.mock("@shared/http/ratelimit", () => ({
  checkRateLimit: vi.fn().mockResolvedValue({ allowed: true, remaining: 29, resetAt: new Date() }),
  getClientIp: vi.fn().mockReturnValue("127.0.0.1"),
}));

const mockSupabaseFetch = vi.fn();
vi.mock("@features/admin/server/supabase", () => ({
  supabaseFetch: (...args: unknown[]) => mockSupabaseFetch(...args),
}));

vi.mock("@shared/observability/logger", () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

// The route reads the landing arm from the cookie SERVER-side rather than taking
// it from the request body — the body version was client-attested on a surface
// that decides which homepage ships.
const mockCookieValue = vi.fn<() => string | undefined>(() => undefined);
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: (_n: string) => ({ value: mockCookieValue() }) }),
}));

import { LIBIDO_STEPS } from "@features/libido-blueprint/logic/steps";
import { hashToken, reportCounter } from "@features/libido-blueprint/server/store";
import * as csrf from "@shared/http/csrf";
import * as ratelimit from "@shared/http/ratelimit";
import logger from "@shared/observability/logger";
import { POST } from "@/app/api/funnel-event/route";

const VALID_UUID = "550e8400-e29b-41d4-a716-446655440000";

function makeRequest(body: unknown) {
  return new Request("http://localhost/api/funnel-event", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-csrf-token": "valid-token",
    },
    body: JSON.stringify(body),
  });
}

describe("POST /api/funnel-event", () => {
  beforeEach(() => {
    mockSupabaseFetch.mockReset();
    vi.mocked(csrf.verifyCsrfHeaderOrBody).mockResolvedValue(true);
    vi.mocked(ratelimit.checkRateLimit).mockResolvedValue({
      allowed: true,
      remaining: 29,
      resetAt: new Date(),
    });
  });

  it("keeps the intro cards' steps off the start count's rate-limit bucket", async () => {
    mockSupabaseFetch.mockResolvedValue(new Response(null, { status: 201 }));
    const bucketOf = async (event: string) => {
      vi.mocked(ratelimit.checkRateLimit).mockClear();
      await POST(makeRequest({ event, visitor_id: VALID_UUID }));
      return (vi.mocked(ratelimit.checkRateLimit).mock.calls[0]?.[1] as { bucket: string }).bucket;
    };
    expect(await bucketOf("survey_engine_mount")).toBe("funnel-event");
    expect(await bucketOf("intro_slide_2")).toBe("funnel-event");
    for (const e of ["intro_view", "consent_view", "intro_back_2", "intro_skip_4", "consent_back"])
      expect(await bucketOf(e)).toBe("funnel-event-intro");
    for (const e of LIBIDO_STEPS) expect(await bucketOf(e)).toBe("funnel-event-libido");
  });

  it("stores the Libido Blueprint's visit with the link's tags, and no LoveIQ landing arm", async () => {
    mockSupabaseFetch.mockResolvedValue(new Response(null, { status: 201 }));
    mockCookieValue.mockReturnValueOnce("white");
    const request = makeRequest({
      event: "libido_view",
      visitor_id: VALID_UUID,
      utm_source: "Google",
      utm_medium: "CPC",
      utm_campaign: "22 Libido!",
    });
    // Nor pay to start's label, which its buyers' LoveIQ steps get.
    request.headers.set("cookie", `__liq_pp=rpp_${"q".repeat(32)}`);
    await POST(request);
    // A table of its own: PostHog copies funnel_event, and our policy says these counts stay with us.
    expect(mockSupabaseFetch.mock.calls[0]![0]).toBe("/rest/v1/libido_blueprint_step");
    const row = JSON.parse((mockSupabaseFetch.mock.calls[0]![1] as { body: string }).body);
    expect(row).toEqual({
      visitor_id: VALID_UUID,
      day: expect.stringMatching(/^\d{4}-\d\d-\d\d$/),
      event_type: "libido_view",
      utm_source: "google",
      utm_medium: "cpc",
      utm_campaign: "22 libido",
    });
  });

  it("dates the Libido Blueprint's steps by the Berlin day, as its finished surveys are counted", async () => {
    vi.useFakeTimers({ now: new Date("2026-12-01T23:30:00Z"), toFake: ["Date"] });
    try {
      mockSupabaseFetch.mockImplementation(async () => new Response(null, { status: 201 }));
      const dayOf = async (event: string) => {
        await POST(makeRequest({ event, visitor_id: VALID_UUID }));
        return JSON.parse((mockSupabaseFetch.mock.lastCall![1] as { body: string }).body).day;
      };
      for (const step of LIBIDO_STEPS) expect(await dayOf(step)).toBe("2026-12-02");
      // LoveIQ's own steps keep the day and the table they always had.
      expect(await dayOf("survey_engine_mount")).toBe("2026-12-01");
      expect(mockSupabaseFetch.mock.lastCall![0]).toBe("/rest/v1/funnel_event");
    } finally {
      vi.useRealTimers();
    }
  });

  it("writes nothing for our own probes, and answers them the same", async () => {
    mockSupabaseFetch.mockResolvedValue(new Response(null, { status: 201 }));
    const probe = makeRequest({ event: "intro_view", visitor_id: VALID_UUID });
    probe.headers.set("cookie", "__Host-csrf=t; loveiq_probe=1");
    const res = await POST(probe);
    expect(res.status).toBe(204);
    expect(mockSupabaseFetch).not.toHaveBeenCalled();
    // A look-alike cookie is a visitor.
    const visitor = makeRequest({ event: "intro_view", visitor_id: VALID_UUID });
    visitor.headers.set("cookie", "not_loveiq_probe=1");
    expect((await POST(visitor)).status).toBe(204);
    expect(mockSupabaseFetch).toHaveBeenCalledTimes(1);
  });

  it("returns 400 when event_type is invalid", async () => {
    const res = await POST(makeRequest({ event: "bogus", visitor_id: VALID_UUID }));
    expect(res.status).toBe(400);
    expect(mockSupabaseFetch).not.toHaveBeenCalled();
  });

  it("returns 400 when visitor_id is not a UUID", async () => {
    const res = await POST(makeRequest({ event: "survey_engine_mount", visitor_id: "nope" }));
    expect(res.status).toBe(400);
    expect(mockSupabaseFetch).not.toHaveBeenCalled();
  });

  // The walkers' iPhone runs meet a 400 here on every walk (2026-10-19 on) and nothing said
  // why. The route now says which field failed, never what the body held.
  it("says why it refused a body, without the body", async () => {
    vi.mocked(logger.warn).mockClear();
    await POST(makeRequest({ event: "survey_engine_mount", visitor_id: "nope-not-a-uuid" }));
    expect(logger.warn).toHaveBeenCalledTimes(1);
    const [fields, message] = vi.mocked(logger.warn).mock.calls[0]!;
    expect(message).toBe("funnel-event: refused a body that does not parse");
    expect((fields as { issues: string[] }).issues.some((i) => i.startsWith("visitor_id:"))).toBe(
      true
    );
    expect(JSON.stringify(fields)).not.toContain("nope-not-a-uuid");
  });

  it("returns 403 when CSRF check fails", async () => {
    vi.mocked(csrf.verifyCsrfHeaderOrBody).mockResolvedValue(false);
    const res = await POST(makeRequest({ event: "survey_engine_mount", visitor_id: VALID_UUID }));
    expect(res.status).toBe(403);
    expect(mockSupabaseFetch).not.toHaveBeenCalled();
  });

  it("returns 429 when rate limit is hit", async () => {
    vi.mocked(ratelimit.checkRateLimit).mockResolvedValue({
      allowed: false,
      remaining: 0,
      resetAt: new Date(),
    });
    const res = await POST(makeRequest({ event: "survey_engine_mount", visitor_id: VALID_UUID }));
    expect(res.status).toBe(429);
    expect(mockSupabaseFetch).not.toHaveBeenCalled();
  });

  it("returns 204 and inserts the row on success", async () => {
    mockSupabaseFetch.mockResolvedValue({ ok: true });
    const res = await POST(makeRequest({ event: "survey_engine_mount", visitor_id: VALID_UUID }));
    expect(res.status).toBe(204);
    expect(mockSupabaseFetch).toHaveBeenCalledOnce();
    const [path, options] = mockSupabaseFetch.mock.calls[0]!;
    expect(path).toBe("/rest/v1/funnel_event");
    expect((options as { headers: { Prefer: string } }).headers.Prefer).toContain(
      "resolution=ignore-duplicates"
    );
    const body = JSON.parse((options as { body: string }).body);
    expect(body.visitor_id).toBe(VALID_UUID);
    expect(body.event_type).toBe("survey_engine_mount");
    expect(body.day).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it("refuses a visit: only proxy.ts counts one, from a real page load (13 Dec 2026)", async () => {
    // A beacon is never a page load, and nothing has sent this event since 14 Jun 2026.
    const res = await POST(makeRequest({ event: "unique_visitor", visitor_id: VALID_UUID }));
    expect(res.status).toBe(400);
    expect(mockSupabaseFetch).not.toHaveBeenCalled();
  });

  it("returns 204 and inserts survey_engine_mount with utm_source", async () => {
    mockSupabaseFetch.mockResolvedValue({ ok: true });
    const res = await POST(
      makeRequest({
        event: "survey_engine_mount",
        visitor_id: VALID_UUID,
        utm_source: "google",
      })
    );
    expect(res.status).toBe(204);
    const body = JSON.parse((mockSupabaseFetch.mock.calls[0]![1] as { body: string }).body);
    expect(body.event_type).toBe("survey_engine_mount");
    expect(body.utm_source).toBe("google");
  });

  it("accepts the intro cards' own steps (20261014120200), and nothing beside them", async () => {
    // The table's CHECK must allow every step the route accepts, or the rows are lost silently.
    const check = readFileSync(
      "supabase/migrations/20261014120200_funnel_event_intro_steps.sql",
      "utf8"
    ).split("ADD CONSTRAINT")[1]!;
    mockSupabaseFetch.mockResolvedValue({ ok: true });
    for (const event of [
      "intro_view",
      "consent_view",
      "intro_back_1",
      "intro_back_2",
      "intro_back_3",
      "intro_back_4",
      "intro_skip_1",
      "intro_skip_2",
      "intro_skip_3",
      "intro_skip_4",
      "consent_back",
    ]) {
      expect(check).toContain(`'${event}'`);
      mockSupabaseFetch.mockClear();
      expect((await POST(makeRequest({ event, visitor_id: VALID_UUID }))).status).toBe(204);
      const body = JSON.parse((mockSupabaseFetch.mock.calls[0]![1] as { body: string }).body);
      expect(body.event_type).toBe(event);
    }
    for (const event of ["intro_back_5", "intro_skip_0", "consent_skip"]) {
      expect((await POST(makeRequest({ event, visitor_id: VALID_UUID }))).status).toBe(400);
    }
  });

  it("accepts pay to start's two events again, under its own label and bucket", async () => {
    // The CHECK kept them since June's pay-first test (20261014120200 still lists them).
    const check = readFileSync(
      "supabase/migrations/20261014120200_funnel_event_intro_steps.sql",
      "utf8"
    ).split("ADD CONSTRAINT")[1]!;
    mockSupabaseFetch.mockResolvedValue({ ok: true });
    // A browser that once saw the landing still sends these under pay_to_start, never
    // under its arm: the landing test must not count the ad's traffic.
    mockCookieValue.mockReturnValue("white_video");
    for (const event of ["prepaid_gate_viewed", "prepaid_checkout_started"]) {
      expect(check).toContain(`'${event}'`);
      mockSupabaseFetch.mockClear();
      vi.mocked(ratelimit.checkRateLimit).mockClear();
      expect((await POST(makeRequest({ event, visitor_id: VALID_UUID }))).status).toBe(204);
      const body = JSON.parse((mockSupabaseFetch.mock.calls[0]![1] as { body: string }).body);
      expect(body).toMatchObject({ event_type: event, landing_variant: "pay_to_start" });
      expect(
        (vi.mocked(ratelimit.checkRateLimit).mock.calls[0]?.[1] as { bucket: string }).bucket
      ).toBe("funnel-event-pay-to-start");
    }
    mockCookieValue.mockReturnValue(undefined);
  });

  it("accepts Survey 2.0's short guide steps (20261123130000), on the intro's bucket", async () => {
    // The CHECK must allow every step the route accepts, or the rows are lost silently, and
    // it is rewritten in full: every value the route took before stays in it.
    const check = readFileSync(
      "supabase/migrations/20261123130000_funnel_event_guide_steps.sql",
      "utf8"
    ).split("ADD CONSTRAINT")[1]!;
    const before = readFileSync(
      "supabase/migrations/20261014120200_funnel_event_intro_steps.sql",
      "utf8"
    ).split("ADD CONSTRAINT")[1]!;
    for (const [, value] of before.matchAll(/'([a-z0-9_]+)'/g)) {
      expect(check).toContain(`'${value}'`);
    }
    mockSupabaseFetch.mockResolvedValue({ ok: true });
    for (const event of [
      "guide_card_1",
      "guide_card_2",
      "guide_card_3",
      "guide_back_2",
      "guide_back_3",
      "guide_skip_1",
      "guide_skip_2",
      "guide_skip_3",
    ]) {
      expect(check).toContain(`'${event}'`);
      mockSupabaseFetch.mockClear();
      vi.mocked(ratelimit.checkRateLimit).mockClear();
      expect((await POST(makeRequest({ event, visitor_id: VALID_UUID }))).status).toBe(204);
      const body = JSON.parse((mockSupabaseFetch.mock.calls[0]![1] as { body: string }).body);
      expect(body.event_type).toBe(event);
      expect(
        (vi.mocked(ratelimit.checkRateLimit).mock.calls[0]?.[1] as { bucket: string }).bucket
      ).toBe("funnel-event-intro");
    }
    // Card 1 has no Back (the browser's leaves the page); there are three cards.
    for (const event of ["guide_back_1", "guide_card_4", "guide_skip_4", "guide_card_0"]) {
      expect((await POST(makeRequest({ event, visitor_id: VALID_UUID }))).status).toBe(400);
    }
  });

  it("accepts every Libido Blueprint step, which the table's CHECK allows too, and none beside them", async () => {
    const allowed = readFileSync(
      "supabase/migrations/20261225230000_libido_blueprint_own_counts.sql",
      "utf8"
    );
    mockSupabaseFetch.mockResolvedValue({ ok: true });
    for (const event of LIBIDO_STEPS) {
      expect(allowed).toContain(`'${event}'`);
      mockSupabaseFetch.mockClear();
      expect((await POST(makeRequest({ event, visitor_id: VALID_UUID }))).status).toBe(204);
      const body = JSON.parse((mockSupabaseFetch.mock.calls[0]![1] as { body: string }).body);
      expect(body.event_type).toBe(event);
    }
    for (const event of ["libido_part_6", "libido_paid", "libido_"]) {
      expect((await POST(makeRequest({ event, visitor_id: VALID_UUID }))).status).toBe(400);
    }
  });

  it("counts a report once, on its survey's day, however often its reader comes back", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-09T10:00:00Z"));
    try {
      mockSupabaseFetch.mockResolvedValue({ ok: true });
      const stored = async (body: Record<string, unknown>) => {
        expect((await POST(makeRequest(body))).status).toBe(204);
        return JSON.parse((mockSupabaseFetch.mock.lastCall![1] as { body: string }).body);
      };
      const token = "t".repeat(32);
      // 00:30 on 2 Dec in Berlin.
      const report = { created_at: "2026-12-01T23:30:00+00:00", unlocked_at: null };
      const as = reportCounter(token, report)!;
      for (const event of LIBIDO_STEPS.slice(-3))
        expect(await stored({ event, ...as })).toMatchObject({
          visitor_id: as.visitor_id,
          day: "2026-12-02",
        });
      expect(reportCounter(token, report)).toEqual(as);
      expect(reportCounter("u".repeat(32), report)!.visitor_id).not.toBe(as.visitor_id);
      // Nothing we keep leads from the row to the report: we store the link's own hash.
      expect(hashToken(token)).not.toContain(as.visitor_id.slice(0, 8));
      // Paid, its reader is no longer on the way to the paywall.
      expect(reportCounter(token, { ...report, unlocked_at: "2026-12-03T10:00:00Z" })).toBeNull();
      // A day to come is no survey's, and no other step may name one: that changes a day gone by.
      expect((await stored({ event: "libido_paywall", ...as, day: "2026-12-10" })).day).toBe(
        "2026-12-09"
      );
      for (const event of [...LIBIDO_STEPS.slice(0, -3), "survey_engine_mount"])
        expect(
          (await stored({ event, visitor_id: VALID_UUID, day: "2026-12-02" })).day,
          event
        ).toBe("2026-12-09");
      const odd = await POST(makeRequest({ event: "libido_paywall", ...as, day: "yesterday" }));
      expect(odd.status).toBe(400);
    } finally {
      vi.useRealTimers();
    }
  });

  it("returns 204 even when the insert fails (best-effort)", async () => {
    mockSupabaseFetch.mockResolvedValue({ ok: false, status: 500 });
    const res = await POST(makeRequest({ event: "survey_engine_mount", visitor_id: VALID_UUID }));
    // Failure is logged but the client gets 204 regardless — same posture as
    // analytics-event. Don't tell the client whether persistence succeeded.
    expect(res.status).toBe(204);
  });

  it("returns 204 when supabaseFetch throws (network error)", async () => {
    mockSupabaseFetch.mockRejectedValue(new Error("network down"));
    const res = await POST(makeRequest({ event: "survey_engine_mount", visitor_id: VALID_UUID }));
    expect(res.status).toBe(204);
  });

  it("accepts an over-long utm_source and stores it truncated (does not drop the event)", async () => {
    mockSupabaseFetch.mockResolvedValue({ ok: true });
    const res = await POST(
      makeRequest({
        event: "survey_engine_mount",
        visitor_id: VALID_UUID,
        utm_source: "g".repeat(100),
      })
    );
    // The event is kept; sanitizeUtmSource caps the utm at 64 chars rather than
    // rejecting the whole survey-start row (the consent-free start denominator).
    expect(res.status).toBe(204);
    expect(mockSupabaseFetch).toHaveBeenCalledOnce();
    const body = JSON.parse((mockSupabaseFetch.mock.calls[0]![1] as { body: string }).body);
    expect(body.utm_source).toBe("g".repeat(64));
  });

  it("sanitizes a dirty utm_source server-side (strips bad chars, lowercases)", async () => {
    mockSupabaseFetch.mockResolvedValue({ ok: true });
    const res = await POST(
      makeRequest({
        event: "survey_engine_mount",
        visitor_id: VALID_UUID,
        utm_source: "Google/CPC!",
      })
    );
    expect(res.status).toBe(204);
    const body = JSON.parse((mockSupabaseFetch.mock.calls[0]![1] as { body: string }).body);
    expect(body.utm_source).toBe("googlecpc");
  });

  it("rejects an abusively long utm_source (>2048 chars)", async () => {
    const res = await POST(
      makeRequest({
        event: "survey_engine_mount",
        visitor_id: VALID_UUID,
        utm_source: "x".repeat(2049),
      })
    );
    expect(res.status).toBe(400);
    expect(mockSupabaseFetch).not.toHaveBeenCalled();
  });

  it("stamps the landing arm from the cookie, not from the request body", async () => {
    mockCookieValue.mockReturnValue("white_prev");
    mockSupabaseFetch.mockResolvedValue({ ok: true, status: 201 });
    const { POST } = await import("@/app/api/funnel-event/route");
    const res = await POST(
      new Request("https://www.loveiq.org/api/funnel-event", {
        method: "POST",
        headers: { "content-type": "application/json", "x-csrf-token": "t" },
        body: JSON.stringify({
          event: "survey_engine_mount",
          visitor_id: "11111111-1111-4111-8111-111111111111",
          // A caller trying to attest an arm must be ignored.
          landing_variant: "white",
        }),
      })
    );
    expect(res.status).toBe(204);
    const body = JSON.parse(
      (mockSupabaseFetch.mock.calls.at(-1)![1] as { body: string }).body
    ) as Record<string, unknown>;
    expect(body.landing_variant).toBe("white_prev");
  });

  it("labels a paying browser's survey steps pay_to_start, whatever arm cookie it holds", async () => {
    // proxy.ts labels that survey's page view so; a start credited to the arm would be a
    // start no visit of the arm led to.
    mockCookieValue.mockReturnValue("white_video");
    mockSupabaseFetch.mockResolvedValue({ ok: true, status: 201 });
    const { POST } = await import("@/app/api/funnel-event/route");
    await POST(
      new Request("https://www.loveiq.org/api/funnel-event", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-csrf-token": "t",
          cookie: `__Host-csrf=t; __liq_pp=rpp_${"q".repeat(32)}`,
        },
        body: JSON.stringify({
          event: "survey_engine_mount",
          visitor_id: "33333333-3333-4333-8333-333333333333",
        }),
      })
    );
    const body = JSON.parse(
      (mockSupabaseFetch.mock.calls.at(-1)![1] as { body: string }).body
    ) as Record<string, unknown>;
    expect(body).toMatchObject({
      event_type: "survey_engine_mount",
      landing_variant: "pay_to_start",
    });
    mockCookieValue.mockReturnValue(undefined);
  });

  it("omits the arm entirely when the visitor carries no landing cookie", async () => {
    mockCookieValue.mockReturnValue(undefined);
    mockSupabaseFetch.mockResolvedValue({ ok: true, status: 201 });
    const { POST } = await import("@/app/api/funnel-event/route");
    await POST(
      new Request("https://www.loveiq.org/api/funnel-event", {
        method: "POST",
        headers: { "content-type": "application/json", "x-csrf-token": "t" },
        body: JSON.stringify({
          event: "survey_engine_mount",
          visitor_id: "22222222-2222-4222-8222-222222222222",
        }),
      })
    );
    const body = JSON.parse(
      (mockSupabaseFetch.mock.calls.at(-1)![1] as { body: string }).body
    ) as Record<string, unknown>;
    // Absent, not defaulted to a live arm — the reader must be able to see that
    // this start could not be attributed.
    expect(body.landing_variant).toBeUndefined();
  });
});
