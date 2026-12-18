'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const schemaViewer = require('../schemaViewerService');
const profiles = require('../profileTableHelpers');
const connections = require('../genericProfileConnectionStore');
const flowLookup = require('../consentFlowLookup');
const { handleProfileGenerate } = require('../profileGenerateService');
const { OPERATIONAL_SCHEMA } = require('../loyaltyDemoRegistration');
const OLD = '12345678901234567890123456789012345678';
const FRESH = '22345678901234567890123456789012345678';

async function run(t, changes = {}, options = {}) {
  const schema = structuredClone(require('./fixtures/profileGenerationSchema.cjs'));
  schema.$id = OPERATIONAL_SCHEMA; schema.title = 'Operational - Profile - Schema';
  schema['meta:immutableTags'] = ['union'];
  schema.properties._demoemea.properties.loyaltyDetails = { type: 'object', additionalProperties: true };
  if (options.unsupported) delete schema.properties._demoemea.properties.loyaltyDetails;
  t.mock.method(schemaViewer, 'fetchSchemaById', async () => schema);
  t.mock.method(profiles, 'fetchUpsProfileEntities', async (_email, sandbox, _token, _client, _org, ns, opts) => {
    assert.equal(sandbox, options.sandbox || 'kirkham');
    assert.equal(ns, 'email'); assert.equal(opts.strictRead, true);
    return options.exists ? { person: { entity: { testProfile: true } } } : {};
  });
  t.mock.method(schemaViewer, 'fetchCatalogDatasetsList', async () => ({ datasets: options.ambiguous ? [
    { id: 'dataset', schemaId: OPERATIONAL_SCHEMA }, { id: 'other', schemaId: OPERATIONAL_SCHEMA },
  ] : [{ id: 'dataset', schemaId: OPERATIONAL_SCHEMA }] }));
  t.mock.method(connections, 'get', async () => ({ streaming: {
    schemaId: OPERATIONAL_SCHEMA, datasetId: 'dataset', flowId: 'flow', xdmKey: '_demoemea',
  } }));
  t.mock.method(flowLookup, 'lookupConsentHttpFlow', async sandbox => ({
    ok: true, sandbox, url: options.badInlet ? 'https://example.invalid/collection/private' : 'https://dcs.adobedc.net/collection/fixture',
  }));
  const writes = [], reads = [];
  t.mock.method(globalThis, 'fetch', async (input, init) => {
    const url = new URL(input);
    if (init.method === 'POST') {
      writes.push({ url: url.href, headers: init.headers, payload: JSON.parse(init.body) });
      if (options.network) throw new TypeError('Offline transport failure');
      return { ok: true, status: 200, text: async () => options.noReceipt ? '{}' :
        '{"inletId":"inlet-fixture","xactionId":"transaction-fixture"}' };
    }
    reads.push(url);
    assert.equal(init.headers['x-sandbox-name'], options.sandbox || 'kirkham');
    let data;
    if (url.pathname.endsWith('/flows/flow')) data = { items: [{ id: 'flow', state: 'enabled', targetConnectionIds: ['target'] }] };
    else if (url.pathname.endsWith('/flows')) data = { items: [{ id: 'flow', state: 'enabled', targetConnectionIds: ['target'] }] };
    else if (url.pathname.includes('/targetConnections/')) data = { items: [{ params: { dataSetId: options.wrongTarget ? 'wrong' : 'dataset' } }] };
    else if (url.pathname.includes('/dataSets/')) data = { dataset: { schemaRef: { id: OPERATIONAL_SCHEMA },
      tags: { unifiedProfile: options.disabled ? [] : ['enabled:true'] } } };
    else if (url.pathname.endsWith('/descriptors')) data = { results: [{
      '@type': 'xdm:descriptorIdentity', 'xdm:sourceSchema': OPERATIONAL_SCHEMA,
      'xdm:sourceProperty': '/_demoemea/identification/core/email', 'xdm:namespace': 'Email',
      'xdm:isPrimary': !options.nonPrimary,
    }] };
    else assert.fail('Unsupported read: ' + url);
    return { ok: true, status: 200, json: async () => data };
  });
  const res = { set() {}, status(code) { this.statusCode = code; return this; },
    json(data) { this.body = data; }, send() {} };
  await require('../loyaltyDemoRegistration').handleRegistration({ method: 'POST', headers: {}, body: {
    registrationMode: 'loyalty-demo', sandbox: options.sandbox || 'kirkham',
    firstName: 'Alex', lastName: 'Demo', email: 'kirkham+13122026-01@adobetest.com',
    customerId: '0012345', loyaltyId: '0056789', propensity: 75, points: 0,
    ecid: FRESH, previousEcid: OLD, consentAll: true, ...changes,
  } }, res, {
    setCors() {}, resolveSandboxForProfileBody: req => req.body.sandbox,
    getAdobeAccessToken: async () => 'offline-secret', clientId: 'client', orgId: 'org@AdobeOrg',
  });
  return { res, writes, reads };
}

