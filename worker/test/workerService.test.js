import test from 'node:test';
import assert from 'node:assert/strict';

import { MemoryWorkerRepository } from '../src/lib/memoryRepository.js';
import { NoopPaymentAdapter } from '../src/lib/paymentAdapter.js';
import { createWorkerService } from '../src/lib/workerService.js';

function createSeed(overrides = {}) {
  return {
    profile: {
      userId: 'demo-user',
      hasShippingAddress: true,
      purchaseMode: 'priority_queue',
      focusItemId: null,
    },
    walletContext: {
      userId: 'demo-user',
      walletProvider: 'okx',
      owsWalletId: 'ows-demo-wallet',
      agentApiKeyId: 'ows_key_demo_shopper',
      chainId: 'eip155:196',
      treasuryAsset: 'USDC',
      fundingAddress: '0x1234567890abcdef1234567890abcdef12345678',
      availableBalance: 120,
    },
    items: [
      {
        id: 'item-1',
        userId: 'demo-user',
        normalizedTitle: 'Blue Jeans',
        merchant: 'shop.example.com',
        status: 'active',
        currentPrice: 88,
        maxPrice: 90,
        reservedAmount: 90,
        priority: 1,
        autoBuyEnabled: true,
        confidenceScore: 0.9,
        productType: 'physical',
        desiredVariant: { size: '34', color: 'Blue' },
        selectedVariant: { size: '34', color: 'Blue' },
        paymentRail: 'x402',
        createdAt: '2026-04-03T21:00:00.000Z',
      },
    ],
    jobs: [
      {
        id: 'job-1',
        userId: 'demo-user',
        jobType: 'evaluate_items',
        state: 'pending',
        runAt: '2026-04-03T21:30:00.000Z',
      },
    ],
    ...overrides,
  };
}

test('runOnce selects a candidate and enqueues an attempt_purchase job', async () => {
  const repository = new MemoryWorkerRepository(createSeed());
  const now = () => new Date('2026-04-03T21:31:00.000Z');
  const worker = createWorkerService({ repository, now, logger: { info() {} } });

  const processed = await worker.runOnce();
  const snapshot = repository.snapshot();

  assert.equal(processed, 1);
  assert.equal(snapshot.jobs.find((job) => job.id === 'job-1').state, 'completed');
  assert.ok(snapshot.jobs.find((job) => job.jobType === 'attempt_purchase'));
  assert.ok(snapshot.purchaseAttempts.length === 1);
  assert.equal(snapshot.auditLogs[0].eventType, 'candidate_selected');
});

test('evaluate_items suppresses duplicate purchase attempts for the same item', async () => {
  const repository = new MemoryWorkerRepository(createSeed({
    jobs: [
      {
        id: 'job-evaluate',
        userId: 'demo-user',
        jobType: 'evaluate_items',
        state: 'pending',
        runAt: '2026-04-03T21:30:00.000Z',
      },
      {
        id: 'job-open-attempt',
        userId: 'demo-user',
        itemId: 'item-1',
        jobType: 'attempt_purchase',
        state: 'pending',
        runAt: '2026-04-03T21:45:00.000Z',
        payload: { purchaseAttemptId: 'attempt-open' },
      },
    ],
    purchaseAttempts: [
      {
        id: 'attempt-open',
        userId: 'demo-user',
        itemId: 'item-1',
        state: 'queued',
      },
    ],
  }));
  const now = () => new Date('2026-04-03T21:31:00.000Z');
  const worker = createWorkerService({ repository, now, logger: { info() {} } });

  await worker.runOnce();
  const snapshot = repository.snapshot();

  assert.equal(snapshot.jobs.find((job) => job.id === 'job-evaluate').state, 'completed');
  assert.equal(snapshot.jobs.filter((job) => job.jobType === 'attempt_purchase' && job.id !== 'job-open-attempt').length, 0);
  assert.equal(snapshot.auditLogs[0].eventType, 'candidate_selection_suppressed_duplicate');
});

test('evaluate_items does not create purchase attempts for items awaiting final approval', async () => {
  const repository = new MemoryWorkerRepository(createSeed({
    items: [
      {
        id: 'item-final-approval',
        userId: 'demo-user',
        normalizedTitle: 'Blue Jeans',
        merchant: 'shop.example.com',
        status: 'confirmed',
        currentPrice: 88,
        maxPrice: 90,
        reservedAmount: 90,
        priority: 1,
        autoBuyEnabled: true,
        confidenceScore: 0.9,
        productType: 'physical',
        desiredVariant: { size: '34', color: 'Blue' },
        selectedVariant: { size: '34', color: 'Blue' },
        paymentRail: 'x402',
        finalApprovalRequired: true,
        finalApprovalStatus: 'pending',
        createdAt: '2026-04-03T21:00:00.000Z',
      },
    ],
    jobs: [
      {
        id: 'job-final-approval',
        userId: 'demo-user',
        jobType: 'evaluate_items',
        state: 'pending',
        runAt: '2026-04-03T21:30:00.000Z',
      },
    ],
  }));
  const now = () => new Date('2026-04-03T21:31:00.000Z');
  const worker = createWorkerService({ repository, now, logger: { info() {} } });

  await worker.runOnce();
  const snapshot = repository.snapshot();

  assert.equal(snapshot.jobs.find((job) => job.id === 'job-final-approval').state, 'completed');
  assert.equal(snapshot.purchaseAttempts.length, 0);
  assert.equal(snapshot.jobs.filter((job) => job.jobType === 'attempt_purchase').length, 0);
  assert.equal(snapshot.auditLogs[0].eventType, 'worker_idle');
  assert.equal(snapshot.auditLogs[0].metadata.selectionReason, 'final_approval_pending');
});

