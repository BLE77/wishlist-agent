import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';

import { createDefaultSnapshot } from './defaults.js';
import { MemoryStorage } from './memory-storage.js';

export class FileStorage extends MemoryStorage {
  constructor({ filePath, snapshot = createDefaultSnapshot(), defaultUserId } = {}) {
    super({ snapshot, defaultUserId });
    this.filePath = filePath;
    this.backend = 'file';
  }

  async initialize() {
    try {
      const content = await readFile(this.filePath, 'utf8');
      this.snapshot = JSON.parse(content);
    } catch {
      await this.persist();
    }

    await super.initialize();
    return this;
  }

  async persist() {
    await mkdir(dirname(this.filePath), { recursive: true });
    await writeFile(this.filePath, JSON.stringify(this.snapshot, null, 2), 'utf8');
  }

  async ensureUser(userId = this.defaultUserId) {
    const existing = this.snapshot.users.find((user) => user.id === userId);
    const result = await super.ensureUser(userId);

    if (!existing) {
      await this.persist();
    }

    return result;
  }

  async upsertProfile(userId, patch) {
    const result = await super.upsertProfile(userId, patch);
    await this.persist();
    return result;
  }

  async upsertWalletContext(userId, patch) {
    const result = await super.upsertWalletContext(userId, patch);
    await this.persist();
    return result;
  }

  async createWishlistItem(userId, item) {
    const result = await super.createWishlistItem(userId, item);
    await this.persist();
    return result;
  }

  async updateWishlistItem(userId, itemId, patch) {
    const result = await super.updateWishlistItem(userId, itemId, patch);
    await this.persist();
    return result;
  }

  async createAuditLog(entry) {
    const result = await super.createAuditLog(entry);
    await this.persist();
    return result;
  }

  async createFundingEvent(entry) {
    const result = await super.createFundingEvent(entry);
    await this.persist();
    return result;
  }

  async createFundingIntent(entry) {
    const result = await super.createFundingIntent(entry);
    await this.persist();
    return result;
  }

  async updateFundingIntent(userId, intentId, patch) {
    const result = await super.updateFundingIntent(userId, intentId, patch);
    await this.persist();
    return result;
  }

  async createPurchaseAttempt(entry) {
    const result = await super.createPurchaseAttempt(entry);
    await this.persist();
    return result;
  }

  async createAgentJob(entry) {
    const result = await super.createAgentJob(entry);
    await this.persist();
    return result;
  }
}
