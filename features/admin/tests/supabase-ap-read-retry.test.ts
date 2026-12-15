import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mockError = vi.fn();
const mockWarn = vi.fn();
vi.mock("@shared/observability/logger", () => ({
  default: {
    info: vi.fn(),
    warn: (...a: unknown[]) => mockWarn(...a),
    error: (...a: unknown[]) => mockError(...a),
  },
}));

const mockFetch = vi.fn();
vi.mock("@shared/http/fetch-with-timeout", () => ({
  fetchWithTimeout: (...a: unknown[]) => mockFetch(...a),
}));
vi.mock("@shared/http/circuit-breaker", () => ({
  getBreaker: () => ({ fire: (fn: () => Promise<Response>) => fn() }),
}));

import { clearFactsCache, fetchFacts } from "@features/admin/server/ap/facts";
import { fetchDropoffRuns } from "@features/admin/server/dropoff-report";
import { supabaseFetch } from "@features/admin/server/supabase";

/** PostgREST's answer when Postgres cancels a statement at the 8 s limit (prod, 15 Dec 2026). */
const TIMEOUT = JSON.stringify({
  code: "57014",
  details: null,
  hint: null,
  message: "canceling statement due to statement timeout",
});

/** A Response whose body can be read once, like the real one; clone() gives an independent copy. */
function makeResponse(status: number, body: string): Response {
  let used = false;
  const read = async (): Promise<string> => {
    if (used) throw new TypeError("Body is unusable: Body has already been read");
    used = true;
    return body;
  };
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: () => null },
    text: read,
    json: async () => JSON.parse(await read()),
    clone: () => makeResponse(status, body),
  } as unknown as Response;
}

const callAp = (fn = "ap_facts") =>
  supabaseFetch(`/rest/v1/rpc/${fn}`, {
    method: "POST",
    body: JSON.stringify({ p_from: "2026-12-01" }),
  });

beforeEach(() => {
  vi.stubEnv("SUPABASE_URL", "https://db.example");
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "service-key");
  vi.useFakeTimers();
  mockFetch.mockReset();
  mockWarn.mockClear();
  mockError.mockClear();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

/**
 * AP's Survey page failed on 9 and 15 Dec 2026 when ap_facts and ap_survey_steps hit PostgREST's
 * 8 s statement timeout (57014) on a busy database; the same read a second later took 1-3 s.
 */
describe("an AP read that times out", () => {
  it("is asked once more after a pause, and the caller gets the second answer", async () => {
    mockFetch
      .mockResolvedValueOnce(makeResponse(500, TIMEOUT))
      .mockResolvedValueOnce(makeResponse(200, JSON.stringify({ subs: [{ id: 1 }] })));
    const pending = callAp();
    await vi.advanceTimersByTimeAsync(999);
    expect(mockFetch, "not straight away").toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    const res = await pending;
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({ subs: [{ id: 1 }] });
    expect(mockFetch).toHaveBeenCalledTimes(2);
    // A timeout the retry fixes is a warning, not an alert: nothing reaches #prod-alerts.
    expect(mockError, "no alert for a timeout the retry fixed").not.toHaveBeenCalled();
    expect(mockWarn).toHaveBeenCalledTimes(1);
    const warning = JSON.stringify(mockWarn.mock.calls[0]);
    expect(warning).toContain("TIMED OUT (statement timeout, 57014)");
    expect(warning, "the log says it retried").toContain("asking once more");
    expect(warning).toContain("/rest/v1/rpc/ap_facts");
    expect(warning).toContain('"kind":"rpc"');
  });

  it("fails as before when the second try times out too: a warning, then the alert", async () => {
    mockFetch.mockImplementation(async () => makeResponse(500, TIMEOUT));
    const pending = callAp("ap_survey_steps");
    await vi.advanceTimersByTimeAsync(1000);
    const res = await pending;
    expect(res.status).toBe(500);
    await expect(res.json(), "the caller can still read the body").resolves.toMatchObject({
      code: "57014",
    });
    expect(mockFetch).toHaveBeenCalledTimes(2);
    expect(mockWarn).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(mockWarn.mock.calls[0])).toContain("asking once more");
    expect(mockError, "the failure still alerts").toHaveBeenCalledTimes(1);
    expect(JSON.stringify(mockError.mock.calls[0])).toContain("nothing was written");
  });

  it.each([
    ["another database error", 500, JSON.stringify({ code: "XX000", message: "boom" })],
    ["a refused call", 404, JSON.stringify({ code: "PGRST202", message: "no function matches" })],
    ["a gateway page", 502, "<html>Bad Gateway</html>"],
  ])("is not asked again after %s", async (_what, status, body) => {
    mockFetch.mockImplementation(async () => makeResponse(status, body));
    const res = await callAp();
    expect(res.status).toBe(status);
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });
});

