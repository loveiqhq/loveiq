import { fetchWithTimeout } from "@shared/http/fetch-with-timeout";
import logger from "@shared/observability/logger";
import { serverEvents } from "../sse";
import { alertBudgetUsedUp, recordUsage, type Usage } from "./alerts";
import {
  DEFAULT_FALLBACK_MODEL,
  DEFAULT_MODEL,
  MODEL_BUDGET_MS,
  MODEL_EFFORT,
  MODEL_FIRST_TRY_MS,
  MODEL_MAX_TOKENS,
} from "./config";

/**
 * One reply from Mira's model: Anthropic's Messages API, one POST, no SDK (the same choice as
 * the brain's `features/brain/server/llm.ts`). Model-agnostic in the way the team asked for:
 * MIRA_LLM_MODEL names any Claude model without a deploy.
 *
 * The stable instructions (rules, voice, evidence cards) go first and are cached for an hour
 * (beta traffic is often more than 5 minutes apart), so each message pays a fraction for them;
 * the person's own context (style, name, result) follows, uncached. When the main model is down
 * (overloaded, rate limited, failing, unreachable or slower than MODEL_FIRST_TRY_MS) the fallback
 * model answers instead, within MODEL_BUDGET_MS for both. On models that support it, a safety
 * decline is retried server-side on another model; a decline that stands comes back as `refused`.
 * When the AI budget is used up (`budget_exhausted`) the team is alerted and no fallback is tried;
 * every reply's token use is counted for the month's budget alerts (alerts.ts).
 *
 * Never logs the key, the prompt or the conversation: they hold what people say about their
 * sex lives.
 */

export type MiraTurn = { role: "user" | "assistant"; content: string };

export type ModelResult =
  /** `category`: the safety classifier's reason for a refusal ("general_harms"…), when given. */
  | { ok: true; text: string; refused: boolean; category?: string }
  | {
      ok: false;
      reason: "unconfigured" | "rate_limited" | "overloaded" | "budget_exhausted" | "error";
    };

/** Anthropic's API, or MIRA_LLM_BASE_URL (a gateway, or a stand-in model for a local walk). */
function apiUrl(): string {
  const base =
    process.env.MIRA_LLM_BASE_URL?.trim().replace(/\/+$/, "") || "https://api.anthropic.com";
  return `${base}/v1/messages`;
}

export function isModelConfigured(): boolean {
  return Boolean(process.env.MIRA_LLM_KEY);
}

export function modelName(): string {
  return process.env.MIRA_LLM_MODEL?.trim() || DEFAULT_MODEL;
}

/** The model that answers when the main one is down (overloaded, rate limited, failing, slow). */
export function fallbackModelName(): string {
  return process.env.MIRA_LLM_FALLBACK_MODEL?.trim() || DEFAULT_FALLBACK_MODEL;
}

/**
 * Server-side refusal fallbacks exist for Opus 5 and Fable 5 models; Haiku 5.5 rejects the
 * parameter, so it is sent only where it is known to work.
 */
export function hasServerFallback(model: string): boolean {
  return /^claude-(opus|fable)-5/.test(model);
}

type ContentBlock = { type: string; text?: string };
type Attempt = ModelResult & { retry?: boolean };
type ApiError = { error?: { type?: string; message?: string; details?: { error_code?: string } } };

/**
 * Anthropic's answers when the money is used up (platform.claude.com/docs/en/api/errors and
 * /api/rate-limits, read 20 Nov 2026): a spend limit set on the organisation or the workspace is
 * a 400 invalid_request_error "You have reached your specified (workspace) API usage limits",
 * the usage tier's monthly cap a 429 with error.details.error_code "enforced_spend_limit_reached"
 * (no retry-after), no credit left "Your credit balance is too low", a billing problem a 402
 * billing_error. Each message says when access resumes.
 */
export function isBudgetExhausted(status: number, body: ApiError): boolean {
  const e = body.error;
  return (
    status === 402 ||
    e?.type === "billing_error" ||
    e?.details?.error_code === "enforced_spend_limit_reached" ||
    /reached your (specified )?(workspace )?API usage limits|credit balance is too low/i.test(
      e?.message ?? ""
    )
  );
}

/** The Messages API request for one reply: the cached rules first, then the person's context. */
function requestFor(
  key: string,
  model: string,
  stable: string,
  personal: string,
  turns: MiraTurn[],
  stream = false
) {
  const serverFallback = hasServerFallback(model);
  return {
    method: "POST",
    headers: {
      "x-api-key": key,
      "anthropic-version": "2023-06-01",
      ...(serverFallback ? { "anthropic-beta": "server-side-fallback-2026-07-01" } : {}),
      "content-type": "application/json",
    },
    body: JSON.stringify({
      model,
      max_tokens: MODEL_MAX_TOKENS,
      system: [
        { type: "text", text: stable, cache_control: { type: "ephemeral", ttl: "1h" } },
        { type: "text", text: personal },
      ],
      messages: turns,
      output_config: { effort: MODEL_EFFORT },
      ...(serverFallback ? { fallbacks: "default" } : {}),
      ...(stream ? { stream: true } : {}),
    }),
  };
}

