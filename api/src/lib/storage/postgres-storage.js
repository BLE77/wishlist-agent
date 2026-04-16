import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { Pool } from 'pg';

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
    currentPrice: row.current_price === null ? null : Number(row.current_price),
    targetPrice: row.target_price === null ? null : Number(row.target_price),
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

function sslConfigFromEnv() {
  if (process.env.POSTGRES_SSL === 'disable' || process.env.PGSSLMODE === 'disable') {
    return false;
  }

  if (process.env.POSTGRES_SSL === 'require' || process.env.PGSSLMODE === 'require' || process.env.RAILWAY_ENVIRONMENT) {
    return { rejectUnauthorized: false };
  }

  return undefined;
}

const here = dirname(fileURLToPath(import.meta.url));
const schemaPath = resolve(here, '../../../supabase/schema.sql');

export class PostgresStorage {
  constructor({ connectionString, defaultUserId = DEMO_USER_ID, poolConfig = {} } = {}) {
    this.pool = new Pool({
      connectionString,
      allowExitOnIdle: true,
      ssl: sslConfigFromEnv(),
      ...poolConfig,
    });
    this.defaultUserId = defaultUserId;
    this.backend = 'postgres';
    this.schemaReady = false;
  }

  async initialize() {
    await this.ensureSchema();
    await this.ensureUser(this.defaultUserId);
    return this;
  }

  async query(text, params = []) {
    return this.pool.query(text, params);
  }

  async close() {
    await this.pool.end();
  }