test('attempt_purchase jobs are blocked before execution when final approval is still pending', async () => {
  const repository = new MemoryWorkerRepository(createSeed({
    items: [
      {
        id: 'item-final-approval',
        userId: 'demo-user',
        normalizedTitle: 'Blue Jeans',
        merchant: 'shop.example.com',
        status: 'confirmed',
        currentPrice: 88,
        maxPrice: 90,
        reservedAmount: 90,
        priority: 1,
        autoBuyEnabled: true,
        confidenceScore: 0.9,
        productType: 'physical',
        desiredVariant: { size: '34', color: 'Blue' },
        selectedVariant: { size: '34', color: 'Blue' },
        paymentRail: 'x402',
        finalApprovalRequired: true,
        finalApprovalStatus: 'pending',
        createdAt: '2026-04-03T21:00:00.000Z',
      },
    ],
    jobs: [
      {
        id: 'job-final-attempt',
        userId: 'demo-user',
        itemId: 'item-final-approval',
        jobType: 'attempt_purchase',
        state: 'pending',
        runAt: '2026-04-03T21:30:00.000Z',
        payload: { purchaseAttemptId: 'attempt-final' },
      },
    ],
    purchaseAttempts: [
      {
        id: 'attempt-final',
        userId: 'demo-user',
        itemId: 'item-final-approval',
        state: 'queued',
      },
    ],
  }));
  let executeCalled = false;
  const paymentAdapter = {
    async executePurchase() {
      executeCalled = true;
      return {
        status: 'succeeded',
        finalPrice: 88,
      };
    },
  };
  const now = () => new Date('2026-04-03T21:31:00.000Z');
  const worker = createWorkerService({ repository, paymentAdapter, now, logger: { info() {} } });

  await worker.runOnce();
  const snapshot = repository.snapshot();

  assert.equal(executeCalled, false);
  assert.equal(snapshot.purchaseAttempts.find((entry) => entry.id === 'attempt-final').state, 'blocked_final_approval');
  assert.equal(snapshot.jobs.find((job) => job.id === 'job-final-attempt').state, 'completed');
  assert.equal(snapshot.auditLogs[0].eventType, 'purchase_blocked_final_approval');
});

test('policy-denied attempts persist the first denial reason and detail', async () => {
  const repository = new MemoryWorkerRepository(createSeed({
    profile: {
      userId: 'demo-user',
      hasShippingAddress: false,
      purchaseMode: 'priority_queue',
      focusItemId: null,
    },
    items: [
      {
        id: 'item-policy-denied',
        userId: 'demo-user',
        normalizedTitle: 'Physical Item',
        merchant: 'shop.example.com',
        status: 'confirmed',
        currentPrice: 88,
        maxPrice: 90,
        reservedAmount: 90,
        priority: 1,
        autoBuyEnabled: true,
        confidenceScore: 0.9,
        productType: 'physical',
        desiredVariant: { size: '34', color: 'Blue' },
        selectedVariant: { size: '34', color: 'Blue' },
        paymentRail: 'x402',
        finalApprovalRequired: false,
        createdAt: '2026-04-03T21:00:00.000Z',
      },
    ],
    jobs: [
      {
        id: 'job-policy-denied',
        userId: 'demo-user',
        itemId: 'item-policy-denied',
        jobType: 'attempt_purchase',
        state: 'pending',
        runAt: '2026-04-03T21:30:00.000Z',
        payload: { purchaseAttemptId: 'attempt-policy-denied' },
      },
    ],
    purchaseAttempts: [
      {
        id: 'attempt-policy-denied',
        userId: 'demo-user',
        itemId: 'item-policy-denied',
        state: 'queued',
      },
    ],
  }));
  const paymentAdapter = {
    getSpendReadiness() {
      return { state: 'live_ready' };
    },
    async executePurchase() {
      throw new Error('executePurchase should not be called when policy denies');
    },
  };
  const now = () => new Date('2026-04-03T21:31:00.000Z');
  const worker = createWorkerService({ repository, paymentAdapter, now, logger: { info() {} } });

  await worker.runOnce();
  const snapshot = repository.snapshot();
  const attempt = snapshot.purchaseAttempts.find((entry) => entry.id === 'attempt-policy-denied');
  const denialLog = snapshot.auditLogs.find((entry) => entry.eventType === 'policy_denied');

  assert.equal(attempt.state, 'policy_denied');
  assert.equal(attempt.errorCode, 'shipping_address_required');
  assert.match(attempt.errorDetail, /shipping_address_required/);
  assert.equal(denialLog?.eventType, 'policy_denied');
});

test('non-live spend config blocks purchase attempts without retrying', async () => {
  const repository = new MemoryWorkerRepository(createSeed({
    jobs: [
      {
        id: 'job-2',
        userId: 'demo-user',
        itemId: 'item-1',
        jobType: 'attempt_purchase',
        state: 'pending',
        runAt: '2026-04-03T21:30:00.000Z',
        payload: { purchaseAttemptId: 'attempt-1' },
      },
    ],
    purchaseAttempts: [
      {
        id: 'attempt-1',
        userId: 'demo-user',
        itemId: 'item-1',
        state: 'queued',
      },
    ],
  }));
  const now = () => new Date('2026-04-03T21:31:00.000Z');
  const worker = createWorkerService({ repository, now, logger: { info() {} } });

  await worker.runOnce();
  const snapshot = repository.snapshot();
  const attempt = snapshot.purchaseAttempts.find((entry) => entry.id === 'attempt-1');

  assert.equal(attempt.state, 'blocked_non_live');
  assert.equal(attempt.errorCode, 'non_live_treasury_mode');
  assert.equal(snapshot.jobs.find((job) => job.id === 'job-2').state, 'completed');
  assert.equal(snapshot.jobs.filter((job) => job.jobType === 'attempt_purchase' && job.id !== 'job-2').length, 0);
  assert.equal(snapshot.auditLogs[0].eventType, 'purchase_blocked_non_live');
});

