import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mockFetchWithTimeout = vi.fn();
const mockSupabaseFetch = vi.fn();
const mockBuildSubmissionJourney = vi.fn();

vi.mock("@shared/observability/logger", () => ({
  default: { warn: vi.fn(), error: vi.fn(), info: vi.fn(), debug: vi.fn() },
}));

vi.mock("@shared/http/fetch-with-timeout", () => ({
  fetchWithTimeout: (...args: unknown[]) => mockFetchWithTimeout(...args),
}));

vi.mock("@features/admin/server/supabase", () => ({
  supabaseFetch: (...args: unknown[]) => mockSupabaseFetch(...args),
}));

vi.mock("@features/attribution/server/journey", () => ({
  buildSubmissionJourney: (...args: unknown[]) => mockBuildSubmissionJourney(...args),
}));

// The #report-reactivations post redraws with these refreshes; its own behaviour is
// reactivation-post.test.ts's. Mocked so it never takes a queued database answer here.
const mockRefreshReactivation = vi.fn();
vi.mock("@features/attribution/server/reactivation-post", () => ({
  refreshReactivationPost: (...args: unknown[]) => mockRefreshReactivation(...args),
}));

import {
  isSlackBotConfigured,
  postJourneyMessage,
  updateJourneyMessage,
} from "@shared/observability/slack-bot";
import {
  journeyStateOf,
  redrawJourneyMessage,
  refreshJourneyDetail,
  refreshJourneyMessage,
  tryPostJourneyViaBot,
} from "@features/attribution/server/journey-message";

function json(body: unknown, ok = true, status = 200) {
  return { ok, status, json: async () => body } as unknown as Response;
}

const ORIGINAL_TOKEN = process.env.SLACK_BOT_TOKEN;
const ORIGINAL_CHANNEL = process.env.SLACK_JOURNEY_CHANNEL_ID;

function configureBot() {
  process.env.SLACK_BOT_TOKEN = "xoxb-test-token";
  process.env.SLACK_JOURNEY_CHANNEL_ID = "C0TEST";
}

function unconfigureBot() {
  delete process.env.SLACK_BOT_TOKEN;
  delete process.env.SLACK_JOURNEY_CHANNEL_ID;
}

const message = { text: "Survey completed #1756", blocks: [{ type: "section" }] as never };

const milestones = {
  reportViewedAt: null,
  paywallInitiatedAt: null,
  checkoutStartedAt: null,
  purchasedAt: null,
};

beforeEach(() => {
  vi.clearAllMocks();
  configureBot();
});

afterEach(() => {
  if (ORIGINAL_TOKEN === undefined) delete process.env.SLACK_BOT_TOKEN;
  else process.env.SLACK_BOT_TOKEN = ORIGINAL_TOKEN;
  if (ORIGINAL_CHANNEL === undefined) delete process.env.SLACK_JOURNEY_CHANNEL_ID;
  else process.env.SLACK_JOURNEY_CHANNEL_ID = ORIGINAL_CHANNEL;
});