  async ensureSchema() {
    if (this.schemaReady) return;

    const { rows } = await this.query(`select to_regclass('public.users') as users_table`);
    if (!rows[0]?.users_table) {
      const schemaSql = await readFile(schemaPath, 'utf8');
      await this.query(schemaSql);
    }

    await this.query(`
      alter table if exists wallet_contexts
        add column if not exists wallet_provider text
    `);
    await this.query(`
      alter table if exists wallet_contexts
        add column if not exists wallet_id text
    `);
    await this.query(`
      alter table if exists wallet_contexts
        add column if not exists api_credential_id text
    `);
    await this.query(`
      alter table if exists wallet_contexts
        add column if not exists ows_policy_id text
    `);
    await this.query(`
      alter table if exists wallet_contexts
        add column if not exists wallet_name text
    `);
    await this.query(`
      alter table if exists wallet_contexts
        add column if not exists agent_key_name text
    `);
    await this.query(`
      alter table if exists wallet_contexts
        add column if not exists agent_token_path text
    `);
    await this.query(`
      alter table if exists wallet_contexts
        add column if not exists wallet_secret text
    `);
    await this.query(`
      alter table if exists wallet_contexts
        add column if not exists wallet_secret_kind text
    `);
    await this.query(`
      alter table if exists wallet_contexts
        add column if not exists provisioned_at timestamptz
    `);
    await this.query(`
      alter table if exists wallet_contexts
        alter column ows_wallet_id drop not null
    `).catch(() => {});
    await this.query(`
      alter table if exists wallet_contexts
        alter column ows_policy_id drop not null
    `).catch(() => {});
    await this.query(`
      alter table if exists wallet_contexts
        alter column agent_api_key_id drop not null
    `).catch(() => {});
    await this.query(`
      alter table if exists profiles
        add column if not exists auth_wallet_address text
    `);
    await this.query(`
      create unique index if not exists profiles_auth_wallet_address_idx
        on profiles ((lower(auth_wallet_address)))
        where auth_wallet_address is not null
    `);
    await this.query(`
      update wallet_contexts
      set wallet_provider = coalesce(
            wallet_provider,
            case
              when lower(chain_id) in ('eip155:196', 'xlayer:mainnet', 'xlayer:196', 'okb:196')
                then 'okx'
              else null
            end
          ),
          wallet_id = coalesce(wallet_id, ows_wallet_id),
          api_credential_id = coalesce(api_credential_id, agent_api_key_id),
          ows_policy_id = coalesce(
            ows_policy_id,
            case
              when user_id = $1 then 'ows_policy_demo_treasury'
              else 'demo-' || regexp_replace(user_id, '[^a-zA-Z0-9._-]+', '-', 'g') || '-treasury-policy'
            end
          ),
          wallet_name = coalesce(
            wallet_name,
            regexp_replace(user_id, '[^a-zA-Z0-9._-]+', '-', 'g') || '-treasury'
          ),
          agent_key_name = coalesce(
            agent_key_name,
            regexp_replace(user_id, '[^a-zA-Z0-9._-]+', '-', 'g') || '-shopper-agent'
          )
      where wallet_provider is null
         or wallet_id is null
         or api_credential_id is null
         or ows_policy_id is null
         or wallet_name is null
         or agent_key_name is null
    `, [this.defaultUserId]);
    await this.query(`
      update wallet_contexts
      set ows_wallet_id = case
            when user_id <> $1 and ows_wallet_id = 'ows-demo-wallet'
              then 'demo-' || regexp_replace(user_id, '[^a-zA-Z0-9._-]+', '-', 'g') || '-wallet'
            else ows_wallet_id
          end,
          ows_policy_id = case
            when user_id <> $1 and ows_policy_id = 'ows_policy_demo_treasury'
              then 'demo-' || regexp_replace(user_id, '[^a-zA-Z0-9._-]+', '-', 'g') || '-treasury-policy'
            else ows_policy_id
          end,
          agent_api_key_id = case
            when user_id <> $1 and agent_api_key_id = 'ows_key_demo_shopper'
              then 'demo-' || regexp_replace(user_id, '[^a-zA-Z0-9._-]+', '-', 'g') || '-agent-key'
            else agent_api_key_id
          end,
          funding_address = case
            when user_id <> $1 and funding_address in ('treasury-demo-address', 'moonpay-demo-address')
              then 'demo-' || regexp_replace(user_id, '[^a-zA-Z0-9._-]+', '-', 'g') || '-treasury-address'
            else funding_address
          end,
          provisioned_at = case
            when provisioned_at is null
             and ows_wallet_id not like '%demo%'
             and agent_api_key_id not like '%demo%'
             and funding_address is not null
             and funding_address not like '%demo%'
              then coalesce(updated_at, created_at, timezone('utc', now()))
            else provisioned_at
          end
      where ows_policy_id is null
         or wallet_name is null
         or agent_key_name is null
         or (user_id <> $1 and ows_wallet_id = 'ows-demo-wallet')
         or (user_id <> $1 and ows_policy_id = 'ows_policy_demo_treasury')
         or (user_id <> $1 and agent_api_key_id = 'ows_key_demo_shopper')
         or (user_id <> $1 and funding_address in ('treasury-demo-address', 'moonpay-demo-address'))
         or provisioned_at is null
    `, [this.defaultUserId]);
    await this.query(`
      alter table if exists wallet_contexts
        alter column ows_policy_id set not null
    `);
    await this.query(`
      alter table if exists wishlist_items
        add column if not exists payment_target_url text
    `);
    await this.query(`
      alter table if exists wishlist_items
        add column if not exists execution_mode text not null default 'manual_checkout_required'
    `);
    await this.query(`
      alter table if exists wishlist_items
        add column if not exists fallback_provider text
    `);
    await this.query(`
      alter table if exists wishlist_items
        add column if not exists fallback_product_type text
    `);
    await this.query(`
      alter table if exists wishlist_items
        add column if not exists fallback_product_id text
    `);
    await this.query(`
      alter table if exists wishlist_items
        add column if not exists fallback_search_query text
    `);
    await this.query(`
      alter table if exists wishlist_items
        add column if not exists fallback_country text
    `);
    await this.query(`
      alter table if exists wishlist_items
        add column if not exists wallet_provider text
    `);
    await this.query(`
      alter table if exists wishlist_items
        add column if not exists wallet_id text
    `);
    await this.query(`
      alter table if exists wishlist_items
        add column if not exists api_credential_id text
    `);
    await this.query(`
      alter table if exists wishlist_items
        add column if not exists final_approval_required boolean not null default true
    `);
    await this.query(`
      alter table if exists wishlist_items
        add column if not exists final_approval_status text not null default 'pending'
    `);

    this.schemaReady = true;
  }