test('retry_scheduled purchase jobs are claimable again when due', async () => {
  const repository = new MemoryWorkerRepository(createSeed({
    jobs: [
      {
        id: 'job-2-retry',
        userId: 'demo-user',
        itemId: 'item-1',
        jobType: 'attempt_purchase',
        state: 'retry_scheduled',
        runAt: '2026-04-03T21:30:00.000Z',
        payload: { purchaseAttemptId: 'attempt-retry' },
      },
    ],
    purchaseAttempts: [
      {
        id: 'attempt-retry',
        userId: 'demo-user',
        itemId: 'item-1',
        state: 'retryable',
      },
    ],
  }));
  const now = () => new Date('2026-04-03T21:31:00.000Z');
  const worker = createWorkerService({ repository, now, logger: { info() {} } });

  await worker.runOnce();
  const snapshot = repository.snapshot();

  assert.equal(snapshot.jobs.find((job) => job.id === 'job-2-retry').state, 'completed');
  assert.equal(snapshot.purchaseAttempts.find((entry) => entry.id === 'attempt-retry').state, 'blocked_non_live');
});

test('live-ready spend config surfaces awaiting_live_adapter without retrying', async () => {
  const repository = new MemoryWorkerRepository(createSeed({
    jobs: [
      {
        id: 'job-2-live',
        userId: 'demo-user',
        itemId: 'item-1',
        jobType: 'attempt_purchase',
        state: 'pending',
        runAt: '2026-04-03T21:30:00.000Z',
        payload: { purchaseAttemptId: 'attempt-live' },
      },
    ],
    purchaseAttempts: [
      {
        id: 'attempt-live',
        userId: 'demo-user',
        itemId: 'item-1',
        state: 'queued',
      },
    ],
  }));
  const paymentAdapter = new NoopPaymentAdapter({
    env: {
      WORKER_SPEND_MODE: 'live_ready',
      WORKER_SPEND_PROVIDER: 'ows',
      OWS_WALLET_ID: 'ows-demo-wallet',
      OWS_AGENT_API_KEY_ID: 'ows_key_demo_shopper',
      OWS_CHAIN_ID: 'base:mainnet',
      OWS_TREASURY_ASSET: 'USDC',
    },
  });
  const now = () => new Date('2026-04-03T21:31:00.000Z');
  const worker = createWorkerService({ repository, paymentAdapter, now, logger: { info() {} } });

  await worker.runOnce();
  const snapshot = repository.snapshot();
  const attempt = snapshot.purchaseAttempts.find((entry) => entry.id === 'attempt-live');

  assert.equal(attempt.state, 'awaiting_live_adapter');
  assert.equal(attempt.errorCode, 'live_adapter_stubbed');
  assert.equal(snapshot.jobs.find((job) => job.id === 'job-2-live').state, 'completed');
  assert.equal(snapshot.auditLogs[0].eventType, 'purchase_live_ready_stubbed');
});

test('gift-card fallback readiness is blocked honestly before execution', async () => {
  const repository = new MemoryWorkerRepository(createSeed({
    items: [
      {
        id: 'item-gift-card',
        userId: 'demo-user',
        normalizedTitle: 'Gift Card Item',
        merchant: 'shop.example.com',
        status: 'confirmed',
        currentPrice: 25,
        maxPrice: 30,
        reservedAmount: 30,
        priority: 1,
        autoBuyEnabled: true,
        confidenceScore: 0.9,
        productType: 'digital',
        desiredVariant: { denomination: '25' },
        selectedVariant: { denomination: '25' },
        paymentRail: 'x402',
        executionMode: 'gift_card_fallback',
        fallbackProvider: 'laso',
        fallbackProductType: 'gift_card',
        fallbackSearchQuery: 'nintendo',
        createdAt: '2026-04-03T21:00:00.000Z',
      },
    ],
    jobs: [
      {
        id: 'job-gift-fallback',
        userId: 'demo-user',
        itemId: 'item-gift-card',
        jobType: 'attempt_purchase',
        state: 'pending',
        runAt: '2026-04-03T21:30:00.000Z',
        payload: { purchaseAttemptId: 'attempt-gift-fallback' },
      },
    ],
    purchaseAttempts: [
      {
        id: 'attempt-gift-fallback',
        userId: 'demo-user',
        itemId: 'item-gift-card',
        state: 'queued',
      },
    ],
  }));
  const paymentAdapter = new NoopPaymentAdapter({
    env: {
      WORKER_SPEND_MODE: 'live_ready',
      WORKER_SPEND_PROVIDER: 'ows',
      OWS_WALLET_ID: 'ows-demo-wallet',
      OWS_AGENT_API_KEY_ID: 'ows_key_demo_shopper',
      OWS_CHAIN_ID: 'base:mainnet',
      OWS_TREASURY_ASSET: 'USDC',
    },
  });
  const now = () => new Date('2026-04-03T21:31:00.000Z');
  const worker = createWorkerService({ repository, paymentAdapter, now, logger: { info() {} } });

  await worker.runOnce();
  const snapshot = repository.snapshot();
  const attempt = snapshot.purchaseAttempts.find((entry) => entry.id === 'attempt-gift-fallback');

  assert.equal(attempt.state, 'awaiting_gift_card_fallback_adapter');
  assert.equal(attempt.errorCode, 'gift_card_fallback_adapter_stubbed');
  assert.equal(snapshot.jobs.find((job) => job.id === 'job-gift-fallback').state, 'completed');
  assert.equal(snapshot.auditLogs[0].eventType, 'purchase_awaiting_gift_card_fallback_adapter');
});

