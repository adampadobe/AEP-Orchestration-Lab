'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { validatePresentation, validateBindings, digest, INDUSTRIES } = require('../functions/demoRecipeContract');
const { createDemoSetupStore } = require('../functions/demoSetupStore');
const { createDemoReadinessService } = require('../functions/demoReadinessService');
const { createDemoReadinessInspectors } = require('../functions/demoReadinessInspectors');
const { createDemoSetupCoordinator } = require('../functions/demoSetupCoordinator');
const { validateSteps } = require('../functions/demoSetupAdapters');
const { resolveDemoSetupScope, registerDemoSetupRoutes } = require('../functions/demoSetupRoutes');

const id = 'a121d2db-5a7c-4017-844e-333333333333';
const id2 = 'a121d2db-5a7c-4017-844e-444444444444';
const scope = { principalUid: 'verified-user', orgId: 'EXAMPLE@AdobeOrg', sandbox: 'test', workspaceSlug: 'owned-workspace' };
const presentation = { recipeId: 'decisioning.v1', brand: { name: 'Example' }, scenario: { industry: 'travel', adapter: 'travel-airline.v1' } };
const instance = { instanceId: id, revision: 1, presentation: validatePresentation(presentation),
  bindings: {}, fingerprint: 'original-fingerprint' };

function fakeFirestore() {
  const records = new Map();
  function ref(path) {
    return {
      path, collection: (name) => ({ doc: (key) => ref(`${path}/${name}/${key}`) }),
      async get() { return snapshot(this); },
    };
  }
  const snapshot = (target) => ({ exists: records.has(target.path), data: () => structuredClone(records.get(target.path)) });
  return {
    records, collection: (name) => ({ doc: (key) => ref(`${name}/${key}`) }),
    async runTransaction(fn) {
      const writes = [];
      const result = await fn({
        get: async (target) => snapshot(target),
        set: (target, value) => writes.push(() => records.set(target.path, structuredClone(value))),
        create: (target, value) => writes.push(() => {
          assert.equal(records.has(target.path), false, 'immutable document must not be overwritten');
          records.set(target.path, structuredClone(value));
        }),
        update: (target, patch) => writes.push(() => {
          assert.ok(records.has(target.path));
          records.set(target.path, { ...records.get(target.path), ...structuredClone(patch) });
        }),
      });
      writes.forEach((write) => write());
      return result;
    },
  };
}
function fixture() {
  const db = fakeFirestore();
  let sequence = 0, clock = 100000;
  const ids = [id, id2, 'a121d2db-5a7c-4017-844e-555555555555'];
  return { db, now: () => clock, advance: (amount) => { clock += amount; },
    store: createDemoSetupStore({ db: () => db, now: () => clock, randomId: () => ids[sequence++] }) };
}

test('recipe industries stay aligned with the existing shared generator catalog', async () => {
  const { LAB_INDUSTRY_KEYS } = await import('../tools/aep-lab-profile-mcp/src/industries.mjs');
  assert.deepEqual([...INDUSTRIES].sort(), [...LAB_INDUSTRY_KEYS].sort());
});

test('one normalized presentation contract rejects identity/resource leakage and unsupported adapters', () => {
  assert.deepEqual(validatePresentation({ ...presentation, scenario: { industry: 'retail' } }).scenario, { industry: 'retail', adapter: 'none' });
  for (const extra of [{ ownerUid: 'spoofed' }, { bindings: {} }, { orgId: 'spoofed' }]) {
    assert.throws(() => validatePresentation({ ...presentation, ...extra }), /unsupported fields/);
  }
  assert.throws(() => validatePresentation({ ...presentation, scenario: { industry: 'retail', adapter: 'travel-hospitality.v1' } }), /require the travel/);
  assert.throws(() => validatePresentation({ ...presentation, scenario: { industry: 'hospitality' } }), /Unsupported/);
  assert.throws(() => validatePresentation({ ...presentation, brand: { name: 'Example', logoUrl: 'https://user:password@example.com/logo.png' } }), /without credentials/);
  assert.throws(() => validateBindings({ tags: { propertyId: 'P1', environmentId: 'E1', libraryUrl: 'https://evil.example/launch.js', datastreamId: id } }), /assets.adobedtm/);
  assert.throws(() => validateBindings({ placements: [{ id: 'hero', pageUrl: 'https://example.com/', mount: '#hero', channel: 'code' }] }), /requires json/);
  assert.throws(() => validateBindings({ principalUid: 'spoofed' }), /unsupported/);
});

