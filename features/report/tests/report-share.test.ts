import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@shared/observability/logger", () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

const mockVerifyCsrf = vi.fn<() => Promise<boolean>>();
vi.mock("@shared/http/csrf", () => ({
  verifyCsrfToken: (...args: unknown[]) => mockVerifyCsrf(...(args as [])),
}));

const mockCheckRateLimit = vi.fn();
const mockGetClientIp = vi.fn();
vi.mock("@shared/http/ratelimit", () => ({
  checkRateLimit: (...args: unknown[]) => mockCheckRateLimit(...args),
  getClientIp: (...args: unknown[]) => mockGetClientIp(...args),
}));

const mockScheduleAfterResponse = vi.fn((_name: string, fn: () => Promise<void>) => {
  // Run immediately so email path is exercised in tests.
  void fn();
});
vi.mock("@shared/http/after-response", () => ({
  scheduleAfterResponse: (...args: unknown[]) =>
    mockScheduleAfterResponse(args[0] as string, args[1] as () => Promise<void>),
}));

const mockResendSend = vi.fn().mockResolvedValue({ error: null });
vi.mock("@shared/emails/mailer", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@shared/emails/mailer")>()),
  getMailer: () => ({ emails: { send: mockResendSend } }),
}));

const mockIsEmailSuppressed = vi.fn().mockResolvedValue(false);
vi.mock("@shared/emails/suppression", () => ({
  isEmailSuppressed: (...args: unknown[]) => mockIsEmailSuppressed(...args),
}));

const mockResolveOwner = vi.fn();
const mockCreateShare = vi.fn();
const mockRevoke = vi.fn();
const mockListActive = vi.fn();
const mockGenerateToken = vi.fn();
vi.mock("@features/report/server/shareAccess", async () => {
  const actual = await vi.importActual<typeof import("@features/report/server/shareAccess")>(
    "@features/report/server/shareAccess"
  );
  return {
    ...actual,
    resolveOwnerFromAccessToken: (...args: unknown[]) => mockResolveOwner(...args),
    createReportShareViaRpc: (...args: unknown[]) => mockCreateShare(...args),
    revokeReportShare: (...args: unknown[]) => mockRevoke(...args),
    listActiveSharesForReport: (...args: unknown[]) => mockListActive(...args),
    generateShareToken: () => mockGenerateToken(),
  };
});

const mockGetPlan = vi.fn();
vi.mock("@features/report/server/planAccess", async () => {
  const actual = await vi.importActual<typeof import("@features/report/server/planAccess")>(
    "@features/report/server/planAccess"
  );
  return {
    ...actual,
    getReportPlanByPersonalReportId: (...args: unknown[]) => mockGetPlan(...args),
  };
});

// The EUR 1.99 gate. Unset (every resetAllMocks) reads as "not gated", as production is
// until the gate launches.
const mockOwnerGated = vi.fn();
vi.mock("@features/report/server/initialUnlockGate", () => ({
  ownerMeetsInitialGate: (...args: unknown[]) => mockOwnerGated(...args) ?? Promise.resolve(false),
}));

process.env.SUPABASE_URL = "https://test.supabase.co";
process.env.SUPABASE_SERVICE_ROLE_KEY = "test-service-key";
process.env.SES_ACCESS_KEY_ID = "test";
process.env.SES_SECRET_ACCESS_KEY = "test";
process.env.NEXT_PUBLIC_SITE_URL = "https://loveiq.org";

import { POST, GET } from "@/app/api/report/share/route";
import { DELETE } from "@/app/api/report/share/[id]/route";

const VALID_OWNER_TOKEN = "rpt_abcdefghijklmnopqrst";
const VALID_SHARE_TOKEN = "rpts_abcdefghijklmnopqrst";

function postRequest(body: Record<string, unknown>) {
  return new Request("http://localhost:3000/api/report/share", {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-csrf-token": "t" },
    body: JSON.stringify(body),
  });
}

function getRequest(ownerToken: string) {
  return new Request(
    `http://localhost:3000/api/report/share?ownerToken=${encodeURIComponent(ownerToken)}`
  );
}

