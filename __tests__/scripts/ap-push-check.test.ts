import { execFileSync, spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

/**
 * The PreToolUse hook that holds a push for the AP-Analytics check (CLAUDE.md, "AP-Analytics
 * check before every push"), run for real: node on the script, given the JSON Claude Code sends,
 * against throwaway repositories shaped like this one.
 */
const SCRIPT = resolve(process.cwd(), "scripts/ap-push-check.mjs");
const WAIT = 60_000; // a dozen git processes per test, slow under the full suite on Windows
const PUSH = "git push -u origin feat/x:feat/x";

/**
 * A git hook exports GIT_DIR and GIT_INDEX_FILE, and every `git` here would inherit them and
 * work on the real repository instead of the sandbox (see replay-pr.test.ts), so they are
 * cleared while this file runs.
 */
const savedGitEnv: Record<string, string | undefined> = {};
let root = "";
let template = "";
let copies = 0;

function git(cwd: string, ...args: string[]): string {
  return execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
}

function init(dir: string) {
  execFileSync("git", ["init", "-q", "-b", "main", dir]);
  git(dir, "config", "user.email", "t@example.com");
  git(dir, "config", "user.name", "t");
  git(dir, "config", "commit.gpgsign", "false");
  git(dir, "config", "core.autocrlf", "false");
}

function commit(dir: string, files: Record<string, string>) {
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    writeFileSync(join(dir, file), text);
  }
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", "change");
}

/** A copy of the template: on feat/x, level with origin/main and origin/staging. */
function sandbox(): string {
  const dir = join(root, `work-${++copies}`);
  cpSync(template, dir, { recursive: true });
  return dir;
}

interface Hold {
  hookSpecificOutput: {
    hookEventName: string;
    permissionDecision: string;
    permissionDecisionReason: string;
  };
}

/** What the hook answers Claude Code about this command: null lets it run. */
function hook(command: string, cwd: string, tool = "Bash"): Hold | null {
  const result = spawnSync(process.execPath, [SCRIPT], {
    input: JSON.stringify({
      hook_event_name: "PreToolUse",
      tool_name: tool,
      tool_input: { command },
      cwd,
    }),
    encoding: "utf8",
    timeout: 30_000,
  });
  expect(result.status).toBe(0);
  const out = result.stdout.trim();
  return out ? (JSON.parse(out) as Hold) : null;
}

const reasonOf = (hold: Hold | null) => hold?.hookSpecificOutput.permissionDecisionReason ?? "";

beforeAll(() => {
  for (const key of Object.keys(process.env)) {
    if (key.startsWith("GIT_")) {
      savedGitEnv[key] = process.env[key];
      delete process.env[key];
    }
  }
  root = mkdtempSync(join(tmpdir(), "ap-push-check-"));
  const origin = join(root, "origin.git");
  template = join(root, "template");
  execFileSync("git", ["init", "-q", "--bare", "-b", "main", origin]);
  init(template);
  git(template, "remote", "add", "origin", origin);
  commit(template, {
    "features/admin/server/ap/facts.ts": "export const facts = 1;\n",
    "features/survey/steps.ts": "export const steps = 1;\n",
    "README.md": "sandbox\n",
  });
  git(template, "push", "-q", "origin", "HEAD:refs/heads/main", "HEAD:refs/heads/staging");
  git(template, "fetch", "-q", "origin");
  git(template, "checkout", "-q", "-b", "feat/x");
}, WAIT);

afterAll(() => {
  rmSync(root, { recursive: true, force: true });
  for (const [key, value] of Object.entries(savedGitEnv)) {
    if (value !== undefined) process.env[key] = value;
  }
});

