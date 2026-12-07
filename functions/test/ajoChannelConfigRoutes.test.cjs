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

test('builds only the directly verified web-platform channel draft shapes', () => {
  const url = 'https://example.com/journey';
  assert.deepEqual(buildDraft({ name: 'InApp', channel: 'inapp', url }), {
    name: 'InApp', channel: 'inapp', status: 'draft',
    channelConfiguration: { platforms: { web: { webPage: { type: 'url', url } } } },
  });
  assert.deepEqual(buildDraft({ name: 'Cards', channel: 'messagefeed', url, location: 'copilot-test-slot' }), {
    name: 'Cards', channel: 'messagefeed', status: 'draft',
    channelConfiguration: { platforms: { web: { webPage: { type: 'url', url }, location: 'copilot-test-slot' } } },
  });
  assert.deepEqual(buildDraft({ name: 'Code', channel: 'code', url, location: 'copilot-test-slot', format: 'json' }), {
    name: 'Code', channel: 'code', status: 'draft',
    channelConfiguration: {
      format: 'json', platforms: { web: { webPage: { type: 'url', url }, location: 'copilot-test-slot' } },
    },
  });
  assert.throws(() => buildDraft({ name: 'Mobile', channel: 'inapp', url, platform: 'ios' }));
  assert.throws(() => buildDraft({ name: 'Other', channel: 'push', url }));
  assert.throws(() => buildDraft({ name: 'Cards', channel: 'messagefeed', url }));
  assert.throws(() => buildDraft({ name: 'Code', channel: 'code', url, location: 'slot', format: 'xml' }));
  assert.throws(() => buildDraft({ name: 'Code', channel: 'code', url, location: 'slot', format: 'html' }));
  assert.throws(() => buildDraft({ name: 'InApp', channel: 'inapp', url: `${url}?campaign=1` }));
  assert.throws(() => buildDraft({ name: 'Cards', channel: 'messagefeed', url, location: 'bad location' }));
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
  assert.equal((await f.request('POST', apply, 'different-user')).code, 404);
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

test('previews and applies verified non-Web channel drafts with channel-scoped receipts', async () => {
  const cases = [
    { channel: 'inapp', name: 'Test_InApp', expected: 'CREATE IN-APP DRAFT apalmer Test_InApp', fields: {} },
    { channel: 'messagefeed', name: 'Test_Cards', expected: 'CREATE CONTENT CARDS DRAFT apalmer Test_Cards', fields: { location: 'copilot-test-slot' } },
    { channel: 'code', name: 'Test_Code', expected: 'CREATE CODE-BASED EXPERIENCE DRAFT apalmer Test_Code',
      fields: { location: 'copilot-test-slot', format: 'json' } },
  ];
  for (const testCase of cases) {
    const f = fixture();
    const preview = await f.request('POST', {
      action: 'preview', sandbox: 'apalmer', channel: testCase.channel, name: testCase.name,
      url: 'https://example.com/journey', ...testCase.fields,
    });
    assert.equal(preview.code, 200);
    assert.equal(preview.body.confirmation_phrase, testCase.expected);
    assert.equal(preview.body.payload.channel, testCase.channel);
    assert.equal(preview.body.payload.status, 'draft');
    assert.equal(f.calls, 0);
    const wrongStatus = await f.request('GET', {
      action: 'status', sandbox: 'apalmer', channel: testCase.channel === 'inapp' ? 'code' : 'inapp',
      operation_id: operationId,
    });
    assert.equal(wrongStatus.code, 409);

    const apply = {
      action: 'apply', sandbox: 'apalmer', channel: testCase.channel, operation_id: operationId,
      confirmation_phrase: testCase.expected, confirmed: true,
    };
    const wrongTool = await f.request('POST', { ...apply, channel: 'code' === testCase.channel ? 'inapp' : 'code' });
    assert.equal(wrongTool.code, 409);
    assert.equal(f.calls, 0);
    const result = await f.request('POST', apply);
    assert.equal(result.code, 200);
    assert.equal(result.body.state, 'verified');
    assert.equal(result.body.configuration.channel, testCase.channel);
    assert.equal(result.body.configuration.status, 'draft');
    assert.equal(f.calls, 1);
    assert.equal((await f.request('GET', {
      action: 'status', sandbox: 'apalmer', channel: testCase.channel, operation_id: operationId,
    })).body.state, 'verified');
    assert.equal((await f.request('POST', apply)).code, 409);
    assert.equal(f.calls, 1);
  }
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

test('read-only channel inventory accepts a safe filter and rejects malformed filters', async () => {
  let listedChannel;
  const f = fixture({ service: { list: async (_auth, channel) => {
    listedChannel = channel;
    return { items: [{ id: configId, name: 'Inbox', channel: 'inbox', status: 'active' }], has_more: false };
  } } });
  const result = await f.request('GET', { action: 'list_all', sandbox: 'apalmer', channel: 'inbox' });
  assert.equal(result.code, 200);
  assert.equal(listedChannel, 'inbox');
  assert.equal(result.body.items[0].channel, 'inbox');
  assert.equal((await f.request('GET', { action: 'list_all', sandbox: 'apalmer', channel: 'inbox==web' })).code, 400);
  await f.request('GET', { action: 'list_all', sandbox: 'apalmer' });
  assert.equal(listedChannel, undefined);
  await f.request('GET', { action: 'list', sandbox: 'apalmer' });
  assert.equal(listedChannel, 'web');
  await f.request('GET', { action: 'list', sandbox: 'apalmer', channel: 'inbox' });
  assert.equal(listedChannel, 'web');
});

test('configuration inspection returns a bounded shape without configuration values or credentials', async () => {
  const f = fixture({ service: { get: async (_auth, id) => ({
    id, name: 'Inbox', channel: 'inbox', status: 'active',
    createdAt: '2026-01-01T00:00:00Z', createdBy: 'not-returned',
    channelConfiguration: { platforms: { ios: { mobileApp: { appId: 'app-id', apiKey: 'secret' } } } },
  }) } });
  const result = await f.request('GET', { action: 'get', sandbox: 'apalmer', configuration_id: configId });
  assert.equal(result.code, 200);
  assert.deepEqual(result.body.configuration.configuration_shape, {
    platforms: { ios: { mobileApp: { appId: 'string' } } },
  });
  assert.equal(result.body.configuration.created_at, '2026-01-01T00:00:00Z');
  assert.equal('createdBy' in result.body.configuration, false);
  assert.equal((await f.request('GET', { action: 'get', sandbox: 'apalmer', configuration_id: 'bad' })).code, 400);
});

test('service sends only the verified endpoint and reports incomplete inventory', async () => {
  const calls = [];
  const service = createAjoChannelConfigService({ fetchImpl: async (url, opts) => {
    calls.push({ url: String(url), opts });
    return new Response(JSON.stringify({ items: [{ id: configId, name: 'Web', channel: 'web', status: 'draft', secret: 'not-returned' },
      { id: 'other', name: 'Other', channel: 'email', status: 'draft' }],
      _links: { next: 'next-page' } }), { status: 200 });
  } });
  const result = await service.list({ token: 'token', clientId: 'client', orgId: 'org', sandbox: 'apalmer' }, 'web');
  assert.equal(result.has_more, true);
  assert.equal(result.items.length, 1);
  assert.equal(result.items[0].secret, undefined);
  assert.match(calls[0].url, /channel-configuration/);
  assert.equal(new URL(calls[0].url).searchParams.get('property'), 'channel==web');
  assert.equal(new URL(calls[0].url).searchParams.get('limit'), '100');
  assert.equal(calls[0].opts.headers['x-sandbox-name'], 'apalmer');
  await assert.rejects(() => service.get({}, '../unsafe'), /UUID/);
});

test('service lists all channels or filters by a validated identifier', async () => {
  const calls = [];
  const service = createAjoChannelConfigService({ fetchImpl: async (url) => {
    calls.push(new URL(url));
    return new Response(JSON.stringify({ items: [
      { id: configId, name: 'Web', channel: 'web', status: 'draft' },
      { id: 'aaaaaaaa-bbbb-4ccc-8ddd-ffffffffffff', name: 'Inbox', channel: 'inbox', status: 'active' },
    ] }), { status: 200 });
  } });
  const auth = { token: 'token', clientId: 'client', orgId: 'org', sandbox: 'apalmer' };
  assert.equal((await service.list(auth)).items.length, 2);
  assert.equal(calls[0].searchParams.has('property'), false);
  assert.equal((await service.list(auth, 'inbox')).items.length, 1);
  assert.equal(calls[1].searchParams.get('property'), 'channel==inbox');
  await assert.rejects(() => service.list(auth, 'inbox==web'), /lowercase channel identifier/);
});
