# Worker Runtime

Wishlist Agent should run a **shared worker fleet** that executes many **logical shopper agents** on behalf of users. A logical agent is a tuple of:

- one `user_id`
- one `ows_wallet_id`
- one scoped `ows_key_...` API token
- one profile and policy context
- one wishlist queue
- one public sharing and gift-funding context

There is **not** one container per user. One worker process claims jobs from `agent_jobs`, loads a single user's runtime, makes a purchase decision, records the outcome, and moves to the next job.

## Runtime shape

```
Railway web app
      |
      v
Railway API  ---> Railway Postgres
      |             |
      |             +--> users / profiles / wallet_contexts
      |             +--> wishlist_items / funding_events
      |             +--> agent_jobs / purchase_attempts / audit_logs
      |
      v
Railway worker
      |
      +--> OWS wallet store + scoped agent tokens
      +--> attached worker volume for wallet material
      +--> crypto deposit reconciliation
      +--> Allium deposit detection replay / stream input
      +--> x402 / MPP purchase adapters
      +--> XMTP notification event emission
```

## Purchase strategies

The worker should respect `profiles.purchase_mode`.

### `single_item_focus`

- Only the `profiles.focus_item_id` is considered.
- All other items are ignored for auto-purchase.
- Best for users who want to force the treasury onto one item.

### `priority_queue`

- The worker sorts eligible items by `priority ASC, created_at ASC`.
- The first eligible item wins.
- After success, deny, or retry exhaustion, the worker moves to the next eligible item.

## Approval gate

The approval gate is the pre-purchase policy check. It decides whether the worker is allowed to move from a confirmed item to a real purchase attempt.

The gate should pass only when all of the following are true:

- the item is `confirmed` or `purchase_eligible`
- clarification is complete
- auto-buy is enabled
- the funded or reserved amount covers the target price
- physical items have a shipping address
- confidence is above threshold
- price is at or below the max price
- the selected variant matches exactly
- the merchant is supported
- the payment rail is allowed for the current execution mode
- the item is still available

If the gate fails, the worker should keep the item in the queue, record the reasons, and avoid pretending commerce is complete.

## Delivery phases

### Phase 1: Original-link monitoring

- Intake may begin from a product link.
- The worker should treat the original merchant URL as the canonical source for monitoring.
- Re-checks should focus on:
  - current price
  - in-stock / out-of-stock status
  - variant availability for the confirmed size/color
- Auto-purchase should only use the original link in phase 1.

### Phase 2: Expanded search and screenshot intake

- Intake may begin from either a link or a screenshot.
- Screenshot intake still requires clarification and confirmation before an item is purchase-eligible.
- Once the item is confirmed, the worker may search across multiple merchants for the same item.
- Phase 2 selection can optimize for:
  - cheapest confirmed price
  - valid stock for the target variant
  - merchant allowlists / policy constraints
  - shipping constraints or seller trust heuristics
- Cross-site sale hunting should not bypass the user's confirmed item identity. It is still the same item, just a different buy source.

## Wallet and token ownership

- Funds live in the user's treasury wallet, not in Postgres.
- The default treasury asset should be RLUSD on XRPL unless a later phase explicitly changes it.
- The frontend never receives spend authority.
- The backend worker should only use a scoped user agent token, never an owner passphrase.
- OWS policies are the hard signing boundary. App-level policy exists for UX and job triage.

## Public wishlist and gift funding

The worker runtime should assume a user can expose some or all of their wishlist publicly.

- Public sharing should resolve to a single `user_id` plus an optional share slug.
- Public viewers can contribute gifts without receiving any wallet signing power.
- Gift funding can land in two forms:
  - treasury-level gift funding
  - item-specific gift funding

### Treasury-level gift funding

- Money lands in the user's treasury wallet.
- The funding event is attributed to the user, not auto-reserved for any one item.
- The user's `purchase_mode` determines which confirmed item gets first claim on the balance.

### Item-specific gift funding

- Money still lands in the user's treasury wallet.
- The webhook metadata or API record should attach the gift to an `item_id`.
- The backend can convert that intent into `reserved_amount`, `gift_reserved_amount`, or another explicit allocation field.
- The worker should treat the wallet as the real money source of truth and item-specific gift data as allocation metadata only.

## Notification preferences and surprise mode

