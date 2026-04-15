import { existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';

import {
  hasOkxWorkerProvisioner,
  isOkxManagedWalletId,
  provisionOkxManagedWallet,
} from './okx-worker-provisioner.js';
import { deriveOwsChainId } from './ows.js';

const DEFAULT_OKX_CHAIN_ID = 'eip155:196';

function normalizeValue(value) {
  const next = String(value ?? '').trim();
  return next.length > 0 ? next : null;
}

function normalizeProvider(value, fallback = 'okx') {
  const normalized = String(value ?? '').trim().toLowerCase();
  if (['okx', 'onchainos', 'xlayer', 'x-layer'].includes(normalized)) return 'okx';
  if (normalized === 'ows') return 'ows';
  return fallback;
}

function isPlaceholder(value) {
  return !value || String(value).toLowerCase().includes('demo');
}

function firstRealValue(...values) {
  for (const value of values) {
    const next = normalizeValue(value);
    if (next && !isPlaceholder(next)) return next;
  }

  return null;
}

function firstConfiguredValue(...values) {
  for (const value of values) {
    const next = normalizeValue(value);
    if (next) return next;
  }

  return null;
}

export function hasOkxCredentialSignal(env = process.env) {
  return Boolean(firstConfiguredValue(
    env.OKX_API_KEY,
    env.ONCHAINOS_API_KEY,
    env.OKX_SECRET_KEY,
    env.ONCHAINOS_SECRET_KEY,
    env.OKX_PASSPHRASE,
    env.ONCHAINOS_PASSPHRASE,
  ));
}

export function hasOkxAuthCredentials(env = process.env) {
  return Boolean(
    firstConfiguredValue(env.OKX_API_KEY, env.ONCHAINOS_API_KEY)
    && firstConfiguredValue(env.OKX_SECRET_KEY, env.ONCHAINOS_SECRET_KEY)
    && firstConfiguredValue(env.OKX_PASSPHRASE, env.ONCHAINOS_PASSPHRASE),
  );
}

function isEvmAddress(value) {
  return /^0x[a-fA-F0-9]{40}$/.test(String(value ?? '').trim());
}

function parseBool(value, fallback = false) {
  if (value === undefined || value === null) return fallback;
  const normalized = String(value).trim().toLowerCase();
  if (['1', 'true', 'yes', 'on'].includes(normalized)) return true;
  if (['0', 'false', 'no', 'off'].includes(normalized)) return false;
  return fallback;
}

export function shouldUseOkxManagedTreasuries(env = process.env) {
  return parseBool(env.OKX_PER_USER_TREASURIES, false) || hasOkxWorkerProvisioner(env);
}

function safeParseJson(value) {
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

function providerModeFromProfile(profile = {}) {
  return normalizeProvider(profile.walletMode || profile.walletProvider, null);
}

function providerFromWalletContext(walletContext = {}) {
  const explicitProvider = normalizeProvider(walletContext.walletProvider, null);
  if (explicitProvider) return explicitProvider;

  const normalizedChainId = String(walletContext.chainId ?? '').trim().toLowerCase();
  if (
    normalizedChainId === DEFAULT_OKX_CHAIN_ID
    || normalizedChainId === 'xlayer:mainnet'
    || normalizedChainId === 'xlayer:196'
    || normalizedChainId === 'okb:196'
  ) {
    return 'okx';
  }

  return null;
}

export function resolveWalletProviderId({ env = process.env, profile = {}, walletContext = {} } = {}) {
  const persistedProvider = providerFromWalletContext(walletContext) || providerModeFromProfile(profile);
  return normalizeProvider(
    persistedProvider
      || env.WALLET_PROVIDER
      || env.TREASURY_PROVIDER
      || env.WORKER_SPEND_PROVIDER
      || (hasOkxCredentialSignal(env) ? 'okx' : null)
      || 'okx',
  );
}

export function deriveWalletChainId({ treasuryAsset = 'USDC', env = process.env, profile = {}, walletContext = {}, providerId = null } = {}) {
  const provider = providerId || resolveWalletProviderId({ env, profile, walletContext });
  if (provider === 'ows') {
    return deriveOwsChainId(treasuryAsset);
  }

  return firstConfiguredValue(
    env.OKX_CHAIN_ID,
    env.ONCHAINOS_CHAIN_ID,
    env.TREASURY_CHAIN_ID,
    DEFAULT_OKX_CHAIN_ID,
  );
}

function resolveOkxFundingAddress(env = process.env, walletContext = {}) {
  const existingProvider = providerFromWalletContext(walletContext);
  return firstRealValue(
    existingProvider === 'okx' && isEvmAddress(walletContext.fundingAddress) ? walletContext.fundingAddress : null,
    shouldUseOkxManagedTreasuries(env)
      ? null
      : firstRealValue(
          env.OKX_FUNDING_ADDRESS,
          env.ONCHAINOS_FUNDING_ADDRESS,
          env.ONCHAINOS_EVM_ADDRESS,
          env.ONCHAINOS_ADDRESS,
          env.TREASURY_FUNDING_ADDRESS,
        ),
  );
}

function resolveOkxWalletId(env = process.env, profile = {}, walletContext = {}) {
  const existingProvider = providerFromWalletContext(walletContext);
  return firstConfiguredValue(
    existingProvider === 'okx' && isOkxManagedWalletId(walletContext.walletId || walletContext.owsWalletId)
      ? firstRealValue(walletContext.walletId || walletContext.owsWalletId)
      : null,
    env.OKX_WALLET_ID,
    env.ONCHAINOS_WALLET_ID,
    env.OKX_ACCOUNT_ID,
    env.ONCHAINOS_ACCOUNT_ID,
    shouldUseOkxManagedTreasuries(env) ? null : `okx:${profile.userId}`,
  );
}

function resolveOkxPolicyId(env = process.env, walletContext = {}) {
  const existingProvider = providerFromWalletContext(walletContext);
  return firstConfiguredValue(
    existingProvider === 'okx' ? firstRealValue(walletContext.owsPolicyId) : null,
    env.OKX_POLICY_ID,
    env.ONCHAINOS_POLICY_ID,
    'okx-managed-policy',
  );
}

function resolveOkxCredentialId(env = process.env, walletContext = {}) {
  const existingProvider = providerFromWalletContext(walletContext);
  return firstConfiguredValue(
    existingProvider === 'okx' ? firstRealValue(walletContext.agentApiKeyId) : null,
    env.OKX_API_KEY_ID,
    env.ONCHAINOS_API_KEY_ID,
    env.OKX_API_KEY ? 'okx-api-key' : null,
    env.ONCHAINOS_API_KEY ? 'onchainos-api-key' : null,
  );
}

function resolveOkxWalletName(env = process.env, profile = {}, walletContext = {}) {
  const existingProvider = providerFromWalletContext(walletContext);
  return firstConfiguredValue(
    existingProvider === 'okx' ? walletContext.walletName : null,
    env.OKX_WALLET_NAME,
    env.ONCHAINOS_WALLET_NAME,
    `${profile.userId}-okx-treasury`,
  );
}

function inspectOnchainOsRuntime(env = process.env) {
  const cliPath = firstConfiguredValue(env.ONCHAINOS_CLI_PATH, env.OKX_CLI_PATH, 'onchainos');
  const timeoutCandidate = Number(env.ONCHAINOS_STATUS_TIMEOUT_MS || 3000);
  const timeoutMs = Number.isFinite(timeoutCandidate) && timeoutCandidate > 0 ? timeoutCandidate : 3000;
  const cliInstalled = cliPath.includes('/')
    ? existsSync(cliPath)
    : true;

  if (!cliInstalled) {
    return {
      cliPath,
      cliInstalled: false,
      loggedIn: false,
      apiKeyConfigured: hasOkxAuthCredentials(env),
      apiCredentialsConfigured: hasOkxAuthCredentials(env),
      readyForWorker: false,
    };
  }

  const status = spawnSync(cliPath, ['wallet', 'status', '--chain', 'xlayer'], {
    encoding: 'utf8',
    env,
    timeout: timeoutMs,
  });
  const parsed = status.status === 0 ? safeParseJson(status.stdout || '{}') : null;
  const loggedIn = Boolean(parsed?.data?.loggedIn);
  const apiCredentialsConfigured = hasOkxAuthCredentials(env);
  const binaryMissing = status.error?.code === 'ENOENT';
  const timedOut = status.error?.code === 'ETIMEDOUT';

  return {
    cliPath,
    cliInstalled: !binaryMissing,
    loggedIn,
    apiKeyConfigured: apiCredentialsConfigured,
    apiCredentialsConfigured,
    timedOut,
    readyForWorker: loggedIn && apiCredentialsConfigured && !timedOut,
  };
}

class OwsWalletProvider {
  constructor({ env = process.env, owsService }) {
    this.id = 'ows';
    this.env = env;
    this.owsService = owsService;
  }

  authNetwork() {
    return 'base';
  }

  walletLabel() {
    return 'Legacy EVM wallet';
  }

  deriveChainId(treasuryAsset) {
    return deriveOwsChainId(treasuryAsset);
  }

  canProvision(profile) {
    return this.owsService.canProvision(profile);
  }

  hasSpendContext(walletContext = {}) {
    return Boolean(
      firstRealValue(walletContext.fundingAddress)
      && firstRealValue(walletContext.owsWalletId)
      && firstRealValue(walletContext.agentApiKeyId),
    );
  }

  buildSetupPlan({ profile, walletContext }) {
    return {
      provider: this.id,
      ...this.owsService.buildSetupPlan({ profile, walletContext }),
    };
  }

  async provisionWalletContext({ profile, walletContext }) {
    const provisioned = await this.owsService.provisionWalletContext({ profile, walletContext });
    return {
      ...provisioned,
      walletContext: {
        ...provisioned.walletContext,
        walletProvider: this.id,
      },
    };
  }
}

class OkxWalletProvider {
  constructor({ env = process.env, fetchImpl = globalThis.fetch }) {
    this.id = 'okx';
    this.env = env;
    this.fetchImpl = fetchImpl;
  }

  authNetwork() {
    return 'xlayer';
  }

  walletLabel() {
    return 'OKX-compatible wallet';
  }

  deriveChainId(treasuryAsset) {
    return deriveWalletChainId({
      treasuryAsset,
      env: this.env,
      providerId: this.id,
    });
  }

  canProvision(profile = {}, walletContext = {}) {
    return Boolean(
      hasOkxAuthCredentials(this.env)
      && (
        hasOkxWorkerProvisioner(this.env)
        || isEvmAddress(resolveOkxFundingAddress(this.env, walletContext))
      ),
    );
  }

  hasSpendContext(walletContext = {}) {
    return Boolean(
      isEvmAddress(walletContext.fundingAddress)
      && firstConfiguredValue(walletContext.chainId)
      && firstConfiguredValue(walletContext.treasuryAsset)
      && firstConfiguredValue(walletContext.agentApiKeyId),
    );
  }

  buildSetupPlan({ profile, walletContext }) {
    const runtime = inspectOnchainOsRuntime(this.env);
    const workerBackedProvisioning = hasOkxWorkerProvisioner(this.env);
    const effectiveRuntime = workerBackedProvisioning
      ? {
          ...runtime,
          readyForWorker: this.hasSpendContext(walletContext),
          mode: 'worker_internal',
        }
      : runtime;
    return {
      provider: this.id,
      mode: 'okx_agentic_wallet',
      configured: this.canProvision(profile, walletContext),
      missingLiveEnv: [
        !hasOkxAuthCredentials(this.env) ? 'OKX_API_KEY, OKX_SECRET_KEY, and OKX_PASSPHRASE (or ONCHAINOS equivalents)' : null,
        !workerBackedProvisioning && !resolveOkxFundingAddress(this.env, walletContext)
          ? 'OKX_FUNDING_ADDRESS or ONCHAINOS_EVM_ADDRESS'
          : null,
        shouldUseOkxManagedTreasuries(this.env) && !workerBackedProvisioning
          ? 'OKX_WORKER_PROVISION_URL and WORKER_INTERNAL_SECRET'
          : null,
      ].filter(Boolean),
      wallet: {
        userId: profile.userId,
        walletId: resolveOkxWalletId(this.env, profile, walletContext),
        walletName: resolveOkxWalletName(this.env, profile, walletContext),
        chainId: this.deriveChainId(walletContext.treasuryAsset || profile.treasuryAsset || 'USDC'),
        treasuryAsset: walletContext.treasuryAsset || profile.treasuryAsset || 'USDC',
        fundingAddress: resolveOkxFundingAddress(this.env, walletContext),
      },
      policy: {
        policyId: resolveOkxPolicyId(this.env, walletContext),
        attachesToWalletId: resolveOkxWalletId(this.env, profile, walletContext),
      },
      agentKey: {
        agentKeyId: resolveOkxCredentialId(this.env, walletContext),
        agentKeyName: 'okx-agentic-wallet',
        attachesToWalletId: resolveOkxWalletId(this.env, profile, walletContext),
        attachesToPolicyId: resolveOkxPolicyId(this.env, walletContext),
        tokenPath: null,
      },
      runtime: effectiveRuntime,
      bootstrap: [
        {
          step: 'configure_api_key',
          command: 'railway variables set OKX_API_KEY=<redacted> OKX_SECRET_KEY=<redacted> OKX_PASSPHRASE=<redacted>',
        },
        {
          step: workerBackedProvisioning ? 'configure_worker_provisioning' : 'configure_funding_address',
          command: workerBackedProvisioning
            ? 'railway variables set OKX_WORKER_PROVISION_URL=http://worker.railway.internal:8080 WORKER_INTERNAL_SECRET=<redacted>'
            : 'railway variables set OKX_FUNDING_ADDRESS=<xlayer_treasury_address>',
        },
        {
          step: 'worker_login',
          command: 'onchainos wallet login --chain xlayer',
        },
      ],
      notes: [
        'Owner identity comes from a wallet signature. Treasury execution happens through the managed OnchainOS wallet.',
        'X Layer is the default live spend network for WANT! in this configuration.',
        workerBackedProvisioning
          ? 'Each signed-in user gets a distinct managed X Layer treasury address.'
          : 'Set a real X Layer treasury address before turning on live spend.',
      ],
    };
  }

  async provisionWalletContext({ profile, walletContext }) {
    const managedWallet = hasOkxWorkerProvisioner(this.env)
      ? await provisionOkxManagedWallet({
          env: this.env,
          profile,
          walletContext,
          fetchImpl: this.fetchImpl,
        })
      : null;
    const nextWalletContext = {
      ...walletContext,
      userId: profile.userId,
      walletProvider: this.id,
      walletId: managedWallet?.walletId || resolveOkxWalletId(this.env, profile, walletContext),
      apiCredentialId: managedWallet?.apiCredentialId || resolveOkxCredentialId(this.env, walletContext),
      owsWalletId: managedWallet?.walletId || resolveOkxWalletId(this.env, profile, walletContext),
      owsPolicyId: resolveOkxPolicyId(this.env, walletContext),
      agentApiKeyId: managedWallet?.apiCredentialId || resolveOkxCredentialId(this.env, walletContext),
      walletName: managedWallet?.walletName || resolveOkxWalletName(this.env, profile, walletContext),
      fundingAddress: managedWallet?.fundingAddress || resolveOkxFundingAddress(this.env, walletContext) || walletContext.fundingAddress,
      chainId: managedWallet?.chainId || this.deriveChainId(profile.treasuryAsset || walletContext.treasuryAsset || 'USDC'),
      treasuryAsset: profile.treasuryAsset || managedWallet?.treasuryAsset || walletContext.treasuryAsset || 'USDC',
      provisionedAt: this.canProvision(profile, walletContext)
        ? walletContext.provisionedAt || new Date().toISOString()
        : walletContext.provisionedAt,
      updatedAt: new Date().toISOString(),
    };

    return {
      walletContext: nextWalletContext,
      provisioned: this.hasSpendContext(nextWalletContext),
      walletCreated: false,
      policyCreated: false,
      agentKeyCreated: false,
      provider: this.id,
    };
  }
}

export function createWalletProvider({ env = process.env, owsService, profile = {}, walletContext = {}, fetchImpl = globalThis.fetch } = {}) {
  const providerId = resolveWalletProviderId({ env, profile, walletContext });
  if (providerId === 'ows') {
    return new OwsWalletProvider({
      env,
      owsService,
    });
  }

  return new OkxWalletProvider({ env, fetchImpl });
}

export function isSupportedSpendChain(chainId = '') {
  const normalized = String(chainId).trim().toLowerCase();
  return ['eip155:196', 'xlayer:mainnet', 'eip155:8453', 'base:mainnet'].includes(normalized);
}

export function normalizeWalletMode(mode = null) {
  return resolveWalletProviderId({ profile: { walletMode: mode } }) === 'ows' ? 'OWS' : 'OKX';
}

export function walletProviderSummary({ env = process.env, profile = {}, walletContext = {}, owsService } = {}) {
  const provider = createWalletProvider({ env, profile, walletContext, owsService });
  return {
    id: provider.id,
    walletLabel: provider.walletLabel(),
    authNetwork: provider.authNetwork(),
    canProvision: provider.canProvision(profile, walletContext),
    spendContextReady: provider.hasSpendContext(walletContext),
    x402Ready: isSupportedSpendChain(walletContext.chainId || provider.deriveChainId(profile.treasuryAsset || walletContext.treasuryAsset || 'USDC')),
  };
}

export function shouldProvisionWallet({ env = process.env, profile = {}, walletContext = {}, owsService } = {}) {
  const provider = createWalletProvider({ env, profile, walletContext, owsService });
  return parseBool(env.AUTO_PROVISION_WALLET, true) && provider.canProvision(profile, walletContext);
}
