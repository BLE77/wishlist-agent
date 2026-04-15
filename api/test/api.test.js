import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

import { privateKeyToAccount } from 'viem/accounts';

import { createApp } from '../src/app.js';
import { createOwsService } from '../src/lib/ows.js';
import { MemoryStorage } from '../src/lib/storage/index.js';
import { CLARIFICATION_STATUS, ITEM_STATUSES, PURCHASE_MODES, SOURCE_TYPES } from '../src/lib/wishlist.js';

async function createTestContext({ scrapeProductPage, previewEnricher, owsService, storage, env } = {}) {
  const resolvedStorage = storage || new MemoryStorage();
  const app = await createApp({
    storage: resolvedStorage,
    scrapeProductPage: scrapeProductPage || (async () => ({
      title: 'Blue Jeans',
      price: '$88.00',
      imageUrl: 'https://images.example.com/blue-jeans.jpg',
      category: 'apparel',
      currency: 'USD',
      confidenceScore: 0.91,
      raw: {
        metadata: {
          title: 'Blue Jeans',
        },
      },
    })),
    previewEnricher: previewEnricher || { configured: false, enrichProductPreview: async () => null },
    owsService: owsService || createOwsService({
      env: {
        OWS_MODE: 'mock',
      },
    }),
    defaultUserId: 'demo-user',
    env: {
      ALLIUM_ALLOW_INSECURE_WEBHOOKS: 'true',
      ...(env || {}),
    },
  });

  return {
    app,
    storage: resolvedStorage,
  };
}

async function createTestApp(options) {
  const { app } = await createTestContext(options);
  return app;
}

async function json(app, path, options) {
  const response = await app.request(path, options);
  return {
    status: response.status,
    body: await response.json(),
  };
}

test('link preview returns a draft with clarification fields and profile autofill', async () => {
  const app = await createTestApp();
  const response = await json(app, '/api/wishlist/items/preview', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      sourceType: SOURCE_TYPES.LINK,
      sourceUrl: 'https://shop.example.com/products/blue-jeans',
    }),
  });

  assert.equal(response.status, 200);
  assert.equal(response.body.sourceType, SOURCE_TYPES.LINK);
  assert.equal(response.body.status, 'draft');
  assert.equal(response.body.clarificationStatus, CLARIFICATION_STATUS.NEEDS_USER_INPUT);
  assert.equal(response.body.desiredVariant.size, '34');
  assert.deepEqual(
    response.body.missingFields.map((entry) => entry.field),
    ['size', 'color', 'exact_variant'],
  );
});

test('link preview uses anthropic enrichment when configured', async () => {
  const app = await createTestApp({
    previewEnricher: {
      configured: true,
      enrichProductPreview: async () => ({
        provider: 'anthropic',
        model: 'claude-test',
        normalizedTitle: 'Levi\'s 501 Original Fit Jeans',
        merchant: 'levi.com',
        productType: 'physical',
        detectedColor: 'Dark Wash',
        fallbackSearchQuery: 'Levi 501 Original Fit Dark Wash',
        notes: 'Classic straight-leg jeans in a dark wash.',
      }),
    },
  });
  const response = await json(app, '/api/wishlist/items/preview', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      sourceType: SOURCE_TYPES.LINK,
      sourceUrl: 'https://shop.example.com/products/blue-jeans',
    }),
  });

  assert.equal(response.status, 200);
  assert.equal(response.body.normalizedTitle, 'Levi\'s 501 Original Fit Jeans');
  assert.equal(response.body.merchant, 'levi.com');
  assert.equal(response.body.detectedColor, 'Dark Wash');
  assert.equal(response.body.fallbackSearchQuery, 'Levi 501 Original Fit Dark Wash');
  assert.equal(response.body.assistantNotes, 'Classic straight-leg jeans in a dark wash.');
  assert.deepEqual(response.body.ai, {
    provider: 'anthropic',
    model: 'claude-test',
  });
});

test('screenshot preview returns a placeholder draft with structured missing fields', async () => {
  const app = await createTestApp();
  const response = await json(app, '/api/wishlist/items/preview', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      sourceType: SOURCE_TYPES.SCREENSHOT,
      sourceAssetUrl: 'https://cdn.example.com/screenshots/wishlist-item.png',
    }),
  });

  assert.equal(response.status, 200);
  assert.equal(response.body.sourceType, SOURCE_TYPES.SCREENSHOT);
  assert.equal(response.body.status, 'draft');
  assert.equal(response.body.clarificationStatus, CLARIFICATION_STATUS.NEEDS_USER_INPUT);
  assert.deepEqual(
    response.body.missingFields.map((entry) => entry.field),
    ['merchant', 'price', 'size', 'color', 'exact_variant'],
  );
});

test('confirm/save accepts explicit answers and stores an active screenshot-sourced item', async () => {
  const app = await createTestApp();
  const preview = await json(app, '/api/wishlist/items/preview', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      sourceType: SOURCE_TYPES.SCREENSHOT,
      sourceAssetUrl: 'https://cdn.example.com/screenshots/wishlist-item.png',
    }),
  });

  const saved = await json(app, '/api/wishlist/items', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      sourceType: SOURCE_TYPES.SCREENSHOT,
      draft: preview.body.draft,
      sourceAssetUrl: 'https://cdn.example.com/screenshots/wishlist-item.png',
      normalizedTitle: 'Screenshot hoodie',
      merchant: 'capsule.example',
      currentPrice: 125,
      maxPrice: 130,
      fundingGoal: 125,
      size: 'L',
      color: 'Black',
      confirmAnswers: true,
    }),
  });

  assert.equal(saved.status, 201);
  assert.equal(saved.body.status, ITEM_STATUSES.CONFIRMED);
  assert.equal(saved.body.sourceType, SOURCE_TYPES.SCREENSHOT);
  assert.equal(saved.body.clarificationStatus, CLARIFICATION_STATUS.READY);
  assert.deepEqual(saved.body.missingFields, []);
  assert.equal(saved.body.confidenceScore, 0.85);

  const deposit = await json(app, '/api/treasury/reconcile', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-demo-user-id': 'demo-user',
    },
    body: JSON.stringify({ amount: 125 }),
  });

  assert.equal(deposit.status, 201);

  const funded = await json(app, `/api/wishlist/items/${saved.body.id}/fund`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ amount: 125 }),
  });

  assert.equal(funded.status, 200);
  assert.ok(!funded.body.evaluation.reasons.includes('confidence_too_low'));

  const items = await json(app, '/api/wishlist/items', { method: 'GET' });
  assert.equal(items.status, 200);
  assert.equal(items.body.length, 1);
  assert.equal(items.body[0].sourceType, SOURCE_TYPES.SCREENSHOT);
});

test('fund reserves existing treasury balance instead of minting new wallet funds', async () => {
  const app = await createTestApp();
  const saved = await json(app, '/api/wishlist/items', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      sourceType: SOURCE_TYPES.LINK,
      sourceUrl: 'https://shop.example.com/products/blue-jeans',
      size: '34',
      color: 'Blue',
      confirmAnswers: true,
      maxPrice: 90,
      fundingGoal: 88,
    }),
  });

  const insufficient = await json(app, `/api/wishlist/items/${saved.body.id}/fund`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ amount: 50 }),
  });

  assert.equal(insufficient.status, 409);
  assert.equal(insufficient.body.reason, 'insufficient_treasury_balance');

  const deposit = await json(app, '/api/treasury/reconcile', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-demo-user-id': 'demo-user',
    },
    body: JSON.stringify({ amount: 100 }),
  });

  assert.equal(deposit.status, 201);
  assert.equal(deposit.body.walletContext.availableBalance, 100);

  const funded = await json(app, `/api/wishlist/items/${saved.body.id}/fund`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ amount: 50 }),
  });

  assert.equal(funded.status, 200);
  assert.equal(funded.body.fundedAmount, 50);

  const session = await json(app, '/api/session', { method: 'GET' });
  assert.equal(session.status, 200);
  assert.equal(session.body.walletContext.availableBalance, 50);
});

