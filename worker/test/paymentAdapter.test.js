import test from 'node:test';
import assert from 'node:assert/strict';

import {
  NoopPaymentAdapter,
  OwsCliPaymentAdapter,
  OkxOnchainOsPaymentAdapter,
  isX402SupportedChain,
  resolveSpendReadiness,
  resolveFallbackReadiness,
} from '../src/lib/paymentAdapter.js';

function createResponse({ status = 200, body = {}, headers = {} } = {}) {
  const normalizedHeaders = Object.fromEntries(
    Object.entries(headers).map(([key, value]) => [key.toLowerCase(), value]),
  );

  return {
    ok: status >= 200 && status < 300,
    status,
    headers: {
      get(name) {
        return normalizedHeaders[String(name).toLowerCase()] ?? null;
      },
    },
    async text() {
      return typeof body === 'string' ? body : JSON.stringify(body);
    },
  };
}

function createX402Challenge(url) {
  return Buffer.from(JSON.stringify({
    x402Version: 2,
    resource: url,
    accepts: [
      {
        scheme: 'exact',
        network: 'eip155:196',
        amount: '1000000',
        payTo: '0x0000000000000000000000000000000000000001',
        asset: '0x0000000000000000000000000000000000000002',
      },
    ],
  })).toString('base64');
}

test('resolveSpendReadiness marks default worker config as non-live treasury mode', () => {
  const readiness = resolveSpendReadiness({});

  assert.equal(readiness.state, 'non_live');
  assert.equal(readiness.provider, 'ows');
  assert.equal(readiness.ready, false);
  assert.ok(readiness.requiredFields.includes('OWS_WALLET_ID'));
});

test('resolveSpendReadiness marks live-ready OWS config as ready', () => {
  const readiness = resolveSpendReadiness({
    WORKER_SPEND_MODE: 'live_ready',
    WORKER_SPEND_PROVIDER: 'ows',
    OWS_WALLET_ID: 'ows-demo-wallet',
    OWS_AGENT_API_KEY_ID: 'ows_key_demo_shopper',
    OWS_CHAIN_ID: 'base:mainnet',
    OWS_TREASURY_ASSET: 'USDC',
  });

  assert.equal(readiness.state, 'live_ready');
  assert.equal(readiness.ready, true);
  assert.deepEqual(readiness.missingFields, []);
});

test('resolveSpendReadiness can derive live-ready state from the resolved wallet scope', () => {
  const readiness = resolveSpendReadiness(
    {
      WORKER_SPEND_MODE: 'live_ready',
      WORKER_SPEND_PROVIDER: 'ows',
    },
    {
      owsWalletId: 'wallet-user-123',
      agentApiKeyId: 'ows_key_user_123',
      chainId: 'eip155:8453',
      treasuryAsset: 'USDC',
    },
  );

  assert.equal(readiness.state, 'live_ready');
  assert.equal(readiness.ready, true);
  assert.deepEqual(readiness.missingFields, []);
  assert.equal(readiness.config.owsWalletId, 'wallet-user-123');
});

test('resolveSpendReadiness reports unsupported_network for XRPL treasury spend config', () => {
  const readiness = resolveSpendReadiness({
    WORKER_SPEND_MODE: 'live_ready',
    WORKER_SPEND_PROVIDER: 'ows',
    OWS_WALLET_ID: 'ows-demo-wallet',
    OWS_AGENT_API_KEY_ID: 'ows_key_demo_shopper',
    OWS_CHAIN_ID: 'xrpl:mainnet',
    OWS_TREASURY_ASSET: 'RLUSD',
  });

  assert.equal(readiness.state, 'unsupported_network');
  assert.equal(readiness.config.networkSupported, false);
});

test('resolveSpendReadiness keeps OKX live spend unconfigured when the OnchainOS CLI is missing', () => {
  const readiness = resolveSpendReadiness({
    WORKER_SPEND_MODE: 'live_ready',
    WORKER_SPEND_PROVIDER: 'okx',
    WORKER_TREASURY_CHAIN_ID: 'eip155:196',
    WORKER_TREASURY_ASSET: 'USDC',
    ONCHAINOS_CLI_PATH: '/definitely/missing/onchainos',
  });

  assert.equal(readiness.state, 'live_unconfigured');
  assert.equal(readiness.ready, false);
  assert.equal(readiness.config.cliConfigured, false);
});

