import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mockFetchWithTimeout = vi.fn();
const mockSuppressionState = vi.fn();
const mockResendSend = vi.fn();
const mockIsProdCronHost = vi.fn();
const mockNotifySlack = vi.fn();

vi.mock("@shared/http/fetch-with-timeout", () => ({
  fetchWithTimeout: (...args: unknown[]) => mockFetchWithTimeout(...args),
}));
vi.mock("@shared/http/circuit-breaker", () => ({
  getBreaker: () => ({ fire: (fn: () => Promise<unknown>) => fn() }),
}));
vi.mock("@shared/emails/suppression", () => ({
  suppressionState: (...args: unknown[]) => mockSuppressionState(...args),
}));
vi.mock("@shared/emails/unsubscribe-token", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@shared/emails/unsubscribe-token")>()),
  buildUnsubscribeUrl: () => "https://test.loveiq.org/api/unsubscribe?token=x",
}));
vi.mock("@shared/observability/logger", () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));
vi.mock("@shared/emails/mailer", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@shared/emails/mailer")>()),
  getMailer: () => ({ emails: { send: mockResendSend } }),
}));
vi.mock("@shared/observability/slack", () => ({
  notifySlack: (...args: unknown[]) => mockNotifySlack(...args),
}));
vi.mock("@shared/http/is-prod-cron-host", () => ({
  isProdCronHost: (...args: unknown[]) => mockIsProdCronHost(...args),
}));
const mockRefreshJourneyDetail = vi.fn();
// I3's switch (features/email-journeys): off unless a test turns it on.
const mockSwitchOn = vi.fn(async (_key: string) => false);
vi.mock("@features/email-journeys/logic/catalog", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@features/email-journeys/logic/catalog")>()),
  isEmailSwitchOn: (key: string) => mockSwitchOn(key),
}));
vi.mock("@features/attribution/server/journey-message", () => ({
  refreshJourneyDetail: (...args: unknown[]) => mockRefreshJourneyDetail(...args),
}));

import { GET } from "@/app/api/cron/initial-unlock-gift/route";
import { __resetSystemFlagsCacheForTests } from "@shared/flags/system-flags";

const ORIGINAL_ENV = { ...process.env };
const TOKEN = "rpt_AbCdEfGhIjKlMnOpQrSt";

const GIFT_ID = 101;

function makeRequest(token?: string): Request {
  return new Request("https://example.test/api/cron/initial-unlock-gift", {
    headers: token ? { authorization: `Bearer ${token}` } : {},
  });
}

function json(body: unknown, status = 200) {
  return { ok: status < 400, status, json: async () => body };
}

function candidate(
  id: number,
  appUser: Record<string, unknown> = {},
  surveyAt: string | null = new Date(Date.now() - 1.2 * 24 * 3_600_000).toISOString()
) {
  return {
    id,
    survey_submission_id: id + 1000,
    initial_gate_seen_at: new Date(Date.now() - 1.2 * 24 * 3_600_000).toISOString(),
    survey_submission: {
      user_id: 7,
      created_date_time: surveyAt,
      app_user: { email: `reader${id}@example.com`, first_name: "Alex", ...appUser },
    },
  };
}

interface Calls {
  armWrites: Array<{ url: string; body: Record<string, unknown> }>;
  claims: string[];
  grants: Array<Record<string, unknown>>;
  candidateUrl: string | null;
  paymentUrls: string[];
}

/**
 * The route's reads and writes, by URL. `armTaken` / `sendTaken` answer the conditional
 * PATCH with no row, as when another run got there first.
 */
