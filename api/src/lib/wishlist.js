export const PURCHASE_MODES = {
  SINGLE_ITEM_FOCUS: 'single_item_focus',
  PRIORITY_QUEUE: 'priority_queue',
};

export const SOURCE_TYPES = {
  LINK: 'link',
  SCREENSHOT: 'screenshot',
};

export const VISIBILITY = {
  PRIVATE: 'private',
  PUBLIC: 'public',
};

export const CLARIFICATION_STATUS = {
  READY: 'ready',
  NEEDS_USER_INPUT: 'needs_user_input',
};

export const ITEM_STATUSES = {
  DRAFT: 'draft',
  CLARIFICATION_NEEDED: 'clarification_needed',
  CONFIRMED: 'confirmed',
  PURCHASE_ELIGIBLE: 'purchase_eligible',
};

export const AVAILABILITY_STATUS = {
  UNKNOWN: 'unknown',
  IN_STOCK: 'in_stock',
  OUT_OF_STOCK: 'out_of_stock',
  UNAVAILABLE: 'unavailable',
};

export const EXECUTION_MODES = {
  X402_DIRECT: 'x402_direct',
  BROWSER_CHECKOUT: 'browser_checkout',
  GIFT_CARD_FALLBACK: 'gift_card_fallback',
  PREPAID_CARD_FALLBACK: 'prepaid_card_fallback',
  VENMO_PAYOUT_FALLBACK: 'venmo_payout_fallback',
  PAYPAL_PAYOUT_FALLBACK: 'paypal_payout_fallback',
  MANUAL_CHECKOUT_REQUIRED: 'manual_checkout_required',
};

export const FINAL_APPROVAL_STATUSES = {
  PENDING: 'pending',
  APPROVED: 'approved',
  REJECTED: 'rejected',
  NOT_REQUIRED: 'not_required',
};

function parsePrice(input) {
  if (input === null || input === undefined || input === '') return null;
  if (typeof input === 'number') return input;
  const parsed = Number.parseFloat(String(input).replace(/[^0-9.]/g, ''));
  return Number.isFinite(parsed) ? parsed : null;
}

function titleFromUrl(sourceUrl) {
  try {
    const url = new URL(sourceUrl);
    const slug = url.pathname.split('/').filter(Boolean).pop() || 'wishlist-item';
    return slug
      .replace(/[-_]+/g, ' ')
      .replace(/\b\w/g, (char) => char.toUpperCase());
  } catch {
    return 'Wishlist Item';
  }
}

function inferProductType({ title = '', category = '', sourceUrl = '' }) {
  const text = `${title} ${category} ${sourceUrl}`.toLowerCase();
  if (/(digital|download|ebook|pdf|template|license|gift card|subscription)/.test(text)) {
    return 'digital';
  }
  return 'physical';
}

function variantsMatch(desiredVariant = {}, selectedVariant = {}) {
  const desiredKeys = Object.keys(desiredVariant);
  return desiredKeys.every((key) => desiredVariant[key] === selectedVariant[key]);
}

function deriveMerchant(sourceUrl) {
  try {
    return new URL(sourceUrl).hostname.toLowerCase();
  } catch {
    return 'unknown-merchant';
  }
}

function normalizeExecutionMode(value) {
  return Object.values(EXECUTION_MODES).includes(value)
    ? value
    : null;
}

function normalizeFallbackProvider(value) {
  const next = String(value ?? '').trim().toLowerCase();
  if (!next) return null;
  if (['laso', 'laso_finance', 'laso-finance'].includes(next)) return 'laso';
  return next;
}

function normalizeFallbackProductType(value) {
  const next = String(value ?? '').trim().toLowerCase();
  if (!next) return null;
  if (['gift card', 'gift-card', 'giftcard', 'gift_card'].includes(next)) return 'gift_card';
  if (['prepaid card', 'prepaid-card', 'prepaidcard', 'prepaid_card'].includes(next)) return 'prepaid_card';
  if (['venmo', 'venmo_payment', 'venmo-payout', 'venmo_payout'].includes(next)) return 'venmo';
  if (['paypal', 'paypal_payment', 'paypal-payout', 'paypal_payout'].includes(next)) return 'paypal';
  return next;
}

function normalizeFallbackCountry(value) {
  const next = String(value ?? '').trim().toUpperCase();
  return next ? next.slice(0, 2) : null;
}

