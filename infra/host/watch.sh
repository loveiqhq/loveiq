#!/usr/bin/env bash
# Runs ON the host every 5 minutes (systemd timer loveiq-watch, installed by deploy.sh). Reports what
# CloudWatch can't see from outside the machine, as metrics in namespace LoveIQ/<stage>; the alarms on
# them are in infra/lib/host-stack.ts. One summary line per run goes to the journal:
#   journalctl -u loveiq-watch
# Never reads a secret: it looks at disk, memory and docker's own state only.
set -euo pipefail
HOST_ENV=${HOST_ENV:-/opt/loveiq/host.env}
STATE=${WATCH_STATE:-/opt/loveiq/state/watch}
MEMINFO=${MEMINFO:-/proc/meminfo}
mkdir -p "$STATE"

STAGE=$(sed -n 's/^STAGE=//p' "$HOST_ENV" | tail -1)
REGION=$(sed -n 's/^AWS_REGION=//p' "$HOST_ENV" | tail -1)
[[ $STAGE =~ ^(prod|staging)$ && $REGION =~ ^[a-z0-9-]+$ ]] || {
  echo "watch: no stage or region in $HOST_ENV" >&2
  exit 1
}

now=$(date +%s)
last=$(cat "$STATE/last" 2>/dev/null || echo $((now - 300)))
[[ $last =~ ^[0-9]+$ ]] || last=$((now - 300))

disk=$(df --output=pcent / | tail -1 | tr -dc '0-9')
mem_mb=$(awk '/^MemAvailable:/ {print int($2 / 1024)}' "$MEMINFO")
# The container closest to its memory cap (docker stats reports usage as a share of the cap).
top_pct=0 top_name=none
read -r top_pct top_name < <(docker stats --no-stream --format '{{.MemPerc}} {{.Name}}' | tr -d '%' | sort -rn | head -1) || true
# Kernel memory kills (a container over its cap) since the last run.
oom=$(journalctl -k -q --no-pager --since "@$last" --until "@$now" 2>/dev/null | grep -c 'Killed process' || true)
# Restarts: each running container's RestartCount against the last run. A recreated container
# (a deploy) has a new id, so it starts a new count instead of reading as restarts.
# (No .State.Health in the template: docker errors on it for a container without a healthcheck.)
cur=$(docker ps -q | xargs -r docker inspect -f '{{.Id}} {{.RestartCount}} {{.Name}}')
restarts=0
while read -r id count _; do
  [[ -n $id ]] || continue
  prev=$(awk -v id="$id" '$1 == id {print $2}' "$STATE/restarts" 2>/dev/null || true)
  if [[ -n $prev ]] && ((count > prev)); then restarts=$((restarts + count - prev)); fi
done <<<"$cur"
unhealthy=$(docker ps -q --filter health=unhealthy | grep -c . || true)

aws cloudwatch put-metric-data --region "$REGION" --namespace "LoveIQ/$STAGE" --metric-data \
  "MetricName=DiskUsedPercent,Value=$disk,Unit=Percent" \
  "MetricName=MemoryAvailableMB,Value=$mem_mb,Unit=Megabytes" \
  "MetricName=ContainerMemoryMaxPercent,Value=${top_pct:-0},Unit=Percent" \
  "MetricName=OomKills,Value=$oom,Unit=Count" \
  "MetricName=ContainerRestarts,Value=$restarts,Unit=Count" \
  "MetricName=UnhealthyContainers,Value=$unhealthy,Unit=Count"

awk 'NF {print $1, $2}' <<<"$cur" >"$STATE/restarts"
echo "$now" >"$STATE/last"
echo "watch: disk ${disk}% | memory available ${mem_mb} MB | fullest container ${top_name:-none} at ${top_pct:-0}% of its cap | memory kills $oom | restarts $restarts | unhealthy $unhealthy"
