'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const { handleEventCheck, HM_PATHS } = require('../schemaViewerDemo');
const { createSandboxGrantGuard, createGrantedOnRequest } = require('../sandboxGrantGuard');
const hmEvents = require('../../web/profile-viewer/hm-events');

const binding = { sandbox: 'demo', use: 'hm', datastreamId: 'stream', schemaId: 'schema' };

function response() {
  return {
    statusCode: 200, headers: {},
    status(code) { this.statusCode = code; return this; },
    set(name, value) { this.headers[name.toLowerCase()] = value; return this; },
    json(value) { this.body = value; return this; },
    send(value) { this.body = value; return this; },
  };
}

function hmSchema() {
  const schema = { properties: {}, privateMetadata: 'not-for-demo' };
  for (const required of hmEvents.REQUIRED_PATHS) {
    let node = schema;
    for (const key of required.split('.')) {
      node.properties ||= {};
      node = node.properties[key] ||= {};
      if (key === 'productListItems') { node.type = 'array'; node = node.items ||= {}; }
    }
    node.type = /(?:quantity|priceTotal|orderValue)$/.test(required) ? 'number' : 'string';
  }
  return schema;
}

function loyaltySchema() {
  const fields = (map) => ({
    id: { type: 'string' }, name: { type: 'string' },
    [map]: { type: 'object', additionalProperties: { type: 'string' } },
  });
  return { properties: { _experience: { properties: {
    ajo: { properties: { loyalty: { properties: { challenge: { properties: fields('metadata') } } } } },
    decisioning: { properties: { propositions: { items: { properties: {
      items: { items: { properties: fields('characteristics') } },
    } } } } },
  } } } };
}

function dependencies({ raw = JSON.stringify([binding]), config = binding, schema = hmSchema() } = {}) {
  const calls = { config: 0, token: 0, schema: 0 };
  return {
    calls,
    getDemoBindings: () => raw,
    verifyIdTokenFromRequest: async () => 'user',
    getEffectiveEventConfig: async () => { calls.config++; return config; },
    getAdobeAccessToken: async () => { calls.token++; return 'token'; },
    fetchSchemaById: async () => { calls.schema++; return schema; },
    clientId: () => 'client',
    orgId: () => 'org',
  };
}

async function check(query, deps, method = 'GET') {
  const res = response();
  await handleEventCheck({ method, query }, res, deps);
  assert.equal(res.headers['cache-control'], 'private, no-store, max-age=0');
  return res;
}

test('an explicitly bound H&M event schema returns only the fixed compatibility result', async () => {
  const schema = hmSchema();
  const deps = dependencies({ schema });
  const res = await check({ ...binding }, deps);
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body, { ok: true, supported: true });
  assert.deepEqual(HM_PATHS, hmEvents.REQUIRED_PATHS, 'server and demo must check the same fields');
  assert.deepEqual(deps.calls, { config: 1, token: 1, schema: 1 });
  assert.doesNotMatch(JSON.stringify(res.body), /not-for-demo|properties|schemaId/);

  const composed = {
    allOf: [
      { properties: { web: schema.properties.web } },
      { properties: { _demoemea: schema.properties._demoemea } },
    ],
  };
  assert.equal((await check(binding, dependencies({ schema: composed }))).body.supported, true);

  schema.properties._demoemea.properties.public.properties.retail.properties.orderValue.type = 'string';
  const invalid = await check({ ...binding }, dependencies({ schema }));
  assert.deepEqual(invalid.body, { ok: true, supported: false });
  assert.doesNotMatch(JSON.stringify(invalid.body), /orderValue|_demoemea|missingPaths/);
});

test('Loyalty checks return a boolean for each fixed event capability', async () => {
  const schema = loyaltySchema();
  for (const use of ['loyalty-challenge', 'loyalty-display']) {
    const target = { ...binding, use };
    const options = { raw: JSON.stringify([target]), config: target, schema };
    assert.deepEqual((await check(target, dependencies(options))).body, { ok: true, supported: true });
    const missing = await check(target, dependencies({ ...options, schema: { properties: {} } }));
    assert.deepEqual(missing.body, { ok: true, supported: false });
  }
  schema.properties._experience.properties.ajo.properties.loyalty.properties.challenge.properties.metadata.additionalProperties.type = 'number';
  const target = { ...binding, use: 'loyalty-challenge' };
  assert.equal((await check(target, dependencies({ raw: JSON.stringify([target]), config: target, schema }))).body.supported, false);
});

