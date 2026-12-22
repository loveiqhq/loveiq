import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mockFetchWithTimeout = vi.fn();
const mockCheckCooldown = vi.fn();
const mockIsEmailSuppressed = vi.fn();
const mockResendSend = vi.fn();
// The email journeys (features/email-journeys): R1's switch, its record, the buyer's draft and a
// finish in another browser.
const mockSwitchOn = vi.fn(async (_key: string) => false);
const mockClaimSend = vi.fn(async (_spec: unknown): Promise<number | null> => 1);
const mockSettleClaim = vi.fn(async (_id: number, _result: unknown) => undefined);
const mockIsPurchaseDraft = vi.fn(async (_sessionId: string) => false);
const mockFinishedElsewhere = vi.fn(async (_email: string, _savedAt: string) => false);

vi.mock("@shared/http/fetch-with-timeout", () => ({
  fetchWithTimeout: (...args: Parameters<typeof mockFetchWithTimeout>) =>
    mockFetchWithTimeout(...args),
}));

vi.mock("@shared/http/circuit-breaker", () => ({
  getBreaker: () => ({ fire: (fn: () => Promise<unknown>) => fn() }),
}));

vi.mock("@shared/http/ratelimit", () => ({
  checkCooldown: (...args: unknown[]) => mockCheckCooldown(...args),
}));

vi.mock("@shared/emails/suppression", () => ({
  isEmailSuppressed: (...args: unknown[]) => mockIsEmailSuppressed(...args),
}));

vi.mock("@shared/observability/logger", () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

vi.mock("@shared/emails/mailer", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@shared/emails/mailer")>()),
  getMailer: () => ({ emails: { send: mockResendSend } }),
}));

vi.mock("@features/email-journeys/logic/catalog", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@features/email-journeys/logic/catalog")>()),
  isEmailSwitchOn: (key: string) => mockSwitchOn(key),
}));
vi.mock("@features/email-journeys/server/send", () => ({
  claimSend: (spec: unknown) => mockClaimSend(spec),
  settleClaim: (id: number, result: unknown) => mockSettleClaim(id, result),
}));
vi.mock("@features/email-journeys/server/journeys", () => ({
  isPurchaseDraft: (sessionId: string) => mockIsPurchaseDraft(sessionId),
  finishedElsewhere: (email: string, savedAt: string) => mockFinishedElsewhere(email, savedAt),
}));

// Bypass the prod-cron-host gate in unit tests.
vi.mock("@shared/http/is-prod-cron-host", () => ({
  isProdCronHost: () => true,
}));

import { GET } from "@/app/api/cron/survey-paused/route";
import logger from "@shared/observability/logger";
import { __resetSystemFlagsCacheForTests } from "@shared/flags/system-flags";

const ORIGINAL_ENV = { ...process.env };

function makeRequest(token?: string): Request {
  return new Request("https://example.test/api/cron/survey-paused", {
    headers: token ? { authorization: `Bearer ${token}` } : {},
  });
}

