import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';

import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { getAddress, isAddress, recoverMessageAddress } from 'viem';

import { parseAlliumWebhookPayload, verifyAlliumWebhook } from './lib/allium.js';
import { createAnthropicPreviewEnricher } from './lib/anthropic.js';
import { scrapeProductPage as defaultScrapeProductPage } from './lib/firecrawl.js';
import { buildNotificationStatus, normalizeNotificationPreferences, validateNotificationPreferences } from './lib/notifications.js';
import { createOwsService } from './lib/ows.js';
import { createStorageFromEnv } from './lib/storage/index.js';
import { createWalletProvider, deriveWalletChainId, hasOkxAuthCredentials, isSupportedSpendChain, normalizeWalletMode, resolveWalletProviderId } from './lib/wallet-provider.js';
import {
  AVAILABILITY_STATUS,
  CLARIFICATION_STATUS,
  EXECUTION_MODES,
  FINAL_APPROVAL_STATUSES,
  ITEM_STATUSES,
  PURCHASE_MODES,
  SOURCE_TYPES,
  VISIBILITY,
  buildWishlistItem,
  buildWishlistPreviewResponse,
  createScreenshotDraft,
  hydrateWishlistPreview,
  normalizeWishlistItem,
  rankWishlistItems,
  serializePublicProfile,
  serializePublicWishlistItem,
  serializeWishlistItem,
} from './lib/wishlist.js';

const NOTIFICATION_CHANNEL_KEYS = ['inApp', 'xmtp', 'sms', 'push'];
const PREVIEW_PROFILE_FALLBACK = Object.freeze({
  jeansSize: '34',
  shirtSize: 'L',
  shoeSize: '11',
});

function parseBool(value, fallback = false) {
  if (value === null || value === undefined) return fallback;
  const normalized = String(value).trim().toLowerCase();
  if (['1', 'true', 'yes', 'on'].includes(normalized)) return true;
  if (['0', 'false', 'no', 'off'].includes(normalized)) return false;
  return fallback;
}

function getUserId(c, fallbackUserId) {
  return c.get('sessionUserId') || c.req.header('x-user-id') || c.req.header('x-demo-user-id') || fallbackUserId;
}

