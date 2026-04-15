import { randomUUID } from 'node:crypto';

import { Pool } from 'pg';

function parseJson(value, fallback) {
  if (value === null || value === undefined) return fallback;
  if (typeof value === 'object') return value;

  try {
    return JSON.parse(value);
  } catch {
    return fallback;
  }
}

function toNumber(value, fallback = 0) {
  const next = Number(value);
  return Number.isFinite(next) ? next : fallback;
}

function normalizeValue(value) {
  if (value === null || value === undefined) return null;
  const next = String(value).trim();
  return next.length > 0 ? next : null;
}

function normalizeProvider(value) {
  const next = normalizeValue(value);
  return next ? next.toLowerCase() : null;
}

function normalizeWalletContextPatch(patch = {}) {
  const walletId = normalizeValue(patch.walletId ?? patch.owsWalletId);
  const apiCredentialId = normalizeValue(patch.apiCredentialId ?? patch.agentApiKeyId);
  const walletProvider = normalizeProvider(patch.walletProvider ?? patch.walletMode);

  return {
    ...patch,
    walletProvider,
    walletId,
    apiCredentialId,
    owsWalletId: walletId,
    agentApiKeyId: apiCredentialId,
  };
}

function normalizeWishlistItemPatch(patch = {}) {
  const walletId = normalizeValue(patch.walletId ?? patch.owsWalletId);
  const apiCredentialId = normalizeValue(patch.apiCredentialId ?? patch.agentApiKeyId);
  const walletProvider = normalizeProvider(patch.walletProvider ?? patch.walletMode);

  return {
    ...patch,
    walletProvider,
    walletId,
    apiCredentialId,
    owsWalletId: walletId,
    agentApiKeyId: apiCredentialId,
  };
}

function sslConfigFromEnv() {
  if (process.env.POSTGRES_SSL === 'disable' || process.env.PGSSLMODE === 'disable') {
    return false;
  }

  if (
    process.env.POSTGRES_SSL === 'require'
    || process.env.PGSSLMODE === 'require'
    || process.env.RAILWAY_ENVIRONMENT
  ) {
    return { rejectUnauthorized: false };
  }

  return undefined;
}

function fromProfileRow(row) {
  return row
    ? {
        userId: row.user_id,
        fullName: row.full_name,
        email: row.email,
        hasShippingAddress: row.has_shipping_address,
        shippingAddress: row.shipping_address,
        jeansSize: row.jeans_size,
        shirtSize: row.shirt_size,
        shoeSize: row.shoe_size,
        walletMode: row.wallet_mode,
        treasuryAsset: row.treasury_asset,
        purchaseMode: row.purchase_mode,
        focusItemId: row.focus_item_id,
        visibility: row.visibility,
        shareSlug: row.share_slug,
        shareToken: row.share_token,
        notificationPreferences: parseJson(row.notification_preferences_json, {}),
        createdAt: row.created_at,
        updatedAt: row.updated_at,
      }
    : null;
}

function fromWalletContextRow(row) {
  return row
    ? {
        userId: row.user_id,
        walletProvider: row.wallet_provider || row.wallet_mode || null,
        walletId: row.wallet_id || row.ows_wallet_id || null,
        apiCredentialId: row.api_credential_id || row.agent_api_key_id || null,
        owsWalletId: row.ows_wallet_id,
        agentApiKeyId: row.agent_api_key_id,
        walletName: row.wallet_name,
        walletSecret: row.wallet_secret,
        walletSecretKind: row.wallet_secret_kind,
        fundingAddress: row.funding_address,
        chainId: row.chain_id,
        treasuryAsset: row.treasury_asset,
        lastKnownBalance: toNumber(row.last_known_balance),
        availableBalance: toNumber(row.available_balance),
        lastSyncedAt: row.last_synced_at,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
      }
    : null;
}