test('immutable instance revisions use verified scope, optimistic revision and do not overwrite another owner', async () => {
  const { store, db } = fixture();
  const first = await store.save(scope, { presentation, bindings: {} });
  assert.equal(first.revision, 1);
  await assert.rejects(store.get({ ...scope, orgId: 'other' }, id), { status: 404 });
  await assert.rejects(store.save(scope, { instanceId: id, expectedRevision: 0, presentation, bindings: {} }), { status: 409 });
  const next = await store.save(scope, { instanceId: id, expectedRevision: 1, presentation, bindings: {} });
  assert.equal(next.revision, 2);
  assert.equal(db.records.get(`labDemoInstances/${id}/revisions/1`).fingerprint, first.fingerprint);
  assert.notEqual(first.fingerprint, next.fingerprint);
});

test('stable intents are scope/revision/payload bound; claim is single-use and uncertainty keeps the lock', async () => {
  const { store } = fixture();
  const saved = await store.save(scope, { presentation, bindings: {} });
  const op = await store.preview(scope, saved, [], id, 'request-a');
  assert.equal((await store.getIntent(scope, id, 'request-a')).operationId, op.operationId);
  await assert.rejects(store.getIntent(scope, id, 'request-b'), { status: 409 });
  await assert.rejects(store.claim({ ...scope, principalUid: 'another' }, op.operationId, op.fingerprint, op.confirmationPhrase), { status: 404 });
  await store.claim(scope, op.operationId, op.fingerprint, op.confirmationPhrase);
  await assert.rejects(store.claim(scope, op.operationId, op.fingerprint, op.confirmationPhrase), { status: 409 });
  await store.finish(scope, op.operationId, 'reconciliation-required');
  await assert.rejects(store.save(scope, { instanceId: id, expectedRevision: 1, presentation, bindings: {} }), /locked/);
});

test('expired or revised setup cannot claim its old confirmation', async () => {
  const { store, advance } = fixture();
  const saved = await store.save(scope, { presentation, bindings: {} });
  const op = await store.preview(scope, saved, [], id, 'request-a');
  advance(15 * 60 * 1000);
  await assert.rejects(store.claim(scope, op.operationId, op.fingerprint, op.confirmationPhrase), { status: 409 });
});

test('readiness is inert and distinguishes missing IDs, denied reads, uncertainty and browser/runtime evidence', async () => {
  const seen = [];
  const service = createDemoReadinessService({ now: () => 100000, inspect: async (name) => {
    seen.push(name);
    if (name === 'profile') throw Object.assign(new Error('Forbidden'), { status: 403 });
    if (name === 'event') throw Object.assign(new Error('Rate limited'), { status: 429 });
    return { status: 'ready', detail: 'Exact resources only.', coverage: 'exact' };
  } });
  const report = await service.check(scope, { ...instance, bindings: { profile: [{}], event: {} } });
  assert.deepEqual(seen, ['profile', 'event']);
  const statuses = Object.fromEntries(report.capabilities.map((row) => [row.name, row.status]));
  assert.equal(statuses.profile, 'permission-denied');
  assert.equal(statuses.event, 'unknown');
  assert.equal(statuses.tags, 'missing');
  assert.equal(statuses.loyalty, 'not-applicable');
  assert.equal(statuses['browser-sdk'], 'unknown');
  assert.equal(statuses['runtime-acceptance'], 'unknown');
  assert.equal(report.ready, false);
  assert.equal(Date.parse(report.expiresAt) - Date.parse(report.observedAt), 300000);
  assert.notEqual(report.contextFingerprint, digest({ ...scope, sandbox: 'another' }));
});

