import { randomUUID } from 'node:crypto';

import { normalizeFundingKind, summarizeFundingEvents } from './funding.js';
import { createSourceMonitor } from './monitoring.js';
import { NoopPaymentAdapter } from './paymentAdapter.js';
import { NoopNotificationAdapter } from './notificationAdapter.js';
import {
  buildNotificationIntent,
  describeNotificationChannels,
  resolveNotificationPolicy,
  SUPPORTED_NOTIFICATION_CHANNELS,
} from './notification.js';
import { evaluateWorkerPolicy, isItemAwaitingFinalApproval, selectCandidateItem } from './selection.js';
import { resolveWalletScope, summarizeWalletScope } from './walletScope.js';

const DEFAULT_JOB_LIMIT = 5;
const DEFAULT_RETRY_DELAY_MS = 60_000;
const TREASURY_BALANCE_EPSILON = 0.000001;
const DEFAULT_TREASURY_MONITOR_PROVIDER = 'xlayer_rpc';

function isAwaitingOnchainFundsResult(result = {}) {
  if (!result || typeof result !== 'object') return false;
  if (result.code === 'provider_http_402') return true;
  if (result.code === 'laso_auth_missing_token') return true;
  return false;
}

function buildDefaultNotificationReadiness(channels = []) {
  const readiness = Object.fromEntries(
    SUPPORTED_NOTIFICATION_CHANNELS.map((channel) => [channel, {
      ready: false,
      details: {},
    }]),
  );

  return {
    source: 'worker_fallback',
    readiness,
    readyChannels: [],
    selectedChannels: Array.isArray(channels) ? [...channels] : [],
    configured: false,
  };
}

function getNotificationDeduplicationKey({
  kind,
  eventType,
  itemId,
  purchaseAttemptId,
  metadata = {},
}) {
  const eventKey = metadata.fundingEventId
    ?? metadata.sourceEventId
    ?? metadata.purchaseAttemptId
    ?? purchaseAttemptId
    ?? 'none';

  return [kind, eventType, itemId ?? 'none', purchaseAttemptId ?? 'none', eventKey].join(':');
}

function getFundingEventIdFromAuditLog(log = {}) {
  return log.metadata?.fundingEventId
    ?? log.metadata?.intent?.metadata?.fundingEventId
    ?? log.metadata?.adapterResult?.fundingEventId
    ?? null;
}

function hasProcessedFundingEvent(runtime, fundingEventId) {
  if (!fundingEventId) return false;

  return runtime.auditLogs.some((log) => {
    if (!['wallet_sync_reconciled', 'funding_notification_intent_emitted', 'funding_notification_intent_suppressed_duplicate'].includes(log.eventType)) {
      return false;
    }

    return getFundingEventIdFromAuditLog(log) === fundingEventId;
  });
}

function stripSecureDelivery(result = {}) {
  if (!result || typeof result !== 'object') return result;

  const { secureDelivery, deliveryArtifact, ...safeResult } = result;
  return safeResult;
}

function formatNotificationMoney(amount, currency = 'USD') {
  const value = Number(amount);
  if (!Number.isFinite(value) || value <= 0) return null;
  return `${currency} ${value.toFixed(2)}`;
}

function buildSecureDeliveryMetadata(result = {}, item = {}) {
  const secureDelivery = result?.secureDelivery;
  if (!secureDelivery || secureDelivery.kind !== 'gift_card') return null;

  const lines = [
    `WANT! gift card ready for ${item.normalizedTitle || 'your item'}.`,
    secureDelivery.productName ? `Gift card: ${secureDelivery.productName}` : null,
    formatNotificationMoney(secureDelivery.amount, secureDelivery.currency)
      ? `Amount: ${formatNotificationMoney(secureDelivery.amount, secureDelivery.currency)}`
      : null,
    secureDelivery.redemptionCode ? `Code: ${secureDelivery.redemptionCode}` : null,
    secureDelivery.pinCode ? `PIN: ${secureDelivery.pinCode}` : null,
    secureDelivery.redemptionUrl ? `Redeem: ${secureDelivery.redemptionUrl}` : null,
    'Keep this message private.',
  ].filter(Boolean);

  if (!lines.length) return null;

  return {
    kind: secureDelivery.kind,
    provider: secureDelivery.provider || null,
    xmtpMessage: lines.join('\n'),
  };
}

