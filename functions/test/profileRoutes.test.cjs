'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { registerProfileRoutes } = require('../profileRoutes');

describe('registerProfileRoutes', () => {
  it('registers profile handlers with the bound continuation secret and read-only readiness', async () => {
    let signingSecret = 'offline-signing-secret';
    let readError = null;
    const eventReads = [];
    const profileTableHelpers = {
      async fetchUpsProfileEntities() {
        if (readError) throw readError;
        return {};
      },
      buildProfileTablePayload: () => ({ found: true }),
      buildIndustryWritabilityMap: async () => ({}),
      enrichProfileTablePayloadWithWritability: () => {},
    };
    const onRequest = (_opts, handler) => ({ __handler: handler });
    const routes = registerProfileRoutes({
      onRequest,
      REGION: 'us-central1',
      PROFILE_FN_SECRETS: [],
      RESOLVED_ADOBE_SANDBOX: 'apalmer',
      profileFnOpts: { region: 'us-central1' },
      setCors: () => {},
      resolveSandboxFromQuery: () => 'apalmer',
      resolveSandboxForProfileBody: () => 'apalmer',
      getAdobeAccessToken: async () => 'token',
      ADOBE_CLIENT_ID: { value: () => 'client' },
      ADOBE_CLIENT_SECRET: { value: () => signingSecret },
      ADOBE_IMS_ORG: { value: () => 'org' },
      profileTableHelpers,
      ipadEventProxy: { handleIpadEventPost: async () => {} },
      industryAttributeMap: { getAttributeOwnershipPayload: () => ({}) },
      profileInfraStatusAllSvc: { runProfileInfraStatusAll: async () => ({}) },
      genericProfileInfraService: {},
      travelProfileInfraService: {},
      fsiProfileInfraService: {},
      telecomProfileInfraService: {},
      retailProfileInfraService: {},
      mediaProfileInfraService: {},
      sportsProfileInfraService: {},
      genericProfileConnectionStore: {},
      travelProfileConnectionStore: {},
      fsiProfileConnectionStore: {},
      telecomProfileConnectionStore: {},
      retailProfileConnectionStore: {},
      mediaProfileConnectionStore: {},
      sportsProfileConnectionStore: {},
      consentFlowLookup: { lookupConsentHttpFlow: async () => ({}) },
      serializeFirestoreRecord: (r) => r,
      CONSENT_STORE_FN_OPTS: { region: 'us-central1' },
      profileStreamingCore: {},
      profileGenerateService: {
        handleProfileGenerate: async (_req, _res, context) => {
          assert.equal(context.getMergeTokenSecret(), 'offline-signing-secret');
        },
      },
      consentManagerLegacy: {},
      consentInfraService: {},
      profileAudiences: {},
      profileConsentPayload: {},
      profileEventsService: { async buildEventsPayload(...args) { eventReads.push(args); return { events: [] }; } },
    });

    for (const name of [
      'profileUpdateProxy',
      'profileGenerateProxy',
      'consentManagerLegacyUpdate',
      'profileAudiencesProxy',
      'profileConsentProxy',
      'profileEventsProxy',
      'profileTableProxy',
      'profileInfraStatusAll',
    ]) {
      assert.equal(typeof routes[name], 'object', `missing ${name}`);
    }
    await routes.profileGenerateProxy.__handler({}, {});
    let response;
    await routes.profileInfraStatusAll.__handler({ method: 'GET', query: {}, headers: {} }, {
      status(code) { assert.equal(code, 200); return this; },
      json(body) { response = body; },
    });
    assert.deepEqual(response.profileContinuation, { ready: true, code: null });
    assert.equal(JSON.stringify(response).includes('offline-signing-secret'), false);
    signingSecret = '';
    await routes.profileInfraStatusAll.__handler({ method: 'GET', query: {}, headers: {} }, {
      status(code) { assert.equal(code, 200); return this; },
      json(body) { response = body; },
    });
    assert.deepEqual(response.profileContinuation, { ready: false, code: 'MERGE_TOKEN_SECRET_UNAVAILABLE' });

    for (const [method, query, error, expectedStatus] of [
      ['GET', { identifier: 'offline@example.com' }, null, 200],
      ['GET', { identifier: 'offline@example.com' }, Object.assign(new Error('Not indexed'), { code: 'UPS_ENTITY_NOT_FOUND' }), 404],
      ['GET', { identifier: 'offline@example.com' }, new Error('UPS unavailable'), 500],
      ['GET', {}, null, 400],
      ['POST', {}, null, 405],
      ['OPTIONS', {}, null, 204],
    ]) {
      readError = error;
      const headers = {};
      await routes.profileTableProxy.__handler({ method, query }, {
        set(name, value) { headers[name] = value; return this; },
        status(code) { assert.equal(code, expectedStatus); return this; },
        json() {},
        send() {},
      });
      assert.equal(headers['Cache-Control'], 'private, no-store, max-age=0', `${method} ${expectedStatus}`);
    }
    for (const realtime of [undefined, 'true', 'false']) {
      const headers = {};
      await routes.profileEventsProxy.__handler({
        method: 'GET', query: { identifier: 'member@example.test', namespace: 'email', realtime },
      }, {
        set(name, value) { headers[name] = value; return this; },
        status(code) { assert.equal(code, 200); return this; },
        json(body) { assert.deepEqual(body, { events: [] }); },
      });
      assert.equal(headers['Cache-Control'], 'private, no-store, max-age=0');
      assert.deepEqual(eventReads.at(-1), ['member@example.test', 'email', 'apalmer', 'token', 'client', 'org',
        { realtime: realtime === 'true' }]);
    }
  });

  it('production registration injects the already-bound signing secret into profile routes', () => {
    const { readFileSync } = require('node:fs');
    const source = readFileSync(require.resolve('../index.js'), 'utf8');
    const registration = source.match(/registerProfileRoutes\(\{([\s\S]*?)\n  \}\)/);
    assert.ok(registration);
    assert.match(registration[1], /\bADOBE_CLIENT_SECRET\b/);
    assert.match(source, /const PROFILE_FN_SECRETS = \[[^\]]*\bADOBE_CLIENT_SECRET\b/);
  });
});