test('procured fallback instruments are recorded without marking the item purchased', async () => {
  const repository = new MemoryWorkerRepository(createSeed({
    items: [
      {
        id: 'item-gift-card',
        userId: 'demo-user',
        normalizedTitle: 'Gift Card Item',
        merchant: 'shop.example.com',
        status: 'confirmed',
        currentPrice: 25,
        maxPrice: 30,
        reservedAmount: 30,
        priority: 1,
        autoBuyEnabled: true,
        confidenceScore: 0.9,
        productType: 'digital',
        desiredVariant: { denomination: '25' },
        selectedVariant: { denomination: '25' },
        paymentRail: 'mpp',
        executionMode: 'gift_card_fallback',
        fallbackProvider: 'laso',
        fallbackProductType: 'gift_card',
        fallbackSearchQuery: 'nintendo',
        finalApprovalRequired: false,
        createdAt: '2026-04-03T21:00:00.000Z',
      },
    ],
    jobs: [
      {
        id: 'job-gift-procured',
        userId: 'demo-user',
        itemId: 'item-gift-card',
        jobType: 'attempt_purchase',
        state: 'pending',
        runAt: '2026-04-03T21:30:00.000Z',
        payload: { purchaseAttemptId: 'attempt-gift-procured' },
      },
    ],
    purchaseAttempts: [
      {
        id: 'attempt-gift-procured',
        userId: 'demo-user',
        itemId: 'item-gift-card',
        state: 'queued',
      },
    ],
  }));
  const capturedIntents = [];
  const paymentAdapter = {
    getSpendReadiness() {
      return {
        state: 'live_ready',
      };
    },
    async executePurchase() {
      return {
        status: 'gift_card_procured',
        code: 'laso_gift_card_procured',
        message: 'Procured a Laso gift-card fallback for Gift Card Item.',
        finalPrice: 25,
        externalRef: 'gc_123',
        artifact: {
          cardId: 'gc_123',
          hasRedemptionCode: true,
        },
        secureDelivery: {
          kind: 'gift_card',
          provider: 'laso',
          productName: 'Nintendo eShop',
          amount: 25,
          currency: 'USD',
          redemptionCode: 'NINTENDO-ABCD-1234',
          pinCode: '7777',
          redemptionUrl: 'https://redeem.example/gc_123',
        },
      };
    },
  };
  const notificationAdapter = {
    getReadiness() {
      return {
        source: 'test',
        configured: true,
        selectedChannels: ['xmtp', 'in_app'],
        readyChannels: ['xmtp', 'in_app'],
        readiness: {
          xmtp: { ready: true, details: {} },
          in_app: { ready: true, details: {} },
          sms: { ready: false, details: {} },
          push: { ready: false, details: {} },
        },
      };
    },
    async emitNotificationIntent(intent) {
      capturedIntents.push(intent);
      return {
        status: 'delivered',
        deliveryState: 'delivered',
        channels: intent.channels,
        selectedChannels: intent.channels,
        readyChannels: ['xmtp', 'in_app'],
        readiness: this.getReadiness(),
      };
    },
  };
  const now = () => new Date('2026-04-03T21:31:00.000Z');
  const worker = createWorkerService({
    repository,
    paymentAdapter,
    notificationAdapter,
    now,
    logger: { info() {} },
  });

  await worker.runOnce();
  const snapshot = repository.snapshot();
  const attempt = snapshot.purchaseAttempts.find((entry) => entry.id === 'attempt-gift-procured');
  const item = snapshot.items.find((entry) => entry.id === 'item-gift-card');

  assert.equal(attempt.state, 'gift_card_procured');
  assert.equal(attempt.finalPrice, 25);
  assert.equal(item.status, 'confirmed');
  assert.equal(snapshot.jobs.find((job) => job.id === 'job-gift-procured').state, 'completed');
  assert.equal(snapshot.auditLogs[0].eventType, 'purchase_notification_intent_emitted');
  assert.equal(snapshot.auditLogs[1].eventType, 'gift_card_fallback_procured');
  assert.equal(capturedIntents.length, 1);
  assert.match(capturedIntents[0].metadata.secureDelivery.xmtpMessage, /NINTENDO-ABCD-1234/);
  assert.equal(snapshot.auditLogs[0].metadata.intent.metadata.secureDelivery, undefined);
  assert.equal(snapshot.auditLogs[1].metadata.result.secureDelivery, undefined);
  assert.equal(snapshot.jobs.find((job) => job.id === 'job-gift-procured').result.result.secureDelivery, undefined);
  assert.equal(JSON.stringify(snapshot.auditLogs).includes('NINTENDO-ABCD-1234'), false);
});