test('save rejects unresolved clarification unless explicitly saved as a draft', async () => {
  const app = await createTestApp();
  const unresolved = await json(app, '/api/wishlist/items', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      sourceType: SOURCE_TYPES.LINK,
      sourceUrl: 'https://shop.example.com/products/blue-jeans',
    }),
  });

  assert.equal(unresolved.status, 422);
  assert.equal(unresolved.body.clarificationStatus, CLARIFICATION_STATUS.NEEDS_USER_INPUT);
  assert.deepEqual(
    unresolved.body.missingFields.map((entry) => entry.field),
    ['size', 'color', 'exact_variant'],
  );

  const draft = await json(app, '/api/wishlist/items', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      sourceType: SOURCE_TYPES.LINK,
      sourceUrl: 'https://shop.example.com/products/blue-jeans',
      saveAsDraft: true,
    }),
  });

  assert.equal(draft.status, 201);
  assert.equal(draft.body.status, ITEM_STATUSES.DRAFT);
});

test('saved items retain an explicit x402 payment target url', async () => {
  const app = await createTestApp();
  const saved = await json(app, '/api/wishlist/items', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      sourceType: SOURCE_TYPES.LINK,
      sourceUrl: 'https://shop.example.com/products/blue-jeans',
      size: '34',
      color: 'Blue',
      confirmAnswers: true,
      maxPrice: 90,
      fundingGoal: 88,
      paymentRail: 'x402',
      paymentTargetUrl: 'https://pay.example.com/x402/blue-jeans',
    }),
  });

  assert.equal(saved.status, 201);
  assert.equal(saved.body.paymentTargetUrl, 'https://pay.example.com/x402/blue-jeans');

  const items = await json(app, '/api/wishlist/items', { method: 'GET' });
  assert.equal(items.status, 200);
  assert.equal(items.body[0].paymentTargetUrl, 'https://pay.example.com/x402/blue-jeans');
});

test('saved items derive execution mode and require final approval by default', async () => {
  const app = await createTestApp();
  const saved = await json(app, '/api/wishlist/items', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      sourceType: SOURCE_TYPES.LINK,
      sourceUrl: 'https://shop.example.com/products/blue-jeans',
      size: '34',
      color: 'Blue',
      confirmAnswers: true,
      maxPrice: 90,
      fundingGoal: 88,
      paymentRail: 'x402',
      paymentTargetUrl: 'https://pay.example.com/x402/blue-jeans',
    }),
  });

  assert.equal(saved.status, 201);
  assert.equal(saved.body.executionMode, 'x402_direct');
  assert.equal(saved.body.approval.required, true);
  assert.equal(saved.body.approval.status, 'pending');
  assert.equal(saved.body.execution.mode, 'x402_direct');
  assert.equal(saved.body.execution.provider, 'x402');
  assert.equal(saved.body.execution.target.ready, true);
  assert.equal(saved.body.execution.readiness.state, 'wallet_not_ready');
  assert.equal(saved.body.execution.readiness.blockingReasons.includes('wallet_provisioning_required'), true);
});

test('saved items expose fallback execution readiness metadata', async () => {
  const { app, storage } = await createTestContext();
  await storage.upsertWalletContext('demo-user', {
    walletProvider: 'okx',
    fundingAddress: '0x1234567890abcdef1234567890abcdef12345678',
    walletId: 'okx-wallet-ready',
    apiCredentialId: 'okx-key-ready',
    owsWalletId: 'okx-wallet-ready',
    agentApiKeyId: 'okx-key-ready',
    chainId: 'eip155:196',
    treasuryAsset: 'USDC',
  });

  const saved = await json(app, '/api/wishlist/items', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      sourceType: SOURCE_TYPES.LINK,
      sourceUrl: 'https://shop.example.com/products/blue-jeans',
      size: '34',
      color: 'Blue',
      confirmAnswers: true,
      maxPrice: 90,
      fundingGoal: 88,
      fundedAmount: 88,
      fallbackProvider: 'laso',
      fallbackProductType: 'gift_card',
      finalApprovalRequired: false,
    }),
  });

  assert.equal(saved.status, 201);
  assert.equal(saved.body.execution.mode, 'gift_card_fallback');
  assert.equal(saved.body.execution.fallback.provider, 'laso');
  assert.equal(saved.body.execution.fallback.productType, 'gift_card');
  assert.equal(saved.body.execution.fallback.ready, true);
  assert.equal(saved.body.execution.readiness.state, 'ready');
  assert.equal(saved.body.execution.readiness.canQueueExecution, true);
});

test('saved physical items default to browser checkout with prepaid fallback metadata', async () => {
  const { app, storage } = await createTestContext();
  await storage.upsertWalletContext('demo-user', {
    fundingAddress: '0x1234567890abcdef1234567890abcdef12345678',
    walletProvider: 'okx',
    walletId: 'wallet-ready',
    apiCredentialId: 'key-ready',
    owsWalletId: 'wallet-ready',
    agentApiKeyId: 'key-ready',
    chainId: 'eip155:196',
    treasuryAsset: 'USDC',
  });

  const saved = await json(app, '/api/wishlist/items', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      sourceType: SOURCE_TYPES.LINK,
      sourceUrl: 'https://shop.example.com/products/blue-jeans',
      size: '34',
      color: 'Blue',
      confirmAnswers: true,
      maxPrice: 90,
      fundingGoal: 88,
      fundedAmount: 88,
      finalApprovalRequired: false,
    }),
  });

  assert.equal(saved.status, 201);
  assert.equal(saved.body.executionMode, 'browser_checkout');
  assert.equal(saved.body.paymentRail, 'mpp');
  assert.equal(saved.body.execution.mode, 'browser_checkout');
  assert.equal(saved.body.execution.provider, 'browser_checkout');
  assert.equal(saved.body.execution.fallback.provider, 'laso');
  assert.equal(saved.body.execution.fallback.productType, 'prepaid_card');
  assert.equal(saved.body.execution.readiness.state, 'ready');
  assert.equal(saved.body.execution.readiness.canQueueExecution, true);
});

test('final cart approval endpoint updates approval status and re-queues evaluation', async () => {
  const { app, storage } = await createTestContext();
  const saved = await json(app, '/api/wishlist/items', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      sourceType: SOURCE_TYPES.LINK,
      sourceUrl: 'https://shop.example.com/products/blue-jeans',
      size: '34',
      color: 'Blue',
      confirmAnswers: true,
      maxPrice: 90,
      fundingGoal: 88,
      paymentRail: 'x402',
      paymentTargetUrl: 'https://pay.example.com/x402/blue-jeans',
    }),
  });

  const approved = await json(app, `/api/wishlist/items/${saved.body.id}/approve`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      status: 'approved',
      note: 'Proceed with the cart',
    }),
  });

  assert.equal(approved.status, 200);
  assert.equal(approved.body.approval.status, 'approved');

  const snapshot = await storage.getSnapshot();
  assert.ok(snapshot.agentJobs.some((job) => (
    job.itemId === saved.body.id
    && job.jobType === 'evaluate_items'
    && job.payloadJson?.reason === 'final_cart_approved'
  )));
  assert.ok(snapshot.auditLogs.some((log) => (
    log.itemId === saved.body.id
    && log.eventType === 'final_cart_approved'
  )));
});

