function coerceObject(value) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
}

function pick(...values) {
  for (const value of values) {
    if (value !== undefined && value !== null && value !== '') {
      return value;
    }
  }

  return null;
}

export function verifyAlliumWebhook({ env = process.env, headers = {} }) {
  const expected = env.ALLIUM_WEBHOOK_SECRET || null;
  if (!expected) {
    return {
      enforced: false,
      valid: true,
      reason: 'no_webhook_secret_configured',
    };
  }

  const provided = headers['x-allium-webhook-secret']
    || headers['x-webhook-secret']
    || headers['authorization']
    || null;

  if (!provided) {
    return {
      enforced: true,
      valid: false,
      reason: 'missing_webhook_secret',
    };
  }

  const normalized = provided.startsWith('Bearer ') ? provided.slice(7) : provided;

  return {
    enforced: true,
    valid: normalized === expected,
    reason: normalized === expected ? 'verified' : 'secret_mismatch',
  };
}

export function parseAlliumWebhookPayload(payload = {}) {
  const body = coerceObject(payload);
  const data = coerceObject(body.data);
  const attrs = coerceObject(data.attributes);
  const metadata = {
    ...coerceObject(body.metadata),
    ...coerceObject(data.metadata),
    ...coerceObject(attrs.metadata),
  };

  const eventType = pick(body.type, body.eventType, body.event, data.type, data.eventType, attrs.type) || 'unknown';
  const normalizedEventType = String(eventType).toLowerCase();

  return {
    eventType,
    normalizedEventType,
    isDepositEvent: /(deposit|fund|credit|balance)/.test(normalizedEventType),
    userId: pick(body.userId, data.userId, attrs.userId, body.user_id, data.user_id, attrs.user_id, metadata.userId, metadata.user_id),
    fundingIntentId: pick(
      body.fundingIntentId,
      data.fundingIntentId,
      attrs.fundingIntentId,
      body.funding_intent_id,
      data.funding_intent_id,
      attrs.funding_intent_id,
      metadata.fundingIntentId,
      metadata.funding_intent_id,
    ),
    externalRef: pick(body.externalRef, data.externalRef, attrs.externalRef, body.external_ref, data.external_ref, attrs.external_ref, metadata.externalRef, metadata.external_ref),
    itemId: pick(body.itemId, data.itemId, attrs.itemId, body.item_id, data.item_id, attrs.item_id, metadata.itemId, metadata.item_id),
    amount: pick(body.amount, data.amount, attrs.amount, body.delta, data.delta, attrs.delta, metadata.amount),
    detectedBalance: pick(
      body.detectedBalance,
      data.detectedBalance,
      attrs.detectedBalance,
      body.detected_balance,
      data.detected_balance,
      attrs.detected_balance,
      body.balance,
      data.balance,
      attrs.balance,
      body.newBalance,
      data.newBalance,
      attrs.newBalance,
    ),
    txHash: pick(
      body.txHash,
      data.txHash,
      attrs.txHash,
      body.tx_hash,
      data.tx_hash,
      attrs.tx_hash,
      body.transactionHash,
      data.transactionHash,
      attrs.transactionHash,
      body.signature,
      data.signature,
      attrs.signature,
    ),
    fundingAddress: pick(
      body.fundingAddress,
      data.fundingAddress,
      attrs.fundingAddress,
      body.funding_address,
      data.funding_address,
      attrs.funding_address,
      body.walletAddress,
      data.walletAddress,
      attrs.walletAddress,
      body.wallet_address,
      data.wallet_address,
      attrs.wallet_address,
      body.toAddress,
      data.toAddress,
      attrs.toAddress,
      body.to_address,
      data.to_address,
      attrs.to_address,
      metadata.fundingAddress,
      metadata.walletAddress,
    ),
    createdAt: pick(body.createdAt, data.createdAt, attrs.createdAt, body.timestamp, data.timestamp, attrs.timestamp),
    provider: 'allium',
    metadata,
    raw: body,
  };
}