test('provider-side payment rails wait for real onchain funds instead of failing terminally', async () => {
  const repository = new MemoryWorkerRepository(createSeed({
    items: [
      {
        id: 'item-laso-auth',
        userId: 'demo-user',
        normalizedTitle: 'Nintendo Gift Card via Laso',
        merchant: 'laso.finance',
        status: 'confirmed',
        currentPrice: 25,
        maxPrice: 25,
        fundedAmount: 25,
        reservedAmount: 25,
        priority: 1,
        autoBuyEnabled: true,
        confidenceScore: 0.95,
        productType: 'digital',
        desiredVariant: { denomination: '25' },
        selectedVariant: { denomination: '25' },
        paymentRail: 'mpp',
        executionMode: 'gift_card_fallback',
        fallbackProvider: 'laso',
        fallbackProductType: 'gift_card',
        fallbackSearchQuery: 'nintendo',
        finalApprovalRequired: false,
        createdAt: '2026-04-03T21:00:00.000Z',
      },
    ],
    jobs: [
      {
        id: 'job-awaiting-funds',
        userId: 'demo-user',
        itemId: 'item-laso-auth',
        jobType: 'attempt_purchase',
        state: 'pending',
        runAt: '2026-04-03T21:30:00.000Z',
        payload: { purchaseAttemptId: 'attempt-awaiting-funds' },
      },
    ],
    purchaseAttempts: [
      {
        id: 'attempt-awaiting-funds',
        userId: 'demo-user',
        itemId: 'item-laso-auth',
        state: 'queued',
      },
    ],
  }));
  const paymentAdapter = {
    getSpendReadiness() {
      return {
        state: 'live_ready',
      };
    },
    async executePurchase() {
      return {
        status: 'failed',
        code: 'provider_http_402',
        httpStatus: 402,
        message: 'The treasury wallet still needs real onchain USDC on X Layer before the x402 auth charge can succeed.',
      };
    },
  };
  const now = () => new Date('2026-04-03T21:31:00.000Z');
  const worker = createWorkerService({ repository, paymentAdapter, now, logger: { info() {} } });

  await worker.runOnce();
  const snapshot = repository.snapshot();
  const attempt = snapshot.purchaseAttempts.find((entry) => entry.id === 'attempt-awaiting-funds');

  assert.equal(attempt.state, 'awaiting_onchain_funds');
  assert.equal(attempt.errorCode, 'provider_http_402');
  assert.equal(snapshot.jobs.find((job) => job.id === 'job-awaiting-funds').state, 'completed');
  assert.equal(snapshot.auditLogs[0].eventType, 'purchase_waiting_for_onchain_funds');
});

test('unsupported x402 spend network blocks purchase attempts without retrying', async () => {
  const repository = new MemoryWorkerRepository(createSeed({
    jobs: [
      {
        id: 'job-2-xrpl',
        userId: 'demo-user',
        itemId: 'item-1',
        jobType: 'attempt_purchase',
        state: 'pending',
        runAt: '2026-04-03T21:30:00.000Z',
        payload: { purchaseAttemptId: 'attempt-xrpl' },
      },
    ],
    purchaseAttempts: [
      {
        id: 'attempt-xrpl',
        userId: 'demo-user',
        itemId: 'item-1',
        state: 'queued',
      },
    ],
    walletContext: {
      userId: 'demo-user',
      walletProvider: 'ows',
      owsWalletId: 'ows-demo-wallet',
      agentApiKeyId: 'ows_key_demo_shopper',
      chainId: 'xrpl:mainnet',
      treasuryAsset: 'RLUSD',
      fundingAddress: 'rTreasuryWallet123',
      availableBalance: 120,
    },
  }));
  const paymentAdapter = new NoopPaymentAdapter({
    env: {
      WORKER_SPEND_MODE: 'live_ready',
      WORKER_SPEND_PROVIDER: 'ows',
      OWS_WALLET_ID: 'ows-demo-wallet',
      OWS_AGENT_API_KEY_ID: 'ows_key_demo_shopper',
      OWS_CHAIN_ID: 'xrpl:mainnet',
      OWS_TREASURY_ASSET: 'RLUSD',
    },
  });
  const now = () => new Date('2026-04-03T21:31:00.000Z');
  const worker = createWorkerService({ repository, paymentAdapter, now, logger: { info() {} } });

  await worker.runOnce();
  const snapshot = repository.snapshot();
  const attempt = snapshot.purchaseAttempts.find((entry) => entry.id === 'attempt-xrpl');

  assert.equal(attempt.state, 'blocked_unsupported_network');
  assert.equal(attempt.errorCode, 'x402_network_unsupported');
  assert.equal(snapshot.jobs.find((job) => job.id === 'job-2-xrpl').state, 'completed');
  assert.equal(snapshot.auditLogs[0].eventType, 'purchase_blocked_unsupported_network');
});

test('prepaid-card fallback without metadata is blocked before execution', async () => {
  const repository = new MemoryWorkerRepository(createSeed({
    items: [
      {
        id: 'item-prepaid-card',
        userId: 'demo-user',
        normalizedTitle: 'Prepaid Card Item',
        merchant: 'shop.example.com',
        status: 'confirmed',
        currentPrice: 35,
        maxPrice: 40,
        reservedAmount: 40,
        priority: 1,
        autoBuyEnabled: true,
        confidenceScore: 0.9,
        productType: 'digital',
        desiredVariant: { denomination: '35' },
        selectedVariant: { denomination: '35' },
        paymentRail: 'x402',
        executionMode: 'prepaid_card_fallback',
        createdAt: '2026-04-03T21:00:00.000Z',
      },
    ],
    jobs: [
      {
        id: 'job-prepaid-fallback',
        userId: 'demo-user',
        itemId: 'item-prepaid-card',
        jobType: 'attempt_purchase',
        state: 'pending',
        runAt: '2026-04-03T21:30:00.000Z',
        payload: { purchaseAttemptId: 'attempt-prepaid-fallback' },
      },
    ],
    purchaseAttempts: [
      {
        id: 'attempt-prepaid-fallback',
        userId: 'demo-user',
        itemId: 'item-prepaid-card',
        state: 'queued',
      },
    ],
  }));
  const paymentAdapter = new NoopPaymentAdapter({
    env: {
      WORKER_SPEND_MODE: 'live_ready',
      WORKER_SPEND_PROVIDER: 'ows',
      OWS_WALLET_ID: 'ows-demo-wallet',
      OWS_AGENT_API_KEY_ID: 'ows_key_demo_shopper',
      OWS_CHAIN_ID: 'base:mainnet',
      OWS_TREASURY_ASSET: 'USDC',
    },
  });
  const now = () => new Date('2026-04-03T21:31:00.000Z');
  const worker = createWorkerService({ repository, paymentAdapter, now, logger: { info() {} } });

  await worker.runOnce();
  const snapshot = repository.snapshot();
  const attempt = snapshot.purchaseAttempts.find((entry) => entry.id === 'attempt-prepaid-fallback');

  assert.equal(attempt.state, 'blocked_prepaid_card_fallback_unconfigured');
  assert.equal(attempt.errorCode, 'prepaid_card_fallback_missing_configuration');
  assert.equal(snapshot.jobs.find((job) => job.id === 'job-prepaid-fallback').state, 'completed');
  assert.equal(snapshot.auditLogs[0].eventType, 'purchase_blocked_prepaid_card_fallback_unconfigured');
});

