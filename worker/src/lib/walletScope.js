function normalizeValue(value) {
  if (value === null || value === undefined) return null;
  const next = String(value).trim();
  return next.length > 0 ? next : null;
}

function normalizeAsset(value) {
  const next = normalizeValue(value);
  return next ? next.toUpperCase() : null;
}

function normalizeProvider(value) {
  const next = normalizeValue(value);
  return next ? next.toLowerCase() : null;
}

function inferProviderFromChainId(value) {
  const next = normalizeValue(value)?.toLowerCase() ?? null;
  if (!next) return null;
  if (next === 'eip155:196' || next.startsWith('xlayer') || next === 'okb:196') {
    return 'okx';
  }
  return null;
}

export function resolveWalletScope({ profile = {}, walletContext = {} } = {}) {
  const chainId = normalizeValue(walletContext.chainId ?? profile.chainId);
  const walletProvider = normalizeProvider(
    walletContext.walletProvider
    ?? profile.walletProvider
    ?? profile.walletMode
    ?? inferProviderFromChainId(chainId)
    ?? null,
  );
  const walletId = normalizeValue(
    walletContext.walletId
    ?? walletContext.owsWalletId
    ?? profile.walletId
    ?? profile.owsWalletId,
  );
  const apiCredentialId = normalizeValue(
    walletContext.apiCredentialId
    ?? walletContext.agentApiKeyId
    ?? profile.apiCredentialId
    ?? profile.agentApiKeyId,
  );
  const walletName = normalizeValue(walletContext.walletName);
  const walletSecret = normalizeValue(walletContext.walletSecret);
  const walletSecretKind = normalizeValue(walletContext.walletSecretKind);
  const fundingAddress = normalizeValue(walletContext.fundingAddress);
  const treasuryAsset = normalizeAsset(walletContext.treasuryAsset ?? profile.treasuryAsset);
  const availableBalance = Number(walletContext.availableBalance ?? walletContext.lastKnownBalance ?? 0);
  const lastKnownBalance = Number(walletContext.lastKnownBalance ?? walletContext.availableBalance ?? 0);

  const missingFields = [];
  if (!walletProvider) missingFields.push('walletProvider');
  if (!walletId) missingFields.push('walletId');
  if (!apiCredentialId) missingFields.push('apiCredentialId');
  if (!fundingAddress) missingFields.push('fundingAddress');
  if (!chainId) missingFields.push('chainId');
  if (!treasuryAsset) missingFields.push('treasuryAsset');

  return {
    walletProvider,
    walletId,
    apiCredentialId,
    owsWalletId: walletId,
    agentApiKeyId: apiCredentialId,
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
  const itemWalletId = normalizeValue(item.walletId ?? item.owsWalletId);
  const itemApiCredentialId = normalizeValue(item.apiCredentialId ?? item.agentApiKeyId);
  const itemWalletProvider = normalizeProvider(item.walletProvider ?? item.walletMode);

  if (itemWalletId && walletScope.walletId && itemWalletId !== walletScope.walletId) {
    return false;
  }

  if (itemApiCredentialId && walletScope.apiCredentialId && itemApiCredentialId !== walletScope.apiCredentialId) {
    return false;
  }

  if (itemWalletProvider && walletScope.walletProvider && itemWalletProvider !== walletScope.walletProvider) {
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
    walletProvider: walletScope.walletProvider ?? null,
    walletId: walletScope.walletId ?? walletScope.owsWalletId ?? null,
    apiCredentialId: walletScope.apiCredentialId ?? walletScope.agentApiKeyId ?? null,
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
