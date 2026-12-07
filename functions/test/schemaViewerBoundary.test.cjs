'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const service = require('../schemaViewerService');

const emptyCatalog = () => ({ canonicalIdByNorm: new Map() });
const response = (data) => ({ status: 200, ok: true, json: async () => data });

test('schema browsing follows same-collection links without changing credentials or sandbox', async (t) => {
  const originalFetch = global.fetch;
  t.after(() => { global.fetch = originalFetch; });
  const requests = [];
  global.fetch = async (url, init) => {
    requests.push({ url, init });
    const parsed = new URL(url);
    if (parsed.pathname.endsWith('/tenant/schemas') && !parsed.searchParams.has('start')) {
      return response({ results: [{ $id: 'schema-one', title: 'One' }], _links: { next: { href: '?start=next' } } });
    }
    if (parsed.pathname.endsWith('/tenant/schemas')) return response({ results: [{ $id: 'schema-two', title: 'Two' }] });
    return response({ results: [] });
  };
  const result = await service.fetchComposedSchemasListForSandbox('fixture-token', 'client', 'org', 'sandbox', emptyCatalog());
  assert.deepEqual(result.schemas.map(schema => schema.$id), ['schema-one', 'schema-two']);
  assert.equal(requests.length, 3);
  for (const request of requests) {
    assert.equal(request.init.redirect, 'manual');
    assert.equal(request.init.headers.Authorization, 'Bearer fixture-token');
    assert.equal(request.init.headers['x-sandbox-name'], 'sandbox');
  }
  assert.equal(new URL(requests[1].url).searchParams.get('start'), 'next');
});

test('schema browsing uses documented _page.next as an opaque start cursor', async (t) => {
  const originalFetch = global.fetch;
  t.after(() => { global.fetch = originalFetch; });
  const requests = [];
  global.fetch = async (url) => {
    const parsed = new URL(url);
    requests.push(parsed);
    if (parsed.pathname.endsWith('/tenant/schemas') && !parsed.searchParams.has('start')) {
      return response({ results: [{ $id: 'schema-one' }], _page: { next: 'https://outside.example/cursor?value=1' } });
    }
    return response({ results: [] });
  };
  await service.fetchComposedSchemasListForSandbox('fixture-token', 'client', 'org', 'sandbox', emptyCatalog());
  assert.equal(requests[1].origin, 'https://platform.adobe.io');
  assert.equal(requests[1].searchParams.get('start'), 'https://outside.example/cursor?value=1');
  assert.equal(requests[1].searchParams.get('orderby'), 'title');
  assert.equal(requests[1].searchParams.get('property'), 'meta:class');
});

test('schema browsing rejects external or unrelated pagination URLs before sending credentials', async (t) => {
  const originalFetch = global.fetch;
  t.after(() => { global.fetch = originalFetch; });
  for (const href of [
    'https://attacker.example/steal',
    '//attacker.example/steal',
    'https://platform.adobe.io@attacker.example/steal',
    'https://platform.adobe.io/data/foundation/catalog/dataSets',
    'https://platform.adobe.io/data/foundation/schemaregistry/global/schemas',
  ]) {
    let calls = 0;
    global.fetch = async (_url, init) => {
      calls++;
      assert.equal(init.redirect, 'manual');
      return response({ results: [], _links: { next: { href } } });
    };
    await assert.rejects(service.fetchComposedSchemasListForSandbox('fixture-token', 'client', 'org', 'sandbox', emptyCatalog()),
      (error) => {
        assert.equal(error.code, 'SCHEMA_REGISTRY_BOUNDARY');
        assert.doesNotMatch(error.message, /attacker|fixture-token/);
        return true;
      });
    assert.equal(calls, 1);
  }
});

test('schema browsing rejects redirects instead of following them', async (t) => {
  const originalFetch = global.fetch;
  t.after(() => { global.fetch = originalFetch; });
  for (const status of [301, 302, 303, 307, 308]) {
    let calls = 0;
    global.fetch = async (_url, init) => {
      calls++;
      assert.equal(init.redirect, 'manual');
      return { status, ok: false };
    };
    await assert.rejects(service.fetchComposedSchemasListForSandbox('fixture-token', 'client', 'org', 'sandbox', emptyCatalog()),
      { code: 'SCHEMA_REGISTRY_BOUNDARY' });
    assert.equal(calls, 1);
  }
});

