function normalizeValue(value) {
  if (value === null || value === undefined) return null;
  const next = String(value).trim();
  return next.length > 0 ? next : null;
}

function normalizeAsset(value) {
  const next = normalizeValue(value);
  return next ? next.toUpperCase() : null;
}

export function resolveWalletScope({ profile = {}, walletContext = {} } = {}) {
  const owsWalletId = normalizeValue(walletContext.owsWalletId ?? profile.owsWalletId);
  const agentApiKeyId = normalizeValue(walletContext.agentApiKeyId);
  const walletName = normalizeValue(walletContext.walletName);
  const walletSecret = normalizeValue(walletContext.walletSecret);
  const walletSecretKind = normalizeValue(walletContext.walletSecretKind);
  const fundingAddress = normalizeValue(walletContext.fundingAddress);
  const chainId = normalizeValue(walletContext.chainId);
  const treasuryAsset = normalizeAsset(walletContext.treasuryAsset ?? profile.treasuryAsset);
  const availableBalance = Number(walletContext.availableBalance ?? walletContext.lastKnownBalance ?? 0);
  const lastKnownBalance = Number(walletContext.lastKnownBalance ?? walletContext.availableBalance ?? 0);

  const missingFields = [];
  if (!owsWalletId) missingFields.push('owsWalletId');
  if (!agentApiKeyId) missingFields.push('agentApiKeyId');
  if (!fundingAddress) missingFields.push('fundingAddress');
  if (!chainId) missingFields.push('chainId');
  if (!treasuryAsset) missingFields.push('treasuryAsset');

  return {
    owsWalletId,
    agentApiKeyId,
    walletName,
    walletSecret,
    walletSecretKind,
    fundingAddress,
    chainId,
    treasuryAsset,
    availableBalance,
    lastKnownBalance,
    lastSyncedAt: walletContext.lastSyncedAt ?? null,
    missingFields,
    readyForSpend: missingFields.length === 0,
  };
}

export function itemMatchesWalletScope(item = {}, walletScope = {}) {
  if (item.owsWalletId && walletScope.owsWalletId && item.owsWalletId !== walletScope.owsWalletId) {
    return false;
  }

  if (item.treasuryAsset && walletScope.treasuryAsset && normalizeAsset(item.treasuryAsset) !== walletScope.treasuryAsset) {
    return false;
  }

  if (item.chainId && walletScope.chainId && item.chainId !== walletScope.chainId) {
    return false;
  }

  return true;
}

export function summarizeWalletScope(walletScope = {}) {
  return {
    owsWalletId: walletScope.owsWalletId ?? null,
    agentApiKeyId: walletScope.agentApiKeyId ?? null,
    walletName: walletScope.walletName ?? null,
    walletSecretKind: walletScope.walletSecretKind ?? null,
    fundingAddress: walletScope.fundingAddress ?? null,
    chainId: walletScope.chainId ?? null,
    treasuryAsset: walletScope.treasuryAsset ?? null,
    availableBalance: Number(walletScope.availableBalance ?? 0),
    lastKnownBalance: Number(walletScope.lastKnownBalance ?? 0),
    readyForSpend: Boolean(walletScope.readyForSpend),
    missingFields: Array.isArray(walletScope.missingFields) ? [...walletScope.missingFields] : [],
  };
}
