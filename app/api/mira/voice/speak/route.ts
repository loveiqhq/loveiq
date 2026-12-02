/**
 * /api/mira/voice/speak — Mira's natural voice (features/mira/ui/voice/say.ts, the "server" tier).
 *
 *   POST { text, lang, previous? }  one sentence of Mira's reply, spoken by ElevenLabs and
 *        streamed back as audio/mpeg. text is at most 600 characters; an EMPTY text is the
 *        browser's readiness check: always 200 { ready }, true once everything below passes, and
 *        no audio is made (a voice that is off leaves no error in the console). Signed in, or signed
 *        out within smaller budgets (Marcus, LoveIQ Sync 30 Nov 2026: Talk before an account); never
 *        for someone stopped as under 18 (403 { minor: true }), 503 while
 *        ELEVENLABS_API_KEY is unset. The text is Mira's own reply, which tells ElevenLabs what the
 *        person said to her: /mira/privacy and the voice notice name it (on since 30 Nov 2026), and
 *        each clip is deleted from ElevenLabs' history once it is sent (forget). The text is never
 *        logged; the KPI is voice_spoken { engine: "server", chars }.
 *
 * CSRF, per-IP rate limit, and a daily character budget per account (CHARS_PER_DAY); signed out,
 * per browser, per network and for every signed-out browser together (ANON_CHARS_PER_DAY,
 * ANON_ALL_CHARS_PER_DAY).
 */
import { NextResponse } from "next/server";
import { z } from "zod";
import { anonId } from "@features/mira/server/anon";
import { isMinor } from "@features/mira/server/minor";
import { getMiraAccount } from "@features/mira/server/session";
import { logMiraEvent } from "@features/mira/server/store";
import { scheduleAfterResponse } from "@shared/http/after-response";
import { verifyCsrfToken } from "@shared/http/csrf";
import { checkRateLimit, getClientIp } from "@shared/http/ratelimit";
import logger from "@shared/observability/logger";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

/** Mira's stock voice, Sarah ("reassuring"); MIRA_TTS_VOICE swaps it. */
// eslint-disable-next-line no-secrets/no-secrets -- a public stock voice id, not a secret
const DEFAULT_VOICE = "EXAVITQu4vr4xnSDxMaL";
const DEFAULT_MODEL = "eleven_v4_turbo";
const OUTPUT_FORMAT = "mp3_44100_64";
const UPSTREAM_MS = 15_000;
/** Characters one account may have spoken per day. */
export const CHARS_PER_DAY = 30_000;
/** Signed out: characters one browser may have spoken per day (three of them per network)... */
export const ANON_CHARS_PER_DAY = 3_000;
/** ...and every signed-out browser together, so a voice nobody signed up for can't spend the plan. */
export const ANON_ALL_CHARS_PER_DAY = 20_000;
const DAY_MS = 24 * 60 * 60 * 1000;
/** The budget is counted in units of this many characters (the rate limiter counts calls). */
const UNIT = 100;

const schema = z
  .object({
    text: z.string().max(600),
    lang: z
      .string()
      .max(16)
      .regex(/^[a-z]{2,3}(-[a-z0-9]{2,8})*$/i),
    /** The sentence before, so the voice keeps its tone across the break. */
    previous: z.string().max(600).optional(),
  })
  .strict();

const refuse = (error: string, status: number, extra: object = {}) =>
  NextResponse.json({ error, ...extra }, { status });

