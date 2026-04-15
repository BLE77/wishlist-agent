import test from 'node:test';
import assert from 'node:assert/strict';

import {
  NoopNotificationAdapter,
  XmtpNotificationAdapter,
  resolveNotificationDispatchReadiness,
} from '../src/lib/notificationAdapter.js';

test('resolveNotificationDispatchReadiness reflects env-driven channel readiness', () => {
  const readiness = resolveNotificationDispatchReadiness({
    WORKER_NOTIFICATION_CHANNELS: 'xmtp,in_app,sms,push',
    WORKER_NOTIFICATION_XMTP_ENABLED: '1',
    WORKER_NOTIFICATION_IN_APP_ENABLED: '1',
    WORKER_NOTIFICATION_SMS_ENABLED: '1',
    WORKER_NOTIFICATION_PUSH_ENABLED: '1',
    XMTP_WALLET_KEY: '0x0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
    XMTP_DB_ENCRYPTION_KEY: '0xabcdefabcdefabcdefabcdefabcdefabcdefabcdefabcdefabcdefabcdefabcd',
    TWILIO_ACCOUNT_SID: 'twilio-sid',
    TWILIO_AUTH_TOKEN: 'twilio-auth',
    TWILIO_FROM_NUMBER: '+15555550123',
    PUSH_PROVIDER_KEY: 'push-key',
  });

  assert.equal(readiness.source, 'env');
  assert.deepEqual(readiness.selectedChannels, ['xmtp', 'in_app', 'sms', 'push']);
  assert.deepEqual(readiness.readyChannels, ['xmtp', 'in_app', 'sms', 'push']);
  assert.equal(readiness.readiness.sms.ready, true);
});

test('NoopNotificationAdapter surfaces pending_configuration when no ready channel exists', async () => {
  const adapter = new NoopNotificationAdapter({
    env: {
      WORKER_NOTIFICATION_CHANNELS: 'xmtp,sms',
      WORKER_NOTIFICATION_XMTP_ENABLED: '1',
      WORKER_NOTIFICATION_SMS_ENABLED: '1',
    },
  });

  const result = await adapter.emitNotificationIntent({
    id: 'notif-demo',
    userId: 'demo-user',
    kind: 'purchase',
    eventType: 'purchase_succeeded',
    title: 'Wishlist purchase completed',
    message: 'Blue Jeans was purchased.',
    channels: ['xmtp', 'sms'],
    deliveryState: 'queued',
  });

  assert.equal(result.status, 'pending_configuration');
  assert.deepEqual(result.readyChannels, []);
  assert.equal(result.readiness.selectedChannels.length, 2);
});

test('NoopNotificationAdapter surfaces queued when at least one selected channel is ready', async () => {
  const adapter = new NoopNotificationAdapter({
    env: {
      WORKER_NOTIFICATION_CHANNELS: 'xmtp,in_app',
      WORKER_NOTIFICATION_XMTP_ENABLED: '1',
      WORKER_NOTIFICATION_IN_APP_ENABLED: '1',
      XMTP_WALLET_KEY: '0x0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
      XMTP_DB_ENCRYPTION_KEY: '0xabcdefabcdefabcdefabcdefabcdefabcdefabcdefabcdefabcdefabcdefabcd',
    },
  });

  const result = await adapter.emitNotificationIntent({
    id: 'notif-ready',
    userId: 'demo-user',
    kind: 'funding',
    eventType: 'treasury_funding_reconciled',
    title: 'Treasury updated',
    message: 'A deposit landed.',
    channels: ['xmtp', 'in_app'],
    deliveryState: 'queued',
  });

  assert.equal(result.status, 'queued');
  assert.deepEqual(result.readyChannels, ['xmtp', 'in_app']);
  assert.equal(result.readiness.readiness.xmtp.ready, true);
});

test('XmtpNotificationAdapter delivers through XMTP when recipient inbox is present', async () => {
  const sent = [];
  const adapter = new XmtpNotificationAdapter({
    env: {
      WORKER_NOTIFICATION_CHANNELS: 'xmtp,in_app',
      WORKER_NOTIFICATION_XMTP_ENABLED: '1',
      WORKER_NOTIFICATION_IN_APP_ENABLED: '1',
      XMTP_WALLET_KEY: '0x0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
      XMTP_DB_ENCRYPTION_KEY: '0xabcdefabcdefabcdefabcdefabcdefabcdefabcdefabcdefabcdefabcdefabcd',
    },
    createXmtpClient: async () => ({
      conversations: {
        async createDm(inboxId) {
          return {
            async sendText(text) {
              sent.push({ inboxId, text });
              return 'xmtp-message-1';
            },
          };
        },
      },
    }),
  });

  const result = await adapter.emitNotificationIntent({
    id: 'notif-xmtp',
    userId: 'demo-user',
    kind: 'purchase',
    eventType: 'purchase_succeeded',
    title: 'Wishlist purchase completed',
    message: 'Blue Jeans was purchased.',
    channels: ['xmtp', 'in_app'],
    deliveryState: 'queued',
    metadata: {
      notificationRecipient: {
        xmtpInboxId: 'inbox-demo-1234',
      },
    },
  });

  assert.equal(result.status, 'delivered');
  assert.equal(result.deliveryResults.xmtp.status, 'delivered');
  assert.equal(sent.length, 1);
  assert.equal(sent[0].inboxId, 'inbox-demo-1234');
});

