'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { registerAjoCampaignAttachmentRoutes } = require('../ajoCampaignAttachmentRoutes');

const operationId = '11111111-2222-4333-8444-555555555555';
const campaignId = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
const versionId = 'aaaaaaaa-bbbb-4ccc-8ddd-ffffffffffff';
const packageId = 'aaaaaaaa-bbbb-4ccc-8ddd-111111111111';
const messageId = 'aaaaaaaa-bbbb-4ccc-8ddd-222222222222';
const policyId = 'aaaaaaaa-bbbb-4ccc-8ddd-333333333333';
const workflowId = 'aaaaaaaa-bbbb-4ccc-8ddd-444444444444';

function fixture() {
  let record, writes = 0, pending, state = 'DRAFT', changed = false, tokenUnavailable = false;
  const campaign = () => ({ campaignId, versionId, status: state, name: 'Example' });
  let packages = [];
  let policies = [];
  const version = () => ({ ...campaign(), state, current: true, sandboxName: 'apalmer', campaignClass: 'regular',
    campaignType: 'Scheduled', category: 'Marketing', packages, ...(changed ? { changed: true } : {}) });
  const service = {
    get: async () => campaign(),
    getVersion: async () => version(),
    listPolicies: async () => ({ data: policies, _page: { totalCount: policies.length } }),
    createPackage: async (_auth, _target, payload) => { writes++; pending = { kind: 'package', payload }; return { workflowId }; },
    createPolicy: async (_auth, _target, payload) => { writes++; pending = { kind: 'policy', payload }; return { workflowId }; },
    getWorkflow: async () => ({ workflowId, state: 'PROCESSED', status: 'COMPLETED', isCompleted: true }),
  };
  const store = {
    createPreview: async (scope, payload) => {
      record = { ...scope, payload, state: 'preview' };
      return { operation_id: operationId, expires_at: '2027-01-01T00:15:00Z' };
    },
    get: async (_id, scope) => {
      if (record?.principalUid !== scope.principalUid || record?.orgId !== scope.orgId || record?.sandbox !== scope.sandbox) {
        throw Object.assign(new Error('Not found'), { status: 404 });
      }
      return record;
    },
    claim: async (_id, scope, phrase) => {
      if (record?.state !== 'preview' || record.principalUid !== scope.principalUid || record.confirmationPhrase !== phrase) {
        throw Object.assign(new Error('Invalid receipt'), { status: 409 });
      }
      record.state = 'submission_started';
      return record;
    },
    update: async (_id, patch) => Object.assign(record, patch),
  };
  const route = registerAjoCampaignAttachmentRoutes({
    onRequest: (_opts, handler) => handler, profileFnOpts: {}, setCors() {},
    getAdobeAccessToken: async () => { if (tokenUnavailable) throw new Error('IMS unavailable'); return 'token'; },
    ADOBE_CLIENT_ID: { value: () => 'client' }, ADOBE_IMS_ORG: { value: () => 'org' },
    mcpApiKeyStore: { validateUserApiKey: async (key) => ({ ok: true, principalUid: key, sandbox: 'apalmer' }) },
    ajoCampaignDraftService: service, ajoCampaignAttachmentStore: store,
  }).ajoCampaignAttachmentProxy;
  async function request(method, input, key = 'user') {
    const res = {
      code: 0, body: null, set() { return this; }, status(code) { this.code = code; return this; },
      json(body) { this.body = body; return this; }, send(body) { this.body = body; return this; },
    };
    await route({ method, headers: { 'x-aep-lab-mcp-key': key }, query: method === 'GET' ? input : {},
      body: method === 'POST' ? input : {} }, res);
    return res;
  }
  function complete() {
    if (pending.kind === 'package') {
      packages = [{ ...pending.payload, status: 'DRAFT', messages: [{ messageId }] }];
    } else {
      policies = [{ id: policyId, ...pending.payload }];
      packages[0].messages[0].messageAttributes = { decisionPolicies: [policyId] };
    }
  }
  function usePackage() {
    packages = [{ packageId, channel: 'code', status: 'DRAFT', messages: [{ messageId }] }];
  }
  return { request, complete, usePackage, service, get writes() { return writes; }, get record() { return record; },
    setState(value) { state = value; }, setChanged() { changed = true; }, setPolicies(value) { policies = value; },
    setTokenUnavailable() { tokenUnavailable = true; } };
}

