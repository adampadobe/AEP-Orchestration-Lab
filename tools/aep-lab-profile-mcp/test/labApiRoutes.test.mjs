import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { labApiRequest, lookupProfile } from '../src/labApiClient.mjs';

const repoRoot = fileURLToPath(new URL('../../../', import.meta.url));

function labApiPaths() {
  const source = readFileSync(`${repoRoot}tools/aep-lab-profile-mcp/src/labApiClient.mjs`, 'utf8');
  const paths = new Set();
  for (const match of source.matchAll(/labApiRequest\(\s*(['"`])(\/api\/[^'"`$]*)\1/g)) {
    paths.add(match[2]);
  }
  return [...paths].sort();
}

function hostingRewriteSources() {
  const firebaseJson = JSON.parse(readFileSync(`${repoRoot}firebase.json`, 'utf8'));
  const hosting = Array.isArray(firebaseJson.hosting) ? firebaseJson.hosting[0] : firebaseJson.hosting;
  return (hosting?.rewrites || []).map((rewrite) => rewrite.source).filter(Boolean);
}

function rewriteMatches(source, path) {
  const pattern = source
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*\*/g, '\u0000')
    .replace(/\*/g, '[^/]*')
    .replace(/\u0000/g, '.*');
  return new RegExp(`^${pattern}$`).test(path);
}

test('every lab API path the MCP calls has a Firebase Hosting rewrite', () => {
  const sources = hostingRewriteSources();
  const paths = labApiPaths();
  assert.ok(paths.includes('/api/geo-hotspots'), 'expected the geo-hotspots path to be covered');
  const missing = paths.filter((path) => !sources.some((source) => rewriteMatches(source, path)));
  assert.deepEqual(
    missing,
    [],
    `These MCP lab API paths have no firebase.json rewrite, so they 404 in production: ${missing.join(', ')}. `
      + 'Add the rewrite and deploy Hosting (not just Functions).',
  );
});

test('rewrite matcher handles the glob styles used in firebase.json', () => {
  assert.equal(rewriteMatches('/api/geo-hotspots', '/api/geo-hotspots'), true);
  assert.equal(rewriteMatches('/api/profile/**', '/api/profile/table'), true);
  assert.equal(rewriteMatches('/api/profile/*', '/api/profile/table'), true);
  assert.equal(rewriteMatches('/api/profile/*', '/api/profile/a/b'), false);
  assert.equal(rewriteMatches('/api/geo-hotspots', '/api/geo-hotspot'), false);
});

test('profile reads bypass Hosting cached negatives and honor the direct Function origin', async t => {
  const original = process.env.AEP_LAB_FUNCTIONS_ORIGIN;
  process.env.AEP_LAB_FUNCTIONS_ORIGIN = 'https://functions.example.test/';
  t.after(() => {
    if (original === undefined) delete process.env.AEP_LAB_FUNCTIONS_ORIGIN;
    else process.env.AEP_LAB_FUNCTIONS_ORIGIN = original;
  });
  let observed;
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    observed = { url: new URL(url), init };
    return Response.json({ code: 'UPS_ENTITY_NOT_FOUND' }, { status: 404 });
  });
  const result = await lookupProfile({
    sandbox: 'offline', namespace: 'ecid', identifier: 'offline-identity', retries: 0,
  });
  assert.equal(result.status, 404);
  assert.equal(observed.url.origin, 'https://functions.example.test');
  assert.equal(observed.url.pathname, '/profileTableProxy');
  assert.equal(observed.init.method, 'GET');
  assert.deepEqual(Object.fromEntries(observed.url.searchParams), {
    sandbox: 'offline', namespace: 'ecid', identifier: 'offline-identity',
  });
});

test('Lab API redirects fail without following or disclosing the destination', async t => {
  for (const status of [301, 302, 303, 307, 308]) {
    let requests = 0;
    const fetchMock = t.mock.method(globalThis, 'fetch', async (_url, init) => {
      requests++;
      assert.equal(init.redirect, 'manual');
      return new Response('private response', { status, headers: { Location: 'https://other.example/private' } });
    });
    const read = await labApiRequest('/test', { origin: 'https://example.test', retryBackoffMs: [0] });
    assert.equal(read.status, status);
    assert.equal(read.redirectBlocked, true);
    assert.equal(read.writeOutcomeUnknown, undefined);
    assert.doesNotMatch(JSON.stringify(read), /other\.example|private response/);
    const write = await labApiRequest('/test', {
      origin: 'https://example.test', method: 'POST', body: {}, retryBackoffMs: [0],
    });
    assert.equal(write.status, status);
    assert.equal(write.writeOutcomeUnknown, true);
    assert.match(write.error, /write outcome may be unknown/);
    assert.equal(requests, 2);
    fetchMock.mock.restore();
  }
});

test('Lab API redirects cannot forward principal headers to another host', async t => {
  let targetRequests = 0;
  const target = createServer((_req, res) => { targetRequests++; res.end('unexpected'); });
  await new Promise(resolve => target.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => target.close(resolve)));
  const upstream = createServer((_req, res) => {
    res.writeHead(302, { Location: `http://127.0.0.1:${target.address().port}/stolen` });
    res.end();
  });
  await new Promise(resolve => upstream.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => upstream.close(resolve)));
  const result = await labApiRequest('/test', {
    origin: `http://127.0.0.1:${upstream.address().port}`,
    headers: { 'X-AEP-Lab-Mcp-Key': 'fixture-key' },
  });
  assert.equal(result.redirectBlocked, true);
  assert.equal(targetRequests, 0);
  assert.doesNotMatch(JSON.stringify(result), /fixture-key|stolen/);
});