function normalizeFinalApprovalStatus(value) {
  return Object.values(FINAL_APPROVAL_STATUSES).includes(value)
    ? value
    : null;
}

function resolveExecutionMode({ normalized, input = {} }) {
  const explicit = normalizeExecutionMode(input.executionMode);
  if (explicit) return explicit;

  if ((input.paymentRail || 'x402') === 'x402' && (input.paymentTargetUrl || normalized.paymentTargetUrl)) {
    return EXECUTION_MODES.X402_DIRECT;
  }

  const fallbackProvider = normalizeFallbackProvider(input.fallbackProvider);
  const fallbackProductType = normalizeFallbackProductType(input.fallbackProductType);

  if (fallbackProvider === 'laso' && fallbackProductType === 'gift_card') {
    return EXECUTION_MODES.GIFT_CARD_FALLBACK;
  }

  if (fallbackProvider === 'laso' && fallbackProductType === 'prepaid_card') {
    return EXECUTION_MODES.PREPAID_CARD_FALLBACK;
  }

  if (fallbackProvider === 'laso' && fallbackProductType === 'venmo') {
    return EXECUTION_MODES.VENMO_PAYOUT_FALLBACK;
  }

  if (fallbackProvider === 'laso' && fallbackProductType === 'paypal') {
    return EXECUTION_MODES.PAYPAL_PAYOUT_FALLBACK;
  }

  if (normalized.productType !== 'digital' && (normalized.sourceUrl || input.sourceUrl)) {
    return EXECUTION_MODES.BROWSER_CHECKOUT;
  }

  return EXECUTION_MODES.MANUAL_CHECKOUT_REQUIRED;
}

function resolveFinalApprovalState(input = {}) {
  const explicitRequired = typeof input.finalApprovalRequired === 'boolean'
    ? input.finalApprovalRequired
    : true;
  const explicitStatus = normalizeFinalApprovalStatus(input.finalApprovalStatus);

  if (!explicitRequired) {
    return {
      finalApprovalRequired: false,
      finalApprovalStatus: FINAL_APPROVAL_STATUSES.NOT_REQUIRED,
    };
  }

  return {
    finalApprovalRequired: true,
    finalApprovalStatus: explicitStatus || FINAL_APPROVAL_STATUSES.PENDING,
  };
}

function buildApprovalSummary(item) {
  const required = item.finalApprovalRequired !== false;
  const status = required
    ? normalizeFinalApprovalStatus(item.finalApprovalStatus) || FINAL_APPROVAL_STATUSES.PENDING
    : FINAL_APPROVAL_STATUSES.NOT_REQUIRED;

  return {
    required,
    status,
    canApprove: required && status !== FINAL_APPROVAL_STATUSES.APPROVED,
    approved: !required || status === FINAL_APPROVAL_STATUSES.APPROVED,
  };
}

export function normalizeWishlistItem({ sourceUrl, scraped = {} }) {
  return {
    sourceUrl,
    merchant: deriveMerchant(sourceUrl),
    normalizedTitle: scraped.title?.trim() || titleFromUrl(sourceUrl),
    currentPrice: parsePrice(scraped.price),
    targetPrice: parsePrice(scraped.price),
    imageUrl: scraped.imageUrl || null,
    currency: scraped.currency || 'USD',
    productType: inferProductType({ title: scraped.title, category: scraped.category, sourceUrl }),
    confidenceScore: typeof scraped.confidenceScore === 'number' ? scraped.confidenceScore : 0.75,
    variant: scraped.variant || null,
  };
}

export function hydrateWishlistPreview({ sourceUrl, preview = {} }) {
  return {
    sourceUrl,
    merchant: preview.merchant || deriveMerchant(sourceUrl),
    normalizedTitle: preview.normalizedTitle?.trim() || titleFromUrl(sourceUrl),
    currentPrice: parsePrice(preview.currentPrice),
    targetPrice: parsePrice(preview.targetPrice ?? preview.currentPrice),
    imageUrl: preview.imageUrl || null,
    currency: preview.currency || 'USD',
    productType: preview.productType || inferProductType({ title: preview.normalizedTitle, sourceUrl }),
    confidenceScore: typeof preview.confidenceScore === 'number' ? preview.confidenceScore : 0.75,
  };
}

