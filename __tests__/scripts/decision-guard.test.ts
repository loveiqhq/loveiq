import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type IncomingHttpHeaders, type Server } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { parse } from "yaml";

/**
 * The check, run for real on a merge commit, as the workflow runs it. A local server stands in
 * for the company brain and a small program named `claude` for Claude Code.
 *
 * The repository and its logs are public and the decisions are not, so a test compares
 * EVERYTHING the check printed: one word too many fails it.
 */
const BLUE = "2026-01-05-aaaaaaaaaa";
const OLD = "2026-01-04-bbbbbbbbbb";
const TEA = "2026-01-03-cccccccccc";
/** Made-up decisions, listed the way `browse_context` lists them (app/api/mcp/route.ts). */
const row = (id: string, text: string) =>
  `${id.slice(0, 10)}        [decision]  Decision: ${text}\n          id: decision/decision:${id}`;
const ROWS = [row(BLUE, "The button stays blue."), row(TEA, "Tea is served at four.")];
/** More than the hundred a page holds, BLUE and TEA last. */
const LONG = [
  ...Array.from({ length: 100 }, (_, i) =>
    row(`2026-02-01-${String(i).padStart(10, "0")}`, "Lamps are lit at dusk.")
  ),
  ...ROWS,
];

let dir: string;
let server: Server | undefined;
/** The headers of every request the brain got. */
let brainSaw: IncomingHttpHeaders[];

beforeEach(() => {
  brainSaw = [];
  dir = mkdtempSync(join(tmpdir(), "decision-guard-test-"));
});
afterEach(() => {
  server?.close();
  server = undefined;
  rmSync(dir, { recursive: true, force: true });
});

function put(root: string, files: Record<string, string>) {
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, name)), { recursive: true });
    writeFileSync(join(root, name), text);
  }
}

/** A repository on the merge of a pull request into a base that has moved on since. */
function pullRequest(files: Record<string, string>): string {
  const repo = join(dir, "repo");
  const env = {
    PATH: process.env.PATH ?? "",
    GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_AUTHOR_NAME: "Ana Test",
    GIT_AUTHOR_EMAIL: "ana@example.com",
    GIT_COMMITTER_NAME: "Ana Test",
    GIT_COMMITTER_EMAIL: "ana@example.com",
  } as Record<string, string> as NodeJS.ProcessEnv;
  const git = (...args: string[]) => execFileSync("git", args, { cwd: repo, env });
  const commit = (changed: Record<string, string>) => {
    put(repo, changed);
    git("add", "-A");
    git("commit", "-qm", "change");
  };
  mkdirSync(repo);
  git("init", "-q", "-b", "main");
  commit({ "button.css": "color: blue;\n" });
  git("checkout", "-qb", "feature");
  commit(files);
  git("checkout", "-q", "main");
  commit({ "elsewhere.txt": "merged by someone else meanwhile\n" });
  git("merge", "-q", "--no-ff", "-m", "merge", "feature");
  return repo;
}

/** The brain's side of `browse_context`: a page of the list per request. */
function brain(rows: string[], failsFrom: number): Promise<string> {
  return new Promise((done) => {
    server = createServer((req, res) => {
      let body = "";
      req.on("data", (c) => (body += c));
      req.on("end", () => {
        brainSaw.push(req.headers);
        if (req.headers.authorization !== "Bearer brain-token") {
          res.statusCode = 401;
          return res.end("The button stays blue.");
        }
        const { limit, offset } = JSON.parse(body).params.arguments;
        const page = rows.slice(offset, offset + limit);
        const text = page.length
          ? `${rows.length} records match (sources=decision).\n\n${page.join("\n")}\n\nOne line each.`
          : `There is no page at offset ${offset}.`;
        const isError = offset >= failsFrom;
        res.end(JSON.stringify({ result: { content: [{ type: "text", text }], isError } }));
      });
    }).listen(0, () => {
      const at = server!.address();
      done(`http://127.0.0.1:${typeof at === "object" && at ? at.port : 0}/api/mcp`);
    });
  });
}

/** Claude's side: it keeps what it was given in seen.json and prints what says.txt holds. */
const CLAUDE = `#!/usr/bin/env node
const { readFileSync, readdirSync, writeFileSync } = require("node:fs");
const here = require("node:path").dirname(process.argv[1]);
writeFileSync(here + "/seen.json", JSON.stringify({
  args: process.argv.slice(2), env: process.env, files: readdirSync("."), input: readFileSync(0, "utf8"),
}));
process.stderr.write("The button stays blue.");
process.stdout.write(readFileSync(here + "/says.txt", "utf8"));
process.exitCode = Number(readFileSync(here + "/exit.txt", "utf8"));
`;
const claudeSaw = () =>
  JSON.parse(readFileSync(join(dir, "bin/seen.json"), "utf8")) as {
    args: string[];
    env: Record<string, string>;
    files: string[];
    input: string;
  };
const FENCE = "```";
const answer = (checked: unknown) =>
  JSON.stringify({ is_error: false, result: JSON.stringify({ checked }) });