export function createWorkerService({
  repository,
  paymentAdapter = new NoopPaymentAdapter(),
  notificationAdapter = new NoopNotificationAdapter(),
  treasuryMonitor = null,
  sourceMonitor = createSourceMonitor(),
  logger = console,
  workerId = `wishlist-worker-${randomUUID().slice(0, 8)}`,
  now = () => new Date(),
} = {}) {
  if (!repository) {
    throw new Error('createWorkerService requires a repository');
  }

  async function runOnce(limit = DEFAULT_JOB_LIMIT) {
    const timestamp = now();
    const jobs = await repository.claimDueJobs({ workerId, now: timestamp, limit });

    for (const job of jobs) {
      await processJob(job);
    }

    return jobs.length;
  }

  async function scanTreasuryBalances() {
    if (!treasuryMonitor?.detectBalance || !repository.listWalletContexts || !repository.updateWalletContext) {
      return 0;
    }

    const walletContexts = await repository.listWalletContexts();
    let detectedCount = 0;

    for (const walletContext of walletContexts) {
      const detection = await treasuryMonitor.detectBalance(walletContext);
      if (detection.status !== 'ok') continue;

      const previousBalance = Number(walletContext.lastKnownBalance || 0);
      const detectedBalance = Number(detection.detectedBalance || 0);
      const balanceDelta = Number((detectedBalance - previousBalance).toFixed(6));
      const currentAvailable = Number(walletContext.availableBalance || 0);

      // Check for drift: on-chain balance > DB available (e.g. after manual swap or stale state)
      const hasDrift = detectedBalance > currentAvailable + TREASURY_BALANCE_EPSILON;
      const hasIncrease = balanceDelta > TREASURY_BALANCE_EPSILON;

      if (!hasIncrease && !hasDrift) {
        continue;
      }

      detectedCount += 1;
      const timestamp = now().toISOString();
      // Always resync availableBalance to match the on-chain balance. Item-level reservedAmount
      // fields track per-item budget commitments independently.
      const nextWalletContext = await repository.updateWalletContext(walletContext.userId, {
        lastKnownBalance: detectedBalance,
        availableBalance: detectedBalance,
        lastSyncedAt: timestamp,
      });

      // Only create a funding event + enqueue sync if there was actually a new deposit.
      // Drift-only resyncs just update the wallet context silently.
      if (hasIncrease) {
        const fundingEvent = await repository.createFundingEvent({
          userId: walletContext.userId,
          itemId: null,
          type: 'crypto_detected',
          amount: balanceDelta,
          asset: walletContext.treasuryAsset,
          txHash: null,
          provider: detection.provider || DEFAULT_TREASURY_MONITOR_PROVIDER,
          externalRef: `${detection.provider || DEFAULT_TREASURY_MONITOR_PROVIDER}:${walletContext.fundingAddress}:${detectedBalance}`,
          metadata: {
            source: 'automatic_treasury_monitor',
            previousBalance,
            detectedBalance,
            chainId: walletContext.chainId,
            fundingAddress: walletContext.fundingAddress,
          },
          createdAt: timestamp,
        });

        await repository.appendAuditLog({
          userId: walletContext.userId,
          itemId: null,
          eventType: 'treasury_balance_detected',
          detail: `Detected ${balanceDelta.toFixed(2)} ${walletContext.treasuryAsset} onchain for ${walletContext.fundingAddress}.`,
          metadata: {
            previousBalance,
            detectedBalance,
            balanceDelta,
            provider: detection.provider || DEFAULT_TREASURY_MONITOR_PROVIDER,
            fundingEventId: fundingEvent.id,
            walletScope: summarizeWalletScope({ walletContext: nextWalletContext || walletContext }),
          },
          createdAt: timestamp,
        });

        const syncQueued = await repository.hasOpenJob?.({
          userId: walletContext.userId,
          jobType: 'sync_wallet',
        });

        if (!syncQueued) {
          await repository.enqueueJob({
            userId: walletContext.userId,
            itemId: null,
            jobType: 'sync_wallet',
            payload: {
              reason: 'automatic_treasury_monitor',
              fundingEventId: fundingEvent.id,
              detectedBalance,
              provider: detection.provider || DEFAULT_TREASURY_MONITOR_PROVIDER,
            },
            runAt: timestamp,
          });
        }
      }
    }

    return detectedCount;
  }

  async function processJob(job) {
    logger.info?.(`[worker:${workerId}] processing ${job.jobType} (${job.id})`);

    try {
      switch (job.jobType) {
        case 'evaluate_items':
          await handleEvaluateItems(job);
          break;
        case 'attempt_purchase':
          await handleAttemptPurchase(job);
          break;
        case 'sync_wallet':
          await handleSyncWallet(job);
          break;
        case 'refresh_source_monitoring':
          await handleRefreshSourceMonitoring(job);
          break;
        default:
          await repository.failJob(job.id, {
            error: `Unknown job type: ${job.jobType}`,
          });
      }
    } catch (error) {
      await repository.failJob(job.id, {
        error: error.message,
      });
    }
  }

  async function emitNotificationIntent({
    runtime,
    walletScope,
    job,
    kind,
    eventType,
    title,
    message,
    itemId = null,
    purchaseAttemptId = null,
    metadata = {},
    transportMetadata = {},
  }) {
    const notificationDeduplicationKey = getNotificationDeduplicationKey({
      kind,
      eventType,
      itemId,
      purchaseAttemptId,
      metadata,
    });
    const duplicateIntent = runtime.auditLogs.some((log) => {
      return log.metadata?.notificationDeduplicationKey === notificationDeduplicationKey
        && ['notification_intent_emitted', 'notification_intent_suppressed_duplicate'].some((suffix) => {
          return log.eventType === `${kind}_${suffix}`;
        });
    });

    if (duplicateIntent) {
      await repository.appendAuditLog({
        userId: job.userId,
        itemId,
        jobId: job.id,
        purchaseAttemptId,
        eventType: `${kind}_notification_intent_suppressed_duplicate`,
        detail: `${title} was already queued for this event context.`,
        metadata: {
          notificationDeduplicationKey,
          kind,
          eventType,
          itemId,
          purchaseAttemptId,
          reason: 'duplicate_notification_intent',
        },
      });

      return {
        intent: null,
        adapterResult: {
          status: 'suppressed_duplicate',
          reason: 'duplicate_notification_intent',
          notificationDeduplicationKey,
        },
      };
    }

    const notificationPolicy = resolveNotificationPolicy(runtime.profile);
    const channels = kind === 'funding'
      ? notificationPolicy.fundingChannels
      : kind === 'gift'
        ? notificationPolicy.giftChannels
        : notificationPolicy.purchaseChannels;
    const deliveryState = kind === 'purchase' && eventType === 'purchase_succeeded' && notificationPolicy.surpriseMode
      ? 'suppressed'
      : (!channels.length ? 'suppressed' : 'queued');
    const intent = buildNotificationIntent({
      userId: job.userId,
      kind,
      eventType,
      title,
      message,
      channels,
      deliveryState,
      itemId,
      jobId: job.id,
      purchaseAttemptId,
      walletScope: summarizeWalletScope(walletScope),
      metadata: {
        ...metadata,
        notificationRecipient: {
          xmtpInboxId: runtime.profile?.notificationPreferences?.xmtpInboxId ?? null,
          xmtpAddress: runtime.profile?.notificationPreferences?.xmtpAddress ?? null,
          phoneNumber: runtime.profile?.notificationPreferences?.phoneNumber ?? null,
        },
        notificationDeduplicationKey,
        notificationPolicy,
      },
    });
    const adapterIntent = Object.keys(transportMetadata).length > 0
      ? {
          ...intent,
          metadata: {
            ...intent.metadata,
            ...transportMetadata,
          },
        }
      : intent;
    const adapterResultRaw = await notificationAdapter.emitNotificationIntent(adapterIntent);
    const fallbackReadiness = notificationAdapter.getReadiness?.()
      ?? buildDefaultNotificationReadiness(intent.channels);
    const adapterReadiness = adapterResultRaw.readiness?.readiness
      ? adapterResultRaw.readiness
      : fallbackReadiness;
    const readyChannels = adapterResultRaw.readyChannels
      ?? adapterReadiness.readyChannels
      ?? intent.channels.filter((channel) => adapterReadiness.readiness?.[channel]?.ready);
    const adapterResult = intent.deliveryState === 'suppressed'
      ? {
          ...adapterResultRaw,
          status: 'suppressed',
          deliveryState: 'suppressed',
          readyChannels,
          selectedChannels: adapterResultRaw.selectedChannels ?? intent.channels,
          readiness: adapterReadiness,
        }
      : {
          ...adapterResultRaw,
          readyChannels,
          selectedChannels: adapterResultRaw.selectedChannels ?? intent.channels,
          readiness: adapterReadiness,
        };
    const channelSummary = describeNotificationChannels(intent.channels);

    await repository.appendAuditLog({
      userId: job.userId,
      itemId,
      jobId: job.id,
      purchaseAttemptId,
      eventType: `${kind}_notification_intent_emitted`,
      detail: `${title} via ${channelSummary} (${intent.deliveryState}; ${adapterResult.status})`,
      metadata: {
        intent,
        adapterResult,
        channelSummary,
        notificationDeduplicationKey,
        selectedChannels: intent.channels,
        readyChannels: adapterResult.readyChannels ?? [],
        channelReadiness: adapterResult.readiness?.readiness ?? buildDefaultNotificationReadiness(intent.channels).readiness,
        notificationPolicy,
      },
    });

    return { intent, adapterResult };
  }

  async function handleEvaluateItems(job) {
    const runtime = await repository.loadUserRuntime(job.userId);
    const walletScope = resolveWalletScope({
      profile: runtime.profile,
      walletContext: runtime.walletContext,
    });

    if (!runtime.profile || !runtime.walletContext) {
      await repository.failJob(job.id, {
        error: 'Missing profile or wallet context',
      });
      return;
    }

    const fundingSummary = summarizeFundingEvents(runtime.fundingEvents);
    const selection = selectCandidateItem(runtime);

    if (!selection.item) {
      await repository.appendAuditLog({
        userId: job.userId,
        itemId: null,
        jobId: job.id,
        eventType: 'worker_idle',
        detail: `No candidate selected: ${selection.reason}`,
        metadata: {
          selectionReason: selection.reason,
          fundingKind: fundingSummary.latestKind,
          fundingCounts: fundingSummary.counts,
          walletScope: summarizeWalletScope(walletScope),
        },
      });
      await repository.completeJob(job.id, { selectionReason: selection.reason });
      return;
    }

    const openAttemptForItem = await repository.hasOpenJob({
      userId: job.userId,
      jobType: 'attempt_purchase',
      itemId: selection.item.id,
    });

    if (openAttemptForItem) {
      await repository.appendAuditLog({
        userId: job.userId,
        itemId: selection.item.id,
        jobId: job.id,
        eventType: 'candidate_selection_suppressed_duplicate',
        detail: `Skipped ${selection.item.normalizedTitle} because a purchase attempt is already open.`,
        metadata: {
          selectionReason: selection.reason,
          fundingKind: fundingSummary.latestKind,
          fundingCounts: fundingSummary.counts,
          walletScope: summarizeWalletScope(walletScope),
          duplicateJobType: 'attempt_purchase',
        },
      });
      await repository.completeJob(job.id, {
        selectedItemId: selection.item.id,
        suppressedDuplicateAttempt: true,
        selectionReason: selection.reason,
      });
      return;
    }

    const attempt = await repository.createPurchaseAttempt({
      userId: job.userId,
      itemId: selection.item.id,
      jobId: job.id,
      attemptNumber: 1,
      state: 'queued',
      paymentRail: selection.item.paymentRail,
      merchant: selection.item.merchant,
      quotedPrice: selection.item.currentPrice ?? selection.item.targetPrice ?? 0,
    });

    await repository.enqueueJob({
      userId: job.userId,
      itemId: selection.item.id,
      jobType: 'attempt_purchase',
      payload: { purchaseAttemptId: attempt.id },
      runAt: now().toISOString(),
    });

    await repository.appendAuditLog({
      userId: job.userId,
      itemId: selection.item.id,
      jobId: job.id,
      purchaseAttemptId: attempt.id,
      eventType: 'candidate_selected',
      detail: `Selected ${selection.item.normalizedTitle} via ${selection.reason}`,
      metadata: {
        selectionReason: selection.reason,
        fundingKind: fundingSummary.latestKind,
        fundingCounts: fundingSummary.counts,
        walletScope: summarizeWalletScope(walletScope),
      },
    });

    await repository.completeJob(job.id, {
      selectedItemId: selection.item.id,
      purchaseAttemptId: attempt.id,
    });
  }

  async function handleAttemptPurchase(job) {
    const runtime = await repository.loadUserRuntime(job.userId);
    const item = await repository.getWishlistItem({ userId: job.userId, itemId: job.itemId });
    const purchaseAttemptId = job.payload?.purchaseAttemptId;
    const walletScope = resolveWalletScope({
      profile: runtime.profile,
      walletContext: runtime.walletContext,
    });

    if (!runtime.profile || !runtime.walletContext || !item) {
      await repository.failJob(job.id, {
        error: 'Missing runtime context for purchase attempt',
      });
      return;
    }

    if (!purchaseAttemptId) {
      await repository.failJob(job.id, {
        error: 'Missing purchase attempt id',
      });
      return;
    }

    if (isItemAwaitingFinalApproval(item)) {
      await repository.updatePurchaseAttempt(purchaseAttemptId, {
        state: 'blocked_final_approval',
        errorCode: 'final_approval_pending',
        errorDetail: 'Item requires final approval before purchase can proceed.',
        completedAt: now().toISOString(),
      });
      await repository.appendAuditLog({
        userId: job.userId,
        itemId: item.id,
        jobId: job.id,
        purchaseAttemptId,
        eventType: 'purchase_blocked_final_approval',
        detail: `Worker blocked ${item.normalizedTitle} until final approval is granted.`,
        metadata: {
          walletScope: summarizeWalletScope(walletScope),
        },
      });
      await repository.completeJob(job.id, {
        purchaseAttemptId,
        blockedState: 'blocked_final_approval',
      });
      return;
    }

    const spendReadiness = paymentAdapter.getSpendReadiness?.() ?? null;

    const evaluation = evaluateWorkerPolicy({
      item,
      profile: runtime.profile,
      walletContext: runtime.walletContext,
    });

    await repository.updatePurchaseAttempt(purchaseAttemptId, {
      state: 'evaluating',
      policyResult: {
        ...evaluation,
        walletScope: summarizeWalletScope(walletScope),
      },
    });

    if (!evaluation.approved) {
      const denialReason = Array.isArray(evaluation.reasons) ? evaluation.reasons[0] || 'policy_denied' : 'policy_denied';
      const denialDetail = Array.isArray(evaluation.reasons) && evaluation.reasons.length > 0
        ? `Worker denied ${item.normalizedTitle}: ${evaluation.reasons.join(', ')}`
        : `Worker denied ${item.normalizedTitle}.`;
      await repository.updatePurchaseAttempt(purchaseAttemptId, {
        state: 'policy_denied',
        errorCode: denialReason,
        errorDetail: denialDetail,
        completedAt: now().toISOString(),
      });
      await repository.appendAuditLog({
        userId: job.userId,
        itemId: item.id,
        jobId: job.id,
        purchaseAttemptId,
        eventType: 'policy_denied',
        detail: denialDetail,
        metadata: {
          evaluation,
          walletScope: summarizeWalletScope(walletScope),
        },
      });
      await emitNotificationIntent({
        runtime,
        walletScope,
        job,
        kind: 'purchase',
        eventType: 'purchase_policy_denied',
        itemId: item.id,
        purchaseAttemptId,
        title: 'Purchase paused by policy',
        message: `${item.normalizedTitle} was denied by the worker policy.`,
        metadata: {
          evaluation,
        },
      });
      await repository.completeJob(job.id, {
        purchaseAttemptId,
        denied: true,
      });
      return;
    }

    const result = await paymentAdapter.executePurchase({
      userId: job.userId,
      profile: runtime.profile,
      walletContext: runtime.walletContext,
      walletScope,
      item,
      purchaseAttemptId,
    });

    if (result.status === 'succeeded') {
      await repository.updatePurchaseAttempt(purchaseAttemptId, {
        state: 'succeeded',
        finalPrice: result.finalPrice ?? evaluation.currentPrice,
        externalRef: result.externalRef ?? null,
        completedAt: now().toISOString(),
      });
      await repository.markItemStatus(item.id, 'purchased', {
        purchasedAt: now().toISOString(),
      });
      await repository.appendAuditLog({
        userId: job.userId,
        itemId: item.id,
        jobId: job.id,
        purchaseAttemptId,
        eventType: 'purchase_succeeded',
        detail: `Purchased ${item.normalizedTitle} for $${Number(result.finalPrice ?? evaluation.currentPrice).toFixed(2)}`,
        metadata: {
          result,
          walletScope: summarizeWalletScope(walletScope),
        },
      });
      await emitNotificationIntent({
        runtime,
        walletScope,
        job,
        kind: 'purchase',
        eventType: 'purchase_succeeded',
        itemId: item.id,
        purchaseAttemptId,
        title: 'Wishlist purchase completed',
        message: `${item.normalizedTitle} was purchased for $${Number(result.finalPrice ?? evaluation.currentPrice).toFixed(2)}.`,
        metadata: { result },
      });

      const nextRuntime = await repository.loadUserRuntime(job.userId);
      const nextSelection = selectCandidateItem(nextRuntime);
      const nextPriorityQueue = nextSelection.item
        && nextSelection.reason === 'priority_queue_selected'
        && nextSelection.item.id !== item.id;
      const nextEvaluateAlreadyQueued = await repository.hasOpenJob({
        userId: job.userId,
        jobType: 'evaluate_items',
      });

      if (nextPriorityQueue && !nextEvaluateAlreadyQueued) {
        await repository.enqueueJob({
          userId: job.userId,
          itemId: nextSelection.item.id,
          jobType: 'evaluate_items',
          payload: {
            reason: 'continue_priority_queue',
            previousPurchaseAttemptId: purchaseAttemptId,
            fundingEventKind: normalizeFundingKind(result.fundingEventType),
          },
          runAt: now().toISOString(),
        });
        await repository.appendAuditLog({
          userId: job.userId,
          itemId: nextSelection.item.id,
          jobId: job.id,
          eventType: 'priority_queue_continued',
          detail: `Queued ${nextSelection.item.normalizedTitle} after ${item.normalizedTitle} was purchased`,
          metadata: {
            nextItemId: nextSelection.item.id,
            fundingEventKind: normalizeFundingKind(result.fundingEventType),
          },
        });
      }

      await repository.completeJob(job.id, { purchaseAttemptId, result });
      return;
    }

    if (
      result.status === 'gift_card_procured'
      || result.status === 'prepaid_card_procured'
      || result.status === 'venmo_payment_queued'
      || result.status === 'paypal_payment_queued'
    ) {
      const procuredState = result.status === 'gift_card_procured'
        ? 'gift_card_procured'
        : result.status === 'prepaid_card_procured'
          ? 'prepaid_card_procured'
          : result.status === 'venmo_payment_queued'
            ? 'venmo_payment_queued'
            : 'paypal_payment_queued';
      const procuredEventType = result.status === 'gift_card_procured'
        ? 'gift_card_fallback_procured'
        : result.status === 'prepaid_card_procured'
          ? 'prepaid_card_fallback_procured'
          : result.status === 'venmo_payment_queued'
            ? 'venmo_payout_queued'
            : 'paypal_payout_queued';
      const procuredMessage = result.message
        ?? (result.status === 'gift_card_procured'
          ? `Procured a gift-card fallback for ${item.normalizedTitle}.`
          : result.status === 'prepaid_card_procured'
            ? `Procured a prepaid-card fallback for ${item.normalizedTitle}.`
            : result.status === 'venmo_payment_queued'
              ? `Queued a Venmo payout fallback for ${item.normalizedTitle}.`
              : `Queued a PayPal payout fallback for ${item.normalizedTitle}.`);
      const safeResult = stripSecureDelivery(result);
      const secureDeliveryMetadata = buildSecureDeliveryMetadata(result, item);

      await repository.updatePurchaseAttempt(purchaseAttemptId, {
        state: procuredState,
        finalPrice: result.finalPrice ?? evaluation.currentPrice,
        errorCode: result.code ?? null,
        errorDetail: procuredMessage,
        completedAt: now().toISOString(),
      });
      await repository.appendAuditLog({
        userId: job.userId,
        itemId: item.id,
        jobId: job.id,
        purchaseAttemptId,
        eventType: procuredEventType,
        detail: procuredMessage,
        metadata: {
          result: safeResult,
          walletScope: summarizeWalletScope(walletScope),
        },
      });
      await emitNotificationIntent({
        runtime,
        walletScope,
        job,
        kind: 'purchase',
        eventType: procuredEventType,
        itemId: item.id,
        purchaseAttemptId,
        title: result.status === 'gift_card_procured'
          ? 'Gift card ready'
          : result.status === 'prepaid_card_procured'
            ? 'Prepaid card ready'
            : result.status === 'venmo_payment_queued'
              ? 'Venmo payout queued'
              : 'PayPal payout queued',
        message: procuredMessage,
        metadata: { result: safeResult },
        transportMetadata: secureDeliveryMetadata
          ? { secureDelivery: secureDeliveryMetadata }
          : {},
      });
      await repository.completeJob(job.id, {
        purchaseAttemptId,
        procuredState,
        result: safeResult,
      });
      return;
    }

    if (isAwaitingOnchainFundsResult(result)) {
      await repository.updatePurchaseAttempt(purchaseAttemptId, {
        state: 'awaiting_onchain_funds',
        errorCode: result.code ?? 'awaiting_onchain_funds',
        errorDetail: result.message ?? 'The treasury wallet still needs confirmed onchain funds before this payment rail can proceed.',
        completedAt: now().toISOString(),
      });
      await repository.appendAuditLog({
        userId: job.userId,
        itemId: item.id,
        jobId: job.id,
        purchaseAttemptId,
        eventType: 'purchase_waiting_for_onchain_funds',
        detail: result.message ?? 'The treasury wallet still needs confirmed onchain funds before this payment rail can proceed.',
        metadata: {
          result,
          spendReadiness,
          walletScope: summarizeWalletScope(walletScope),
        },
      });
      await repository.completeJob(job.id, {
        purchaseAttemptId,
        waitingForOnchainFunds: true,
        result,
      });
      return;
    }

    if (
      result.status === 'non_live'
      || result.status === 'live_unconfigured'
      || result.status === 'live_ready'
      || result.status === 'unsupported_network'
      || result.status === 'manual_required'
      || result.status === 'fallback_required'
      || result.status === 'browser_checkout_ready'
      || result.status === 'browser_checkout_unconfigured'
      || result.status === 'gift_card_fallback_ready'
      || result.status === 'gift_card_fallback_unconfigured'
      || result.status === 'prepaid_card_fallback_ready'
      || result.status === 'prepaid_card_fallback_unconfigured'
    ) {
      const blockedState = result.status === 'non_live'
        ? 'blocked_non_live'
        : result.status === 'manual_required'
          ? 'blocked_manual_checkout_required'
        : result.status === 'fallback_required'
          ? 'awaiting_fallback_adapter'
        : result.status === 'browser_checkout_ready'
          ? 'awaiting_browser_checkout_adapter'
        : result.status === 'browser_checkout_unconfigured'
          ? 'blocked_browser_checkout_unconfigured'
          : result.status === 'gift_card_fallback_ready'
            ? 'awaiting_gift_card_fallback_adapter'
          : result.status === 'gift_card_fallback_unconfigured'
            ? 'blocked_gift_card_fallback_unconfigured'
          : result.status === 'prepaid_card_fallback_ready'
            ? 'awaiting_prepaid_card_fallback_adapter'
          : result.status === 'prepaid_card_fallback_unconfigured'
            ? 'blocked_prepaid_card_fallback_unconfigured'
        : result.status === 'unsupported_network'
          ? 'blocked_unsupported_network'
        : result.status === 'live_ready'
          ? 'awaiting_live_adapter'
          : 'blocked_live_unconfigured';
      const blockedCode = result.code ?? 'purchase_blocked';
      await repository.updatePurchaseAttempt(purchaseAttemptId, {
        state: blockedState,
        errorCode: blockedCode,
        errorDetail: result.message ?? 'Purchase adapter is not ready to execute.',
        completedAt: now().toISOString(),
      });
      await repository.appendAuditLog({
        userId: job.userId,
        itemId: item.id,
        jobId: job.id,
        purchaseAttemptId,
        eventType: blockedState === 'blocked_non_live'
          ? 'purchase_blocked_non_live'
          : blockedState === 'blocked_manual_checkout_required'
            ? 'purchase_blocked_manual_checkout_required'
          : blockedState === 'awaiting_fallback_adapter'
            ? 'purchase_awaiting_fallback_adapter'
          : blockedState === 'awaiting_browser_checkout_adapter'
            ? 'purchase_awaiting_browser_checkout_adapter'
          : blockedState === 'blocked_browser_checkout_unconfigured'
            ? 'purchase_blocked_browser_checkout_unconfigured'
          : blockedState === 'awaiting_gift_card_fallback_adapter'
            ? 'purchase_awaiting_gift_card_fallback_adapter'
          : blockedState === 'blocked_gift_card_fallback_unconfigured'
            ? 'purchase_blocked_gift_card_fallback_unconfigured'
          : blockedState === 'awaiting_prepaid_card_fallback_adapter'
            ? 'purchase_awaiting_prepaid_card_fallback_adapter'
          : blockedState === 'blocked_prepaid_card_fallback_unconfigured'
            ? 'purchase_blocked_prepaid_card_fallback_unconfigured'
          : blockedState === 'blocked_unsupported_network'
            ? 'purchase_blocked_unsupported_network'
          : blockedState === 'awaiting_live_adapter'
            ? 'purchase_live_ready_stubbed'
            : 'purchase_blocked_live_unconfigured',
        detail: result.message ?? 'Purchase adapter is not ready to execute.',
        metadata: {
          result,
          spendReadiness,
          walletScope: summarizeWalletScope(walletScope),
        },
      });
      await repository.completeJob(job.id, {
        purchaseAttemptId,
        blockedState,
        result,
      });
      return;
    }

    const retryAt = new Date(now().getTime() + DEFAULT_RETRY_DELAY_MS).toISOString();
    await repository.updatePurchaseAttempt(purchaseAttemptId, {
      state: result.status === 'retryable' ? 'retryable' : 'failed',
      errorCode: result.code ?? 'purchase_failed',
      errorDetail: result.message ?? 'Purchase adapter did not complete the request.',
      completedAt: now().toISOString(),
    });
    await repository.appendAuditLog({
      userId: job.userId,
      itemId: item.id,
      jobId: job.id,
      purchaseAttemptId,
      eventType: result.status === 'retryable' ? 'purchase_retry_scheduled' : 'purchase_failed',
      detail: result.message ?? 'Purchase adapter did not complete the request.',
      metadata: { result },
    });

    if (result.status === 'retryable') {
      await repository.enqueueJob({
        userId: job.userId,
        itemId: item.id,
        jobType: 'attempt_purchase',
        payload: { purchaseAttemptId },
        runAt: retryAt,
      });
      await repository.completeJob(job.id, {
        purchaseAttemptId,
        retryAt,
      });
      return;
    }

    await repository.failJob(job.id, {
      purchaseAttemptId,
      result,
    });
  }

  async function handleSyncWallet(job) {
    const runtime = await repository.loadUserRuntime(job.userId);
    const walletScope = resolveWalletScope({
      profile: runtime.profile,
      walletContext: runtime.walletContext,
    });
    const fundingSummary = summarizeFundingEvents(runtime.fundingEvents);
    const latestFunding = fundingSummary.latest;
    const latestFundingKind = fundingSummary.latestKind;
    const triggeringFundingId = job.payload?.fundingEventId
      || job.payload?.fundingIntentId
      || job.payload?.externalRef
      || null;
    const fundingEventId = latestFunding?.id ?? triggeringFundingId ?? null;
    const fundingAlreadyProcessed = hasProcessedFundingEvent(runtime, fundingEventId);
    const shouldTriggerEvaluation = Boolean(fundingEventId) && !fundingAlreadyProcessed;
    const evaluationQueued = shouldTriggerEvaluation
      ? await repository.hasOpenJob({ userId: job.userId, jobType: 'evaluate_items' })
      : false;
    const syncEventType = shouldTriggerEvaluation
      ? 'wallet_sync_reconciled'
      : fundingAlreadyProcessed
        ? 'wallet_sync_duplicate'
        : 'wallet_sync_pending';

    await repository.appendAuditLog({
      userId: job.userId,
      itemId: null,
      jobId: job.id,
      eventType: syncEventType,
      detail: shouldTriggerEvaluation
        ? `Reconciled ${latestFundingKind || 'funding'} and refreshed queue eligibility.`
        : fundingAlreadyProcessed
          ? `Skipped duplicate reconciliation for ${latestFunding?.asset || 'treasury'} funding event ${fundingEventId}.`
          : 'Wallet sync hook claimed. Waiting for a new treasury funding event.',
      metadata: {
        fundingKind: latestFundingKind,
        fundingCounts: fundingSummary.counts,
        triggeringFundingId,
        fundingEventId,
        fundingAlreadyProcessed,
        walletScope: summarizeWalletScope(walletScope),
      },
    });

    if (shouldTriggerEvaluation && latestFunding) {
      await emitNotificationIntent({
        runtime,
        walletScope,
        job,
        kind: 'funding',
        eventType: 'treasury_funding_reconciled',
        title: 'Treasury updated',
        message: `A ${latestFundingKind || 'funding'} event added ${latestFunding.amount} ${latestFunding.asset} to the treasury.`,
        metadata: {
          fundingEventId: latestFunding.id,
          fundingEvent: latestFunding,
          fundingSummary,
        },
      });
    } else if (fundingAlreadyProcessed && latestFunding) {
      await repository.appendAuditLog({
        userId: job.userId,
        itemId: null,
        jobId: job.id,
        eventType: 'funding_notification_intent_suppressed_duplicate',
        detail: `Funding notification for ${latestFunding.asset} event ${fundingEventId} was already emitted.`,
        metadata: {
          fundingEventId,
          fundingKind: latestFundingKind,
          walletScope: summarizeWalletScope(walletScope),
        },
      });
    }

    if (shouldTriggerEvaluation && !evaluationQueued) {
      const nextSelection = selectCandidateItem(runtime);
      const openAttemptForItem = nextSelection.item
        ? await repository.hasOpenJob({
            userId: job.userId,
            jobType: 'attempt_purchase',
            itemId: nextSelection.item.id,
          })
        : false;

      if (nextSelection.item && !openAttemptForItem) {
        await repository.enqueueJob({
          userId: job.userId,
          itemId: nextSelection.item.id,
          jobType: 'evaluate_items',
          payload: {
            reason: 'wallet_sync_reconciled',
            fundingEventKind: latestFundingKind,
            fundingEventId: latestFunding.id,
          },
          runAt: now().toISOString(),
        });
      } else if (nextSelection.item) {
        await repository.appendAuditLog({
          userId: job.userId,
          itemId: nextSelection.item.id,
          jobId: job.id,
          eventType: 'wallet_sync_duplicate_attempt_suppressed',
          detail: `Skipped queueing ${nextSelection.item.normalizedTitle} because a purchase attempt is already open.`,
          metadata: {
            fundingEventId: latestFunding.id,
            fundingEventKind: latestFundingKind,
            walletScope: summarizeWalletScope(walletScope),
            duplicateJobType: 'attempt_purchase',
          },
        });
      }
    }

    await repository.completeJob(job.id, { synced: false });
  }

  async function handleRefreshSourceMonitoring(job) {
    const runtime = await repository.loadUserRuntime(job.userId);
    const item = await repository.getWishlistItem({ userId: job.userId, itemId: job.itemId });

    if (!runtime.profile || !item) {
      await repository.failJob(job.id, {
        error: 'Missing item or profile for source monitoring refresh',
      });
      return;
    }

    if (item.sourceType !== 'link' || !item.monitoringEnabled) {
      await repository.completeJob(job.id, {
        skipped: true,
        reason: 'monitoring_not_enabled',
      });
      return;
    }

    const result = await sourceMonitor.refresh(item);

    if (result.status === 'retryable') {
      const retryAt = new Date(now().getTime() + DEFAULT_RETRY_DELAY_MS).toISOString();
      await repository.appendAuditLog({
        userId: job.userId,
        itemId: item.id,
        jobId: job.id,
        eventType: 'source_monitoring_retry_scheduled',
        detail: result.error || 'Source monitoring refresh failed and will retry.',
        metadata: {
          sourceUrl: item.sourceUrl,
        },
      });
      await repository.failJob(job.id, { error: result.error || 'monitoring_refresh_failed' }, retryAt);
      return;
    }

    const updatedItem = await repository.updateWishlistItem({
      userId: job.userId,
      itemId: item.id,
      patch: result.patch,
    });
    const changedPrice = updatedItem && item.currentPrice !== updatedItem.currentPrice;
    const changedAvailability = updatedItem && item.availabilityStatus !== updatedItem.availabilityStatus;

    await repository.appendAuditLog({
      userId: job.userId,
      itemId: item.id,
      jobId: job.id,
      eventType: 'source_monitoring_refreshed',
      detail: `Refreshed source monitoring for ${item.normalizedTitle}.`,
      metadata: {
        sourceUrl: item.sourceUrl,
        observed: result.observed || null,
        changedPrice,
        changedAvailability,
      },
    });

    if ((changedPrice || changedAvailability) && !await repository.hasOpenJob({
      userId: job.userId,
      jobType: 'evaluate_items',
      itemId: item.id,
    }) && !await repository.hasOpenJob({
      userId: job.userId,
      jobType: 'attempt_purchase',
      itemId: item.id,
    })) {
      await repository.enqueueJob({
        userId: job.userId,
        itemId: item.id,
        jobType: 'evaluate_items',
        payload: {
          reason: 'source_monitoring_refreshed',
          changedPrice,
          changedAvailability,
        },
        runAt: now().toISOString(),
      });
    }

    await repository.completeJob(job.id, {
      refreshed: true,
      itemId: item.id,
      changedPrice,
      changedAvailability,
    });
  }

  return {
    workerId,
    runOnce,
    scanTreasuryBalances,
    processJob,
  };
}
