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
  `wallet_setup_provider=${pick("setup.provider") || "unknown"}`,
  `wallet_runtime_ready_for_worker=${pick("setup.runtime.readyForWorker")}`,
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
  wallet_setup_status="$(curl -fsS -o /tmp/wishlist-agent-wallet-setup.json -w '%{http_code}' \
    -H "Authorization: Bearer $SESSION_TOKEN" \
    "$API_URL/api/wallet/setup")"
  printf 'wallet_setup_status=%s\n' "$wallet_setup_status"
  if [[ "$wallet_setup_status" == "200" ]]; then
    node -e '
      const fs = require("node:fs");
      const setup = JSON.parse(fs.readFileSync("/tmp/wishlist-agent-wallet-setup.json", "utf8"));
      console.log(`wallet_setup_provider=${setup?.provider || "unknown"}`);
      console.log(`wallet_ready_for_worker=${setup?.runtime?.readyForWorker}`);
      console.log(`wallet_funding_address=${setup?.wallet?.fundingAddress || "unknown"}`);
    '
  fi
else
  printf 'wallet_setup_status=skipped (set WISHLIST_AGENT_SESSION_TOKEN to verify /api/wallet/setup)\n'
fi

if [[ "${WISHLIST_AGENT_FULL_SMOKE:-}" == "true" ]]; then
  API_URL="$API_URL" node - <<'EOF'
const apiUrl = process.env.API_URL;
const userId = `smoke-${Date.now()}`;
const treasuryAsset = process.env.WISHLIST_AGENT_SMOKE_TREASURY_ASSET || 'USDC';

function print(key, value) {
  console.log(`${key}=${value}`);
}

async function request(path, options = {}, token = null) {
  const headers = new Headers(options.headers || {});
  if (options.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }

  const response = await fetch(`${apiUrl}${path}`, {
    ...options,
    headers,
  });
  const text = await response.text();
  let body = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = text;
  }
  return { status: response.status, body };
}

const bootstrap = await request('/api/session/bootstrap', {
  method: 'POST',
  body: JSON.stringify({ userId, treasuryAsset }),
});
if (![200, 201].includes(bootstrap.status)) {
  throw new Error(`bootstrap_failed:${bootstrap.status}`);
}
print('smoke_user_id', userId);
print('smoke_bootstrap_treasury_asset', treasuryAsset);

const token = bootstrap.body?.session?.token;
if (!token) {
  throw new Error('bootstrap_missing_token');
}

const createItem = await request('/api/wishlist/items', {
  method: 'POST',
  body: JSON.stringify({
    sourceType: 'screenshot',
    sourceAssetUrl: 'data:image/gif;base64,R0lGODlhAQABAAAAACwAAAAAAQABAAA=',
    normalizedTitle: 'Live Smoke Gift Card',
    merchant: 'laso.finance',
    currentPrice: 25,
    maxPrice: 25,
    fundingGoal: 25,
    size: '34',
    color: 'Blue',
    confidenceScore: 0.96,
    confirmAnswers: true,
    executionMode: 'gift_card_fallback',
    fallbackProvider: 'laso',
    fallbackProductType: 'gift_card',
    fallbackSearchQuery: 'nintendo',
    fallbackCountry: 'US',
  }),
}, token);
if (createItem.status !== 201) {
  throw new Error(`create_item_failed:${createItem.status}`);
}
const itemId = createItem.body?.id;
print('smoke_item_id', itemId);

const reconcile = await request('/api/treasury/reconcile', {
  method: 'POST',
  body: JSON.stringify({
    amount: 25,
    provider: 'crypto',
    reconciledBy: 'verify-live-script',
  }),
}, token);
if (![200, 201].includes(reconcile.status)) {
  throw new Error(`reconcile_failed:${reconcile.status}`);
}
print('smoke_reconcile_status', reconcile.status);

const fund = await request(`/api/wishlist/items/${itemId}/fund`, {
  method: 'POST',
  body: JSON.stringify({ amount: 25 }),
}, token);
if (fund.status !== 200) {
  throw new Error(`fund_failed:${fund.status}`);
}
print('smoke_fund_status', fund.status);

const approve = await request(`/api/wishlist/items/${itemId}/approve`, {
  method: 'POST',
  body: JSON.stringify({ approved: true }),
}, token);
if (approve.status !== 200) {
  throw new Error(`approve_failed:${approve.status}`);
}
print('smoke_approve_status', approve.status);

const execute = await request(`/api/wishlist/items/${itemId}/execute`, {
  method: 'POST',
}, token);
if (![200, 202, 409].includes(execute.status)) {
  throw new Error(`execute_failed:${execute.status}`);
}
print('smoke_execute_status', execute.status);
print('smoke_execute_error', execute.body?.error || 'none');

let execution = null;
for (let attemptIndex = 0; attemptIndex < 10; attemptIndex += 1) {
  await new Promise((resolve) => setTimeout(resolve, 2000));
  execution = await request(`/api/wishlist/items/${itemId}/execution`, {
    method: 'GET',
  }, token);
  if (execution.status !== 200) {
    throw new Error(`execution_fetch_failed:${execution.status}`);
  }

  const latestAttemptState = execution.body?.latestPurchaseAttempt?.state || null;
  if (execute.status === 409) {
    break;
  }
  if (latestAttemptState && latestAttemptState !== 'queued') {
    break;
  }
}

print('smoke_execution_state', execution.body?.execution?.readiness?.state || 'unknown');
print('smoke_latest_attempt_state', execution.body?.latestPurchaseAttempt?.state || 'none');
print('smoke_latest_attempt_error', execution.body?.latestPurchaseAttempt?.errorCode || 'none');
EOF
fi
