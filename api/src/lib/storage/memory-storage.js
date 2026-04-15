import {
  DEMO_USER_ID,
  clone,
  createDefaultProfile,
  createDefaultSnapshot,
  createDefaultUser,
  createDefaultWalletContext,
} from './defaults.js';

function normalizeValue(value) {
  if (value === null || value === undefined) return null;
  const next = String(value).trim();
  return next.length > 0 ? next : null;
}

function inferWalletProvider(value) {
  const chainId = normalizeValue(value)?.toLowerCase() ?? null;
  if (!chainId) return null;
  if (chainId === 'eip155:196' || chainId === 'xlayer:mainnet' || chainId === 'xlayer:196' || chainId === 'okb:196') {
    return 'okx';
  }
  return null;
}

function normalizeWalletContextPatch(current = {}, patch = {}) {
  const hasExplicitWalletId = Object.prototype.hasOwnProperty.call(patch, 'walletId')
    || Object.prototype.hasOwnProperty.call(patch, 'owsWalletId');
  const hasExplicitApiCredentialId = Object.prototype.hasOwnProperty.call(patch, 'apiCredentialId')
    || Object.prototype.hasOwnProperty.call(patch, 'agentApiKeyId');
  const hasExplicitWalletProvider = Object.prototype.hasOwnProperty.call(patch, 'walletProvider');
  const walletId = hasExplicitWalletId
    ? normalizeValue(patch.walletId ?? patch.owsWalletId)
    : (current.walletId ?? current.owsWalletId ?? null);
  const apiCredentialId = hasExplicitApiCredentialId
    ? normalizeValue(patch.apiCredentialId ?? patch.agentApiKeyId)
    : (current.apiCredentialId ?? current.agentApiKeyId ?? null);
  const chainId = normalizeValue(patch.chainId) ?? current.chainId ?? null;
  const explicitWalletProvider = hasExplicitWalletProvider
    ? normalizeValue(patch.walletProvider)?.toLowerCase()
    : null;
  const walletProvider = hasExplicitWalletProvider
    ? explicitWalletProvider
    : inferWalletProvider(chainId) ?? current.walletProvider ?? null;

  return {
    ...patch,
    walletProvider,
    walletId,
    apiCredentialId,
    owsWalletId: walletId,
    agentApiKeyId: apiCredentialId,
  };
}

function upsertRecord(records, key, value) {
  const index = records.findIndex((record) => record[key] === value[key]);
  if (index === -1) {
    records.push(value);
    return value;
  }

  records[index] = value;
  return value;
}

export class MemoryStorage {
  constructor({ snapshot = createDefaultSnapshot(), defaultUserId = DEMO_USER_ID } = {}) {
    this.snapshot = clone(snapshot);
    this.defaultUserId = defaultUserId;
    this.backend = 'memory';
  }

  async initialize() {
    await this.ensureUser(this.defaultUserId);
    return this;
  }

  async ensureUser(userId = this.defaultUserId) {
    if (!this.snapshot.users.find((user) => user.id === userId)) {
      const user = createDefaultUser(userId);
      const profile = createDefaultProfile(userId);
      const walletContext = createDefaultWalletContext(userId, profile.treasuryAsset);
      this.snapshot.users.push(user);
      this.snapshot.profiles.push(profile);
      this.snapshot.walletContexts.push(walletContext);
    }

    return userId;
  }

  async getProfile(userId = this.defaultUserId) {
    await this.ensureUser(userId);
    return clone(this.snapshot.profiles.find((profile) => profile.userId === userId));
  }

  async getProfileByWalletAddress(walletAddress) {
    if (!walletAddress) return null;

    const normalized = String(walletAddress).trim().toLowerCase();
    return clone(
      this.snapshot.profiles.find((profile) => String(profile.authWalletAddress || '').trim().toLowerCase() === normalized) || null,
    );
  }

  async upsertProfile(userId, patch) {
    const current = await this.getProfile(userId);
    const next = {
      ...current,
      ...patch,
      userId,
      updatedAt: new Date().toISOString(),
    };

    upsertRecord(this.snapshot.profiles, 'userId', next);
    return clone(next);
  }

  async getWalletContext(userId = this.defaultUserId) {
    await this.ensureUser(userId);
    return clone(this.snapshot.walletContexts.find((walletContext) => walletContext.userId === userId));
  }

  async getWalletContextByFundingAddress(fundingAddress) {
    if (!fundingAddress) return null;

    const normalized = String(fundingAddress).trim().toLowerCase();
    const walletContext = this.snapshot.walletContexts.find((entry) => (
      String(entry.fundingAddress || '').trim().toLowerCase() === normalized
    ));

    return clone(walletContext || null);
  }

