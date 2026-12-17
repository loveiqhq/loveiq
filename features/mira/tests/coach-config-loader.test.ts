import { beforeEach, describe, expect, it, vi } from "vitest";

const supabaseFetch = vi.hoisted(() => vi.fn());
const logger = vi.hoisted(() => ({ error: vi.fn(), warn: vi.fn(), info: vi.fn() }));
vi.mock("@features/admin/server/supabase", () => ({ supabaseFetch }));
vi.mock("@shared/observability/logger", () => ({ default: logger }));

import { bundledCoachConfig } from "@features/mira/coach-config/defaults";
import { getCoachConfig, resetCoachConfigCache } from "@features/mira/server/coach-config";

const reply = (status: number, body: unknown) => async () =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

describe("the settings Mira runs on (coach studio, 1 Dec 2026)", () => {
  beforeEach(() => {
    resetCoachConfigCache();
    supabaseFetch.mockReset();
    logger.error.mockReset();
    logger.warn.mockReset();
  });

  it("are the published version", async () => {
    const cfg = bundledCoachConfig();
    cfg.identity.openingMessage = "Hi, I’m Mira.";
    supabaseFetch.mockImplementationOnce(reply(200, [{ version: 4, config: cfg }]));
    const live = await getCoachConfig("mira");
    expect(live.version).toBe(4);
    expect(live.config.identity.openingMessage).toBe("Hi, I’m Mira.");
    expect(String(supabaseFetch.mock.calls[0]![0])).toContain("coach=eq.mira&status=eq.published");
  });

  it("are the settings in code when nothing is published, without an alarm", async () => {
    supabaseFetch.mockImplementationOnce(reply(200, []));
    const live = await getCoachConfig("mira");
    expect(live.version).toBeNull();
    expect(live.config).toEqual(bundledCoachConfig());
    expect(logger.error).not.toHaveBeenCalled();
  });

  it("fall back to the settings in code, and say so, when the read fails or a version is broken", async () => {
    supabaseFetch.mockImplementationOnce(reply(500, { message: "down" }));
    expect((await getCoachConfig("mira")).version).toBeNull();
    resetCoachConfigCache();
    supabaseFetch.mockRejectedValueOnce(new Error("timeout"));
    expect((await getCoachConfig("mira")).version).toBeNull();
    resetCoachConfigCache();
    supabaseFetch.mockImplementationOnce(
      reply(200, [{ version: 5, config: { schema: 1, identity: { name: "" } } }])
    );
    const broken = await getCoachConfig("mira");
    expect(broken.version).toBeNull();
    expect(broken.config).toEqual(bundledCoachConfig());
    expect(logger.error).toHaveBeenCalledTimes(3);
  });

  it("are read at most once a minute, not for every message", async () => {
    supabaseFetch.mockImplementation(reply(200, []));
    await getCoachConfig("mira", 1_000);
    await getCoachConfig("mira", 50_000);
    expect(supabaseFetch).toHaveBeenCalledTimes(1);
    await getCoachConfig("mira", 62_000);
    expect(supabaseFetch).toHaveBeenCalledTimes(2);
  });
});
