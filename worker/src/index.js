import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';

import { MemoryWorkerRepository } from './lib/memoryRepository.js';
import { PostgresWorkerRepository } from './lib/postgresRepository.js';
import { createNotificationAdapterFromEnv } from './lib/notificationAdapter.js';
import { OkxManagedWalletRuntime, isOkxManagedAccountId, resolveOkxAgentCredentialId } from './lib/okxManagedWallet.js';
import { createPaymentAdapterFromEnv } from './lib/paymentAdapter.js';
import { createWorkerRepositoryFromEnv } from './lib/repositoryFactory.js';
import { createTreasuryMonitorFromEnv } from './lib/treasuryMonitor.js';
import { createWorkerService } from './lib/workerService.js';

function createDemoSeed() {
  return {
    profile: {
      userId: 'demo-user',
      fullName: 'Demo User',
      hasShippingAddress: true,
      purchaseMode: 'priority_queue',
      focusItemId: null,
    },
    walletContext: {
      userId: 'demo-user',
      walletProvider: 'okx',
      walletId: 'okx-demo-wallet',
      apiCredentialId: 'okx_key_demo_shopper',
      owsWalletId: 'okx-demo-wallet',
      agentApiKeyId: 'okx_key_demo_shopper',
      chainId: 'eip155:196',
      treasuryAsset: 'USDC',
      fundingAddress: '0x000000000000000000000000000000000000dEaD',
      availableBalance: 160,
    },
    items: [
      {
        id: 'item-priority-1',
        userId: 'demo-user',
        normalizedTitle: 'Blue Jeans',
        merchant: 'shop.example.com',
        walletProvider: 'okx',
        walletId: 'okx-demo-wallet',
        owsWalletId: 'okx-demo-wallet',
        treasuryAsset: 'USDC',
        chainId: 'eip155:196',
        status: 'active',
        currentPrice: 88,
        maxPrice: 90,
        reservedAmount: 90,
        priority: 1,
        autoBuyEnabled: true,
        confidenceScore: 0.92,
        productType: 'physical',
        desiredVariant: { size: '34', color: 'Blue' },
        selectedVariant: { size: '34', color: 'Blue' },
        paymentRail: 'x402',
        createdAt: '2026-04-03T21:00:00.000Z',
      },
    ],
    jobs: [
      {
        id: 'job-evaluate-demo',
        userId: 'demo-user',
        jobType: 'evaluate_items',
        state: 'pending',
        runAt: new Date().toISOString(),
      },
    ],
  };
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function normalizeValue(value) {
  const next = String(value ?? '').trim();
  return next.length > 0 ? next : null;
}

function normalizeAddress(value) {
  const next = normalizeValue(value);
  return next && /^0x[a-fA-F0-9]{40}$/.test(next) ? next : null;
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];

    req.on('data', (chunk) => {
      chunks.push(chunk);
    });

    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8').trim();
      if (!raw) {
        resolve({});
        return;
      }

      try {
        resolve(JSON.parse(raw));
      } catch (error) {
        reject(error);
      }
    });

    req.on('error', reject);
  });
}

function sendJson(res, statusCode, body) {
  res.writeHead(statusCode, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body));
}

function isAuthorizedInternalRequest(req, env = process.env) {
  const expected = normalizeValue(env.WORKER_INTERNAL_SECRET);
  if (!expected) return false;

  const secretHeader = normalizeValue(req.headers['x-worker-internal-secret']);
  if (secretHeader && secretHeader === expected) return true;

  const authorization = normalizeValue(req.headers.authorization);
  if (!authorization) return false;

  const bearerPrefix = 'bearer ';
  return authorization.toLowerCase().startsWith(bearerPrefix)
    && authorization.slice(bearerPrefix.length).trim() === expected;
}

async function handleInternalOkxProvision(req, res, okxManagedWalletRuntime) {
  if (!isAuthorizedInternalRequest(req)) {
    sendJson(res, 401, {
      error: 'unauthorized',
      reason: 'missing_or_invalid_worker_internal_secret',
    });
    return;
  }

  let body;
  try {
    body = await readJsonBody(req);
  } catch {
    sendJson(res, 400, {
      error: 'invalid_json',
      reason: 'request_body_must_be_json',
    });
    return;
  }

  const chainSelector = String(body.chainSelector || 'xlayer').trim() || 'xlayer';
  const existingAccountId = isOkxManagedAccountId(body.existingWalletId) ? body.existingWalletId : null;
  const result = okxManagedWalletRuntime.provisionWallet({
    existingAccountId,
    chainSelector,
  });

  if (!result.ok) {
    sendJson(res, 500, {
      error: 'okx_wallet_provision_failed',
      message: result.error?.message || 'Unable to provision a managed OKX wallet account',
    });
    return;
  }

  sendJson(res, 200, {
    ok: true,
    wallet: {
      walletProvider: 'okx',
      walletId: result.wallet.accountId,
      apiCredentialId: resolveOkxAgentCredentialId(process.env),
      walletName: result.wallet.accountName,
      fundingAddress: result.wallet.fundingAddress,
      chainId: result.wallet.chainId,
      treasuryAsset: 'USDC',
    },
  });
}

