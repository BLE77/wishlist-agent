import { spawnSync } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';

const DEFAULT_SPEND_PROVIDER = 'ows';
const DEFAULT_SPEND_MODE = 'non_live';
const DEFAULT_LASO_BASE_URL = 'https://laso.finance';
const LIVE_MODE_VALUES = new Set(['live', 'live_ready']);
const X402_SUPPORTED_CHAINS = new Set(['eip155:8453', 'base:mainnet']);
const EXECUTION_MODES = {
  X402_DIRECT: 'x402_direct',
  GIFT_CARD_FALLBACK: 'gift_card_fallback',
  PREPAID_CARD_FALLBACK: 'prepaid_card_fallback',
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

function parseJsonOutput(value) {
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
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

function resolveAmount(item = {}) {
  const amount = Number(item.currentPrice ?? item.targetPrice ?? item.fundingGoal ?? 0);
  return Number.isFinite(amount) && amount > 0 ? amount : null;
}

function buildSpendBlockedResult({ item, readiness, fallback = null }) {
  if (readiness.state === 'non_live') {
    return {
      status: 'non_live',
      code: 'non_live_treasury_mode',
      message: `Spend is intentionally disabled for ${item.normalizedTitle}; the worker is running crypto-first treasury mode only.`,
      readiness,
      fallback,
    };
  }

  if (readiness.state === 'live_unconfigured') {
    return {
      status: 'live_unconfigured',
      code: 'live_spend_missing_config',
      message: `Live spend mode is enabled for ${item.normalizedTitle}, but the required OWS environment config is missing.`,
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
    message: fallbackReadiness.executionMode === EXECUTION_MODES.GIFT_CARD_FALLBACK
      ? `${item.normalizedTitle} requires a configured Laso gift-card target before the worker can buy the fallback instrument.`
      : `${item.normalizedTitle} requires Laso prepaid-card fallback metadata before the worker can buy the fallback instrument.`,
    fallback: fallbackReadiness,
    readiness,
  };
}

function buildCliFailureResult({ error, readiness }) {
  return {
    status: 'failed',
    code: error?.code === 'ENOENT' ? 'ows_cli_unavailable' : 'ows_pay_request_failed',
    message: error?.message || 'OWS CLI request failed.',
    readiness,
  };
}

function buildRejectedCliResult({ result, readiness }) {
  return {
    status: 'failed',
    code: 'ows_pay_request_rejected',
    message: String(result?.stderr || result?.stdout || 'OWS pay request failed').trim(),
    readiness,
  };
}

export function resolveFallbackReadiness(item = {}) {
  const executionMode = normalizeExecutionMode(item.executionMode, item);
  if (![EXECUTION_MODES.GIFT_CARD_FALLBACK, EXECUTION_MODES.PREPAID_CARD_FALLBACK].includes(executionMode)) {
    return null;
  }

  const provider = normalizeFallbackProvider(item.fallbackProvider);
  const productType = normalizeFallbackProductType(item.fallbackProductType);
  const expectedProductType = executionMode === EXECUTION_MODES.GIFT_CARD_FALLBACK
    ? 'gift_card'
    : 'prepaid_card';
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
        message: fallbackReadiness.executionMode === EXECUTION_MODES.GIFT_CARD_FALLBACK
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
  constructor({ env = process.env, runPayRequest = null, fetchImpl = globalThis.fetch } = {}) {
    super({ env });
    this.runPayRequest = runPayRequest;
    this.fetchImpl = fetchImpl;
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

  getWalletReference(walletScope, readiness) {
    return walletScope?.walletName || walletScope?.owsWalletId || readiness.config.owsWalletId || null;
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

  runPaidJsonRequest({ wallet, url, method = 'GET', body = null }) {
    const result = this.executeCli({ wallet, url, method, body });

    if (result.error) {
      return {
        ok: false,
        errorResult: buildCliFailureResult({ error: result.error, readiness: this.getSpendReadiness() }),
      };
    }

    if (result.status !== 0) {
      return {
        ok: false,
        errorResult: buildRejectedCliResult({ result, readiness: this.getSpendReadiness() }),
      };
    }

    const data = parseJsonOutput(result.stdout);
    if (!data) {
      return {
        ok: false,
        errorResult: {
          status: 'failed',
          code: 'provider_response_invalid_json',
          message: 'The payment provider returned a non-JSON response.',
          readiness: this.getSpendReadiness(),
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

  async authorizeLaso({ wallet }) {
    const authUrl = this.buildLasoUrl('/auth');
    const authResult = this.runPaidJsonRequest({ wallet, url: authUrl });
    if (!authResult.ok) return authResult.errorResult;

    const idToken = authResult.data?.auth?.id_token;
    if (!idToken) {
      return {
        status: 'failed',
        code: 'laso_auth_missing_token',
        message: 'Laso auth completed without an id_token.',
        readiness: this.getSpendReadiness(),
      };
    }

    return {
      status: 'authorized',
      idToken,
      userId: authResult.data?.user_id || null,
    };
  }

  async resolveLasoGiftCardTarget({ item, wallet, fallbackReadiness }) {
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
        readiness: this.getSpendReadiness(),
      };
    }

    const authorization = await this.authorizeLaso({ wallet });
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
        readiness: this.getSpendReadiness(),
      };
    }

    const cards = Array.isArray(searchPayload?.gift_cards) ? searchPayload.gift_cards : [];
    if (cards.length === 0) {
      return {
        status: 'gift_card_fallback_unconfigured',
        code: 'laso_gift_card_not_found',
        message: `No Laso gift card matched "${query}". Set a specific product id before retrying ${item.normalizedTitle}.`,
        fallback: fallbackReadiness,
        readiness: this.getSpendReadiness(),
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
      readiness: this.getSpendReadiness(),
    };
  }

  async executeLasoGiftCard({ item, wallet, fallbackReadiness, purchaseAttemptId }) {
    const resolvedTarget = await this.resolveLasoGiftCardTarget({ item, wallet, fallbackReadiness });
    if (resolvedTarget.status !== 'resolved') return resolvedTarget;

    const amount = resolveAmount(item);
    if (amount === null) {
      return {
        status: 'gift_card_fallback_unconfigured',
        code: 'gift_card_amount_missing',
        message: `${item.normalizedTitle} does not have a valid fallback amount yet.`,
        fallback: fallbackReadiness,
        readiness: this.getSpendReadiness(),
      };
    }

    const orderUrl = this.buildLasoUrl('/order-gift-card', {
      amount,
      laso_server_id: resolvedTarget.productId,
      country: resolvedTarget.country || 'US',
    });
    const orderResult = this.runPaidJsonRequest({ wallet, url: orderUrl });
    if (!orderResult.ok) return orderResult.errorResult;

    const giftCard = orderResult.data?.gift_card;
    if (!giftCard?.card_id) {
      return {
        status: 'failed',
        code: 'laso_gift_card_missing_artifact',
        message: 'Laso gift-card order completed without a card artifact.',
        readiness: this.getSpendReadiness(),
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
      readiness: this.getSpendReadiness(),
    };
  }

  async executeLasoPrepaidCard({ item, wallet, fallbackReadiness, purchaseAttemptId }) {
    const amount = resolveAmount(item);
    if (amount === null) {
      return {
        status: 'prepaid_card_fallback_unconfigured',
        code: 'prepaid_card_amount_missing',
        message: `${item.normalizedTitle} does not have a valid prepaid fallback amount yet.`,
        fallback: fallbackReadiness,
        readiness: this.getSpendReadiness(),
      };
    }

    const cardUrl = this.buildLasoUrl('/get-card', { amount });
    const cardResult = this.runPaidJsonRequest({ wallet, url: cardUrl });
    if (!cardResult.ok) return cardResult.errorResult;

    const idToken = cardResult.data?.auth?.id_token;
    const card = cardResult.data?.card;
    if (!idToken || !card?.card_id) {
      return {
        status: 'failed',
        code: 'laso_prepaid_missing_artifact',
        message: 'Laso prepaid-card order completed without the credentials needed to poll card data.',
        readiness: this.getSpendReadiness(),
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
          readiness: this.getSpendReadiness(),
        };
      }

      if (String(cardDataPayload?.status || '').toLowerCase() !== 'ready') {
        continue;
      }

      return {
        status: 'prepaid_card_procured',
        code: 'laso_prepaid_card_procured',
        message: `Procured a Laso prepaid card fallback for ${item.normalizedTitle}.`,
        finalPrice: amount,
        externalRef: card.card_id || purchaseAttemptId,
        provider: 'laso',
        fallback: fallbackReadiness,
        artifact: sanitizeLasoPrepaidCard(cardDataPayload),
        readiness: this.getSpendReadiness(),
      };
    }

    return {
      status: 'retryable',
      code: 'laso_prepaid_card_pending',
      message: `Laso is still provisioning the prepaid card for ${item.normalizedTitle}. Retry the purchase attempt after the card finishes initializing.`,
      externalRef: card.card_id || purchaseAttemptId,
      readiness: this.getSpendReadiness(),
    };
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

      const wallet = this.getWalletReference(walletScope, readiness);
      if (!wallet) {
        return {
          status: 'live_unconfigured',
          code: 'ows_wallet_missing',
          message: `Live spend is enabled for ${item.normalizedTitle}, but the worker does not have a usable OWS wallet reference.`,
          readiness,
          fallback: fallbackReadiness,
        };
      }

      if (fallbackReadiness.productType === 'gift_card') {
        return this.executeLasoGiftCard({
          item,
          wallet,
          fallbackReadiness,
          purchaseAttemptId,
        });
      }

      return this.executeLasoPrepaidCard({
        item,
        wallet,
        fallbackReadiness,
        purchaseAttemptId,
      });
    }

    const blocked = buildSpendBlockedResult({ item, readiness });
    if (blocked) return blocked;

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
}

export function createPaymentAdapterFromEnv(env = process.env) {
  return new OwsCliPaymentAdapter({ env });
}
