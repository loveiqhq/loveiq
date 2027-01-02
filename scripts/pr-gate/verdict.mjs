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
  read: { name: "Claude read the code", parts: [] },
  use: { name: "Claude used the app", parts: [] },
  banner: { name: "Phone, cookie banner open", parts: WALK },
  small: { name: "Phone, 320px wide", parts: WALK },
  flat: { name: "Phone, held sideways", parts: WALK },
  zoom: { name: "Laptop, 200% zoom", parts: WALK },
  twice: { name: "Phone, every tap a double tap", parts: WALK },
};
const MARK = "<!-- pr-gate -->";

/** Findings quote code and a model's words, so nobody is notified by them and no link, tag or number works. */
const brief = (text) => String(text).slice(0, 400);
const asCode = (text) =>
  `\`${brief(text)
    .replace(/[`\s]+/g, " ")
    .trim()}\``;
const asText = (text) =>
  brief(text)
    .replace(/@/g, "(at)")
    .replace(/#(?=\d)/g, "# ")
    .replace(/:\/\//g, ": //")
    .replace(/[<>[\]`|*_\s]+/g, " ")
    .trim();

/** A lane's parts as one. A part that left nothing could not run, which is never "nothing found". */
export function joined(parts) {
  const ran = parts.filter(Boolean);
  const all = (key) => ran.flatMap((part) => part[key] ?? []);
  const sum = (key) => ran.reduce((total, part) => total + (Number(part[key]) || 0), 0);
  const missing = parts.length - ran.length;
  const some = ran.length ? `${missing} of ${parts.length} parts could not run` : "could not run";
  const status = missing ? some : (ran.find((part) => part.status !== "ok")?.status ?? "ok");
  const counts = {
    ...{ tests: sum("ran"), stuck: sum("stuck") },
    ...{ screens: sum("screens"), unproven: sum("unproven") },
  };
  return { status, findings: all("findings"), cut: all("cut"), skipped: all("skipped"), ...counts };
}

/**
 * What the tester saw, as far as prove.mjs could repeat it. That job runs the pull request's code, so of its
 * answer only the words "new" and "old" count, one for each finding.
 */
export function proven({ status, opened = [], findings }, words) {
  const word = (n) => (Array.isArray(words) ? words[n] : undefined);
  const kept = findings.flatMap(({ spec, project, ...finding }, n) => {
    if (finding.secret) return [finding];
    const proof = `${project}: ${finding.proof}`;
    if (word(n) === "new") return [{ ...finding, proof }];
    if (word(n) === "old") return [{ ...finding, proof, old: true }];
    return [];
  });
  const unproven = findings.length - kept.length;
  const missing = unproven > 0 && !Array.isArray(words);
  const ended = missing ? "its findings could not be repeated" : status;
  return { status: ended, findings: kept, screens: opened.length, unproven };
}

/** What a lane says in one line: "nothing found" only if all of it ran. */
function result({ status, findings, tests, stuck, screens, unproven }) {
  const old = findings.filter((finding) => finding.old).length;
  const now = findings.length - old;
  return [
    ...(status === "ok" ? [] : [asText(status)]),
    ...(status === "ok" || now ? [now ? `${now} to look at` : "nothing found"] : []),
    ...(old ? [`${old} from before`] : []),
    ...(screens ? [`${screens} screens opened`] : []),
    ...(unproven ? [`${unproven} more could not be repeated`] : []),
    ...(tests ? [`${tests} tests`] : []),
    ...(stuck ? [`${stuck} of them fail here with and without this change`] : []),
  ].join(", ");
}

/** The comment, from each lane's result. */
export function comment(lanes, head) {
  const all = Object.entries(LANES).map(([id, { name, parts }]) => ({
    name,
    walk: parts.length > 0,
    ...(lanes[id] ?? joined([undefined])),
  }));
  const rows = all.map((lane) => `| ${lane.name} | ${result(lane)} |`);
  // The same problem on several screens is one line. The worst stand first. A walk runs the pull request's code
  // and could call itself anything, so what it reports comes after what Claude saw.
  const worst = ["blocker", "bug", "polish"];
  const groups = new Map();
  for (const { name, findings, walk } of all)
    for (const finding of findings) {
      const key = [finding.file, finding.claim].join();
      const rank = walk ? worst.length : worst.indexOf(finding.severity);
      if (!groups.has(key)) groups.set(key, { ...finding, rank, on: new Set() });
      groups.get(key).on.add(name);
    }
  const sorted = [...groups.values()].sort((a, b) => a.rank - b.rank);
  // GitHub refuses a comment over 65,536 characters, so a very long list ends with whole findings left out.
  const told = (findings, room) => {
    const list = findings.map(
      (f, n) =>
        `${n + 1}. **${asText(f.severity)}** ${asCode(`${f.file}:${f.line}`)} ${asText(f.claim)} (${[...f.on].join("; ")})\n   ${asCode(f.proof || "-")}`
    );
    const fits = list.filter((_, n) => list.slice(0, n + 1).join("\n").length < room);
    const rest = list.length - fits.length;
    return [
      ...(fits.length ? [fits.join("\n")] : []),
      ...(rest ? [`And ${rest} more, too many for one comment.`] : []),
    ];
  };
  const old = sorted.filter((finding) => finding.old);
  const unread = [
    ...all.flatMap((lane) => lane.cut.map((name) => `${asCode(name)} (only in part)`)),
    ...all.flatMap((lane) => lane.skipped.map(asCode)),
  ];
  const more = unread.length > 20 ? ` and ${unread.length - 20} more` : "";
  return [
    MARK,
    `**PR gate, only watching.** It blocks nothing yet. Checked at ${asCode(head.slice(0, 9))}.`,
    ["| Check | Result |", "| --- | --- |", ...rows].join("\n"),
    ...told(
      sorted.filter((finding) => !finding.old),
      40_000
    ),
    ...(old.length
      ? [
          `<details><summary>${old.length} on the same screens, from before this pull request</summary>`,
          ...told(old, 12_000),
          "</details>",
        ]
      : []),
    ...(unread.length ? [`Not read by Claude: ${unread.slice(0, 20).join(", ")}${more}`] : []),
  ].join("\n\n");
}

/** A file of a lane, or nothing. The walks and the proof run the pull request's code, so theirs can hold anything. */
function read(path) {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return undefined;
  }
}
const part = (path) => {
  const result = read(path);
  return Array.isArray(result?.findings) ? result : undefined;
};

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
  const tester = part(join(folder, "tester.json"));
  lanes.use = joined([tester && proven(tester, read(join(folder, "use.json")))]);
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
