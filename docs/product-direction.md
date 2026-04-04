# Product Direction

This file is the working product source of truth for Wishlist Agent during the hackathon build.

## Build Rule

When a new product idea is raised in active development, treat it as an implementation candidate by default.

- Do not dismiss a new idea just because it adds work.
- If it cannot be fully shipped immediately, scaffold toward it.
- If it is blocked, risky, or better staged for a later milestone, document the limitation explicitly and preserve a clean integration path.
- Prefer partial implementation, placeholders, or draft states over silently ignoring the idea.

## Current Product Shape

Wishlist Agent is a mobile-first website that acts as a wishlist assistant first and an autonomous shopper second.

The user should be able to:

- create and manage a personal wishlist treasury
- choose a purchase strategy up front
- add items from a product link or a screenshot
- review what the system extracted
- answer only the missing questions
- confirm an item before it becomes purchase-eligible
- fund a treasury wallet directly with crypto
- let a shared backend worker act as their logical shopper agent

## Phased Scope

The product should present a clear phased story.

### Phase 1

Phase 1 is the current build target.

- mobile-first website
- simple landing page that explains the product clearly
- link-based wishlist intake
- clarification-first confirmation flow
- purchase mode selection up front
- crypto-funded treasury as the active funding path
- MoonPay reserved for launch onboarding only; not an active Phase 1 dependency
- public wishlist sharing and gifting direction
- basic item monitoring for the saved source link
- detection when the original item is unavailable or out of stock

Phase 1 should prioritize reliability and a clean demo over broad intake coverage.

### Phase 2

Phase 2 should be visible on the website as a forward-looking section, but not positioned above the core Phase 1 story.

- screenshot-based wishlist intake
- stronger multimodal clarification from screenshots
- cross-site item matching for the same product
- sale monitoring across multiple merchants
- cheapest-price routing when the same confirmed item appears on multiple supported stores
- smarter product availability tracking across sites such as SSENSE and other fashion retailers

Phase 2 should answer the question:

\"Can the assistant not only watch my wishlist, but also find the best live price for the exact item I want?\"

## Availability and Price Monitoring

The product should treat inventory and price movement as first-class signals.

### Phase 1 expectation

- monitor the original saved product link
- detect stock loss, removal, or price changes on that source page
- surface those changes to the user and worker runtime

### Phase 2 expectation

- identify the same item across multiple stores
- compare live prices across those stores
- detect sales and choose the lowest acceptable option
- preserve variant accuracy while doing cross-site matching

## Purchase Strategy

Users choose a mode up front, but can change it later.

### `priority_queue`

- Treasury funds are shared across the user's confirmed wishlist items.
- The worker should attempt the highest-priority eligible item first.
- After success, denial, or retry exhaustion, the worker should move to the next eligible item.

### `single_item_focus`

- The worker should only consider the focused item.
- If no item is focused, auto-buy is not armed.
- The UI should make the missing focus state obvious.

## Intake Paths

The product should support two intake paths:

- `link`
- `screenshot`

Links remain the primary path for the current implementation, but screenshots are a first-class product requirement and should be reflected in the data model and user experience.

## Clarification-First Workflow

The system should not pretend certainty when the imported item is ambiguous.

After link or screenshot intake:

1. extract what can be inferred
2. prefill likely values from the user's profile
3. detect missing or ambiguous fields
4. ask targeted follow-up questions
5. save the item only after the user confirms

The clarification step should ask only for the unresolved details, such as:

- size
- color
- exact variant
- merchant
- price or budget
- title or variant note

Profile defaults should be used as suggestions, not as silent overrides when confidence is low.

## Required Item States

The product should support an item lifecycle that includes:

- `draft`
- `clarification_needed`
- `confirmed`
- `purchase_eligible`

The backend worker must only consider confirmed items for evaluation and purchase.

## Treasury and Spending Model

- Real funds live in the user's treasury wallet, not in the database.
- The default treasury asset is `RLUSD` on `XRPL`.
- Railway Postgres stores metadata, jobs, audit logs, purchase attempts, and cached balance context.
- The frontend never gets spend authority.
- The worker should only spend through scoped user agent credentials.
- OWS policy is the hard pre-signing boundary.
- App-level policy exists for UX, explanation, and job triage.

## Funding Strategy

Phase 1 should not be blocked by fiat onramp business onboarding.

- direct crypto treasury funding is the active implementation path
- RLUSD / XRPL is the default treasury route for the first live build
- public gifting should support crypto funding into the user's treasury
- item-targeted gifts may still settle into the shared treasury, with first-party allocation metadata
- MoonPay remains the intended consumer onboarding path for launch, but it is not an active dependency for the hackathon build
- the product should explain this honestly in the website copy and docs

## Public Sharing and Gifting

Wishlist Agent should support easy public sharing.

Users should be able to:

- generate a shareable public wishlist link
- choose whether the wishlist is public, private, or invite-only
- share a page that works cleanly on mobile and desktop
- let other people fund the wishlist without needing a full account

The shared wishlist page should:

- show the user's wishlist items in priority order
- show item images, titles, prices, and progress toward funding
- show how much is still needed for each item
- make it obvious which item is currently focused when `single_item_focus` is active
- allow a gifter to fund a specific item or the treasury generally
- feel lightweight, giftable, and safe to open from any link surface

## Gifting and Onramp

The gifting flow should be as simple as possible.

- a gifter opens the shared wishlist link
- selects an item or a general treasury contribution
- is routed into a low-friction funding flow
- can complete payment with common consumer methods such as Apple Pay or card where supported by the funding provider
- the resulting funds should land in the correct user treasury context

MoonPay is the intended launch onboarding path for this flow, but direct crypto funding is the active build path during the hackathon.

The system should support:

- item-targeted funding
- treasury-wide funding
- direct crypto funding into the treasury wallet
- direct deep links into provider funding flows when possible
- webhook-based reconciliation into the correct user and item context

## Notifications and Surprise Mode

Users should be able to control notifications and surprise behavior.

XMTP is the preferred notification partner path for wallet-native messaging. The backend should emit notification events in a channel-agnostic way so XMTP, email, push, or SMS can consume them.

Notification preferences should support:

- opt in or opt out of purchase notifications
- opt in or opt out of funding notifications
- opt in or opt out of item status notifications

Surprise mode should support:

- notifying the user only after an item has already been ordered or delivered
- hiding item-level progress or order events until a later moment when desired
- allowing users to choose whether the agent reveals purchases immediately or keeps them as a surprise

The product should preserve trust even in surprise mode:

- audit logs must still exist
- the user must remain in control of notification preferences
- policy enforcement must not change
- iMessage should not be modeled as a direct server-side delivery channel; use XMTP or another server-managed notification path, or a later user-side relay if Apple-native delivery becomes necessary

## UX Principles

- mobile-first website
- short, direct copy
- thumb-friendly controls
- preview before save
- clarify before commit
- explain treasury funding clearly
- explain why an item is or is not eligible

## Active Integration Direction

See [sponsor-integrations.md](./sponsor-integrations.md) for the current sponsor-backed implementation notes.

- Firecrawl: link intake and scrape preview
- direct crypto deposit: active treasury funding path for the hackathon build
- RLUSD / XRPL: default treasury asset and chain for the first live build
- XMTP: notification delivery path
- Allium: deposit detection and treasury reconciliation stream
- MoonPay: intended treasury onboarding / onramp path for launch, but not an active dependency
- OWS: wallet custody, scoped agent access, policy enforcement
- x402 / MPP: real payment path for at least one demo flow
- Railway Postgres: persistence, queue state, audit trail, profile data