test('successful purchase in surprise mode suppresses immediate notification dispatch', async () => {
  const repository = new MemoryWorkerRepository(createSeed({
    profile: {
      userId: 'demo-user',
      hasShippingAddress: true,
      purchaseMode: 'priority_queue',
      focusItemId: null,
      notificationPreferences: {
        surpriseMode: true,
      },
    },
    jobs: [
      {
        id: 'job-3',
        userId: 'demo-user',
        itemId: 'item-1',
        jobType: 'attempt_purchase',
        state: 'pending',
        runAt: '2026-04-03T21:30:00.000Z',
        payload: { purchaseAttemptId: 'attempt-2' },
      },
    ],
    purchaseAttempts: [
      {
        id: 'attempt-2',
        userId: 'demo-user',
        itemId: 'item-1',
        state: 'queued',
      },
    ],
  }));
  let receivedArgs = null;
  const paymentAdapter = {
    async executePurchase(args) {
      receivedArgs = args;
      return {
        status: 'succeeded',
        finalPrice: 88,
        externalRef: 'demo-checkout-123',
      };
    },
  };
  const intents = [];
  const notificationReadiness = {
    source: 'stub',
    readiness: {
      xmtp: { ready: false, details: {} },
      in_app: { ready: true, details: { enabled: true } },
      sms: { ready: false, details: {} },
      push: { ready: false, details: {} },
    },
    readyChannels: ['in_app'],
    selectedChannels: ['xmtp', 'in_app'],
    configured: true,
  };
  const notificationAdapter = {
    async emitNotificationIntent(intent) {
      intents.push(intent);
      return {
        status: intent.deliveryState === 'suppressed' ? 'suppressed' : 'queued',
        deliveryState: intent.deliveryState,
        intentId: intent.id,
        channels: intent.channels,
        selectedChannels: intent.channels,
        readyChannels: ['in_app'],
        readiness: notificationReadiness,
      };
    },
  };
  const now = () => new Date('2026-04-03T21:31:00.000Z');
  const worker = createWorkerService({
    repository,
    paymentAdapter,
    notificationAdapter,
    now,
    logger: { info() {} },
  });

  await worker.runOnce();
  const snapshot = repository.snapshot();

  assert.equal(receivedArgs.walletScope.owsWalletId, 'ows-demo-wallet');
  assert.equal(receivedArgs.walletScope.agentApiKeyId, 'ows_key_demo_shopper');
  assert.equal(receivedArgs.walletScope.treasuryAsset, 'USDC');
  assert.equal(snapshot.purchaseAttempts.find((entry) => entry.id === 'attempt-2').state, 'succeeded');
  assert.equal(snapshot.items.find((entry) => entry.id === 'item-1').status, 'purchased');
  assert.equal(snapshot.auditLogs[0].eventType, 'purchase_notification_intent_emitted');
  assert.equal(snapshot.auditLogs[0].metadata.intent.deliveryState, 'suppressed');
  assert.equal(snapshot.auditLogs[0].metadata.adapterResult.status, 'suppressed');
  assert.deepEqual(snapshot.auditLogs[0].metadata.adapterResult.readyChannels, ['in_app']);
  assert.deepEqual(intents[0].channels, ['xmtp', 'in_app']);
});

test('sync_wallet reconciles generic funding events and queues evaluation when treasury changed', async () => {
  const repository = new MemoryWorkerRepository(createSeed({
    fundingEvents: [
      {
        id: 'fund-1',
        userId: 'demo-user',
        type: 'crypto_deposit',
        amount: 50,
        asset: 'USDC',
        createdAt: '2026-04-03T21:29:00.000Z',
      },
    ],
    jobs: [
      {
        id: 'job-sync',
        userId: 'demo-user',
        jobType: 'sync_wallet',
        state: 'pending',
        runAt: '2026-04-03T21:30:00.000Z',
      },
    ],
  }));
  const intents = [];
  const notificationAdapter = {
    async emitNotificationIntent(intent) {
      intents.push(intent);
      return {
        status: 'queued',
        deliveryState: intent.deliveryState,
        intentId: intent.id,
        channels: intent.channels,
      };
    },
  };
  const now = () => new Date('2026-04-03T21:31:00.000Z');
  const worker = createWorkerService({
    repository,
    notificationAdapter,
    now,
    logger: { info() {} },
  });

  await worker.runOnce();
  const snapshot = repository.snapshot();

  assert.equal(snapshot.auditLogs[0].eventType, 'funding_notification_intent_emitted');
  assert.equal(snapshot.auditLogs[1].eventType, 'wallet_sync_reconciled');
  assert.equal(intents[0].kind, 'funding');
  assert.ok(snapshot.jobs.find((job) => job.jobType === 'evaluate_items' && job.state === 'pending'));
});