async function handleInternalOkxRuntime(req, res, okxManagedWalletRuntime) {
  if (!isAuthorizedInternalRequest(req)) {
    sendJson(res, 401, {
      error: 'unauthorized',
      reason: 'missing_or_invalid_worker_internal_secret',
    });
    return;
  }

  const status = okxManagedWalletRuntime.getStatus('xlayer');
  const addresses = status.ok ? okxManagedWalletRuntime.getAddresses('xlayer') : null;

  sendJson(res, 200, {
    ok: Boolean(status.ok),
    runtime: {
      cliAvailable: okxManagedWalletRuntime.cliAvailable(),
      loggedIn: Boolean(status.status?.loggedIn),
      currentAccountId: status.status?.currentAccountId || null,
      currentAccountName: status.status?.currentAccountName || null,
      fundingAddress: addresses?.ok ? addresses.wallet.fundingAddress : null,
    },
  });
}

function startHealthServer({ okxManagedWalletRuntime }) {
  const rawPort = Number(process.env.PORT || 8080);
  const port = Number.isFinite(rawPort) && rawPort > 0 ? rawPort : 8080;
  const server = createServer((req, res) => {
    if (req.url === '/health') {
      sendJson(res, 200, { status: 'ok', service: 'worker' });
      return;
    }

    if (req.method === 'POST' && req.url === '/internal/okx/wallets/provision') {
      handleInternalOkxProvision(req, res, okxManagedWalletRuntime).catch((error) => {
        console.error(error);
        sendJson(res, 500, {
          error: 'internal_worker_error',
          message: error.message || 'Unexpected worker error',
        });
      });
      return;
    }

    if (req.method === 'GET' && req.url === '/internal/okx/runtime') {
      handleInternalOkxRuntime(req, res, okxManagedWalletRuntime).catch((error) => {
        console.error(error);
        sendJson(res, 500, {
          error: 'internal_worker_error',
          message: error.message || 'Unexpected worker error',
        });
      });
      return;
    }

    res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' });
    res.end('worker ok');
  });

  server.listen(port, '0.0.0.0', () => {
    console.log(`[worker:http] listening on http://0.0.0.0:${port}`);
  });

  return server;
}

async function main() {
  const okxManagedWalletRuntime = new OkxManagedWalletRuntime({ env: process.env });
  startHealthServer({ okxManagedWalletRuntime });

  const workerId = process.env.WORKER_ID || `wishlist-worker-${randomUUID().slice(0, 8)}`;
  const repository = createWorkerRepositoryFromEnv({
    env: process.env,
    demoSeed: createDemoSeed(),
    memoryFactory: (seed) => new MemoryWorkerRepository(seed),
    postgresFactory: (options) => new PostgresWorkerRepository(options),
  });

  await repository.initialize?.();

  const worker = createWorkerService({
    repository,
    paymentAdapter: createPaymentAdapterFromEnv(process.env),
    notificationAdapter: createNotificationAdapterFromEnv(process.env),
    treasuryMonitor: createTreasuryMonitorFromEnv(process.env),
    workerId,
  });
  const pollIntervalMs = Number(process.env.WORKER_POLL_INTERVAL_MS || 15000);
  const runOnceOnly = process.env.WORKER_RUN_ONCE === '1';

  do {
    const detected = await worker.scanTreasuryBalances();
    const processed = await worker.runOnce();
    console.log(`[worker:${workerId}] processed ${processed} job(s); detected ${detected} treasury update(s)`);

    if (process.env.WORKER_DEMO_SNAPSHOT === '1') {
      if (typeof repository.snapshot === 'function') {
        console.log(JSON.stringify(repository.snapshot(), null, 2));
      }
    }

    if (runOnceOnly) {
      break;
    }

    await sleep(pollIntervalMs);
  } while (true);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
