import { describe, expect, it } from "vitest";
import { refuseChange } from "@features/meet/server/work";

describe("meet work: what a pull request from a call may change", () => {
  it("keeps a small change to the product's own files and docs", () => {
    expect(refuseChange(["features/landing/ui/white/W02Hero.tsx"], 4)).toBeNull();
    expect(refuseChange(["README.md", "docs/runbooks/DEVELOPMENT.md"], 4)).toBeNull();
  });

  it("refuses instruction files for agents in any case, and other top-level notes", () => {
    // macOS does not tell Claude.md from CLAUDE.md, and CLAUDE.local.md is read by Claude Code too
    for (const f of [
      "claude.local.md",
      "Claude.md",
      "features/meet/AGENT_README.md",
      ".GitHub/workflows/x.yml",
      "NOTES.md",
    ])
      expect(refuseChange([f], 1)).toContain(f);
  });

  it("refuses CI, secrets, git, hooks, migrations, infra, packages and instructions, anywhere", () => {
    for (const f of [
      ".github/workflows/ci.yml",
      ".env.local",
      "features/meet/.env",
      ".gitattributes",
      "features/x/.gitignore",
      ".husky/pre-commit",
      ".claude/settings.json",
      ".mcp.json",
      "supabase/migrations/20261219000000_x.sql",
      "infra/lib/data-stack.ts",
      "package.json",
      "package-lock.json",
      "CLAUDE.md",
      "features/meet/AGENTS.md",
      "shared/http/csrf.ts",
      "proxy.ts",
      "scripts/jarvis-work.ts",
    ])
      expect(refuseChange(["README.md", f], 2)).toContain(f);
  });

  it("refuses a name it cannot read plainly", () => {
    expect(refuseChange(['"features/a\\303\\266.ts"'], 1)).not.toBeNull();
    expect(refuseChange(["features/a\nb.ts"], 1)).not.toBeNull();
  });

  it("refuses a change bigger than a small fix", () => {
    expect(
      refuseChange(
        Array.from({ length: 11 }, (_, i) => `docs/a${i}.md`),
        11
      )
    ).toContain("11 files");
    expect(refuseChange(["README.md"], 301)).toContain("301 lines");
  });
});