test('focus endpoint switches the profile into single item focus mode', async () => {
  const app = await createTestApp();
  const saved = await json(app, '/api/wishlist/items', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      sourceType: SOURCE_TYPES.LINK,
      sourceUrl: 'https://shop.example.com/products/blue-jeans',
      size: '34',
      color: 'Blue',
      confirmAnswers: true,
      maxPrice: 90,
      fundingGoal: 88,
    }),
  });

  const focused = await json(app, `/api/wishlist/items/${saved.body.id}/focus`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ purchaseMode: PURCHASE_MODES.SINGLE_ITEM_FOCUS }),
  });

  assert.equal(focused.status, 200);
  assert.equal(focused.body.purchaseMode, PURCHASE_MODES.SINGLE_ITEM_FOCUS);
  assert.equal(focused.body.focusItemId, saved.body.id);
});

test('profile update persists public share settings and notification preferences', async () => {
  const app = await createTestApp();
  const response = await json(app, '/api/profile', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      visibility: 'public',
      shareSlug: 'demo-share',
      notificationPreferences: {
        enabled: true,
        funding: true,
        purchase: false,
        itemStatus: true,
        surpriseMode: true,
        revealBehavior: 'manual_reveal',
        primaryChannel: 'xmtp',
        xmtpAddress: '0x1234567890abcdef1234567890abcdef12345678',
        channels: {
          inApp: true,
          xmtp: true,
          sms: false,
          push: true,
        },
      },
    }),
  });

  assert.equal(response.status, 200);
  assert.equal(response.body.visibility, 'public');
  assert.equal(response.body.share.shareSlug, 'demo-share');
  assert.equal(response.body.notificationPreferences.purchase, false);
  assert.equal(response.body.notificationPreferences.revealBehavior, 'manual_reveal');
  assert.equal(response.body.notificationPreferences.primaryChannel, 'xmtp');
  assert.equal(response.body.notificationPreferences.xmtpAddress, '0x1234567890abcdef1234567890abcdef12345678');
  assert.deepEqual(response.body.notificationPreferences.channels, {
    inApp: true,
    xmtp: true,
    sms: false,
    push: true,
  });
  assert.equal(response.body.notifications.channels.xmtp.enabled, true);
});

test('profile update re-provisions the wallet context when the treasury asset changes', async () => {
  const storage = new MemoryStorage();
  await storage.initialize();
  await storage.upsertProfile('demo-user', {
    userId: 'demo-user',
    treasuryAsset: 'RLUSD',
  });
  await storage.upsertWalletContext('demo-user', {
    userId: 'demo-user',
    fundingAddress: 'rExistingFundingAddress',
    owsWalletId: 'wallet-existing',
    agentApiKeyId: 'key-existing',
    chainId: 'xrpl:mainnet',
    treasuryAsset: 'RLUSD',
  });

  let provisionCalls = 0;
  const owsService = {
    canProvision() {
      return true;
    },
    buildSetupPlan() {
      return {};
    },
    async provisionWalletContext({ profile, walletContext }) {
      provisionCalls += 1;
      assert.equal(profile.treasuryAsset, 'USDC');
      assert.equal(walletContext.chainId, 'eip155:8453');
      return {
        walletContext: {
          ...walletContext,
          fundingAddress: '0xbasefundingready',
          owsWalletId: 'wallet-base-ready',
          agentApiKeyId: 'key-base-ready',
          chainId: 'eip155:8453',
          treasuryAsset: 'USDC',
        },
      };
    },
  };

  const { app } = await createTestContext({ storage, owsService });
  const response = await json(app, '/api/profile', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      treasuryAsset: 'USDC',
    }),
  });

  assert.equal(response.status, 200);
  assert.equal(provisionCalls, 0);
  assert.equal(response.body.walletContext.treasuryAsset, 'USDC');
  assert.equal(response.body.walletContext.chainId, 'eip155:196');
  assert.equal(response.body.walletContext.fundingAddress, 'rExistingFundingAddress');
  assert.equal(response.body.walletProvisioned, false);
});

test('profile update maps legacy notification fields into structured notification preferences', async () => {
  const app = await createTestApp();
  const response = await json(app, '/api/profile', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      notificationsEnabled: true,
      notificationChannel: 'sms',
      surpriseModeEnabled: true,
      phoneNumber: '+15555550123',
    }),
  });

  assert.equal(response.status, 200);
  assert.equal(response.body.notificationPreferences.enabled, true);
  assert.equal(response.body.notificationPreferences.primaryChannel, 'sms');
  assert.equal(response.body.notificationPreferences.channels.sms, true);
  assert.equal(response.body.notificationPreferences.smsEnabled, true);
  assert.equal(response.body.notificationPreferences.phoneNumber, '+15555550123');
  assert.equal(response.body.notificationPreferences.surpriseMode, true);
});

test('profile update rejects invalid XMTP recipient details', async () => {
  const app = await createTestApp();
  const response = await json(app, '/api/profile', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      notificationPreferences: {
        primaryChannel: 'xmtp',
        channels: {
          xmtp: true,
        },
        xmtpAddress: '0xabc123',
      },
    }),
  });

  assert.equal(response.status, 422);
  assert.equal(response.body.error, 'Invalid notification preferences');
  assert.equal(response.body.details[0].field, 'notificationPreferences.xmtpAddress');
});

test('health and setup endpoints expose the OWS treasury-wallet-policy-agent model', async () => {
  const { app } = await createTestContext({
    env: {
      XMTP_ENABLED: 'true',
      XMTP_ENV: 'production',
      XMTP_WALLET_KEY: '0x0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
      XMTP_DB_ENCRYPTION_KEY: '0xabcdefabcdefabcdefabcdefabcdefabcdefabcdefabcdefabcdefabcdefabcd',
    },
  });

  await json(app, '/api/profile', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      notificationPreferences: {
        primaryChannel: 'xmtp',
        xmtpInboxId: 'inbox_demo_user_123',
        channels: {
          inApp: true,
          xmtp: true,
          sms: false,
          push: false,
        },
      },
    }),
  });

  const health = await json(app, '/health', { method: 'GET' });
  assert.equal(health.status, 200);
  assert.equal(health.body.integrations.treasury.rail, 'USDC_XLAYER');
  assert.equal(health.body.integrations.treasury.x402Compatible, true);
  assert.equal(health.body.integrations.treasury.executionState, 'provisioning_pending');
  assert.equal(health.body.integrations.notifications.channels.inApp.live, true);
  assert.equal(health.body.integrations.notifications.channels.xmtp.live, true);
  assert.equal(health.body.notifications.channels.xmtp.ready, true);
  assert.equal(health.body.setup.provider, 'okx');
  assert.equal(health.body.setup.wallet.chainId, 'eip155:196');
  assert.equal(health.body.walletContext.owsWalletId, undefined);
  assert.equal(health.body.walletContext.walletSecret, undefined);
  assert.equal(health.body.setup.agentKey.tokenPath, null);

  const setup = await json(app, '/api/ows/setup', { method: 'GET' });
  assert.equal(setup.status, 200);
  assert.equal(setup.body.provider, 'okx');
  assert.equal(setup.body.wallet.walletId, 'okx:demo-user');
  assert.equal(setup.body.policy.attachesToWalletId, 'okx:demo-user');
  assert.equal(setup.body.agentKey.attachesToPolicyId, 'okx-managed-policy');
  assert.equal(typeof setup.body.runtime.cliInstalled, 'boolean');
  assert.equal(setup.body.notifications.channels.xmtp.live, true);

  const notifications = await json(app, '/api/notifications/status', { method: 'GET' });
  assert.equal(notifications.status, 200);
  assert.equal(notifications.body.notifications.readyChannels.includes('xmtp'), true);
});

test('health exposes x402-compatible treasury execution when the user treasury asset is USDC', async () => {
  const app = await createTestApp();
  await json(app, '/api/profile', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      treasuryAsset: 'USDC',
    }),
  });

  const health = await json(app, '/health', { method: 'GET' });

  assert.equal(health.status, 200);
  assert.equal(health.body.integrations.treasury.rail, 'USDC_XLAYER');
  assert.equal(health.body.integrations.treasury.x402Compatible, true);
  assert.equal(health.body.integrations.treasury.executionState, 'provisioning_pending');
});