test('isX402SupportedChain only accepts supported spend networks for this build', () => {
  assert.equal(isX402SupportedChain('eip155:8453'), true);
  assert.equal(isX402SupportedChain('base:mainnet'), true);
  assert.equal(isX402SupportedChain('eip155:1'), false);
  assert.equal(isX402SupportedChain('solana:mainnet'), false);
  assert.equal(isX402SupportedChain('xrpl:mainnet'), false);
});

test('NoopPaymentAdapter surfaces explicit blocked status for non-live mode', async () => {
  const adapter = new NoopPaymentAdapter({ env: {} });
  const result = await adapter.executePurchase({ item: { normalizedTitle: 'Blue Jeans' } });

  assert.equal(result.status, 'non_live');
  assert.equal(result.code, 'non_live_treasury_mode');
  assert.equal(result.readiness.state, 'non_live');
});

test('NoopPaymentAdapter surfaces live-ready status when env is configured', async () => {
  const adapter = new NoopPaymentAdapter({
    env: {
      WORKER_SPEND_MODE: 'live_ready',
      WORKER_SPEND_PROVIDER: 'ows',
      OWS_WALLET_ID: 'ows-demo-wallet',
      OWS_AGENT_API_KEY_ID: 'ows_key_demo_shopper',
      OWS_CHAIN_ID: 'base:mainnet',
      OWS_TREASURY_ASSET: 'USDC',
    },
  });
  const result = await adapter.executePurchase({ item: { normalizedTitle: 'Blue Jeans' } });

  assert.equal(result.status, 'live_ready');
  assert.equal(result.code, 'live_adapter_stubbed');
  assert.equal(result.readiness.state, 'live_ready');
});

test('NoopPaymentAdapter blocks unsupported x402 networks explicitly', async () => {
  const adapter = new NoopPaymentAdapter({
    env: {
      WORKER_SPEND_MODE: 'live_ready',
      WORKER_SPEND_PROVIDER: 'ows',
      OWS_WALLET_ID: 'ows-demo-wallet',
      OWS_AGENT_API_KEY_ID: 'ows_key_demo_shopper',
      OWS_CHAIN_ID: 'xrpl:mainnet',
      OWS_TREASURY_ASSET: 'RLUSD',
    },
  });
  const result = await adapter.executePurchase({ item: { normalizedTitle: 'Blue Jeans' } });

  assert.equal(result.status, 'unsupported_network');
  assert.equal(result.code, 'x402_network_unsupported');
  assert.equal(result.readiness.state, 'unsupported_network');
});

test('resolveFallbackReadiness reports gift-card fallback readiness from item config', () => {
  const readiness = resolveFallbackReadiness({
    executionMode: 'gift_card_fallback',
    fallbackProvider: 'laso',
    fallbackProductType: 'gift card',
    fallbackSearchQuery: 'nintendo',
  });

  assert.equal(readiness.state, 'gift_card_fallback_ready');
  assert.equal(readiness.provider, 'laso');
  assert.equal(readiness.productType, 'gift_card');
  assert.equal(readiness.ready, true);
  assert.deepEqual(readiness.missingFields, []);
});

test('resolveFallbackReadiness reports Venmo payout fallback readiness from item config', () => {
  const readiness = resolveFallbackReadiness({
    executionMode: 'venmo_payout_fallback',
    fallbackProvider: 'laso',
    fallbackProductType: 'venmo',
    fallbackProductId: '5551234567',
  });

  assert.equal(readiness.state, 'venmo_payout_fallback_ready');
  assert.equal(readiness.provider, 'laso');
  assert.equal(readiness.productType, 'venmo');
  assert.equal(readiness.ready, true);
});

test('NoopPaymentAdapter reports prepaid fallback as unconfigured when provider metadata is missing', async () => {
  const adapter = new NoopPaymentAdapter({ env: {} });
  const result = await adapter.executePurchase({
    item: {
      normalizedTitle: 'Blue Jeans',
      executionMode: 'prepaid_card_fallback',
    },
  });

  assert.equal(result.status, 'prepaid_card_fallback_unconfigured');
  assert.equal(result.code, 'prepaid_card_fallback_missing_configuration');
  assert.equal(result.fallback.provider, null);
  assert.equal(result.fallback.expectedProductType, 'prepaid_card');
  assert.equal(result.fallback.ready, false);
});

