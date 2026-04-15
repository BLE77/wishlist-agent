import test from 'node:test';
import assert from 'node:assert/strict';

import { createWorkerRepositoryFromEnv } from '../src/lib/repositoryFactory.js';
import { PostgresWorkerRepository } from '../src/lib/postgresRepository.js';

function normalizeSql(text) {
  return String(text).replace(/\s+/g, ' ').trim().toLowerCase();
}

function createPatternClient(rules) {
  const queries = [];

  return {
    queries,
    async query(text, params = []) {
      const normalized = normalizeSql(text);
      queries.push({ text: normalized, params });

      const rule = rules.find((entry) => entry.match(normalized, params));
      if (!rule) {
        throw new Error(`Unexpected query: ${normalized}`);
      }

      if (typeof rule.response === 'function') {
        return rule.response({ normalized, params, queries });
      }

      return rule.response;
    },
    async end() {},
    release() {},
  };
}

test('claimDueJobs uses a transaction and returns locked jobs', async () => {
  const client = createPatternClient([
    { match: (sql) => sql === 'begin', response: { rows: [] } },
    {
      match: (sql) => sql.includes('with candidate_jobs as'),
      response: {
        rows: [
          {
            id: 'job-1',
            user_id: 'demo-user',
            item_id: 'item-1',
            job_type: 'evaluate_items',
            state: 'claimed',
            run_at: '2026-04-03T21:31:00.000Z',
            attempts: 0,
            locked_by: 'worker-1',
            locked_at: '2026-04-03T21:32:00.000Z',
            payload_json: { purchaseAttemptId: 'attempt-1' },
            result_json: { selectionReason: 'priority_queue_selected' },
            created_at: '2026-04-03T21:30:00.000Z',
            updated_at: '2026-04-03T21:32:00.000Z',
          },
        ],
      },
    },
    { match: (sql) => sql === 'commit', response: { rows: [] } },
  ]);

  const repository = new PostgresWorkerRepository({ client });
  const jobs = await repository.claimDueJobs({
    workerId: 'worker-1',
    now: new Date('2026-04-03T21:32:00.000Z'),
    limit: 5,
  });

  assert.equal(client.queries[0].text, 'begin');
  assert.ok(client.queries[1].text.includes('for update skip locked'));
  assert.ok(client.queries[1].text.includes("state in ('pending', 'retry_scheduled')"));
  assert.deepEqual(client.queries[1].params, ['worker-1', '2026-04-03T21:32:00.000Z', 5]);
  assert.equal(client.queries[2].text, 'commit');
  assert.equal(jobs[0].id, 'job-1');
  assert.equal(jobs[0].payload.purchaseAttemptId, 'attempt-1');
  assert.equal(jobs[0].result.selectionReason, 'priority_queue_selected');
});

