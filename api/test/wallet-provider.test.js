import test from 'node:test';
import assert from 'node:assert/strict';

import { createWalletProvider, resolveWalletProviderId } from '../src/lib/wallet-provider.js';
import { createDefaultWalletContext } from '../src/lib/storage/defaults.js';

test('resolveWalletProviderId keeps an existing OWS wallet context even when deploy env defaults to OKX', () => {
  const providerId = resolveWalletProviderId({
    env: {
      WALLET_PROVIDER: 'okx',
      TREASURY_PROVIDER: 'okx',
      WORKER_SPEND_PROVIDER: 'okx',
      OKX_API_KEY: 'okx-test-key',
    },
    walletContext: {
      walletProvider: 'ows',
      chainId: 'eip155:8453',
    },
    profile: {
      walletMode: 'OWS',
    },
  });

  assert.equal(providerId, 'ows');
});

test('resolveWalletProviderId still falls back to deploy env defaults for new users with no stored provider', () => {
  const providerId = resolveWalletProviderId({
    env: {
      WALLET_PROVIDER: 'okx',
      TREASURY_PROVIDER: 'okx',
      WORKER_SPEND_PROVIDER: 'okx',
      OKX_API_KEY: 'okx-test-key',
    },
    walletContext: {},
    profile: {},
  });

  assert.equal(providerId, 'okx');
});

test('okx provisioning falls back to the env funding address when a persisted okx context holds a non-evm address', () => {
  const provider = createWalletProvider({
    env: {
      OKX_API_KEY: 'okx-test-key',
      OKX_SECRET_KEY: 'okx-test-secret',
      OKX_PASSPHRASE: 'okx-test-passphrase',
      OKX_FUNDING_ADDRESS: '0x1234567890abcdef1234567890abcdef12345678',
    },
    walletContext: {
      walletProvider: 'okx',
      fundingAddress: 'XKOf579de6432cfea57be2f795a136b63b931331d1e',
      chainId: 'eip155:196',
      treasuryAsset: 'USDC',
    },
    profile: {},
  });

  assert.equal(provider.canProvision({}, {
    walletProvider: 'okx',
    fundingAddress: 'XKOf579de6432cfea57be2f795a136b63b931331d1e',
    chainId: 'eip155:196',
    treasuryAsset: 'USDC',
  }), true);
});

test('okx provisioning is available through the worker-backed provisioner without a shared funding address', () => {
  const provider = createWalletProvider({
    env: {
      OKX_API_KEY: 'okx-test-key',
      OKX_SECRET_KEY: 'okx-test-secret',
      OKX_PASSPHRASE: 'okx-test-passphrase',
      OKX_PER_USER_TREASURIES: 'true',
      OKX_WORKER_PROVISION_URL: 'http://worker.internal:8080',
      WORKER_INTERNAL_SECRET: 'worker-secret',
    },
    walletContext: {
      walletProvider: 'okx',
      fundingAddress: null,
      chainId: 'eip155:196',
      treasuryAsset: 'USDC',
    },
    profile: {},
  });

  assert.equal(provider.canProvision({}, {
    walletProvider: 'okx',
    fundingAddress: null,
    chainId: 'eip155:196',
    treasuryAsset: 'USDC',
  }), true);
});

test('okx provider provisions a managed wallet through the worker internal endpoint', async () => {
  const requests = [];
  const provider = createWalletProvider({
    env: {
      OKX_API_KEY: 'okx-test-key',
      OKX_SECRET_KEY: 'okx-test-secret',
      OKX_PASSPHRASE: 'okx-test-passphrase',
      OKX_PER_USER_TREASURIES: 'true',
      OKX_WORKER_PROVISION_URL: 'http://worker.internal:8080',
      WORKER_INTERNAL_SECRET: 'worker-secret',
    },
    profile: {
      userId: 'wallet-0xabc',
      treasuryAsset: 'USDC',
    },
    walletContext: {
      walletProvider: 'okx',
      chainId: 'eip155:196',
      treasuryAsset: 'USDC',
    },
    fetchImpl: async (url, options = {}) => {
      requests.push({ url, options });
      return {
        ok: true,
        async text() {
          return JSON.stringify({
            ok: true,
            wallet: {
              walletProvider: 'okx',
              walletId: '3012afeb-395d-4f98-a9a5-b66b6a72c729',
              apiCredentialId: 'okx-api-key',
              walletName: 'Account 1',
              fundingAddress: '0x191db7f0a8d684c98881c09f3e7fc3b1c7f2e577',
              chainId: 'eip155:196',
              treasuryAsset: 'USDC',
            },
          });
        },
      };
    },
  });

  const result = await provider.provisionWalletContext({
    profile: {
      userId: 'wallet-0xabc',
      treasuryAsset: 'USDC',
    },
    walletContext: {
      walletProvider: 'okx',
      chainId: 'eip155:196',
      treasuryAsset: 'USDC',
    },
  });

  assert.equal(result.walletContext.walletId, '3012afeb-395d-4f98-a9a5-b66b6a72c729');
  assert.equal(result.walletContext.fundingAddress, '0x191db7f0a8d684c98881c09f3e7fc3b1c7f2e577');
  assert.equal(requests.length, 1);
  assert.match(requests[0].url, /\/internal\/okx\/wallets\/provision$/);
});

test('default wallet contexts do not assign a shared okx funding address when per-user managed treasuries are enabled', () => {
  const previousEnv = {
    WALLET_PROVIDER: process.env.WALLET_PROVIDER,
    TREASURY_PROVIDER: process.env.TREASURY_PROVIDER,
    WORKER_SPEND_PROVIDER: process.env.WORKER_SPEND_PROVIDER,
    OKX_PER_USER_TREASURIES: process.env.OKX_PER_USER_TREASURIES,
    OKX_WORKER_PROVISION_URL: process.env.OKX_WORKER_PROVISION_URL,
    WORKER_INTERNAL_SECRET: process.env.WORKER_INTERNAL_SECRET,
    OKX_FUNDING_ADDRESS: process.env.OKX_FUNDING_ADDRESS,
  };

  process.env.WALLET_PROVIDER = 'okx';
  process.env.TREASURY_PROVIDER = 'okx';
  process.env.WORKER_SPEND_PROVIDER = 'okx';
  process.env.OKX_PER_USER_TREASURIES = 'true';
  process.env.OKX_WORKER_PROVISION_URL = 'http://worker.internal:8080';
  process.env.WORKER_INTERNAL_SECRET = 'worker-secret';
  process.env.OKX_FUNDING_ADDRESS = '0x1234567890abcdef1234567890abcdef12345678';

  try {
    const walletContext = createDefaultWalletContext('wallet-0xabc');
    assert.equal(walletContext.walletId, 'okx:wallet-0xabc');
    assert.equal(walletContext.fundingAddress, null);
  } finally {
    for (const [key, value] of Object.entries(previousEnv)) {
      if (value === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = value;
      }
    }
  }
});
