import { randomUUID } from 'node:crypto';

export const SUPPORTED_NOTIFICATION_CHANNELS = ['xmtp', 'in_app', 'sms', 'push'];
const CHANNEL_ALIASES = new Map([
  ['xmtp', 'xmtp'],
  ['xmpp', 'xmtp'],
  ['in-app', 'in_app'],
  ['inapp', 'in_app'],
  ['in app', 'in_app'],
  ['in_app', 'in_app'],
  ['sms', 'sms'],
  ['push', 'push'],
]);

const DEFAULT_ACTIVE_CHANNELS = ['xmtp', 'in_app'];

function normalizeChannelValue(value) {
  if (value === null || value === undefined) return null;
  const key = String(value).trim().toLowerCase();
  return CHANNEL_ALIASES.get(key) || null;
}

function dedupeChannels(channels = []) {
  const seen = new Set();
  const normalized = [];

  for (const channel of channels) {
    const next = normalizeChannelValue(channel);
    if (!next || seen.has(next)) continue;
    seen.add(next);
    normalized.push(next);
  }

  return normalized;
}

export function normalizeNotificationChannels(value, fallback = DEFAULT_ACTIVE_CHANNELS) {
  const next = Array.isArray(value) ? value : value ? [value] : [];
  const normalized = dedupeChannels(next);

  if (!normalized.length) {
    return dedupeChannels(fallback);
  }

  return normalized;
}

function resolveChannelSet(preferences = {}, key, legacyKey) {
  const channelConfig = preferences.notificationChannels ?? {};
  const sharedChannelConfig = preferences.channels ?? {};
  const hasSharedChannelConfig = Object.keys(sharedChannelConfig).length > 0;
  const enabledByEvent = preferences[key] ?? preferences.enabled ?? true;
  if (!enabledByEvent) {
    return [];
  }

  const directValue = channelConfig[key]
    ?? preferences[`${key}Channels`]
    ?? preferences[`${key}Channel`]
    ?? preferences[legacyKey]
    ?? null;

  if (Array.isArray(directValue) || typeof directValue === 'string') {
    return normalizeNotificationChannels(directValue);
  }

  const preferred = normalizeChannelValue(preferences.primaryChannel);
  const derived = SUPPORTED_NOTIFICATION_CHANNELS.filter((channel) => {
    if (channel === 'in_app') return sharedChannelConfig.inApp ?? sharedChannelConfig.in_app ?? preferences.inAppEnabled ?? true;
    if (channel === 'xmtp') {
      return sharedChannelConfig.xmtp
        ?? (hasSharedChannelConfig ? false : true)
        ?? Boolean(preferences.xmtpAddress || preferences.xmtpInboxId);
    }
    if (channel === 'sms') return sharedChannelConfig.sms ?? preferences.smsEnabled ?? Boolean(preferences.phoneNumber);
    if (channel === 'push') return sharedChannelConfig.push ?? preferences.pushEnabled ?? false;
    return false;
  });

  if (preferred && derived.includes(preferred)) {
    return [preferred, ...derived.filter((channel) => channel !== preferred)];
  }

  return dedupeChannels(derived.length ? derived : DEFAULT_ACTIVE_CHANNELS);
}

export function resolveNotificationPolicy(profile = {}) {
  const preferences = profile.notificationPreferences ?? {};
  const fundingChannels = resolveChannelSet(preferences, 'funding', 'fundingChannel');
  const purchaseChannels = resolveChannelSet(preferences, 'purchase', 'purchaseChannel');
  const giftChannels = resolveChannelSet(preferences, 'gift', 'giftChannel');

  return {
    surpriseMode: Boolean(preferences.surpriseMode),
    fundingChannels,
    purchaseChannels,
    giftChannels,
    primaryFundingChannel: fundingChannels[0] ?? null,
    primaryPurchaseChannel: purchaseChannels[0] ?? null,
    primaryGiftChannel: giftChannels[0] ?? null,
  };
}

export function describeNotificationChannels(channels = []) {
  const normalized = Array.isArray(channels) ? normalizeNotificationChannels(channels, []) : [];
  return normalized.length ? normalized.join(' > ') : 'no_delivery_channel';
}

export function buildNotificationIntent({
  userId,
  kind,
  eventType,
  title,
  message,
  channels,
  deliveryState = 'queued',
  itemId = null,
  jobId = null,
  purchaseAttemptId = null,
  walletScope = null,
  metadata = {},
  createdAt = new Date().toISOString(),
}) {
  return {
    id: `notif-${randomUUID()}`,
    userId,
    kind,
    eventType,
    title,
    message,
    channels: Array.isArray(channels)
      ? normalizeNotificationChannels(channels, [])
      : normalizeNotificationChannels(channels),
    deliveryState,
    itemId,
    jobId,
    purchaseAttemptId,
    walletScope,
    metadata,
    createdAt,
  };
}
