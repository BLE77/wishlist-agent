import test from 'node:test';
import assert from 'node:assert/strict';

import {
  buildNotificationIntent,
  normalizeNotificationChannels,
  resolveNotificationPolicy,
} from '../src/lib/notification.js';

test('resolveNotificationPolicy defaults to XMTP and in-app when no explicit provider is configured', () => {
  const policy = resolveNotificationPolicy({});

  assert.deepEqual(policy.purchaseChannels, ['xmtp', 'in_app']);
  assert.deepEqual(policy.fundingChannels, ['xmtp', 'in_app']);
  assert.deepEqual(policy.giftChannels, ['xmtp', 'in_app']);
});

test('resolveNotificationPolicy respects API-style shared channel preferences and primary channel', () => {
  const policy = resolveNotificationPolicy({
    notificationPreferences: {
      enabled: true,
      funding: true,
      purchase: true,
      itemStatus: true,
      primaryChannel: 'sms',
      phoneNumber: '+15555550123',
      channels: {
        inApp: true,
        xmtp: false,
        sms: true,
        push: false,
      },
    },
  });

  assert.deepEqual(policy.purchaseChannels, ['sms', 'in_app']);
  assert.deepEqual(policy.fundingChannels, ['sms', 'in_app']);
});

test('resolveNotificationPolicy returns no channels when notifications are disabled for that event', () => {
  const policy = resolveNotificationPolicy({
    notificationPreferences: {
      enabled: false,
      channels: {
        inApp: true,
        xmtp: true,
      },
    },
  });

  assert.deepEqual(policy.purchaseChannels, []);
  assert.deepEqual(policy.fundingChannels, []);
  assert.deepEqual(policy.giftChannels, []);
});

test('normalizeNotificationChannels removes unsupported entries and normalizes aliases', () => {
  const channels = normalizeNotificationChannels(['push', 'XMTP', 'in-app', 'email', 'sms']);

  assert.deepEqual(channels, ['push', 'xmtp', 'in_app', 'sms']);
});

test('buildNotificationIntent stores the normalized channels and metadata', () => {
  const intent = buildNotificationIntent({
    userId: 'demo-user',
    kind: 'purchase',
    eventType: 'purchase_succeeded',
    title: 'Wishlist purchase completed',
    message: 'Blue Jeans was purchased.',
    channels: ['push', 'xmtp'],
    metadata: { source: 'test' },
  });

  assert.equal(intent.userId, 'demo-user');
  assert.equal(intent.kind, 'purchase');
  assert.equal(intent.eventType, 'purchase_succeeded');
  assert.deepEqual(intent.channels, ['push', 'xmtp']);
  assert.equal(intent.metadata.source, 'test');
  assert.match(intent.id, /^notif-/);
});