test('loadUserRuntime maps postgres rows into worker runtime objects', async () => {
  const client = createPatternClient([
    {
      match: (sql) => sql.includes('from profiles where user_id = $1 limit 1'),
      response: {
        rows: [
          {
            user_id: 'demo-user',
            full_name: 'Demo User',
            email: 'demo@example.com',
            has_shipping_address: true,
            shipping_address: '123 Market St',
            jeans_size: '34',
            shirt_size: 'L',
            shoe_size: '11',
            wallet_mode: 'OWS',
            treasury_asset: 'RLUSD',
            purchase_mode: 'priority_queue',
            focus_item_id: null,
            visibility: 'private',
            share_slug: 'demo-user-wishlist',
            share_token: 'demo-user-share-token',
            notification_preferences_json: { surpriseMode: true },
            created_at: '2026-04-03T21:00:00.000Z',
            updated_at: '2026-04-03T21:00:00.000Z',
          },
        ],
      },
    },
    {
      match: (sql) => sql.includes('from wallet_contexts where user_id = $1 limit 1'),
      response: {
        rows: [
          {
            user_id: 'demo-user',
            ows_wallet_id: 'ows-demo-wallet',
            agent_api_key_id: 'ows_key_demo',
            funding_address: 'treasury-demo-address',
            chain_id: 'xrpl:mainnet',
            treasury_asset: 'RLUSD',
            last_known_balance: '160',
            available_balance: '120',
            last_synced_at: null,
            created_at: '2026-04-03T21:00:00.000Z',
            updated_at: '2026-04-03T21:00:00.000Z',
          },
        ],
      },
    },
    {
      match: (sql) => sql.includes('from wishlist_items where user_id = $1 order by priority asc, created_at asc'),
      response: {
        rows: [
          {
            id: 'item-1',
            user_id: 'demo-user',
            source_type: 'link',
            normalized_title: 'Blue Jeans',
            current_price: '88',
            target_price: '90',
            currency: 'USD',
            product_type: 'physical',
            confidence_score: '0.92',
            desired_variant_json: { size: '34' },
            selected_variant_json: { size: '34' },
            funded_amount: '0',
            reserved_amount: '90',
            funding_goal: '90',
            max_price: '90',
            priority: 1,
            auto_buy_enabled: true,
            payment_rail: 'x402',
            x402_required: true,
            mpp_required: false,
            wallet_provider: 'ows',
            wallet_id: 'wallet-legacy',
            api_credential_id: 'cred-legacy',
            ows_wallet_id: 'ows-demo-wallet',
            treasury_asset: 'RLUSD',
            monitoring_enabled: true,
            availability_status: 'available',
            last_checked_price: '88',
            last_checked_at: '2026-04-03T21:00:00.000Z',
            last_checked_availability: 'available',
            status: 'confirmed',
            clarification_status: 'ready',
            missing_fields_json: [],
            created_at: '2026-04-03T21:00:00.000Z',
            updated_at: '2026-04-03T21:00:00.000Z',
          },
        ],
      },
    },
    { match: (sql) => sql.includes('from funding_events where user_id = $1 order by created_at desc'), response: { rows: [] } },
    { match: (sql) => sql.includes('from audit_logs where user_id = $1 order by created_at desc'), response: { rows: [] } },
    { match: (sql) => sql.includes('from purchase_attempts where user_id = $1 order by created_at desc'), response: { rows: [] } },
  ]);

  const repository = new PostgresWorkerRepository({ client });
  const runtime = await repository.loadUserRuntime('demo-user');

  assert.equal(runtime.profile.fullName, 'Demo User');
  assert.equal(runtime.walletContext.availableBalance, 120);
  assert.equal(runtime.items[0].normalizedTitle, 'Blue Jeans');
  assert.equal(runtime.items[0].walletProvider, 'ows');
  assert.equal(runtime.items[0].walletId, 'wallet-legacy');
  assert.equal(runtime.items[0].apiCredentialId, 'cred-legacy');
  assert.equal(runtime.items[0].owsWalletId, 'ows-demo-wallet');
  assert.deepEqual(runtime.profile.notificationPreferences, { surpriseMode: true });
});

