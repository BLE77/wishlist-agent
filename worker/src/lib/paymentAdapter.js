import { spawnSync } from 'node:child_process';

const DEFAULT_SPEND_PROVIDER = 'ows';
const DEFAULT_SPEND_MODE = 'non_live';
const LIVE_MODE_VALUES = new Set(['live', 'live_ready']);
const X402_SUPPORTED_CHAINS = new Set(['eip155:8453', 'base:mainnet']);
const EXECUTION_MODES = {
  X402_DIRECT: 'x402_direct',
  GIFT_CARD_FALLBACK: 'gift_card_fallback',
  PREPAID_CARD_FALLBACK: 'prepaid_card_fallback',
  MANUAL_CHECKOUT_REQUIRED: 'manual_checkout_required',
};
const FALLBACK_PROVIDER_ALIASES = new Map([
  ['gift_card', 'gift_card'],
  ['gift-card', 'gift_card'],
  ['giftcard', 'gift_card'],
  ['gift_card_fallback', 'gift_card'],
  ['gift card', 'gift_card'],
  ['prepaid_card', 'prepaid_card'],
  ['prepaid-card', 'prepaid_card'],
  ['prepaidcard', 'prepaid_card'],
  ['prepaid_card_fallback', 'prepaid_card'],
  ['prepaid card', 'prepaid_card'],
]);

function normalizeMode(value) {
  const next = String(value ?? '').trim().toLowerCase();
  if (LIVE_MODE_VALUES.has(next)) return 'live_ready';
  if (next === 'non_live' || next === 'demo' || next === 'disabled') return 'non_live';
  return DEFAULT_SPEND_MODE;
}

function parseBool(value, fallback = false) {
  if (value === null || value === undefined) return fallback;
  const normalized = String(value).trim().toLowerCase();
  if (['1', 'true', 'yes', 'on'].includes(normalized)) return true;
  if (['0', 'false', 'no', 'off'].includes(normalized)) return false;
  return fallback;
}

function listMissing(values = []) {
  return values.filter(Boolean);
}

function normalizeConfiguredAsset(value) {
  const next = String(value ?? '').trim();
  return next ? next.toUpperCase() : null;
}

function normalizeTargetUrl(value) {
  const next = String(value ?? '').trim();
  if (!next) return null;

  try {
    return new URL(next).toString();
  } catch {
    return null;
  }
}

function normalizeExecutionMode(value, item = {}) {
  if (Object.values(EXECUTION_MODES).includes(value)) {
    return value;
  }

  if (item.paymentRail === 'x402' || item.paymentRail === 'mpp' || item.paymentTargetUrl) {
    return EXECUTION_MODES.X402_DIRECT;
  }

  return null;
}

function normalizeFallbackProvider(value) {
  const direct = String(value ?? '').trim().toLowerCase();
  if (FALLBACK_PROVIDER_ALIASES.has(direct)) {
    return FALLBACK_PROVIDER_ALIASES.get(direct);
  }

  return null;
}

export function resolveFallbackReadiness(item = {}) {
  const executionMode = normalizeExecutionMode(item.executionMode, item);
  if (![
    EXECUTION_MODES.GIFT_CARD_FALLBACK,
    EXECUTION_MODES.PREPAID_CARD_FALLBACK,
  ].includes(executionMode)) {
    return null;
  }

  const expectedProvider = executionMode === EXECUTION_MODES.GIFT_CARD_FALLBACK
    ? 'gift_card'
    : 'prepaid_card';
  const fallbackProvider = normalizeFallbackProvider(item.fallbackProvider);
  const fallbackProductType = String(item.fallbackProductType ?? '').trim().toLowerCase() || null;
  const missingFields = [];

  if (!fallbackProvider) missingFields.push('fallbackProvider');
  else if (fallbackProvider !== expectedProvider) missingFields.push('fallbackProviderMismatch');
  if (!fallbackProductType) missingFields.push('fallbackProductType');

  const state = missingFields.length > 0
    ? `${executionMode}_unconfigured`
    : `${executionMode}_ready`;

  return {
    executionMode,
    expectedProvider,
    provider: fallbackProvider,
    productType: fallbackProductType,
    providerMatches: fallbackProvider === expectedProvider,
    state,
    ready: state.endsWith('_ready'),
    missingFields,
    requiredFields: ['fallbackProvider', 'fallbackProductType'],
  };
}