async function guard({
  files = { "button.css": "color: red;\n" } as Record<string, string>,
  rows = ROWS,
  brainFailsFrom = Infinity,
  says = answer([]),
  exit = 0,
  env = {} as Record<string, string>,
} = {}): Promise<string> {
  put(join(dir, "bin"), { "says.txt": says, "exit.txt": String(exit) });
  writeFileSync(join(dir, "bin/claude"), CLAUDE, { mode: 0o755 });
  const child = spawn(process.execPath, [resolve("scripts/decision-guard.mjs")], {
    cwd: pullRequest(files),
    env: {
      PATH: `${join(dir, "bin")}:${process.env.PATH}`,
      HOME: dir,
      BRAIN_MCP_URL: await brain(rows, brainFailsFrom),
      LOVEIQ_MCP_TOKEN: "brain-token",
      CLAUDE_CODE_OAUTH_TOKEN: "claude-token",
      ...env,
    } as Record<string, string> as NodeJS.ProcessEnv,
  });
  let out = "";
  child.stdout.on("data", (c) => (out += c));
  child.stderr.on("data", (c) => (out += c));
  const code = await new Promise((done) => child.on("close", done));
  expect(code, "it never blocks").toBe(0);
  return out;
}

const line = (level: string, text: string) => `::${level} title=Decision guard::${text}\n`;
const CHECKED = line(
  "notice",
  "Checked: found no recorded decision that this pull request breaks."
);
const breaks = (id: string) =>
  line(
    "warning",
    `This pull request may break the decision of ${id.slice(0, 10)}. Ask Jarvis for this id: decision:${id}`
  );