describe("slack-bot transport", () => {
  it("is inert without a token, so behaviour is unchanged with no config", async () => {
    unconfigureBot();
    expect(isSlackBotConfigured()).toBe(false);
    expect(await postJourneyMessage(message)).toBeNull();
    expect(await updateJourneyMessage({ channel: "C0TEST", ts: "1.1", ...message })).toBe(false);
    expect(mockFetchWithTimeout).not.toHaveBeenCalled();
  });

  it("needs BOTH the token and the channel id", async () => {
    delete process.env.SLACK_JOURNEY_CHANNEL_ID;
    expect(isSlackBotConfigured()).toBe(false);
    expect(await postJourneyMessage(message)).toBeNull();
  });

  it("returns the message id so the message can be edited later", async () => {
    mockFetchWithTimeout.mockResolvedValue(
      json({ ok: true, channel: "C0REAL", ts: "1724537.001" })
    );
    expect(await postJourneyMessage(message)).toEqual({ channel: "C0REAL", ts: "1724537.001" });
    const [url, init] = mockFetchWithTimeout.mock.calls[0] as [string, { body: string }];
    expect(url).toBe("https://slack.com/api/chat.postMessage");
    const body = JSON.parse(init.body) as Record<string, unknown>;
    expect(body.channel).toBe("C0TEST");
    // Link previews would push the blocks down and add noise.
    expect(body.unfurl_links).toBe(false);
  });

  it("treats Slack's HTTP-200 {ok:false} as a failure", async () => {
    // Slack answers application errors with a 200 and an `error` in the body, so a
    // status-only check reports success while the message never appears.
    mockFetchWithTimeout.mockResolvedValue(json({ ok: false, error: "channel_not_found" }));
    expect(await postJourneyMessage(message)).toBeNull();
    expect(await updateJourneyMessage({ channel: "C0", ts: "1.1", ...message })).toBe(false);
  });

  it("fails rather than throwing when the post returns no ts", async () => {
    mockFetchWithTimeout.mockResolvedValue(json({ ok: true, channel: "C0REAL" }));
    expect(await postJourneyMessage(message)).toBeNull();
  });

  it("swallows a network error", async () => {
    mockFetchWithTimeout.mockRejectedValue(new Error("socket hang up"));
    expect(await postJourneyMessage(message)).toBeNull();
  });

  it("never puts the token in the request body", async () => {
    mockFetchWithTimeout.mockResolvedValue(json({ ok: true, channel: "C0", ts: "1.1" }));
    await postJourneyMessage(message);
    const [, init] = mockFetchWithTimeout.mock.calls[0] as [string, { body: string }];
    expect(init.body).not.toContain("xoxb-test-token");
  });

  it("posts a thread reply where its message lives, whatever the channel setting is now", async () => {
    mockFetchWithTimeout.mockResolvedValue(json({ ok: true, channel: "C0OLD", ts: "2.2" }));
    await postJourneyMessage({ ...message, channel: "C0OLD", threadTs: "1.1" });
    const [, init] = mockFetchWithTimeout.mock.calls[0] as [string, { body: string }];
    const body = JSON.parse(init.body) as Record<string, unknown>;
    expect(body.channel).toBe("C0OLD");
    expect(body.thread_ts).toBe("1.1");
  });
});

describe("journeyStateOf", () => {
  it("reports the furthest step reached", () => {
    expect(journeyStateOf(milestones)).toBe("completed");
    expect(journeyStateOf({ ...milestones, reportViewedAt: "x" })).toBe("report_opened");
    expect(journeyStateOf({ ...milestones, paywallInitiatedAt: "x" })).toBe("paywall");
    expect(journeyStateOf({ ...milestones, checkoutStartedAt: "x" })).toBe("checkout");
    expect(journeyStateOf({ ...milestones, purchasedAt: "x" })).toBe("paid");
  });

  it("prefers the furthest step when several are set", () => {
    expect(
      journeyStateOf({
        reportViewedAt: "x",
        paywallInitiatedAt: "x",
        checkoutStartedAt: "x",
        purchasedAt: "x",
      })
    ).toBe("report_opened");
  });

  it("reports paid even when the earlier consent-gated milestones are missing", () => {
    expect(journeyStateOf({ ...milestones, purchasedAt: "x" })).toBe("paid");
  });
});

describe("tryPostJourneyViaBot", () => {
  it("stores the message id and the question count on a successful post", async () => {
    mockFetchWithTimeout.mockResolvedValue(
      json({ ok: true, channel: "C0REAL", ts: "1724537.001" })
    );
    mockSupabaseFetch.mockResolvedValue(json([], true, 201));

    const posted = await tryPostJourneyViaBot({
      submissionId: 1756,
      questionCount: 59,
      message,
      milestones,
    });
    expect(posted).toBe(true);

    const [, init] = mockSupabaseFetch.mock.calls[0] as [
      string,
      { body: string; headers: Record<string, string> },
    ];
    const row = JSON.parse(init.body) as Record<string, unknown>;
    expect(row.survey_submission_id).toBe(1756);
    expect(row.message_ts).toBe("1724537.001");
    expect(row.state).toBe("completed");
    // Not derivable on refresh: without it the first update would downgrade
    // "59 questions in 12 min" to "0 questions".
    expect(row.question_count).toBe(59);
    expect(init.headers.Prefer).toContain("merge-duplicates");
  });

  it("returns false when unconfigured, so the caller uses the webhook", async () => {
    unconfigureBot();
    expect(
      await tryPostJourneyViaBot({ submissionId: 1, questionCount: 5, message, milestones })
    ).toBe(false);
  });

  it("returns false when Slack rejects, so the notification is not lost", async () => {
    mockFetchWithTimeout.mockResolvedValue(json({ ok: false, error: "not_in_channel" }));
    expect(
      await tryPostJourneyViaBot({ submissionId: 1, questionCount: 5, message, milestones })
    ).toBe(false);
  });
});

