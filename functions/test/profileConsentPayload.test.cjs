'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  buildConsentGetPayload,
  getLiveActivityPushTokenForConsent,
} = require('../profileConsentPayload');

test('testProfile reflects only authoritative stored booleans and preserves unknown/conflicting values', () => {
  for (const [entity, expected] of [
    [{ testProfile: true }, true],
    [{ testProfile: false }, false],
    [{ 'xdm:testProfile': true }, true],
    [{ testProfile: true, 'xdm:testProfile': false }, null],
    [{ testProfile: 'true' }, null],
    [{ identityMap: { ECID: [{ id: '12345678901234567890123456789012345678' }] } }, null],
  ]) {
    assert.equal(buildConsentGetPayload('demo@example.com', { profile: { entity } }).testProfile, expected);
  }
});

test('getLiveActivityPushTokenForConsent reads liveActivityPushNotificationDetails.0.token', () => {
  const entity = {
    liveActivityPushNotificationDetails: [
      { token: '80591d31bfd981b80ce6fd88678fd382d6b75d95dd9' },
    ],
  };

  assert.equal(
    getLiveActivityPushTokenForConsent(entity, {}, null),
    '80591d31bfd981b80ce6fd88678fd382d6b75d95dd9',
  );
});

test('getLiveActivityPushTokenForConsent finds a nested flattened token', () => {
  const entity = {
    attributes: {
      mobileMessaging: {
        liveActivityPushNotificationDetails: [
          { token: 'nested-live-activity-token' },
        ],
      },
    },
  };

  assert.equal(
    getLiveActivityPushTokenForConsent(entity, {}, null),
    'nested-live-activity-token',
  );
});

test('buildConsentGetPayload exposes the first Live Activity push token', () => {
  const response = {
    profile: {
      entity: {
        _demoemea: {
          identification: {
            core: {
              email: 'person@example.com',
              ecid: '21341564807001999326331939889005167831',
            },
          },
        },
        liveActivityPushNotificationDetails: [
          { token: 'profile-live-activity-token' },
          { token: 'second-token' },
        ],
      },
    },
  };

  const payload = buildConsentGetPayload('person@example.com', response);

  assert.equal(payload.found, true);
  assert.equal(payload.liveActivityPushToken, 'profile-live-activity-token');
});

test('buildConsentGetPayload returns null when the profile has no Live Activity token', () => {
  const response = {
    profile: {
      entity: {
        _demoemea: {
          identification: {
            core: {
              email: 'person@example.com',
              ecid: '21341564807001999326331939889005167831',
            },
          },
        },
      },
    },
  };

  const payload = buildConsentGetPayload('person@example.com', response);

  assert.equal(payload.liveActivityPushToken, null);
});

test('buildConsentGetPayload exposes the Loyalty ID independently of loyalty status for any tenant', () => {
  for (const tenant of ['_demoemea', '_anotherTenant']) {
    const entity = { [tenant]: { identification: { core: { loyaltyId: 'LYL-00123' } } } };
    assert.equal(buildConsentGetPayload('', { profile: { entity } }).loyaltyId, 'LYL-00123');
  }
});

test('buildConsentGetPayload reads Loyalty identity maps, preferring the profile field', () => {
  const entity = { identityMap: { LoyaltyId: [{ id: 'LYL-map' }] } };
  assert.equal(buildConsentGetPayload('', { profile: { entity } }).loyaltyId, 'LYL-map');
  entity._demoemea = { identification: { core: { loyaltyId: 'LYL-field' } } };
  assert.equal(buildConsentGetPayload('', { profile: { entity } }).loyaltyId, 'LYL-field');
});

test('buildConsentGetPayload does not invent a Loyalty ID from missing, non-scalar or ambiguous values', () => {
  for (const entity of [
    {},
    { _demoemea: { identification: { core: { loyaltyId: false } } } },
    { _demoemea: { identification: { core: { loyaltyId: { value: 'not-an-id' } } } } },
    { identityMap: { loyaltyId: [{ id: 'LYL-one' }, { id: 'LYL-two' }] } },
  ]) {
    assert.equal(buildConsentGetPayload('', { profile: { entity } }).loyaltyId, null);
  }
});