test('health marks a legacy Base wallet context as migration-only even when OKX env is present', async () => {
  const storage = new MemoryStorage();
  await storage.upsertWalletContext('demo-user', {
    walletProvider: 'ows',
    fundingAddress: '0x1234567890abcdef1234567890abcdef12345678',
    chainId: 'eip155:8453',
    treasuryAsset: 'USDC',
    owsWalletId: 'ows-demo-wallet',
    owsPolicyId: 'ows_policy_demo_treasury',
    agentApiKeyId: 'ows_key_demo_shopper',
  });

  const app = await createTestApp({
    storage,
    env: {
      OKX_API_KEY: 'okx-demo-key',
      OKX_SECRET_KEY: 'okx-demo-secret',
      OKX_PASSPHRASE: 'okx-demo-passphrase',
      OKX_FUNDING_ADDRESS: '0x1111111111111111111111111111111111111111',
    },
  });

  const health = await json(app, '/health', { method: 'GET' });

  assert.equal(health.status, 200);
  assert.equal(health.body.walletContext.walletProvider, 'ows');
  assert.equal(health.body.integrations.treasury.provider, 'ows');
  assert.equal(health.body.integrations.treasury.rail, 'LEGACY_MIGRATION_ONLY');
  assert.equal(health.body.integrations.treasury.x402Compatible, false);
});

test('health reports worker_session_pending when the OKX treasury context exists but the runtime is not ready', async () => {
  const storage = new MemoryStorage();
  await storage.upsertWalletContext('demo-user', {
    walletProvider: 'okx',
    fundingAddress: '0x1234567890abcdef1234567890abcdef12345678',
    chainId: 'eip155:196',
    treasuryAsset: 'USDC',
    owsWalletId: 'okx-demo-wallet',
    owsPolicyId: 'okx-managed-policy',
    agentApiKeyId: 'okx-api-key',
    provisionedAt: '2026-04-13T00:00:00.000Z',
  });

  const app = await createTestApp({
    storage,
    env: {
      OKX_API_KEY: 'okx-demo-key',
      OKX_SECRET_KEY: 'okx-demo-secret',
      OKX_PASSPHRASE: 'okx-demo-passphrase',
      OKX_FUNDING_ADDRESS: '0x1234567890abcdef1234567890abcdef12345678',
      ONCHAINOS_CLI_PATH: '/definitely/missing/onchainos',
    },
  });

  const health = await json(app, '/health', { method: 'GET' });

  assert.equal(health.status, 200);
  assert.equal(health.body.integrations.treasury.provider, 'okx');
  assert.equal(health.body.integrations.treasury.workerReady, false);
  assert.equal(health.body.integrations.treasury.executionState, 'worker_session_pending');
});

test('session keeps walletProvisioned false until the OKX worker runtime is actually ready', async () => {
  const storage = new MemoryStorage();
  await storage.upsertWalletContext('demo-user', {
    walletProvider: 'okx',
    fundingAddress: '0x1234567890abcdef1234567890abcdef12345678',
    chainId: 'eip155:196',
    treasuryAsset: 'USDC',
    owsWalletId: 'okx-demo-wallet',
    owsPolicyId: 'okx-managed-policy',
    agentApiKeyId: 'okx-api-key',
    provisionedAt: '2026-04-13T00:00:00.000Z',
  });

  const app = await createTestApp({
    storage,
    env: {
      OKX_API_KEY: 'okx-demo-key',
      OKX_SECRET_KEY: 'okx-demo-secret',
      OKX_PASSPHRASE: 'okx-demo-passphrase',
      OKX_FUNDING_ADDRESS: '0x1234567890abcdef1234567890abcdef12345678',
      ONCHAINOS_CLI_PATH: '/definitely/missing/onchainos',
    },
  });

  const session = await json(app, '/api/session', { method: 'GET' });

  assert.equal(session.status, 200);
  assert.equal(session.body.walletProvisioned, false);
  assert.equal(session.body.integrations.treasury.executionState, 'worker_session_pending');
});

test('integrations status exposes modeled vs configured notification channels', async () => {
  const app = await createTestApp();
  const response = await json(app, '/api/integrations/status', { method: 'GET' });

  assert.equal(response.status, 200);
  assert.equal(response.body.notifications.channels.inApp.live, true);
  assert.equal(response.body.notifications.channels.xmtp.enabled, true);
  assert.equal(response.body.notifications.channels.xmtp.configured, false);
  assert.equal(response.body.notifications.channels.xmtp.ready, false);
});

test('legacy ows provision route aliases to the selected provider behavior', async () => {
  const tokenDir = await mkdtemp(join(tmpdir(), 'wishlist-agent-ows-test-'));
  const storage = new MemoryStorage();
  const outputs = new Map([
    ['--help', { status: 0, stdout: 'ows help', stderr: '' }],
    ['wallet list', { status: 0, stdout: '', stderr: '' }],
    ['wallet create --name demo-user-treasury', {
      status: 0,
      stdout: [
        'Wallet created: wallet-demo-user',
        'Name:           demo-user-treasury',
        '',
        '  eip155 → 0xDemoUserTreasury',
      ].join('\n'),
      stderr: '',
    }],
    ['wallet export --wallet demo-user-treasury', {
      status: 0,
      stdout: 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about\n',
      stderr: '',
    }],
    ['policy list', { status: 0, stdout: '', stderr: '' }],
    ['key list', { status: 0, stdout: '', stderr: '' }],
  ]);

  const owsService = createOwsService({
    env: {
      OWS_MODE: 'live',
      OWS_AGENT_TOKEN_DIR: tokenDir,
    },
    runCommand(_cliPath, args) {
      const command = args.join(' ');

      if (command.startsWith('policy create --file ')) {
        return {
          status: 0,
          stdout: 'Policy registered: demo-user-treasury-policy\nName:              Wishlist Agent Treasury Guardrails\nRules:             1\n',
          stderr: '',
        };
      }

      if (command === 'key create --name demo-user-shopper-agent --wallet demo-user-treasury --policy demo-user-treasury-policy') {
        return {
          status: 0,
          stdout: [
            'API key created: key-demo-user',
            'Name:            demo-user-shopper-agent',
            'Wallets:         wallet-demo-user',
            'Policies:        demo-user-treasury-policy',
            '',
            'ows_key_demo_user_token',
            'TOKEN (shown once — save it now):',
          ].join('\n'),
          stderr: '',
        };
      }

      return outputs.get(command) || { status: 1, stdout: '', stderr: `missing fixture for ${command}` };
    },
  });

  await storage.upsertProfile('demo-user', {
    walletMode: 'OWS',
    treasuryAsset: 'USDC',
  });
  await storage.upsertWalletContext('demo-user', {
    walletProvider: 'ows',
    walletId: null,
    apiCredentialId: null,
    owsWalletId: null,
    agentApiKeyId: null,
    chainId: 'eip155:8453',
    treasuryAsset: 'USDC',
  });

  const { app } = await createTestContext({
    storage,
    owsService,
    env: {
      WALLET_PROVIDER: 'ows',
    },
  });
  const response = await json(app, '/api/ows/provision', {
    method: 'POST',
  });

  assert.equal(response.status, 201);
  assert.equal(response.body.provisioned, true);
  assert.equal(response.body.walletContext.owsWalletId, 'wallet-demo-user');
  assert.equal(response.body.walletContext.fundingAddress, '0xDemoUserTreasury');
  assert.equal(response.body.walletContext.agentApiKeyId, 'key-demo-user');
  assert.equal(response.body.walletContext.walletSecret, undefined);
  assert.equal(response.body.ows.runtime.tokenPresent, true);

  const tokenPath = response.body.ows.agentKey.tokenPath;
  const savedToken = await readFile(tokenPath, 'utf8');
  assert.equal(savedToken.trim(), 'ows_key_demo_user_token');
});

