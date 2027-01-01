#!/usr/bin/env node
/**
 * PR gate, the verdict: one comment on the pull request, always the same one, with what every lane found.
 * No AI here. IT ONLY WATCHES: it never fails a run, and the comment says so.
 *
 * USAGE  node scripts/pr-gate/verdict.mjs --lanes <folder of JSON files> --head <sha> [--pr <number>]
 */
import { execFileSync } from "node:child_process";
import { appendFileSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

/** Each lane, and the files its parts leave (the matrix in pr-gate.yml). */
const WALK = ["1", "2", "3"];
const LANES = {
  read: { name: "Claude read the code, twice", parts: [] },
  banner: { name: "Phone, cookie banner open", parts: WALK },
  small: { name: "Phone, 320px wide", parts: WALK },
  flat: { name: "Phone, held sideways", parts: WALK },
  zoom: { name: "Laptop, 200% zoom", parts: WALK },
  twice: { name: "Phone, every tap a double tap", parts: WALK },
};
const MARK = "<!-- pr-gate -->";

/** Findings quote code and a model's words: shown as code, no name is notified and no link or tag works. */
const asCode = (text) =>
  `\`${String(text)
    .replace(/[`\s]+/g, " ")
    .trim()}\``;
const asText = (text) =>
  String(text)
    .replace(/@/g, "(at)")
    .replace(/[<>[\]`|*_\s]+/g, " ")
    .trim();

/** A lane's parts as one. A part that left nothing could not run, which is never "nothing found". */
export function joined(parts) {
  const ran = parts.filter(Boolean);
  const all = (key) => ran.flatMap((part) => part[key] ?? []);
  const own = ran.find((part) => part.status !== "ok")?.status ?? "ok";
  const missing = ran.length
    ? `${parts.length - ran.length} of ${parts.length} parts could not run`
    : "could not run";
  const status = ran.length < parts.length ? missing : own;
  return { status, findings: all("findings"), unread: [...all("skipped"), ...all("cut")] };
}

/** The comment, from each lane's result. */
export function comment(lanes, head) {
  const all = Object.entries(LANES).map(([id, { name }]) => ({
    name,
    ...(lanes[id] ?? joined([undefined])),
  }));
  const rows = all.map(({ name, status, findings }) => {
    const found = findings.length ? `${findings.length} to look at` : "nothing found";
    return `| ${name} | ${status === "ok" ? found : `${asText(status)}, ${found}`} |`;
  });
  // The same problem on several screens is one line.
  const groups = new Map();
  for (const { name, findings } of all)
    for (const finding of findings) {
      const key = [finding.file, finding.claim].join();
      if (!groups.has(key)) groups.set(key, { ...finding, on: new Set() });
      groups.get(key).on.add(name);
    }
  const list = [...groups.values()].map(
    (f, n) =>
      `${n + 1}. **${asText(f.severity)}** ${asCode(`${f.file}:${f.line}`)} ${asText(f.claim)} (${[...f.on].join("; ")})\n   ${asCode(f.proof || "-")}`
  );
  const unread = all.flatMap((lane) => lane.unread);
  return [
    MARK,
    `**PR gate, only watching.** It blocks nothing yet. Checked at ${asCode(head.slice(0, 9))}.`,
    ["| Check | Result |", "| --- | --- |", ...rows].join("\n"),
    ...(list.length ? [list.join("\n")] : []),
    ...(unread.length ? [`Not read by Claude: ${unread.slice(0, 20).map(asCode).join(", ")}`] : []),
  ].join("\n\n");
}

/** One part's result. The walks run the pull request's code, so their files can hold anything. */
function part(path) {
  try {
    const result = JSON.parse(readFileSync(path, "utf8"));
    return Array.isArray(result.findings) ? result : undefined;
  } catch {
    return undefined;
  }
}

function main() {
  const options = Object.fromEntries(
    ["lanes", "head", "pr"].map((name) => [name, { type: "string" }])
  );
  const { lanes: folder, head, pr } = parseArgs({ options }).values;
  const files = (id, parts) =>
    parts.length ? parts.map((n) => `${id}-${n}.json`) : [`${id}.json`];
  const lanes = Object.fromEntries(
    Object.entries(LANES).map(([id, { parts }]) => [
      id,
      joined(files(id, parts).map((name) => part(join(folder, name)))),
    ])
  );
  const body = comment(lanes, head);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, body);
  if (!pr) return;
  const gh = (...args) => execFileSync("gh", ["api", ...args], { encoding: "utf8" });
  const thread = `repos/${process.env.GITHUB_REPOSITORY}/issues`;
  const own = `.[] | select(.user.login == "github-actions[bot]" and (.body | startswith("${MARK}"))) | .id`;
  const [id] = gh("--paginate", `${thread}/${pr}/comments`, "--jq", own).split("\n");
  if (id) gh("-X", "PATCH", `${thread}/comments/${id}`, "-f", `body=${body}`);
  else gh(`${thread}/${pr}/comments`, "-f", `body=${body}`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
