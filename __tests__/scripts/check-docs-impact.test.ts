/**
 * The docs-impact gate must judge the PR's own changes, and leave the clone
 * it runs in as it found it.
 *
 * It fetched main with `--depth=1`. That marks main's tip as having no
 * parents, so once main had moved past a branch's base the three-dot diff
 * failed and the script silently compared whole trees: a doc someone else
 * merged counted as this PR's (a false failure on PR #253). Run locally, the
 * same fetch made the shared clone shallow and broke `git rebase` in every
 * worktree beside it.
 *
 * Built in a throwaway repo with every GIT_* variable removed: a git hook
 * exports GIT_DIR, and a sandbox that inherits it operates on the real repo.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

const SCRIPT = resolve(process.cwd(), "scripts/check-docs-impact.sh");
const PUSH_CHECK = resolve(process.cwd(), "scripts/ap-push-check.mjs");
const dir = mkdtempSync(join(tmpdir(), "docs-gate-"));
const env = Object.fromEntries(
  Object.entries(process.env).filter(([k]) => !k.startsWith("GIT_"))
) as NodeJS.ProcessEnv;
const sh = (cmd: string, cwd = dir) =>
  execFileSync("bash", ["-c", cmd], { cwd, env, encoding: "utf8", stdio: "pipe" });

afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe("check-docs-impact.sh when main has moved", () => {
  it("counts only the PR's changes and leaves the clone full", () => {
    sh(`git init -q --bare -b main remote.git && git clone -q "file://${dir}/remote.git" work`);
    const work = join(dir, "work");
    sh(
      `git config user.email t@t && git config user.name t && mkdir -p scripts docs &&
       cp "${SCRIPT}" scripts/ && echo a > a.ts && git add -A && git commit -qm base &&
       git push -q origin HEAD:main &&
       git checkout -qb feature && echo x > x.ts && git add x.ts && git commit -qm pr &&
       git checkout -q main && echo doc > docs/other.md && git add docs && git commit -qm other &&
       git push -q origin main && git checkout -q feature`,
      work
    );
    let out: string;
    try {
      out = sh(
        `PR_BODY="- [x] No doc impact" bash scripts/check-docs-impact.sh origin/main 2>&1`,
        work
      );
    } catch (err) {
      out = String((err as { stdout?: string }).stdout ?? err);
    }
    expect(out).toContain("All checks passed");
    expect(out).not.toContain("docs/other.md");
    expect(existsSync(join(work, ".git", "shallow"))).toBe(false);
    // About twenty-five git processes through bash: a second or two on Linux, but past
    // the suite's 15 s default on a busy Windows machine, where each spawn is slow.
  }, 60_000);
});

/**
 * A PR that changes product code AP-Analytics may read fills in its "AP-Analytics checked" line
 * (CLAUDE.md, "AP-Analytics check before every push"): the push check only reminds a Claude
 * session, so the PR is where the check is held for everyone. Its product files are the push
 * check's own.
 */
describe("check-docs-impact.sh and the AP-Analytics line", () => {
  const PLACEHOLDER = "updated in this PR, or no AP impact (say which, and why)";
  const PRODUCT = [
    "app/api/x/route.ts",
    "data/g.ts",
    "features/survey/a.ts",
    "proxy.ts",
    "shared/b.ts",
    "supabase/migrations/1_x.sql",
    "vercel.json",
  ];
  const NOT_PRODUCT = [
    "app/admin/p.tsx",
    "app/api/admin/q/route.ts",
    "docs/e.md",
    "features/admin/c.ts",
    "features/survey/d.test.ts",
    "features/survey/tests/a.ts",
    "features/x/README.md",
    "features/x/__mocks__/m.ts",
    "features/x/style.css",
    "scripts/f.mjs",
  ];
  const work = join(dir, "ap");

  beforeAll(() => {
    sh(`git init -q --bare -b main ap.git && git clone -q "file://${dir}/ap.git" ap`);
    sh(
      `git config user.email t@t && git config user.name t && mkdir -p scripts features/admin/server/ap &&
       cp "${SCRIPT}" scripts/ && echo a > features/admin/server/ap/keep.ts && git add -A &&
       git commit -qm base && git push -q origin HEAD:main`,
      work
    );
  }, 60_000);

  /** A branch off main changing `files`, checked out. */
  function branch(name: string, files: string[]) {
    sh(`git checkout -q main && git checkout -qb ${name}`, work);
    for (const f of files) {
      mkdirSync(join(work, f, ".."), { recursive: true });
      writeFileSync(join(work, f), `${name}\n`);
    }
    sh(`git add -A && git commit -qm ${name}`, work);
  }

  /** The gate's output for a PR description (it exits 1 on a failure). */
  function gate(body: string): string {
    try {
      return execFileSync("bash", ["scripts/check-docs-impact.sh", "origin/main"], {
        cwd: work,
        env: { ...env, PR_BODY: body },
        encoding: "utf8",
        stdio: "pipe",
      });
    } catch (err) {
      return String((err as { stdout?: string }).stdout ?? err);
    }
  }

  it("holds a PR that changes product code until the line says what AP shows, the push check's files", () => {
    branch("product", [...PRODUCT, ...NOT_PRODUCT]);
    const docs = "- [x] Documentation updated\n";

    // Ticked but still the template's words: not filled in.
    const held = gate(`${docs}- [x] AP-Analytics checked: ${PLACEHOLDER}`);
    expect(held).toContain("without the 'AP-Analytics checked' line filled in");
    const listed = held
      .split("Changed files:\n")[1]!
      .split("\n")
      .map((l) => l.trim())
      .filter((l) => /^[\w./-]+$/.test(l));
    expect(listed).toEqual(PRODUCT);
    expect(gate(docs)).toContain("without the 'AP-Analytics checked' line filled in");
    // Said but not ticked: not checked.
    expect(gate(`${docs}- [ ] AP-Analytics checked: no AP impact, a helper moved`)).toContain(
      "without the 'AP-Analytics checked' line filled in"
    );

    // The push check names the same files for the same branch.
    const hook = execFileSync("node", [PUSH_CHECK], {
      cwd: work,
      env,
      encoding: "utf8",
      input: JSON.stringify({ tool_input: { command: "git push" }, cwd: work }),
    });
    const reason = (
      JSON.parse(hook) as { hookSpecificOutput: { permissionDecisionReason: string } }
    ).hookSpecificOutput.permissionDecisionReason;
    expect(
      reason
        .split("\n")
        .filter((l) => l.startsWith("  "))
        .map((l) => l.trim())
    ).toEqual(PRODUCT);

    // Filled in, as GitHub sends a description (CRLF): through.
    expect(
      gate(
        `- [x] Documentation updated\r\n- [x] AP-Analytics checked: no AP impact, a helper moved\r\n`
      )
    ).toContain("All checks passed");
  }, 60_000);

  it("never holds a PR that changes no product code", () => {
    branch("ap-only", NOT_PRODUCT);
    expect(
      gate(`- [x] Documentation updated\n- [ ] AP-Analytics checked: ${PLACEHOLDER}`)
    ).toContain("All checks passed");
  }, 60_000);
});