  async ensureUser(userId = this.defaultUserId) {
    const defaultUser = createDefaultUser(userId);
    const defaultProfile = createDefaultProfile(userId);
    const defaultWalletContext = createDefaultWalletContext(userId, defaultProfile.treasuryAsset);

    await this.query(
      `insert into users (id, email, created_at)
       values ($1, $2, $3)
       on conflict (id) do nothing`,
      [defaultUser.id, defaultUser.email, defaultUser.createdAt],
    );

    const profileRow = toProfileRow(defaultProfile);
    await this.query(
      `insert into profiles (
        user_id, auth_wallet_address, full_name, email, has_shipping_address, shipping_address,
        jeans_size, shirt_size, shoe_size, wallet_mode, treasury_asset,
        purchase_mode, focus_item_id, visibility, share_slug, share_token,
        notification_preferences_json, created_at, updated_at
       ) values (
        $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17::jsonb,$18,$19
       )
       on conflict (user_id) do nothing`,
      [
        profileRow.user_id,
        profileRow.auth_wallet_address,
        profileRow.full_name,
        profileRow.email,
        profileRow.has_shipping_address,
        profileRow.shipping_address,
        profileRow.jeans_size,
        profileRow.shirt_size,
        profileRow.shoe_size,
        profileRow.wallet_mode,
        profileRow.treasury_asset,
        profileRow.purchase_mode,
        profileRow.focus_item_id,
        profileRow.visibility,
        profileRow.share_slug,
        profileRow.share_token,
        JSON.stringify(profileRow.notification_preferences_json),
        profileRow.created_at,
        profileRow.updated_at,
      ],
    );

    const walletRow = toWalletContextRow(defaultWalletContext);
    await this.query(
      `insert into wallet_contexts (
        user_id, ows_wallet_id, ows_policy_id, agent_api_key_id, wallet_name, agent_key_name,
        agent_token_path, wallet_secret, wallet_secret_kind, funding_address, chain_id, treasury_asset,
        last_known_balance, available_balance, last_synced_at, provisioned_at, created_at, updated_at
       ) values (
        $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18
       )
       on conflict (user_id) do nothing`,
      [
        walletRow.user_id,
        walletRow.ows_wallet_id,
        walletRow.ows_policy_id,
        walletRow.agent_api_key_id,
        walletRow.wallet_name,
        walletRow.agent_key_name,
        walletRow.agent_token_path,
        walletRow.wallet_secret,
        walletRow.wallet_secret_kind,
        walletRow.funding_address,
        walletRow.chain_id,
        walletRow.treasury_asset,
        walletRow.last_known_balance,
        walletRow.available_balance,
        walletRow.last_synced_at,
        walletRow.provisioned_at,
        walletRow.created_at,
        walletRow.updated_at,
      ],
    );

    return userId;
  }

  async getProfile(userId = this.defaultUserId) {
    await this.ensureUser(userId);
    const { rows } = await this.query(`select * from profiles where user_id = $1 limit 1`, [userId]);
    return fromProfileRow(rows[0]);
  }

  async getProfileByWalletAddress(walletAddress) {
    if (!walletAddress) return null;
    const { rows } = await this.query(
      `select * from profiles where lower(auth_wallet_address) = lower($1) limit 1`,
      [walletAddress],
    );
    return rows[0] ? fromProfileRow(rows[0]) : null;
  }

  async upsertProfile(userId, patch) {
    const current = await this.getProfile(userId);
    const next = { ...current, ...patch, userId, updatedAt: new Date().toISOString() };
    const row = toProfileRow(next);

    const { rows } = await this.query(
      `insert into profiles (
        user_id, auth_wallet_address, full_name, email, has_shipping_address, shipping_address,
        jeans_size, shirt_size, shoe_size, wallet_mode, treasury_asset,
        purchase_mode, focus_item_id, visibility, share_slug, share_token,
        notification_preferences_json, created_at, updated_at
      ) values (
        $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17::jsonb,$18,$19
      )
      on conflict (user_id) do update set
        auth_wallet_address = excluded.auth_wallet_address,
        full_name = excluded.full_name,
        email = excluded.email,
        has_shipping_address = excluded.has_shipping_address,
        shipping_address = excluded.shipping_address,
        jeans_size = excluded.jeans_size,
        shirt_size = excluded.shirt_size,
        shoe_size = excluded.shoe_size,
        wallet_mode = excluded.wallet_mode,
        treasury_asset = excluded.treasury_asset,
        purchase_mode = excluded.purchase_mode,
        focus_item_id = excluded.focus_item_id,
        visibility = excluded.visibility,
        share_slug = excluded.share_slug,
        share_token = excluded.share_token,
        notification_preferences_json = excluded.notification_preferences_json,
        updated_at = excluded.updated_at
      returning *`,
      [
        row.user_id, row.auth_wallet_address, row.full_name, row.email, row.has_shipping_address, row.shipping_address,
        row.jeans_size, row.shirt_size, row.shoe_size, row.wallet_mode, row.treasury_asset,
        row.purchase_mode, row.focus_item_id, row.visibility, row.share_slug, row.share_token,
        JSON.stringify(row.notification_preferences_json), row.created_at, row.updated_at,
      ],
    );

    return fromProfileRow(rows[0]);
  }

