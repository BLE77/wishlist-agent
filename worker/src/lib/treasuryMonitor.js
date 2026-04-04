const DEFAULT_BASE_RPC_URL = 'https://mainnet.base.org';
const BASE_USDC_ADDRESS = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913';
const USDC_DECIMALS = 6n;
const BALANCE_OF_SELECTOR = '70a08231';

function normalizeAddress(value) {
  const next = String(value ?? '').trim();
  return /^0x[a-fA-F0-9]{40}$/.test(next) ? next : null;
}

function normalizeChainId(value) {
  return String(value ?? '').trim().toLowerCase();
}

function isBaseChain(chainId) {
  const normalized = normalizeChainId(chainId);
  return normalized === 'eip155:8453' || normalized === 'base:mainnet';
}

function parseBool(value, fallback = false) {
  if (value === undefined || value === null) return fallback;
  const normalized = String(value).trim().toLowerCase();
  if (['1', 'true', 'yes', 'on'].includes(normalized)) return true;
  if (['0', 'false', 'no', 'off'].includes(normalized)) return false;
  return fallback;
}

function encodeBalanceOf(address) {
  return `0x${BALANCE_OF_SELECTOR}${address.slice(2).toLowerCase().padStart(64, '0')}`;
}

function hexToDecimalBalance(value, decimals = USDC_DECIMALS) {
  const raw = BigInt(value);
  const divisor = 10n ** decimals;
  const whole = raw / divisor;
  const fraction = raw % divisor;
  return Number(`${whole}.${fraction.toString().padStart(Number(decimals), '0')}`);
}

export class BaseUsdcTreasuryMonitor {
  constructor({ env = process.env, fetchImpl = fetch } = {}) {
    this.env = env;
    this.fetchImpl = fetchImpl;
    this.enabled = parseBool(env.WORKER_BASE_USDC_MONITOR_ENABLED, true);
    this.rpcUrl = String(env.BASE_RPC_URL || DEFAULT_BASE_RPC_URL).trim() || DEFAULT_BASE_RPC_URL;
    this.usdcAddress = String(env.BASE_USDC_ADDRESS || BASE_USDC_ADDRESS).trim() || BASE_USDC_ADDRESS;
  }

  getReadiness() {
    return {
      enabled: this.enabled,
      rpcUrl: this.rpcUrl,
      usdcAddress: this.usdcAddress,
      configured: Boolean(this.rpcUrl && this.usdcAddress),
    };
  }

  supportsWallet(walletContext = {}) {
    if (!this.enabled) return false;
    if (String(walletContext?.treasuryAsset || '').trim().toUpperCase() !== 'USDC') return false;
    if (!isBaseChain(walletContext?.chainId)) return false;
    return Boolean(normalizeAddress(walletContext?.fundingAddress));
  }

  async detectBalance(walletContext = {}) {
    if (!this.enabled) {
      return { status: 'disabled', reason: 'monitor_disabled' };
    }

    if (!this.supportsWallet(walletContext)) {
      return { status: 'unsupported', reason: 'unsupported_wallet_context' };
    }

    const address = normalizeAddress(walletContext.fundingAddress);
    const payload = {
      jsonrpc: '2.0',
      id: 1,
      method: 'eth_call',
      params: [
        {
          to: this.usdcAddress,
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
        message: `Base RPC returned HTTP ${response.status}`,
      };
    }

    const body = await response.json().catch(() => null);
    if (!body || body.error || typeof body.result !== 'string') {
      return {
        status: 'error',
        reason: 'rpc_invalid_response',
        message: body?.error?.message || 'Base RPC did not return a token balance',
      };
    }

    return {
      status: 'ok',
      detectedBalance: hexToDecimalBalance(body.result),
      address,
      chainId: walletContext.chainId,
      asset: 'USDC',
      provider: 'base_rpc',
    };
  }
}

export function createTreasuryMonitorFromEnv(env = process.env) {
  return new BaseUsdcTreasuryMonitor({ env });
}