function deleteRequest(id: string, body: Record<string, unknown>) {
  return new Request(`http://localhost:3000/api/report/share/${id}`, {
    method: "DELETE",
    headers: { "Content-Type": "application/json", "x-csrf-token": "t" },
    body: JSON.stringify(body),
  });
}

function allowCsrf() {
  mockVerifyCsrf.mockResolvedValue(true);
}
function allowRateLimit() {
  mockCheckRateLimit.mockResolvedValue({
    allowed: true,
    remaining: 9,
    resetAt: new Date(Date.now() + 60_000),
  });
}
function defaultOwner() {
  mockResolveOwner.mockResolvedValue({
    personalReportId: 99,
    submissionId: 42,
    ownerUserId: 7,
    ownerEmail: "owner@example.com",
    ownerFirstName: "Eman",
  });
}

describe("POST /api/report/share", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mockGetClientIp.mockReturnValue("1.2.3.4");
    mockScheduleAfterResponse.mockImplementation((_n, fn) => {
      void fn();
    });
    mockGenerateToken.mockReturnValue(VALID_SHARE_TOKEN);
    mockResendSend.mockResolvedValue({ error: null });
    mockIsEmailSuppressed.mockResolvedValue(false);
    process.env.UNSUBSCRIBE_SECRET = "test-unsubscribe-secret";
  });

  it("returns 403 on CSRF failure", async () => {
    mockVerifyCsrf.mockResolvedValue(false);
    const res = await POST(
      postRequest({ ownerToken: VALID_OWNER_TOKEN, recipientEmail: "r@x.io" })
    );
    expect(res.status).toBe(403);
  });

  it("returns 429 when rate-limit blocks", async () => {
    allowCsrf();
    mockCheckRateLimit.mockResolvedValue({
      allowed: false,
      remaining: 0,
      resetAt: new Date(Date.now() + 30_000),
    });
    const res = await POST(
      postRequest({ ownerToken: VALID_OWNER_TOKEN, recipientEmail: "r@x.io" })
    );
    expect(res.status).toBe(429);
    expect(res.headers.get("Retry-After")).toBeDefined();
  });

  it("returns 400 on invalid email", async () => {
    allowCsrf();
    allowRateLimit();
    const res = await POST(
      postRequest({ ownerToken: VALID_OWNER_TOKEN, recipientEmail: "not-an-email" })
    );
    expect(res.status).toBe(400);
  });

  it("returns 400 on invalid owner-token format", async () => {
    allowCsrf();
    allowRateLimit();
    const res = await POST(postRequest({ ownerToken: "bogus", recipientEmail: "r@x.io" }));
    expect(res.status).toBe(400);
  });

  it("returns 404 when owner token does not match a report", async () => {
    allowCsrf();
    allowRateLimit();
    mockResolveOwner.mockResolvedValue(null);
    const res = await POST(
      postRequest({ ownerToken: VALID_OWNER_TOKEN, recipientEmail: "r@x.io" })
    );
    expect(res.status).toBe(404);
  });

  it("rejects sharing to owner's own email (400)", async () => {
    allowCsrf();
    allowRateLimit();
    defaultOwner();
    const res = await POST(
      postRequest({ ownerToken: VALID_OWNER_TOKEN, recipientEmail: "OWNER@example.com" })
    );
    expect(res.status).toBe(400);
  });

  it("gives an essentials buyer two seats, like every reader", async () => {
    allowCsrf();
    allowRateLimit();
    defaultOwner();
    mockGetPlan.mockResolvedValue("essentials");
    mockCreateShare.mockResolvedValue({
      ok: true,
      row: {
        id: 321,
        personal_report_id: 99,
        recipient_email: "r@x.io",
        share_token: VALID_SHARE_TOKEN,
        shared_by_user_id: 7,
        plan_at_share: "essentials",
        last_viewed_at: null,
        view_count: 0,
        revoked_at: null,
        created_at: "2026-04-30T00:00:00Z",
      },
    });
    const res = await POST(
      postRequest({ ownerToken: VALID_OWNER_TOKEN, recipientEmail: "r@x.io" })
    );
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.seatLimit).toBe(2);
    expect(mockCreateShare).toHaveBeenCalledWith(
      expect.objectContaining({ plan: "essentials", seatLimit: 2 })
    );
  });

  it("lets an unpaid owner share, recorded as 'free' (Marcus, 2026-10-05)", async () => {
    allowCsrf();
    allowRateLimit();
    defaultOwner();
    mockGetPlan.mockResolvedValue(null);
    mockCreateShare.mockResolvedValue({
      ok: true,
      row: {
        id: 322,
        personal_report_id: 99,
        recipient_email: "r@x.io",
        share_token: VALID_SHARE_TOKEN,
        shared_by_user_id: 7,
        plan_at_share: "free",
        last_viewed_at: null,
        view_count: 0,
        revoked_at: null,
        created_at: "2026-10-05T00:00:00Z",
      },
    });
    const res = await POST(
      postRequest({ ownerToken: VALID_OWNER_TOKEN, recipientEmail: "r@x.io" })
    );
    expect(res.status).toBe(200);
    expect((await res.json()).seatLimit).toBe(2);
    expect(mockCreateShare).toHaveBeenCalledWith(
      expect.objectContaining({ plan: "free", seatLimit: 2 })
    );
  });

  it("limits each report to six shares a day, whatever the IP", async () => {
    allowCsrf();
    mockCheckRateLimit.mockImplementation(async (_key: string, config: { bucket: string }) => ({
      allowed: config.bucket !== "report-share-report",
      remaining: 0,
      resetAt: new Date(Date.now() + 60_000),
    }));
    defaultOwner();
    mockGetPlan.mockResolvedValue(null);
    const res = await POST(
      postRequest({ ownerToken: VALID_OWNER_TOKEN, recipientEmail: "r@x.io" })
    );
    expect(res.status).toBe(429);
    expect(mockCheckRateLimit).toHaveBeenCalledWith(
      "99",
      expect.objectContaining({ bucket: "report-share-report", limit: 6, windowMs: 86_400_000 })
    );
    expect(mockCreateShare).not.toHaveBeenCalled();
    expect(mockResendSend).not.toHaveBeenCalled();
  });

  it("returns 409 on seat_limit_reached", async () => {
    allowCsrf();
    allowRateLimit();
    defaultOwner();
    mockGetPlan.mockResolvedValue("full_report");
    mockCreateShare.mockResolvedValue({ error: "seat_limit_reached", active: 2, limit: 2 });
    const res = await POST(
      postRequest({ ownerToken: VALID_OWNER_TOKEN, recipientEmail: "r@x.io" })
    );
    expect(res.status).toBe(409);
    const json = await res.json();
    expect(json.error).toMatch(/seat limit/i);
  });

  it("returns 409 on duplicate_recipient", async () => {
    allowCsrf();
    allowRateLimit();
    defaultOwner();
    mockGetPlan.mockResolvedValue("full_report");
    mockCreateShare.mockResolvedValue({ error: "duplicate_recipient" });
    const res = await POST(
      postRequest({ ownerToken: VALID_OWNER_TOKEN, recipientEmail: "r@x.io" })
    );
    expect(res.status).toBe(409);
  });

  it("happy path — 200 with share info and schedules email", async () => {
    allowCsrf();
    allowRateLimit();
    defaultOwner();
    mockGetPlan.mockResolvedValue("full_report");
    mockCreateShare.mockResolvedValue({
      ok: true,
      row: {
        id: 123,
        personal_report_id: 99,
        recipient_email: "r@x.io",
        share_token: VALID_SHARE_TOKEN,
        shared_by_user_id: 7,
        plan_at_share: "full_report",
        last_viewed_at: null,
        view_count: 0,
        revoked_at: null,
        created_at: "2026-04-23T00:00:00Z",
      },
    });

    const res = await POST(
      postRequest({ ownerToken: VALID_OWNER_TOKEN, recipientEmail: "r@x.io" })
    );
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.share).toEqual({
      id: 123,
      recipientEmail: "r@x.io",
      createdAt: "2026-04-23T00:00:00Z",
    });
    expect(json.seatLimit).toBe(2);

    // Email scheduled. Subject is determined by the A/B/C variant assigned to
    // this recipient — assert that one of the three known subjects was used
    // so the test stays stable regardless of how `r@x.io` hashes.
    expect(mockScheduleAfterResponse).toHaveBeenCalled();
    await new Promise((r) => setTimeout(r, 0));
    const sent = mockResendSend.mock.calls[0]?.[0] as { to?: string; subject?: string } | undefined;
    expect(sent?.to).toBe("r@x.io");
    expect([
      "A LoveIQ report has been shared with you",
      "Something personal I wanted you to see",
    ]).toContain(sent?.subject);
  });

  it("forwards personalMessage to RPC and email", async () => {
    allowCsrf();
    allowRateLimit();
    defaultOwner();
    mockGetPlan.mockResolvedValue("full_report");
    mockCreateShare.mockResolvedValue({
      ok: true,
      row: {
        id: 555,
        personal_report_id: 99,
        recipient_email: "r@x.io",
        share_token: VALID_SHARE_TOKEN,
        shared_by_user_id: 7,
        plan_at_share: "full_report",
        last_viewed_at: null,
        view_count: 0,
        revoked_at: null,
        created_at: "2026-04-23T00:00:00Z",
      },
    });
    const personalMessage = "Hey, I wanted you to read this.";
    const res = await POST(
      postRequest({
        ownerToken: VALID_OWNER_TOKEN,
        recipientEmail: "r@x.io",
        personalMessage,
      })
    );
    expect(res.status).toBe(200);
    expect(mockCreateShare).toHaveBeenCalledWith(expect.objectContaining({ personalMessage }));
    await new Promise((r) => setTimeout(r, 0));
    const sentArg = mockResendSend.mock.calls[0]?.[0] as
      { html?: string; text?: string } | undefined;
    expect(sentArg?.html).toContain(personalMessage);
    expect(sentArg?.text).toContain(personalMessage);
    // The shared report's link carries its email (shared/emails/email-link.ts).
    expect(sentArg?.text).toContain(
      `/report/${VALID_SHARE_TOKEN}?utm_source=email&utm_medium=share&utm_campaign=report_share`
    );
  });

  it("rejects personalMessage longer than 2000 chars (400)", async () => {
    allowCsrf();
    allowRateLimit();
    const res = await POST(
      postRequest({
        ownerToken: VALID_OWNER_TOKEN,
        recipientEmail: "r@x.io",
        personalMessage: "a".repeat(2001),
      })
    );
    expect(res.status).toBe(400);
  });

  it("lowercases recipient email before RPC call", async () => {
    allowCsrf();
    allowRateLimit();
    defaultOwner();
    mockGetPlan.mockResolvedValue("full_report");
    mockCreateShare.mockResolvedValue({
      ok: true,
      row: {
        id: 1,
        personal_report_id: 99,
        recipient_email: "mixed@example.io",
        share_token: VALID_SHARE_TOKEN,
        shared_by_user_id: 7,
        plan_at_share: "full_report",
        last_viewed_at: null,
        view_count: 0,
        revoked_at: null,
        created_at: "2026-04-23T00:00:00Z",
      },
    });
    await POST(postRequest({ ownerToken: VALID_OWNER_TOKEN, recipientEmail: "Mixed@Example.IO" }));
    expect(mockCreateShare).toHaveBeenCalledWith(
      expect.objectContaining({ recipientEmail: "mixed@example.io" })
    );
  });

  it("skips the email send when recipient is on the suppression list", async () => {
    allowCsrf();
    allowRateLimit();
    defaultOwner();
    mockGetPlan.mockResolvedValue("full_report");
    mockListActive.mockResolvedValue([]);
    mockCreateShare.mockResolvedValue({
      ok: true,
      row: {
        id: 555,
        personal_report_id: 99,
        recipient_email: "unsub@example.io",
        share_token: VALID_SHARE_TOKEN,
        shared_by_user_id: 7,
        plan_at_share: "full_report",
        last_viewed_at: null,
        view_count: 0,
        revoked_at: null,
        created_at: "2026-05-16T00:00:00Z",
      },
    });
    mockIsEmailSuppressed.mockResolvedValueOnce(true);

    const res = await POST(
      postRequest({ ownerToken: VALID_OWNER_TOKEN, recipientEmail: "unsub@example.io" })
    );

    // Share row still created — only the email send is skipped.
    expect(res.status).toBe(200);
    expect(mockCreateShare).toHaveBeenCalled();
    expect(mockIsEmailSuppressed).toHaveBeenCalledWith("unsub@example.io");
    expect(mockResendSend).not.toHaveBeenCalled();
  });

  it("attaches List-Unsubscribe headers + unsubscribeUrl on a normal send", async () => {
    allowCsrf();
    allowRateLimit();
    defaultOwner();
    mockGetPlan.mockResolvedValue("full_report");
    mockListActive.mockResolvedValue([]);
    mockCreateShare.mockResolvedValue({
      ok: true,
      row: {
        id: 556,
        personal_report_id: 99,
        recipient_email: "friend@example.io",
        share_token: VALID_SHARE_TOKEN,
        shared_by_user_id: 7,
        plan_at_share: "full_report",
        last_viewed_at: null,
        view_count: 0,
        revoked_at: null,
        created_at: "2026-05-16T00:00:00Z",
      },
    });

    await POST(postRequest({ ownerToken: VALID_OWNER_TOKEN, recipientEmail: "friend@example.io" }));

    expect(mockResendSend).toHaveBeenCalledTimes(1);
    const sent = mockResendSend.mock.calls[0][0];
    expect(sent.headers["List-Unsubscribe"]).toMatch(
      /^<https:\/\/loveiq\.org\/api\/unsubscribe\?token=/
    );
    expect(sent.headers["List-Unsubscribe-Post"]).toBe("List-Unsubscribe=One-Click");
    // The footer link is inlined by wrapEmailShell → renderBrandFooter.
    expect(sent.html).toContain("Unsubscribe from these emails");
  });
});