  async getWalletContext(userId = this.defaultUserId) {
    await this.ensureUser(userId);
    const { rows } = await this.query(`select * from wallet_contexts where user_id = $1 limit 1`, [userId]);
    return fromWalletContextRow(rows[0]);
  }

  async getWalletContextByFundingAddress(fundingAddress) {
    if (!fundingAddress) return null;

    const { rows } = await this.query(
      `select * from wallet_contexts where lower(funding_address) = lower($1) limit 1`,
      [fundingAddress],
    );

    return rows[0] ? fromWalletContextRow(rows[0]) : null;
  }

  async upsertWalletContext(userId, patch) {
    const current = await this.getWalletContext(userId);
    const next = { ...current, ...patch, userId, updatedAt: new Date().toISOString() };
    const row = toWalletContextRow(next);

    const { rows } = await this.query(
      `insert into wallet_contexts (
        user_id, wallet_provider, wallet_id, api_credential_id, ows_wallet_id, ows_policy_id, agent_api_key_id,
        wallet_name, agent_key_name, agent_token_path, wallet_secret, wallet_secret_kind, funding_address, chain_id,
        treasury_asset, last_known_balance, available_balance, last_synced_at, provisioned_at, created_at, updated_at
      ) values (
        $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21
      )
      on conflict (user_id) do update set
        wallet_provider = excluded.wallet_provider,
        wallet_id = excluded.wallet_id,
        api_credential_id = excluded.api_credential_id,
        ows_wallet_id = excluded.ows_wallet_id,
        ows_policy_id = excluded.ows_policy_id,
        agent_api_key_id = excluded.agent_api_key_id,
        wallet_name = excluded.wallet_name,
        agent_key_name = excluded.agent_key_name,
        agent_token_path = excluded.agent_token_path,
        wallet_secret = excluded.wallet_secret,
        wallet_secret_kind = excluded.wallet_secret_kind,
        funding_address = excluded.funding_address,
        chain_id = excluded.chain_id,
        treasury_asset = excluded.treasury_asset,
        last_known_balance = excluded.last_known_balance,
        available_balance = excluded.available_balance,
        last_synced_at = excluded.last_synced_at,
        provisioned_at = excluded.provisioned_at,
        updated_at = excluded.updated_at
      returning *`,
      [
        row.user_id, row.wallet_provider, row.wallet_id, row.api_credential_id, row.ows_wallet_id,
        row.ows_policy_id, row.agent_api_key_id, row.wallet_name, row.agent_key_name, row.agent_token_path,
        row.wallet_secret, row.wallet_secret_kind, row.funding_address, row.chain_id, row.treasury_asset,
        row.last_known_balance, row.available_balance, row.last_synced_at, row.provisioned_at, row.created_at,
        row.updated_at,
      ],
    );

    return fromWalletContextRow(rows[0]);
  }

  async listWishlistItems(userId = this.defaultUserId) {
    await this.ensureUser(userId);
    const { rows } = await this.query(
      `select * from wishlist_items where user_id = $1 order by created_at desc`,
      [userId],
    );
    return rows.map(fromWishlistItemRow);
  }

  async getWishlistItem(userId, itemId) {
    const { rows } = await this.query(
      `select * from wishlist_items where user_id = $1 and id = $2 limit 1`,
      [userId, itemId],
    );
    return rows[0] ? fromWishlistItemRow(rows[0]) : null;
  }