test('scanTreasuryBalances records a detected Base USDC deposit and queues sync_wallet', async () => {
  const repository = new MemoryWorkerRepository(createSeed({
    jobs: [],
    fundingEvents: [],
    auditLogs: [],
    walletContext: {
      userId: 'demo-user',
      walletProvider: 'okx',
      owsWalletId: 'ows-demo-wallet',
      agentApiKeyId: 'ows_key_demo_shopper',
      chainId: 'eip155:8453',
      treasuryAsset: 'USDC',
      fundingAddress: '0x1234567890abcdef1234567890abcdef12345678',
      availableBalance: 1,
      lastKnownBalance: 1,
    },
  }));
  const now = () => new Date('2026-04-03T21:31:00.000Z');
  const worker = createWorkerService({
    repository,
    now,
    logger: { info() {} },
    treasuryMonitor: {
      async detectBalance() {
        return {
          status: 'ok',
          detectedBalance: 4.5,
          provider: 'base_rpc',
        };
      },
    },
  });

  const detected = await worker.scanTreasuryBalances();
  const snapshot = repository.snapshot();

  assert.equal(detected, 1);
  assert.equal(snapshot.walletContext.lastKnownBalance, 4.5);
  assert.equal(snapshot.walletContext.availableBalance, 4.5);
  assert.equal(snapshot.fundingEvents.length, 1);
  assert.equal(snapshot.fundingEvents[0].type, 'crypto_detected');
  assert.equal(snapshot.fundingEvents[0].provider, 'base_rpc');
  assert.equal(snapshot.jobs.some((job) => job.jobType === 'sync_wallet' && job.state === 'pending'), true);
  assert.equal(snapshot.auditLogs[0].eventType, 'treasury_balance_detected');
});

test('refresh_source_monitoring updates the link item and requeues evaluation when price changes', async () => {
  const repository = new MemoryWorkerRepository(createSeed({
    items: [
      {
        id: 'item-1',
        userId: 'demo-user',
        normalizedTitle: 'Blue Jeans',
        merchant: 'shop.example.com',
        sourceType: 'link',
        sourceUrl: 'https://shop.example.com/products/blue-jeans',
        monitoringEnabled: true,
        availabilityStatus: 'unknown',
        currentPrice: 88,
        maxPrice: 90,
        reservedAmount: 90,
        priority: 1,
        autoBuyEnabled: true,
        confidenceScore: 0.9,
        productType: 'physical',
        desiredVariant: { size: '34', color: 'Blue' },
        selectedVariant: { size: '34', color: 'Blue' },
        paymentRail: 'x402',
        createdAt: '2026-04-03T21:00:00.000Z',
      },
    ],
    jobs: [
      {
        id: 'job-monitor',
        userId: 'demo-user',
        itemId: 'item-1',
        jobType: 'refresh_source_monitoring',
        state: 'pending',
        runAt: '2026-04-03T21:30:00.000Z',
      },
    ],
  }));
  const sourceMonitor = {
    async refresh() {
      return {
        status: 'succeeded',
        observed: { availabilityStatus: 'in_stock', currentPrice: 79 },
        patch: {
          availabilityStatus: 'in_stock',
          lastCheckedAvailability: 'in_stock',
          lastCheckedPrice: 79,
          lastCheckedAt: '2026-04-03T21:31:00.000Z',
          currentPrice: 79,
        },
      };
    },
  };
  const now = () => new Date('2026-04-03T21:31:00.000Z');
  const worker = createWorkerService({ repository, sourceMonitor, now, logger: { info() {} } });

  await worker.runOnce();
  const snapshot = repository.snapshot();
  const item = snapshot.items.find((entry) => entry.id === 'item-1');

  assert.equal(item.currentPrice, 79);
  assert.equal(item.availabilityStatus, 'in_stock');
  assert.equal(snapshot.auditLogs[0].eventType, 'source_monitoring_refreshed');
  assert.ok(snapshot.jobs.find((job) => job.jobType === 'evaluate_items' && job.itemId === 'item-1'));
});

test('refresh_source_monitoring suppresses duplicate reevaluation when an attempt is already open for the item', async () => {
  const repository = new MemoryWorkerRepository(createSeed({
    items: [
      {
        id: 'item-1',
        userId: 'demo-user',
        normalizedTitle: 'Blue Jeans',
        merchant: 'shop.example.com',
        sourceType: 'link',
        sourceUrl: 'https://shop.example.com/products/blue-jeans',
        monitoringEnabled: true,
        availabilityStatus: 'unknown',
        currentPrice: 88,
        maxPrice: 90,
        reservedAmount: 90,
        priority: 1,
        autoBuyEnabled: true,
        confidenceScore: 0.9,
        productType: 'physical',
        desiredVariant: { size: '34', color: 'Blue' },
        selectedVariant: { size: '34', color: 'Blue' },
        paymentRail: 'x402',
        createdAt: '2026-04-03T21:00:00.000Z',
      },
    ],
    jobs: [
      {
        id: 'job-monitor',
        userId: 'demo-user',
        itemId: 'item-1',
        jobType: 'refresh_source_monitoring',
        state: 'pending',
        runAt: '2026-04-03T21:30:00.000Z',
      },
      {
        id: 'job-open-attempt',
        userId: 'demo-user',
        itemId: 'item-1',
        jobType: 'attempt_purchase',
        state: 'pending',
        runAt: '2026-04-03T21:45:00.000Z',
        payload: { purchaseAttemptId: 'attempt-open' },
      },
    ],
    purchaseAttempts: [
      {
        id: 'attempt-open',
        userId: 'demo-user',
        itemId: 'item-1',
        state: 'queued',
      },
    ],
  }));
  const sourceMonitor = {
    async refresh() {
      return {
        status: 'succeeded',
        observed: { availabilityStatus: 'in_stock', currentPrice: 79 },
        patch: {
          availabilityStatus: 'in_stock',
          lastCheckedAvailability: 'in_stock',
          lastCheckedPrice: 79,
          lastCheckedAt: '2026-04-03T21:31:00.000Z',
          currentPrice: 79,
        },
      };
    },
  };
  const now = () => new Date('2026-04-03T21:31:00.000Z');
  const worker = createWorkerService({ repository, sourceMonitor, now, logger: { info() {} } });

  await worker.runOnce();
  const snapshot = repository.snapshot();

  assert.equal(snapshot.auditLogs.some((entry) => entry.eventType === 'source_monitoring_refreshed'), true);
  assert.equal(snapshot.jobs.filter((job) => job.jobType === 'evaluate_items').length, 0);
});

