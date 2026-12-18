'use strict';

const { describe, it, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const genericProfileConnectionStore = require('../genericProfileConnectionStore');
const fsiProfileConnectionStore = require('../fsiProfileConnectionStore');
const profileTableHelpers = require('../profileTableHelpers');
const { handleProfileGenerate } = require('../profileGenerateService');
const { encodeGeohash } = require('../profilePlaceContext');
const schemaViewerService = require('../schemaViewerService');
const generationSchema = require('./fixtures/profileGenerationSchema.cjs');

beforeEach((t) => {
  t.mock.method(schemaViewerService, 'fetchSchemaById', async () => generationSchema);
});

function makeRes() {
  return {
    statusCode: 0,
    body: null,
    set() { return this; },
    setHeader() {},
    status(c) { this.statusCode = c; return this; },
    json(b) { this.body = b; return this; },
    send(b) { this.body = b; return this; },
  };
}

function ctx(overrides = {}) {
  return {
    setCors: () => {},
    resolveSandboxForProfileBody: () => 'apalmer',
    getAdobeAccessToken: async () => 'token',
    getMergeTokenSecret: () => 'offline-test-secret',
    clientId: 'client',
    orgId: 'org@AdobeOrg',
    ...overrides,
  };
}

const RIYADH = {
  'profilePlaceContext.latitude': 24.7743,
  'profilePlaceContext.longitude': 46.6384,
  'profilePlaceContext.accuracyMeters': 150,
  'profilePlaceContext.neighborhood': 'Al Nakheel',
  'profilePlaceContext.city': 'Riyadh',
  'profilePlaceContext.regionCode': 'SA-01',
  'profilePlaceContext.countryCode': 'SA',
  'profilePlaceContext.lastSeenAt': '2026-07-10T08:15:00Z',
  'profilePlaceContext.source': 'mcp-persona',
};

async function generate(body, context) {
  const res = makeRes();
  await handleProfileGenerate({ method: 'POST', query: {}, headers: {}, body }, res, context || ctx());
  return res;
}

describe('POST /api/profile/generate resolved schema', () => {
  const connection = async () => ({
    streaming: {
      url: 'https://dcs.adobedc.net/collection/offline',
      flowId: 'offline-flow',
      datasetId: 'offline-dataset',
      schemaId: 'https://ns.adobe.com/demoemea/schemas/offline',
    },
  });

  it('guarded browser streams use the exact SDK ECID and signed continuation, never an association to another generated ECID', async t => {
    const sdkEcid = '22345678901234567890123456789012345678';
    t.mock.method(genericProfileConnectionStore, 'get', connection);
    t.mock.method(fsiProfileConnectionStore, 'get', connection);
    const records = [];
    t.mock.method(globalThis, 'fetch', async (_url, init) => {
      records.push(JSON.parse(init.body).body.xdmEntity);
      return { ok: true, status: 200, text: async () => '{}' };
    });
    const context = ctx({ demoBrowserIdentity: sdkEcid });
    const first = await generate({ email: 'browser@example.com', industry: 'generic',
      attributes: { 'person.name.firstName': 'Custom' }, issueAppendToken: true }, context);
    assert.equal(first.statusCode, 200, JSON.stringify(first.body));
    const second = await generate({ email: 'browser@example.com', industry: 'fsi',
      attributes: { 'industryFsi.financialProducts.mortgage': false },
      appendIfExisting: true, appendToken: first.body.appendToken }, context);
    assert.equal(second.statusCode, 200, JSON.stringify(second.body));
    assert.equal(records.length, 2);
    for (const record of records) {
      assert.equal(record.identityMap.ECID[0].id, sdkEcid);
      assert.equal(record._demoemea.identification.core.ecid, sdkEcid);
      assert.equal(record.identityMap.Email[0].id, 'browser@example.com');
    }
    assert.equal(records[1]._demoemea.industryFsi.financialProducts.mortgage, false);
    const mismatch = await generate({ email: 'browser@example.com', industry: 'fsi',
      appendIfExisting: true, appendToken: first.body.appendToken },
    ctx({ demoBrowserIdentity: '32345678901234567890123456789012345678' }));
    assert.equal(mismatch.statusCode, 409);
    assert.equal(records.length, 2);
  });

  it('schema dry-run returns expected writable values without a DCS write; client ECID overrides remain ignored', async t => {
    t.mock.method(genericProfileConnectionStore, 'get', connection);
    t.mock.method(globalThis, 'fetch', async () => assert.fail('dry-run must not stream'));
    const result = await generate({
      email: 'browser@example.com', ecid: '92345678901234567890123456789012345678',
      industry: 'generic', attributes: { 'person.name.firstName': 'Preview' },
    }, ctx({ demoDryRun: true, demoBrowserIdentity: '22345678901234567890123456789012345678' }));
    assert.equal(result.statusCode, 200);
    assert.equal(result.body.ecid, '22345678901234567890123456789012345678');
    assert.equal(result.body.persistenceAttributes['person.name.firstName'], 'Preview');
  });

  it('streams canonical consent/language leaves and returns the exact persistence expectations', async (t) => {
    t.mock.method(genericProfileConnectionStore, 'get', connection);
    let wire;
    t.mock.method(globalThis, 'fetch', async (_url, init) => {
      wire = JSON.parse(init.body).body.xdmEntity;
      return { ok: true, status: 200, text: async () => '{}' };
    });
    const res = await generate({
      email: 'offline@example.com', industry: 'generic',
      attributes: {
        'consents.marketing.val': 'n',
        'optInOut._channels.push': 'out',
        'optInOut._channels.whatsapp': 'not_provided',
        'personalEmail.language': 'de-DE',
        'preferences.preferredLanguage': 'de-DE',
        '_demoemea.consents.marketing.preferred': 'email',
        '_demoemea.preferredLanguage': 'de-DE',
      },
    });
    assert.equal(res.statusCode, 200, JSON.stringify(res.body));
    assert.equal(wire.consents.marketing.push.val, 'n');
    assert.equal(wire.consents.marketing.whatsApp.val, 'u');
    assert.equal(wire.consents.marketing.val, undefined);
    assert.equal(wire._demoemea.preferredLanguage, undefined);
    assert.equal(wire.demoemea, undefined);
    assert.equal(wire.preferredLanguage, 'de-DE');
    assert.equal(wire.identityMap.Email[0].id, 'offline@example.com');
    assert.equal(wire.identityMap.ECID[0].id, res.body.ecid);
    assert.equal(res.body.persistenceAttributes['consents.marketing.push.val'], 'n');
    assert.equal(res.body.persistenceAttributes.preferredLanguage, 'de-DE');
    assert.equal(res.body.schemaAlignment.mappedPaths.length, 7);
    assert.deepEqual(res.body.sentToAep.body.xdmEntity, wire);
  });

  it('rejects unsupported requested paths before sending any stream', async (t) => {
    t.mock.method(genericProfileConnectionStore, 'get', connection);
    t.mock.method(globalThis, 'fetch', async () => assert.fail('must not stream'));
    const res = await generate({
      email: 'offline@example.com', industry: 'generic',
      attributes: { 'notInSchema.example': 'value' },
    });
    assert.equal(res.statusCode, 422);
    assert.equal(res.body.code, 'GENERATION_ATTRIBUTES_UNSUPPORTED');
    assert.deepEqual(res.body.invalidPaths, ['notInSchema.example']);
  });

  it('fails closed when the resolved schema is unavailable without streaming', async (t) => {
    t.mock.method(genericProfileConnectionStore, 'get', connection);
    t.mock.method(schemaViewerService, 'fetchSchemaById', async () => { throw new Error('schema unavailable'); });
    t.mock.method(globalThis, 'fetch', async () => assert.fail('must not stream'));
    const res = await generate({ email: 'offline@example.com', industry: 'generic', attributes: {} });
    assert.equal(res.statusCode, 503);
    assert.equal(res.body.code, 'GENERATION_SCHEMA_UNAVAILABLE');
  });

  it('distinguishes a connection-store outage from missing configuration without streaming', async (t) => {
    t.mock.method(genericProfileConnectionStore, 'get', async () => { throw new Error('store unavailable'); });
    t.mock.method(globalThis, 'fetch', async () => assert.fail('must not stream'));
    const res = await generate({ email: 'offline@example.com', industry: 'generic', attributes: {} });
    assert.equal(res.statusCode, 503);
    assert.equal(res.body.code, 'CONNECTION_LOOKUP_FAILED');
    assert.match(res.body.error, /could not be loaded/);
    assert.ok(res.body.correlationId);
  });

  it('still identifies a genuinely unconfigured connection', async (t) => {
    t.mock.method(genericProfileConnectionStore, 'get', async () => null);
    t.mock.method(globalThis, 'fetch', async () => assert.fail('must not stream'));
    const res = await generate({ email: 'offline@example.com', industry: 'generic', attributes: {} });
    assert.equal(res.statusCode, 400);
    assert.match(res.body.error, /not configured/);
  });
});

describe('POST /api/profile/generate place context', () => {
  it('rejects place context for a non-generic industry before any AEP call', async () => {
    const res = await generate(
      { email: 'p@example.com', industry: 'retail', attributes: { ...RIYADH } },
      ctx({ getAdobeAccessToken: async () => { throw new Error('must not fetch a token'); } }),
    );
    assert.equal(res.statusCode, 400);
    assert.match(res.body.error, /generic/i);
    assert.equal(res.body.invalidPath, '_demoemea.profilePlaceContext');
  });

  it('400s with the offending leaf on invalid place context before any AEP call', async () => {
    const res = await generate(
      {
        email: 'p@example.com',
        industry: 'generic',
        attributes: { ...RIYADH, 'profilePlaceContext.countryCode': 'sa' },
      },
      ctx({ getAdobeAccessToken: async () => { throw new Error('must not fetch a token'); } }),
    );
    assert.equal(res.statusCode, 400);
    assert.match(res.body.error, /countryCode/);
    assert.equal(res.body.invalidPath, '_demoemea.profilePlaceContext.countryCode');
  });

  it('streams normalized place context under the tenant with a derived geohash', async (t) => {
    t.mock.method(genericProfileConnectionStore, 'get', async () => ({
      streaming: {
        url: 'https://dcs.adobedc.net/collection/abc',
        flowId: 'flow-1',
        datasetId: 'ds-1',
        schemaId: 'https://ns.adobe.com/demoemea/schemas/x',
        xdmKey: '_demoemea',
      },
    }));
    let sent = null;
    t.mock.method(globalThis, 'fetch', async (_url, init) => {
      sent = JSON.parse(init.body);
      return { ok: true, status: 200, text: async () => '{"inletId":"abc"}' };
    });
    const res = await generate({
      email: 'p@example.com',
      industry: 'generic',
      attributes: { ...RIYADH, 'person.name.firstName': 'Noura' },
    });
    assert.equal(res.statusCode, 200, JSON.stringify(res.body));
    assert.equal(res.body.accepted, true);
    assert.equal(res.body.upsVerified, false);
    assert.deepEqual(res.body.receipt, { stage: 'inlet-accepted', upsVerified: false, retrySafe: false });
    const entity = sent.body.xdmEntity;
    assert.deepEqual(entity._demoemea.profilePlaceContext, {
      latitude: 24.7743,
      longitude: 46.6384,
      accuracyMeters: 150,
      neighborhood: 'Al Nakheel',
      city: 'Riyadh',
      regionCode: 'SA-01',
      countryCode: 'SA',
      lastSeenAt: '2026-07-10T08:15:00Z',
      source: 'mcp-persona',
      geohash: encodeGeohash(24.7743, 46.6384, 7),
    });
    assert.equal(entity.profilePlaceContext, undefined, 'not at root');
  });

  it('defaults source to profile-update when the caller omits it', async (t) => {
    t.mock.method(genericProfileConnectionStore, 'get', async () => ({
      streaming: {
        url: 'https://dcs.adobedc.net/collection/abc',
        flowId: 'flow-1',
        datasetId: 'ds-1',
        schemaId: 'https://ns.adobe.com/demoemea/schemas/x',
      },
    }));
    let sent = null;
    t.mock.method(globalThis, 'fetch', async (_url, init) => {
      sent = JSON.parse(init.body);
      return { ok: true, status: 200, text: async () => '{}' };
    });
    const attrs = { ...RIYADH };
    delete attrs['profilePlaceContext.source'];
    const res = await generate({ email: 'p@example.com', industry: 'generic', attributes: attrs });
    assert.equal(res.statusCode, 200, JSON.stringify(res.body));
    assert.equal(sent.body.xdmEntity._demoemea.profilePlaceContext.source, 'profile-update');
  });

  it('leaves profiles without place context untouched', async (t) => {
    t.mock.method(genericProfileConnectionStore, 'get', async () => ({
      streaming: {
        url: 'https://dcs.adobedc.net/collection/abc',
        flowId: 'flow-1',
        datasetId: 'ds-1',
        schemaId: 'https://ns.adobe.com/demoemea/schemas/x',
      },
    }));
    let sent = null;
    t.mock.method(globalThis, 'fetch', async (_url, init) => {
      sent = JSON.parse(init.body);
      return { ok: true, status: 200, text: async () => '{}' };
    });
    const res = await generate({
      email: 'p@example.com',
      industry: 'generic',
      attributes: { 'person.name.firstName': 'Noura' },
    });
    assert.equal(res.statusCode, 200, JSON.stringify(res.body));
    assert.equal(sent.body.xdmEntity._demoemea.profilePlaceContext, undefined);
  });
});

describe('POST /api/profile/generate geo mirror', () => {
  const connection = async () => ({
    streaming: {
      url: 'https://dcs.adobedc.net/collection/abc',
      flowId: 'flow-1',
      datasetId: 'ds-1',
      schemaId: 'https://ns.adobe.com/demoemea/schemas/x',
    },
  });

  describe('POST /api/profile/generate continuation token', () => {
    const connection = async () => ({
      streaming: {
        url: 'https://dcs.adobedc.net/collection/abc',
        flowId: 'flow-1',
        datasetId: 'ds-1',
        schemaId: 'https://ns.adobe.com/demoemea/schemas/x',
      },
    });

    it('reuses the generic ECID for the industry overlay without an UPS lookup', async (t) => {
      t.mock.method(genericProfileConnectionStore, 'get', connection);
      t.mock.method(fsiProfileConnectionStore, 'get', connection);
      let upsLookupCount = 0;
      t.mock.method(profileTableHelpers, 'resolveExistingEcidForProfileMerge', async () => {
        upsLookupCount += 1;
        return { ecid: null, diagnostics: { namespacesAttempted: [] } };
      });
      const sent = [];
      t.mock.method(globalThis, 'fetch', async (_url, init) => {
        sent.push(JSON.parse(init.body));
        return { ok: true, status: 200, text: async () => '{}' };
      });

      const base = await generate({
        email: 'person@example.com',
        industry: 'generic',
        issueAppendToken: true,
        attributes: { 'personalEmail.address': 'person@example.com' },
      });
      assert.equal(base.statusCode, 200, JSON.stringify(base.body));
      assert.equal(typeof base.body.appendToken, 'string');

      const overlay = await generate({
        email: 'person@example.com',
        industry: 'fsi',
        appendIfExisting: true,
        appendToken: base.body.appendToken,
        attributes: {
          'industryFsi.householdIncomeBand': '50k_100k',
          'industryFsi.creditScoreBand': 'fair',
          'industryFsi.lifeStage': 'student',
          'industryFsi.employment': 'student',
          'industryFsi.primaryBankingChannel': 'online',
          'industryFsi.financialProducts.checking': true,
          'industryFsi.financialProducts.savings': true,
          'industryFsi.financialProducts.creditCard': false,
          'industryFsi.financialProducts.mortgage': false,
          'industryFsi.financialProducts.investment': false,
          'industryFsi.financialProducts.loan': false,
        },
      });
      assert.equal(overlay.statusCode, 200, JSON.stringify(overlay.body));
      assert.equal(overlay.body.ecid, base.body.ecid);
      assert.equal(overlay.body.ecidSource, 'continuation_token');
      assert.equal(upsLookupCount, 0);
      assert.equal(sent.length, 2);
      assert.equal(sent[1].body.xdmEntity._demoemea.identification.core.ecid, base.body.ecid);
      assert.deepEqual(sent[1].body.xdmEntity._demoemea.industryFsi, {
        householdIncomeBand: '50k_100k',
        creditScoreBand: 'fair',
        lifeStage: 'student',
        employment: 'student',
        primaryBankingChannel: 'online',
        financialProducts: {
          checking: true, savings: true, creditCard: false,
          mortgage: false, investment: false, loan: false,
        },
      });
      assert.equal(sent[1].body.xdmEntity.identityMap.Email[0].id, 'person@example.com');
      assert.equal(sent[1].body.xdmEntity.identityMap.ECID[0].id, base.body.ecid);
      assert.equal(JSON.stringify(sent).includes(base.body.appendToken), false);
    });

    it('rejects a continuation token whose email/sandbox scope does not match', async (t) => {
      const res = await generate({
        email: 'other@example.com',
        industry: 'fsi',
        appendIfExisting: true,
        appendToken: 'invalid.token',
        attributes: { 'industryFsi.creditScoreBand': 'good' },
      });
      assert.equal(res.statusCode, 409);
      assert.equal(res.body.code, 'MERGE_TOKEN_INVALID');
    });
  });

  function recordingMirror(result = { written: true, collection: 'labGeoProfilePlaces', docId: 'apalmer__h' }) {
    const calls = [];
    return {
      calls,
      async recordProfilePlace(input) {
        calls.push(input);
        return result;
      },
    };
  }

  it('mirrors the normalized place after AEP accepts the profile and reports it', async (t) => {
    t.mock.method(genericProfileConnectionStore, 'get', connection);
    t.mock.method(globalThis, 'fetch', async () => ({ ok: true, status: 200, text: async () => '{}' }));
    const geoMirror = recordingMirror();
    const res = await generate(
      { email: 'p@example.com', industry: 'generic', attributes: { ...RIYADH } },
      ctx({ geoMirror }),
    );
    assert.equal(res.statusCode, 200, JSON.stringify(res.body));
    assert.equal(geoMirror.calls.length, 1);
    const call = geoMirror.calls[0];
    assert.equal(call.sandbox, 'apalmer');
    assert.equal(call.email, 'p@example.com');
    assert.equal(call.ecid, res.body.ecid);
    assert.equal(call.place.latitude, 24.7743);
    assert.equal(call.place.geohash, encodeGeohash(24.7743, 46.6384, 7));
    assert.deepEqual(res.body.geoMirror, { written: true, collection: 'labGeoProfilePlaces', docId: 'apalmer__h' });
  });

  it('does not mirror when AEP rejects the profile', async (t) => {
    t.mock.method(genericProfileConnectionStore, 'get', connection);
    t.mock.method(globalThis, 'fetch', async () => ({ ok: false, status: 400, text: async () => '{"message":"bad"}' }));
    const geoMirror = recordingMirror();
    const res = await generate(
      { email: 'p@example.com', industry: 'generic', attributes: { ...RIYADH } },
      ctx({ geoMirror }),
    );
    assert.equal(res.statusCode, 502);
    assert.equal(geoMirror.calls.length, 0);
    assert.equal(res.body.geoMirror, undefined);
  });

  it('surfaces a mirror failure in the response without failing the AEP generate', async (t) => {
    t.mock.method(genericProfileConnectionStore, 'get', connection);
    t.mock.method(globalThis, 'fetch', async () => ({ ok: true, status: 200, text: async () => '{}' }));
    const geoMirror = recordingMirror({ written: false, error: 'firestore down' });
    const res = await generate(
      { email: 'p@example.com', industry: 'generic', attributes: { ...RIYADH } },
      ctx({ geoMirror }),
    );
    assert.equal(res.statusCode, 200);
    assert.deepEqual(res.body.geoMirror, { written: false, error: 'firestore down' });
  });
});