  async createWishlistItem(userId, item) {
    const next = { ...item, userId };
    const row = toWishlistItemRow(next);
    await this.query(
      `insert into wishlist_items (
        id, user_id, source_type, source_url, source_asset_url, merchant, normalized_title,
        current_price, target_price, image_url, currency, product_type, confidence_score,
        desired_variant_json, selected_variant_json, funded_amount, reserved_amount, funding_goal,
        max_price, priority, auto_buy_enabled, payment_rail, payment_target_url, execution_mode,
        fallback_provider, fallback_product_type, fallback_product_id, fallback_search_query,
        fallback_country, x402_required, mpp_required, wallet_provider, wallet_id,
        api_credential_id, ows_wallet_id, treasury_asset,
        monitoring_enabled, availability_status, last_checked_price, last_checked_at,
        last_checked_availability, status, final_approval_required, final_approval_status,
        clarification_status, missing_fields_json, created_at, updated_at
      ) values (
        $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14::jsonb,$15::jsonb,$16,$17,$18,
        $19,$20,$21,$22,$23,$24,$25,$26,$27,$28,$29,$30,$31,$32,$33,$34,$35,$36,$37,$38,
        $39,$40,$41,$42,$43,$44,$45,$46::jsonb,$47,$48
      )`,
      [
        row.id, row.user_id, row.source_type, row.source_url, row.source_asset_url, row.merchant, row.normalized_title,
        row.current_price, row.target_price, row.image_url, row.currency, row.product_type, row.confidence_score,
        JSON.stringify(row.desired_variant_json), JSON.stringify(row.selected_variant_json), row.funded_amount, row.reserved_amount, row.funding_goal,
        row.max_price, row.priority, row.auto_buy_enabled, row.payment_rail, row.payment_target_url, row.execution_mode,
        row.fallback_provider, row.fallback_product_type, row.fallback_product_id, row.fallback_search_query,
        row.fallback_country, row.x402_required, row.mpp_required, row.wallet_provider, row.wallet_id,
        row.api_credential_id, row.ows_wallet_id, row.treasury_asset, row.monitoring_enabled, row.availability_status,
        row.last_checked_price, row.last_checked_at, row.last_checked_availability, row.status,
        row.final_approval_required, row.final_approval_status, row.clarification_status,
        JSON.stringify(row.missing_fields_json), row.created_at, row.updated_at,
      ],
    );
    return next;
  }

  async updateWishlistItem(userId, itemId, patch) {
    const current = await this.getWishlistItem(userId, itemId);
    if (!current) return null;
    const next = { ...current, ...patch, id: itemId, userId, updatedAt: new Date().toISOString() };
    const row = toWishlistItemRow(next);
    const { rows } = await this.query(
      `insert into wishlist_items (
        id, user_id, source_type, source_url, source_asset_url, merchant, normalized_title,
        current_price, target_price, image_url, currency, product_type, confidence_score,
        desired_variant_json, selected_variant_json, funded_amount, reserved_amount, funding_goal,
        max_price, priority, auto_buy_enabled, payment_rail, payment_target_url, execution_mode,
        fallback_provider, fallback_product_type, fallback_product_id, fallback_search_query,
        fallback_country, x402_required, mpp_required, wallet_provider, wallet_id,
        api_credential_id, ows_wallet_id, treasury_asset,
        monitoring_enabled, availability_status, last_checked_price, last_checked_at,
        last_checked_availability, status, final_approval_required, final_approval_status,
        clarification_status, missing_fields_json, created_at, updated_at
      ) values (
        $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14::jsonb,$15::jsonb,$16,$17,$18,
        $19,$20,$21,$22,$23,$24,$25,$26,$27,$28,$29,$30,$31,$32,$33,$34,$35,$36,$37,$38,
        $39,$40,$41,$42,$43,$44,$45,$46::jsonb,$47,$48
      )
      on conflict (id) do update set
        source_type = excluded.source_type,
        source_url = excluded.source_url,
        source_asset_url = excluded.source_asset_url,
        merchant = excluded.merchant,
        normalized_title = excluded.normalized_title,
        current_price = excluded.current_price,
        target_price = excluded.target_price,
        image_url = excluded.image_url,
        currency = excluded.currency,
        product_type = excluded.product_type,
        confidence_score = excluded.confidence_score,
        desired_variant_json = excluded.desired_variant_json,
        selected_variant_json = excluded.selected_variant_json,
        funded_amount = excluded.funded_amount,
        reserved_amount = excluded.reserved_amount,
        funding_goal = excluded.funding_goal,
        max_price = excluded.max_price,
        priority = excluded.priority,
        auto_buy_enabled = excluded.auto_buy_enabled,
        payment_rail = excluded.payment_rail,
        payment_target_url = excluded.payment_target_url,
        execution_mode = excluded.execution_mode,
        fallback_provider = excluded.fallback_provider,
        fallback_product_type = excluded.fallback_product_type,
        fallback_product_id = excluded.fallback_product_id,
        fallback_search_query = excluded.fallback_search_query,
        fallback_country = excluded.fallback_country,
        x402_required = excluded.x402_required,
        mpp_required = excluded.mpp_required,
        wallet_provider = excluded.wallet_provider,
        wallet_id = excluded.wallet_id,
        api_credential_id = excluded.api_credential_id,
        ows_wallet_id = excluded.ows_wallet_id,
        treasury_asset = excluded.treasury_asset,
        monitoring_enabled = excluded.monitoring_enabled,
        availability_status = excluded.availability_status,
        last_checked_price = excluded.last_checked_price,
        last_checked_at = excluded.last_checked_at,
        last_checked_availability = excluded.last_checked_availability,
        status = excluded.status,
        final_approval_required = excluded.final_approval_required,
        final_approval_status = excluded.final_approval_status,
        clarification_status = excluded.clarification_status,
        missing_fields_json = excluded.missing_fields_json,
        updated_at = excluded.updated_at
      returning *`,
      [
        row.id, row.user_id, row.source_type, row.source_url, row.source_asset_url, row.merchant, row.normalized_title,
        row.current_price, row.target_price, row.image_url, row.currency, row.product_type, row.confidence_score,
        JSON.stringify(row.desired_variant_json), JSON.stringify(row.selected_variant_json), row.funded_amount, row.reserved_amount, row.funding_goal,
        row.max_price, row.priority, row.auto_buy_enabled, row.payment_rail, row.payment_target_url, row.execution_mode,
        row.fallback_provider, row.fallback_product_type, row.fallback_product_id, row.fallback_search_query,
        row.fallback_country, row.x402_required, row.mpp_required, row.wallet_provider, row.wallet_id,
        row.api_credential_id, row.ows_wallet_id, row.treasury_asset, row.monitoring_enabled, row.availability_status,
        row.last_checked_price, row.last_checked_at, row.last_checked_availability, row.status,
        row.final_approval_required, row.final_approval_status, row.clarification_status,
        JSON.stringify(row.missing_fields_json), row.created_at, row.updated_at,
      ],
    );
    return fromWishlistItemRow(rows[0]);
  }

