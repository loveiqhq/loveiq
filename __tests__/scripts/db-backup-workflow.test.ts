import { describe, expect, it } from "vitest";

import { execFileSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { parse } from "yaml";

const read = (p: string) => readFileSync(resolve(process.cwd(), p), "utf8");

/**
 * The weekly database backup (.github/workflows/db-backup.yml) is the copy we restore from
 * if the database is lost. These pin the promises it makes: a copy leaves the runner only
 * encrypted, the job holding the plain data installs no npm package, a copy is kept no longer
 * than the privacy policy keeps a deleted account (the S3 bucket's lock and lifecycle, in
 * infra/lib/backup-stack.ts), and it lands under db/, the only prefix its role may write. This
 * repository is public, so a private age key pasted into the workflow would open every copy.
 */
describe("the database backup", () => {
  const yml = read(".github/workflows/db-backup.yml");
  type Step = { run?: string; uses?: string };
  const jobs = (parse(yml) as { jobs: Record<string, { steps: Step[] }> }).jobs;

  it("names an age public key, never a private one", () => {
    expect(yml).toMatch(/\n {2}AGE_RECIPIENT: age1[02-9ac-hj-np-z]{58}\n/);
    expect(yml).not.toMatch(/AGE-SECRET-KEY-/i);
  });

  it("encrypts the dump and deletes the plain copy before anything is uploaded", () => {
    const encrypt = yml.indexOf('age -r "$AGE_RECIPIENT" -o "$RUNNER_TEMP/db.pgdump.age"');
    const remove = yml.indexOf('rm "$RUNNER_TEMP/db.pgdump"');
    const upload = yml.indexOf('aws s3 cp "$RUNNER_TEMP/db.pgdump.age"');
    expect(encrypt).toBeGreaterThan(-1);
    expect(remove).toBeGreaterThan(encrypt);
    expect(upload).toBeGreaterThan(remove);
    // The only other upload is the pg_cron statements, which hold no data.
    const uploaded = [...yml.matchAll(/aws s3 cp "([^"]+)"/g)].map((m) => m[1]);
    expect(uploaded).toEqual(["$RUNNER_TEMP/db.pgdump.age", "$RUNNER_TEMP/cron.sql"]);
  });

  it("installs no npm package beside the plain data", () => {
    const installs = jobs.backup.steps
      .flatMap((s) => (s.run ?? "").split("\n"))
      .filter((line) => /\b(npm|npx|pnpm|yarn|node)\b/.test(line));
    expect(installs).toEqual([]);
    expect(jobs.backup.steps.some((s) => s.uses?.startsWith("actions/setup-node"))).toBe(false);
    // The app's install, with every package's install script, is in a job of its own.
    expect(jobs.record.steps.some((s) => s.run === "npm ci")).toBe(true);
  });

  it("keeps copies no longer than the privacy policy keeps a deleted account's data", () => {
    expect(read("app/privacy-policy/page.tsx")).toContain(
      "Up to 30 days after deletion of your account"
    );
    // S3 does the keeping; the workflow prunes nothing. Object Lock holds a copy for
    // BACKUP_LOCK_DAYS. The lifecycle rounds each step up to the next midnight UTC: the expiry adds
    // a delete marker up to a day late, the copy then waits a day as a noncurrent version (up to a
    // day late again), and S3 removes it from a queue (allow a day). A locked copy waits for its lock.
    const stack = read("infra/lib/backup-stack.ts");
    const lock = Number(/BACKUP_LOCK_DAYS = (\d+)/.exec(stack)?.[1]);
    const expiry = Number(/BACKUP_EXPIRY_DAYS = (\d+)/.exec(stack)?.[1]);
    expect(lock).toBeGreaterThan(0);
    expect(Math.max(lock, expiry + 3) + 1).toBeLessThanOrEqual(30);
    expect(yml).not.toMatch(/blob\.mjs|BLOB_READ_WRITE_TOKEN|vercel/i);
  });

  it("carries auth and restores every key, the ones into auth too", () => {
    // mira_user.id refers to auth.users. Since the move off Supabase, auth is in the dump, so that
    // key restores with the rest. Run the step's own lines against a stand-in pg_restore.
    expect(yml).toMatch(/pg_dump "\$dsn" [^\n]*--schema=auth /);
    const run = Object.values(jobs)
      .flatMap((j) => j.steps)
      .map((st) => st.run ?? "")
      .find((r) => r.includes("restore.list"))!;
    const lines = run.split("\n");
    const from = lines.findIndex((l) => l.includes("pg_restore --list"));
    const to = lines.findIndex((l) => l.includes('> "$RUNNER_TEMP/restore.list"'));
    expect(from).toBeGreaterThan(-1);
    expect(to).toBeGreaterThan(from);

    const dir = mkdtempSync(join(tmpdir(), "restore-list-"));
    try {
      writeFileSync(
        join(dir, "toc.txt"),
        [
          "1; 2615 2200 SCHEMA - public pg_database_owner",
          "2; 2615 16388 SCHEMA - auth supabase_admin",
          "10; 1259 100 TABLE public mira_user postgres",
          "11; 1259 101 TABLE auth users supabase_auth_admin",
          "12; 2606 102 FK CONSTRAINT public mira_user mira_user_id_fkey postgres",
        ].join("\n") + "\n"
      );
      writeFileSync(join(dir, "pg_restore"), `#!/bin/bash\ncat "${dir}/toc.txt"\n`);
      chmodSync(join(dir, "pg_restore"), 0o755);
      execFileSync("bash", ["-c", `set -euo pipefail\n${lines.slice(from, to + 1).join("\n")}`], {
        env: { ...process.env, RUNNER_TEMP: dir, PATH: `${dir}:${process.env.PATH}` },
      });
      const list = readFileSync(join(dir, "restore.list"), "utf8");
      // Every database already has a public schema: only its CREATE SCHEMA is skipped.
      expect(list).not.toContain("SCHEMA - public");
      expect(list).toContain("SCHEMA - auth");
      expect(list).toContain("TABLE auth users");
      expect(list).toContain("FK CONSTRAINT public mira_user mira_user_id_fkey");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("names every copy after its run, under db/, the only prefix its role may write", () => {
    expect(yml).toContain('name="db/$(date -u +%Y-%m-%dT%H%MZ)_run-${GITHUB_RUN_ID}.pgdump.age"');
    expect(read("infra/lib/backup-stack.ts")).toContain('this.bucket.arnForObjects("db/*")');
  });
});