function parseJsonOutput(value) {
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

export function isX402SupportedChain(chainId) {
  const normalized = String(chainId ?? '').trim().toLowerCase();
  return X402_SUPPORTED_CHAINS.has(normalized);
}

export function resolveSpendReadiness(env = process.env) {
  const provider = String(env.WORKER_SPEND_PROVIDER || DEFAULT_SPEND_PROVIDER).trim().toLowerCase();
  const mode = normalizeMode(env.WORKER_SPEND_MODE);
  const liveRequested = LIVE_MODE_VALUES.has(String(env.WORKER_SPEND_MODE ?? '').trim().toLowerCase());
  const spendDisabled = parseBool(env.WORKER_SPEND_DISABLED, false);

  const requiredFields = provider === 'ows'
    ? ['OWS_WALLET_ID', 'OWS_AGENT_API_KEY_ID', 'OWS_CHAIN_ID', 'OWS_TREASURY_ASSET']
    : ['SPEND_PROVIDER_TOKEN'];

  const missingFields = listMissing(requiredFields.filter((field) => !String(env[field] ?? '').trim()));
  const supportedNetwork = isX402SupportedChain(env.OWS_CHAIN_ID);
  const liveConfigured = mode === 'live_ready' && missingFields.length === 0 && supportedNetwork;
  const state = spendDisabled || mode === 'non_live'
    ? 'non_live'
    : liveConfigured
      ? 'live_ready'
      : missingFields.length === 0 && !supportedNetwork
        ? 'unsupported_network'
      : 'live_unconfigured';

  return {
    provider,
    mode,
    state,
    ready: state === 'live_ready',
    liveRequested,
    missingFields,
    requiredFields,
    config: {
      owsWalletId: env.OWS_WALLET_ID ?? null,
      agentApiKeyId: env.OWS_AGENT_API_KEY_ID ?? null,
      chainId: env.OWS_CHAIN_ID ?? null,
      treasuryAsset: normalizeConfiguredAsset(env.OWS_TREASURY_ASSET),
      networkSupported: supportedNetwork,
      nonLiveMode: state === 'non_live',
      spendDisabled,
    },
  };
}

export class NoopPaymentAdapter {
  constructor({ env = process.env } = {}) {
    this.env = env;
    this.readiness = resolveSpendReadiness(env);
  }

  getSpendReadiness() {
    return {
      ...this.readiness,
      missingFields: [...this.readiness.missingFields],
      requiredFields: [...this.readiness.requiredFields],
      config: { ...this.readiness.config },
    };
  }

  async executePurchase({ item }) {
    const readiness = this.getSpendReadiness();
    const executionMode = normalizeExecutionMode(item.executionMode, item);
    const fallbackReadiness = resolveFallbackReadiness(item);

    if (executionMode === EXECUTION_MODES.MANUAL_CHECKOUT_REQUIRED) {
      return {
        status: 'manual_required',
        code: 'manual_checkout_required',
        message: `${item.normalizedTitle} does not have an autonomous payment route yet and still requires manual checkout.`,
        readiness,
      };
    }

    if (fallbackReadiness) {
      return {
        status: fallbackReadiness.state,
        code: fallbackReadiness.ready
          ? `${executionMode}_adapter_stubbed`
          : `${executionMode}_missing_configuration`,
        message: fallbackReadiness.ready
          ? `${item.normalizedTitle} is configured for ${executionMode === EXECUTION_MODES.GIFT_CARD_FALLBACK ? 'gift-card' : 'prepaid-card'} fallback, but the live fallback executor is not wired yet.`
          : `${item.normalizedTitle} requires ${executionMode === EXECUTION_MODES.GIFT_CARD_FALLBACK ? 'gift-card' : 'prepaid-card'} fallback, but the required fallback configuration is missing.`,
        fallback: fallbackReadiness,
        readiness,
      };
    }

    if (readiness.state === 'non_live') {
      return {
        status: 'non_live',
        code: 'non_live_treasury_mode',
        message: `Spend is intentionally disabled for ${item.normalizedTitle}; the worker is running crypto-first treasury mode only.`,
        readiness,
      };
    }

    if (readiness.state === 'live_unconfigured') {
      return {
        status: 'live_unconfigured',
        code: 'live_spend_missing_config',
        message: `Live spend mode is enabled for ${item.normalizedTitle}, but the required OWS environment config is missing.`,
        readiness,
      };
    }

    if (readiness.state === 'unsupported_network') {
      return {
        status: 'unsupported_network',
        code: 'x402_network_unsupported',
        message: `Live spend is configured for ${item.normalizedTitle}, but ${readiness.config.chainId} is not a supported x402 spend network in this build.`,
        readiness,
      };
    }

    return {
      status: 'live_ready',
      code: 'live_adapter_stubbed',
      message: `Live spend config is present for ${item.normalizedTitle}, but the live execution adapter is not wired yet.`,
      readiness,
    };
  }
}

export class OwsCliPaymentAdapter extends NoopPaymentAdapter {
  constructor({ env = process.env, runPayRequest = null } = {}) {
    super({ env });
    this.runPayRequest = runPayRequest;
  }

  executeCli({ wallet, url, method = 'GET', body = null }) {
    if (this.runPayRequest) {
      return this.runPayRequest({ wallet, url, method, body });
    }

    const cliPath = this.env.OWS_CLI_PATH || 'ows';
    const args = ['pay', 'request', '--wallet', wallet, '--method', method, url];
    if (body !== null && body !== undefined) {
      args.push('--body', typeof body === 'string' ? body : JSON.stringify(body));
    }
    if (parseBool(this.env.OWS_NO_PASSPHRASE, false)) {
      args.push('--no-passphrase');
    }

    return spawnSync(cliPath, args, {
      encoding: 'utf8',
      env: this.env,
    });
  }

  async executePurchase({ item, walletScope, purchaseAttemptId }) {
    const readiness = this.getSpendReadiness();
    const executionMode = normalizeExecutionMode(item.executionMode, item);
    const fallbackReadiness = resolveFallbackReadiness(item);

    if (executionMode === EXECUTION_MODES.MANUAL_CHECKOUT_REQUIRED) {
      return {
        status: 'manual_required',
        code: 'manual_checkout_required',
        message: `${item.normalizedTitle} still requires manual checkout because no autonomous payment route is configured.`,
        readiness,
      };
    }

    if (fallbackReadiness) {
      return {
        status: fallbackReadiness.state,
        code: fallbackReadiness.ready
          ? `${executionMode}_adapter_stubbed`
          : `${executionMode}_missing_configuration`,
        message: fallbackReadiness.ready
          ? `${item.normalizedTitle} is set to ${executionMode === EXECUTION_MODES.GIFT_CARD_FALLBACK ? 'gift-card' : 'prepaid-card'} fallback, but the live fallback executor is not wired yet.`
          : `${item.normalizedTitle} requires ${executionMode === EXECUTION_MODES.GIFT_CARD_FALLBACK ? 'gift-card' : 'prepaid-card'} fallback, but the required fallback configuration is missing.`,
        fallback: fallbackReadiness,
        readiness,
      };
    }

    if (readiness.state !== 'live_ready') {
      return super.executePurchase({ item, walletScope, purchaseAttemptId });
    }

    const targetUrl = normalizeTargetUrl(item.paymentTargetUrl);
    if (!targetUrl) {
      return {
        status: 'live_unconfigured',
        code: 'x402_target_missing',
        message: `Live spend is enabled for ${item.normalizedTitle}, but no x402 payment target URL is configured for this item.`,
        readiness,
      };
    }

    const wallet = walletScope?.walletName || walletScope?.owsWalletId || readiness.config.owsWalletId;
    if (!wallet) {
      return {
        status: 'live_unconfigured',
        code: 'ows_wallet_missing',
        message: `Live spend is enabled for ${item.normalizedTitle}, but the worker does not have a usable OWS wallet reference.`,
        readiness,
      };
    }

    const walletChainId = String(walletScope?.chainId || '').trim().toLowerCase();
    const configuredChainId = String(readiness.config.chainId || '').trim().toLowerCase();
    if (!walletChainId) {
      return {
        status: 'live_unconfigured',
        code: 'wallet_chain_missing',
        message: `Live spend is enabled for ${item.normalizedTitle}, but the worker wallet scope is missing a chain identifier.`,
        readiness,
      };
    }

    if (configuredChainId && walletChainId !== configuredChainId) {
      return {
        status: 'failed',
        code: 'wallet_chain_mismatch',
        message: `Live spend is configured for ${configuredChainId}, but ${item.normalizedTitle} resolved to wallet scope ${walletChainId}.`,
        readiness,
      };
    }

    const method = String(item.paymentTargetMethod || 'GET').trim().toUpperCase();
    const body = item.paymentTargetBody ?? null;
    const result = this.executeCli({ wallet, url: targetUrl, method, body });

    if (result.error) {
      return {
        status: 'failed',
        code: result.error.code === 'ENOENT' ? 'ows_cli_unavailable' : 'ows_pay_request_failed',
        message: result.error.message,
        readiness,
      };
    }

    if (result.status !== 0) {
      return {
        status: 'failed',
        code: 'ows_pay_request_rejected',
        message: String(result.stderr || result.stdout || 'OWS pay request failed').trim(),
        readiness,
      };
    }

    return {
      status: 'succeeded',
      finalPrice: Number(item.currentPrice ?? item.targetPrice ?? 0),
      externalRef: purchaseAttemptId || targetUrl,
      provider: 'ows_pay_request',
      response: parseJsonOutput(result.stdout) ?? String(result.stdout || '').trim(),
      readiness,
    };
  }
}

export function createPaymentAdapterFromEnv(env = process.env) {
  return new OwsCliPaymentAdapter({ env });
}