describe("GET /api/cron/survey-paused", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // clearAllMocks keeps implementations: reset the switches and the draft link each test.
    mockSwitchOn.mockImplementation(async () => false);
    mockIsPurchaseDraft.mockImplementation(async () => false);
    mockFinishedElsewhere.mockReset().mockImplementation(async () => false);
    // Choose your price off: the gate meets readers at EUR 1.99, and so does R1.
    __resetSystemFlagsCacheForTests({ report_gate_choose_price: false });
    process.env = {
      ...ORIGINAL_ENV,
      CRON_SECRET: "test-cron-secret",
      SES_ACCESS_KEY_ID: "test",
      SES_SECRET_ACCESS_KEY: "test",
      SUPABASE_URL: "https://test.supabase.co",
      SUPABASE_SERVICE_ROLE_KEY: "service-key",
      NEXT_PUBLIC_SITE_URL: "https://test.loveiq.org",
    };
  });

  afterEach(() => {
    process.env = { ...ORIGINAL_ENV };
  });

  it("returns 503 when CRON_SECRET is not configured", async () => {
    delete process.env.CRON_SECRET;
    const res = await GET(makeRequest("anything"));
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: "Service unavailable." });
  });

  it("returns 401 when authorization header is missing", async () => {
    const res = await GET(makeRequest());
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: "Invalid request." });
  });

  it("returns 401 when authorization header has wrong secret", async () => {
    const res = await GET(makeRequest("wrong-secret"));
    expect(res.status).toBe(401);
  });

  it("returns 401 when authorization header has correct shape but mismatched length", async () => {
    // safeCompare is timing-safe; verify it rejects shorter and longer tokens
    const tooShort = await GET(makeRequest("test-secret"));
    expect(tooShort.status).toBe(401);
    const tooLong = await GET(makeRequest("test-cron-secret-extra"));
    expect(tooLong.status).toBe(401);
  });

  it("returns 503 when an SES key is not configured", async () => {
    delete process.env.SES_SECRET_ACCESS_KEY;
    const res = await GET(makeRequest("test-cron-secret"));
    expect(res.status).toBe(503);
  });

  it("returns 200 with zero-summary when no candidate partial saves exist", async () => {
    mockFetchWithTimeout.mockResolvedValueOnce({
      ok: true,
      json: async () => [], // no candidates
    });
    const res = await GET(makeRequest("test-cron-secret"));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toMatchObject({
      success: true,
      candidates: 0,
      sent: 0,
      skippedSubmitted: 0,
      skippedCooldown: 0,
      skippedSuppressed: 0,
      errors: 0,
    });
    expect(mockResendSend).not.toHaveBeenCalled();
  });

  it("returns 500 when Supabase query fails", async () => {
    mockFetchWithTimeout.mockResolvedValueOnce({ ok: false, status: 500, json: async () => ({}) });
    const res = await GET(makeRequest("test-cron-secret"));
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "Unable to process request." });
  });

  // ─── Candidate-loop depth tests ─────────────────────────────────────────────
  // Each test sets up:
  //   1. fetchCandidates() → returns one partial-save row with an email answer
  //   2. isSubmitted() → returns false (so the row reaches the cooldown step)
  //   3. checkCooldown / isEmailSuppressed / Resend mocks as needed per scenario

  // Email is stored under the canonical "00000" question id (see getSurveyContactInfo).
  const candidateRow = {
    session_id: "sess-abc",
    answers: { "00000": "user@example.com", "00001": "First" },
    saved_at: new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString(),
  };

  function mockSupabaseSequence(opts: { submitted?: boolean; prepaid?: boolean } = {}) {
    mockFetchWithTimeout.mockImplementation(async (url: string) => {
      if (typeof url === "string" && url.includes("/rest/v1/survey_partial_save")) {
        return { ok: true, json: async () => [candidateRow] };
      }
      if (typeof url === "string" && url.includes("/rest/v1/survey_submission")) {
        return { ok: true, json: async () => (opts.submitted ? [{ id: 1 }] : []) };
      }
      if (typeof url === "string" && url.includes("/rest/v1/prepaid_report_access")) {
        return { ok: true, json: async () => (opts.prepaid ? [{ id: 12 }] : []) };
      }
      throw new Error(`Unexpected fetchWithTimeout call: ${url}`);
    });
  }

  it("skips candidates that already submitted (isSubmitted=true)", async () => {
    mockSupabaseSequence({ submitted: true });
    mockIsEmailSuppressed.mockResolvedValue(false);
    const res = await GET(makeRequest("test-cron-secret"));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.candidates).toBe(1);
    expect(body.skippedSubmitted).toBe(1);
    expect(body.sent).toBe(0);
    expect(mockResendSend).not.toHaveBeenCalled();
    expect(mockCheckCooldown).not.toHaveBeenCalled(); // cooldown is checked AFTER isSubmitted
  });

  it("skips a draft whose address finished the survey in another browser", async () => {
    // 5 Dec 2026, prod: R1 reached a reader two hours after they finished in a second browser.
    // No submission carries the first browser's session, so the address has to decide.
    mockSupabaseSequence();
    mockIsEmailSuppressed.mockResolvedValue(false);
    mockCheckCooldown.mockResolvedValue({ allowed: true, retryAfterMs: 0 });
    mockResendSend.mockResolvedValue({ data: { id: "re_x" }, error: null });
    mockFinishedElsewhere.mockResolvedValueOnce(true);
    const body = await (await GET(makeRequest("test-cron-secret"))).json();
    expect(body.skippedSubmitted).toBe(1);
    expect(body.sent).toBe(0);
    expect(mockResendSend).not.toHaveBeenCalled();
    expect(mockFinishedElsewhere).toHaveBeenCalledWith("user@example.com", candidateRow.saved_at);
  });

  it("sends nothing when the finished-elsewhere lookup fails, and logs a warning", async () => {
    mockSupabaseSequence();
    mockIsEmailSuppressed.mockResolvedValue(false);
    mockCheckCooldown.mockResolvedValue({ allowed: true, retryAfterMs: 0 });
    mockResendSend.mockResolvedValue({ data: { id: "re_y" }, error: null });
    mockFinishedElsewhere.mockRejectedValueOnce(new Error("journeys_query_failed:500"));
    const res = await GET(makeRequest("test-cron-secret"));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.skippedSubmitted).toBe(1);
    expect(body.sent).toBe(0);
    expect(mockResendSend).not.toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ sessionId: "sess-abc" }),
      expect.stringContaining("finished-elsewhere lookup failed")
    );
  });

  it("never sends a buyer who paid before the survey the free survey's link", async () => {
    // Its bare /survey link opens the free survey in another browser (a mail app's): the
    // purchase would stay unused and the report locked. Their continue link is theirs.
    mockSupabaseSequence({ prepaid: true });
    mockIsEmailSuppressed.mockResolvedValue(false);
    const res = await GET(makeRequest("test-cron-secret"));
    const body = await res.json();
    expect(body.skippedPrepaid).toBe(1);
    expect(body.sent).toBe(0);
    expect(mockResendSend).not.toHaveBeenCalled();
    const lookup = mockFetchWithTimeout.mock.calls
      .map(([url]) => String(url))
      .find((url) => url.includes("/rest/v1/prepaid_report_access"));
    expect(lookup).toContain("customer_email=eq.user%40example.com");
    expect(lookup).toContain("status=eq.succeeded");
    expect(lookup).toContain("consumed_submission_id=is.null");
  });

  it("skips candidates whose email is in the suppression list", async () => {
    mockSupabaseSequence();
    mockIsEmailSuppressed.mockResolvedValue(true);
    const res = await GET(makeRequest("test-cron-secret"));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.candidates).toBe(1);
    expect(body.skippedSuppressed).toBe(1);
    expect(body.sent).toBe(0);
    expect(mockResendSend).not.toHaveBeenCalled();
  });

  it("skips candidates blocked by the 30-day cooldown", async () => {
    mockSupabaseSequence();
    mockIsEmailSuppressed.mockResolvedValue(false);
    mockCheckCooldown.mockResolvedValue({ allowed: false });
    const res = await GET(makeRequest("test-cron-secret"));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.candidates).toBe(1);
    expect(body.skippedCooldown).toBe(1);
    expect(body.sent).toBe(0);
    expect(mockResendSend).not.toHaveBeenCalled();
  });

  it("increments `errors` when Resend reports a per-message failure (does not throw)", async () => {
    mockSupabaseSequence();
    mockIsEmailSuppressed.mockResolvedValue(false);
    mockCheckCooldown.mockResolvedValue({ allowed: true });
    mockResendSend.mockResolvedValue({ error: { statusCode: 422, message: "rejected" } });
    const res = await GET(makeRequest("test-cron-secret"));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.candidates).toBe(1);
    expect(body.errors).toBe(1);
    expect(body.sent).toBe(0);
    expect(mockResendSend).toHaveBeenCalledTimes(1);
  });

  it("increments `errors` when Resend throws (network / timeout)", async () => {
    mockSupabaseSequence();
    mockIsEmailSuppressed.mockResolvedValue(false);
    mockCheckCooldown.mockResolvedValue({ allowed: true });
    mockResendSend.mockRejectedValue(new Error("network down"));
    const res = await GET(makeRequest("test-cron-secret"));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.candidates).toBe(1);
    expect(body.errors).toBe(1);
    expect(body.sent).toBe(0);
  });

  it("increments `sent` on a successful Resend call", async () => {
    mockSupabaseSequence();
    mockIsEmailSuppressed.mockResolvedValue(false);
    mockCheckCooldown.mockResolvedValue({ allowed: true });
    mockResendSend.mockResolvedValue({ id: "resend-msg-1" });
    const res = await GET(makeRequest("test-cron-secret"));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.candidates).toBe(1);
    expect(body.sent).toBe(1);
    expect(body.errors).toBe(0);
    expect(mockResendSend).toHaveBeenCalledTimes(1);
    // Confirm the address routed to Resend matches the email in the candidate answers.
    expect(mockResendSend.mock.calls[0]![0].to).toBe("user@example.com");
    // Its link back carries its email (shared/emails/email-link.ts).
    expect(mockResendSend.mock.calls[0]![0].text).toContain(
      "/survey?utm_source=email&utm_medium=nurture&utm_campaign=survey_paused"
    );
  });

  // The cooldown mock above answers the same for every key. These two need the real
  // SET-NX behaviour: the first claim of a key passes, every later one is refused.
  function realCooldown(preClaimed: string[] = []) {
    const claimed = new Set(preClaimed);
    mockCheckCooldown.mockImplementation(async (key: string, bucket: string) => {
      const k = `${bucket}:${key}`;
      if (claimed.has(k)) return { allowed: false };
      claimed.add(k);
      return { allowed: true };
    });
  }

  it("sends one email when two drafts share an address", async () => {
    /**
     * Two drafts from one person (two tabs, a restart) each got the same email,
     * seconds apart in one run, while the cooldown was keyed on the draft alone.
     */
    realCooldown();
    mockFetchWithTimeout.mockImplementation(async (url: string) => {
      if (url.includes("/rest/v1/survey_partial_save")) {
        return {
          ok: true,
          json: async () => [
            { ...candidateRow, session_id: "sess-a" },
            { ...candidateRow, session_id: "sess-b", answers: { "00000": " User@Example.com " } },
          ],
        };
      }
      if (url.includes("/rest/v1/survey_submission")) return { ok: true, json: async () => [] };
      if (url.includes("/rest/v1/prepaid_report_access")) return { ok: true, json: async () => [] };
      throw new Error(`Unexpected fetchWithTimeout call: ${url}`);
    });
    mockIsEmailSuppressed.mockResolvedValue(false);
    mockResendSend.mockResolvedValue({ id: "resend-msg-1" });
    const body = await (await GET(makeRequest("test-cron-secret"))).json();
    expect(body.sent).toBe(1);
    expect(body.skippedCooldown).toBe(1);
    expect(mockResendSend).toHaveBeenCalledTimes(1);
  });

  it("still skips a draft emailed before the address key existed", async () => {
    // The deploy itself: the old code set the draft key, never the address key.
    realCooldown(["survey-paused-email:sess-abc"]);
    mockSupabaseSequence();
    mockIsEmailSuppressed.mockResolvedValue(false);
    const body = await (await GET(makeRequest("test-cron-secret"))).json();
    expect(body.skippedCooldown).toBe(1);
    expect(mockResendSend).not.toHaveBeenCalled();
  });

  // ─── The email journeys: R1's record, its switch and the buyer's draft ─────────

  it("records R1 before it goes and settles the record as sent", async () => {
    mockSupabaseSequence();
    mockIsEmailSuppressed.mockResolvedValue(false);
    mockCheckCooldown.mockResolvedValue({ allowed: true, retryAfterMs: 0 });
    mockResendSend.mockResolvedValue({ data: { id: "re_1" }, error: null });
    const res = await GET(makeRequest("test-cron-secret"));
    expect((await res.json()).sent).toBe(1);
    expect(mockClaimSend).toHaveBeenCalledWith({
      emailKey: "survey_paused",
      target: "session:sess-abc",
    });
    expect(mockClaimSend.mock.invocationCallOrder[0]).toBeLessThan(
      mockResendSend.mock.invocationCallOrder[0]!
    );
    expect(mockSettleClaim).toHaveBeenCalledWith(1, { sent: true, resendId: "re_1" });
  });

  it("does not send a draft already recorded as emailed", async () => {
    mockSupabaseSequence();
    mockIsEmailSuppressed.mockResolvedValue(false);
    mockCheckCooldown.mockResolvedValue({ allowed: true, retryAfterMs: 0 });
    mockClaimSend.mockResolvedValueOnce(null);
    const body = await (await GET(makeRequest("test-cron-secret"))).json();
    expect(body.sent).toBe(0);
    expect(body.skippedCooldown).toBe(1);
    expect(mockResendSend).not.toHaveBeenCalled();
  });

  it("frees the record when Resend rate-limits (429), keeps it as failed otherwise", async () => {
    mockSupabaseSequence();
    mockIsEmailSuppressed.mockResolvedValue(false);
    mockCheckCooldown.mockResolvedValue({ allowed: true, retryAfterMs: 0 });
    mockResendSend.mockResolvedValueOnce({
      data: null,
      error: { name: "rate_limit_exceeded", message: "slow", statusCode: 429 },
    });
    await GET(makeRequest("test-cron-secret"));
    expect(mockSettleClaim).toHaveBeenLastCalledWith(
      1,
      expect.objectContaining({ sent: false, retry: true })
    );
    mockResendSend.mockResolvedValueOnce({
      data: null,
      error: { name: "validation_error", message: "bad", statusCode: 422 },
    });
    await GET(makeRequest("test-cron-secret"));
    expect(mockSettleClaim).toHaveBeenLastCalledWith(
      1,
      expect.objectContaining({ sent: false, retry: false })
    );
    mockResendSend.mockRejectedValueOnce(new Error("Resend timeout"));
    await GET(makeRequest("test-cron-secret"));
    expect(mockSettleClaim).toHaveBeenLastCalledWith(
      1,
      expect.objectContaining({ sent: false, retry: false })
    );
  });

  it("still sends today's R1 when the record can't be written (the cooldown guards it, as before)", async () => {
    mockSupabaseSequence();
    mockIsEmailSuppressed.mockResolvedValue(false);
    mockCheckCooldown.mockResolvedValue({ allowed: true, retryAfterMs: 0 });
    mockClaimSend.mockRejectedValueOnce(new Error("journey_claim_failed:500"));
    mockResendSend.mockResolvedValue({ data: { id: "re_2" }, error: null });
    const body = await (await GET(makeRequest("test-cron-secret"))).json();
    expect(body.sent).toBe(1);
    expect(mockSettleClaim).not.toHaveBeenCalled();
  });

  it("counts a Survey 2.0 draft out of Survey 2.0's 61 questions", async () => {
    mockSwitchOn.mockImplementation(async (key: string) => key === "r1");
    // At the details page: Survey 2.0's own 17001 and 17002 (both required), then the email.
    const survey2Row = {
      ...candidateRow,
      answers: { ...candidateRow.answers, "17001": "x", "17002": "y" },
    };
    mockFetchWithTimeout.mockImplementation(async (url: string) => {
      if (url.includes("/rest/v1/survey_partial_save")) {
        return { ok: true, json: async () => [survey2Row] };
      }
      if (url.includes("/rest/v1/survey_submission")) return { ok: true, json: async () => [] };
      if (url.includes("/rest/v1/prepaid_report_access")) return { ok: true, json: async () => [] };
      throw new Error(`Unexpected fetchWithTimeout call: ${url}`);
    });
    mockIsEmailSuppressed.mockResolvedValue(false);
    mockCheckCooldown.mockResolvedValue({ allowed: true, retryAfterMs: 0 });
    mockResendSend.mockResolvedValue({ data: { id: "re_5" }, error: null });
    await GET(makeRequest("test-cron-secret"));
    const payload = mockResendSend.mock.calls[0]?.[0] as { subject: string; html: string };
    // Its two questions and the details page, of the 61 its counter showed.
    expect(payload.subject).toBe(
      `First, you’re ${Math.round((3 / 61) * 100)}% through your LoveIQ test`
    );
    expect(payload.html).toContain("3 of 61 questions");
  });

  it("sends the redesigned R1, one email with its stage tag, when its switch is on", async () => {
    mockSwitchOn.mockImplementation(async (key: string) => key === "r1");
    mockSupabaseSequence();
    mockIsEmailSuppressed.mockResolvedValue(false);
    mockCheckCooldown.mockResolvedValue({ allowed: true, retryAfterMs: 0 });
    mockResendSend.mockResolvedValue({ data: { id: "re_3" }, error: null });
    await GET(makeRequest("test-cron-secret"));
    const payload = mockResendSend.mock.calls[0]?.[0] as {
      subject: string;
      html: string;
      tags: unknown;
    };
    // The draft answered two asked questions (its email and first name): 2 of 62.
    expect(payload.subject).toBe(
      `First, you’re ${Math.round((2 / 62) * 100)}% through your LoveIQ test`
    );
    expect(payload.html).toContain("2 of 62 questions");
    expect(payload.html).toContain("Or paste this link into your browser");
    expect(payload.html).toContain("€1.99, with a preview of every chapter");
    expect(payload.tags).toEqual([
      { name: "template", value: "survey_paused" },
      { name: "stage", value: "survey_paused" },
    ]);
  });

  it("names no €1.99 in the redesigned R1 while Choose your price is on, as the gate sells none", async () => {
    mockSwitchOn.mockImplementation(async (key: string) => key === "r1");
    __resetSystemFlagsCacheForTests({ report_gate_choose_price: true });
    mockSupabaseSequence();
    mockIsEmailSuppressed.mockResolvedValue(false);
    mockCheckCooldown.mockResolvedValue({ allowed: true, retryAfterMs: 0 });
    mockResendSend.mockResolvedValue({ data: { id: "re_5" }, error: null });
    await GET(makeRequest("test-cron-secret"));
    const payload = mockResendSend.mock.calls[0]?.[0] as {
      subject: string;
      html: string;
      text: string;
    };
    expect(payload.html).toContain("A price you choose, with a preview of every chapter");
    for (const part of [payload.subject, payload.html, payload.text]) {
      expect(part).not.toContain("1.99");
    }
  });

  it("keeps today's email's A/B tags and names it by its stage, with no reader (no survey yet)", async () => {
    mockSupabaseSequence();
    mockIsEmailSuppressed.mockResolvedValue(false);
    mockCheckCooldown.mockResolvedValue({ allowed: true, retryAfterMs: 0 });
    mockResendSend.mockResolvedValue({ data: { id: "re_4" }, error: null });
    await GET(makeRequest("test-cron-secret"));
    const payload = mockResendSend.mock.calls[0]?.[0] as {
      tags: Array<{ name: string; value: string }>;
    };
    expect(payload.tags.map((t) => t.name)).toEqual(["template", "exp", "arm", "stage"]);
    expect(payload.tags[0]).toEqual({ name: "template", value: "survey_paused" });
    expect(payload.tags[1]).toEqual({ name: "exp", value: "survey-paused" });
    expect(payload.tags[3]).toEqual({ name: "stage", value: "survey_paused" });
  });

  it("sends today's R1 when the draft's purchase link can't be read (as before the link existed)", async () => {
    mockSwitchOn.mockImplementation(async (key: string) => key === "ptsReminders");
    mockSupabaseSequence();
    mockIsEmailSuppressed.mockResolvedValue(false);
    mockCheckCooldown.mockResolvedValue({ allowed: true, retryAfterMs: 0 });
    mockIsPurchaseDraft.mockRejectedValueOnce(new Error("journeys_query_failed:500"));
    mockResendSend.mockResolvedValue({ data: { id: "re_4" }, error: null });
    const res = await GET(makeRequest("test-cron-secret"));
    expect(res.status).toBe(200);
    expect((await res.json()).sent).toBe(1);
  });

  it("with pay to start's reminders off, a buyer's linked draft is treated as today (the link unread)", async () => {
    mockSupabaseSequence();
    mockIsEmailSuppressed.mockResolvedValue(false);
    mockCheckCooldown.mockResolvedValue({ allowed: true, retryAfterMs: 0 });
    mockIsPurchaseDraft.mockResolvedValue(true);
    mockResendSend.mockResolvedValue({ data: { id: "re_5" }, error: null });
    const body = await (await GET(makeRequest("test-cron-secret"))).json();
    expect(body.sent).toBe(1);
    expect(mockIsPurchaseDraft).not.toHaveBeenCalled();
  });

  it("leaves a pay-to-start buyer's draft to the buyer's own reminders once those are on", async () => {
    mockSwitchOn.mockImplementation(async (key: string) => key === "ptsReminders");
    mockSupabaseSequence();
    mockIsEmailSuppressed.mockResolvedValue(false);
    mockIsPurchaseDraft.mockResolvedValueOnce(true);
    const body = await (await GET(makeRequest("test-cron-secret"))).json();
    expect(body.skippedPrepaid).toBe(1);
    expect(mockResendSend).not.toHaveBeenCalled();
    expect(mockIsPurchaseDraft).toHaveBeenCalledWith("sess-abc");
  });
});
