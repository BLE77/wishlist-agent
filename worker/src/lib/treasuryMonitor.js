const DEFAULT_PROVIDER = 'okx';
const DEFAULT_XLAYER_CHAIN_ID = 'eip155:196';
const DEFAULT_BASE_CHAIN_ID = 'eip155:8453';
const DEFAULT_XLAYER_RPC_URL = 'https://rpc.xlayer.tech';
const DEFAULT_XLAYER_USDC_ADDRESS = '0x74b7f16337b8972027f6196a17a631ac6de26d22';
const DEFAULT_BASE_RPC_URL = 'https://mainnet.base.org';
const BASE_USDC_ADDRESS = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913';
const BALANCE_OF_SELECTOR = '70a08231';
const DEFAULT_TOKEN_DECIMALS = 6n;

function parseBool(value, fallback = false) {
  if (value === undefined || value === null) return fallback;
  const normalized = String(value).trim().toLowerCase();
  if (['1', 'true', 'yes', 'on'].includes(normalized)) return true;
  if (['0', 'false', 'no', 'off'].includes(normalized)) return false;
  return fallback;
}

function normalizeAddress(value) {
  const next = String(value ?? '').trim();
  return /^0x[a-fA-F0-9]{40}$/.test(next) ? next : null;
}

function normalizeChainId(value) {
  return String(value ?? '').trim().toLowerCase();
}

function canonicalChainId(value) {
  const normalized = normalizeChainId(value);
  if (normalized === 'xlayer:mainnet' || normalized === 'xlayer:196' || normalized === 'okb:196' || normalized === 'eip155:196') {
    return DEFAULT_XLAYER_CHAIN_ID;
  }

  if (normalized === 'base:mainnet' || normalized === 'base:8453' || normalized === 'eip155:8453') {
    return 'eip155:8453';
  }

  return normalized;
}

function normalizeTokenAddress(value) {
  const next = String(value ?? '').trim();
  return /^0x[a-fA-F0-9]{40}$/.test(next) ? next : null;
}

function normalizeDecimals(value) {
  const next = Number(value);
  if (!Number.isFinite(next) || next < 0) return Number(DEFAULT_TOKEN_DECIMALS);
  return Math.floor(next);
}

function encodeBalanceOf(address) {
  return `0x${BALANCE_OF_SELECTOR}${address.slice(2).toLowerCase().padStart(64, '0')}`;
}

function hexToDecimalBalance(value, decimals = DEFAULT_TOKEN_DECIMALS) {
  const raw = BigInt(value);
  const divisor = 10n ** BigInt(decimals);
  const whole = raw / divisor;
  const fraction = raw % divisor;
  return Number(`${whole}.${fraction.toString().padStart(Number(decimals), '0')}`);
}

function firstConfiguredValue(env, keys, fallback = null) {
  for (const key of keys) {
    const value = String(env?.[key] ?? '').trim();
    if (value) return value;
  }
  return fallback;
}

function normalizeProvider(value) {
  const next = String(value ?? '').trim().toLowerCase();
  if (!next) return DEFAULT_PROVIDER;
  if (['okx', 'onchainos', 'xlayer'].includes(next)) return 'okx';
  if (['base', 'legacy', 'ows'].includes(next)) return 'legacy';
  return next;
}

function hasXLayerSignals(env = {}) {
  return Boolean(
    env.OKX_TREASURY_RPC_URL
    || env.XLAYER_RPC_URL
    || env.X_LAYER_RPC_URL
    || env.OKX_TREASURY_TOKEN_ADDRESS
    || env.XLAYER_USDC_ADDRESS
    || env.X_LAYER_USDC_ADDRESS
    || env.WORKER_TREASURY_PROVIDER === 'okx'
    || env.WORKER_SPEND_PROVIDER === 'okx',
  );
}