test('public wishlist endpoint exposes a safe ordered view only for confirmed items', async () => {
  const app = await createTestApp();
  await json(app, '/api/profile', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      fullName: 'Public Demo',
      visibility: 'public',
      shareSlug: 'public-demo',
      purchaseMode: PURCHASE_MODES.PRIORITY_QUEUE,
      notificationPreferences: {
        enabled: true,
        surpriseMode: true,
      },
    }),
  });

  await json(app, '/api/treasury/reconcile', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      amount: 20,
      txHash: '0xpublicfunding',
    }),
  });

  await json(app, '/api/wishlist/items', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      sourceType: SOURCE_TYPES.LINK,
      sourceUrl: 'https://shop.example.com/products/blue-jeans',
      size: '34',
      color: 'Blue',
      confirmAnswers: true,
      maxPrice: 90,
      fundingGoal: 88,
      priority: 2,
      fundedAmount: 20,
    }),
  });

  await json(app, '/api/wishlist/items', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      sourceType: SOURCE_TYPES.LINK,
      sourceUrl: 'https://shop.example.com/products/draft-item',
      saveAsDraft: true,
    }),
  });

  const publicResponse = await json(app, '/api/public/wishlists/public-demo', { method: 'GET' });
  assert.equal(publicResponse.status, 200);
  assert.equal(publicResponse.body.profile.fullName, 'Public Demo');
  assert.equal(publicResponse.body.profile.shareSlug, 'public-demo');
  assert.equal(publicResponse.body.profile.visibility, 'public');
  assert.equal(publicResponse.body.profile.purchaseMode, PURCHASE_MODES.PRIORITY_QUEUE);
  assert.equal(publicResponse.body.profile.notificationsEnabled, true);
  assert.equal(publicResponse.body.profile.surpriseModeEnabled, true);
  assert.equal(publicResponse.body.profile.walletContext.fundingAddress, 'treasury-demo-address');
  assert.equal(publicResponse.body.profile.walletContext.chainId, 'eip155:196');
  assert.equal(publicResponse.body.profile.walletContext.lastKnownBalance, undefined);
  assert.equal(publicResponse.body.treasuryIntegration.executionState, 'provisioning_pending');
  assert.equal(publicResponse.body.profile.shippingAddress, undefined);
  assert.equal(publicResponse.body.items.length, 1);
  assert.equal(publicResponse.body.items[0].amountRemaining, 68);
  assert.equal(publicResponse.body.items[0].queueRank, 1);
  assert.equal(publicResponse.body.items[0].execution.mode, 'browser_checkout');
  assert.equal(publicResponse.body.items[0].execution.readiness.state, 'wallet_not_ready');
  assert.equal(publicResponse.body.items[0].execution.readiness.blockingReasons.includes('wallet_provisioning_required'), true);
});

test('public funding intent supports treasury-wide gifting', async () => {
  const app = await createTestApp();
  await json(app, '/api/profile', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      visibility: 'public',
      shareSlug: 'giftable-treasury',
    }),
  });

  const response = await json(app, '/api/public/wishlists/giftable-treasury/funding-intents', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      targetType: 'treasury',
      amount: 50,
      giverName: 'Alex',
      anonymous: false,
      surpriseMode: true,
    }),
  });

  assert.equal(response.status, 201);
  assert.equal(response.body.targetType, 'treasury');
  assert.equal(response.body.provider, 'crypto');
  assert.equal(response.body.depositInstructions.provider, 'crypto');
  assert.equal(response.body.notifications.surpriseMode, true);
});

test('session bootstrap creates a dedicated user session outside the demo identity', async () => {
  const app = await createTestApp();

  const response = await json(app, '/api/session/bootstrap', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      email: 'alex@example.com',
      fullName: 'Alex Example',
      purchaseMode: PURCHASE_MODES.SINGLE_ITEM_FOCUS,
      provisionWallet: false,
    }),
  });

  assert.equal(response.status, 201);
  assert.notEqual(response.body.userId, 'demo-user');
  assert.match(response.body.userId, /^alex/);
  assert.match(response.body.requestHeaders.authorization, /^Bearer\s+/);
  assert.equal(response.body.session.userId, response.body.userId);
  assert.equal(response.body.profile.fullName, 'Alex Example');
  assert.equal(response.body.profile.purchaseMode, PURCHASE_MODES.SINGLE_ITEM_FOCUS);
  assert.equal(response.body.walletProvisioned, false);
  assert.equal(response.body.walletContext.walletSecret, undefined);
  assert.equal(response.body.walletContext.agentTokenPath, undefined);

  const session = await json(app, '/api/session', {
    method: 'GET',
    headers: { authorization: `Bearer ${response.body.session.token}` },
  });

  assert.equal(session.status, 200);
  assert.equal(session.body.userId, response.body.userId);
  assert.equal(session.body.profile.email, 'alex@example.com');
  assert.equal(session.body.walletContext.walletSecret, undefined);
  assert.equal(session.body.walletContext.agentTokenPath, undefined);
});

test('production mode requires a valid session token for private API routes', async () => {
  const app = await createTestApp({
    env: {
      NODE_ENV: 'production',
      SESSION_ALLOW_GUEST_BOOTSTRAP: 'true',
    },
  });

  const unauthenticated = await json(app, '/api/profile', {
    method: 'GET',
  });

  assert.equal(unauthenticated.status, 401);
  assert.equal(unauthenticated.body.reason, 'missing_or_invalid_session');

  const bootstrap = await json(app, '/api/session/bootstrap', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      email: 'prod@example.com',
      provisionWallet: false,
    }),
  });

  assert.equal(bootstrap.status, 201);
  assert.ok(bootstrap.body.session?.token);

  const authenticated = await json(app, '/api/profile', {
    method: 'GET',
    headers: {
      authorization: `Bearer ${bootstrap.body.session.token}`,
    },
  });

  assert.equal(authenticated.status, 200);
  assert.equal(authenticated.body.email, 'prod@example.com');
});

test('production mode still allows unauthenticated item preview before wallet sign-in', async () => {
  const app = await createTestApp({
    env: {
      NODE_ENV: 'production',
      SESSION_SECRET: 'prod-session-secret',
      WALLET_AUTH_SECRET: 'prod-wallet-auth-secret',
    },
  });

  const preview = await json(app, '/api/wishlist/items/preview', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      sourceType: SOURCE_TYPES.LINK,
      sourceUrl: 'https://shop.example.com/products/blue-jeans',
    }),
  });

  assert.equal(preview.status, 200);
  assert.equal(preview.body.status, 'draft');
  assert.equal(preview.body.desiredVariant.size, '34');

  const saveAttempt = await json(app, '/api/wishlist/items', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      sourceType: SOURCE_TYPES.LINK,
      sourceUrl: 'https://shop.example.com/products/blue-jeans',
      size: '34',
      color: 'Blue',
      confirmAnswers: true,
      maxPrice: 90,
      fundingGoal: 88,
    }),
  });

  assert.equal(saveAttempt.status, 401);
  assert.equal(saveAttempt.body.reason, 'missing_or_invalid_session');
});

test('production mode disables anonymous session bootstrap by default', async () => {
  const app = await createTestApp({
    env: {
      NODE_ENV: 'production',
      SESSION_SECRET: 'prod-session-secret',
    },
  });

  const bootstrap = await json(app, '/api/session/bootstrap', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      email: 'blocked@example.com',
      provisionWallet: false,
    }),
  });

  assert.equal(bootstrap.status, 401);
  assert.equal(bootstrap.body.reason, 'missing_or_invalid_session');
});

