'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const vm = require('node:vm');
const { resolvePlatformBaseUrl } = require('../adobePlatform');

function createProxy(fetch, getAdobeAccessToken = async () => 'test-token') {
  const source = fs.readFileSync(path.join(__dirname, '..', 'index.js'), 'utf8');
  const start = source.indexOf('exports.aepProxy = onRequest(');
  const end = source.indexOf('\n);', start);
  assert.ok(start >= 0 && end > start);
  const context = {
    exports: {}, onRequest: (_options, handler) => handler,
    enforceSandboxGrantInline: async () => true,
    REGION: 'us-central1', ADOBE_CLIENT_ID: {}, ADOBE_CLIENT_SECRET: {},
    ADOBE_IMS_ORG: {}, ADOBE_SCOPES: {}, RESOLVED_ADOBE_SANDBOX: 'test',
    DEFAULT_ADOBE_SANDBOX: 'test', process: { env: {} }, URLSearchParams,
    ajoLoyaltyHandler() {}, setCors() {}, resolvePlatformBaseUrl,
    getAdobeAccessToken,
    aepHeaders: () => ({ Authorization: 'Bearer test-token', 'x-api-key': 'test-client' }),
    fetch,
  };
  vm.runInNewContext(source.slice(start, end + 4), context);
  return context.exports.aepProxy;
}

async function invoke(proxy, body) {
  const result = {};
  const res = {
    status(code) { result.status = code; return this; },
    json(value) { result.body = value; return this; },
    send(value) { result.body = value; return this; },
  };
  await proxy({ path: '/api/aep', method: 'POST', body }, res);
  return result;
}

test('regional requests preserve the existing response while disabling automatic redirects', async () => {
  const calls = [];
  const proxy = createProxy(async (url, init) => {
    calls.push({ url, init });
    return { status: 200, headers: { get: () => 'application/json' }, json: async () => ({ ok: true }) };
  });
  const result = await invoke(proxy, {
    method: 'GET', path: '/data/foundation/catalog/dataSets',
    platform_base_url: 'https://platform-nld2.adobe.io/', params: { limit: 5 },
  });
  assert.equal(result.status, 200);
  assert.equal(result.body.platform_response.ok, true);
  assert.equal(calls[0].url, 'https://platform-nld2.adobe.io/data/foundation/catalog/dataSets?limit=5');
  assert.equal(calls[0].init.redirect, 'manual');
});

test('upstream redirects are rejected without exposing their location or sending a second request', async () => {
  for (const status of [301, 302, 303, 307, 308]) {
    const calls = [];
    const proxy = createProxy(async (url, init) => {
      calls.push({ url, init });
      return { status, headers: { get: () => 'https://outside.example/private' } };
    });
    const result = await invoke(proxy, { path: '/data/foundation/catalog/dataSets' });
    assert.equal(result.status, 502);
    assert.match(result.body.error, /redirect/i);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].init.redirect, 'manual');
    assert.doesNotMatch(JSON.stringify(result.body), /outside\.example|test-token|test-client/);
  }
});

test('real fetch does not forward credentials to a redirect target', async (t) => {
  let targetRequests = 0;
  const target = http.createServer((_req, res) => { targetRequests++; res.end('unexpected'); });
  await new Promise((resolve) => target.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => target.close(resolve)));
  const upstream = http.createServer((_req, res) => {
    res.writeHead(302, { Location: `http://127.0.0.1:${target.address().port}/redirected` });
    res.end();
  });
  await new Promise((resolve) => upstream.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => upstream.close(resolve)));
  const proxy = createProxy((_url, init) => fetch(`http://127.0.0.1:${upstream.address().port}/`, init));
  const result = await invoke(proxy, { path: '/data/foundation/catalog/dataSets' });
  assert.equal(result.status, 502);
  assert.equal(targetRequests, 0);
});

test('invalid regional origins fail before accessing Adobe or silently using the default region', async () => {
  let fetchCalls = 0, tokenCalls = 0;
  const proxy = createProxy(async () => { fetchCalls++; }, async () => { tokenCalls++; });
  const result = await invoke(proxy, {
    path: '/data/foundation/catalog/dataSets',
    platform_base_url: 'https://platform-nld2.adobe.io:8443',
  });
  assert.equal(result.status, 400);
  assert.match(result.body.error, /platform_base_url/);
  assert.equal(fetchCalls, 0);
  assert.equal(tokenCalls, 0);
});

test('sandbox header names are normalized without forwarding conflicting variants', async () => {
  let init;
  const proxy = createProxy(async (_url, request) => {
    init = request;
    return { status: 200, headers: { get: () => 'application/json' }, json: async () => ({}) };
  });
  const result = await invoke(proxy, {
    path: '/data/foundation/catalog/dataSets', platform_headers: { 'X-Sandbox-Name': '  selected  ' },
  });
  assert.equal(result.status, 200);
  assert.equal(init.headers['x-sandbox-name'], 'selected');
  assert.equal(Object.keys(init.headers).filter(key => key.toLowerCase() === 'x-sandbox-name').length, 1);
});

test('duplicate or malformed sandbox headers fail before acquiring Adobe credentials', async () => {
  let tokenCalls = 0;
  const proxy = createProxy(async () => { throw new Error('unexpected fetch'); }, async () => { tokenCalls++; });
  for (const platform_headers of [
    { 'X-Sandbox-Name': 'one', 'x-sandbox-name': 'two' },
    { 'x-sandbox-name': 123 },
    [],
  ]) {
    const result = await invoke(proxy, { path: '/data/foundation/catalog/dataSets', platform_headers });
    assert.equal(result.status, 400);
  }
  assert.equal(tokenCalls, 0);
});

test('non-redirect 304 responses remain available for conditional requests', async () => {
  const proxy = createProxy(async () => ({
    status: 304, headers: { get: () => null }, text: async () => '',
  }));
  const result = await invoke(proxy, { path: '/data/foundation/catalog/dataSets' });
  assert.equal(result.status, 304);
  assert.equal(result.body.status, 304);
});
