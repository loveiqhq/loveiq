import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@shared/observability/logger", () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));
vi.mock("@shared/http/csrf", () => ({ verifyCsrfToken: vi.fn().mockResolvedValue(true) }));
vi.mock("@shared/http/ratelimit", () => ({
  checkRateLimit: vi.fn(),
  checkCooldown: vi.fn(),
  getClientIp: vi.fn().mockReturnValue("203.0.113.9"),
  releaseCooldown: vi.fn(),
}));
const mockFetchWithTimeout = vi.fn();
vi.mock("@shared/http/fetch-with-timeout", () => ({
  fetchWithTimeout: (...args: unknown[]) => mockFetchWithTimeout(...args),
}));
vi.mock("@shared/http/circuit-breaker", () => ({
  getBreaker: () => ({ fire: (fn: () => Promise<unknown>) => fn() }),
  CircuitOpenError: class CircuitOpenError extends Error {},
}));
// The landing arm cookie a browser holds from an earlier visit to "/". Without this mock
// `cookies()` throws (no request scope) and no arm is ever read, so a route that stamped
// a buyer into an arm would pass.
const mockArmCookie = vi.hoisted(() => ({ value: undefined as string | undefined }));
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) =>
      /liq_lv$/.test(name) && mockArmCookie.value ? { value: mockArmCookie.value } : undefined,
  }),
}));
vi.mock("@shared/flags/system-flags", () => ({
  isFeatureEnabled: vi.fn().mockResolvedValue(true),
}));
// The reworked emails' switches (features/email-journeys): off unless a test turns one on.
const { mockSwitchOn } = vi.hoisted(() => ({ mockSwitchOn: vi.fn(async (_key: string) => false) }));
vi.mock("@features/email-journeys/logic/catalog", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@features/email-journeys/logic/catalog")>()),
  isEmailSwitchOn: (key: string) => mockSwitchOn(key),
}));
vi.mock("@features/report/server/personalReport", () => ({
  ensurePersonalReportForSubmission: vi.fn().mockResolvedValue({ id: 10 }),
}));
vi.mock("@features/pay-to-start/server/claim", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@features/pay-to-start/server/claim")>();
  return {
    ...actual,
    claimPayToStartForSubmission: vi.fn(),
    claimedEntitlementFor: vi.fn(),
    reportClaimProblem: vi.fn(),
  };
});
const { mockEmailsSend } = vi.hoisted(() => ({ mockEmailsSend: vi.fn() }));
vi.mock("@shared/emails/mailer", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@shared/emails/mailer")>()),
  getMailer: () => ({ emails: { send: mockEmailsSend } }),
}));

process.env.SUPABASE_URL = "https://db.example";
process.env.SUPABASE_SERVICE_ROLE_KEY = "service-key";
process.env.SES_ACCESS_KEY_ID = "test";
process.env.SES_SECRET_ACCESS_KEY = "test";

import { POST } from "@/app/api/survey/route";
import {
  claimPayToStartForSubmission,
  claimedEntitlementFor,
  reportClaimProblem,
  type ClaimOutcome,
} from "@features/pay-to-start/server/claim";
import { __resetSurveyStatusCacheForTests } from "@features/survey/server/server";
import { flushAfterResponse } from "@shared/http/after-response";
import { checkCooldown, checkRateLimit } from "@shared/http/ratelimit";
import { isFeatureEnabled } from "@shared/flags/system-flags";

const TOKEN = `rpp_${"g".repeat(32)}`;
const SESSION = "6f1c2a3b-4d5e-4f60-8a7b-9c0d1e2f3a4b";

interface Seen {
  rpcBody: Record<string, unknown> | null;
}

function routeSupabase({
  existingSubmission = null,
  suppressed = false,
}: { existingSubmission?: number | null; suppressed?: boolean } = {}) {
  const seen: Seen = { rpcBody: null };
  mockFetchWithTimeout.mockImplementation(
    async (url: string, options: { body?: string; method?: string } = {}) => {
      const ok = (body: unknown) => ({ ok: true, status: 200, json: async () => body });
      if (url.includes("/rest/v1/email_suppression?")) {
        return ok(suppressed ? [{ email: "alice@example.com" }] : []);
      }
      if (url.includes("/rest/v1/survey_submission?session_id=eq.")) {
        return ok(existingSubmission ? [{ id: existingSubmission, status: "completed" }] : []);
      }
      if (url.includes("/rpc/submit_survey")) {
        seen.rpcBody = JSON.parse(options.body ?? "{}") as Record<string, unknown>;
        return ok({ success: true, submission_id: 123 });
      }
      return ok([]);
    }
  );
  return seen;
}