test('individual and batched schema reads reject redirects rather than silently skipping them', async (t) => {
  const originalFetch = global.fetch;
  t.after(() => { global.fetch = originalFetch; });
  let calls = 0;
  global.fetch = async (_url, init) => {
    calls++;
    assert.equal(init.redirect, 'manual');
    return { status: 302, ok: false };
  };
  await assert.rejects(service.fetchSchemaById('fixture-token', 'client', 'org', 'sandbox', 'schema-one'),
    { code: 'SCHEMA_REGISTRY_BOUNDARY' });
  await assert.rejects(service.fetchSchemaSummariesLightBatched('fixture-token', 'client', 'org', 'sandbox', ['schema-one']),
    { code: 'SCHEMA_REGISTRY_BOUNDARY' });
  assert.equal(calls, 2);
});

test('cyclic global-schema pagination fails instead of returning a partial inventory', async (t) => {
  const originalFetch = global.fetch;
  t.after(() => { global.fetch = originalFetch; });
  let calls = 0;
  global.fetch = async (url) => {
    calls++;
    return new URL(url).pathname.endsWith('/tenant/schemas')
      ? response({ results: [] })
      : response({ results: [{ $id: 'schema-one' }], _links: { next: { href: '?orderby=title&property=meta%3Aclass' } } });
  };
  await assert.rejects(service.fetchComposedSchemasListForSandbox('fixture-token', 'client', 'org', 'sandbox', emptyCatalog()),
    /pagination did not complete/);
  assert.equal(calls, 2);
});

test('malformed schema listing is not reported as an empty inventory', async (t) => {
  const originalFetch = global.fetch;
  t.after(() => { global.fetch = originalFetch; });
  global.fetch = async () => response({ unexpected: 'shape' });
  await assert.rejects(service.fetchComposedSchemasListForSandbox('fixture-token', 'client', 'org', 'sandbox', emptyCatalog()),
    { code: 'SCHEMA_REGISTRY_BOUNDARY' });
});

test('schema browsing stops rather than returning a partial inventory at 100 pages', async (t) => {
  const originalFetch = global.fetch;
  t.after(() => { global.fetch = originalFetch; });
  let calls = 0;
  global.fetch = async () => response({ results: [], _page: { next: `cursor-${++calls}` } });
  await assert.rejects(service.fetchComposedSchemasListForSandbox('fixture-token', 'client', 'org', 'sandbox', emptyCatalog()),
    /pagination did not complete/);
  assert.equal(calls, 100);
});

test('catalog inventory continues from the returned count without following the continuation URL', async (t) => {
  const originalFetch = global.fetch;
  t.after(() => { global.fetch = originalFetch; });
  const urls = [];
  global.fetch = async (url) => {
    urls.push(new URL(url));
    if (urls.length === 1) {
      return response({
        first: { name: 'First', schemaRef: { id: 'schema-one' } },
        _links: { next: { href: 'https://other.example/untrusted' } },
      });
    }
    return response({ results: [{ name: 'Second', schemaRef: { id: 'schema-two' } }] });
  };
  const result = await service.fetchCatalogDatasetSchemaInfo('fixture-token', 'client', 'org', 'sandbox');
  assert.deepEqual([...result.canonicalIdByNorm.values()], ['schema-one', 'schema-two']);
  assert.deepEqual(urls.map(url => [url.origin, url.searchParams.get('start')]), [
    ['https://platform.adobe.io', '0'],
    ['https://platform.adobe.io', '1'],
  ]);
});

test('catalog inventory advances after a full page even without a continuation link', async (t) => {
  const originalFetch = global.fetch;
  t.after(() => { global.fetch = originalFetch; });
  const offsets = [];
  global.fetch = async (url) => {
    offsets.push(new URL(url).searchParams.get('start'));
    return offsets.length === 1
      ? response({ children: Array.from({ length: 100 }, (_, i) => ({ id: `dataset-${i}`, schemaRef: { id: `schema-${i}` } })) })
      : response({ last: { schemaRef: { id: 'schema-last' } } });
  };
  const result = await service.fetchCatalogDatasetSchemaInfo('fixture-token', 'client', 'org', 'sandbox');
  assert.equal(result.canonicalIdByNorm.size, 101);
  assert.deepEqual(offsets, ['0', '100']);
});

test('catalog inventory fails explicitly when an empty page advertises a continuation', async (t) => {
  const originalFetch = global.fetch;
  t.after(() => { global.fetch = originalFetch; });
  let calls = 0;
  global.fetch = async () => {
    calls++;
    return response({ results: [], _links: { next: { href: '?start=1' } } });
  };
  await assert.rejects(service.fetchCatalogDatasetSchemaInfo('fixture-token', 'client', 'org', 'sandbox'),
    /empty page with a continuation/);
  assert.equal(calls, 1);
});

