/**
 * The weather where the team is, today and tomorrow, one line for the meeting notes, so Jarvis can
 * make small talk about it (Eman, 17 Dec). Open-Meteo: free, no key, and nothing about anyone is sent.
 */
const CITIES = [
  { name: "Sarajevo", lat: 43.86, lon: 18.41 },
  { name: "Berlin", lat: 52.52, lon: 13.41 },
];

/** WMO weather codes, in plain words. */
function sky(code: number): string {
  if (code === 0) return "clear sky";
  if (code <= 2) return "partly cloudy";
  if (code === 3) return "overcast";
  if (code <= 48) return "fog";
  if (code <= 57) return "drizzle";
  if (code <= 67) return "rain";
  if (code <= 77) return "snow";
  if (code <= 82) return "rain showers";
  if (code <= 86) return "snow showers";
  return "thunderstorms";
}

/** "Weather, for small talk. Sarajevo: now 3°C, snow; tomorrow -4 to 2°C, rain. …" or "" (never throws). */
export async function weatherLine(f: typeof fetch = fetch): Promise<string> {
  const parts = await Promise.all(
    CITIES.map(async (c) => {
      try {
        const ask = () =>
          f(
            `https://api.open-meteo.com/v1/forecast?latitude=${c.lat}&longitude=${c.lon}&current=temperature_2m,weather_code` +
              "&daily=temperature_2m_min,temperature_2m_max,weather_code&forecast_days=2&timezone=auto",
            { signal: AbortSignal.timeout(4_000) }
          );
        // once more: one request failed in a test call, and he had no forecast for Sarajevo (25 Dec)
        let r = await ask().catch(() => null);
        if (!r?.ok) r = await ask();
        if (!r.ok) return "";
        const { current: now, daily } = (await r.json()) as {
          current?: { temperature_2m?: unknown; weather_code?: unknown };
          daily?: Record<string, unknown[]>;
        };
        if (typeof now?.temperature_2m !== "number" || typeof now.weather_code !== "number")
          return "";
        const [min, max, code] = ["temperature_2m_min", "temperature_2m_max", "weather_code"].map(
          (k) => daily?.[k]?.[1]
        );
        const tomorrow =
          typeof min === "number" && typeof max === "number" && typeof code === "number"
            ? `; tomorrow ${Math.round(min)} to ${Math.round(max)}°C, ${sky(code)}`
            : "";
        return `${c.name}: now ${Math.round(now.temperature_2m)}°C, ${sky(now.weather_code)}${tomorrow}.`;
      } catch {
        return "";
      }
    })
  );
  const known = parts.filter(Boolean);
  return known.length ? `Weather, for small talk. ${known.join(" ")}` : "";
}