export function buildPolicy(item) {
  return {
    autoBuyEnabled: item.autoBuyEnabled,
    requireExactVariantMatch: true,
    confidenceThreshold: 0.6,
    supportedMerchants: [item.merchant],
    requireX402OrMpp: true,
  };
}

export function evaluatePurchasePolicy({ item, profile, policy, signals }) {
  const reasons = [];

  if (![ITEM_STATUSES.CONFIRMED, ITEM_STATUSES.PURCHASE_ELIGIBLE].includes(item.status)) {
    reasons.push('confirmation_required');
  }
  if (item.clarificationStatus && item.clarificationStatus !== CLARIFICATION_STATUS.READY) {
    reasons.push('clarification_required');
  }
  if (!policy.autoBuyEnabled) reasons.push('autobuy_disabled');
  if ((item.fundedAmount ?? 0) < (item.fundingGoal ?? 0)) reasons.push('insufficient_funds');
  if (item.productType === 'physical' && !profile.hasShippingAddress) reasons.push('shipping_address_required');
  if ((signals.confidenceScore ?? 0) < (policy.confidenceThreshold ?? 0)) reasons.push('confidence_too_low');
  if ((item.currentPrice ?? 0) > (item.maxPrice ?? item.fundingGoal ?? 0)) reasons.push('price_above_max');
  if (policy.requireExactVariantMatch && !variantsMatch(item.desiredVariant, item.selectedVariant)) {
    reasons.push('variant_mismatch');
  }
  if (!(policy.supportedMerchants || []).includes(item.merchant)) reasons.push('merchant_not_supported');
  if (policy.requireX402OrMpp && !['x402', 'mpp'].includes(signals.paymentRail)) reasons.push('x402_or_mpp_required');
  if ([AVAILABILITY_STATUS.OUT_OF_STOCK, AVAILABILITY_STATUS.UNAVAILABLE].includes(item.availabilityStatus)) {
    reasons.push('source_unavailable');
  }

  return {
    approved: reasons.length === 0,
    reasons,
  };
}

// Estimate shipping and tax to get a realistic total budget
export function estimateCosts({ itemPrice, merchant = '' }) {
  const price = Number(itemPrice) || 0;
  if (price <= 0) return { itemPrice: 0, shipping: 0, tax: 0, total: 0 };

  const host = String(merchant || '').toLowerCase();

  // Merchant-specific shipping thresholds (best effort)
  let shipping;
  if (/amazon/.test(host)) {
    shipping = price >= 25 ? 0 : 6.99;
  } else if (/target|walmart|bestbuy/.test(host)) {
    shipping = price >= 35 ? 0 : 5.99;
  } else if (/nike|adidas/.test(host)) {
    shipping = price >= 50 ? 0 : 8.00;
  } else {
    // Generic: free shipping over $50, otherwise $7.95 or 10% whichever is higher
    shipping = price >= 50 ? 0 : Math.max(7.95, price * 0.10);
  }

  // US average sales tax ~8.5%
  const tax = price * 0.085;

  const total = price + shipping + tax;
  return {
    itemPrice: Number(price.toFixed(2)),
    shipping: Number(shipping.toFixed(2)),
    tax: Number(tax.toFixed(2)),
    total: Number(total.toFixed(2)),
  };
}

export function buildWishlistPreviewResponse({ normalized, profile, scraped }) {
  const ai = scraped?.ai || null;
  const variant = normalized.variant || scraped?.variant || null;
  const hasVariantId = Boolean(variant?.variantId);

  const clarification = buildClarificationState({
    normalized,
    profile,
    desiredVariant: { size: null, color: null },
    sourceType: SOURCE_TYPES.LINK,
    confirmed: hasVariantId, // if URL contains a variant ID, treat the variant as resolved
  });

  const costEstimate = estimateCosts({
    itemPrice: normalized.currentPrice,
    merchant: normalized.merchant,
  });

  const draft = {
    ...normalized,
    sourceType: SOURCE_TYPES.LINK,
    status: ITEM_STATUSES.DRAFT,
    clarificationStatus: clarification.status,
    missingFields: clarification.missingFields,
    desiredVariant: {
      size: '',
      color: ai?.detectedColor || '',
    },
    detectedSize: null,
    detectedColor: ai?.detectedColor || null,
    variant,
    costEstimate, // { itemPrice, shipping, tax, total }
    targetPrice: costEstimate.total || normalized.currentPrice,
    fallbackSearchQuery: ai?.fallbackSearchQuery || null,
    assistantNotes: ai?.notes || null,
    ai: ai
      ? {
        provider: ai.provider,
        model: ai.model,
      }
      : null,
    scrapeMetadata: scraped?.raw?.metadata || {},
  };

  return {
    ...draft,
    draft,
  };
}

