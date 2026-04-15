import { existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';

const DEFAULT_ONCHAINOS_CLI_PATH = 'onchainos';
const DEFAULT_CHAIN_SELECTOR = 'xlayer';
const DEFAULT_CHAIN_ID = 'eip155:196';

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
    const lines = text
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean);

    for (let index = lines.length - 1; index >= 0; index -= 1) {
      try {
        return JSON.parse(lines.slice(index).join('\n'));
      } catch {
        continue;
      }
    }

    return null;
  }
}

function hasOkxAuthCredentials(env = process.env) {
  return Boolean(
    normalizeValue(env.OKX_API_KEY || env.ONCHAINOS_API_KEY)
    && normalizeValue(env.OKX_SECRET_KEY || env.ONCHAINOS_SECRET_KEY)
    && normalizeValue(env.OKX_PASSPHRASE || env.ONCHAINOS_PASSPHRASE),
  );
}

export function isOkxManagedAccountId(value) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(String(value ?? '').trim());
}

export function resolveOkxAgentCredentialId(env = process.env) {
  return normalizeValue(
    env.OKX_API_KEY_ID
    || env.ONCHAINOS_API_KEY_ID
    || (normalizeValue(env.OKX_API_KEY) ? 'okx-api-key' : null)
    || (normalizeValue(env.ONCHAINOS_API_KEY) ? 'onchainos-api-key' : null),
  );
}

function extractAddressEntries(payload = {}, chainSelector = DEFAULT_CHAIN_SELECTOR) {
  const data = payload?.data || payload || {};
  const explicit = Array.isArray(data?.[chainSelector]) ? data[chainSelector] : [];

  if (explicit.length > 0) {
    return explicit;
  }

  const addressList = Array.isArray(data?.addressList) ? data.addressList : [];
  if (addressList.length === 0) {
    return [];
  }

  return addressList.filter((entry) => {
    const chainName = String(entry?.chainName || '').trim().toLowerCase();
    const chainIndex = String(entry?.chainIndex || '').trim();
    if (chainSelector === 'xlayer') {
      return chainIndex === '196' || chainName === 'okb' || chainName === 'xlayer';
    }
    if (chainSelector === 'base') {
      return chainIndex === '8453' || chainName === 'base';
    }
    return false;
  });
}

function walletDetailsFromPayload(payload = {}, chainSelector = DEFAULT_CHAIN_SELECTOR) {
  const data = payload?.data || payload || {};
  const addressEntries = extractAddressEntries(payload, chainSelector);
  const primaryAddress = addressEntries.find((entry) => normalizeAddress(entry?.address)) || null;

  return {
    accountId: normalizeValue(data.accountId || data.currentAccountId),
    accountName: normalizeValue(data.accountName || data.currentAccountName),
    fundingAddress: normalizeAddress(primaryAddress?.address),
    addressEntries,
    chainId: chainSelector === 'base' ? 'eip155:8453' : DEFAULT_CHAIN_ID,
  };
}

function buildCommandError(result, fallbackMessage) {
  if (result?.error instanceof Error) {
    return result.error;
  }

  const stderr = normalizeValue(result?.stderr);
  return new Error(stderr || fallbackMessage);
}

export class OkxManagedWalletRuntime {
  constructor({ env = process.env, execute = null } = {}) {
    this.env = env;
    this.executeCommand = execute;
  }

  getCliPath() {
    return normalizeValue(this.env.ONCHAINOS_CLI_PATH || this.env.OKX_CLI_PATH) || DEFAULT_ONCHAINOS_CLI_PATH;
  }

  cliAvailable() {
    const cliPath = this.getCliPath();
    if (cliPath.includes('/')) return existsSync(cliPath);

    const result = this.execute(['--version']);
    return !result.error;
  }

  execute(args, env = this.env) {
    if (typeof this.executeCommand === 'function') {
      return this.executeCommand(args, env);
    }

    return spawnSync(this.getCliPath(), args, {
      encoding: 'utf8',
      env,
    });
  }

  getStatus(chainSelector = DEFAULT_CHAIN_SELECTOR) {
    const result = this.execute(['wallet', 'status', '--chain', chainSelector]);
    const payload = parseJsonOutput(result.stdout);
    return {
      ok: !result.error && result.status === 0 && Boolean(payload?.data),
      payload,
      result,
      status: payload?.data || null,
    };
  }