describe("refreshJourneyMessage", () => {
  function storedRow(state: string | null, questionCount: number | null = 59) {
    return json([
      { channel: "C0REAL", message_ts: "1724537.001", state, question_count: questionCount },
    ]);
  }

  const journeyAt = (over: Partial<typeof milestones>) => ({
    submissionId: 1756,
    firstName: "Kitten",
    emailMasked: "a***@gmail.com",
    arms: { landing: "white", survey: "white", pricing: "A", paywall: null },
    traffic: { bucket: "Paid", source: "google", medium: "cpc", campaign: null },
    device: "Desktop",
    country: null,
    countryTier: "tier_2",
    timings: {
      durationMs: 720_000,
      startedAt: "2026-08-24T18:27:00.000Z",
      completedAt: "2026-08-24T18:39:00.000Z",
      msToPurchase: null,
      msCheckoutHesitation: null,
      reportDwellMs: null,
    },
    milestones: { ...milestones, ...over },
    money: null,
    quoteCount: 1,
  });

  it("does nothing when the bot is not configured", async () => {
    unconfigureBot();
    await refreshJourneyMessage(1756, "report_opened");
    expect(mockSupabaseFetch).not.toHaveBeenCalled();
  });

  it("does nothing for a submission with no stored message", async () => {
    mockSupabaseFetch.mockResolvedValue(json([]));
    await refreshJourneyMessage(1756, "report_opened");
    expect(mockFetchWithTimeout).not.toHaveBeenCalled();
  });

  it("edits the SAME message and advances the stored state", async () => {
    mockSupabaseFetch.mockResolvedValueOnce(storedRow("completed"));
    mockBuildSubmissionJourney.mockResolvedValue(journeyAt({ reportViewedAt: "x" }));
    mockFetchWithTimeout.mockResolvedValue(json({ ok: true, ts: "1724537.001" }));
    mockSupabaseFetch.mockResolvedValue(json([], true, 204));

    await refreshJourneyMessage(1756, "report_opened");

    const [url, init] = mockFetchWithTimeout.mock.calls[0] as [string, { body: string }];
    expect(url).toBe("https://slack.com/api/chat.update");
    const body = JSON.parse(init.body) as Record<string, unknown>;
    // Same ts = an edit, not a second message.
    expect(body.ts).toBe("1724537.001");
    expect(body.channel).toBe("C0REAL");
    // The stored question count is carried through, not reset to zero. It lives
    // in the notification text since the compact layout dropped it from the
    // message, which is exactly why it is still worth storing.
    expect(body.text).toContain("59 questions");
    // And the state moves forward so the next identical milestone is a no-op.
    const patch = mockSupabaseFetch.mock.calls.at(-1) as [string, { body: string }];
    expect(JSON.parse(patch[1].body).state).toBe("report_opened");
  });

  it("skips the Slack call when the journey has not advanced", async () => {
    // A reader opening the same report twenty times must not spend twenty edits.
    mockSupabaseFetch.mockResolvedValueOnce(storedRow("report_opened"));
    mockBuildSubmissionJourney.mockResolvedValue(journeyAt({ reportViewedAt: "x" }));
    await refreshJourneyMessage(1756, "report_opened");
    expect(mockFetchWithTimeout).not.toHaveBeenCalled();
  });

  it("skips when the state is already the furthest one", async () => {
    mockSupabaseFetch.mockResolvedValueOnce(storedRow("report_opened"));
    mockBuildSubmissionJourney.mockResolvedValue(journeyAt({ reportViewedAt: "x" }));
    await refreshJourneyMessage(1756, "paywall");
    expect(mockFetchWithTimeout).not.toHaveBeenCalled();
  });

  it("redraws on a second payment, so the Paid line takes it in", async () => {
    // The EUR 1.99 unlock already put the rail at Paid; the full report bought after it
    // must still reach "Paid €1.99 + €19.99".
    mockSupabaseFetch.mockResolvedValueOnce(storedRow("paid"));
    mockBuildSubmissionJourney.mockResolvedValue(journeyAt({ purchasedAt: "x" }));
    mockFetchWithTimeout.mockResolvedValue(json({ ok: true }));
    mockSupabaseFetch.mockResolvedValue(json([], true, 204));
    await refreshJourneyMessage(1756, "paid");
    expect(mockFetchWithTimeout).toHaveBeenCalledTimes(1);
  });

  it("draws the report's open that came while a payment's redraw read, never over it", async () => {
    // The payment's redraw read before the reader's open existed, and drew "paid" after the
    // report's own redraw had drawn the open. It looks once more and draws the open again.
    mockSupabaseFetch
      .mockResolvedValueOnce(storedRow("completed"))
      .mockResolvedValueOnce(json([], true, 204))
      .mockResolvedValueOnce(storedRow("paid"))
      .mockResolvedValue(json([], true, 204));
    mockBuildSubmissionJourney
      .mockResolvedValueOnce(journeyAt({ purchasedAt: "x" }))
      .mockResolvedValue(journeyAt({ purchasedAt: "x", reportViewedAt: "y" }));
    mockFetchWithTimeout.mockResolvedValue(json({ ok: true }));
    await refreshJourneyMessage(1756, "paid");
    expect(mockFetchWithTimeout).toHaveBeenCalledTimes(2);
    const patch = mockSupabaseFetch.mock.calls.at(-1) as [string, { body: string }];
    expect(JSON.parse(patch[1].body).state).toBe("report_opened");
  });

  it("advances from a null stored state", async () => {
    mockSupabaseFetch.mockResolvedValueOnce(storedRow(null));
    mockBuildSubmissionJourney.mockResolvedValue(journeyAt({}));
    mockFetchWithTimeout.mockResolvedValue(json({ ok: true }));
    mockSupabaseFetch.mockResolvedValue(json([], true, 204));
    await refreshJourneyMessage(1756, "report_opened");
    expect(mockFetchWithTimeout).toHaveBeenCalled();
  });

  it("does not advance the stored state when the edit failed", async () => {
    mockSupabaseFetch.mockResolvedValueOnce(storedRow("completed"));
    mockBuildSubmissionJourney.mockResolvedValue(journeyAt({ purchasedAt: "x" }));
    mockFetchWithTimeout.mockResolvedValue(json({ ok: false, error: "message_not_found" }));
    await refreshJourneyMessage(1756, "report_opened");
    // Only the initial SELECT — no PATCH, so a later retry can still succeed.
    expect(mockSupabaseFetch).toHaveBeenCalledTimes(1);
  });

  it("never throws when the journey cannot be rebuilt", async () => {
    mockSupabaseFetch.mockResolvedValueOnce(storedRow("completed"));
    mockBuildSubmissionJourney.mockResolvedValue(null);
    await expect(refreshJourneyMessage(1756, "report_opened")).resolves.toBeUndefined();
    expect(mockFetchWithTimeout).not.toHaveBeenCalled();
  });

  it("advances on a report open even with NO analytics consent — the bug that shipped", async () => {
    // Exactly the case that failed in production: the report was opened, so
    // report_session exists, but analytics_event has no report_viewed because the
    // reader declined analytics. Deriving the state from milestones returns
    // "completed", isAdvance says no, and the message never updated. The caller
    // witnessed the open, so its word wins.
    mockSupabaseFetch.mockResolvedValueOnce(storedRow("completed"));
    mockBuildSubmissionJourney.mockResolvedValue(journeyAt({}));
    mockFetchWithTimeout.mockResolvedValue(json({ ok: true }));
    mockSupabaseFetch.mockResolvedValue(json([], true, 204));

    await refreshJourneyMessage(1756, "report_opened");

    expect(mockFetchWithTimeout).toHaveBeenCalled();
    const [, init] = mockFetchWithTimeout.mock.calls[0] as [string, { body: string }];
    const body = JSON.parse(init.body) as Record<string, unknown>;
    // ...and the rail must SHOW it, not just record it.
    const rail = JSON.stringify(body.blocks);
    expect(rail).toContain(":large_green_circle: Report unlocked");
    // A reader from before the price page read for free: the open proves no payment.
    expect(rail).toContain(":red_circle: Paywall paid");
    const patch = mockSupabaseFetch.mock.calls.at(-1) as [string, { body: string }];
    expect(JSON.parse(patch[1].body).state).toBe("report_opened");
  });

  it("takes whichever is further along, the data or the caller", async () => {
    // Caller only witnessed the price page, but the row already shows a payment:
    // the payment wins, and the rail fills up to it.
    mockSupabaseFetch.mockResolvedValueOnce(storedRow("completed"));
    mockBuildSubmissionJourney.mockResolvedValue(journeyAt({ purchasedAt: "x" }));
    mockFetchWithTimeout.mockResolvedValue(json({ ok: true }));
    mockSupabaseFetch.mockResolvedValue(json([], true, 204));

    await refreshJourneyMessage(1756, "paywall");

    const patch = mockSupabaseFetch.mock.calls.at(-1) as [string, { body: string }];
    expect(JSON.parse(patch[1].body).state).toBe("paid");
  });

  it("still skips when the witnessed step is behind what is already drawn", async () => {
    mockSupabaseFetch.mockResolvedValueOnce(storedRow("checkout"));
    mockBuildSubmissionJourney.mockResolvedValue(journeyAt({}));
    await refreshJourneyMessage(1756, "paywall");
    expect(mockFetchWithTimeout).not.toHaveBeenCalled();
  });

  /**
   * A payment redraws even when it is not an advance, and since the open ranks above it, the
   * redraw can come behind what is drawn. A rebuild that missed the open must neither turn
   * "Report unlocked" red nor write "paid" over the stored open.
   */
  it("a payment redraw never moves the stored state back", async () => {
    mockSupabaseFetch.mockResolvedValueOnce(storedRow("report_opened"));
    mockBuildSubmissionJourney.mockResolvedValue(journeyAt({ purchasedAt: "x" }));
    mockFetchWithTimeout.mockResolvedValue(json({ ok: true }));
    mockSupabaseFetch.mockResolvedValue(json([], true, 204));

    await refreshJourneyMessage(1756, "paid");

    expect(mockFetchWithTimeout).toHaveBeenCalledTimes(1);
    const [, init] = mockFetchWithTimeout.mock.calls[0] as [string, { body: string }];
    expect(JSON.stringify(JSON.parse(init.body).blocks)).toContain(
      ":large_green_circle: Report unlocked"
    );
    const patch = mockSupabaseFetch.mock.calls.at(-1) as [string, { body: string }];
    expect(JSON.parse(patch[1].body).state).toBe("report_opened");
  });

  /**
   * Since 9 Dec 2026 everyone meets the price page before the report, and the report opens
   * only once it is paid for (EUR 0 included): "Report unlocked" comes after "Paywall paid".
   */
  it("redraws the open after a payment: Report unlocked follows Paywall paid", async () => {
    mockSupabaseFetch.mockResolvedValueOnce(storedRow("paid"));
    mockBuildSubmissionJourney.mockResolvedValue(
      journeyAt({ purchasedAt: "x", reportViewedAt: "x" })
    );
    mockFetchWithTimeout.mockResolvedValue(json({ ok: true }));
    mockSupabaseFetch.mockResolvedValue(json([], true, 204));

    await refreshJourneyMessage(1756, "report_opened");

    expect(mockFetchWithTimeout).toHaveBeenCalledTimes(1);
    const patch = mockSupabaseFetch.mock.calls.at(-1) as [string, { body: string }];
    expect(JSON.parse(patch[1].body).state).toBe("report_opened");
  });

  // The accepted trade-off: a reader from before the price page whose open is stored waits
  // for the next detail refresh to show the price page.
  it("a price page after an old open does not redraw at once", async () => {
    mockSupabaseFetch.mockResolvedValueOnce(storedRow("report_opened"));
    mockBuildSubmissionJourney.mockResolvedValue(journeyAt({}));
    await refreshJourneyMessage(1756, "paywall");
    expect(mockFetchWithTimeout).not.toHaveBeenCalled();
  });

  describe("redrawJourneyMessage, by hand", () => {
    // Google's ad bot had moved the stored step to "report_opened"; the reader left at the price page.
    it("takes back an open that no person made, on the card and in the stored step", async () => {
      mockSupabaseFetch.mockResolvedValueOnce(storedRow("report_opened"));
      mockSupabaseFetch.mockResolvedValue(json([], true, 204));
      mockBuildSubmissionJourney.mockResolvedValue(journeyAt({ paywallInitiatedAt: "x" }));
      mockFetchWithTimeout.mockResolvedValue(json({ ok: true }));

      expect(await redrawJourneyMessage(1756)).toBe(true);
      expect(mockBuildSubmissionJourney).toHaveBeenCalledWith(1756, { strict: true });

      const [url, init] = mockFetchWithTimeout.mock.calls[0] as [string, { body: string }];
      expect(url).toBe("https://slack.com/api/chat.update");
      const body = JSON.parse(init.body) as Record<string, unknown>;
      expect(body.ts).toBe("1724537.001");
      expect(body.text).toContain("59 questions");
      const rendered = JSON.stringify(body.blocks);
      expect(rendered).toContain(":large_green_circle: Paywall hit");
      expect(rendered).toContain(":red_circle: Report unlocked");
      const patch = mockSupabaseFetch.mock.calls.at(-1) as [string, { body: string }];
      expect(JSON.parse(patch[1].body).state).toBe("paywall");
    });

    // Until 15 Dec 2026 a crawler's price page moved the stored step too; the data tells them apart.
    it("takes back a price page that no person reached", async () => {
      mockSupabaseFetch.mockResolvedValueOnce(storedRow("paywall"));
      mockSupabaseFetch.mockResolvedValue(json([], true, 204));
      mockBuildSubmissionJourney.mockResolvedValue(journeyAt({}));
      mockFetchWithTimeout.mockResolvedValue(json({ ok: true }));

      expect(await redrawJourneyMessage(1756)).toBe(true);

      const [, init] = mockFetchWithTimeout.mock.calls[0] as [string, { body: string }];
      expect(init.body).toContain(":red_circle: Paywall hit");
      const patch = mockSupabaseFetch.mock.calls.at(-1) as [string, { body: string }];
      expect(JSON.parse(patch[1].body).state).toBe("completed");
    });

    // A checkout opened at the price page has no quote: the stored step is its only record.
    it("keeps a checkout the server saw", async () => {
      mockSupabaseFetch.mockResolvedValueOnce(storedRow("checkout"));
      mockSupabaseFetch.mockResolvedValue(json([], true, 204));
      mockBuildSubmissionJourney.mockResolvedValue(journeyAt({ paywallInitiatedAt: "x" }));
      mockFetchWithTimeout.mockResolvedValue(json({ ok: true }));

      expect(await redrawJourneyMessage(1756)).toBe(true);

      const [, init] = mockFetchWithTimeout.mock.calls[0] as [string, { body: string }];
      expect(init.body).toContain(":red_circle: Paywall paid (opened checkout)");
      const patch = mockSupabaseFetch.mock.calls.at(-1) as [string, { body: string }];
      expect(JSON.parse(patch[1].body).state).toBe("checkout");
    });

    it("says so when Slack refuses the edit, and leaves the stored step alone", async () => {
      mockSupabaseFetch.mockResolvedValueOnce(storedRow("report_opened"));
      mockBuildSubmissionJourney.mockResolvedValue(journeyAt({}));
      mockFetchWithTimeout.mockResolvedValue(json({ ok: false, error: "message_not_found" }));

      expect(await redrawJourneyMessage(1756)).toBe(false);
      expect(mockSupabaseFetch).toHaveBeenCalledTimes(1);
    });

    // Left as it was, the stored step would bring the old dots back at the next refresh.
    it("says so when the stored step cannot be saved", async () => {
      mockSupabaseFetch.mockResolvedValueOnce(storedRow("report_opened"));
      mockSupabaseFetch.mockResolvedValue(json({}, false, 503));
      mockBuildSubmissionJourney.mockResolvedValue(journeyAt({ paywallInitiatedAt: "x" }));
      mockFetchWithTimeout.mockResolvedValue(json({ ok: true }));

      expect(await redrawJourneyMessage(1756)).toBe(false);
    });

    it("says so for a survey with no card, and never throws", async () => {
      mockSupabaseFetch.mockResolvedValueOnce(json([]));
      expect(await redrawJourneyMessage(1756)).toBe(false);

      mockSupabaseFetch.mockResolvedValueOnce(storedRow("completed"));
      mockBuildSubmissionJourney.mockRejectedValueOnce(new Error("db down"));
      expect(await redrawJourneyMessage(1756)).toBe(false);
      expect(mockFetchWithTimeout).not.toHaveBeenCalled();
    });
  });

  it("never throws when the journey lookup itself explodes", async () => {
    mockSupabaseFetch.mockResolvedValueOnce(storedRow("completed"));
    mockBuildSubmissionJourney.mockRejectedValue(new Error("db down"));
    await expect(refreshJourneyMessage(1756, "report_opened")).resolves.toBeUndefined();
  });
});