test('OwsCliPaymentAdapter executes a live x402 payment request when target url is configured', async () => {
  const adapter = new OwsCliPaymentAdapter({
    env: {
      WORKER_SPEND_MODE: 'live_ready',
      WORKER_SPEND_PROVIDER: 'ows',
    },
    runPayRequest: ({ wallet, url, method, body }) => {
      assert.equal(wallet, 'ows-demo-wallet');
      assert.equal(url, 'https://pay.example.com/x402/blue-jeans');
      assert.equal(method, 'GET');
      assert.equal(body, null);
      return {
        status: 0,
        stdout: '{"ok":true,"txHash":"0xabc"}',
        stderr: '',
      };
    },
  });

  const result = await adapter.executePurchase({
    purchaseAttemptId: 'attempt-live-x402',
    walletScope: {
      owsWalletId: 'ows-demo-wallet',
      agentApiKeyId: 'ows_key_demo_shopper',
      chainId: 'eip155:8453',
      treasuryAsset: 'USDC',
    },
    item: {
      normalizedTitle: 'Blue Jeans',
      currentPrice: 88,
      paymentTargetUrl: 'https://pay.example.com/x402/blue-jeans',
    },
  });

  assert.equal(result.status, 'succeeded');
  assert.equal(result.provider, 'ows_pay_request');
  assert.equal(result.response.txHash, '0xabc');
});

test('OwsCliPaymentAdapter uses Laso fallback instead of an x402 target url when gift-card fallback is selected', async () => {
  const requests = [];
  const adapter = new OwsCliPaymentAdapter({
    env: {
      WORKER_SPEND_MODE: 'live_ready',
      WORKER_SPEND_PROVIDER: 'ows',
      LASO_BASE_URL: 'https://laso.example',
    },
    runPayRequest: ({ url }) => {
      requests.push(url);
      if (url.includes('/auth')) {
        return {
          status: 0,
          stdout: '{"auth":{"id_token":"eyJ-fallback-token"},"user_id":"user-lasotest"}',
          stderr: '',
        };
      }

      if (url.includes('/order-gift-card')) {
        return {
          status: 0,
          stdout: '{"gift_card":{"card_id":"gc_456","laso_server_id":"nintendo-us","amount":25,"currency":"USD","country":"US","status":"completed","redemption_code":"ZXCV-6789"}}',
          stderr: '',
        };
      }

      throw new Error(`Unexpected paid request URL: ${url}`);
    },
    fetchImpl: async () => ({
      ok: true,
      async text() {
        return JSON.stringify({
          gift_cards: [
            {
              laso_server_id: 'nintendo-us',
              name: 'Nintendo eShop US',
              currency: 'USD',
            },
          ],
        });
      },
    }),
  });

  const result = await adapter.executePurchase({
    purchaseAttemptId: 'attempt-fallback',
    walletScope: {
      owsWalletId: 'ows-demo-wallet',
      agentApiKeyId: 'ows_key_demo_shopper',
      chainId: 'eip155:8453',
      treasuryAsset: 'USDC',
    },
    item: {
      normalizedTitle: 'Blue Jeans',
      executionMode: 'gift_card_fallback',
      paymentTargetUrl: 'https://pay.example.com/x402/blue-jeans',
      fallbackProvider: 'laso',
      fallbackProductType: 'gift_card',
      fallbackSearchQuery: 'nintendo',
      currentPrice: 25,
      currency: 'USD',
    },
  });

  assert.equal(result.status, 'gift_card_procured');
  assert.equal(result.code, 'laso_gift_card_procured');
  assert.equal(result.fallback.provider, 'laso');
  assert.equal(result.fallback.ready, true);
  assert.equal(requests.some((url) => url.includes('/auth')), true);
  assert.equal(requests.some((url) => url.includes('/order-gift-card')), true);
  assert.equal(requests.some((url) => url.includes('/x402/blue-jeans')), false);
});

