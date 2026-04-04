# Live Setup Checklist

This is the operator checklist for the current Railway-hosted build.

## Current live status

From the live `/health` snapshot:

- `web`, `api`, `worker`, and Postgres are live on Railway
- direct crypto treasury funding is the active Phase 1 funding path
- treasury asset defaults to `RLUSD` on `XRPL`
- OWS is live-ready for the demo vault and reports `readyForWorker: true`
- the hosted build still has `Allium` unconfigured
- the hosted build still has `XMTP` unconfigured
- x402 spend is still blocked on the current RLUSD/XRPL treasury rail
- MoonPay is optional launch onboarding only, not the active public dependency

## Execution modes

- `OWS_MODE=mock` is for local scaffold/readiness work
- `OWS_MODE=live` is for the Railway-hosted runtime and the local CLI-backed demo vault
- `fundingStrategy=crypto_first` is the active product mode on the hosted build

## Approval gate

The approval gate is the pre-purchase policy check. An item can only move into execution when:

- the item is confirmed and no longer in clarification
- auto-buy is enabled
- the reserved or funded amount covers the target price
- physical items have a shipping address on file
- confidence is above threshold
- price is at or below the max price
- the selected variant matches exactly
- the merchant is allowed
- the payment rail is acceptable for the current execution mode
- the source item is still available

This gate explains why an item is or is not spend-ready. It is not the payment rail itself.

## What is optional

- MoonPay launch onboarding
- MoonPay widget/session support
- MoonPay webhook verification

MoonPay is documented as the intended onboarding path for launch, but it should not block the hackathon build.

## Required inputs for a new live vault

- a real treasury wallet address for the active user or replacement demo account
- OWS live wallet/policy/agent-token values if you want the worker to sign against a live vault
- Allium API or stream credentials if you want automated deposit detection
- XMTP credentials if you want wallet-native notifications
- any provider secrets required for optional MoonPay onboarding

## Railway variables to verify

- `DATABASE_URL`
- `FIRECRAWL_API_KEY`
- `STORAGE_BACKEND=postgres`
- `OWS_MODE`
- `OWS_CLI_PATH`
- `OWS_WALLET_NAME`
- `OWS_POLICY_ID`
- `OWS_AGENT_KEY_NAME`
- `OWS_AGENT_TOKEN_PATH`
- `ALLIUM_WEBHOOK_SECRET` if deposit detection is enabled
- `ALLIUM_API_KEY` or stream creds if detection is enabled
- `XMTP_*` if wallet-native notifications are enabled
- `MOONPAY_API_KEY` if launch onboarding is enabled
- `MOONPAY_SECRET_KEY` if launch onboarding is enabled
- `MOONPAY_WEBHOOK_SECRET` if launch onboarding is enabled

## Operational gaps

- direct crypto deposit reconciliation is still instruction-based until a chain listener or indexer is added
- the hosted build does not yet have Allium configured, so deposit detection is still manual / webhook-driven
- the hosted build does not yet have XMTP configured, so live wallet-native notifications are still off
- x402 spend is still blocked on the current RLUSD/XRPL treasury rail
- MoonPay stays optional until the business onboarding path is completed
- iMessage is not a direct server-side notification channel for this build

## Verification commands

```bash
WISHLIST_AGENT_SESSION_TOKEN=... ./scripts/verify-live.sh
./scripts/verify-live.sh
railway service status -s api
railway service status -s frontend
railway service status -s worker
curl -s https://api-production-bd10.up.railway.app/health
```