test('unbound sandbox, schema, datastream or use never reaches mutable config or Adobe', async () => {
  for (const query of [
    { ...binding, sandbox: 'other' },
    { ...binding, schemaId: 'other-schema' },
    { ...binding, datastreamId: 'other-stream' },
    { ...binding, use: 'loyalty-challenge' },
  ]) {
    const deps = dependencies({ config: query });
    const denied = await check(query, deps);
    assert.equal(denied.statusCode, 403);
    assert.equal(denied.body.code, 'DEMO_BINDING_NOT_ENABLED');
    assert.deepEqual(deps.calls, { config: 0, token: 0, schema: 0 });
  }
  const deps = dependencies({ raw: '' });
  const unprovisioned = await check(binding, deps);
  assert.equal(unprovisioned.statusCode, 403);
  assert.equal(unprovisioned.body.code, 'DEMO_BINDING_NOT_ENABLED');
  assert.deepEqual(deps.calls, { config: 0, token: 0, schema: 0 });
});

test('malformed requests and methods are rejected before contacting Adobe', async () => {
  for (const query of [
    { ...binding, sandbox: '../other' },
    { ...binding, sandbox: ['demo'] },
    { ...binding, schemaId: ['schema'] },
    { ...binding, schemaId: ' schema' },
    { ...binding, use: 'other' },
    { ...binding, path: 'registry' },
  ]) {
    const deps = dependencies();
    assert.equal((await check(query, deps)).statusCode, 400);
    assert.deepEqual(deps.calls, { config: 0, token: 0, schema: 0 });
  }
  const deps = dependencies();
  assert.equal((await check(binding, deps, 'POST')).statusCode, 405);
  assert.deepEqual(deps.calls, { config: 0, token: 0, schema: 0 });
});

test('invalid trusted bindings and a changed effective config fail closed', async (t) => {
  t.mock.method(console, 'warn', () => {});
  for (const raw of ['{', '{}', JSON.stringify([{ ...binding, sandbox: 123 }]), JSON.stringify([{ ...binding, extra: true }])]) {
    const deps = dependencies({ raw });
    assert.equal((await check(binding, deps)).statusCode, 503);
    assert.deepEqual(deps.calls, { config: 0, token: 0, schema: 0 });
  }
  const drift = dependencies({ config: { ...binding, schemaId: 'changed' } });
  assert.equal((await check(binding, drift)).statusCode, 409);
  assert.deepEqual(drift.calls, { config: 1, token: 0, schema: 0 });
});

test('unavailable config, invalid schema and upstream errors are surfaced without schema details', async (t) => {
  t.mock.method(console, 'warn', () => {});
  const configFailure = dependencies();
  configFailure.getEffectiveEventConfig = async () => { throw new Error('private config'); };
  const denied = await check(binding, configFailure);
  assert.equal(denied.statusCode, 503);
  assert.doesNotMatch(JSON.stringify(denied.body), /private config/);
  assert.equal(configFailure.calls.token, 0);

  for (const schema of [null, {}, []]) {
    const res = await check(binding, dependencies({ schema }));
    assert.equal(res.statusCode, 502);
    assert.doesNotMatch(JSON.stringify(res.body), /properties|schemaId|token/);
  }
  const failed = dependencies();
  failed.fetchSchemaById = async () => { throw new Error('private upstream details: customerSecretField _demoemea.public.retail.orderValue'); };
  const res = await check(binding, failed);
  assert.equal(res.statusCode, 502);
  assert.doesNotMatch(JSON.stringify(res.body), /private upstream details|customerSecretField|orderValue|_demoemea/);
});

function createRoute(mode, deps = dependencies()) {
  const source = fs.readFileSync(path.join(__dirname, '..', 'index.js'), 'utf8');
  const start = source.indexOf('function schemaViewerSubPath(req)');
  const end = source.indexOf('\n});', source.indexOf('exports.schemaViewerProxy = ', start));
  assert.ok(start >= 0 && end > start);
  const guard = createSandboxGrantGuard({
    mode, env: {},
    logger: { info() {} },
    setCors() {},
    sandboxAccessService: { hasGrant: async (uid, sandbox) => uid === 'granted' && sandbox === 'demo' },
    verifyIdTokenFromRequest: async (req) => req.headers.authorization === 'Bearer granted' ? { uid: 'granted' } : null,
    isLabApproved: async () => true,
  });
  const context = {
    exports: {}, process: { env: { SCHEMA_VIEWER_DEMO_BINDINGS: deps.getDemoBindings() } },
    require: (id) => id === './schemaViewerDemo' ? require('../schemaViewerDemo') : require(id),
    createGrantedOnRequest, sandboxGrantGuard: guard, onRequest: (_opts, handler) => handler,
    schemaViewerFnOpts: {}, setCors() {}, RESOLVED_ADOBE_SANDBOX: 'demo',
    labUserSandboxStore: { verifyIdTokenFromRequest: deps.verifyIdTokenFromRequest },
    eventConfigStore: { getEffectiveEventConfig: deps.getEffectiveEventConfig },
    schemaViewerService: {
      fetchSchemaById: deps.fetchSchemaById,
      fetchCatalogBatchesByDataset: async () => ({ sandboxName: 'demo', rows: [] }),
    },
    getAdobeAccessToken: deps.getAdobeAccessToken,
    ADOBE_CLIENT_ID: { value: () => 'client' }, ADOBE_IMS_ORG: { value: () => 'org' },
    svCache: { touchSandbox: async () => {} },
  };
  vm.runInNewContext(source.slice(start, end + 4), context);
  return context.exports.schemaViewerProxy;
}

