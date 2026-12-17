import { describe, expect, it, vi } from "vitest";

import { weatherLine } from "@features/meet/server/weather";

const res = (body: unknown, ok = true) => ({ ok, json: async () => body }) as unknown as Response;
const SARAJEVO = "latitude=43.86";

describe("today's weather, for small talk (17 Dec)", () => {
  it("names both cities with their temperature and sky", async () => {
    const f = vi.fn(async (url: string) =>
      res({
        current: url.includes(SARAJEVO)
          ? { temperature_2m: 2.6, weather_code: 73 }
          : { temperature_2m: 5.2, weather_code: 3 },
      })
    );
    expect(await weatherLine(f as unknown as typeof fetch)).toBe(
      "Weather right now, for small talk: Sarajevo 3°C, snow; Berlin 5°C, overcast."
    );
  });

  it("leaves out a city it could not read, and says nothing when it reads none", async () => {
    const half = vi.fn(async (url: string) =>
      url.includes(SARAJEVO)
        ? res({}, false)
        : res({ current: { temperature_2m: -1.4, weather_code: 0 } })
    );
    expect(await weatherLine(half as unknown as typeof fetch)).toBe(
      "Weather right now, for small talk: Berlin -1°C, clear sky."
    );
    const offline = vi.fn(async () => {
      throw new Error("offline");
    });
    expect(await weatherLine(offline as unknown as typeof fetch)).toBe("");
  });
});
