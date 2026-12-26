import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/**
 * One live Claude Code session per meeting, on the Team subscription.
 *
 * Same lane as the brain's nightly jobs (features/brain/server/llm.ts): the unmodified
 * `claude` binary, signed in with CLAUDE_CODE_OAUTH_TOKEN from `claude setup-token`.
 * Anthropic's terms allow that token only in the binary, so this is a subprocess, never
 * our own HTTP call. Unlike the nightly jobs the process stays up for the whole meeting
 * (`--input-format stream-json`), so each question costs one model call and no start-up:
 * measured 14 Dec 2026 with Haiku 5.5 at low effort, the first words came after about
 * 0.5 s once warm, 1.1 s cold. No built-in tools, no user settings, no MCP servers but
 * the ones this module is given, and an environment with nothing in it worth leaking.
 */
export type StreamEvent =
  | { kind: "text"; text: string }
  | { kind: "tool"; name: string }
  | { kind: "result"; text: string; isError: boolean };

export function parseStreamLine(line: string): StreamEvent | null {
  let j: {
    type?: string;
    is_error?: boolean;
    result?: unknown;
    event?: {
      type?: string;
      delta?: { type?: string; text?: string };
      content_block?: { type?: string; name?: string };
    };
  };
  try {
    j = JSON.parse(line);
  } catch {
    return null;
  }
  if (j.type === "result")
    return { kind: "result", text: String(j.result ?? ""), isError: j.is_error === true };
  if (j.type !== "stream_event") return null;
  if (j.event?.type === "content_block_delta" && j.event.delta?.type === "text_delta")
    return { kind: "text", text: j.event.delta.text ?? "" };
  if (j.event?.type === "content_block_start" && j.event.content_block?.type === "tool_use")
    return { kind: "tool", name: j.event.content_block.name ?? "" };
  return null;
}

/** What the child may see: enough to run and sign in, nothing else. */
const KEEP_ENV = [
  "PATH",
  "HOME",
  "TMPDIR",
  "LANG",
  "USER",
  "LOGNAME",
  "SHELL",
  "CLAUDE_CODE_OAUTH_TOKEN",
];

/** Ends the answer being written: the binary closes the turn about 10 ms later (tried 22 Dec). */
const INTERRUPT =
  JSON.stringify({
    type: "control_request",
    request_id: "stop",
    request: { subtype: "interrupt" },
  }) + "\n";
/** A session that has not stopped by then makes way for a fresh one. */
const STOP_GRACE_MS = 2_000;

/** A seat used up: its weekly or session limit, or a rate limit (20 Dec). */
const USED_UP = /hit your .*limit|usage limit|rate limit/i;

export interface ClaudeSessionOptions {
  systemPrompt: string;
  env: NodeJS.ProcessEnv;
  /** Other Claude seats (OAuth tokens) to move to, in order, when one is used up (20 Dec). */
  seats?: string[];
  binary?: string;
  model?: string;
  effort?: string;
  /** Path to an MCP config file; only its servers load. */
  mcpConfig?: string;
  /** Tools the model may call without asking (e.g. mcp__meet__brain_search). */
  allowedTools?: string[];
  timeoutMs?: number;
}

export interface Answer {
  text: string;
  isError: boolean;
  ms: number;
  firstTextMs: number | null;
}

