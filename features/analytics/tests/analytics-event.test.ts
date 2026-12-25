import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@shared/http/csrf", () => ({
  verifyCsrfToken: vi.fn().mockResolvedValue(true),
  verifyCsrfTokenFromBody: vi.fn().mockResolvedValue(true),
  verifyCsrfHeaderOrBody: vi.fn().mockResolvedValue(true),
}));

vi.mock("@shared/http/ratelimit", () => ({
  checkRateLimit: vi.fn().mockResolvedValue({ allowed: true, remaining: 59, resetAt: new Date() }),
  getClientIp: vi.fn().mockReturnValue("127.0.0.1"),
}));

const mockSupabaseFetch = vi.fn();
vi.mock("@features/admin/server/supabase", () => ({
  supabaseFetch: (...args: unknown[]) => mockSupabaseFetch(...args),
}));

vi.mock("@shared/observability/logger", () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

const mockRefreshJourneyDetail = vi.fn().mockResolvedValue(undefined);
vi.mock("@features/attribution/server/journey-message", () => ({
  refreshJourneyDetail: (...args: unknown[]) => mockRefreshJourneyDetail(...args),
}));

// The post itself has its own tests (features/attribution/tests/reactivation-post.test.ts).
const mockOnRead = vi.fn().mockResolvedValue(undefined);
vi.mock("@features/attribution/server/reactivation-post", () => ({
  postReactivationOnRead: (...args: unknown[]) => mockOnRead(...args),
}));

// Run the scheduled work inline so the test observes it, which is what
// `scheduleAfterResponse` does anyway when there is no request scope.
vi.mock("@shared/http/after-response", () => ({
  scheduleAfterResponse: (_label: string, run: () => unknown) => {
    void run();
  },
}));

import { POST } from "@/app/api/analytics-event/route";

function makeRequest(body: unknown) {
  return new Request("http://localhost/api/analytics-event", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-csrf-token": "valid-token",
    },
    body: JSON.stringify(body),
  });
}

function mockSubmissionLookup(submissionId: number) {
  mockSupabaseFetch.mockImplementation((url: string) => {
    if (url.includes(`/rest/v1/survey_submission?id=eq.${submissionId}`)) {
      return Promise.resolve({
        ok: true,
        json: () => Promise.resolve([{ id: submissionId }]),
      });
    }
    if (url.includes("/rest/v1/analytics_event")) {
      return Promise.resolve({ ok: true });
    }
    return Promise.resolve({ ok: false, status: 500 });
  });
}