  async listAuditLogs(userId = this.defaultUserId) {
    const { rows } = await this.query(`select * from audit_logs where user_id = $1 order by created_at desc`, [userId]);
    return rows.map(fromGenericRow);
  }

  async createAuditLog(entry) {
    await this.query(
      `insert into audit_logs (
        id, user_id, item_id, job_id, purchase_attempt_id, event_type, detail, metadata_json, created_at
      ) values ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9)`,
      [
        entry.id, entry.userId, entry.itemId, entry.jobId, entry.purchaseAttemptId,
        entry.eventType, entry.detail, JSON.stringify(entry.metadataJson || {}), entry.createdAt,
      ],
    );
    return entry;
  }

  async listFundingEvents(userId = this.defaultUserId) {
    const { rows } = await this.query(`select * from funding_events where user_id = $1 order by created_at desc`, [userId]);
    return rows.map(fromGenericRow);
  }

  async createFundingEvent(entry) {
    await this.query(
      `insert into funding_events (
        id, user_id, item_id, type, amount, asset, tx_hash, provider, external_ref, metadata_json, created_at
      ) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,$11)`,
      [
        entry.id, entry.userId, entry.itemId, entry.type, entry.amount, entry.asset, entry.txHash,
        entry.provider, entry.externalRef, JSON.stringify(entry.metadataJson || {}), entry.createdAt,
      ],
    );
    return entry;
  }

  async listFundingIntents(userId = this.defaultUserId) {
    const { rows } = await this.query(`select * from funding_intents where user_id = $1 order by created_at desc`, [userId]);
    return rows.map(fromGenericRow);
  }

  async getFundingIntentById(intentId) {
    const { rows } = await this.query(`select * from funding_intents where id = $1 limit 1`, [intentId]);
    return rows[0] ? fromGenericRow(rows[0]) : null;
  }

  async getFundingIntentByExternalRef(externalRef) {
    const { rows } = await this.query(`select * from funding_intents where external_ref = $1 limit 1`, [externalRef]);
    return rows[0] ? fromGenericRow(rows[0]) : null;
  }

