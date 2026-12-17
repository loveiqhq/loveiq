/**
 * Today's weather where the team is, one line for the meeting notes, so Jarvis can make small talk
 * about it (Eman, 17 Dec). Open-Meteo: free, no key, and nothing about anyone is sent.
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

/** "Weather right now, for small talk: Sarajevo 3°C, snow; Berlin 5°C, overcast." or "" (never throws). */
export async function weatherLine(f: typeof fetch = fetch): Promise<string> {
  const parts = await Promise.all(
    CITIES.map(async (c) => {
      try {
        const r = await f(
          `https://api.open-meteo.com/v1/forecast?latitude=${c.lat}&longitude=${c.lon}&current=temperature_2m,weather_code`,
          { signal: AbortSignal.timeout(4_000) }
        );
        if (!r.ok) return "";
        const now = (
          (await r.json()) as { current?: { temperature_2m?: unknown; weather_code?: unknown } }
        ).current;
        if (typeof now?.temperature_2m !== "number" || typeof now.weather_code !== "number")
          return "";
        return `${c.name} ${Math.round(now.temperature_2m)}°C, ${sky(now.weather_code)}`;
      } catch {
        return "";
      }
    })
  );
  const known = parts.filter(Boolean);
  return known.length ? `Weather right now, for small talk: ${known.join("; ")}.` : "";
}