describe("refreshJourneyDetail", () => {
  /**
   * The dwell refresh exists because report reading time has no journey STATE of
   * its own. A reader who stays ten minutes and never reaches the paywall sits
   * at `report_opened` the whole time, so the advance-gated refresh above would
   * skip every one of their milestones and leave "Report time" an em dash for
   * exactly the reader it is most interesting for.
   */
  function storedRow(state: string | null, questionCount: number | null = 59) {
    return json([
      { channel: "C0REAL", message_ts: "1724537.001", state, question_count: questionCount },
    ]);
  }

  const journeyWithDwell = (ms: number | null) => ({
    submissionId: 1756,
    firstName: "Kitten",
    emailMasked: "a***@gmail.com",
    arms: { landing: "white", survey: "white", pricing: "A", paywall: null },
    traffic: { bucket: "Paid", source: "google", medium: "cpc", campaign: null },
    device: "Desktop",
    country: null,
    countryTier: "tier_2",
    timings: {
      durationMs: 720_000,
      startedAt: "2026-08-24T18:27:00.000Z",
      completedAt: "2026-08-24T18:39:00.000Z",
      msToPurchase: null,
      msCheckoutHesitation: null,
      reportDwellMs: ms,
    },
    milestones: { ...milestones, reportViewedAt: "x" },
    money: null,
    quoteCount: 1,
  });

  /**
   * The advance can land WHILE this function is rebuilding.
   *
   * `refreshJourneyMessage` writes its `markState` last, and both refreshes are
   * unlocked after-response tasks against the same `message_ts`. Taking the floor
   * from the state read at the top would render a rail one step behind and then
   * overwrite the advance that had just greened it — and because the stored state
   * is by then already `paywall`, the advance refresh can never re-green it
   * (`isAdvance("paywall", "paywall")` is false). Only a later dwell milestone
   * would heal it, and the 10-minute one is the last there is.
   *
   * It only bites when the advancing milestone is invisible to a rebuild, which
   * is the consent-gated case the `witnessed` floor exists for in the first place.
   */
  it("takes the rail floor at write time, so a concurrent advance is not clobbered", async () => {
    // first read: before the advance. second read: after markState landed.
    mockSupabaseFetch
      .mockResolvedValueOnce(storedRow("completed"))
      .mockResolvedValueOnce(storedRow("paywall"));
    // the rebuild cannot see the paywall milestone — it is consent-gated
    mockBuildSubmissionJourney.mockResolvedValue(journeyWithDwell(600_000));
    mockFetchWithTimeout.mockResolvedValue(json({ ok: true }));

    await refreshJourneyDetail(1756);

    const [, init] = mockFetchWithTimeout.mock.calls[0] as [string, { body: string }];
    const blocks = JSON.stringify(JSON.parse(init.body).blocks);
    expect(blocks).toContain(":large_green_circle: Paywall hit");
    expect(blocks).not.toContain(":red_circle: Paywall hit");
    // and it still did the job it was called for
    expect(blocks).toContain("Report time: *10 min*");
  });

  it("falls back to the first read when the re-read fails", async () => {
    mockSupabaseFetch
      .mockResolvedValueOnce(storedRow("paywall"))
      .mockResolvedValueOnce(json(null, false, 500));
    mockBuildSubmissionJourney.mockResolvedValue(journeyWithDwell(600_000));
    mockFetchWithTimeout.mockResolvedValue(json({ ok: true }));

    await refreshJourneyDetail(1756);

    const [, init] = mockFetchWithTimeout.mock.calls[0] as [string, { body: string }];
    expect(JSON.stringify(JSON.parse(init.body).blocks)).toContain(
      ":large_green_circle: Paywall hit"
    );
  });

  it("edits the message even though the state has not advanced", async () => {
    mockSupabaseFetch.mockResolvedValueOnce(storedRow("report_opened"));
    mockBuildSubmissionJourney.mockResolvedValue(journeyWithDwell(600_000));
    mockFetchWithTimeout.mockResolvedValue(json({ ok: true }));

    await refreshJourneyDetail(1756);

    const [url, init] = mockFetchWithTimeout.mock.calls[0] as [string, { body: string }];
    expect(url).toBe("https://slack.com/api/chat.update");
    const body = JSON.parse(init.body) as Record<string, unknown>;
    expect(body.ts).toBe("1724537.001");
    expect(JSON.stringify(body.blocks)).toContain("Report time: *10 min*");
  });

  /**
   * It must not write the state back. The state genuinely has not moved, and
   * recording one here would be a claim the next advance check has to reason
   * about — the PATCH is what `refreshJourneyMessage` uses to stay idempotent.
   */
  it("does not write the journey state back", async () => {
    mockSupabaseFetch.mockResolvedValueOnce(storedRow("report_opened"));
    mockBuildSubmissionJourney.mockResolvedValue(journeyWithDwell(60_000));
    mockFetchWithTimeout.mockResolvedValue(json({ ok: true }));

    await refreshJourneyDetail(1756);

    const patches = mockSupabaseFetch.mock.calls.filter(
      (c) => (c[1] as { method?: string } | undefined)?.method === "PATCH"
    );
    expect(patches).toHaveLength(0);
  });

  /**
   * The rail must never regress. The stored state is the furthest any caller
   * witnessed server-side and can be ahead of what a rebuild derives, because
   * two of the five milestones sit behind the analytics consent gate.
   */
  it("keeps the rail at the furthest state already recorded", async () => {
    mockSupabaseFetch.mockResolvedValueOnce(storedRow("checkout"));
    mockBuildSubmissionJourney.mockResolvedValue(journeyWithDwell(300_000));
    mockFetchWithTimeout.mockResolvedValue(json({ ok: true }));

    await refreshJourneyDetail(1756);

    const [, init] = mockFetchWithTimeout.mock.calls[0] as [string, { body: string }];
    const rendered = JSON.stringify(JSON.parse(init.body).blocks);
    // Everything up to the price page stays green.
    expect(rendered).not.toContain(":red_circle: Paywall hit");
    // And the payment genuinely not made stays red, saying a checkout was opened.
    expect(rendered).toContain(":red_circle: Paywall paid (opened checkout)");
  });

  it("does nothing when the bot is not configured", async () => {
    unconfigureBot();
    await refreshJourneyDetail(1756);
    expect(mockSupabaseFetch).not.toHaveBeenCalled();
  });

  it("does nothing for a submission with no stored message", async () => {
    mockSupabaseFetch.mockResolvedValue(json([]));
    await refreshJourneyDetail(1756);
    expect(mockFetchWithTimeout).not.toHaveBeenCalled();
  });

  it("never throws when the journey lookup explodes", async () => {
    mockSupabaseFetch.mockResolvedValueOnce(storedRow("report_opened"));
    mockBuildSubmissionJourney.mockRejectedValue(new Error("db down"));
    await expect(refreshJourneyDetail(1756)).resolves.toBeUndefined();
  });
});

describe("the #report-reactivations post redraws with the journey", () => {
  it("on a time update, even for a reader with no #incoming-surveys message", async () => {
    mockSupabaseFetch.mockResolvedValue(json([]));
    await refreshJourneyDetail(1756);
    expect(mockRefreshReactivation).toHaveBeenCalledWith(1756);
  });

  it("on a step, with the step the caller witnessed, even when the message does not move", async () => {
    mockSupabaseFetch.mockResolvedValue(json([]));
    await refreshJourneyMessage(1756, "paywall");
    expect(mockRefreshReactivation).toHaveBeenCalledWith(1756, "paywall");
  });

  it("not at all without the bot", async () => {
    unconfigureBot();
    await refreshJourneyDetail(1756);
    await refreshJourneyMessage(1756, "paid");
    expect(mockRefreshReactivation).not.toHaveBeenCalled();
  });
});
