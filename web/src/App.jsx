import { useEffect, useMemo, useRef, useState } from 'react';
import './App.css';

function resolveApiBase() {
  if (typeof window !== 'undefined') {
    const { hostname, protocol } = window.location;

    // Local dev
    if (hostname === 'localhost' || hostname === '127.0.0.1') {
      return 'http://localhost:8787';
    }

    // Railway default domain — map frontend-* → api-*
    if (hostname.includes('frontend-production') || hostname.endsWith('.railway.app')) {
      return 'https://api-production-bd10.up.railway.app';
    }

    // Custom domain — prefer api.<root-domain>
    const parts = hostname.split('.');
    const rootDomain = parts.length >= 2 ? parts.slice(-2).join('.') : hostname;
    return `${protocol}//api.${rootDomain}`;
  }

  const configured = String(import.meta.env.VITE_API_URL || '').trim();
  if (configured) return configured.replace(/\/$/, '');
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
  autoBuyEnabled: false,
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
    autoBuyEnabled: profile.autoBuyEnabled ?? profile.auto_buy_enabled ?? false,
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

function humanizeEventType(eventType = '') {
  const map = {
    profile_updated: 'Profile saved',
    wallet_authenticated: 'Wallet connected',
    item_created: 'Item added',
    item_confirmed: 'Item confirmed',
    treasury_balance_detected: 'Treasury deposit detected',
    treasury_funding_reconciled: 'Treasury funded',
    wallet_sync_reconciled: 'Wallet synced',
    purchase_succeeded: 'Purchase completed',
    purchase_failed: 'Purchase failed',
    policy_denied: 'Blocked by policy',
    execution_requested: 'Purchase started',
    gift_card_fallback_procured: 'Gift card purchased',
    prepaid_card_fallback_procured: 'Prepaid card purchased',
    item_approved: 'Item approved',
    item_focused: 'Item focused',
  };
  if (map[eventType]) return map[eventType];
  // Fallback: convert snake_case to Title Case
  return String(eventType || '')
    .split('_')
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');
}

function detectProductCategory(title = '') {
  const t = String(title || '').toLowerCase();
  if (/phone case|case for|iphone case|galaxy case|airpods case|watch band/.test(t)) return 'phone_case';
  if (/shoes?|sneakers?|dunk|boots?|heels?|sandals?/.test(t)) return 'footwear';
  if (/t-shirt|tshirt|hoodie|sweater|jeans|pants|jacket|coat|dress|shirt|shorts|leggings|socks/.test(t)) return 'clothing';
  if (/hat|cap|beanie|headband|wristband|belt|scarf|gloves/.test(t)) return 'accessory';
  if (/headphones?|earbuds?|speaker|charger|cable|adapter|keyboard|mouse|airpods/.test(t)) return 'electronics';
  if (/book|novel|textbook|kindle/.test(t)) return 'book';
  if (/gift card|egift|e-gift/.test(t)) return 'gift_card';
  return 'generic';
}

function buildClarificationQuestions({ intakeMode, preview }) {
  if (!preview) return [];

  // If the URL already identifies a specific variant (Shopify ?variant=, Amazon ASIN, Target A-code, etc.)
  // we already know exactly what the user wants — no questions needed.
  if (preview.variant?.variantId) {
    return [];
  }

  const questions = [];
  const category = detectProductCategory(preview.normalizedTitle || preview.title);

  if (intakeMode === 'screenshot' || !preview.normalizedTitle) {
    questions.push({
      id: 'variantNote',
      title: 'Which exact item?',
      detail: 'Paste the exact name or SKU if you have it.',
      placeholder: 'e.g. Nike Dunk Low, Size 11, Black',
    });
  }

  if (!preview.currentPrice) {
    questions.push({
      id: 'budget',
      title: 'What max price should I protect?',
      detail: 'I could not confirm the listing price.',
      placeholder: '50',
      type: 'number',
    });
  }

  // Category-specific questions
  if (category === 'phone_case') {
    if (!preview.detectedColor) {
      questions.push({
        id: 'color',
        title: 'What color?',
        detail: 'Pick the case color you want.',
        placeholder: 'Pink, black, clear, etc.',
        fieldKey: 'color',
      });
    }
    questions.push({
      id: 'variantNote',
      title: 'Which phone model?',
      detail: 'Make sure I grab the right size case.',
      placeholder: 'iPhone 17 Pro Max, Galaxy S24, etc.',
      fieldKey: 'variantNote',
    });
  } else if (category === 'footwear' || category === 'clothing') {
    // Always ask for size — backend scraper is unreliable about detecting the right size
    questions.push({
      id: 'size',
      title: 'What size?',
      detail: category === 'footwear' ? 'Shoe size (US).' : 'Clothing size (S, M, L, XL, etc).',
      placeholder: category === 'footwear' ? '11' : 'M',
      fieldKey: 'size',
    });
    if (!preview.detectedColor) {
      questions.push({
        id: 'color',
        title: 'What color?',
        detail: 'Pick the color you want.',
        placeholder: 'Black, white, blue, etc.',
        fieldKey: 'color',
      });
    }
  } else if (category === 'electronics') {
    if (!preview.detectedColor) {
      questions.push({
        id: 'color',
        title: 'Any color preference?',
        detail: 'Skip if color does not matter.',
        placeholder: 'Black, white, etc.',
        fieldKey: 'color',
        optional: true,
      });
    }
    questions.push({
      id: 'variantNote',
      title: 'Any specific model/variant?',
      detail: 'Storage size, connection type, etc.',
      placeholder: 'e.g. 256GB, USB-C, Bluetooth',
      fieldKey: 'variantNote',
      optional: true,
    });
  } else if (category === 'accessory') {
    if (!preview.detectedColor) {
      questions.push({
        id: 'color',
        title: 'What color?',
        detail: 'Pick the color you want.',
        placeholder: 'Black, white, etc.',
        fieldKey: 'color',
      });
    }
  } else if (category === 'book') {
    questions.push({
      id: 'variantNote',
      title: 'Hardcover, paperback, or digital?',
      detail: 'Pick the format you want.',
      placeholder: 'Paperback',
      fieldKey: 'variantNote',
    });
  } else if (category === 'gift_card') {
    questions.push({
      id: 'budget',
      title: 'Amount?',
      detail: 'How much should the gift card be for?',
      placeholder: '25',
      type: 'number',
      fieldKey: 'fundingGoal',
    });
  } else {
    // Generic: just ask if any variant matters
    questions.push({
      id: 'variantNote',
      title: 'Any specific variant?',
      detail: 'Color, size, model — whatever matters. Leave blank if any version is fine.',
      placeholder: 'e.g. red, large, 32GB',
      fieldKey: 'variantNote',
      optional: true,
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

function AddressAutocomplete({ value, onChange, placeholder = 'Start typing your address...' }) {
  const [query, setQuery] = useState(value || '');
  const [suggestions, setSuggestions] = useState([]);
  const [isOpen, setIsOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const debounceRef = useRef(null);
  const containerRef = useRef(null);

  useEffect(() => {
    setQuery(value || '');
  }, [value]);

  useEffect(() => {
    function handleClickOutside(event) {
      if (containerRef.current && !containerRef.current.contains(event.target)) {
        setIsOpen(false);
      }
    }
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  function handleInputChange(event) {
    const next = event.target.value;
    setQuery(next);
    onChange(next);

    if (debounceRef.current) window.clearTimeout(debounceRef.current);

    if (next.trim().length < 3) {
      setSuggestions([]);
      setIsOpen(false);
      return;
    }

    debounceRef.current = window.setTimeout(async () => {
      setLoading(true);
      try {
        const url = `https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(next)}&format=json&addressdetails=1&limit=5&countrycodes=us`;
        const response = await fetch(url, {
          headers: { 'Accept': 'application/json' },
        });
        const data = await response.json();
        setSuggestions(Array.isArray(data) ? data : []);
        setIsOpen(true);
      } catch {
        setSuggestions([]);
      } finally {
        setLoading(false);
      }
    }, 400);
  }

  function handleSelect(suggestion) {
    const addr = suggestion.address || {};
    const parts = [
      [addr.house_number, addr.road].filter(Boolean).join(' '),
      addr.city || addr.town || addr.village || addr.hamlet,
      addr.state,
      addr.postcode,
    ].filter(Boolean);
    const formatted = parts.join(', ');
    setQuery(formatted);
    onChange(formatted);
    setIsOpen(false);
    setSuggestions([]);
  }

  return (
    <div className="address-autocomplete" ref={containerRef}>
      <input
        type="text"
        value={query}
        onChange={handleInputChange}
        onFocus={() => { if (suggestions.length > 0) setIsOpen(true); }}
        placeholder={placeholder}
        autoComplete="off"
      />
      {isOpen && (suggestions.length > 0 || loading) && (
        <div className="address-suggestions">
          {loading && <div className="address-suggestion-loading">Searching...</div>}
          {suggestions.map((suggestion) => {
            const addr = suggestion.address || {};
            const primary = [addr.house_number, addr.road].filter(Boolean).join(' ')
              || suggestion.display_name.split(',')[0];
            const secondary = [
              addr.city || addr.town || addr.village,
              addr.state,
              addr.postcode,
            ].filter(Boolean).join(', ');
            return (
              <button
                key={suggestion.place_id}
                type="button"
                className="address-suggestion"
                onClick={() => handleSelect(suggestion)}
              >
                <strong>{primary}</strong>
                <span>{secondary}</span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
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
  const [depositAmount, setDepositAmount] = useState('0.5');
  const [pendingDeposit, setPendingDeposit] = useState(null); // { txHash, startBalance, submittedAt }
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
  const treasuryContext = routeState.isPublic
    ? profile?.walletContext || null
    : systemHealth?.walletContext || null;
  const treasuryIntegration = systemHealth?.integrations?.treasury || null;

  async function load({ skipProfile = false } = {}) {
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
    if (!skipProfile) {
      setProfile(normalizeProfile(profileData));
    }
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
      load({ skipProfile: true }).catch(() => {});
    }, routeState.isPublic ? 30000 : 20000);

    return () => window.clearInterval(intervalId);
  }, [routeState.isPublic, routeState.shareSlug]);

  useEffect(() => {
    const message = buildFundingReturnMessage(fundingReturn);
    if (message) {
      setShareMessage(message);
    }
  }, [fundingReturn]);

  // Aggressive polling while a deposit is pending
  useEffect(() => {
    if (!pendingDeposit) return undefined;

    const currentBalance = Number(treasuryContext?.availableBalance || treasuryContext?.lastKnownBalance || 0);
    if (currentBalance > pendingDeposit.startBalance + 0.000001) {
      // Balance increased — deposit confirmed
      const delta = currentBalance - pendingDeposit.startBalance;
      setShareMessage(`Deposit confirmed! Treasury balance grew by $${delta.toFixed(2)}.`);
      setPendingDeposit(null);
      return undefined;
    }

    // Timeout after 3 minutes — give up polling
    if (Date.now() - pendingDeposit.submittedAt > 180000) {
      setPendingDeposit(null);
      setShareMessage('Deposit is taking longer than expected. Balance will update on the next refresh.');
      return undefined;
    }

    const pollId = window.setInterval(() => {
      load({ skipProfile: true }).catch(() => {});
    }, 3000);

    return () => window.clearInterval(pollId);
  }, [pendingDeposit, treasuryContext?.availableBalance, treasuryContext?.lastKnownBalance]);

  async function persistConfirmedItem(submission) {
    try {
      const payload = {
        ...submission,
        finalApprovalRequired: !profile?.autoBuyEnabled,
      };
      await request('/api/wishlist/items', {
        method: 'POST',
        body: JSON.stringify(payload),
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

  async function handleToggleAutoBuy() {
    const nextValue = !profile.autoBuyEnabled;
    setError('');
    setBusyAction('profile');

    try {
      const updatedProfile = { ...profile, autoBuyEnabled: nextValue };
      setProfile(updatedProfile);
      await request('/api/profile', {
        method: 'POST',
        body: JSON.stringify({
          autoBuyEnabled: nextValue,
          auto_buy_enabled: nextValue,
        }),
      });
      setShareMessage(nextValue
        ? 'Auto-buy is ON. Items will execute automatically when eligible.'
        : 'Auto-buy is OFF. Items will wait for your approval before purchase.');
    } catch (err) {
      setError(err.message);
      setProfile((current) => ({ ...current, autoBuyEnabled: !nextValue }));
    } finally {
      setBusyAction('');
    }
  }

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

        // Only trust scraper-detected size/color if they look legit (not "34" garbage)
        const isSketchySize = previewData.detectedSize === '34' || previewData.detectedSize === '11';
        return {
          ...current,
          size: (!isSketchySize && previewData.detectedSize) || '',
          color: previewData.detectedColor || '',
          variantNote: '',
          fundingGoal: previewData.costEstimate?.total ?? previewData.currentPrice ?? current.fundingGoal,
          maxPrice: previewData.costEstimate?.total ?? previewData.currentPrice ?? current.maxPrice,
          // Force physical if we have a source URL — scraper misclassifies Shopify pages as "digital"
          productType: form.sourceUrl ? 'physical' : (previewData.productType || current.productType || 'physical'),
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

  async function handleDepositToTreasury() {
    const treasuryAddress = treasuryContext?.fundingAddress;
    if (!treasuryAddress) {
      setError('Treasury wallet is not provisioned yet.');
      return;
    }

    if (!hasInjectedWallet()) {
      setError('No wallet extension detected. Open this page in a browser with OKX wallet.');
      return;
    }

    setError('');
    setBusyAction('deposit');

    const X_LAYER_CHAIN_ID_HEX = '0xc4'; // 196
    const X_LAYER_PARAMS = {
      chainId: X_LAYER_CHAIN_ID_HEX,
      chainName: 'X Layer Mainnet',
      nativeCurrency: { name: 'OKB', symbol: 'OKB', decimals: 18 },
      rpcUrls: ['https://rpc.xlayer.tech'],
      blockExplorerUrls: ['https://www.okx.com/explorer/xlayer'],
    };

    try {
      const accounts = await window.ethereum.request({ method: 'eth_requestAccounts' });
      if (!accounts?.length) throw new Error('No wallet account available.');

      // Ensure we're on X Layer before sending
      const currentChainId = await window.ethereum.request({ method: 'eth_chainId' });
      if (currentChainId !== X_LAYER_CHAIN_ID_HEX) {
        try {
          await window.ethereum.request({
            method: 'wallet_switchEthereumChain',
            params: [{ chainId: X_LAYER_CHAIN_ID_HEX }],
          });
        } catch (switchError) {
          // Chain not added to wallet — add it, then the wallet auto-switches
          if (switchError.code === 4902 || switchError.code === -32603) {
            await window.ethereum.request({
              method: 'wallet_addEthereumChain',
              params: [X_LAYER_PARAMS],
            });
          } else {
            throw switchError;
          }
        }
      }

      const amountOkb = Number(depositAmount);
      if (!Number.isFinite(amountOkb) || amountOkb <= 0) {
        setError('Enter a valid OKB amount.');
        setBusyAction('');
        return;
      }

      const weiHex = '0x' + BigInt(Math.floor(amountOkb * 1e18)).toString(16);

      const startBalance = Number(treasuryContext?.availableBalance || treasuryContext?.lastKnownBalance || 0);

      const txHash = await window.ethereum.request({
        method: 'eth_sendTransaction',
        params: [{
          from: accounts[0],
          to: treasuryAddress,
          value: weiHex,
        }],
      });

      setPendingDeposit({
        txHash,
        startBalance,
        submittedAt: Date.now(),
      });
      setShareMessage('');
    } catch (err) {
      if (err.code === 4001) {
        setShareMessage('Deposit cancelled.');
      } else {
        setError(err.message || 'Deposit failed.');
      }
    } finally {
      setBusyAction('');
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
    // Focus the URL input after the scroll settles
    window.setTimeout(() => {
      const urlInput = importPanelRef.current?.querySelector('input[placeholder*="merchant"]')
        || importPanelRef.current?.querySelector('input[type="url"]')
        || importPanelRef.current?.querySelector('input[type="text"]');
      urlInput?.focus();
    }, 400);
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
          <h2 style={{ margin: 0 }}>{guestMode ? 'Drop in something you want' : 'Add an item'}</h2>
          <p className="subtle-copy">Paste a product link and I'll pull the details.</p>
        </div>
        <form className="stack" onSubmit={preview ? handleConfirmImport : handlePreview}>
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
                <span className="mode-copy">Fallback when no URL is available.</span>
              </button>
            </div>
          )}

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

              {preview.variant?.variantId && (
                <div className="variant-locked">
                  <div className="variant-locked-badge">✓ Variant locked</div>
                  {(preview.variant.variantTitle || preview.variant.option1 || preview.variant.option2) ? (
                    <p>
                      I got the exact variant from your link:{' '}
                      <strong>
                        {preview.variant.variantTitle
                          || [preview.variant.option1, preview.variant.option2, preview.variant.option3].filter(Boolean).join(' / ')}
                      </strong>
                      {preview.variant.available === false && <span style={{ color: 'var(--danger)' }}> (out of stock!)</span>}
                    </p>
                  ) : (
                    <p>
                      I found the exact variant from your link ({preview.variant.platform === 'shopify' ? 'Shopify' : preview.variant.platform} ID: <code>{preview.variant.variantId}</code>).
                      No size or color questions needed — this is the one you picked.
                    </p>
                  )}
                </div>
              )}

              {clarificationQuestions.length > 0 && (
                <div className="clarification-panel">
                  <div className="panel-heading">
                    <div>
                      <h3>I have a few questions</h3>
                    </div>
                    <p className="subtle-copy">Answer what matters — skip anything optional.</p>
                  </div>
                  <div className="clarification-list">
                    {clarificationQuestions.map((question) => {
                      const fieldKey = question.fieldKey || question.id;
                      const isBudget = fieldKey === 'fundingGoal' || fieldKey === 'budget';
                      const currentValue = isBudget ? form.fundingGoal : form[fieldKey] ?? '';
                      return (
                        <label key={question.id} className="clarification-card">
                          <strong>{question.title}{question.optional && <span className="optional-tag"> (optional)</span>}</strong>
                          <p>{question.detail}</p>
                          <input
                            type={question.type || 'text'}
                            placeholder={question.placeholder || ''}
                            value={currentValue}
                            onChange={(event) => {
                              const value = event.target.value;
                              if (isBudget) {
                                const next = Number(value);
                                setForm({ ...form, fundingGoal: next, maxPrice: next });
                              } else {
                                setForm({ ...form, [fieldKey]: value });
                              }
                            }}
                          />
                        </label>
                      );
                    })}
                  </div>
                </div>
              )}

              {preview.costEstimate && (
                <div className="cost-breakdown">
                  <div className="cost-row">
                    <span>Item price</span>
                    <strong>{formatMoney(preview.costEstimate.itemPrice)}</strong>
                  </div>
                  <div className="cost-row">
                    <span>Shipping (est.)</span>
                    <strong>{preview.costEstimate.shipping > 0 ? formatMoney(preview.costEstimate.shipping) : 'FREE'}</strong>
                  </div>
                  <div className="cost-row">
                    <span>Tax (est. 8.5%)</span>
                    <strong>{formatMoney(preview.costEstimate.tax)}</strong>
                  </div>
                  <div className="cost-row cost-row-total">
                    <span>Total reserved</span>
                    <strong>{formatMoney(preview.costEstimate.total)}</strong>
                  </div>
                  <p className="cost-footnote">Shipping and tax are estimates. Adjust the cap below if your merchant differs.</p>
                </div>
              )}

              <label className="clarification-card">
                <strong>Max you'll spend (USD)</strong>
                <p>We pre-filled this with item + shipping + tax. The agent will never spend more than this.</p>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  placeholder="25.00"
                  value={form.fundingGoal}
                  onChange={(event) => {
                    const next = Number(event.target.value);
                    setForm({ ...form, fundingGoal: next, maxPrice: next });
                  }}
                />
              </label>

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
      <div className="lp">
        <nav className="lp-nav">
          <div className="lp-brand">WANT!</div>
          <div className="lp-nav-right">
            <a className="lp-nav-link" href={buildShareUrl(profile?.shareSlug || DEFAULT_PROFILE.shareSlug)}>Gift page</a>
            <button type="button" className="lp-btn-connect" onClick={() => handleWalletLogin()} disabled={busyAction === 'wallet-auth'}>
              {walletCtaLabel}
            </button>
          </div>
        </nav>

        <section className="lp-hero">
          <span className="lp-kicker">AI-powered shopping agent</span>
          <h1 className="lp-h1">Paste a link.<br />We handle the rest.</h1>
          <p className="lp-sub">Drop any product URL. WANT! extracts the details, provisions a crypto treasury, and buys it for you when you are ready.</p>
          <form className="lp-input-row" onSubmit={handlePreview}>
            <input
              className="lp-input"
              placeholder="https://store.com/product-you-want"
              value={form.sourceUrl}
              onChange={(event) => handleSourceUrlChange(event.target.value)}
            />
            <button type="submit" className="lp-btn-primary" disabled={!form.sourceUrl || busyAction === 'preview'}>
              {busyAction === 'preview' ? 'Loading...' : 'Preview'}
            </button>
          </form>
          <p className="lp-hint">No wallet needed to preview. Connect when you want to save.</p>
        </section>

        {error && <div className="lp-error">{error}</div>}

        {renderImportPanel({ guestMode: true })}

        <section className="lp-steps">
          <div className="lp-step">
            <span className="lp-step-num">01</span>
            <h3>Paste</h3>
            <p>Drop a product link. We pull the title, price, image, and merchant automatically.</p>
          </div>
          <div className="lp-step">
            <span className="lp-step-num">02</span>
            <h3>Confirm</h3>
            <p>Check the details. Pick your size and color. Set a budget ceiling if you want one.</p>
          </div>
          <div className="lp-step">
            <span className="lp-step-num">03</span>
            <h3>Fund & buy</h3>
            <p>Connect your OKX wallet. Fund the treasury with USDC. The agent handles checkout.</p>
          </div>
        </section>

        <footer className="lp-footer">
          <span>Support</span>
          <span>Privacy</span>
          <span>Terms</span>
        </footer>
      </div>
    );
  }

  return (
    <div className="shell shell-owner">
      <header className="owner-header-min">
        <div className="owner-brand">
          <h1 className="owner-title">WANT!</h1>
          <div className="owner-balance">
            <span>Balance</span>
            <strong>{formatMoney(treasuryContext?.availableBalance ?? treasuryContext?.lastKnownBalance ?? 0)}</strong>
          </div>
          <button
            type="button"
            className={`autobuy-toggle ${profile.autoBuyEnabled ? 'autobuy-on' : 'autobuy-off'}`}
            onClick={() => handleToggleAutoBuy()}
            disabled={busyAction === 'profile'}
            title={profile.autoBuyEnabled
              ? 'Auto-buy is ON. The agent will purchase items as soon as they are eligible.'
              : 'Auto-buy is OFF. You must approve each purchase manually.'}
          >
            <span className="autobuy-dot" />
            Auto-buy {profile.autoBuyEnabled ? 'ON' : 'OFF'}
          </button>
        </div>
        <div className="owner-header-actions">
          <button type="button" onClick={handleJumpToImport}>Add item</button>
          <a className="gift-link secondary-link" href={buildShareUrl(profile.shareSlug)}>
            Share
          </a>
        </div>
      </header>

      {error && <div className="error-banner">{error}</div>}

      <details className="panel full-width panel-collapsible" open={Boolean(pendingDeposit)}>
        <summary>Add funds to shopper</summary>
        {treasuryContext?.fundingAddress && (
          <div className="stack" style={{ marginTop: '16px' }}>
            {pendingDeposit ? (
              <div className="deposit-pending">
                <div className="deposit-pending-header">
                  <div className="spinner" />
                  <div>
                    <strong>Waiting for confirmation...</strong>
                    <p>Your deposit is on-chain. The worker scans X Layer every 3 seconds and will reflect the new balance automatically.</p>
                  </div>
                </div>
                <a
                  href={`https://www.okx.com/explorer/xlayer/tx/${pendingDeposit.txHash}`}
                  target="_blank"
                  rel="noreferrer"
                  className="deposit-tx-link"
                >
                  View tx: {pendingDeposit.txHash.slice(0, 10)}...{pendingDeposit.txHash.slice(-6)} ↗
                </a>
              </div>
            ) : (
              <>
                <p className="subtle-copy">Send OKB from your connected wallet. The agent swaps it to USDC automatically.</p>
                <div className="deposit-row">
                  <label className="deposit-amount-label">
                    <span>Amount (OKB)</span>
                    <input
                      type="number"
                      min="0"
                      step="0.1"
                      value={depositAmount}
                      onChange={(event) => setDepositAmount(event.target.value)}
                      placeholder="0.5"
                    />
                  </label>
                  <button
                    type="button"
                    onClick={handleDepositToTreasury}
                    disabled={busyAction === 'deposit' || !hasInjectedWallet()}
                  >
                    {busyAction === 'deposit' ? 'Sending...' : 'Deposit'}
                  </button>
                </div>
                <div className="deposit-address">
                  <span>Treasury address (X Layer)</span>
                  <code>{treasuryContext.fundingAddress}</code>
                </div>
                <button
                  type="button"
                  className="secondary"
                  onClick={() => handleCopyTreasuryAddress(treasuryContext.fundingAddress)}
                >
                  Copy address
                </button>
              </>
            )}
          </div>
        )}
        {shareMessage && !pendingDeposit && <p className="helper-copy">{shareMessage}</p>}
      </details>

      <main>
        {renderImportPanel()}

        <details className="panel full-width panel-collapsible">
          <summary>Settings</summary>
          <form className="stack" onSubmit={handleProfileSave} style={{ marginTop: '16px' }}>
            <div className="row">
              <label>
                Name
                <input value={profile.fullName} onChange={(event) => setProfile({ ...profile, fullName: event.target.value })} />
              </label>
              <label>
                Shipping address
                <AddressAutocomplete
                  value={profile.shippingAddress}
                  onChange={(next) => setProfile({
                    ...profile,
                    shippingAddress: next,
                    hasShippingAddress: Boolean(next),
                  })}
                />
              </label>
            </div>

            <div className="mode-section">
              <strong>Purchase strategy</strong>
              <div className="mode-grid">
                <button
                  type="button"
                  className={`mode-option ${profile.purchaseMode === 'priority_queue' ? 'mode-option-active' : ''}`}
                  onClick={() => setProfile({ ...profile, purchaseMode: 'priority_queue' })}
                >
                  <span className="mode-title">Priority queue</span>
                  <span className="mode-copy">Work through items by priority rank.</span>
                </button>
                <button
                  type="button"
                  className={`mode-option ${profile.purchaseMode === 'single_item_focus' ? 'mode-option-active' : ''}`}
                  onClick={() => setProfile({ ...profile, purchaseMode: 'single_item_focus' })}
                >
                  <span className="mode-title">Single item focus</span>
                  <span className="mode-copy">Lock onto one item until you change it.</span>
                </button>
              </div>
              {profile.purchaseMode === 'single_item_focus' && (
                <div className={`focus-note ${focusedItem ? 'focus-note-ready' : ''}`}>
                  {focusedItem
                    ? `Focused: ${focusedItem.normalizedTitle}`
                    : 'Pick a focused item in the queue below.'}
                </div>
              )}
            </div>

            <div className="row">
              <label className="checkbox-row">
                <input
                  type="checkbox"
                  checked={profile.notificationsEnabled}
                  onChange={(event) => setProfile({ ...profile, notificationsEnabled: event.target.checked })}
                />
                <div>
                  <strong>Notifications</strong>
                  <span>In-app alerts for funding and purchases.</span>
                </div>
              </label>
              <label className="checkbox-row">
                <input
                  type="checkbox"
                  checked={profile.surpriseModeEnabled}
                  onChange={(event) => setProfile({ ...profile, surpriseModeEnabled: event.target.checked })}
                />
                <div>
                  <strong>Surprise mode</strong>
                  <span>Hide fulfillment details on the public page.</span>
                </div>
              </label>
            </div>

            <div className="row">
              <div className="visibility-note">
                <strong>{walletConnected ? `Wallet: ${shortenWalletAddress(profile.authWalletAddress)}` : 'No wallet connected'}</strong>
              </div>
              <button type="button" className="secondary" onClick={handleLogout} disabled={busyAction === 'wallet-auth'}>
                Sign out
              </button>
            </div>

            <button type="submit" disabled={busyAction === 'profile'}>
              {busyAction === 'profile' ? 'Saving...' : 'Save settings'}
            </button>
          </form>
        </details>
      </main>

      <section className="panel full-width">
        <h2 style={{ margin: '0 0 4px' }}>Your items</h2>
        <p className="subtle-copy">
          {nextItem
            ? `Next up: ${nextItem.normalizedTitle}${nextShortfall > 0 ? ` — ${formatMoney(nextShortfall, nextItem?.currency || 'USD')} more needed` : ' — fully funded'}`
            : 'Paste a product link to add your first item.'}
        </p>
        {profile.purchaseMode === 'single_item_focus' && !focusedItem && (
          <div className="warning-banner">
            Single-item focus is on. Pick one item below to lock it as the active buy.
          </div>
        )}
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
            const statusCopy = getStatusCopy(item);
            const finalApprovalCopy = getFinalApprovalCopy(item);
            const totalPrice = Number(item.fundingGoal || item.maxPrice || item.currentPrice || 0);
            const policyReasons = item.evaluation?.reasons || [];
            const needsApproval = finalApprovalCopy.required && finalApprovalCopy.status !== 'approved';
            const canRunExecution = Boolean(item.execution?.readiness?.canQueueExecution);
            const isBuying = busyAction === `execute:${item.id}` || busyAction === `approve:${item.id}`;

            return (
              <article key={item.id} className="card">
                {item.imageUrl ? (
                  <img src={item.imageUrl} alt={item.normalizedTitle} />
                ) : (
                  <div className="image-fallback card-fallback">No image</div>
                )}
                <div className="card-body">
                  <div className="title-row">
                    <h3>{item.normalizedTitle}</h3>
                    <span className={`status-badge quiet status-${deriveItemStatus(item)}`}>{statusCopy.label}</span>
                  </div>
                  <div className="card-meta">
                    <span className="card-merchant">{item.merchant}</span>
                    <strong className="card-price">{formatMoney(totalPrice, item.currency)}</strong>
                  </div>
                  {policyReasons.length > 0 && policyReasons[0] !== 'insufficient_funds' && (
                    <p className="card-reason">{policyReasons.join(', ').replace(/_/g, ' ')}</p>
                  )}
                  <div className="card-actions">
                    {needsApproval ? (
                      <button
                        type="button"
                        onClick={() => handleApprove(item.id)}
                        disabled={item.localOnly || isBuying}
                      >
                        {isBuying ? 'Approving...' : 'Approve & buy now'}
                      </button>
                    ) : canRunExecution ? (
                      <button
                        type="button"
                        onClick={() => handleExecute(item.id, item.normalizedTitle)}
                        disabled={item.localOnly || isBuying}
                      >
                        {isBuying ? 'Buying...' : 'Buy now'}
                      </button>
                    ) : (
                      <button type="button" className="secondary" disabled>
                        Waiting for policy...
                      </button>
                    )}
                  </div>
                </div>
              </article>
            );
          })}
          {mergedItems.length === 0 && (
            <div className="empty-state">
              <p className="empty-state-title">Your wishlist is empty.</p>
              <p className="empty-state-sub">Paste a product link above to add your first item — I'll handle the rest.</p>
              <button
                type="button"
                className="secondary"
                onClick={handleJumpToImport}
              >
                Add an item
              </button>
            </div>
          )}
        </div>
      </section>

      {auditLogs.length > 0 && (
        <details className="panel full-width panel-collapsible">
          <summary>Recent activity</summary>
          <ul className="audit-list" style={{ marginTop: '16px' }}>
            {auditLogs.slice(0, 10).map((log) => (
              <li key={log.id}>
                <span>{humanizeEventType(log.eventType)}</span>
                <time>{new Date(log.createdAt).toLocaleTimeString()}</time>
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