// The stand-in for Claude is a script without an extension, which Windows cannot start.
describe.skipIf(process.platform === "win32")("the decision guard", () => {
  it("warns with a broken decision's id and date, and not a word of what it says", async () => {
    const says = answer([
      { id: BLUE, why: "The button stays blue, and this turns it red.", breaks: "yes" },
      { id: TEA, why: "Tea is served at four, and this is about a button.", breaks: "no" },
    ]);
    expect(await guard({ says })).toBe(breaks(BLUE));
  });

  it("says it checked when no decision is broken", async () => {
    expect(await guard()).toBe(CHECKED);
  });

  it("lets only an offered id with a yes through, once, and drops all else Claude says", async () => {
    const says = answer([
      { id: "2026-01-01-dddddddddd", why: "never offered", breaks: "yes" },
      { id: `${BLUE}\n::error::The button stays blue`, why: "", breaks: "yes" },
      { id: "The button stays blue.", why: "", breaks: "yes" },
      { id: TEA, why: "", breaks: "maybe" },
      { id: BLUE, why: "", breaks: "yes" },
      { id: BLUE, why: "", breaks: "yes" },
    ]);
    expect(await guard({ says })).toBe(breaks(BLUE));
  });

  it("names five decisions at most, whatever a diff talks Claude into", async () => {
    const ids = Array.from({ length: 9 }, (_, i) => `2026-01-0${9 - i}-aaaaaaaaaa`);
    const rows = ids.map((id) => row(id, "The button stays blue."));
    const says = answer(ids.map((id) => ({ id, why: "", breaks: "yes" })));
    expect(await guard({ rows, says })).toBe(ids.slice(0, 5).map(breaks).join(""));
  });

  it("does not hold a pull request to a decision that a later one replaced", async () => {
    const replaced = row(OLD, "The button is green.").replace(
      "\n",
      `  (SUPERSEDED by decision/decision:${BLUE})\n`
    );
    const says = answer([{ id: OLD, why: "", breaks: "yes" }]);
    expect(await guard({ rows: [...ROWS, replaced], says })).toBe(CHECKED);
    expect(claudeSaw().input).toContain("The button stays blue.");
    expect(claudeSaw().input).not.toContain("The button is green.");
  });

  it("reads the whole list, not only its first page", async () => {
    const says = answer([{ id: BLUE, why: "", breaks: "yes" }]);
    expect(await guard({ rows: LONG, says })).toBe(breaks(BLUE));
    // "battery" keeps these reads out of the brain's count of what people ask it.
    expect(brainSaw[1]?.["x-loveiq-mcp-client"]).toBe("battery");
  });

  it("gives Claude the diff and the decisions only: no tool, no repository, no other secret", async () => {
    await guard({ env: { GITHUB_TOKEN: "github-token" } });
    const { args, env, files, input } = claudeSaw();
    expect(args[args.indexOf("--tools") + 1]).toBe("");
    expect(args).toContain("--strict-mcp-config");
    expect(files).toEqual([]);
    expect(env.CLAUDE_CODE_OAUTH_TOKEN).toBe("claude-token");
    expect(JSON.stringify(env)).not.toMatch(/brain-token|github-token/);
    expect(input).toContain(`${BLUE} | The button stays blue.`);
    expect(input).toContain("-color: blue;\n+color: red;");
    // What the base branch gained meanwhile is not this pull request's.
    expect(input).not.toContain("elsewhere");
  });

  it("asks nobody about lock files, images and tests, and says it checked nothing", async () => {
    const files = Object.fromEntries(
      [
        "package-lock.json",
        "infra/package-lock.json",
        "tools/yarn.lock",
        "public/a.png",
        "public/icons/b.svg",
        "__tests__/a.ts",
        "features/x/tests/b.tsx",
        "e2e/c.ts",
        "shared/d.test.ts",
        "e.spec.tsx",
      ].map((name) => [name, "The button is red now.\n"])
    );
    expect(await guard({ files })).toBe(
      line("notice", "Nothing to check: only lock files, images or tests changed.")
    );
    expect(brainSaw).toEqual([]);
  });

  it("leaves them out of a diff that changes more than that", async () => {
    await guard({ files: { "button.css": "color: red;\n", "button.test.ts": "expect red\n" } });
    expect(claudeSaw().input).toContain("+color: red;");
    expect(claudeSaw().input).not.toContain("expect red");
  });

  it("cuts a huge diff to its ceiling: the big file is cut, the small one stays whole", async () => {
    await guard({
      files: {
        "a-huge.txt": "one more line\n".repeat(20_000),
        "z-small.txt": "the small change\n",
      },
    });
    const { input } = claudeSaw();
    const diff = input.slice(input.indexOf("<<<DIFF\n") + 8, input.lastIndexOf("\nDIFF>>>"));
    expect(diff.length).toBeLessThanOrEqual(60_000);
    expect(diff).toContain("+one more line\n");
    expect(diff).toContain("\n[cut]\n");
    expect(diff).toContain("+the small change\n");
  });

  it.each(["LOVEIQ_MCP_TOKEN", "CLAUDE_CODE_OAUTH_TOKEN"])(
    "asks nobody without %s, as on a pull request from a fork or Dependabot, and says so",
    async (secret) => {
      expect(await guard({ env: { [secret]: "" } })).toBe(
        line(
          "notice",
          "Not checked: this run got no secrets, as with every pull request from a fork or Dependabot."
        )
      );
      expect(brainSaw).toEqual([]);
    }
  );

  it.each<[string, string, Parameters<typeof guard>[0]]>([
    ["the company brain", "is out of reach", { env: { BRAIN_MCP_URL: "http://127.0.0.1:9/" } }],
    ["the company brain", "refuses the token", { env: { LOVEIQ_MCP_TOKEN: "old-token" } }],
    ["the company brain", "lists no decision at all", { rows: [] }],
    ["the company brain", "fails halfway through the list", { rows: LONG, brainFailsFrom: 100 }],
    ["Claude", "is not installed", { env: { PATH: "/usr/bin:/bin" } }],
    ["Claude", "stops with an error", { exit: 1 }],
    [
      "Claude",
      "has hit its limit",
      { says: `{"is_error":true,"result":"{\\"type\\":\\"error\\"}"}` },
    ],
    ["Claude", "answers in prose", { says: `{"result":"The button stays blue, so {yes}."}` }],
  ])("passes and says it couldn't check when %s %s", async (who, _what, how) => {
    expect(await guard(how)).toBe(line("warning", `Couldn't check: no usable answer from ${who}.`));
  });

  it("reads an answer that Claude wraps in a code fence", async () => {
    const checked = [{ id: BLUE, why: "", breaks: "yes" }];
    const result = ["Here it is:", FENCE + "json", JSON.stringify({ checked }), FENCE].join("\n");
    expect(await guard({ says: JSON.stringify({ result }) })).toBe(breaks(BLUE));
  });

  it("never prints an id that isn't a date and a code, in case one ever says what was decided", async () => {
    const id = "2026-01-06-the-button-stays-blue";
    const says = answer([{ id, why: "", breaks: "yes" }]);
    expect(await guard({ rows: [row(id, "The button stays blue."), ...ROWS], says })).toBe(CHECKED);
  });
});

describe("the workflow that runs it", () => {
  const raw = readFileSync(resolve(".github/workflows/decision-guard.yml"), "utf8");
  const workflow = parse(raw);

  it("runs on pull_request and may only read; a newer push replaces the older run", () => {
    // Never pull_request_target: it would run beside a stranger's fork with our secrets.
    expect(workflow.on).toBe("pull_request");
    expect(workflow.permissions).toEqual({ contents: "read" });
    expect(workflow.concurrency["cancel-in-progress"]).toBe(true);
  });

  it("gives up on an install that fails or hangs, so the script can still say it couldn't check", () => {
    // npm waits five minutes for a silent registry, three times: longer than the job may run.
    expect(raw).toContain("run: timeout 120 npm install -g @anthropic-ai/claude-code || true\n");
  });

  it("hands the two secrets to the script's own step and to nothing else", () => {
    expect(workflow.jobs["decision-guard"].steps.at(-1)).toEqual({
      run: "node scripts/decision-guard.mjs",
      env: {
        LOVEIQ_MCP_TOKEN: "${{ secrets.LOVEIQ_MCP_TOKEN }}",
        CLAUDE_CODE_OAUTH_TOKEN: "${{ secrets.CLAUDE_CODE_OAUTH_TOKEN }}",
      },
    });
    expect(raw.match(/secrets\./g)).toHaveLength(2);
  });
});
