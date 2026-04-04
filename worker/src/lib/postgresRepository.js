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
    fallbackProvider: row.fallback_provider,
    fallbackProductType: row.fallback_product_type,
    fallbackProductId: row.fallback_product_id,
    fallbackSearchQuery: row.fallback_search_query,
    fallbackCountry: row.fallback_country,
    x402Required: row.x402_required,
    mppRequired: row.mpp_required,
    owsWalletId: row.ows_wallet_id,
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
    finalApprovalRequired: row.final_approval_required,
    finalApprovalStatus: row.final_approval_status,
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

    const next = {
      ...current,
      ...patch,
      userId,
      updatedAt: new Date().toISOString(),
    };

    const { rows } = await this.query(
      `update wallet_contexts set
         ows_wallet_id = $2,
         agent_api_key_id = $3,
         wallet_name = $4,
         wallet_secret = $5,
         wallet_secret_kind = $6,
         funding_address = $7,
         chain_id = $8,
         treasury_asset = $9,
         last_known_balance = $10,
         available_balance = $11,
         last_synced_at = $12,
         updated_at = $13
       where user_id = $1
       returning *`,
      [
        userId,
        next.owsWalletId,
        next.agentApiKeyId,
        next.walletName,
        next.walletSecret,
        next.walletSecretKind,
        next.fundingAddress,
        next.chainId,
        next.treasuryAsset,
        next.lastKnownBalance,
        next.availableBalance,
        next.lastSyncedAt,
        next.updatedAt,
      ],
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

    const next = {
      ...current,
      ...patch,
      userId,
      updatedAt: new Date().toISOString(),
    };

    const { rows } = await this.query(
      `update wishlist_items set
        source_type = $3,
        source_url = $4,
        source_asset_url = $5,
        merchant = $6,
        normalized_title = $7,
        current_price = $8,
        target_price = $9,
        image_url = $10,
        currency = $11,
        product_type = $12,
        confidence_score = $13,
        desired_variant_json = $14::jsonb,
        selected_variant_json = $15::jsonb,
        funded_amount = $16,
        reserved_amount = $17,
        funding_goal = $18,
        max_price = $19,
        priority = $20,
        auto_buy_enabled = $21,
        payment_rail = $22,
        payment_target_url = $23,
        execution_mode = $24,
        fallback_provider = $25,
        fallback_product_type = $26,
        fallback_product_id = $27,
        fallback_search_query = $28,
        fallback_country = $29,
        x402_required = $30,
        mpp_required = $31,
        ows_wallet_id = $32,
        treasury_asset = $33,
        monitoring_enabled = $34,
        availability_status = $35,
        last_checked_price = $36,
        last_checked_at = $37,
        last_checked_availability = $38,
        status = $39,
        final_approval_required = $40,
        final_approval_status = $41,
        clarification_status = $42,
        missing_fields_json = $43::jsonb,
        updated_at = $44
       where user_id = $1 and id = $2
       returning *`,
      [
        userId,
        itemId,
        next.sourceType,
        next.sourceUrl,
        next.sourceAssetUrl,
        next.merchant,
        next.normalizedTitle,
        next.currentPrice,
        next.targetPrice,
        next.imageUrl,
        next.currency,
        next.productType,
        next.confidenceScore,
        JSON.stringify(next.desiredVariant ?? {}),
        JSON.stringify(next.selectedVariant ?? {}),
        next.fundedAmount,
        next.reservedAmount,
        next.fundingGoal,
        next.maxPrice,
        next.priority,
        next.autoBuyEnabled,
        next.paymentRail,
        next.paymentTargetUrl,
        next.executionMode,
        next.fallbackProvider,
        next.fallbackProductType,
        next.fallbackProductId,
        next.fallbackSearchQuery,
        next.fallbackCountry,
        next.x402Required,
        next.mppRequired,
        next.owsWalletId,
        next.treasuryAsset,
        next.monitoringEnabled,
        next.availabilityStatus,
        next.lastCheckedPrice,
        next.lastCheckedAt,
        next.lastCheckedAvailability,
        next.status,
        next.finalApprovalRequired,
        next.finalApprovalStatus,
        next.clarificationStatus,
        JSON.stringify(next.missingFields ?? []),
        next.updatedAt,
      ],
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