test('write methods persist the expected postgres tables and return mapped rows', async () => {
  const client = createPatternClient([
    {
      match: (sql) => sql.includes('select * from purchase_attempts where id = $1 limit 1'),
      response: {
        rows: [
          {
            id: 'attempt-1',
            user_id: 'demo-user',
            item_id: 'item-1',
            job_id: 'job-1',
            attempt_number: 1,
            state: 'queued',
            quoted_price: '88',
            final_price: null,
            payment_rail: 'x402',
            merchant: 'shop.example.com',
            policy_result_json: { approved: true },
            error_code: null,
            error_detail: null,
            created_at: '2026-04-03T21:32:00.000Z',
            completed_at: null,
          },
        ],
      },
    },
    {
      match: (sql) => sql.startsWith('update purchase_attempts set'),
      response: {
        rows: [
          {
            id: 'attempt-1',
            user_id: 'demo-user',
            item_id: 'item-1',
            job_id: 'job-1',
            attempt_number: 1,
            state: 'succeeded',
            quoted_price: '88',
            final_price: '88',
            payment_rail: 'x402',
            merchant: 'shop.example.com',
            policy_result_json: { approved: true },
            error_code: null,
            error_detail: null,
            created_at: '2026-04-03T21:32:00.000Z',
            completed_at: '2026-04-03T21:33:00.000Z',
          },
        ],
      },
    },
    {
      match: (sql) => sql.startsWith('insert into purchase_attempts'),
      response: { rows: [] },
    },
    {
      match: (sql) => sql.startsWith('insert into audit_logs'),
      response: { rows: [] },
    },
    {
      match: (sql) => sql.startsWith('insert into funding_events'),
      response: { rows: [] },
    },
    {
      match: (sql) => sql.startsWith('insert into agent_jobs'),
      response: { rows: [] },
    },
    {
      match: (sql) => sql.startsWith("update agent_jobs set state = 'completed'"),
      response: {
        rows: [
          {
            id: 'job-1',
            user_id: 'demo-user',
            item_id: 'item-1',
            job_type: 'attempt_purchase',
            state: 'completed',
            run_at: '2026-04-03T21:30:00.000Z',
            attempts: 0,
            locked_by: null,
            locked_at: null,
            payload_json: { purchaseAttemptId: 'attempt-1' },
            result_json: { result: 'ok' },
            created_at: '2026-04-03T21:30:00.000Z',
            updated_at: '2026-04-03T21:33:00.000Z',
          },
        ],
      },
    },
    {
      match: (sql) => sql.startsWith('update agent_jobs set state = $2'),
      response: {
        rows: [
          {
            id: 'job-2',
            user_id: 'demo-user',
            item_id: 'item-1',
            job_type: 'attempt_purchase',
            state: 'retry_scheduled',
            run_at: '2026-04-03T21:40:00.000Z',
            attempts: 1,
            locked_by: null,
            locked_at: null,
            payload_json: { purchaseAttemptId: 'attempt-1' },
            result_json: { error: 'retryable' },
            created_at: '2026-04-03T21:30:00.000Z',
            updated_at: '2026-04-03T21:33:00.000Z',
          },
        ],
      },
    },
    {
      match: (sql) => sql.startsWith('update wishlist_items set'),
      response: {
        rows: [
          {
            id: 'item-1',
            user_id: 'demo-user',
            normalized_title: 'Blue Jeans',
            status: 'purchased',
            current_price: '88',
            target_price: '90',
            currency: 'USD',
            product_type: 'physical',
            confidence_score: '0.92',
            desired_variant_json: { size: '34' },
            selected_variant_json: { size: '34' },
            funded_amount: '0',
            reserved_amount: '90',
            funding_goal: '90',
            max_price: '90',
            priority: 1,
            auto_buy_enabled: true,
            payment_rail: 'x402',
            x402_required: true,
            mpp_required: false,
            ows_wallet_id: 'ows-demo-wallet',
            treasury_asset: 'RLUSD',
            monitoring_enabled: true,
            availability_status: 'available',
            last_checked_price: '88',
            last_checked_at: '2026-04-03T21:00:00.000Z',
            last_checked_availability: 'available',
            clarification_status: 'ready',
            missing_fields_json: [],
            created_at: '2026-04-03T21:00:00.000Z',
            updated_at: '2026-04-03T21:33:00.000Z',
          },
        ],
      },
    },
  ]);

  const repository = new PostgresWorkerRepository({ client });
  const createdAttempt = await repository.createPurchaseAttempt({
    userId: 'demo-user',
    itemId: 'item-1',
    jobId: 'job-1',
    state: 'queued',
    quotedPrice: 88,
    paymentRail: 'x402',
    merchant: 'shop.example.com',
    policyResult: { approved: true },
  });
  const updatedAttempt = await repository.updatePurchaseAttempt('attempt-1', {
    state: 'succeeded',
    finalPrice: 88,
    completedAt: '2026-04-03T21:33:00.000Z',
  });
  const createdEvent = await repository.createFundingEvent({
    userId: 'demo-user',
    type: 'treasury_deposit',
    amount: 50,
    asset: 'RLUSD',
  });
  const createdAudit = await repository.appendAuditLog({
    userId: 'demo-user',
    eventType: 'purchase_succeeded',
    detail: 'Purchased Blue Jeans',
  });
  const createdJob = await repository.enqueueJob({
    userId: 'demo-user',
    jobType: 'attempt_purchase',
    payload: { purchaseAttemptId: 'attempt-1' },
  });
  const completedJob = await repository.completeJob('job-1', { result: 'ok' });
  const retryJob = await repository.failJob('job-2', { error: 'retryable' }, '2026-04-03T21:40:00.000Z');
  const updatedItem = await repository.markItemStatus('item-1', 'purchased', { purchasedAt: 'ignored' });

  assert.equal(createdAttempt.policyResult.approved, true);
  assert.equal(updatedAttempt.state, 'succeeded');
  assert.equal(createdEvent.type, 'treasury_deposit');
  assert.equal(createdAudit.eventType, 'purchase_succeeded');
  assert.equal(createdJob.jobType, 'attempt_purchase');
  assert.equal(completedJob.state, 'completed');
  assert.equal(retryJob.state, 'retry_scheduled');
  assert.equal(updatedItem.status, 'purchased');
  assert.ok(client.queries.some((entry) => entry.text.startsWith('insert into purchase_attempts')));
  assert.ok(client.queries.some((entry) => entry.text.startsWith('insert into funding_events')));
  assert.ok(client.queries.some((entry) => entry.text.startsWith('insert into audit_logs')));
  assert.ok(client.queries.some((entry) => entry.text.startsWith('insert into agent_jobs')));
});

