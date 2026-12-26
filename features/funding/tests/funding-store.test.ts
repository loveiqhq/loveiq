/**
 * The radar's tables outgrow one page: PostgREST hands out 1,000 rows a request and says nothing
 * about the rest. On 25 Dec 2026 the scout worked from 1,000 of 1,783 watched pages, and the
 * 1,000th programme would have stopped every read of the radar.
 */
import { afterEach, describe, expect, it, vi } from "vitest";

const mockFetch = vi.fn();
vi.mock("@shared/http/fetch-with-timeout", () => ({
  fetchWithTimeout: (...a: unknown[]) => mockFetch(...a),
}));
vi.mock("@shared/http/circuit-breaker", () => ({
  getBreaker: () => ({ fire: (fn: () => Promise<Response>) => fn() }),
}));

import {
  loadCells,
  loadManual,
  loadRows,
  loadSources,
  loadWatch,
} from "@features/funding/server/store";

process.env.SUPABASE_URL = "https://example.supabase.co";
process.env.SUPABASE_SERVICE_ROLE_KEY = "service-key";

const ids = (n: number) => Array.from({ length: n }, (_, i) => i);

/** PostgREST over a table of this many rows: 1,000 at most, from where the Range starts. */
function table(total: number, failFrom = Infinity) {
  mockFetch.mockImplementation(async (_url: string, init: RequestInit) => {
    const from = Number((new Headers(init.headers).get("range") ?? "0-").split("-")[0]);
    if (from >= failFrom) return new Response("{}", { status: 500 });
    return new Response(
      JSON.stringify(
        ids(total)
          .slice(from, from + 1000)
          .map((id) => ({ id }))
      )
    );
  });
}

describe("the radar's tables", () => {
  afterEach(() => mockFetch.mockReset());

  it.each([
    ["programmes", loadRows],
    ["watched pages", loadWatch],
    ["grid cells", loadCells],
    ["sources", loadSources],
    ["notes from the check by hand", loadManual],
  ] as [string, () => Promise<unknown[]>][])("reads all %s past 1,000", async (_what, load) => {
    table(1783);
    expect((await load()).map((r) => (r as { id: number }).id)).toEqual(ids(1783));
  });

  it("fails when a later page does, and never hands back half the rows", async () => {
    table(1783, 1000);
    await expect(loadWatch()).rejects.toThrow("funding_watch");
  });
});
