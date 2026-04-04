# Deployment Architecture

This repo should be deployed on Railway for now:

- `web/` on Railway
- `api/` on Railway
- `worker/` on Railway
- Postgres on Railway

Railway Postgres or another managed Postgres is the shared system of record.

## Current live snapshot

The hosted build currently reports the following live state:

- `web`, `api`, `worker`, and Postgres are deployed on Railway
- the API returns `status: ok` on `/health`
- the live treasury default is `RLUSD` on `XRPL`
- OWS reports `readyForWorker: true` for the demo vault
- direct crypto funding is live
- `Allium` is not configured on the hosted build yet
- `XMTP` is not configured on the hosted build yet
- x402 spend is still blocked on the current RLUSD/XRPL execution rail
- MoonPay remains optional launch onboarding only

## Why this shape works

- Railway keeps the web app, API, and worker in one operational environment, which simplifies hackathon deployment and secret management.
- Railway keeps the API and worker long-lived, which is important for polling, job claiming, webhook handling, and local wallet access.
- Railway Postgres gives you a straightforward hosted Postgres backend without splitting infra across multiple providers.
- Wallet custody still stays out of Postgres. The database stores application state, not private keys.
- The first live treasury rail should default to `RLUSD` on `XRPL`.

## Sponsor-backed runtime defaults

- `RLUSD` / `XRPL` is the default treasury path for live funding.
- XMTP is the preferred notification integration for wallet-native messaging.
- Allium is the planned deposit detection and reconciliation layer.
- MoonPay is launch onboarding only and should remain optional in public-facing docs.
- The current hosted build has the crypto treasury path and OWS readiness live, but not full real-commerce execution.

Important iMessage note:

- do not document iMessage as a direct server-side channel for Wishlist Agent
- if Apple-native messaging is needed later, treat it as a user-side relay or companion-device flow, not a backend transport
- realistic server-managed notification channels are XMTP, email, push, and SMS

## Multi-user OWS runtime

The system should run many logical shopper agents on one shared worker fleet.

- one user maps to one OWS wallet, one policy, and one scoped agent token
- the worker claims jobs by `user_id` and never mixes wallet contexts across users
- OWS wallet files should live on the Railway worker host volume or equivalent mounted storage
- the browser never receives signing credentials
- Postgres stores identifiers, cached balances, and job state only

Recommended per-user OWS identifiers:

- `ows_wallet_id`
- `ows_policy_id`
- `agent_api_key_id`
- `funding_address`
- `chain_id`

Recommended worker-host storage:

- encrypted OWS wallet store
- scoped agent token file or equivalent secret material
- no owner passphrases in the worker runtime

## Recommended service boundaries

### Web

- Handles sign-in, profile editing, wishlist preview/confirm flow, public wishlist sharing, funding visibility, and audit display.
- Never touches real signing credentials.

### API

- Owns profile CRUD, wishlist CRUD, audit reads, preview scrape, screenshot intake, and funding/policy endpoints.
- Owns crypto deposit reconciliation and optional MoonPay webhook verification and job creation.
- Owns public wishlist share resolution and gift intent attribution.
- Owns canonical item identity so phase-2 cross-site sale hunting still maps back to one confirmed wishlist item.
- Owns write access to `agent_jobs`.

### Worker

- Polls or subscribes to `agent_jobs`.
- Loads one user's context per job.
- Ignores items that are still in `draft` or `clarification_needed`.
- Enforces strategy selection.
- In phase 1, monitors the original product link for price and availability changes.
- In phase 2, may evaluate alternate merchant offers for the same confirmed item.
- Runs app policy.
- Uses a scoped OWS token to call real signing/purchase adapters.
- Emits explicit notification-state audit events so surprise-mode flows stay deterministic.

## Environment contract

### API

- `DATABASE_URL`
- `STORAGE_BACKEND=postgres`
- `FIRECRAWL_API_KEY`
- `OWS_MODE` when using the local readiness scaffold
- `ALLIUM_*` if deposit detection or balance replay is enabled
- `XMTP_*` if the API emits notification events directly
- `MOONPAY_*` only if optional launch onboarding is enabled

### Worker

- `DATABASE_URL`
- `OWS_MODE=live`
- `OWS_CLI_PATH`
- `OWS_WALLET_NAME`
- `OWS_POLICY_ID`
- `OWS_AGENT_KEY_NAME`
- `OWS_AGENT_TOKEN_PATH`
- worker volume mounted at a stable path for OWS wallet material
- `ALLIUM_*` if the worker consumes deposit detection or replay data
- `XMTP_*` if the worker publishes notification events directly
- `MOONPAY_*` only if the worker needs to verify or reconcile optional launch onboarding