test('updateWalletContext persists provider-neutral wallet fields when canonical columns exist', async () => {
  const client = createPatternClient([
    {
      match: (sql) => sql.includes('from wallet_contexts where user_id = $1 limit 1'),
      response: {
        rows: [
          {
            user_id: 'demo-user',
            wallet_provider: 'ows',
            wallet_id: 'wallet-legacy',
            api_credential_id: 'cred-legacy',
            ows_wallet_id: 'wallet-legacy',
            agent_api_key_id: 'cred-legacy',
            wallet_name: 'demo-user-treasury',
            wallet_secret: null,
            wallet_secret_kind: null,
            funding_address: '0x1234567890abcdef1234567890abcdef12345678',
            chain_id: 'eip155:8453',
            treasury_asset: 'USDC',
            last_known_balance: '10',
            available_balance: '8',
            last_synced_at: null,
            created_at: '2026-04-03T21:00:00.000Z',
            updated_at: '2026-04-03T21:00:00.000Z',
          },
        ],
      },
    },
    {
      match: (sql) => sql.includes('from information_schema.columns') && sql.includes("table_name = 'wallet_contexts'"),
      response: {
        rows: [
          { column_name: 'wallet_provider' },
          { column_name: 'wallet_id' },
          { column_name: 'api_credential_id' },
        ],
      },
    },
    {
      match: (sql) => sql.startsWith('update wallet_contexts set'),
      response: ({ normalized, params }) => {
        assert.ok(normalized.includes('wallet_provider = $2'));
        assert.ok(normalized.includes('wallet_id = $3'));
        assert.ok(normalized.includes('api_credential_id = $4'));
        assert.equal(params[1], 'okx');
        assert.equal(params[2], 'wallet-okx');
        assert.equal(params[3], 'cred-okx');

        return {
          rows: [
            {
              user_id: 'demo-user',
              wallet_provider: 'okx',
              wallet_id: 'wallet-okx',
              api_credential_id: 'cred-okx',
              ows_wallet_id: 'wallet-okx',
              agent_api_key_id: 'cred-okx',
              wallet_name: 'demo-user-treasury',
              wallet_secret: null,
              wallet_secret_kind: null,
              funding_address: '0x1234567890abcdef1234567890abcdef12345678',
              chain_id: 'eip155:196',
              treasury_asset: 'USDC',
              last_known_balance: '25',
              available_balance: '20',
              last_synced_at: '2026-04-03T22:00:00.000Z',
              created_at: '2026-04-03T21:00:00.000Z',
              updated_at: '2026-04-03T22:00:00.000Z',
            },
          ],
        };
      },
    },
  ]);

  const repository = new PostgresWorkerRepository({ client });
  const walletContext = await repository.updateWalletContext('demo-user', {
    walletProvider: 'okx',
    walletId: 'wallet-okx',
    apiCredentialId: 'cred-okx',
    chainId: 'eip155:196',
    treasuryAsset: 'USDC',
    lastKnownBalance: 25,
    availableBalance: 20,
    lastSyncedAt: '2026-04-03T22:00:00.000Z',
  });

  assert.equal(walletContext.walletProvider, 'okx');
  assert.equal(walletContext.walletId, 'wallet-okx');
  assert.equal(walletContext.apiCredentialId, 'cred-okx');
  assert.equal(walletContext.owsWalletId, 'wallet-okx');
  assert.equal(walletContext.agentApiKeyId, 'cred-okx');
});