/**
 * All 13 of AP's statement timeouts in prod, 4-15 Dec 2026, came while 12 or 13 heavy reads ran
 * at once; with two or fewer at once, none took over 4.2 s.
 */
describe("AP's heavy reads at once", () => {
  it("go out two at a time, all are answered, and a light read is not held back", async () => {
    let inFlight = 0;
    let most = 0;
    const answer: Array<() => void> = [];
    mockFetch.mockImplementation(
      (url: string) =>
        new Promise<Response>((done) => {
          if (url.endsWith("/ap_guide_facts")) return done(makeResponse(200, "[]"));
          most = Math.max(most, ++inFlight);
          answer.push(() => {
            inFlight--;
            done(makeResponse(200, "[]"));
          });
        })
    );
    const heavy = [
      "ap_facts",
      "ap_facts",
      "ap_survey_steps",
      "get_survey_dropoff_runs",
      "ap_facts",
    ];
    const calls = heavy.map((fn) => callAp(fn));
    await vi.advanceTimersByTimeAsync(0);
    const sentAtFirst = mockFetch.mock.calls.length;
    const light = await callAp("ap_guide_facts");

    // Every read is answered before anything is asserted, so a failure here can't leave the
    // module's queue holding places for the tests after it.
    while (answer.length) {
      answer.shift()!();
      await vi.advanceTimersByTimeAsync(0);
    }
    const res = await Promise.all(calls);
    expect(sentAtFirst, "two go out, three wait").toBe(2);
    expect(light.ok, "not queued behind the heavy ones").toBe(true);
    expect(res.every((r) => r.ok)).toBe(true);
    expect(mockFetch).toHaveBeenCalledTimes(heavy.length + 1);
    expect(most).toBe(2);
  });

  /**
   * The daily drop-off job (08:30 UTC) asked for 13-14 weeks of get_survey_dropoff_runs at once,
   * every day 11-15 Dec 2026.
   */
  it("keeps the drop-off job's weekly reads to two at a time", async () => {
    let inFlight = 0;
    let most = 0;
    const answer: Array<() => void> = [];
    mockFetch.mockImplementation(
      () =>
        new Promise<Response>((done) => {
          most = Math.max(most, ++inFlight);
          answer.push(() => {
            inFlight--;
            done(makeResponse(200, "[]"));
          });
        })
    );
    const weeks = Array.from({ length: 14 }, (_, i) =>
      fetchDropoffRuns(
        new Date(Date.UTC(2026, 8, 1 + 7 * i)),
        new Date(Date.UTC(2026, 8, 8 + 7 * i))
      )
    );
    for (let i = 0; i < 40 && (answer.length || inFlight); i++) {
      await vi.advanceTimersByTimeAsync(0);
      answer.shift()?.();
    }
    const runs = await Promise.all(weeks);
    expect(runs).toHaveLength(14);
    expect(mockFetch).toHaveBeenCalledTimes(14);
    expect(most).toBe(2);
  });

  /**
   * 15 Dec 2026, 13:10 UTC: five Survey loads in about 30 s from one browser as its date range
   * changed. A queue served in order made the last range wait for every read of the ranges
   * already left behind.
   */
  it("serves the newest waiting read first", async () => {
    const order: string[] = [];
    const answer: Array<() => void> = [];
    mockFetch.mockImplementation(
      (_url: string, init: { body: string }) =>
        new Promise<Response>((done) => {
          order.push((JSON.parse(init.body) as { p_from: string }).p_from);
          answer.push(() => done(makeResponse(200, "[]")));
        })
    );
    const calls = ["a", "b", "c", "d", "e"].map((from) =>
      supabaseFetch("/rest/v1/rpc/ap_facts", {
        method: "POST",
        body: JSON.stringify({ p_from: from }),
      })
    );
    await vi.advanceTimersByTimeAsync(0);
    const first = [...order];
    while (answer.length) {
      answer.shift()!();
      await vi.advanceTimersByTimeAsync(0);
    }
    await Promise.all(calls);
    expect(first).toEqual(["a", "b"]);
    expect(order, "the last asked goes next").toEqual(["a", "b", "e", "d", "c"]);
  });

  it("lets a read that has waited a minute go before newer ones", async () => {
    const order: string[] = [];
    const answer: Array<() => void> = [];
    mockFetch.mockImplementation(
      (_url: string, init: { body: string }) =>
        new Promise<Response>((done) => {
          order.push((JSON.parse(init.body) as { p_from: string }).p_from);
          answer.push(() => done(makeResponse(200, "[]")));
        })
    );
    const ask = (from: string) =>
      supabaseFetch("/rest/v1/rpc/ap_facts", {
        method: "POST",
        body: JSON.stringify({ p_from: from }),
      });
    const calls = [ask("a"), ask("b"), ask("old")];
    await vi.advanceTimersByTimeAsync(60_000);
    calls.push(ask("new"));
    await vi.advanceTimersByTimeAsync(0);
    while (answer.length) {
      answer.shift()!();
      await vi.advanceTimersByTimeAsync(0);
    }
    await Promise.all(calls);
    expect(order).toEqual(["a", "b", "old", "new"]);
  });

  it("frees its place when a call throws, so the queue moves on", async () => {
    mockFetch
      .mockRejectedValueOnce(new Error("Request timeout after 45000ms"))
      .mockRejectedValueOnce(new Error("Request timeout after 45000ms"))
      .mockImplementation(async () => makeResponse(200, "[]"));
    const results = await Promise.allSettled(
      ["ap_facts", "ap_facts", "ap_facts"].map((fn) => callAp(fn))
    );
    expect(results.map((r) => r.status)).toEqual(["rejected", "rejected", "fulfilled"]);
  });
});