describe("POST /api/report/share — behind the EUR 1.99 gate", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mockGetClientIp.mockReturnValue("1.2.3.4");
    mockGenerateToken.mockReturnValue(VALID_SHARE_TOKEN);
    mockScheduleAfterResponse.mockImplementation(() => undefined);
    allowCsrf();
    allowRateLimit();
    defaultOwner();
    mockGetPlan.mockResolvedValue(null);
    mockCreateShare.mockResolvedValue({
      ok: true,
      row: {
        id: 123,
        personal_report_id: 99,
        recipient_email: "r@x.io",
        share_token: VALID_SHARE_TOKEN,
        shared_by_user_id: 7,
        plan_at_share: "free",
        last_viewed_at: null,
        view_count: 0,
        revoked_at: null,
        created_at: "2026-10-20T00:00:00Z",
      },
    });
    // Gated is this owner's report alone: a check made with other ids reads as ungated.
    mockOwnerGated.mockImplementation(
      async ({
        submissionId,
        personalReportId,
      }: {
        submissionId: number;
        personalReportId: number;
      }) => submissionId === 42 && personalReportId === 99
    );
  });

  it("refuses a gated owner a share link, so a second address can't open the report free", async () => {
    const res = await POST(
      postRequest({ ownerToken: VALID_OWNER_TOKEN, recipientEmail: "r@x.io" })
    );
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: "initial_unlock_required" });
    expect(mockCreateShare).not.toHaveBeenCalled();
  });

  it("shares as before once the owner is past the gate", async () => {
    mockOwnerGated.mockResolvedValue(false);
    const res = await POST(
      postRequest({ ownerToken: VALID_OWNER_TOKEN, recipientEmail: "r@x.io" })
    );
    expect(res.status).toBe(200);
    expect(mockCreateShare).toHaveBeenCalledTimes(1);
  });
});

