## Local CLI Setup

Date: 2026-04-04

## Product stance

- Active Phase 1 funding path: direct crypto treasury funding
- Default treasury asset: RLUSD on XRPL
- XMTP: primary notification plan
- Allium: deposit detection plan
- MoonPay: intended launch onboarding path, but optional for the hackathon build
- Railway deployment is the current hosted target for the app, API, worker, and Postgres

### Installed CLIs

- `mp` (MoonPay CLI) version `1.26.0`
- `ows` (Open Wallet Standard CLI) installed to `/Users/bless/.ows/bin/ows`

### MoonPay CLI

- Local dev wallet created: `wishlist-agent-mp-dev`
- This is a local multi-chain wallet managed by the CLI.
- MoonPay CLI is authenticated locally.
- Verified with `mp user retrieve --json`.
- Local API-side MoonPay checkout generation works for:
  - `rlusd` to the local OWS XRPL address
  - `usdc_base` to the local OWS EVM address
- This is local-machine auth only. Railway is not authenticated to MoonPay.
- MoonPay launch onboarding still requires dashboard business/account setup before the hosted app can use it in production.

### OWS CLI

- Local wallet created: `wishlist-agent-ows-dev`
- Wallet ID: `07f23042-0f7a-44c8-9d2f-cccaecd94e62`
- Policy registered: `wishlist-agent-xrpl-dev`
- Agent key created: `wishlist-agent-shopper`
- Agent key ID: `0c3addca-e42d-4f56-b8dd-a44e7dcbe2c1`

### Secret Storage

- The raw OWS agent token is stored outside the repo at:
  - `/Users/bless/.config/wishlist-agent/ows-agent-token.txt`
- File permissions were set to `600`.

### Local API Wiring

- `/Users/bless/wishlist-agent/api/.env` now includes:
  - `MOONPAY_CLI_PATH=/Users/bless/.nvm/versions/node/v23.5.0/bin/mp`
  - `OWS_MODE=live`
  - `OWS_CLI_PATH=/Users/bless/.ows/bin/ows`
  - `OWS_WALLET_NAME=wishlist-agent-ows-dev`
  - `OWS_POLICY_ID=wishlist-agent-xrpl-dev`
  - `OWS_AGENT_KEY_NAME=wishlist-agent-shopper`
  - `OWS_AGENT_TOKEN_PATH=/Users/bless/.config/wishlist-agent/ows-agent-token.txt`
- Verified locally that the API-side OWS scaffold reports `configured: true` when `.env` is loaded.

### Repo Files Added

- Policy file for local OWS setup:
  - `/Users/bless/wishlist-agent/ops/ows-policy.xrpl.dev.json`

### Live setup reminders

- Direct crypto treasury funding is the active build path, so the live app can ship without MoonPay keys.
- RLUSD / XRPL is the default treasury rail unless a later phase explicitly changes it.
- XMTP should be treated as the primary notification integration path; iMessage should not be documented as a direct backend transport.
- Allium should be treated as the planned deposit-detection layer, not a secondary source of truth.
- MoonPay is still documented and scaffolded as the intended launch onboarding route when provider access is available.
- Railway still needs any live secrets and wallet addresses that are not already present in hosted variables.
