import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import http from 'node:http';
import vm from 'node:vm';

function platformRequest(fetch) {
  const source = readFileSync(new URL('../src/server.mjs', import.meta.url), 'utf8');
  const start = source.indexOf('async function aepPlatformRequest(');
  const end = source.indexOf('\nfunction jsonResult(', start);
  assert.ok(start >= 0 && end > start);
  const context = {
    BASE_PLATFORM: 'https://platform.adobe.io', URLSearchParams, fetch,
    authBundle: async () => ({ token: 'test-token', clientId: 'test-client', orgId: 'test-org' }),
    creds: () => ({ defaultSandbox: 'test' }),
  };
  vm.runInNewContext(source.slice(start, end) + '\nthis.invoke = aepPlatformRequest;', context);
  return context.invoke;
}

test('ordinary Platform reads preserve the response and disable automatic redirects', async () => {
  const calls = [];
  const request = platformRequest(async (url, options) => {
    calls.push({ url, options });
    return { status: 200, headers: { get: () => 'application/json' }, json: async () => ({ ok: true }) };
  });
  const result = await request({ path: '/data/foundation/catalog/dataSets', params: { limit: 5 } });
  assert.equal(result.status, 200);
  assert.equal(result.platform_response.ok, true);
  assert.equal(calls[0].url, 'https://platform.adobe.io/data/foundation/catalog/dataSets?limit=5');
  assert.equal(calls[0].options.redirect, 'manual');
});

test('Platform redirects fail without exposing their location or forwarding credentials', async () => {
  for (const status of [301, 302, 303, 307, 308]) {
    let calls = 0;
    const request = platformRequest(async (_url, options) => {
      calls++;
      assert.equal(options.redirect, 'manual');
      return { status, headers: { get: () => 'https://outside.example/private' } };
    });
    await assert.rejects(request({ path: '/data/foundation/catalog/dataSets' }), (error) => {
      assert.match(error.message, /redirect/i);
      assert.doesNotMatch(error.message, /outside\.example|test-token|test-client/);
      return true;
    });
    assert.equal(calls, 1);
  }
});

test('real fetch does not forward credentials to a redirect target', async (t) => {
  let targetRequests = 0;
  const target = http.createServer((_req, res) => { targetRequests++; res.end('unexpected'); });
  await new Promise((resolve) => target.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => target.close(resolve)));
  const upstream = http.createServer((_req, res) => {
    res.writeHead(307, { Location: `http://127.0.0.1:${target.address().port}/redirected` });
    res.end();
  });
  await new Promise((resolve) => upstream.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => upstream.close(resolve)));
  const request = platformRequest((_url, init) => fetch(`http://127.0.0.1:${upstream.address().port}/`, init));
  await assert.rejects(request({ path: '/data/foundation/catalog/dataSets' }), /redirect/i);
  assert.equal(targetRequests, 0);
});

test('conditional responses remain available without being treated as redirects', async () => {
  const request = platformRequest(async () => ({
    status: 304, headers: { get: () => null }, text: async () => '',
  }));
  const result = await request({ path: '/data/foundation/catalog/dataSets' });
  assert.equal(result.status, 304);
  assert.equal(result.platform_response.raw, '');
});
