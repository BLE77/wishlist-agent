import test from 'node:test';
import assert from 'node:assert/strict';

import { BaseUsdcTreasuryMonitor } from '../src/lib/treasuryMonitor.js';

test('BaseUsdcTreasuryMonitor detects a Base USDC balance from ERC20 balanceOf', async () => {
  const monitor = new BaseUsdcTreasuryMonitor({
    env: {
      WORKER_TREASURY_PROVIDER: 'legacy',
      WORKER_TREASURY_CHAIN_ID: 'eip155:8453',
      WORKER_BASE_USDC_MONITOR_ENABLED: '1',
      BASE_RPC_URL: 'https://base-rpc.example',
    },
    fetchImpl: async (_url, options) => {
      const body = JSON.parse(options.body);
      assert.equal(body.method, 'eth_call');
      assert.equal(body.params[0].to.toLowerCase(), '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913');
      return {
        ok: true,
        async json() {
          return {
            jsonrpc: '2.0',
            id: 1,
            result: '0x00000000000000000000000000000000000000000000000000000000002dc6c0',
          };
        },
      };
    },
  });

  const result = await monitor.detectBalance({
    treasuryAsset: 'USDC',
    chainId: 'eip155:8453',
    fundingAddress: '0x1234567890abcdef1234567890abcdef12345678',
  });

  assert.equal(result.status, 'ok');
  assert.equal(result.detectedBalance, 3);
  assert.equal(result.provider, 'base_rpc');
});

test('BaseUsdcTreasuryMonitor ignores unsupported wallet contexts', async () => {
  const monitor = new BaseUsdcTreasuryMonitor({
    env: {
      WORKER_BASE_USDC_MONITOR_ENABLED: '1',
    },
    fetchImpl: async () => {
      throw new Error('should_not_fetch');
    },
  });

  const result = await monitor.detectBalance({
    treasuryAsset: 'RLUSD',
    chainId: 'xrpl:mainnet',
    fundingAddress: 'rExampleWallet',
  });

  assert.equal(result.status, 'unsupported');
});