test('OwsCliPaymentAdapter procures a Laso gift card through the fallback path', async () => {
  const requests = [];
  const adapter = new OwsCliPaymentAdapter({
    env: {
      WORKER_SPEND_MODE: 'live_ready',
      WORKER_SPEND_PROVIDER: 'ows',
      OWS_WALLET_ID: 'ows-demo-wallet',
      OWS_AGENT_API_KEY_ID: 'ows_key_demo_shopper',
      OWS_CHAIN_ID: 'eip155:8453',
      OWS_TREASURY_ASSET: 'USDC',
      LASO_BASE_URL: 'https://laso.example',
    },
    runPayRequest: ({ wallet, url, method }) => {
      requests.push({ wallet, url, method });
      if (url.includes('/auth')) {
        return {
          status: 0,
          stdout: '{"auth":{"id_token":"eyJ-test-token"},"user_id":"user-lasotest"}',
          stderr: '',
        };
      }

      if (url.includes('/order-gift-card')) {
        return {
          status: 0,
          stdout: '{"gift_card":{"card_id":"gc_123","laso_server_id":"nintendo-us","amount":50,"currency":"USD","country":"US","status":"completed","redemption_code":"ABCD-1234"}}',
          stderr: '',
        };
      }

      throw new Error(`Unexpected paid request URL: ${url}`);
    },
    fetchImpl: async (url) => ({
      ok: true,
      async text() {
        assert.match(url, /\/search-gift-cards\?/);
        return JSON.stringify({
          gift_cards: [
            {
              laso_server_id: 'nintendo-us',
              name: 'Nintendo eShop US',
              currency: 'USD',
            },
          ],
        });
      },
    }),
  });

  const result = await adapter.executePurchase({
    purchaseAttemptId: 'attempt-laso-gift',
    walletScope: {
      owsWalletId: 'ows-demo-wallet',
      chainId: 'eip155:8453',
    },
    item: {
      normalizedTitle: 'Nintendo top-up',
      currentPrice: 50,
      executionMode: 'gift_card_fallback',
      fallbackProvider: 'laso',
      fallbackProductType: 'gift_card',
      fallbackSearchQuery: 'nintendo',
      fallbackCountry: 'US',
      currency: 'USD',
    },
  });

  assert.equal(result.status, 'gift_card_procured');
  assert.equal(result.code, 'laso_gift_card_procured');
  assert.equal(result.provider, 'laso');
  assert.equal(result.artifact.cardId, 'gc_123');
  assert.equal(result.artifact.hasRedemptionCode, true);
  assert.equal(result.artifact.redemptionCodePreview, '***1234');
  assert.equal(requests.length, 2);
});

test('OwsCliPaymentAdapter queues a Laso Venmo payout through the fallback path', async () => {
  const requests = [];
  const adapter = new OwsCliPaymentAdapter({
    env: {
      WORKER_SPEND_MODE: 'live_ready',
      WORKER_SPEND_PROVIDER: 'ows',
      OWS_WALLET_ID: 'ows-demo-wallet',
      OWS_AGENT_API_KEY_ID: 'ows_key_demo_shopper',
      OWS_CHAIN_ID: 'eip155:8453',
      OWS_TREASURY_ASSET: 'USDC',
      LASO_BASE_URL: 'https://laso.example',
    },
    runPayRequest: ({ url }) => {
      requests.push(url);
      return {
        status: 0,
        stdout: '{"success":true,"message":"Payment is being processed.","platform":"venmo","amount":25,"recipient_id":"5551234567"}',
        stderr: '',
      };
    },
  });

  const result = await adapter.executePurchase({
    purchaseAttemptId: 'attempt-laso-venmo',
    walletScope: {
      owsWalletId: 'ows-demo-wallet',
      chainId: 'eip155:8453',
      agentApiKeyId: 'ows_key_demo_shopper',
      treasuryAsset: 'USDC',
    },
    item: {
      normalizedTitle: 'Personal shopper payout',
      currentPrice: 25,
      executionMode: 'venmo_payout_fallback',
      fallbackProvider: 'laso',
      fallbackProductType: 'venmo',
      fallbackProductId: '5551234567',
      currency: 'USD',
    },
  });

  assert.equal(result.status, 'venmo_payment_queued');
  assert.equal(result.code, 'laso_venmo_payment_queued');
  assert.equal(result.provider, 'laso');
  assert.equal(result.artifact.platform, 'venmo');
  assert.equal(requests.length, 1);
  assert.match(requests[0], /\/send-payment\?/);
  assert.match(requests[0], /platform=venmo/);
});

