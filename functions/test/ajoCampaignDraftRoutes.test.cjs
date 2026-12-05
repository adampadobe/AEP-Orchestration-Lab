'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { registerAjoCampaignDraftRoutes, buildDraft } = require('../ajoCampaignDraftRoutes');
const { createAjoCampaignDraftService } = require('../ajoCampaignDraftService');

const op = '11111111-2222-4333-8444-555555555555';
const campaignId = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
const versionId = 'aaaaaaaa-bbbb-4ccc-8ddd-ffffffffffff';

function fixture(overrides = {}) {
  let record, calls = 0;
  const service = {
    create: async () => { calls++; return { campaignId, versionId }; },
    get: async () => ({ ...record.payload, campaignId, versionId, status: 'DRAFT' }),
    ...overrides.service,
  };
  const store = {
    createPreview: async (scope, payload) => {
      record = { ...scope, payload, state: 'preview' };
      return { operation_id: op, expires_at: '2027-01-01T00:15:00Z' };
    },
    claim: async (_id, scope, phrase) => {
      if (record?.state !== 'preview' || record.principalUid !== scope.principalUid
          || record.orgId !== scope.orgId || record.sandbox !== scope.sandbox || record.confirmationPhrase !== phrase) {
        throw Object.assign(new Error('Invalid receipt'), { status: 409 });
      }
      record.state = 'submission_started';
      return record;
    },
    update: async (_id, patch) => Object.assign(record, patch),
    get: async (_id, scope) => {
      if (record?.principalUid !== scope.principalUid || record?.orgId !== scope.orgId || record?.sandbox !== scope.sandbox) {
        throw Object.assign(new Error('Not found'), { status: 404 });
      }
      return record;
    },
    ...overrides.store,
  };
  const route = registerAjoCampaignDraftRoutes({
    onRequest: (_opts, handler) => handler, profileFnOpts: {}, setCors() {},
    getAdobeAccessToken: async () => 'token',
    ADOBE_CLIENT_ID: { value: () => 'client' }, ADOBE_IMS_ORG: { value: () => 'org' },
    mcpApiKeyStore: { validateUserApiKey: async (key) => ({ ok: true, principalUid: key, sandbox: 'apalmer' }) },
    ajoCampaignDraftService: service, ajoCampaignDraftStore: store,
  }).ajoCampaignDraftProxy;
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

test('only builds the verified empty scheduled marketing draft shape', () => {
  assert.throws(() => buildDraft({ name: '  ' }));
  assert.throws(() => buildDraft({ name: 'Draft\nOTHER' }));
  assert.throws(() => buildDraft({ name: 'Draft', description: '' }));
  const payload = buildDraft({ name: ' Draft ', description: 'test' });
  assert.equal(payload.name, 'Draft');
  assert.deepEqual(payload.audience, { audienceId: null, audienceType: 'all' });
  assert.deepEqual(payload.packages, []);
  assert.equal(payload.campaignType, 'Scheduled');
});

test('scoped, confirmed receipt creates and verifies one draft without replay', async () => {
  const f = fixture();
  const preview = await f.request('POST', { action: 'preview', sandbox: 'apalmer', name: 'Draft' });
  assert.equal(preview.code, 200);
  assert.equal(f.calls, 0);
  const apply = { action: 'apply', sandbox: 'apalmer', operation_id: op,
    confirmation_phrase: preview.body.confirmation_phrase, confirmed: true };
  assert.equal((await f.request('POST', { ...apply, confirmed: false })).code, 400);
  assert.equal((await f.request('POST', { ...apply, confirmation_phrase: 'wrong' })).code, 409);
  assert.equal((await f.request('POST', apply, 'different-user')).code, 409);
  assert.equal((await f.request('POST', { ...apply, sandbox: 'other' })).code, 403);
  const result = await f.request('POST', apply);
  assert.equal(result.body.state, 'verified');
  assert.equal(result.body.campaign_id, campaignId);
  assert.equal((await f.request('POST', apply)).code, 409);
  assert.equal(f.calls, 1);
  assert.equal((await f.request('GET', { action: 'status', operation_id: op }, 'other')).code, 404);
});

test('ambiguous submissions and mismatched readback are never retried', async () => {
  for (const service of [
    { create: async () => { throw new Error('timeout'); } },
    { get: async () => ({ campaignId, versionId, status: 'LIVE' }) },
  ]) {
    const f = fixture({ service });
    const preview = await f.request('POST', { action: 'preview', name: 'Draft' });
    const apply = { action: 'apply', operation_id: op, confirmation_phrase: preview.body.confirmation_phrase, confirmed: true };
    const result = await f.request('POST', apply);
    assert.equal(result.code, 502);
    assert.ok(['submission_uncertain', 'created_unverified'].includes(result.body.state));
    assert.equal((await f.request('POST', apply)).code, 409);
  }
});

test('status rechecks a created-unverified draft without replay and fails closed on drift or read errors', async () => {
  let mode = 'unavailable';
  let f;
  f = fixture({ service: { get: async () => {
    if (mode === 'unavailable') throw new Error('Adobe unavailable');
    return { ...f.record.payload, campaignId, versionId, status: mode === 'live' ? 'LIVE' : 'DRAFT' };
  } } });
  const preview = await f.request('POST', { action: 'preview', name: 'Draft' });
  const apply = { action: 'apply', operation_id: op, confirmation_phrase: preview.body.confirmation_phrase, confirmed: true };
  assert.equal((await f.request('POST', apply)).body.state, 'created_unverified');
  const query = { action: 'status', operation_id: op };
  const unavailable = await f.request('GET', query);
  assert.equal(unavailable.body.state, 'created_unverified');
  assert.equal(unavailable.body.readback, 'unavailable');
  assert.match(unavailable.body.readback_error, /Adobe unavailable/);
  mode = 'live';
  assert.equal((await f.request('GET', query)).body.readback, 'mismatched');
  mode = 'draft';
  const recovered = await f.request('GET', query);
  assert.equal(recovered.body.state, 'verified');
  assert.equal(recovered.body.readback, 'current_empty_draft_matches');
  assert.match(recovered.body.instruction, /does not establish campaign readiness/);
  assert.equal(f.record.state, 'created_unverified');
  assert.equal((await f.request('POST', apply)).code, 409);
  assert.equal(f.calls, 1);
});

test('validation reads exact draft findings without interpreting success as readiness', async () => {
  const findings = { data: [
    { title: 'Incorrect package surface ID', report: { additionalContext: { errorLevel: 'ERROR' } } },
    { title: 'A warning', report: { additionalContext: { errorLevel: 'WARNING' } } },
  ], _page: { count: 50, totalCount: 6 } };
  let state = 'DRAFT', validationReads = 0;
  const f = fixture({ service: {
    get: async () => ({ campaignId, versionId, status: state }),
    getPublishValidation: async (_auth, id) => { assert.equal(id, campaignId); validationReads++; return findings; },
  } });
  const query = { action: 'validation', campaign_id: campaignId };
  const result = await f.request('GET', query);
  assert.equal(result.code, 200);
  assert.deepEqual(result.body.validation, findings);
  assert.match(result.body.instruction, /not approval or proof of readiness/);
  assert.equal(result.body.observed_version_id, versionId);
  state = 'LIVE';
  assert.equal((await f.request('GET', query)).code, 409);
  assert.equal((await f.request('GET', { ...query, campaign_id: '../unsafe' })).code, 400);
  assert.equal(validationReads, 1);
  assert.equal(f.calls, 0);
});

test('validation rejects unknown Adobe shapes and preserves upstream failures', async () => {
  for (const getPublishValidation of [
    async () => ({ unexpected: [] }),
    async () => { throw Object.assign(new Error('Adobe validation unavailable'), { status: 503 }); },
  ]) {
    const f = fixture({ service: {
      get: async () => ({ campaignId, versionId, status: 'DRAFT' }),
      getPublishValidation,
    } });
    const result = await f.request('GET', { action: 'validation', campaign_id: campaignId });
    assert.equal(result.body.ok, false);
    assert.ok([500, 503].includes(result.code));
    assert.equal(f.calls, 0);
  }
});

test('campaign service uses fixed Adobe host and does not follow redirects', async () => {
  let request;
  const service = createAjoCampaignDraftService({ fetchImpl: async (url, opts) => {
    request = { url, opts };
    return new Response(JSON.stringify({ campaignId, versionId }), { status: 201 });
  } });
  await service.create({ token: 'token', clientId: 'client', orgId: 'org', sandbox: 'apalmer' }, buildDraft({ name: 'Draft' }));
  assert.equal(request.url, 'https://platform.adobe.io/journey/campaigns/service/campaigns');
  assert.equal(request.opts.method, 'POST');
  assert.equal(request.opts.redirect, 'error');
  assert.equal(request.opts.headers['x-sandbox-name'], 'apalmer');
  await service.getPublishValidation({ token: 'token', clientId: 'client', orgId: 'org', sandbox: 'apalmer' }, campaignId);
  assert.equal(request.url, `https://platform.adobe.io/journey/campaigns/service/campaigns/${campaignId}/publish/validation`);
  assert.equal(request.opts.method, 'GET');
  assert.equal(request.opts.redirect, 'error');
  assert.throws(() => service.get({}, '../unsafe'), /UUID/);
});