describe("PERSISTED_EVENTS ↔ ALLOWED_EVENTS parity", () => {
  it("client allowlist and route allowlist contain the same event_types", async () => {
    const fs = await import("node:fs");
    const path = await import("node:path");
    const { fileURLToPath } = await import("node:url");
    // Resolve from this test file's location. `fileURLToPath` handles
    // percent-decoding on Windows where the path contains spaces.
    const here = path.dirname(fileURLToPath(import.meta.url));
    const clientPath = path.join(here, "..", "client.ts");
    const routePath = path.join(
      here,
      "..",
      "..",
      "..",
      "app",
      "api",
      "analytics-event",
      "route.ts"
    );

    const extractList = (source: string, header: RegExp, label: string): Set<string> => {
      const match = source.match(header);
      if (!match || !match[1]) throw new Error(`Could not locate ${label}`);
      return new Set(
        match[1]
          .split(/[,\n]/)
          .map((s) => s.trim())
          .filter((s) => s.length > 0 && !s.startsWith("//"))
          .map((s) => s.replace(/^["'`]/, "").replace(/["'`].*$/, ""))
          .filter((s) => /^[a-z][a-z0-9_]+$/.test(s))
      );
    };

    const clientSource = fs.readFileSync(clientPath, "utf8");
    const routeSource = fs.readFileSync(routePath, "utf8");
    const persisted = extractList(
      clientSource,
      /PERSISTED_EVENTS\s*=\s*new\s+Set\(\[([\s\S]*?)\]\)/,
      "PERSISTED_EVENTS"
    );
    const allowed = extractList(
      routeSource,
      /ALLOWED_EVENTS\s*=\s*\[([\s\S]*?)\]\s*as\s+const/,
      "ALLOWED_EVENTS"
    );

    const missingInRoute = [...persisted].filter((e) => !allowed.has(e));
    const missingInClient = [...allowed].filter((e) => !persisted.has(e));
    expect(missingInRoute, "events in PERSISTED_EVENTS but not in ALLOWED_EVENTS").toEqual([]);
    expect(missingInClient, "events in ALLOWED_EVENTS but not in PERSISTED_EVENTS").toEqual([]);
    expect(persisted.size).toBeGreaterThan(0);
  });
});

describe("POST /api/analytics-event — allowlist", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockSubmissionLookup(42);
  });

  it("accepts price_shown with full pricing-cluster metadata", async () => {
    const res = await POST(
      makeRequest({
        event_type: "price_shown",
        submission_id: 42,
        metadata: {
          plan: "full_report",
          price: 9.99,
          currency: "EUR",
          bucket: "A",
          pricing_cluster_id: "B-full_report-A-tier_2-iOS-google-engaged-d0",
          discount_step: 0,
          experiment_group: "B",
          msrp: 69.99,
          initial_price: 9.99,
        },
      })
    );
    expect(res.status).toBe(204);
    expect(mockSupabaseFetch).toHaveBeenCalledWith(
      "/rest/v1/analytics_event",
      expect.objectContaining({
        method: "POST",
        body: expect.stringContaining('"event_type":"price_shown"'),
      })
    );
  });

  it("rejects unknown event types with 400", async () => {
    const res = await POST(
      makeRequest({
        event_type: "made_up_event",
        submission_id: 42,
      })
    );
    expect(res.status).toBe(400);
    expect(mockSupabaseFetch).not.toHaveBeenCalled();
  });

  it("does not allowlist landing_page_view server-side (GA4-only event)", async () => {
    // landing_page_view fires before any submission exists; it has no FK target
    // and so is intentionally not persisted to analytics_event.
    const res = await POST(
      makeRequest({
        event_type: "landing_page_view",
        submission_id: 42,
      })
    );
    expect(res.status).toBe(400);
    expect(mockSupabaseFetch).not.toHaveBeenCalled();
  });
});

// The refused-body warning runs before the CSRF check and the rate limit: it names fields,
// never what the sender wrote, and only a few.
describe("POST /api/analytics-event — the refused-body warning", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("logs the field, not a metadata key the sender wrote, and five issues at most", async () => {
    const { default: logger } = await import("@shared/observability/logger");
    const junk = "x".repeat(5000);
    const metadata = Object.fromEntries(Array.from({ length: 40 }, (_, i) => [`${junk}${i}`, 1]));
    const res = await POST(
      makeRequest({ event_type: "report_viewed", submission_id: 42, metadata })
    );
    expect(res.status).toBe(400);
    expect(logger.warn).toHaveBeenCalledTimes(1);
    const [fields, message] = vi.mocked(logger.warn).mock.calls[0]!;
    expect(message).toBe("analytics-event: refused a body that does not parse");
    const issues = (fields as { issues: string[] }).issues;
    expect(issues.length).toBeGreaterThan(0);
    expect(issues.length).toBeLessThanOrEqual(5);
    expect(issues.every((i) => i.startsWith("metadata:"))).toBe(true);
    expect(JSON.stringify(fields)).not.toContain(junk.slice(0, 200));
  });
});

