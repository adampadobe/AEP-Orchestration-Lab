'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const root = path.join(__dirname, '..', 'web', 'profile-viewer');
const clientSource = fs.readFileSync(path.join(root, 'aep-proxy-client.js'), 'utf8');
const campaignSource = fs.readFileSync(path.join(root, 'orchestrated-campaign-trigger.js'), 'utf8');
const sandboxSource = fs.readFileSync(path.join(root, 'aep-global-sandbox.js'), 'utf8');

function client(fetch, sync) {
  const context = { fetch, AepLabSandboxSync: sync };
  vm.runInNewContext(clientSource, context);
  return context.AepProxyClient;
}

function campaignCaller(fetch, sync) {
  const authStart = campaignSource.indexOf('  async function labAuthFetch(');
  const authEnd = campaignSource.indexOf('\n  function setMessage(', authStart);
  const callStart = campaignSource.indexOf('  async function callAep(');
  const callEnd = campaignSource.indexOf('\n  function checkStatus(', callStart);
  assert.ok(authStart >= 0 && authEnd > authStart && callStart >= 0 && callEnd > callStart);
  const context = { fetch, window: { AepLabSandboxSync: sync }, getSandbox: () => 'fixture' };
  vm.runInNewContext(campaignSource.slice(authStart, authEnd) + campaignSource.slice(callStart, callEnd) +
    '\nthis.callAep = callAep;', context);
  return context.callAep;
}

function sandboxReaders(fetch) {
  const start = sandboxSource.indexOf('  function parseAepProxyBody(');
  const end = sandboxSource.indexOf('\n  function makeOption(', start);
  assert.ok(start >= 0 && end > start);
  const context = { fetch, aepLabAuthFetch: (url, init) => fetch(url, init) };
  vm.runInNewContext(sandboxSource.slice(start, end) +
    '\nthis.proxy = fetchSandboxesViaAepProxy; this.fallback = fetchSandboxesViaExpress;', context);
  return context;
}

test('sandbox selector preserves active sandboxes across proxy pages', async () => {
  const offsets = [];
  const read = sandboxReaders(async (_url, init) => {
    const offset = Number(JSON.parse(init.body).params.offset);
    offsets.push(offset);
    const sandboxes = offset === 0
      ? Array.from({ length: 100 }, (_, i) => ({ name: `sb-${i}`, state: 'active' }))
      : [{ name: 'last', title: 'Last sandbox', type: 'dev', state: 'active' }, { name: 'inactive', state: 'deleted' }];
    return { ok: true, status: 200, text: async () => JSON.stringify({ status: 200, platform_response: { sandboxes } }) };
  });
  const result = await read.proxy();
  assert.deepEqual(offsets, [0, 100]);
  assert.equal(result.length, 101);
  assert.equal(result[100].title, 'Last sandbox');
});

test('sandbox selector rejects malformed and repeating proxy pages', async () => {
  for (const body of ['not json', 'null', '{}', '{"status":200,"platform_response":{"sandboxes":{}}}']) {
    const read = sandboxReaders(async () => ({ ok: true, status: 200, text: async () => body }));
    await assert.rejects(read.proxy(), /invalid/i);
  }
  const page = Array.from({ length: 100 }, (_, i) => ({ name: `sb-${i}`, state: 'active' }));
  let requests = 0;
  const read = sandboxReaders(async () => {
    requests++;
    return { ok: true, status: 200, text: async () => JSON.stringify({ platform_response: { sandboxes: page } }) };
  });
  await assert.rejects(read.proxy(), /repeated a page/);
  assert.equal(requests, 2);
});

test('sandbox selector fails at the 1000-page cap rather than returning a partial list', async () => {
  let requests = 0;
  const read = sandboxReaders(async () => {
    const page = requests++;
    return { ok: true, status: 200, text: async () => JSON.stringify({
      platform_response: { sandboxes: Array.from({ length: 100 }, (_, i) => ({ name: `${page}-${i}`, state: 'active' })) },
    }) };
  });
  await assert.rejects(read.proxy(), /1000 pages/);
  assert.equal(requests, 1000);
});

test('sandbox fallback rejects malformed data instead of reporting an empty list', async () => {
  for (const data of [null, {}, { sandboxes: {} }]) {
    const read = sandboxReaders(async () => ({ ok: true, json: async () => data }));
    await assert.rejects(read.fallback(), /invalid response/);
  }
  const read = sandboxReaders(async () => ({ ok: true, json: async () => ({ sandboxes: [] }) }));
  assert.equal((await read.fallback()).length, 0);
});

test('shared proxy client sends the lab identity without changing the Platform payload', async () => {
  let request;
  const api = client(async (url, init) => {
    request = { url, init };
    return { ok: true, status: 200, text: async () => '{"status":200}' };
  }, { getAuthHeaders: async () => ({ Authorization: 'Bearer fixture-token' }) });
  const payload = { path: '/data/core/dps/offer-items', platform_headers: { 'x-sandbox-name': 'fixture' } };
  const result = await api.aepCall(payload);
  assert.equal(result.httpOk, true);
  assert.equal(request.url, '/api/aep');
  assert.equal(request.init.headers.Authorization, 'Bearer fixture-token');
  assert.equal(request.init.headers['Content-Type'], 'application/json');
  assert.deepEqual(JSON.parse(request.init.body), payload);
});

test('shared proxy client preserves anonymous requests and reports session failures without sending', async () => {
  let calls = 0;
  const fetch = async (_url, init) => {
    calls++;
    assert.equal(init.headers.Authorization, undefined);
    return { ok: false, status: 401, text: async () => '{"error":"sign in"}' };
  };
  const result = await client(fetch).aepCall({ path: '/test' });
  assert.equal(result.status, 401);
  assert.equal(result.data.error, 'sign in');
  const failure = await client(fetch, { getAuthHeaders: async () => { throw new Error('session unavailable'); } })
    .aepCall({ path: '/test' });
  assert.equal(failure.httpOk, false);
  assert.match(failure.data.error, /session/);
  assert.equal(calls, 1);
});

test('campaign trigger uses the existing lab identity while preserving its scoped request', async () => {
  let request;
  const call = campaignCaller(async (url, init) => {
    request = { url, init };
    return { ok: true, status: 200, json: async () => ({ status: 200 }) };
  }, { getAuthHeaders: async () => ({ Authorization: 'Bearer fixture-token' }) });
  await call('POST', '/ajo/campaign-orchestration/orchestratedCampaigns/test/trigger', { variables: { example: 'value' } });
  assert.equal(request.url, '/api/aep');
  assert.equal(request.init.headers.Authorization, 'Bearer fixture-token');
  const body = JSON.parse(request.init.body);
  assert.equal(body.platform_headers['x-sandbox-name'], 'fixture');
  assert.equal(body.json.variables.example, 'value');
});

test('campaign trigger retains anonymous behavior and surfaces denied requests', async () => {
  const call = campaignCaller(async (_url, init) => {
    assert.equal(init.headers.Authorization, undefined);
    return { ok: false, status: 403, json: async () => ({ error: 'Forbidden' }) };
  });
  await assert.rejects(call('GET', '/test'), /Forbidden/);
});
