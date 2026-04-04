#!/usr/bin/env bash

set -euo pipefail

ROOT="/Users/bless/wishlist-agent"
PID_FILE="$ROOT/ops/watchdog-loop.pid"
INTERVAL_SECONDS="${WATCHDOG_INTERVAL_SECONDS:-900}"

mkdir -p "$ROOT/ops"
echo "$$" > "$PID_FILE"

while true; do
  "$ROOT/scripts/watchdog.sh"
  sleep "$INTERVAL_SECONDS"
done
