import { existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';

import { createBrowserCheckoutServiceFromEnv, sanitizeCheckoutSummary } from './browserCheckout.js';
import { OkxManagedWalletRuntime, isOkxManagedAccountId } from './okxManagedWallet.js';

const DEFAULT_SPEND_PROVIDER = 'okx';
const DEFAULT_SPEND_MODE = 'non_live';
const DEFAULT_LASO_BASE_URL = 'https://laso.finance';
const DEFAULT_ONCHAINOS_CLI_PATH = 'onchainos';
const LIVE_MODE_VALUES = new Set(['live', 'live_ready']);
const X402_SUPPORTED_CHAINS = new Set([
  'eip155:196',
  'xlayer:mainnet',
  'xlayer:196',
  'okb:196',
  'eip155:8453',
  'base:mainnet',
]);
const EXECUTION_MODES = {
  X402_DIRECT: 'x402_direct',
  BROWSER_CHECKOUT: 'browser_checkout',
  GIFT_CARD_FALLBACK: 'gift_card_fallback',
  PREPAID_CARD_FALLBACK: 'prepaid_card_fallback',
  VENMO_PAYOUT_FALLBACK: 'venmo_payout_fallback',
  PAYPAL_PAYOUT_FALLBACK: 'paypal_payout_fallback',
  MANUAL_CHECKOUT_REQUIRED: 'manual_checkout_required',
};
const FALLBACK_PROVIDER_ALIASES = new Map([
  ['laso', 'laso'],
  ['laso_finance', 'laso'],
  ['laso-finance', 'laso'],
  ['gift_card', 'laso'],
  ['gift-card', 'laso'],
  ['gift card', 'laso'],
  ['prepaid_card', 'laso'],
  ['prepaid-card', 'laso'],
  ['prepaid card', 'laso'],
  ['venmo', 'laso'],
  ['venmo_payment', 'laso'],
  ['venmo-payout', 'laso'],
  ['venmo_payout', 'laso'],
  ['paypal', 'laso'],
  ['paypal_payment', 'laso'],
  ['paypal-payout', 'laso'],
  ['paypal_payout', 'laso'],
]);
const FALLBACK_PRODUCT_TYPE_ALIASES = new Map([
  ['gift_card', 'gift_card'],
  ['gift-card', 'gift_card'],
  ['gift card', 'gift_card'],
  ['giftcard', 'gift_card'],
  ['prepaid_card', 'prepaid_card'],
  ['prepaid-card', 'prepaid_card'],
  ['prepaid card', 'prepaid_card'],
  ['prepaidcard', 'prepaid_card'],
  ['venmo', 'venmo'],
  ['venmo_payment', 'venmo'],
  ['venmo-payout', 'venmo'],
  ['venmo_payout', 'venmo'],
  ['paypal', 'paypal'],
  ['paypal_payment', 'paypal'],
  ['paypal-payout', 'paypal'],
  ['paypal_payout', 'paypal'],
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

function cliBinaryAvailable(cliPath) {
  const normalized = String(cliPath ?? '').trim();
  if (!normalized) return false;
  if (normalized.includes('/')) return existsSync(normalized);

  const result = spawnSync(normalized, ['--version'], {
    encoding: 'utf8',
  });
  return !result.error;
}

function listMissing(values = []) {
  return values.filter(Boolean);
}

function normalizeConfiguredAsset(value) {
  const next = String(value ?? '').trim();
  return next ? next.toUpperCase() : null;
}

function normalizeProvider(value) {
  const next = String(value ?? '').trim().toLowerCase();
  if (!next) return DEFAULT_SPEND_PROVIDER;
  if (['okx', 'onchainos', 'xlayer'].includes(next)) return 'okx';
  if (['ows', 'legacy', 'base'].includes(next)) return 'ows';
  return next;
}

function hasOkxCredentialSignal(env = process.env) {
  return Boolean(
    env.OKX_API_KEY
    || env.ONCHAINOS_API_KEY
    || env.OKX_SECRET_KEY
    || env.ONCHAINOS_SECRET_KEY
    || env.OKX_PASSPHRASE
    || env.ONCHAINOS_PASSPHRASE,
  );
}

function hasOkxAuthCredentials(env = process.env) {
  return Boolean(
    String(env.OKX_API_KEY || env.ONCHAINOS_API_KEY || '').trim()
    && String(env.OKX_SECRET_KEY || env.ONCHAINOS_SECRET_KEY || '').trim()
    && String(env.OKX_PASSPHRASE || env.ONCHAINOS_PASSPHRASE || '').trim(),
  );
}

function hasOkxSignals(env = {}) {
  return Boolean(
    hasOkxCredentialSignal(env)
    || env.ONCHAINOS_CLI_PATH
    || env.XLAYER_RPC_URL
    || env.X_LAYER_RPC_URL
    || env.OKX_TREASURY_TOKEN_ADDRESS
    || env.XLAYER_USDC_ADDRESS
    || env.X_LAYER_USDC_ADDRESS,
  );
}

function resolveSpendProvider(env = process.env) {
  return normalizeProvider(
    env.WORKER_SPEND_PROVIDER
    || (hasOkxSignals(env) ? 'okx' : 'ows'),
  );
}

function canonicalChainId(value) {
  const normalized = String(value ?? '').trim().toLowerCase();
  if (!normalized) return null;
  if (normalized === 'eip155:196' || normalized === 'xlayer:mainnet' || normalized === 'xlayer:196' || normalized === 'okb:196') {
    return 'eip155:196';
  }
  if (normalized === 'eip155:8453' || normalized === 'base:mainnet') {
    return 'eip155:8453';
  }
  return normalized;
}

function normalizeAddress(value) {
  const next = String(value ?? '').trim();
  return /^0x[a-fA-F0-9]{40}$/.test(next) ? next : null;
}

function chainToOnchainosSelector(chainId, fallback = 'xlayer') {
  const normalized = canonicalChainId(chainId);
  if (!normalized) return fallback;
  if (normalized === 'eip155:196') return 'xlayer';
  if (normalized === 'eip155:8453') return 'base';
  if (normalized.startsWith('eip155:')) {
    return normalized.slice('eip155:'.length);
  }
  if (normalized.startsWith('xlayer')) return 'xlayer';
  if (normalized.startsWith('base')) return 'base';
  return fallback;
}

function decodeBase64Json(value) {
  const text = String(value ?? '').trim();
  if (!text) return null;

  try {
    return JSON.parse(Buffer.from(text, 'base64').toString('utf8'));
  } catch {
    try {
      return JSON.parse(text);
    } catch {
      return null;
    }
  }
}

function encodeBase64Json(value) {
  return Buffer.from(JSON.stringify(value)).toString('base64');
}

function cloneJson(value) {
  return value === undefined ? undefined : JSON.parse(JSON.stringify(value));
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

function normalizeFallbackProvider(value) {
  const direct = String(value ?? '').trim().toLowerCase();
  return FALLBACK_PROVIDER_ALIASES.get(direct) || null;
}

function normalizeFallbackProductType(value) {
  const direct = String(value ?? '').trim().toLowerCase();
  return FALLBACK_PRODUCT_TYPE_ALIASES.get(direct) || null;
}

function normalizeExecutionMode(value, item = {}) {
  if (Object.values(EXECUTION_MODES).includes(value)) {
    return value;
  }

  const fallbackProvider = normalizeFallbackProvider(item.fallbackProvider);
  const fallbackProductType = normalizeFallbackProductType(item.fallbackProductType);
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

  if (item.paymentRail === 'x402' || item.paymentTargetUrl) {
    return EXECUTION_MODES.X402_DIRECT;
  }

  if (String(item.paymentRail ?? '').trim().toLowerCase() === 'manual') {
    return EXECUTION_MODES.MANUAL_CHECKOUT_REQUIRED;
  }

  return null;
}

function normalizeFallbackCountry(value) {
  const next = String(value ?? '').trim().toUpperCase();
  return next ? next.slice(0, 2) : null;
}

function resolveImportChain(chainId) {
  const normalized = String(chainId ?? '').trim().toLowerCase();
  if (normalized.startsWith('eip155:') || normalized === 'base:mainnet') return 'evm';
  if (normalized.startsWith('xrpl:')) return 'xrpl';
  if (normalized.startsWith('solana:')) return 'solana';
  return null;
}

function parseJsonOutput(value) {
  const text = String(value ?? '').trim();
  if (!text) return null;

  try {
    return JSON.parse(text);
  } catch {
    const lines = text
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean);

    for (let index = lines.length - 1; index >= 0; index -= 1) {
      const candidate = lines.slice(index).join('\n');
      try {
        return JSON.parse(candidate);
      } catch {
        continue;
      }
    }

    return null;
  }
}

function extractHttpStatus(value = '') {
  const matches = [...String(value || '').matchAll(/\bHTTP\s+(\d{3})\b/gi)];
  if (matches.length === 0) return null;
  return Number(matches[matches.length - 1][1]);
}

function describeProviderResponse(data, fallback = 'The payment provider returned an error response.') {
  if (data && typeof data === 'object') {
    if (typeof data.error === 'string' && data.error.trim()) return data.error.trim();
    if (typeof data.message === 'string' && data.message.trim()) return data.message.trim();
    if (typeof data.detail === 'string' && data.detail.trim()) return data.detail.trim();
  }

  return fallback;
}

function walletExistsInListOutput(stdout = '', wallet = '') {
  const target = String(wallet ?? '').trim();
  if (!target) return false;

  let currentId = null;
  let currentName = null;
  for (const rawLine of String(stdout || '').split('\n')) {
    const line = rawLine.trim();
    if (line.startsWith('ID:')) {
      currentId = line.replace(/^ID:\s+/, '').trim();
      if (currentId === target) return true;
      continue;
    }

    if (line.startsWith('Name:')) {
      currentName = line.replace(/^Name:\s+/, '').trim();
      if (currentName === target) return true;
    }
  }

  return currentId === target || currentName === target;
}

function sanitizeLasoGiftCard(giftCard = {}) {
  const code = String(giftCard.redemption_code || '').trim();
  const pinCode = String(giftCard.pin_code || '').trim();
  const redemptionUrl = String(giftCard.redemption_url || '').trim();
  let redemptionUrlHost = null;

  if (redemptionUrl) {
    try {
      redemptionUrlHost = new URL(redemptionUrl).host;
    } catch {
      redemptionUrlHost = null;
    }
  }

  return {
    cardId: giftCard.card_id || null,
    lasoServerId: giftCard.laso_server_id || null,
    amount: Number(giftCard.amount ?? 0),
    currency: giftCard.currency || null,
    country: giftCard.country || null,
    status: giftCard.status || null,
    timestamp: giftCard.timestamp || null,
    hasRedemptionCode: Boolean(code),
    redemptionCodePreview: code ? `***${code.slice(-4)}` : null,
    hasPinCode: Boolean(pinCode),
    redemptionUrlHost,
  };
}

function buildLasoGiftCardSecureDelivery(giftCard = {}, product = null, fallbackCurrency = 'USD') {
  const redemptionCode = String(giftCard.redemption_code || '').trim() || null;
  const pinCode = String(giftCard.pin_code || '').trim() || null;
  const redemptionUrl = String(giftCard.redemption_url || '').trim() || null;

  if (!redemptionCode && !pinCode && !redemptionUrl) {
    return null;
  }

  return {
    kind: 'gift_card',
    provider: 'laso',
    productName: String(product?.name || '').trim() || null,
    amount: Number(giftCard.amount ?? 0),
    currency: giftCard.currency || fallbackCurrency || 'USD',
    redemptionCode,
    pinCode,
    redemptionUrl,
  };
}

function sanitizeLasoPrepaidCard(cardPayload = {}) {
  const details = cardPayload.card_details || {};
  const cardNumber = String(details.card_number || '').trim();

  return {
    cardId: cardPayload.card_id || null,
    status: cardPayload.status || null,
    usdAmount: Number(cardPayload.usd_amount ?? 0),
    lastUpdatedTimestamp: cardPayload.last_updated_timestamp || null,
    cardSummary: cardNumber
      ? {
          last4: cardNumber.slice(-4),
          expMonth: details.exp_month || null,
          expYear: details.exp_year || null,
          availableBalance: Number(details.available_balance ?? 0),
        }
      : null,
    transactionsCount: Array.isArray(cardPayload.transactions) ? cardPayload.transactions.length : 0,
  };
}

function buildLasoPrepaidCardSecureInstrument(cardPayload = {}, fallbackCurrency = 'USD') {
  const details = cardPayload.card_details || {};
  const cardNumber = String(details.card_number || '').trim() || null;
  const expMonth = String(details.exp_month || '').trim() || null;
  const expYear = String(details.exp_year || '').trim() || null;
  const cvv = String(
    details.cvv
    || details.cvc
    || details.security_code
    || details.cvv_code
    || '',
  ).trim() || null;

  if (!cardNumber || !expMonth || !expYear) {
    return null;
  }

  return {
    kind: 'prepaid_card',
    provider: 'laso',
    cardNumber,
    expMonth,
    expYear,
    cvv,
    holderName: String(details.cardholder_name || details.card_holder_name || '').trim() || null,
    billingZip: String(details.zip || details.postal_code || '').trim() || null,
    availableBalance: Number(details.available_balance ?? cardPayload.usd_amount ?? 0),
    currency: fallbackCurrency || 'USD',
  };
}

function sanitizeLasoPayout(details = {}) {
  const recipientId = String(details.recipient_id || '').trim();
  return {
    success: Boolean(details.success),
    platform: String(details.platform || '').trim().toLowerCase() || null,
    amount: Number(details.amount ?? 0),
    recipientIdPreview: recipientId
      ? recipientId.includes('@')
        ? `${recipientId.slice(0, 2)}***${recipientId.slice(Math.max(recipientId.length - 8, 2))}`
        : `***${recipientId.slice(-4)}`
      : null,
    message: String(details.message || '').trim() || null,
  };
}

function resolveAmount(item = {}) {
  const amount = Number(item.currentPrice ?? item.targetPrice ?? item.fundingGoal ?? 0);
  return Number.isFinite(amount) && amount > 0 ? amount : null;
}

function buildSpendBlockedResult({ item, readiness, fallback = null }) {
  if (readiness.state === 'non_live') {
    return {
      status: 'non_live',
      code: 'non_live_treasury_mode',
      message: `Spend is intentionally disabled for ${item.normalizedTitle}; the worker is running ${readiness.provider || DEFAULT_SPEND_PROVIDER} treasury mode only.`,
      readiness,
      fallback,
    };
  }

  if (readiness.state === 'live_unconfigured') {
    return {
      status: 'live_unconfigured',
      code: 'live_spend_missing_config',
      message: `Live spend mode is enabled for ${item.normalizedTitle}, but the required ${readiness.provider || DEFAULT_SPEND_PROVIDER} environment config is missing.`,
      readiness,
      fallback,
    };
  }

  if (readiness.state === 'unsupported_network') {
    return {
      status: 'unsupported_network',
      code: 'x402_network_unsupported',
      message: `Live spend is configured for ${item.normalizedTitle}, but ${readiness.config.chainId} is not a supported x402 spend network in this build.`,
      readiness,
      fallback,
    };
  }

  return null;
}

function buildFallbackUnconfiguredResult({ item, executionMode, fallbackReadiness, readiness }) {
  return {
    status: fallbackReadiness.state,
    code: `${executionMode}_missing_configuration`,
    message: fallbackReadiness.executionMode === EXECUTION_MODES.BROWSER_CHECKOUT
      ? `${item.normalizedTitle} requires a Laso prepaid-card funding path before the worker can attempt browser checkout.`
      : fallbackReadiness.executionMode === EXECUTION_MODES.GIFT_CARD_FALLBACK
      ? `${item.normalizedTitle} requires a configured Laso gift-card target before the worker can buy the fallback instrument.`
      : fallbackReadiness.executionMode === EXECUTION_MODES.PREPAID_CARD_FALLBACK
        ? `${item.normalizedTitle} requires Laso prepaid-card fallback metadata before the worker can buy the fallback instrument.`
        : fallbackReadiness.executionMode === EXECUTION_MODES.VENMO_PAYOUT_FALLBACK
          ? `${item.normalizedTitle} requires the Venmo recipient phone number before the worker can queue the payout fallback.`
          : `${item.normalizedTitle} requires the PayPal recipient email before the worker can queue the payout fallback.`,
    fallback: fallbackReadiness,
    readiness,
  };
}

function buildCliFailureResult({ error, readiness }) {
  return {
    status: 'failed',
    code: error?.code === 'ENOENT' ? `${readiness.provider || 'provider'}_cli_unavailable` : `${readiness.provider || 'provider'}_pay_request_failed`,
    message: error?.message || 'Provider CLI request failed.',
    readiness,
  };
}

function buildRejectedCliResult({ result, readiness }) {
  return {
    status: 'failed',
    code: `${readiness.provider || 'provider'}_pay_request_rejected`,
    message: String(result?.stderr || result?.stdout || 'Provider pay request failed').trim(),
    readiness,
  };
}

export function resolveFallbackReadiness(item = {}) {
  const executionMode = normalizeExecutionMode(item.executionMode, item);
  if (![
    EXECUTION_MODES.BROWSER_CHECKOUT,
    EXECUTION_MODES.GIFT_CARD_FALLBACK,
    EXECUTION_MODES.PREPAID_CARD_FALLBACK,
    EXECUTION_MODES.VENMO_PAYOUT_FALLBACK,
    EXECUTION_MODES.PAYPAL_PAYOUT_FALLBACK,
  ].includes(executionMode)) {
    return null;
  }

  const provider = normalizeFallbackProvider(item.fallbackProvider);
  const productType = normalizeFallbackProductType(item.fallbackProductType);
  const expectedProductType = executionMode === EXECUTION_MODES.BROWSER_CHECKOUT
    ? 'prepaid_card'
    : executionMode === EXECUTION_MODES.GIFT_CARD_FALLBACK
    ? 'gift_card'
    : executionMode === EXECUTION_MODES.PREPAID_CARD_FALLBACK
      ? 'prepaid_card'
      : executionMode === EXECUTION_MODES.VENMO_PAYOUT_FALLBACK
        ? 'venmo'
        : 'paypal';
  const productId = String(item.fallbackProductId ?? item.fallbackProductCode ?? '').trim() || null;
  const searchQuery = String(item.fallbackSearchQuery ?? '').trim() || null;
  const country = normalizeFallbackCountry(item.fallbackCountry) || null;
  const missingFields = [];
  const requiredFields = ['fallbackProvider', 'fallbackProductType'];

  if (!provider) missingFields.push('fallbackProvider');
  if (!productType) missingFields.push('fallbackProductType');
  else if (productType !== expectedProductType) missingFields.push('fallbackProductTypeMismatch');
  if (executionMode === EXECUTION_MODES.GIFT_CARD_FALLBACK) {
    requiredFields.push('fallbackProductIdOrSearchQuery');
    if (!productId && !searchQuery) missingFields.push('fallbackProductIdOrSearchQuery');
  } else if (executionMode === EXECUTION_MODES.VENMO_PAYOUT_FALLBACK) {
    requiredFields.push('fallbackRecipientPhone');
    if (!/^\d{10}$/.test(productId || '')) missingFields.push('fallbackRecipientPhone');
  } else if (executionMode === EXECUTION_MODES.PAYPAL_PAYOUT_FALLBACK) {
    requiredFields.push('fallbackRecipientEmail');
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(productId || '')) missingFields.push('fallbackRecipientEmail');
  }

  const state = missingFields.length > 0
    ? `${executionMode}_unconfigured`
    : `${executionMode}_ready`;

  return {
    executionMode,
    provider,
    productType,
    expectedProductType,
    state,
    ready: state.endsWith('_ready'),
    missingFields,
    requiredFields,
    productId,
    searchQuery,
    country,
    resolutionMode: productId ? 'product_id' : searchQuery ? 'search_query' : null,
  };
}

export function isX402SupportedChain(chainId) {
  const normalized = canonicalChainId(chainId);
  return Boolean(normalized && X402_SUPPORTED_CHAINS.has(normalized));
}

export function resolveSpendReadiness(env = process.env, walletScope = null) {
  const provider = resolveSpendProvider(env);
  const mode = normalizeMode(env.WORKER_SPEND_MODE);
  const liveRequested = LIVE_MODE_VALUES.has(String(env.WORKER_SPEND_MODE ?? '').trim().toLowerCase());
  const spendDisabled = parseBool(env.WORKER_SPEND_DISABLED, false);
  const effectiveWalletId = walletScope?.walletId ?? walletScope?.owsWalletId ?? env.WORKER_WALLET_ID ?? env.OWS_WALLET_ID ?? null;
  const effectiveAgentApiKeyId = walletScope?.apiCredentialId ?? walletScope?.agentApiKeyId ?? env.WORKER_API_CREDENTIAL_ID ?? env.OWS_AGENT_API_KEY_ID ?? null;
  const effectiveChainId = canonicalChainId(env.WORKER_TREASURY_CHAIN_ID ?? env.OWS_CHAIN_ID ?? walletScope?.chainId ?? null);
  const effectiveTreasuryAsset = normalizeConfiguredAsset(env.WORKER_TREASURY_ASSET ?? env.OWS_TREASURY_ASSET) ?? walletScope?.treasuryAsset ?? null;
  const cliPath = String(env.ONCHAINOS_CLI_PATH || DEFAULT_ONCHAINOS_CLI_PATH).trim() || DEFAULT_ONCHAINOS_CLI_PATH;
  const okxCredentialConfigured = hasOkxAuthCredentials(env);
  const supportedNetwork = isX402SupportedChain(effectiveChainId);
  const cliConfigured = provider !== 'ows' ? cliBinaryAvailable(cliPath) : true;

  const requiredFields = provider === 'ows'
    ? ['OWS_WALLET_ID', 'OWS_AGENT_API_KEY_ID', 'OWS_CHAIN_ID', 'OWS_TREASURY_ASSET']
    : ['OKX_AUTH_CREDENTIALS', 'WORKER_TREASURY_CHAIN_ID', 'WORKER_TREASURY_ASSET'];

  const fieldValues = {
    OWS_WALLET_ID: effectiveWalletId,
    OWS_AGENT_API_KEY_ID: effectiveAgentApiKeyId,
    OWS_CHAIN_ID: effectiveChainId,
    OWS_TREASURY_ASSET: effectiveTreasuryAsset,
    OKX_AUTH_CREDENTIALS: okxCredentialConfigured ? 'configured' : '',
    WORKER_TREASURY_CHAIN_ID: effectiveChainId,
    WORKER_TREASURY_ASSET: effectiveTreasuryAsset,
  };
  const missingFields = listMissing(requiredFields.filter((field) => !String(fieldValues[field] ?? '').trim()));
  const liveConfigured = mode === 'live_ready' && missingFields.length === 0 && supportedNetwork && cliConfigured;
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
      walletId: effectiveWalletId,
      apiCredentialId: effectiveAgentApiKeyId,
      owsWalletId: effectiveWalletId,
      agentApiKeyId: effectiveAgentApiKeyId,
      chainId: effectiveChainId,
      treasuryAsset: effectiveTreasuryAsset,
      networkSupported: supportedNetwork,
      cliPath,
      cliConfigured,
      nonLiveMode: state === 'non_live',
      spendDisabled,
    },
  };
}