test('exact channel metadata compares actual page/format and never returns raw secrets', async () => {
  let gets = 0;
  const channel = { get: async () => { gets++; return { id, channel: 'code', status: 'active', secret: 'never-forward',
    channelConfiguration: { format: 'json', platforms: { web: { location: 'hero', webPage: { type: 'url', url: 'https://other.example/' } } } } }; } };
  const inspector = createDemoReadinessInspectors({ auth: { sandbox: 'test' }, channel });
  const result = await inspector.inspect('placements', [{ channelId: id, channel: 'code', pageUrl: 'https://example.com/', format: 'json', location: 'hero' }], { instance });
  assert.equal(result.status, 'misconfigured');
  assert.equal(gets, 1);
  assert.equal(JSON.stringify(result).includes('never-forward'), false);
  const denied = createDemoReadinessInspectors({ auth: {}, channel: { get: async () => { throw Object.assign(new Error('Denied'), { platformStatus: 403 }); } } });
  assert.equal((await denied.inspect('placements', [{ channelId: id }], {})).status, 'permission-denied');
});

test('setup rejects active edits, unbound attachment targets, duplicate/dependency cycles and credentials', () => {
  const base = { ...instance, bindings: { placements: [] } };
  assert.throws(() => validateSteps([{ id: 'edit', adapter: 'catalog-update', params: {} }], base), /Unsupported/);
  assert.throws(() => validateSteps([{ id: 'attach', adapter: 'campaign-package', params: { campaign_id: id, version_id: id2, name: 'Package' } }], base), /bound code/);
  assert.throws(() => validateSteps([{ id: 'draft', adapter: 'campaign-draft', params: { name: 'Draft', secret: 'no' } }], base), /Credential/);
  const draft = { id: 'draft', adapter: 'campaign-draft', params: { name: 'Draft' } };
  assert.throws(() => validateSteps([{ ...draft, dependsOn: ['draft'] }], base), /dependencies/);
  assert.throws(() => validateSteps([draft, draft], base), /unique/);
});

test('verified setup reads back each dependency and rechecks before releasing the scope lock', async () => {
  const { store } = fixture();
  const saved = await store.save(scope, { presentation, bindings: {} });
  const calls = [];
  const adapters = {
    preview: async () => ({ payload: {} }),
    apply: async (step) => { calls.push(`write:${step.id}`); return { id }; },
    readback: async (step) => { calls.push(`read:${step.id}`); return { state: 'verified' }; },
  };
  const readiness = { check: async (_scope, current) => {
    calls.push('recheck');
    assert.equal(current.fingerprint, saved.fingerprint);
    await assert.rejects(store.save(scope, { instanceId: id, expectedRevision: 1, presentation, bindings: {} }), { status: 409 });
    return { ready: false, revision: current.revision };
  } };
  const coordinator = createDemoSetupCoordinator({ store, adapters, readiness, now: () => 100000 });
  const op = await coordinator.preview(scope, { instanceId: id, expectedRevision: 1, intentId: id,
    steps: [{ id: 'first', adapter: 'campaign-draft', params: { name: 'First' } },
      { id: 'second', adapter: 'campaign-draft', params: { name: 'Second' }, dependsOn: ['first'] }] });
  const result = await coordinator.apply(scope, { operationId: op.operationId, confirmed: true, fingerprint: op.fingerprint, confirmationPhrase: op.confirmationPhrase });
  assert.equal(result.state, 'verified');
  assert.deepEqual(result.results.map((step) => step.state), ['verified', 'verified']);
  assert.equal(result.readiness.ready, false, 'Verified setup is not end-to-end runtime readiness');
  assert.deepEqual(calls, ['write:first', 'read:first', 'write:second', 'read:second', 'recheck']);
  assert.equal((await store.save(scope, { instanceId: id, expectedRevision: 1, presentation, bindings: {} })).revision, 2);
});