/** A call the API answered with an error, and whether the other model is worth a try. */
async function failure(res: Response, model: string): Promise<Attempt> {
  const body = (await res.json().catch(() => ({}))) as ApiError;
  // The fallback model bills the same workspace, so it is not tried.
  if (isBudgetExhausted(res.status, body)) {
    logger.warn({ status: res.status, model }, "mira: the AI budget is used up");
    alertBudgetUsedUp(body.error?.message || `HTTP ${res.status}`);
    return { ok: false, reason: "budget_exhausted", retry: false };
  }
  // Each model has its own rate limit, so a 429 is worth one try on the other model.
  if (res.status === 429) return { ok: false, reason: "rate_limited", retry: true };
  if (res.status === 529 || res.status === 503)
    return { ok: false, reason: "overloaded", retry: true };
  logger.error(
    { status: res.status, type: body.error?.type, model },
    "mira: the model refused the call"
  );
  return { ok: false, reason: "error", retry: res.status >= 500 };
}

/** Only a refusal's category id, for the event log; never the explanation, which may quote the chat. */
const categoryOf = (refused: boolean, category: unknown) =>
  refused && typeof category === "string" && /^[a-z_]{1,40}$/.test(category) ? { category } : {};

async function callModel(
  key: string,
  model: string,
  stable: string,
  personal: string,
  turns: MiraTurn[],
  timeoutMs: number
): Promise<Attempt> {
  let res: Response;
  try {
    res = await fetchWithTimeout(apiUrl(), {
      ...requestFor(key, model, stable, personal, turns),
      timeoutMs,
    });
  } catch (err) {
    logger.error({ err: (err as Error)?.name, model }, "mira: the model request failed");
    return { ok: false, reason: "error", retry: true };
  }
  if (!res.ok) return failure(res, model);

  const data = (await res.json().catch(() => null)) as {
    content?: ContentBlock[];
    stop_reason?: string;
    stop_details?: { category?: unknown } | null;
    usage?: Usage;
  } | null;
  if (!data) return { ok: false, reason: "error", retry: true };
  // Every reply is billed, a refused one too: counted for the month's budget alerts.
  if (data.usage) recordUsage(model, data.usage);

  const text = (data.content ?? [])
    .filter((b) => b.type === "text" && typeof b.text === "string")
    .map((b) => b.text)
    .join("")
    .trim();
  const refused = data.stop_reason === "refusal";
  return { ok: true, text, refused, ...categoryOf(refused, data.stop_details?.category) };
}

type StreamEventData = {
  type?: string;
  message?: { usage?: Usage };
  delta?: {
    type?: string;
    text?: string;
    stop_reason?: string;
    stop_details?: { category?: unknown };
  };
  usage?: Usage;
  error?: { type?: string };
};

/**
 * One streamed reply (29 Nov 2026): each piece of text goes to `onText` as it is written. Its
 * first words must come within `firstMs` and the whole reply by `deadline`; a call that fails
 * before any words may go to the other model, one that fails after them can't (what was said is
 * not finished). A refusal mid-reply comes back `refused`, its words to be dropped; with the
 * server-side fallback the other model goes on from them instead, in the same stream.
 */
