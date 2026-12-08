'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readGmailRuntimeConfig } = require('../gmailRuntimeConfig');

const config = {
  ownerUid: 'owner-uid',
  ownerEmail: 'owner@example.test',
  expectedEmail: 'demo@example.test',
  diagnosticsRedirectUri: 'https://lab.example.test/profile-viewer/gmail-diagnostics.html',
  engagementRedirectUri: 'https://lab.example.test/profile-viewer/gmail-engagement.html',
};

test('reads the bound configuration without exposing extra secret fields', () => {
  const result = readGmailRuntimeConfig(JSON.stringify({ ...config, extra: 'private' }));
  assert.deepEqual(result, config);
});

test('rejects missing or malformed configuration without leaking its contents', () => {
  const values = [
    '', '{private', 'null', '[]',
    JSON.stringify({ ...config, ownerUid: '' }),
    JSON.stringify({ ...config, ownerEmail: ' owner@example.test' }),
    JSON.stringify({ ...config, expectedEmail: 12 }),
    JSON.stringify({ ...config, diagnosticsRedirectUri: 'http://lab.example.test/profile-viewer/gmail-diagnostics.html' }),
    JSON.stringify({ ...config, engagementRedirectUri: 'https://other.example.test/profile-viewer/gmail-engagement.html' }),
    JSON.stringify({ ...config, engagementRedirectUri: `${config.engagementRedirectUri}?private=1` }),
    JSON.stringify({ ...config, diagnosticsRedirectUri: 'https://lab.example.test/other' }),
  ];
  for (const raw of values) {
    assert.throws(() => readGmailRuntimeConfig(raw), (error) =>
      error.code === 'CONFIGURATION_REQUIRED' && !error.message.includes('private'));
  }
});

test('both deployed Gmail functions bind the runtime configuration secret', () => {
  const { gmailDiagnostics, gmailEngagement } = require('../index');
  for (const fn of [gmailDiagnostics, gmailEngagement]) {
    assert.ok(fn.__endpoint.secretEnvironmentVariables.some(({ key }) => key === 'gmail-mcp-runtime-config'));
  }
});
