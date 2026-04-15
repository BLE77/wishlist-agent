import { SUPPORTED_NOTIFICATION_CHANNELS } from './notification.js';

function parseBool(value, fallback = false) {
  if (value === null || value === undefined) return fallback;
  const normalized = String(value).trim().toLowerCase();
  if (['1', 'true', 'yes', 'on'].includes(normalized)) return true;
  if (['0', 'false', 'no', 'off'].includes(normalized)) return false;
  return fallback;
}

function parseChannels(value = '') {
  return String(value)
    .split(',')
    .map((entry) => entry.trim().toLowerCase())
    .filter(Boolean);
}

function uniqueChannels(channels = []) {
  const seen = new Set();
  const next = [];

  for (const channel of channels) {
    const normalized = SUPPORTED_NOTIFICATION_CHANNELS.includes(channel) ? channel : null;
    if (!normalized || seen.has(normalized)) continue;
    seen.add(normalized);
    next.push(normalized);
  }

  return next;
}

function hasAnyEnv(env, keys = []) {
  return keys.some((key) => Boolean(String(env[key] ?? '').trim()));
}

function normalizeHex(value) {
  const raw = String(value ?? '').trim();
  if (!raw) return null;
  return raw.startsWith('0x') ? raw.toLowerCase() : `0x${raw.toLowerCase()}`;
}

function parseXmtpEnvironment(value) {
  const normalized = String(value ?? '').trim().toLowerCase();
  if (['production', 'mainnet'].includes(normalized)) return 'production';
  if (['dev', 'testnet', 'testnet-dev', 'testnet-staging', 'local'].includes(normalized)) return normalized;
  return 'dev';
}

function toXmtpRecipient(intent = {}) {
  const recipient = intent.metadata?.notificationRecipient ?? {};
  const inboxId = String(recipient.xmtpInboxId ?? '').trim() || null;
  const address = normalizeHex(recipient.xmtpAddress);
  return {
    inboxId,
    address,
  };
}

function buildXmtpMessage(intent = {}) {
  const secureMessage = String(intent.metadata?.secureDelivery?.xmtpMessage ?? '').trim();
  if (secureMessage) return secureMessage;

  const title = String(intent.title ?? '').trim();
  const message = String(intent.message ?? '').trim();
  return [title, message].filter(Boolean).join('\n\n') || 'WANT! update';
}

export function resolveNotificationDispatchReadiness(env = process.env) {
  const explicitChannels = uniqueChannels(parseChannels(env.WORKER_NOTIFICATION_CHANNELS));
  const allowInApp = parseBool(env.WORKER_NOTIFICATION_IN_APP_ENABLED, true);
  const allowXmtp = parseBool(env.WORKER_NOTIFICATION_XMTP_ENABLED, true);
  const allowSms = parseBool(env.WORKER_NOTIFICATION_SMS_ENABLED, false);
  const allowPush = parseBool(env.WORKER_NOTIFICATION_PUSH_ENABLED, false);

  const readiness = {
    xmtp: {
      ready: allowXmtp && hasAnyEnv(env, ['XMTP_WALLET_KEY', 'XMTP_DB_ENCRYPTION_KEY']),
      details: {
        environment: parseXmtpEnvironment(env.XMTP_ENV),
        walletKeyConfigured: Boolean(normalizeHex(env.XMTP_WALLET_KEY)),
        dbEncryptionKeyConfigured: Boolean(normalizeHex(env.XMTP_DB_ENCRYPTION_KEY)),
        dbPath: env.XMTP_DB_PATH ?? null,
      },
    },
    in_app: {
      ready: allowInApp && parseBool(env.WORKER_IN_APP_NOTIFICATIONS, true),
      details: {
        enabled: parseBool(env.WORKER_IN_APP_NOTIFICATIONS, true),
      },
    },
    sms: {
      ready: allowSms && hasAnyEnv(env, ['TWILIO_ACCOUNT_SID', 'TWILIO_AUTH_TOKEN', 'TWILIO_FROM_NUMBER', 'SMS_FROM_NUMBER']),
      details: {
        provider: env.SMS_PROVIDER ?? 'twilio',
        phoneConfigured: hasAnyEnv(env, ['TWILIO_FROM_NUMBER', 'SMS_FROM_NUMBER']),
        accountConfigured: hasAnyEnv(env, ['TWILIO_ACCOUNT_SID', 'TWILIO_AUTH_TOKEN']),
      },
    },
    push: {
      ready: allowPush && hasAnyEnv(env, ['PUSH_PROVIDER_KEY', 'EXPO_ACCESS_TOKEN', 'WEB_PUSH_VAPID_PUBLIC_KEY']),
      details: {
        provider: env.PUSH_PROVIDER ?? 'push',
        providerKeyConfigured: hasAnyEnv(env, ['PUSH_PROVIDER_KEY', 'EXPO_ACCESS_TOKEN', 'WEB_PUSH_VAPID_PUBLIC_KEY']),
      },
    },
  };

  const readyChannels = SUPPORTED_NOTIFICATION_CHANNELS.filter((channel) => readiness[channel]?.ready);

  if (explicitChannels.length) {
    return {
      source: 'env',
      readiness,
      readyChannels: explicitChannels.filter((channel) => readiness[channel]?.ready),
      selectedChannels: explicitChannels,
      configured: explicitChannels.length > 0,
    };
  }

  return {
    source: 'auto',
    readiness,
    readyChannels,
    selectedChannels: readyChannels,
    configured: readyChannels.length > 0,
  };
}

export class NoopNotificationAdapter {
  constructor({ env = process.env } = {}) {
    this.env = env;
    this.readiness = resolveNotificationDispatchReadiness(env);
  }