function routeFetches({
  candidates,
  payments = [],
  armTaken = false,
  sendTaken = false,
  grantFails = false,
  armElsewhere = false,
  armElsewhereDown = false,
  paidAfterGrant = false,
  toldTheyChoose = false,
}: {
  candidates: unknown[];
  payments?: unknown[];
  armTaken?: boolean;
  sendTaken?: boolean;
  grantFails?: boolean;
  /** The person already has an arm on another report (a retake). */
  armElsewhere?: boolean;
  armElsewhereDown?: boolean;
  /** A EUR 1.99 lands between the cron's first read and its grant. */
  paidAfterGrant?: boolean;
  /** "You choose the price" (I3) already went to this reader. */
  toldTheyChoose?: boolean;
}): Calls {
  const calls: Calls = {
    armWrites: [],
    claims: [],
    grants: [],
    candidateUrl: null,
    paymentUrls: [],
  };
  mockFetchWithTimeout.mockImplementation(
    async (url: string, init?: { method?: string; body?: string }) => {
      const method = init?.method ?? "GET";
      if (method === "GET" && url.includes("/rest/v1/personal_report?initial_gate_seen_at=")) {
        calls.candidateUrl = url;
        return json(candidates);
      }
      if (method === "GET" && url.includes("metadata->>gifted=eq.e07")) return json([]);
      if (method === "GET" && url.includes("/rest/v1/payment?personal_report_id=eq.")) {
        calls.paymentUrls.push(url);
        if (paidAfterGrant && calls.grants.length > 0) return json([{ metadata: {} }]);
        return json(payments);
      }
      if (method === "GET" && url.includes("/rest/v1/personal_report?id=neq.")) {
        if (armElsewhereDown) return json({ message: "boom" }, 500);
        return json(armElsewhere ? [{ id: 5, survey_submission: { user_id: 7 } }] : []);
      }
      if (
        method === "GET" &&
        url.includes("/rest/v1/email_journey_send?email_key=eq.choose_your_price")
      ) {
        // A real Response: this read goes through the admin client, which reads its headers.
        return new Response(JSON.stringify(toldTheyChoose ? [{ id: 1 }] : []), { status: 200 });
      }
      if (method === "GET" && url.includes("/rest/v1/report_access_token")) {
        return json([{ token: TOKEN }]);
      }
      // The questions' times, for the redesigned I3's minutes: 62 questions of 13.5 s, 14 min.
      if (method === "GET" && url.includes("/rest/v1/survey_behavior_event")) {
        return json(Array.from({ length: 62 }, () => ({ time_spent_ms: 13_548 })));
      }
      if (method === "PATCH" && url.includes("/rest/v1/personal_report?id=eq.")) {
        const body = JSON.parse(init?.body ?? "{}") as Record<string, unknown>;
        if ("initial_gift_arm" in body) {
          calls.armWrites.push({ url, body });
          return json(armTaken && body.initial_gift_arm !== null ? [] : [{ id: 1 }]);
        }
        if ("initial_gift_sent_at" in body) {
          calls.claims.push(url);
          return json(sendTaken ? [] : [{ id: 1 }]);
        }
      }
      if (method === "POST" && url.endsWith("/rest/v1/payment")) {
        if (grantFails) return json({ message: "boom" }, 500);
        calls.grants.push(JSON.parse(init?.body ?? "{}") as Record<string, unknown>);
        return json([{ id: 555 }], 201);
      }
      // system flags, cron_run and the rest: nothing to say.
      return json([]);
    }
  );
  return calls;
}