describe("GET /api/report/share", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mockGetClientIp.mockReturnValue("1.2.3.4");
  });

  it("returns 400 on invalid owner token", async () => {
    allowRateLimit();
    const res = await GET(getRequest("bogus"));
    expect(res.status).toBe(400);
  });

  it("returns 404 when owner token unknown", async () => {
    allowRateLimit();
    mockResolveOwner.mockResolvedValue(null);
    const res = await GET(getRequest(VALID_OWNER_TOKEN));
    expect(res.status).toBe(404);
  });

  it("gives a robot no recipient's address, and looks nothing up for it", async () => {
    allowRateLimit();
    const res = await GET(
      new Request(getRequest(VALID_OWNER_TOKEN).url, {
        headers: { "user-agent": "AdsBot-Google (+http://www.google.com/adsbot.html)" },
      })
    );
    expect(res.status).toBe(404);
    expect(mockResolveOwner).not.toHaveBeenCalled();
  });

  it("returns seats and shares list on success", async () => {
    allowRateLimit();
    defaultOwner();
    mockGetPlan.mockResolvedValue("full_report");
    mockListActive.mockResolvedValue([
      { id: 1, recipient_email: "a@x.io", created_at: "t1", last_viewed_at: null },
      { id: 2, recipient_email: "b@x.io", created_at: "t2", last_viewed_at: "t3" },
    ]);
    const res = await GET(getRequest(VALID_OWNER_TOKEN));
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json).toEqual({
      plan: "full_report",
      seatLimit: 2,
      seatsUsed: 2,
      shares: [
        { id: 1, recipientEmail: "a@x.io", createdAt: "t1", lastViewedAt: null },
        { id: 2, recipientEmail: "b@x.io", createdAt: "t2", lastViewedAt: "t3" },
      ],
    });
  });

  it.each([["essentials"], [null]] as const)(
    "returns two seats whatever the plan (%s)",
    async (plan) => {
      allowRateLimit();
      defaultOwner();
      mockGetPlan.mockResolvedValue(plan);
      mockListActive.mockResolvedValue([]);
      const res = await GET(getRequest(VALID_OWNER_TOKEN));
      expect(res.status).toBe(200);
      const json = await res.json();
      expect(json.seatLimit).toBe(2);
      expect(json.plan).toBe(plan);
    }
  );
});

