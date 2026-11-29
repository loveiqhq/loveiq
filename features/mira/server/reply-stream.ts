import { scheduleAfterResponse } from "@shared/http/after-response";
import logger from "@shared/observability/logger";
import type { ModelResult } from "./model";

/**
 * Mira's reply sent as it is written (29 Nov 2026), for the chat route when the page asks for it
 * (`stream: true`): server-sent events, `delta` with the words that may be shown so far (or
 * `replace`, when what may be shown changed), then `done` with exactly what the JSON answer
 * holds, its status included. The reply that counts is `done`'s: it may differ from the words
 * streamed (a declined reply, an under-18 stop, a crisis with no words of its own).
 *
 * Stop (the page goes away mid-reply): the model writes on after the response (its last words
 * cost little), so every check the route makes runs on all she wrote; only the words the person
 * saw are kept as her reply (`stopped`), and nothing is kept when her reply didn't finish.
 */

/** The route's answer, the same whether the reply is sent whole or streamed. */
export type Finished = { status: number; body: Record<string, unknown> };

/**
 * What of a reply being written may be shown yet: the text before any marker (each starts with
 * "[[", and the model writes them last) and before a Sources line, with a last line that may
 * still become one held back, as is a word still being written (words arrive whole). Without the
 * markdown bold the chat never shows, and with parseReply's spacing.
 */
export function visibleSoFar(raw: string): string {
  let text = raw;
  const marker = text.indexOf("[[");
  if (marker >= 0) text = text.slice(0, marker);
  const lines = text.split("\n");
  const sources = lines.findIndex((line) => /^\s*sources?\s*:/i.test(line));
  if (sources >= 0) {
    text = lines.slice(0, sources).join("\n");
  } else {
    const last = (lines.at(-1) ?? "").trimStart().toLowerCase();
    text =
      last && "sources:".startsWith(last)
        ? lines.slice(0, -1).join("\n")
        : text.replace(/\S+$/, "");
  }
  return text
    .replace(/\*\*|__/g, "")
    .replace(/[ \t]+$/gm, "")
    .replace(/\n{3,}/g, "\n\n")
    .replace(/\s+$/, "");
}

export function streamReply(o: {
  /** The request's own: it aborts when the page goes away. */
  signal: AbortSignal;
  run: (onText: (piece: string) => void, signal: AbortSignal) => Promise<ModelResult>;
  /** `seen`: on Stop, the words the person saw, kept as her reply. */
  finish: (result: ModelResult, stopped?: boolean, seen?: string) => Promise<Finished>;
}): Response {
  const encoder = new TextEncoder();
  const upstream = new AbortController();
  let raw = "";
  let shown = "";
  let settled = false; // the reply is being finished: a Stop now changes nothing
  let stopped = false;
  let running: Promise<ModelResult> | null = null;
  const stop = () => {
    if (settled || stopped) return;
    stopped = true;
    const seen = shown;
    if (!seen.trim() || !running) {
      upstream.abort(); // nothing shown: nothing to keep
      return;
    }
    // All she writes goes through the route's checks (an under-18 stop, a crisis, a refusal),
    // never only the words shown, which leave them out (security review, 29 Nov 2026).
    const whole = running;
    scheduleAfterResponse("mira-stopped-reply", async () => {
      const result = await whole;
      if (result.ok) await o.finish(result, true, seen);
    });
  };
  o.signal.addEventListener("abort", stop, { once: true });

  const body = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (event: string, data: unknown) => {
        try {
          controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
        } catch {
          stop(); // the page went away
        }
      };
      running = o
        .run((piece) => {
          if (stopped) return;
          raw += piece;
          const next = visibleSoFar(raw);
          if (next === shown) return;
          if (next.startsWith(shown)) send("delta", { t: next.slice(shown.length) });
          else send("replace", { t: next });
          shown = next;
        }, upstream.signal)
        .catch((): ModelResult => ({ ok: false, reason: "error" }));
      const result = await running;
      if (stopped) {
        try {
          controller.close();
        } catch {
          // Already gone with the page.
        }
        return;
      }
      settled = true;
      let done: Finished;
      try {
        done = await o.finish(result);
      } catch (err) {
        logger.error({ err }, "mira: a streamed reply could not be finished");
        done = { status: 500, body: { error: "Mira couldn't answer just now. Please try again." } };
      }
      send("done", { ...done.body, status: done.status });
      try {
        controller.close();
      } catch {
        // Already gone with the page.
      }
    },
    cancel() {
      stop();
    },
  });
  return new Response(body, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      "X-Accel-Buffering": "no",
    },
  });
}