export class EvmErc20TreasuryMonitor {
  constructor({ env = process.env, fetchImpl = fetch } = {}) {
    this.env = env;
    this.fetchImpl = fetchImpl;
    const provider = normalizeProvider(
      env.WORKER_TREASURY_PROVIDER
      || env.WORKER_SPEND_PROVIDER
      || (hasXLayerSignals(env) ? 'okx' : DEFAULT_PROVIDER)
      || DEFAULT_PROVIDER,
    );
    const defaultChainId = provider === 'legacy' ? DEFAULT_BASE_CHAIN_ID : DEFAULT_XLAYER_CHAIN_ID;

    const chainId = canonicalChainId(
      firstConfiguredValue(env, [
        'WORKER_TREASURY_CHAIN_ID',
        'TREASURY_CHAIN_ID',
        'OKX_TREASURY_CHAIN_ID',
        'XLAYER_CHAIN_ID',
        'X_LAYER_CHAIN_ID',
      ], defaultChainId),
    );

    this.provider = normalizeProvider(
      provider,
    );
    this.enabled = parseBool(env.WORKER_TREASURY_MONITOR_ENABLED ?? env.WORKER_BASE_USDC_MONITOR_ENABLED, true);
    this.chainId = chainId;
    this.rpcUrl = firstConfiguredValue(env, [
      'WORKER_TREASURY_RPC_URL',
      'TREASURY_RPC_URL',
      'OKX_TREASURY_RPC_URL',
      'XLAYER_RPC_URL',
      'X_LAYER_RPC_URL',
      'BASE_RPC_URL',
    ], chainId === DEFAULT_BASE_CHAIN_ID ? DEFAULT_BASE_RPC_URL : DEFAULT_XLAYER_RPC_URL);
    this.tokenAddress = normalizeTokenAddress(firstConfiguredValue(env, [
      'WORKER_TREASURY_TOKEN_ADDRESS',
      'TREASURY_TOKEN_ADDRESS',
      'OKX_TREASURY_TOKEN_ADDRESS',
      'XLAYER_USDC_ADDRESS',
      'X_LAYER_USDC_ADDRESS',
      ...(chainId === DEFAULT_BASE_CHAIN_ID ? ['BASE_USDC_ADDRESS'] : []),
    ], chainId === DEFAULT_BASE_CHAIN_ID ? BASE_USDC_ADDRESS : DEFAULT_XLAYER_USDC_ADDRESS));
    this.tokenDecimals = normalizeDecimals(
      env.WORKER_TREASURY_TOKEN_DECIMALS
      || env.TREASURY_TOKEN_DECIMALS
      || 6,
    );
    this.treasuryAsset = String(
      env.WORKER_TREASURY_ASSET
      || env.TREASURY_ASSET
      || 'USDC',
    ).trim().toUpperCase() || 'USDC';
  }

  getReadiness() {
    return {
      enabled: this.enabled,
      provider: this.provider,
      chainId: this.chainId,
      rpcUrl: this.rpcUrl,
      tokenAddress: this.tokenAddress,
      tokenDecimals: this.tokenDecimals,
      treasuryAsset: this.treasuryAsset,
      configured: Boolean(this.enabled && this.rpcUrl && this.tokenAddress && this.chainId),
    };
  }

  supportsWallet(walletContext = {}) {
    if (!this.enabled) return false;
    if (String(walletContext?.treasuryAsset || '').trim().toUpperCase() !== this.treasuryAsset) return false;
    if (!normalizeAddress(walletContext?.fundingAddress)) return false;

    const walletChainId = canonicalChainId(walletContext?.chainId);
    if (!walletChainId) return false;

    return walletChainId === this.chainId;
  }

  async detectBalance(walletContext = {}) {
    if (!this.enabled) {
      return { status: 'disabled', reason: 'monitor_disabled' };
    }

    if (!this.supportsWallet(walletContext)) {
      return { status: 'unsupported', reason: 'unsupported_wallet_context' };
    }

    if (!this.rpcUrl || !this.tokenAddress) {
      return {
        status: 'disabled',
        reason: 'monitor_unconfigured',
      };
    }

    const address = normalizeAddress(walletContext.fundingAddress);
    const payload = {
      jsonrpc: '2.0',
      id: 1,
      method: 'eth_call',
      params: [
        {
          to: this.tokenAddress,
          data: encodeBalanceOf(address),
        },
        'latest',
      ],
    };

    const response = await this.fetchImpl(this.rpcUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
    });

    if (!response.ok) {
      return {
        status: 'error',
        reason: 'rpc_http_error',
        message: `Treasury RPC returned HTTP ${response.status}`,
      };
    }

    const body = await response.json().catch(() => null);
    if (!body || body.error || typeof body.result !== 'string') {
      return {
        status: 'error',
        reason: 'rpc_invalid_response',
        message: body?.error?.message || 'Treasury RPC did not return a token balance',
      };
    }

    return {
      status: 'ok',
      detectedBalance: hexToDecimalBalance(body.result, this.tokenDecimals),
      address,
      chainId: walletContext.chainId || this.chainId,
      asset: this.treasuryAsset,
      provider: this.provider === 'legacy' ? 'base_rpc' : `${this.provider}_erc20_rpc`,
    };
  }
}

export class BaseUsdcTreasuryMonitor extends EvmErc20TreasuryMonitor {}

export function createTreasuryMonitorFromEnv(env = process.env) {
  return new EvmErc20TreasuryMonitor({ env });
}
