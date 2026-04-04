import { randomUUID } from 'node:crypto';

function clone(value) {
  return structuredClone(value);
}

export class MemoryWorkerRepository {
  constructor(seed = {}) {
    this.profile = clone(seed.profile ?? {});
    this.walletContext = clone(seed.walletContext ?? {});
    this.items = clone(seed.items ?? []);
    this.fundingEvents = clone(seed.fundingEvents ?? []);
    this.auditLogs = clone(seed.auditLogs ?? []);
    this.purchaseAttempts = clone(seed.purchaseAttempts ?? []);
    this.jobs = clone(seed.jobs ?? []);
  }

  async initialize() {
    return this;
  }

  async close() {}

  async claimDueJobs({ workerId, now, limit }) {
    const dueJobs = this.jobs
      .filter((job) => ['pending', 'retry_scheduled'].includes(job.state) && new Date(job.runAt ?? now).getTime() <= now.getTime())
      .sort((left, right) => new Date(left.runAt ?? 0).getTime() - new Date(right.runAt ?? 0).getTime())
      .slice(0, limit);

    dueJobs.forEach((job) => {
      job.state = 'claimed';
      job.lockedBy = workerId;
      job.lockedAt = now.toISOString();
      job.updatedAt = now.toISOString();
    });

    return clone(dueJobs);
  }

  async hasOpenJob({ userId, jobType, itemId = null }) {
    return this.jobs.some((job) => {
      const isOpen = ['pending', 'claimed', 'retry_scheduled'].includes(job.state);
      return job.userId === userId
        && job.jobType === jobType
        && (itemId === null || job.itemId === itemId)
        && isOpen;
    });
  }

  async loadUserRuntime(userId) {
    return {
      profile: this.profile.userId === userId ? clone(this.profile) : null,
      walletContext: this.walletContext.userId === userId ? clone(this.walletContext) : null,
      items: this.items.filter((item) => item.userId === userId).map(clone),
      fundingEvents: this.fundingEvents.filter((event) => event.userId === userId).map(clone),
      auditLogs: this.auditLogs.filter((log) => log.userId === userId).map(clone),
      purchaseAttempts: this.purchaseAttempts.filter((attempt) => attempt.userId === userId).map(clone),
    };
  }

  async getWalletContext(userId) {
    return this.walletContext.userId === userId ? clone(this.walletContext) : null;
  }

  async listWalletContexts() {
    return this.walletContext?.userId ? [clone(this.walletContext)] : [];
  }

  async updateWalletContext(userId, patch) {
    if (this.walletContext.userId !== userId) return null;
    Object.assign(this.walletContext, clone(patch), { updatedAt: new Date().toISOString() });
    return clone(this.walletContext);
  }

  async getWishlistItem({ userId, itemId }) {
    const item = this.items.find((entry) => entry.userId === userId && entry.id === itemId);
    return item ? clone(item) : null;
  }

  async updateWishlistItem({ userId, itemId, patch }) {
    const item = this.items.find((entry) => entry.userId === userId && entry.id === itemId);
    if (!item) return null;
    Object.assign(item, clone(patch), { updatedAt: new Date().toISOString() });
    return clone(item);
  }

  async createPurchaseAttempt(payload) {
    const record = {
      id: payload.id ?? randomUUID(),
      createdAt: new Date().toISOString(),
      state: 'queued',
      ...clone(payload),
    };
    this.purchaseAttempts.unshift(record);
    return clone(record);
  }

  async updatePurchaseAttempt(attemptId, patch) {
    const attempt = this.purchaseAttempts.find((entry) => entry.id === attemptId);
    if (!attempt) return null;
    Object.assign(attempt, clone(patch), { updatedAt: new Date().toISOString() });
    return clone(attempt);
  }

  async listFundingEvents() {
    return clone(this.fundingEvents);
  }

  async createFundingEvent(payload) {
    const record = {
      id: payload.id ?? randomUUID(),
      createdAt: new Date().toISOString(),
      ...clone(payload),
    };
    this.fundingEvents.unshift(record);
    return clone(record);
  }

  async appendAuditLog(payload) {
    this.auditLogs.unshift({
      id: payload.id ?? randomUUID(),
      createdAt: new Date().toISOString(),
      ...clone(payload),
    });
  }

  async enqueueJob(payload) {
    this.jobs.push({
      id: payload.id ?? randomUUID(),
      state: 'pending',
      attempts: payload.attempts ?? 0,
      runAt: payload.runAt ?? new Date().toISOString(),
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      ...clone(payload),
    });
  }

  async completeJob(jobId, result = {}) {
    const job = this.jobs.find((entry) => entry.id === jobId);
    if (!job) return;
    Object.assign(job, {
      state: 'completed',
      result,
      updatedAt: new Date().toISOString(),
    });
  }

  async failJob(jobId, result = {}, nextRunAt = null) {
    const job = this.jobs.find((entry) => entry.id === jobId);
    if (!job) return;

    Object.assign(job, {
      state: nextRunAt ? 'retry_scheduled' : 'failed',
      result,
      attempts: Number(job.attempts ?? 0) + 1,
      runAt: nextRunAt ?? job.runAt,
      updatedAt: new Date().toISOString(),
    });
  }

  async markItemStatus(itemId, status, patch = {}) {
    const item = this.items.find((entry) => entry.id === itemId);
    if (!item) return null;
    Object.assign(item, clone(patch), {
      status,
      updatedAt: new Date().toISOString(),
    });
    return clone(item);
  }

  snapshot() {
    return clone({
      profile: this.profile,
      walletContext: this.walletContext,
      items: this.items,
      fundingEvents: this.fundingEvents,
      auditLogs: this.auditLogs,
      purchaseAttempts: this.purchaseAttempts,
      jobs: this.jobs,
    });
  }
}
