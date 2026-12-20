import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";

/**
 * A production deploy tells IndexNow which sitemap URLs the release changed
 * (scripts/indexnow.mjs). Two jobs beside the deploy do it, without its environment or its AWS
 * role: one saves the live sitemap when the run starts, the other compares it with the new one
 * after the deploy. A failed announcement must never fail a deploy. The deploy job itself keeps
 * running only its own steps, never code from the repository.
 */
type Step = { uses?: string; run?: string; with?: Record<string, unknown> };
type Job = {
  if?: string;
  needs?: string | string[];
  environment?: unknown;
  permissions?: Record<string, string>;
  "continue-on-error"?: boolean;
  steps: Step[];
};

const { jobs } = parse(
  readFileSync(resolve(process.cwd(), ".github/workflows/deploy.yml"), "utf8")
) as {
  jobs: Record<string, Job>;
};

const job = (name: string): Job => {
  const found = jobs[name];
  if (!found) throw new Error(`deploy.yml has no job "${name}"`);
  return found;
};
const needsOf = (j: Job) => [j.needs ?? []].flat();
const runLines = (j: Job) => j.steps.flatMap((step) => (step.run ?? "").split("\n"));
const usesAws = (j: Job) => j.steps.some((step) => step.uses?.startsWith("aws-actions/"));

describe("the deploy workflow", () => {
  it("saves the live sitemap when a production run starts, without AWS", () => {
    const saver = job("sitemap-before");
    expect(saver.if).toContain("inputs.stage == 'production'");
    expect(needsOf(saver)).toEqual([]);
    expect(saver.environment).toBeUndefined();
    expect(saver["continue-on-error"]).toBe(true);
    expect(saver.permissions).not.toHaveProperty("id-token");
    expect(usesAws(saver)).toBe(false);
    expect(
      runLines(saver).some((line) => line.includes("https://www.loveiq.org/sitemap.xml"))
    ).toBe(true);
    expect(
      saver.steps.some(
        (step) =>
          step.uses?.startsWith("actions/upload-artifact") && step.with?.name === "sitemap-before"
      )
    ).toBe(true);
  });

  it("tells IndexNow after the deploy, without AWS, and never fails the deploy", () => {
    const indexnow = job("indexnow");
    expect(needsOf(indexnow)).toEqual(
      expect.arrayContaining(["build", "deploy", "sitemap-before"])
    );
    expect(indexnow.if).toContain("inputs.stage == 'production'");
    expect(indexnow["continue-on-error"]).toBe(true);
    expect(indexnow.permissions).toEqual({ contents: "read" });
    expect(indexnow.environment).toBeUndefined();
    expect(usesAws(indexnow)).toBe(false);
    // It runs the script as it was in the commit just deployed, with no token left on disk.
    const checkout = indexnow.steps.find((step) => step.uses?.startsWith("actions/checkout"));
    expect(checkout?.with?.ref).toBe("${{ needs.build.outputs.sha }}");
    expect(checkout?.with?.["persist-credentials"]).toBe(false);
    expect(
      runLines(indexnow).some(
        (line) => line.includes("node scripts/indexnow.mjs --before") && line.includes("--send")
      )
    ).toBe(true);
    // Nothing waits on it, so its result can't hold up or fail anything else.
    expect(Object.keys(jobs).filter((name) => needsOf(job(name)).includes("indexnow"))).toEqual([]);
  });

  it("keeps the deploy job free of repository code", () => {
    const deploy = job("deploy");
    expect(
      deploy.steps.filter(
        (step) =>
          step.uses?.startsWith("actions/checkout") || step.uses?.startsWith("actions/setup-node")
      )
    ).toEqual([]);
    expect(runLines(deploy).filter((line) => /\b(node|npm|npx)\b/.test(line))).toEqual([]);
  });
});
