import { beforeEach, describe, expect, it, vi } from "vitest";

const mockRedraw = vi.fn();
const mockBotConfigured = vi.fn();
const mockIsProdCronHost = vi.fn();

vi.mock("@features/attribution/server/journey-message", () => ({
  redrawJourneyMessage: (...a: unknown[]) => mockRedraw(...a),
}));
vi.mock("@shared/observability/slack-bot", () => ({
  isSlackBotConfigured: () => mockBotConfigured(),
}));
vi.mock("@shared/http/is-prod-cron-host", () => ({
  isProdCronHost: () => mockIsProdCronHost(),
}));
vi.mock("@shared/observability/slack-alert-dedup", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@shared/observability/slack-alert-dedup")>()),
  recordCronRun: vi.fn(),
}));

import { GET } from "@/app/api/cron/journey-backfill/route";
import { recordCronRun } from "@shared/observability/slack-alert-dedup";

const SECRET = "test-cron-secret";

/** Timers are faked, so the pause between two cards takes no time here. */
async function get(query = "", secret = SECRET): Promise<Response> {
  const response = GET(
    new Request(`https://www.loveiq.org/api/cron/journey-backfill${query}`, {
      headers: { authorization: `Bearer ${secret}` },
    })
  );
  await vi.runAllTimersAsync();
  return response;
}

describe("GET /api/cron/journey-backfill", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
    vi.stubEnv("CRON_SECRET", SECRET);
    mockIsProdCronHost.mockReturnValue(true);
    mockBotConfigured.mockReturnValue(true);
    mockRedraw.mockResolvedValue(true);
    return () => {
      vi.useRealTimers();
      vi.unstubAllEnvs();
    };
  });

  it("refuses a request without the cron secret", async () => {
    expect((await get("?ids=101", "wrong")).status).toBe(401);
    expect(mockRedraw).not.toHaveBeenCalled();
  });

  it("edits nothing on its yearly schedule, which names no card", async () => {
    expect(await (await get()).json()).toEqual({ skipped: true, reason: "no-ids" });
    expect(mockRedraw).not.toHaveBeenCalled();
  });

  it.each(["?ids=101,1o2", "?ids=101,", "?ids=-5", "?ids=1.5", "?ids=0"])(
    "refuses %s whole, rather than leave a card out unsaid",
    async (query) => {
      expect((await get(query)).status).toBe(400);
      expect(mockRedraw).not.toHaveBeenCalled();
    }
  );

  it("redraws each card it is given and names the ones that failed", async () => {
    mockRedraw.mockImplementation((id: number) => Promise.resolve(id !== 102));
    expect(await (await get("?ids=101,102,103")).json()).toEqual({ redrawn: 2, failed: [102] });
    expect(mockRedraw.mock.calls).toEqual([[101], [102], [103]]);
    // A long list outlives CloudFront's answer: the run's own row has to name them too.
    expect(recordCronRun).toHaveBeenLastCalledWith(
      "journey-backfill",
      expect.any(Number),
      "error",
      "not redrawn: 102"
    );

    await get("?ids=101,103");
    expect(vi.mocked(recordCronRun).mock.lastCall?.slice(2)).toEqual(["success", undefined]);
  });

  it("edits nothing off production, or without the Slack bot", async () => {
    mockIsProdCronHost.mockReturnValueOnce(false);
    expect((await (await get("?ids=101")).json()).skipped).toBe(true);
    mockBotConfigured.mockReturnValueOnce(false);
    expect((await (await get("?ids=101")).json()).skipped).toBe(true);
    expect(mockRedraw).not.toHaveBeenCalled();
  });
});