## OWS placement

The worker host is where OWS should live.

- Wallet files live on the Railway worker host via an attached persistent volume or equivalent mounted storage.
- The worker process reads scoped agent tokens from secure environment or encrypted storage.
- The worker should never store owner passphrases.

## Funding placement

Direct crypto funding belongs at the API boundary. MoonPay stays optional for launch onboarding.

- The web app can initiate direct deposit or optional MoonPay funding flows.
- Crypto deposits land in the user's treasury wallet.
- Optional MoonPay webhooks notify the API when that onboarding path is enabled.
- Allium-backed deposit detection should detect treasury deposits and feed the API's first-party `funding_events` table.
- The API writes `funding_events`, resolves whether the deposit is treasury-level or item-scoped, and enqueues `sync_wallet`.

## Notification delivery

The backend should treat notifications as event emissions, not as one hardwired transport.

- XMTP is the preferred partner path for wallet-native notifications.
- Email, push, and SMS are acceptable server-managed fallback channels.
- iMessage should not be modeled as a direct server-side transport in this build.

## Verification

When deploying or debugging Railway, verify from the API and worker sides separately.

API checks:

- `GET /health`
- `GET /api/ows/setup`
- `GET /api/treasury/deposit-instructions`
- `GET /api/public/wishlists/:shareSlug` for public gift-share verification if enabled

Worker checks:

- ensure the worker can read the configured OWS token path
- ensure the worker has access to the wallet volume
- ensure `readyForWorker` is true only when the wallet, policy, key, and token path are all present
- ensure the worker has a deposit-detection path if Allium is enabled
- ensure notification events can be emitted to XMTP or the selected server-managed channel

Operational rule:

- if OWS is not ready, fail closed and keep the worker in observation mode
- if direct crypto deposit reconciliation is not live yet, keep the deposit instructions visible and the queue real
- if Allium is not configured yet, keep monitoring and reconciliation behavior explicit rather than pretending deposits are already indexed

### Public gift funding reconciliation

For public gifting, the API should attach enough metadata to reconcile the webhook without ambiguity.

- Required reconciliation target: `user_id`
- Optional reconciliation target: `item_id`
- Recommended metadata: `share_slug`, `gift_intent_id`, `gift_mode`, `item_id`

Suggested modes:

- `treasury_gift`: deposit belongs to the user treasury with no allocation
- `item_gift`: deposit belongs to the user treasury but is tagged for one item

The worker should never trust a funding provider alone to decide allocation. The API should map the webhook back into first-party `funding_events` and wallet metadata before the worker sees it.

## x402 / MPP placement

x402 or MPP belongs at the worker purchase boundary.

- The worker calls the paid service or merchant adapter.
- If a `402 Payment Required` flow is returned, the worker uses the user's scoped wallet context.
- On success, the worker records the external reference and final price.
- On the current hosted RLUSD/XRPL treasury rail, x402 spend is still blocked until the execution network and merchant target are both compatible.

## Monitoring and stock changes

The worker should treat price and stock monitoring as first-class background behavior.

- Phase 1:
  - re-check the original merchant URL
  - update current price and availability
  - enqueue `evaluate_items` when a watched item becomes newly eligible
- Phase 2:
  - re-check the original URL
  - compare alternate merchant offers for the same confirmed item
  - prefer the cheapest eligible offer that still passes policy and variant requirements

If an item goes out of stock:

- do not attempt purchase
- record the stock transition in audit history
- continue monitoring

If it comes back in stock:

- record the restock event
- re-run evaluation automatically

## Security rules

- No shared hot wallet across users.
- No spend power in the browser.
- No owner passphrase in the worker.
- Every purchase attempt needs a `purchase_attempt` row and an audit event.
- Public gift funders can contribute money, but they never receive wallet control.

## Optional later changes

- Vercel can still be introduced later for the web frontend if preview deployments or edge delivery become important.
- Another managed Postgres provider can replace Railway Postgres later if scale or compliance needs change.

## Demo-friendly fallback path

If the live payment path is not ready:

- keep the worker queue real
- keep selection and policy real
- keep audit logs real
- keep the payment adapter explicit and return `integration_unconfigured`

That still demonstrates the architecture without pretending money moved when it did not.
