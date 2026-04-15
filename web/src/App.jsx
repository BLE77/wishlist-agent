import { useEffect, useMemo, useRef, useState } from 'react';
import './App.css';

function resolveApiBase() {
  const configured = String(import.meta.env.VITE_API_URL || '').trim();
  if (configured) return configured.replace(/\/$/, '');

  if (typeof window !== 'undefined') {
    const { hostname, origin } = window.location;
    if (hostname === 'localhost' || hostname === '127.0.0.1') {
      return 'http://localhost:8787';
    }

    if (hostname.endsWith('.railway.app')) {
      return origin.replace(/\/$/, '');
    }

    return null;
  }

  return 'http://localhost:8787';
}

const API_BASE = resolveApiBase();
const LOCAL_SCREENSHOT_ITEMS_KEY = 'wishlist-agent-local-screenshot-items';
const USER_ID_STORAGE_KEY = 'wishlist-agent-user-id';
const SESSION_TOKEN_STORAGE_KEY = 'wishlist-agent-session-token';

const DEFAULT_FORM = {
  sourceUrl: '',
  productType: 'physical',
  fundingGoal: 88,
  maxPrice: 90,
  size: '34',
  color: 'Blue',
  variantNote: '',
  priority: 1,
  executionMode: 'browser_checkout',
  paymentTargetUrl: '',
  fallbackProductId: '',
  fallbackRecipientId: '',
  fallbackSearchQuery: '',
  fallbackCountry: 'US',
};

const DEFAULT_PROFILE = {
  authWalletAddress: '',
  fullName: '',
  email: '',
  hasShippingAddress: false,
  shippingAddress: '',
  jeansSize: '34',
  shirtSize: 'L',
  shoeSize: '11',
  walletMode: 'OKX',
  treasuryAsset: 'USDC',
  purchaseMode: 'priority_queue',
  focusItemId: null,
  notificationsEnabled: true,
  notificationChannels: ['in_app', 'xmtp'],
  notificationChannel: 'xmtp',
  xmtpAddress: '',
  xmtpInboxId: '',
  phoneNumber: '',
  surpriseModeEnabled: false,
  shareSlug: 'wishlist-agent',
};

function normalizeWalletMode(value = '') {
  const normalized = String(value || '').trim().toUpperCase();
  if (!normalized) return DEFAULT_PROFILE.walletMode;
  return normalized === 'OKX' || normalized === 'OWS' ? normalized : DEFAULT_PROFILE.walletMode;
}

function normalizeProfile(profile = {}) {
  const notificationPreferences = profile.notificationPreferences || {};
  const channelMap = notificationPreferences.channels || {};
  const notificationChannels = [
    channelMap.inApp || channelMap.in_app ? 'in_app' : null,
    channelMap.xmtp ? 'xmtp' : null,
    channelMap.sms ? 'sms' : null,
    channelMap.push ? 'push' : null,
  ].filter(Boolean);
  const preferredChannel = notificationPreferences.primaryChannel || 'xmtp';

  return {
    ...DEFAULT_PROFILE,
    ...profile,
    authWalletAddress: profile.authWalletAddress || profile.auth_wallet_address || '',
    purchaseMode: profile.purchaseMode || profile.purchase_mode || 'priority_queue',
    focusItemId: profile.focusItemId ?? profile.focus_item_id ?? null,
    walletMode: normalizeWalletMode(profile.walletMode || profile.wallet_mode || DEFAULT_PROFILE.walletMode),
    treasuryAsset: profile.treasuryAsset || profile.treasury_asset || DEFAULT_PROFILE.treasuryAsset,
    notificationsEnabled: profile.notificationsEnabled
      ?? profile.notifications_enabled
      ?? notificationPreferences.enabled
      ?? true,
    notificationChannels: notificationChannels.length > 0 ? notificationChannels : DEFAULT_PROFILE.notificationChannels,
    notificationChannel: profile.notificationChannel || profile.notification_channel || preferredChannel,
    xmtpAddress: profile.xmtpAddress || notificationPreferences.xmtpAddress || '',
    xmtpInboxId: profile.xmtpInboxId || notificationPreferences.xmtpInboxId || '',
    phoneNumber: profile.phoneNumber || notificationPreferences.phoneNumber || '',
    surpriseModeEnabled: profile.surpriseModeEnabled
      ?? profile.surprise_mode_enabled
      ?? notificationPreferences.surpriseMode
      ?? false,
    shareSlug: profile.shareSlug || profile.share_slug || 'wishlist-agent',
  };
}

function sortByPriority(items) {
  return [...items].sort((left, right) => {
    const priorityDiff = Number(left.priority || 0) - Number(right.priority || 0);
    if (priorityDiff !== 0) return priorityDiff;
    return new Date(left.createdAt || 0).getTime() - new Date(right.createdAt || 0).getTime();
  });
}

function formatMoney(amount, currency = 'USD') {
  if (amount === null || amount === undefined || Number.isNaN(Number(amount))) return 'TBD';
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency,
    maximumFractionDigits: 2,
  }).format(Number(amount));
}

function filenameToTitle(filename = '') {
  return filename
    .replace(/\.[a-z0-9]+$/i, '')
    .replace(/[-_]+/g, ' ')
    .replace(/\b\w/g, (char) => char.toUpperCase())
    .trim();
}

function buildClarificationQuestions({ intakeMode, preview, profile }) {
  if (!preview) return [];

  const questions = [];
  const defaultSize = profile?.jeansSize || DEFAULT_PROFILE.jeansSize;

  if (intakeMode === 'screenshot' || !preview.normalizedTitle) {
    questions.push({
      id: 'variantNote',
      title: 'Which exact item should I save?',
      detail: 'Screenshots can hide the product title or SKU. Add the exact name or variant if you have it.',
    });
  }

  if (!preview.currentPrice) {
    questions.push({
      id: 'budget',
      title: 'What budget should I protect?',
      detail: 'I could not confirm the listing price. Set the reserve and max price before the agent can auto-buy.',
    });
  }

  if (!preview.detectedSize) {
    questions.push({
      id: 'size',
      title: 'Is the size right?',
      detail: `I prefilled ${defaultSize} from your profile. Change it if this item needs a different fit.`,
    });
  }

  if (!preview.detectedColor) {
    questions.push({
      id: 'color',
      title: 'What color or finish matters?',
      detail: 'If the exact variant matters, add the color now so the shopper agent does not guess.',
    });
  }

  return questions;
}