function fromWishlistItemRow(row) {
  return {
    id: row.id,
    userId: row.user_id,
    sourceType: row.source_type,
    sourceUrl: row.source_url,
    sourceAssetUrl: row.source_asset_url,
    merchant: row.merchant,
    normalizedTitle: row.normalized_title,
    currentPrice: row.current_price === null ? null : toNumber(row.current_price),
    targetPrice: row.target_price === null ? null : toNumber(row.target_price),
    imageUrl: row.image_url,
    currency: row.currency,
    productType: row.product_type,
    confidenceScore: toNumber(row.confidence_score),
    desiredVariant: parseJson(row.desired_variant_json, {}),
    selectedVariant: parseJson(row.selected_variant_json, {}),
    fundedAmount: toNumber(row.funded_amount),
    reservedAmount: toNumber(row.reserved_amount),
    fundingGoal: toNumber(row.funding_goal),
    maxPrice: toNumber(row.max_price),
    priority: toNumber(row.priority),
    autoBuyEnabled: row.auto_buy_enabled,
    paymentRail: row.payment_rail,
    paymentTargetUrl: row.payment_target_url,
    executionMode: row.execution_mode,
    walletProvider: row.wallet_provider || row.wallet_mode || null,
    walletId: row.wallet_id || row.ows_wallet_id || null,
    apiCredentialId: row.api_credential_id || row.agent_api_key_id || null,
    agentApiKeyId: row.agent_api_key_id || row.api_credential_id || null,
    fallbackProvider: row.fallback_provider,
    fallbackProductType: row.fallback_product_type,
    fallbackProductId: row.fallback_product_id,
    fallbackSearchQuery: row.fallback_search_query,
    fallbackCountry: row.fallback_country,
    x402Required: row.x402_required,
    mppRequired: row.mpp_required,
    owsWalletId: row.ows_wallet_id || row.wallet_id || null,
    treasuryAsset: row.treasury_asset,
    monitoringEnabled: row.monitoring_enabled,
    availabilityStatus: row.availability_status,
    lastCheckedPrice: row.last_checked_price === null ? null : toNumber(row.last_checked_price),
    lastCheckedAt: row.last_checked_at,
    lastCheckedAvailability: row.last_checked_availability,
    status: row.status,
    finalApprovalRequired: row.final_approval_required,
    finalApprovalStatus: row.final_approval_status,
    clarificationStatus: row.clarification_status,
    approvalStatus: row.approval_status,
    approvedAt: row.approved_at,
    missingFields: parseJson(row.missing_fields_json, []),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function fromFundingEventRow(row) {
  return {
    id: row.id,
    userId: row.user_id,
    itemId: row.item_id,
    type: row.type,
    amount: toNumber(row.amount),
    asset: row.asset,
    txHash: row.tx_hash,
    provider: row.provider,
    externalRef: row.external_ref,
    metadata: parseJson(row.metadata_json, {}),
    createdAt: row.created_at,
  };
}

function fromAuditLogRow(row) {
  return {
    id: row.id,
    userId: row.user_id,
    itemId: row.item_id,
    jobId: row.job_id,
    purchaseAttemptId: row.purchase_attempt_id,
    eventType: row.event_type,
    detail: row.detail,
    metadata: parseJson(row.metadata_json, {}),
    createdAt: row.created_at,
  };
}

function fromPurchaseAttemptRow(row) {
  return {
    id: row.id,
    userId: row.user_id,
    itemId: row.item_id,
    jobId: row.job_id,
    attemptNumber: toNumber(row.attempt_number, 1),
    state: row.state,
    quotedPrice: row.quoted_price === null ? null : toNumber(row.quoted_price),
    finalPrice: row.final_price === null ? null : toNumber(row.final_price),
    paymentRail: row.payment_rail,
    merchant: row.merchant,
    policyResult: parseJson(row.policy_result_json, {}),
    errorCode: row.error_code,
    errorDetail: row.error_detail,
    createdAt: row.created_at,
    completedAt: row.completed_at,
  };
}

function fromJobRow(row) {
  return {
    id: row.id,
    userId: row.user_id,
    itemId: row.item_id,
    jobType: row.job_type,
    state: row.state,
    runAt: row.run_at,
    attempts: toNumber(row.attempts),
    lockedBy: row.locked_by,
    lockedAt: row.locked_at,
    payload: parseJson(row.payload_json, {}),
    result: parseJson(row.result_json, {}),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

async function withClient(pool, clientOrPool, work) {
  if (pool?.connect) {
    const client = await pool.connect();
    try {
      await client.query('begin');
      const result = await work(client);
      await client.query('commit');
      return result;
    } catch (error) {
      await client.query('rollback').catch(() => {});
      throw error;
    } finally {
      client.release();
    }
  }

  await clientOrPool.query('begin');
  try {
    const result = await work(clientOrPool);
    await clientOrPool.query('commit');
    return result;
  } catch (error) {
    await clientOrPool.query('rollback').catch(() => {});
    throw error;
  }
}

export class PostgresWorkerRepository {
  constructor({ connectionString, client, defaultUserId = 'demo-user', poolConfig = {} } = {}) {
    if (!client && !connectionString) {
      throw new Error('PostgresWorkerRepository requires a connectionString or client');
    }

    this.pool = client ? null : new Pool({
      connectionString,
      allowExitOnIdle: true,
      ssl: sslConfigFromEnv(),
      ...poolConfig,
    });
    this.client = client ?? this.pool;
    this.defaultUserId = defaultUserId;
    this.backend = 'postgres';
    this.walletContextColumnSupport = null;
    this.wishlistItemColumnSupport = null;
  }

  async initialize() {
    return this;
  }

  async close() {
    if (this.pool) {
      await this.pool.end();
    }
  }

  async query(text, params = []) {
    return this.client.query(text, params);
  }

  async getWalletContextColumnSupport() {
    if (this.walletContextColumnSupport) {
      return this.walletContextColumnSupport;
    }

    try {
      const { rows } = await this.query(
        `select column_name
         from information_schema.columns
         where table_schema = current_schema()
           and table_name = 'wallet_contexts'`,
      );
      const columns = new Set(rows.map((row) => String(row.column_name || '').toLowerCase()));
      this.walletContextColumnSupport = {
        walletProvider: columns.has('wallet_provider'),
        walletId: columns.has('wallet_id'),
        apiCredentialId: columns.has('api_credential_id'),
      };
    } catch {
      this.walletContextColumnSupport = {
        walletProvider: false,
        walletId: false,
        apiCredentialId: false,
      };
    }

    return this.walletContextColumnSupport;
  }

  async getWishlistItemColumnSupport() {
    if (this.wishlistItemColumnSupport) {
      return this.wishlistItemColumnSupport;
    }

    try {
      const { rows } = await this.query(
        `select column_name
         from information_schema.columns
         where table_schema = current_schema()
           and table_name = 'wishlist_items'`,
      );
      const columns = new Set(rows.map((row) => String(row.column_name || '').toLowerCase()));
      this.wishlistItemColumnSupport = {
        walletProvider: columns.has('wallet_provider'),
        walletId: columns.has('wallet_id'),
        apiCredentialId: columns.has('api_credential_id'),
      };
    } catch {
      this.wishlistItemColumnSupport = {
        walletProvider: false,
        walletId: false,
        apiCredentialId: false,
      };
    }

    return this.wishlistItemColumnSupport;
  }

  async claimDueJobs({ workerId, now, limit }) {
    return withClient(this.pool, this.client, async (client) => {
      const { rows } = await client.query(
        `with candidate_jobs as (
           select id
           from agent_jobs
           where state in ('pending', 'retry_scheduled')
             and run_at <= $2
           order by run_at asc, created_at asc
           limit $3
           for update skip locked
         ),
         claimed as (
           update agent_jobs aj
           set state = 'claimed',
               locked_by = $1,
               locked_at = $2,
               updated_at = $2
           from candidate_jobs
           where aj.id = candidate_jobs.id
           returning aj.*
         )
         select * from claimed
         order by run_at asc, created_at asc`,
        [workerId, now.toISOString(), limit],
      );

      return rows.map(fromJobRow);
    });
  }

  async hasOpenJob({ userId, jobType, itemId = null }) {
    const params = [userId, jobType];
    let sql = `select 1 from agent_jobs where user_id = $1 and job_type = $2 and state in ('pending', 'claimed', 'retry_scheduled')`;

    if (itemId !== null && itemId !== undefined) {
      params.push(itemId);
      sql += ` and item_id = $3`;
    }

    sql += ` limit 1`;

    const { rows } = await this.query(sql, params);
    return rows.length > 0;
  }

  async loadUserRuntime(userId = this.defaultUserId) {
    const [
      profileResult,
      walletResult,
      itemsResult,
      fundingEventsResult,
      auditLogsResult,
      purchaseAttemptsResult,
    ] = await Promise.all([
      this.query(`select * from profiles where user_id = $1 limit 1`, [userId]),
      this.query(`select * from wallet_contexts where user_id = $1 limit 1`, [userId]),
      this.query(`select * from wishlist_items where user_id = $1 order by priority asc, created_at asc`, [userId]),
      this.query(`select * from funding_events where user_id = $1 order by created_at desc`, [userId]),
      this.query(`select * from audit_logs where user_id = $1 order by created_at desc`, [userId]),
      this.query(`select * from purchase_attempts where user_id = $1 order by created_at desc`, [userId]),
    ]);

    return {
      profile: fromProfileRow(profileResult.rows[0]),
      walletContext: fromWalletContextRow(walletResult.rows[0]),
      items: itemsResult.rows.map(fromWishlistItemRow),
      fundingEvents: fundingEventsResult.rows.map(fromFundingEventRow),
      auditLogs: auditLogsResult.rows.map(fromAuditLogRow),
      purchaseAttempts: purchaseAttemptsResult.rows.map(fromPurchaseAttemptRow),
    };
  }

  async getWalletContext(userId = this.defaultUserId) {
    const { rows } = await this.query(
      `select * from wallet_contexts where user_id = $1 limit 1`,
      [userId],
    );
    return rows[0] ? fromWalletContextRow(rows[0]) : null;
  }

  async listWalletContexts() {
    const { rows } = await this.query(
      `select * from wallet_contexts
       where funding_address is not null
       order by updated_at desc nulls last, created_at desc nulls last`,
    );
    return rows.map(fromWalletContextRow);
  }

  async updateWalletContext(userId, patch = {}) {
    const current = await this.getWalletContext(userId);
    if (!current) return null;

    const normalizedPatch = normalizeWalletContextPatch(patch);
    const next = {
      ...current,
      ...normalizedPatch,
      userId,
      updatedAt: new Date().toISOString(),
    };
    const columnSupport = await this.getWalletContextColumnSupport();
    const assignments = [];
    const params = [userId];
    let parameterIndex = 2;

    if (columnSupport.walletProvider) {
      assignments.push(`wallet_provider = $${parameterIndex}`);
      params.push(next.walletProvider);
      parameterIndex += 1;
    }

    if (columnSupport.walletId) {
      assignments.push(`wallet_id = $${parameterIndex}`);
      params.push(next.walletId);
      parameterIndex += 1;
    }

    if (columnSupport.apiCredentialId) {
      assignments.push(`api_credential_id = $${parameterIndex}`);
      params.push(next.apiCredentialId);
      parameterIndex += 1;
    }

    assignments.push(`ows_wallet_id = $${parameterIndex}`);
    params.push(next.owsWalletId);
    parameterIndex += 1;
    assignments.push(`agent_api_key_id = $${parameterIndex}`);
    params.push(next.agentApiKeyId);
    parameterIndex += 1;
    assignments.push(`wallet_name = $${parameterIndex}`);
    params.push(next.walletName);
    parameterIndex += 1;
    assignments.push(`wallet_secret = $${parameterIndex}`);
    params.push(next.walletSecret);
    parameterIndex += 1;
    assignments.push(`wallet_secret_kind = $${parameterIndex}`);
    params.push(next.walletSecretKind);
    parameterIndex += 1;
    assignments.push(`funding_address = $${parameterIndex}`);
    params.push(next.fundingAddress);
    parameterIndex += 1;
    assignments.push(`chain_id = $${parameterIndex}`);
    params.push(next.chainId);
    parameterIndex += 1;
    assignments.push(`treasury_asset = $${parameterIndex}`);
    params.push(next.treasuryAsset);
    parameterIndex += 1;
    assignments.push(`last_known_balance = $${parameterIndex}`);
    params.push(next.lastKnownBalance);
    parameterIndex += 1;
    assignments.push(`available_balance = $${parameterIndex}`);
    params.push(next.availableBalance);
    parameterIndex += 1;
    assignments.push(`last_synced_at = $${parameterIndex}`);
    params.push(next.lastSyncedAt);
    parameterIndex += 1;
    assignments.push(`updated_at = $${parameterIndex}`);
    params.push(next.updatedAt);

    const { rows } = await this.query(
      `update wallet_contexts set
         ${assignments.join(',\n         ')}
       where user_id = $1
       returning *`,
      params,
    );

    return rows[0] ? fromWalletContextRow(rows[0]) : null;
  }

  async getWishlistItem({ userId, itemId }) {
    const { rows } = await this.query(
      `select * from wishlist_items where user_id = $1 and id = $2 limit 1`,
      [userId, itemId],
    );
    return rows[0] ? fromWishlistItemRow(rows[0]) : null;
  }

  async updateWishlistItem({ userId, itemId, patch }) {
    const current = await this.getWishlistItem({ userId, itemId });
    if (!current) return null;

    const normalizedPatch = normalizeWishlistItemPatch(patch);
    const next = {
      ...current,
      ...normalizedPatch,
      userId,
      updatedAt: new Date().toISOString(),
    };
    const columnSupport = await this.getWishlistItemColumnSupport();
    const assignments = [];
    const params = [userId, itemId];
    let parameterIndex = 3;

    const pushAssignment = (column, value) => {
      assignments.push(`${column} = $${parameterIndex}`);
      params.push(value);
      parameterIndex += 1;
    };

    pushAssignment('source_type', next.sourceType);
    pushAssignment('source_url', next.sourceUrl);
    pushAssignment('source_asset_url', next.sourceAssetUrl);
    pushAssignment('merchant', next.merchant);
    pushAssignment('normalized_title', next.normalizedTitle);
    pushAssignment('current_price', next.currentPrice);
    pushAssignment('target_price', next.targetPrice);
    pushAssignment('image_url', next.imageUrl);
    pushAssignment('currency', next.currency);
    pushAssignment('product_type', next.productType);
    pushAssignment('confidence_score', next.confidenceScore);
    pushAssignment('desired_variant_json', JSON.stringify(next.desiredVariant ?? {}));
    pushAssignment('selected_variant_json', JSON.stringify(next.selectedVariant ?? {}));
    pushAssignment('funded_amount', next.fundedAmount);
    pushAssignment('reserved_amount', next.reservedAmount);
    pushAssignment('funding_goal', next.fundingGoal);
    pushAssignment('max_price', next.maxPrice);
    pushAssignment('priority', next.priority);
    pushAssignment('auto_buy_enabled', next.autoBuyEnabled);
    pushAssignment('payment_rail', next.paymentRail);
    pushAssignment('payment_target_url', next.paymentTargetUrl);
    pushAssignment('execution_mode', next.executionMode);
    pushAssignment('fallback_provider', next.fallbackProvider);
    pushAssignment('fallback_product_type', next.fallbackProductType);
    pushAssignment('fallback_product_id', next.fallbackProductId);
    pushAssignment('fallback_search_query', next.fallbackSearchQuery);
    pushAssignment('fallback_country', next.fallbackCountry);
    pushAssignment('x402_required', next.x402Required);
    pushAssignment('mpp_required', next.mppRequired);

    if (columnSupport.walletProvider) {
      pushAssignment('wallet_provider', next.walletProvider);
    }

    if (columnSupport.walletId) {
      pushAssignment('wallet_id', next.walletId);
    }

    if (columnSupport.apiCredentialId) {
      pushAssignment('api_credential_id', next.apiCredentialId);
    }

    pushAssignment('ows_wallet_id', next.owsWalletId);
    pushAssignment('treasury_asset', next.treasuryAsset);
    pushAssignment('monitoring_enabled', next.monitoringEnabled);
    pushAssignment('availability_status', next.availabilityStatus);
    pushAssignment('last_checked_price', next.lastCheckedPrice);
    pushAssignment('last_checked_at', next.lastCheckedAt);
    pushAssignment('last_checked_availability', next.lastCheckedAvailability);
    pushAssignment('status', next.status);
    pushAssignment('final_approval_required', next.finalApprovalRequired);
    pushAssignment('final_approval_status', next.finalApprovalStatus);
    pushAssignment('clarification_status', next.clarificationStatus);
    pushAssignment('missing_fields_json', JSON.stringify(next.missingFields ?? []));
    pushAssignment('updated_at', next.updatedAt);

    const { rows } = await this.query(
      `update wishlist_items set
        ${assignments.join(',\n        ')}
       where user_id = $1 and id = $2
       returning *`,
      params,
    );

    return rows[0] ? fromWishlistItemRow(rows[0]) : null;
  }

  async createPurchaseAttempt(payload) {
    const record = {
      id: payload.id ?? randomUUID(),
      userId: payload.userId,
      itemId: payload.itemId,
      jobId: payload.jobId ?? null,
      attemptNumber: payload.attemptNumber ?? 1,
      state: payload.state ?? 'queued',
      quotedPrice: payload.quotedPrice ?? null,
      finalPrice: payload.finalPrice ?? null,
      paymentRail: payload.paymentRail,
      merchant: payload.merchant ?? null,
      policyResult: parseJson(payload.policyResult, payload.policyResult ?? {}),
      errorCode: payload.errorCode ?? null,
      errorDetail: payload.errorDetail ?? null,
      createdAt: payload.createdAt ?? new Date().toISOString(),
      completedAt: payload.completedAt ?? null,
    };

    await this.query(
      `insert into purchase_attempts (
        id, user_id, item_id, job_id, attempt_number, state, quoted_price, final_price,
        payment_rail, merchant, policy_result_json, error_code, error_detail, created_at, completed_at
      ) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb,$12,$13,$14,$15)`,
      [
        record.id,
        record.userId,
        record.itemId,
        record.jobId,
        record.attemptNumber,
        record.state,
        record.quotedPrice,
        record.finalPrice,
        record.paymentRail,
        record.merchant,
        JSON.stringify(record.policyResult),
        record.errorCode,
        record.errorDetail,
        record.createdAt,
        record.completedAt,
      ],
    );

    return record;
  }

  async getPurchaseAttempt(attemptId) {
    const { rows } = await this.query(`select * from purchase_attempts where id = $1 limit 1`, [attemptId]);
    return rows[0] ? fromPurchaseAttemptRow(rows[0]) : null;
  }

  async updatePurchaseAttempt(attemptId, patch) {
    const current = await this.getPurchaseAttempt(attemptId);
    if (!current) return null;

    const next = {
      ...current,
      ...patch,
      policyResult: patch.policyResult ?? current.policyResult,
      completedAt: patch.completedAt ?? current.completedAt,
    };

    const { rows } = await this.query(
      `update purchase_attempts set
        attempt_number = $2,
        state = $3,
        quoted_price = $4,
        final_price = $5,
        payment_rail = $6,
        merchant = $7,
        policy_result_json = $8::jsonb,
        error_code = $9,
        error_detail = $10,
        completed_at = $11
       where id = $1
       returning *`,
      [
        attemptId,
        next.attemptNumber,
        next.state,
        next.quotedPrice,
        next.finalPrice,
        next.paymentRail,
        next.merchant,
        JSON.stringify(next.policyResult ?? {}),
        next.errorCode ?? null,
        next.errorDetail ?? null,
        next.completedAt ?? null,
      ],
    );

    return rows[0] ? fromPurchaseAttemptRow(rows[0]) : null;
  }

  async appendAuditLog(payload) {
    const record = {
      id: payload.id ?? randomUUID(),
      userId: payload.userId,
      itemId: payload.itemId ?? null,
      jobId: payload.jobId ?? null,
      purchaseAttemptId: payload.purchaseAttemptId ?? null,
      eventType: payload.eventType,
      detail: payload.detail,
      metadata: parseJson(payload.metadata, payload.metadata ?? {}),
      createdAt: payload.createdAt ?? new Date().toISOString(),
    };

    await this.query(
      `insert into audit_logs (
        id, user_id, item_id, job_id, purchase_attempt_id, event_type, detail, metadata_json, created_at
      ) values ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9)`,
      [
        record.id,
        record.userId,
        record.itemId,
        record.jobId,
        record.purchaseAttemptId,
        record.eventType,
        record.detail,
        JSON.stringify(record.metadata),
        record.createdAt,
      ],
    );

    return record;
  }

  async createFundingEvent(payload) {
    const record = {
      id: payload.id ?? randomUUID(),
      userId: payload.userId,
      itemId: payload.itemId ?? null,
      type: payload.type,
      amount: payload.amount,
      asset: payload.asset,
      txHash: payload.txHash ?? null,
      provider: payload.provider ?? null,
      externalRef: payload.externalRef ?? null,
      metadata: parseJson(payload.metadata, payload.metadata ?? {}),
      createdAt: payload.createdAt ?? new Date().toISOString(),
    };

    await this.query(
      `insert into funding_events (
        id, user_id, item_id, type, amount, asset, tx_hash, provider, external_ref, metadata_json, created_at
      ) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,$11)`,
      [
        record.id,
        record.userId,
        record.itemId,
        record.type,
        record.amount,
        record.asset,
        record.txHash,
        record.provider,
        record.externalRef,
        JSON.stringify(record.metadata),
        record.createdAt,
      ],
    );

    return record;
  }

  async enqueueJob(payload) {
    const record = {
      id: payload.id ?? randomUUID(),
      userId: payload.userId,
      itemId: payload.itemId ?? null,
      jobType: payload.jobType,
      state: payload.state ?? 'pending',
      runAt: payload.runAt ?? new Date().toISOString(),
      attempts: payload.attempts ?? 0,
      lockedBy: payload.lockedBy ?? null,
      lockedAt: payload.lockedAt ?? null,
      payload: parseJson(payload.payload, payload.payload ?? {}),
      result: parseJson(payload.result, payload.result ?? {}),
      createdAt: payload.createdAt ?? new Date().toISOString(),
      updatedAt: payload.updatedAt ?? new Date().toISOString(),
    };

    await this.query(
      `insert into agent_jobs (
        id, user_id, item_id, job_type, state, run_at, attempts, locked_by, locked_at,
        payload_json, result_json, created_at, updated_at
      ) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,$11::jsonb,$12,$13)`,
      [
        record.id,
        record.userId,
        record.itemId,
        record.jobType,
        record.state,
        record.runAt,
        record.attempts,
        record.lockedBy,
        record.lockedAt,
        JSON.stringify(record.payload),
        JSON.stringify(record.result),
        record.createdAt,
        record.updatedAt,
      ],
    );

    return record;
  }

  async completeJob(jobId, result = {}) {
    const updatedAt = new Date().toISOString();
    const { rows } = await this.query(
      `update agent_jobs
       set state = 'completed',
           result_json = $2::jsonb,
           locked_by = null,
           locked_at = null,
           updated_at = $3
       where id = $1
       returning *`,
      [jobId, JSON.stringify(result), updatedAt],
    );

    return rows[0] ? fromJobRow(rows[0]) : null;
  }

  async failJob(jobId, result = {}, nextRunAt = null) {
    const updatedAt = new Date().toISOString();
    const { rows } = await this.query(
      `update agent_jobs
       set state = $2,
           result_json = $3::jsonb,
           attempts = coalesce(attempts, 0) + 1,
           run_at = coalesce($4::timestamptz, run_at),
           locked_by = null,
           locked_at = null,
           updated_at = $5
       where id = $1
       returning *`,
      [jobId, nextRunAt ? 'retry_scheduled' : 'failed', JSON.stringify(result), nextRunAt, updatedAt],
    );

    return rows[0] ? fromJobRow(rows[0]) : null;
  }

  async markItemStatus(itemId, status, patch = {}) {
    const updatedAt = new Date().toISOString();
    const { rows } = await this.query(
      `update wishlist_items
       set status = $2,
           updated_at = $3
       where id = $1
       returning *`,
      [itemId, status, updatedAt],
    );

    return rows[0] ? fromWishlistItemRow(rows[0]) : null;
  }
}
