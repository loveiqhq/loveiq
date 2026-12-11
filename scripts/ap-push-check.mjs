#!/usr/bin/env node
/**
 * The AP-Analytics check before a push (CLAUDE.md, "AP-Analytics check before every push").
 *
 * Claude Code runs this before a `git push` from the Bash or PowerShell tool (a PreToolUse hook
 * in .claude/settings.json). When the pushed commits change product code that AP-Analytics may
 * read, it holds the push once and lists the files, so the session checks AP and updates it in
 * the same branch. The same push again goes through, and so does a push that adds only AP, test
 * or doc commits on top: a push is held again only when its product changes are new.
 *
 * Whatever it cannot read (the hook's input, the command, the repository, git itself) lets the
 * push run: this is a reminder, and the rule in CLAUDE.md holds without it.
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";

/** A branch is compared with the closer of the two it can come from. */
const BASES = ["origin/main", "origin/staging"];
/** In the worktree's git dir: the product changes whose push was already held once. */
const MARKER = "ap-push-check";
const KEEP = 100;
const LISTED = 12;

/** Product code AP-Analytics may read: what the product records and the rules AP repeats. */
const PRODUCT = [
  /^features\//,
  /^shared\//,
  /^app\//,
  /^data\//,
  /^supabase\/migrations\//,
  /^proxy\.ts$/,
  /^vercel\.json$/,
];
/** AP-Analytics and the rest of the admin: a change there is the AP side already. */
const AP_OWN = [/^features\/admin\//, /^app\/admin\//, /^app\/api\/admin\//];
/** What AP never reads: docs, styles, images, fonts and tests. */
const NEVER = [
  /\.(md|mdx|css|scss|png|jpe?g|gif|svg|webp|avif|ico|woff2?)$/i,
  /(^|\/)(tests?|__tests__|__snapshots__|__mocks__)\//,
  /\.(test|spec)\.[cm]?[jt]sx?$/,
];

const isProductFile = (file) =>
  PRODUCT.some((re) => re.test(file)) &&
  !AP_OWN.some((re) => re.test(file)) &&
  !NEVER.some((re) => re.test(file));

// One shell word: quoted, or up to a space or a shell operator.
const WORD = String.raw`"[^"]*"|'[^']*'|[^\s;&|<>()]+`;
// A command starts the text or follows ; & | ( or a line break.
const START = String.raw`(?:^|[;&|(\n]\s*)`;
const ENV_PREFIX = String.raw`(?:[A-Za-z_]\w*=(?:${WORD})?\s+)*`;
const GIT_OPTIONS = String.raw`(?:\s+(?:-C\s+(?:${WORD})|-c\s+(?:${WORD})|--?[A-Za-z][\w-]*(?:=(?:${WORD}))?))*`;
const PUSH = new RegExp(
  `${START}${ENV_PREFIX}git(?:\\.exe)?(${GIT_OPTIONS})\\s+push\\b([^;&|\\n]*)`,
  "i"
);
const CD = new RegExp(
  `${START}(?:cd|pushd|chdir|sl|Set-Location)\\s+(?:-(?:Literal)?Path\\s+)?(${WORD})`,
  "gi"
);
const DASH_C = new RegExp(`-C\\s+(${WORD})`, "g");

/** Push options that take the next word as their value. */
const VALUE_OPTIONS = new Set(["--repo", "--receive-pack", "--exec", "-o", "--push-option"]);

/**
 * The commits a push sends, as the sources of its refspecs (HEAD when it names none), or null
 * when it sends nothing to check: a delete, a dry run, a prune or a mirror.
 */
function pushedSources(argsText) {
  const text = argsText.replace(/\s\d*[<>].*$/s, ""); // drop redirections: `> push.log 2>&1`
  const words = [...text.matchAll(/"([^"]*)"|'([^']*)'|(\S+)/g)].map((m) => m[1] ?? m[2] ?? m[3]);
  const positional = [];
  for (let i = 0; i < words.length; i++) {
    const word = words[i];
    if (word === "--") {
      positional.push(...words.slice(i + 1));
      break;
    }
    if (!word.startsWith("-")) {
      positional.push(word);
      continue;
    }
    if (/^--(delete|dry-run|prune|mirror)$/.test(word)) return null;
    if (/^-[A-Za-z]+$/.test(word) && /[dn]/.test(word)) return null; // -d, -n, -nu, ...
    if (VALUE_OPTIONS.has(word)) i++;
  }
  const refspecs = positional.slice(1); // the first is the remote
  if (!refspecs.length) return ["HEAD"];
  const sources = refspecs
    .map((spec) => spec.replace(/^\+/, ""))
    .filter((spec) => !spec.startsWith(":")) // `:branch` deletes it
    .map((spec) => spec.split(":")[0]);
  return sources.length ? sources : null;
}

/** A path from the command, as this machine's file system reads it (Git Bash's /c/... too). */
function localPath(word) {
  let path = word.replace(/^(["'])(.*)\1$/s, "$2");
  if (path === "~" || /^~[\\/]/.test(path)) path = join(homedir(), path.slice(1));
  if (process.platform === "win32") {
    const drive = /^\/([A-Za-z])(?=\/|$)(.*)$/.exec(path);
    if (drive) path = `${drive[1].toUpperCase()}:${drive[2] || "/"}`;
  }
  return path;
}

function isDirectory(path) {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

/** Where the push runs: the session's directory, then every `cd` before it, then `git -C`. */
function pushDirectory(command, match, cwd) {
  let dir = cwd;
  for (const cd of command.slice(0, match.index + 1).matchAll(CD)) {
    const next = resolve(dir, localPath(cd[1]));
    if (isDirectory(next)) dir = next;
  }
  for (const option of match[1].matchAll(DASH_C)) {
    const next = resolve(dir, localPath(option[1]));
    if (isDirectory(next)) dir = next;
  }
  return dir;
}

/** git in that directory, never in whatever repository a git hook's GIT_DIR names. */
function gitIn(dir) {
  const env = { ...process.env };
  for (const key of Object.keys(env)) if (key.startsWith("GIT_")) delete env[key];
  return (...args) =>
    execFileSync("git", args, {
      cwd: dir,
      env,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      timeout: 15_000,
      windowsHide: true,
    }).trim();
}

/** The base the commit sits closest to: fewest commits of its own since they parted. */
function closestBase(git, tip) {
  let best = null;
  for (const name of BASES) {
    try {
      const mergeBase = git("merge-base", tip, name);
      const own = Number(git("rev-list", "--count", `${mergeBase}..${tip}`));
      if (!best || own < best.own) best = { name, mergeBase, own };
    } catch {
      // That base isn't fetched in this clone.
    }
  }
  return best;
}

function decide(input) {
  const command = input?.tool_input?.command;
  if (typeof command !== "string") return null;
  // No "push", no push: the pattern below never runs on such a command, which matters because
  // it backtracks for seconds over a long run of options (`git -C . -C . … status`).
  if (!/\bpush\b/i.test(command)) return null;
  const match = PUSH.exec(command);
  if (!match) return null;
  const sources = pushedSources(match[2]);
  if (!sources) return null;

  const cwd = typeof input.cwd === "string" && isDirectory(input.cwd) ? input.cwd : process.cwd();
  const dir = pushDirectory(command, match, cwd);
  const git = gitIn(dir);
  const top = git("rev-parse", "--show-toplevel");
  if (!existsSync(join(top, "features/admin/server/ap"))) return null; // not LoveIQ
  const gitDir = resolve(dir, git("rev-parse", "--git-dir"));

  const tips = new Set();
  for (const source of sources) {
    try {
      tips.add(git("rev-parse", "--verify", "--quiet", `${source}^{commit}`));
    } catch {
      // git refuses this source itself when it pushes.
    }
  }
  if (!tips.size) return null;

  // Each changed product file with the content the push gives it.
  const product = new Map();
  const bases = new Set();
  for (const tip of tips) {
    const base = closestBase(git, tip);
    if (!base) return null; // what the push changes can't be told: let it run
    bases.add(base.name);
    // -z --raw: ":<mode> <mode> <old blob> <new blob> <status>", NUL, the path, NUL.
    const raw = git("diff", "--raw", "--no-abbrev", "--no-renames", "-z", base.mergeBase, tip);
    const fields = raw.split("\0");
    for (let i = 0; i + 1 < fields.length; i += 2) {
      const file = fields[i + 1];
      if (fields[i].startsWith(":") && isProductFile(file)) {
        product.set(file, fields[i].split(" ")[3]);
      }
    }
  }
  if (!product.size) return null;

  const files = [...product.keys()].sort();
  const key = createHash("sha256")
    .update(files.map((file) => `${file}\t${product.get(file)}`).join("\n"))
    .digest("hex");
  const markerPath = join(gitDir, MARKER);
  let held = [];
  try {
    held = readFileSync(markerPath, "utf8").split("\n").filter(Boolean);
  } catch {
    // Nothing held in this worktree yet.
  }
  if (held.includes(key)) return null;
  try {
    writeFileSync(markerPath, `${[...held.slice(1 - KEEP), key].join("\n")}\n`);
  } catch {
    return null; // a hold that can't be remembered would hold every retry too
  }

  const listed = files.slice(0, LISTED).map((file) => `  ${file}`);
  if (files.length > LISTED) listed.push(`  ... and ${files.length - LISTED} more`);
  return [
    'AP-Analytics check before this push (CLAUDE.md, "AP-Analytics check before every push").',
    `Compared with ${[...bases].join(" and ")}, this push changes product code that AP-Analytics may read:`,
    ...listed,
    "For each change: does AP read it or repeat it (an event or row the product records, an experiment's arms or dates, a rule AP imports, a price, an info text)? If it does, update AP in this branch and commit that first.",
    "Then run the same push again. It is held only once for these product changes: commits that touch only AP, tests or docs go straight through.",
  ].join("\n");
}

try {
  const reason = decide(JSON.parse(readFileSync(0, "utf8")));
  if (reason) {
    process.stdout.write(
      JSON.stringify({
        hookSpecificOutput: {
          hookEventName: "PreToolUse",
          permissionDecision: "deny",
          permissionDecisionReason: reason,
        },
      })
    );
  }
} catch {
  // Unreadable input, not a repository, git missing: the push runs.
}