test('duplicate funding-triggered sync jobs suppress repeat notifications and repeat evaluation queues', async () => {
  const repository = new MemoryWorkerRepository(createSeed({
    fundingEvents: [
      {
        id: 'fund-duplicate',
        userId: 'demo-user',
        type: 'crypto_deposit',
        amount: 50,
        asset: 'USDC',
        createdAt: '2026-04-03T21:29:00.000Z',
      },
    ],
    jobs: [
      {
        id: 'job-sync-a',
        userId: 'demo-user',
        jobType: 'sync_wallet',
        state: 'pending',
        runAt: '2026-04-03T21:30:00.000Z',
      },
      {
        id: 'job-sync-b',
        userId: 'demo-user',
        jobType: 'sync_wallet',
        state: 'pending',
        runAt: '2026-04-03T21:30:00.000Z',
      },
    ],
  }));
  const intents = [];
  const notificationAdapter = {
    async emitNotificationIntent(intent) {
      intents.push(intent);
      return {
        status: 'queued',
        deliveryState: intent.deliveryState,
        intentId: intent.id,
        channels: intent.channels,
        readyChannels: intent.channels,
        readiness: { readiness: {} },
      };
    },
  };
  const now = () => new Date('2026-04-03T21:31:00.000Z');
  const worker = createWorkerService({
    repository,
    notificationAdapter,
    now,
    logger: { info() {} },
  });

  await worker.runOnce();
  const snapshot = repository.snapshot();

  assert.equal(intents.length, 1);
  assert.equal(snapshot.jobs.filter((job) => job.jobType === 'evaluate_items' && job.state === 'pending').length, 1);
  assert.equal(snapshot.auditLogs[0].eventType, 'funding_notification_intent_suppressed_duplicate');
  assert.equal(snapshot.auditLogs.some((log) => log.eventType === 'wallet_sync_duplicate'), true);
});

test('successful purchase continues the priority queue when another item is still eligible', async () => {
  const repository = new MemoryWorkerRepository(createSeed({
    items: [
      {
        id: 'item-1',
        userId: 'demo-user',
        normalizedTitle: 'Blue Jeans',
        merchant: 'shop.example.com',
        status: 'active',
        currentPrice: 88,
        maxPrice: 90,
        reservedAmount: 90,
        priority: 1,
        autoBuyEnabled: true,
        confidenceScore: 0.9,
        productType: 'physical',
        desiredVariant: { size: '34', color: 'Blue' },
        selectedVariant: { size: '34', color: 'Blue' },
        paymentRail: 'x402',
        createdAt: '2026-04-03T21:00:00.000Z',
      },
      {
        id: 'item-2',
        userId: 'demo-user',
        normalizedTitle: 'Black Hoodie',
        merchant: 'shop.example.com',
        status: 'active',
        currentPrice: 72,
        maxPrice: 80,
        reservedAmount: 80,
        priority: 2,
        autoBuyEnabled: true,
        confidenceScore: 0.88,
        productType: 'physical',
        desiredVariant: { size: 'L', color: 'Black' },
        selectedVariant: { size: 'L', color: 'Black' },
        paymentRail: 'x402',
        createdAt: '2026-04-03T21:10:00.000Z',
      },
    ],
    jobs: [
      {
        id: 'job-success',
        userId: 'demo-user',
        itemId: 'item-1',
        jobType: 'attempt_purchase',
        state: 'pending',
        runAt: '2026-04-03T21:30:00.000Z',
        payload: { purchaseAttemptId: 'attempt-success' },
      },
    ],
    purchaseAttempts: [
      {
        id: 'attempt-success',
        userId: 'demo-user',
        itemId: 'item-1',
        state: 'queued',
      },
    ],
  }));
  const paymentAdapter = {
    async executePurchase() {
      return {
        status: 'succeeded',
        finalPrice: 88,
        externalRef: 'demo-checkout-123',
      };
    },
  };
  const now = () => new Date('2026-04-03T21:31:00.000Z');
  const worker = createWorkerService({ repository, paymentAdapter, now, logger: { info() {} } });

  await worker.runOnce();
  const snapshot = repository.snapshot();

  assert.equal(snapshot.items.find((entry) => entry.id === 'item-1').status, 'purchased');
  assert.ok(snapshot.jobs.some((job) => job.jobType === 'evaluate_items' && job.itemId === 'item-2'));
  assert.equal(snapshot.auditLogs[0].eventType, 'priority_queue_continued');
});