function sanitizeUserId(value) {
  return String(value || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
}

function buildBootstrapUserId(body = {}) {
  const explicit = sanitizeUserId(body.userId);
  if (explicit) return explicit;

  const emailSeed = sanitizeUserId(String(body.email || '').split('@')[0]);
  if (emailSeed) {
    return `${emailSeed}-${randomUUID().slice(0, 8)}`;
  }

  return `user-${randomUUID().slice(0, 8)}`;
}

function readBearerToken(c) {
  const authorization = c.req.header('authorization') || '';
  const match = authorization.match(/^Bearer\s+(.+)$/i);
  return match?.[1] || c.req.header('x-session-token') || null;
}

function createSessionManager(env = {}) {
  const explicitSecret = String(env.SESSION_SECRET || '').trim();
  const secret = explicitSecret || `wishlist-agent-ephemeral-${randomUUID()}`;
  const ttlMsCandidate = Number(env.SESSION_TTL_MS || 1000 * 60 * 60 * 24 * 30);
  const ttlMs = Number.isFinite(ttlMsCandidate) && ttlMsCandidate > 0
    ? ttlMsCandidate
    : 1000 * 60 * 60 * 24 * 30;
  const enforceTokens = parseBool(
    env.SESSION_ENFORCE_TOKENS,
    String(env.NODE_ENV || '').trim().toLowerCase() === 'production' || Boolean(String(env.RAILWAY_ENVIRONMENT || '').trim()),
  );

  function sign(payload) {
    return createHmac('sha256', secret).update(payload).digest('base64url');
  }

  function issue(userId) {
    const issuedAt = new Date().toISOString();
    const expiresAt = new Date(Date.now() + ttlMs).toISOString();
    const payload = JSON.stringify({ userId, issuedAt, expiresAt });
    const encodedPayload = Buffer.from(payload).toString('base64url');
    const signature = sign(encodedPayload);

    return {
      token: `${encodedPayload}.${signature}`,
      issuedAt,
      expiresAt,
      userId,
    };
  }

  function verify(token) {
    if (!token) return null;

    const [encodedPayload, signature] = String(token).split('.');
    if (!encodedPayload || !signature) return null;

    const expectedSignature = sign(encodedPayload);

    try {
      if (!timingSafeEqual(Buffer.from(signature), Buffer.from(expectedSignature))) {
        return null;
      }
    } catch {
      return null;
    }

    try {
      const payload = JSON.parse(Buffer.from(encodedPayload, 'base64url').toString('utf8'));
      if (!payload?.userId || !payload?.expiresAt) return null;
      if (new Date(payload.expiresAt).getTime() <= Date.now()) return null;
      return payload;
    } catch {
      return null;
    }
  }

  return {
    enforceTokens,
    issue,
    verify,
    readFromRequest(c) {
      return verify(readBearerToken(c));
    },
  };
}

function createWalletChallengeManager(env = {}) {
  const explicitSecret = String(env.WALLET_AUTH_SECRET || env.SESSION_SECRET || '').trim();
  const secret = explicitSecret || `wishlist-agent-wallet-auth-${randomUUID()}`;
  const ttlMsCandidate = Number(env.WALLET_AUTH_TTL_MS || 1000 * 60 * 10);
  const ttlMs = Number.isFinite(ttlMsCandidate) && ttlMsCandidate > 0
    ? ttlMsCandidate
    : 1000 * 60 * 10;

  function sign(payload) {
    return createHmac('sha256', secret).update(payload).digest('base64url');
  }

  function issue({ address, requestedByUserId = null }) {
    const issuedAt = new Date().toISOString();
    const expiresAt = new Date(Date.now() + ttlMs).toISOString();
    const nonce = randomUUID();
    const payload = JSON.stringify({
      type: 'wallet_auth_challenge',
      address,
      nonce,
      issuedAt,
      expiresAt,
      requestedByUserId,
    });
    const encodedPayload = Buffer.from(payload).toString('base64url');
    const signature = sign(encodedPayload);

    return {
      token: `${encodedPayload}.${signature}`,
      nonce,
      issuedAt,
      expiresAt,
      address,
      requestedByUserId,
    };
  }

  function verify(token) {
    if (!token) return null;

    const [encodedPayload, signature] = String(token).split('.');
    if (!encodedPayload || !signature) return null;

    const expectedSignature = sign(encodedPayload);

    try {
      if (!timingSafeEqual(Buffer.from(signature), Buffer.from(expectedSignature))) {
        return null;
      }
    } catch {
      return null;
    }

    try {
      const payload = JSON.parse(Buffer.from(encodedPayload, 'base64url').toString('utf8'));
      if (payload?.type !== 'wallet_auth_challenge' || !payload?.address || !payload?.expiresAt || !payload?.nonce) {
        return null;
      }
      if (new Date(payload.expiresAt).getTime() <= Date.now()) return null;
      return payload;
    } catch {
      return null;
    }
  }

  return { issue, verify };
}

function normalizeWalletAddress(value) {
  const candidate = String(value || '').trim();
  if (!candidate || !isAddress(candidate)) return null;
  return getAddress(candidate);
}

function buildWalletAuthMessage({ address, nonce, issuedAt, expiresAt }) {
  return [
    'Sign in to WANT! with your wallet.',
    '',
    `Address: ${address}`,
    `Nonce: ${nonce}`,
    `Issued At: ${issuedAt}`,
    `Expires At: ${expiresAt}`,
    '',
    'This request will not send a blockchain transaction.',
  ].join('\n');
}

function buildWalletUserId(walletAddress) {
  return `wallet-${String(walletAddress || '').trim().toLowerCase().replace(/^0x/, '')}`;
}

function serializeAuthIdentity(profile = {}) {
  const walletAddress = profile.authWalletAddress || null;
  return {
    method: walletAddress ? 'wallet' : 'anonymous',
    walletAddress,
    walletLinked: Boolean(walletAddress),
  };
}

function toNumber(value) {
  if (value === null || value === undefined || value === '') return null;
  const next = Number(value);
  return Number.isFinite(next) ? next : null;
}

function safeParseJson(value) {
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

function buildAuditLog({ userId, itemId = null, eventType, detail, metadataJson = {}, jobId = null, purchaseAttemptId = null }) {
  return {
    id: randomUUID(),
    userId,
    itemId,
    eventType,
    detail,
    metadataJson,
    jobId,
    purchaseAttemptId,
    createdAt: new Date().toISOString(),
  };
}

function buildAgentJob({ userId, itemId = null, jobType, payloadJson = {}, state = 'pending' }) {
  const now = new Date().toISOString();
  return {
    id: randomUUID(),
    userId,
    itemId,
    jobType,
    state,
    runAt: now,
    attempts: 0,
    lockedBy: null,
    lockedAt: null,
    payloadJson,
    resultJson: {},
    createdAt: now,
    updatedAt: now,
  };
}

function buildPurchaseAttempt({
  userId,
  itemId,
  jobId = null,
  attemptNumber = 1,
  state = 'queued',
  quotedPrice = null,
  finalPrice = null,
  paymentRail = null,
  merchant = null,
  policyResultJson = {},
  errorCode = null,
  errorDetail = null,
  completedAt = null,
}) {
  return {
    id: randomUUID(),
    userId,
    itemId,
    jobId,
    attemptNumber,
    state,
    quotedPrice,
    finalPrice,
    paymentRail,
    merchant,
    policyResultJson,
    errorCode,
    errorDetail,
    createdAt: new Date().toISOString(),
    completedAt,
  };
}

function buildMonitoringPatch(body = {}) {
  const nextAvailability = Object.values(AVAILABILITY_STATUS).includes(body.availabilityStatus)
    ? body.availabilityStatus
    : AVAILABILITY_STATUS.UNKNOWN;
  const nextCurrentPrice = toNumber(body.currentPrice);

  return {
    availabilityStatus: nextAvailability,
    lastCheckedAvailability: nextAvailability,
    lastCheckedPrice: toNumber(body.lastCheckedPrice ?? body.currentPrice),
    lastCheckedAt: body.lastCheckedAt || new Date().toISOString(),
    ...(nextCurrentPrice !== null ? { currentPrice: nextCurrentPrice } : {}),
  };
}

function buildFundingIntent({
  userId,
  shareSlug,
  itemId = null,
  targetType,
  amount,
  asset,
  provider = 'crypto',
  giverName = null,
  giverMessage = null,
  anonymous = false,
  surpriseMode = false,
  revealBehavior = 'after_purchase',
  metadataJson = {},
}) {
  const now = new Date().toISOString();
  return {
    id: randomUUID(),
    userId,
    itemId,
    shareSlug,
    targetType,
    amount,
    asset,
    status: 'deposit_instructions_created',
    provider,
    externalRef: null,
    giverName,
    giverMessage,
    anonymous,
    surpriseMode,
    revealBehavior,
    metadataJson,
    createdAt: now,
    updatedAt: now,
  };
}

function resolveFundingProvider(body = {}) {
  return body.provider === 'crypto' ? 'crypto' : 'crypto';
}

function buildDepositInstructions({ walletContext, shareSlug = null, item = null, amount = null, source = 'owner' }) {
  const destinationWallet = walletContext.fundingAddress;
  const ready = Boolean(destinationWallet && !destinationWallet.includes('demo'));

  return {
    provider: 'crypto',
    source,
    ready,
    asset: walletContext.treasuryAsset,
    chainId: walletContext.chainId,
    destinationWallet: ready ? destinationWallet : null,
    shareSlug,
    itemId: item?.id || null,
    itemTitle: item?.normalizedTitle || null,
    amount,
    memo: shareSlug || item?.id || null,
    note: ready
      ? 'Send crypto directly to the treasury wallet.'
      : 'Treasury wallet address is not configured yet. Direct crypto funding needs a real wallet address.',
  };
}

function resolveFundingEventType({ fundingIntent, itemId }) {
  const intentSource = fundingIntent?.metadataJson?.intentSource || null;

  if (fundingIntent?.targetType === 'item' || itemId) {
    return intentSource === 'public_gift' ? 'item_gift' : 'manual_credit';
  }

  if (intentSource === 'public_gift') {
    return 'treasury_gift';
  }

  return 'crypto_deposit';
}

async function ensureProvisionedWalletContext({ storage, owsService, env = process.env, userId, force = false }) {
  const [profile, walletContext] = await Promise.all([
    storage.getProfile(userId),
    storage.getWalletContext(userId),
  ]);

  const expectedTreasuryAsset = profile.treasuryAsset || walletContext.treasuryAsset || 'USDC';
  const walletProvider = createWalletProvider({
    env,
    owsService,
    profile,
    walletContext,
  });
  const expectedChainId = walletProvider.deriveChainId(expectedTreasuryAsset);
  const hasRealSpendContext = walletProvider.hasSpendContext(walletContext);
  const chainMatches = !walletContext.chainId || walletContext.chainId === expectedChainId;
  const assetMatches = !walletContext.treasuryAsset || walletContext.treasuryAsset === expectedTreasuryAsset;

  if (!force && hasRealSpendContext && chainMatches && assetMatches) {
    return {
      profile,
      walletContext,
      provisioned: false,
      alreadyProvisioned: true,
      provisioningAvailable: walletProvider.canProvision(profile, walletContext),
      walletProvider: walletProvider.id,
    };
  }

  if (!walletProvider.canProvision(profile, walletContext)) {
    return {
      profile,
      walletContext,
      provisioned: false,
      alreadyProvisioned: false,
      provisioningAvailable: false,
      walletProvider: walletProvider.id,
    };
  }

  const provisioned = await walletProvider.provisionWalletContext({
    profile,
    walletContext,
  });
  const nextWalletContext = await storage.upsertWalletContext(userId, provisioned.walletContext);

  return {
    profile,
    walletContext: nextWalletContext,
    provisioned: true,
    alreadyProvisioned: false,
    provisioningAvailable: true,
    details: provisioned,
    walletProvider: walletProvider.id,
  };
}

function createShareSlug(seed = randomUUID().slice(0, 8)) {
  return `wishlist-${seed.toLowerCase()}`;
}

function createShareToken() {
  return `share_${randomUUID().replace(/-/g, '')}`;
}

function publicShareResponse(profile) {
  return {
    visibility: profile.visibility,
    shareSlug: profile.shareSlug,
    publicPath: `/api/public/wishlists/${profile.shareSlug}`,
  };
}

function normalizeNotificationChannelKey(value) {
  const raw = String(value || '').trim().toLowerCase();
  if (raw === 'in_app' || raw === 'inapp' || raw === 'app') return 'inApp';
  if (raw === 'xmtp') return 'xmtp';
  if (raw === 'sms' || raw === 'text') return 'sms';
  if (raw === 'push' || raw === 'web_push') return 'push';
  return null;
}

function isX402CompatibleTreasuryChain(treasuryAsset = 'USDC') {
  return String(treasuryAsset || '').trim().toUpperCase() === 'USDC';
}

function isX402CompatibleChainId(chainId = '') {
  return isSupportedSpendChain(chainId);
}

function buildTreasuryIntegration({ env = process.env, owsService, profile = {}, walletContext = {} } = {}) {
  const provider = createWalletProvider({ env, owsService, profile, walletContext });
  const setupPlan = provider.buildSetupPlan({ profile, walletContext });
  const chainId = String(walletContext?.chainId || '').trim().toLowerCase();
  const hasSpendContext = provider.hasSpendContext(walletContext);
  const workerReady = setupPlan?.runtime?.readyForWorker ?? hasSpendContext;
  const treasuryAsset = profile.treasuryAsset || walletContext.treasuryAsset || 'USDC';
  const x402Compatible = provider.id === 'okx'
    && isX402CompatibleTreasuryChain(treasuryAsset)
    && (chainId ? isX402CompatibleChainId(chainId) : true);
  const rail = provider.id === 'okx'
    ? `${treasuryAsset}_XLAYER`
    : 'LEGACY_MIGRATION_ONLY';

  return {
    provider: provider.id,
    rail,
    fundingStrategy: 'crypto_first',
    workerReady,
    x402Compatible,
    executionState: !hasSpendContext
      ? 'provisioning_pending'
      : !workerReady
        ? 'worker_session_pending'
      : x402Compatible
        ? 'compatible_requires_item_target'
        : 'blocked_unsupported_network',
  };
}

function isWalletLiveReady({ env = process.env, owsService, profile = {}, walletContext = {} } = {}) {
  const provider = createWalletProvider({ env, owsService, profile, walletContext });
  if (!provider.hasSpendContext(walletContext)) return false;

  const setupPlan = provider.buildSetupPlan({ profile, walletContext });
  return setupPlan?.runtime?.readyForWorker ?? true;
}

function buildIntegrationStatus({ env = process.env, profile = {}, walletContext = {}, owsService }) {
  const notifications = buildNotificationStatus({
    preferences: profile.notificationPreferences || {},
    env,
  });
  const alliumConfigured = Boolean(env.ALLIUM_WEBHOOK_SECRET || env.ALLIUM_API_KEY);
  const anthropicConfigured = Boolean(String(env.ANTHROPIC_API_KEY || '').trim());
  const anthropicModel = String(env.ANTHROPIC_MODEL || 'claude-3-5-haiku-latest').trim();

  const walletProvider = createWalletProvider({ env, owsService, profile, walletContext });

  return {
    treasury: {
      ...buildTreasuryIntegration({ env, owsService, profile, walletContext }),
      provisioningAvailable: walletProvider.canProvision(profile, walletContext),
    },
    notifications,
    sponsors: {
      okx: {
        selected: walletProvider.id === 'okx',
        configured: walletProvider.id === 'okx' && hasOkxAuthCredentials(env),
        provider: walletProvider.id,
        authNetwork: walletProvider.authNetwork(),
        walletLabel: walletProvider.walletLabel(),
        apiKeyConfigured: hasOkxAuthCredentials(env),
        apiCredentialsConfigured: hasOkxAuthCredentials(env),
      },
      allium: {
        configured: alliumConfigured,
        webhookSecretConfigured: Boolean(env.ALLIUM_WEBHOOK_SECRET),
        insecureWebhookFallbackAllowed: String(env.ALLIUM_ALLOW_INSECURE_WEBHOOKS || '').trim().toLowerCase() === 'true',
      },
      ripple: {
        configured: String(walletContext?.chainId || '').trim().toLowerCase().startsWith('xrpl:')
          || String(profile.treasuryAsset || walletContext?.treasuryAsset || '').trim().toUpperCase() === 'RLUSD',
        treasuryAsset: profile.treasuryAsset || walletContext?.treasuryAsset || 'USDC',
      },
      xmtp: {
        configured: notifications.integrations.xmtp.configured,
        live: notifications.integrations.xmtp.live,
        environment: notifications.integrations.xmtp.environment,
      },
      anthropic: {
        configured: anthropicConfigured,
        model: anthropicConfigured ? anthropicModel : null,
      },
    },
  };
}

function hasRealSpendContext(walletContext = {}) {
  const normalizedChainId = String(walletContext?.chainId || '').trim().toLowerCase();
  const provider = walletContext?.walletProvider
    ? (normalizeWalletMode(walletContext.walletProvider) === 'OWS' ? 'ows' : 'okx')
    : normalizedChainId === 'base:mainnet' || normalizedChainId === 'eip155:8453' || normalizedChainId.startsWith('xrpl:')
      ? 'ows'
      : 'okx';

  if (provider === 'ows') {
    return Boolean(
      walletContext?.fundingAddress
      && !String(walletContext.fundingAddress).includes('demo')
      && walletContext?.owsWalletId
      && !String(walletContext.owsWalletId).includes('demo')
      && walletContext?.agentApiKeyId
      && !String(walletContext.agentApiKeyId).includes('demo'),
    );
  }

  return Boolean(
    normalizeWalletAddress(walletContext?.fundingAddress)
    && walletContext?.fundingAddress
    && !String(walletContext.fundingAddress).includes('demo')
    && walletContext?.agentApiKeyId
    && !String(walletContext.agentApiKeyId).includes('demo')
    && walletContext?.chainId
    && walletContext?.treasuryAsset,
  );
}

function buildExecutionSummary({ item, walletContext = {} }) {
  const approval = item.approval || {
    required: item.finalApprovalRequired !== false,
    status: item.finalApprovalStatus || FINAL_APPROVAL_STATUSES.PENDING,
    approved: item.finalApprovalRequired === false,
  };
  const evaluation = item.evaluation || {
    approved: false,
    reasons: ['evaluation_unavailable'],
  };
  const spendContextReady = hasRealSpendContext(walletContext);
  const x402CompatibleNetwork = isX402CompatibleTreasuryChain(item.treasuryAsset || walletContext.treasuryAsset || 'USDC')
    && (walletContext?.chainId ? isX402CompatibleChainId(walletContext.chainId) : true);
  const directProvider = item.paymentRail === 'mpp' ? 'mpp' : 'x402';
  const directReady = Boolean(item.executionMode === EXECUTION_MODES.X402_DIRECT && item.paymentTargetUrl);
  const browserCheckoutReady = Boolean(
    item.executionMode === EXECUTION_MODES.BROWSER_CHECKOUT
      && item.sourceUrl
      && item.fallbackProvider
      && item.fallbackProductType === 'prepaid_card',
  );
  const fallbackAvailable = Boolean(item.fallbackProvider);
  const fallbackReady = fallbackAvailable && [
    EXECUTION_MODES.BROWSER_CHECKOUT,
    EXECUTION_MODES.GIFT_CARD_FALLBACK,
    EXECUTION_MODES.PREPAID_CARD_FALLBACK,
    EXECUTION_MODES.VENMO_PAYOUT_FALLBACK,
    EXECUTION_MODES.PAYPAL_PAYOUT_FALLBACK,
  ].includes(item.executionMode);
  const requiresX402CompatibleNetwork = item.executionMode !== EXECUTION_MODES.MANUAL_CHECKOUT_REQUIRED;
  const blockingReasons = [];

  if (!spendContextReady) blockingReasons.push('wallet_provisioning_required');
  if (!evaluation.approved) blockingReasons.push(...(evaluation.reasons || []));
  if (approval.required && !approval.approved) blockingReasons.push('final_approval_required');
  if (requiresX402CompatibleNetwork && !x402CompatibleNetwork) {
    blockingReasons.push('unsupported_network');
  }
  if (item.executionMode === EXECUTION_MODES.X402_DIRECT && !item.paymentTargetUrl) {
    blockingReasons.push('payment_target_missing');
  }
  if (item.executionMode === EXECUTION_MODES.BROWSER_CHECKOUT && !item.sourceUrl) {
    blockingReasons.push('source_url_missing');
  }
  if (item.executionMode === EXECUTION_MODES.BROWSER_CHECKOUT && !browserCheckoutReady) {
    blockingReasons.push('browser_checkout_instrument_missing');
  }
  if (item.executionMode === EXECUTION_MODES.MANUAL_CHECKOUT_REQUIRED) {
    blockingReasons.push('manual_checkout_required');
  }

  const canQueueExecution = spendContextReady
    && evaluation.approved
    && approval.approved
    && (!requiresX402CompatibleNetwork || x402CompatibleNetwork)
    && (directReady || (fallbackReady && (item.executionMode !== EXECUTION_MODES.BROWSER_CHECKOUT || browserCheckoutReady)));

  let state = 'ready';
  let nextAction = 'queue_execution';

  if (!spendContextReady) {
    state = 'wallet_not_ready';
    nextAction = 'provision_wallet';
  } else if (!evaluation.approved) {
    state = 'blocked_by_policy';
    nextAction = 'resolve_policy_reasons';
  } else if (approval.required && !approval.approved) {
    state = 'awaiting_final_approval';
    nextAction = 'approve_final_cart';
  } else if (requiresX402CompatibleNetwork && !x402CompatibleNetwork) {
    state = 'blocked_unsupported_network';
    nextAction = 'move_treasury_to_supported_network';
  } else if (item.executionMode === EXECUTION_MODES.X402_DIRECT && !item.paymentTargetUrl) {
    state = 'missing_payment_target';
    nextAction = 'add_payment_target';
  } else if (item.executionMode === EXECUTION_MODES.BROWSER_CHECKOUT && !item.sourceUrl) {
    state = 'missing_source_url';
    nextAction = 'attach_product_url';
  } else if (item.executionMode === EXECUTION_MODES.BROWSER_CHECKOUT && !browserCheckoutReady) {
    state = 'browser_checkout_unconfigured';
    nextAction = 'configure_browser_checkout_funding';
  } else if (item.executionMode === EXECUTION_MODES.MANUAL_CHECKOUT_REQUIRED) {
    state = 'manual_checkout_only';
    nextAction = 'configure_fallback_or_direct_target';
  }

  return {
    mode: item.executionMode || EXECUTION_MODES.MANUAL_CHECKOUT_REQUIRED,
    provider: item.executionMode === EXECUTION_MODES.BROWSER_CHECKOUT ? 'browser_checkout' : directProvider,
    target: {
      rail: item.paymentRail,
      paymentTargetUrl: item.paymentTargetUrl || null,
      sourceUrl: item.sourceUrl || null,
      ready: directReady,
    },
    fallback: {
      provider: item.fallbackProvider || null,
      productType: item.fallbackProductType || null,
      productId: item.fallbackProductId || null,
      searchQuery: item.fallbackSearchQuery || null,
      country: item.fallbackCountry || null,
      available: fallbackAvailable,
      ready: fallbackReady,
    },
    treasury: {
      asset: item.treasuryAsset || walletContext.treasuryAsset || null,
      chainId: walletContext.chainId || null,
      spendContextReady,
    },
    approval,
    evaluation,
    readiness: {
      state,
      canQueueExecution,
      nextAction,
      blockingReasons: [...new Set(blockingReasons)],
    },
  };
}

function serializeWalletContextResponse(walletContext = {}, { includeIdentifiers = true } = {}) {
  const normalizedChainId = String(walletContext.chainId || '').trim().toLowerCase();
  const walletProvider = walletContext.walletProvider
    ? (normalizeWalletMode(walletContext.walletProvider) === 'OWS' ? 'ows' : 'okx')
    : normalizedChainId === 'base:mainnet' || normalizedChainId === 'eip155:8453' || normalizedChainId.startsWith('xrpl:')
      ? 'ows'
      : 'okx';
  const serialized = {
    walletProvider,
    fundingAddress: walletContext.fundingAddress ?? null,
    chainId: walletContext.chainId ?? null,
    treasuryAsset: walletContext.treasuryAsset ?? null,
    lastKnownBalance: Number(walletContext.lastKnownBalance ?? 0),
    availableBalance: Number(walletContext.availableBalance ?? 0),
    lastSyncedAt: walletContext.lastSyncedAt ?? null,
    provisionedAt: walletContext.provisionedAt ?? null,
    createdAt: walletContext.createdAt ?? null,
    updatedAt: walletContext.updatedAt ?? null,
  };

  if (includeIdentifiers) {
    serialized.userId = walletContext.userId ?? null;
    serialized.walletId = walletContext.walletId ?? walletContext.owsWalletId ?? null;
    serialized.policyId = walletContext.owsPolicyId ?? null;
    serialized.apiCredentialId = walletContext.apiCredentialId ?? walletContext.agentApiKeyId ?? null;
    serialized.owsWalletId = walletContext.owsWalletId ?? null;
    serialized.owsPolicyId = walletContext.owsPolicyId ?? null;
    serialized.agentApiKeyId = walletContext.agentApiKeyId ?? null;
    serialized.walletName = walletContext.walletName ?? null;
    serialized.agentKeyName = walletContext.agentKeyName ?? null;
  }

  return serialized;
}

function serializePurchaseAttemptSummary(attempt = null) {
  if (!attempt) return null;

  return {
    id: attempt.id ?? null,
    state: attempt.state ?? null,
    quotedPrice: attempt.quotedPrice ?? null,
    finalPrice: attempt.finalPrice ?? null,
    paymentRail: attempt.paymentRail ?? null,
    merchant: attempt.merchant ?? null,
    errorCode: attempt.errorCode ?? null,
    errorDetail: attempt.errorDetail ?? null,
    createdAt: attempt.createdAt ?? null,
    completedAt: attempt.completedAt ?? null,
  };
}

function serializeOwsSetupPlan(plan = {}, { includeTokenPath = true } = {}) {
  if (!plan || typeof plan !== 'object') {
    return plan;
  }

  if (includeTokenPath || !plan.agentKey || typeof plan.agentKey !== 'object') {
    return plan;
  }

  return {
    ...plan,
    agentKey: {
      ...plan.agentKey,
      tokenPath: null,
    },
  };
}

function serializeItemResponse({ item, profile, walletContext, purchaseAttempt = null }) {
  const serialized = serializeWishlistItem({ item, profile });
  return {
    ...serialized,
    execution: buildExecutionSummary({
      item: serialized,
      walletContext,
    }),
    latestPurchaseAttempt: serializePurchaseAttemptSummary(purchaseAttempt),
  };
}

function serializePublicItemResponse({ item, profile, walletContext }) {
  const serialized = serializePublicWishlistItem({ item, profile });
  return {
    ...serialized,
    execution: buildExecutionSummary({
      item: serialized,
      walletContext,
    }),
  };
}

function sanitizeProfilePatch(body = {}) {
  const allowed = [
    'fullName',
    'email',
    'hasShippingAddress',
    'shippingAddress',
    'jeansSize',
    'shirtSize',
    'shoeSize',
    'walletMode',
    'treasuryAsset',
    'purchaseMode',
    'focusItemId',
    'visibility',
    'shareSlug',
    'shareToken',
    'notificationPreferences',
  ];

  const patch = Object.fromEntries(
    Object.entries(body).filter(([key]) => allowed.includes(key)),
  );

  const legacyNotificationPatch = {};

  if (body.notificationsEnabled !== undefined) {
    legacyNotificationPatch.enabled = Boolean(body.notificationsEnabled);
  }

  if (body.surpriseModeEnabled !== undefined) {
    legacyNotificationPatch.surpriseMode = Boolean(body.surpriseModeEnabled);
  }

  if (body.notificationChannel) {
    legacyNotificationPatch.primaryChannel = normalizeNotificationChannelKey(body.notificationChannel);
  }

  if (Array.isArray(body.notificationChannels)) {
    const nextChannels = {};
    for (const entry of body.notificationChannels) {
      const key = normalizeNotificationChannelKey(entry);
      if (key) nextChannels[key] = true;
    }
    legacyNotificationPatch.channels = nextChannels;
  }

  if (body.xmtpAddress !== undefined) {
    legacyNotificationPatch.xmtpAddress = body.xmtpAddress || null;
  }

  if (body.xmtpInboxId !== undefined) {
    legacyNotificationPatch.xmtpInboxId = body.xmtpInboxId || null;
  }

  if (body.phoneNumber !== undefined) {
    legacyNotificationPatch.phoneNumber = body.phoneNumber || null;
  }

  if (body.pushEnabled !== undefined) {
    legacyNotificationPatch.pushEnabled = Boolean(body.pushEnabled);
  }

  if (Object.keys(legacyNotificationPatch).length > 0) {
    patch.notificationPreferences = {
      ...(patch.notificationPreferences || {}),
      ...legacyNotificationPatch,
    };
  }

  if (patch.walletMode !== undefined) {
    patch.walletMode = normalizeWalletMode(patch.walletMode);
  }

  if (patch.treasuryAsset !== undefined) {
    const normalizedTreasuryAsset = String(patch.treasuryAsset || '').trim().toUpperCase();
    patch.treasuryAsset = normalizedTreasuryAsset === 'USDC' ? 'USDC' : normalizedTreasuryAsset || 'USDC';
  }

  return patch;
}

function mergeNotificationPreferences(current = {}, patch = {}) {
  const currentChannels = current.channels || {};
  const patchChannels = patch.channels || {};
  const mergedChannels = {
    inApp: patchChannels.inApp ?? patchChannels.in_app ?? currentChannels.inApp ?? currentChannels.in_app ?? true,
    xmtp: patchChannels.xmtp ?? currentChannels.xmtp ?? false,
    sms: patchChannels.sms ?? currentChannels.sms ?? false,
    push: patchChannels.push ?? currentChannels.push ?? false,
  };
  const requestedPrimary = normalizeNotificationChannelKey(patch.primaryChannel);
  const currentPrimary = normalizeNotificationChannelKey(current.primaryChannel);
  if (requestedPrimary) mergedChannels[requestedPrimary] = true;
  const derivedPrimary = NOTIFICATION_CHANNEL_KEYS.find((key) => mergedChannels[key]) || 'inApp';
  const smsEnabled = patch.smsEnabled
    ?? patchChannels.sms
    ?? (requestedPrimary === 'sms' ? true : undefined)
    ?? current.smsEnabled
    ?? mergedChannels.sms;
  const pushEnabled = patch.pushEnabled
    ?? patchChannels.push
    ?? (requestedPrimary === 'push' ? true : undefined)
    ?? current.pushEnabled
    ?? mergedChannels.push;
  const inAppEnabled = patch.inAppEnabled
    ?? patchChannels.inApp
    ?? patchChannels.in_app
    ?? (requestedPrimary === 'inApp' ? true : undefined)
    ?? current.inAppEnabled
    ?? mergedChannels.inApp;

  return {
    enabled: patch.enabled ?? current.enabled ?? true,
    funding: patch.funding ?? current.funding ?? true,
    purchase: patch.purchase ?? current.purchase ?? true,
    itemStatus: patch.itemStatus ?? current.itemStatus ?? true,
    surpriseMode: patch.surpriseMode ?? current.surpriseMode ?? false,
    revealBehavior: patch.revealBehavior ?? current.revealBehavior ?? 'after_purchase',
    channels: mergedChannels,
    primaryChannel: requestedPrimary || currentPrimary || derivedPrimary,
    xmtpInboxId: patch.xmtpInboxId ?? current.xmtpInboxId ?? null,
    xmtpAddress: patch.xmtpAddress ?? current.xmtpAddress ?? null,
    phoneNumber: patch.phoneNumber ?? current.phoneNumber ?? null,
    pushEnabled,
    smsEnabled,
    inAppEnabled,
    iMessageSupported: false,
  };
}

function serializeProfileResponse(profile, env) {
  return {
    ...profile,
    walletMode: normalizeWalletMode(profile.walletMode || null),
    auth: serializeAuthIdentity(profile),
    notificationPreferences: normalizeNotificationPreferences(profile.notificationPreferences || {}),
    share: publicShareResponse(profile),
    notifications: buildNotificationStatus({
      preferences: profile.notificationPreferences || {},
      env,
    }),
  };
}

function explicitUserIdFromRequest(c) {
  return c.get('sessionUserId') || c.req.header('x-user-id') || c.req.header('x-demo-user-id') || null;
}

async function reconcileTreasuryFunding({
  storage,
  owsService,
  env = process.env,
  userId,
  fundingIntent = null,
  body = {},
}) {
  const ensured = await ensureProvisionedWalletContext({
    storage,
    owsService,
    env,
    userId,
  });
  const { walletContext } = ensured;
  const explicitAmount = toNumber(body.amount);
  const detectedBalance = toNumber(body.detectedBalance);

  if (explicitAmount === null && detectedBalance === null) {
    return {
      status: 400,
      body: { error: 'Provide amount or detectedBalance to reconcile treasury funding' },
    };
  }

  const previousBalance = Number(walletContext.lastKnownBalance || 0);
  const balanceDelta = explicitAmount !== null
    ? explicitAmount
    : Number((detectedBalance - previousBalance).toFixed(6));
  const nextLastKnownBalance = detectedBalance !== null
    ? detectedBalance
    : Number((previousBalance + balanceDelta).toFixed(6));

  if (balanceDelta < 0) {
    const nextWalletContext = await storage.upsertWalletContext(userId, {
      lastKnownBalance: nextLastKnownBalance,
      availableBalance: Math.max(0, Number((Number(walletContext.availableBalance || 0) + balanceDelta).toFixed(6))),
      lastSyncedAt: new Date().toISOString(),
    });

    await storage.createAuditLog(
      buildAuditLog({
        userId,
        itemId: null,
        eventType: 'treasury_balance_snapshot_updated',
        detail: 'Updated treasury balance snapshot without creating a funding event because the detected balance decreased.',
        metadataJson: {
          detectedBalance,
          previousBalance,
          balanceDelta,
          provider: body.provider || 'crypto',
        },
      }),
    );

    return {
      status: 200,
      body: {
        reconciled: false,
        reason: 'balance_decreased',
        balanceDelta,
        walletContext: serializeWalletContextResponse(nextWalletContext),
      },
    };
  }

  const itemId = fundingIntent?.itemId || body.itemId || null;
  const item = itemId ? await storage.getWishlistItem(userId, itemId) : null;
  const nextWalletContext = await storage.upsertWalletContext(userId, {
    lastKnownBalance: nextLastKnownBalance,
    availableBalance: Number((Number(walletContext.availableBalance || 0) + balanceDelta).toFixed(6)),
    lastSyncedAt: new Date().toISOString(),
  });

  let updatedItem = item;
  if (item && balanceDelta > 0) {
    updatedItem = await storage.updateWishlistItem(userId, item.id, {
      fundedAmount: Number(item.fundedAmount || 0) + balanceDelta,
      reservedAmount: Number(item.reservedAmount || 0) + balanceDelta,
    });
  }

  let fundingEvent = null;
  if (balanceDelta > 0) {
    fundingEvent = await storage.createFundingEvent({
      id: randomUUID(),
      userId,
      itemId: updatedItem?.id || null,
      type: resolveFundingEventType({ fundingIntent, itemId: updatedItem?.id || itemId }),
      amount: balanceDelta,
      asset: nextWalletContext.treasuryAsset,
      txHash: body.txHash || null,
      provider: body.provider || 'crypto',
      externalRef: body.externalRef || fundingIntent?.externalRef || fundingIntent?.id || null,
      metadataJson: {
        fundingIntentId: fundingIntent?.id || null,
        detectedBalance,
        reconciledBy: body.reconciledBy || 'api',
        ...(body.metadataJson || {}),
      },
      createdAt: body.createdAt || new Date().toISOString(),
    });

    await storage.createAgentJob(
      buildAgentJob({
        userId,
        itemId: updatedItem?.id || null,
        jobType: 'sync_wallet',
        payloadJson: {
          fundingEventId: fundingEvent.id,
          fundingIntentId: fundingIntent?.id || null,
          txHash: body.txHash || null,
          detectedBalance,
          provider: body.provider || 'crypto',
        },
      }),
    );
  }

  if (fundingIntent) {
    await storage.updateFundingIntent(userId, fundingIntent.id, {
      status: balanceDelta > 0 ? 'confirmed' : 'observed',
      externalRef: body.externalRef || body.txHash || fundingIntent.externalRef,
      metadataJson: {
        ...(fundingIntent.metadataJson || {}),
        reconciledAt: new Date().toISOString(),
        detectedBalance,
        fundingEventId: fundingEvent?.id || null,
        lastProvider: body.provider || 'crypto',
      },
    });
  }

  await storage.createAuditLog(
    buildAuditLog({
      userId,
      itemId: updatedItem?.id || null,
      eventType: balanceDelta > 0 ? 'treasury_funding_reconciled' : 'treasury_snapshot_observed',
      detail: balanceDelta > 0
        ? `Reconciled ${balanceDelta.toFixed(2)} ${nextWalletContext.treasuryAsset} into the treasury.`
        : 'Observed treasury balance with no new funding delta.',
      metadataJson: {
        previousBalance,
        detectedBalance,
        balanceDelta,
        fundingIntentId: fundingIntent?.id || null,
        fundingEventId: fundingEvent?.id || null,
        provider: body.provider || 'crypto',
        ...(body.metadataJson || {}),
      },
    }),
  );

  return {
    status: balanceDelta > 0 ? 201 : 200,
    body: {
      reconciled: balanceDelta > 0,
      balanceDelta,
      walletContext: serializeWalletContextResponse(nextWalletContext),
      fundingEvent,
      fundingIntentId: fundingIntent?.id || null,
      item: updatedItem ? serializeItemResponse({ item: updatedItem, profile: ensured.profile, walletContext: nextWalletContext }) : null,
    },
  };
}

function resolveSourceType(body = {}) {
  return body.sourceType === SOURCE_TYPES.SCREENSHOT ? SOURCE_TYPES.SCREENSHOT : SOURCE_TYPES.LINK;
}

async function listSerializedItems(storage, userId) {
  const [profile, walletContext, items] = await Promise.all([
    storage.getProfile(userId),
    storage.getWalletContext(userId),
    storage.listWishlistItems(userId),
  ]);

  const rankedItems = rankWishlistItems(items, profile);
  const purchaseAttempts = await Promise.all(
    rankedItems.map((item) => storage.getLatestPurchaseAttemptByItem?.(userId, item.id) ?? null),
  );

  return rankedItems.map((item, index) => serializeItemResponse({
    item,
    profile,
    walletContext,
    purchaseAttempt: purchaseAttempts[index],
  }));
}

async function buildPublicWishlistResponse(storage, shareSlug) {
  const profile = await storage.getProfileByShareSlug(shareSlug);
  if (!profile || profile.visibility !== VISIBILITY.PUBLIC) return null;

  const [walletContext, items] = await Promise.all([
    storage.getWalletContext(profile.userId),
    storage.listWishlistItems(profile.userId),
  ]);

  const publicItems = rankWishlistItems(
    items.filter((item) => [ITEM_STATUSES.CONFIRMED, ITEM_STATUSES.PURCHASE_ELIGIBLE].includes(item.status)),
    profile,
  ).map((item) => serializePublicItemResponse({ item, profile, walletContext }));

  return {
    profile: serializePublicProfile({ profile, walletContext }),
    items: publicItems,
    treasuryIntegration: buildTreasuryIntegration({ profile, walletContext }),
  };
}

async function createPreview({ body, profile, scrapeProductPage, previewEnricher }) {
  const sourceType = resolveSourceType(body);

  if (sourceType === SOURCE_TYPES.SCREENSHOT) {
    const sourceAssetUrl = body.sourceAssetUrl || body.imageUrl || null;

    if (!sourceAssetUrl) {
      return {
        error: 'sourceAssetUrl or imageUrl is required for screenshot intake',
        status: 400,
      };
    }

    return {
      data: createScreenshotDraft({
        profile,
        input: {
          sourceAssetUrl,
          normalizedTitle: body.normalizedTitle,
          sourceUrl: body.sourceUrl,
          productType: body.productType,
        },
      }),
    };
  }

  if (!body.sourceUrl) {
    return { error: 'sourceUrl is required', status: 400 };
  }

  try {
    const scraped = await scrapeProductPage(body.sourceUrl);
    const enrichment = previewEnricher?.configured
      ? await previewEnricher.enrichProductPreview({
        sourceUrl: body.sourceUrl,
        scraped,
        profile,
      }).catch(() => null)
      : null;
    const normalized = normalizeWishlistItem({
      sourceUrl: body.sourceUrl,
      scraped: {
        ...scraped,
        title: enrichment?.normalizedTitle || scraped.title,
        category: enrichment?.productType === 'digital'
          ? 'digital download'
          : scraped.category,
      },
    });
    const normalizedWithAi = {
      ...normalized,
      merchant: enrichment?.merchant || normalized.merchant,
      productType: enrichment?.productType || normalized.productType,
    };

    return {
      data: buildWishlistPreviewResponse({
        normalized: normalizedWithAi,
        profile,
        scraped: {
          ...scraped,
          ai: enrichment,
        },
      }),
    };
  } catch (error) {
    return { error: error.message || 'Failed to scrape product page', status: 502 };
  }
}

function resolveConfirmedPreview(body, profile) {
  const sourceType = resolveSourceType(body);
  const preview = body.preview || body.draft || {};

  if (sourceType === SOURCE_TYPES.SCREENSHOT) {
    const explicitConfidence = typeof body.confidenceScore === 'number' ? body.confidenceScore : null;
    const previewConfidence = typeof preview.confidenceScore === 'number' ? preview.confidenceScore : null;
    const confirmedConfidence = body.confirmAnswers || body.answers
      ? Math.max(explicitConfidence ?? previewConfidence ?? 0, 0.85)
      : (explicitConfidence ?? previewConfidence ?? 0);

    return hydrateWishlistPreview({
      sourceUrl: body.sourceUrl || preview.sourceUrl || '',
      preview: {
        normalizedTitle: body.normalizedTitle || preview.normalizedTitle,
        imageUrl: body.sourceAssetUrl || body.imageUrl || preview.imageUrl || preview.sourceAssetUrl,
        currency: body.currency || preview.currency || 'USD',
        productType: body.productType || preview.productType || 'physical',
        confidenceScore: confirmedConfidence,
        currentPrice: body.currentPrice ?? preview.currentPrice,
        targetPrice: body.targetPrice ?? preview.targetPrice,
        merchant: body.merchant || preview.merchant || null,
      },
    });
  }

  return hydrateWishlistPreview({
    sourceUrl: body.sourceUrl || preview.sourceUrl,
    preview: {
      merchant: body.merchant || preview.merchant,
      normalizedTitle: body.normalizedTitle || preview.normalizedTitle,
      currentPrice: body.currentPrice ?? preview.currentPrice,
      targetPrice: body.targetPrice ?? preview.targetPrice,
      imageUrl: body.imageUrl || preview.imageUrl,
      currency: body.currency || preview.currency,
      productType: body.productType || preview.productType,
      confidenceScore: typeof body.confidenceScore === 'number'
        ? body.confidenceScore
        : preview.confidenceScore,
    },
  });
}

export async function createApp({
  storage = createStorageFromEnv(),
  scrapeProductPage = defaultScrapeProductPage,
  owsService = createOwsService(),
  defaultUserId = process.env.DEMO_USER_ID || 'demo-user',
  env = process.env,
  previewEnricher = null,
} = {}) {
  await storage.initialize();

  const app = new Hono();
  const resolvedPreviewEnricher = previewEnricher || createAnthropicPreviewEnricher({
    apiKey: env.ANTHROPIC_API_KEY,
    model: env.ANTHROPIC_MODEL,
  });
  const sessionManager = createSessionManager(env);
  const walletChallengeManager = createWalletChallengeManager(env);
  const allowGuestBootstrap = parseBool(
    env.SESSION_ALLOW_GUEST_BOOTSTRAP,
    !sessionManager.enforceTokens,
  );
  app.use('*', cors());
  app.use('/api/*', async (c, next) => {
    const path = c.req.path;
    const isPublicRoute = (path === '/api/session/bootstrap' && allowGuestBootstrap)
      || path === '/api/auth/wallet/challenge'
      || path === '/api/auth/wallet/verify'
      || path === '/api/wishlist/items/preview'
      || path === '/api/wishlist/items/import'
      || path.startsWith('/api/public/')
      || path === '/api/integrations/allium/webhook';
    const session = sessionManager.readFromRequest(c);

    if (session?.userId) {
      c.set('sessionUserId', session.userId);
      c.set('session', session);
    }

    if (isPublicRoute || !sessionManager.enforceTokens) {
      return next();
    }

    if (!session?.userId) {
      return c.json({
        error: 'A valid session token is required',
        reason: 'missing_or_invalid_session',
      }, 401);
    }

    return next();
  });

  app.get('/health', async (c) => {
    const userId = getUserId(c, defaultUserId);
    const profile = await storage.getProfile(userId);
    const walletContext = await storage.getWalletContext(userId);
    const integrations = buildIntegrationStatus({ env, profile, walletContext, owsService });
    const walletProvider = createWalletProvider({ env, owsService, profile, walletContext });

    return c.json({
      status: 'ok',
      service: 'wishlist-agent-api',
      storageBackend: storage.backend,
      fundingStrategy: 'crypto_first',
      provisioningAvailable: walletProvider.canProvision(profile, walletContext),
      firecrawlConfigured: Boolean(env.FIRECRAWL_API_KEY),
      anthropicConfigured: Boolean(String(env.ANTHROPIC_API_KEY || '').trim()),
      sourceTypes: Object.values(SOURCE_TYPES),
      purchaseModes: Object.values(PURCHASE_MODES),
      walletContext: serializeWalletContextResponse(walletContext, { includeIdentifiers: false }),
      notifications: integrations.notifications,
      integrations,
      setup: serializeOwsSetupPlan(walletProvider.buildSetupPlan({ profile, walletContext }), { includeTokenPath: false }),
      ows: walletProvider.id === 'ows'
        ? serializeOwsSetupPlan(walletProvider.buildSetupPlan({ profile, walletContext }), { includeTokenPath: false })
        : null,
    });
  });

  app.get('/api/session', async (c) => {
    const userId = getUserId(c, defaultUserId);
    const profile = await storage.getProfile(userId);
    const walletContext = await storage.getWalletContext(userId);
    const session = c.get('session') || sessionManager.issue(userId);

    return c.json({
      userId,
      isDefaultUser: userId === defaultUserId,
      session,
      auth: serializeAuthIdentity(profile),
      profile: serializeProfileResponse(profile, env),
      walletContext: serializeWalletContextResponse(walletContext),
      notifications: buildNotificationStatus({
        preferences: profile.notificationPreferences || {},
        env,
      }),
      integrations: buildIntegrationStatus({ env, profile, walletContext, owsService }),
      share: publicShareResponse(profile),
      walletProvisioned: isWalletLiveReady({ env, owsService, profile, walletContext }),
    });
  });

  app.post('/api/session/bootstrap', async (c) => {
    const body = await c.req.json().catch(() => ({}));
    const requestedUserId = sanitizeUserId(body.userId || c.req.header('x-user-id') || c.req.header('x-demo-user-id'));
    const authenticatedSession = sessionManager.readFromRequest(c);
    const authenticatedUserId = sanitizeUserId(authenticatedSession?.userId);

    if (!allowGuestBootstrap && !authenticatedUserId) {
      return c.json({
        error: 'Connect a wallet to start an owner session',
        reason: 'guest_bootstrap_disabled',
      }, 403);
    }

    if (authenticatedUserId && requestedUserId && requestedUserId !== authenticatedUserId) {
      return c.json({
        error: 'Requested user does not match the active session',
        reason: 'session_user_mismatch',
      }, 403);
    }

    const allowLegacyRequestedUser = !sessionManager.enforceTokens;
    const userId = authenticatedUserId
      || (allowLegacyRequestedUser ? requestedUserId : null)
      || buildBootstrapUserId(body);

    const currentProfile = await storage.getProfile(userId);
    const profilePatch = sanitizeProfilePatch(body);

    if (profilePatch.notificationPreferences) {
      profilePatch.notificationPreferences = mergeNotificationPreferences(
        currentProfile.notificationPreferences,
        profilePatch.notificationPreferences,
      );
      const notificationValidation = validateNotificationPreferences(profilePatch.notificationPreferences);
      if (!notificationValidation.valid) {
        return c.json({
          error: 'Invalid notification preferences',
          details: notificationValidation.errors,
        }, 422);
      }
      profilePatch.notificationPreferences = notificationValidation.normalized;
    }

    let profile = currentProfile;
    if (Object.keys(profilePatch).length > 0) {
      profile = await storage.upsertProfile(userId, profilePatch);
    }

    const nextProfileForWalletContext = {
      ...currentProfile,
      ...profilePatch,
    };
    const treasuryAssetChanged = Boolean(profilePatch.treasuryAsset && profilePatch.treasuryAsset !== currentProfile.treasuryAsset);
    const walletModeChanged = Boolean(profilePatch.walletMode && profilePatch.walletMode !== currentProfile.walletMode);

    if (treasuryAssetChanged || walletModeChanged) {
      await storage.upsertWalletContext(userId, {
        walletProvider: resolveWalletProviderId({
          env,
          profile: nextProfileForWalletContext,
        }),
        treasuryAsset: nextProfileForWalletContext.treasuryAsset,
        chainId: deriveWalletChainId({
          treasuryAsset: nextProfileForWalletContext.treasuryAsset,
          env,
          profile: nextProfileForWalletContext,
        }),
      });
    }

    const shouldProvisionWallet = body.provisionWallet !== false;
    const ensured = shouldProvisionWallet
      ? await ensureProvisionedWalletContext({
        storage,
        owsService,
        env,
        userId,
        force: treasuryAssetChanged,
      })
      : {
        profile,
        walletContext: await storage.getWalletContext(userId),
        provisioned: false,
        alreadyProvisioned: false,
        provisioningAvailable: createWalletProvider({
          env,
          owsService,
          profile,
          walletContext: await storage.getWalletContext(userId),
        }).canProvision(profile, await storage.getWalletContext(userId)),
      };

    await storage.createAuditLog(
      buildAuditLog({
        userId,
        itemId: null,
        eventType: 'session_bootstrapped',
        detail: shouldProvisionWallet
          ? 'Bootstrapped a user session and ensured the treasury wallet context is ready.'
          : 'Bootstrapped a user session without provisioning the treasury wallet.',
        metadataJson: {
          requestedUserId: requestedUserId || null,
          walletProvisioned: isWalletLiveReady({
            env,
            owsService,
            profile: ensured.profile,
            walletContext: ensured.walletContext,
          }),
        },
      }),
    );

    const session = sessionManager.issue(userId);

    return c.json({
      userId,
      isDefaultUser: userId === defaultUserId,
      session,
      auth: serializeAuthIdentity(ensured.profile),
      requestHeaders: {
        authorization: `Bearer ${session.token}`,
      },
      profile: serializeProfileResponse(ensured.profile, env),
      walletContext: serializeWalletContextResponse(ensured.walletContext),
      notifications: buildNotificationStatus({
        preferences: ensured.profile.notificationPreferences || {},
        env,
      }),
      integrations: buildIntegrationStatus({ env, profile: ensured.profile, walletContext: ensured.walletContext, owsService }),
      share: publicShareResponse(ensured.profile),
      provisioningAvailable: ensured.provisioningAvailable,
      walletProvisioned: isWalletLiveReady({
        env,
        owsService,
        profile: ensured.profile,
        walletContext: ensured.walletContext,
      }),
    }, requestedUserId ? 200 : 201);
  });

  app.get('/api/integrations/status', async (c) => {
    const userId = getUserId(c, defaultUserId);
    const profile = await storage.getProfile(userId);
    const walletContext = await storage.getWalletContext(userId);

    return c.json(buildIntegrationStatus({ env, profile, walletContext, owsService }));
  });

  app.get('/api/notifications/status', async (c) => {
    const userId = getUserId(c, defaultUserId);
    const profile = await storage.getProfile(userId);

    return c.json({
      userId,
      notifications: buildNotificationStatus({
        preferences: profile.notificationPreferences || {},
        env,
      }),
    });
  });

  app.post('/api/auth/wallet/challenge', async (c) => {
    const body = await c.req.json().catch(() => ({}));
    const address = normalizeWalletAddress(body.address || body.walletAddress);

    if (!address) {
      return c.json({
        error: 'A valid EVM wallet address is required',
        reason: 'invalid_wallet_address',
      }, 422);
    }

    const activeUserId = sanitizeUserId(c.get('sessionUserId'));
    const challenge = walletChallengeManager.issue({
      address,
      requestedByUserId: activeUserId || null,
    });
    const challengeProfile = activeUserId ? await storage.getProfile(activeUserId) : {};
    const walletProvider = createWalletProvider({ env, owsService, profile: challengeProfile });

    return c.json({
      walletAddress: address,
      challengeToken: challenge.token,
      message: buildWalletAuthMessage(challenge),
      nonce: challenge.nonce,
      issuedAt: challenge.issuedAt,
      expiresAt: challenge.expiresAt,
      network: walletProvider.authNetwork(),
      requestedByUserId: challenge.requestedByUserId,
    }, 201);
  });

  app.post('/api/auth/wallet/verify', async (c) => {
    const body = await c.req.json().catch(() => ({}));
    const address = normalizeWalletAddress(body.address || body.walletAddress);
    const signature = String(body.signature || '').trim();
    const challengeToken = String(body.challengeToken || '').trim();

    if (!address || !signature || !challengeToken) {
      return c.json({
        error: 'Address, signature, and challenge token are required',
        reason: 'missing_wallet_auth_fields',
      }, 422);
    }

    const challenge = walletChallengeManager.verify(challengeToken);
    if (!challenge) {
      return c.json({
        error: 'Wallet challenge is invalid or expired',
        reason: 'invalid_or_expired_wallet_challenge',
      }, 401);
    }

    if (normalizeWalletAddress(challenge.address) !== address) {
      return c.json({
        error: 'Wallet challenge does not match the requested address',
        reason: 'wallet_challenge_address_mismatch',
      }, 401);
    }

    const message = buildWalletAuthMessage(challenge);
    let recoveredAddress = null;

    try {
      recoveredAddress = normalizeWalletAddress(await recoverMessageAddress({
        message,
        signature,
      }));
    } catch {
      recoveredAddress = null;
    }

    if (!recoveredAddress || recoveredAddress !== address) {
      return c.json({
        error: 'Wallet signature verification failed',
        reason: 'invalid_wallet_signature',
      }, 401);
    }

    const activeUserId = sanitizeUserId(c.get('sessionUserId'));
    const linkedProfile = await storage.getProfileByWalletAddress?.(address);

    if (activeUserId && linkedProfile && linkedProfile.userId !== activeUserId) {
      return c.json({
        error: 'This wallet is already linked to another account',
        reason: 'wallet_already_linked',
        linkedUserId: linkedProfile.userId,
      }, 409);
    }

    const userId = linkedProfile?.userId || activeUserId || buildWalletUserId(address);
    const currentProfile = await storage.getProfile(userId);
    const nextProfile = await storage.upsertProfile(userId, {
      authWalletAddress: address,
      email: currentProfile.email || `${userId}@example.com`,
      walletMode: normalizeWalletMode(currentProfile.walletMode || null),
    });
    const ensured = await ensureProvisionedWalletContext({
      storage,
      owsService,
      env,
      userId,
    });
    const walletProvider = createWalletProvider({
      env,
      owsService,
      profile: nextProfile,
      walletContext: ensured.walletContext,
    });

    await storage.createAuditLog(
      buildAuditLog({
        userId,
        eventType: activeUserId ? 'wallet_linked' : 'wallet_authenticated',
        detail: activeUserId
          ? `Linked an ${walletProvider.walletLabel()} to the active WANT! session.`
          : `Authenticated into WANT! with an ${walletProvider.walletLabel()} signature.`,
        metadataJson: {
          walletAddress: address,
          requestedByUserId: challenge.requestedByUserId,
        },
      }),
    );

    const session = sessionManager.issue(userId);

    return c.json({
      userId,
      isDefaultUser: userId === defaultUserId,
      session,
      auth: serializeAuthIdentity(nextProfile),
      requestHeaders: {
        authorization: `Bearer ${session.token}`,
      },
      profile: serializeProfileResponse(nextProfile, env),
      walletContext: serializeWalletContextResponse(ensured.walletContext),
      notifications: buildNotificationStatus({
        preferences: nextProfile.notificationPreferences || {},
        env,
      }),
      integrations: buildIntegrationStatus({ env, profile: nextProfile, walletContext: ensured.walletContext, owsService }),
      share: publicShareResponse(nextProfile),
      walletProvisioned: isWalletLiveReady({
        env,
        owsService,
        profile: nextProfile,
        walletContext: ensured.walletContext,
      }),
    });
  });

  app.get('/api/ows/setup', async (c) => {
    const userId = getUserId(c, defaultUserId);
    const profile = await storage.getProfile(userId);
    const walletContext = await storage.getWalletContext(userId);
    const integrations = buildIntegrationStatus({ env, profile, walletContext, owsService });
    const walletProvider = createWalletProvider({ env, owsService, profile, walletContext });

    return c.json({
      ...walletProvider.buildSetupPlan({ profile, walletContext }),
      fundingStrategy: 'crypto_first',
      provisioningAvailable: walletProvider.canProvision(profile, walletContext),
      notifications: integrations.notifications,
      integrations,
      funding: {
        preferredPath: 'crypto',
        depositInstructions: buildDepositInstructions({
          walletContext,
          source: 'owner',
        }),
      },
    });
  });

  app.post('/api/ows/provision', async (c) => {
    const userId = getUserId(c, defaultUserId);
    const profile = await storage.getProfile(userId);
    const walletContext = await storage.getWalletContext(userId);
    const walletProvider = createWalletProvider({ env, owsService, profile, walletContext });

    if (!walletProvider.canProvision(profile, walletContext)) {
      return c.json({
        error: 'Live wallet provisioning is not available in this environment',
        fundingStrategy: 'crypto_first',
      }, 412);
    }

    const ensured = await ensureProvisionedWalletContext({
      storage,
      owsService,
      env,
      userId,
      force: true,
    });

    await storage.createAuditLog(
      buildAuditLog({
        userId,
        itemId: null,
        eventType: 'wallet_provisioned',
        detail: 'Provisioned a per-user treasury wallet, policy, and shopper agent key',
        metadataJson: {
          fundingAddress: ensured.walletContext.fundingAddress,
          owsWalletId: ensured.walletContext.owsWalletId,
          owsPolicyId: ensured.walletContext.owsPolicyId,
          agentApiKeyId: ensured.walletContext.agentApiKeyId,
          walletProvider: walletProvider.id,
        },
      }),
    );

    return c.json({
      fundingStrategy: 'crypto_first',
      provisioned: true,
      walletContext: serializeWalletContextResponse(ensured.walletContext),
      ows: walletProvider.buildSetupPlan({
        profile: ensured.profile,
        walletContext: ensured.walletContext,
      }),
    }, 201);
  });

  app.get('/api/wallet/setup', async (c) => {
    const userId = getUserId(c, defaultUserId);
    const profile = await storage.getProfile(userId);
    const walletContext = await storage.getWalletContext(userId);
    const integrations = buildIntegrationStatus({ env, profile, walletContext, owsService });
    const walletProvider = createWalletProvider({ env, owsService, profile, walletContext });

    return c.json({
      ...walletProvider.buildSetupPlan({ profile, walletContext }),
      fundingStrategy: 'crypto_first',
      provisioningAvailable: walletProvider.canProvision(profile, walletContext),
      notifications: integrations.notifications,
      integrations,
      funding: {
        preferredPath: 'crypto',
        depositInstructions: buildDepositInstructions({
          walletContext,
          source: 'owner',
        }),
      },
    });
  });

  app.post('/api/wallet/provision', async (c) => {
    const userId = getUserId(c, defaultUserId);
    const result = await ensureProvisionedWalletContext({
      storage,
      owsService,
      env,
      userId,
      force: true,
    });

    if (!result.provisioningAvailable) {
      return c.json({
        error: 'Live wallet provisioning is not available in this environment',
        fundingStrategy: 'crypto_first',
      }, 412);
    }

    return c.json({
      fundingStrategy: 'crypto_first',
      provisioned: result.provisioned,
      walletContext: serializeWalletContextResponse(result.walletContext),
      setup: createWalletProvider({
        env,
        owsService,
        profile: result.profile,
        walletContext: result.walletContext,
      }).buildSetupPlan({
        profile: result.profile,
        walletContext: result.walletContext,
      }),
    }, result.provisioned ? 201 : 200);
  });

  app.get('/api/treasury/deposit-instructions', async (c) => {
    const userId = getUserId(c, defaultUserId);
    const ensured = await ensureProvisionedWalletContext({
      storage,
      owsService,
      env,
      userId,
    });
    const { profile, walletContext } = ensured;

    return c.json({
      preferredPath: 'crypto',
      provisioningAvailable: ensured.provisioningAvailable,
      provisioned: ensured.provisioned || ensured.alreadyProvisioned,
      wallet: {
        userId,
        treasuryAsset: walletContext.treasuryAsset,
        chainId: walletContext.chainId,
        fundingAddress: walletContext.fundingAddress,
        destinationWallet: walletContext.fundingAddress && !walletContext.fundingAddress.includes('demo')
          ? walletContext.fundingAddress
          : null,
      },
      profile: {
        purchaseMode: profile.purchaseMode,
        focusItemId: profile.focusItemId,
        visibility: profile.visibility,
      },
      note: walletContext.fundingAddress && !walletContext.fundingAddress.includes('demo')
        ? 'Send crypto directly to the treasury wallet.'
        : 'Treasury wallet address is not configured yet. Direct crypto funding needs a real wallet address.',
      depositInstructions: buildDepositInstructions({
        walletContext,
        source: 'owner',
      }),
    });
  });

  app.get('/api/profile', async (c) => {
    const userId = getUserId(c, defaultUserId);
    const profile = await storage.getProfile(userId);
    return c.json(serializeProfileResponse(profile, env));
  });

  app.post('/api/profile', async (c) => {
    const userId = getUserId(c, defaultUserId);
    const patch = sanitizeProfilePatch(await c.req.json());
    const currentProfile = await storage.getProfile(userId);
    if (patch.notificationPreferences) {
      patch.notificationPreferences = mergeNotificationPreferences(
        currentProfile.notificationPreferences,
        patch.notificationPreferences,
      );
      const notificationValidation = validateNotificationPreferences(patch.notificationPreferences);
      if (!notificationValidation.valid) {
        return c.json({
          error: 'Invalid notification preferences',
          details: notificationValidation.errors,
        }, 422);
      }
      patch.notificationPreferences = notificationValidation.normalized;
    }
    const nextProfile = await storage.upsertProfile(userId, patch);

    const nextProfileForWalletContext = {
      ...currentProfile,
      ...patch,
    };
    const treasuryAssetChanged = Boolean(patch.treasuryAsset && patch.treasuryAsset !== currentProfile.treasuryAsset);
    const walletModeChanged = Boolean(patch.walletMode && patch.walletMode !== currentProfile.walletMode);

    if (treasuryAssetChanged || walletModeChanged) {
      await storage.upsertWalletContext(userId, {
        walletProvider: resolveWalletProviderId({
          env,
          profile: nextProfileForWalletContext,
        }),
        treasuryAsset: nextProfileForWalletContext.treasuryAsset,
        chainId: deriveWalletChainId({
          treasuryAsset: nextProfileForWalletContext.treasuryAsset,
          env,
          profile: nextProfileForWalletContext,
        }),
      });
    }

    await storage.createAuditLog(
      buildAuditLog({
        userId,
        itemId: null,
        eventType: 'profile_updated',
        detail: 'Profile, treasury strategy, and guardrail preferences updated',
      }),
    );

    const refreshedWalletContext = await storage.getWalletContext(userId);
    const ensured = patch.provisionWallet || treasuryAssetChanged
      ? await ensureProvisionedWalletContext({
        storage,
        owsService,
        env,
        userId,
        force: treasuryAssetChanged,
      })
      : { walletContext: refreshedWalletContext, provisioned: false, alreadyProvisioned: false };

    return c.json({
      ...serializeProfileResponse(nextProfile, env),
      walletContext: serializeWalletContextResponse(ensured.walletContext),
      walletProvisioned: isWalletLiveReady({
        env,
        owsService,
        profile: nextProfile,
        walletContext: ensured.walletContext,
      }),
    });
  });

  app.post('/api/profile/share', async (c) => {
    const userId = getUserId(c, defaultUserId);
    const currentProfile = await storage.getProfile(userId);
    const body = await c.req.json().catch(() => ({}));

    const nextProfile = await storage.upsertProfile(userId, {
      visibility: body.visibility || currentProfile.visibility,
      shareSlug: body.regenerateSlug ? createShareSlug() : (body.shareSlug || currentProfile.shareSlug),
      shareToken: body.regenerateToken ? createShareToken() : currentProfile.shareToken,
    });

    await storage.createAuditLog(
      buildAuditLog({
        userId,
        itemId: null,
        eventType: 'share_settings_updated',
        detail: 'Updated public wishlist sharing settings',
      }),
    );

    return c.json({
      ...nextProfile,
      share: publicShareResponse(nextProfile),
    });
  });

  app.get('/api/wishlist/items', async (c) => {
    const userId = getUserId(c, defaultUserId);
    return c.json(await listSerializedItems(storage, userId));
  });

  app.get('/api/audit', async (c) => {
    const userId = getUserId(c, defaultUserId);
    return c.json(await storage.listAuditLogs(userId));
  });

  app.get('/api/public/wishlists/:shareSlug', async (c) => {
    const { shareSlug } = c.req.param();
    const publicWishlist = await buildPublicWishlistResponse(storage, shareSlug);

    if (!publicWishlist) {
      return c.json({ error: 'Public wishlist not found' }, 404);
    }

    return c.json(publicWishlist);
  });

  app.get('/api/public/wishlists/:shareSlug/items', async (c) => {
    const { shareSlug } = c.req.param();
    const publicWishlist = await buildPublicWishlistResponse(storage, shareSlug);

    if (!publicWishlist) {
      return c.json({ error: 'Public wishlist not found' }, 404);
    }

    return c.json(publicWishlist.items);
  });

  app.post('/api/wishlist/items/preview', async (c) => {
    const body = await c.req.json();
    const userId = sanitizeUserId(c.get('sessionUserId'));
    const profile = userId ? await storage.getProfile(userId) : PREVIEW_PROFILE_FALLBACK;
    const result = await createPreview({ body, profile, scrapeProductPage, previewEnricher: resolvedPreviewEnricher });

    if (result.error) {
      return c.json({ error: result.error }, result.status);
    }

    return c.json(result.data);
  });

  app.post('/api/wishlist/items/import', async (c) => {
    const body = await c.req.json();
    const userId = sanitizeUserId(c.get('sessionUserId'));
    const profile = userId ? await storage.getProfile(userId) : PREVIEW_PROFILE_FALLBACK;
    const result = await createPreview({ body, profile, scrapeProductPage, previewEnricher: resolvedPreviewEnricher });

    if (result.error) {
      return c.json({ error: result.error }, result.status);
    }

    return c.json(result.data);
  });

  app.post('/api/wishlist/items', async (c) => {
    const userId = getUserId(c, defaultUserId);
    const body = await c.req.json();
    const sourceType = resolveSourceType(body);

    if (sourceType === SOURCE_TYPES.LINK && !body.sourceUrl && !(body.preview || body.draft)?.sourceUrl) {
      return c.json({ error: 'sourceUrl is required' }, 400);
    }

    if (sourceType === SOURCE_TYPES.SCREENSHOT && !(body.sourceAssetUrl || body.imageUrl || (body.preview || body.draft)?.sourceAssetUrl)) {
      return c.json({ error: 'sourceAssetUrl or imageUrl is required for screenshot intake' }, 400);
    }

    const [profile, walletContext] = await Promise.all([
      storage.getProfile(userId),
      storage.getWalletContext(userId),
    ]);

    let normalized;

    if (body.preview || body.draft || sourceType === SOURCE_TYPES.SCREENSHOT) {
      normalized = resolveConfirmedPreview(body, profile);
    } else {
      try {
        const scraped = await scrapeProductPage(body.sourceUrl);
        normalized = normalizeWishlistItem({ sourceUrl: body.sourceUrl, scraped });
      } catch (error) {
        return c.json({ error: error.message || 'Failed to import item' }, 502);
      }
    }

    const now = new Date().toISOString();
    const item = buildWishlistItem({
      id: randomUUID(),
      normalized,
      input: {
        ...body,
        sourceType,
        sourceAssetUrl: body.sourceAssetUrl || body.imageUrl || (body.preview || body.draft)?.sourceAssetUrl || null,
        answers: body.answers,
        confirmAnswers: body.confirmAnswers ?? Boolean(body.answers),
      },
      profile,
      walletContext,
      createdAt: now,
    });

    if (item.status === ITEM_STATUSES.CLARIFICATION_NEEDED && !body.saveAsDraft) {
      return c.json({
        error: 'Item still requires clarification before it can be saved',
        clarificationStatus: item.clarificationStatus,
        missingFields: item.missingFields,
      }, 422);
    }

    const created = await storage.createWishlistItem(userId, item);

    if (created.status !== ITEM_STATUSES.DRAFT) {
      await storage.createAgentJob(
        buildAgentJob({
          userId,
          itemId: created.id,
          jobType: 'evaluate_items',
          payloadJson: {
            reason: created.status === ITEM_STATUSES.CONFIRMED ? 'item_confirmed' : 'item_saved',
          },
        }),
      );

      if (created.sourceType === SOURCE_TYPES.LINK && created.monitoringEnabled) {
        await storage.createAgentJob(
          buildAgentJob({
            userId,
            itemId: created.id,
            jobType: 'refresh_source_monitoring',
            payloadJson: {
              sourceUrl: created.sourceUrl,
            },
          }),
        );
      }
    }

    if (body.setFocus) {
      await storage.upsertProfile(userId, {
        purchaseMode: PURCHASE_MODES.SINGLE_ITEM_FOCUS,
        focusItemId: created.id,
      });
    }

    await storage.createAuditLog(
      buildAuditLog({
        userId,
        itemId: created.id,
        eventType: created.status === ITEM_STATUSES.DRAFT ? 'item_draft_saved' : 'item_confirmed',
        detail: created.status === ITEM_STATUSES.DRAFT
          ? `Saved ${created.normalizedTitle} as a draft pending clarification`
          : created.finalApprovalRequired === false
            ? `Confirmed ${created.normalizedTitle} with ${created.paymentRail.toUpperCase()} rail and no final approval gate`
            : `Confirmed ${created.normalizedTitle}; policy can prepare it but the final cart still needs approval`,
        metadataJson: {
          sourceType: created.sourceType,
          executionMode: created.executionMode,
          finalApprovalRequired: created.finalApprovalRequired,
          finalApprovalStatus: created.finalApprovalStatus,
          clarificationStatus: created.clarificationStatus,
        },
      }),
    );

    const nextProfile = await storage.getProfile(userId);
    return c.json(serializeItemResponse({ item: created, profile: nextProfile, walletContext }), 201);
  });

  app.post('/api/wishlist/items/:id/focus', async (c) => {
    const userId = getUserId(c, defaultUserId);
    const { id } = c.req.param();
    const item = await storage.getWishlistItem(userId, id);

    if (!item) return c.json({ error: 'Item not found' }, 404);

    const body = await c.req.json().catch(() => ({}));
    const purchaseMode = body.purchaseMode || PURCHASE_MODES.SINGLE_ITEM_FOCUS;
    const profile = await storage.upsertProfile(userId, {
      purchaseMode,
      focusItemId: purchaseMode === PURCHASE_MODES.SINGLE_ITEM_FOCUS ? id : null,
    });

    await storage.createAuditLog(
      buildAuditLog({
        userId,
        itemId: id,
        eventType: 'focus_updated',
        detail: purchaseMode === PURCHASE_MODES.SINGLE_ITEM_FOCUS
          ? `Focused ${item.normalizedTitle} as the next purchase target`
          : 'Returned the wishlist to priority queue mode',
      }),
    );

    return c.json(profile);
  });

  app.post('/api/wishlist/items/:id/approve', async (c) => {
    const userId = getUserId(c, defaultUserId);
    const { id } = c.req.param();
    const body = await c.req.json().catch(() => ({}));
    const item = await storage.getWishlistItem(userId, id);

    if (!item) return c.json({ error: 'Item not found' }, 404);

    if (item.finalApprovalRequired === false) {
      const profile = await storage.getProfile(userId);
      const walletContext = await storage.getWalletContext(userId);
      return c.json(serializeItemResponse({ item, profile, walletContext }));
    }

    const requestedStatus = body.status === FINAL_APPROVAL_STATUSES.REJECTED || body.approved === false
      ? FINAL_APPROVAL_STATUSES.REJECTED
      : FINAL_APPROVAL_STATUSES.APPROVED;

    const updatedItem = await storage.updateWishlistItem(userId, id, {
      finalApprovalStatus: requestedStatus,
    });

    await storage.createAuditLog(
      buildAuditLog({
        userId,
        itemId: id,
        eventType: requestedStatus === FINAL_APPROVAL_STATUSES.APPROVED
          ? 'final_cart_approved'
          : 'final_cart_rejected',
        detail: requestedStatus === FINAL_APPROVAL_STATUSES.APPROVED
          ? `Approved the final cart for ${item.normalizedTitle}`
          : `Rejected the final cart for ${item.normalizedTitle}`,
        metadataJson: {
          executionMode: item.executionMode,
          approvalStatus: requestedStatus,
          note: body.note || null,
        },
      }),
    );

    if (requestedStatus === FINAL_APPROVAL_STATUSES.APPROVED) {
      await storage.createAgentJob(
        buildAgentJob({
          userId,
          itemId: id,
          jobType: 'evaluate_items',
          payloadJson: {
            reason: 'final_cart_approved',
          },
        }),
      );
    }

    const profile = await storage.getProfile(userId);
    const walletContext = await storage.getWalletContext(userId);
    return c.json(serializeItemResponse({ item: updatedItem, profile, walletContext }));
  });

  app.get('/api/wishlist/items/:id/execution', async (c) => {
    const userId = getUserId(c, defaultUserId);
    const { id } = c.req.param();
    const [item, profile, walletContext, purchaseAttempt] = await Promise.all([
      storage.getWishlistItem(userId, id),
      storage.getProfile(userId),
      storage.getWalletContext(userId),
      storage.getLatestPurchaseAttemptByItem?.(userId, id) ?? null,
    ]);

    if (!item) return c.json({ error: 'Item not found' }, 404);

    const serialized = serializeItemResponse({ item, profile, walletContext });
    return c.json({
      itemId: id,
      status: serialized.status,
      execution: serialized.execution,
      approval: serialized.approval,
      evaluation: serialized.evaluation,
      monitoring: serialized.monitoring,
      latestPurchaseAttempt: serializePurchaseAttemptSummary(purchaseAttempt),
    });
  });

  app.post('/api/wishlist/items/:id/execute', async (c) => {
    const userId = getUserId(c, defaultUserId);
    const { id } = c.req.param();
    const [item, profile, walletContext] = await Promise.all([
      storage.getWishlistItem(userId, id),
      storage.getProfile(userId),
      storage.getWalletContext(userId),
    ]);

    if (!item) return c.json({ error: 'Item not found' }, 404);

    const serialized = serializeItemResponse({ item, profile, walletContext });

    if (!serialized.execution.readiness.canQueueExecution) {
      return c.json({
        error: 'Item is not ready for execution',
        itemId: id,
        status: serialized.status,
        execution: serialized.execution,
        approval: serialized.approval,
        evaluation: serialized.evaluation,
      }, 409);
    }

    const existingAttemptJob = await storage.findOpenAgentJob?.(userId, {
      jobType: 'attempt_purchase',
      itemId: id,
    });

    if (existingAttemptJob) {
      await storage.createAuditLog(
        buildAuditLog({
          userId,
          itemId: id,
          eventType: 'execution_request_reused',
          detail: `Reused the in-flight execution request for ${item.normalizedTitle}`,
          metadataJson: {
            jobId: existingAttemptJob.id,
            purchaseAttemptId: existingAttemptJob.payloadJson?.purchaseAttemptId || null,
            executionMode: serialized.execution.mode,
            paymentRail: serialized.paymentRail,
          },
        }),
      );

      return c.json({
        queued: true,
        reused: true,
        itemId: id,
        job: {
          id: existingAttemptJob.id,
          jobType: existingAttemptJob.jobType,
          state: existingAttemptJob.state,
        },
        purchaseAttemptId: existingAttemptJob.payloadJson?.purchaseAttemptId || null,
        execution: serialized.execution,
      }, 202);
    }

    const job = buildAgentJob({
      userId,
      itemId: id,
      jobType: 'attempt_purchase',
      state: 'pending',
      payloadJson: {
        reason: 'manual_execute_request',
        executionMode: serialized.execution.mode,
        paymentRail: serialized.paymentRail,
      },
    });
    const purchaseAttempt = buildPurchaseAttempt({
      userId,
      itemId: id,
      jobId: job.id,
      attemptNumber: 1,
      state: 'queued',
      quotedPrice: item.currentPrice ?? item.targetPrice ?? item.fundingGoal ?? 0,
      paymentRail: item.paymentRail,
      merchant: item.merchant,
    });

    job.payloadJson = {
      ...job.payloadJson,
      purchaseAttemptId: purchaseAttempt.id,
    };

    await Promise.all([
      storage.createPurchaseAttempt(purchaseAttempt),
      storage.createAgentJob(job),
    ]);
    await storage.createAuditLog(
      buildAuditLog({
        userId,
        itemId: id,
        purchaseAttemptId: purchaseAttempt.id,
        eventType: 'execution_requested',
        detail: `Queued ${item.normalizedTitle} for purchase execution`,
        metadataJson: {
          jobId: job.id,
          purchaseAttemptId: purchaseAttempt.id,
          executionMode: serialized.execution.mode,
          paymentRail: serialized.paymentRail,
          paymentTargetUrl: serialized.paymentTargetUrl || null,
          fallbackProvider: serialized.fallbackProvider || null,
        },
      }),
    );

    return c.json({
      queued: true,
      itemId: id,
      job: {
        id: job.id,
        jobType: job.jobType,
        state: job.state,
      },
      purchaseAttemptId: purchaseAttempt.id,
      execution: serialized.execution,
    }, 202);
  });

  app.post('/api/wishlist/items/:id/fund', async (c) => {
    const userId = getUserId(c, defaultUserId);
    const { id } = c.req.param();
    const body = await c.req.json();
    const amount = toNumber(body.amount);

    if (!amount || amount <= 0) {
      return c.json({ error: 'A positive amount is required' }, 400);
    }

    const [item, walletContext] = await Promise.all([
      storage.getWishlistItem(userId, id),
      storage.getWalletContext(userId),
    ]);

    if (!item) return c.json({ error: 'Item not found' }, 404);
    const availableBalance = Number(walletContext.availableBalance || 0);
    if (availableBalance < amount) {
      return c.json({
        error: 'Not enough treasury balance is available to reserve this amount',
        reason: 'insufficient_treasury_balance',
        availableBalance,
        requestedAmount: amount,
        treasuryAsset: walletContext.treasuryAsset,
      }, 409);
    }

    const updatedItem = await storage.updateWishlistItem(userId, id, {
      fundedAmount: Number(item.fundedAmount || 0) + amount,
      reservedAmount: Number(item.reservedAmount || 0) + amount,
      status: item.status,
    });

    await storage.upsertWalletContext(userId, {
      lastKnownBalance: Number(walletContext.lastKnownBalance || 0),
      availableBalance: Number((availableBalance - amount).toFixed(6)),
      lastSyncedAt: new Date().toISOString(),
    });

    await storage.createFundingEvent({
      id: randomUUID(),
      userId,
      itemId: id,
      type: 'reserve',
      amount,
      asset: walletContext.treasuryAsset,
      txHash: null,
      provider: 'treasury',
      externalRef: null,
      metadataJson: {
        reservedForItemId: id,
        source: 'treasury_balance',
      },
      createdAt: new Date().toISOString(),
    });

    await storage.createAgentJob(
      buildAgentJob({
        userId,
        itemId: id,
        jobType: 'evaluate_items',
        payloadJson: {
          reason: 'funding_added',
          amount,
        },
      }),
    );

    await storage.createAuditLog(
      buildAuditLog({
        userId,
        itemId: id,
        eventType: 'funded',
        detail: `Reserved $${amount.toFixed(2)} in ${walletContext.treasuryAsset} from the treasury for ${item.normalizedTitle}`,
      }),
    );

    const profile = await storage.getProfile(userId);
    const nextWalletContext = await storage.getWalletContext(userId);
    return c.json(serializeItemResponse({ item: updatedItem, profile, walletContext: nextWalletContext }));
  });

  app.post('/api/treasury/fund', async (c) => {
    const userId = getUserId(c, defaultUserId);
    const body = await c.req.json().catch(() => ({}));
    const amount = toNumber(body.amount);

    if (!amount || amount <= 0) {
      return c.json({ error: 'A positive amount is required' }, 400);
    }

    const ensured = await ensureProvisionedWalletContext({
      storage,
      owsService,
      env,
      userId,
    });
    const { profile, walletContext } = ensured;

    const fundingIntent = buildFundingIntent({
      userId,
      shareSlug: profile.shareSlug,
      targetType: 'treasury',
      amount,
      asset: walletContext.treasuryAsset,
      provider: 'crypto',
      metadataJson: {
        intentSource: 'owner',
        fundingRail: 'crypto',
      },
    });

    await storage.createFundingIntent(fundingIntent);

    return c.json({
      id: fundingIntent.id,
      fundingStrategy: 'crypto_first',
      provisioningAvailable: ensured.provisioningAvailable,
      provisioned: ensured.provisioned || ensured.alreadyProvisioned,
      provider: fundingIntent.provider,
      status: fundingIntent.status,
      targetType: fundingIntent.targetType,
      amount: fundingIntent.amount,
      asset: fundingIntent.asset,
      depositInstructions: buildDepositInstructions({
        walletContext,
        amount,
        source: 'owner',
      }),
    }, 201);
  });

  app.post('/api/treasury/reconcile', async (c) => {
    const body = await c.req.json().catch(() => ({}));
    const fundingIntent = body.fundingIntentId
      ? await storage.getFundingIntentById(body.fundingIntentId)
      : (body.externalRef ? await storage.getFundingIntentByExternalRef(body.externalRef) : null);
    const userId = fundingIntent?.userId || explicitUserIdFromRequest(c);
    if (!userId) {
      return c.json({
        error: 'Could not resolve a target user for treasury reconciliation',
        reason: 'missing_user_resolution',
      }, 400);
    }

    const result = await reconcileTreasuryFunding({
      storage,
      owsService,
      userId,
      fundingIntent,
      body,
    });
    return c.json(result.body, result.status);
  });

  app.post('/api/integrations/allium/webhook', async (c) => {
    const rawBody = await c.req.text();
    const signatureCheck = verifyAlliumWebhook({
      env,
      headers: {
        'x-allium-webhook-secret': c.req.header('x-allium-webhook-secret'),
        'x-webhook-secret': c.req.header('x-webhook-secret'),
        authorization: c.req.header('authorization'),
      },
    });

    if (!signatureCheck.enforced && String(env.ALLIUM_ALLOW_INSECURE_WEBHOOKS || '').trim().toLowerCase() !== 'true') {
      return c.json({
        error: 'Allium webhook secret is not configured',
        reason: 'missing_webhook_secret_configuration',
      }, 412);
    }

    if (signatureCheck.enforced && !signatureCheck.valid) {
      return c.json({
        error: 'Invalid Allium webhook secret',
        reason: signatureCheck.reason,
      }, 401);
    }

    const payload = safeParseJson(rawBody);
    if (!payload) {
      return c.json({ error: 'Invalid JSON payload' }, 400);
    }

    const event = parseAlliumWebhookPayload(payload);
    if (!event.isDepositEvent) {
      return c.json({
        accepted: true,
        handled: false,
        reason: 'event_not_supported',
        eventType: event.eventType,
      }, 202);
    }

    const fundingIntent = event.fundingIntentId
      ? await storage.getFundingIntentById(event.fundingIntentId)
      : (event.externalRef ? await storage.getFundingIntentByExternalRef(event.externalRef) : null);
    const walletContextByAddress = !fundingIntent && event.fundingAddress
      ? await storage.getWalletContextByFundingAddress(event.fundingAddress)
      : null;
    const headerUserId = c.req.header('x-user-id') || c.req.header('x-demo-user-id') || null;
    const userId = fundingIntent?.userId || walletContextByAddress?.userId || event.userId || headerUserId;

    if (!userId) {
      return c.json({
        accepted: false,
        handled: false,
        error: 'Could not resolve a target user for the Allium event',
        reason: 'missing_user_resolution',
      }, 400);
    }

    const result = await reconcileTreasuryFunding({
      storage,
      owsService,
      userId,
      fundingIntent,
      body: {
        itemId: event.itemId,
        amount: event.amount,
        detectedBalance: event.detectedBalance,
        txHash: event.txHash,
        externalRef: event.externalRef,
        fundingAddress: event.fundingAddress,
        provider: 'allium',
        createdAt: event.createdAt,
        reconciledBy: 'allium_webhook',
        metadataJson: {
          eventType: event.eventType,
          alliumMetadata: event.metadata,
        },
      },
    });

    return c.json({
      accepted: true,
      handled: true,
      eventType: event.eventType,
      ...result.body,
    }, result.status);
  });

  app.post('/api/wishlist/items/:id/evaluate', async (c) => {
    const userId = getUserId(c, defaultUserId);
    const { id } = c.req.param();
    const item = await storage.getWishlistItem(userId, id);

    if (!item) return c.json({ error: 'Item not found' }, 404);

    const profile = await storage.getProfile(userId);
    const walletContext = await storage.getWalletContext(userId);
    const serialized = serializeItemResponse({ item, profile, walletContext });

    await storage.createAuditLog(
      buildAuditLog({
        userId,
        itemId: id,
        eventType: serialized.evaluation.approved ? 'policy_approved' : 'policy_denied',
        detail: serialized.evaluation.approved
          ? 'Item passed automated treasury guardrails and is eligible for auto-buy via x402/MPP'
          : `Denied: ${serialized.evaluation.reasons.join(', ')}`,
      }),
    );

    return c.json(serialized);
  });

  // Phase 1 monitoring contract: worker/manual refresh can persist source-link
  // price and availability checks here without changing the intake or purchase APIs.
  app.post('/api/wishlist/items/:id/monitoring', async (c) => {
    const userId = getUserId(c, defaultUserId);
    const { id } = c.req.param();
    const body = await c.req.json();
    const item = await storage.getWishlistItem(userId, id);

    if (!item) return c.json({ error: 'Item not found' }, 404);
    if (item.sourceType !== SOURCE_TYPES.LINK) {
      return c.json({ error: 'Monitoring is only supported for link-sourced items' }, 400);
    }

    const monitoringPatch = buildMonitoringPatch(body);
    const updated = await storage.updateWishlistItem(userId, id, monitoringPatch);

    await storage.createAuditLog(
      buildAuditLog({
        userId,
        itemId: id,
        eventType: 'source_monitoring_updated',
        detail: `Updated source monitoring state for ${item.normalizedTitle}`,
        metadataJson: {
          availabilityStatus: monitoringPatch.availabilityStatus,
          lastCheckedPrice: monitoringPatch.lastCheckedPrice,
        },
      }),
    );

    const profile = await storage.getProfile(userId);
    const walletContext = await storage.getWalletContext(userId);
    return c.json(serializeItemResponse({ item: updated, profile, walletContext }));
  });

  app.post('/api/public/wishlists/:shareSlug/funding-intents', async (c) => {
    const { shareSlug } = c.req.param();
    const profile = await storage.getProfileByShareSlug(shareSlug);

    if (!profile || profile.visibility !== VISIBILITY.PUBLIC) {
      return c.json({ error: 'Public wishlist not found' }, 404);
    }

    const body = await c.req.json();
    const amount = toNumber(body.amount);
    const targetType = body.targetType === 'item' ? 'item' : 'treasury';

    if (!amount || amount <= 0) {
      return c.json({ error: 'A positive amount is required' }, 400);
    }

    if (body.provider && body.provider !== 'crypto') {
      return c.json({ error: 'Only direct crypto funding is supported in this build' }, 422);
    }

    const ensured = await ensureProvisionedWalletContext({
      storage,
      owsService,
      env,
      userId: profile.userId,
    });
    const fundingProvider = resolveFundingProvider(body);
    const walletContext = ensured.walletContext;

    let item = null;
    if (targetType === 'item') {
      if (!body.itemId) {
        return c.json({ error: 'itemId is required when targetType is item' }, 400);
      }

      item = await storage.getWishlistItem(profile.userId, body.itemId);
      if (!item || ![ITEM_STATUSES.CONFIRMED, ITEM_STATUSES.PURCHASE_ELIGIBLE].includes(item.status)) {
        return c.json({ error: 'Gift target item is not available for public gifting' }, 404);
      }
    }

    const notificationPreferences = mergeNotificationPreferences(profile.notificationPreferences, {
      surpriseMode: body.surpriseMode,
      revealBehavior: body.revealBehavior,
    });

    const fundingIntent = buildFundingIntent({
      userId: profile.userId,
      shareSlug,
      itemId: item?.id || null,
      targetType,
      amount,
      asset: walletContext.treasuryAsset,
      provider: fundingProvider,
      giverName: body.giverName || null,
      giverMessage: body.giverMessage || null,
      anonymous: Boolean(body.anonymous),
      surpriseMode: Boolean(body.surpriseMode),
      revealBehavior: body.revealBehavior || notificationPreferences.revealBehavior,
      metadataJson: {
        intentSource: 'public_gift',
        fundingRail: fundingProvider,
      },
    });

    fundingIntent.externalRef = fundingIntent.id;
    fundingIntent.metadataJson = {
      ...fundingIntent.metadataJson,
      itemTitle: item?.normalizedTitle || null,
      cryptoDepositInstructions: buildDepositInstructions({
        walletContext,
        amount,
        shareSlug,
        item,
        source: 'public_gift',
      }),
    };

    await storage.createFundingIntent(fundingIntent);
    await storage.createAuditLog(
      buildAuditLog({
        userId: profile.userId,
        itemId: item?.id || null,
        eventType: 'public_funding_intent_created',
        detail: targetType === 'item'
          ? `Public gift intent created for ${item.normalizedTitle}`
          : 'Public treasury gift intent created',
        metadataJson: {
          amount,
          targetType,
          shareSlug,
          fundingProvider,
        },
      }),
    );

    return c.json({
      id: fundingIntent.id,
      fundingStrategy: 'crypto_first',
      provisioningAvailable: ensured.provisioningAvailable,
      provisioned: ensured.provisioned || ensured.alreadyProvisioned,
      status: fundingIntent.status,
      provider: fundingIntent.provider,
      targetType: fundingIntent.targetType,
      itemId: fundingIntent.itemId,
      amount: fundingIntent.amount,
      asset: fundingIntent.asset,
      depositInstructions: buildDepositInstructions({
        walletContext,
        amount,
        shareSlug,
        item,
        source: 'public_gift',
      }),
      notifications: {
        surpriseMode: fundingIntent.surpriseMode,
        revealBehavior: fundingIntent.revealBehavior,
      },
    }, 201);
  });

  return app;
}
