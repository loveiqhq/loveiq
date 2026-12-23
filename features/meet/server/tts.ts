/**
 * The bot's voice: ElevenLabs text to speech, streamed as 16-bit mono PCM at 24 kHz so the
 * first sound plays before the whole sentence is made. Flash is ElevenLabs' fastest model
 * (about 100 ms to first audio, their figure). Each clip is deleted from the account's
 * history once spoken, as Mira's voice does, so meeting answers are not kept there.
 */
export const SAMPLE_RATE = 24_000;
const API = "https://api.elevenlabs.io/v1";

export interface VoiceOptions {
  apiKey: string;
  voiceId: string;
  model?: string;
  /** The language to speak (ISO 639-1, e.g. "de"; "hr" for Bosnian), when it isn't left to the model. */
  languageCode?: string;
  fetchImpl?: typeof fetch;
}

export async function* speechStream(text: string, o: VoiceOptions): AsyncGenerator<Uint8Array> {
  const f = o.fetchImpl ?? fetch;
  const res = await f(`${API}/text-to-speech/${o.voiceId}/stream?output_format=pcm_24000`, {
    method: "POST",
    headers: { "xi-api-key": o.apiKey, "content-type": "application/json" },
    // no speed setting: slowing the voice down here made it choppy and robotic (16 Dec); the
    // calmer pace comes from how Jarvis phrases things
    body: JSON.stringify({
      text,
      model_id: o.model ?? "eleven_flash_v2_5",
      ...(o.languageCode ? { language_code: o.languageCode } : {}),
    }),
  });
  if (!res.ok || !res.body)
    throw new Error(
      `ElevenLabs text to speech: HTTP ${res.status} ${(await res.text().catch(() => "")).slice(0, 200)}`
    );
  let carry: Uint8Array | null = null;
  for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
    let bytes = chunk;
    if (carry) {
      bytes = new Uint8Array(carry.length + chunk.length);
      bytes.set(carry);
      bytes.set(chunk, carry.length);
      carry = null;
    }
    // PCM samples are two bytes; an odd chunk keeps its last byte for the next one.
    if (bytes.length % 2) {
      carry = bytes.slice(bytes.length - 1);
      bytes = bytes.slice(0, bytes.length - 1);
    }
    if (bytes.length) yield bytes;
  }
  const historyId = res.headers.get("history-item-id");
  if (historyId)
    void f(`${API}/history/${historyId}`, {
      method: "DELETE",
      headers: { "xi-api-key": o.apiKey },
    }).catch(() => {});
}