function parseWalletStatusOutput(stdout = '') {
  const parsed = parseJsonOutput(stdout);
  if (parsed && typeof parsed === 'object') return parsed;
  return null;
}

function getSelectedAcceptedEntry(accepts = [], signResult = {}) {
  if (!Array.isArray(accepts) || accepts.length === 0) return null;

  if (signResult.sessionCert) {
    return cloneJson(accepts.find((entry) => String(entry?.scheme || '').trim().toLowerCase() === 'aggr_deferred') || accepts[0]);
  }

  return cloneJson(
    accepts.find((entry) => String(entry?.scheme || '').trim().toLowerCase() === 'exact')
      || accepts.find((entry) => String(entry?.scheme || '').trim().toLowerCase() === 'aggr_deferred')
      || accepts[0],
  );
}

function buildX402PaymentPayload({ decoded, signResult, selectedAccepted }) {
  const version = Number(decoded?.x402Version ?? 2);

  if (version >= 2) {
    return {
      headerName: 'PAYMENT-SIGNATURE',
      payload: {
        x402Version: 2,
        resource: decoded.resource,
        accepted: selectedAccepted,
        payload: {
          signature: signResult.signature,
          authorization: signResult.authorization,
        },
      },
    };
  }

  return {
    headerName: 'X-PAYMENT',
    payload: {
      x402Version: 1,
      scheme: selectedAccepted?.scheme,
      network: selectedAccepted?.network,
      payload: {
        signature: signResult.signature,
        authorization: signResult.authorization,
      },
    },
  };
}

