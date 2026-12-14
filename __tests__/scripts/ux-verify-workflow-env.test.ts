/**
 * The hourly verifier posts its verdicts to #prod-alerts (14 Dec 2026), and it can only do
 * that with the secrets its workflow step hands it. A secret the script requires but the step
 * leaves out stops it at the first verdict it would post (requireEnv exits with code 2), part
 * way through the hour's work. Named in the secrets check, a missing one fails the run before
 * any of that work starts, and the error names it.
 *
 * A source test for the reason verifier-budget.test.ts gives: the verifier runs on import.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { describe, expect, it } from "vitest";
import { parse } from "yaml";

const RAW = readFileSync(resolve(process.cwd(), "scripts/verify-ux-findings.mjs"), "utf8");
/** Comments stripped, so a sentence about a secret cannot stand in for the code reading it. */
const SRC = RAW.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
const REQUIRED = [...new Set([...SRC.matchAll(/requireEnv\("([A-Z0-9_]+)"\)/g)].map((m) => m[1]!))];

type Step = { name?: string; run?: string; env?: Record<string, string> };
const workflow = parse(
  readFileSync(resolve(process.cwd(), ".github/workflows/ux-review-verify.yml"), "utf8")
) as { jobs: { verify: { steps: Step[] } } };
const steps = workflow.jobs.verify.steps;

describe("the verifier's Slack delivery", () => {
  it("posts verdicts through the #prod-alerts webhook", () => {
    expect(REQUIRED).toContain("SLACK_OPS_WEBHOOK_URL");
  });

  it("links the reader's message in the channel that message was posted in", () => {
    // Each slack_journey_message row keeps its own channel, as the journey's other callers
    // use it: a setting that changes later must not cost every verdict its link.
    expect(SRC).toContain("select=channel,message_ts");
    expect(REQUIRED).not.toContain("SLACK_JOURNEY_CHANNEL_ID");
  });

  it("gets every secret it requires from the step that runs it", () => {
    const verify = steps.find(
      (s) => s.run?.includes("scripts/verify-ux-findings.mjs") && !s.run.includes("--selftest")
    );
    expect(verify, "the step that runs the verifier").toBeDefined();
    for (const name of REQUIRED) expect(Object.keys(verify?.env ?? {}), name).toContain(name);
  });

  it("has the secrets check name every one, so a missing one fails the run", () => {
    const check = steps.find((s) => s.name === "Check required secrets are present");
    expect(check, "the secrets check step").toBeDefined();
    for (const name of REQUIRED) {
      expect(check?.run, name).toContain(name);
      expect(Object.keys(check?.env ?? {}), name).toContain(name);
    }
  });
});