test('the bound event check works through the enforce guard without opening a protected general route', async () => {
  const route = createRoute('enforce');
  let res = response();
  await route({ method: 'GET', path: '/api/schema-viewer/demo/event-check', query: binding, headers: {} }, res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.supported, true);
  assert.equal(res.headers['cache-control'], 'private, no-store, max-age=0');

  res = response();
  await route({ method: 'GET', path: '/api/schema-viewer/demo/event-check', query: { ...binding, sandbox: 'other' }, headers: {} }, res);
  assert.equal(res.statusCode, 403);
  assert.equal(res.body.code, 'DEMO_BINDING_NOT_ENABLED');
  assert.equal(res.headers['cache-control'], 'private, no-store, max-age=0');

  res = response();
  await route({ method: 'GET', path: '/api/schema-viewer/dataset-batches', query: { sandbox: 'demo', datasetId: 'dataset' }, headers: {} }, res);
  assert.equal(res.statusCode, 401);

  res = response();
  await route({ method: 'GET', path: '/api/schema-viewer/dataset-batches', query: { sandbox: 'demo', datasetId: 'dataset' }, headers: { authorization: 'Bearer granted' } }, res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.count, 0);

  res = response();
  await route({ method: 'POST', path: '/api/schema-viewer/demo/event-check', query: binding, headers: {} }, res);
  assert.equal(res.statusCode, 401);
  assert.equal(res.headers['cache-control'], 'private, no-store, max-age=0');

  res = response();
  await route({ method: 'POST', path: '/api/schema-viewer/demo/event-check', query: binding, headers: { authorization: 'Bearer granted' } }, res);
  assert.equal(res.statusCode, 405);
  assert.equal(res.headers['cache-control'], 'private, no-store, max-age=0');
});

test('report mode preserves would-deny behavior for protected schema routes', async () => {
  const res = response();
  await createRoute('report')({
    method: 'GET', path: '/api/schema-viewer/dataset-batches',
    query: { sandbox: 'demo', datasetId: 'dataset' }, headers: {},
  }, res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.count, 0);
});

test('a malicious effective event config cannot widen the trusted binding or disclose schema fields', async () => {
  for (const change of [
    { sandbox: 'other' }, { schemaId: 'private-schema' }, { datastreamId: 'private-stream' },
  ]) {
    const poisoned = { ...binding, ...change, customerSecretField: 'private value' };
    const deps = dependencies({ config: poisoned });
    const res = response();
    await createRoute('enforce', deps)({
      method: 'GET', path: '/api/schema-viewer/demo/event-check', query: binding, headers: {},
    }, res);
    assert.equal(res.statusCode, 409);
    assert.deepEqual(deps.calls, { config: 1, token: 0, schema: 0 });
    assert.doesNotMatch(JSON.stringify(res.body), /customerSecretField|private|schemaId|properties/);

    const widened = dependencies({ config: poisoned });
    const rejected = response();
    await createRoute('enforce', widened)({
      method: 'GET', path: '/api/schema-viewer/demo/event-check',
      query: { ...binding, ...change }, headers: {},
    }, rejected);
    assert.equal(rejected.statusCode, 403);
    assert.deepEqual(widened.calls, { config: 0, token: 0, schema: 0 });
  }

  const schema = hmSchema();
  schema.properties.customerSecretField = { type: 'string', title: 'private field title' };
  const deps = dependencies({ config: { ...binding, schema, schemaUrl: 'https://other.invalid' }, schema });
  const reads = [];
  deps.fetchSchemaById = async (...args) => { reads.push(args.slice(3)); return schema; };
  const res = response();
  await createRoute('enforce', deps)({
    method: 'GET', path: '/api/schema-viewer/demo/event-check', query: binding, headers: {},
  }, res);
  assert.deepEqual(reads, [['demo', 'schema']]);
  assert.deepEqual(res.body, { ok: true, supported: true });
  assert.doesNotMatch(JSON.stringify(res.body), /customerSecretField|private|properties|missingPaths|_demoemea/);
});