test('XmtpNotificationAdapter prefers secure delivery text for XMTP when present', async () => {
  const sent = [];
  const adapter = new XmtpNotificationAdapter({
    env: {
      WORKER_NOTIFICATION_CHANNELS: 'xmtp',
      WORKER_NOTIFICATION_XMTP_ENABLED: '1',
      XMTP_WALLET_KEY: '0x0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
      XMTP_DB_ENCRYPTION_KEY: '0xabcdefabcdefabcdefabcdefabcdefabcdefabcdefabcdefabcdefabcdefabcd',
    },
    createXmtpClient: async () => ({
      conversations: {
        async createDm(inboxId) {
          return {
            async sendText(text) {
              sent.push({ inboxId, text });
              return 'xmtp-message-secure';
            },
          };
        },
      },
    }),
  });

  const result = await adapter.emitNotificationIntent({
    id: 'notif-xmtp-secure',
    userId: 'demo-user',
    kind: 'purchase',
    eventType: 'gift_card_fallback_procured',
    title: 'Gift card ready',
    message: 'Generic status only.',
    channels: ['xmtp'],
    deliveryState: 'queued',
    metadata: {
      notificationRecipient: {
        xmtpInboxId: 'inbox-demo-secure',
      },
      secureDelivery: {
        xmtpMessage: 'Code: ABCD-1234\nPIN: 7777',
      },
    },
  });

  assert.equal(result.status, 'delivered');
  assert.equal(sent.length, 1);
  assert.equal(sent[0].inboxId, 'inbox-demo-secure');
  assert.match(sent[0].text, /ABCD-1234/);
  assert.doesNotMatch(sent[0].text, /Generic status only/);
});

test('XmtpNotificationAdapter falls back cleanly when xmtp recipient is missing', async () => {
  const adapter = new XmtpNotificationAdapter({
    env: {
      WORKER_NOTIFICATION_CHANNELS: 'xmtp,in_app',
      WORKER_NOTIFICATION_XMTP_ENABLED: '1',
      WORKER_NOTIFICATION_IN_APP_ENABLED: '1',
      XMTP_WALLET_KEY: '0x0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
      XMTP_DB_ENCRYPTION_KEY: '0xabcdefabcdefabcdefabcdefabcdefabcdefabcdefabcdefabcdefabcdefabcd',
    },
    createXmtpClient: async () => {
      throw new Error('should_not_initialize');
    },
  });

  const result = await adapter.emitNotificationIntent({
    id: 'notif-xmtp-missing',
    userId: 'demo-user',
    kind: 'purchase',
    eventType: 'purchase_succeeded',
    title: 'Wishlist purchase completed',
    message: 'Blue Jeans was purchased.',
    channels: ['xmtp', 'in_app'],
    deliveryState: 'queued',
    metadata: {},
  });

  assert.equal(result.status, 'queued');
  assert.equal(result.deliveryResults.xmtp.reason, 'missing_recipient');
});

test('XmtpNotificationAdapter retries client initialization after a transient failure', async () => {
  let attempts = 0;
  const sent = [];
  const adapter = new XmtpNotificationAdapter({
    env: {
      WORKER_NOTIFICATION_CHANNELS: 'xmtp',
      WORKER_NOTIFICATION_XMTP_ENABLED: '1',
      XMTP_WALLET_KEY: '0x0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
      XMTP_DB_ENCRYPTION_KEY: '0xabcdefabcdefabcdefabcdefabcdefabcdefabcdefabcdefabcdefabcdefabcd',
    },
    createXmtpClient: async () => {
      attempts += 1;
      if (attempts === 1) {
        throw new Error('transient_xmtp_boot_failure');
      }

      return {
        conversations: {
          async createDm(inboxId) {
            return {
              async sendText(text) {
                sent.push({ inboxId, text });
                return 'xmtp-message-2';
              },
            };
          },
        },
      };
    },
  });

  const first = await adapter.emitNotificationIntent({
    id: 'notif-xmtp-retry-1',
    userId: 'demo-user',
    kind: 'purchase',
    eventType: 'purchase_succeeded',
    title: 'Wishlist purchase completed',
    message: 'Blue Jeans was purchased.',
    channels: ['xmtp'],
    deliveryState: 'queued',
    metadata: {
      notificationRecipient: {
        xmtpInboxId: 'inbox-demo-retry',
      },
    },
  });

  const second = await adapter.emitNotificationIntent({
    id: 'notif-xmtp-retry-2',
    userId: 'demo-user',
    kind: 'purchase',
    eventType: 'purchase_succeeded',
    title: 'Wishlist purchase completed',
    message: 'Blue Jeans was purchased.',
    channels: ['xmtp'],
    deliveryState: 'queued',
    metadata: {
      notificationRecipient: {
        xmtpInboxId: 'inbox-demo-retry',
      },
    },
  });

  assert.equal(first.status, 'delivery_failed');
  assert.equal(second.status, 'delivered');
  assert.equal(attempts, 2);
  assert.equal(sent.length, 1);
});
