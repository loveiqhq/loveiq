import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { afterEach, describe, expect, it, vi } from "vitest";

const spawn = vi.fn();
vi.mock("node:child_process", () => ({ spawn: (...args: unknown[]) => spawn(...args) }));

import { userMessage, createClaudeSession, parseStreamLine } from "@features/meet/server/claude";

/** A stand-in for the claude binary: reads stream-json turns, answers with scripted lines. */
function fakeCli(
  answers: ((turn: string) => string[])[],
  { delays = [] as number[], stops = true } = {}
) {
  const child = new EventEmitter() as EventEmitter & {
    stdin: PassThrough;
    stdout: PassThrough;
    kill: () => void;
  };
  child.stdin = new PassThrough();
  child.stdout = new PassThrough();
  child.kill = vi.fn(() => child.emit("close", 143));
  let turn = 0;
  let buf = "";
  const asked: string[] = [];
  let answering: NodeJS.Timeout | undefined;
  // one turn at a time, as the real binary: the next is read when this one has ended
  const nextTurn = () => {
    if (answering || !asked.length) return;
    const text = asked.shift()!;
    const n = turn++;
    answering = setTimeout(() => {
      const lines = answers[n]?.(text) ?? [];
      lines.forEach((l) => child.stdout.write(l + "\n"));
      if (!lines.some((l) => parseStreamLine(l)?.kind === "result")) return;
      answering = undefined;
      nextTurn();
    }, delays[n] ?? 1);
  };
  child.stdin.on("data", (d: Buffer) => {
    buf += d.toString();
    let i: number;
    while ((i = buf.indexOf("\n")) >= 0) {
      const line = JSON.parse(buf.slice(0, i));
      buf = buf.slice(i + 1);
      // told to stop: the turn ends there and then, as the real binary's does (22 Dec)
      if (line.request?.subtype !== "interrupt") asked.push(line.message.content[0].text);
      else if (stops) {
        clearTimeout(answering);
        answering = undefined;
        child.stdout.write(result("", true) + "\n");
      }
      nextTurn();
    }
  });
  return child;
}
const delta = (t: string) =>
  JSON.stringify({
    type: "stream_event",
    event: { type: "content_block_delta", delta: { type: "text_delta", text: t } },
  });
const result = (t: string, isError = false) =>
  JSON.stringify({ type: "result", subtype: "success", is_error: isError, result: t });

afterEach(() => spawn.mockReset());

