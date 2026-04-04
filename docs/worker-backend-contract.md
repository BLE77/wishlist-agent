# Worker / Backend Contract

The worker package assumes the backend will expose a repository with these capabilities.

For the current hosted target, assume this repository is backed by Railway Postgres or another standard Postgres deployment. The contract is database-agnostic, but Postgres is the primary implementation target.

## Required runtime load

`loadUserRuntime(userId)` should return:

```json
{
  "profile": {
    "userId": "user_123",
    "purchaseMode": "priority_queue",
    "focusItemId": null,
    "hasShippingAddress": true,
    "publicWishlistEnabled": true,
    "publicShareSlug": "alex-wishlist",
    "notificationPreferences": {
      "purchaseChannel": "email",
      "fundingChannel": "email",
      "giftChannel": "email",
      "surpriseMode": false
    }
  },
  "walletContext": {
    "userId": "user_123",
    "owsWalletId": "wallet_123",
    "agentApiKeyId": "key_123",
    "treasuryAsset": "RLUSD",
    "availableBalance": 250.00
  },
  "items": []
}
```

## Job types

- `sync_wallet`
- `evaluate_items`
- `attempt_purchase`
- `monitor_item`
- `refresh_market_scan`
- `detect_deposit`

## Public sharing assumptions

- Public wishlist pages resolve to one user via `publicShareSlug` or equivalent routing metadata.
- Public gift funding must always reconcile back to one canonical `user_id`.
- Gift funding may optionally reference one `item_id`, but the funds still settle into the user's treasury wallet.

## Intake assumptions

- Items may originate from a pasted link or a screenshot upload.
- The backend should normalize both flows into the same `wishlist_items` shape.
- Newly imported items may begin in `draft` or `clarification_needed`.
- The worker must only evaluate items once they are `confirmed`.
- In phase 1, the confirmed item should retain an `originalSourceUrl` for ongoing monitoring.
- In phase 2, screenshot-originated items should still resolve to a canonical confirmed item identity before market scanning begins.

## Wishlist item fields used by the worker

- `id`
- `userId`
- `sourceType`
- `originalSourceUrl`
- `normalizedTitle`
- `merchant`
- `status`
- `availabilityStatus`
- `currentPrice`
- `targetPrice`
- `maxPrice`
- `reservedAmount`
- `priority`
- `autoBuyEnabled`
- `confidenceScore`
- `productType`
- `desiredVariant`
- `selectedVariant`
- `paymentRail`
- `publiclyVisible`
- `giftReservedAmount`
- `createdAt`

## Offer / market scan fields for phase 2

If the backend stores alternate offers, the worker should be able to consume a structure like:

- `offerId`
- `wishlistItemId`
- `merchant`
- `productUrl`
- `price`
- `currency`
- `availabilityStatus`
- `variantMatch`
- `capturedAt`

Only offers that still map to the same confirmed item identity should be considered.

## Funding event fields needed for reconciliation

- `id`
- `userId`
- `itemId` nullable
- `fundingType` such as `crypto_deposit`, `treasury_gift`, `item_gift`
- `provider`
- `providerRef`
- `giftIntentId` nullable
- `shareSlug` nullable
- `amount`
- `asset`
- `status`
- `metadata`

## Sponsor-backed runtime assumptions

- The treasury default is RLUSD on XRPL.
- XMTP is the preferred notification transport for wallet-native messaging.
- Allium is the planned detection layer for deposits and balance updates.
- iMessage should not be modeled as a direct server-side transport in this architecture.

## Job state transitions

```text
pending -> claimed -> completed
pending -> claimed -> failed
pending -> claimed -> retry_scheduled
```

## Purchase attempt state transitions

```text
queued -> evaluating -> succeeded
queued -> evaluating -> policy_denied
queued -> evaluating -> retryable
queued -> evaluating -> failed
```

## Expected backend triggers

- Confirming a wishlist item should enqueue `evaluate_items`.
- A direct crypto deposit reconciliation webhook or Allium-backed deposit detection event should enqueue `sync_wallet` and then `evaluate_items`.
- A public gift funding webhook should resolve `user_id` and optional `item_id`, persist a first-party `funding_event`, then enqueue `sync_wallet` and `evaluate_items`.
- Marking one item as focus should enqueue `evaluate_items`.
- Updating priorities should enqueue `evaluate_items`.
- Price or stock changes on the original product URL should enqueue `monitor_item` and, when newly eligible, `evaluate_items`.
- In phase 2, refreshed cross-site market results should enqueue `refresh_market_scan` and then `evaluate_items` when a cheaper eligible offer appears.

## Surprise mode behavior

If `profile.notificationPreferences.surpriseMode` is true and a purchase succeeds:

- the worker should still mark the item purchased
- the worker should not emit the normal purchase notification request
- the worker should emit an explicit audit event such as `purchase_notification_suppressed`
- a later reveal flow or notification service can consume that event and decide when to notify

The notification service may emit to XMTP, email, push, or SMS. It should not assume direct server-side iMessage delivery.

## Availability behavior

If a monitored item becomes unavailable:

- set `availabilityStatus` to `out_of_stock` or equivalent
- do not create a purchase attempt from that source
- keep the item confirmed and continue monitoring

If it comes back in stock:

- set `availabilityStatus` back to `in_stock`
- write an audit event
- enqueue `evaluate_items`

## Important constraint

The worker currently includes a copy of the high-level app policy logic needed to make decisions in isolation. Once the backend team stabilizes a shared policy module, move both API and worker onto the same shared implementation to avoid drift.
