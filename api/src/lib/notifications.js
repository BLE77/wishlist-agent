const XMTP_ADDRESS_RE = /^0x[a-fA-F0-9]{40}$/;
const XMTP_INBOX_ID_RE = /^[a-zA-Z0-9:_-]{6,128}$/;
const E164_PHONE_RE = /^\+[1-9]\d{7,14}$/;

function toOptionalString(value, { lowercase = false } = {}) {
  if (value === undefined || value === null) return null;
  const normalized = String(value).trim();
  if (!normalized) return null;
  return lowercase ? normalized.toLowerCase() : normalized;
}

function toBoolean(value, fallback = false) {
  if (value === undefined || value === null || value === '') return fallback;
  if (typeof value === 'boolean') return value;
  const normalized = String(value).trim().toLowerCase();
  if (['1', 'true', 'yes', 'on', 'enabled'].includes(normalized)) return true;
  if (['0', 'false', 'no', 'off', 'disabled'].includes(normalized)) return false;
  return fallback;
}

function buildChannelStatus({
  enabled,
  modeled = true,
  configured = false,
  live = false,
  ready = false,
  recipient = null,
  reason = null,
}) {
  return {
    enabled,
    modeled,
    configured,
    live,
    ready,
    recipient,
    reason,
  };
}

export function normalizeNotificationPreferences(preferences = {}) {
  const channels = preferences.channels || {};

  return {
    ...preferences,
    channels: {
      inApp: channels.inApp ?? channels.in_app ?? preferences.inAppEnabled ?? true,
      xmtp: channels.xmtp ?? false,
      sms: channels.sms ?? preferences.smsEnabled ?? false,
      push: channels.push ?? preferences.pushEnabled ?? false,
    },
    xmtpAddress: toOptionalString(preferences.xmtpAddress, { lowercase: true }),
    xmtpInboxId: toOptionalString(preferences.xmtpInboxId),
    phoneNumber: toOptionalString(preferences.phoneNumber),
  };
}

export function validateNotificationPreferences(preferences = {}) {
  const normalized = normalizeNotificationPreferences(preferences);
  const errors = [];

  if (normalized.xmtpAddress && !XMTP_ADDRESS_RE.test(normalized.xmtpAddress)) {
    errors.push({
      field: 'notificationPreferences.xmtpAddress',
      message: 'XMTP wallet address must be a 0x-prefixed 40-byte hex address',
    });
  }

  if (normalized.xmtpInboxId && !XMTP_INBOX_ID_RE.test(normalized.xmtpInboxId)) {
    errors.push({
      field: 'notificationPreferences.xmtpInboxId',
      message: 'XMTP inbox ID must be 6-128 characters using letters, numbers, colon, underscore, or hyphen',
    });
  }

  if ((normalized.channels.sms || normalized.primaryChannel === 'sms') && normalized.phoneNumber && !E164_PHONE_RE.test(normalized.phoneNumber)) {
    errors.push({
      field: 'notificationPreferences.phoneNumber',
      message: 'SMS phone number must use E.164 format like +15555550123',
    });
  }

  return {
    valid: errors.length === 0,
    errors,
    normalized,
  };
}