test('wallet auth challenge and verify issues a reusable owner session', async () => {
  const app = await createTestApp({
    env: {
      NODE_ENV: 'production',
      SESSION_SECRET: 'test-session-secret',
      WALLET_AUTH_SECRET: 'test-wallet-auth-secret',
    },
  });
  const account = privateKeyToAccount('0x59c6995e998f97a5a0044976f094538c5f5b0f1f67d0b6b3d3e0f97958a3b161');

  const challenge = await json(app, '/api/auth/wallet/challenge', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      address: account.address,
    }),
  });

  assert.equal(challenge.status, 201);
  assert.equal(challenge.body.walletAddress, account.address);
  assert.ok(challenge.body.challengeToken);
  assert.match(challenge.body.message, /Sign in to WANT! with your wallet/);

  const signature = await account.signMessage({ message: challenge.body.message });

  const verified = await json(app, '/api/auth/wallet/verify', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      address: account.address,
      signature,
      challengeToken: challenge.body.challengeToken,
    }),
  });

  assert.equal(verified.status, 200);
  assert.equal(verified.body.auth.method, 'wallet');
  assert.equal(verified.body.auth.walletAddress, account.address);
  assert.equal(verified.body.profile.authWalletAddress, account.address);
  assert.ok(verified.body.session?.token);

  const session = await json(app, '/api/session', {
    method: 'GET',
    headers: {
      authorization: `Bearer ${verified.body.session.token}`,
    },
  });

  assert.equal(session.status, 200);
  assert.equal(session.body.auth.method, 'wallet');
  assert.equal(session.body.profile.authWalletAddress, account.address);
});

test('wallet auth can link a Base wallet onto an existing owner session', async () => {
  const app = await createTestApp({
    env: {
      NODE_ENV: 'production',
      SESSION_SECRET: 'test-session-secret',
      WALLET_AUTH_SECRET: 'test-wallet-auth-secret',
      SESSION_ALLOW_GUEST_BOOTSTRAP: 'true',
    },
  });
  const account = privateKeyToAccount('0x8b3a350cf5c34c9194ca85829f7c2d75a4b8bf1f67d0b6b3d3e0f97958a3b162');

  const bootstrap = await json(app, '/api/session/bootstrap', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      email: 'wallet-link@example.com',
      fullName: 'Wallet Link',
      provisionWallet: false,
    }),
  });

  const challenge = await json(app, '/api/auth/wallet/challenge', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      authorization: `Bearer ${bootstrap.body.session.token}`,
    },
    body: JSON.stringify({
      address: account.address,
    }),
  });

  const signature = await account.signMessage({ message: challenge.body.message });
  const verified = await json(app, '/api/auth/wallet/verify', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      authorization: `Bearer ${bootstrap.body.session.token}`,
    },
    body: JSON.stringify({
      address: account.address,
      signature,
      challengeToken: challenge.body.challengeToken,
    }),
  });

  assert.equal(verified.status, 200);
  assert.equal(verified.body.userId, bootstrap.body.userId);
  assert.equal(verified.body.profile.authWalletAddress, account.address);
});

test('public funding intent rejects disabled fiat onramp providers', async () => {
  const app = await createTestApp();
  await json(app, '/api/profile', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      visibility: 'public',
      shareSlug: 'crypto-only',
    }),
  });

  const response = await json(app, '/api/public/wishlists/crypto-only/funding-intents', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      targetType: 'treasury',
      amount: 25,
      provider: 'moonpay',
    }),
  });

  assert.equal(response.status, 422);
  assert.equal(response.body.error, 'Only direct crypto funding is supported in this build');
});

test('treasury deposit instructions expose the direct crypto funding path', async () => {
  const { app, storage } = await createTestContext();
  await storage.upsertWalletContext('demo-user', {
    fundingAddress: 'rTreasury123',
    treasuryAsset: 'RLUSD',
    chainId: 'xrpl:mainnet',
  });

  const response = await json(app, '/api/treasury/deposit-instructions', { method: 'GET' });

  assert.equal(response.status, 200);
  assert.equal(response.body.preferredPath, 'crypto');
  assert.equal(response.body.wallet.destinationWallet, 'rTreasury123');
  assert.equal(response.body.depositInstructions.ready, true);
  assert.equal(response.body.depositInstructions.destinationWallet, 'rTreasury123');
});

test('treasury fund endpoint returns direct crypto deposit instructions and strategy metadata', async () => {
  const { app, storage } = await createTestContext();
  await storage.upsertWalletContext('demo-user', {
    fundingAddress: 'rTreasury456',
    treasuryAsset: 'RLUSD',
    chainId: 'xrpl:mainnet',
  });

  const response = await json(app, '/api/treasury/fund', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      amount: 75,
    }),
  });

  assert.equal(response.status, 201);
  assert.equal(response.body.fundingStrategy, 'crypto_first');
  assert.equal(response.body.provider, 'crypto');
  assert.equal(response.body.depositInstructions.ready, true);
  assert.equal(response.body.depositInstructions.destinationWallet, 'rTreasury456');
});

test('treasury reconcile finalizes a public item gift into funding events and item reserves', async () => {
  const { app, storage } = await createTestContext();
  await json(app, '/api/profile', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      visibility: 'public',
      shareSlug: 'reconcile-item',
    }),
  });

  const saved = await json(app, '/api/wishlist/items', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      sourceType: SOURCE_TYPES.LINK,
      sourceUrl: 'https://shop.example.com/products/blue-jeans',
      size: '34',
      color: 'Blue',
      confirmAnswers: true,
      maxPrice: 90,
      fundingGoal: 88,
    }),
  });

  const fundingIntent = await json(app, '/api/public/wishlists/reconcile-item/funding-intents', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      targetType: 'item',
      itemId: saved.body.id,
      amount: 30,
    }),
  });

  const reconciled = await json(app, '/api/treasury/reconcile', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      fundingIntentId: fundingIntent.body.id,
      amount: 30,
      txHash: '0xgifted',
    }),
  });

  assert.equal(reconciled.status, 201);
  assert.equal(reconciled.body.reconciled, true);
  assert.equal(reconciled.body.fundingEvent.type, 'item_gift');
  assert.equal(reconciled.body.item.id, saved.body.id);
  assert.equal(reconciled.body.item.fundedAmount, 30);

  const walletContext = await storage.getWalletContext('demo-user');
  assert.equal(walletContext.lastKnownBalance, 30);
  assert.equal(walletContext.availableBalance, 30);

  const fundingEvents = await storage.listFundingEvents('demo-user');
  assert.equal(fundingEvents.length, 1);
  assert.equal(fundingEvents[0].type, 'item_gift');
});

test('treasury reconcile rejects unresolved deposits instead of crediting the default user', async () => {
  const app = await createTestApp();

  const reconciled = await json(app, '/api/treasury/reconcile', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      amount: 12,
      txHash: '0xunresolved',
    }),
  });

  assert.equal(reconciled.status, 400);
  assert.equal(reconciled.body.reason, 'missing_user_resolution');
});

