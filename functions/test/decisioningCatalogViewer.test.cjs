'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '../../web/profile-viewer/decisioning-catalog.js'), 'utf8');

function setup(handler, options = {}) {
  function element(value = '') {
    return {
      value, textContent: '', innerHTML: '', className: '', hidden: false, style: {}, listeners: {},
      addEventListener(type, fn) { this.listeners[type] = fn; },
      setAttribute() {}, removeAttribute() {}, getAttribute() { return this.value; },
      querySelector() { return null; }, querySelectorAll() { return []; },
    };
  }
  const ids = {};
  for (const id of ['sandboxSelect', 'catalogSchemaDetails', 'catalogSchemaBadge', 'catalogSchemaId',
    'btnSchemaSave', 'btnCatalogFetch', 'catalogStatus', 'catalogCount', 'catalogResults', 'catalogRawToggle', 'catalogRawPre']) {
    ids[id] = element();
  }
  ids.sandboxSelect.value = 'sandbox-a';
  const tabs = ['offer-items', 'item-collections', 'selection-strategies'].map(element);
  const windowListeners = {};
  const document = {
    getElementById(id) { return ids[id]; },
    querySelectorAll() { return tabs; },
    createElement() {
      return {
        set textContent(value) { this.innerHTML = String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;'); },
      };
    },
  };
  const window = {
    addEventListener(type, fn) { windowListeners[type] = fn; },
    location: { hostname: options.hostname || 'example.com' },
    AepProxyClient: { aepCall: options.aepCall || (async () => { throw new Error('unexpected /api/aep call'); }) },
  };
  const fetch = async (url, opts) => {
    if (url === '/api/local-proxy/capabilities') {
      const data = options.capabilities || {};
      return { ok: !!options.capabilities, status: options.capabilities ? 200 : 404, json: async () => data };
    }
    if (url.startsWith('/api/catalog/config')) {
      const data = options.config ? await options.config(url, opts) : { ok: true, record: { schemaId: 'schema' } };
      return { ok: data.httpOk !== false, status: data.status || 200, json: async () => data };
    }
    const body = JSON.parse(opts.body);
    const data = await handler(body);
    return { ok: data.httpOk !== false, status: data.status || (data.httpOk === false ? 502 : 200), json: async () => data };
  };
  vm.runInNewContext(source, { window, document, fetch, localStorage: {}, console: { log() {} }, URL, URLSearchParams, Set });
  return { ids, tabs, windowListeners };
}

function page(items, nextCursor = null, rawItems = items) {
  return { ok: true, items, rawItems, hasMore: nextCursor !== null, nextCursor, schema: { schemaId: 'schema' } };
}

test('viewer follows collection and tag pages and resolves tags absent from offers', async () => {
  const calls = [];
  const rule = JSON.stringify({ operator: 'in', value: { left: 'itemTags', right: ['tag-late'] } });
  const ui = setup(async (body) => {
    calls.push(body);
    if (body.entityType === 'item-collections') {
      return body.cursor ? page([{ id: 'c2', name: 'Later', constraints: [{ uiModel: rule }] }])
        : page([{ id: 'c1', name: 'First', constraints: [] }], 'collection-next');
    }
    return body.cursor ? page([{ id: 'tag-late', name: 'Unused tag' }]) : page([], 'tag-next');
  });
  ui.tabs[1].listeners.click();
  await ui.ids.btnCatalogFetch.listeners.click();
  assert.equal(ui.ids.catalogCount.textContent, '2 items');
  assert.match(ui.ids.catalogResults.innerHTML, /Unused tag/);
  assert.equal(ui.ids.catalogStatus.textContent, 'Loaded.');
  assert.deepEqual(calls.map((call) => [call.entityType, call.cursor || null]), [
    ['item-collections', null], ['item-collections', 'collection-next'], ['tags', null], ['tags', 'tag-next'],
  ]);
});

test('viewer rejects repeated cursors and does not render partial results', async () => {
  const ui = setup(async () => page([{ id: 'one' }], 'same'));
  await ui.ids.btnCatalogFetch.listeners.click();
  assert.match(ui.ids.catalogStatus.textContent, /repeated a page cursor/);
  assert.equal(ui.ids.catalogCount.textContent, '');
  assert.equal(ui.ids.catalogResults.innerHTML, '');
});

test('viewer surfaces a later tag-page failure without presenting partial collections', async () => {
  const ui = setup(async (body) => {
    if (body.entityType === 'item-collections') return page([{ id: 'one', name: 'One' }]);
    if (!body.cursor) return page([{ id: 'tag-1', name: 'First' }], 'next');
    return { ok: false, httpOk: false, error: 'Tag page unavailable' };
  });
  ui.tabs[1].listeners.click();
  await ui.ids.btnCatalogFetch.listeners.click();
  assert.match(ui.ids.catalogStatus.textContent, /Tag page unavailable/);
  assert.equal(ui.ids.catalogResults.innerHTML, '');
  assert.equal(ui.ids.catalogCount.textContent, '');
});

test('viewer stops at the 100-page bound without presenting partial data', async () => {
  let calls = 0;
  const ui = setup(async () => page([], 'next-' + ++calls));
  await ui.ids.btnCatalogFetch.listeners.click();
  assert.equal(calls, 100);
  assert.match(ui.ids.catalogStatus.textContent, /exceeded 100 pages/);
  assert.equal(ui.ids.catalogResults.innerHTML, '');
});

test('viewer discards an in-flight response after sandbox changes', async () => {
  let release;
  const pending = new Promise((resolve) => { release = resolve; });
  const ui = setup(async () => pending);
  const load = ui.ids.btnCatalogFetch.listeners.click();
  await Promise.resolve();
  ui.ids.sandboxSelect.value = 'sandbox-b';
  ui.ids.sandboxSelect.listeners.change();
  release(page([{ id: 'old', name: 'Old sandbox' }]));
  await load;
  assert.equal(ui.ids.catalogCount.textContent, '');
  assert.equal(ui.ids.catalogResults.innerHTML, '');
});

test('viewer resolves multi-page selection strategies with multi-page ranking formulas', async () => {
  const calls = [];
  const ui = setup(async (body) => {
    calls.push([body.entityType, body.cursor || null]);
    if (body.entityType === 'selection-strategies') {
      return body.cursor
        ? page([{ id: 's2', name: 'Second', rank: { order: { orderEvaluationType: 'ranking', function: 'rf-late' } } }])
        : page([{ id: 's1', name: 'First' }], 'strategy-next');
    }
    assert.equal(body.entityType, 'ranking-formulas');
    return body.cursor ? page([{ id: 'rf-late', name: 'Late formula' }]) : page([{ id: 'rf-1', name: 'Early' }], 'rf-next');
  });
  ui.tabs[2].listeners.click();
  await ui.ids.btnCatalogFetch.listeners.click();
  assert.equal(ui.ids.catalogCount.textContent, '2 items');
  assert.match(ui.ids.catalogResults.innerHTML, /Late formula/);
  assert.deepEqual(calls, [
    ['selection-strategies', null], ['selection-strategies', 'strategy-next'], ['ranking-formulas', null], ['ranking-formulas', 'rf-next'],
  ]);
});

test('viewer follows multi-page offer inventory with the loaded schema', async () => {
  const bodies = [];
  const ui = setup(async (body) => {
    bodies.push(body);
    return body.cursor ? page([{ id: 'o2', name: 'Offer two' }]) : page([{ id: 'o1', name: 'Offer one' }], 'offer-next');
  });
  await new Promise((resolve) => setImmediate(resolve));
  await ui.ids.btnCatalogFetch.listeners.click();
  assert.equal(ui.ids.catalogCount.textContent, '2 items');
  assert.deepEqual(bodies.map((b) => [b.entityType, b.cursor || null, b.schemaId]), [
    ['offer-items', null, 'schema'], ['offer-items', 'offer-next', 'schema'],
  ]);
});

test('viewer pins a server-resolved schema when the input is empty', async () => {
  const bodies = [];
  const ui = setup(async (body) => {
    bodies.push(body);
    return body.cursor ? page([{ id: 'o2' }]) : page([{ id: 'o1' }], 'next');
  }, { config: async () => new Promise(() => {}) });
  await ui.ids.btnCatalogFetch.listeners.click();
  assert.equal(ui.ids.catalogCount.textContent, '2 items');
  assert.equal(bodies[0].schemaId, undefined);
  assert.equal(bodies[1].schemaId, 'schema');
});

test('viewer rejects missing or changed offer schema instead of showing mixed pages', async () => {
  const missingFirst = setup(async () => ({ ...page([{ id: 'o1' }]), schema: null }), {
    config: async () => new Promise(() => {}),
  });
  await missingFirst.ids.btnCatalogFetch.listeners.click();
  assert.match(missingFirst.ids.catalogStatus.textContent, /missing or inconsistent offer schema/);
  assert.equal(missingFirst.ids.catalogResults.innerHTML, '');

  for (const secondSchema of [null, { schemaId: 'different' }]) {
    const ui = setup(async (body) => body.cursor
      ? { ...page([{ id: 'o2' }]), schema: secondSchema }
      : page([{ id: 'o1' }], 'next'), { config: async () => new Promise(() => {}) });
    await ui.ids.btnCatalogFetch.listeners.click();
    assert.match(ui.ids.catalogStatus.textContent, /missing or inconsistent offer schema/);
    assert.equal(ui.ids.catalogCount.textContent, '');
    assert.equal(ui.ids.catalogResults.innerHTML, '');
  }
});

test('local Python fallback follows validated pages with one resolved schema and sandbox', async () => {
  const calls = [];
  const ui = setup(async () => ({ httpOk: false, status: 404 }), {
    hostname: '127.0.0.1',
    capabilities: { ok: true, decisioningCatalogViaAep: true },
    config: async () => new Promise(() => {}),
    aepCall: async (payload) => {
      calls.push(payload);
      if (payload.path.includes('schemaregistry')) {
        return { httpOk: true, data: { results: [{ title: 'Personalized Offer Items - Experience Decisioning', $id: 'local-schema' }] } };
      }
      return { httpOk: true, data: { platform_response: payload.params.start
        ? { results: [{ id: 'second', name: 'Second' }] }
        : { results: [{ id: 'first', name: 'First' }], _links: { next: { href: '/offer-items?limit=50&start=next&property=a&property=b' } } } } };
    },
  });
  await ui.ids.btnCatalogFetch.listeners.click();
  assert.equal(ui.ids.catalogCount.textContent, '2 items');
  assert.deepEqual(calls.map((c) => c.platform_headers['x-sandbox-name']), ['sandbox-a', 'sandbox-a', 'sandbox-a']);
  assert.equal(calls[1].platform_headers['x-schema-id'], 'local-schema');
  assert.equal(calls[2].platform_headers['x-schema-id'], 'local-schema');
  assert.equal(calls[2].params.start, 'next');
  assert.deepEqual(Array.from(calls[2].params.property), ['a', 'b']);
});

test('local fallback rejects unsafe next links and is unavailable without the local proxy capability', async () => {
  let calls = 0;
  const ui = setup(async () => ({ httpOk: false, status: 404 }), {
    hostname: '127.0.0.1',
    capabilities: { ok: true, decisioningCatalogViaAep: true },
    aepCall: async () => {
      calls++;
      return { httpOk: true, data: { results: [], _links: { next: { href: 'https://evil.example/offer-items?limit=50&start=x' } } } };
    },
  });
  await new Promise((resolve) => setImmediate(resolve));
  await ui.ids.btnCatalogFetch.listeners.click();
  assert.match(ui.ids.catalogStatus.textContent, /unsupported next-page link/);
  assert.equal(calls, 1);
  assert.equal(ui.ids.catalogCount.textContent, '');

  const withoutCapability = setup(async () => ({ httpOk: false, status: 404 }), { hostname: 'localhost' });
  await withoutCapability.ids.btnCatalogFetch.listeners.click();
  assert.match(withoutCapability.ids.catalogStatus.textContent, /unavailable on this local server/);
});

test('fallback never bypasses authorization failures or runs on non-loopback hosts', async () => {
  let localCalls = 0;
  for (const [hostname, status] of [['localhost', 403], ['example.com', 404]]) {
    const ui = setup(async () => ({ httpOk: false, status, error: 'Endpoint unavailable' }), {
      hostname,
      capabilities: { ok: true, decisioningCatalogViaAep: true },
      aepCall: async () => { localCalls++; throw new Error('unexpected fallback'); },
    });
    await ui.ids.btnCatalogFetch.listeners.click();
    assert.match(ui.ids.catalogStatus.textContent, /Endpoint unavailable/);
  }
  assert.equal(localCalls, 0);
});

test('viewer rejects an incomplete cursor without rendering partial data', async () => {
  const ui = setup(async () => ({ ...page([{ id: 'one' }]), hasMore: true }));
  await ui.ids.btnCatalogFetch.listeners.click();
  assert.match(ui.ids.catalogStatus.textContent, /invalid paging response/);
  assert.equal(ui.ids.catalogCount.textContent, '');
  assert.equal(ui.ids.catalogResults.innerHTML, '');
});

test('viewer discards an in-flight response after the tab changes', async () => {
  let release;
  const pending = new Promise((resolve) => { release = resolve; });
  const ui = setup(async () => pending);
  const load = ui.ids.btnCatalogFetch.listeners.click();
  await Promise.resolve();
  ui.tabs[1].listeners.click();
  release(page([{ id: 'old', name: 'Old tab' }]));
  await load;
  assert.equal(ui.ids.catalogCount.textContent, '');
  assert.equal(ui.ids.catalogResults.innerHTML, '');
  assert.equal(ui.ids.catalogStatus.textContent, '');
});

test('stale schema auto-detection is neither applied nor saved after a sandbox switch', async () => {
  let releaseDetect;
  const saves = [];
  const detectSandboxes = [];
  const ui = setup(async () => page([]), {
    config: async (url, opts) => {
      if (opts && opts.method === 'POST') { saves.push(JSON.parse(opts.body)); return { ok: true }; }
      return url.includes('sandbox-b') ? { ok: true, record: { schemaId: 'schema-b' } } : { ok: true, record: null };
    },
    aepCall: async (payload) => {
      detectSandboxes.push(payload.platform_headers['x-sandbox-name']);
      return new Promise((resolve) => { releaseDetect = resolve; });
    },
  });
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(detectSandboxes, ['sandbox-a']);
  ui.ids.sandboxSelect.value = 'sandbox-b';
  ui.ids.sandboxSelect.listeners.change();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(ui.ids.catalogSchemaId.value, 'schema-b');
  releaseDetect({ httpOk: true, data: { results: [{ title: 'Personalized Offer Items - Experience Decisioning', $id: 'schema-a' }] } });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(ui.ids.catalogSchemaId.value, 'schema-b');
  assert.deepEqual(saves, []);
});

test('stale schema config response does not overwrite the new sandbox schema', async () => {
  let releaseA;
  const ui = setup(async () => page([]), {
    config: async (url) => url.includes('sandbox-a')
      ? new Promise((resolve) => { releaseA = resolve; })
      : { ok: true, record: { schemaId: 'schema-b' } },
  });
  await new Promise((resolve) => setImmediate(resolve));
  ui.ids.sandboxSelect.value = 'sandbox-b';
  ui.ids.sandboxSelect.listeners.change();
  await new Promise((resolve) => setImmediate(resolve));
  releaseA({ ok: true, record: { schemaId: 'schema-a' } });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(ui.ids.catalogSchemaId.value, 'schema-b');
});

test('detected schema is saved against the sandbox it was detected in', async () => {
  const saves = [];
  const ui = setup(async () => page([]), {
    config: async (url, opts) => {
      if (opts && opts.method === 'POST') { saves.push(JSON.parse(opts.body)); return { ok: true }; }
      return { ok: true, record: null };
    },
    aepCall: async () => ({ httpOk: true, data: { results: [{ title: 'Personalized Offer Items - Experience Decisioning', $id: 'schema-a' }] } }),
  });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(ui.ids.catalogSchemaId.value, 'schema-a');
  assert.deepEqual(saves, [{ sandbox: 'sandbox-a', schemaId: 'schema-a' }]);
});

test('user schema edits during automatic config are neither overwritten nor auto-saved', async () => {
  let releaseConfig;
  let releaseDetect;
  const saves = [];
  const ui = setup(async () => page([]), {
    config: async (url, opts) => {
      if (opts && opts.method === 'POST') { saves.push(JSON.parse(opts.body)); return { ok: true }; }
      return new Promise((resolve) => { releaseConfig = resolve; });
    },
    aepCall: async () => new Promise((resolve) => { releaseDetect = resolve; }),
  });
  await new Promise((resolve) => setImmediate(resolve));
  ui.ids.catalogSchemaId.value = 'typed-during-config';
  ui.ids.catalogSchemaId.listeners.input();
  releaseConfig({ ok: true, record: { schemaId: 'stored' } });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(ui.ids.catalogSchemaId.value, 'typed-during-config');
  assert.equal(releaseDetect, undefined);

  ui.ids.sandboxSelect.value = 'sandbox-b';
  ui.ids.sandboxSelect.listeners.change();
  releaseConfig({ ok: true, record: null });
  await new Promise((resolve) => setImmediate(resolve));
  ui.ids.catalogSchemaId.value = 'typed-during-detect';
  ui.ids.catalogSchemaId.listeners.input();
  releaseDetect({ httpOk: true, data: { results: [{ title: 'Personalized Offer Items - Experience Decisioning', $id: 'detected' }] } });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(ui.ids.catalogSchemaId.value, 'typed-during-detect');
  assert.deepEqual(saves, []);

  await ui.ids.btnSchemaSave.listeners.click();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(saves, [{ sandbox: 'sandbox-b', schemaId: 'typed-during-detect' }]);
});

test('a manual save waits for an in-flight automatic save so the manual value is written last', async () => {
  const posts = [];
  const ui = setup(async () => page([]), {
    config: async (url, opts) => {
      if (opts && opts.method === 'POST') {
        const body = JSON.parse(opts.body);
        let release;
        const done = new Promise((resolve) => { release = resolve; });
        posts.push({ body, release });
        return done;
      }
      return { ok: true, record: null };
    },
    aepCall: async () => ({ httpOk: true, data: { results: [{ title: 'Personalized Offer Items - Experience Decisioning', $id: 'detected' }] } }),
  });
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(posts.map((p) => p.body.schemaId), ['detected']);

  ui.ids.catalogSchemaId.value = 'manual';
  ui.ids.catalogSchemaId.listeners.input();
  const manual = ui.ids.btnSchemaSave.listeners.click();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(posts.map((p) => p.body.schemaId), ['detected'], 'manual POST must wait for the automatic response');

  posts[0].release({ ok: true });
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(posts.map((p) => p.body), [
    { sandbox: 'sandbox-a', schemaId: 'detected' }, { sandbox: 'sandbox-a', schemaId: 'manual' },
  ]);
  posts[1].release({ ok: true });
  await manual;
  assert.equal(ui.ids.catalogSchemaId.value, 'manual');
});

test('manual schema save reports an unsupported config endpoint', async () => {
  const ui = setup(async () => page([]), {
    config: async (_url, opts) => opts && opts.method === 'POST'
      ? { httpOk: false, status: 404 }
      : { ok: true, record: { schemaId: 'schema' } },
  });
  await new Promise((resolve) => setImmediate(resolve));
  await ui.ids.btnSchemaSave.listeners.click();
  await new Promise((resolve) => setImmediate(resolve));
  assert.match(ui.ids.catalogStatus.textContent, /Schema could not be saved:.*HTTP 404/);
});

test('a queued automatic save is dropped after the user edits the schema', async () => {
  const posts = [];
  let releaseDetect;
  const ui = setup(async () => page([]), {
    config: async (url, opts) => {
      if (opts && opts.method === 'POST') {
        const body = JSON.parse(opts.body);
        let release;
        const done = new Promise((resolve) => { release = resolve; });
        posts.push({ body, release });
        return done;
      }
      return { ok: true, record: null };
    },
    aepCall: async () => new Promise((resolve) => { releaseDetect = resolve; }),
  });
  await new Promise((resolve) => setImmediate(resolve));
  ui.ids.catalogSchemaId.value = 'manual-first';
  const manual = ui.ids.btnSchemaSave.listeners.click();
  await new Promise((resolve) => setImmediate(resolve));
  releaseDetect({ httpOk: true, data: { results: [{ title: 'Personalized Offer Items - Experience Decisioning', $id: 'detected' }] } });
  await new Promise((resolve) => setImmediate(resolve));
  ui.ids.catalogSchemaId.value = 'manual-edit';
  ui.ids.catalogSchemaId.listeners.input();
  posts[0].release({ ok: true });
  await manual;
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(posts.map((p) => p.body.schemaId), ['manual-first']);
});
