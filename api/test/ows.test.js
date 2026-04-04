import test from 'node:test';
import assert from 'node:assert/strict';

import { createOwsService, deriveOwsChainId } from '../src/lib/ows.js';

test('deriveOwsChainId maps treasury assets to the expected canonical chain', () => {
  assert.equal(deriveOwsChainId('USDC'), 'eip155:8453');
  assert.equal(deriveOwsChainId('RLUSD'), 'xrpl:mainnet');
});

test('ows service builds a wallet -> policy -> agent key plan without live credentials', () => {
  const service = createOwsService({
    env: {
      OWS_MODE: 'mock',
    },
  });

  const plan = service.buildSetupPlan({
    profile: {
      userId: 'alice',
    },
    walletContext: {
      userId: 'alice',
      owsWalletId: 'ows-wallet-alice',
      owsPolicyId: 'ows-policy-alice',
      agentApiKeyId: 'ows_key_alice',
      fundingAddress: 'moonpay-alice',
      chainId: 'eip155:8453',
      treasuryAsset: 'USDC',
    },
  });

  assert.equal(plan.mode, 'mock');
  assert.equal(plan.wallet.walletName, 'alice-treasury');
  assert.equal(plan.policy.policyId, 'ows-policy-alice');
  assert.equal(plan.policy.policyDocument.rules[0].chain_ids[0], 'eip155:8453');
  assert.equal(plan.agentKey.attachesToPolicyId, 'ows-policy-alice');
  assert.equal(plan.runtime.cliInstalled, false);
  assert.equal(plan.runtime.readyForWorker, false);
  assert.equal(plan.bootstrap[0].command, 'ows wallet create --name "alice-treasury"');
});

test('live configuration is only reported when the required OWS env is present', () => {
  const incomplete = createOwsService({
    env: {
      OWS_MODE: 'cli',
    },
  });

  assert.equal(incomplete.isLiveConfigured(), false);
  assert.ok(incomplete.getMissingLiveEnv().includes('OWS_AGENT_TOKEN_DIR or OWS_AGENT_TOKEN_PATH'));

  const complete = createOwsService({
    env: {
      OWS_MODE: 'cli',
      OWS_AGENT_TOKEN_DIR: '/tmp/ows-agent-tokens',
    },
  });

  assert.equal(complete.isLiveConfigured(), true);
  assert.deepEqual(complete.getMissingLiveEnv(), []);
});

test('ows service reports real runtime readiness when cli resources and token path exist', () => {
  const outputs = new Map([
    ['--help', { status: 0, stdout: 'ows help' }],
    ['wallet list', { status: 0, stdout: 'ID:      wallet-1\nName:    alice-treasury\n' }],
    ['policy list', { status: 0, stdout: 'ID:      alice-treasury-policy\nName:    Treasury Policy\n' }],
    ['key list', { status: 0, stdout: 'ID:       key-1\nName:     alice-shopper-agent\n' }],
  ]);

  const service = createOwsService({
    env: {
      OWS_MODE: 'live',
      OWS_CLI_PATH: '/usr/local/bin/ows',
      OWS_AGENT_TOKEN_DIR: '/tmp/ows-agent-tokens',
    },
    fileExists(path) {
      return [
        '/usr/local/bin/ows',
        '/tmp/ows-agent-tokens/alice-ows-agent-token.txt',
      ].includes(path);
    },
    runCommand(_cliPath, args) {
      return outputs.get(args.join(' ')) || { status: 1, stdout: '', stderr: 'missing fixture' };
    },
  });

  const plan = service.buildSetupPlan({
    profile: { userId: 'alice' },
    walletContext: {
      userId: 'alice',
      owsWalletId: 'wallet-1',
      owsPolicyId: 'alice-treasury-policy',
      agentApiKeyId: 'ows_key_alice',
      fundingAddress: 'moonpay-alice',
      chainId: 'eip155:8453',
      treasuryAsset: 'USDC',
    },
  });

  assert.equal(plan.runtime.cliInstalled, true);
  assert.equal(plan.runtime.walletExists, true);
  assert.equal(plan.runtime.policyExists, true);
  assert.equal(plan.runtime.agentKeyExists, true);
  assert.equal(plan.runtime.tokenPresent, true);
  assert.equal(plan.runtime.readyForWorker, true);
  assert.equal(plan.agentKey.tokenPath, '/tmp/ows-agent-tokens/alice-ows-agent-token.txt');
});

test('live provisioning reuses a generic EVM address for Base treasuries when the CLI does not emit eip155:8453 explicitly', async () => {
  const outputs = new Map([
    ['--help', { status: 0, stdout: 'ows help', stderr: '' }],
    ['wallet list', { status: 0, stdout: '' }],
    ['wallet create --name alice-treasury', {
      status: 0,
      stdout: [
        'Wallet created: wallet-1',
        'Name: alice-treasury',
        'eip155:1 -> 0xabc123',
      ].join('\n'),
      stderr: '',
    }],
    ['wallet export --wallet alice-treasury', {
      status: 0,
      stdout: 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about\n',
      stderr: '',
    }],
    ['policy list', { status: 0, stdout: 'ID: alice-treasury-policy\nName: Treasury Policy\n' }],
    ['key list', { status: 0, stdout: 'ID: key-1\nName: alice-shopper-agent\n' }],
  ]);

  const service = createOwsService({
    env: {
      OWS_MODE: 'live',
      OWS_AGENT_TOKEN_DIR: '/tmp/ows-agent-tokens',
    },
    fileExists() {
      return true;
    },
    runCommand(_cliPath, args) {
      const key = args.join(' ');

      if (key.startsWith('policy create')) {
        return { status: 0, stdout: 'ID: alice-treasury-policy\n', stderr: '' };
      }

      if (key.startsWith('key create')) {
        return { status: 0, stdout: 'API key created: key-1\nows_key_test_token\n', stderr: '' };
      }

      return outputs.get(key) || { status: 1, stdout: '', stderr: `missing fixture for ${key}` };
    },
  });

  const result = await service.provisionWalletContext({
    profile: { userId: 'alice' },
    walletContext: {
      userId: 'alice',
      owsWalletId: 'ows-wallet-alice',
      owsPolicyId: 'alice-treasury-policy',
      agentApiKeyId: 'ows_key_alice',
      fundingAddress: null,
      chainId: 'eip155:8453',
      treasuryAsset: 'USDC',
    },
  });

  assert.equal(result.walletContext.fundingAddress, '0xabc123');
  assert.equal(result.walletContext.walletSecretKind, 'mnemonic');
});