test('allium webhook reconciles a treasury deposit into funding events', async () => {
  const { app, storage } = await createTestContext();
  const bootstrapped = await json(app, '/api/session/bootstrap', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      userId: 'allium-user',
      fullName: 'Allium User',
      provisionWallet: false,
    }),
  });

  await storage.upsertWalletContext(bootstrapped.body.userId, {
    fundingAddress: 'rAlliumWallet123',
    treasuryAsset: 'RLUSD',
    chainId: 'xrpl:mainnet',
  });

  const webhook = await json(app, '/api/integrations/allium/webhook', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      type: 'deposit.detected',
      data: {
        userId: bootstrapped.body.userId,
        amount: 42,
        txHash: 'allium_tx_123',
        metadata: {
          source: 'allium-test',
        },
      },
    }),
  });

  assert.equal(webhook.status, 201);
  assert.equal(webhook.body.accepted, true);
  assert.equal(webhook.body.handled, true);
  assert.equal(webhook.body.reconciled, true);
  assert.equal(webhook.body.fundingEvent.provider, 'allium');
  assert.equal(webhook.body.fundingEvent.amount, 42);

  const walletContext = await storage.getWalletContext(bootstrapped.body.userId);
  assert.equal(walletContext.lastKnownBalance, 42);
  assert.equal(walletContext.availableBalance, 42);

  const fundingEvents = await storage.listFundingEvents(bootstrapped.body.userId);
  assert.equal(fundingEvents.length, 1);
  assert.equal(fundingEvents[0].provider, 'allium');
  assert.equal(fundingEvents[0].type, 'crypto_deposit');
});

test('allium webhook rejects unsigned requests when insecure fallback is not allowed', async () => {
  const app = await createTestApp({
    env: {
      ALLIUM_ALLOW_INSECURE_WEBHOOKS: 'false',
    },
  });

  const webhook = await json(app, '/api/integrations/allium/webhook', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      type: 'deposit.detected',
      data: {
        amount: 9,
        txHash: 'allium_tx_unsigned',
        userId: 'demo-user',
      },
    }),
  });

  assert.equal(webhook.status, 412);
  assert.equal(webhook.body.reason, 'missing_webhook_secret_configuration');
});

test('allium webhook can resolve the user by funding address when user id is absent', async () => {
  const { app, storage } = await createTestContext();
  const bootstrapped = await json(app, '/api/session/bootstrap', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      userId: 'allium-by-address',
      provisionWallet: false,
    }),
  });

  await storage.upsertWalletContext(bootstrapped.body.userId, {
    fundingAddress: 'rAlliumByAddress123',
    treasuryAsset: 'RLUSD',
    chainId: 'xrpl:mainnet',
  });

  const webhook = await json(app, '/api/integrations/allium/webhook', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      type: 'deposit.detected',
      data: {
        amount: 15,
        txHash: 'allium_tx_456',
        fundingAddress: 'rAlliumByAddress123',
      },
    }),
  });

  assert.equal(webhook.status, 201);
  assert.equal(webhook.body.reconciled, true);
  assert.equal(webhook.body.fundingEvent.amount, 15);

  const walletContext = await storage.getWalletContext(bootstrapped.body.userId);
  assert.equal(walletContext.lastKnownBalance, 15);
});

test('allium webhook rejects unresolved events instead of crediting the default user', async () => {
  const app = await createTestApp();

  const webhook = await json(app, '/api/integrations/allium/webhook', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      type: 'deposit.detected',
      data: {
        amount: 9,
        txHash: 'allium_tx_unresolved',
      },
    }),
  });

  assert.equal(webhook.status, 400);
  assert.equal(webhook.body.reason, 'missing_user_resolution');
});

test('public funding intent supports gifting a specific confirmed item', async () => {
  const app = await createTestApp();
  await json(app, '/api/profile', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      visibility: 'public',
      shareSlug: 'giftable-item',
    }),
  });

  const saved = await json(app, '/api/wishlist/items', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      sourceType: SOURCE_TYPES.LINK,
      sourceUrl: 'https://shop.example.com/products/blue-jeans',
      size: '34',
      color: 'Blue',
      confirmAnswers: true,
      maxPrice: 90,
      fundingGoal: 88,
    }),
  });

  const response = await json(app, '/api/public/wishlists/giftable-item/funding-intents', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      targetType: 'item',
      itemId: saved.body.id,
      amount: 30,
      giverMessage: 'Happy birthday',
    }),
  });

  assert.equal(response.status, 201);
  assert.equal(response.body.targetType, 'item');
  assert.equal(response.body.itemId, saved.body.id);
  assert.equal(response.body.amount, 30);
});

test('source monitoring endpoint updates availability and price for link-sourced items', async () => {
  const app = await createTestApp();
  const saved = await json(app, '/api/wishlist/items', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      sourceType: SOURCE_TYPES.LINK,
      sourceUrl: 'https://shop.example.com/products/blue-jeans',
      size: '34',
      color: 'Blue',
      confirmAnswers: true,
      maxPrice: 90,
      fundingGoal: 88,
    }),
  });

  const monitored = await json(app, `/api/wishlist/items/${saved.body.id}/monitoring`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      availabilityStatus: 'out_of_stock',
      currentPrice: 79,
      lastCheckedAt: '2026-04-03T22:30:00.000Z',
    }),
  });

  assert.equal(monitored.status, 200);
  assert.equal(monitored.body.monitoring.availabilityStatus, 'out_of_stock');
  assert.equal(monitored.body.monitoring.lastCheckedPrice, 79);
  assert.equal(monitored.body.evaluation.reasons.includes('source_unavailable'), true);
  assert.equal(monitored.body.execution.readiness.blockingReasons.includes('source_unavailable'), true);
});

test('item execution endpoint returns actionable execution state', async () => {
  const app = await createTestApp();
  const saved = await json(app, '/api/wishlist/items', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      sourceType: SOURCE_TYPES.LINK,
      sourceUrl: 'https://shop.example.com/products/blue-jeans',
      size: '34',
      color: 'Blue',
      confirmAnswers: true,
      maxPrice: 90,
      fundingGoal: 88,
      paymentRail: 'x402',
      paymentTargetUrl: 'https://pay.example.com/x402/blue-jeans',
    }),
  });

  const response = await json(app, `/api/wishlist/items/${saved.body.id}/execution`, {
    method: 'GET',
  });

  assert.equal(response.status, 200);
  assert.equal(response.body.itemId, saved.body.id);
  assert.equal(response.body.execution.mode, 'x402_direct');
  assert.equal(response.body.execution.readiness.nextAction, 'provision_wallet');
  assert.equal(response.body.approval.status, 'pending');
});

test('item execution endpoint includes the latest purchase attempt summary', async () => {
  const { app, storage } = await createTestContext();
  const saved = await json(app, '/api/wishlist/items', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      sourceType: SOURCE_TYPES.LINK,
      sourceUrl: 'https://shop.example.com/products/blue-jeans',
      size: '34',
      color: 'Blue',
      confirmAnswers: true,
      maxPrice: 90,
      fundingGoal: 88,
    }),
  });

  await storage.createPurchaseAttempt({
    id: 'attempt-execution-latest',
    userId: 'demo-user',
    itemId: saved.body.id,
    jobId: 'job-execution-latest',
    attemptNumber: 1,
    state: 'awaiting_onchain_funds',
    quotedPrice: 88,
    finalPrice: null,
    paymentRail: 'x402',
    merchant: 'shop.example.com',
    errorCode: 'provider_http_402',
    errorDetail: 'Waiting for real onchain funds.',
    createdAt: '2026-04-04T00:00:00.000Z',
    completedAt: '2026-04-04T00:01:00.000Z',
  });

  const response = await json(app, `/api/wishlist/items/${saved.body.id}/execution`, {
    method: 'GET',
  });

  assert.equal(response.status, 200);
  assert.equal(response.body.latestPurchaseAttempt.state, 'awaiting_onchain_funds');
  assert.equal(response.body.latestPurchaseAttempt.errorCode, 'provider_http_402');
});

