import { randomUUID } from 'node:crypto';

import { MemoryWorkerRepository } from './lib/memoryRepository.js';
import { PostgresWorkerRepository } from './lib/postgresRepository.js';
import { createNotificationAdapterFromEnv } from './lib/notificationAdapter.js';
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
      owsWalletId: 'ows-demo-wallet',
      agentApiKeyId: 'ows_key_demo_shopper',
      chainId: 'base:mainnet',
      treasuryAsset: 'USDC',
      fundingAddress: 'treasury-demo-address',
      availableBalance: 160,
    },
    items: [
      {
        id: 'item-priority-1',
        userId: 'demo-user',
        normalizedTitle: 'Blue Jeans',
        merchant: 'shop.example.com',
        owsWalletId: 'ows-demo-wallet',
        treasuryAsset: 'USDC',
        chainId: 'base:mainnet',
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

async function main() {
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
