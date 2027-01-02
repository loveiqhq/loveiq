import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const fetchMock = vi.hoisted(() => vi.fn());
vi.mock("@shared/http/fetch-with-timeout", () => ({ fetchWithTimeout: fetchMock }));

const MINUTE = 60_000;

describe("the phone rings when the checkout breaks", () => {
  let noteFailedCheckout: () => void;
  beforeEach(async () => {
    vi.useFakeTimers();
    vi.resetModules();
    vi.stubEnv("BARK_KEY", "test-key");
    fetchMock.mockReset().mockResolvedValue({ ok: true });
    ({ noteFailedCheckout } = await import("@shared/observability/ring-phone"));
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  it("stays quiet for one failure, and for two that are far apart", async () => {
    noteFailedCheckout();
    await vi.advanceTimersByTimeAsync(31 * MINUTE);
    noteFailedCheckout();
    await vi.advanceTimersByTimeAsync(20 * MINUTE);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("rings five times, two minutes apart, when a second buyer fails within half an hour", async () => {
    noteFailedCheckout();
    await vi.advanceTimersByTimeAsync(10 * MINUTE);
    noteFailedCheckout();
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe("https://api.day.app/push");
    expect(JSON.parse(init.body)).toMatchObject({
      device_key: "test-key",
      level: "critical",
      call: "1",
      volume: 10,
    });
    // a third failure while it rings doesn't start a second round
    noteFailedCheckout();
    await vi.advanceTimersByTimeAsync(20 * MINUTE);
    expect(fetchMock).toHaveBeenCalledTimes(5);
  });

  it("keeps ringing when one push doesn't go out", async () => {
    fetchMock.mockRejectedValueOnce(new Error("no network"));
    noteFailedCheckout();
    noteFailedCheckout();
    await vi.advanceTimersByTimeAsync(3 * MINUTE);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("does nothing without a key", async () => {
    vi.stubEnv("BARK_KEY", "");
    noteFailedCheckout();
    noteFailedCheckout();
    await vi.advanceTimersByTimeAsync(20 * MINUTE);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