describe('profileUpdateProxy place context (dryRun)', () => {
  const profileStreamingCore = require('../profileStreamingCore');
  const { encodeGeohash } = require('../profilePlaceContext');

  function makeUpdateHandler(extraDeps = {}) {
    const onRequest = (_opts, handler) => handler;
    const routes = registerProfileRoutes({
      onRequest,
      REGION: 'us-central1',
      PROFILE_FN_SECRETS: [],
      RESOLVED_ADOBE_SANDBOX: 'apalmer',
      profileFnOpts: { region: 'us-central1' },
      setCors: () => {},
      resolveSandboxFromQuery: () => 'apalmer',
      resolveSandboxForProfileBody: () => 'apalmer',
      getAdobeAccessToken: extraDeps.getAdobeAccessToken
        || (async () => { throw new Error('dryRun must not fetch a token'); }),
      ADOBE_CLIENT_ID: { value: () => 'client' },
      ADOBE_IMS_ORG: { value: () => 'org@AdobeOrg' },
      profileTableHelpers: { resolveConnectionGetter: () => null },
      ipadEventProxy: { handleIpadEventPost: async () => {} },
      industryAttributeMap: { getAttributeOwnershipPayload: () => ({}) },
      profileInfraStatusAllSvc: { runProfileInfraStatusAll: async () => ({}) },
      genericProfileInfraService: {},
      travelProfileInfraService: {},
      fsiProfileInfraService: {},
      telecomProfileInfraService: {},
      retailProfileInfraService: {},
      mediaProfileInfraService: {},
      sportsProfileInfraService: {},
      genericProfileConnectionStore: {},
      travelProfileConnectionStore: {},
      fsiProfileConnectionStore: {},
      telecomProfileConnectionStore: {},
      retailProfileConnectionStore: {},
      mediaProfileConnectionStore: {},
      sportsProfileConnectionStore: {},
      consentFlowLookup: { lookupConsentHttpFlow: async () => ({}) },
      serializeFirestoreRecord: (r) => r,
      CONSENT_STORE_FN_OPTS: { region: 'us-central1' },
      profileStreamingCore,
      profileGenerateService: { handleProfileGenerate: async () => {} },
      consentManagerLegacy: {},
      consentInfraService: {},
      profileAudiences: {},
      profileConsentPayload: {},
      profileEventsService: {},
      ...(extraDeps.geoMirror ? { geoMirror: extraDeps.geoMirror } : {}),
    });
    return routes.profileUpdateProxy;
  }

  async function post(updates, { handler: suppliedHandler, bodyExtra } = {}) {
    const handler = suppliedHandler || makeUpdateHandler();
    const res = {
      statusCode: 0,
      body: null,
      set() { return this; },
      setHeader() {},
      status(c) { this.statusCode = c; return this; },
      json(b) { this.body = b; return this; },
      send(b) { this.body = b; return this; },
    };
    await handler({
      method: 'POST',
      query: {},
      headers: {},
      body: {
        dryRun: true,
        email: 'place.test@example.com',
        updates,
        streaming: { datasetId: 'ds1', schemaId: 'https://ns.adobe.com/demoemea/schemas/x' },
        ...(bodyExtra || {}),
      },
    }, res);
    return res;
  }

  function findTenant(envelope) {
    const entity = envelope && envelope.body && envelope.body.xdmEntity;
    return entity && entity._demoemea;
  }

  it('nests place context under _demoemea, derives geohash, keeps numbers typed', async () => {
    const res = await post([
      { path: 'profilePlaceContext.latitude', value: 24.7743, valueType: 'number' },
      { path: 'profilePlaceContext.longitude', value: 46.6384, valueType: 'number' },
      { path: 'profilePlaceContext.accuracyMeters', value: 150, valueType: 'number' },
      { path: '_demoemea.profilePlaceContext.city', value: 'Riyadh', valueType: 'string' },
      { path: 'profilePlaceContext.countryCode', value: 'SA', valueType: 'string' },
      { path: 'profilePlaceContext.regionCode', value: 'SA-01', valueType: 'string' },
      { path: 'profilePlaceContext.lastSeenAt', value: '2026-07-10T08:15:00Z', valueType: 'string' },
      { path: 'profilePlaceContext.source', value: 'ui-sample', valueType: 'string' },
    ]);
    assert.equal(res.statusCode, 200, JSON.stringify(res.body));
    const place = findTenant(res.body.envelope).profilePlaceContext;
    assert.deepEqual(place, {
      latitude: 24.7743,
      longitude: 46.6384,
      accuracyMeters: 150,
      city: 'Riyadh',
      countryCode: 'SA',
      regionCode: 'SA-01',
      lastSeenAt: '2026-07-10T08:15:00Z',
      source: 'ui-sample',
      geohash: encodeGeohash(24.7743, 46.6384, 7),
    });
    assert.equal(res.body.envelope.body.xdmEntity.profilePlaceContext, undefined, 'not at root');
  });

  it('keeps an all-digit geohash as a string', async () => {
    const res = await post([
      { path: 'profilePlaceContext.latitude', value: -89.9999, valueType: 'number' },
      { path: 'profilePlaceContext.longitude', value: -179.9999, valueType: 'number' },
      { path: 'profilePlaceContext.geohash', value: '0000000' },
    ]);
    assert.equal(res.statusCode, 200, JSON.stringify(res.body));
    const place = findTenant(res.body.envelope).profilePlaceContext;
    assert.equal(place.geohash, '0000000');
    assert.equal(place.source, 'profile-update');
  });

  it('400s with the offending path on invalid place context', async () => {
    const res = await post([
      { path: 'profilePlaceContext.latitude', value: 24.7743, valueType: 'number' },
      { path: 'profilePlaceContext.countryCode', value: 'sa', valueType: 'string' },
    ]);
    assert.equal(res.statusCode, 400);
    assert.match(res.body.error, /countryCode/);
    assert.equal(res.body.invalidPath, '_demoemea.profilePlaceContext.countryCode');
  });

  it('logs value-free request and wire summaries with correlation, never raw payloads', async (t) => {
    const lines = [];
    t.mock.method(console, 'log', (...args) => { lines.push(args); });
    const res = await post([
      { path: 'person.name.firstName', value: 'SecretName', valueType: 'string' },
      { path: 'profilePlaceContext.latitude', value: 24.7743, valueType: 'number' },
      { path: 'profilePlaceContext.longitude', value: 46.6384, valueType: 'number' },
      { path: 'profilePlaceContext.city', value: 'Riyadh', valueType: 'string' },
    ]);
    assert.equal(res.statusCode, 200, JSON.stringify(res.body));
    const byTag = (tag) => lines.filter((a) => a[0] === tag).map((a) => JSON.parse(a[1]));
    const [reqLog] = byTag('[profileUpdateProxy.request]');
    const [resultLog] = byTag('[profileUpdateProxy.result]');
    assert.ok(reqLog && resultLog, 'both log lines emitted');
    assert.equal(reqLog.updateCount, 4);
    assert.equal(reqLog.dryRun, true);
    assert.equal(resultLog.outcome, 'dryRun');
    assert.equal(resultLog.tenant.industries.generic.profilePlaceContext.present, true);
    assert.equal(resultLog.tenant.industries.generic.profilePlaceContext.leafCount, 6);
    assert.equal(resultLog.correlationId, reqLog.correlationId);
    assert.equal(resultLog.correlationId, res.body.correlationId);
    const summaryLines = lines.map((a) => a.join(' ')).join('\n');
    assert.equal(summaryLines.includes('SecretName'), false);
    assert.equal(summaryLines.includes('Riyadh'), false);
    assert.equal(summaryLines.includes('place.test@example.com'), false);

    assert.equal(byTag('[profileUpdateProxy.payload]').length, 0, 'raw payload logging retired');
    const wire = JSON.stringify(res.body.envelope);
    assert.equal(resultLog.payloadSha256, require('node:crypto').createHash('sha256').update(wire).digest('hex'));
    assert.equal(resultLog.payloadBytes, Buffer.byteLength(wire));
  });

  it('round-trips a stored profile table snapshot and re-derives a stale geohash after a lat edit', async () => {
    const profileTableHelpers = require('../profileTableHelpers');
    const stored = {
      _demoemea: {
        identification: { core: { email: 'place.test@example.com' } },
        profilePlaceContext: {
          latitude: 40.7233,
          longitude: -74.003,
          accuracyMeters: 25,
          geohash: encodeGeohash(40.7233, -74.003, 7),
          neighborhood: 'SoHo',
          city: 'New York',
          regionCode: 'US-NY',
          countryCode: 'US',
          lastSeenAt: '2026-07-10T08:15:00Z',
          source: 'ui-sample',
        },
      },
      person: { name: { firstName: 'Ava' } },
    };
    const rows = profileTableHelpers.flattenEntityToTableRows(stored);
    const placeRows = rows.filter((r) => r.path.includes('profilePlaceContext.'));
    assert.equal(placeRows.length, 10);
    for (const r of placeRows) assert.equal(r.industry, 'generic', r.path);
    profileTableHelpers.enrichProfileTablePayloadWithWritability(
      { rows },
      { generic: { display: 'Generic', writable: true } },
    );
    for (const r of placeRows) assert.equal(r.writable, true, r.path);

    const updates = rows
      .filter((r) => r.industry === 'generic' && r.writable)
      .map((r) => ({
        path: r.path,
        value: r.path.endsWith('profilePlaceContext.latitude') ? '51.5072' : r.value,
        valueType: r.valueType,
      }));
    const lonRow = updates.find((u) => u.path.endsWith('profilePlaceContext.longitude'));
    lonRow.value = '-0.1276';

    const res = await post(updates);
    assert.equal(res.statusCode, 200, JSON.stringify(res.body));
    const place = findTenant(res.body.envelope).profilePlaceContext;
    assert.equal(place.latitude, 51.5072);
    assert.equal(place.longitude, -0.1276);
    assert.equal(place.accuracyMeters, 25);
    assert.equal(place.geohash, encodeGeohash(51.5072, -0.1276, 7));
    assert.equal(place.city, 'New York');
    assert.equal(place.source, 'ui-sample');
    assert.equal(place.lastSeenAt, '2026-07-10T08:15:00Z');
  });

  describe('geo mirror', () => {
    const PLACE_UPDATES = [
      { path: 'profilePlaceContext.latitude', value: 24.6908, valueType: 'number' },
      { path: 'profilePlaceContext.longitude', value: 46.6853, valueType: 'number' },
      { path: 'profilePlaceContext.city', value: 'Riyadh', valueType: 'string' },
      { path: 'profilePlaceContext.countryCode', value: 'SA', valueType: 'string' },
    ];
    const LIVE = {
      dryRun: false,
      ecid: '12345678901234567890123456789012345678',
      streaming: {
        url: 'https://dcs.adobedc.net/collection/abc',
        flowId: 'flow-1',
        datasetId: 'ds1',
        schemaId: 'https://ns.adobe.com/demoemea/schemas/x',
      },
    };

    function recordingMirror(result = { written: true, collection: 'labGeoProfilePlaces', docId: 'apalmer__h' }) {
      const calls = [];
      return { calls, async recordProfilePlace(input) { calls.push(input); return result; } };
    }

    function liveHandler(geoMirror) {
      return makeUpdateHandler({ geoMirror, getAdobeAccessToken: async () => 'token' });
    }

    it('mirrors the normalized place after AEP accepts a live update and reports it', async (t) => {
      t.mock.method(globalThis, 'fetch', async () => ({ ok: true, status: 200, text: async () => '{}' }));
      const geoMirror = recordingMirror();
      const res = await post(PLACE_UPDATES, { handler: liveHandler(geoMirror), bodyExtra: LIVE });
      assert.equal(res.statusCode, 200, JSON.stringify(res.body));
      assert.equal(geoMirror.calls.length, 1);
      const [call] = geoMirror.calls;
      assert.equal(call.sandbox, 'apalmer');
      assert.equal(call.email, 'place.test@example.com');
      assert.equal(call.ecid, LIVE.ecid);
      assert.equal(call.place.latitude, 24.6908);
      assert.equal(call.place.geohash, encodeGeohash(24.6908, 46.6853, 7));
      assert.deepEqual(res.body.geoMirror, { written: true, collection: 'labGeoProfilePlaces', docId: 'apalmer__h' });
    });

    it('never mirrors a dryRun preview', async () => {
      const geoMirror = recordingMirror();
      const res = await post(PLACE_UPDATES, { handler: makeUpdateHandler({ geoMirror }) });
      assert.equal(res.statusCode, 200, JSON.stringify(res.body));
      assert.equal(geoMirror.calls.length, 0);
      assert.equal(res.body.geoMirror, undefined);
    });

    it('does not mirror when AEP rejects the update', async (t) => {
      t.mock.method(globalThis, 'fetch', async () => ({ ok: false, status: 400, text: async () => '{"message":"bad"}' }));
      const geoMirror = recordingMirror();
      const res = await post(PLACE_UPDATES, { handler: liveHandler(geoMirror), bodyExtra: LIVE });
      assert.equal(res.statusCode, 502);
      assert.equal(geoMirror.calls.length, 0);
    });

    it('surfaces a mirror failure without failing the AEP update', async (t) => {
      t.mock.method(globalThis, 'fetch', async () => ({ ok: true, status: 200, text: async () => '{}' }));
      const geoMirror = recordingMirror({ written: false, error: 'firestore down' });
      const res = await post(PLACE_UPDATES, { handler: liveHandler(geoMirror), bodyExtra: LIVE });
      assert.equal(res.statusCode, 200);
      assert.deepEqual(res.body.geoMirror, { written: false, error: 'firestore down' });
    });
  });
});
