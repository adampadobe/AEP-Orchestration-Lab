'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const vm = require('node:vm');

function createProxy(fetch) {
  const source = fs.readFileSync(path.join(__dirname, '..', 'index.js'), 'utf8');
  const start = source.indexOf('exports.sandboxesProxy = ');
  const end = source.indexOf('\n});', start);
  assert.ok(start >= 0 && end > start);
  const context = {
    exports: {}, onRequest: (_options, handler) => handler, grantedOnRequest: () => (_options, handler) => handler, profileFnOpts: {}, setCors() {}, fetch,
    process: { env: { SANDBOX_LIST_UPSTREAM_URL: 'https://trusted.example/list', SANDBOX_LIST_UPSTREAM_KEY: 'test-key' } },
  };
  vm.runInNewContext(source.slice(start, end + 4), context);
  return context.exports.sandboxesProxy;
}

async function invoke(proxy) {
  const result = {};
  const res = {
    status(code) { result.status = code; return this; },
    json(value) { result.body = value; return this; },
    send(value) { result.body = value; return this; },
  };
  await proxy({ method: 'GET' }, res);
  return result;
}

test('sandbox proxy preserves successful upstream listing without automatic redirects', async () => {
  let init;
  const proxy = createProxy(async (_url, options) => {
    init = options;
    return { status: 200, ok: true, json: async () => ({ sandboxes: [{ name: 'test' }] }) };
  });
  const result = await invoke(proxy);
  assert.equal(result.status, 200);
  assert.equal(result.body.sandboxes[0].name, 'test');
  assert.equal(init.redirect, 'manual');
  assert.equal(init.headers['X-Sandbox-List-Key'], 'test-key');
});

test('sandbox proxy rejects redirects without exposing destination or key', async () => {
  for (const status of [301, 302, 303, 307, 308]) {
    let calls = 0;
    const proxy = createProxy(async (_url, init) => {
      calls++;
      assert.equal(init.redirect, 'manual');
      return { status, ok: false, headers: { get: () => 'https://outside.example/private' } };
    });

    const result = await invoke(proxy);
    assert.equal(result.status, 502);
    assert.match(result.body.error, /redirect/i);
    assert.doesNotMatch(JSON.stringify(result.body), /outside\.example|test-key/);
    assert.equal(calls, 1);
  }
});

test('sandbox proxy reports malformed successful upstream responses as errors', async () => {
  for (const json of [async () => ({}), async () => ({ sandboxes: {} }), async () => { throw new Error('invalid JSON'); }]) {
    const proxy = createProxy(async () => ({ status: 200, ok: true, json }));
    const result = await invoke(proxy);
    assert.equal(result.status, 502);
    assert.match(result.body.error, /invalid response/);
  }
});

test('real fetch never sends the upstream key to a redirect target', async (t) => {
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
  const result = await invoke(proxy);
  assert.equal(result.status, 502);
  assert.equal(targetRequests, 0);
});