describe("ap-push-check, the hook before a push", () => {
  it(
    "holds a push of product changes once, naming each file and the base it compared with",
    () => {
      const work = sandbox();
      commit(work, {
        "features/survey/steps.ts": "export const steps = 2;\n",
        "shared/experiments/arm.ts": "export const arm = 1;\n",
      });
      const held = hook(PUSH, work);
      expect(held?.hookSpecificOutput.hookEventName).toBe("PreToolUse");
      expect(held?.hookSpecificOutput.permissionDecision).toBe("deny");
      expect(reasonOf(held)).toContain('(CLAUDE.md, "AP-Analytics check before every push")');
      expect(reasonOf(held)).toContain(
        "Compared with origin/main, this push changes product code that AP-Analytics may read:\n" +
          "  features/survey/steps.ts\n" +
          "  shared/experiments/arm.ts\n"
      );
      expect(hook(PUSH, work)).toBeNull();
    },
    WAIT
  );

  it(
    "lets the push run after commits that touch only AP, tests or docs, and holds new product changes",
    () => {
      const work = sandbox();
      commit(work, { "features/survey/steps.ts": "export const steps = 2;\n" });
      expect(hook(PUSH, work)).not.toBeNull();
      commit(work, {
        "features/admin/server/ap/facts.ts": "export const facts = 2;\n",
        "features/survey/tests/steps.test.ts": "it.todo('steps');\n",
        "docs/notes.md": "notes\n",
      });
      expect(hook(PUSH, work)).toBeNull();
      commit(work, { "features/survey/steps.ts": "export const steps = 3;\n" });
      expect(reasonOf(hook(PUSH, work))).toContain("  features/survey/steps.ts\n");
      expect(hook(PUSH, work)).toBeNull();
    },
    WAIT
  );

  it(
    "never holds a push that changes only AP, tests, docs, styles or tooling",
    () => {
      const work = sandbox();
      commit(work, {
        "features/admin/server/ap/facts.ts": "export const facts = 2;\n",
        "features/admin/ui/ap/fields/survey.ts": "export const field = 1;\n",
        "app/admin/ap/page.tsx": "export default function Page() {\n  return null;\n}\n",
        "app/api/admin/ap/survey/route.ts": "export const GET = 1;\n",
        "features/survey/tests/steps.test.ts": "it.todo('steps');\n",
        "__tests__/scripts/tool.test.ts": "it.todo('tool');\n",
        "features/landing/ui/hero.module.css": ".hero {}\n",
        "docs/notes.md": "notes\n",
        ".github/workflows/ci.yml": "name: ci\n",
        "scripts/tool.mjs": "export {};\n",
      });
      expect(hook(PUSH, work)).toBeNull();
      expect(existsSync(join(work, ".git", "ap-push-check"))).toBe(false);
    },
    WAIT
  );

  it(
    "finds the repository from a cd, git -C, Set-Location or a Git Bash path, wherever the session is",
    () => {
      const product = { "features/survey/steps.ts": "export const steps = 2;\n" };
      const slashed = (dir: string) => dir.replace(/\\/g, "/");

      const first = sandbox();
      commit(first, product);
      const asTheTeamPushes = `export PATH="/x:$PATH"; cd "${slashed(first)}" && VITEST_MAX_WORKERS=2 git push -u origin feat/x:feat/x > push.log 2>&1; echo "PUSH EXIT $?"`;
      expect(hook(asTheTeamPushes, root)).not.toBeNull();

      const second = sandbox();
      commit(second, product);
      expect(hook(`git -C "${second}" push origin feat/x`, root)).not.toBeNull();

      const third = sandbox();
      commit(third, product);
      expect(
        hook(`$env:X='1'; Set-Location "${third}"; git push origin feat/x`, root, "PowerShell")
      ).not.toBeNull();

      if (process.platform === "win32") {
        const fourth = sandbox();
        commit(fourth, product);
        const gitBash = slashed(fourth).replace(
          /^([A-Za-z]):/,
          (_, d: string) => `/${d.toLowerCase()}`
        );
        expect(hook(`cd "${gitBash}" && git push origin feat/x`, root)).not.toBeNull();
      }

      // A cd to a branch without product changes: the session's own repository doesn't count.
      const level = sandbox();
      expect(hook(`cd "${slashed(level)}" && git push origin feat/x`, first)).toBeNull();
    },
    WAIT
  );

  it(
    "compares a branch that came from staging with staging",
    () => {
      const work = sandbox();
      git(work, "checkout", "-q", "-b", "staging-only", "origin/main");
      commit(work, { "features/mira/coach.ts": "export const coach = 1;\n" });
      git(work, "update-ref", "refs/remotes/origin/staging", "HEAD");
      git(work, "checkout", "-q", "-b", "feat/s", "origin/staging");
      commit(work, { "features/report/gate.ts": "export const gate = 1;\n" });
      const reason = reasonOf(hook("git push -u origin feat/s:feat/s", work));
      expect(reason).toContain("Compared with origin/staging,");
      expect(reason).toContain("  features/report/gate.ts\n");
      expect(reason).not.toContain("features/mira/coach.ts");
    },
    WAIT
  );

  it(
    "reads the branch the push sends, not the one checked out",
    () => {
      const work = sandbox();
      git(work, "checkout", "-q", "-b", "other");
      commit(work, { "data/survey-data.ts": "export const questions = 1;\n" });
      git(work, "checkout", "-q", "feat/x");
      expect(hook("git push origin feat/x:feat/x", work)).toBeNull();
      expect(reasonOf(hook("git push --force-with-lease origin +other:other", work))).toContain(
        "  data/survey-data.ts\n"
      );
    },
    WAIT
  );

  it(
    "lets deletes, dry runs and commands that only mention a push run",
    () => {
      const work = sandbox();
      commit(work, { "features/survey/steps.ts": "export const steps = 2;\n" });
      for (const command of [
        "git push origin --delete feat/x",
        "git push origin -d feat/x",
        "git push origin :feat/x",
        "git push --dry-run origin feat/x",
        "git push -nu origin feat/x",
        `git -C "${work}" status`,
        "git stash push -m wip",
        "git log --grep push",
        "echo git push origin feat/x",
      ]) {
        expect(hook(command, work), command).toBeNull();
      }
      // The same branch pushed for real is held, so the commands above had something to hold.
      expect(hook(PUSH, work)).not.toBeNull();
    },
    WAIT
  );

  it(
    "lets the push run whenever it can't tell what the push changes",
    () => {
      expect(hook(PUSH, root)).toBeNull(); // not a repository

      const other = join(root, "not-loveiq");
      init(other);
      commit(other, { "features/survey/steps.ts": "export const steps = 1;\n" });
      git(other, "update-ref", "refs/remotes/origin/main", "HEAD");
      commit(other, { "features/survey/steps.ts": "export const steps = 2;\n" });
      expect(hook("git push origin HEAD", other)).toBeNull(); // no AP-Analytics in it

      const unfetched = sandbox();
      commit(unfetched, { "features/survey/steps.ts": "export const steps = 2;\n" });
      git(unfetched, "update-ref", "-d", "refs/remotes/origin/main");
      git(unfetched, "update-ref", "-d", "refs/remotes/origin/staging");
      expect(hook(PUSH, unfetched)).toBeNull(); // nothing to compare with

      const garbage = spawnSync(process.execPath, [SCRIPT], {
        input: "not json",
        encoding: "utf8",
      });
      expect(garbage.status).toBe(0);
      expect(garbage.stdout).toBe("");
    },
    WAIT
  );

  it(
    "never holds a push it couldn't remember holding, so a retry always gets through",
    () => {
      const work = sandbox();
      commit(work, { "features/survey/steps.ts": "export const steps = 2;\n" });
      mkdirSync(join(work, ".git", "ap-push-check")); // its place taken by a directory
      expect(hook(PUSH, work)).toBeNull();
    },
    WAIT
  );
});

