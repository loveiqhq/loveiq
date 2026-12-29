import { describe, expect, it, vi } from "vitest";

import { weatherLine } from "@features/meet/server/weather";

const res = (body: unknown, ok = true) => ({ ok, json: async () => body }) as unknown as Response;
const SARAJEVO = "latitude=43.86";

describe("the weather, for small talk (17 Dec)", () => {
  it("names both cities with their temperature and sky, today and tomorrow", async () => {
    // asked about tomorrow in a test call, it had only today's (22 Dec)
    const f = vi.fn(async (url: string) =>
      res(
        url.includes(SARAJEVO)
          ? {
              current: { temperature_2m: 2.6, weather_code: 73 },
              daily: {
                temperature_2m_min: [-1.2, -4.4],
                temperature_2m_max: [3.1, 1.7],
                weather_code: [73, 3],
              },
            }
          : {
              current: { temperature_2m: 5.2, weather_code: 3 },
              daily: {
                temperature_2m_min: [2, 0.4],
                temperature_2m_max: [6, 4.6],
                weather_code: [3, 61],
              },
            }
      )
    );
    expect(await weatherLine(f as unknown as typeof fetch)).toBe(
      // now and tomorrow apart: "overcast" for tomorrow was said as "overcast, with rain", now's sky
      "Weather, for small talk. Sarajevo: now 3°C, snow; tomorrow -4 to 2°C, overcast. Berlin: now 5°C, overcast; tomorrow 0 to 5°C, rain."
    );
  });

  it("asks once more when a city's answer fails (25 Dec: no forecast for Sarajevo in a test call)", async () => {
    for (const fail of [() => res({}, false), () => Promise.reject(new Error("timeout"))]) {
      const f = vi.fn(async (_url: string) =>
        f.mock.calls.length <= 2
          ? fail()
          : res({ current: { temperature_2m: -1.4, weather_code: 0 } })
      );
      expect(await weatherLine(f as unknown as typeof fetch)).toBe(
        "Weather, for small talk. Sarajevo: now -1°C, clear sky. Berlin: now -1°C, clear sky."
      );
      expect(f).toHaveBeenCalledTimes(4);
    }
  });

  it("leaves out a city it could not read, and says nothing when it reads none", async () => {
    const half = vi.fn(async (url: string) =>
      url.includes(SARAJEVO)
        ? res({}, false)
        : res({ current: { temperature_2m: -1.4, weather_code: 0 } })
    );
    expect(await weatherLine(half as unknown as typeof fetch)).toBe(
      "Weather, for small talk. Berlin: now -1°C, clear sky."
    );
    const offline = vi.fn(async () => {
      throw new Error("offline");
    });
    expect(await weatherLine(offline as unknown as typeof fetch)).toBe("");
  });
});
