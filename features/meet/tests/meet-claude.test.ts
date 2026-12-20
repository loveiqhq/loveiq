import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { afterEach, describe, expect, it, vi } from "vitest";

const spawn = vi.fn();
vi.mock("node:child_process", () => ({ spawn: (...args: unknown[]) => spawn(...args) }));

import { userMessage, createClaudeSession, parseStreamLine } from "@features/meet/server/claude";

/** A stand-in for the claude binary: reads stream-json turns, answers with scripted lines. */
function fakeCli(answers: ((turn: string) => string[])[]) {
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
  child.stdin.on("data", (d: Buffer) => {
    buf += d.toString();
    let i: number;
    while ((i = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, i);
      buf = buf.slice(i + 1);
      const text = JSON.parse(line).message.content[0].text as string;
      const script = answers[turn++];
      setTimeout(() => script?.(text).forEach((l) => child.stdout.write(l + "\n")), 1);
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