export function buildWishlistItem({
  id,
  normalized,
  input = {},
  profile,
  walletContext,
  createdAt,
}) {
  const size = input.size || normalized.desiredVariant?.size || '';
  const color = input.color || normalized.desiredVariant?.color || '';
  const fundingGoal = parsePrice(input.fundingGoal) ?? normalized.currentPrice ?? 0;
  const fundedAmount = parsePrice(input.fundedAmount) ?? parsePrice(input.reservedAmount) ?? 0;
  // If URL contains a specific variant identifier (e.g. Shopify ?variant=), the user already picked
  // the exact item — no clarification needed.
  const sourceUrlStr = String(input.sourceUrl || normalized.sourceUrl || '');
  const hasUrlVariant = /[?&](variant|skuId|asin)=/.test(sourceUrlStr)
    || /\/A-\d+/.test(sourceUrlStr)
    || /\/(dp|gp\/product)\/[A-Z0-9]{10}/i.test(sourceUrlStr)
    || Boolean(input.variant?.variantId || normalized.variant?.variantId);
  const clarification = buildClarificationState({
    normalized,
    profile,
    desiredVariant: { size, color },
    sourceType: input.sourceType || SOURCE_TYPES.LINK,
    confirmed: Boolean(input.confirmAnswers || input.answers || input.confirmedVariant || hasUrlVariant),
  });
  const forceDraft = input.status === ITEM_STATUSES.DRAFT || input.saveAsDraft;
  const status = forceDraft
    ? ITEM_STATUSES.DRAFT
    : clarification.status !== CLARIFICATION_STATUS.READY
      ? ITEM_STATUSES.CLARIFICATION_NEEDED
      : ITEM_STATUSES.CONFIRMED;
  const executionMode = resolveExecutionMode({ normalized, input });
  const approvalState = resolveFinalApprovalState(input);
  const sourceType = input.sourceType || SOURCE_TYPES.LINK;
  const sourceUrl = input.sourceUrl || normalized.sourceUrl || null;
  const browserCheckoutMode = executionMode === EXECUTION_MODES.BROWSER_CHECKOUT;
  const fallbackProvider = normalizeFallbackProvider(input.fallbackProvider);
  const fallbackProductType = normalizeFallbackProductType(input.fallbackProductType);
  const resolvedFallbackProvider = browserCheckoutMode
    ? (fallbackProvider || 'laso')
    : fallbackProvider;
  const resolvedFallbackProductType = browserCheckoutMode
    ? (fallbackProductType || 'prepaid_card')
    : fallbackProductType;
  const fallbackCountry = normalizeFallbackCountry(input.fallbackCountry)
    || (resolvedFallbackProvider === 'laso' ? 'US' : null);
  const walletProvider = walletContext?.walletProvider || null;
  const walletId = walletContext?.walletId || walletContext?.owsWalletId || null;
  const apiCredentialId = walletContext?.apiCredentialId || walletContext?.agentApiKeyId || null;
  const paymentRail = input.paymentRail
    || (executionMode === EXECUTION_MODES.X402_DIRECT
      ? 'x402'
      : executionMode === EXECUTION_MODES.MANUAL_CHECKOUT_REQUIRED
        ? 'manual'
        : 'mpp');

  return {
    id,
    ...normalized,
    sourceType,
    sourceUrl,
    sourceAssetUrl: input.sourceAssetUrl || null,
    desiredVariant: {
      size,
      color,
    },
    selectedVariant: {
      size,
      color,
    },
    fundedAmount,
    reservedAmount: parsePrice(input.reservedAmount) ?? fundedAmount,
    fundingGoal,
    maxPrice: parsePrice(input.maxPrice) ?? normalized.currentPrice ?? 0,
    priority: Number(input.priority || 1),
    autoBuyEnabled: input.autoBuyEnabled ?? true,
    paymentRail,
    paymentTargetUrl: input.paymentTargetUrl || normalized.paymentTargetUrl || null,
    executionMode,
    fallbackProvider: resolvedFallbackProvider,
    fallbackProductType: resolvedFallbackProductType,
    fallbackProductId: input.fallbackProductId || input.fallbackProductCode || null,
    fallbackSearchQuery: String(input.fallbackSearchQuery ?? '').trim() || null,
    fallbackCountry,
    x402Required: true,
    mppRequired: paymentRail === 'mpp',
    walletProvider,
    walletId,
    apiCredentialId,
    owsWalletId: walletId,
    agentApiKeyId: apiCredentialId,
    treasuryAsset: profile.treasuryAsset,
    monitoringEnabled: input.monitoringEnabled ?? Boolean((input.sourceType || SOURCE_TYPES.LINK) === SOURCE_TYPES.LINK && normalized.sourceUrl),
    availabilityStatus: input.availabilityStatus || AVAILABILITY_STATUS.UNKNOWN,
    lastCheckedPrice: parsePrice(input.lastCheckedPrice),
    lastCheckedAt: input.lastCheckedAt || null,
    lastCheckedAvailability: input.lastCheckedAvailability || null,
    status,
    ...approvalState,
    clarificationStatus: clarification.status,
    missingFields: clarification.missingFields,
    createdAt,
    updatedAt: createdAt,
  };
}