export function createClaudeSession(o: ClaudeSessionOptions) {
  let child: ChildProcessWithoutNullStreams | null = null;
  let current: {
    text: string;
    images?: string[];
    onText?: (t: string) => void;
    resolve: (a: Answer) => void;
    started: number;
    first: number | null;
    timer: NodeJS.Timeout;
  } | null = null;
  const queue: {
    text: string;
    images?: string[];
    onText?: (t: string) => void;
    resolve: (a: Answer) => void;
  }[] = [];
  const cwd = mkdtempSync(join(tmpdir(), "jarvis-meet-"));

  const args = [
    "-p",
    "--input-format",
    "stream-json",
    "--output-format",
    "stream-json",
    "--verbose",
    "--include-partial-messages",
    "--model",
    o.model ?? "haiku",
    "--effort",
    o.effort ?? "low",
    "--tools",
    "",
    "--strict-mcp-config",
    ...(o.mcpConfig ? ["--mcp-config", o.mcpConfig] : []),
    ...(o.allowedTools?.length ? ["--allowedTools", o.allowedTools.join(",")] : []),
    "--permission-mode",
    "dontAsk",
    "--setting-sources",
    "project",
    "--disable-slash-commands",
    "--no-session-persistence",
    "--system-prompt",
    o.systemPrompt,
  ];
  const env = Object.fromEntries(
    KEEP_ENV.filter((k) => o.env[k]).map((k) => [k, o.env[k]])
  ) as NodeJS.ProcessEnv;
  // the seat it runs on first, then the others to move to when one is used up (20 Dec)
  const seats = [o.env.CLAUDE_CODE_OAUTH_TOKEN, ...(o.seats ?? [])].filter(
    (s, i, all): s is string => !!s && all.indexOf(s) === i
  );
  let seat = 0;

  /** Told to forget while an answer was being written: this process ends with that answer. */
  let stale = false;
  /** The question in hand again, on the next seat; false when there is none. */
  function moveSeat(): boolean {
    if (!current || seat + 1 >= seats.length) return false;
    seat++;
    env.CLAUDE_CODE_OAUTH_TOKEN = seats[seat];
    console.info(`claude: a seat is used up, moving to seat ${seat + 1} of ${seats.length}`);
    const c = current;
    current = null;
    clearTimeout(c.timer);
    queue.unshift({ text: c.text, images: c.images, onText: c.onText, resolve: c.resolve });
    const old = child;
    child = null;
    old?.kill("SIGTERM");
    next();
    return true;
  }

  /** The process ends; the next question starts one that knows nothing of what was said before. */
  function end() {
    const c = child;
    child = null;
    c?.kill("SIGTERM");
  }

  function dropWaiting() {
    for (const q of queue.splice(0))
      q.resolve({ text: "dropped", isError: true, ms: 0, firstTextMs: null });
  }

  function finish(a: Omit<Answer, "ms" | "firstTextMs">) {
    if (!current) return;
    const c = current;
    current = null;
    clearTimeout(c.timer);
    c.resolve({ ...a, ms: Date.now() - c.started, firstTextMs: c.first });
    if (stale) end();
    stale = false;
    next();
  }

  /**
   * Nobody waits for the answer being written any more: it is stopped, and the next question goes
   * out once it has ended. Sent at once, that question got the late answer, and every one after it
   * the answer before its own (22 Dec).
   */
  function giveUp(text: string) {
    if (!current) return;
    const c = current;
    clearTimeout(c.timer);
    c.resolve({ text, isError: true, ms: Date.now() - c.started, firstTextMs: c.first });
    current = {
      ...c,
      onText: undefined,
      resolve: () => {},
      timer: setTimeout(() => {
        const old = child;
        child = null;
        old?.kill("SIGTERM");
        finish({ text, isError: true });
      }, STOP_GRACE_MS),
    };
    child?.stdin.write(INTERRUPT);
  }

  function start() {
    const c = spawn(o.binary ?? "claude", args, {
      cwd,
      env,
      stdio: ["pipe", "pipe", "ignore"],
    }) as unknown as ChildProcessWithoutNullStreams;
    let buf = "";
    c.stdout.setEncoding?.("utf8");
    c.stdout.on("data", (d: string | Buffer) => {
      // a process left behind by a seat change says nothing more
      if (child !== c) return;
      buf += d.toString();
      let i: number;
      while ((i = buf.indexOf("\n")) >= 0) {
        const e = parseStreamLine(buf.slice(0, i));
        buf = buf.slice(i + 1);
        if (!e || !current) continue;
        if (e.kind === "text") {
          current.first ??= Date.now() - current.started;
          current.onText?.(e.text);
        } else if (e.kind === "result") {
          // used up: the same question on the next seat, and nothing more from this process
          if (e.isError && USED_UP.test(e.text) && moveSeat()) return;
          finish({ text: e.text, isError: e.isError });
        }
      }
    });
    c.on("close", () => {
      // a seat change or close() has already moved on from this process
      if (child !== c) return;
      child = null;
      finish({ text: "the Claude session ended", isError: true });
    });
    c.on("error", () => {
      if (child !== c) return;
      child = null;
      finish({ text: "the claude CLI did not start", isError: true });
    });
    c.stdin.on("error", () => {});
    return c;
  }

  function next() {
    if (current || queue.length === 0) return;
    const q = queue.shift()!;
    child ??= start();
    current = {
      text: q.text,
      images: q.images,
      onText: q.onText,
      resolve: q.resolve,
      started: Date.now(),
      first: null,
      timer: setTimeout(() => giveUp("no answer in time"), o.timeoutMs ?? 45_000),
    };
    child.stdin.write(userMessage(q.text, q.images));
  }

  return {
    /** `stop`: the answer is no longer needed, and is cut short (22 Dec). */
    ask(
      text: string,
      onText?: (t: string) => void,
      images?: string[],
      stop?: AbortSignal
    ): Promise<Answer> {
      return new Promise((resolve) => {
        const dropped = () => resolve({ text: "dropped", isError: true, ms: 0, firstTextMs: null });
        if (stop?.aborted) return dropped();
        queue.push({ text, images, onText, resolve });
        stop?.addEventListener("abort", () => {
          const waiting = queue.findIndex((q) => q.resolve === resolve);
          if (waiting >= 0) {
            queue.splice(waiting, 1);
            dropped();
          } else if (current?.resolve === resolve) giveUp("dropped");
        });
        next();
      });
    },
    /** Start the process now, so the first real question does not pay the start-up. */
    warm(): void {
      child ??= start();
    },
    /** "Strike that": what waits is dropped, and once the answer being written is out the next
     *  question goes to a fresh session (24 Dec). */
    forget(): void {
      dropWaiting();
      if (current) stale = true;
      else end();
    },
    close(): void {
      dropWaiting();
      end();
      finish({ text: "the Claude session ended", isError: true });
    },
  };
}

/** One turn of claude's stream-json input; images are base64 JPEGs (a shared screen), sent first. */
export function userMessage(text: string, images: string[] = []): string {
  const pictures = images.map((data) => ({
    type: "image",
    source: { type: "base64", media_type: "image/jpeg", data },
  }));
  return (
    JSON.stringify({
      type: "user",
      message: { role: "user", content: [...pictures, { type: "text", text }] },
    }) + "\n"
  );
}