/** What AP's pages see, through the facts every page reads. */
describe("fetchFacts when ap_facts times out", () => {
  const EMPTY = JSON.stringify({
    visits: [],
    starts: [],
    subs: [],
    money: [],
    checkouts: [],
    intro: [],
    invites: [],
    quotes: [],
  });
  beforeEach(() => clearFactsCache());

  it("returns the facts when the second try answers", async () => {
    mockFetch
      .mockResolvedValueOnce(makeResponse(500, TIMEOUT))
      .mockResolvedValueOnce(makeResponse(200, EMPTY));
    const pending = fetchFacts("2026-12-01", "2026-12-14");
    await vi.advanceTimersByTimeAsync(1000);
    await expect(pending).resolves.toMatchObject({ subs: [], money: [] });
    expect(mockFetch).toHaveBeenCalledTimes(2);
  });

  it("fails as before after two timeouts, and the next look reads afresh", async () => {
    mockFetch.mockImplementation(async () => makeResponse(500, TIMEOUT));
    const pending = fetchFacts("2026-12-01", "2026-12-14");
    const failed = expect(pending).rejects.toThrow("ap_facts failed (500)");
    await vi.advanceTimersByTimeAsync(1000);
    await failed;

    mockFetch.mockReset();
    mockFetch.mockResolvedValue(makeResponse(200, EMPTY));
    await expect(fetchFacts("2026-12-01", "2026-12-14")).resolves.toMatchObject({ subs: [] });
  });
});

describe("a call that is not a heavy AP read", () => {
  it.each([
    ["a table write", "/rest/v1/survey_submission", "POST"],
    ["a function that writes", "/rest/v1/rpc/mira_save_coach_draft", "POST"],
    ["a read outside AP's heavy ones", "/rest/v1/rpc/brain_search", "POST"],
    ["a table named like one", "/rest/v1/ap_facts", "PATCH"],
  ])("is never sent twice on a timeout: %s", async (_what, path, method) => {
    mockFetch.mockImplementation(async () => makeResponse(500, TIMEOUT));
    const res = await supabaseFetch(path, { method, body: "{}" });
    expect(res.status).toBe(500);
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });
});