describe("meet claude: one live Claude Code session per meeting", () => {
  it("reads the stream: text pieces, tool calls and the final result", () => {
    expect(parseStreamLine(delta("Hi"))).toEqual({ kind: "text", text: "Hi" });
    expect(
      parseStreamLine(
        JSON.stringify({
          type: "stream_event",
          event: {
            type: "content_block_start",
            content_block: { type: "tool_use", name: "mcp__meet__brain_search" },
          },
        })
      )
    ).toEqual({ kind: "tool", name: "mcp__meet__brain_search" });
    expect(parseStreamLine(result("Hi there"))).toEqual({
      kind: "result",
      text: "Hi there",
      isError: false,
    });
    expect(parseStreamLine(result("weekly limit", true))).toEqual({
      kind: "result",
      text: "weekly limit",
      isError: true,
    });
    expect(parseStreamLine("not json")).toBeNull();
  });

  it("streams an answer as it is written and runs on the subscription token only", async () => {
    spawn.mockImplementation(() =>
      fakeCli([() => [delta("Paris"), delta(" it is."), result("Paris it is.")]])
    );
    const session = createClaudeSession({
      systemPrompt: "Be brief.",
      env: { PATH: "/bin", HOME: "/h", CLAUDE_CODE_OAUTH_TOKEN: "oat", LOVEIQ_MCP_TOKEN: "secret" },
    });
    const pieces: string[] = [];
    const answer = await session.ask("Capital of France?", (t) => pieces.push(t));
    expect(pieces).toEqual(["Paris", " it is."]);
    expect(answer).toMatchObject({ text: "Paris it is.", isError: false });
    const [bin, args, opts] = spawn.mock.calls[0] as [
      string,
      string[],
      { env: Record<string, string> },
    ];
    expect(bin).toBe("claude");
    expect(args).toEqual(
      expect.arrayContaining([
        "-p",
        "--input-format",
        "stream-json",
        "--output-format",
        "stream-json",
        "--include-partial-messages",
        "--strict-mcp-config",
        "--no-session-persistence",
      ])
    );
    expect(args[args.indexOf("--tools") + 1]).toBe("");
    expect(args[args.indexOf("--system-prompt") + 1]).toBe("Be brief.");
    expect(opts.env.CLAUDE_CODE_OAUTH_TOKEN).toBe("oat");
    expect(opts.env.LOVEIQ_MCP_TOKEN).toBeUndefined();
    session.close();
  });

  it("answers questions one at a time, in the order they were asked", async () => {
    spawn.mockImplementation(() => fakeCli([(q) => [result("A:" + q)], (q) => [result("B:" + q)]]));
    const session = createClaudeSession({ systemPrompt: "x", env: {} });
    const [a, b] = await Promise.all([session.ask("one"), session.ask("two")]);
    expect([a.text, b.text]).toEqual(["A:one", "B:two"]);
    expect(spawn).toHaveBeenCalledTimes(1);
    session.close();
  });

  it("reports a crash as an error and starts a fresh session for the next question", async () => {
    const first = fakeCli([() => []]);
    spawn
      .mockImplementationOnce(() => first)
      .mockImplementationOnce(() => fakeCli([() => [result("back")]]));
    const session = createClaudeSession({ systemPrompt: "x", env: {} });
    const pending = session.ask("hello");
    setTimeout(() => first.emit("close", 1), 5);
    expect(await pending).toMatchObject({ isError: true });
    expect((await session.ask("again")).text).toBe("back");
    expect(spawn).toHaveBeenCalledTimes(2);
    session.close();
  });
});