test('item execution endpoint blocks unsupported XRPL spend paths even when the item is otherwise ready', async () => {
  const { app, storage } = await createTestContext();
  await storage.upsertWalletContext('demo-user', {
    walletProvider: 'ows',
    owsWalletId: 'wallet-xrpl-live',
    agentApiKeyId: 'ows_key_xrpl_live',
    fundingAddress: 'rXrplReadyFundingAddress',
    chainId: 'xrpl:mainnet',
    treasuryAsset: 'RLUSD',
    availableBalance: 25,
    lastKnownBalance: 25,
  });

  const saved = await json(app, '/api/wishlist/items', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      sourceType: SOURCE_TYPES.SCREENSHOT,
      sourceAssetUrl: 'data:image/gif;base64,R0lGODlhAQABAAAAACwAAAAAAQABAAA=',
      normalizedTitle: 'Nintendo Gift Card',
      merchant: 'laso.finance',
      currentPrice: 25,
      maxPrice: 25,
      fundingGoal: 25,
      fundedAmount: 25,
      productType: 'digital',
      confirmAnswers: true,
      executionMode: 'gift_card_fallback',
      fallbackProvider: 'laso',
      fallbackProductType: 'gift_card',
      fallbackSearchQuery: 'nintendo',
      finalApprovalRequired: false,
      paymentRail: 'mpp',
    }),
  });

  const response = await json(app, `/api/wishlist/items/${saved.body.id}/execution`, {
    method: 'GET',
  });

  assert.equal(response.status, 200);
  assert.equal(response.body.execution.readiness.state, 'blocked_unsupported_network');
  assert.equal(response.body.execution.readiness.canQueueExecution, false);
  assert.equal(response.body.execution.readiness.nextAction, 'move_treasury_to_supported_network');
  assert.equal(response.body.execution.readiness.blockingReasons.includes('unsupported_network'), true);
});

test('wishlist items list includes the latest purchase attempt summary for each item', async () => {
  const { app, storage } = await createTestContext();
  const saved = await json(app, '/api/wishlist/items', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      sourceType: SOURCE_TYPES.LINK,
      sourceUrl: 'https://shop.example.com/products/base-gift-card',
      size: '34',
      color: 'Blue',
      confirmAnswers: true,
      executionMode: 'gift_card_fallback',
      maxPrice: 50,
      fundingGoal: 50,
    }),
  });

  await storage.createPurchaseAttempt({
    id: 'attempt-list-latest',
    userId: 'demo-user',
    itemId: saved.body.id,
    jobId: 'job-list-latest',
    attemptNumber: 1,
    state: 'awaiting_onchain_funds',
    quotedPrice: 50,
    paymentRail: 'mpp',
    merchant: 'laso.finance',
    errorCode: 'provider_http_402',
    errorDetail: 'Waiting for onchain funds.',
    createdAt: '2026-04-04T00:00:00.000Z',
  });

  const response = await json(app, '/api/wishlist/items', {
    method: 'GET',
  });

  assert.equal(response.status, 200);
  assert.equal(response.body[0].latestPurchaseAttempt.state, 'awaiting_onchain_funds');
  assert.equal(response.body[0].latestPurchaseAttempt.paymentRail, 'mpp');
});

test('execute endpoint queues an attempt_purchase job when the item is ready', async () => {
  const { app, storage } = await createTestContext();
  await storage.upsertWalletContext('demo-user', {
    walletProvider: 'okx',
    fundingAddress: '0x4567890abcdef1234567890abcdef1234567890a',
    walletId: 'okx-wallet-ready-456',
    apiCredentialId: 'okx-key-ready-456',
    owsWalletId: 'okx-wallet-ready-456',
    agentApiKeyId: 'okx-key-ready-456',
    chainId: 'eip155:196',
    treasuryAsset: 'USDC',
  });

  const saved = await json(app, '/api/wishlist/items', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      sourceType: SOURCE_TYPES.LINK,
      sourceUrl: 'https://shop.example.com/products/blue-jeans',
      size: '34',
      color: 'Blue',
      confirmAnswers: true,
      maxPrice: 90,
      fundingGoal: 88,
      fundedAmount: 88,
      paymentRail: 'x402',
      paymentTargetUrl: 'https://pay.example.com/x402/blue-jeans',
      finalApprovalRequired: false,
    }),
  });

  const queued = await json(app, `/api/wishlist/items/${saved.body.id}/execute`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
  });

  assert.equal(queued.status, 202);
  assert.equal(queued.body.queued, true);
  assert.equal(queued.body.execution.readiness.canQueueExecution, true);
  assert.ok(queued.body.purchaseAttemptId);

  const snapshot = await storage.getSnapshot();
  assert.ok(snapshot.agentJobs.some((job) => (
    job.itemId === saved.body.id
    && job.jobType === 'attempt_purchase'
    && job.payloadJson?.reason === 'manual_execute_request'
    && job.payloadJson?.purchaseAttemptId === queued.body.purchaseAttemptId
  )));
  assert.ok(snapshot.purchaseAttempts.some((attempt) => (
    attempt.itemId === saved.body.id
    && attempt.id === queued.body.purchaseAttemptId
    && attempt.jobId
  )));
  assert.ok(snapshot.auditLogs.some((log) => (
    log.itemId === saved.body.id
    && log.eventType === 'execution_requested'
    && log.purchaseAttemptId === queued.body.purchaseAttemptId
  )));
});

test('execute endpoint reuses an existing in-flight attempt_purchase job for the item', async () => {
  const { app, storage } = await createTestContext();
  await storage.upsertWalletContext('demo-user', {
    walletProvider: 'okx',
    fundingAddress: '0x7890abcdef1234567890abcdef1234567890abcd',
    walletId: 'okx-wallet-ready-789',
    apiCredentialId: 'okx-key-ready-789',
    owsWalletId: 'okx-wallet-ready-789',
    agentApiKeyId: 'okx-key-ready-789',
    chainId: 'eip155:196',
    treasuryAsset: 'USDC',
  });

  const saved = await json(app, '/api/wishlist/items', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      sourceType: SOURCE_TYPES.LINK,
      sourceUrl: 'https://shop.example.com/products/blue-jeans',
      size: '34',
      color: 'Blue',
      confirmAnswers: true,
      maxPrice: 90,
      fundingGoal: 88,
      fundedAmount: 88,
      fallbackProvider: 'laso',
      fallbackProductType: 'gift_card',
      fallbackSearchQuery: 'nintendo',
      fallbackCountry: 'US',
      finalApprovalRequired: false,
    }),
  });

  const first = await json(app, `/api/wishlist/items/${saved.body.id}/execute`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
  });
  const second = await json(app, `/api/wishlist/items/${saved.body.id}/execute`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
  });

  assert.equal(first.status, 202);
  assert.equal(second.status, 202);
  assert.equal(second.body.reused, true);
  assert.equal(second.body.purchaseAttemptId, first.body.purchaseAttemptId);

  const snapshot = await storage.getSnapshot();
  assert.equal(snapshot.purchaseAttempts.filter((attempt) => attempt.itemId === saved.body.id).length, 1);
  assert.equal(snapshot.agentJobs.filter((job) => (
    job.itemId === saved.body.id && job.jobType === 'attempt_purchase'
  )).length, 1);
  assert.ok(snapshot.auditLogs.some((log) => (
    log.itemId === saved.body.id && log.eventType === 'execution_request_reused'
  )));
});

test('execute endpoint rejects items that are not yet ready', async () => {
  const app = await createTestApp();
  const saved = await json(app, '/api/wishlist/items', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      sourceType: SOURCE_TYPES.LINK,
      sourceUrl: 'https://shop.example.com/products/blue-jeans',
      size: '34',
      color: 'Blue',
      confirmAnswers: true,
      maxPrice: 90,
      fundingGoal: 88,
      paymentRail: 'x402',
      paymentTargetUrl: 'https://pay.example.com/x402/blue-jeans',
    }),
  });

  const response = await json(app, `/api/wishlist/items/${saved.body.id}/execute`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
  });

  assert.equal(response.status, 409);
  assert.equal(response.body.execution.readiness.canQueueExecution, false);
  assert.equal(response.body.execution.readiness.state, 'wallet_not_ready');
});
