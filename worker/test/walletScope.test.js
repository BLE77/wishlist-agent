import test from 'node:test';
import assert from 'node:assert/strict';

import { resolveWalletScope } from '../src/lib/walletScope.js';

test('resolveWalletScope infers okx provider from X Layer chain ids when legacy rows omit provider columns', () => {
  const scope = resolveWalletScope({
    profile: {
      walletId: 'okx-wallet-user-123',
      apiCredentialId: 'okx-api-credential-123',
      treasuryAsset: 'USDC',
      chainId: 'eip155:196',
    },
    walletContext: {
      fundingAddress: '0x1234567890abcdef1234567890abcdef12345678',
    },
  });

  assert.equal(scope.walletProvider, 'okx');
  assert.equal(scope.chainId, 'eip155:196');
  assert.equal(scope.readyForSpend, true);
});

test('resolveWalletScope keeps legacy Base rows blocked until the provider is explicit', () => {
  const scope = resolveWalletScope({
    profile: {
      walletId: 'ows-wallet-user-123',
      apiCredentialId: 'ows-api-credential-123',
      treasuryAsset: 'USDC',
      chainId: 'eip155:8453',
    },
    walletContext: {
      fundingAddress: '0x1234567890abcdef1234567890abcdef12345678',
    },
  });

  assert.equal(scope.walletProvider, null);
  assert.equal(scope.chainId, 'eip155:8453');
  assert.equal(scope.readyForSpend, false);
  assert.deepEqual(scope.missingFields, ['walletProvider']);
});