function loadLocalScreenshotItems() {
  if (typeof window === 'undefined') return [];

  try {
    const raw = window.localStorage.getItem(LOCAL_SCREENSHOT_ITEMS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveLocalScreenshotItems(items) {
  if (typeof window === 'undefined') return;
  window.localStorage.setItem(LOCAL_SCREENSHOT_ITEMS_KEY, JSON.stringify(items));
}

function loadStoredUserId() {
  if (typeof window === 'undefined') return null;
  return window.localStorage.getItem(USER_ID_STORAGE_KEY);
}

function loadStoredSessionToken() {
  if (typeof window === 'undefined') return null;
  return window.localStorage.getItem(SESSION_TOKEN_STORAGE_KEY);
}

function saveStoredUserId(userId) {
  if (typeof window === 'undefined' || !userId) return;
  window.localStorage.setItem(USER_ID_STORAGE_KEY, userId);
}

function saveStoredSessionToken(token) {
  if (typeof window === 'undefined' || !token) return;
  window.localStorage.setItem(SESSION_TOKEN_STORAGE_KEY, token);
}

function clearStoredSession() {
  if (typeof window === 'undefined') return;
  window.localStorage.removeItem(SESSION_TOKEN_STORAGE_KEY);
  window.localStorage.removeItem(USER_ID_STORAGE_KEY);
}

function deriveItemStatus(item) {
  if (item.status) return item.status;
  if (item.evaluation?.approved) return 'purchase_eligible';
  return 'confirmed';
}

function getStatusCopy(item) {
  const status = deriveItemStatus(item);

  switch (status) {
    case 'draft':
      return { label: 'Draft', detail: 'Still being prepared before confirmation.' };
    case 'clarification_needed':
      return { label: 'Clarification needed', detail: 'The assistant still needs one or two details before this item is confirmed.' };
    case 'purchase_eligible':
      return { label: 'Purchase eligible', detail: 'Confirmed and currently passing policy checks.' };
    case 'confirmed':
    default:
      return { label: 'Confirmed', detail: 'Saved and waiting for funding and policy alignment.' };
  }
}

function getNotificationChannelLabel(channel = '') {
  if (channel === 'xmtp') return 'XMTP';
  if (channel === 'sms') return 'SMS';
  if (channel === 'push') return 'Push';
  return 'In-app';
}

function getChainDisplayLabel(chainId = '') {
  const normalized = String(chainId || '').trim().toLowerCase();

  if (!normalized) return 'configured network';
  if (normalized === 'xlayer' || normalized === 'okb' || normalized === 'okx' || normalized === 'eip155:196') return 'X Layer';
  if (normalized === 'base' || normalized === 'base:mainnet' || normalized === 'eip155:8453') return 'Base';
  if (normalized.startsWith('xrpl:')) return 'XRPL';
  if (normalized.startsWith('solana:')) return 'Solana';
  if (normalized.startsWith('eip155:')) return 'EVM network';
  return chainId || 'configured network';
}

function hasInjectedWallet() {
  return typeof window !== 'undefined' && typeof window.ethereum?.request === 'function';
}

function shortenWalletAddress(address = '') {
  if (!address || address.length < 12) return address;
  return `${address.slice(0, 6)}...${address.slice(-4)}`;
}

function getExecutionMode(item = {}) {
  if (item.executionMode || item.execution_mode) {
    return item.executionMode || item.execution_mode;
  }

  if (item.paymentRail === 'manual') return 'manual_checkout_required';
  if ((item.paymentRail === 'mpp' || item.paymentRail === 'browser') && item.fallbackProductType === 'prepaid_card' && item.sourceUrl) {
    return 'browser_checkout';
  }
  if (item.paymentRail === 'mpp' && item.fallbackProductType === 'prepaid_card') return 'prepaid_card_fallback';
  if (item.paymentRail === 'mpp' && item.fallbackProductType === 'venmo') return 'venmo_payout_fallback';
  if (item.paymentRail === 'mpp' && item.fallbackProductType === 'paypal') return 'paypal_payout_fallback';
  if (item.paymentRail === 'mpp') return 'gift_card_fallback';
  if (item.paymentRail === 'x402') return 'x402_direct';
  return 'manual_checkout_required';
}

function getExecutionModeCopy(item = {}) {
  const mode = getExecutionMode(item);
  const paymentRail = String(item.paymentRail || '').toLowerCase();

  if (mode === 'x402_direct') {
    return {
      label: 'x402 spend',
      detail: item.paymentTargetUrl
        ? 'Live x402 target attached. The worker can attempt machine-payable spend on X Layer or another supported EVM network after approval.'
        : 'x402 is the intended spend rail, but the target URL is still missing.',
    };
  }

  if (mode === 'browser_checkout') {
    return {
      label: 'Autonomous browser checkout',
      detail: 'The worker can procure a prepaid card on X Layer, open the merchant site, and attempt a full browser checkout on supported stores.',
    };
  }

  if (mode === 'manual_checkout_required' || paymentRail === 'manual') {
    return {
      label: 'Manual checkout',
      detail: 'A human must complete checkout for this item. The worker will not try to auto-spend it.',
    };
  }

  if (mode === 'prepaid_card_fallback') {
    return {
      label: 'Laso prepaid fallback',
      detail: 'The worker can procure a prepaid card through Laso when the treasury runs on X Layer or another supported x402 network.',
    };
  }

  if (mode === 'venmo_payout_fallback') {
    return {
      label: 'Laso Venmo payout',
      detail: 'The worker can queue a Venmo payout through Laso when the treasury runs on X Layer or another supported x402 network.',
    };
  }

  if (mode === 'paypal_payout_fallback') {
    return {
      label: 'Laso PayPal payout',
      detail: 'The worker can queue a PayPal payout through Laso when the treasury runs on X Layer or another supported x402 network.',
    };
  }

  if (mode === 'gift_card_fallback' || paymentRail === 'mpp' || paymentRail === 'gift_card') {
    return {
      label: 'Laso gift-card fallback',
      detail: 'The worker can procure a merchant gift card through Laso when x402 checkout is not available on X Layer or another supported network.',
    };
  }

  return {
    label: String(mode || 'Execution pending'),
    detail: 'The item will use the current execution path defined by the backend.',
  };
}

function getFinalApprovalCopy(item = {}) {
  const required = Boolean(item.finalApprovalRequired ?? item.final_approval_required ?? (getExecutionMode(item) === 'x402_direct'));
  const status = String(item.finalApprovalStatus || item.final_approval_status || 'pending').toLowerCase();

  let label = 'Approval pending';
  let detail = 'Final cart approval has not been granted yet.';

  if (!required) {
    label = 'Approval not required';
    detail = 'This item can keep moving without a final cart approval step.';
  } else if (status === 'approved') {
    label = 'Approval granted';
    detail = 'The cart approval gate is open for this item.';
  } else if (status === 'rejected') {
    label = 'Approval rejected';
    detail = 'Final approval was denied, so the worker should stay paused.';
  } else if (status === 'needs_review' || status === 'review') {
    label = 'Needs review';
    detail = 'The cart is waiting on a final human check before execution.';
  }

  return {
    required,
    status,
    label,
    detail,
  };
}

function getVisibilityCopy(profile = {}) {
  const channel = profile.notificationChannel || profile.notification_channel || 'xmtp';

  return {
    owner: 'Private dashboard',
    public: profile.visibility === 'public' ? 'Shareable gift page' : 'Public page hidden',
    notifications: profile.notificationsEnabled ? 'Live now: in-app feed' : 'Notifications off',
    notificationModel: profile.notificationsEnabled ? 'Modeled: XMTP, SMS, push' : 'Modeled channels paused',
    notificationSelected: `Selected: ${getNotificationChannelLabel(channel)}`,
    surpriseMode: profile.surpriseModeEnabled ? 'Surprise mode on' : 'Surprise mode off',
  };
}

function isNotificationLog(log = {}) {
  const eventType = String(log.eventType || '');
  return eventType.includes('notification')
    || eventType === 'treasury_funding_reconciled'
    || eventType === 'purchase_succeeded'
    || eventType === 'policy_denied';
}

function isExecutionLog(log = {}) {
  const eventType = String(log.eventType || '');
  return eventType === 'execution_requested'
    || eventType.startsWith('purchase_')
    || eventType.endsWith('_fallback_procured');
}

function getLogMetadata(log = {}) {
  return log.metadataJson || log.metadata || {};
}

function getExecutionStateCopy(item = {}) {
  const state = String(item.execution?.readiness?.state || '').toLowerCase();

  if (state === 'ready') {
    return {
      label: 'Ready to execute',
      detail: 'Policy, wallet, and approval gates are all open. The worker can attempt the configured execution route now.',
    };
  }

  if (state === 'awaiting_final_approval') {
    return {
      label: 'Waiting on approval',
      detail: 'The final cart approval gate is still closed for this item.',
    };
  }

  if (state === 'missing_payment_target') {
    return {
      label: 'Missing x402 target',
      detail: 'The item is set to direct x402 spend, but it still needs the machine-payable target URL.',
    };
  }

  if (state === 'manual_checkout_only') {
    return {
      label: 'Manual checkout only',
      detail: 'This item still needs a human checkout path or a fallback instrument before it can move automatically.',
    };
  }

  if (state === 'blocked_by_policy') {
    return {
      label: 'Blocked by policy',
      detail: 'Funding, size, merchant, or payment requirements are still failing the policy check.',
    };
  }

  if (state === 'wallet_not_ready') {
    return {
      label: 'Treasury not ready',
      detail: 'The treasury wallet or scoped agent credential is still missing for this item.',
    };
  }

  if (state === 'blocked_unsupported_network') {
    return {
      label: 'Unsupported spend network',
      detail: 'This item needs the X Layer treasury rail before the worker can use x402 or the fallback path.',
    };
  }

  return {
    label: 'Execution pending',
    detail: 'The backend is still deciding whether this item can move forward automatically.',
  };
}

function buildLatestExecutionEventByItem(auditLogs = []) {
  const map = new Map();

  for (const log of auditLogs) {
    if (!log?.itemId || map.has(log.itemId) || !isExecutionLog(log)) continue;
    map.set(log.itemId, log);
  }

  return map;
}

function getExecutionActivityCopy(log = {}) {
  if (!log?.eventType) return null;

  const metadata = getLogMetadata(log);
  const result = metadata.result || {};
  const artifact = result.artifact || {};
  const resolvedProduct = result.resolvedProduct || {};

  if (log.eventType === 'gift_card_fallback_procured') {
    const lines = [
      resolvedProduct.name ? `Gift card: ${resolvedProduct.name}` : null,
      artifact.amount ? `Amount: ${formatMoney(artifact.amount, artifact.currency || 'USD')}` : null,
      artifact.redemptionCodePreview ? `Code preview: ${artifact.redemptionCodePreview}` : null,
      artifact.redemptionUrlHost ? `Redeem at: ${artifact.redemptionUrlHost}` : null,
    ].filter(Boolean);

    return {
      label: 'Gift card ready',
      detail: log.detail || 'The worker procured a gift card fallback for this item.',
      lines,
    };
  }

  if (log.eventType === 'prepaid_card_fallback_procured') {
    const cardSummary = artifact.cardSummary || {};
    const expiry = [cardSummary.expMonth, cardSummary.expYear].filter(Boolean).join('/');
    const lines = [
      artifact.usdAmount ? `Load amount: ${formatMoney(artifact.usdAmount, 'USD')}` : null,
      cardSummary.last4 ? `Card ending: ${cardSummary.last4}` : null,
      cardSummary.availableBalance !== undefined && cardSummary.availableBalance !== null
        ? `Available balance: ${formatMoney(cardSummary.availableBalance, 'USD')}`
        : null,
      expiry ? `Expires: ${expiry}` : null,
    ].filter(Boolean);

    return {
      label: 'Prepaid card ready',
      detail: log.detail || 'The worker procured a prepaid fallback for this item.',
      lines,
    };
  }

  if (log.eventType === 'purchase_succeeded') {
    return {
      label: 'Purchase succeeded',
      detail: log.detail || 'The purchase completed successfully.',
      lines: [],
    };
  }

  if (log.eventType === 'execution_requested') {
    return {
      label: 'Execution queued',
      detail: log.detail || 'The item has been queued for execution.',
      lines: [],
    };
  }

  return {
    label: String(log.eventType || 'Execution update').replace(/_/g, ' '),
    detail: log.detail || 'The backend recorded a new execution event for this item.',
    lines: [],
  };
}

function getPurchaseAttemptCopy(attempt = {}) {
  if (!attempt?.state) return null;

  const state = String(attempt.state || '').toLowerCase();
  const lines = [
    attempt.paymentRail ? `Rail: ${attempt.paymentRail}` : null,
    attempt.merchant ? `Merchant: ${attempt.merchant}` : null,
    attempt.quotedPrice !== null && attempt.quotedPrice !== undefined
      ? `Quoted: ${formatMoney(attempt.quotedPrice)}`
      : null,
  ].filter(Boolean);

  if (state === 'awaiting_onchain_funds') {
    return {
      label: 'Waiting for onchain funds',
      detail: attempt.errorDetail || 'The selected spend path needs confirmed onchain funds before the worker can continue.',
      lines,
    };
  }

  if (state === 'queued' || state === 'evaluating' || state === 'payment_pending') {
    return {
      label: 'Execution in progress',
      detail: attempt.errorDetail || 'The worker has an execution attempt in flight for this item.',
      lines,
    };
  }

  if (state === 'succeeded') {
    return {
      label: 'Execution succeeded',
      detail: attempt.errorDetail || 'The latest execution attempt completed successfully.',
      lines,
    };
  }

  if (state === 'policy_denied') {
    return {
      label: 'Blocked by policy',
      detail: attempt.errorDetail || 'The latest execution attempt was denied by policy.',
      lines,
    };
  }

  if (state === 'failed' || state === 'retryable') {
    return {
      label: 'Execution failed',
      detail: attempt.errorDetail || 'The latest execution attempt failed.',
      lines,
    };
  }

  return {
    label: String(state || 'Execution update').replace(/_/g, ' '),
    detail: attempt.errorDetail || 'The latest execution attempt updated its state.',
    lines,
  };
}

function getRouteState() {
  if (typeof window === 'undefined') {
    return { isPublic: false, shareSlug: 'wishlist-agent' };
  }

  const url = new URL(window.location.href);
  const pathMatch = window.location.pathname.match(/^\/wishlist\/([^/]+)$/);
  const shareSlug = pathMatch?.[1] || url.searchParams.get('share') || 'wishlist-agent';

  return {
    isPublic: url.searchParams.get('view') === 'share' || Boolean(pathMatch),
    shareSlug,
  };
}

function getFundingReturnState() {
  if (typeof window === 'undefined') return null;

  const url = new URL(window.location.href);
  const fundingIntentId = url.searchParams.get('fundingIntentId');

  if (!fundingIntentId) return null;

  return {
    fundingIntentId,
    transactionStatus: url.searchParams.get('transactionStatus') || url.searchParams.get('status') || null,
    transactionId: url.searchParams.get('transactionId') || null,
  };
}

function buildFundingReturnMessage(returnState) {
  if (!returnState?.fundingIntentId) return '';

  const normalized = String(returnState.transactionStatus || '').toLowerCase();

  if (normalized === 'completed') {
    return 'The funding flow returned a completed checkout. The treasury will update as soon as the confirmation lands.';
  }

  if (normalized) {
    return `The funding flow returned with status "${normalized}". The funding intent is still being reconciled.`;
  }

  return 'The funding flow returned to the wishlist. Funding is still being reconciled.';
}

function formatTreasuryAddress(address) {
  if (!address) return 'Treasury address pending';
  if (address.length <= 18) return address;
  return `${address.slice(0, 10)}…${address.slice(-6)}`;
}

function deriveFallbackSearchQuery(preview = {}) {
  const merchant = String(preview.merchant || '').trim().toLowerCase();
  if (merchant) {
    const merchantParts = merchant.split('.').filter(Boolean).filter((segment) => segment !== 'www');
    if (merchantParts.length > 0) {
      return merchantParts[0];
    }
  }

  const title = String(preview.normalizedTitle || preview.title || '').trim();
  return title || '';
}

function resolvePreviewExecutionMode(preview = {}, current = {}) {
  if (preview.paymentTargetUrl) return 'x402_direct';

  if (preview.productType !== 'digital' && preview.sourceUrl) {
    return 'browser_checkout';
  }

  const fallbackQuery = String(
    current.fallbackSearchQuery
    || preview.fallbackSearchQuery
    || deriveFallbackSearchQuery(preview),
  ).trim();

  return fallbackQuery ? 'gift_card_fallback' : 'manual_checkout_required';
}

function buildExecutionPayload(form) {
  const fallbackSearchQuery = String(form.fallbackSearchQuery || '').trim();
  const executionMode = form.executionMode
    || (String(form.paymentTargetUrl || '').trim()
      ? 'x402_direct'
      : (form.sourceUrl && form.productType !== 'digital'
        ? 'browser_checkout'
        : (fallbackSearchQuery ? 'gift_card_fallback' : 'manual_checkout_required')));
  const usesLaso = [
    'browser_checkout',
    'gift_card_fallback',
    'prepaid_card_fallback',
    'venmo_payout_fallback',
    'paypal_payout_fallback',
  ].includes(executionMode);

  return {
    ...form,
    executionMode,
    paymentRail: executionMode === 'x402_direct'
      ? 'x402'
      : executionMode === 'manual_checkout_required'
        ? 'manual'
        : 'mpp',
    paymentTargetUrl: executionMode === 'x402_direct' ? String(form.paymentTargetUrl || '').trim() : '',
    fallbackProvider: usesLaso ? 'laso' : null,
    fallbackProductType: executionMode === 'browser_checkout'
      ? 'prepaid_card'
      : executionMode === 'gift_card_fallback'
      ? 'gift_card'
      : executionMode === 'prepaid_card_fallback'
        ? 'prepaid_card'
        : executionMode === 'venmo_payout_fallback'
          ? 'venmo'
          : executionMode === 'paypal_payout_fallback'
            ? 'paypal'
        : null,
    fallbackProductId: executionMode === 'venmo_payout_fallback' || executionMode === 'paypal_payout_fallback'
      ? String(form.fallbackRecipientId || '').trim()
      : usesLaso
        ? String(form.fallbackProductId || '').trim()
        : null,
    fallbackSearchQuery: executionMode === 'gift_card_fallback'
      ? fallbackSearchQuery
      : null,
    fallbackCountry: usesLaso ? String(form.fallbackCountry || 'US').trim().toUpperCase() : null,
  };
}

function getSpendRailCopy(treasuryContext, treasuryIntegration = null) {
  const executionState = treasuryIntegration?.executionState || null;
  const chainId = String(treasuryContext?.chainId || '').toLowerCase();
  const chainLabel = getChainDisplayLabel(chainId);

  if (executionState === 'provisioning_pending') {
    return {
      label: 'Spend path pending',
      detail: 'The treasury wallet is still provisioning, so live spend is not armed yet.',
    };
  }

  if (executionState === 'blocked_unsupported_network') {
    return {
      label: 'Treasury live, x402 blocked',
      detail: 'This treasury rail works for funding and policy, but live x402 spend is armed around the X Layer execution path for this build.',
    };
  }

  if (executionState === 'worker_session_pending') {
    return {
      label: 'Worker session pending',
      detail: 'The treasury exists, but the worker still needs a live OnchainOS session before autonomous spend is armed.',
    };
  }

  if (executionState === 'compatible_requires_item_target' || executionState === 'compatible_but_adapter_stubbed') {
    return {
      label: 'x402-compatible network',
      detail: `This treasury network can support live x402 spend on ${chainLabel}. Add an x402 payment target URL on the item before the worker can execute it.`,
    };
  }

  if (!chainId) {
    return {
      label: 'Spend path pending',
      detail: 'The spend rail will be confirmed after wallet provisioning finishes.',
    };
  }

  if (chainId.startsWith('xrpl:')) {
    return {
      label: 'Treasury live, x402 blocked',
      detail: 'This treasury network is outside the current live x402 execution scope.',
    };
  }

  if (chainId === 'eip155:196' || chainId.startsWith('xlayer:') || chainId === 'eip155:8453' || chainId.startsWith('base:')) {
    return {
      label: 'x402-compatible network',
      detail: `This treasury network can support live x402 spend on ${chainLabel}. Add an x402 payment target URL on the item before the worker can execute it.`,
    };
  }

  return {
    label: 'Spend path constrained',
    detail: 'This treasury network is outside the current live x402 execution scope.',
  };
}

function getTreasuryActionSteps({
  treasuryContext,
  treasuryIntegration,
  awaitingFundsCount = 0,
}) {
  const treasuryAsset = treasuryContext?.treasuryAsset || 'crypto';
  const chainId = treasuryContext?.chainId || 'the configured network';
  const chainLabel = getChainDisplayLabel(chainId);
  const executionState = treasuryIntegration?.executionState || null;

  if (!treasuryContext?.fundingAddress) {
    return [
      'Wait for wallet provisioning to finish before sharing the treasury address.',
      'Once the address appears, send funds directly into the treasury wallet.',
      'Reconcile the confirmed deposit so the worker can use the balance snapshot.',
    ];
  }

  if (executionState === 'blocked_unsupported_network') {
    return [
      'Switch the treasury to USDC on X Layer so the live spend path is on a supported execution network.',
      'Fund the new X Layer treasury address with real USDC.',
      'Reconcile the deposit, then approve and execute the item again.',
    ];
  }

  if (executionState === 'worker_session_pending') {
    return [
      'Keep the current treasury address and funding rail; the wallet context is already there.',
      'Finish the worker-side OnchainOS login so the managed shopper can actually sign spend requests.',
      'Once the worker session is live, re-run execution and the existing treasury balance can be used.',
    ];
  }

  if (executionState === 'compatible_requires_item_target' || executionState === 'compatible_but_adapter_stubbed') {
    const waitingMessage = awaitingFundsCount > 0
      ? `${awaitingFundsCount} queued item${awaitingFundsCount === 1 ? ' is' : 's are'} already waiting on confirmed treasury funds.`
      : 'The queue is ready to react once funds land and the item has a direct target or fallback configured.';

    return [
      `Send real ${treasuryAsset} on ${chainLabel} to the treasury address shown here.`,
      'Use “Reconcile treasury deposit” after the transfer confirms so the live balance snapshot updates immediately.',
      waitingMessage,
    ];
  }

  return [
    `Fund the treasury with ${treasuryAsset} on ${chainLabel}.`,
    'Reconcile the deposit so the worker sees the balance that actually landed.',
    'Approve the final cart and re-run execution when the item is ready.',
  ];
}

function TreasuryDepositCard({
  treasuryContext,
  treasuryIntegration,
  headline,
  message,
  items = [],
  onCopyTreasuryAddress,
  onSwitchToSupportedTreasury = null,
  switchingTreasury = false,
}) {
  const treasuryAddress = treasuryContext?.fundingAddress || null;
  const chainId = treasuryContext?.chainId || 'network pending';
  const treasuryAsset = treasuryContext?.treasuryAsset || 'crypto';
  const depositReady = Boolean(treasuryAddress);
  const spendRailCopy = getSpendRailCopy(treasuryContext, treasuryIntegration);
  const awaitingFundsCount = Array.isArray(items)
    ? items.filter((item) => {
        const attemptState = String(
          item?.latestPurchaseAttempt?.state
            || item?.latest_purchase_attempt?.state
            || '',
        ).toLowerCase();
        return attemptState === 'awaiting_onchain_funds';
      }).length
    : 0;
  const treasuryActionSteps = getTreasuryActionSteps({
    treasuryContext,
    treasuryIntegration,
    awaitingFundsCount,
  });
  const canSwitchToSupportedTreasury = treasuryIntegration?.executionState === 'blocked_unsupported_network'
    && typeof onSwitchToSupportedTreasury === 'function';

  return (
    <section className="deposit-panel">
      <div className="panel-heading">
        <div>
          <p className="section-kicker">Direct deposit</p>
          <h2>{headline}</h2>
        </div>
        <p className="subtle-copy">{message}</p>
      </div>
      <div className="deposit-card">
        <div className="deposit-meta">
          <div className="summary-chip">
            <span>Asset</span>
            <strong>{treasuryAsset}</strong>
          </div>
          <div className="summary-chip">
            <span>Network</span>
            <strong>{getChainDisplayLabel(chainId)}</strong>
          </div>
        </div>
        <div className="deposit-status">
          <div className="summary-chip">
            <span>Wallet state</span>
            <strong>{depositReady ? 'Ready for deposits' : 'Waiting on provisioning'}</strong>
          </div>
          <div className="summary-chip">
            <span>Funding path</span>
            <strong>Direct crypto only</strong>
          </div>
          <div className="summary-chip">
            <span>Execution rail</span>
            <strong>{spendRailCopy.label}</strong>
          </div>
          <div className="summary-chip">
            <span>Queued for funds</span>
            <strong>{awaitingFundsCount > 0 ? `${awaitingFundsCount} item${awaitingFundsCount === 1 ? '' : 's'}` : 'None'}</strong>
          </div>
        </div>
        <div className="deposit-address">
          <span>Treasury address</span>
          <code>{treasuryAddress || 'Pending wallet configuration'}</code>
        </div>
        <div className="deposit-actions">
          <button
            type="button"
            className="secondary"
            onClick={() => onCopyTreasuryAddress(treasuryAddress)}
            disabled={!treasuryAddress}
          >
            Copy treasury address
          </button>
          {canSwitchToSupportedTreasury && (
            <button
              type="button"
              onClick={onSwitchToSupportedTreasury}
              disabled={switchingTreasury}
            >
              {switchingTreasury ? 'Switching treasury...' : 'Switch to USDC / X Layer'}
            </button>
          )}
          <p className="helper-copy">
            {treasuryAddress
              ? `Send ${treasuryAsset} directly to this treasury address. The worker reads the treasury balance, then evaluates the queue.`
              : 'The treasury address is not configured yet, so the direct deposit flow cannot be completed.'}
          </p>
          <p className="helper-copy">{spendRailCopy.detail}</p>
          <div className="action-steps">
            <span>Next steps</span>
            {treasuryActionSteps.map((step, index) => (
              <p key={`${treasuryAsset}-${index}`} className="inline-note">{index + 1}. {step}</p>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}

function buildShareUrl(shareSlug) {
  if (typeof window === 'undefined') return `?view=share&share=${shareSlug}`;
  const url = new URL(window.location.href);
  url.searchParams.set('view', 'share');
  url.searchParams.set('share', shareSlug);
  return url.toString();
}

function PublicWishlistView({ profile, items, shareSlug, onFund, busyAction, shareMessage, treasuryContext, onCopyTreasuryAddress }) {
  const publicItems = sortByPriority(
    items.filter((item) => !['draft', 'clarification_needed'].includes(deriveItemStatus(item))),
  );
  const highlightedItem = publicItems[0] || null;
  const treasuryTarget = publicItems.reduce((sum, item) => sum + Number(item.fundingGoal || 0), 0);
  const treasuryReserved = publicItems.reduce((sum, item) => sum + Number(item.fundedAmount || 0), 0);
  const treasuryReady = Boolean(treasuryContext?.fundingAddress);
  const visibilityCopy = getVisibilityCopy(profile);

  return (
    <div className="storefront-shell shell-public">
      <section className="storefront-hero">
        <div className="hero-copy">
          <p className="eyebrow">Shareable wishlist</p>
          <h1>{profile.fullName ? `${profile.fullName}'s wishlist` : 'Gift this wishlist'}</h1>
          <p className="lede">
            A mobile-friendly storefront for gifting. Pick a specific item to help finish first, or send crypto straight into the treasury.
          </p>
        </div>
        <div className="storefront-summary">
          <div className="summary-chip">
            <span>Priority order</span>
            <strong>{highlightedItem ? highlightedItem.normalizedTitle : 'No items shared yet'}</strong>
          </div>
          <div className="summary-chip">
            <span>Wishlist funding progress</span>
            <strong>{formatMoney(treasuryReserved)} of {formatMoney(treasuryTarget)}</strong>
          </div>
          <div className="summary-chip">
            <span>Funding path</span>
            <strong>Crypto-first</strong>
          </div>
          <div className="summary-chip">
            <span>Treasury state</span>
            <strong>{treasuryReady ? 'Ready for deposits' : 'Wallet provisioning pending'}</strong>
          </div>
          <button
            type="button"
            className="gift-link primary"
            onClick={() => onFund({ shareSlug, targetType: 'treasury' })}
            disabled={busyAction === 'public-funding' || !treasuryReady}
          >
            {treasuryReady ? 'Send crypto to the treasury' : 'Treasury wallet pending'}
          </button>
        </div>
      </section>

      <TreasuryDepositCard
        treasuryContext={treasuryContext}
        headline="Direct crypto funding"
        message={treasuryReady
          ? 'Gifters can support the next item or top up the treasury without onboarding friction. The visible path is direct crypto deposit.'
          : 'The treasury wallet is still provisioning, so the visible path is queued but not yet ready for deposits.'}
        onCopyTreasuryAddress={onCopyTreasuryAddress}
      />

      <section className="storefront-trust">
        <article className="trust-card">
          <span className="section-kicker">What gifters see</span>
          <strong>Item cards, progress, and easy funding choices.</strong>
          <p>Public visitors can send crypto to a specific item or top up the treasury without getting access to the owner dashboard. If the treasury wallet is still provisioning, the page says so plainly.</p>
        </article>
        <article className="trust-card">
          <span className="section-kicker">What stays private</span>
          <strong>{visibilityCopy.owner}</strong>
          <p>Sizes, preferences, and owner-only controls stay in the private app unless the owner chooses to reveal them.</p>
        </article>
        <article className="trust-card">
          <span className="section-kicker">Surprise behavior</span>
          <strong>{visibilityCopy.surpriseMode}</strong>
          <p>Use surprise mode when the owner wants gifting to feel clean while keeping fulfillment details quieter.</p>
        </article>
        <article className="trust-card">
          <span className="section-kicker">How gifts settle</span>
          <strong>Deposit to treasury, then reconcile in-app.</strong>
          <p>The gift lands as crypto in the wallet first. The owner sees the state in the app, and the worker can act once the treasury balance is real.</p>
        </article>
      </section>

      <section className="storefront-list">
        {shareMessage && (
          <div className="panel">
            <p className="helper-copy">{shareMessage}</p>
          </div>
        )}
        {publicItems.map((item) => {
          const reserveShortfall = Math.max(Number(item.fundingGoal || 0) - Number(item.fundedAmount || 0), 0);
          const completion = item.fundingGoal ? Math.min((Number(item.fundedAmount || 0) / Number(item.fundingGoal)) * 100, 100) : 0;
          const statusCopy = getStatusCopy(item);

          return (
            <article key={item.id} className="gift-card">
              {item.imageUrl ? (
                <img src={item.imageUrl} alt={item.normalizedTitle} />
              ) : (
                <div className="image-fallback">Gift pick</div>
              )}
              <div className="gift-copy">
                <div className="card-topline">
                  <span>Priority #{item.priority}</span>
                  <span>{statusCopy.label}</span>
                </div>
                <h2>{item.normalizedTitle}</h2>
                <p>{item.merchant}</p>
                <div className="gift-progress">
                  <div className="progress-meta">
                    <span>{formatMoney(item.fundedAmount)} funded</span>
                    <span>{formatMoney(reserveShortfall)} remaining</span>
                  </div>
                  <div className="progress-track">
                    <div className="progress-fill" style={{ width: `${completion}%` }} />
                  </div>
                </div>
                <div className="gift-actions">
                  <button
                    type="button"
                    className="gift-link primary"
                    onClick={() => onFund({ shareSlug, targetType: 'item', itemId: item.id, itemTitle: item.normalizedTitle })}
                    disabled={busyAction === 'public-funding'}
                  >
                    Send crypto to this item
                  </button>
                  <button
                    type="button"
                    className="gift-link secondary-link"
                    onClick={() => onFund({ shareSlug, targetType: 'treasury' })}
                    disabled={busyAction === 'public-funding'}
                  >
                    Send crypto to the treasury
                  </button>
                </div>
                <p className="gift-note">
                  {profile.notificationsEnabled
                    ? 'The owner can be notified when this crypto gift lands or the item is purchased.'
                    : 'Notifications are off, so the crypto gift stays quiet until the owner checks the dashboard.'}
                </p>
              </div>
            </article>
          );
        })}
        {publicItems.length === 0 && (
          <div className="panel">
            <p className="empty">No confirmed wishlist items are public yet.</p>
          </div>
        )}
      </section>
    </div>
  );
}

async function request(path, options = {}, { includeUser = true } = {}) {
  if (!API_BASE) {
    throw new Error('VITE_API_URL is required for this web deployment.');
  }

  const headers = new Headers(options.headers || {});
  if (!headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  if (includeUser) {
    const sessionToken = loadStoredSessionToken();
    if (sessionToken) {
      headers.set('Authorization', `Bearer ${sessionToken}`);
    } else {
      const userId = loadStoredUserId();
      if (userId) {
        headers.set('x-user-id', userId);
      }
    }
  }

  const response = await fetch(`${API_BASE}${path}`, {
    headers,
    ...options,
  });

  if (!response.ok) {
    if (response.status === 401 && includeUser) {
      clearStoredSession();
    }
    const error = await response.json().catch(() => ({ error: 'Request failed' }));
    const message = error.error || 'Request failed';
    const wrapped = new Error(message);
    wrapped.status = response.status;
    throw wrapped;
  }

  return response.json();
}

async function requestWithFallback(primaryPath, fallbackPath, options = {}, requestOptions = {}) {
  try {
    return await request(primaryPath, options, requestOptions);
  } catch (error) {
    if (!fallbackPath || ![404, 405].includes(error.status)) {
      throw error;
    }
  }

  return request(fallbackPath, options, requestOptions);
}

export default function App() {
  const [profile, setProfile] = useState(null);
  const [items, setItems] = useState([]);
  const [auditLogs, setAuditLogs] = useState([]);
  const [form, setForm] = useState(DEFAULT_FORM);
  const [preview, setPreview] = useState(null);
  const [intakeMode, setIntakeMode] = useState('link');
  const [screenshotPreviewUrl, setScreenshotPreviewUrl] = useState('');
  const [screenshotName, setScreenshotName] = useState('');
  const [localScreenshotItems, setLocalScreenshotItems] = useState(() => loadLocalScreenshotItems());
  const [fundAmounts, setFundAmounts] = useState({});
  const [reconcileForm, setReconcileForm] = useState({ amount: '', txHash: '' });
  const [error, setError] = useState('');
  const [busyAction, setBusyAction] = useState('');
  const [routeState] = useState(() => getRouteState());
  const [fundingReturn] = useState(() => getFundingReturnState());
  const [shareMessage, setShareMessage] = useState('');
  const [systemHealth, setSystemHealth] = useState(null);
  const [authRequired, setAuthRequired] = useState(() => !routeState.isPublic && !loadStoredSessionToken());
  const [pendingWalletSave, setPendingWalletSave] = useState(null);
  const reconcilePanelRef = useRef(null);
  const importPanelRef = useRef(null);
  const visibilityCopy = useMemo(() => getVisibilityCopy(profile || {}), [profile]);
  const walletConnected = Boolean(profile?.authWalletAddress);

  async function load() {
    if (!routeState.isPublic) {
      const existingSessionToken = loadStoredSessionToken();
      if (existingSessionToken) {
        try {
          const session = await request('/api/session');
          saveStoredUserId(session.userId);
          if (session.session?.token) {
            saveStoredSessionToken(session.session.token);
          }
          setAuthRequired(false);
        } catch (error) {
          if (error.status !== 401) {
            throw error;
          }
          setAuthRequired(true);
        }
      }

      if (!loadStoredSessionToken()) {
        const healthData = await request('/health', {}, { includeUser: false }).catch(() => null);
        setSystemHealth(healthData);
        setProfile(normalizeProfile(DEFAULT_PROFILE));
        setItems([]);
        setAuditLogs([]);
        setAuthRequired(true);
        return;
      }
    }

    const healthPromise = request('/health', {}, { includeUser: !routeState.isPublic }).catch(() => null);

    if (routeState.isPublic) {
      const [publicWishlist, healthData] = await Promise.all([
        request(`/api/public/wishlists/${encodeURIComponent(routeState.shareSlug)}`, {}, { includeUser: false }),
        healthPromise,
      ]);

      setSystemHealth({
        ...(healthData || {}),
        walletContext: publicWishlist.profile?.walletContext || null,
        integrations: {
          ...(healthData?.integrations || {}),
          treasury: publicWishlist.treasuryIntegration || null,
        },
      });
      setProfile(normalizeProfile(publicWishlist.profile || {}));
      setItems(sortByPriority(publicWishlist.items || []));
      setAuditLogs([]);
      return;
    }

    const [profileData, itemsData, auditData, healthData] = await Promise.all([
      request('/api/profile'),
      request('/api/wishlist/items'),
      request('/api/audit'),
      healthPromise,
    ]);

    setSystemHealth(healthData);
    setProfile(normalizeProfile(profileData));
    setItems(sortByPriority(itemsData));
    setAuditLogs(auditData);
    setAuthRequired(false);
  }

  useEffect(() => {
    load().catch((err) => setError(err.message));
  }, [routeState.isPublic, routeState.shareSlug]);

  useEffect(() => {
    if (typeof window === 'undefined') return undefined;

    const intervalId = window.setInterval(() => {
      load().catch(() => {});
    }, routeState.isPublic ? 30000 : 20000);

    return () => window.clearInterval(intervalId);
  }, [routeState.isPublic, routeState.shareSlug]);

  useEffect(() => {
    const message = buildFundingReturnMessage(fundingReturn);
    if (message) {
      setShareMessage(message);
    }
  }, [fundingReturn]);

  async function persistConfirmedItem(submission) {
    try {
      await request('/api/wishlist/items', {
        method: 'POST',
        body: JSON.stringify(submission),
      });

      setPendingWalletSave(null);
      setPreview(null);
      setForm(DEFAULT_FORM);
      setIntakeMode('link');
      setScreenshotPreviewUrl('');
      setScreenshotName('');
      await load();
      return true;
    } catch (err) {
      if (intakeMode === 'screenshot') {
        const localItem = {
          id: `local-${Date.now()}`,
          sourceType: 'screenshot',
          localOnly: true,
          status: 'confirmed',
          normalizedTitle: form.variantNote || preview?.normalizedTitle || 'Screenshot item',
          imageUrl: screenshotPreviewUrl,
          merchant: preview?.merchant || 'Needs merchant confirmation',
          currentPrice: preview?.currentPrice ?? null,
          fundingGoal: form.fundingGoal,
          fundedAmount: 0,
          maxPrice: form.maxPrice,
          priority: form.priority,
          paymentRail: submission.paymentRail,
          executionMode: submission.executionMode,
          fallbackProvider: submission.fallbackProvider,
          fallbackProductType: submission.fallbackProductType,
          fallbackProductId: submission.fallbackProductId,
          fallbackSearchQuery: submission.fallbackSearchQuery,
          fallbackCountry: submission.fallbackCountry,
          paymentTargetUrl: submission.paymentTargetUrl,
          treasuryAsset: profile.treasuryAsset,
          createdAt: new Date().toISOString(),
          evaluation: {
            approved: false,
            reasons: ['screenshot_backend_sync_pending'],
          },
          syncNote: 'Saved locally. Backend screenshot intake is the next integration step before the worker can act on this item.',
        };

        const nextLocalItems = sortByPriority([localItem, ...localScreenshotItems]);
        setLocalScreenshotItems(nextLocalItems);
        saveLocalScreenshotItems(nextLocalItems);
        setPendingWalletSave(null);
        setPreview(null);
        setForm(DEFAULT_FORM);
        setIntakeMode('link');
        setScreenshotPreviewUrl('');
        setScreenshotName('');
        setError('Screenshot item saved locally. Backend screenshot sync is not live yet, so the worker will ignore it for now.');
        return false;
      }

      setError(err.message);
      return false;
    }
  }

  async function handleWalletLogin(pendingSubmission = null) {
    if (!hasInjectedWallet()) {
      setError('Install or unlock an injected OKX-compatible wallet to sign in.');
      return;
    }

    setBusyAction('wallet-auth');
    setError('');

    try {
      const accounts = await window.ethereum.request({ method: 'eth_requestAccounts' });
      const walletAddress = accounts?.[0];

      if (!walletAddress) {
        throw new Error('No wallet address was returned by the provider.');
      }

      const challenge = await request('/api/auth/wallet/challenge', {
        method: 'POST',
        body: JSON.stringify({ address: walletAddress }),
      });

      const signature = await window.ethereum.request({
        method: 'personal_sign',
        params: [challenge.message, walletAddress],
      });

      const verified = await request('/api/auth/wallet/verify', {
        method: 'POST',
        body: JSON.stringify({
          address: walletAddress,
          signature,
          challengeToken: challenge.challengeToken,
        }),
      });

      saveStoredUserId(verified.userId);
      if (verified.session?.token) {
        saveStoredSessionToken(verified.session.token);
      }

      setAuthRequired(false);
      setProfile(normalizeProfile(verified.profile || {}));
      const signedInCopy = `Signed in with ${shortenWalletAddress(verified.auth?.walletAddress || walletAddress)}.`;

      if (pendingSubmission) {
        setShareMessage(`${signedInCopy} Saving your first wishlist item now.`);
        const saved = await persistConfirmedItem(pendingSubmission);
        if (saved) {
          setShareMessage(`${signedInCopy} Your first item is now on the wishlist.`);
        }
        return;
      }

      setShareMessage(signedInCopy);
      await load();
    } catch (err) {
      setError(err.message || 'Wallet sign-in failed');
    } finally {
      setBusyAction('');
    }
  }

  function handleLogout() {
    clearStoredSession();
    setAuthRequired(true);
    setProfile(normalizeProfile(DEFAULT_PROFILE));
    setItems([]);
    setAuditLogs([]);
    setShareMessage('Signed out of the current owner session.');
    window.setTimeout(() => {
      window.location.reload();
    }, 50);
  }

  const sortedItems = useMemo(() => sortByPriority(items), [items]);
  const mergedItems = useMemo(() => sortByPriority([...localScreenshotItems, ...items]), [items, localScreenshotItems]);

  const topPriority = useMemo(() => mergedItems[0] || null, [mergedItems]);
  const focusedItem = useMemo(() => {
    if (!profile?.focusItemId) return null;
    return mergedItems.find((item) => item.id === profile.focusItemId) || null;
  }, [profile?.focusItemId, mergedItems]);
  const nextItem = profile?.purchaseMode === 'single_item_focus' ? focusedItem : topPriority;
  const notificationLogs = useMemo(() => {
    return auditLogs.filter(isNotificationLog).slice(0, 8);
  }, [auditLogs]);
  const latestExecutionEventByItem = useMemo(() => buildLatestExecutionEventByItem(auditLogs), [auditLogs]);
  const totalReserved = useMemo(() => {
    return items.reduce((sum, item) => sum + Number(item.fundedAmount || 0), 0);
  }, [items]);
  const nextShortfall = nextItem ? Math.max(Number(nextItem.fundingGoal || 0) - Number(nextItem.fundedAmount || 0), 0) : 0;
  const nextExecutionMode = nextItem ? getExecutionModeCopy(nextItem) : null;
  const nextApprovalCopy = nextItem ? getFinalApprovalCopy(nextItem) : null;
  const clarificationQuestions = useMemo(() => {
    return buildClarificationQuestions({ intakeMode, preview, profile });
  }, [intakeMode, preview, profile]);
  const treasuryContext = routeState.isPublic
    ? profile?.walletContext || null
    : systemHealth?.walletContext || null;
  const treasuryIntegration = systemHealth?.integrations?.treasury || null;

  async function handleProfileSave(event) {
    event.preventDefault();
    setError('');
    setBusyAction('profile');

    try {
      const primaryChannel = profile.notificationChannel || 'xmtp';
      const notificationChannels = Array.from(new Set([
        'in_app',
        ...(profile.notificationsEnabled ? [primaryChannel] : []),
      ]));

      await request('/api/profile', {
        method: 'POST',
        body: JSON.stringify({
          ...profile,
          notificationChannels,
          notificationPreferences: {
            enabled: profile.notificationsEnabled,
            funding: profile.notificationsEnabled,
            purchase: profile.notificationsEnabled,
            itemStatus: profile.notificationsEnabled,
            surpriseMode: profile.surpriseModeEnabled,
            revealBehavior: profile.surpriseModeEnabled ? 'manual_reveal' : 'after_purchase',
            primaryChannel,
            channels: {
              inApp: true,
              xmtp: notificationChannels.includes('xmtp'),
              sms: notificationChannels.includes('sms'),
              push: notificationChannels.includes('push'),
            },
            xmtpAddress: profile.xmtpAddress || null,
            xmtpInboxId: profile.xmtpInboxId || null,
            phoneNumber: profile.phoneNumber || null,
            pushEnabled: notificationChannels.includes('push'),
            smsEnabled: notificationChannels.includes('sms'),
            inAppEnabled: true,
          },
        }),
      });
      await load();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusyAction('');
    }
  }

  async function handlePreview(event) {
    event?.preventDefault?.();
    setError('');
    setBusyAction('preview');

    try {
      if (intakeMode === 'screenshot') {
        if (!screenshotPreviewUrl) {
          throw new Error('Add a screenshot first so I can ask the right follow-up questions.');
        }

        const generatedTitle = form.variantNote || filenameToTitle(screenshotName) || 'Screenshot intake';
        const screenshotPreview = {
          merchant: null,
          normalizedTitle: generatedTitle,
          currentPrice: null,
          imageUrl: screenshotPreviewUrl,
          currency: 'USD',
          detectedSize: null,
          detectedColor: null,
          sourceType: 'screenshot',
        };

        setPreview(screenshotPreview);
        setForm((current) => ({
          ...current,
          size: current.size || profile.jeansSize,
          color: current.color || 'Blue',
          variantNote: current.variantNote || generatedTitle,
        }));
        return;
      }

      const previewData = await requestWithFallback(
        '/api/wishlist/items/preview',
        '/api/wishlist/items/import',
        {
          method: 'POST',
          body: JSON.stringify({ sourceUrl: form.sourceUrl }),
        },
        {
          includeUser: Boolean(loadStoredSessionToken()),
        },
      );

      setPreview(previewData);
      setForm((current) => {
        const nextFallbackSearchQuery = String(
          current.fallbackSearchQuery
          || previewData.fallbackSearchQuery
          || deriveFallbackSearchQuery(previewData),
        ).trim();

        return {
          ...current,
          size: previewData.detectedSize || current.size || profile.jeansSize,
          color: previewData.detectedColor || current.color || 'Blue',
          fundingGoal: previewData.currentPrice ?? current.fundingGoal,
          maxPrice: previewData.currentPrice ?? current.maxPrice,
          productType: previewData.productType || current.productType || 'physical',
          executionMode: resolvePreviewExecutionMode(
            {
              ...previewData,
              fallbackSearchQuery: nextFallbackSearchQuery,
            },
            current,
          ),
          paymentTargetUrl: previewData.paymentTargetUrl || '',
          fallbackSearchQuery: nextFallbackSearchQuery,
        };
      });
    } catch (err) {
      setError(err.message);
    } finally {
      setBusyAction('');
    }
  }

  async function handleConfirmImport(event) {
    event.preventDefault();
    setError('');
    setBusyAction('import');

    try {
      const submission = buildExecutionPayload(form);
      const hasSession = Boolean(loadStoredSessionToken());

      if (!hasSession) {
        setPendingWalletSave(submission);
        setShareMessage('Preview looks good. Connect your OKX wallet now to save the first item and open the private dashboard.');
        await handleWalletLogin(submission);
        return;
      }

      await persistConfirmedItem(submission);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusyAction('');
    }
  }

  async function handlePublicFunding({ shareSlug, targetType, itemId = null, itemTitle = null }) {
    const amountInput = window.prompt(
      targetType === 'item'
        ? `How much should go toward ${itemTitle || 'this item'}?`
        : 'How much should go to the treasury?',
      targetType === 'item' ? '25' : '50',
    );

    if (amountInput === null) return;

    const amount = Number(amountInput);
    if (!Number.isFinite(amount) || amount <= 0) {
      setError('Enter a valid positive USD amount.');
      return;
    }

    setError('');
    setShareMessage('');
    setBusyAction('public-funding');

    try {
      const response = await request(`/api/public/wishlists/${encodeURIComponent(shareSlug)}/funding-intents`, {
        method: 'POST',
        body: JSON.stringify({
          targetType,
          itemId,
          amount,
        }),
      });

      const instructionsAddress = response?.depositInstructions?.fundingAddress || treasuryContext?.fundingAddress;
      setShareMessage(instructionsAddress
        ? `Funding recorded. Send crypto directly to the treasury address below: ${formatTreasuryAddress(instructionsAddress)}`
        : 'Funding recorded. The treasury address will appear once wallet provisioning is available.');
    } catch (err) {
      setError(err.message);
    } finally {
      setBusyAction('');
    }
  }

  async function handleCopyTreasuryAddress(address) {
    if (!address) {
      setError('Treasury address is not available yet.');
      return;
    }

    try {
      await navigator.clipboard.writeText(address);
      setShareMessage('Treasury address copied.');
    } catch {
      setShareMessage('Copy failed. The treasury address is visible on screen for manual copy.');
    }
  }

  async function handleFocus(itemId) {
    const nextProfile = normalizeProfile({
      ...profile,
      purchaseMode: 'single_item_focus',
      focusItemId: itemId,
    });

    setError('');
    setBusyAction(`focus:${itemId}`);

    try {
      await requestWithFallback(
        `/api/wishlist/items/${itemId}/focus`,
        '/api/profile',
        {
          method: 'POST',
          body: JSON.stringify({ focusItemId: itemId, purchaseMode: 'single_item_focus' }),
        },
      );
      setProfile(nextProfile);
      await load();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusyAction('');
    }
  }

  async function handleFund(itemId) {
    setError('');
    setBusyAction(`fund:${itemId}`);

    try {
      await request(`/api/wishlist/items/${itemId}/fund`, {
        method: 'POST',
        body: JSON.stringify({ amount: Number(fundAmounts[itemId] || 0) }),
      });
      await load();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusyAction('');
    }
  }

  async function handleEvaluate(itemId) {
    setError('');
    setBusyAction(`evaluate:${itemId}`);

    try {
      await request(`/api/wishlist/items/${itemId}/evaluate`, { method: 'POST' });
      await load();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusyAction('');
    }
  }

  async function handleApprove(itemId) {
    setError('');
    setBusyAction(`approve:${itemId}`);

    try {
      await request(`/api/wishlist/items/${itemId}/approve`, { method: 'POST' });
      await load();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusyAction('');
    }
  }

  async function handleExecute(itemId, itemTitle) {
    setError('');
    setBusyAction(`execute:${itemId}`);

    try {
      await request(`/api/wishlist/items/${itemId}/execute`, { method: 'POST' });
      setShareMessage(`Execution queued for ${itemTitle}.`);
      await load();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusyAction('');
    }
  }

  function handleSourceUrlChange(value) {
    setForm((current) => ({ ...current, sourceUrl: value }));
    if (preview) setPreview(null);
  }

  function handleIntakeModeChange(nextMode) {
    setIntakeMode(nextMode);
    setPreview(null);
    setError('');
  }

  function handleScreenshotChange(event) {
    const file = event.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = () => {
      setScreenshotPreviewUrl(String(reader.result || ''));
      setScreenshotName(file.name);
    };
    reader.readAsDataURL(file);
  }

  function resetPreview() {
    setPreview(null);
  }

  async function handleCopyShareLink() {
    const shareUrl = buildShareUrl(profile.shareSlug);

    try {
      await navigator.clipboard.writeText(shareUrl);
      setShareMessage('Share link copied.');
    } catch {
      setShareMessage('Copy failed. Open the public view and copy the URL directly.');
    }
  }

  async function handleReconcileTreasury(event) {
    event.preventDefault();
    setError('');
    setBusyAction('reconcile-treasury');

    try {
      const amount = Number(reconcileForm.amount || 0);
      if (!(amount > 0)) {
        throw new Error('Enter the amount of crypto that actually landed in the treasury.');
      }

      const response = await request('/api/treasury/reconcile', {
        method: 'POST',
        body: JSON.stringify({
          amount,
          txHash: String(reconcileForm.txHash || '').trim() || null,
          provider: 'crypto',
          reconciledBy: 'owner_dashboard',
        }),
      });

      setShareMessage(
        response?.walletContext?.availableBalance !== undefined
          ? `Treasury reconciled. Available balance is now ${formatMoney(response.walletContext.availableBalance)}.`
          : 'Treasury reconciled.',
      );
      setReconcileForm({ amount: '', txHash: '' });
      await load();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusyAction('');
    }
  }

  async function handleSwitchToSupportedTreasury() {
    setError('');
    setBusyAction('switch-treasury');

    try {
      const response = await request('/api/profile', {
        method: 'POST',
        body: JSON.stringify({
          treasuryAsset: 'USDC',
          provisionWallet: true,
        }),
      });
      setProfile(normalizeProfile(response));
      const nextFundingAddress = response?.walletContext?.fundingAddress || null;
      setShareMessage(
        nextFundingAddress
          ? `Treasury switched to USDC on X Layer. Fund ${formatTreasuryAddress(nextFundingAddress)} with real USDC, then reconcile the deposit.`
          : 'Treasury is switching to USDC on X Layer so live x402-compatible execution can be armed.',
      );
      await load();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusyAction('');
    }
  }

  function handleJumpToReconcile() {
    reconcilePanelRef.current?.scrollIntoView({
      behavior: 'smooth',
      block: 'start',
    });
    setShareMessage('Record the confirmed deposit in the reconcile panel so the worker can retry the queued execution.');
  }

  function handleJumpToImport() {
    importPanelRef.current?.scrollIntoView({
      behavior: 'smooth',
      block: 'start',
    });
    setShareMessage('Paste the product link or upload a screenshot in the import flow to add the next item.');
  }

  function renderImportPanel({ guestMode = false } = {}) {
    const clarificationQuestions = buildClarificationQuestions({ intakeMode, preview, profile });
    const saveRequiresWallet = guestMode && !walletConnected;
    const showLinkIntake = guestMode || intakeMode === 'link';
    const confirmLabel = busyAction === 'wallet-auth'
      ? 'Connecting wallet...'
      : saveRequiresWallet
        ? 'Connect wallet to save'
        : clarificationQuestions.length > 0
          ? 'Save to WANT!'
          : guestMode
            ? 'Save to WANT!'
            : 'Save item';

    return (
      <section ref={importPanelRef} className="panel">
        <div className="panel-heading">
          <div>
            <p className="section-kicker">{guestMode ? 'Paste to start' : 'Add an item'}</p>
            <h2>{guestMode ? 'Drop in the first thing you want' : 'Preview the item, then save it'}</h2>
          </div>
          <p className="subtle-copy">
            {guestMode
              ? 'Paste one real product link. We will turn it into a clean preview, ask only what is missing, and leave wallet sign-in until the save step.'
              : 'Start from a real product link, check the details that matter, and save the item when it looks right.'}
          </p>
        </div>
        <form className="stack" onSubmit={preview ? handleConfirmImport : handlePreview}>
          <div className="intake-header">
            <div>
              <strong>{guestMode ? 'Paste a product link' : 'Start with a product link'}</strong>
              <p className="helper-copy">
                {guestMode
                  ? 'Use the real product page when you have it. The first preview works before login.'
                  : 'Start from a real product link whenever you can. Screenshot intake stays available as a fallback when the listing URL is missing.'}
              </p>
            </div>
            {!guestMode && (
              <div className="mode-grid intake-grid">
                <button
                  type="button"
                  className={`mode-option ${intakeMode === 'link' ? 'mode-option-active' : ''}`}
                  onClick={() => handleIntakeModeChange('link')}
                >
                  <span className="mode-title">Product link</span>
                  <span className="mode-copy">Best when you have the listing URL.</span>
                </button>
                <button
                  type="button"
                  className={`mode-option ${intakeMode === 'screenshot' ? 'mode-option-active' : ''}`}
                  onClick={() => handleIntakeModeChange('screenshot')}
                >
                  <span className="mode-title">Screenshot</span>
                  <span className="mode-copy">Fallback when the listing URL is unavailable.</span>
                </button>
              </div>
            )}
          </div>

          {guestMode && (
            <div className="inline-note">
              {pendingWalletSave
                ? 'Your first item is ready. Connect your wallet now to save it and open your private dashboard.'
                : 'No sign-in wall here. Paste the link, preview it, and connect your wallet only when you want to save it.'}
            </div>
          )}

          {showLinkIntake ? (
            <label>
              Product URL
              <input
                placeholder="https://merchant.com/product"
                value={form.sourceUrl}
                onChange={(event) => handleSourceUrlChange(event.target.value)}
              />
            </label>
          ) : (
            <div className="uploader">
              <div className="uploader-copy">
                <strong>Drop in a screenshot</strong>
                <p className="helper-copy">
                  The screenshot flow is lightweight for now. I will use your image plus a couple quick clarifications before saving.
                </p>
              </div>
              <label className="upload-button">
                <span>{screenshotName || 'Choose screenshot'}</span>
                <input type="file" accept="image/*" capture="environment" onChange={handleScreenshotChange} />
              </label>
              {screenshotPreviewUrl && (
                <article className="preview-card preview-card-inline">
                  <img src={screenshotPreviewUrl} alt={screenshotName || 'Wishlist screenshot'} />
                  <div className="preview-copy">
                    <div className="card-topline">
                      <span>Screenshot intake</span>
                      <span>{screenshotName || 'Image attached'}</span>
                    </div>
                    <h3>{form.variantNote || 'I will ask a few follow-ups before saving this.'}</h3>
                    <p>This keeps intake moving when a product link is unavailable.</p>
                  </div>
                </article>
              )}
            </div>
          )}

          {!preview && (
            <button
              type="submit"
              disabled={(showLinkIntake ? !form.sourceUrl : !screenshotPreviewUrl) || busyAction === 'preview'}
            >
              {busyAction === 'preview' ? 'Scraping preview...' : 'Preview item'}
            </button>
          )}

          {preview && (
            <>
              <article className="preview-card">
                {preview.imageUrl ? (
                  <img src={preview.imageUrl} alt={preview.normalizedTitle || preview.title || 'Wishlist preview'} />
                ) : (
                  <div className="image-fallback">Preview</div>
                )}
                <div className="preview-copy">
                  <div className="card-topline">
                    <span>{preview.merchant || 'merchant pending'}</span>
                    <span>{formatMoney(preview.currentPrice, preview.currency || 'USD')}</span>
                  </div>
                  <h3>{preview.normalizedTitle || preview.title || 'Untitled item'}</h3>
                  <p>
                    Preview ready. We pulled the title, merchant, and current price. Check the size, color, and budget that matter before saving it.
                  </p>
                  {preview.assistantNotes && (
                    <p>{preview.assistantNotes}</p>
                  )}
                </div>
              </article>

              {saveRequiresWallet && (
                <div className="inline-note">
                  This is still just a preview. Connect your wallet only after you confirm the item details and choose to save it.
                </div>
              )}

              {clarificationQuestions.length > 0 && (
                <div className="clarification-panel">
                  <div className="panel-heading">
                    <div>
                      <h3>A few quick questions</h3>
                    </div>
                    <p className="subtle-copy">Only answer the details that matter for this item.</p>
                  </div>
                  <div className="clarification-list">
                    {clarificationQuestions.map((question) => (
                      <article key={question.id} className="clarification-card">
                        <strong>{question.title}</strong>
                        <p>{question.detail}</p>
                      </article>
                    ))}
                  </div>
                </div>
              )}

              {clarificationQuestions.some((question) => question.id === 'variantNote') && (
                <label>
                  Exact item or variant
                  <input
                    placeholder="Black denim 34 / SKU 1128 / low-top suede"
                    value={form.variantNote}
                    onChange={(event) => setForm({ ...form, variantNote: event.target.value })}
                  />
                </label>
              )}

              <div className="row">
                <label>
                  Size
                  <input value={form.size} onChange={(event) => setForm({ ...form, size: event.target.value })} />
                </label>
                <label>
                  Color
                  <input value={form.color} onChange={(event) => setForm({ ...form, color: event.target.value })} />
                </label>
              </div>

              <div className="row">
                <label>
                  Budget
                  <input
                    type="number"
                    value={form.fundingGoal}
                    onChange={(event) => {
                      const nextBudget = Number(event.target.value);
                      setForm({ ...form, fundingGoal: nextBudget, maxPrice: nextBudget });
                    }}
                  />
                </label>
                <label>
                  Merchant
                  <input value={preview.merchant || ''} readOnly />
                </label>
              </div>

              <div className="button-row">
                <button type="submit" disabled={busyAction === 'import' || busyAction === 'wallet-auth'}>
                  {busyAction === 'import' ? 'Saving item...' : confirmLabel}
                </button>
                <button type="button" className="secondary" onClick={resetPreview}>
                  Cancel preview
                </button>
              </div>
            </>
          )}
        </form>
      </section>
    );
  }

  if (!profile) return <div className="shell"><p>Loading WANT!...</p></div>;

  if (routeState.isPublic) {
    return (
      <PublicWishlistView
        profile={profile}
        items={mergedItems}
        shareSlug={routeState.shareSlug || profile.shareSlug}
        onFund={handlePublicFunding}
        busyAction={busyAction}
        shareMessage={shareMessage}
        treasuryContext={treasuryContext}
        onCopyTreasuryAddress={handleCopyTreasuryAddress}
      />
    );
  }

  if (authRequired) {
    const walletCtaLabel = busyAction === 'wallet-auth'
      ? 'Connecting wallet...'
      : walletConnected
        ? 'Reconnect OKX wallet'
        : 'Connect OKX wallet';

    return (
      <div className="shell shell-auth shell-auth-landing">
        <nav className="landing-nav">
          <div className="brand-lockup">
            <span className="brand-kicker">Personal shopper</span>
            <strong>WANT!</strong>
          </div>
          <div className="landing-nav-links">
            <a className="nav-link-anchor" href={buildShareUrl(profile?.shareSlug || DEFAULT_PROFILE.shareSlug)}>Gift page</a>
          </div>
          <div className="landing-nav-actions">
            <button type="button" className="nav-link-button nav-link-button-quiet" onClick={handleJumpToImport}>Paste link</button>
            <button type="button" className="nav-signin" onClick={() => handleWalletLogin()} disabled={busyAction === 'wallet-auth'}>
              {walletCtaLabel}
            </button>
          </div>
        </nav>

        <section className="hero hero-auth landing-hero">
          <div className="hero-copy hero-copy-auth landing-copy">
            <p className="section-kicker">Crypto personal shopper</p>
            <h1>Paste what you WANT!</h1>
            <p className="auth-display">Paste first. Wallet later.</p>
            <p className="lede">
              Start with one real product link. WANT! pulls the title, price, and merchant, asks only the missing details, and waits for wallet sign-in until you decide to save the item.
            </p>
            <form className="hero-paste-row" onSubmit={handlePreview}>
              <input
                className="hero-paste-input"
                placeholder="Paste a product link"
                value={form.sourceUrl}
                onChange={(event) => handleSourceUrlChange(event.target.value)}
              />
              <button type="submit" disabled={!form.sourceUrl || busyAction === 'preview'}>
                {busyAction === 'preview' ? 'Loading...' : 'Preview item'}
              </button>
            </form>
            <div className="hero-actions landing-actions">
              <button type="button" className="secondary" onClick={() => handleWalletLogin()} disabled={busyAction === 'wallet-auth'}>
                {walletCtaLabel}
              </button>
              <a className="gift-link secondary-link" href={buildShareUrl(profile?.shareSlug || DEFAULT_PROFILE.shareSlug)}>
                View gift page
              </a>
            </div>
            <p className="auth-inline-note">
              Your wallet is only for identity. Sign in with OKX whenever you want to save the first item. The shopper wallet and payment rails stay behind the scenes.
            </p>
          </div>
          <aside className="hero-card landing-note-card">
            <p className="section-kicker">What WANT! does</p>
            <h2>The AI cleans up the item before you ever log in.</h2>
            <div className="landing-note-list">
              <div className="landing-note-item">
                <strong>Pull the basics</strong>
                <p>Title, merchant, image, and live price come in from the link first.</p>
              </div>
              <div className="landing-note-item">
                <strong>Ask only what is missing</strong>
                <p>Usually size, color, or the budget ceiling. Nothing extra.</p>
              </div>
              <div className="landing-note-item">
                <strong>Save when you are ready</strong>
                <p>The wallet step only happens when you decide this item belongs on your list.</p>
              </div>
            </div>
            <p className="landing-note-foot">The gift page can still stay public for anyone funding the list.</p>
          </aside>
        </section>

        {error && <div className="error-banner">{error}</div>}

        {renderImportPanel({ guestMode: true })}

        <footer className="landing-footer">
          <div className="landing-footer-links"><span>Support</span><span>Privacy</span><span>Terms</span></div>
        </footer>
      </div>
    );
  }

  return (
    <div className="shell shell-owner">
      <section className="landing-strip landing-strip-owner">
        <div className="hero-copy">
          <p className="eyebrow">Owner dashboard</p>
          <h1>Everything behind your WANT! list.</h1>
          <p className="lede">
            Save the items you want, review what the shopper found, and approve the final buy when it is ready.
          </p>
          <div className="hero-actions">
            <button type="button" onClick={handleJumpToImport}>WANT!</button>
            <a className="gift-link secondary-link" href={buildShareUrl(profile.shareSlug)}>
              Open public page
            </a>
          </div>
        </div>
        <div className="hero-card landing-note-card landing-note-card-owner">
          <p className="section-kicker">Private tools</p>
          <h2>Preview, approve, and keep the public page separate.</h2>
          <p className="lede">
            The owner view is for saving items, checking readiness, and giving the final buy approval. The public page stays simple for gifting.
          </p>
        </div>
      </section>

      <header className="hero hero-owner">
        <div className="hero-copy">
          <p className="eyebrow">Private owner view</p>
          <h1>Your private shopper view</h1>
          <p className="lede">
            Fund one treasury wallet in {profile.treasuryAsset}. The active path is direct crypto funding. Then the shopper agent either follows your focus item or works the queue from highest priority down.
          </p>
          <div className="hero-pills">
            <span className="pill">Crypto deposit -&gt; treasury wallet</span>
            <span className="pill">OKX wallet -&gt; spend gate</span>
            <span className="pill">Wallet balance -&gt; spend queue</span>
          </div>
        </div>
        <div className="hero-card hero-card-metrics">
          <div className="metric">
            <span>Wallet mode</span>
            <strong>{profile.walletMode}</strong>
          </div>
          <div className="metric">
            <span>Purchase strategy</span>
            <strong>{profile.purchaseMode === 'single_item_focus' ? 'Single item focus' : 'Priority queue'}</strong>
          </div>
          <div className="metric">
            <span>Next item</span>
            <strong>{nextItem ? nextItem.normalizedTitle : 'No item queued'}</strong>
          </div>
          <div className="metric">
            <span>Reserved from treasury</span>
            <strong>{formatMoney(totalReserved, profile.treasuryAsset === 'RLUSD' ? 'USD' : 'USD')}</strong>
          </div>
          <div className="metric">
            <span>Visibility</span>
            <strong>{visibilityCopy.public}</strong>
          </div>
          <div className="metric">
            <span>Funding path</span>
            <strong>Crypto-first</strong>
          </div>
          <div className="metric">
            <span>Treasury state</span>
            <strong>{treasuryContext?.fundingAddress ? 'Ready for deposits' : 'Wallet provisioning pending'}</strong>
          </div>
        </div>
      </header>

      {error && <div className="error-banner">{error}</div>}

      <TreasuryDepositCard
        treasuryContext={treasuryContext}
        treasuryIntegration={treasuryIntegration}
        headline="Deposit crypto into the treasury"
        message={treasuryContext?.fundingAddress
          ? 'This is the visible funding path. Copy the treasury address and send crypto directly into the wallet the agent spends from.'
          : 'This is the visible funding path, but the treasury wallet is still provisioning so deposits are not ready yet.'}
        items={mergedItems}
        onCopyTreasuryAddress={handleCopyTreasuryAddress}
        onSwitchToSupportedTreasury={routeState.isPublic ? null : handleSwitchToSupportedTreasury}
        switchingTreasury={busyAction === 'switch-treasury'}
      />

      <section ref={reconcilePanelRef} className="panel full-width">
        <div className="panel-heading">
          <div>
            <p className="section-kicker">Reconcile</p>
            <h2>Record a confirmed deposit</h2>
          </div>
          <p className="subtle-copy">
            Until automatic onchain detection is configured, confirm the amount that landed in the treasury so the worker can use the real balance.
          </p>
        </div>
        <form className="stack" onSubmit={handleReconcileTreasury}>
          <label>
            Deposit amount
            <input
              type="number"
              min="0"
              step="0.01"
              placeholder="25"
              value={reconcileForm.amount}
              onChange={(event) => setReconcileForm((current) => ({ ...current, amount: event.target.value }))}
            />
          </label>
          <label>
            Transaction hash
            <input
              type="text"
              placeholder="Optional tx hash"
              value={reconcileForm.txHash}
              onChange={(event) => setReconcileForm((current) => ({ ...current, txHash: event.target.value }))}
            />
          </label>
          <div className="button-row">
            <button
              type="submit"
              disabled={!treasuryContext?.fundingAddress || busyAction === 'reconcile-treasury'}
            >
              {busyAction === 'reconcile-treasury' ? 'Reconciling...' : 'Reconcile treasury deposit'}
            </button>
          </div>
          <p className="inline-note">
            This updates the wallet balance snapshot and unlocks the next execution attempt without pretending the treasury was funded automatically.
          </p>
        </form>
      </section>

      <section className="panel full-width treasury-panel">
        <div className="panel-heading">
          <div>
            <p className="section-kicker">Treasury workflow</p>
            <h2>Treasury first, items second</h2>
          </div>
          <p className="subtle-copy">
            The user funds a wallet directly with crypto. The worker evaluates confirmed items, and only the next eligible item can spend.
          </p>
        </div>
        <div className="treasury-grid">
          <article className="info-card">
            <span className="info-step">01</span>
            <h3>Deposit crypto</h3>
            <p>Direct crypto funding tops up one dedicated treasury wallet. Wallet balance is the source of truth, not item-local fake custody.</p>
          </article>
          <article className="info-card">
            <span className="info-step">02</span>
            <h3>Choose the strategy</h3>
            <p>Default behavior is a priority queue. Switch to single-item focus when you want the agent locked on one purchase.</p>
          </article>
          <article className="info-card">
            <span className="info-step">03</span>
            <h3>Let policy decide spend</h3>
            <p>Only confirmed items move toward purchase eligibility. Wallet policy is the hard stop before the shopper agent can spend from the wallet.</p>
          </article>
        </div>
        <div className="strategy-banner">
          <div>
            <span className="section-kicker">Current route</span>
            <strong>{nextItem ? nextItem.normalizedTitle : 'Nothing armed yet'}</strong>
          </div>
          <p>
            {profile.purchaseMode === 'single_item_focus'
              ? focusedItem
                ? `Single-item focus is active. Only ${focusedItem.normalizedTitle} can auto-buy until you change focus.`
                : 'Single-item focus is active, but you have not picked the focused item yet.'
              : nextItem
                ? `Priority queue is active. The worker will attempt ${nextItem.normalizedTitle} first, then move down the queue.`
                : 'Priority queue is active. Add items and the agent will work through them by rank.'}
          </p>
        </div>
      </section>

      <section className="panel full-width">
        <div className="panel-heading">
          <div>
            <p className="section-kicker">Share</p>
            <h2>Public wishlist page</h2>
          </div>
          <p className="subtle-copy">A giftable storefront for friends on mobile, with progress bars and simple funding choices.</p>
        </div>
        <div className="share-card">
          <div className="share-copy">
            <strong>{buildShareUrl(profile.shareSlug)}</strong>
            <p>Gifters can send crypto to a specific item or add it to the treasury. Confirmed items appear in priority order, while your private dashboard stays separate. The page also tells people when the treasury wallet is still provisioning.</p>
          </div>
          <div className="share-chips">
            <span className="pill">{visibilityCopy.owner}</span>
            <span className="pill">{visibilityCopy.notifications}</span>
            <span className="pill">{visibilityCopy.notificationModel}</span>
            <span className="pill">{visibilityCopy.notificationSelected}</span>
            <span className="pill">{visibilityCopy.surpriseMode}</span>
          </div>
          <div className="share-actions">
            <button type="button" onClick={handleCopyShareLink}>Copy share link</button>
            <a className="gift-link secondary-link" href={buildShareUrl(profile.shareSlug)}>
              Open public view
            </a>
          </div>
          {shareMessage && <p className="helper-copy">{shareMessage}</p>}
        </div>
      </section>

      <main className="grid">
        <section className="panel">
          <div className="panel-heading">
            <div>
              <p className="section-kicker">Profile + policy</p>
              <h2>Profile guardrails</h2>
            </div>
            <p className="subtle-copy">These settings shape both eligibility and how the worker picks the next candidate.</p>
          </div>
          <form className="stack" onSubmit={handleProfileSave}>
            <div className="visibility-note">
              <strong>{walletConnected ? 'Wallet verified' : 'Wallet sign-in recommended'}</strong>
              <span>
                {walletConnected
                  ? `This owner session is linked to ${shortenWalletAddress(profile.authWalletAddress)}.`
                  : 'Connect your OKX wallet so this owner account stays tied to you across browsers and devices.'}
              </span>
            </div>
            <div className="row">
              <button type="button" onClick={() => handleWalletLogin()} disabled={busyAction === 'wallet-auth'}>
                {busyAction === 'wallet-auth'
                  ? 'Connecting wallet...'
                  : (walletConnected ? 'Reconnect OKX wallet' : 'Connect OKX wallet')}
              </button>
              <button type="button" className="secondary" onClick={handleLogout} disabled={busyAction === 'wallet-auth'}>
                Sign out
              </button>
            </div>
            {!hasInjectedWallet() && (
              <p className="helper-copy">
                No injected wallet was detected in this browser yet. Open the site in a browser with an OKX-compatible wallet extension to sign in.
              </p>
            )}
            <div className="mode-section">
              <div className="mode-heading">
                <strong>How should the agent buy?</strong>
                <span>You can change this later.</span>
              </div>
              <div className="mode-grid">
                <button
                  type="button"
                  className={`mode-option ${profile.purchaseMode === 'priority_queue' ? 'mode-option-active' : ''}`}
                  onClick={() => setProfile({ ...profile, purchaseMode: 'priority_queue' })}
                >
                  <span className="mode-title">Priority queue</span>
                  <span className="mode-copy">Start with the highest-priority eligible item, then keep going.</span>
                </button>
                <button
                  type="button"
                  className={`mode-option ${profile.purchaseMode === 'single_item_focus' ? 'mode-option-active' : ''}`}
                  onClick={() => setProfile({ ...profile, purchaseMode: 'single_item_focus' })}
                >
                  <span className="mode-title">Single item focus</span>
                  <span className="mode-copy">Lock auto-buy onto one item until you change the focus.</span>
                </button>
              </div>
              {profile.purchaseMode === 'single_item_focus' && (
                <div className={`focus-note ${focusedItem ? 'focus-note-ready' : ''}`}>
                  {focusedItem
                    ? `Focused item: ${focusedItem.normalizedTitle}. Auto-buy is armed for this item only.`
                    : 'Single-item focus is selected. Pick a focused item in the queue below before auto-buy can turn on.'}
                </div>
              )}
            </div>
            <label>
              Full name
              <input value={profile.fullName} onChange={(event) => setProfile({ ...profile, fullName: event.target.value })} />
            </label>
            <label>
              Shipping address
              <input
                value={profile.shippingAddress}
                onChange={(event) => setProfile({
                  ...profile,
                  shippingAddress: event.target.value,
                  hasShippingAddress: Boolean(event.target.value),
                })}
              />
            </label>
            <div className="row">
              <label>
                Jeans size
                <input value={profile.jeansSize} onChange={(event) => setProfile({ ...profile, jeansSize: event.target.value })} />
              </label>
              <label>
                Treasury asset
                <input value="USDC on X Layer" readOnly />
              </label>
            </div>
            <div className="settings-stack">
              <label className="checkbox-row">
                <input
                  type="checkbox"
                  checked={profile.notificationsEnabled}
                  onChange={(event) => setProfile({ ...profile, notificationsEnabled: event.target.checked })}
                />
                <div>
                  <strong>Notifications</strong>
                  <span>Get updates when something becomes eligible, gets funded, or is purchased.</span>
                  </div>
                </label>
              <div className="notification-section">
                <div className="mode-heading">
                  <strong>Notification channel</strong>
                  <span>XMTP is the supported web3 path. SMS and push are modeled now, with delivery wiring still to come.</span>
                </div>
                <div className="mode-grid notification-grid">
                  <button
                    type="button"
                    className={`mode-option notification-option ${profile.notificationChannel === 'in_app' ? 'mode-option-active' : ''}`}
                    onClick={() => setProfile({ ...profile, notificationChannel: 'in_app' })}
                  >
                    <span className="mode-title">In-app</span>
                    <span className="mode-copy">Live now. The owner feed updates inside the dashboard today.</span>
                  </button>
                  <button
                    type="button"
                    className={`mode-option notification-option ${profile.notificationChannel === 'xmtp' ? 'mode-option-active' : ''}`}
                    onClick={() => setProfile({ ...profile, notificationChannel: 'xmtp' })}
                  >
                    <span className="mode-title">XMTP</span>
                    <span className="mode-copy">Web3 option. Modeled now and ready for wallet-native delivery wiring later.</span>
                  </button>
                  <button
                    type="button"
                    className={`mode-option notification-option ${profile.notificationChannel === 'sms' ? 'mode-option-active' : ''}`}
                    onClick={() => setProfile({ ...profile, notificationChannel: 'sms' })}
                  >
                    <span className="mode-title">SMS</span>
                    <span className="mode-copy">Placeholder only. Needs an SMS provider before it can deliver for real.</span>
                  </button>
                  <button
                    type="button"
                    className={`mode-option notification-option ${profile.notificationChannel === 'push' ? 'mode-option-active' : ''}`}
                    onClick={() => setProfile({ ...profile, notificationChannel: 'push' })}
                  >
                    <span className="mode-title">Push</span>
                    <span className="mode-copy">Placeholder only. Needs push plumbing before it can deliver for real.</span>
                  </button>
                </div>
                <div className="notification-status">
                  <div className="summary-chip">
                    <span>Live now</span>
                    <strong>In-app feed</strong>
                  </div>
                  <div className="summary-chip">
                    <span>Modeled</span>
                    <strong>XMTP, SMS, push</strong>
                  </div>
                  <div className="summary-chip">
                    <span>Selected</span>
                    <strong>{getNotificationChannelLabel(profile.notificationChannel)}</strong>
                  </div>
                </div>
                {profile.notificationChannel === 'xmtp' && (
                  <div className="row">
                    <label>
                      XMTP address
                      <input
                        placeholder="0x... or wallet identity"
                        value={profile.xmtpAddress}
                        onChange={(event) => setProfile({ ...profile, xmtpAddress: event.target.value })}
                      />
                    </label>
                    <label>
                      XMTP inbox ID
                      <input
                        placeholder="Optional inbox id"
                        value={profile.xmtpInboxId}
                        onChange={(event) => setProfile({ ...profile, xmtpInboxId: event.target.value })}
                      />
                    </label>
                  </div>
                )}
                {profile.notificationChannel === 'sms' && (
                  <label>
                    Phone number
                    <input
                      placeholder="+1 555 555 5555"
                      value={profile.phoneNumber}
                      onChange={(event) => setProfile({ ...profile, phoneNumber: event.target.value })}
                    />
                  </label>
                )}
                <p className="notification-note">
                  iMessage is not a supported server-side channel. In-app is live now; XMTP, SMS, and push are modeled until the provider side is wired.
                </p>
              </div>
              <label className="checkbox-row">
                <input
                  type="checkbox"
                  checked={profile.surpriseModeEnabled}
                  onChange={(event) => setProfile({ ...profile, surpriseModeEnabled: event.target.checked })}
                />
                <div>
                  <strong>Surprise mode</strong>
                  <span>Keep the shared view lightweight and giftable for friends instead of feeling like your internal dashboard.</span>
                </div>
              </label>
              <div className="visibility-note">
                <strong>{visibilityCopy.public}</strong>
                <span>The public link is for gifts and funding only. Owner controls, sizing, and strategy stay in the private dashboard.</span>
              </div>
            </div>
            <p className="helper-copy">
              Priority queue walks the wishlist from highest priority to lowest. Single-item focus turns one selected item into the only auto-buy candidate.
            </p>
            <button type="submit" disabled={busyAction === 'profile'}>
              {busyAction === 'profile' ? 'Saving profile...' : 'Save profile'}
            </button>
          </form>
        </section>

        {renderImportPanel()}
      </main>

      <section className="panel full-width">
        <div className="panel-heading">
          <div>
            <p className="section-kicker">Queue</p>
            <h2>Wishlist queue</h2>
          </div>
          <p className="subtle-copy">
            Reserve crypto budget from the treasury for each item, then let the worker evaluate the next candidate.
          </p>
        </div>
        {profile.purchaseMode === 'single_item_focus' && !focusedItem && (
          <div className="warning-banner">
            Single-item focus is enabled. Pick one item below so the shopper agent knows which purchase to pursue.
          </div>
        )}
        <div className="queue-summary">
          <div className="summary-chip">
            <span>Next candidate</span>
            <strong>{nextItem ? nextItem.normalizedTitle : 'No candidate yet'}</strong>
          </div>
          <div className="summary-chip">
            <span>Still needed for next item</span>
            <strong>{formatMoney(nextShortfall, nextItem?.currency || 'USD')}</strong>
          </div>
          <div className="summary-chip">
            <span>Funding status</span>
            <strong>Crypto treasury funding active</strong>
          </div>
          <div className="summary-chip">
            <span>Execution mode</span>
            <strong>{nextExecutionMode ? nextExecutionMode.label : 'No item selected'}</strong>
          </div>
          <div className="summary-chip">
            <span>Final approval</span>
            <strong>{nextApprovalCopy ? nextApprovalCopy.label : 'No item selected'}</strong>
          </div>
        </div>
        {nextItem && nextApprovalCopy?.required && nextApprovalCopy.status !== 'approved' && (
          <div className="queue-actions">
            <button
              type="button"
              className="secondary"
              onClick={() => handleApprove(nextItem.id)}
              disabled={busyAction === `approve:${nextItem.id}`}
            >
              {busyAction === `approve:${nextItem.id}` ? 'Approving next cart...' : 'Approve next cart'}
            </button>
            <p className="inline-note">
              {nextExecutionMode?.label === 'x402 spend'
                ? 'Approval opens the x402 spend path for the next eligible cart on the configured network.'
                : 'Approval keeps the fallback path honest while the worker waits for the next supported action.'}
            </p>
          </div>
        )}
        {localScreenshotItems.length > 0 && (
          <div className="warning-banner">
            Local screenshot items are visible here, but the worker will ignore them until screenshot sync lands on the backend.
          </div>
        )}
        <div className="cards">
          {mergedItems.map((item) => {
            const isFocused = profile.focusItemId === item.id;
            const policyApproved = item.evaluation?.approved;
            const reserveShortfall = Math.max(Number(item.fundingGoal || 0) - Number(item.fundedAmount || 0), 0);
            const statusCopy = getStatusCopy(item);
            const executionModeCopy = getExecutionModeCopy(item);
            const executionStateCopy = getExecutionStateCopy(item);
            const finalApprovalCopy = getFinalApprovalCopy(item);
            const executionActivity = getExecutionActivityCopy(latestExecutionEventByItem.get(item.id));
            const purchaseAttemptCopy = getPurchaseAttemptCopy(item.latestPurchaseAttempt || item.latest_purchase_attempt);
            const purchaseAttemptState = String(
              item.latestPurchaseAttempt?.state
                || item.latest_purchase_attempt?.state
                || '',
            ).toLowerCase();
            const railCopy = executionModeCopy;
            const canRunExecution = Boolean(item.execution?.readiness?.canQueueExecution);
            const blockedByUnsupportedNetwork = item.execution?.readiness?.state === 'blocked_unsupported_network';
            const waitingOnTreasuryFunds = purchaseAttemptState === 'awaiting_onchain_funds';

            return (
              <article key={item.id} className={`card ${isFocused ? 'card-focused' : ''}`}>
                {item.imageUrl ? (
                  <img src={item.imageUrl} alt={item.normalizedTitle} />
                ) : (
                  <div className="image-fallback card-fallback">Queue item</div>
                )}
                <div className="card-body">
                  <div className="card-topline">
                    <span>Priority #{item.priority}</span>
                    <span>{railCopy.label}</span>
                  </div>
                  <div className="title-row">
                    <h3>{item.normalizedTitle}</h3>
                    <span className={`status-badge quiet status-${deriveItemStatus(item)}`}>{statusCopy.label}</span>
                    <span className="status-badge quiet">{finalApprovalCopy.label}</span>
                    {isFocused && <span className="status-badge">Focused</span>}
                    {nextItem?.id === item.id && !isFocused && <span className="status-badge quiet">Next up</span>}
                  </div>
                  <p>{item.merchant}</p>
                  <p>{statusCopy.detail}</p>
                  <p>
                    Reserved {formatMoney(item.fundedAmount, item.currency)} of {formatMoney(item.fundingGoal, item.currency)} from the treasury.
                    Still needed: {formatMoney(reserveShortfall, item.currency)}.
                  </p>
                  <p>
                    Max price {formatMoney(item.maxPrice, item.currency)}. Policy:{' '}
                    {policyApproved ? 'approved for auto-buy' : item.evaluation?.reasons?.join(', ') || 'pending evaluation'}
                  </p>
                  <div className="approval-panel">
                    <div className="summary-chip">
                      <span>Execution mode</span>
                      <strong>{executionModeCopy.label}</strong>
                    </div>
                    <div className="summary-chip">
                      <span>Rail</span>
                      <strong>{
                        item.paymentRail === 'x402'
                          ? 'x402 spend'
                          : item.paymentRail === 'mpp' && item.fallbackProductType === 'prepaid_card'
                            ? 'Laso prepaid fallback'
                            : item.paymentRail === 'mpp'
                              ? 'Laso gift-card fallback'
                              : item.paymentRail === 'manual'
                                ? 'Manual checkout'
                                : 'TBD'
                      }</strong>
                    </div>
                    <div className="summary-chip">
                      <span>Execution state</span>
                      <strong>{executionStateCopy.label}</strong>
                    </div>
                    <p className="inline-note">{executionModeCopy.detail}</p>
                    <p className="inline-note">{executionStateCopy.detail}</p>
                    <div className="summary-chip">
                      <span>Final approval</span>
                      <strong>{finalApprovalCopy.label}</strong>
                    </div>
                    <div className="summary-chip">
                      <span>Approval required</span>
                      <strong>{finalApprovalCopy.required ? 'Yes' : 'No'}</strong>
                    </div>
                    <p className="inline-note">{finalApprovalCopy.detail}</p>
                    <p className="inline-note">
                      {executionModeCopy.label === 'x402 spend'
                        ? 'x402 is the direct spend path. If approval is required, grant it here before the worker can proceed.'
                        : executionModeCopy.label === 'Manual checkout'
                          ? 'Manual checkout stays visible when the merchant needs a human to finish the purchase.'
                          : 'The gift-card fallback path stays visible when x402 is not available or not supported.'}
                    </p>
                    {executionActivity && (
                      <>
                        <div className="summary-chip">
                          <span>Latest execution</span>
                          <strong>{executionActivity.label}</strong>
                        </div>
                        <p className="inline-note">{executionActivity.detail}</p>
                        {executionActivity.lines.map((line) => (
                          <p key={`${item.id}-${line}`} className="inline-note">{line}</p>
                        ))}
                      </>
                    )}
                    {purchaseAttemptCopy && (
                      <>
                        <div className="summary-chip">
                          <span>Latest attempt</span>
                          <strong>{purchaseAttemptCopy.label}</strong>
                        </div>
                        <p className="inline-note">{purchaseAttemptCopy.detail}</p>
                        {purchaseAttemptCopy.lines.map((line) => (
                          <p key={`${item.id}-attempt-${line}`} className="inline-note">{line}</p>
                        ))}
                      </>
                    )}
                    {waitingOnTreasuryFunds && treasuryContext?.fundingAddress && (
                      <>
                        <p className="inline-note">
                          Fund the treasury with real {treasuryContext?.treasuryAsset || 'crypto'} on {treasuryContext?.chainId || 'the configured network'}, then reconcile the deposit so this item can retry.
                        </p>
                        <div className="button-row button-row-compact">
                          <button
                            type="button"
                            className="secondary"
                            onClick={() => handleCopyTreasuryAddress(treasuryContext.fundingAddress)}
                          >
                            Copy treasury address
                          </button>
                          <button
                            type="button"
                            className="secondary"
                            onClick={handleJumpToReconcile}
                          >
                            Jump to reconcile
                          </button>
                        </div>
                      </>
                    )}
                    {blockedByUnsupportedNetwork && (
                      <>
                        <p className="inline-note">
                          This item is ready for policy and approval, but the treasury is on an unsupported execution network for the current live spend path.
                        </p>
                        <div className="button-row button-row-compact">
                          <button
                            type="button"
                            className="secondary"
                            onClick={handleSwitchToSupportedTreasury}
                            disabled={busyAction === 'switch-treasury'}
                          >
                            {busyAction === 'switch-treasury' ? 'Switching treasury...' : 'Switch treasury to USDC / X Layer'}
                          </button>
                        </div>
                      </>
                    )}
                  </div>
                  {item.syncNote && <p className="inline-note">{item.syncNote}</p>}
                  <div className="button-row button-row-compact">
                    <button
                      type="button"
                      className={isFocused ? 'ghost active' : 'ghost'}
                      onClick={() => handleFocus(item.id)}
                      disabled={busyAction === `focus:${item.id}`}
                    >
                      {busyAction === `focus:${item.id}` ? 'Updating focus...' : isFocused ? 'Focused item' : 'Focus this item'}
                    </button>
                    <button
                      type="button"
                      className="secondary"
                      onClick={() => handleEvaluate(item.id)}
                      disabled={item.localOnly || busyAction === `evaluate:${item.id}`}
                    >
                      {busyAction === `evaluate:${item.id}` ? 'Evaluating...' : 'Run policy'}
                    </button>
                    {finalApprovalCopy.required && finalApprovalCopy.status !== 'approved' ? (
                      <button
                        type="button"
                        className="secondary"
                        onClick={() => handleApprove(item.id)}
                        disabled={item.localOnly || busyAction === `approve:${item.id}`}
                      >
                        {busyAction === `approve:${item.id}` ? 'Approving...' : 'Approve final cart'}
                      </button>
                    ) : (
                      <div className="inline-note approval-note">
                        {finalApprovalCopy.required
                          ? 'Final cart approval is already granted for this item.'
                          : 'Final cart approval is not required for this item.'}
                      </div>
                    )}
                    <button
                      type="button"
                      className="primary"
                      onClick={() => handleExecute(item.id, item.normalizedTitle)}
                      disabled={item.localOnly || !canRunExecution || busyAction === `execute:${item.id}`}
                    >
                      {busyAction === `execute:${item.id}` ? 'Queueing execution...' : 'Run execution'}
                    </button>
                  </div>
                  <div className="row actions">
                    <input
                      type="number"
                      placeholder="25"
                      value={fundAmounts[item.id] || ''}
                      onChange={(event) => setFundAmounts({ ...fundAmounts, [item.id]: event.target.value })}
                      disabled={item.localOnly}
                    />
                    <button
                      type="button"
                      onClick={() => handleFund(item.id)}
                      disabled={item.localOnly || busyAction === `fund:${item.id}`}
                    >
                      {busyAction === `fund:${item.id}` ? 'Reserving...' : 'Reserve crypto from treasury'}
                    </button>
                  <div className="inline-note">
                      Treasury funding is crypto-first. This control earmarks crypto budget to this queue item.
                    </div>
                  </div>
                </div>
              </article>
            );
          })}
          {mergedItems.length === 0 && (
            <p className="empty">
              No wishlist items yet. Preview a URL, confirm the item details, and let the worker route funds through your chosen strategy.
            </p>
          )}
        </div>
      </section>

      <section className="panel full-width">
        <div className="panel-heading">
          <div>
            <p className="section-kicker">Notifications</p>
            <h2>In-app notifications</h2>
          </div>
          <p className="subtle-copy">This is the live in-app feed. XMTP, SMS, and push can fan out from the same events later.</p>
        </div>
        <ul className="audit-list">
          {notificationLogs.map((log) => (
            <li key={log.id}>
              <strong>{log.eventType}</strong>
              <span>{log.detail}</span>
              <time>{new Date(log.createdAt).toLocaleTimeString()}</time>
            </li>
          ))}
          {notificationLogs.length === 0 && (
            <li>
              <strong>notifications_idle</strong>
              <span>No notification-worthy events yet. Funding, policy denials, and purchases will appear here first.</span>
              <time>Now</time>
            </li>
          )}
        </ul>
      </section>

      <section className="panel full-width">
          <div className="panel-heading">
          <div>
            <p className="section-kicker">Audit</p>
            <h2>Audit trail</h2>
          </div>
          <p className="subtle-copy">Every reserve, policy decision, and future purchase attempt should land here for OKX-style visibility.</p>
        </div>
        <ul className="audit-list">
          {auditLogs.map((log) => (
            <li key={log.id}>
              <strong>{log.eventType}</strong>
              <span>{log.detail}</span>
              <time>{new Date(log.createdAt).toLocaleTimeString()}</time>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