describe("POST /api/analytics-event — forced-paywall experiment events (Phase E)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockSubmissionLookup(42);
  });

  const cases: Array<{ event_type: string; entity_type: string; metadata: object }> = [
    {
      event_type: "experiment_exposure",
      entity_type: "experiment",
      metadata: {
        experiment: "report-forced-paywall",
        variant: "treatment",
        surface: "report_scroll_paywall",
        forced_paywall_arm: "treatment",
      },
    },
    {
      event_type: "scroll_paywall_shown",
      entity_type: "paywall",
      metadata: { surface: "report_scroll_paywall", forced_paywall_arm: "control" },
    },
    {
      event_type: "experiment_card_flipped",
      entity_type: "experiment",
      metadata: { to: "pricing", forced_paywall_arm: "treatment" },
    },
    // The report's guided tour: report events, beside the chapters' reading stats.
    {
      event_type: "tour_started",
      entity_type: "report",
      metadata: { trigger: "auto", steps: 5 },
    },
    // A first run's stored end carries whose tour it was and each stop it reached.
    {
      event_type: "tour_completed",
      entity_type: "report",
      metadata: {
        trigger: "auto",
        audience: "paid",
        steps: 4,
        duration_ms: 12000,
        stops: [
          { id: "chapter_menu", ms: 4000, back: 0 },
          { id: "show_all", ms: 3000, back: 1 },
          { id: "chapter_toggle", ms: 2000, back: 0 },
          { id: "try_this", ms: 3000, back: 0 },
        ],
      },
    },
    {
      event_type: "tour_skipped",
      entity_type: "report",
      metadata: {
        trigger: "auto",
        audience: "free",
        at: 2,
        id: "show_all",
        steps: 5,
        source: "skip_button",
        stops: [
          { id: "chapter_menu", ms: 5000, back: 0 },
          { id: "show_all", ms: 1200, back: 0 },
        ],
      },
    },
    // The page went with the tour still up (V4GuidedTour's pagehide).
    {
      event_type: "tour_left",
      entity_type: "report",
      metadata: {
        trigger: "auto",
        audience: "free",
        at: 3,
        id: "chapter_toggle",
        steps: 5,
        duration_ms: 9000,
        stops: [
          { id: "chapter_menu", ms: 4000, back: 0 },
          { id: "show_all", ms: 3000, back: 0 },
          { id: "chapter_toggle", ms: 2000, back: 0 },
        ],
      },
    },
    {
      event_type: "tour_replayed",
      entity_type: "report",
      metadata: { source: "drawer" },
    },
    // The EUR 1.99 page's own Back, which opens its exit page as "Not ready to unlock yet"
    // (initial_gate_back) does: the paywall's, beside that press.
    {
      event_type: "initial_gate_browser_back",
      entity_type: "paywall",
      metadata: { to: "exit_page" },
    },
    // Choose your price (picker test): an own amount refused, the "Are you sure?" sheet's prices
    // and how it went, the paywall's; a checkout that did not open, the checkout's.
    {
      event_type: "initial_gate_amount_invalid",
      entity_type: "paywall",
      metadata: { place: "card", reason: "above_max" },
    },
    {
      event_type: "initial_gate_zero_sheet_price",
      entity_type: "paywall",
      metadata: { price_option: "tight399", amount_cents: 399 },
    },
    {
      event_type: "initial_gate_zero_sheet_closed",
      entity_type: "paywall",
      metadata: { via: "backdrop" },
    },
    {
      event_type: "initial_gate_checkout_failed",
      entity_type: "checkout",
      metadata: { place: "zero_sheet", reason: "http_error", status: 503, amount_cents: 699 },
    },
  ];

  it.each(cases)(
    "accepts $event_type and stamps entity_type=$entity_type + forwards metadata",
    async ({ event_type, entity_type, metadata }) => {
      const res = await POST(makeRequest({ event_type, submission_id: 42, metadata }));
      expect(res.status).toBe(204);
      expect(mockSupabaseFetch).toHaveBeenCalledWith(
        "/rest/v1/analytics_event",
        expect.objectContaining({
          method: "POST",
          body: expect.stringContaining(`"event_type":"${event_type}"`),
        })
      );
      const insertCall = mockSupabaseFetch.mock.calls.find(
        (c) => c[0] === "/rest/v1/analytics_event"
      );
      expect(insertCall).toBeDefined();
      const sentBody = JSON.parse((insertCall![1] as { body: string }).body);
      expect(sentBody.entity_type).toBe(entity_type);
      expect(sentBody.survey_submission_id).toBe(42);
      // The arm stamp the client merges must survive the route untouched.
      expect(sentBody.metadata.forced_paywall_arm).toBe(
        (metadata as { forced_paywall_arm: string }).forced_paywall_arm
      );
      // So must nested metadata: a tour run's stops are stored whole.
      expect(sentBody.metadata).toEqual(metadata);
    }
  );
});

describe("POST /api/analytics-event — the wizard's report map (30.09)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockSubmissionLookup(42);
  });

  it("persists wizard_map_step against the survey, beside wizard_slide_advanced", async () => {
    const res = await POST(
      makeRequest({
        event_type: "wizard_map_step",
        submission_id: 42,
        metadata: { from_step: 0, to_step: 1, control: "continue" },
      })
    );
    expect(res.status).toBe(204);
    const insert = mockSupabaseFetch.mock.calls.find(([url]) => url === "/rest/v1/analytics_event");
    const body = JSON.parse(String(insert?.[1]?.body));
    expect(body).toMatchObject({
      event_type: "wizard_map_step",
      entity_type: "survey",
      metadata: { from_step: 0, to_step: 1, control: "continue" },
    });
  });
});