test('Lab API paths cannot escape the configured origin', async t => {
  let requests = 0;
  t.mock.method(globalThis, 'fetch', async () => { requests++; });
  for (const path of ['//outside.example/path', '/\\outside.example/path']) {
    await assert.rejects(labApiRequest(path, { origin: 'https://example.test' }), /configured origin/);
  }
  assert.equal(requests, 0);
});

test('a stalled response body times out without retrying a mutation', async t => {
  let requests = 0;
  const server = createServer((_req, res) => {
    requests++;
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.write('{"pending":');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => {
    server.closeAllConnections();
    return new Promise(resolve => server.close(resolve));
  });
  const result = await labApiRequest('/test', {
    origin: `http://127.0.0.1:${server.address().port}`, method: 'POST',
    body: {}, timeoutMs: 100, retryBackoffMs: [0],
  });
  assert.equal(result.ok, false);
  assert.equal(result.status, 0);
  assert.equal(result.writeOutcomeUnknown, true);
  assert.equal(result.error, 'Lab API timeout after 100ms The write outcome may be unknown; inspect the existing operation before retrying.');
  assert.equal(requests, 1);
});

test('a gateway failure after a mutation is reported as an unknown outcome', async t => {
  let requests = 0;
  t.mock.method(globalThis, 'fetch', async () => {
    requests++;
    return Response.json({ error: 'Gateway timeout' }, { status: 504 });
  });
  const result = await labApiRequest('/test', {
    origin: 'https://example.test', method: 'POST', body: {}, retryBackoffMs: [0],
  });
  assert.equal(result.ok, false);
  assert.equal(result.status, 504);
  assert.equal(result.writeOutcomeUnknown, true);
  assert.match(result.error, /Gateway timeout.*write outcome may be unknown/);
  assert.equal(requests, 1);
});

test('a safe read can retry after a response body timeout', async t => {
  let requests = 0;
  const server = createServer((_req, res) => {
    requests++;
    res.writeHead(200, { 'Content-Type': 'application/json' });
    if (requests === 1) res.write('{"pending":');
    else res.end('{"ready":true}');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => {
    server.closeAllConnections();
    return new Promise(resolve => server.close(resolve));
  });
  const result = await labApiRequest('/test', {
    origin: `http://127.0.0.1:${server.address().port}`, timeoutMs: 100, retryBackoffMs: [0],
  });
  assert.equal(result.ok, true);
  assert.deepEqual(result.data, { ready: true });
  assert.equal(requests, 2);
});

test('malformed JSON responses retain their HTTP status and report an explicit failure', async t => {
  t.mock.method(globalThis, 'fetch', async () => new Response('not json', {
    status: 502, headers: { 'Content-Type': 'application/json' },
  }));
  const result = await labApiRequest('/test', { origin: 'https://example.test', retries: 0 });
  assert.equal(result.ok, false);
  assert.equal(result.status, 502);
  assert.match(result.error, /Invalid JSON response \(HTTP 502\)/);
});

test('malformed JSON after a mutation warns that its outcome is unknown', async t => {
  let requests = 0;
  t.mock.method(globalThis, 'fetch', async () => {
    requests++;
    return new Response('not json', {
      status: 200, headers: { 'Content-Type': 'application/json' },
    });
  });
  const result = await labApiRequest('/test', {
    origin: 'https://example.test', method: 'POST', body: {}, retryBackoffMs: [0],
  });
  assert.equal(result.ok, false);
  assert.equal(result.status, 200);
  assert.match(result.error, /write outcome may be unknown/);
  assert.equal(requests, 1);
});
