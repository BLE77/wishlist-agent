import { itemMatchesWalletScope, resolveWalletScope } from './walletScope.js';

function variantsMatch(desiredVariant = {}, selectedVariant = {}) {
  const desiredKeys = Object.keys(desiredVariant);
  return desiredKeys.every((key) => desiredVariant[key] === selectedVariant[key]);
}

function isEligibleStatus(status = 'draft') {
  // `active` is kept as a legacy alias while the backend transitions to
  // explicit confirmation states.
  return ['confirmed', 'funded', 'active', 'purchase_eligible'].includes(status);
}

function parseBooleanLike(value) {
  if (value === null || value === undefined) return false;
  if (typeof value === 'boolean') return value;
  const normalized = String(value).trim().toLowerCase();
  return ['1', 'true', 'yes', 'on'].includes(normalized);
}

function isFinalApprovalRequired(item = {}) {
  return parseBooleanLike(
    item.finalApprovalRequired
    ?? item.requiresFinalApproval
    ?? item.approvalRequired
    ?? false,
  );
}

function isFinalApprovalApproved(item = {}) {
  const status = String(
    item.finalApprovalStatus
    ?? item.approvalStatus
    ?? item.finalApprovalState
    ?? '',
  ).trim().toLowerCase();

  if (parseBooleanLike(item.approved ?? item.finalApproved ?? false)) return true;
  if (item.approvedAt || item.finalApprovedAt) return true;

  return ['approved', 'final_approved', 'ready_to_purchase', 'cleared'].includes(status);
}

function matchesWalletIdentityScope(item = {}, walletScope = {}) {
  const itemWalletId = String(item.walletId ?? item.owsWalletId ?? '').trim() || null;
  const itemApiCredentialId = String(item.apiCredentialId ?? item.agentApiKeyId ?? '').trim() || null;
  const itemWalletProvider = String(item.walletProvider ?? item.walletMode ?? '').trim().toLowerCase() || null;
  const scopeWalletId = String(walletScope.walletId ?? walletScope.owsWalletId ?? '').trim() || null;
  const scopeApiCredentialId = String(walletScope.apiCredentialId ?? walletScope.agentApiKeyId ?? '').trim() || null;
  const scopeWalletProvider = String(walletScope.walletProvider ?? '').trim().toLowerCase() || null;

  if (itemWalletId && scopeWalletId && itemWalletId !== scopeWalletId) return false;
  if (itemApiCredentialId && scopeApiCredentialId && itemApiCredentialId !== scopeApiCredentialId) return false;
  if (itemWalletProvider && scopeWalletProvider && itemWalletProvider !== scopeWalletProvider) return false;

  return true;
}

export function isItemAwaitingFinalApproval(item = {}) {
  return isFinalApprovalRequired(item) && !isFinalApprovalApproved(item);
}

export function evaluateWorkerPolicy({ item, profile, walletContext }) {
  const reasons = [];
  const walletScope = resolveWalletScope({ profile, walletContext });
  const availableBalance = Number(walletScope.availableBalance);
  const treasuryBalance = Number(walletScope.lastKnownBalance ?? walletScope.availableBalance);
  const currentPrice = Number(item.currentPrice ?? item.targetPrice ?? 0);
  const reservedAmount = item.reservedAmount === null || item.reservedAmount === undefined
    ? null
    : Number(item.reservedAmount);
  const confidenceThreshold = Number(item.confidenceThreshold ?? 0.6);
  const hasReservedBudget = reservedAmount !== null && reservedAmount > 0;

  if (!walletScope.readyForSpend) reasons.push('wallet_scope_missing');
  if (!item.autoBuyEnabled) reasons.push('autobuy_disabled');
  if (!isEligibleStatus(item.status)) reasons.push('item_not_active');
  if (item.productType === 'physical' && !profile?.hasShippingAddress) reasons.push('shipping_address_required');
  if (Number(item.confidenceScore ?? 0) < confidenceThreshold) reasons.push('confidence_too_low');
  if (currentPrice > Number(item.maxPrice ?? item.fundingGoal ?? currentPrice)) reasons.push('price_above_max');
  if (currentPrice > treasuryBalance) reasons.push('insufficient_wallet_balance');
  if (hasReservedBudget) {
    if (currentPrice > reservedAmount) reasons.push('insufficient_reserved_budget');
  } else if (currentPrice > availableBalance) {
    reasons.push('insufficient_wallet_balance');
  }
  if (!variantsMatch(item.desiredVariant, item.selectedVariant)) reasons.push('variant_mismatch');
  if (!matchesWalletIdentityScope(item, walletScope)) reasons.push('wallet_scope_mismatch');
  if (item.treasuryAsset && walletScope.treasuryAsset && String(item.treasuryAsset).toUpperCase() !== walletScope.treasuryAsset) reasons.push('treasury_asset_mismatch');
  if (item.chainId && walletScope.chainId && item.chainId !== walletScope.chainId) reasons.push('chain_scope_mismatch');
  if (!['x402', 'mpp'].includes(item.paymentRail)) reasons.push('x402_or_mpp_required');
  if (isItemAwaitingFinalApproval(item)) reasons.push('final_approval_pending');

  return {
    approved: reasons.length === 0,
    reasons,
    walletBalance: treasuryBalance,
    availableBalance,
    treasuryBalance,
    currentPrice,
  };
}

function sortByPriority(items) {
  return [...items].sort((left, right) => {
    const priorityDelta = Number(left.priority ?? Number.MAX_SAFE_INTEGER) - Number(right.priority ?? Number.MAX_SAFE_INTEGER);
    if (priorityDelta !== 0) return priorityDelta;
    return new Date(left.createdAt ?? 0).getTime() - new Date(right.createdAt ?? 0).getTime();
  });
}

export function selectCandidateItem({ profile, walletContext, items }) {
  const mode = profile?.purchaseMode ?? 'priority_queue';
  const walletScope = resolveWalletScope({ profile, walletContext });

  if (!walletScope.readyForSpend) {
    return { item: null, reason: 'wallet_scope_missing' };
  }

  const eligibleItems = sortByPriority(items).filter((item) => {
    if (!itemMatchesWalletScope(item, walletScope)) {
      return false;
    }

    return evaluateWorkerPolicy({ item, profile, walletContext }).approved;
  });

  if (!eligibleItems.length && items.some((item) => isItemAwaitingFinalApproval(item))) {
    return { item: null, reason: 'final_approval_pending' };
  }

  if (mode === 'single_item_focus') {
    if (!profile?.focusItemId) {
      return { item: null, reason: 'focus_item_missing' };
    }

    const focusedItem = eligibleItems.find((item) => item.id === profile.focusItemId);
    return focusedItem
      ? { item: focusedItem, reason: 'focus_item_selected' }
      : { item: null, reason: 'focus_item_not_eligible' };
  }

  return eligibleItems[0]
    ? { item: eligibleItems[0], reason: 'priority_queue_selected' }
    : { item: null, reason: 'no_eligible_items' };
}