test('OwsCliPaymentAdapter surfaces provider HTTP errors from the Laso auth step', async () => {
  const adapter = new OwsCliPaymentAdapter({
    env: {
      WORKER_SPEND_MODE: 'live_ready',
      WORKER_SPEND_PROVIDER: 'ows',
      LASO_BASE_URL: 'https://laso.example',
    },
    runPayRequest: ({ url }) => {
      if (url.includes('/auth')) {
        return {
          status: 0,
          stdout: 'Paid $0.001 on base via x402\nHTTP 402\n{}',
          stderr: '',
        };
      }

      throw new Error(`Unexpected paid request URL: ${url}`);
    },
  });

  const result = await adapter.executePurchase({
    purchaseAttemptId: 'attempt-live-laso-auth-fail',
    walletScope: {
      owsWalletId: 'ows-demo-wallet',
      agentApiKeyId: 'ows_key_demo_shopper',
      chainId: 'eip155:8453',
      treasuryAsset: 'USDC',
    },
    item: {
      normalizedTitle: 'Nintendo Gift Card via Laso',
      currentPrice: 25,
      executionMode: 'gift_card_fallback',
      fallbackProvider: 'laso',
      fallbackProductType: 'gift_card',
      fallbackSearchQuery: 'nintendo',
      fallbackCountry: 'US',
    },
  });

  assert.equal(result.status, 'failed');
  assert.equal(result.code, 'provider_http_402');
  assert.equal(result.httpStatus, 402);
});

test('OkxOnchainOsPaymentAdapter procures a Laso gift card fallback through x402 without touching the OWS CLI', async () => {
  const requests = [];
  let signedPayments = 0;
  let currentAccountId = 'legacy-account-id';
  const switchedAccounts = [];

  const adapter = new OkxOnchainOsPaymentAdapter({
    env: {
      WORKER_SPEND_MODE: 'live_ready',
      WORKER_SPEND_PROVIDER: 'okx',
      OKX_API_KEY: 'okx-test-key',
      OKX_SECRET_KEY: 'okx-test-secret',
      OKX_PASSPHRASE: 'okx-test-passphrase',
      WORKER_TREASURY_CHAIN_ID: 'eip155:196',
      WORKER_TREASURY_ASSET: 'USDC',
      LASO_BASE_URL: 'https://laso.example',
      ONCHAINOS_CLI_PATH: process.execPath,
    },
    fetchImpl: async (url, options = {}) => {
      const paymentHeader = options.headers?.['PAYMENT-SIGNATURE'] || options.headers?.['X-PAYMENT'] || null;
      requests.push({ url, paymentHeader });

      if (url.includes('/search-gift-cards')) {
        return createResponse({
          body: {
            gift_cards: [
              {
                laso_server_id: 'nintendo-us',
                name: 'Nintendo eShop US',
                currency: 'USD',
              },
            ],
          },
        });
      }

      if (url.includes('/auth')) {
        if (!paymentHeader) {
          return createResponse({
            status: 402,
            body: '{}',
            headers: {
              'PAYMENT-REQUIRED': createX402Challenge(url),
            },
          });
        }

        return createResponse({
          body: {
            auth: { id_token: 'eyJ-okx-fallback-token' },
            user_id: 'user-okx-lasotest',
          },
        });
      }

      if (url.includes('/order-gift-card')) {
        if (!paymentHeader) {
          return createResponse({
            status: 402,
            body: '{}',
            headers: {
              'PAYMENT-REQUIRED': createX402Challenge(url),
            },
          });
        }

        return createResponse({
          body: {
            gift_card: {
              card_id: 'gc_okx_123',
              laso_server_id: 'nintendo-us',
              amount: 50,
              currency: 'USD',
              country: 'US',
              status: 'completed',
              redemption_code: 'OKX-1234',
            },
          },
        });
      }

      throw new Error(`Unexpected fetch URL: ${url}`);
    },
  });

  adapter.executeCli = () => {
    throw new Error('OWS CLI should not be used by the OKX fallback adapter');
  };
  adapter.executeOnchainOs = (args) => {
    if (args[0] === 'wallet' && args[1] === 'status') {
      return {
        status: 0,
        stdout: JSON.stringify({
          data: {
            loggedIn: true,
            currentAccountId,
          },
        }),
        stderr: '',
      };
    }

    if (args[0] === 'wallet' && args[1] === 'switch') {
      currentAccountId = args[4];
      switchedAccounts.push(currentAccountId);
      return {
        status: 0,
        stdout: '{"ok":true}',
        stderr: '',
      };
    }

    if (args[0] === 'wallet' && args[1] === 'addresses') {
      return {
        status: 0,
        stdout: JSON.stringify({
          ok: true,
          data: {
            accountId: currentAccountId,
            accountName: 'Account 1',
            xlayer: [
              {
                address: '0x1234567890abcdef1234567890abcdef12345678',
                chainIndex: '196',
                chainName: 'okb',
              },
            ],
          },
        }),
        stderr: '',
      };
    }

    if (args[0] === 'payment' && args[1] === 'x402-pay') {
      signedPayments += 1;
      return {
        status: 0,
        stdout: '{"signature":"0xsig","authorization":{"from":"0x1234567890abcdef1234567890abcdef12345678","to":"0x0000000000000000000000000000000000000001","value":"1000000"}}',
        stderr: '',
      };
    }

    throw new Error(`Unexpected OnchainOS command: ${args.join(' ')}`);
  };

  const result = await adapter.executePurchase({
    purchaseAttemptId: 'attempt-okx-laso-gift',
    walletScope: {
      walletProvider: 'okx',
      walletId: '3012afeb-395d-4f98-a9a5-b66b6a72c729',
      apiCredentialId: 'okx-api-credential-123',
      fundingAddress: '0x1234567890abcdef1234567890abcdef12345678',
      chainId: 'eip155:196',
      treasuryAsset: 'USDC',
    },
    item: {
      normalizedTitle: 'Nintendo top-up',
      currentPrice: 50,
      executionMode: 'gift_card_fallback',
      fallbackProvider: 'laso',
      fallbackProductType: 'gift_card',
      fallbackSearchQuery: 'nintendo',
      fallbackCountry: 'US',
      currency: 'USD',
    },
  });

  assert.equal(result.status, 'gift_card_procured');
  assert.equal(result.code, 'laso_gift_card_procured');
  assert.equal(result.provider, 'laso');
  assert.equal(result.artifact.cardId, 'gc_okx_123');
  assert.equal(result.artifact.redemptionCodePreview, '***1234');
  assert.equal(signedPayments, 2);
  assert.deepEqual(switchedAccounts, ['3012afeb-395d-4f98-a9a5-b66b6a72c729']);
  assert.equal(requests.some((entry) => entry.url.includes('/auth') && entry.paymentHeader), true);
  assert.equal(requests.some((entry) => entry.url.includes('/order-gift-card') && entry.paymentHeader), true);
});

