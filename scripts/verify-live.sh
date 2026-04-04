#!/usr/bin/env bash

set -euo pipefail

API_URL="${API_URL:-https://api-production-bd10.up.railway.app}"
FRONTEND_URL="${FRONTEND_URL:-https://frontend-production-9b23.up.railway.app}"
SESSION_TOKEN="${WISHLIST_AGENT_SESSION_TOKEN:-${SESSION_TOKEN:-}}"

frontend_status="$(curl -fsS -o /dev/null -w '%{http_code}' "$FRONTEND_URL/")"
health_json="$(curl -fsS "$API_URL/health")"

printf 'frontend_root_status=%s\n' "$frontend_status"

node -e '
const fs = require("node:fs");
const health = JSON.parse(fs.readFileSync(0, "utf8"));
const pick = (path) => path.split(".").reduce((value, key) => (value == null ? null : value[key]), health);

const summary = [
  `api_health=${health.status || "unknown"}`,
  `storage_backend=${health.storageBackend || "unknown"}`,
  `funding_strategy=${health.fundingStrategy || "unknown"}`,
  `treasury_rail=${pick("integrations.treasury.rail") || "unknown"}`,
  `x402_execution_state=${pick("integrations.treasury.executionState") || "unknown"}`,
  `ows_ready_for_worker=${pick("ows.runtime.readyForWorker")}`,
  `allium_configured=${pick("integrations.sponsors.allium.configured")}`,
  `xmtp_configured=${pick("integrations.sponsors.xmtp.configured")}`,
];

for (const line of summary) {
  console.log(line);
}

if (health.status !== "ok") {
  process.exitCode = 1;
}
' <<<"$health_json"

if [[ -n "$SESSION_TOKEN" ]]; then
  ows_setup_status="$(curl -fsS -o /tmp/wishlist-agent-ows-setup.json -w '%{http_code}' \
    -H "Authorization: Bearer $SESSION_TOKEN" \
    "$API_URL/api/ows/setup")"
  printf 'ows_setup_status=%s\n' "$ows_setup_status"
  if [[ "$ows_setup_status" == "200" ]]; then
    node -e '
      const fs = require("node:fs");
      const setup = JSON.parse(fs.readFileSync("/tmp/wishlist-agent-ows-setup.json", "utf8"));
      console.log(`ows_ready_for_worker=${setup?.runtime?.readyForWorker}`);
      console.log(`ows_wallet_funding_address=${setup?.wallet?.fundingAddress || "unknown"}`);
    '
  fi
else
  printf 'ows_setup_status=skipped (set WISHLIST_AGENT_SESSION_TOKEN to verify /api/ows/setup)\n'
fi