async function dispatchFixture(t, route) {
  const errors = [];
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://fixture');
    const direct = url.pathname === '/schemaViewerProxy' || url.pathname.startsWith('/schemaViewerProxy/');
    const requestPath = direct ? url.pathname.slice('/schemaViewerProxy'.length) || '/' : url.pathname;
    const query = {};
    for (const key of url.searchParams.keys()) {
      const values = url.searchParams.getAll(key);
      query[key] = values.length === 1 ? values[0] : values;
    }
    res.set = (name, value) => { res.setHeader(name, value); return res; };
    res.status = (code) => { res.statusCode = code; return res; };
    res.json = (value) => { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(value)); };
    res.send = (value) => res.end(value);
    Promise.resolve(route({
      method: req.method, path: requestPath, url: requestPath + url.search,
      query, headers: req.headers,
    }, res)).catch((error) => {
      errors.push(error);
      res.statusCode = 500;
      res.end('Dispatch fixture failed');
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    assert.deepEqual(errors, []);
  });
  return `http://127.0.0.1:${server.address().port}`;
}

test('Hosting and direct-function path/query dispatch reach the same bounded check offline', async (t) => {
  const root = path.join(__dirname, '..', '..');
  const firebase = JSON.parse(fs.readFileSync(path.join(root, 'firebase.json'), 'utf8'));
  const app = firebase.hosting.find((site) => site.target === 'app');
  assert.ok(app, 'the app Hosting target must exist');
  const hosting = app.rewrites.find((entry) => entry.source === '/api/schema-viewer/**');
  assert.equal(hosting.function.functionId, 'schemaViewerProxy');
  const gateway = JSON.parse(fs.readFileSync(path.join(root, 'functions', 'sandboxApiGatewayRoutes.json'), 'utf8'));
  assert.equal(gateway.routes.find((entry) => entry.source === '/api/schema-viewer/**').functionId, 'schemaViewerProxy');

  const deps = dependencies();
  const origin = await dispatchFixture(t, createRoute('enforce', deps));
  for (const [pathname, selector] of [
    ['/api/schema-viewer/demo/event-check', {}],
    ['/schemaViewerProxy/demo/event-check', {}],
    ['/schemaViewerProxy/api/schema-viewer/demo/event-check', {}],
    ['/schemaViewerProxy', { subPath: 'demo/event-check' }],
    ['/schemaViewerProxy', { path: 'demo/event-check' }],
  ]) {
    const result = await fetch(origin + pathname + '?' + new URLSearchParams({ ...binding, ...selector }));
    assert.equal(result.status, 200, pathname);
    assert.equal(result.headers.get('cache-control'), 'private, no-store, max-age=0');
    assert.deepEqual(await result.json(), { ok: true, supported: true });
  }
  assert.equal(deps.calls.schema, 5);

  const result = await fetch(origin + '/schemaViewerProxy/demo/event-check?' +
    new URLSearchParams({ ...binding, path: 'registry' }));
  assert.equal(result.status, 400);
  assert.equal(result.headers.get('cache-control'), 'private, no-store, max-age=0');
  assert.equal(deps.calls.schema, 5, 'a conflicting routing selector must not reach Adobe');
});

test('demo HTTP methods and both guard and handler errors are never shared-cached', async (t) => {
  t.mock.method(console, 'warn', () => {});
  const origin = await dispatchFixture(t, createRoute('enforce'));
  const endpoint = origin + '/schemaViewerProxy/demo/event-check?' + new URLSearchParams(binding);
  for (const method of ['POST', 'PUT', 'PATCH', 'DELETE', 'HEAD']) {
    for (const headers of [{}, { Authorization: 'Bearer granted' }]) {
      const result = await fetch(endpoint, { method, headers });
      assert.equal(result.status, headers.Authorization ? 405 : 401, method);
      assert.equal(result.headers.get('cache-control'), 'private, no-store, max-age=0');
      if (method !== 'HEAD') assert.doesNotMatch(await result.text(), /properties|missingPaths|_demoemea/);
    }
  }
  const preflight = await fetch(endpoint, { method: 'OPTIONS' });
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get('cache-control'), 'private, no-store, max-age=0');
  assert.equal(await preflight.text(), '');

  for (const [status, deps, query] of [
    [400, dependencies(), { ...binding, schemaId: ['schema'] }],
    [403, dependencies({ raw: '' }), binding],
    [409, dependencies({ config: { ...binding, schemaId: 'private-schema' } }), binding],
    [503, dependencies({ raw: '{' }), binding],
    [502, dependencies({ schema: {} }), binding],
  ]) {
    const res = response();
    await createRoute('enforce', deps)({
      method: 'GET', path: '/api/schema-viewer/demo/event-check', query, headers: {},
    }, res);
    assert.equal(res.statusCode, status);
    assert.equal(res.headers['cache-control'], 'private, no-store, max-age=0');
    assert.doesNotMatch(JSON.stringify(res.body), /private-schema|schemaId|properties|missingPaths|_demoemea/);
  }
});
