// watch.sh against stubbed docker/df/journalctl/aws: the metrics it sends, and restart counting.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync, readFileSync, chmodSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const script = new URL("./watch.sh", import.meta.url).pathname;

function stubs(dir, restartCount) {
  const bin = join(dir, "bin");
  mkdirSync(bin, { recursive: true });
  const put = (name, body) => {
    writeFileSync(join(bin, name), `#!/usr/bin/env bash\n${body}\n`);
    chmodSync(join(bin, name), 0o755);
  };
  put("df", "printf 'Use%%\\n 42%%\\n'");
  put(
    "docker",
    `case "$1" in
  stats) printf '69.24%% loveiq-embed-1\\n12.00%% loveiq-cron-1\\n' ;;
  ps) if [[ "$*" == *health=unhealthy* ]]; then printf 'bbb\\n'; else printf 'aaa\\nbbb\\n'; fi ;;
  inspect) [[ "$*" != *State.Health* ]] || { echo "map has no entry for key Health" >&2; exit 1; }
    printf 'aaa ${restartCount} /loveiq-cron-1\\nbbb 0 /loveiq-gateway-1\\n' ;;
esac`
  );
  put("journalctl", "echo 'Dec 05 kernel: Killed process 123 (postgrest) total-vm:1kB'");
  put("aws", `printf '%s\\n' "$@" > "${join(dir, "aws-args")}"`);
  return bin;
}

function run(dir, restartCount) {
  const bin = stubs(dir, restartCount);
  execFileSync("bash", [script], {
    env: {
      PATH: `${bin}:${process.env.PATH}`,
      HOST_ENV: join(dir, "host.env"),
      WATCH_STATE: join(dir, "state"),
      MEMINFO: join(dir, "meminfo"),
    },
  });
  return readFileSync(join(dir, "aws-args"), "utf8").split("\n");
}

test("reports disk, memory, the fullest container, kills, restarts and unhealthy containers", () => {
  const dir = mkdtempSync(join(tmpdir(), "watch-"));
  writeFileSync(join(dir, "host.env"), "STAGE=staging\nAWS_REGION=eu-central-1\n");
  writeFileSync(join(dir, "meminfo"), "MemTotal: 2000000 kB\nMemAvailable: 1048576 kB\n");
  const first = run(dir, 3);
  assert.ok(first.includes("--namespace") && first.includes("LoveIQ/staging"));
  for (const m of [
    "MetricName=DiskUsedPercent,Value=42,Unit=Percent",
    "MetricName=MemoryAvailableMB,Value=1024,Unit=Megabytes",
    "MetricName=ContainerMemoryMaxPercent,Value=69.24,Unit=Percent",
    "MetricName=OomKills,Value=1,Unit=Count",
    "MetricName=ContainerRestarts,Value=0,Unit=Count",
    "MetricName=UnhealthyContainers,Value=1,Unit=Count",
  ])
    assert.ok(first.includes(m), m);
  // The same container restarted twice since: 3 -> 5.
  const second = run(dir, 5);
  assert.ok(second.includes("MetricName=ContainerRestarts,Value=2,Unit=Count"));
});

test("refuses to run without a stage", () => {
  const dir = mkdtempSync(join(tmpdir(), "watch-"));
  writeFileSync(join(dir, "host.env"), "AWS_REGION=eu-central-1\n");
  writeFileSync(join(dir, "meminfo"), "MemAvailable: 1 kB\n");
  assert.throws(() => run(dir, 0));
});
