import test from 'node:test';
import assert from 'node:assert/strict';

import { buildWishlistItem } from '../src/lib/wishlist.js';
import { fromWishlistItemRow as fromPostgresWishlistItemRow, toWishlistItemRow as toPostgresWishlistItemRow } from '../src/lib/storage/postgres-storage.js';
import { fromWishlistItemRow as fromSupabaseWishlistItemRow, toWishlistItemRow as toSupabaseWishlistItemRow } from '../src/lib/storage/supabase-storage.js';

function createWishlistItemFixture() {
  const createdAt = '2026-04-13T12:00:00.000Z';
  return {
    id: 'item-demo-1',
    userId: 'demo-user',
    sourceType: 'link',
    sourceUrl: 'https://shop.example.com/products/blue-jeans',
    sourceAssetUrl: null,
    merchant: 'shop.example.com',
    normalizedTitle: 'Blue Jeans',
    currentPrice: 88,
    targetPrice: 90,
    imageUrl: 'https://images.example.com/blue-jeans.jpg',
    currency: 'USD',
    productType: 'physical',
    confidenceScore: 0.91,
    desiredVariant: { size: '34', color: 'Blue' },
    selectedVariant: { size: '34', color: 'Blue' },
    fundedAmount: 10,
    reservedAmount: 10,
    fundingGoal: 90,
    maxPrice: 100,
    priority: 2,
    autoBuyEnabled: true,
    paymentRail: 'x402',
    paymentTargetUrl: 'https://pay.example.com/x402/blue-jeans',
    executionMode: 'x402_direct',
    fallbackProvider: 'laso',
    fallbackProductType: 'gift_card',
    fallbackProductId: 'gift-card-blue-jeans',
    fallbackSearchQuery: 'blue jeans gift card',
    fallbackCountry: 'US',
    x402Required: true,
    mppRequired: false,
    walletProvider: 'okx',
    walletId: 'wallet-okx-demo',
    apiCredentialId: 'key-okx-demo',
    owsWalletId: 'wallet-ows-legacy',
    agentApiKeyId: 'key-ows-legacy',
    treasuryAsset: 'USDC',
    monitoringEnabled: true,
    availabilityStatus: 'available',
    lastCheckedPrice: 88,
    lastCheckedAt: createdAt,
    lastCheckedAvailability: 'in_stock',
    status: 'confirmed',
    finalApprovalRequired: true,
    finalApprovalStatus: 'pending',
    clarificationStatus: 'ready',
    missingFields: [],
    createdAt,
    updatedAt: createdAt,
  };
}

function assertWishlistItemFieldRoundTrip({ toRow, fromRow }) {
  const fixture = createWishlistItemFixture();
  const row = toRow(fixture);

  assert.equal(row.wallet_provider, 'okx');
  assert.equal(row.wallet_id, 'wallet-okx-demo');
  assert.equal(row.api_credential_id, 'key-okx-demo');
  assert.equal(row.ows_wallet_id, 'wallet-okx-demo');

  const restored = fromRow({
    ...row,
    ows_wallet_id: 'wallet-legacy-row',
    wallet_id: 'wallet-modern-row',
    api_credential_id: 'key-modern-row',
  });

  assert.equal(restored.walletProvider, 'okx');
  assert.equal(restored.walletId, 'wallet-modern-row');
  assert.equal(restored.apiCredentialId, 'key-modern-row');
  assert.equal(restored.owsWalletId, 'wallet-legacy-row');
  assert.equal(restored.agentApiKeyId, 'key-modern-row');
}

test('buildWishlistItem carries provider-neutral wallet identifiers and legacy aliases', async () => {
  const item = buildWishlistItem({
    id: 'item-demo-1',
    normalized: {
      sourceUrl: 'https://shop.example.com/products/blue-jeans',
      merchant: 'shop.example.com',
      normalizedTitle: 'Blue Jeans',
      currentPrice: 88,
      targetPrice: 90,
      imageUrl: 'https://images.example.com/blue-jeans.jpg',
      currency: 'USD',
      productType: 'physical',
      confidenceScore: 0.91,
      paymentTargetUrl: 'https://pay.example.com/x402/blue-jeans',
      sourceType: 'link',
    },
    input: {
      size: '34',
      color: 'Blue',
      sourceType: 'link',
    },
    profile: {
      treasuryAsset: 'USDC',
      jeansSize: '34',
    },
    walletContext: {
      walletProvider: 'okx',
      walletId: 'wallet-okx-demo',
      apiCredentialId: 'key-okx-demo',
      owsWalletId: 'wallet-ows-legacy',
      agentApiKeyId: 'key-ows-legacy',
    },
    createdAt: '2026-04-13T12:00:00.000Z',
  });

  assert.equal(item.walletProvider, 'okx');
  assert.equal(item.walletId, 'wallet-okx-demo');
  assert.equal(item.apiCredentialId, 'key-okx-demo');
  assert.equal(item.owsWalletId, 'wallet-okx-demo');
  assert.equal(item.agentApiKeyId, 'key-okx-demo');
});

test('postgres wishlist item rows preserve provider-neutral wallet identifiers', () => {
  assertWishlistItemFieldRoundTrip({
    toRow: toPostgresWishlistItemRow,
    fromRow: fromPostgresWishlistItemRow,
  });
});

test('supabase wishlist item rows preserve provider-neutral wallet identifiers', () => {
  assertWishlistItemFieldRoundTrip({
    toRow: toSupabaseWishlistItemRow,
    fromRow: fromSupabaseWishlistItemRow,
  });
});
