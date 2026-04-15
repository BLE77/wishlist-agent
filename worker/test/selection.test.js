import test from 'node:test';
import assert from 'node:assert/strict';

import { evaluateWorkerPolicy, isItemAwaitingFinalApproval, selectCandidateItem } from '../src/lib/selection.js';

const baseProfile = {
  userId: 'demo-user',
  hasShippingAddress: true,
  purchaseMode: 'priority_queue',
  focusItemId: null,
};

const baseWallet = {
  userId: 'demo-user',
  walletProvider: 'okx',
  owsWalletId: 'ows-demo-wallet',
  agentApiKeyId: 'ows_key_demo_shopper',
  chainId: 'eip155:196',
  treasuryAsset: 'USDC',
  fundingAddress: '0x1234567890abcdef1234567890abcdef12345678',
  availableBalance: 120,
};

function createItem(overrides = {}) {
  return {
    id: 'item-1',
    normalizedTitle: 'Demo Item',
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
    ...overrides,
  };
}

test('evaluateWorkerPolicy approves a funded, in-range item', () => {
  const evaluation = evaluateWorkerPolicy({
    item: createItem(),
    profile: baseProfile,
    walletContext: baseWallet,
  });

  assert.equal(evaluation.approved, true);
  assert.deepEqual(evaluation.reasons, []);
});

test('evaluateWorkerPolicy allows a fully reserved item even when available balance is already earmarked', () => {
  const evaluation = evaluateWorkerPolicy({
    item: createItem({
      currentPrice: 25,
      reservedAmount: 25,
      paymentRail: 'mpp',
      productType: 'digital',
    }),
    profile: {
      ...baseProfile,
      hasShippingAddress: false,
    },
    walletContext: {
      ...baseWallet,
      availableBalance: 0,
      lastKnownBalance: 25,
    },
  });

  assert.equal(evaluation.approved, true);
  assert.deepEqual(evaluation.reasons, []);
});

test('evaluateWorkerPolicy still denies an unreserved item when free balance is unavailable', () => {
  const evaluation = evaluateWorkerPolicy({
    item: createItem({
      currentPrice: 25,
      reservedAmount: 0,
      paymentRail: 'mpp',
      productType: 'digital',
    }),
    profile: {
      ...baseProfile,
      hasShippingAddress: false,
    },
    walletContext: {
      ...baseWallet,
      availableBalance: 0,
      lastKnownBalance: 25,
    },
  });

  assert.equal(evaluation.approved, false);
  assert.deepEqual(evaluation.reasons, ['insufficient_wallet_balance']);
});

test('priority_queue selects the lowest priority eligible item', () => {
  const selection = selectCandidateItem({
    profile: baseProfile,
    walletContext: baseWallet,
    items: [
      createItem({ id: 'item-2', priority: 3 }),
      createItem({ id: 'item-3', priority: 1 }),
      createItem({ id: 'item-4', priority: 2 }),
    ],
  });

  assert.equal(selection.item.id, 'item-3');
  assert.equal(selection.reason, 'priority_queue_selected');
});

test('single_item_focus only selects the focused item', () => {
  const selection = selectCandidateItem({
    profile: {
      ...baseProfile,
      purchaseMode: 'single_item_focus',
      focusItemId: 'item-4',
    },
    walletContext: baseWallet,
    items: [
      createItem({ id: 'item-3', priority: 1 }),
      createItem({ id: 'item-4', priority: 3 }),
    ],
  });

  assert.equal(selection.item.id, 'item-4');
  assert.equal(selection.reason, 'focus_item_selected');
});

test('draft and clarification-needed items are never auto-selected', () => {
  const selection = selectCandidateItem({
    profile: baseProfile,
    walletContext: baseWallet,
    items: [
      createItem({ id: 'item-draft', status: 'draft', priority: 1 }),
      createItem({ id: 'item-clarify', status: 'clarification_needed', priority: 2 }),
      createItem({ id: 'item-confirmed', status: 'confirmed', priority: 3 }),
    ],
  });

  assert.equal(selection.item.id, 'item-confirmed');
  assert.equal(selection.reason, 'priority_queue_selected');
});

test('wallet scope mismatches keep items out of the queue', () => {
  const selection = selectCandidateItem({
    profile: baseProfile,
    walletContext: baseWallet,
    items: [
      createItem({
        id: 'item-scope-mismatch',
        walletId: 'ows-other-wallet',
        owsWalletId: 'ows-demo-wallet',
        apiCredentialId: 'ows_key_demo_shopper',
        agentApiKeyId: 'ows_key_demo_shopper',
        treasuryAsset: 'RLUSD',
        priority: 1,
      }),
    ],
  });

  assert.equal(selection.item, null);
  assert.equal(selection.reason, 'no_eligible_items');
});

test('canonical wallet identity fields override legacy aliases for selection', () => {
  const selection = selectCandidateItem({
    profile: baseProfile,
    walletContext: baseWallet,
    items: [
      createItem({
        id: 'item-canonical-scope',
        walletId: 'ows-demo-wallet',
        owsWalletId: 'ows-other-wallet',
        apiCredentialId: 'ows_key_demo_shopper',
        agentApiKeyId: 'ows_key_other_shopper',
        walletProvider: 'okx',
        priority: 1,
      }),
    ],
  });

  assert.equal(selection.item.id, 'item-canonical-scope');
  assert.equal(selection.reason, 'priority_queue_selected');
});

test('items awaiting final approval are not auto-selected', () => {
  const selection = selectCandidateItem({
    profile: baseProfile,
    walletContext: baseWallet,
    items: [
      createItem({
        id: 'item-final-approval',
        finalApprovalRequired: true,
        finalApprovalStatus: 'pending',
        priority: 1,
      }),
    ],
  });

  assert.equal(selection.item, null);
  assert.equal(selection.reason, 'final_approval_pending');
});

test('approved final-approval items can be selected', () => {
  const item = createItem({
    id: 'item-final-approved',
    finalApprovalRequired: true,
    finalApprovalStatus: 'approved',
    priority: 1,
  });

  assert.equal(isItemAwaitingFinalApproval(item), false);

  const selection = selectCandidateItem({
    profile: baseProfile,
    walletContext: baseWallet,
    items: [item],
  });

  assert.equal(selection.item.id, 'item-final-approved');
  assert.equal(selection.reason, 'priority_queue_selected');
});
