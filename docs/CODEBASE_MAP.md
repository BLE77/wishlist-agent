# Wishlist Agent Codebase Map

## Top-level services

- `api/`
  - Hono API server for wishlist preview/save, owner session/auth, profile/session bootstrap, treasury endpoints, health/integrations status.
- `worker/`
  - Shared logical shopper worker. Claims jobs, evaluates purchase policy, watches treasury balances, and executes payment adapters.
- `web/`
  - Vite frontend. Single-page owner/public wishlist UI and landing flow.

## API entrypoints

- `api/src/index.js`
  - Boot file.
- `api/src/app.js`
  - Main route registration and most API behavior.
  - Wallet auth challenge/verify, session bootstrap, `/health`, `/api/integrations/status`, `/api/wallet/setup`, `/api/ows/setup`, treasury endpoints.
- `api/src/lib/wallet-provider.js`
  - Provider abstraction between legacy OWS and new OKX / OnchainOS mode.
  - Resolves provider, chain id, runtime readiness, setup plan, and wallet-context provisioning behavior.
- `api/src/lib/ows.js`
  - Legacy OWS-specific provisioning and setup plan logic.
- `api/src/lib/storage/`
  - Storage abstraction and defaults.
  - `defaults.js` creates default profile + wallet context values.
- `api/test/api.test.js`
  - API regression coverage.

## Worker entrypoints

- `worker/src/index.js`
  - Boot file and demo seed.
- `worker/src/lib/workerService.js`
  - Main job orchestration.
- `worker/src/lib/paymentAdapter.js`
  - Spend readiness, x402 flow, OWS CLI flow, OKX / OnchainOS flow, fallback purchase rails.
- `worker/src/lib/treasuryMonitor.js`
  - Detects ERC-20 treasury balances for deposit sync.
- `worker/src/lib/postgresRepository.js`
  - Maps DB rows to worker runtime objects.
- `worker/src/lib/walletScope.js`
  - Runtime wallet scope normalization.
- `worker/test/`
  - Worker regression coverage.

## Frontend entrypoints

- `web/src/App.jsx`
  - Main SPA flow and copy.
- `web/src/App.css`
  - Current visual system and layout.

## Current migration theme

- Product is being shifted from Base/OWS-first wording toward OKX / OnchainOS + X Layer as the default managed treasury rail.
- Backward compatibility aliases still exist in some endpoints and data fields (`/api/ows/*`, `owsWalletId`, `agentApiKeyId`) even where provider-agnostic behavior is being introduced.
