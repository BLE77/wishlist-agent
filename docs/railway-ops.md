# Railway Operations

This is the practical runbook for the Railway-hosted build.

## Service layout

- `web` on Railway
- `api` on Railway
- `worker` on Railway
- Postgres on Railway
- The default treasury asset for the live build is `USDC` on `X Layer`.

## Current live status

The hosted build currently reports:

- API health is `ok`
- the Railway-hosted web root responds with `200`
- wallet sign-in is modeled as an EVM wallet challenge for owner access
- the managed treasury defaults to OKX / OnchainOS on `eip155:196`
- Allium is not configured yet on the hosted build
- XMTP is not configured yet on the hosted build
- x402 spend is only live when the worker has a real X Layer treasury address, token contract, and `onchainos` runtime available

## Runtime model

Wishlist Agent uses one shared worker fleet for many logical shopper agents.

- one user maps to one wallet context
- one user maps to one managed treasury context and one scoped spend credential
- jobs are claimed by `user_id`
- wallet material stays on the worker host, not in Postgres
- the browser never holds signing power
- Allium is the planned deposit detection and replay layer
- XMTP is the preferred notification transport for wallet-native messaging
- iMessage is not modeled as a direct server-side transport

## Required env

### API

- `DATABASE_URL`
- `STORAGE_BACKEND=postgres`
- `FIRECRAWL_API_KEY`
- `WALLET_PROVIDER=okx`
- `OKX_API_KEY` or `ONCHAINOS_API_KEY`
- `OKX_FUNDING_ADDRESS` or `ONCHAINOS_EVM_ADDRESS`
- `ALLIUM_*` if deposit detection is enabled
- `XMTP_*` if the API emits notification events directly

### Worker

- `DATABASE_URL`
- `WORKER_SPEND_PROVIDER=okx`
- `WORKER_SPEND_MODE=live_ready`
- `OKX_API_KEY` or `ONCHAINOS_API_KEY`
- `ONCHAINOS_CLI_PATH` if the binary is not on `PATH`
- `WORKER_TREASURY_CHAIN_ID=eip155:196`
- `WORKER_TREASURY_ASSET=USDC`
- `WORKER_TREASURY_RPC_URL` or `XLAYER_RPC_URL`
- `WORKER_TREASURY_TOKEN_ADDRESS` or `XLAYER_USDC_ADDRESS`
- `ALLIUM_*` if the worker consumes deposit-detection streams
- `XMTP_*` if the worker emits notification events directly

### Optional MoonPay

- `MOONPAY_API_KEY`
- `MOONPAY_SECRET_KEY`
- `MOONPAY_WEBHOOK_SECRET`

MoonPay is optional launch onboarding only and should not be documented as the active dependency for the public build.

## Volume guidance

- mount a persistent Railway volume for worker-hosted `onchainos` session state if you use wallet-login-based signing
- store any scoped runtime material there or in an equivalent encrypted secret mount
- do not store owner passphrases in the app, database, or browser
- keep Postgres limited to IDs, metadata, cached balances, jobs, and audit logs

## Verification

Check the deployed services first:

```bash
railway service status -s api
railway service status -s frontend
railway service status -s worker
WISHLIST_AGENT_SESSION_TOKEN=... ./scripts/verify-live.sh
./scripts/verify-live.sh
```

Then verify API behavior:

```bash
curl -s https://api-production-bd10.up.railway.app/health
curl -s https://api-production-bd10.up.railway.app/api/wallet/setup
curl -s https://api-production-bd10.up.railway.app/api/treasury/deposit-instructions
```

If Allium is enabled, verify deposit detection is producing first-party funding events and not bypassing Postgres.

## Fail closed

- if `readyForWorker` is false, the worker should not attempt purchase
- if direct crypto funding is not reconciled yet, the app should still show deposit instructions
- if MoonPay keys are absent, the launch onboarding path stays disabled and the product still works
- if Allium is absent, the deposit detection path should remain explicit and manual rather than silently assumed
- if the X Layer treasury token contract is missing, the worker may still evaluate items but must not imply deposit detection is live
- if `onchainos` is not installed or logged in, the worker must not imply live x402 commerce is complete

## Current limitations

- direct crypto reconciliation is instruction-based until a chain listener or indexer is added
- real multi-user signing still depends on the live Railway-side OnchainOS session and treasury address
- MoonPay is documented for launch, but it is not a hard dependency for the hackathon build
- iMessage is not available as a direct server-side delivery channel; use XMTP or another server-managed channel instead