export async function POST(request: Request) {
  if (!(await verifyCsrfToken(request))) return refuse("Invalid request.", 403);
  const limit = await checkRateLimit(getClientIp(request), {
    bucket: "mira-speak",
    limit: 60,
    windowMs: 60_000,
  });
  if (!limit.allowed) return refuse("Please try again later.", 429);
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return refuse("Invalid input", 400);
  const text = parsed.data.text.trim();

  try {
    const account = await getMiraAccount();
    // Signed out, the browser's own id (made here on Talk's first readiness check, after its consent).
    const anon = account ? null : await anonId();
    const minor = await isMinor(account?.id ?? null);
    const key = process.env.ELEVENLABS_API_KEY;
    // The readiness check is always a 200, so a voice that is off leaves no error in the console.
    if (!text) return NextResponse.json({ ready: Boolean(!minor && key) });
    if (minor) return refuse("Mira is only for adults.", 403, { minor: true });
    if (!key) return refuse("Mira's voice isn't switched on yet.", 503);

    // ponytail: the limiter counts calls, so a sentence costs one call per UNIT characters.
    const units = Math.ceil(text.length / UNIT);
    const budgets: Array<[string, string, number]> = account
      ? [[account.id, "mira-speak-day", CHARS_PER_DAY]]
      : [
          [anon!, "mira-speak-anon-day", ANON_CHARS_PER_DAY],
          [getClientIp(request), "mira-speak-anon-ip", ANON_CHARS_PER_DAY * 3],
          [
            `all:${new Date().toISOString().slice(0, 10)}`,
            "mira-speak-anon-all",
            ANON_ALL_CHARS_PER_DAY,
          ],
        ];
    // One budget after another, stopping at the first that is used up, so a refused call never
    // spends the next: above all the budget every signed-out browser shares (security review,
    // 30 Nov 2026).
    for (const [id, bucket, chars] of budgets) {
      const spent = await Promise.all(
        Array.from({ length: units }, () =>
          checkRateLimit(id, { bucket, limit: chars / UNIT, windowMs: DAY_MS })
        )
      );
      if (spent.some((b) => !b.allowed)) return refuse("Please try again later.", 429);
    }

    const voice = encodeURIComponent(process.env.MIRA_TTS_VOICE || DEFAULT_VOICE);
    const code = parsed.data.lang.split("-")[0]!.toLowerCase();
    const upstream = await fetch(
      `https://api.elevenlabs.io/v1/text-to-speech/${voice}/stream?output_format=${OUTPUT_FORMAT}`,
      {
        method: "POST",
        headers: { "xi-api-key": key, "Content-Type": "application/json", Accept: "audio/mpeg" },
        body: JSON.stringify({
          text,
          model_id: process.env.MIRA_TTS_MODEL || DEFAULT_MODEL,
          ...(code.length === 2 ? { language_code: code } : {}),
          voice_settings: {
            stability: 0.5,
            similarity_boost: 0.75,
            style: 0,
            use_speaker_boost: true,
            speed: 1.0,
          },
          ...(parsed.data.previous ? { previous_text: parsed.data.previous } : {}),
        }),
        signal: AbortSignal.timeout(UPSTREAM_MS),
      }
    );
    if (!upstream.ok || !upstream.body) {
      logger.warn({ status: upstream.status }, "mira voice: the speech service refused");
      return refuse("Unable to speak right now.", 502);
    }
    logMiraEvent(
      "voice_spoken",
      { userId: account?.id ?? null, anonId: anon },
      { engine: "server", chars: text.length, signedIn: Boolean(account) }
    );
    const clip = upstream.headers.get("history-item-id");
    if (clip) scheduleAfterResponse("mira-voice-forget", () => forget(key, clip));
    return new Response(upstream.body, {
      headers: { "Content-Type": "audio/mpeg", "Cache-Control": "no-store" },
    });
  } catch (err) {
    logger.error({ err }, "mira voice: speak failed");
    return refuse("Unable to speak right now.", 500);
  }
}

/**
 * ElevenLabs keeps every clip, its text and sound, in the account's history: Mira's words don't stay
 * there. The clip shows up there a moment after it is made, so a 404 is tried again for a few
 * seconds. Its backups keep a deleted clip for up to 30 days (zero retention is Enterprise only).
 */
async function forget(key: string, clip: string) {
  for (let attempt = 0; attempt < 4; attempt++) {
    if (attempt) await new Promise((wait) => setTimeout(wait, attempt * 1000));
    const res = await fetch(`https://api.elevenlabs.io/v1/history/${encodeURIComponent(clip)}`, {
      method: "DELETE",
      headers: { "xi-api-key": key },
      signal: AbortSignal.timeout(UPSTREAM_MS),
    });
    if (res.ok) return;
    if (res.status !== 404) break;
  }
  logger.warn("mira voice: a clip stayed in the speech service's history");
}