export function buildNotificationStatus({ preferences = {}, env = process.env } = {}) {
  const normalized = normalizeNotificationPreferences(preferences);
  const validation = validateNotificationPreferences(normalized);
  const xmtpConfigured = Boolean(env.XMTP_WALLET_KEY && env.XMTP_DB_ENCRYPTION_KEY);
  const xmtpLive = toBoolean(env.XMTP_ENABLED, false) && xmtpConfigured;
  const smsConfigured = Boolean(env.TWILIO_ACCOUNT_SID && env.TWILIO_AUTH_TOKEN && env.TWILIO_FROM_NUMBER);
  const smsLive = toBoolean(env.SMS_NOTIFICATIONS_ENABLED ?? env.SMS_ENABLED, false) && smsConfigured;
  const pushConfigured = Boolean(env.PUSH_VAPID_PUBLIC_KEY || env.WEB_PUSH_PUBLIC_KEY);
  const pushLive = toBoolean(env.PUSH_NOTIFICATIONS_ENABLED ?? env.PUSH_ENABLED, false) && pushConfigured;
  const xmtpRecipientValid = Boolean(
    (normalized.xmtpAddress && XMTP_ADDRESS_RE.test(normalized.xmtpAddress))
    || (normalized.xmtpInboxId && XMTP_INBOX_ID_RE.test(normalized.xmtpInboxId)),
  );
  const smsRecipientValid = !normalized.phoneNumber || E164_PHONE_RE.test(normalized.phoneNumber);
  const notificationsEnabled = normalized.enabled ?? true;

  const channels = {
    inApp: buildChannelStatus({
      enabled: Boolean(normalized.channels.inApp),
      configured: true,
      live: true,
      ready: Boolean(notificationsEnabled && normalized.channels.inApp),
      reason: 'always_available',
    }),
    xmtp: buildChannelStatus({
      enabled: Boolean(normalized.channels.xmtp),
      configured: xmtpConfigured,
      live: xmtpLive,
      ready: Boolean(notificationsEnabled && normalized.channels.xmtp && xmtpLive && xmtpRecipientValid),
      recipient: {
        addressStored: Boolean(normalized.xmtpAddress),
        inboxIdStored: Boolean(normalized.xmtpInboxId),
        valid: xmtpRecipientValid,
      },
      reason: !normalized.channels.xmtp
        ? 'disabled_in_preferences'
        : !xmtpConfigured
          ? 'integration_not_configured'
          : !xmtpLive
            ? 'integration_not_enabled'
            : !xmtpRecipientValid
              ? 'recipient_not_ready'
              : 'ready',
    }),
    sms: buildChannelStatus({
      enabled: Boolean(normalized.channels.sms),
      configured: smsConfigured,
      live: smsLive,
      ready: Boolean(notificationsEnabled && normalized.channels.sms && smsLive && smsRecipientValid && normalized.phoneNumber),
      recipient: {
        phoneStored: Boolean(normalized.phoneNumber),
        valid: smsRecipientValid,
      },
      reason: !normalized.channels.sms
        ? 'disabled_in_preferences'
        : !smsConfigured
          ? 'integration_not_configured'
          : !smsLive
            ? 'integration_not_enabled'
            : !normalized.phoneNumber
              ? 'recipient_not_ready'
              : !smsRecipientValid
                ? 'recipient_invalid'
                : 'ready',
    }),
    push: buildChannelStatus({
      enabled: Boolean(normalized.channels.push),
      configured: pushConfigured,
      live: pushLive,
      ready: Boolean(notificationsEnabled && normalized.channels.push && pushLive),
      reason: !normalized.channels.push
        ? 'disabled_in_preferences'
        : !pushConfigured
          ? 'integration_not_configured'
          : !pushLive
            ? 'integration_not_enabled'
            : 'ready',
    }),
  };

  return {
    enabled: notificationsEnabled,
    primaryChannel: normalized.primaryChannel || 'inApp',
    modeledChannels: Object.keys(channels),
    liveChannels: Object.entries(channels)
      .filter(([, status]) => status.live)
      .map(([channel]) => channel),
    readyChannels: Object.entries(channels)
      .filter(([, status]) => status.ready)
      .map(([channel]) => channel),
    channels,
    integrations: {
      xmtp: {
        configured: xmtpConfigured,
        live: xmtpLive,
        enabled: toBoolean(env.XMTP_ENABLED, false),
        environment: env.XMTP_ENV || null,
        walletKeyPresent: Boolean(env.XMTP_WALLET_KEY),
        dbKeyPresent: Boolean(env.XMTP_DB_ENCRYPTION_KEY),
      },
      sms: {
        configured: smsConfigured,
        live: smsLive,
      },
      push: {
        configured: pushConfigured,
        live: pushLive,
      },
    },
    validation: {
      valid: validation.valid,
      errors: validation.errors,
    },
  };
}
