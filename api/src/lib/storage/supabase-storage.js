import { createClient } from '@supabase/supabase-js';

import {
  DEMO_USER_ID,
  createDefaultProfile,
  createDefaultUser,
  createDefaultWalletContext,
} from './defaults.js';

function toProfileRow(profile) {
  return {
    user_id: profile.userId,
    auth_wallet_address: profile.authWalletAddress,
    full_name: profile.fullName,
    email: profile.email,
    has_shipping_address: profile.hasShippingAddress,
    shipping_address: profile.shippingAddress,
    jeans_size: profile.jeansSize,
    shirt_size: profile.shirtSize,
    shoe_size: profile.shoeSize,
    wallet_mode: profile.walletMode,
    treasury_asset: profile.treasuryAsset,
    purchase_mode: profile.purchaseMode,
    focus_item_id: profile.focusItemId,
    visibility: profile.visibility,
    share_slug: profile.shareSlug,
    share_token: profile.shareToken,
    notification_preferences_json: profile.notificationPreferences || {},
    created_at: profile.createdAt,
    updated_at: profile.updatedAt,
  };
}

function fromProfileRow(row) {
  return {
    userId: row.user_id,
    authWalletAddress: row.auth_wallet_address,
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
    notificationPreferences: row.notification_preferences_json || {},
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function toWalletContextRow(walletContext) {
  const walletId = walletContext.walletId || walletContext.owsWalletId;
  const apiCredentialId = walletContext.apiCredentialId || walletContext.agentApiKeyId;
  return {
    user_id: walletContext.userId,
    wallet_provider: walletContext.walletProvider || null,
    wallet_id: walletId,
    api_credential_id: apiCredentialId,
    ows_wallet_id: walletId,
    ows_policy_id: walletContext.owsPolicyId,
    agent_api_key_id: apiCredentialId,
    wallet_name: walletContext.walletName,
    agent_key_name: walletContext.agentKeyName,
    agent_token_path: walletContext.agentTokenPath,
    wallet_secret: walletContext.walletSecret,
    wallet_secret_kind: walletContext.walletSecretKind,
    funding_address: walletContext.fundingAddress,
    chain_id: walletContext.chainId,
    treasury_asset: walletContext.treasuryAsset,
    last_known_balance: walletContext.lastKnownBalance,
    available_balance: walletContext.availableBalance,
    last_synced_at: walletContext.lastSyncedAt,
    provisioned_at: walletContext.provisionedAt,
    created_at: walletContext.createdAt,
    updated_at: walletContext.updatedAt,
  };
}

function fromWalletContextRow(row) {
  return {
    userId: row.user_id,
    walletProvider: row.wallet_provider || null,
    walletId: row.wallet_id || row.ows_wallet_id,
    apiCredentialId: row.api_credential_id || row.agent_api_key_id,
    owsWalletId: row.ows_wallet_id,
    owsPolicyId: row.ows_policy_id,
    agentApiKeyId: row.agent_api_key_id,
    walletName: row.wallet_name,
    agentKeyName: row.agent_key_name,
    agentTokenPath: row.agent_token_path,
    walletSecret: row.wallet_secret,
    walletSecretKind: row.wallet_secret_kind,
    fundingAddress: row.funding_address,
    chainId: row.chain_id,
    treasuryAsset: row.treasury_asset,
    lastKnownBalance: Number(row.last_known_balance ?? 0),
    availableBalance: Number(row.available_balance ?? 0),
    lastSyncedAt: row.last_synced_at,
    provisionedAt: row.provisioned_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function toWishlistItemRow(item) {
  const walletId = item.walletId || item.owsWalletId || null;
  const apiCredentialId = item.apiCredentialId || item.agentApiKeyId || null;
  return {
    id: item.id,
    user_id: item.userId,
    source_type: item.sourceType,
    source_url: item.sourceUrl,
    source_asset_url: item.sourceAssetUrl,
    merchant: item.merchant,
    normalized_title: item.normalizedTitle,
    current_price: item.currentPrice,
    target_price: item.targetPrice,
    image_url: item.imageUrl,
    currency: item.currency,
    product_type: item.productType,
    confidence_score: item.confidenceScore,
    desired_variant_json: item.desiredVariant,
    selected_variant_json: item.selectedVariant,
    funded_amount: item.fundedAmount,
    reserved_amount: item.reservedAmount,
    funding_goal: item.fundingGoal,
    max_price: item.maxPrice,
    priority: item.priority,
    auto_buy_enabled: item.autoBuyEnabled,
    payment_rail: item.paymentRail,
    payment_target_url: item.paymentTargetUrl,
    execution_mode: item.executionMode,
    fallback_provider: item.fallbackProvider,
    fallback_product_type: item.fallbackProductType,
    fallback_product_id: item.fallbackProductId,
    fallback_search_query: item.fallbackSearchQuery,
    fallback_country: item.fallbackCountry,
    x402_required: item.x402Required,
    mpp_required: item.mppRequired,
    wallet_provider: item.walletProvider || null,
    wallet_id: walletId,
    api_credential_id: apiCredentialId,
    ows_wallet_id: walletId,
    treasury_asset: item.treasuryAsset,
    monitoring_enabled: item.monitoringEnabled,
    availability_status: item.availabilityStatus,
    last_checked_price: item.lastCheckedPrice,
    last_checked_at: item.lastCheckedAt,
    last_checked_availability: item.lastCheckedAvailability,
    status: item.status,
    final_approval_required: item.finalApprovalRequired,
    final_approval_status: item.finalApprovalStatus,
    clarification_status: item.clarificationStatus,
    missing_fields_json: item.missingFields || [],
    created_at: item.createdAt,
    updated_at: item.updatedAt,
  };
}

export function fromWishlistItemRow(row) {
  return {
    id: row.id,
    userId: row.user_id,
    sourceType: row.source_type,
    sourceUrl: row.source_url,
    sourceAssetUrl: row.source_asset_url,
    merchant: row.merchant,
    normalizedTitle: row.normalized_title,
    currentPrice: Number(row.current_price ?? 0),
    targetPrice: Number(row.target_price ?? 0),
    imageUrl: row.image_url,
    currency: row.currency,
    productType: row.product_type,
    confidenceScore: Number(row.confidence_score ?? 0),
    desiredVariant: row.desired_variant_json || {},
    selectedVariant: row.selected_variant_json || {},
    fundedAmount: Number(row.funded_amount ?? 0),
    reservedAmount: Number(row.reserved_amount ?? 0),
    fundingGoal: Number(row.funding_goal ?? 0),
    maxPrice: Number(row.max_price ?? 0),
    priority: Number(row.priority ?? 0),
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
    walletProvider: row.wallet_provider || null,
    walletId: row.wallet_id || row.ows_wallet_id || null,
    apiCredentialId: row.api_credential_id || row.agent_api_key_id || null,
    owsWalletId: row.ows_wallet_id || row.wallet_id || null,
    agentApiKeyId: row.agent_api_key_id || row.api_credential_id || null,
    treasuryAsset: row.treasury_asset,
    monitoringEnabled: row.monitoring_enabled,
    availabilityStatus: row.availability_status,
    lastCheckedPrice: row.last_checked_price === null ? null : Number(row.last_checked_price),
    lastCheckedAt: row.last_checked_at,
    lastCheckedAvailability: row.last_checked_availability,
    status: row.status,
    finalApprovalRequired: row.final_approval_required,
    finalApprovalStatus: row.final_approval_status,
    clarificationStatus: row.clarification_status,
    missingFields: row.missing_fields_json || [],
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function fromGenericRow(row) {
  return Object.fromEntries(
    Object.entries(row).map(([key, value]) => [
      key.replace(/_([a-z])/g, (_, char) => char.toUpperCase()),
      value,
    ]),
  );
}

async function throwOnError(builderPromise) {
  const { data, error } = await builderPromise;
  if (error) throw error;
  return data;
}

export class SupabaseStorage {
  constructor({ url, serviceRoleKey, defaultUserId = DEMO_USER_ID }) {
    this.supabase = createClient(url, serviceRoleKey, {
      auth: {
        persistSession: false,
      },
    });
    this.defaultUserId = defaultUserId;
    this.backend = 'supabase';
  }

  async initialize() {
    await this.ensureUser(this.defaultUserId);
    return this;
  }

  async ensureUser(userId = this.defaultUserId) {
    const defaultUser = createDefaultUser(userId);
    const defaultProfile = createDefaultProfile(userId);
    const defaultWalletContext = createDefaultWalletContext(userId, defaultProfile.treasuryAsset);

    await throwOnError(
      this.supabase.from('users').upsert({
        id: defaultUser.id,
        email: defaultUser.email,
        created_at: defaultUser.createdAt,
      }),
    );

    await throwOnError(this.supabase.from('profiles').upsert(toProfileRow(defaultProfile)));
    await throwOnError(this.supabase.from('wallet_contexts').upsert(toWalletContextRow(defaultWalletContext)));
    return userId;
  }

  async getProfile(userId = this.defaultUserId) {
    await this.ensureUser(userId);
    const data = await throwOnError(
      this.supabase.from('profiles').select('*').eq('user_id', userId).single(),
    );
    return fromProfileRow(data);
  }

  async getProfileByWalletAddress(walletAddress) {
    if (!walletAddress) return null;

    const data = await throwOnError(
      this.supabase.from('profiles').select('*').ilike('auth_wallet_address', walletAddress).limit(1).maybeSingle(),
    );

    return data ? fromProfileRow(data) : null;
  }

  async upsertProfile(userId, patch) {
    const current = await this.getProfile(userId);
    const next = {
      ...current,
      ...patch,
      userId,
      updatedAt: new Date().toISOString(),
    };

    await throwOnError(this.supabase.from('profiles').upsert(toProfileRow(next)));
    return next;
  }

  async getWalletContext(userId = this.defaultUserId) {
    await this.ensureUser(userId);
    const data = await throwOnError(
      this.supabase.from('wallet_contexts').select('*').eq('user_id', userId).single(),
    );
    return fromWalletContextRow(data);
  }

  async getWalletContextByFundingAddress(fundingAddress) {
    if (!fundingAddress) return null;

    const data = await throwOnError(
      this.supabase.from('wallet_contexts').select('*').ilike('funding_address', fundingAddress).limit(1).maybeSingle(),
    );

    return data ? fromWalletContextRow(data) : null;
  }

  async upsertWalletContext(userId, patch) {
    const current = await this.getWalletContext(userId);
    const next = {
      ...current,
      ...patch,
      userId,
      updatedAt: new Date().toISOString(),
    };

    await throwOnError(this.supabase.from('wallet_contexts').upsert(toWalletContextRow(next)));
    return next;
  }

  async listWishlistItems(userId = this.defaultUserId) {
    await this.ensureUser(userId);
    const data = await throwOnError(
      this.supabase
        .from('wishlist_items')
        .select('*')
        .eq('user_id', userId)
        .order('created_at', { ascending: false }),
    );
    return data.map(fromWishlistItemRow);
  }

  async getWishlistItem(userId, itemId) {
    const data = await throwOnError(
      this.supabase
        .from('wishlist_items')
        .select('*')
        .eq('user_id', userId)
        .eq('id', itemId)
        .maybeSingle(),
    );

    return data ? fromWishlistItemRow(data) : null;
  }

  async createWishlistItem(userId, item) {
    const next = { ...item, userId };
    await throwOnError(this.supabase.from('wishlist_items').insert(toWishlistItemRow(next)));
    return next;
  }

  async updateWishlistItem(userId, itemId, patch) {
    const current = await this.getWishlistItem(userId, itemId);
    if (!current) return null;

    const next = {
      ...current,
      ...patch,
      id: itemId,
      userId,
      updatedAt: new Date().toISOString(),
    };

    await throwOnError(this.supabase.from('wishlist_items').upsert(toWishlistItemRow(next)));
    return next;
  }

  async listAuditLogs(userId = this.defaultUserId) {
    const data = await throwOnError(
      this.supabase.from('audit_logs').select('*').eq('user_id', userId).order('created_at', { ascending: false }),
    );
    return data.map(fromGenericRow);
  }

  async createAuditLog(entry) {
    await throwOnError(
      this.supabase.from('audit_logs').insert({
        id: entry.id,
        user_id: entry.userId,
        item_id: entry.itemId,
        job_id: entry.jobId,
        purchase_attempt_id: entry.purchaseAttemptId,
        event_type: entry.eventType,
        detail: entry.detail,
        metadata_json: entry.metadataJson || {},
        created_at: entry.createdAt,
      }),
    );
    return entry;
  }

  async listFundingEvents(userId = this.defaultUserId) {
    const data = await throwOnError(
      this.supabase.from('funding_events').select('*').eq('user_id', userId).order('created_at', { ascending: false }),
    );
    return data.map(fromGenericRow);
  }

  async createFundingEvent(entry) {
    await throwOnError(
      this.supabase.from('funding_events').insert({
        id: entry.id,
        user_id: entry.userId,
        item_id: entry.itemId,
        type: entry.type,
        amount: entry.amount,
        asset: entry.asset,
        tx_hash: entry.txHash,
        provider: entry.provider,
        external_ref: entry.externalRef,
        metadata_json: entry.metadataJson || {},
        created_at: entry.createdAt,
      }),
    );
    return entry;
  }

  async listFundingIntents(userId = this.defaultUserId) {
    const data = await throwOnError(
      this.supabase.from('funding_intents').select('*').eq('user_id', userId).order('created_at', { ascending: false }),
    );
    return data.map(fromGenericRow);
  }

  async getFundingIntentById(intentId) {
    const data = await throwOnError(
      this.supabase.from('funding_intents').select('*').eq('id', intentId).maybeSingle(),
    );
    return data ? fromGenericRow(data) : null;
  }

  async getFundingIntentByExternalRef(externalRef) {
    const data = await throwOnError(
      this.supabase.from('funding_intents').select('*').eq('external_ref', externalRef).maybeSingle(),
    );
    return data ? fromGenericRow(data) : null;
  }

  async createFundingIntent(entry) {
    await throwOnError(
      this.supabase.from('funding_intents').insert({
        id: entry.id,
        user_id: entry.userId,
        item_id: entry.itemId,
        share_slug: entry.shareSlug,
        target_type: entry.targetType,
        amount: entry.amount,
        asset: entry.asset,
        status: entry.status,
        provider: entry.provider,
        external_ref: entry.externalRef,
        giver_name: entry.giverName,
        giver_message: entry.giverMessage,
        anonymous: entry.anonymous,
        surprise_mode: entry.surpriseMode,
        reveal_behavior: entry.revealBehavior,
        metadata_json: entry.metadataJson || {},
        created_at: entry.createdAt,
        updated_at: entry.updatedAt,
      }),
    );
    return entry;
  }

  async updateFundingIntent(userId, intentId, patch) {
    const current = await this.getFundingIntentById(intentId);
    if (!current || current.userId !== userId) return null;

    const next = {
      ...current,
      ...patch,
      id: intentId,
      userId,
      updatedAt: new Date().toISOString(),
    };

    const data = await throwOnError(
      this.supabase
        .from('funding_intents')
        .update({
          item_id: next.itemId,
          share_slug: next.shareSlug,
          target_type: next.targetType,
          amount: next.amount,
          asset: next.asset,
          status: next.status,
          provider: next.provider,
          external_ref: next.externalRef,
          giver_name: next.giverName,
          giver_message: next.giverMessage,
          anonymous: next.anonymous,
          surprise_mode: next.surpriseMode,
          reveal_behavior: next.revealBehavior,
          metadata_json: next.metadataJson || {},
          updated_at: next.updatedAt,
        })
        .eq('user_id', userId)
        .eq('id', intentId)
        .select('*')
        .single(),
    );

    return fromGenericRow(data);
  }

  async createPurchaseAttempt(entry) {
    await throwOnError(
      this.supabase.from('purchase_attempts').insert({
        id: entry.id,
        user_id: entry.userId,
        item_id: entry.itemId,
        job_id: entry.jobId,
        attempt_number: entry.attemptNumber,
        state: entry.state,
        quoted_price: entry.quotedPrice,
        final_price: entry.finalPrice,
        payment_rail: entry.paymentRail,
        merchant: entry.merchant,
        policy_result_json: entry.policyResultJson || {},
        error_code: entry.errorCode,
        error_detail: entry.errorDetail,
        created_at: entry.createdAt,
        completed_at: entry.completedAt,
      }),
    );
    return entry;
  }

  async getLatestPurchaseAttemptByItem(userId, itemId) {
    const { data } = await throwOnError(
      this.supabase
        .from('purchase_attempts')
        .select('*')
        .eq('user_id', userId)
        .eq('item_id', itemId)
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle(),
    );

    return data ? fromGenericRow(data) : null;
  }

  async findOpenAgentJob(userId, { jobType, itemId = null } = {}) {
    let query = this.supabase
      .from('agent_jobs')
      .select('*')
      .eq('user_id', userId)
      .eq('job_type', jobType)
      .in('state', ['pending', 'claimed', 'retry_scheduled'])
      .order('run_at', { ascending: true })
      .order('created_at', { ascending: false })
      .limit(1);

    if (itemId !== null && itemId !== undefined) {
      query = query.eq('item_id', itemId);
    }

    const data = await throwOnError(query.maybeSingle());
    return data ? fromGenericRow(data) : null;
  }

  async createAgentJob(entry) {
    await throwOnError(
      this.supabase.from('agent_jobs').insert({
        id: entry.id,
        user_id: entry.userId,
        item_id: entry.itemId,
        job_type: entry.jobType,
        state: entry.state,
        run_at: entry.runAt,
        attempts: entry.attempts,
        locked_by: entry.lockedBy,
        locked_at: entry.lockedAt,
        payload_json: entry.payloadJson || {},
        result_json: entry.resultJson || {},
        created_at: entry.createdAt,
        updated_at: entry.updatedAt,
      }),
    );
    return entry;
  }

  async getProfileByShareSlug(shareSlug) {
    const data = await throwOnError(
      this.supabase.from('profiles').select('*').eq('share_slug', shareSlug).maybeSingle(),
    );
    return data ? fromProfileRow(data) : null;
  }
}
