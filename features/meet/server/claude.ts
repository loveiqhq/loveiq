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

export interface ClaudeSessionOptions {
  systemPrompt: string;
  env: NodeJS.ProcessEnv;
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

  function finish(a: Omit<Answer, "ms" | "firstTextMs">) {
    if (!current) return;
    const c = current;
    current = null;
    clearTimeout(c.timer);
    c.resolve({ ...a, ms: Date.now() - c.started, firstTextMs: c.first });
    next();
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
          finish({ text: e.text, isError: e.isError });
        }
      }
    });
    c.on("close", () => {
      if (child === c) child = null;
      finish({ text: "the Claude session ended", isError: true });
    });
    c.on("error", () => {
      if (child === c) child = null;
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
      onText: q.onText,
      resolve: q.resolve,
      started: Date.now(),
      first: null,
      timer: setTimeout(
        () => finish({ text: "no answer in time", isError: true }),
        o.timeoutMs ?? 45_000
      ),
    };
    child.stdin.write(userMessage(q.text, q.images));
  }

  return {
    ask(text: string, onText?: (t: string) => void, images?: string[]): Promise<Answer> {
      return new Promise((resolve) => {
        queue.push({ text, images, onText, resolve });
        next();
      });
    },
    /** Start the process now, so the first real question does not pay the start-up. */
    warm(): void {
      child ??= start();
    },
    close(): void {
      const c = child;
      child = null;
      c?.kill("SIGTERM");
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