test('OwsCliPaymentAdapter completes browser checkout with a prepaid card instrument', async () => {
  const requests = [];
  const browserRuns = [];
  const adapter = new OwsCliPaymentAdapter({
    env: {
      WORKER_SPEND_MODE: 'live_ready',
      WORKER_SPEND_PROVIDER: 'ows',
      OWS_WALLET_ID: 'ows-demo-wallet',
      OWS_AGENT_API_KEY_ID: 'ows_key_demo_shopper',
      OWS_CHAIN_ID: 'eip155:8453',
      OWS_TREASURY_ASSET: 'USDC',
      LASO_BASE_URL: 'https://laso.example',
    },
    browserCheckoutService: {
      getReadiness() {
        return {
          enabled: true,
          configured: true,
        };
      },
      async runCheckout({ item, profile, paymentInstrument }) {
        browserRuns.push({ item, profile, paymentInstrument });
        return {
          ok: true,
          status: 'succeeded',
          code: 'browser_checkout_succeeded',
          message: 'Browser checkout completed.',
          externalRef: 'ORDER-123',
          merchant: item.merchant,
          currentUrl: 'https://shop.example.com/thank-you',
          orderId: 'ORDER-123',
          submitted: true,
          success: true,
        };
      },
    },
    runPayRequest: ({ url }) => {
      requests.push(url);
      if (url.includes('/get-card')) {
        return {
          status: 0,
          stdout: '{"auth":{"id_token":"eyJ-prepaid-token"},"card":{"card_id":"card_123"}}',
          stderr: '',
        };
      }

      throw new Error(`Unexpected paid request URL: ${url}`);
    },
    fetchImpl: async (url) => ({
      ok: true,
      async text() {
        assert.match(url, /\/get-card-data\?/);
        return JSON.stringify({
          status: 'ready',
          card_id: 'card_123',
          usd_amount: 88,
          card_details: {
            card_number: '4111111111111111',
            exp_month: '12',
            exp_year: '2030',
            cvv: '123',
            available_balance: 88,
          },
        });
      },
    }),
  });

  const result = await adapter.executePurchase({
    purchaseAttemptId: 'attempt-browser-checkout',
    profile: {
      fullName: 'Demo User',
      email: 'demo@example.com',
      phoneNumber: '4155551234',
      shippingAddress: '123 Market St, San Francisco, CA 94105',
    },
    walletScope: {
      owsWalletId: 'ows-demo-wallet',
      agentApiKeyId: 'ows_key_demo_shopper',
      chainId: 'eip155:8453',
      treasuryAsset: 'USDC',
    },
    item: {
      normalizedTitle: 'Blue Jeans',
      merchant: 'shop.example.com',
      sourceUrl: 'https://shop.example.com/products/blue-jeans',
      currentPrice: 88,
      executionMode: 'browser_checkout',
      fallbackProvider: 'laso',
      fallbackProductType: 'prepaid_card',
      currency: 'USD',
    },
  });

  assert.equal(result.status, 'succeeded');
  assert.equal(result.provider, 'browser_checkout');
  assert.equal(result.externalRef, 'ORDER-123');
  assert.equal(browserRuns.length, 1);
  assert.equal(browserRuns[0].paymentInstrument.cardNumber, '4111111111111111');
  assert.equal(requests.length, 1);
});

