'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const buildInfo = require('../buildInfo');
const httpCors = require('../httpCors');
const routeTable = require('../sandboxApiGatewayRoutes.json');

function createGateway(upstream, { authError, requestError } = {}) {
  const requests = [], audiences = [], errors = [];
  const context = {
    module: { exports: {} }, Buffer, URL, URLSearchParams, process: { env: {} },
    console: { error: (...args) => errors.push(args) },
    require(id) {
      if (id === 'google-auth-library') return { GoogleAuth: class {
        async getIdTokenClient(audience) {
          audiences.push(audience);
          if (authError) throw authError;
          return { request: async (options) => {
            requests.push(options);
            if (requestError) throw requestError;
            return upstream;
          } };
        }
      } };
      if (id === './httpCors') return httpCors;
      if (id === './buildInfo') return buildInfo;
      if (id === './sandboxApiGatewayRoutes.json') return routeTable;
      throw new Error('Unexpected gateway fixture dependency: ' + id);
    },
  };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'sandboxApiGateway.js'), 'utf8'), context);
  return {
    handler: context.module.exports.createHandler(),
    isDemo: context.module.exports.isSchemaViewerDemoRequest,
    requests, audiences, errors,
  };
}

function response() {
  return {
    headers: {},
    setHeader(name, value) { this.headers[name.toLowerCase()] = value; },
    getHeader(name) { return this.headers[name.toLowerCase()]; },
    set(name, value) { this.setHeader(name, value); return this; },
    status(code) { this.statusCode = code; return this; },
    send(body) { this.body = body; return this; },
    json(body) { this.body = body; return this; },
    end() {},
  };
}

test('sandbox gateway successfully dispatches the demo check and retains no-store plus its build stamp', async () => {
  const body = Buffer.from('{"ok":true,"supported":true}');
  const gateway = createGateway({
    status: 200, data: body,
    headers: { 'cache-control': 'private, no-store, max-age=0', 'x-build-sha': 'backend-stamp' },
  });
  const res = response();
  const requestPath = '/api/schema-viewer/demo/event-check?sandbox=demo&use=hm&datastreamId=stream&schemaId=schema';
  await gateway.handler({ method: 'GET', url: requestPath, headers: {}, query: {} }, res);
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body, body);
  assert.equal(res.getHeader('cache-control'), 'private, no-store, max-age=0');
  assert.equal(res.getHeader('x-build-sha'), buildInfo.load().gitSha);
  assert.equal(res.getHeader('access-control-allow-origin'), '*');
  assert.deepEqual(gateway.errors, [], 'successful forwarding must not become a gateway error');
  assert.equal(gateway.requests.length, 1);
  const route = routeTable.routes.find((entry) => entry.source === '/api/schema-viewer/**');
  const backend = `https://${route.region}-${routeTable.projectId}.cloudfunctions.net/schemaViewerProxy`;
  assert.deepEqual(gateway.audiences, [backend]);
  assert.equal(gateway.requests[0].url, backend + requestPath);
  assert.equal(gateway.requests[0].method, 'GET');
  assert.equal(gateway.requests[0].data, undefined);
});

test('sandbox gateway preserves upstream demo denials and errors with no-store instead of replacing them', async () => {
  for (const status of [400, 401, 403, 405, 409, 502, 503]) {
    const body = Buffer.from('{"ok":false,"error":"Demo check unavailable."}');
    const gateway = createGateway({
      status, data: body, headers: { 'cache-control': 'private, no-store, max-age=0' },
    });
    const res = response();
    await gateway.handler({
      method: 'GET', url: '/api/schema-viewer/demo/event-check?sandbox=demo', headers: {}, query: {},
    }, res);
    assert.equal(res.statusCode, status);
    assert.deepEqual(res.body, body);
    assert.equal(res.getHeader('cache-control'), 'private, no-store, max-age=0');
    assert.deepEqual(gateway.errors, []);
  }
});

const SECRET_DETAIL = 'metadata token https://169.254.169.254/sa-private@example.iam ECONNREFUSED';
const DEMO_FORMS = [
  '/api/schema-viewer/demo/event-check?sandbox=demo',
  '/api/schema-viewer/demo/event-check/',
  '/api/schema-viewer//demo/event-check',
  '/api/schema-viewer?subPath=demo/event-check&sandbox=demo',
  '/api/schema-viewer/?path=%2Fdemo%2Fevent-check%2F',
];