describe("meet claude: an answer nobody waits for any more (22 Dec)", () => {
  it("stops it, and the next question gets its own answer from the same session", async () => {
    spawn.mockImplementation(() =>
      fakeCli([() => [delta("Once upon")], () => [delta("Hello"), result("Hello")]])
    );
    const session = createClaudeSession({ systemPrompt: "x", env: {} });
    const stop = new AbortController();
    const heard: string[] = [];
    const first = session.ask("a long story", undefined, undefined, stop.signal);
    const second = session.ask("hello", (t) => heard.push(t));
    setTimeout(() => stop.abort(), 10);
    expect((await first).isError).toBe(true);
    expect((await second).text).toBe("Hello");
    expect(heard).toEqual(["Hello"]);
    expect(spawn).toHaveBeenCalledTimes(1);
    session.close();
  });

  it("does not ask one that was dropped while it waited its turn", async () => {
    spawn.mockImplementation(() => fakeCli([(q) => [result("A:" + q)], (q) => [result("B:" + q)]]));
    const session = createClaudeSession({ systemPrompt: "x", env: {} });
    const stop = new AbortController();
    const first = session.ask("one");
    const dropped = session.ask("two", undefined, undefined, stop.signal);
    const third = session.ask("three");
    stop.abort();
    expect((await dropped).isError).toBe(true);
    expect([(await first).text, (await third).text]).toEqual(["A:one", "B:three"]);
    session.close();
  });

  it("never gives a late answer to the question after it", async () => {
    spawn.mockImplementation(() =>
      fakeCli([(q) => [delta("late"), result("A:" + q)], (q) => [result("B:" + q)]], {
        delays: [80],
      })
    );
    const session = createClaudeSession({ systemPrompt: "x", env: {}, timeoutMs: 50 });
    const heard: string[] = [];
    expect((await session.ask("one")).text).toBe("no answer in time");
    expect((await session.ask("two", (t) => heard.push(t))).text).toBe("B:two");
    expect(heard).toEqual([]);
    session.close();
  });

  it("starts a fresh session when the old one will not stop", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const children = [
        fakeCli([() => []], { stops: false }),
        fakeCli([(q) => [result("B:" + q)]]),
      ];
      spawn.mockImplementation(() => children.shift());
      const session = createClaudeSession({ systemPrompt: "x", env: {}, timeoutMs: 1_000 });
      const first = session.ask("one");
      const second = session.ask("two");
      await vi.advanceTimersByTimeAsync(1_000);
      expect((await first).text).toBe("no answer in time");
      await vi.advanceTimersByTimeAsync(2_500);
      expect((await second).text).toBe("B:two");
      session.close();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('meet claude: told to forget ("Jarvis, strike that", 24 Dec)', () => {
  it("asks the next question in a fresh session", async () => {
    const children = [fakeCli([(q) => [result("A:" + q)]]), fakeCli([(q) => [result("B:" + q)]])];
    const old = children[0]!;
    spawn.mockImplementation(() => children.shift());
    const session = createClaudeSession({ systemPrompt: "x", env: {} });
    await session.ask("one");
    session.forget();
    expect(old.kill).toHaveBeenCalled();
    expect((await session.ask("two")).text).toBe("B:two");
    session.close();
  });

  it("finishes the answer being written, drops what waited, and only then starts afresh", async () => {
    const children = [
      fakeCli([(q) => [result("A:" + q)]], { delays: [20] }),
      fakeCli([(q) => [result("B:" + q)]]),
    ];
    const old = children[0]!;
    spawn.mockImplementation(() => children.shift());
    const session = createClaudeSession({ systemPrompt: "x", env: {} });
    const first = session.ask("one");
    const waiting = session.ask("two");
    session.forget();
    const next = session.ask("three");
    expect(await waiting).toMatchObject({ text: "dropped", isError: true });
    expect(old.kill).not.toHaveBeenCalled();
    expect((await first).text).toBe("A:one");
    expect((await next).text).toBe("B:three");
    expect(old.kill).toHaveBeenCalled();
    session.close();
  });
});

describe("meet claude: a picture with the question", () => {
  it("sends a shared-screen picture before the text, as base64 JPEG", () => {
    const line = JSON.parse(userMessage("Is the number on this slide right?", ["AAAA"])) as {
      message: {
        content: { type: string; source?: { media_type: string; data: string }; text?: string }[];
      };
    };
    expect(line.message.content).toEqual([
      { type: "image", source: { type: "base64", media_type: "image/jpeg", data: "AAAA" } },
      { type: "text", text: "Is the number on this slide right?" },
    ]);
    expect(JSON.parse(userMessage("Hi")).message.content).toEqual([{ type: "text", text: "Hi" }]);
  });
});

describe("meet claude: another seat when one is used up (20 Dec)", () => {
  it("asks the same question again on the next seat", async () => {
    const children = [
      fakeCli([() => [result("You've hit your weekly limit · resets Dec 24 at 9pm", true)]]),
      fakeCli([() => [delta("OK from B"), result("OK from B")]]),
    ];
    spawn.mockImplementation(() => children.shift());
    const s = createClaudeSession({
      systemPrompt: "x",
      env: { CLAUDE_CODE_OAUTH_TOKEN: "A" },
      seats: ["B"],
    });
    const a = await s.ask("hello");
    expect(a).toMatchObject({ text: "OK from B", isError: false });
    expect(
      (spawn.mock.calls[1]![2] as { env: NodeJS.ProcessEnv }).env.CLAUDE_CODE_OAUTH_TOKEN
    ).toBe("B");
    s.close();
  });

  it("gives the limit back when every seat is used up", async () => {
    const children = [
      fakeCli([() => [result("You've hit your weekly limit", true)]]),
      fakeCli([() => [result("You've hit your weekly limit", true)]]),
    ];
    spawn.mockImplementation(() => children.shift());
    const s = createClaudeSession({
      systemPrompt: "x",
      env: { CLAUDE_CODE_OAUTH_TOKEN: "A" },
      seats: ["B"],
    });
    const a = await s.ask("hello");
    expect(a.isError).toBe(true);
    expect(a.text).toMatch(/limit/);
    s.close();
  });
});