describe("DELETE /api/report/share/[id]", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mockGetClientIp.mockReturnValue("1.2.3.4");
  });

  it("returns 403 on CSRF failure", async () => {
    mockVerifyCsrf.mockResolvedValue(false);
    const res = await DELETE(deleteRequest("5", { ownerToken: VALID_OWNER_TOKEN }), {
      params: Promise.resolve({ id: "5" }),
    });
    expect(res.status).toBe(403);
  });

  it("returns 400 on non-numeric id", async () => {
    allowCsrf();
    allowRateLimit();
    const res = await DELETE(deleteRequest("abc", { ownerToken: VALID_OWNER_TOKEN }), {
      params: Promise.resolve({ id: "abc" }),
    });
    expect(res.status).toBe(400);
  });

  it("returns 404 when share not found for that owner", async () => {
    allowCsrf();
    allowRateLimit();
    defaultOwner();
    mockRevoke.mockResolvedValue(false);
    const res = await DELETE(deleteRequest("5", { ownerToken: VALID_OWNER_TOKEN }), {
      params: Promise.resolve({ id: "5" }),
    });
    expect(res.status).toBe(404);
  });

  it("happy path — 200 on revoke", async () => {
    allowCsrf();
    allowRateLimit();
    defaultOwner();
    mockRevoke.mockResolvedValue(true);
    const res = await DELETE(deleteRequest("5", { ownerToken: VALID_OWNER_TOKEN }), {
      params: Promise.resolve({ id: "5" }),
    });
    expect(res.status).toBe(200);
    expect(mockRevoke).toHaveBeenCalledWith({ shareId: 5, personalReportId: 99 });
  });
});