export function serializeWishlistItem({ item, profile }) {
  const signals = {
    confidenceScore: item.confidenceScore,
    paymentRail: item.paymentRail,
  };
  const evaluation = evaluatePurchasePolicy({
    item,
    profile,
    policy: buildPolicy(item),
    signals,
  });

  return {
    ...item,
    status: deriveLifecycleStatus(item, evaluation),
    evaluation,
    approval: buildApprovalSummary(item),
    isFocused: profile.focusItemId === item.id,
    purchaseMode: profile.purchaseMode,
    monitoring: {
      enabled: Boolean(item.monitoringEnabled),
      availabilityStatus: item.availabilityStatus || AVAILABILITY_STATUS.UNKNOWN,
      lastCheckedPrice: item.lastCheckedPrice,
      lastCheckedAt: item.lastCheckedAt,
      lastCheckedAvailability: item.lastCheckedAvailability,
    },
  };
}

export function serializePublicProfile({ profile, walletContext }) {
  return {
    fullName: profile.fullName,
    shareSlug: profile.shareSlug,
    visibility: profile.visibility,
    purchaseMode: profile.purchaseMode,
    focusItemId: profile.focusItemId,
    treasuryAsset: profile.treasuryAsset,
    treasuryBalance: Number(walletContext.lastKnownBalance ?? 0),
    notificationsEnabled: Boolean(profile.notificationPreferences?.enabled ?? true),
    surpriseModeEnabled: Boolean(profile.notificationPreferences?.surpriseMode),
    walletContext: {
      fundingAddress: walletContext.fundingAddress,
      chainId: walletContext.chainId,
      treasuryAsset: walletContext.treasuryAsset,
    },
    gifting: {
      treasuryEnabled: true,
      itemEnabled: true,
    },
    notifications: {
      surpriseMode: Boolean(profile.notificationPreferences?.surpriseMode),
      revealBehavior: profile.notificationPreferences?.revealBehavior || 'after_purchase',
    },
  };
}

export function serializePublicWishlistItem({ item, profile }) {
  const amountRemaining = Math.max(0, Number(item.fundingGoal ?? 0) - Number(item.fundedAmount ?? 0));
  const approval = buildApprovalSummary(item);

  return {
    id: item.id,
    sourceType: item.sourceType,
    normalizedTitle: item.normalizedTitle,
    merchant: item.merchant,
    imageUrl: item.imageUrl,
    currency: item.currency,
    productType: item.productType,
    currentPrice: item.currentPrice,
    fundingGoal: item.fundingGoal,
    fundedAmount: item.fundedAmount,
    amountRemaining,
    priority: item.priority,
    queueRank: item.queueRank,
    isFocused: profile.focusItemId === item.id,
    status: item.status,
    purchaseMode: profile.purchaseMode,
    executionMode: item.executionMode || EXECUTION_MODES.MANUAL_CHECKOUT_REQUIRED,
    approval,
    giftingEnabled: [ITEM_STATUSES.CONFIRMED, ITEM_STATUSES.PURCHASE_ELIGIBLE].includes(item.status),
    availabilityStatus: item.availabilityStatus || AVAILABILITY_STATUS.UNKNOWN,
  };
}