  async upsertWalletContext(userId, patch) {
    const current = await this.getWalletContext(userId);
    const normalizedPatch = normalizeWalletContextPatch(current, patch);
    const next = {
      ...current,
      ...normalizedPatch,
      userId,
      updatedAt: new Date().toISOString(),
    };

    upsertRecord(this.snapshot.walletContexts, 'userId', next);
    return clone(next);
  }

  async listWishlistItems(userId = this.defaultUserId) {
    await this.ensureUser(userId);
    return clone(this.snapshot.wishlistItems.filter((item) => item.userId === userId));
  }

  async getWishlistItem(userId, itemId) {
    await this.ensureUser(userId);
    return clone(this.snapshot.wishlistItems.find((item) => item.userId === userId && item.id === itemId) || null);
  }

  async createWishlistItem(userId, item) {
    await this.ensureUser(userId);
    const next = { ...item, userId };
    this.snapshot.wishlistItems.unshift(next);
    return clone(next);
  }

  async updateWishlistItem(userId, itemId, patch) {
    await this.ensureUser(userId);
    const index = this.snapshot.wishlistItems.findIndex((item) => item.userId === userId && item.id === itemId);

    if (index === -1) return null;

    const next = {
      ...this.snapshot.wishlistItems[index],
      ...patch,
      id: itemId,
      userId,
      updatedAt: new Date().toISOString(),
    };

    this.snapshot.wishlistItems[index] = next;
    return clone(next);
  }

  async listAuditLogs(userId = this.defaultUserId) {
    await this.ensureUser(userId);
    return clone(this.snapshot.auditLogs.filter((log) => log.userId === userId));
  }

  async createAuditLog(entry) {
    this.snapshot.auditLogs.unshift(entry);
    return clone(entry);
  }

  async listFundingEvents(userId = this.defaultUserId) {
    await this.ensureUser(userId);
    return clone(this.snapshot.fundingEvents.filter((event) => event.userId === userId));
  }

  async createFundingEvent(entry) {
    this.snapshot.fundingEvents.unshift(entry);
    return clone(entry);
  }

  async listFundingIntents(userId = this.defaultUserId) {
    await this.ensureUser(userId);
    return clone(this.snapshot.fundingIntents.filter((intent) => intent.userId === userId));
  }

  async getFundingIntentById(intentId) {
    return clone(this.snapshot.fundingIntents.find((intent) => intent.id === intentId) || null);
  }

  async getFundingIntentByExternalRef(externalRef) {
    return clone(this.snapshot.fundingIntents.find((intent) => intent.externalRef === externalRef) || null);
  }

  async createFundingIntent(entry) {
    this.snapshot.fundingIntents.unshift(entry);
    return clone(entry);
  }

  async updateFundingIntent(userId, intentId, patch) {
    await this.ensureUser(userId);
    const index = this.snapshot.fundingIntents.findIndex((intent) => intent.userId === userId && intent.id === intentId);

    if (index === -1) return null;

    const next = {
      ...this.snapshot.fundingIntents[index],
      ...patch,
      id: intentId,
      userId,
      updatedAt: new Date().toISOString(),
    };

    this.snapshot.fundingIntents[index] = next;
    return clone(next);
  }

  async createPurchaseAttempt(entry) {
    this.snapshot.purchaseAttempts.unshift(entry);
    return clone(entry);
  }

  async getLatestPurchaseAttemptByItem(userId, itemId) {
    const attempt = this.snapshot.purchaseAttempts.find((entry) => entry.userId === userId && entry.itemId === itemId);
    return clone(attempt || null);
  }

  async findOpenAgentJob(userId, { jobType, itemId = null } = {}) {
    const job = this.snapshot.agentJobs.find((entry) => {
      const isOpen = ['pending', 'claimed', 'retry_scheduled'].includes(entry.state);
      return entry.userId === userId
        && entry.jobType === jobType
        && (itemId === null || entry.itemId === itemId)
        && isOpen;
    });

    return clone(job || null);
  }

  async createAgentJob(entry) {
    this.snapshot.agentJobs.unshift(entry);
    return clone(entry);
  }

  async getProfileByShareSlug(shareSlug) {
    return clone(this.snapshot.profiles.find((profile) => profile.shareSlug === shareSlug) || null);
  }

  async getSnapshot() {
    return clone(this.snapshot);
  }
}