async function streamOnce(
  key: string,
  model: string,
  stable: string,
  personal: string,
  turns: MiraTurn[],
  firstMs: number,
  deadline: number,
  onText: (piece: string) => void,
  signal?: AbortSignal
): Promise<Attempt> {
  const stop = new AbortController();
  const quit = () => stop.abort();
  signal?.addEventListener("abort", quit, { once: true });
  let wrote = false;
  const firstTimer = setTimeout(
    () => {
      if (!wrote) stop.abort();
    },
    Math.max(0, firstMs)
  );
  const endTimer = setTimeout(quit, Math.max(0, deadline - Date.now()));
  try {
    let res: Response;
    try {
      res = await fetch(apiUrl(), {
        ...requestFor(key, model, stable, personal, turns, true),
        signal: stop.signal,
      });
    } catch (err) {
      logger.error({ err: (err as Error)?.name, model }, "mira: the model request failed");
      return { ok: false, reason: "error", retry: !signal?.aborted };
    }
    if (!res.ok) return failure(res, model);
    if (!res.body) return { ok: false, reason: "error", retry: true };

    let text = "";
    let stopReason: string | undefined;
    let category: unknown;
    let usage: Usage | undefined;
    try {
      for await (const { data } of serverEvents(res.body)) {
        const e = data as StreamEventData;
        if (e.type === "message_start") usage = { ...e.message?.usage };
        else if (e.type === "content_block_delta" && e.delta?.type === "text_delta") {
          const piece = e.delta.text ?? "";
          if (!piece) continue;
          text += piece;
          wrote = true;
          onText(piece);
        } else if (e.type === "message_delta") {
          stopReason = e.delta?.stop_reason ?? stopReason;
          category = e.delta?.stop_details?.category ?? category;
          if (e.usage) usage = { ...usage, ...e.usage };
        } else if (e.type === "error") {
          const overloaded = e.error?.type === "overloaded_error";
          return { ok: false, reason: overloaded ? "overloaded" : "error", retry: !wrote };
        }
      }
    } catch (err) {
      // Stopped by the person, past the deadline, or the connection dropped.
      if (!signal?.aborted) {
        logger.error({ err: (err as Error)?.name, model }, "mira: the model stream broke");
      }
      return { ok: false, reason: "error", retry: !wrote && !signal?.aborted };
    }
    // Every reply is billed, a refused one too: counted for the month's budget alerts.
    if (usage) recordUsage(model, usage);
    const refused = stopReason === "refusal";
    return { ok: true, text: text.trim(), refused, ...categoryOf(refused, category) };
  } finally {
    clearTimeout(firstTimer);
    clearTimeout(endTimer);
    signal?.removeEventListener("abort", quit);
  }
}

export async function askModel(
  stable: string,
  personal: string,
  turns: MiraTurn[],
  /** The latest moment the answer may come (ms); the caller's own time limit, when it has one. */
  until?: number,
  /** A coach's models (the coach studio); the defaults and MIRA_LLM_MODEL otherwise. */
  models?: { main: string; fallback: string }
): Promise<ModelResult> {
  const key = process.env.MIRA_LLM_KEY;
  if (!key) return { ok: false, reason: "unconfigured" };
  const deadline = Math.min(Date.now() + MODEL_BUDGET_MS, until ?? Infinity);
  if (deadline - Date.now() < 5_000) return { ok: false, reason: "error" };
  const main = models?.main ?? modelName();
  const first = await callModel(
    key,
    main,
    stable,
    personal,
    turns,
    Math.min(MODEL_FIRST_TRY_MS, deadline - Date.now())
  );
  const fallback = models?.fallback ?? fallbackModelName();
  if (first.ok || !first.retry || fallback === main) return strip(first);
  logger.warn(
    { model: main, fallback, reason: first.reason },
    "mira: the main model is down, answering with the fallback"
  );
  const left = deadline - Date.now();
  if (left < 3_000) return strip(first);
  return strip(await callModel(key, fallback, stable, personal, turns, left));
}

/**
 * askModel, streamed (29 Nov 2026): `onText` gets the reply as it is written. The fallback model
 * answers only when the main one fails before its first words; `signal` stops it (the person
 * pressed Stop or left).
 */
export async function streamModel(
  stable: string,
  personal: string,
  turns: MiraTurn[],
  until: number | undefined,
  onText: (piece: string) => void,
  signal?: AbortSignal,
  /** A coach's models (the coach studio); the defaults and MIRA_LLM_MODEL otherwise. */
  models?: { main: string; fallback: string }
): Promise<ModelResult> {
  const key = process.env.MIRA_LLM_KEY;
  if (!key) return { ok: false, reason: "unconfigured" };
  const deadline = Math.min(Date.now() + MODEL_BUDGET_MS, until ?? Infinity);
  if (deadline - Date.now() < 5_000) return { ok: false, reason: "error" };
  let wrote = false;
  const write = (piece: string) => {
    wrote = true;
    onText(piece);
  };
  const main = models?.main ?? modelName();
  const firstMs = Math.min(MODEL_FIRST_TRY_MS, deadline - Date.now());
  const first = await streamOnce(
    key,
    main,
    stable,
    personal,
    turns,
    firstMs,
    deadline,
    write,
    signal
  );
  const fallback = models?.fallback ?? fallbackModelName();
  if (first.ok || !first.retry || fallback === main || wrote || signal?.aborted)
    return strip(first);
  logger.warn(
    { model: main, fallback, reason: first.reason },
    "mira: the main model is down, answering with the fallback"
  );
  const left = deadline - Date.now();
  if (left < 3_000) return strip(first);
  return strip(
    await streamOnce(key, fallback, stable, personal, turns, left, deadline, write, signal)
  );
}

const TITLE_PROMPT =
  "Name this conversation for a list of chats. Reply with the title only: two to six words, in the language the person writes in, in sentence case (a capital on the first word and on names only, as in ‘Comparing myself at the gym’), with no quotes, emoji or full stop. Name the topic plainly and kindly. Never use a name, explicit or clinical sexual words, or words about crisis or self-harm.";