describe("POST /api/analytics-event — reading per chapter and Skip Intro (14.10)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockSubmissionLookup(42);
  });

  const inserted = () => {
    const insert = mockSupabaseFetch.mock.calls.find(([url]) => url === "/rest/v1/analytics_event");
    return JSON.parse(String(insert?.[1]?.body));
  };

  it("persists one report_chapter_stats row with every chapter's changes inside", async () => {
    const chapters = {
      typical_beliefs: { ms: 42000, open: 1, try_this: 1, pw_seen: 1, pw_click: 1 },
      core_archetype: { ms: 9000, show_all: 1 },
    };
    const res = await POST(
      makeRequest({
        event_type: "report_chapter_stats",
        submission_id: 42,
        metadata: { archetype: "Spark Seeker", chapters },
      })
    );
    expect(res.status).toBe(204);
    expect(inserted()).toMatchObject({
      event_type: "report_chapter_stats",
      entity_type: "report",
      metadata: { archetype: "Spark Seeker", chapters },
    });
  });

  it("persists wizard_skipped against the survey, which no Slack refresh follows", async () => {
    const res = await POST(
      makeRequest({
        event_type: "wizard_skipped",
        submission_id: 42,
        metadata: { from_slide: 1, map_step: 2 },
      })
    );
    expect(res.status).toBe(204);
    expect(inserted()).toMatchObject({
      event_type: "wizard_skipped",
      entity_type: "survey",
      metadata: { from_slide: 1, map_step: 2 },
    });
    expect(mockRefreshJourneyDetail).not.toHaveBeenCalled();
  });
});

describe("POST /api/analytics-event — the paygate's exit pages (28.10)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockSubmissionLookup(42);
  });

  const inserted = () => {
    const insert = mockSupabaseFetch.mock.calls.find(([url]) => url === "/rest/v1/analytics_event");
    return JSON.parse(String(insert?.[1]?.body));
  };

  it("stores a reason against the reader's survey, as the paywall's", async () => {
    const res = await POST(
      makeRequest({
        event_type: "paygate_exit_reason",
        submission_id: 42,
        metadata: { stage: "pre", reason: "see_first", position: 2, changed: false, order: "a,b" },
      })
    );
    expect(res.status).toBe(204);
    expect(inserted()).toMatchObject({
      event_type: "paygate_exit_reason",
      entity_type: "paywall",
      metadata: { stage: "pre", reason: "see_first", position: 2 },
    });
  });

  it("keeps a reader's sentence to the page's 500 characters, whatever a client sends", async () => {
    const res = await POST(
      makeRequest({
        event_type: "paygate_exit_note",
        submission_id: 42,
        metadata: { stage: "full", length: 600, answer_text: "x".repeat(600) },
      })
    );
    expect(res.status).toBe(204);
    expect(inserted().metadata.answer_text).toHaveLength(500);
    expect(inserted().metadata.length).toBe(600);
  });

  // AP-Analytics counts these fields and shows a reason code as its label: only what the pages
  // send is stored, so a made-up code never shows up on the admin page as a reason.
  it.each([
    ["a made-up reason", "paygate_exit_reason", { stage: "pre", reason: "<b>hi</b>", position: 1 }],
    [
      "the full page's reason on the gate's",
      "paygate_exit_reason",
      { stage: "pre", reason: "low_value" },
    ],
    ["a made-up stage", "paygate_exit_viewed", { stage: "landing" }],
    ["no stage", "paygate_exit_viewed", {}],
    ["a made-up way out", "paygate_exit_leave", { stage: "pre", via: "teleport" }],
    ["a made-up place", "paygate_exit_cta_click", { stage: "full", place: "banner" }],
  ])("refuses %s", async (_name, event_type, metadata) => {
    const res = await POST(makeRequest({ event_type, submission_id: 42, metadata }));
    expect(res.status).toBe(400);
    expect(mockSupabaseFetch.mock.calls.some(([url]) => url === "/rest/v1/analytics_event")).toBe(
      false
    );
  });

  it.each([
    ["the full page's reason", "paygate_exit_reason", { stage: "full", reason: "low_value" }],
    ["the browser's Back", "paygate_exit_leave", { stage: "pre", via: "browser_back" }],
    ["each way out", "paygate_exit_leave", { stage: "full", via: "chapters" }],
    ["a press on the bar", "paygate_exit_cta_click", { stage: "full", place: "sticky" }],
    ["a view", "paygate_exit_viewed", { stage: "pre" }],
  ])("stores %s", async (_name, event_type, metadata) => {
    const res = await POST(makeRequest({ event_type, submission_id: 42, metadata }));
    expect(res.status).toBe(204);
    expect(inserted()).toMatchObject({ event_type, metadata });
  });
});