export function rankWishlistItems(items, profile) {
  const sorted = [...items].sort((left, right) => {
    if (profile.purchaseMode === PURCHASE_MODES.SINGLE_ITEM_FOCUS) {
      if (left.id === profile.focusItemId) return -1;
      if (right.id === profile.focusItemId) return 1;
    }

    if ((left.priority ?? 0) !== (right.priority ?? 0)) {
      return (left.priority ?? 0) - (right.priority ?? 0);
    }

    return new Date(right.createdAt || 0).getTime() - new Date(left.createdAt || 0).getTime();
  });

  return sorted.map((item, index) => ({
    ...item,
    queueRank: index + 1,
  }));
}

export function selectPurchaseCandidate(items, profile) {
  const ranked = rankWishlistItems(items, profile);

  if (profile.purchaseMode === PURCHASE_MODES.SINGLE_ITEM_FOCUS && profile.focusItemId) {
    return ranked.find((item) => item.id === profile.focusItemId) || null;
  }

  return ranked[0] || null;
}

export function createScreenshotDraft({ profile, input = {} }) {
  const normalized = hydrateWishlistPreview({
    sourceUrl: input.sourceUrl || '',
    preview: {
      normalizedTitle: input.normalizedTitle || 'Screenshot wishlist item',
      imageUrl: input.imageUrl || input.sourceAssetUrl || null,
      productType: input.productType || 'physical',
      confidenceScore: 0,
    },
  });

  const sourceType = SOURCE_TYPES.SCREENSHOT;
  const desiredVariant = {
    size: profile.jeansSize || null,
    color: null,
  };
  const clarification = buildClarificationState({
    normalized: {
      ...normalized,
      merchant: null,
      currentPrice: null,
    },
    profile,
    desiredVariant,
    sourceType,
    confirmed: false,
  });

  const draft = {
    ...normalized,
    merchant: null,
    currentPrice: null,
    targetPrice: null,
    sourceType,
    sourceAssetUrl: input.imageUrl || input.sourceAssetUrl || null,
    desiredVariant,
    status: ITEM_STATUSES.DRAFT,
    clarificationStatus: clarification.status,
    missingFields: clarification.missingFields,
  };

  return {
    ...draft,
    draft,
  };
}

export function buildClarificationState({
  normalized,
  profile,
  desiredVariant = {},
  sourceType = SOURCE_TYPES.LINK,
  confirmed = false,
}) {
  const missingFields = [];
  const isPhysical = normalized.productType !== 'digital';

  if (!normalized.merchant || normalized.merchant === 'unknown-merchant') {
    missingFields.push({
      field: 'merchant',
      reason: sourceType === SOURCE_TYPES.SCREENSHOT ? 'merchant_not_extracted_from_image' : 'merchant_not_confident',
      suggestedValue: null,
    });
  }

  if (normalized.currentPrice === null || normalized.currentPrice === undefined) {
    missingFields.push({
      field: 'price',
      reason: sourceType === SOURCE_TYPES.SCREENSHOT ? 'price_not_extracted_from_image' : 'price_not_found',
      suggestedValue: null,
    });
  }

  // If the variant is explicitly confirmed (e.g. URL had ?variant=XXX), skip size/color checks.
  if (isPhysical && !confirmed) {
    if (!desiredVariant.size) {
      missingFields.push({
        field: 'size',
        reason: 'size_requires_confirmation',
        suggestedValue: null,
      });
    }

    if (!desiredVariant.color) {
      missingFields.push({
        field: 'color',
        reason: 'color_requires_confirmation',
        suggestedValue: null,
      });
    }

    if (!desiredVariant.size || !desiredVariant.color) {
      missingFields.push({
        field: 'exact_variant',
        reason: 'variant_requires_confirmation',
        suggestedValue: null,
      });
    }
  }

  return {
    status: missingFields.length === 0 ? CLARIFICATION_STATUS.READY : CLARIFICATION_STATUS.NEEDS_USER_INPUT,
    missingFields,
  };
}

export function deriveLifecycleStatus(item, evaluation) {
  if (item.status === ITEM_STATUSES.DRAFT) return ITEM_STATUSES.DRAFT;
  if (item.clarificationStatus !== CLARIFICATION_STATUS.READY) return ITEM_STATUSES.CLARIFICATION_NEEDED;
  if (evaluation.approved) return ITEM_STATUSES.PURCHASE_ELIGIBLE;
  return ITEM_STATUSES.CONFIRMED;
}