const base = { sandbox: 'apalmer', campaign_id: campaignId, version_id: versionId };
const policyInput = { ...base, kind: 'policy', name: 'Policy', package_id: packageId, message_id: messageId,
  schema_url: 'https://ns.adobe.com/example/schemas/123456', selection_strategy_id: 'dps:selection-strategy:test',
  fallback_id: 'dps:fallback:test' };
const applyInput = (preview) => ({ action: 'apply', sandbox: 'apalmer', operation_id: operationId,
  confirmation_phrase: preview.body.confirmation_phrase, confirmed: true, non_atomic_write_acknowledged: true });

test('requires exact confirmation, race acknowledgement and scoped fresh draft before a package write', async () => {
  const f = fixture();
  const preview = await f.request('POST', { action: 'preview', kind: 'package', ...base, name: 'Code' });
  assert.equal(preview.code, 200);
  assert.match(preview.body.warning, /after the final check/);
  assert.match(preview.body.readiness_warning, /no configured surface or content modifications/);
  const apply = applyInput(preview);
  assert.equal((await f.request('POST', { ...apply, non_atomic_write_acknowledged: false })).code, 400);
  assert.equal((await f.request('POST', apply, 'other')).code, 404);
  assert.equal(f.writes, 0);
  const submission = await f.request('POST', apply);
  assert.equal(submission.code, 202);
  assert.equal(submission.body.state, 'submitted');
  assert.equal((await f.request('POST', apply)).code, 409);
  f.complete();
  const status = await f.request('GET', { action: 'status', operation_id: operationId, sandbox: 'apalmer' });
  assert.equal(status.body.state, 'verified');
  assert.equal(status.body.message_id, messageId);
  assert.match(status.body.readiness_warning, /does not mean the campaign is ready/);
  assert.equal(f.writes, 1);
});

test('policy requires correct draft ownership and empty collection, then verifies exact attachment', async () => {
  const f = fixture();
  assert.equal((await f.request('POST', { action: 'preview', ...policyInput })).code, 409);
  f.usePackage();
  f.setPolicies([{ id: policyId }]);
  assert.equal((await f.request('POST', { action: 'preview', ...policyInput })).code, 409);
  f.setPolicies([]);
  const preview = await f.request('POST', { action: 'preview', ...policyInput });
  assert.equal(preview.code, 200);
  assert.equal((await f.request('POST', applyInput(preview))).body.state, 'submitted');
  f.complete();
  const status = await f.request('GET', { action: 'status', operation_id: operationId, sandbox: 'apalmer' });
  assert.equal(status.body.state, 'verified');
  assert.equal(status.body.policy_id, policyId);
});

test('policy preview fails closed when an empty collection lacks a confirmed zero total', async () => {
  for (const response of [{ data: [] }, { data: [], _page: {} }, { data: [], _page: { totalCount: 1 } }]) {
    const f = fixture();
    f.usePackage();
    f.service.listPolicies = async () => response;
    const result = await f.request('POST', { action: 'preview', ...policyInput });
    assert.equal(result.code, 409);
    assert.equal(result.body.ok, false);
    assert.equal(f.writes, 0);
    assert.equal(f.record, undefined);
  }
});

test('policy preview accepts the observed empty Adobe collection shape', async () => {
  const f = fixture();
  f.usePackage();
  f.service.listPolicies = async () => ({
    data: [], _page: { orderby: 'name', count: 50, type: 'list', totalCount: 0 },
    _links: { _self: { href: 'https://platform.adobe.io/example', type: 'self' } },
  });
  const result = await f.request('POST', { action: 'preview', ...policyInput });
  assert.equal(result.code, 200);
  assert.equal(f.writes, 0);
});