describe("GET /api/cron/initial-unlock-gift (E07, the day-1 gift)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    __resetSystemFlagsCacheForTests({ initial_unlock_gift_email: true });
    process.env = {
      ...ORIGINAL_ENV,
      CRON_SECRET: "test-cron-secret",
      SES_ACCESS_KEY_ID: "test",
      SES_SECRET_ACCESS_KEY: "test",
      SUPABASE_URL: "https://test.supabase.co",
      SUPABASE_SERVICE_ROLE_KEY: "service-key",
      NEXT_PUBLIC_SITE_URL: "https://test.loveiq.org",
      UNSUBSCRIBE_SECRET: "unsub-secret",
    };
    mockIsProdCronHost.mockReturnValue(true);
    mockSuppressionState.mockResolvedValue("clear");
    mockResendSend.mockResolvedValue({ data: { id: "msg_1" }, error: null });
  });

  afterEach(() => {
    process.env = { ...ORIGINAL_ENV };
  });

  it("refuses a wrong secret, and runs nowhere without one", async () => {
    expect((await GET(makeRequest("wrong"))).status).toBe(401);
    delete process.env.CRON_SECRET;
    expect((await GET(makeRequest("anything"))).status).toBe(503);
  });

  it("does nothing off the production cron host", async () => {
    mockIsProdCronHost.mockReturnValue(false);
    const res = await GET(makeRequest("test-cron-secret"));
    expect(await res.json()).toEqual({ skipped: true, reason: "non-prod-cron-host" });
    expect(mockFetchWithTimeout).not.toHaveBeenCalled();
  });

  it("does nothing while its flag is off", async () => {
    __resetSystemFlagsCacheForTests({ initial_unlock_gift_email: false });
    const calls = routeFetches({ candidates: [candidate(GIFT_ID)] });
    const res = await GET(makeRequest("test-cron-secret"));
    expect(await res.json()).toEqual({ skipped: true, reason: "flag_off" });
    expect(calls.candidateUrl).toBeNull();
    expect(mockResendSend).not.toHaveBeenCalled();
    // The run is still recorded: the stall watch must see a cron that is alive and off.
    const runs = mockFetchWithTimeout.mock.calls.filter(([url]) =>
      String(url).includes("/rest/v1/cron_run")
    );
    expect(runs).toHaveLength(1);
    expect(JSON.parse(String((runs[0]![1] as { body: string }).body))).toMatchObject({
      cron_name: "initial-unlock-gift",
      status: "success",
      error_message: "skipped: the flag is off",
    });
  });

  it("gives and mails nothing while You choose the price is on: that email replaces the gift", async () => {
    mockSwitchOn.mockImplementation(async (key: string) => key === "i3Price");
    try {
      // It sends only while the readers choose their price: the price page and Choose your price.
      __resetSystemFlagsCacheForTests({
        initial_unlock_gift_email: true,
        report_initial_unlock_gate: true,
        report_gate_choose_price: true,
      });
      const calls = routeFetches({ candidates: [candidate(GIFT_ID)] });
      const res = await GET(makeRequest("test-cron-secret"));
      expect(await res.json()).toEqual({ skipped: true, reason: "choose_price_email_on" });
      expect(calls.candidateUrl).toBeNull();
      expect(calls.grants).toEqual([]);
      expect(mockResendSend).not.toHaveBeenCalled();
      // Recorded as alive, as when its flag is off.
      const runs = mockFetchWithTimeout.mock.calls.filter(([url]) =>
        String(url).includes("/rest/v1/cron_run")
      );
      expect(runs).toHaveLength(1);
      expect(JSON.parse(String((runs[0]![1] as { body: string }).body))).toMatchObject({
        cron_name: "initial-unlock-gift",
        status: "success",
        error_message: "skipped: You choose the price replaces the gift",
      });
    } finally {
      mockSwitchOn.mockImplementation(async () => false);
    }
  });

  it("still gifts with You choose the price switched on while readers don't choose their price: day 1 keeps its email", async () => {
    mockSwitchOn.mockImplementation(async (key: string) => key === "i3Price");
    try {
      const calls = routeFetches({ candidates: [candidate(GIFT_ID)] });
      const body = await (await GET(makeRequest("test-cron-secret"))).json();
      expect(body.summary.gifted).toBe(1);
      expect(calls.grants).toHaveLength(1);
      expect(mockResendSend).toHaveBeenCalledTimes(1);
    } finally {
      mockSwitchOn.mockImplementation(async () => false);
    }
  });

  it("never gifts a reader You choose the price already reached (its switch turned off since)", async () => {
    const calls = routeFetches({ candidates: [candidate(GIFT_ID)], toldTheyChoose: true });
    const body = await (await GET(makeRequest("test-cron-secret"))).json();
    expect(body.summary.skippedChosePrice).toBe(1);
    expect(calls.armWrites).toHaveLength(0);
    expect(calls.grants).toHaveLength(0);
    expect(mockResendSend).not.toHaveBeenCalled();
  });

  it("gives and mails nothing without the unsubscribe secret: E07's footer link must work", async () => {
    const calls = routeFetches({ candidates: [candidate(GIFT_ID)] });
    delete process.env.UNSUBSCRIBE_SECRET;
    const res = await GET(makeRequest("test-cron-secret"));
    expect(res.status).toBe(503);
    expect(calls.candidateUrl).toBeNull();
    expect(calls.grants).toEqual([]);
    expect(mockResendSend).not.toHaveBeenCalled();
  });

  it("looks only at reports first gated one to two days ago, with no arm yet", async () => {
    // Day 1, not the board's day 4 (Marcus, LoveIQ Sync 27 Oct 2026): the bounds themselves,
    // since a check that only finds the two filters passes on any day.
    vi.useFakeTimers({ now: new Date("2026-10-28T16:47:00.000Z"), toFake: ["Date"] });
    try {
      __resetSystemFlagsCacheForTests({ initial_unlock_gift_email: true });
      const calls = routeFetches({ candidates: [] });
      await GET(makeRequest("test-cron-secret"));
      const url = calls.candidateUrl ?? "";
      const at = (iso: string) => encodeURIComponent(iso);
      expect(url).toContain(`initial_gate_seen_at=lte.${at("2026-10-27T16:47:00.000Z")}&`);
      expect(url).toContain(`initial_gate_seen_at=gt.${at("2026-10-26T16:47:00.000Z")}&`);
      expect(url).toContain("initial_gift_arm=is.null");
      // The survey's own time, for the email's first line.
      expect(url).toContain("fk_personal_report_submission(user_id,created_date_time,");
    } finally {
      vi.useRealTimers();
    }
  });

  it("sends the redesigned I3 when its switch is on: the minutes spent, the map, the same tags", async () => {
    mockSwitchOn.mockImplementation(async (key: string) => key === "i3");
    try {
      const withSession = candidate(GIFT_ID);
      (withSession.survey_submission as Record<string, unknown>).session_id =
        "0f0e0d0c-0b0a-4908-8706-050403020100";
      routeFetches({ candidates: [withSession] });
      const body = await (await GET(makeRequest("test-cron-secret"))).json();
      expect(body.summary).toEqual(expect.objectContaining({ gifted: 1, failed: 0 }));
      const sent = mockResendSend.mock.calls[0]![0];
      expect(sent.subject).toBe("Alex, we unlocked your Core Archetype for you, for free");
      expect(sent.html).toContain(
        "Yesterday you invested 14 minutes and answered some very personal questions."
      );
      expect(sent.html).toContain("Why unlock your");
      expect(sent.html).toContain("Or paste this link into your browser");
      expect(sent.text).toContain("for free (worth €1.99), including your Core Archetype");
      expect(sent.text).toContain(`utm_campaign=initial_gift`);
      expect(sent.tags).toEqual([
        { name: "template", value: "initial_gift" },
        { name: "stage", value: "initial_gift" },
        { name: "sub", value: String(GIFT_ID + 1000) },
      ]);
    } finally {
      mockSwitchOn.mockImplementation(async () => false);
    }
  });

  it("says the redesigned I3 is worth no €1.99 while Choose your price is on", async () => {
    mockSwitchOn.mockImplementation(async (key: string) => key === "i3");
    __resetSystemFlagsCacheForTests({
      initial_unlock_gift_email: true,
      report_gate_choose_price: true,
    });
    try {
      routeFetches({ candidates: [candidate(GIFT_ID)] });
      const body = await (await GET(makeRequest("test-cron-secret"))).json();
      expect(body.summary).toEqual(expect.objectContaining({ gifted: 1, failed: 0 }));
      const sent = mockResendSend.mock.calls[0]![0];
      expect(sent.text).toContain("for free, including your Core Archetype. No payment, no catch.");
      for (const part of [sent.subject, sent.html, sent.text]) expect(part).not.toContain("1.99");
    } finally {
      mockSwitchOn.mockImplementation(async () => false);
    }
  });

  it("gifts a report on the gift arm: the arm, the EUR 0 unlock, one E07, the stamp", async () => {
    const calls = routeFetches({ candidates: [candidate(GIFT_ID)] });

    const res = await GET(makeRequest("test-cron-secret"));
    const body = await res.json();
    expect(body.summary).toEqual(expect.objectContaining({ gifted: 1, failed: 0 }));

    expect(calls.armWrites).toHaveLength(1);
    expect(calls.armWrites[0]!.url).toContain(`id=eq.${GIFT_ID}&initial_gift_arm=is.null`);
    expect(calls.armWrites[0]!.body).toEqual({ initial_gift_arm: "gift" });
    expect(calls.grants).toHaveLength(1);
    expect(calls.grants[0]).toEqual(
      expect.objectContaining({ amount: 0, metadata: expect.objectContaining({ gifted: "e07" }) })
    );
    expect(calls.claims).toHaveLength(1);
    expect(calls.claims[0]).toContain("initial_gift_sent_at=is.null");

    expect(mockResendSend).toHaveBeenCalledTimes(1);
    const sent = mockResendSend.mock.calls[0]![0];
    expect(sent.to).toBe(`reader${GIFT_ID}@example.com`);
    expect(sent.subject).toBe("We unlocked your Core Archetype for you");
    // A day after a survey of a day ago, so it says when: not the frame's "A few days ago".
    expect(sent.text).toContain(
      "Yesterday you answered some very personal questions. Your result has been waiting ever since"
    );
    expect(sent.html).toContain("Yesterday you answered some very personal questions.");
    expect(`${sent.text}${sent.html}`).not.toMatch(/few days ago/i);
    expect(sent.html).toContain(`/report/${TOKEN}?from=email`);
    // Tagged, so a return through it is named on the Slack journey message ("gift email (E07)").
    expect(sent.text).toContain(
      `/report/${TOKEN}?from=email&utm_source=email&utm_medium=nurture&utm_campaign=initial_gift`
    );
    expect(sent.tags).toEqual([
      { name: "template", value: "initial_gift" },
      { name: "stage", value: "initial_gift" },
      { name: "sub", value: String(GIFT_ID + 1000) },
    ]);
    // The survey's #incoming-surveys message says the unlock was gifted now.
    expect(mockRefreshJourneyDetail).toHaveBeenCalledWith(GIFT_ID + 1000);
  });

  it.each([
    ["35 hours 59 minutes", 35 * 60 + 59, true],
    ["36 hours 1 minute", 36 * 60 + 1, false],
    ["three weeks", 21 * 24 * 60, false],
  ])("says Yesterday only for a survey under 36 hours old: %s", async (_age, minutes, recent) => {
    // A report can meet the gate long after its survey: a first open days later, or the
    // old-user campaign's stamped reports. Then no day is named.
    const surveyAt = new Date(Date.now() - minutes * 60_000).toISOString();
    routeFetches({ candidates: [candidate(GIFT_ID, {}, surveyAt)] });
    await GET(makeRequest("test-cron-secret"));
    const sent = mockResendSend.mock.calls[0]![0];
    const both = `${sent.text}${sent.html}`;
    if (recent) {
      expect(sent.text).toContain("Yesterday you answered some very personal questions.");
    } else {
      expect(sent.text).toContain(
        "You answered some very personal questions. Your result has been waiting ever since"
      );
      expect(both).not.toMatch(/yesterday/i);
    }
  });

  it("names no day when the survey's time can't be read", async () => {
    routeFetches({ candidates: [candidate(GIFT_ID, {}, null)] });
    await GET(makeRequest("test-cron-secret"));
    const sent = mockResendSend.mock.calls[0]![0];
    expect(sent.text).toContain("You answered some very personal questions.");
    expect(`${sent.text}${sent.html}`).not.toMatch(/yesterday/i);
  });

  it("sends nothing and tells #ops to refund when a EUR 1.99 lands as it gifts", async () => {
    // The webhook found no gift then, so this run is the side that notices.
    const calls = routeFetches({ candidates: [candidate(GIFT_ID)], paidAfterGrant: true });
    const body = await (await GET(makeRequest("test-cron-secret"))).json();
    expect(calls.grants).toHaveLength(1);
    expect(calls.claims).toHaveLength(0);
    expect(mockResendSend).not.toHaveBeenCalled();
    expect(body.summary).toEqual(expect.objectContaining({ gifted: 0, skippedPaid: 1 }));
    expect(mockNotifySlack).toHaveBeenCalledTimes(1);
    expect(mockNotifySlack.mock.calls[0]![0]).toMatchObject({
      channel: "ops",
      kind: "initial_paid_after_gift",
    });
    expect(String(mockNotifySlack.mock.calls[0]![0].text)).toContain(`report ${GIFT_ID}`);
  });

  it("tells #ops nothing on an ordinary gift", async () => {
    routeFetches({ candidates: [candidate(GIFT_ID)] });
    await GET(makeRequest("test-cron-secret"));
    expect(mockResendSend).toHaveBeenCalledTimes(1);
    expect(mockNotifySlack).not.toHaveBeenCalled();
  });

  // The 20% holdout ended on 7 Dec 2026 (registry #9): every report gets the gift, these
  // four included, which the old draw (salt initial_gift_2026_10) held out.
  it.each([2, 3, 19, 20])("gifts report %i, as every report now", async (id) => {
    const calls = routeFetches({ candidates: [candidate(id)] });

    const res = await GET(makeRequest("test-cron-secret"));
    const body = await res.json();
    expect(body.summary).toEqual(expect.objectContaining({ gifted: 1 }));
    expect(body.summary).not.toHaveProperty("heldOut");
    expect(calls.armWrites.map((w) => w.body)).toEqual([{ initial_gift_arm: "gift" }]);
    expect(calls.grants).toHaveLength(1);
  });

  it.each([
    ["a reader who paid", () => ({ payments: [{ metadata: { plan: "initial" } }] }), "skippedPaid"],
    [
      "a reader who unsubscribed or bounced",
      () => {
        mockSuppressionState.mockResolvedValue("suppressed");
        return {};
      },
      "skippedSuppressed",
    ],
    [
      "a person who already has an arm on another of their reports (a retake)",
      () => ({ armElsewhere: true }),
      "skippedEarlierReport",
    ],
    [
      "an address whose suppression can't be read, until the next run",
      () => {
        mockSuppressionState.mockResolvedValue("unknown");
        return {};
      },
      "failed",
    ],
    [
      "a reader whose other reports can't be read, until the next run",
      () => ({ armElsewhereDown: true }),
      "failed",
    ],
  ])("leaves %s alone: no arm, no gift, no email", async (_who, arrange, counter) => {
    const extra = arrange();
    const calls = routeFetches({ candidates: [candidate(GIFT_ID)], ...extra });

    const body = await (await GET(makeRequest("test-cron-secret"))).json();
    expect(body.summary[counter]).toBe(1);
    expect(calls.armWrites).toHaveLength(0);
    expect(calls.grants).toHaveLength(0);
    expect(mockResendSend).not.toHaveBeenCalled();
  });

  it("leaves a reader whose data is frozen (GDPR Art. 18) alone", async () => {
    const calls = routeFetches({
      candidates: [candidate(GIFT_ID, { processing_restricted_at: "2026-10-19T10:00:00Z" })],
    });
    const body = await (await GET(makeRequest("test-cron-secret"))).json();
    expect(body.summary.skippedRestricted).toBe(1);
    expect(calls.armWrites).toHaveLength(0);
    expect(mockResendSend).not.toHaveBeenCalled();
  });

  it("counts a refunded or disputed payment as paid, and a checkout left open as not", async () => {
    const calls = routeFetches({ candidates: [candidate(GIFT_ID)] });
    await GET(makeRequest("test-cron-secret"));
    // Read before the grant, and again after it, for a EUR 1.99 landing in between.
    expect(calls.paymentUrls).toHaveLength(2);
    for (const url of calls.paymentUrls) {
      expect(url).toContain("status=in.(succeeded,refunded,disputed)");
      expect(url).not.toContain("canceled");
    }
  });

  it("asks about the person's other reports by their own user id, never this report", async () => {
    routeFetches({ candidates: [candidate(GIFT_ID)] });
    await GET(makeRequest("test-cron-secret"));
    const url = mockFetchWithTimeout.mock.calls
      .map(([u]) => String(u))
      .find((u) => u.includes("/rest/v1/personal_report?id=neq."));
    expect(url).toContain(`id=neq.${GIFT_ID}&`);
    expect(url).toContain("initial_gift_arm=not.is.null");
    expect(url).toContain("survey_submission.user_id=eq.7");
  });

  it("does not count the gift itself as a payment that stops the gift", async () => {
    const calls = routeFetches({
      candidates: [candidate(GIFT_ID)],
      payments: [{ metadata: { plan: "initial", gifted: "e07" } }],
    });
    await GET(makeRequest("test-cron-secret"));
    expect(calls.armWrites).toHaveLength(1);
  });

  it("sends nothing new when another run already took the report", async () => {
    const calls = routeFetches({ candidates: [candidate(GIFT_ID)], armTaken: true });
    const body = await (await GET(makeRequest("test-cron-secret"))).json();
    expect(body.summary.skippedTaken).toBe(1);
    expect(calls.grants).toHaveLength(0);
    expect(mockResendSend).not.toHaveBeenCalled();
  });

  it("sends nothing twice: a gift already sent is not sent again", async () => {
    routeFetches({ candidates: [candidate(GIFT_ID)], sendTaken: true });
    await GET(makeRequest("test-cron-secret"));
    expect(mockResendSend).not.toHaveBeenCalled();
  });

  it("gives the arm back when the gift can't be written, so the next run tries again", async () => {
    const calls = routeFetches({ candidates: [candidate(GIFT_ID)], grantFails: true });
    const body = await (await GET(makeRequest("test-cron-secret"))).json();
    expect(body.summary.failed).toBe(1);
    expect(calls.armWrites.map((w) => w.body)).toEqual([
      { initial_gift_arm: "gift" },
      { initial_gift_arm: null },
    ]);
    expect(calls.armWrites[1]!.url).toContain("initial_gift_arm=eq.gift");
    expect(mockResendSend).not.toHaveBeenCalled();
  });
});
