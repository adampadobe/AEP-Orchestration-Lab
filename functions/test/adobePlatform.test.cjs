'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { DEFAULT_PLATFORM_BASE_URL, resolvePlatformBaseUrl } = require('../adobePlatform');

test('resolvePlatformBaseUrl defaults when empty', () => {
  assert.equal(resolvePlatformBaseUrl(''), DEFAULT_PLATFORM_BASE_URL);
  assert.equal(resolvePlatformBaseUrl(null), DEFAULT_PLATFORM_BASE_URL);
});

test('resolvePlatformBaseUrl accepts platform.adobe.io', () => {
  assert.equal(resolvePlatformBaseUrl('https://platform.adobe.io'), 'https://platform.adobe.io');
});

test('resolvePlatformBaseUrl accepts regional platform hosts', () => {
  assert.equal(
    resolvePlatformBaseUrl('https://platform-nld2.adobe.io/'),
    'https://platform-nld2.adobe.io',
  );
});

test('resolvePlatformBaseUrl rejects non-platform hosts', () => {
  assert.equal(resolvePlatformBaseUrl('https://evil.example.com'), null);
  assert.equal(resolvePlatformBaseUrl('http://platform.adobe.io'), null);
  assert.equal(resolvePlatformBaseUrl({}), null);
});

test('regional base must be an HTTPS origin without credentials, port, path, query or fragment', () => {
  for (const input of [
    'https://user:password@platform-nld2.adobe.io',
    'https://platform-nld2.adobe.io:8443',
    'https://platform-nld2.adobe.io/other',
    'https://platform-nld2.adobe.io/other/..',
    'https://platform-nld2.adobe.io/%2e',
    'https://platform-nld2.adobe.io/?',
    'https://platform-nld2.adobe.io/#',
    'https://platform-nld2.adobe.io/?other=1',
    'https://platform-nld2.adobe.io/#fragment',
    'https://platform-nld2.adobe.io.evil.example',
  ]) {
    assert.equal(resolvePlatformBaseUrl(input), null, input);
  }
  assert.equal(resolvePlatformBaseUrl('https://PLATFORM-NLD2.ADOBE.IO:443/'), 'https://platform-nld2.adobe.io');
});