/**
 * A return through one of our emails' links, for the Slack journey's "Came back by email".
 * The campaign is printed there by name, so only what our links carry is stored.
 */
describe("POST /api/analytics-event — email returns", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockSubmissionLookup(42);
  });

  const inserted = () => {
    const insert = mockSupabaseFetch.mock.calls.find(([url]) => url === "/rest/v1/analytics_event");
    return insert ? JSON.parse(String(insert[1]?.body)) : null;
  };

  it.each([
    ["the 72h email's", { campaign: "72h_no_unlock" }],
    ["E07's", { campaign: "initial_gift", landing_variant: "white_card" }],
    ["an untagged link's", { campaign: null }],
  ])("stores %s against the report", async (_label, metadata) => {
    const res = await POST(
      makeRequest({ event_type: "email_return", submission_id: 42, metadata })
    );
    expect(res.status).toBe(204);
    expect(inserted()).toMatchObject({
      event_type: "email_return",
      entity_type: "report",
      metadata,
    });
  });

  it.each([
    ["markup", "<b>x</b>"],
    ["a sentence", "come back now"],
    ["a number", 42],
    ["something long", "x".repeat(65)],
  ])("refuses a campaign that is %s", async (_label, campaign) => {
    const res = await POST(
      makeRequest({ event_type: "email_return", submission_id: 42, metadata: { campaign } })
    );
    expect(res.status).toBe(400);
    expect(inserted()).toBeNull();
  });

  it("refreshes the Slack message in a slot of its own, which the open's burst cannot take", async () => {
    const { checkRateLimit } = await import("@shared/http/ratelimit");
    await POST(
      makeRequest({ event_type: "email_return", submission_id: 42, metadata: { campaign: null } })
    );
    expect(checkRateLimit).toHaveBeenCalledWith(
      "42:email_return",
      expect.objectContaining({ bucket: "journey-dwell-refresh", limit: 1 })
    );
    expect(mockRefreshJourneyDetail).toHaveBeenCalledWith(42);
  });
});

describe("POST /api/analytics-event — listening to a chapter", () => {
  it.each([
    "report_listen_started",
    "report_listen_paused",
    "report_listen_rewound",
    "report_listen_finished",
    "report_listen_failed",
    "report_listen_left",
  ])("keeps %s against the report, with the seconds heard", async (event_type) => {
    vi.clearAllMocks();
    mockSubmissionLookup(4242);
    const metadata = { section_id: "a_chapter", archetype: "Spark Seeker", seconds_heard: 42 };
    const event = { event_type, submission_id: 4242, metadata, duration_ms: 42_000 };
    expect((await POST(makeRequest(event))).status).toBe(204);
    const insert = mockSupabaseFetch.mock.calls.find(([url]) => url === "/rest/v1/analytics_event");
    expect(JSON.parse(String(insert?.[1]?.body))).toMatchObject({
      event_type,
      entity_type: "report",
      survey_submission_id: 4242,
      metadata,
      duration_ms: 42_000,
    });
  });
});

