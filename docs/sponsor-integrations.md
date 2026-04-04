# Sponsor Integrations

This document records the current sponsor-driven integration priorities for Wishlist Agent.

## Integration 1: RLUSD / XRPL Treasury Default

The default treasury rail for Phase 1 is:

- `RLUSD` as the treasury asset
- `XRPL` as the treasury chain
- direct crypto deposits as the active funding path

Operationally:

- the treasury wallet is the source of truth for spendable funds
- Postgres stores identifiers, cached balances, funding events, and audit logs
- the worker spends only through the scoped OWS agent token
- MoonPay remains optional launch onboarding, not an active dependency for the hackathon build

## Integration 2: XMTP Notification Plan

XMTP is the preferred partner-aligned notification path for user-facing wallet-native messaging.

The product should treat notification delivery as:

- purchase notifications
- funding notifications
- gift notifications
- surprise-mode reveal flows

Important note:

- iMessage is not a direct server-side transport for this architecture
- do not model the backend as sending native iMessage messages directly
- if Apple-native messaging is desired later, use a user-side opt-in relay, shortcut, or companion-device flow
- for the current build, XMTP, email, push, or SMS are the realistic server-managed notification channels

## Integration 3: Allium Deposit Detection Plan

Allium is the planned data and streaming layer for deposit detection and treasury reconciliation.

The intended usage is:

- watch XRPL activity for the treasury wallet
- detect confirmed deposits and balance changes
- emit first-party funding events into Postgres
- enqueue wallet sync and item evaluation jobs when deposits settle

Allium should be treated as the detection layer, not the system of record.

## Operating Rule

The product should stay honest about what is live today:

- direct crypto treasury funding is active
- RLUSD / XRPL is the treasury default
- XMTP is the notification plan
- Allium is the deposit detection plan
- MoonPay is launch onboarding only and should not be a public hard dependency