test('catalog pagination failures are not swallowed by schema and dataset fallback paths', async (t) => {
  const originalFetch = global.fetch;
  t.after(() => { global.fetch = originalFetch; });
  let calls = 0;
  global.fetch = async () => {
    calls++;
    return response({ results: [], _links: { next: { href: '?start=1' } } });
  };
  await assert.rejects(service.fetchComposedSchemasListForSandbox('fixture-token', 'client', 'org', 'sandbox'),
    { code: 'CATALOG_PAGINATION_INCOMPLETE' });
  await assert.rejects(service.fetchCatalogDatasetsList('fixture-token', 'client', 'org', 'sandbox'),
    { code: 'CATALOG_PAGINATION_INCOMPLETE' });
  assert.equal(calls, 2);
});

test('catalog inventory rejects an unreadable successful response', async (t) => {
  const originalFetch = global.fetch;
  t.after(() => { global.fetch = originalFetch; });
  global.fetch = async () => ({ status: 200, ok: true, json: async () => { throw new Error('invalid JSON'); } });
  await assert.rejects(service.fetchCatalogDatasetSchemaInfo('fixture-token', 'client', 'org', 'sandbox'),
    { code: 'CATALOG_PAGINATION_INCOMPLETE' });
});

test('catalog inventory rejects malformed successful pages without reporting an empty inventory', async (t) => {
  const originalFetch = global.fetch;
  t.after(() => { global.fetch = originalFetch; });
  for (const data of [[], { results: {} }, { children: [null] }, { unexpected: 'shape' }]) {
    global.fetch = async () => response(data);
    await assert.rejects(service.fetchCatalogDatasetSchemaInfo('fixture-token', 'client', 'org', 'sandbox'),
      { code: 'CATALOG_PAGINATION_INCOMPLETE' });
  }
  global.fetch = async () => response({});
  assert.equal((await service.fetchCatalogDatasetSchemaInfo('fixture-token', 'client', 'org', 'sandbox')).counts.size, 0);
});

test('catalog inventory does not follow redirects or hide them through a fallback', async (t) => {
  const originalFetch = global.fetch;
  t.after(() => { global.fetch = originalFetch; });
  let calls = 0;
  global.fetch = async (_url, init) => {
    calls++;
    assert.equal(init.redirect, 'manual');
    return { status: 302, ok: false };
  };
  await assert.rejects(service.fetchCatalogDatasetsList('fixture-token', 'client', 'org', 'sandbox'),
    { code: 'CATALOG_PAGINATION_INCOMPLETE' });
  assert.equal(calls, 1);
});

test('catalog inventory fails instead of truncating when 500 pages do not finish', async (t) => {
  const originalFetch = global.fetch;
  t.after(() => { global.fetch = originalFetch; });
  let calls = 0;
  global.fetch = async () => response({
    results: [{ id: `dataset-${++calls}` }],
    _links: { next: { href: '?start=ignored' } },
  });
  await assert.rejects(service.fetchCatalogDatasetSchemaInfo('fixture-token', 'client', 'org', 'sandbox'),
    /500 pages/);
  assert.equal(calls, 500);
});

