import test from 'node:test';
import assert from 'node:assert/strict';

import { ITEM_STATUSES, normalizeWishlistItem, evaluatePurchasePolicy } from '../src/lib/wishlist.js';

test('normalizeWishlistItem infers merchant, title, price and digital product type', () => {
  const normalized = normalizeWishlistItem({
    sourceUrl: 'https://store.example.com/products/founder-handbook-pdf',
    scraped: {
      title: 'Founder Handbook PDF',
      price: '$12.00',
      category: 'digital download'
    }
  });

  assert.equal(normalized.merchant, 'store.example.com');
  assert.equal(normalized.normalizedTitle, 'Founder Handbook PDF');
  assert.equal(normalized.currentPrice, 12);
  assert.equal(normalized.productType, 'digital');
  assert.equal(normalized.currency, 'USD');
});

test('normalizeWishlistItem falls back to a title derived from the url slug', () => {
  const normalized = normalizeWishlistItem({
    sourceUrl: 'https://shop.example.com/products/blue-jeans-34',
    scraped: {}
  });

  assert.equal(normalized.normalizedTitle, 'Blue Jeans 34');
  assert.equal(normalized.productType, 'physical');
});

test('evaluatePurchasePolicy approves a funded item that matches size, budget and x402 requirement', () => {
  const result = evaluatePurchasePolicy({
    item: {
      status: ITEM_STATUSES.CONFIRMED,
      merchant: 'shop.example.com',
      currentPrice: 88,
      fundedAmount: 100,
      fundingGoal: 90,
      maxPrice: 90,
      productType: 'physical',
      desiredVariant: { size: '34', color: 'Blue' },
      selectedVariant: { size: '34', color: 'Blue' },
      x402Required: true
    },
    profile: {
      hasShippingAddress: true
    },
    policy: {
      autoBuyEnabled: true,
      requireExactVariantMatch: true,
      confidenceThreshold: 0.6,
      supportedMerchants: ['shop.example.com'],
      requireX402OrMpp: true
    },
    signals: {
      confidenceScore: 0.95,
      paymentRail: 'x402'
    }
  });

  assert.equal(result.approved, true);
  assert.deepEqual(result.reasons, []);
});

test('evaluatePurchasePolicy denies when funds are low, address is missing and payment rail is invalid', () => {
  const result = evaluatePurchasePolicy({
    item: {
      status: ITEM_STATUSES.CONFIRMED,
      merchant: 'shop.example.com',
      currentPrice: 88,
      fundedAmount: 40,
      fundingGoal: 90,
      maxPrice: 90,
      productType: 'physical',
      desiredVariant: { size: '34' },
      selectedVariant: { size: '34' },
      x402Required: true
    },
    profile: {
      hasShippingAddress: false
    },
    policy: {
      autoBuyEnabled: true,
      requireExactVariantMatch: true,
      confidenceThreshold: 0.6,
      supportedMerchants: ['shop.example.com'],
      requireX402OrMpp: true
    },
    signals: {
      confidenceScore: 0.95,
      paymentRail: 'manual'
    }
  });

  assert.equal(result.approved, false);
  assert.deepEqual(result.reasons, [
    'insufficient_funds',
    'shipping_address_required',
    'x402_or_mpp_required'
  ]);
});