function submit(body: Record<string, unknown> = {}, cookie?: string) {
  return POST(
    new Request("https://www.loveiq.org/api/survey", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(cookie ? { cookie } : {}) },
      body: JSON.stringify({
        email: "alice@example.com",
        firstName: "Alice",
        answers: { q1: "yes", q2: 3 },
        startedAt: new Date().toISOString(),
        durationMs: 540_000,
        ...body,
      }),
    })
  );
}

const unlocked: ClaimOutcome = {
  outcome: "unlocked",
  entitlementId: 7,
  paymentId: 41,
  offer: "full",
};

beforeEach(() => {
  vi.clearAllMocks();
  __resetSurveyStatusCacheForTests(false);
  vi.mocked(checkRateLimit).mockResolvedValue({
    allowed: true,
    remaining: 2,
    resetAt: new Date(Date.now() + 60_000),
  } as never);
  vi.mocked(checkCooldown).mockResolvedValue({ allowed: true, retryAfterMs: 0 } as never);
  mockEmailsSend.mockResolvedValue({ data: { id: "e1" }, error: null });
  vi.mocked(claimPayToStartForSubmission).mockResolvedValue(unlocked);
  vi.mocked(claimedEntitlementFor).mockResolvedValue(null);
});

describe("a survey submitted without the cookie", () => {
  it("claims nothing and answers as before", async () => {
    routeSupabase();
    const response = await submit();
    const json = await response.json();
    expect(claimPayToStartForSubmission).not.toHaveBeenCalled();
    expect(json).not.toHaveProperty("journey");
    expect(json).not.toHaveProperty("unlocked");
    expect(response.headers.get("set-cookie")).toBeNull();
  });

  it("strips a journey label the browser claimed for itself", async () => {
    const seen = routeSupabase();
    await submit({ utmTracker: '{"utm_source":"google","journey":"pay_to_start"}' });
    expect(seen.rpcBody?.p_utm_tracker).toBe('{"utm_source":"google"}');
  });

  it("keeps the survey email's A/B test, and its stage and reader for its own events", async () => {
    routeSupabase();
    await submit();
    await flushAfterResponse();
    const payload = mockEmailsSend.mock.calls[0]?.[0] as {
      tags: Array<{ name: string; value: string }>;
    };
    expect(payload.tags.map((t) => t.name)).toEqual(["template", "exp", "arm", "stage", "sub"]);
    expect(payload.tags[0]).toEqual({ name: "template", value: "report_ready" });
    expect(payload.tags.slice(3)).toEqual([
      { name: "stage", value: "report_ready" },
      { name: "sub", value: "123" },
    ]);
  });

  it("sends a reader the gate will stop the redesigned I1 when its switch is on: one email, no A/B", async () => {
    mockSwitchOn.mockImplementation(async (key: string) => key === "i1");
    try {
      routeSupabase();
      await submit();
      await flushAfterResponse();
      const payload = mockEmailsSend.mock.calls[0]?.[0] as {
        subject: string;
        html: string;
        tags: Array<{ name: string; value: string }>;
      };
      // Every switch is on here, Choose your price too: €0 first (Mark, 18 Dec 2026).
      expect(payload.subject).toBe("Alice, open your Core Archetype for €0");
      expect(payload.html).toContain("Or paste this link into your browser");
      expect(payload.tags).toEqual([
        { name: "template", value: "report_ready" },
        { name: "stage", value: "report_ready" },
        { name: "sub", value: "123" },
      ]);
    } finally {
      mockSwitchOn.mockImplementation(async () => false);
    }
  });

  // Choose your price (report_gate_choose_price, every switch on here): the gate sells no
  // EUR 1.99, so I1 names none; off, it names the EUR 1.99 the gate sells.
  it.each([
    [
      true,
      "Alice, open your Core Archetype for €0",
      'Your Core Archetype opens at <strong style="color:#161021;">a price you choose</strong>, even €0.',
    ],
    [
      false,
      "Alice, your Core Archetype is ready",
      'Your Core Archetype opens for <strong style="color:#161021;">€1.99</strong>, paid once.',
    ],
  ] as const)("I1 follows the gate's Choose your price switch (on: %s)", async (on, subj, line) => {
    mockSwitchOn.mockImplementation(async (key: string) => key === "i1");
    vi.mocked(isFeatureEnabled).mockImplementation(
      async (key) => on || key !== "report_gate_choose_price"
    );
    try {
      routeSupabase();
      await submit();
      await flushAfterResponse();
      const payload = mockEmailsSend.mock.calls[0]?.[0] as {
        subject: string;
        html: string;
        text: string;
      };
      expect(payload.subject).toBe(subj);
      expect(payload.html).toContain(line);
      if (on) {
        for (const part of [payload.subject, payload.html, payload.text]) {
          expect(part).not.toContain("1.99");
        }
      }
    } finally {
      mockSwitchOn.mockImplementation(async () => false);
      vi.mocked(isFeatureEnabled).mockImplementation(async () => true);
    }
  });
});