test('OwsCliPaymentAdapter degrades to prepaid-card procurement when browser checkout fails', async () => {
  const adapter = new OwsCliPaymentAdapter({
    env: {
      WORKER_SPEND_MODE: 'live_ready',
      WORKER_SPEND_PROVIDER: 'ows',
      OWS_WALLET_ID: 'ows-demo-wallet',
      OWS_AGENT_API_KEY_ID: 'ows_key_demo_shopper',
      OWS_CHAIN_ID: 'eip155:8453',
      OWS_TREASURY_ASSET: 'USDC',
      LASO_BASE_URL: 'https://laso.example',
    },
    browserCheckoutService: {
      getReadiness() {
        return {
          enabled: true,
          configured: true,
        };
      },
      async runCheckout() {
        return {
          ok: false,
          status: 'failed',
          code: 'browser_checkout_failed',
          message: 'Checkout button could not be found.',
          currentUrl: 'https://shop.example.com/cart',
          merchant: 'shop.example.com',
          step: 'checkout',
        };
      },
    },
    runPayRequest: ({ url }) => {
      if (url.includes('/get-card')) {
        return {
          status: 0,
          stdout: '{"auth":{"id_token":"eyJ-prepaid-token"},"card":{"card_id":"card_123"}}',
          stderr: '',
        };
      }

      throw new Error(`Unexpected paid request URL: ${url}`);
    },
    fetchImpl: async () => ({
      ok: true,
      async text() {
        return JSON.stringify({
          status: 'ready',
          card_id: 'card_123',
          usd_amount: 88,
          card_details: {
            card_number: '4111111111111111',
            exp_month: '12',
            exp_year: '2030',
            cvv: '123',
            available_balance: 88,
          },
        });
      },
    }),
  });

  const result = await adapter.executePurchase({
    purchaseAttemptId: 'attempt-browser-checkout-fallback',
    profile: {
      fullName: 'Demo User',
      email: 'demo@example.com',
      shippingAddress: '123 Market St, San Francisco, CA 94105',
    },
    walletScope: {
      owsWalletId: 'ows-demo-wallet',
      agentApiKeyId: 'ows_key_demo_shopper',
      chainId: 'eip155:8453',
      treasuryAsset: 'USDC',
    },
    item: {
      normalizedTitle: 'Blue Jeans',
      merchant: 'shop.example.com',
      sourceUrl: 'https://shop.example.com/products/blue-jeans',
      currentPrice: 88,
      executionMode: 'browser_checkout',
      fallbackProvider: 'laso',
      fallbackProductType: 'prepaid_card',
      currency: 'USD',
    },
  });

  assert.equal(result.status, 'prepaid_card_procured');
  assert.equal(result.code, 'browser_checkout_failed');
  assert.equal(result.provider, 'browser_checkout');
  assert.equal(result.artifact.cardId, 'card_123');
  assert.equal(result.browserCheckout.step, 'checkout');
});

test('OwsCliPaymentAdapter refuses live execution when the item has no x402 target url', async () => {
  const adapter = new OwsCliPaymentAdapter({
    env: {
      WORKER_SPEND_MODE: 'live_ready',
      WORKER_SPEND_PROVIDER: 'ows',
      OWS_WALLET_ID: 'ows-demo-wallet',
      OWS_AGENT_API_KEY_ID: 'ows_key_demo_shopper',
      OWS_CHAIN_ID: 'eip155:8453',
      OWS_TREASURY_ASSET: 'USDC',
    },
  });

  const result = await adapter.executePurchase({
    walletScope: {
      owsWalletId: 'ows-demo-wallet',
      chainId: 'eip155:8453',
    },
    item: {
      normalizedTitle: 'Blue Jeans',
    },
  });

  assert.equal(result.status, 'live_unconfigured');
  assert.equal(result.code, 'x402_target_missing');
});