test('preserved Operational binding adapter uses the real browser ECID without provisioning', async t => {
  const { res, writes } = await run(t);
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  assert.equal(writes.length, 1);
  const entity = writes[0].payload.body.xdmEntity;
  assert.equal(entity._demoemea.identification.core.ecid, FRESH);
  assert.equal(entity._demoemea.identification.core.crmId, '0012345');
  assert.equal(entity._demoemea.identification.core.loyaltyId, '0056789');
  assert.equal(entity._demoemea.loyaltyDetails.points, 0);
  assert.equal(entity._demoemea.scoring.core.propensityScore, 75);
  assert.equal(entity.identityMap.Email[0].primary, true);
  assert.equal(entity.identityMap.ECID[0].id, FRESH);
  assert.equal(entity.consents.marketing.whatsApp.val, 'y');
  assert.equal(entity.testProfile, true);
  assert.equal(res.body.accepted, true);
  assert.equal(res.body.sandbox, 'kirkham');
  assert.equal(res.body.receipt.retrySafe, false);
  assert.equal(JSON.stringify(res.body).includes('offline-secret'), false);
});

for (const [name, changes, options] of [
  ['unchanged ECID', { ecid: OLD }, {}],
  ['fabricated noncanonical ECID', { ecid: 'fake-ecid' }, {}],
  ['missing consent', { consentAll: false }, {}],
  ['invalid propensity', { propensity: 101 }, {}],
  ['existing email', {}, { exists: true }],
  ['ambiguous dataset', {}, { ambiguous: true }],
  ['Profile-disabled dataset', {}, { disabled: true }],
  ['nonprimary Email identity', {}, { nonPrimary: true }],
  ['wrong flow target', {}, { wrongTarget: true }],
  ['unsupported field', {}, { unsupported: true }],
  ['unsafe inlet', {}, { badInlet: true }],
]) {
  test('blocks ' + name + ' without a profile write', async t => {
    const { res, writes } = await run(t, changes, options);
    assert.notEqual(res.statusCode, 200);
    assert.equal(res.body.submitted, false);
    assert.equal(writes.length, 0);
  });
}
for (const option of ['network', 'noReceipt']) {
  test('preserves unknown ingestion outcome with no write retry: ' + option, async t => {
    const { res, writes } = await run(t, {}, { [option]: true });
    assert.notEqual(res.statusCode, 200);
    assert.equal(res.body.submitted, true);
    assert.equal(res.body.retrySafe, false);
    assert.equal(writes.length, 1);
    assert.equal(res.body.persistenceAttributes['_demoemea.identification.core.ecid'], FRESH);
  });
}
test('other sandboxes reuse their reviewed saved connection', async t => {
  const { res, writes } = await run(t, {}, { sandbox: 'other-demo' });
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  assert.equal(writes.length, 1);
  assert.equal(writes[0].headers['sandbox-name'], 'other-demo');
});

test('read-only capability check cannot call Adobe or create a profile', async () => {
  const res = { set() {}, status(code) { this.statusCode = code; return this; },
    json(data) { this.body = data; } };
  await handleProfileGenerate({ method: 'GET', query: { registrationMode: 'loyalty-demo', sandbox: 'kirkham' } }, res, {
    setCors() {}, resolveSandboxForProfileBody: req => req.query.sandbox,
    getAdobeAccessToken: async () => assert.fail('Capability check must not call Adobe'),
  });
  assert.equal(res.statusCode, 410);
  assert.equal(res.body.supported, false);
  assert.equal(res.body.submitted, false);
});
