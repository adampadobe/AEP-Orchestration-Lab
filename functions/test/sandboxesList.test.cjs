'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { listActiveSandboxes } = require('../sandboxesList');

test('lists active sandboxes from the documented sandboxes endpoint', async (t) => {
  const originalFetch = global.fetch;
  t.after(() => {
    global.fetch = originalFetch;
  });

  let request;
  global.fetch = async (url, init) => {
    request = { url, init };
    return {
      ok: true,
      json: async () => ({
        sandboxes: [
          { name: 'emea-uk-sc', title: 'EMEA UK SC', state: 'active', type: 'production' },
          { name: 'retired', title: 'Retired', state: 'deleted', type: 'development' },
        ],
      }),
    };
  };

  const sandboxes = await listActiveSandboxes('token', 'client-id', 'org-id');

  assert.equal(
    request.url,
    'https://platform.adobe.io/data/foundation/sandbox-management/sandboxes?limit=100&offset=0',
  );
  assert.equal(request.init.headers.Authorization, 'Bearer token');
  assert.equal(request.init.redirect, 'manual');
  assert.deepEqual(sandboxes, [
    { name: 'emea-uk-sc', title: 'EMEA UK SC', type: 'production' },
  ]);
});

test('rejects redirects without exposing their destinations or requesting another page', async (t) => {
  const originalFetch = global.fetch;
  t.after(() => { global.fetch = originalFetch; });
  for (const status of [301, 302, 303, 307, 308]) {
    let calls = 0;
    global.fetch = async (_url, init) => {
      calls++;
      assert.equal(init.redirect, 'manual');
      return { status, ok: false, headers: { get: () => 'https://outside.example/private' } };
    };
    await assert.rejects(listActiveSandboxes('token', 'client-id', 'org-id'), (error) => {
      assert.match(error.message, /redirect/i);
      assert.doesNotMatch(error.message, /outside\.example|token|client-id/);
      return true;
    });

    assert.equal(calls, 1);
  }
});

test('rejects malformed or missing sandbox lists instead of reporting an empty list', async (t) => {
  const originalFetch = global.fetch;
  t.after(() => { global.fetch = originalFetch; });
  for (const json of [async () => ({}), async () => ({ sandboxes: {} }), async () => { throw new Error('invalid JSON'); }]) {
    global.fetch = async () => ({ status: 200, ok: true, json });
    await assert.rejects(listActiveSandboxes('token', 'client-id', 'org-id'), /invalid response/);
  }
});

test('paginates distinct full pages and fails on a repeated page', async (t) => {
  const originalFetch = global.fetch;
  t.after(() => { global.fetch = originalFetch; });
  const fullPage = Array.from({ length: 100 }, (_, i) => ({ name: `sandbox-${i}`, state: 'active' }));
  const offsets = [];
  global.fetch = async (url) => {
    offsets.push(new URL(url).searchParams.get('offset'));
    return { ok: true, json: async () => ({ sandboxes: offsets.length === 1 ? fullPage : [{ name: 'last', state: 'active' }] }) };
  };
  assert.equal((await listActiveSandboxes('token', 'client-id', 'org-id')).length, 101);
  assert.deepEqual(offsets, ['0', '100']);

  let calls = 0;
  global.fetch = async () => {
    calls++;
    return { ok: true, json: async () => ({ sandboxes: fullPage }) };
  };
  await assert.rejects(listActiveSandboxes('token', 'client-id', 'org-id'), /repeated a page/);
  assert.equal(calls, 2);
});
