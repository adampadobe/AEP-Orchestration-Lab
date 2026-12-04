'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { registerAjoChannelConfigRoutes, buildDraft } = require('../ajoChannelConfigRoutes');
const { createAjoChannelConfigService } = require('../ajoChannelConfigService');

const operationId = '11111111-2222-4333-8444-555555555555';
const configId = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';

function fixture(overrides = {}) {
  let record;
  let calls = 0;
  const service = {
    list: async () => ({ items: [], has_more: false }),
    createDraft: async (_auth, payload) => { calls++; return { id: configId, ...payload }; },
    get: async () => ({ id: configId, ...record.payload }),
    ...overrides.service,
  };
  const store = {
    createPreview: async (scope, payload) => {
      record = { ...scope, payload, state: 'preview' };
      return { operation_id: operationId, expires_at: '2027-01-01T00:15:00Z' };
    },
    claim: async (_id, scope, phrase) => {
      if (record?.state !== 'preview' || record.principalUid !== scope.principalUid
          || record.orgId !== scope.orgId || record.sandbox !== scope.sandbox
          || record.confirmationPhrase !== phrase) throw Object.assign(new Error('Invalid receipt'), { status: 409 });
      record.state = 'submission_started';
      return record;
    },
    update: async (_id, patch) => { Object.assign(record, patch); },
    get: async (_id, scope) => {
      if (record?.principalUid !== scope.principalUid || record?.orgId !== scope.orgId || record?.sandbox !== scope.sandbox) {
        throw Object.assign(new Error('Not found'), { status: 404 });
      }
      return record;
    },
    ...overrides.store,
  };
  const route = registerAjoChannelConfigRoutes({
    onRequest: (_opts, handler) => handler, profileFnOpts: {}, setCors() {},
    getAdobeAccessToken: async () => 'token',
    ADOBE_CLIENT_ID: { value: () => 'client' }, ADOBE_IMS_ORG: { value: () => 'org' },
    mcpApiKeyStore: {
      validateUserApiKey: async (key) => ({ ok: true, principalUid: key, sandbox: 'apalmer' }),
    },
    ajoChannelConfigService: service, ajoChannelConfigStore: store,
  }).ajoChannelConfigProxy;
  async function request(method, input, key = 'user') {
    const res = {
      code: 0, body: null, set() { return this; }, status(code) { this.code = code; return this; },
      json(body) { this.body = body; return this; }, send(body) { this.body = body; return this; },
    };
    await route({ method, headers: { 'x-aep-lab-mcp-key': key }, query: method === 'GET' ? input : {},
      body: method === 'POST' ? input : {} }, res);
    return res;
  }
  return { request, get calls() { return calls; }, get record() { return record; } };
}

test('validates names and HTTPS URLs without embedded credentials', () => {
  assert.throws(() => buildDraft({ name: 'x', url: 'https://example.com' }));
  assert.throws(() => buildDraft({ name: 'Valid', url: 'http://example.com' }));
  assert.throws(() => buildDraft({ name: 'Valid', url: 'https://user:pass@example.com' }));
  assert.equal(buildDraft({ name: 'Valid_1', url: 'https://example.com' }).status, 'draft');
});

test('preview, exact confirmation, scoped apply and readback create just one draft', async () => {
  const f = fixture();
  const preview = await f.request('POST', { action: 'preview', sandbox: 'apalmer', name: 'Test_Web', url: 'https://example.com' });
  assert.equal(preview.code, 200);
  assert.equal(f.calls, 0);
  const apply = { action: 'apply', sandbox: 'apalmer', operation_id: operationId,
    confirmation_phrase: preview.body.confirmation_phrase, confirmed: true };
  assert.equal((await f.request('POST', { ...apply, confirmed: false })).code, 400);
  assert.equal((await f.request('POST', { ...apply, confirmation_phrase: 'wrong' })).code, 409);
  assert.equal((await f.request('POST', apply, 'different-user')).code, 409);
  assert.equal((await f.request('POST', { ...apply, sandbox: 'other' })).code, 403);
  const result = await f.request('POST', apply);
  assert.equal(result.body.state, 'verified');
  assert.equal(result.body.configuration_id, configId);
  assert.equal(f.calls, 1);
  assert.equal((await f.request('POST', apply)).code, 409);
  assert.equal(f.calls, 1);
  assert.equal((await f.request('GET', { action: 'status', sandbox: 'apalmer', operation_id: operationId }, 'different-user')).code, 404);
  assert.equal((await f.request('GET', { action: 'status', sandbox: 'apalmer', operation_id: operationId })).body.state, 'verified');
});

test('uncertain submission and mismatched readback are recorded without retry', async () => {
  for (const service of [
    { createDraft: async () => { throw new Error('timeout'); } },
    { get: async () => ({ id: configId, name: 'wrong', channel: 'web', status: 'draft' }) },
  ]) {
    const f = fixture({ service });
    const preview = await f.request('POST', { action: 'preview', name: 'Test_Web', url: 'https://example.com' });
    const apply = { action: 'apply', operation_id: operationId, confirmation_phrase: preview.body.confirmation_phrase, confirmed: true };
    const result = await f.request('POST', apply);
    assert.equal(result.code, 502);
    assert.ok(['submission_uncertain', 'created_unverified'].includes(result.body.state));
    assert.equal((await f.request('POST', apply)).code, 409);
    assert.equal(f.record.state, result.body.state);
  }
});

test('a failed receipt update preserves the created ID in the error and blocks replay', async () => {
  const f = fixture({ store: { update: async () => { throw new Error('receipt unavailable'); } } });
  const preview = await f.request('POST', { action: 'preview', name: 'Test_Web', url: 'https://example.com' });
  const apply = { action: 'apply', operation_id: operationId, confirmation_phrase: preview.body.confirmation_phrase, confirmed: true };
  const result = await f.request('POST', apply);
  assert.equal(result.code, 502);
  assert.equal(result.body.state, 'created_unverified');
  assert.equal(result.body.configuration_id, configId);
  assert.equal(f.record.state, 'submission_started');
  assert.equal((await f.request('POST', apply)).code, 409);
  assert.equal(f.calls, 1);
});

test('service sends only the verified endpoint and reports incomplete inventory', async () => {
  const calls = [];
  const service = createAjoChannelConfigService({ fetchImpl: async (url, opts) => {
    calls.push({ url: String(url), opts });
    return new Response(JSON.stringify({ items: [{ id: configId, name: 'Web', channel: 'web', status: 'draft', secret: 'not-returned' },
      { id: 'other', name: 'Other', channel: 'email', status: 'draft' }],
      _links: { next: 'next-page' } }), { status: 200 });
  } });
  const result = await service.list({ token: 'token', clientId: 'client', orgId: 'org', sandbox: 'apalmer' });
  assert.equal(result.has_more, true);
  assert.equal(result.items.length, 1);
  assert.equal(result.items[0].secret, undefined);
  assert.match(calls[0].url, /channel-configuration/);
  assert.equal(calls[0].opts.headers['x-sandbox-name'], 'apalmer');
  await assert.rejects(() => service.get({}, '../unsafe'), /UUID/);
});
