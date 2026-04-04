# OWS Integration

This repo treats Open Wallet Standard as the custody and signing layer for each user's shopping treasury.

## Per-user model

Each user maps to one logical OWS stack:

1. One treasury wallet
1. One wallet policy
1. One scoped agent API key

The database stores the identifiers for that stack in `wallet_contexts`:

- `ows_wallet_id`
- `ows_policy_id`
- `agent_api_key_id`
- `funding_address`
- `chain_id`
- `treasury_asset`
- cached balances for UI/state reconciliation

Funds live in the wallet, not in the database. The database only stores references, status, and cached balance values for the app.

## Credential model

OWS uses two different credentials:

- Owner passphrase: direct wallet access, no policy enforcement
- Agent token: `ows_key_...`, policy-enforced signing path

Wishlist Agent should only use the agent token in the worker. The owner passphrase should stay out of the worker path.

## Bootstrap flow

The API now exposes a scaffolded setup plan at `GET /api/ows/setup`, and includes the same data in `GET /health`.

The setup plan describes this sequence:

1. Create the treasury wallet
1. Create a policy that allows only the wallet's canonical chain
1. Create a scoped agent key attached to that wallet and policy

The current scaffold uses the official OWS CLI shape:

```bash
ows wallet create --name "alice-treasury"
ows policy create --file policy.json
ows key create --name "alice-shopper-agent" --wallet "alice-treasury" --policy "alice-treasury-policy"
```

The generated policy template uses:

- `allowed_chains` for the chain guardrail
- optional `expires_at` when `OWS_POLICY_EXPIRES_AT` is set
- `action: "deny"`

## Runtime modes

The service is env-driven and mockable:

- `OWS_MODE=mock` keeps the integration purely descriptive
- `OWS_MODE=live` enables local CLI-backed readiness checks

The API still returns a setup plan either way, but in `live` mode it also inspects whether the local OWS CLI, wallet, policy, key, and token path are actually present.

## Environment variables

The OWS service understands these optional variables:

- `OWS_MODE`
- `OWS_CLI_PATH`
- `OWS_WALLET_NAME`
- `OWS_POLICY_ID`
- `OWS_AGENT_KEY_NAME`
- `OWS_AGENT_TOKEN_PATH`
- `OWS_POLICY_EXPIRES_AT`

If those are not set, the API still returns a complete mock setup plan for the current user.

## Runtime readiness

`GET /health` and `GET /api/ows/setup` now include `ows.runtime` with:

- `cliInstalled`
- `liveEnvConfigured`
- `tokenPath`
- `tokenPathConfigured`
- `tokenPresent`
- `walletExists`
- `policyExists`
- `agentKeyExists`
- `readyForWorker`

`readyForWorker` should only be true when the scoped agent token file exists and the named wallet, policy, and agent key are all present in the local OWS vault.

## Product rule

Never let the browser hold signing power. The public wishlist page can show funding and gift flows, but the actual agent signing path belongs to the backend worker and the scoped `ows_key_...` token.