/**
 * A short name for a chat's list (29 Nov 2026), from the person's own words only (never Mira's),
 * by the fallback model, which is quick and cheap: null when it isn't switched on, slow or
 * unclear. chat-titles.ts cleanTitle checks what comes back.
 */
export async function askTitle(words: string): Promise<string | null> {
  const key = process.env.MIRA_LLM_KEY;
  if (!key) return null;
  const model = fallbackModelName();
  try {
    const res = await fetchWithTimeout(apiUrl(), {
      method: "POST",
      headers: {
        "x-api-key": key,
        "anthropic-version": "2023-06-01",
        "content-type": "application/json",
      },
      body: JSON.stringify({
        model,
        max_tokens: 24,
        system: TITLE_PROMPT,
        messages: [{ role: "user", content: words.slice(0, 1500) }],
      }),
      timeoutMs: 4_000,
    });
    if (!res.ok) return null;
    const data = (await res.json().catch(() => null)) as {
      content?: ContentBlock[];
      usage?: Usage;
    } | null;
    if (data?.usage) recordUsage(model, data.usage);
    const text = (data?.content ?? [])
      .filter((b) => b.type === "text" && typeof b.text === "string")
      .map((b) => b.text)
      .join("");
    return text || null;
  } catch {
    return null;
  }
}

/**
 * One short reply with its own model and settings, for callers outside Mira's chat (the Libido
 * Blueprint's survey follow-ups: AI Prompt · Final §2, claude-sonnet-4-6 at temperature 0.3). API
 * version 2023-06-01, which still takes a temperature. "" when it isn't switched on, slow, refused
 * or failing, so the caller moves on. Never logs the prompt or the person's words.
 */
export async function askOnce(opts: {
  model: string;
  system: string;
  user: string;
  maxTokens: number;
  temperature?: number;
  timeoutMs: number;
}): Promise<string> {
  const key = process.env.MIRA_LLM_KEY;
  if (!key) return "";
  try {
    const res = await fetchWithTimeout(apiUrl(), {
      method: "POST",
      headers: {
        "x-api-key": key,
        "anthropic-version": "2023-06-01",
        "content-type": "application/json",
      },
      body: JSON.stringify({
        model: opts.model,
        max_tokens: opts.maxTokens,
        ...(opts.temperature === undefined ? {} : { temperature: opts.temperature }),
        system: opts.system,
        messages: [{ role: "user", content: opts.user }],
      }),
      timeoutMs: opts.timeoutMs,
    });
    if (!res.ok) return "";
    const data = (await res.json().catch(() => null)) as {
      content?: ContentBlock[];
      usage?: Usage;
      stop_reason?: string;
    } | null;
    if (data?.usage) recordUsage(opts.model, data.usage);
    if (data?.stop_reason === "refusal") return "";
    return (data?.content ?? [])
      .filter((b) => b.type === "text" && typeof b.text === "string")
      .map((b) => b.text)
      .join("");
  } catch {
    return "";
  }
}

const FOLLOW_UP_PROMPT =
  "Below are a person's last message to their coach and the coach's reply. Suggest up to three short things the person might want to say next, written as the person (first person), in the language the person writes in, each under eight words, one per line, with no numbering, quotes or emoji. Plain and kind. Never words about crisis or self-harm, never explicit sexual words, never a name.";

/**
 * Up to three things the person might say next (29 Nov 2026), by the fallback model, quick and
 * cheap, from their message and Mira's reply: "" when it isn't switched on, slow or unclear.
 * chat-titles.ts cleanFollowUps checks what comes back.
 */
export async function askFollowUps(said: string, reply: string): Promise<string> {
  const key = process.env.MIRA_LLM_KEY;
  if (!key) return "";
  const model = fallbackModelName();
  try {
    const res = await fetchWithTimeout(apiUrl(), {
      method: "POST",
      headers: {
        "x-api-key": key,
        "anthropic-version": "2023-06-01",
        "content-type": "application/json",
      },
      body: JSON.stringify({
        model,
        max_tokens: 80,
        system: FOLLOW_UP_PROMPT,
        messages: [
          {
            role: "user",
            content: `Their message:\n${said.slice(0, 1500)}\n\nThe coach's reply:\n${reply.slice(0, 2500)}`,
          },
        ],
      }),
      timeoutMs: 4_000,
    });
    if (!res.ok) return "";
    const data = (await res.json().catch(() => null)) as {
      content?: ContentBlock[];
      usage?: Usage;
    } | null;
    if (data?.usage) recordUsage(model, data.usage);
    return (data?.content ?? [])
      .filter((b) => b.type === "text" && typeof b.text === "string")
      .map((b) => b.text)
      .join("");
  } catch {
    return "";
  }
}

function strip({ retry: _retry, ...result }: Attempt): ModelResult {
  return result as ModelResult;
}