describe("POST /api/analytics-event — the active minute (report_active_1min)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockSubmissionLookup(4242);
  });

  const inserted = () => {
    const insert = mockSupabaseFetch.mock.calls.find(([url]) => url === "/rest/v1/analytics_event");
    return insert ? JSON.parse(String(insert[1]?.body)) : null;
  };

  it("persists report_active_1min against the report", async () => {
    const metadata = { active_seconds: 60, report_type: "full_report", via: "initial_gift" };
    const res = await POST(
      makeRequest({ event_type: "report_active_1min", submission_id: 4242, metadata })
    );
    expect(res.status).toBe(204);
    expect(inserted()).toMatchObject({
      event_type: "report_active_1min",
      entity_type: "report",
      survey_submission_id: 4242,
      metadata,
    });
  });

  it("asks for the reactivation post after a stored active minute, with the page's email", async () => {
    await POST(
      makeRequest({
        event_type: "report_active_1min",
        submission_id: 4242,
        metadata: { active_seconds: 60, report_type: "full_report", via: "initial_gift" },
      })
    );
    expect(mockOnRead).toHaveBeenCalledTimes(1);
    expect(mockOnRead).toHaveBeenCalledWith(
      expect.objectContaining({ submissionId: 4242, via: "initial_gift" })
    );
    expect((mockOnRead.mock.calls[0]![0] as { at: unknown }).at).toBeInstanceOf(Date);
  });

  it("asks with no email when the page came through none", async () => {
    await POST(
      makeRequest({
        event_type: "report_active_1min",
        submission_id: 4242,
        metadata: { active_seconds: 60, report_type: "locked", via: null },
      })
    );
    expect(mockOnRead).toHaveBeenCalledWith(expect.objectContaining({ via: null }));
  });

  // The #report-reactivations post links the recording of the visit a reader came back on.
  it("keeps the visit's session id and hands it to the post", async () => {
    await POST(
      makeRequest({
        event_type: "report_active_1min",
        submission_id: 4242,
        metadata: {
          active_seconds: 60,
          report_type: "locked",
          via: null,
          session: "019b0c2e-7a1f",
        },
      })
    );
    expect(inserted().metadata.session).toBe("019b0c2e-7a1f");
    expect(mockOnRead).toHaveBeenCalledWith(expect.objectContaining({ session: "019b0c2e-7a1f" }));
  });

  // The id lands in a link's path on the post. A bad one costs the button, never the minute;
  // one a report token's redaction rewrites is bad too, so the row and the post agree.
  it.each([
    ["a path", "../x"],
    ["too long", "x".repeat(101)],
    ["a number", 42],
    ["a report token", "rpt_abcdefgh12345678"],
  ])("drops a session id that is %s, and keeps the minute", async (_label, session) => {
    const res = await POST(
      makeRequest({
        event_type: "report_active_1min",
        submission_id: 4242,
        metadata: { active_seconds: 60, report_type: "locked", via: null, session },
      })
    );
    expect(res.status).toBe(204);
    expect(inserted().metadata).toMatchObject({ active_seconds: 60, report_type: "locked" });
    expect(inserted().metadata).not.toHaveProperty("session");
    expect(mockOnRead).toHaveBeenCalledWith(expect.objectContaining({ session: null }));
  });

  it.each([
    ["markup", "<b>x</b>"],
    ["a sentence", "come back now"],
    ["a number", 42],
  ])("refuses an active minute whose via is %s", async (_label, via) => {
    const res = await POST(
      makeRequest({
        event_type: "report_active_1min",
        submission_id: 4242,
        metadata: { active_seconds: 60, report_type: "full_report", via },
      })
    );
    expect(res.status).toBe(400);
    expect(inserted()).toBeNull();
    expect(mockOnRead).not.toHaveBeenCalled();
  });

  it("asks for nothing when the event was never stored", async () => {
    mockSupabaseFetch.mockImplementation((url: string) => {
      if (url.includes("/rest/v1/survey_submission?id=eq.4242")) {
        return Promise.resolve({ ok: true, json: () => Promise.resolve([{ id: 4242 }]) });
      }
      return Promise.resolve({ ok: false, status: 500 });
    });
    await POST(
      makeRequest({
        event_type: "report_active_1min",
        submission_id: 4242,
        metadata: { active_seconds: 60, report_type: "full_report", via: null },
      })
    );
    expect(mockOnRead).not.toHaveBeenCalled();
  });

  it("asks for nothing for any other event, the 1-minute mark included", async () => {
    await POST(
      makeRequest({
        event_type: "report_engagement_1min",
        submission_id: 4242,
        metadata: { engagement_seconds: 60, report_type: "full_report", scroll_depth_pct: 9 },
      })
    );
    expect(mockOnRead).not.toHaveBeenCalled();
  });
});

/**
 * The wiring between a dwell milestone and the Slack "Report time" line.
 *
 * Deleting this block from the route used to break no test at all, so the one
 * thing that makes the headline feature ever fill in was unproven — every other
 * test mocks the value further downstream.
 */