function decode402Challenge(response, bodyText = '') {
  const headerValue = response.headers.get('PAYMENT-REQUIRED');
  if (headerValue) {
    const decoded = decodeBase64Json(headerValue);
    if (decoded) {
      return {
        decoded,
        version: Number(decoded.x402Version ?? 2),
      };
    }
  }

  const decodedBody = decodeBase64Json(bodyText);
  if (decodedBody) {
    return {
      decoded: decodedBody,
      version: Number(decodedBody.x402Version ?? 1),
    };
  }

  return {
    decoded: null,
    version: null,
  };
}

export class NoopPaymentAdapter {
  constructor({ env = process.env, browserCheckoutService = createBrowserCheckoutServiceFromEnv(env) } = {}) {
    this.env = env;
    this.browserCheckoutService = browserCheckoutService;
  }

  getSpendReadiness(walletScope = null) {
    const readiness = resolveSpendReadiness(this.env, walletScope);
    return {
      ...readiness,
      missingFields: [...readiness.missingFields],
      requiredFields: [...readiness.requiredFields],
      config: { ...readiness.config },
    };
  }

  async executePurchase({ item, walletScope, profile = null }) {
    const readiness = this.getSpendReadiness(walletScope);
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
      if (!fallbackReadiness.ready) {
        return buildFallbackUnconfiguredResult({
          item,
          executionMode,
          fallbackReadiness,
          readiness,
        });
      }

      const blocked = buildSpendBlockedResult({ item, readiness, fallback: fallbackReadiness });
      if (blocked) return blocked;

      return {
        status: fallbackReadiness.state,
        code: `${executionMode}_adapter_stubbed`,
        message: fallbackReadiness.executionMode === EXECUTION_MODES.BROWSER_CHECKOUT
          ? `${item.normalizedTitle} is configured for browser checkout, but the live browser automation adapter is not wired yet.`
          : fallbackReadiness.executionMode === EXECUTION_MODES.GIFT_CARD_FALLBACK
          ? `${item.normalizedTitle} is configured for Laso gift-card fallback, but the live fallback executor is not wired yet.`
          : `${item.normalizedTitle} is configured for Laso prepaid-card fallback, but the live fallback executor is not wired yet.`,
        fallback: fallbackReadiness,
        readiness,
      };
    }