  async createFundingIntent(entry) {
    await this.query(
      `insert into funding_intents (
        id, user_id, item_id, share_slug, target_type, amount, asset, status, provider,
        external_ref, giver_name, giver_message, anonymous, surprise_mode, reveal_behavior,
        metadata_json, created_at, updated_at
      ) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16::jsonb,$17,$18)`,
      [
        entry.id, entry.userId, entry.itemId, entry.shareSlug, entry.targetType, entry.amount, entry.asset,
        entry.status, entry.provider, entry.externalRef, entry.giverName, entry.giverMessage,
        entry.anonymous, entry.surpriseMode, entry.revealBehavior, JSON.stringify(entry.metadataJson || {}),
        entry.createdAt, entry.updatedAt,
      ],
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

    const { rows } = await this.query(
      `update funding_intents
       set item_id = $3,
           share_slug = $4,
           target_type = $5,
           amount = $6,
           asset = $7,
           status = $8,
           provider = $9,
           external_ref = $10,
           giver_name = $11,
           giver_message = $12,
           anonymous = $13,
           surprise_mode = $14,
           reveal_behavior = $15,
           metadata_json = $16::jsonb,
           updated_at = $17
       where user_id = $1 and id = $2
       returning *`,
      [
        userId,
        intentId,
        next.itemId,
        next.shareSlug,
        next.targetType,
        next.amount,
        next.asset,
        next.status,
        next.provider,
        next.externalRef,
        next.giverName,
        next.giverMessage,
        next.anonymous,
        next.surpriseMode,
        next.revealBehavior,
        JSON.stringify(next.metadataJson || {}),
        next.updatedAt,
      ],
    );

    return rows[0] ? fromGenericRow(rows[0]) : null;
  }

  async createPurchaseAttempt(entry) {
    await this.query(
      `insert into purchase_attempts (
        id, user_id, item_id, job_id, attempt_number, state, quoted_price, final_price,
        payment_rail, merchant, policy_result_json, error_code, error_detail, created_at, completed_at
      ) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb,$12,$13,$14,$15)`,
      [
        entry.id, entry.userId, entry.itemId, entry.jobId, entry.attemptNumber, entry.state,
        entry.quotedPrice, entry.finalPrice, entry.paymentRail, entry.merchant,
        JSON.stringify(entry.policyResultJson || {}), entry.errorCode, entry.errorDetail,
        entry.createdAt, entry.completedAt,
      ],
    );
    return entry;
  }

  async getLatestPurchaseAttemptByItem(userId, itemId) {
    const { rows } = await this.query(
      `select *
       from purchase_attempts
       where user_id = $1 and item_id = $2
       order by created_at desc
       limit 1`,
      [userId, itemId],
    );
    return rows[0] ? fromGenericRow(rows[0]) : null;
  }

  async findOpenAgentJob(userId, { jobType, itemId = null } = {}) {
    const params = [userId, jobType];
    let sql = `
      select *
      from agent_jobs
      where user_id = $1
        and job_type = $2
        and state in ('pending', 'claimed', 'retry_scheduled')
    `;

    if (itemId !== null && itemId !== undefined) {
      params.push(itemId);
      sql += ` and item_id = $3`;
    }

    sql += ` order by run_at asc, created_at desc limit 1`;

    const { rows } = await this.query(sql, params);
    return rows[0] ? fromGenericRow(rows[0]) : null;
  }

  async createAgentJob(entry) {
    await this.query(
      `insert into agent_jobs (
        id, user_id, item_id, job_type, state, run_at, attempts, locked_by, locked_at,
        payload_json, result_json, created_at, updated_at
      ) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,$11::jsonb,$12,$13)`,
      [
        entry.id, entry.userId, entry.itemId, entry.jobType, entry.state, entry.runAt,
        entry.attempts, entry.lockedBy, entry.lockedAt, JSON.stringify(entry.payloadJson || {}),
        JSON.stringify(entry.resultJson || {}), entry.createdAt, entry.updatedAt,
      ],
    );
    return entry;
  }

  async getProfileByShareSlug(shareSlug) {
    const { rows } = await this.query(`select * from profiles where share_slug = $1 limit 1`, [shareSlug]);
    return rows[0] ? fromProfileRow(rows[0]) : null;
  }
}