describe("ap-push-check, a command with no push", () => {
  it("answers at once, however long a run of options it repeats", () => {
    const started = Date.now();
    expect(hook(`git ${"-C . ".repeat(28)}status`, process.cwd())).toBeNull();
    // Without its word check, the push pattern backtracked here for over a minute.
    expect(Date.now() - started).toBeLessThan(5_000);
  });
});

describe(".claude/settings.json", () => {
  it("runs the check before git push from Bash and PowerShell, beside the guards already there", () => {
    const settings = JSON.parse(
      readFileSync(resolve(process.cwd(), ".claude/settings.json"), "utf8")
    );
    const preToolUse = settings.hooks.PreToolUse as {
      matcher: string;
      hooks: { type: string; if?: string; command: string }[];
    }[];
    const entry = preToolUse.find((each) => each.matcher === "Bash|PowerShell");
    expect(entry?.hooks.map((each) => each.if)).toEqual([
      "Bash(git push*)",
      "Bash(git -C *)",
      "PowerShell(git push*)",
      "PowerShell(git -C *)",
    ]);
    for (const each of entry?.hooks ?? []) {
      expect(each.type).toBe("command");
      expect(each.command).toContain('"$CLAUDE_PROJECT_DIR"/scripts/ap-push-check.mjs');
    }
    expect(preToolUse.some((each) => each.matcher === "Edit|Write")).toBe(true);
  });
});