    const blocked = buildSpendBlockedResult({ item, readiness });
    if (blocked) return blocked;

    return {
      status: 'live_ready',
      code: 'live_adapter_stubbed',
      message: `Live spend config is present for ${item.normalizedTitle}, but the live execution adapter is not wired yet.`,
      readiness,
    };
  }
}

export class OwsCliPaymentAdapter extends NoopPaymentAdapter {
  constructor({ env = process.env, runPayRequest = null, fetchImpl = globalThis.fetch, browserCheckoutService = createBrowserCheckoutServiceFromEnv(env) } = {}) {
    super({ env, browserCheckoutService });
    this.runPayRequest = runPayRequest;
    this.fetchImpl = fetchImpl;
  }

  executeCli({ wallet, url, method = 'GET', body = null, commandOverride = null, input = undefined, env = this.env }) {
    if (commandOverride) {
      if (this.runPayRequest) {
        return this.runPayRequest({ wallet, url, method, body, commandOverride, input, env });
      }

      return spawnSync(this.env.OWS_CLI_PATH || 'ows', commandOverride, {
        encoding: 'utf8',
        env,
        input,
      });
    }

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
      env,
    });
  }

  ensureWalletAvailable({ wallet, walletScope, readiness }) {
    if (this.runPayRequest && !walletScope?.walletSecret) {
      return { ok: true, imported: false };
    }

    const infoResult = this.executeCli({
      wallet,
      commandOverride: ['wallet', 'list'],
    });

    if (infoResult.status === 0 && walletExistsInListOutput(infoResult.stdout, wallet)) {
      return { ok: true, imported: false };
    }

    if (!walletScope?.walletSecret || !walletScope?.walletSecretKind) {
      return {
        ok: false,
        result: buildRejectedCliResult({ result: infoResult, readiness }),
      };
    }

    const importArgs = ['wallet', 'import', '--name', wallet];
    if (walletScope.walletSecretKind === 'mnemonic') {
      importArgs.push('--mnemonic');
    } else {
      importArgs.push('--private-key');
      const importChain = resolveImportChain(walletScope.chainId);
      if (importChain) importArgs.push('--chain', importChain);
    }

    const importResult = this.executeCli({
      wallet,
      commandOverride: importArgs,
      input: `${walletScope.walletSecret}\n`,
      env: {
        ...this.env,
        OWS_MNEMONIC: walletScope.walletSecretKind === 'mnemonic' ? walletScope.walletSecret : undefined,
        OWS_PRIVATE_KEY: walletScope.walletSecretKind === 'private_key' ? walletScope.walletSecret : undefined,
      },
    });

    if (importResult.status !== 0) {
      return {
        ok: false,
        result: buildRejectedCliResult({ result: importResult, readiness }),
      };
    }

    return { ok: true, imported: true };
  }

  getWalletReference(walletScope, readiness) {
    return walletScope?.walletName
      || walletScope?.walletId
      || walletScope?.owsWalletId
      || readiness.config.walletId
      || readiness.config.owsWalletId
      || null;
  }

  getChainSelector(walletScope = {}, readiness = this.getSpendReadiness()) {
    return chainToOnchainosSelector(
      walletScope?.chainId
      || readiness?.config?.chainId
      || null,
    );
  }

  getLasoBaseUrl() {
    return String(this.env.LASO_BASE_URL || DEFAULT_LASO_BASE_URL).replace(/\/$/, '');
  }

  buildLasoUrl(pathname, params = {}) {
    const url = new URL(`${this.getLasoBaseUrl()}${pathname}`);

    for (const [key, value] of Object.entries(params)) {
      if (value !== null && value !== undefined && value !== '') {
        url.searchParams.set(key, String(value));
      }
    }

    return url.toString();
  }

  runPaidJsonRequest({ wallet, url, method = 'GET', body = null, readiness = this.getSpendReadiness() }) {
    const result = this.executeCli({ wallet, url, method, body });

    if (result.error) {
      return {
        ok: false,
        errorResult: buildCliFailureResult({ error: result.error, readiness }),
      };
    }

    if (result.status !== 0) {
      return {
        ok: false,
        errorResult: buildRejectedCliResult({ result, readiness }),
      };
    }

    const httpStatus = extractHttpStatus(result.stdout);
    const data = parseJsonOutput(result.stdout);
    if (httpStatus && httpStatus >= 400) {
      return {
        ok: false,
        errorResult: {
          status: 'failed',
          code: `provider_http_${httpStatus}`,
          message: describeProviderResponse(data, `The payment provider returned HTTP ${httpStatus}.`),
          readiness,
          httpStatus,
          response: data,
        },
      };
    }

    if (!data) {
      return {
        ok: false,
        errorResult: {
          status: 'failed',
          code: 'provider_response_invalid_json',
          message: 'The payment provider returned a non-JSON response.',
          readiness,
        },
      };
    }

    return { ok: true, data };
  }

  async fetchJson(url, { headers = {} } = {}) {
    if (typeof this.fetchImpl !== 'function') {
      throw new Error('Global fetch is unavailable for Laso catalog lookup.');
    }

    const response = await this.fetchImpl(url, {
      method: 'GET',
      headers,
    });
    const text = await response.text();
    const data = parseJsonOutput(text);

    if (!response.ok) {
      const detail = data?.error || data?.message || text || `HTTP ${response.status}`;
      throw new Error(`Laso request failed: ${detail}`);
    }

    if (!data) {
      throw new Error('Laso returned invalid JSON.');
    }

    return data;
  }

  async authorizeLaso({ wallet, readiness = this.getSpendReadiness() }) {
    const authUrl = this.buildLasoUrl('/auth');
    const authResult = await this.runPaidJsonRequest({ wallet, url: authUrl, readiness });
    if (!authResult.ok) return authResult.errorResult;

    const idToken = authResult.data?.auth?.id_token;
    if (!idToken) {
      const responseKeys = authResult.data && typeof authResult.data === 'object'
        ? Object.keys(authResult.data)
        : [];
      const responseHint = responseKeys.length > 0
        ? ` Response keys: ${responseKeys.join(', ')}.`
        : ' The provider response body was empty.';
      return {
        status: 'failed',
        code: 'laso_auth_missing_token',
        message: `Laso auth did not return an id_token.${responseHint} This usually means the treasury wallet still needs real onchain USDC on X Layer before the x402 auth charge can succeed.`,
        readiness,
      };
    }

    return {
      status: 'authorized',
      idToken,
      userId: authResult.data?.user_id || null,
    };
  }

  async resolveLasoGiftCardTarget({ item, wallet, fallbackReadiness, readiness = this.getSpendReadiness() }) {
    if (fallbackReadiness.productId) {
      return {
        status: 'resolved',
        productId: fallbackReadiness.productId,
        product: null,
        country: fallbackReadiness.country || 'US',
      };
    }

    const query = fallbackReadiness.searchQuery;
    if (!query) {
      return {
        status: 'gift_card_fallback_unconfigured',
        code: 'laso_gift_card_target_missing',
        message: `${item.normalizedTitle} still needs a Laso product id or search query.`,
        fallback: fallbackReadiness,
        readiness,
      };
    }

    const authorization = await this.authorizeLaso({ wallet, readiness });
    if (authorization.status !== 'authorized') return authorization;

    const searchUrl = this.buildLasoUrl('/search-gift-cards', {
      q: query,
      country: fallbackReadiness.country || 'US',
      currency: item.currency || 'USD',
    });

    let searchPayload;
    try {
      searchPayload = await this.fetchJson(searchUrl, {
        headers: {
          Authorization: `Bearer ${authorization.idToken}`,
        },
      });
    } catch (error) {
      return {
        status: 'failed',
        code: 'laso_gift_card_search_failed',
        message: error.message,
        fallback: fallbackReadiness,
        readiness,
      };
    }

    const cards = Array.isArray(searchPayload?.gift_cards) ? searchPayload.gift_cards : [];
    if (cards.length === 0) {
      return {
        status: 'gift_card_fallback_unconfigured',
        code: 'laso_gift_card_not_found',
        message: `No Laso gift card matched "${query}". Set a specific product id before retrying ${item.normalizedTitle}.`,
        fallback: fallbackReadiness,
        readiness,
      };
    }

    if (cards.length === 1) {
      return {
        status: 'resolved',
        productId: cards[0].laso_server_id,
        product: cards[0],
        country: fallbackReadiness.country || 'US',
      };
    }

    const normalizedQuery = query.trim().toLowerCase();
    const exactMatches = cards.filter((card) => (
      String(card.laso_server_id || '').trim().toLowerCase() === normalizedQuery
        || String(card.name || '').trim().toLowerCase() === normalizedQuery
    ));

    if (exactMatches.length === 1) {
      return {
        status: 'resolved',
        productId: exactMatches[0].laso_server_id,
        product: exactMatches[0],
        country: fallbackReadiness.country || 'US',
      };
    }

    return {
      status: 'gift_card_fallback_unconfigured',
      code: 'laso_gift_card_ambiguous',
      message: `Multiple Laso gift cards matched "${query}". Set a specific Laso product id before retrying ${item.normalizedTitle}.`,
      fallback: {
        ...fallbackReadiness,
        matches: cards.slice(0, 5).map((card) => ({
          productId: card.laso_server_id,
          name: card.name,
          currency: card.currency,
        })),
      },
      readiness,
    };
  }

  async executeLasoGiftCard({ item, wallet, fallbackReadiness, purchaseAttemptId, readiness = this.getSpendReadiness() }) {
    const resolvedTarget = await this.resolveLasoGiftCardTarget({ item, wallet, fallbackReadiness, readiness });
    if (resolvedTarget.status !== 'resolved') return resolvedTarget;

    const amount = resolveAmount(item);
    if (amount === null) {
      return {
        status: 'gift_card_fallback_unconfigured',
        code: 'gift_card_amount_missing',
        message: `${item.normalizedTitle} does not have a valid fallback amount yet.`,
        fallback: fallbackReadiness,
        readiness,
      };
    }

    const orderUrl = this.buildLasoUrl('/order-gift-card', {
      amount,
      laso_server_id: resolvedTarget.productId,
      country: resolvedTarget.country || 'US',
    });
    const orderResult = await this.runPaidJsonRequest({ wallet, url: orderUrl, readiness });
    if (!orderResult.ok) return orderResult.errorResult;

    const giftCard = orderResult.data?.gift_card;
    if (!giftCard?.card_id) {
      return {
        status: 'failed',
        code: 'laso_gift_card_missing_artifact',
        message: 'Laso gift-card order completed without a card artifact.',
        readiness,
      };
    }

    return {
      status: 'gift_card_procured',
      code: 'laso_gift_card_procured',
      message: `Procured a Laso gift card fallback for ${item.normalizedTitle}.`,
      finalPrice: Number(giftCard.amount ?? amount),
      externalRef: giftCard.card_id || purchaseAttemptId || resolvedTarget.productId,
      provider: 'laso',
      fallback: fallbackReadiness,
      artifact: sanitizeLasoGiftCard(giftCard),
      secureDelivery: buildLasoGiftCardSecureDelivery(
        giftCard,
        resolvedTarget.product,
        item.currency || 'USD',
      ),
      resolvedProduct: resolvedTarget.product
        ? {
            productId: resolvedTarget.product.laso_server_id,
            name: resolvedTarget.product.name || null,
            currency: resolvedTarget.product.currency || null,
          }
        : {
            productId: resolvedTarget.productId,
            name: null,
            currency: item.currency || null,
          },
      readiness,
    };
  }

  async procureLasoPrepaidCardDetails({ item, wallet, fallbackReadiness, purchaseAttemptId, readiness = this.getSpendReadiness() }) {
    const amount = resolveAmount(item);
    if (amount === null) {
      return {
        status: 'prepaid_card_fallback_unconfigured',
        code: 'prepaid_card_amount_missing',
        message: `${item.normalizedTitle} does not have a valid prepaid fallback amount yet.`,
        fallback: fallbackReadiness,
        readiness,
      };
    }

    const cardUrl = this.buildLasoUrl('/get-card', { amount });
    const cardResult = await this.runPaidJsonRequest({ wallet, url: cardUrl, readiness });
    if (!cardResult.ok) return cardResult.errorResult;

    const idToken = cardResult.data?.auth?.id_token;
    const card = cardResult.data?.card;
    if (!idToken || !card?.card_id) {
      return {
        status: 'failed',
        code: 'laso_prepaid_missing_artifact',
        message: 'Laso prepaid-card order completed without the credentials needed to poll card data.',
        readiness,
      };
    }

    const maxAttempts = Number(this.env.LASO_CARD_POLL_ATTEMPTS || 4);
    const pollDelayMs = Number(this.env.LASO_CARD_POLL_DELAY_MS || 2500);

    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      if (attempt > 0) {
        await sleep(pollDelayMs);
      }

      let cardDataPayload;
      try {
        cardDataPayload = await this.fetchJson(
          this.buildLasoUrl('/get-card-data', { card_id: card.card_id }),
          {
            headers: {
              Authorization: `Bearer ${idToken}`,
            },
          },
        );
      } catch (error) {
        return {
          status: 'failed',
          code: 'laso_prepaid_poll_failed',
          message: error.message,
          readiness,
        };
      }

      if (String(cardDataPayload?.status || '').toLowerCase() !== 'ready') {
        continue;
      }

      return {
        status: 'ready',
        purchase: {
          finalPrice: amount,
          externalRef: card.card_id || purchaseAttemptId,
          provider: 'laso',
          fallback: fallbackReadiness,
          artifact: sanitizeLasoPrepaidCard(cardDataPayload),
          secureInstrument: buildLasoPrepaidCardSecureInstrument(cardDataPayload, item.currency || 'USD'),
          readiness,
        },
      };
    }

    return {
      status: 'retryable',
      code: 'laso_prepaid_card_pending',
      message: `Laso is still provisioning the prepaid card for ${item.normalizedTitle}. Retry the purchase attempt after the card finishes initializing.`,
      externalRef: card.card_id || purchaseAttemptId,
      readiness,
    };
  }

  async executeLasoPrepaidCard(args) {
    const procured = await this.procureLasoPrepaidCardDetails(args);
    if (procured.status !== 'ready') return procured;

    return {
      status: 'prepaid_card_procured',
      code: 'laso_prepaid_card_procured',
      message: `Procured a Laso prepaid card fallback for ${args.item.normalizedTitle}.`,
      ...procured.purchase,
    };
  }

  async executeLasoSendPayment({
    item,
    wallet,
    fallbackReadiness,
    purchaseAttemptId,
    readiness = this.getSpendReadiness(),
  }) {
    const amount = resolveAmount(item);
    if (amount === null) {
      return {
        status: `${fallbackReadiness.productType}_payment_unconfigured`,
        code: `${fallbackReadiness.productType}_payment_amount_missing`,
        message: `${item.normalizedTitle} does not have a valid payout amount yet.`,
        fallback: fallbackReadiness,
        readiness,
      };
    }

    const recipientId = String(fallbackReadiness.productId || '').trim();
    const url = this.buildLasoUrl('/send-payment', {
      amount,
      platform: fallbackReadiness.productType,
      recipient_id: recipientId,
    });
    const result = await this.runPaidJsonRequest({ wallet, url, readiness });
    if (!result.ok) return result.errorResult;

    if (!result.data?.success) {
      return {
        status: 'failed',
        code: `laso_${fallbackReadiness.productType}_payment_failed`,
        message: describeProviderResponse(
          result.data,
          `Laso did not accept the ${fallbackReadiness.productType} payout request for ${item.normalizedTitle}.`,
        ),
        fallback: fallbackReadiness,
        readiness,
      };
    }

    return {
      status: `${fallbackReadiness.productType}_payment_queued`,
      code: `laso_${fallbackReadiness.productType}_payment_queued`,
      message: `Queued a ${fallbackReadiness.productType === 'venmo' ? 'Venmo' : 'PayPal'} payout fallback for ${item.normalizedTitle}.`,
      finalPrice: amount,
      externalRef: purchaseAttemptId || `${fallbackReadiness.productType}:${recipientId}`,
      provider: 'laso',
      fallback: fallbackReadiness,
      artifact: sanitizeLasoPayout(result.data),
      readiness,
    };
  }

  async executeFallbackSpend({ item, walletScope, purchaseAttemptId, readiness, fallbackReadiness }) {
    const wallet = this.getWalletReference(walletScope, readiness);
    if (!wallet) {
      return {
        status: 'live_unconfigured',
        code: 'provider_wallet_missing',
        message: `Live spend is enabled for ${item.normalizedTitle}, but the worker does not have a usable wallet reference.`,
        readiness,
        fallback: fallbackReadiness,
      };
    }

    const walletAvailability = this.ensureWalletAvailable({ wallet, walletScope, readiness });
    if (!walletAvailability.ok) {
      return walletAvailability.result;
    }

    if (fallbackReadiness.productType === 'gift_card') {
      return this.executeLasoGiftCard({
        item,
        wallet,
        fallbackReadiness,
        purchaseAttemptId,
        readiness,
      });
    }

    if (fallbackReadiness.productType === 'prepaid_card') {
      return this.executeLasoPrepaidCard({
        item,
        wallet,
        fallbackReadiness,
        purchaseAttemptId,
        readiness,
      });
    }

    return this.executeLasoSendPayment({
      item,
      wallet,
      fallbackReadiness,
      purchaseAttemptId,
      readiness,
    });
  }

  async executeBrowserCheckoutSpend({ item, profile, walletScope, purchaseAttemptId, readiness, fallbackReadiness }) {
    const browserReadiness = this.browserCheckoutService?.getReadiness?.() || {
      enabled: false,
      configured: false,
    };

    if (!browserReadiness.enabled || !browserReadiness.configured) {
      return {
        status: 'live_unconfigured',
        code: 'browser_checkout_runtime_unavailable',
        message: `${item.normalizedTitle} is configured for browser checkout, but Chromium or the checkout runtime is not available on the worker.`,
        readiness,
        fallback: fallbackReadiness,
      };
    }

    const wallet = this.getWalletReference(walletScope, readiness);
    if (!wallet) {
      return {
        status: 'live_unconfigured',
        code: 'provider_wallet_missing',
        message: `Live spend is enabled for ${item.normalizedTitle}, but the worker does not have a usable wallet reference.`,
        readiness,
        fallback: fallbackReadiness,
      };
    }

    const walletAvailability = this.ensureWalletAvailable({ wallet, walletScope, readiness });
    if (!walletAvailability.ok) {
      return walletAvailability.result;
    }

    const procured = await this.procureLasoPrepaidCardDetails({
      item,
      wallet,
      fallbackReadiness,
      purchaseAttemptId,
      readiness,
    });
    if (procured.status !== 'ready') return procured;

    const checkoutInstrument = procured.purchase.secureInstrument;
    if (!checkoutInstrument) {
      return {
        status: 'prepaid_card_procured',
        code: 'browser_checkout_card_incomplete',
        message: `Procured a Laso prepaid card for ${item.normalizedTitle}, but the secure card fields needed for browser checkout were incomplete.`,
        finalPrice: procured.purchase.finalPrice,
        externalRef: procured.purchase.externalRef,
        provider: procured.purchase.provider,
        fallback: procured.purchase.fallback,
        artifact: procured.purchase.artifact,
        readiness,
      };
    }

    const checkoutResult = await this.browserCheckoutService.runCheckout({
      item,
      profile,
      paymentInstrument: checkoutInstrument,
    });

    if (!checkoutResult.ok) {
      return {
        status: 'prepaid_card_procured',
        code: checkoutResult.code || 'browser_checkout_incomplete',
        message: `Procured a Laso prepaid card for ${item.normalizedTitle}, but browser checkout stopped before order submission: ${checkoutResult.message}`,
        finalPrice: procured.purchase.finalPrice,
        externalRef: procured.purchase.externalRef,
        provider: 'browser_checkout',
        fallback: procured.purchase.fallback,
        artifact: procured.purchase.artifact,
        browserCheckout: sanitizeCheckoutSummary(checkoutResult),
        readiness,
      };
    }

    return {
      status: 'succeeded',
      code: checkoutResult.code || 'browser_checkout_succeeded',
      message: checkoutResult.message || `Browser checkout completed for ${item.normalizedTitle}.`,
      finalPrice: Number(checkoutResult.finalPrice ?? procured.purchase.finalPrice ?? item.currentPrice ?? item.targetPrice ?? 0),
      externalRef: checkoutResult.externalRef || procured.purchase.externalRef || purchaseAttemptId || item.sourceUrl,
      provider: 'browser_checkout',
      response: sanitizeCheckoutSummary(checkoutResult),
      readiness,
    };
  }

  async executeX402DirectSpend({ item, walletScope, purchaseAttemptId, readiness }) {
    const targetUrl = normalizeTargetUrl(item.paymentTargetUrl);
    if (!targetUrl) {
      return {
        status: 'live_unconfigured',
        code: 'x402_target_missing',
        message: `Live spend is enabled for ${item.normalizedTitle}, but no x402 payment target URL is configured for this item.`,
        readiness,
      };
    }

    const wallet = this.getWalletReference(walletScope, readiness);
    if (!wallet) {
      return {
        status: 'live_unconfigured',
        code: 'provider_wallet_missing',
        message: `Live spend is enabled for ${item.normalizedTitle}, but the worker does not have a usable wallet reference.`,
        readiness,
      };
    }

    const walletChainId = canonicalChainId(walletScope?.chainId || null);
    const configuredChainId = canonicalChainId(readiness.config.chainId || null);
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

    const walletAvailability = this.ensureWalletAvailable({ wallet, walletScope, readiness });
    if (!walletAvailability.ok) {
      return walletAvailability.result;
    }

    const method = String(item.paymentTargetMethod || 'GET').trim().toUpperCase();
    const body = item.paymentTargetBody ?? null;
    const result = this.executeCli({ wallet, url: targetUrl, method, body });

    if (result.error) {
      return buildCliFailureResult({ error: result.error, readiness });
    }

    if (result.status !== 0) {
      return buildRejectedCliResult({ result, readiness });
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

  async executePurchase({ item, walletScope, purchaseAttemptId, profile = null }) {
    const readiness = this.getSpendReadiness(walletScope);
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

    if (executionMode === EXECUTION_MODES.BROWSER_CHECKOUT) {
      if (!fallbackReadiness?.ready) {
        return buildFallbackUnconfiguredResult({
          item,
          executionMode,
          fallbackReadiness: fallbackReadiness || resolveFallbackReadiness({
            ...item,
            fallbackProvider: item.fallbackProvider || 'laso',
            fallbackProductType: item.fallbackProductType || 'prepaid_card',
            executionMode,
          }),
          readiness,
        });
      }

      const blocked = buildSpendBlockedResult({ item, readiness, fallback: fallbackReadiness });
      if (blocked) return blocked;

      return this.executeBrowserCheckoutSpend({
        item,
        profile,
        walletScope,
        purchaseAttemptId,
        readiness,
        fallbackReadiness,
      });
    }

    if (fallbackReadiness) {
      if (!fallbackReadiness.ready) {
        return buildFallbackUnconfiguredResult({
          item,
          executionMode,
          fallbackReadiness,
          readiness,
        });
      }

      const blocked = buildSpendBlockedResult({ item, readiness, fallback: fallbackReadiness });
      if (blocked) return blocked;

      return this.executeFallbackSpend({
        item,
        walletScope,
        purchaseAttemptId,
        readiness,
        fallbackReadiness,
      });
    }

    const blocked = buildSpendBlockedResult({ item, readiness });
    if (blocked) return blocked;

    return this.executeX402DirectSpend({
      item,
      walletScope,
      purchaseAttemptId,
      readiness,
    });
  }
}

export class OkxOnchainOsPaymentAdapter extends OwsCliPaymentAdapter {
  getCliPath() {
    return String(this.env.ONCHAINOS_CLI_PATH || DEFAULT_ONCHAINOS_CLI_PATH).trim() || DEFAULT_ONCHAINOS_CLI_PATH;
  }

  getManagedWalletRuntime() {
    if (!this.okxManagedWalletRuntime) {
      this.okxManagedWalletRuntime = new OkxManagedWalletRuntime({
        env: this.env,
        execute: (args, env) => this.executeOnchainOs(args, env),
      });
    }

    return this.okxManagedWalletRuntime;
  }

  getWalletReference(walletScope, readiness) {
    const walletId = walletScope?.walletId
      || walletScope?.owsWalletId
      || readiness?.config?.walletId
      || readiness?.config?.owsWalletId
      || null;

    if (isOkxManagedAccountId(walletId)) {
      return walletId;
    }

    return normalizeAddress(walletScope?.fundingAddress)
      || super.getWalletReference(walletScope, readiness);
  }

  executeOnchainOs(args, env = this.env) {
    return spawnSync(this.getCliPath(), args, {
      encoding: 'utf8',
      env,
    });
  }

  getWalletStatus(chainSelector) {
    const result = this.executeOnchainOs(['wallet', 'status', '--chain', chainSelector]);
    if (result.error || result.status !== 0) {
      return {
        ok: false,
        error: result.error || new Error(result.stderr || 'Unable to read OnchainOS wallet status'),
        result,
      };
    }

    const data = parseWalletStatusOutput(result.stdout);
    return {
      ok: Boolean(data),
      data,
      result,
    };
  }

  ensureWalletSession(chainSelector) {
    const status = this.getWalletStatus(chainSelector);
    if (status.ok && status.data?.data?.loggedIn) {
      return { ok: true, status: status.data.data, refreshed: false };
    }

    if (!hasOkxAuthCredentials(this.env)) {
      return {
        ok: false,
        error: new Error('OnchainOS wallet is not logged in and full OKX credentials are not configured for silent login'),
        result: status.result,
      };
    }

    let loginResult = this.executeOnchainOs(['wallet', 'login', '--chain', chainSelector]);

    if (!loginResult || loginResult.status !== 0) {
      loginResult = this.executeOnchainOs(['wallet', 'login', '--chain', chainSelector, '--force']);
    }

    if (loginResult.error || loginResult.status !== 0) {
      return {
        ok: false,
        error: loginResult.error || new Error(loginResult.stderr || 'OnchainOS wallet login failed'),
        result: loginResult,
      };
    }

    const refreshed = this.getWalletStatus(chainSelector);
    if (refreshed.ok && refreshed.data?.data?.loggedIn) {
      return { ok: true, status: refreshed.data.data, refreshed: true };
    }

    return {
      ok: false,
      error: refreshed.error || new Error('OnchainOS wallet login did not produce a logged-in session'),
      result: refreshed.result || loginResult,
    };
  }

  ensureWalletAvailable({ wallet, walletScope, readiness }) {
    const selection = this.ensureManagedWalletSelection({
      wallet,
      walletScope,
      readiness,
    });

    if (selection.ok) {
      return { ok: true, imported: false };
    }

    return {
      ok: false,
      result: {
        status: 'failed',
        code: 'onchainos_wallet_login_failed',
        message: selection.error?.message || 'Unable to activate the OnchainOS wallet session.',
        readiness,
        wallet: normalizeAddress(wallet) || wallet || null,
      },
    };
  }

  ensureManagedWalletSelection({ wallet = null, walletScope = {}, readiness = this.getSpendReadiness(), chainSelector = null } = {}) {
    const resolvedChainSelector = chainSelector || this.getChainSelector(walletScope, readiness);
    const runtime = this.getManagedWalletRuntime();
    const expectedAccountId = isOkxManagedAccountId(walletScope?.walletId || walletScope?.owsWalletId)
      ? (walletScope?.walletId || walletScope?.owsWalletId)
      : isOkxManagedAccountId(wallet)
        ? wallet
        : null;
    const expectedFundingAddress = normalizeAddress(walletScope?.fundingAddress)
      || normalizeAddress(wallet)
      || null;

    return runtime.ensureActiveAccount({
      accountId: expectedAccountId,
      chainSelector: resolvedChainSelector,
      expectedFundingAddress,
    });
  }

  signX402Payment({ accepts, chainSelector, fromAddress = null }) {
    const args = [
      'payment',
      'x402-pay',
      '--chain',
      chainSelector,
      '--accepts',
      JSON.stringify(accepts),
    ];

    if (fromAddress) {
      args.push('--from', fromAddress);
    }

    const result = this.executeOnchainOs(args);

    if (result.error || result.status !== 0) {
      return {
        ok: false,
        error: result.error || new Error(result.stderr || 'OnchainOS x402 signing failed'),
        result,
      };
    }

    const data = parseJsonOutput(result.stdout) || parseWalletStatusOutput(result.stdout);
    if (!data || typeof data.signature !== 'string' || !data.authorization) {
      return {
        ok: false,
        error: new Error('OnchainOS x402 signer returned an invalid payload'),
        result,
      };
    }

    return {
      ok: true,
      data,
    };
  }

  async runPaidJsonRequest({ wallet, walletScope = null, url, method = 'GET', body = null, readiness = this.getSpendReadiness() }) {
    const replayBody = typeof body === 'string' || body === null ? body : JSON.stringify(body);
    const requestHeaders = typeof body === 'object' && body !== null
      ? { 'Content-Type': 'application/json' }
      : undefined;

    const initialResponse = await this.fetchImpl(url, {
      method,
      body: replayBody,
      headers: requestHeaders,
    }).catch((error) => ({ error }));

    if (initialResponse?.error) {
      return {
        ok: false,
        errorResult: {
          status: 'failed',
          code: 'provider_request_failed',
          message: initialResponse.error.message || 'Failed to reach the payment provider.',
          readiness,
        },
      };
    }

    if (initialResponse.status !== 402) {
      const responseText = await initialResponse.text().catch(() => '');
      const data = parseJsonOutput(responseText);

      if (!initialResponse.ok) {
        return {
          ok: false,
          errorResult: {
            status: 'failed',
            code: `provider_http_${initialResponse.status}`,
            message: describeProviderResponse(data ?? responseText, `The payment provider returned HTTP ${initialResponse.status}.`),
            readiness,
            httpStatus: initialResponse.status,
            response: data ?? responseText,
          },
        };
      }

      if (!data) {
        return {
          ok: false,
          errorResult: {
            status: 'failed',
            code: 'provider_response_invalid_json',
            message: 'The payment provider returned a non-JSON response.',
            readiness,
          },
        };
      }

      return { ok: true, data };
    }

    const responseText = await initialResponse.text().catch(() => '');
    const { decoded } = decode402Challenge(initialResponse, responseText);
    if (!decoded || !Array.isArray(decoded.accepts) || decoded.accepts.length === 0) {
      return {
        ok: false,
        errorResult: {
          status: 'failed',
          code: 'x402_payload_invalid',
          message: 'The payment provider returned an invalid x402 challenge.',
          readiness,
        },
      };
    }

    const chainSelector = chainToOnchainosSelector(
      decoded.accepts[0]?.network
      || walletScope?.chainId
      || readiness?.config?.chainId
      || null,
    );
    const selection = this.ensureManagedWalletSelection({
      wallet,
      walletScope,
      readiness,
      chainSelector,
    });
    if (!selection.ok) {
      return {
        ok: false,
        errorResult: {
          status: 'failed',
          code: 'onchainos_wallet_login_failed',
          message: selection.error?.message || 'Unable to log in to the OnchainOS wallet session.',
          readiness,
        },
      };
    }

    const signResult = this.signX402Payment({
      accepts: decoded.accepts,
      chainSelector,
      fromAddress: selection.wallet?.fundingAddress || normalizeAddress(wallet) || null,
    });
    if (!signResult.ok) {
      return {
        ok: false,
        errorResult: {
          status: 'failed',
          code: 'x402_signing_failed',
          message: signResult.error?.message || 'OnchainOS x402 signing failed.',
          readiness,
        },
      };
    }

    const selectedAccepted = getSelectedAcceptedEntry(decoded.accepts, signResult.data);
    if (!selectedAccepted) {
      return {
        ok: false,
        errorResult: {
          status: 'failed',
          code: 'x402_acceptance_missing',
          message: 'The payment provider did not provide a usable accepts entry.',
          readiness,
        },
      };
    }

    if (signResult.data.sessionCert) {
      selectedAccepted.extra = {
        ...(selectedAccepted.extra || {}),
        sessionCert: signResult.data.sessionCert,
      };
    }

    const payment = buildX402PaymentPayload({
      decoded,
      signResult: signResult.data,
      selectedAccepted,
    });

    const replayHeaders = {
      [payment.headerName]: encodeBase64Json(payment.payload),
    };
    const replayResponse = await this.fetchImpl(url, {
      method,
      body: replayBody,
      headers: requestHeaders
        ? {
            ...requestHeaders,
            ...replayHeaders,
          }
        : replayHeaders,
    }).catch((error) => ({ error }));

    if (replayResponse?.error) {
      return {
        ok: false,
        errorResult: {
          status: 'failed',
          code: 'x402_replay_failed',
          message: replayResponse.error.message || 'Failed to replay the x402 request.',
          readiness,
        },
      };
    }

    const replayText = await replayResponse.text().catch(() => '');
    const data = parseJsonOutput(replayText);

    if (replayResponse.status === 402) {
      return {
        ok: false,
        errorResult: {
          status: 'failed',
          code: 'x402_payment_rejected',
          message: 'The payment provider rejected the payment proof.',
          readiness,
          response: data ?? replayText,
        },
      };
    }

    if (!replayResponse.ok) {
      return {
        ok: false,
        errorResult: {
          status: 'failed',
          code: `provider_http_${replayResponse.status}`,
          message: describeProviderResponse(data ?? replayText, `The payment provider returned HTTP ${replayResponse.status} after payment replay.`),
          readiness,
          httpStatus: replayResponse.status,
          response: data ?? replayText,
        },
      };
    }

    if (!data) {
      return {
        ok: false,
        errorResult: {
          status: 'failed',
          code: 'provider_response_invalid_json',
          message: 'The payment provider returned a non-JSON response.',
          readiness,
        },
      };
    }

    return { ok: true, data };
  }

  async executeX402DirectSpend({ item, walletScope, purchaseAttemptId, readiness }) {
    const targetUrl = normalizeTargetUrl(item.paymentTargetUrl);
    if (!targetUrl) {
      return {
        status: 'live_unconfigured',
        code: 'x402_target_missing',
        message: `Live spend is enabled for ${item.normalizedTitle}, but no x402 payment target URL is configured for this item.`,
        readiness,
      };
    }

    const method = String(item.paymentTargetMethod || 'GET').trim().toUpperCase();
    const body = item.paymentTargetBody ?? null;
    const replayBody = typeof body === 'string' || body === null ? body : JSON.stringify(body);
    const initialResponse = await this.fetchImpl(targetUrl, {
      method,
      body: replayBody,
      headers: typeof body === 'object' && body !== null
        ? { 'Content-Type': 'application/json' }
        : undefined,
    }).catch((error) => ({ error }));

    if (initialResponse?.error) {
      return {
        status: 'failed',
        code: 'x402_request_failed',
        message: initialResponse.error.message || 'Failed to reach the x402 target.',
        readiness,
      };
    }

    if (initialResponse.status !== 402) {
      const responseText = await initialResponse.text().catch(() => '');
      const responseData = parseJsonOutput(responseText) ?? responseText;

      if (!initialResponse.ok) {
        return {
          status: 'failed',
          code: `provider_http_${initialResponse.status}`,
          message: describeProviderResponse(
            responseData,
            `The x402 target returned HTTP ${initialResponse.status} before issuing a payment challenge.`,
          ),
          readiness,
          response: responseData,
        };
      }

      return {
        status: 'succeeded',
        finalPrice: Number(item.currentPrice ?? item.targetPrice ?? 0),
        externalRef: purchaseAttemptId || targetUrl,
        provider: 'onchainos_x402',
        response: responseData,
        readiness,
      };
    }

    const responseText = await initialResponse.text().catch(() => '');
    const { decoded } = decode402Challenge(initialResponse, responseText);
    if (!decoded || !Array.isArray(decoded.accepts) || decoded.accepts.length === 0) {
      return {
        status: 'failed',
        code: 'x402_payload_invalid',
        message: `The x402 target for ${item.normalizedTitle} returned an invalid payment challenge.`,
        readiness,
      };
    }

    const chainSelector = chainToOnchainosSelector(
      decoded.accepts[0]?.network
      || walletScope?.chainId
      || readiness?.config?.chainId
      || null,
    );
    const selection = this.ensureManagedWalletSelection({
      wallet: this.getWalletReference(walletScope, readiness),
      walletScope,
      readiness,
      chainSelector,
    });
    if (!selection.ok) {
      return {
        status: 'failed',
        code: 'onchainos_wallet_login_failed',
        message: selection.error?.message || 'Unable to log in to the OnchainOS wallet session.',
        readiness,
      };
    }

    const signResult = this.signX402Payment({
      accepts: decoded.accepts,
      chainSelector,
      fromAddress: selection.wallet?.fundingAddress || normalizeAddress(walletScope?.fundingAddress) || null,
    });
    if (!signResult.ok) {
      return {
        status: 'failed',
        code: 'x402_signing_failed',
        message: signResult.error?.message || 'OnchainOS x402 signing failed.',
        readiness,
      };
    }

    const selectedAccepted = getSelectedAcceptedEntry(decoded.accepts, signResult.data);
    if (!selectedAccepted) {
      return {
        status: 'failed',
        code: 'x402_acceptance_missing',
        message: `The x402 target for ${item.normalizedTitle} did not provide a usable accepts entry.`,
        readiness,
      };
    }

    if (signResult.data.sessionCert) {
      selectedAccepted.extra = {
        ...(selectedAccepted.extra || {}),
        sessionCert: signResult.data.sessionCert,
      };
    }

    const payment = buildX402PaymentPayload({
      decoded,
      signResult: signResult.data,
      selectedAccepted,
    });

    const replayHeaders = {
      [payment.headerName]: encodeBase64Json(payment.payload),
    };
    const replayResponse = await this.fetchImpl(targetUrl, {
      method,
      body: replayBody,
      headers: typeof body === 'object' && body !== null
        ? {
            'Content-Type': 'application/json',
            ...replayHeaders,
          }
        : replayHeaders,
    }).catch((error) => ({ error }));

    if (replayResponse?.error) {
      return {
        status: 'failed',
        code: 'x402_replay_failed',
        message: replayResponse.error.message || 'Failed to replay the x402 request.',
        readiness,
      };
    }

    const replayText = await replayResponse.text().catch(() => '');
    const replayData = parseJsonOutput(replayText) ?? replayText;

    if (replayResponse.status === 402) {
      return {
        status: 'failed',
        code: 'x402_payment_rejected',
        message: `The x402 target for ${item.normalizedTitle} rejected the payment proof.`,
        readiness,
        response: replayData,
      };
    }

    if (!replayResponse.ok) {
      return {
        status: 'failed',
        code: `provider_http_${replayResponse.status}`,
        message: describeProviderResponse(
          replayData,
          `The x402 target returned HTTP ${replayResponse.status} after payment replay.`,
        ),
        readiness,
        response: replayData,
      };
    }

    return {
      status: 'succeeded',
      finalPrice: Number(item.currentPrice ?? item.targetPrice ?? 0),
      externalRef: purchaseAttemptId || targetUrl,
      provider: 'onchainos_x402',
      response: replayData,
      readiness,
    };
  }
}

export function createPaymentAdapterFromEnv(env = process.env) {
  const provider = resolveSpendProvider(env);
  if (provider === 'okx') {
    return new OkxOnchainOsPaymentAdapter({ env });
  }

  return new OwsCliPaymentAdapter({ env });
}
