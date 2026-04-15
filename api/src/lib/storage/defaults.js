import { PURCHASE_MODES } from '../wishlist.js';
import { deriveWalletChainId, normalizeWalletMode, shouldUseOkxManagedTreasuries } from '../wallet-provider.js';

export const DEMO_USER_ID = process.env.DEMO_USER_ID || 'demo-user';
export const DEFAULT_STORAGE_PATH = new URL('../../../.data/wishlist-agent.json', import.meta.url);

function sanitizeIdSegment(value) {
  return String(value || 'user').replace(/[^a-zA-Z0-9._-]+/g, '-');
}

function humanizeUserId(userId) {
  const normalized = sanitizeIdSegment(userId)
    .replace(/[._-]+/g, ' ')
    .trim();

  if (!normalized) return 'Wishlist User';

  return normalized
    .split(/\s+/)
    .map((segment) => segment.charAt(0).toUpperCase() + segment.slice(1))
    .join(' ');
}

function placeholderPrefix(userId) {
  if (userId === DEMO_USER_ID) return 'ows-demo';
  return `demo-${sanitizeIdSegment(userId)}`;
}

function defaultWalletName(userId) {
  return `${sanitizeIdSegment(userId)}-treasury`;
}

function defaultWalletMode() {
  return normalizeWalletMode(
    process.env.WALLET_PROVIDER
    || process.env.TREASURY_PROVIDER
    || process.env.WORKER_SPEND_PROVIDER
    || null,
  );
}

function defaultPolicyId(userId) {
  if (userId === DEMO_USER_ID) return 'ows_policy_demo_treasury';
  return `${placeholderPrefix(userId)}-treasury-policy`;
}

function defaultWalletId(userId) {
  if (userId === DEMO_USER_ID) return 'ows-demo-wallet';
  return `${placeholderPrefix(userId)}-wallet`;
}

function defaultAgentKeyId(userId) {
  if (userId === DEMO_USER_ID) return 'ows_key_demo_shopper';
  return `${placeholderPrefix(userId)}-agent-key`;
}

function defaultFundingAddress(userId) {
  if (userId === DEMO_USER_ID) return 'treasury-demo-address';
  return `${placeholderPrefix(userId)}-treasury-address`;
}

export function nowIso() {
  return new Date().toISOString();
}

export function clone(value) {
  return structuredClone(value);
}

export function createDefaultUser(userId = DEMO_USER_ID) {
  const normalizedUserId = sanitizeIdSegment(userId);
  return {
    id: userId,
    email: userId === DEMO_USER_ID ? 'demo@example.com' : `${normalizedUserId}@example.com`,
    createdAt: nowIso(),
  };
}

export function createDefaultProfile(userId = DEMO_USER_ID) {
  const displayName = userId === DEMO_USER_ID ? 'Demo User' : humanizeUserId(userId);
  return {
    userId,
    authWalletAddress: null,
    fullName: displayName,
    email: userId === DEMO_USER_ID ? 'demo@example.com' : `${sanitizeIdSegment(userId)}@example.com`,
    hasShippingAddress: true,
    shippingAddress: '123 Market St, San Francisco, CA',
    jeansSize: '34',
    shirtSize: 'L',
    shoeSize: '11',
    walletMode: defaultWalletMode(),
    treasuryAsset: 'USDC',
    purchaseMode: PURCHASE_MODES.PRIORITY_QUEUE,
    focusItemId: null,
    visibility: 'private',
    shareSlug: `${userId}-wishlist`,
    shareToken: `${userId}-share-token`,
    notificationPreferences: {
      enabled: true,
      funding: true,
      purchase: true,
      itemStatus: true,
      surpriseMode: false,
      revealBehavior: 'after_purchase',
      channels: {
        inApp: true,
        xmtp: true,
        sms: false,
        push: false,
      },
      primaryChannel: 'xmtp',
      xmtpInboxId: null,
      xmtpAddress: null,
      phoneNumber: null,
      pushEnabled: false,
      smsEnabled: false,
      inAppEnabled: true,
      iMessageSupported: false,
    },
    createdAt: nowIso(),
    updatedAt: nowIso(),
  };
}

export function createDefaultWalletContext(userId = DEMO_USER_ID, treasuryAsset = 'USDC') {
  const walletMode = defaultWalletMode();
  const providerIsOkx = walletMode === 'OKX';
  const usePerUserManagedTreasuries = providerIsOkx && shouldUseOkxManagedTreasuries(process.env) && userId !== DEMO_USER_ID;
  const walletProvider = providerIsOkx ? 'okx' : 'ows';
  const walletId = providerIsOkx
    ? (userId === DEMO_USER_ID ? 'okx-demo-wallet' : `okx:${sanitizeIdSegment(userId)}`)
    : defaultWalletId(userId);
  const apiCredentialId = providerIsOkx
    ? (process.env.OKX_API_KEY ? 'okx-api-key' : process.env.ONCHAINOS_API_KEY ? 'onchainos-api-key' : userId === DEMO_USER_ID ? 'okx_key_demo_shopper' : `${placeholderPrefix(userId)}-agent-key`)
    : defaultAgentKeyId(userId);
  return {
    userId,
    walletProvider,
    walletId,
    apiCredentialId,
    owsWalletId: walletId,
    owsPolicyId: defaultPolicyId(userId),
    agentApiKeyId: apiCredentialId,
    walletName: defaultWalletName(userId),
    agentKeyName: `${sanitizeIdSegment(userId)}-shopper-agent`,
    agentTokenPath: null,
    walletSecret: null,
    walletSecretKind: null,
    fundingAddress: usePerUserManagedTreasuries
      ? null
      : process.env.OKX_FUNDING_ADDRESS
        || process.env.ONCHAINOS_FUNDING_ADDRESS
        || process.env.ONCHAINOS_EVM_ADDRESS
        || defaultFundingAddress(userId),
    chainId: deriveWalletChainId({
      treasuryAsset,
      env: process.env,
      profile: { walletMode },
    }),
    treasuryAsset,
    lastKnownBalance: 0,
    availableBalance: 0,
    lastSyncedAt: null,
    provisionedAt: null,
    createdAt: nowIso(),
    updatedAt: nowIso(),
  };
}

export function createDefaultSnapshot(userId = DEMO_USER_ID) {
  const user = createDefaultUser(userId);
  const profile = createDefaultProfile(userId);
  const walletContext = createDefaultWalletContext(userId, profile.treasuryAsset);

  return {
    users: [user],
    profiles: [profile],
    walletContexts: [walletContext],
    wishlistItems: [],
    fundingEvents: [],
    fundingIntents: [],
    auditLogs: [],
    purchaseAttempts: [],
    agentJobs: [],
  };
}