test('uncertain submission stops dependents and recovery never applies or replays', async () => {
  const { store } = fixture();
  const saved = await store.save(scope, { presentation, bindings: {} });
  const calls = [];
  const adapters = {
    preview: async () => ({ operationId: id2, phrase: 'exact', payload: {} }),
    apply: async (step) => { calls.push(`write:${step.id}`); throw new Error('network uncertain'); },
    readback: async (step) => { calls.push(`read:${step.id}`); return { state: 'unknown' }; },
  };
  const coordinator = createDemoSetupCoordinator({ store, adapters, readiness: { check: async () => { throw new Error('Must not continue'); } }, now: () => 100000 });
  const op = await coordinator.preview(scope, { instanceId: saved.instanceId, expectedRevision: 1, intentId: id,
    steps: [{ id: 'first', adapter: 'campaign-draft', params: { name: 'First' } },
      { id: 'dependent', adapter: 'campaign-draft', params: { name: 'Second' }, dependsOn: ['first'] }] });
  const input = { operationId: op.operationId, confirmed: true, fingerprint: op.fingerprint, confirmationPhrase: op.confirmationPhrase };
  const stopped = await coordinator.apply(scope, input);
  assert.equal(stopped.state, 'reconciliation-required');
  assert.deepEqual(calls, ['write:first']);
  await coordinator.status(scope, op.operationId);
  assert.deepEqual(calls, ['write:first', 'read:first']);
  await assert.rejects(coordinator.apply(scope, input), { status: 409 });
  assert.equal(calls.filter((call) => call.startsWith('write:')).length, 1);
});

test('scope derives verified principal, server org and existing workspace ownership; spoofing never substitutes them', async () => {
  const deps = {
    ADOBE_IMS_ORG: { value: () => scope.orgId }, resolveGenerationPrefsPrincipal: async () => ({ ok: true, uid: scope.principalUid, keySandbox: 'test', authSource: 'mcp_key' }),
    sandboxGrantGuard: { checkPrincipalGrant: async () => ({ ok: true }) },
    labUserSandboxStore: { getWorkspaceProfile: async () => ({ workspaceSlug: scope.workspaceSlug }) },
    labRtdbProvisionService: { userOwnsWorkspace: async (_db, uid, slug) => uid === scope.principalUid && slug === scope.workspaceSlug },
  };
  const req = { headers: { 'x-aep-lab-mcp-key': 'not-a-real-key' }, method: 'GET' };
  assert.deepEqual((await resolveDemoSetupScope(req, deps, { sandbox: 'test', principalUid: 'spoof', workspaceSlug: 'spoof' })).scope, scope);
  await assert.rejects(resolveDemoSetupScope(req, deps, { sandbox: 'other' }), { status: 403 });
  await assert.rejects(resolveDemoSetupScope({ ...req, headers: { ...req.headers, 'x-gw-ims-org-id': 'WRONG@AdobeOrg' } }, deps, { sandbox: 'test' }), { status: 403 });
  const denied = await resolveDemoSetupScope(req, { ...deps, sandboxGrantGuard: { checkPrincipalGrant: async () => ({ ok: false, status: 403 }) } }, { sandbox: 'test' });
  assert.equal(denied.status, 403);
});

test('readiness GET validates request fields before auth or any resource write', async () => {
  let authenticated = false;
  const handler = registerDemoSetupRoutes({
    onRequest: (_options, fn) => fn, profileFnOpts: {}, setCors() {}, demoSetupStore: {},
    resolveGenerationPrefsPrincipal: async () => { authenticated = true; throw new Error('Must not authenticate invalid fields.'); },
  }).demoSetupProxy;
  let status, payload;
  await handler({ method: 'GET', headers: {}, query: { action: 'readiness', sandbox: 'test', instanceId: id, provision: true } },
    { set() {}, status(code) { status = code; return this; }, json(value) { payload = value; return this; } });
  assert.equal(status, 400);
  assert.equal(payload.ok, false);
  assert.equal(authenticated, false);
});