test('changed or live campaign blocks submission and failed submission is not retried', async () => {
  for (const change of ['changed', 'live', 'timeout']) {
    const f = fixture();
    const preview = await f.request('POST', { action: 'preview', kind: 'package', ...base, name: 'Code' });
    if (change === 'changed') f.setChanged();
    if (change === 'live') f.setState('LIVE');
    if (change === 'timeout') f.service.createPackage = async () => { throw new Error('timeout'); };
    const result = await f.request('POST', applyInput(preview));
    assert.equal(result.code, change === 'timeout' ? 502 : 409);
    if (change === 'timeout') {
      assert.equal(result.body.state, 'submission_uncertain');
      assert.equal((await f.request('POST', applyInput(preview))).code, 409);
    } else assert.equal(f.writes, 0);
  }
});

test('policy preview rejects invalid schema and wrong version or message', async () => {
  const f = fixture();
  f.usePackage();
  assert.equal((await f.request('POST', { action: 'preview', ...policyInput, schema_url: 'https://evil.example/schema' })).code, 400);
  assert.equal((await f.request('POST', { action: 'preview', ...policyInput, message_id: policyId })).code, 409);
  assert.equal((await f.request('POST', { action: 'preview', ...policyInput, version_id: policyId })).code, 409);
  assert.equal(f.writes, 0);
});

test('status distinguishes pending and failed workflows and recovers a known uncertain workflow', async () => {
  const f = fixture();
  const preview = await f.request('POST', { action: 'preview', kind: 'package', ...base, name: 'Code' });
  await f.request('POST', applyInput(preview));
  f.service.getWorkflow = async () => ({ workflowId, isCompleted: false, state: 'PROCESSING', status: 'PENDING' });
  const query = { action: 'status', operation_id: operationId, sandbox: 'apalmer' };
  assert.equal((await f.request('GET', query)).body.state, 'unverified');
  f.service.getWorkflow = async () => ({ workflowId, isCompleted: true, state: 'PROCESSED', status: 'FAILED' });
  const failed = await f.request('GET', query);
  assert.equal(failed.body.state, 'workflow_failed');
  assert.equal(failed.body.ok, false);
  f.record.state = 'submission_uncertain';
  f.complete();
  f.service.getWorkflow = async () => ({ workflowId, isCompleted: true, state: 'PROCESSED', status: 'COMPLETED' });
  assert.equal((await f.request('GET', query)).body.state, 'verified');
});

test('receipt-only status remains available during an IMS outage', async () => {
  const f = fixture();
  await f.request('POST', { action: 'preview', kind: 'package', ...base, name: 'Code' });
  f.record.state = 'submission_uncertain';
  f.record.error = 'Adobe submission timed out';
  f.setTokenUnavailable();
  const query = { action: 'status', operation_id: operationId, sandbox: 'apalmer' };
  const result = await f.request('GET', query);
  assert.equal(result.code, 200);
  assert.equal(result.body.state, 'submission_uncertain');
  assert.equal(result.body.workflow_id, null);
  assert.equal(result.body.error, 'Adobe submission timed out');
  assert.equal((await f.request('GET', query, 'other')).code, 404);
  f.record.workflowId = workflowId;
  const needsAdobe = await f.request('GET', query);
  assert.equal(needsAdobe.code, 500);
  assert.equal(needsAdobe.body.ok, false);
  assert.match(needsAdobe.body.error, /IMS unavailable/);
});

test('concurrent attempts cannot submit a receipt twice', async () => {
  const f = fixture();
  const preview = await f.request('POST', { action: 'preview', kind: 'package', ...base, name: 'Code' });
  const result = await Promise.all([f.request('POST', applyInput(preview)), f.request('POST', applyInput(preview))]);
  assert.deepEqual(result.map((item) => item.code).sort(), [202, 409]);
  assert.equal(f.writes, 1);
});

test('completed policy workflow does not claim verification for a mismatched readback', async () => {
  const f = fixture();
  f.usePackage();
  const preview = await f.request('POST', { action: 'preview', ...policyInput });
  await f.request('POST', applyInput(preview));
  f.complete();
  f.setPolicies([{ id: policyId, name: 'Different policy' }]);
  const result = await f.request('GET', { action: 'status', operation_id: operationId, sandbox: 'apalmer' });
  assert.equal(result.code, 409);
  assert.equal(result.body.ok, false);
});