describe("a survey submitted by a buyer who paid before it", () => {
  const cookie = `__Host-liq_pp=${TOKEN}`;

  it.each([
    ["full", "c1", "Alice, your full report is open. Here’s where to start", "full_unlocked"],
    ["pre", "u1", "Alice, your Core Archetype was identified", "core_unlocked"],
  ] as const)(
    "sends a %s buyer the redesigned email when %s's switch is on, with its stage, reader and journey",
    async (offer, key, subject, stage) => {
      mockSwitchOn.mockImplementation(async (k: string) => k === key);
      try {
        routeSupabase();
        vi.mocked(claimPayToStartForSubmission).mockResolvedValue({ ...unlocked, offer });
        await submit({}, cookie);
        await flushAfterResponse();
        const payload = mockEmailsSend.mock.calls[0]?.[0] as {
          subject: string;
          html: string;
          tags: Array<{ name: string; value: string }>;
        };
        expect(payload.subject).toBe(subject);
        expect(payload.tags).toEqual([
          { name: "template", value: stage },
          { name: "stage", value: stage },
          { name: "sub", value: "123" },
          { name: "journey", value: "pay_to_start" },
        ]);
        if (offer === "full") expect(payload.html).toContain("share=1");
      } finally {
        mockSwitchOn.mockImplementation(async () => false);
      }
    }
  );

  it("claims the entitlement for this submission and its new report link", async () => {
    routeSupabase();
    await submit({}, cookie);
    expect(claimPayToStartForSubmission).toHaveBeenCalledWith({
      reportToken: expect.stringMatching(/^rpt_/),
      submissionId: 123,
      token: TOKEN,
    });
  });

  it("answers unlocked and clears the cookie", async () => {
    routeSupabase();
    const response = await submit({}, cookie);
    expect(await response.json()).toMatchObject({
      success: true,
      submissionId: 123,
      journey: "pay_to_start",
      unlocked: true,
      wizard: "pay_to_start",
    });
    expect(response.headers.get("set-cookie")).toMatch(/__liq_pp=;.*Max-Age=0/i);
  });

  it("names the five-slide wizard for a EUR 1.99 buyer (Marcus, 20.10)", async () => {
    routeSupabase();
    vi.mocked(claimPayToStartForSubmission).mockResolvedValue({ ...unlocked, offer: "pre" });
    const json = await (await submit({}, cookie)).json();
    expect(json).toMatchObject({ unlocked: true, wizard: "pay_to_start_initial" });
  });

  it("puts a buyer holding a landing arm cookie in no arm, and a free reader in theirs", async () => {
    mockArmCookie.value = "white_video";
    try {
      let seen = routeSupabase();
      await submit({ utmTracker: '{"utm_source":"google"}' });
      expect(JSON.parse(String(seen.rpcBody?.p_utm_tracker))).toMatchObject({
        landing_variant: "white_video",
      });

      seen = routeSupabase();
      await submit({ utmTracker: '{"utm_source":"google"}' }, cookie);
      const tracker = JSON.parse(String(seen.rpcBody?.p_utm_tracker)) as Record<string, unknown>;
      expect(tracker).not.toHaveProperty("landing_variant");
      expect(tracker).toMatchObject({ journey: "pay_to_start" });
    } finally {
      mockArmCookie.value = undefined;
    }
  });

  it("labels the submission as the journey and in no landing arm", async () => {
    const seen = routeSupabase();
    await submit({ utmTracker: '{"utm_source":"google","landing_variant":"white_card"}' }, cookie);
    const tracker = JSON.parse(String(seen.rpcBody?.p_utm_tracker)) as Record<string, unknown>;
    expect(tracker).toMatchObject({ utm_source: "google", journey: "pay_to_start" });
    expect(tracker).not.toHaveProperty("landing_variant");
    // Nor in the email question's test: the browser showed a buyer today's question.
    expect(tracker).not.toHaveProperty("contact_question_arm");
  });

  it("stamps no email-question arm on a buyer's submission, whatever the session draws", async () => {
    // This session id draws the anonymous arm for everyone else.
    const seen = routeSupabase();
    await submit(
      {
        sessionId: "00000000-0000-4000-8000-000000000000",
        utmTracker: '{"utm_source":"google"}',
      },
      cookie
    );
    const tracker = JSON.parse(String(seen.rpcBody?.p_utm_tracker)) as Record<string, unknown>;
    expect(tracker).toMatchObject({ journey: "pay_to_start" });
    expect(tracker).not.toHaveProperty("contact_question_arm");
  });

  it("says pending while the payment settles, without unlocking", async () => {
    routeSupabase();
    vi.mocked(claimPayToStartForSubmission).mockResolvedValue({
      outcome: "pending",
      entitlementId: 7,
      offer: "full",
    });
    const json = await (await submit({}, cookie)).json();
    expect(json).toMatchObject({ journey: "pay_to_start", unlocked: false, unlockPending: true });
  });

  it("clears the cookie after a claim on a checkout left unpaid", async () => {
    // Kept, the next purchase in this browser would pay for this survey: someone else's
    // on a shared device, or a second payment for a report already bought.
    routeSupabase();
    vi.mocked(claimPayToStartForSubmission).mockResolvedValue({
      outcome: "unpaid",
      entitlementId: 7,
    });
    const response = await submit({}, cookie);
    expect(await response.json()).toMatchObject({ journey: "pay_to_start", unlocked: false });
    expect(response.headers.get("set-cookie")).toMatch(/__liq_pp=;.*Max-Age=0/i);
  });

  it("keeps the cookie after an error, so a retry can claim, and reports it", async () => {
    routeSupabase();
    const claim: ClaimOutcome = { outcome: "error", entitlementId: 7, error: new Error("db") };
    vi.mocked(claimPayToStartForSubmission).mockResolvedValue(claim);
    const response = await submit({}, cookie);
    expect(await response.json()).toMatchObject({ unlocked: false });
    expect(response.headers.get("set-cookie")).toBeNull();
    await flushAfterResponse();
    expect(reportClaimProblem).toHaveBeenCalledWith(claim, 123);
  });

  it("sends the full-report email instead of the survey email, outside both tests", async () => {
    routeSupabase();
    await submit({}, cookie);
    await flushAfterResponse();
    const payload = mockEmailsSend.mock.calls[0]?.[0] as {
      subject: string;
      tags: Array<{ name: string; value: string }>;
    };
    expect(payload.subject).toBe("Your full report is ready, Alice");
    expect(payload.tags).toEqual([
      { name: "template", value: "pts_report_unlocked" },
      { name: "journey", value: "pay_to_start" },
      { name: "email", value: "pts_report_unlocked" },
      { name: "stage", value: "pts_report_unlocked" },
      { name: "sub", value: "123" },
    ]);
  });

  it("sends the EUR 1.99 buyer E06, their Core Archetype, never the full-report email", async () => {
    // The initial report opens the Core Archetype and Summary only (Figma 1669:2703).
    routeSupabase();
    vi.mocked(claimPayToStartForSubmission).mockResolvedValue({
      outcome: "unlocked",
      entitlementId: 7,
      paymentId: 55,
      offer: "pre",
    });
    await submit({}, cookie);
    await flushAfterResponse();
    const payload = mockEmailsSend.mock.calls[0]?.[0] as {
      subject: string;
      html: string;
      tags: Array<{ name: string; value: string }>;
    };
    expect(payload.subject).toBe("Your Core Archetype is unlocked");
    expect(payload.html).toContain("You&rsquo;ve unlocked your Core Archetype.");
    expect(payload.html).not.toMatch(/full report is (ready|unlocked)/i);
    expect(payload.tags).toEqual([
      { name: "template", value: "pts_initial_unlocked" },
      { name: "journey", value: "pay_to_start" },
      { name: "email", value: "pts_initial_unlocked" },
      { name: "stage", value: "pts_initial_unlocked" },
      { name: "sub", value: "123" },
    ]);
  });

  it("sends a buyer's report email even to an address on the suppression list", async () => {
    // It confirms a purchase, like a report purchase's email, which always goes.
    routeSupabase({ suppressed: true });
    await submit({}, cookie);
    await flushAfterResponse();
    expect(mockEmailsSend).toHaveBeenCalledTimes(1);
    expect((mockEmailsSend.mock.calls[0]?.[0] as { subject: string }).subject).toBe(
      "Your full report is ready, Alice"
    );
  });

  it("still sends nothing to a suppressed address whose report did not unlock", async () => {
    routeSupabase({ suppressed: true });
    vi.mocked(claimPayToStartForSubmission).mockResolvedValue({
      outcome: "unpaid",
      entitlementId: 7,
    });
    await submit({}, cookie);
    await flushAfterResponse();
    expect(mockEmailsSend).not.toHaveBeenCalled();
  });

  it("sends the survey email's A copy, untagged for the test, when not unlocked", async () => {
    routeSupabase();
    vi.mocked(claimPayToStartForSubmission).mockResolvedValue({
      outcome: "unpaid",
      entitlementId: 7,
    });
    await submit({}, cookie);
    await flushAfterResponse();
    const payload = mockEmailsSend.mock.calls[0]?.[0] as {
      subject: string;
      tags: Array<{ name: string; value: string }>;
    };
    expect(payload.subject).toBe("Your LoveIQ report is ready");
    expect(payload.tags).toEqual([
      { name: "template", value: "pts_report_ready" },
      { name: "journey", value: "pay_to_start" },
      { name: "email", value: "pts_report_ready" },
      { name: "stage", value: "pts_report_ready" },
      { name: "sub", value: "123" },
    ]);
  });
});