  ensureSession(chainSelector = DEFAULT_CHAIN_SELECTOR) {
    const status = this.getStatus(chainSelector);
    if (status.ok && status.status?.loggedIn) {
      return {
        ok: true,
        refreshed: false,
        status: status.status,
      };
    }

    if (!hasOkxAuthCredentials(this.env)) {
      return {
        ok: false,
        error: new Error('OnchainOS wallet is not logged in and full OKX credentials are not configured for silent login'),
        result: status.result,
      };
    }

    let loginResult = this.execute(['wallet', 'login', '--chain', chainSelector]);

    if (!loginResult || loginResult.status !== 0) {
      loginResult = this.execute(['wallet', 'login', '--chain', chainSelector, '--force']);
    }

    if (loginResult?.error || loginResult?.status !== 0) {
      return {
        ok: false,
        error: buildCommandError(loginResult, 'OnchainOS wallet login failed'),
        result: loginResult,
      };
    }

    const refreshed = this.getStatus(chainSelector);
    if (refreshed.ok && refreshed.status?.loggedIn) {
      return {
        ok: true,
        refreshed: true,
        status: refreshed.status,
      };
    }

    return {
      ok: false,
      error: buildCommandError(refreshed.result, 'OnchainOS wallet login did not produce a logged-in session'),
      result: refreshed.result,
    };
  }

  getAddresses(chainSelector = DEFAULT_CHAIN_SELECTOR) {
    const result = this.execute(['wallet', 'addresses', '--chain', chainSelector]);
    const payload = parseJsonOutput(result.stdout);

    if (result.error || result.status !== 0 || !payload) {
      return {
        ok: false,
        error: buildCommandError(result, 'Unable to read OnchainOS wallet addresses'),
        result,
        payload: null,
      };
    }

    const wallet = walletDetailsFromPayload(payload, chainSelector);
    if (!wallet.accountId || !wallet.fundingAddress) {
      return {
        ok: false,
        error: new Error('OnchainOS wallet addresses did not include a usable account id and funding address'),
        result,
        payload,
      };
    }

    return {
      ok: true,
      payload,
      result,
      wallet,
    };
  }

  switchAccount(accountId, chainSelector = DEFAULT_CHAIN_SELECTOR) {
    const normalizedAccountId = normalizeValue(accountId);
    if (!normalizedAccountId) {
      return {
        ok: false,
        error: new Error('A managed OnchainOS account id is required'),
        result: null,
      };
    }

    const result = this.execute(['wallet', 'switch', '--chain', chainSelector, normalizedAccountId]);
    if (result.error || result.status !== 0) {
      return {
        ok: false,
        error: buildCommandError(result, `Unable to switch OnchainOS wallet to account ${normalizedAccountId}`),
        result,
      };
    }

    return {
      ok: true,
      result,
    };
  }

  ensureActiveAccount({ accountId = null, chainSelector = DEFAULT_CHAIN_SELECTOR, expectedFundingAddress = null } = {}) {
    const session = this.ensureSession(chainSelector);
    if (!session.ok) {
      return session;
    }

    const normalizedAccountId = normalizeValue(accountId);
    const currentAccountId = normalizeValue(session.status?.currentAccountId);
    if (normalizedAccountId && currentAccountId !== normalizedAccountId) {
      const switched = this.switchAccount(normalizedAccountId, chainSelector);
      if (!switched.ok) return switched;
    }

    const addresses = this.getAddresses(chainSelector);
    if (!addresses.ok) return addresses;

    if (normalizedAccountId && addresses.wallet.accountId !== normalizedAccountId) {
      return {
        ok: false,
        error: new Error(`OnchainOS wallet resolved account ${addresses.wallet.accountId}, expected ${normalizedAccountId}`),
        result: addresses.result,
      };
    }

    const normalizedFundingAddress = normalizeAddress(expectedFundingAddress);
    if (
      normalizedFundingAddress
      && addresses.wallet.fundingAddress
      && addresses.wallet.fundingAddress.toLowerCase() !== normalizedFundingAddress.toLowerCase()
    ) {
      return {
        ok: false,
        error: new Error(
          `OnchainOS wallet resolved funding address ${addresses.wallet.fundingAddress}, expected ${normalizedFundingAddress}`,
        ),
        result: addresses.result,
      };
    }

    return {
      ok: true,
      refreshed: session.refreshed,
      status: session.status,
      wallet: addresses.wallet,
    };
  }

  provisionWallet({ existingAccountId = null, chainSelector = DEFAULT_CHAIN_SELECTOR } = {}) {
    if (existingAccountId && isOkxManagedAccountId(existingAccountId)) {
      return this.ensureActiveAccount({ accountId: existingAccountId, chainSelector });
    }

    const session = this.ensureSession(chainSelector);
    if (!session.ok) {
      return session;
    }

    const result = this.execute(['wallet', 'add', '--chain', chainSelector]);
    if (result.error || result.status !== 0) {
      return {
        ok: false,
        error: buildCommandError(result, 'Unable to create a managed OnchainOS wallet account'),
        result,
      };
    }

    const payload = parseJsonOutput(result.stdout);
    const createdWallet = walletDetailsFromPayload(payload, chainSelector);
    const ensured = this.ensureActiveAccount({
      accountId: createdWallet.accountId || null,
      chainSelector,
    });
    if (!ensured.ok) return ensured;

    return {
      ok: true,
      created: true,
      wallet: ensured.wallet,
    };
  }
}