test('sandbox gateway identifies every backend demo dispatch form and nothing broader', () => {
  const { isDemo } = createGateway({});
  for (const url of DEMO_FORMS) assert.equal(isDemo({ url }), true, url);
  assert.equal(isDemo({ url: '/api/schema-viewer', query: { subPath: 'demo/event-check' } }), true);
  // Backend precedence: a non-empty subPath wins; an empty subPath falls through to path.
  assert.equal(isDemo({ url: '/api/schema-viewer?subPath=demo/event-check&path=registry' }), true);
  assert.equal(isDemo({ url: '/api/schema-viewer?subPath=&path=demo/event-check' }), true);
  assert.equal(isDemo({ url: '/api/schema-viewer', query: { subPath: 'registry', path: 'demo/event-check' } }), false);
  assert.equal(isDemo({ url: '/api/schema-viewer', query: { subPath: ['demo/event-check', 'registry'] } }), false);
  for (const url of [
    '/api/schema-viewer/registry?subPath=demo/event-check',
    '/api/schema-viewer/demo/event-check-x',
    '/api/schema-viewer/demo',
    '/api/schema-viewer?subPath=registry',
    '/api/schema-viewer?subPath=registry&path=demo/event-check',
    '/api/schema-viewer?path=registry&subPath=registry&path=demo/event-check',
    '/api/schema-viewer?subPath=demo/event-check&subPath=demo/event-check',
    '/api/schema-viewerx/demo/event-check',
    '/api/profile/demo/event-check',
  ]) assert.equal(isDemo({ url }), false, url);
});

test('a conflicting selector the backend dispatches elsewhere keeps existing gateway error and cache behavior', async () => {
  const url = '/api/schema-viewer?subPath=registry&path=demo/event-check';
  const gateway = createGateway(null, { requestError: new Error(SECRET_DETAIL) });
  const res = response();
  await gateway.handler({ method: 'GET', url, headers: {}, query: {} }, res);
  assert.equal(res.statusCode, 502);
  assert.equal(res.body.error, 'Gateway upstream failed');
  assert.ok('detail' in res.body, 'non-demo routes keep the pre-existing detail field');
  assert.equal(res.getHeader('cache-control'), undefined);
});

test('sandbox gateway auth and transport failures for the demo check are no-store and disclose no exception detail', async () => {
  for (const failure of [{ authError: new Error(SECRET_DETAIL) }, { requestError: new Error(SECRET_DETAIL) }]) {
    for (const url of DEMO_FORMS) {
      const gateway = createGateway(null, failure);
      const res = response();
      await gateway.handler({ method: 'GET', url, headers: {}, query: {} }, res);
      assert.equal(res.statusCode, 502, url);
      assert.equal(JSON.stringify(res.body), JSON.stringify({ ok: false, error: "Gateway upstream failed" }));
      assert.equal(res.getHeader('cache-control'), 'private, no-store, max-age=0');
      assert.doesNotMatch(JSON.stringify(res.body), /169\.254|sa-private|metadata|ECONNREFUSED/);
    }
  }
});

test('sandbox gateway keeps the demo check no-store even when the upstream omits or weakens caching', async () => {
  for (const headers of [{}, { 'cache-control': 'public, max-age=600, s-maxage=600' }, { 'Cache-Control': 'public' }]) {
    const gateway = createGateway({ status: 200, data: Buffer.from('{"ok":true,"supported":false}'), headers });
    const res = response();
    await gateway.handler({ method: 'GET', url: DEMO_FORMS[3], headers: {}, query: {} }, res);
    assert.equal(res.statusCode, 200);
    assert.equal(res.getHeader('cache-control'), 'private, no-store, max-age=0');
  }
  const preflight = createGateway(null);
  const res = response();
  await preflight.handler({ method: 'OPTIONS', url: DEMO_FORMS[0], headers: {} }, res);
  assert.equal(res.statusCode, 204);
  assert.equal(res.getHeader('cache-control'), 'private, no-store, max-age=0');
  assert.equal(preflight.requests.length, 0);
});

test('sandbox gateway behavior for other routes is unchanged', async () => {
  const failing = createGateway(null, { requestError: new Error('upstream reset') });
  const failed = response();
  await failing.handler({ method: 'GET', url: '/api/schema-viewer/registry?sandbox=demo', headers: {} }, failed);
  assert.equal(failed.statusCode, 502);
  assert.equal(JSON.stringify(failed.body), JSON.stringify({ ok: false, error: "Gateway upstream failed", detail: "upstream reset" }));
  assert.equal(failed.getHeader('cache-control'), undefined);

  const cached = createGateway({ status: 200, data: Buffer.from('{}'), headers: { 'cache-control': 'public, s-maxage=600' } });
  const ok = response();
  await cached.handler({ method: 'GET', url: '/api/schema-viewer/registry?sandbox=demo', headers: {} }, ok);
  assert.equal(ok.getHeader('cache-control'), 'public, s-maxage=600');

  const preflight = createGateway(null);
  const options = response();
  await preflight.handler({ method: 'OPTIONS', url: '/api/schema-viewer/registry', headers: {} }, options);
  assert.equal(options.statusCode, 204);
  assert.equal(options.getHeader('cache-control'), undefined);
});
