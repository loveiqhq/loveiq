import { describe, expect, it } from "vitest";
import { refuseChange } from "@features/meet/server/work";

describe("meet work: what a pull request from a call may change", () => {
  it("keeps a small change to ordinary files", () => {
    expect(refuseChange(["features/landing/ui/white/W02Hero.tsx"], 4)).toBeNull();
  });

  it("refuses workflows, secrets, migrations, infra, packages and instructions", () => {
    for (const f of [
      ".github/workflows/ci.yml",
      ".env.local",
      ".gitattributes",
      ".claude/settings.json",
      "supabase/migrations/20261219000000_x.sql",
      "infra/lib/data-stack.ts",
      "package.json",
      "package-lock.json",
      "CLAUDE.md",
      "features/meet/AGENTS.md",
    ])
      expect(refuseChange(["README.md", f], 2)).toContain(f);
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