test('batch, audience and preview requests reject redirects without hiding them in fallbacks', async (t) => {
  const originalFetch = global.fetch;
  t.after(() => { global.fetch = originalFetch; });
  const ok = (data) => ({
    status: 200, ok: true, json: async () => data, text: async () => JSON.stringify(data),
  });
  const expression = { name: 'Audience', expression: { value: 'test expression' } };
  const cases = [
    { name: 'filtered batches', replies: [], run: () => service.fetchCatalogBatchesByDataset('fixture-token', 'client', 'org', 'sandbox', 'dataset') },
    { name: 'fallback batches', replies: [{}], run: () => service.fetchCatalogBatchesByDataset('fixture-token', 'client', 'org', 'sandbox', 'dataset') },
    { name: 'audiences', replies: [], run: () => service.fetchAudiencesList('fixture-token', 'client', 'org', 'sandbox') },
    { name: 'segment job counts', replies: [{ children: [] }], run: () => service.fetchAudiencesList('fixture-token', 'client', 'org', 'sandbox') },
    { name: 'audience expression', replies: [], run: () => service.runAudiencePreviewSample('fixture-token', 'client', 'org', 'sandbox', 'audience') },
    { name: 'preview creation', replies: [expression], run: () => service.runAudiencePreviewSample('fixture-token', 'client', 'org', 'sandbox', 'audience') },
    { name: 'preview polling', replies: [expression, { previewId: 'preview' }], run: () => service.runAudiencePreviewSample('fixture-token', 'client', 'org', 'sandbox', 'audience') },
  ];
  for (const entry of cases) {
    for (const status of [301, 302, 303, 307, 308]) {
      let calls = 0;
      global.fetch = async (_url, init) => {
        assert.equal(init.redirect, 'manual', entry.name);
        assert.equal(init.headers.Authorization, 'Bearer fixture-token');
        const index = calls++;
        if (index < entry.replies.length) return ok(entry.replies[index]);
        return { status, ok: false, headers: { get: () => 'https://outside.example/private' } };
      };
      await assert.rejects(entry.run(), (error) => {
        assert.equal(error.code, 'SCHEMA_VIEWER_BOUNDARY', entry.name);
        assert.doesNotMatch(error.message, /outside\.example|fixture-token/);
        if (entry.name === 'preview creation') assert.match(error.message, /outcome may be unknown.*before retrying/);
        return true;
      });
      assert.equal(calls, entry.replies.length + 1, entry.name);
    }
  }
});

test('preview creation and polling retain their successful result and sandbox', async (t) => {
  const originalFetch = global.fetch;
  t.after(() => { global.fetch = originalFetch; });
  const calls = [];
  const replies = [
    { name: 'Audience', expression: { value: 'test expression' } },
    { previewId: 'preview' },
    { state: 'RESULT_READY', results: [{ objectId: 'member', _href: 'https://platform.adobe.io/profile/member' }] },
  ];
  global.fetch = async (url, init) => {
    calls.push({ url, init });
    return response(replies[calls.length - 1]);
  };
  const result = await service.runAudiencePreviewSample('fixture-token', 'client', 'org', 'sandbox', 'audience');
  assert.equal(result.state, 'RESULT_READY');
  assert.equal(result.members[0].objectId, 'member');
  assert.deepEqual(calls.map(call => call.init.method), ['GET', 'POST', 'GET']);
  for (const call of calls) {
    assert.equal(call.init.redirect, 'manual');
    assert.equal(call.init.headers['x-sandbox-name'], 'sandbox');
  }
});

test('Schema Viewer routes surface boundary failures instead of returning or caching partial data', async () => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'index.js'), 'utf8');
  const start = source.indexOf('exports.schemaViewerProxy = ');
  const end = source.indexOf('\n});', start);
  assert.ok(start >= 0 && end > start);
  const failure = (code) => Object.assign(new Error('Boundary failure'), { code });
  let composedCalls = 0;
  const mockedService = {
    fetchCatalogDatasetSchemaInfo: async () => { throw failure('CATALOG_PAGINATION_INCOMPLETE'); },
    fetchCatalogDatasetsList: async () => ({ sandboxName: 'sandbox', datasets: [] }),
    enrichDatasetsWithSchemaTitles: async () => { throw failure('SCHEMA_REGISTRY_BOUNDARY'); },
    fetchComposedSchemasListForSandbox: async () => { composedCalls++; },
  };
  const context = {
    exports: {}, onRequest: (_options, handler) => handler, schemaViewerGrantedOnRequest: () => (_options, handler) => handler,
    resolveSchemaViewerSandbox() {}, isSchemaViewerPublicSubpath() {},
    schemaViewerFnOpts: {}, setCors() {},
    RESOLVED_ADOBE_SANDBOX: 'sandbox', schemaViewerService: mockedService,
    getAdobeAccessToken: async () => 'fixture-token', ADOBE_CLIENT_ID: { value: () => 'client' },
    ADOBE_IMS_ORG: { value: () => 'org' }, svCache: { touchSandbox: () => { throw new Error('must not cache'); } },
  };
  vm.runInNewContext(source.slice(start, end + 4), context);
  for (const subPath of ['tenant-schemas', 'overview-stats', 'datasets']) {
    const result = {};
    const res = {
      status(code) { result.status = code; return this; },
      json(value) { result.body = value; return this; },
      set() { return this; },
    };
    await context.exports.schemaViewerProxy({ method: 'GET', path: `/api/schema-viewer/${subPath}`, query: {} }, res);
    assert.equal(result.status, 500);
    assert.equal(result.body.error, 'Boundary failure');
  }
  assert.equal(composedCalls, 0);
});