test('updateWishlistItem persists provider-neutral wallet fields when canonical columns exist', async () => {
  const client = createPatternClient([
    {
      match: (sql) => sql.includes('from wishlist_items where user_id = $1 and id = $2 limit 1'),
      response: {
        rows: [
          {
            id: 'item-1',
            user_id: 'demo-user',
            source_type: 'link',
            source_url: 'https://merchant.example/item',
            source_asset_url: null,
            merchant: 'merchant.example',
            normalized_title: 'Demo Item',
            current_price: '88',
            target_price: '90',
            image_url: null,
            currency: 'USD',
            product_type: 'physical',
            confidence_score: '0.9',
            desired_variant_json: { size: '34' },
            selected_variant_json: { size: '34' },
            funded_amount: '0',
            reserved_amount: '90',
            funding_goal: '90',
            max_price: '90',
            priority: 1,
            auto_buy_enabled: true,
            payment_rail: 'x402',
            payment_target_url: null,
            execution_mode: 'x402_direct',
            fallback_provider: null,
            fallback_product_type: null,
            fallback_product_id: null,
            fallback_search_query: null,
            fallback_country: null,
            x402_required: true,
            mpp_required: false,
            wallet_provider: 'ows',
            wallet_id: 'wallet-legacy',
            api_credential_id: 'cred-legacy',
            ows_wallet_id: 'wallet-legacy',
            treasury_asset: 'RLUSD',
            monitoring_enabled: true,
            availability_status: 'available',
            last_checked_price: '88',
            last_checked_at: '2026-04-03T21:00:00.000Z',
            last_checked_availability: 'available',
            status: 'confirmed',
            final_approval_required: false,
            final_approval_status: 'approved',
            clarification_status: 'ready',
            missing_fields_json: [],
            created_at: '2026-04-03T21:00:00.000Z',
            updated_at: '2026-04-03T21:00:00.000Z',
          },
        ],
      },
    },
    {
      match: (sql) => sql.includes('from information_schema.columns') && sql.includes("table_name = 'wishlist_items'"),
      response: {
        rows: [
          { column_name: 'wallet_provider' },
          { column_name: 'wallet_id' },
          { column_name: 'api_credential_id' },
        ],
      },
    },
    {
      match: (sql) => sql.startsWith('update wishlist_items set'),
      response: ({ normalized, params }) => {
        assert.ok(normalized.includes('wallet_provider = $32'));
        assert.ok(normalized.includes('wallet_id = $33'));
        assert.ok(normalized.includes('api_credential_id = $34'));
        assert.ok(!normalized.includes('agent_api_key_id'));
        assert.ok(params.includes('okx'));
        assert.ok(params.includes('wallet-okx'));
        assert.ok(params.includes('cred-okx'));

        return {
          rows: [
            {
              id: 'item-1',
              user_id: 'demo-user',
              source_type: 'link',
              source_url: 'https://merchant.example/item',
              source_asset_url: null,
              merchant: 'merchant.example',
              normalized_title: 'Demo Item',
              current_price: '88',
              target_price: '90',
              image_url: null,
              currency: 'USD',
              product_type: 'physical',
              confidence_score: '0.9',
              desired_variant_json: { size: '34' },
              selected_variant_json: { size: '34' },
              funded_amount: '0',
              reserved_amount: '90',
              funding_goal: '90',
              max_price: '90',
              priority: 1,
              auto_buy_enabled: true,
              payment_rail: 'x402',
              payment_target_url: null,
              execution_mode: 'x402_direct',
              fallback_provider: null,
              fallback_product_type: null,
              fallback_product_id: null,
              fallback_search_query: null,
              fallback_country: null,
              x402_required: true,
              mpp_required: false,
              wallet_provider: 'okx',
              wallet_id: 'wallet-okx',
              api_credential_id: 'cred-okx',
              ows_wallet_id: 'wallet-okx',
              treasury_asset: 'USDC',
              monitoring_enabled: true,
              availability_status: 'available',
              last_checked_price: '88',
              last_checked_at: '2026-04-03T22:00:00.000Z',
              last_checked_availability: 'available',
              status: 'confirmed',
              final_approval_required: false,
              final_approval_status: 'approved',
              clarification_status: 'ready',
              missing_fields_json: [],
              created_at: '2026-04-03T21:00:00.000Z',
              updated_at: '2026-04-03T22:00:00.000Z',
            },
          ],
        };
      },
    },
  ]);

  const repository = new PostgresWorkerRepository({ client });
  const updatedItem = await repository.updateWishlistItem({
    userId: 'demo-user',
    itemId: 'item-1',
    patch: {
      walletProvider: 'okx',
      walletId: 'wallet-okx',
      apiCredentialId: 'cred-okx',
      treasuryAsset: 'USDC',
    },
  });

  assert.equal(updatedItem.walletProvider, 'okx');
  assert.equal(updatedItem.walletId, 'wallet-okx');
  assert.equal(updatedItem.apiCredentialId, 'cred-okx');
  assert.equal(updatedItem.owsWalletId, 'wallet-okx');
  assert.equal(updatedItem.agentApiKeyId, 'cred-okx');
});

test('repository factory selects postgres when database env is present', () => {
  const calls = [];
  const repository = createWorkerRepositoryFromEnv({
    env: {
      DATABASE_URL: 'postgres://example',
      WORKER_USE_DEMO_SEED: '0',
    },
    postgresFactory: (options) => {
      calls.push(options);
      return { backend: 'postgres' };
    },
    memoryFactory: () => ({ backend: 'memory' }),
  });

  assert.equal(repository.backend, 'postgres');
  assert.deepEqual(calls[0], {
    connectionString: 'postgres://example',
    defaultUserId: 'demo-user',
  });
});

test('hasOpenJob detects pending, claimed, or retryable jobs for a user and job type', async () => {
  const client = createPatternClient([
    {
      match: (sql, params) => sql.startsWith('select 1 from agent_jobs') && params[0] === 'demo-user',
      response: { rows: [{ '?column?': 1 }] },
    },
  ]);

  const repository = new PostgresWorkerRepository({ client });
  const open = await repository.hasOpenJob({
    userId: 'demo-user',
    jobType: 'evaluate_items',
  });

  assert.equal(open, true);
  assert.ok(client.queries[0].text.startsWith('select 1 from agent_jobs'));
});
