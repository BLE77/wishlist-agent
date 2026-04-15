function normalizeValue(value) {
  const next = String(value ?? '').trim();
  return next.length > 0 ? next : null;
}

function normalizeAddress(value) {
  const next = normalizeValue(value);
  return next && /^0x[a-fA-F0-9]{40}$/.test(next) ? next : null;
}

function parseJsonOutput(value) {
  const text = normalizeValue(value);
  if (!text) return null;

  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

export function isOkxManagedWalletId(value) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(String(value ?? '').trim());
}

export function resolveOkxWorkerProvisionBaseUrl(env = process.env) {
  return normalizeValue(
    env.OKX_WORKER_PROVISION_URL
    || env.WORKER_INTERNAL_URL
    || env.OKX_WORKER_INTERNAL_URL,
  );
}

export function hasOkxWorkerProvisioner(env = process.env) {
  return Boolean(
    resolveOkxWorkerProvisionBaseUrl(env)
    && normalizeValue(env.WORKER_INTERNAL_SECRET),
  );
}

function resolveProvisionEndpoint(baseUrl) {
  return new URL('/internal/okx/wallets/provision', baseUrl).toString();
}

export async function provisionOkxManagedWallet({
  env = process.env,
  profile = {},
  walletContext = {},
  fetchImpl = globalThis.fetch,
} = {}) {
  if (!hasOkxWorkerProvisioner(env)) {
    throw new Error('Worker-backed OKX provisioning is not configured');
  }

  if (typeof fetchImpl !== 'function') {
    throw new Error('Global fetch is unavailable for worker-backed OKX provisioning');
  }

  const endpoint = resolveProvisionEndpoint(resolveOkxWorkerProvisionBaseUrl(env));
  const existingWalletId = isOkxManagedWalletId(walletContext.walletId || walletContext.owsWalletId)
    ? (walletContext.walletId || walletContext.owsWalletId)
    : null;
  const response = await fetchImpl(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-worker-internal-secret': String(env.WORKER_INTERNAL_SECRET),
    },
    body: JSON.stringify({
      userId: profile.userId || walletContext.userId || null,
      existingWalletId,
      chainSelector: 'xlayer',
    }),
  });

  const rawBody = await response.text();
  const body = parseJsonOutput(rawBody);
  if (!response.ok) {
    throw new Error(
      body?.message
      || body?.error
      || `Worker-backed OKX provisioning failed with HTTP ${response.status}`,
    );
  }

  const wallet = body?.wallet || {};
  const walletId = normalizeValue(wallet.walletId);
  const fundingAddress = normalizeAddress(wallet.fundingAddress);
  if (!walletId || !fundingAddress) {
    throw new Error('Worker-backed OKX provisioning returned an incomplete wallet payload');
  }

  return {
    walletProvider: 'okx',
    walletId,
    apiCredentialId: normalizeValue(wallet.apiCredentialId),
    walletName: normalizeValue(wallet.walletName),
    fundingAddress,
    chainId: normalizeValue(wallet.chainId) || 'eip155:196',
    treasuryAsset: normalizeValue(wallet.treasuryAsset) || 'USDC',
  };
}
