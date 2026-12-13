#!/usr/bin/env bash
# Watchdog fallback for the aggregator daemon: run from cron every 5 min.
#   */5 * * * * ~/hireloom/aggregator/watchdog.sh >> ~/aggregator-watchdog.log 2>&1
# It revives the engine if the heartbeat is stale (>10 min) or the pid is
# dead — covering daemon crashes and free-plan host sleeps/reboots where
# systemd may not be available. With systemd, prefer the unit's
# Restart=always and keep this as a second safety net.
set -u
cd "$(dirname "$0")/.." || exit 1
HEARTBEAT="${AGGREGATOR_HEARTBEAT:-aggregator/.daemon-heartbeat.json}"
MAX_AGE_SEC="${AGGREGATOR_HEARTBEAT_MAX_AGE:-600}"

alive=0
if [ -f "$HEARTBEAT" ]; then
  pid="$(node -e "try{console.log(JSON.parse(require('fs').readFileSync(process.argv[1],'utf8')).pid||'')}catch{console.log('')}" "$HEARTBEAT" 2>/dev/null)"
  age=$(( $(date +%s) - $(stat -c %Y "$HEARTBEAT" 2>/dev/null || echo 0) ))
  if [ -n "$pid" ] && kill -0 "$pid" 2>/dev/null && [ "$age" -lt "$MAX_AGE_SEC" ]; then
    alive=1
  fi
fi

if [ "$alive" = "1" ]; then
  echo "[watchdog] $(date -Is) daemon alive (pid $pid, heartbeat ${age}s old)"
  exit 0
fi

echo "[watchdog] $(date -Is) daemon DOWN — restarting"
# Prefer systemd when the unit exists; otherwise start detached.
if command -v systemctl >/dev/null 2>&1 && systemctl list-unit-files hireloom-aggregator.service >/dev/null 2>&1; then
  sudo systemctl restart hireloom-aggregator || systemctl --user restart hireloom-aggregator || true
else
  set -a
  [ -f "$HOME/.hireloom-aggregator.env" ] && . "$HOME/.hireloom-aggregator.env"
  set +a
  nohup node aggregator/daemon.mjs >> "$HOME/aggregator.log" 2>&1 &
  echo "[watchdog] started daemon pid $!"
fi