describe("journey dwell refresh", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockSubmissionLookup(2013);
  });

  it.each(["report_engagement_1min", "report_engagement_5min", "report_engagement_10min"])(
    "refreshes the Slack message on %s",
    async (event_type) => {
      const res = await POST(makeRequest({ event_type, submission_id: 2013 }));
      expect(res.status).toBe(204);
      expect(mockRefreshJourneyDetail).toHaveBeenCalledWith(2013);
    }
  );

  /**
   * Any report-page event moves the line, not just the three milestones.
   *
   * This is the half of the "always 1+ min" bug that the measurement alone does
   * not fix: gated on milestones only, a reader who crossed one minute and then
   * read for eight more was frozen at their first minute, because nothing they
   * did afterwards was allowed to re-render the message.
   */
  it.each(["report_viewed", "paywall_initiated", "scroll_depth_50", "rage_click"])(
    "refreshes on %s, so the last thing they do is what lands in Slack",
    async (event_type) => {
      await POST(makeRequest({ event_type, submission_id: 2013 }));
      expect(mockRefreshJourneyDetail).toHaveBeenCalledWith(2013);
    }
  );

  // The wizard fires these before the report exists, so they can only ever
  // produce the same em dash — not worth a Supabase read and a Slack call.
  it.each(["wizard_slide_advanced", "wizard_map_step", "survey_confirmation_cta_clicked"])(
    "does not refresh on %s",
    async (event_type) => {
      await POST(makeRequest({ event_type, submission_id: 2013 }));
      expect(mockRefreshJourneyDetail).not.toHaveBeenCalled();
    }
  );

  it("does not refresh when the event was never stored", async () => {
    // insert non-2xx — refreshing would render a dwell the DB does not carry
    mockSupabaseFetch.mockImplementation((url: string) => {
      if (url.includes("/rest/v1/survey_submission?id=eq.2013")) {
        return Promise.resolve({ ok: true, json: () => Promise.resolve([{ id: 2013 }]) });
      }
      return Promise.resolve({ ok: false, status: 400, clone: () => ({ text: async () => "" }) });
    });
    const res = await POST(
      makeRequest({ event_type: "report_engagement_5min", submission_id: 2013 })
    );
    expect(res.status).toBe(204);
    expect(mockRefreshJourneyDetail).not.toHaveBeenCalled();
  });

  it.each([
    ["the lookup throws (a timeout, an open breaker)", "survey_submission"],
    ["the insert throws", "analytics_event"],
  ])("answers 204, not a 500, when %s, and says so in the logs", async (_case, table) => {
    const { default: logger } = await import("@shared/observability/logger");
    mockSupabaseFetch.mockImplementation((url: string) => {
      if (url.includes(`/rest/v1/${table}`)) return Promise.reject(new Error("timeout"));
      if (url.includes("/rest/v1/survey_submission?id=eq.2013")) {
        return Promise.resolve({ ok: true, json: () => Promise.resolve([{ id: 2013 }]) });
      }
      return Promise.resolve({ ok: true });
    });
    const res = await POST(
      makeRequest({ event_type: "report_engagement_5min", submission_id: 2013 })
    );
    expect(res.status).toBe(204);
    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ event_type: "report_engagement_5min" }),
      "analytics-event: the database could not be reached"
    );
    expect(mockRefreshJourneyDetail).not.toHaveBeenCalled();
  });

  /**
   * The milestones fire once per PAGE LOAD, not once per submission — the
   * client's dedupe set is rebuilt on every mount, and production already has a
   * submission carrying 27 of these rows. The cooldown is what makes the
   * documented "three extra edits per submission" ceiling real, and it also
   * stops an anonymous caller driving `chat.update` past its Tier 3 budget.
   */
  it("skips the refresh when the same milestone is still within its cooldown", async () => {
    const { checkRateLimit } = await import("@shared/http/ratelimit");
    vi.mocked(checkRateLimit).mockImplementation(async (_key, opts) => ({
      allowed: opts?.bucket !== "journey-dwell-refresh",
      remaining: 0,
      resetAt: new Date(),
    }));
    const res = await POST(
      makeRequest({ event_type: "report_engagement_10min", submission_id: 2013 })
    );
    // still stored — only the Slack edit is suppressed
    expect(res.status).toBe(204);
    expect(mockSupabaseFetch).toHaveBeenCalledWith(
      "/rest/v1/analytics_event",
      expect.objectContaining({ method: "POST" })
    );
    expect(mockRefreshJourneyDetail).not.toHaveBeenCalled();
  });

  it("keys the cooldown by submission and milestone, never by IP", async () => {
    const { checkRateLimit } = await import("@shared/http/ratelimit");
    await POST(makeRequest({ event_type: "report_engagement_5min", submission_id: 2013 }));
    expect(checkRateLimit).toHaveBeenCalledWith(
      "2013:report_engagement_5min",
      expect.objectContaining({ bucket: "journey-dwell-refresh", limit: 1 })
    );
  });

  /**
   * Marcus's rail (9 Dec 2026): the Report Tutorial is a step of its own. The tour's start
   * keeps an hourly slot, as the reading milestones do: it lands with the wizard's last
   * events, and the shared slot would swallow it.
   */
  it("gives the tour's start a slot of its own", async () => {
    const { checkRateLimit } = await import("@shared/http/ratelimit");
    // An open slot, whatever an earlier test left the limiter answering.
    vi.mocked(checkRateLimit).mockResolvedValue({
      allowed: true,
      remaining: 59,
      resetAt: new Date(),
    });
    const res = await POST(makeRequest({ event_type: "tour_started", submission_id: 2013 }));
    expect(res.status).toBe(204);
    expect(checkRateLimit).toHaveBeenCalledWith(
      "2013:tour_started",
      expect.objectContaining({ bucket: "journey-dwell-refresh", limit: 1 })
    );
    expect(mockRefreshJourneyDetail).toHaveBeenCalledWith(2013);
  });

  // The price page follows within a second and redraws everything itself. A detail redraw
  // started here, slower and built from older rows, could land over it.
  it.each(["tour_completed", "tour_skipped"])(
    "leaves %s to the price page's own redraw",
    async (event_type) => {
      const { checkRateLimit } = await import("@shared/http/ratelimit");
      const res = await POST(makeRequest({ event_type, submission_id: 2013 }));
      expect(res.status).toBe(204);
      expect(mockRefreshJourneyDetail).not.toHaveBeenCalled();
      const buckets = vi.mocked(checkRateLimit).mock.calls.map(([, opts]) => opts?.bucket);
      expect(buckets).not.toContain("journey-dwell-refresh");
      expect(buckets).not.toContain("journey-activity-refresh");
    }
  );

  // A reader who leaves mid-tour meets no price page: the shared slot still redraws.
  it("still refreshes when the reader leaves the tour, in the shared slot", async () => {
    const { checkRateLimit } = await import("@shared/http/ratelimit");
    vi.mocked(checkRateLimit).mockResolvedValue({
      allowed: true,
      remaining: 59,
      resetAt: new Date(),
    });
    const res = await POST(makeRequest({ event_type: "tour_left", submission_id: 2013 }));
    expect(res.status).toBe(204);
    expect(checkRateLimit).toHaveBeenCalledWith(
      "2013",
      expect.objectContaining({ bucket: "journey-activity-refresh" })
    );
    expect(mockRefreshJourneyDetail).toHaveBeenCalledWith(2013);
  });

  /**
   * Ordinary activity shares ONE slot every five minutes, so a chatty page
   * (scroll depth alone fires four times) cannot rewrite the message on every
   * row. A milestone keeps its own hourly slot: a quiet reader produces no
   * scrolls and no clicks, so their heartbeats are the only evidence that time
   * is passing, and a shared bucket would let chatter swallow them.
   */
  it("gives ordinary activity its own five-minute slot, keyed by submission alone", async () => {
    const { checkRateLimit } = await import("@shared/http/ratelimit");
    await POST(makeRequest({ event_type: "scroll_depth_75", submission_id: 2013 }));
    expect(checkRateLimit).toHaveBeenCalledWith(
      "2013",
      expect.objectContaining({
        bucket: "journey-activity-refresh",
        limit: 1,
        windowMs: 300_000,
      })
    );
  });

  it("skips the refresh when ordinary activity is still within its cooldown", async () => {
    const { checkRateLimit } = await import("@shared/http/ratelimit");
    vi.mocked(checkRateLimit).mockImplementation(async (_key, opts) => ({
      allowed: opts?.bucket !== "journey-activity-refresh",
      remaining: 0,
      resetAt: new Date(),
    }));
    const res = await POST(makeRequest({ event_type: "scroll_depth_75", submission_id: 2013 }));
    // still stored — only the Slack edit is suppressed
    expect(res.status).toBe(204);
    expect(mockRefreshJourneyDetail).not.toHaveBeenCalled();
  });
});
