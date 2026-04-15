-- Railway / generic Postgres schema target for Wishlist Agent.
-- Mirrors the current backend data model without relying on Supabase features.

create table if not exists users (
  id text primary key,
  email text not null,
  created_at timestamptz not null default timezone('utc', now())
);

create table if not exists profiles (
  user_id text primary key references users(id) on delete cascade,
  auth_wallet_address text,
  full_name text not null,
  email text not null,
  has_shipping_address boolean not null default false,
  shipping_address text,
  jeans_size text,
  shirt_size text,
  shoe_size text,
  wallet_mode text not null default 'OWS',
  treasury_asset text not null default 'USDC',
  purchase_mode text not null default 'priority_queue',
  focus_item_id text,
  visibility text not null default 'private',
  share_slug text not null unique,
  share_token text not null unique,
  notification_preferences_json jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

create unique index if not exists profiles_auth_wallet_address_idx
  on profiles ((lower(auth_wallet_address)))
  where auth_wallet_address is not null;

create table if not exists wallet_contexts (
  user_id text primary key references users(id) on delete cascade,
  wallet_provider text,
  wallet_id text,
  api_credential_id text,
  ows_wallet_id text not null,
  ows_policy_id text not null,
  agent_api_key_id text not null,
  wallet_name text,
  agent_key_name text,
  agent_token_path text,
  funding_address text,
  chain_id text not null,
  treasury_asset text not null,
  last_known_balance numeric not null default 0,
  available_balance numeric not null default 0,
  last_synced_at timestamptz,
  provisioned_at timestamptz,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

create table if not exists wishlist_items (
  id text primary key,
  user_id text not null references users(id) on delete cascade,
  source_type text not null default 'link',
  source_url text,
  source_asset_url text,
  merchant text,
  normalized_title text not null,
  current_price numeric,
  target_price numeric,
  image_url text,
  currency text not null default 'USD',
  product_type text not null default 'physical',
  confidence_score numeric not null default 0,
  desired_variant_json jsonb not null default '{}'::jsonb,
  selected_variant_json jsonb not null default '{}'::jsonb,
  funded_amount numeric not null default 0,
  reserved_amount numeric not null default 0,
  funding_goal numeric not null default 0,
  max_price numeric not null default 0,
  priority integer not null default 1,
  auto_buy_enabled boolean not null default true,
  payment_rail text not null default 'x402',
  payment_target_url text,
  execution_mode text not null default 'manual_checkout_required',
  fallback_provider text,
  fallback_product_type text,
  fallback_product_id text,
  fallback_search_query text,
  fallback_country text,
  x402_required boolean not null default true,
  mpp_required boolean not null default false,
  wallet_provider text,
  wallet_id text,
  api_credential_id text,
  ows_wallet_id text not null,
  treasury_asset text not null,
  monitoring_enabled boolean not null default true,
  availability_status text not null default 'unknown',
  last_checked_price numeric,
  last_checked_at timestamptz,
  last_checked_availability text,
  status text not null default 'draft',
  final_approval_required boolean not null default true,
  final_approval_status text not null default 'pending',
  clarification_status text not null default 'ready',
  missing_fields_json jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

create table if not exists funding_events (
  id text primary key,
  user_id text not null references users(id) on delete cascade,
  item_id text references wishlist_items(id) on delete set null,
  type text not null,
  amount numeric not null,
  asset text not null,
  tx_hash text,
  provider text,
  external_ref text,
  metadata_json jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default timezone('utc', now())
);

create table if not exists funding_intents (
  id text primary key,
  user_id text not null references users(id) on delete cascade,
  item_id text references wishlist_items(id) on delete set null,
  share_slug text not null,
  target_type text not null,
  amount numeric not null,
  asset text not null,
  status text not null,
  provider text not null,
  external_ref text,
  giver_name text,
  giver_message text,
  anonymous boolean not null default false,
  surprise_mode boolean not null default false,
  reveal_behavior text not null default 'after_purchase',
  metadata_json jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

create table if not exists audit_logs (
  id text primary key,
  user_id text not null references users(id) on delete cascade,
  item_id text references wishlist_items(id) on delete set null,
  job_id text,
  purchase_attempt_id text,
  event_type text not null,
  detail text not null,
  metadata_json jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default timezone('utc', now())
);

create table if not exists purchase_attempts (
  id text primary key,
  user_id text not null references users(id) on delete cascade,
  item_id text not null references wishlist_items(id) on delete cascade,
  job_id text,
  attempt_number integer not null default 1,
  state text not null,
  quoted_price numeric,
  final_price numeric,
  payment_rail text not null,
  merchant text,
  policy_result_json jsonb not null default '{}'::jsonb,
  error_code text,
  error_detail text,
  created_at timestamptz not null default timezone('utc', now()),
  completed_at timestamptz
);

create table if not exists agent_jobs (
  id text primary key,
  user_id text not null references users(id) on delete cascade,
  item_id text references wishlist_items(id) on delete set null,
  job_type text not null,
  state text not null,
  run_at timestamptz not null,
  attempts integer not null default 0,
  locked_by text,
  locked_at timestamptz,
  payload_json jsonb not null default '{}'::jsonb,
  result_json jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

create index if not exists wishlist_items_user_priority_idx
  on wishlist_items (user_id, priority, created_at desc);

create index if not exists audit_logs_user_created_idx
  on audit_logs (user_id, created_at desc);

create index if not exists funding_events_user_created_idx
  on funding_events (user_id, created_at desc);

create index if not exists funding_intents_user_created_idx
  on funding_intents (user_id, created_at desc);

create index if not exists profiles_share_slug_idx
  on profiles (share_slug);

create index if not exists agent_jobs_user_state_run_idx
  on agent_jobs (user_id, state, run_at);

alter table wishlist_items add column if not exists fallback_product_id text;
alter table wishlist_items add column if not exists fallback_search_query text;
alter table wishlist_items add column if not exists fallback_country text;
alter table wishlist_items add column if not exists wallet_provider text;
alter table wishlist_items add column if not exists wallet_id text;
alter table wishlist_items add column if not exists api_credential_id text;