describe("a replayed submit", () => {
  it("claims with the cookie for the submission that already landed", async () => {
    routeSupabase({ existingSubmission: 99 });
    const response = await submit({ sessionId: SESSION }, `__liq_pp=${TOKEN}`);
    expect(claimPayToStartForSubmission).toHaveBeenCalledWith(
      expect.objectContaining({ submissionId: 99, token: TOKEN })
    );
    expect(await response.json()).toMatchObject({
      submissionId: 99,
      journey: "pay_to_start",
      unlocked: true,
    });
    expect(response.headers.get("set-cookie")).toMatch(/Max-Age=0/i);
  });

  it("without the cookie, still reports the claim that submission made", async () => {
    routeSupabase({ existingSubmission: 99 });
    vi.mocked(claimedEntitlementFor).mockResolvedValue(unlocked);
    const response = await submit({ sessionId: SESSION });
    expect(claimPayToStartForSubmission).not.toHaveBeenCalled();
    expect(claimedEntitlementFor).toHaveBeenCalledWith(99);
    expect(await response.json()).toMatchObject({ journey: "pay_to_start", unlocked: true });
    expect(response.headers.get("set-cookie")).toBeNull();
  });

  it("adds nothing for a submission that never claimed one", async () => {
    routeSupabase({ existingSubmission: 99 });
    const json = await (await submit({ sessionId: SESSION })).json();
    expect(json).not.toHaveProperty("journey");
  });
});