  getReadiness() {
    return {
      ...this.readiness,
      readiness: {
        xmtp: { ...this.readiness.readiness.xmtp, details: { ...this.readiness.readiness.xmtp.details } },
        in_app: { ...this.readiness.readiness.in_app, details: { ...this.readiness.readiness.in_app.details } },
        sms: { ...this.readiness.readiness.sms, details: { ...this.readiness.readiness.sms.details } },
        push: { ...this.readiness.readiness.push, details: { ...this.readiness.readiness.push.details } },
      },
      readyChannels: [...this.readiness.readyChannels],
      selectedChannels: [...this.readiness.selectedChannels],
    };
  }

  async emitNotificationIntent(intent) {
    const readiness = this.getReadiness();
    const selectedChannels = Array.isArray(intent.channels) ? [...intent.channels] : [];
    const readySelectedChannels = selectedChannels.filter((channel) => readiness.readiness[channel]?.ready);

    return {
      status: intent.deliveryState === 'suppressed'
        ? 'suppressed'
        : readySelectedChannels.length > 0
          ? 'queued'
          : 'pending_configuration',
      deliveryState: intent.deliveryState,
      intentId: intent.id,
      channels: selectedChannels,
      selectedChannels,
      readyChannels: readySelectedChannels,
      readiness,
    };
  }
}

export class XmtpNotificationAdapter extends NoopNotificationAdapter {
  constructor({ env = process.env, createXmtpClient = null } = {}) {
    super({ env });
    this.createXmtpClient = createXmtpClient;
    this.clientPromise = null;
    this.xmtpIdentifierKind = null;
  }

  async getOrCreateXmtpClient() {
    if (!this.clientPromise) {
      const pendingClient = (async () => {
        if (this.createXmtpClient) {
          return this.createXmtpClient();
        }

        const [{ Client, IdentifierKind }, { secp256k1 }, { keccak_256 }] = await Promise.all([
          import('@xmtp/node-sdk'),
          import('@noble/curves/secp256k1'),
          import('@noble/hashes/sha3'),
        ]);
        this.xmtpIdentifierKind = IdentifierKind;

        const privateKeyHex = normalizeHex(this.env.XMTP_WALLET_KEY);
        const dbEncryptionKey = normalizeHex(this.env.XMTP_DB_ENCRYPTION_KEY);
        if (!privateKeyHex || !dbEncryptionKey) {
          throw new Error('XMTP sender credentials are not configured');
        }

        const privateKey = secp256k1.utils.hexToBytes(privateKeyHex.slice(2));
        const publicKey = secp256k1.getPublicKey(privateKey, false);
        const addressBytes = keccak_256(publicKey.slice(1)).slice(-20);
        const address = `0x${Array.from(addressBytes, (byte) => byte.toString(16).padStart(2, '0')).join('')}`;
        const signer = {
          type: 'EOA',
          getIdentifier: () => ({
            identifier: address.toLowerCase(),
            identifierKind: IdentifierKind.Ethereum,
          }),
          signMessage: async (message) => {
            const prefix = `\x19Ethereum Signed Message:\n${message.length}`;
            const hash = keccak_256(new TextEncoder().encode(prefix + message));
            const signature = secp256k1.sign(hash, privateKey);
            return new Uint8Array([...signature.toCompactRawBytes(), signature.recovery + 27]);
          },
        };

        return Client.create(signer, {
          env: parseXmtpEnvironment(this.env.XMTP_ENV),
          dbEncryptionKey,
          dbPath: this.env.XMTP_DB_PATH || '/data/xmtp/notifications.db3',
        });
      })();
      this.clientPromise = pendingClient.catch((error) => {
        this.clientPromise = null;
        throw error;
      });
    }

    return this.clientPromise;
  }

  async emitNotificationIntent(intent) {
    const base = await super.emitNotificationIntent(intent);
    if (intent.deliveryState === 'suppressed') {
      return base;
    }

    const selectedChannels = Array.isArray(intent.channels) ? [...intent.channels] : [];
    if (!selectedChannels.includes('xmtp') || !base.readiness.readiness.xmtp?.ready) {
      return base;
    }

    const recipient = toXmtpRecipient(intent);
    if (!recipient.inboxId && !recipient.address) {
      return {
        ...base,
        status: base.readyChannels.length > 0 ? base.status : 'pending_configuration',
        deliveryResults: {
          xmtp: {
            status: 'skipped',
            reason: 'missing_recipient',
          },
        },
      };
    }

    try {
      const client = await this.getOrCreateXmtpClient();
      const conversation = recipient.inboxId
        ? await client.conversations.createDm(recipient.inboxId)
        : await client.conversations.createDmWithIdentifier({
            identifier: recipient.address,
            identifierKind: this.xmtpIdentifierKind?.Ethereum ?? 'Ethereum',
          });
      const messageId = await conversation.sendText(buildXmtpMessage(intent));

      return {
        ...base,
        status: 'delivered',
        deliveryState: 'delivered',
        readyChannels: Array.from(new Set([...base.readyChannels, 'xmtp'])),
        deliveryResults: {
          xmtp: {
            status: 'delivered',
            messageId,
            recipient,
          },
        },
      };
    } catch (error) {
      return {
        ...base,
        status: base.readyChannels.filter((channel) => channel !== 'xmtp').length > 0 ? base.status : 'delivery_failed',
        deliveryResults: {
          xmtp: {
            status: 'failed',
            reason: 'xmtp_delivery_failed',
            error: error.message,
            recipient,
          },
        },
      };
    }
  }
}

export function createNotificationAdapterFromEnv(env = process.env) {
  return new XmtpNotificationAdapter({ env });
}