Profiles should expose notification preferences to the worker runtime even if the notification sender lives elsewhere.

- `notificationPreferences.purchaseChannel`
- `notificationPreferences.fundingChannel`
- `notificationPreferences.giftChannel`
- `notificationPreferences.surpriseMode`

XMTP is the primary notification plan. If the build later needs Apple-native messaging, keep iMessage out of the backend transport model and use a user-side relay or companion-device flow instead.

If `surpriseMode` is enabled and an item is purchased:

- the worker should still mark the purchase as successful
- the worker should suppress the normal purchase notification
- the worker should emit an explicit audit event so a later reveal flow can notify at the right time
- post-purchase shipment or operational notifications may still be allowed, but buyer-facing celebration messaging should be held

## Availability and restock handling

The worker should react explicitly to stock changes during monitoring.

### If an item becomes unavailable

- mark the item as unavailable in worker-visible state such as `availabilityStatus = out_of_stock`
- write an audit event that the original source is unavailable
- do not create a purchase attempt while the item is unavailable
- in phase 1, keep monitoring the original link
- in phase 2, optionally check alternate merchants for the same confirmed item

### If an item comes back in stock

- write an audit event such as `item_restocked`
- re-run policy and strategy selection
- if the item is still confirmed, funded, and eligible, enqueue `evaluate_items`
- if surprise mode is enabled, surprise mode should affect notifications only, not restock eligibility

## Minimal job lifecycle

1. User adds an item via a product link or a screenshot.
2. API or intake service extracts initial metadata and saves a `wishlist_item` in `draft` or `clarification_needed`.
3. User confirms the item identity, variant, max price, and priority.
4. API promotes the item to `confirmed`.
5. A direct crypto deposit or public gift funding creates a `funding_event`, optionally via Allium-backed detection.
6. API enqueues `sync_wallet` then `evaluate_items`.
7. Worker claims `evaluate_items`.
8. Worker loads profile, wallet context, and confirmed items.
9. In phase 1, worker monitors the original product link for price and availability changes.
10. In phase 2, worker may also search alternate merchants for the same confirmed item.
11. Worker selects one candidate using `purchase_mode`.
12. Worker creates a `purchase_attempt` and enqueues `attempt_purchase`.
13. Worker runs app policy and then calls a real payment adapter.
14. Result is written to `purchase_attempts` and `audit_logs`.
15. If the purchase succeeds, the worker records whether the downstream notification should be sent immediately or suppressed for surprise mode.

## Current worker scaffold

The worker package in `worker/` intentionally uses a repository abstraction and a noop payment adapter.

- `MemoryWorkerRepository` makes the job lifecycle testable without a live Supabase instance.
- `createWorkerService()` is the main orchestration entry point.
- `selectCandidateItem()` enforces `single_item_focus` vs `priority_queue`.
- `NoopPaymentAdapter` keeps the purchase boundary explicit until OWS/x402 are wired.

## Integration points for the backend team

- `wallet_contexts` should store `ows_wallet_id`, `agent_api_key_id`, `funding_address`, and `last_known_balance`.
- `wallet_contexts` should treat `treasury_asset` as RLUSD for the default live path.
- `agent_jobs` should support `pending`, `claimed`, `completed`, `failed`, and `retry_scheduled`.
- `wishlist_items` should expose `source_type`, `status`, `priority`, `reserved_amount`, `payment_rail`, `auto_buy_enabled`, variant fields, and public-share flags as needed.
- Intake should support both `link` and `screenshot` as `source_type`.
- The worker should ignore items in `draft` or `clarification_needed`.
- Only `confirmed` items should be eligible for evaluation and purchase. The current worker also accepts legacy `active` items during migration.
- Deposit reconciliation handlers should reconcile both direct user funding and public gift funding, then enqueue `sync_wallet` and `evaluate_items`.
- If Allium is enabled, the deposit watcher should emit the same first-party `funding_event` shape instead of introducing a separate source of truth.
- Purchase retries should be idempotent and keyed by `purchase_attempt_id`.
- Gift funding should always resolve to a `user_id` and may optionally resolve to an `item_id`.
- Phase 1 worker jobs should monitor the original product link for price and stock changes.
- Phase 2 worker jobs may attach alternate offers for the same confirmed item and choose the cheapest eligible merchant.
