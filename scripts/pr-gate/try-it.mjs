#!/usr/bin/env node
/**
 * PR gate, the tester's hands: one tool for Claude, over MCP on stdin and stdout. It runs a Playwright test on
 * the pull request's app, inside the box tester.mjs started, and answers with what the test printed and the
 * pictures it took. Nothing of this machine but the test's text goes in.
 *
 * USAGE  node scripts/pr-gate/try-it.mjs <container>   (started by Claude, see tester.mjs)
 */
import { spawnSync } from "node:child_process";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { BROWSER } from "./walk.mjs";

const PROJECTS = Object.keys(BROWSER);

const TOOL = {
  name: "try_it",
  description:
    "Runs one Playwright test file on the app of this pull request, which is already running at the config's baseURL. The file stands in e2e/, so it imports fixtures with ./fixtures/... Returns what the run printed (console.log in the test too) and the first two pictures saved as /tmp/shots/*.png. A run may take two minutes.",
  inputSchema: {
    type: "object",
    required: ["spec", "project"],
    properties: {
      spec: { type: "string", description: "the whole TypeScript test file" },
      project: { enum: PROJECTS, description: "the browser and device, from playwright.config.ts" },
    },
  },
};

let tries = 0;
function tryIt(box, { spec, project }) {
  if (!PROJECTS.includes(project)) throw new Error(`project must be one of ${PROJECTS.join(", ")}`);
  const docker = (args, input) =>
    spawnSync("docker", ["exec", "-i", box, ...args], {
      input,
      encoding: "utf8",
      timeout: 150_000,
      maxBuffer: 2 ** 26,
    });
  const name = `e2e/zz-try-${++tries}.spec.ts`;
  docker(["sh", "-c", `rm -rf /tmp/shots && mkdir -p /tmp/shots && cat > ${name}`], spec);
  // Stopped inside the box: what is stopped out here would run on in there.
  const run = docker([
    "timeout",
    "140",
    "npx",
    "playwright",
    "test",
    `--project=${project}`,
    "--reporter=line",
    "--retries=0",
    name,
  ]);
  docker(["rm", "-f", name]);
  const late = run.status === 124 ? "\nIt ran for more than two minutes and was stopped." : "";
  const said = `${run.stdout}${run.stderr}${late}`;
  const files = docker(["sh", "-c", "ls /tmp/shots/*.png 2>/dev/null | head -2"])
    .stdout.split("\n")
    .filter(Boolean);
  const pictures = files.map((file) => docker(["base64", "-w0", file]).stdout);
  return [
    { type: "text", text: said.slice(-8_000) || "It printed nothing." },
    ...pictures.map((data) => ({ type: "image", data, mimeType: "image/png" })),
  ];
}

/** One message of the protocol, answered. A notification gets no answer. */
export function answer({ id, method, params }, run) {
  if (id === undefined) return undefined;
  const reply = (result) => ({ jsonrpc: "2.0", id, result });
  if (method === "initialize")
    return reply({
      protocolVersion: params.protocolVersion,
      capabilities: { tools: {} },
      serverInfo: { name: "app", version: "1" },
    });
  if (method === "tools/list") return reply({ tools: [TOOL] });
  if (method === "ping") return reply({});
  if (method !== "tools/call")
    return { jsonrpc: "2.0", id, error: { code: -32601, message: "unknown method" } };
  try {
    return reply({ content: run(params.arguments) });
  } catch (error) {
    return reply({ isError: true, content: [{ type: "text", text: error.message }] });
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const box = process.argv[2];
  for await (const line of createInterface({ input: process.stdin })) {
    const said = line.trim() && answer(JSON.parse(line), (args) => tryIt(box, args));
    if (said) process.stdout.write(`${JSON.stringify(said)}\n`);
  }
}
