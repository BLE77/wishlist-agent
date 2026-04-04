#!/usr/bin/env bash

set -uo pipefail

ROOT="/Users/bless/wishlist-agent"
LOG_DIR="$ROOT/ops"
LOG_FILE="$LOG_DIR/watchdog.log"
LATEST_FILE="$LOG_DIR/watchdog-latest.txt"

mkdir -p "$LOG_DIR"
cd "$ROOT"

export PATH="/Users/bless/.nvm/versions/node/v23.5.0/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin:$PATH"

timestamp() {
  date -u +"%Y-%m-%dT%H:%M:%SZ"
}

log_section() {
  printf '\n[%s] %s\n' "$(timestamp)" "$1" | tee -a "$LOG_FILE" >> "$LATEST_FILE"
}

run_capture() {
  local label="$1"
  shift

  log_section "$label"

  if "$@" >> "$LOG_FILE" 2>&1; then
    printf 'status=ok\n' | tee -a "$LOG_FILE" >> "$LATEST_FILE"
    return 0
  else
    local exit_code=$?
    printf 'status=fail exit=%s\n' "$exit_code" | tee -a "$LOG_FILE" >> "$LATEST_FILE"
    return 0
  fi
}

{
  printf 'watchdog_run=%s\n' "$(timestamp)"
  printf 'host=%s\n' "$(hostname)"
} > "$LATEST_FILE"

run_capture "api_health" curl -fsS https://api-production-bd10.up.railway.app/health
run_capture "frontend_root" curl -fsSI https://frontend-production-9b23.up.railway.app/
run_capture "railway_api_deployments" railway deployment list -s api
run_capture "railway_frontend_deployments" railway deployment list -s frontend
run_capture "railway_worker_deployments" railway deployment list -s worker
run_capture "api_tests" bash -lc "cd '$ROOT/api' && npm test"
run_capture "worker_tests" bash -lc "cd '$ROOT/worker' && npm test"
run_capture "web_build" bash -lc "cd '$ROOT/web' && npm run build"

log_section "git_status"
git -C "$ROOT" status --short >> "$LOG_FILE" 2>&1 || true
git -C "$ROOT" status --short | sed -n '1,40p' >> "$LATEST_FILE" 2>&1 || true