test('OwsCliPaymentAdapter does not fall back to the source product url for live spend', async () => {
  const adapter = new OwsCliPaymentAdapter({
    env: {
      WORKER_SPEND_MODE: 'live_ready',
      WORKER_SPEND_PROVIDER: 'ows',
      OWS_WALLET_ID: 'ows-demo-wallet',
      OWS_AGENT_API_KEY_ID: 'ows_key_demo_shopper',
      OWS_CHAIN_ID: 'eip155:8453',
      OWS_TREASURY_ASSET: 'USDC',
    },
  });

  const result = await adapter.executePurchase({
    walletScope: {
      owsWalletId: 'ows-demo-wallet',
      chainId: 'eip155:8453',
    },
    item: {
      normalizedTitle: 'Blue Jeans',
      sourceUrl: 'https://shop.example.com/products/blue-jeans',
    },
  });

  assert.equal(result.status, 'live_unconfigured');
  assert.equal(result.code, 'x402_target_missing');
});

test('OwsCliPaymentAdapter fails closed when the worker wallet scope is missing a chain id', async () => {
  const adapter = new OwsCliPaymentAdapter({
    env: {
      WORKER_SPEND_MODE: 'live_ready',
      WORKER_SPEND_PROVIDER: 'ows',
      OWS_WALLET_ID: 'ows-demo-wallet',
      OWS_AGENT_API_KEY_ID: 'ows_key_demo_shopper',
      OWS_CHAIN_ID: 'eip155:8453',
      OWS_TREASURY_ASSET: 'USDC',
    },
  });

  const result = await adapter.executePurchase({
    walletScope: {
      owsWalletId: 'ows-demo-wallet',
    },
    item: {
      normalizedTitle: 'Blue Jeans',
      paymentTargetUrl: 'https://pay.example.com/x402/blue-jeans',
    },
  });

  assert.equal(result.status, 'live_unconfigured');
  assert.equal(result.code, 'wallet_chain_missing');
});

test('OwsCliPaymentAdapter fails closed when the wallet scope chain mismatches the configured spend chain', async () => {
  const adapter = new OwsCliPaymentAdapter({
    env: {
      WORKER_SPEND_MODE: 'live_ready',
      WORKER_SPEND_PROVIDER: 'ows',
      OWS_WALLET_ID: 'ows-demo-wallet',
      OWS_AGENT_API_KEY_ID: 'ows_key_demo_shopper',
      OWS_CHAIN_ID: 'eip155:8453',
      OWS_TREASURY_ASSET: 'USDC',
    },
  });

  const result = await adapter.executePurchase({
    walletScope: {
      owsWalletId: 'ows-demo-wallet',
      chainId: 'xrpl:mainnet',
    },
    item: {
      normalizedTitle: 'Blue Jeans',
      paymentTargetUrl: 'https://pay.example.com/x402/blue-jeans',
    },
  });

  assert.equal(result.status, 'failed');
  assert.equal(result.code, 'wallet_chain_mismatch');
});

test('OwsCliPaymentAdapter fails closed when the OWS CLI is unavailable', async () => {
  const adapter = new OwsCliPaymentAdapter({
    env: {
      WORKER_SPEND_MODE: 'live_ready',
      WORKER_SPEND_PROVIDER: 'ows',
      OWS_WALLET_ID: 'ows-demo-wallet',
      OWS_AGENT_API_KEY_ID: 'ows_key_demo_shopper',
      OWS_CHAIN_ID: 'eip155:8453',
      OWS_TREASURY_ASSET: 'USDC',
    },
    runPayRequest: () => ({
      status: null,
      stdout: '',
      stderr: '',
      error: Object.assign(new Error('spawn ows ENOENT'), { code: 'ENOENT' }),
    }),
  });

  const result = await adapter.executePurchase({
    walletScope: {
      owsWalletId: 'ows-demo-wallet',
      chainId: 'eip155:8453',
    },
    item: {
      normalizedTitle: 'Blue Jeans',
      paymentTargetUrl: 'https://pay.example.com/x402/blue-jeans',
    },
  });

  assert.equal(result.status, 'failed');
  assert.equal(result.code, 'ows_cli_unavailable');
});
