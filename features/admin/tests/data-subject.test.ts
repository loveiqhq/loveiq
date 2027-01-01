// R-06: F-01 DSAR helper tests. Pure-function coverage of email
// normalisation + hashing. Full cascade-order coverage lives in the
// integration suite (R-29); the focused export/delete cases below use a
// URL-routing supabaseFetch mock to guard that user-authored
// report_section_feedback is both exported (Art. 15) and erased (Art. 17).
import { describe, expect, it, vi, beforeEach } from "vitest";

const mockSupabaseFetch = vi.fn();
vi.mock("@features/admin/server/supabase", () => ({
  supabaseFetch: (...args: unknown[]) => mockSupabaseFetch(...args),
}));

vi.mock("@shared/observability/logger", () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

import {
  normalizeEmail,
  emailHash,
  exportDataSubject,
  deleteDataSubject,
} from "@features/admin/server/data-subject";

describe("normalizeEmail (F-01)", () => {
  it("lowercases + trims valid emails", () => {
    expect(normalizeEmail("  Alice@Example.COM  ")).toBe("alice@example.com");
  });

  it("accepts plus-addressed emails", () => {
    expect(normalizeEmail("alice+tag@example.com")).toBe("alice+tag@example.com");
  });

  it("rejects missing @", () => {
    expect(normalizeEmail("not-an-email")).toBeNull();
  });

  it("rejects missing TLD dot", () => {
    expect(normalizeEmail("alice@example")).toBeNull();
  });

  it("rejects empty string", () => {
    expect(normalizeEmail("")).toBeNull();
  });

  it("rejects whitespace-only", () => {
    expect(normalizeEmail("   ")).toBeNull();
  });

  it("rejects too-long input", () => {
    const long = "a".repeat(310) + "@example.com";
    expect(normalizeEmail(long)).toBeNull();
  });
});

describe("emailHash (F-01)", () => {
  it("returns a 64-char hex string", () => {
    const h = emailHash("alice@example.com");
    expect(h).toMatch(/^[0-9a-f]{64}$/);
  });

  it("is deterministic for the same input", () => {
    expect(emailHash("alice@example.com")).toBe(emailHash("alice@example.com"));
  });

  it("differs for different inputs", () => {
    expect(emailHash("alice@example.com")).not.toBe(emailHash("bob@example.com"));
  });
});

describe("DSAR report_section_feedback handling (F-01)", () => {
  // Route responses by URL substring so the test isn't coupled to call order.
  function routeFetch(path: string, init?: { method?: string }) {
    const isDelete = init?.method === "DELETE";
    const ok = (rows: unknown[] = [], deleted = 0) => ({
      ok: true,
      status: 200,
      headers: new Headers(isDelete ? { "content-range": `*/${deleted}` } : {}),
      json: async () => rows,
      text: async () => "",
    });
    if (path.includes("/app_user?email=")) return ok([{ id: 1, email: "a@x.com" }]);
    if (path.includes("/survey_submission?user_id=")) return ok([{ id: 10 }]);
    // Lookups used by the delete cascade.
    if (path.includes("/personal_report?survey_submission_id=")) return ok([]);
    if (path.includes("/survey_submission_answer?survey_submission_id=")) return ok([]);
    if (path.includes("/payment?user_id=")) return ok([]);
    if (path.includes("/report_section_feedback")) return ok([{ id: 5, comment: "hi" }], 1);
    if (path.includes("/email_message_event?survey_submission_id=in.(10)")) {
      return ok([{ resend_id: "e1", event_type: "opened", survey_submission_id: 10 }]);
    }
    if (path.includes("/reader_return?survey_submission_id=in.(10)")) {
      return ok([{ survey_submission_id: 10, day: "2026-11-18", source: "email" }]);
    }
    if (path.includes("/unlock_feedback?survey_submission_id=in.(10)")) {
      return ok(
        [{ id: 3, reason: "too_expensive", note: "Half the price", survey_submission_id: 10 }],
        1
      );
    }
    return ok([], 0);
  }

  beforeEach(() => {
    vi.clearAllMocks();
    process.env.SUPABASE_URL = "https://test.supabase.co";
    process.env.SUPABASE_SERVICE_ROLE_KEY = "k";
    mockSupabaseFetch.mockImplementation((path: string, init?: { method?: string }) =>
      routeFetch(path, init)
    );
  });

  it("exports report_section_feedback (Art. 15 completeness)", async () => {
    const result = await exportDataSubject("a@x.com");
    expect(result.exportData?.report_section_feedback).toEqual([{ id: 5, comment: "hi" }]);
    const fetchedFeedback = mockSupabaseFetch.mock.calls.some(
      ([p]) => typeof p === "string" && p.includes("/report_section_feedback?survey_submission_id=")
    );
    expect(fetchedFeedback).toBe(true);
  });

  it("exports each nurture email's delivery, opens and clicks (Art. 15)", async () => {
    const result = await exportDataSubject("a@x.com");
    expect(result.exportData?.email_message_event).toEqual([
      { resend_id: "e1", event_type: "opened", survey_submission_id: 10 },
    ]);
  });

  it("exports the days they came back and what brought them (Art. 15)", async () => {
    const result = await exportDataSubject("a@x.com");
    expect(result.exportData?.reader_return).toEqual([
      { survey_submission_id: 10, day: "2026-11-18", source: "email" },
    ]);
  });

  it("exports the unlock-feedback answer and the reader's own words (Art. 15)", async () => {
    const result = await exportDataSubject("a@x.com");
    expect(result.exportData?.unlock_feedback).toEqual([
      { id: 3, reason: "too_expensive", note: "Half the price", survey_submission_id: 10 },
    ]);
  });

  it("deletes the unlock-feedback answer by submission and counts it (Art. 17)", async () => {
    const result = await deleteDataSubject("a@x.com");
    const deleted = mockSupabaseFetch.mock.calls.some(
      ([p, init]) =>
        p === "/rest/v1/unlock_feedback?survey_submission_id=in.(10)" &&
        (init as { method?: string })?.method === "DELETE"
    );
    expect(deleted).toBe(true);
    expect(result.rowsAffected.unlock_feedback).toBe(1);
  });

  /**
   * invite_event's columns on production (checked 5 Dec 2026). Export and erasure used to filter
   * on a sender_email column the table never had: export silently left a person's invites out and
   * erasure left them in place.
   */
  const INVITE_EVENT_COLUMNS = new Set([
    "id",
    "created_at",
    "invite_method",
    "referrer_email",
    "recipient_email",
    "client_ip",
  ]);

  it("exports and erases a person's invites by invite_event's real columns", async () => {
    await exportDataSubject("a@x.com");
    await deleteDataSubject("a@x.com");
    const calls = mockSupabaseFetch.mock.calls
      .map(([p, init]) => [p as string, (init as { method?: string } | undefined)?.method])
      .filter(([p]) => p.startsWith("/rest/v1/invite_event?"));
    expect(calls.map(([, method]) => method ?? "GET").sort()).toEqual(["DELETE", "GET"]);
    for (const [p] of calls) {
      const columns = [...p!.matchAll(/(\w+)\.eq\./g)].map((m) => m[1]!);
      expect(columns.sort()).toEqual(["recipient_email", "referrer_email"]);
      for (const c of columns) expect(INVITE_EVENT_COLUMNS.has(c), c).toBe(true);
    }
  });

  it("issues an explicit DELETE for report_section_feedback and counts it", async () => {
    const result = await deleteDataSubject("a@x.com");
    const deletedFeedback = mockSupabaseFetch.mock.calls.some(
      ([p, init]) =>
        typeof p === "string" &&
        p.includes("/report_section_feedback?survey_submission_id=") &&
        (init as { method?: string })?.method === "DELETE"
    );
    expect(deletedFeedback).toBe(true);
    expect(result.rowsAffected.report_section_feedback).toBe(1);
  });

  it("exports and erases the survey's sheet events by the run's session (Art. 15 / Art. 17)", async () => {
    const SID = "550e8400-e29b-41d4-a716-446655440000";
    const ROW = { id: 1, sheet: "upsell", event: "shown", session_id: SID };
    mockSupabaseFetch.mockImplementation((path: string, init?: { method?: string }) => {
      const base = routeFetch(path, init);
      if (path.includes("/survey_submission?user_id=")) {
        return { ...base, json: async () => [{ id: 10, session_id: SID }] };
      }
      if (path.startsWith("/rest/v1/survey_sheet_event?")) {
        return init?.method === "DELETE"
          ? { ...base, headers: new Headers({ "content-range": "*/2" }) }
          : { ...base, json: async () => [ROW] };
      }
      return base;
    });
    const exported = await exportDataSubject("a@x.com");
    expect(exported.exportData?.survey_sheet_event).toEqual([ROW]);
    const erased = await deleteDataSubject("a@x.com");
    const deleted = mockSupabaseFetch.mock.calls.some(
      ([p, init]) =>
        p === `/rest/v1/survey_sheet_event?session_id=in.(${SID})` &&
        (init as { method?: string })?.method === "DELETE"
    );
    expect(deleted).toBe(true);
    expect(erased.rowsAffected.survey_sheet_event).toBe(2);
  });
});

describe("DSAR and pay-to-start entitlements (Art. 15 / Art. 17)", () => {
  const prepaidRow = { id: 3, customer_email: "a@x.com", status: "succeeded" };

  function router(path: string, init?: { method?: string; body?: string }) {
    const counted = init?.method === "DELETE" || init?.method === "PATCH";
    const ok = (rows: unknown[] = [], affected = 0) => ({
      ok: true,
      status: 200,
      headers: new Headers(counted ? { "content-range": `*/${affected}` } : {}),
      json: async () => rows,
      text: async () => "",
    });
    if (path.includes("/app_user?email=")) return ok([{ id: 1, email: "a@x.com" }]);
    if (path.includes("/survey_submission?user_id=")) return ok([{ id: 10 }]);
    if (path.includes("/payment?user_id=")) return ok([{ id: 99 }]);
    if (path.includes("/prepaid_report_access?customer_email=")) return ok([prepaidRow], 1);
    if (path.includes("/prepaid_report_access?consumed_submission_id=")) return ok([prepaidRow], 1);
    return ok([], 0);
  }

  beforeEach(() => {
    vi.clearAllMocks();
    process.env.SUPABASE_URL = "https://test.supabase.co";
    process.env.SUPABASE_SERVICE_ROLE_KEY = "k";
    mockSupabaseFetch.mockImplementation(router);
  });

  it("exports the entitlements an email paid for, and the ones its surveys claimed", async () => {
    const result = await exportDataSubject("a@x.com");
    expect(result.exportData?.prepaid_report_access).toEqual([prepaidRow]);
    expect(result.exportData?.prepaid_report_access_by_submission).toEqual([prepaidRow]);
    const reads = mockSupabaseFetch.mock.calls
      .map(([p]) => String(p))
      .filter((p) => p.includes("/prepaid_report_access?"));
    expect(reads).toHaveLength(2);
    // The token opens a paid survey and report: never handed out, not even here.
    for (const p of reads) expect(p).not.toContain("prepaid_token");
    // Found through a survey, the payer may be someone else: their address and their
    // visit's attribution are not the survey taker's to receive.
    const bySubmission = reads.find((p) => p.includes("consumed_submission_id="))!;
    expect(bySubmission).not.toContain("customer_email");
    expect(bySubmission).not.toContain("utm_tracker");
    expect(reads.find((p) => p.includes("customer_email=eq."))).toContain("customer_email,");
  });

  it("erases the email and attribution but keeps the payment's record", async () => {
    const result = await deleteDataSubject("a@x.com");
    const writes = mockSupabaseFetch.mock.calls.filter(
      ([p, init]) =>
        String(p).includes("/prepaid_report_access?") &&
        (init as { method?: string } | undefined)?.method === "PATCH"
    );
    expect(writes.map(([p]) => String(p))).toEqual([
      expect.stringContaining("/prepaid_report_access?customer_email=eq."),
    ]);
    expect(JSON.parse((writes[0]![1] as { body: string }).body)).toEqual({
      customer_email: null,
      utm_tracker: null,
    });
    expect(result.rowsAffected.prepaid_report_access_pseudonymized).toBe(1);
  });

  it("never erases a payer's address because someone else's survey claimed their purchase", async () => {
    await deleteDataSubject("a@x.com");
    const bySubmissionWrites = mockSupabaseFetch.mock.calls.filter(
      ([p, init]) =>
        String(p).includes("/prepaid_report_access?consumed_submission_id=") &&
        (init as { method?: string } | undefined)?.method !== undefined &&
        (init as { method?: string }).method !== "GET"
    );
    expect(bySubmissionWrites).toEqual([]);
  });
});

describe("DSAR and guide purchases (Art. 15 / Art. 17)", () => {
  const row = { id: 7, guide: "novelty_play", customer_email: "a@x.com", status: "paid" };
  const calls = () =>
    mockSupabaseFetch.mock.calls
      .map(([p, init]) => ({
        path: String(p),
        ...(init as { method?: string; body?: string } | undefined),
      }))
      .filter((c) => c.path.startsWith("/rest/v1/guide_purchase?"));

  beforeEach(() => {
    vi.clearAllMocks();
    process.env.SUPABASE_URL = "https://test.supabase.co";
    process.env.SUPABASE_SERVICE_ROLE_KEY = "k";
    // A guide's buyer took no survey: no app_user behind the address.
    mockSupabaseFetch.mockImplementation((path: string) => ({
      ok: true,
      status: 200,
      headers: new Headers({ "content-range": "*/1" }),
      json: async () => (path.startsWith("/rest/v1/guide_purchase?") ? [row] : []),
      text: async () => "",
    }));
  });

  it("exports the guides an address bought, never the key that opens them", async () => {
    const result = await exportDataSubject("a@x.com");
    expect(result.exportData?.guide_purchase).toEqual([row]);
    expect(result.rowsAffected.guide_purchase).toBe(1);
    expect(calls()).toHaveLength(1);
    expect(calls()[0]!.path).toContain("customer_email=eq.a%40x.com&");
    expect(calls()[0]!.path).toContain("guide,");
    expect(calls()[0]!.path).not.toContain("token");
  });

  it("erases the address and attribution but keeps the payment's record", async () => {
    const result = await deleteDataSubject("a@x.com");
    expect(calls().map((c) => c.method)).toEqual(["PATCH"]);
    expect(calls()[0]!.path).toBe("/rest/v1/guide_purchase?customer_email=eq.a%40x.com");
    expect(JSON.parse(calls()[0]!.body!)).toEqual({ customer_email: null, utm_tracker: null });
    expect(result.rowsAffected.guide_purchase_pseudonymized).toBe(1);
  });
});

describe("DSAR delete branches (F-01 / P-02)", () => {
  // Mirrors the routing mock above but lets each test decide whether the user
  // has payments — that flag selects the two distinct erasure branches.
  function makeRouter(hasPayments: boolean) {
    return (path: string, init?: { method?: string }) => {
      const isDelete = init?.method === "DELETE";
      const ok = (rows: unknown[] = [], deleted = 0) => ({
        ok: true,
        status: 200,
        headers: new Headers(isDelete ? { "content-range": `*/${deleted}` } : {}),
        json: async () => rows,
        text: async () => "",
      });
      if (path.includes("/app_user?email=")) return ok([{ id: 1, email: "a@x.com" }]);
      if (path.includes("/payment?user_id=")) return ok(hasPayments ? [{ id: 99 }] : []);
      // No submissions → focus the test on the app_user branch only.
      if (path.includes("/survey_submission?user_id=")) return ok([]);
      return ok([], 0);
    };
  }

  beforeEach(() => {
    vi.clearAllMocks();
    process.env.SUPABASE_URL = "https://test.supabase.co";
    process.env.SUPABASE_SERVICE_ROLE_KEY = "k";
  });

  it("PSEUDONYMIZES app_user (PATCH, no hard delete) when payments exist (P-02 accounting retention)", async () => {
    mockSupabaseFetch.mockImplementation(makeRouter(true));
    const result = await deleteDataSubject("a@x.com");

    const patchedAppUser = mockSupabaseFetch.mock.calls.some(
      ([p, init]) =>
        typeof p === "string" &&
        p.includes("/app_user?id=") &&
        (init as { method?: string })?.method === "PATCH"
    );
    const hardDeletedAppUser = mockSupabaseFetch.mock.calls.some(
      ([p, init]) =>
        typeof p === "string" &&
        p.includes("/app_user?id=") &&
        (init as { method?: string })?.method === "DELETE"
    );
    expect(patchedAppUser).toBe(true);
    expect(hardDeletedAppUser).toBe(false); // payments FK → must NOT hard-delete
    expect(result.rowsAffected.app_user_pseudonymized).toBe(1);
    expect(result.warnings.join(" ")).toMatch(/pseudonymized/i);
  });

  it("HARD-DELETES app_user when there are no payments", async () => {
    mockSupabaseFetch.mockImplementation(makeRouter(false));
    const result = await deleteDataSubject("a@x.com");

    const hardDeletedAppUser = mockSupabaseFetch.mock.calls.some(
      ([p, init]) =>
        typeof p === "string" &&
        p.includes("/app_user?id=") &&
        (init as { method?: string })?.method === "DELETE"
    );
    const patchedAppUser = mockSupabaseFetch.mock.calls.some(
      ([p, init]) =>
        typeof p === "string" &&
        p.includes("/app_user?id=") &&
        (init as { method?: string })?.method === "PATCH"
    );
    expect(hardDeletedAppUser).toBe(true);
    expect(patchedAppUser).toBe(false);
    expect(result.rowsAffected.app_user_pseudonymized).toBeUndefined();
  });
});

/**
 * #expert-talks: a Survey 2.0 Yes on 17004 with a number was posted to Slack, which the delete
 * can't reach (privacy policy §9). The delete names the survey whose post to remove by hand,
 * reading it before the answers go, and says so when it couldn't check.
 */
describe("DSAR delete and the #expert-talks post (Art. 17, policy §9)", () => {
  function router(expert: "posted" | "none" | "fails") {
    return (path: string, init?: { method?: string }) => {
      const isDelete = init?.method === "DELETE";
      const ok = (rows: unknown[] = [], deleted = 0) => ({
        ok: true,
        status: 200,
        headers: new Headers(isDelete ? { "content-range": `*/${deleted}` } : {}),
        json: async () => rows,
        text: async () => "",
      });
      if (path.includes("frontend_qid=eq.17004")) {
        if (expert === "fails") return { ...ok(), ok: false, status: 500 };
        return ok(
          expert === "posted" ? [{ survey_submission_id: 10 }, { survey_submission_id: 10 }] : []
        );
      }
      if (path.includes("/app_user?email=")) return ok([{ id: 1, email: "a@x.com" }]);
      if (path.includes("/survey_submission?user_id=")) return ok([{ id: 10 }, { id: 11 }]);
      return ok([], 0);
    };
  }

  beforeEach(() => {
    vi.clearAllMocks();
    process.env.SUPABASE_URL = "https://test.supabase.co";
    process.env.SUPABASE_SERVICE_ROLE_KEY = "k";
  });

  it("names the survey whose post to delete by hand, once", async () => {
    mockSupabaseFetch.mockImplementation(router("posted"));
    const result = await deleteDataSubject("a@x.com");
    expect(result.warnings.filter((w) => w.startsWith("#expert-talks"))).toEqual([
      "#expert-talks: delete the post for survey submission #10 by hand",
    ]);
  });

  it("reads it before the answers are deleted", async () => {
    mockSupabaseFetch.mockImplementation(router("posted"));
    await deleteDataSubject("a@x.com");
    const paths = mockSupabaseFetch.mock.calls.map(([p, init]) => ({
      p: String(p),
      del: (init as { method?: string } | undefined)?.method === "DELETE",
    }));
    const lookup = paths.findIndex((c) => c.p.includes("frontend_qid=eq.17004"));
    const answersGone = paths.findIndex(
      (c) => c.del && c.p.startsWith("/rest/v1/survey_submission_answer?")
    );
    expect(lookup).toBeGreaterThanOrEqual(0);
    expect(answersGone).toBeGreaterThan(lookup);
  });

  it("says nothing when no survey asked for a talk", async () => {
    mockSupabaseFetch.mockImplementation(router("none"));
    const result = await deleteDataSubject("a@x.com");
    expect(result.warnings.some((w) => w.includes("#expert-talks"))).toBe(false);
  });

  it("asks for a search by hand when it couldn't check", async () => {
    mockSupabaseFetch.mockImplementation(router("fails"));
    const result = await deleteDataSubject("a@x.com");
    expect(result.warnings).toContain(
      "#expert-talks: couldn't check for a post; search the channel for survey submission #10, #11"
    );
  });
});
