'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const model = require('../web/profile-viewer/cp-decisioning-model.js');

async function preparePlan(versions, writes = []) {
  const source = fs.readFileSync(path.join(__dirname, 'prepare-cp-catalog-plan.mjs'), 'utf8')
    .replace(/^import .*;\n/gm, '')
    .replace(/^const require = createRequire\(import\.meta\.url\);\n/m, '')
    .replace('import.meta.url', "'file:///fixture/scripts/prepare-cp-catalog-plan.mjs'");
  const schema = { title: 'Fixture', properties: {} };
  for (const field of model.fields) {
    let node = schema;
    for (const part of field.path.split('.')) {
      node.properties ||= {};
      node.properties[part] ||= {};
      node = node.properties[part];
    }
    node.type = field.schemaType || field.type;
    if (field.format) node.format = field.format;
  }
  const calls = [];
  const context = {
    require: () => model, URL, URLSearchParams, AbortSignal, Date,
    fetch: async (url, init) => {
      calls.push({ url: new URL(url), init });
      return { ok: true, json: async () => ({ schema: { ...schema, version: versions[calls.length - 1] } }) };
    },
    writeFile: async (...args) => { writes.push(args); },
    console: { log() {} },
  };
  await vm.runInNewContext(`(async () => { ${source}\n })()`, context);
  return { calls, writes };
}

test('CP catalog plan reads the schema-only endpoint and preserves the version check', async () => {
  const { calls, writes } = await preparePlan(['1.12', '1.12']);
  assert.equal(calls.length, 2);
  assert.equal(writes.length, 1);
  for (const { url, init } of calls) {
    assert.equal(url.pathname, '/api/schema-viewer/registry');
    assert.equal(url.searchParams.get('sandbox'), 'kirkham');
    assert.match(url.searchParams.get('schemaId'), /^https:\/\/ns\.adobe\.com\//);
    assert.equal(init.method, undefined);
  }
});

test('CP catalog plan does not write when the schema changes during verification', async () => {
  const writes = [];
  await assert.rejects(preparePlan(['1.12', '1.13'], writes), /Schema changed while resolving/);
  assert.equal(writes.length, 0);
});

test('CP read-only preview allows scoped schema reads but blocks writes and other sandboxes', async (t) => {
  const { createPreviewServer } = await import('./preview-cp-decisioning.mjs');
  const originalFetch = global.fetch;
  const calls = [];
  global.fetch = async (url, init) => {
    calls.push({ url: new URL(url), init });
    return new Response(JSON.stringify({ schema: { version: '1.0' } }), { status: 200 });
  };
  const server = createPreviewServer();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    global.fetch = originalFetch;
    await new Promise(resolve => server.close(resolve));
  });
  const base = `http://127.0.0.1:${server.address().port}/api/schema-viewer/registry`;
  assert.equal((await originalFetch(`${base}?sandbox=kirkham&schemaId=fixture`)).status, 200);
  assert.equal((await originalFetch(`${base}?sandbox=other&schemaId=fixture`)).status, 403);
  assert.equal((await originalFetch(base, { method: 'POST' })).status, 403);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url.searchParams.get('sandbox'), 'kirkham');
  assert.equal(calls[0].url.searchParams.get('schemaId'), 'fixture');
});

test('local Express schema reads do not forward Adobe credentials on redirects', async () => {
  const file = path.join(__dirname, '..', 'aep-prototypes', 'AEP Profile', '03 Profile Viewer', 'server.js');
  const source = fs.readFileSync(file, 'utf8');
  const start = source.indexOf('async function fetchSchemaById(');
  const end = source.indexOf('\n}', start);
  assert.ok(start >= 0 && end > start);
  let calls = 0;
  const context = {
    SCHEMA_REGISTRY_BASE: 'https://platform.adobe.io/data/foundation/schemaregistry',
    getAuth: async () => ({ token: 'fixture-token', config: { sandboxName: 'sandbox', orgId: 'org' } }),
    getConfig: () => ({ clientId: 'client' }),
    fetch: async (_url, init) => {
      calls++;
      assert.equal(init.redirect, 'manual');
      return { status: 302, ok: false };
    },
  };
  vm.runInNewContext(source.slice(start, end + 2), context);
  await assert.rejects(context.fetchSchemaById('fixture', 'sandbox'), /unexpected redirect/);
  assert.equal(calls, 1);
});

test('local Express schema reads retain sandbox and resolved-schema behavior', async () => {
  const file = path.join(__dirname, '..', 'aep-prototypes', 'AEP Profile', '03 Profile Viewer', 'server.js');
  const source = fs.readFileSync(file, 'utf8');
  const start = source.indexOf('async function fetchSchemaById(');
  const end = source.indexOf('\n}', start);
  assert.ok(start >= 0 && end > start);
  let request;
  const context = {
    SCHEMA_REGISTRY_BASE: 'https://platform.adobe.io/data/foundation/schemaregistry',
    getAuth: async () => ({ token: 'fixture-token', config: { sandboxName: 'default', orgId: 'org' } }),
    getConfig: () => ({ clientId: 'client' }),
    fetch: async (url, init) => {
      request = { url, init };
      return { status: 200, ok: true, json: async () => ({ version: '1.12', properties: {} }) };
    },
  };
  vm.runInNewContext(source.slice(start, end + 2), context);
  const result = await context.fetchSchemaById('https://ns.adobe.com/test/schema', 'sandbox');
  assert.equal(result.version, '1.12');
  assert.match(request.url, /https%3A%2F%2Fns\.adobe\.com%2Ftest%2Fschema$/);
  assert.equal(request.init.headers['x-sandbox-name'], 'sandbox');
  assert.equal(request.init.headers.Accept, 'application/vnd.adobe.xed-full+json;version=1');
  assert.equal(request.init.redirect, 'manual');
});
