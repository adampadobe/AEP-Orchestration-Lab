'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createService, SOURCE_URLS, CACHE_TTL_MS } = require('../releaseNotesSummaryService');

const table = (title) => `<table><thead><tr><th>${title}</th></tr></thead><tbody><tr><td><p>Feature description.</p></td></tr></tbody></table>`;
const docs = {
  aep: `title: Adobe Experience Platform Release Notes October 2026
**Release date: October 27, 2026**
## Sources {#sources}
| Feature | Description |
| --- | --- |
| Ingestion | Import records. |
## Destinations {#destinations}
| Feature | Description |
| --- | --- |
| Activation | Export records. |`,
  ajo: `## December '26 updates {#dec-26-release-notes}
### Integrations {#dec-26-integrations}
* **Wallet update** - Deliver an update.
  Availability date: December 2, 2026
## November '26 release notes {#nov-26-release-notes}
### Journeys {#nov-26-journeys}
${table('Journey alerts')}`,
  cja: `# Current Customer Journey Analytics release notes (October 2026)
## New or updated features
| Feature and description |
| --- |
| **Analysis feature**<br/>Explore data. |`,
  campaign: `## September '26 release {#26-9-release}
* **Navigation**: Find a workflow.`,
  brandConcierge: `## October 2026 {#october-2026}
* **Conversation insights**: Inspect a conversation.`,
  brandVisibility: `<html><body><div class="release-notes"><div><div>Date</div><div>2026-12-02</div></div>
<div><div>Features</div><div><ul><li><strong>Prompt limits</strong><ul><li>View capacity.</li></ul></li></ul></div></div></div></body></html>`,
  target: `## [!DNL Target Standard/Premium] 26.12.1 (December 10, 2026)
${table('Upcoming menu')}
## [!DNL Target Standard/Premium] 26.11.1 (November 12, 2026)
${table('Existing menu')}`,
  aem: `The current feature release (2026.11.0) is November 19, 2026.
## Release Overview {#overview}
* **Authoring**: Refine content.`,
  genstudio: `## 2026.10.15 {#latest}
### Conversation editing
Refine an earlier generation.`,
};

function harness(start = '2026-12-04T10:00:00Z') {
  let date = new Date(start);
  let stored;
  const failures = new Set();
  const overrides = {};
  const calls = [];
  const ref = {
    get: async () => ({ exists: Boolean(stored), data: () => structuredClone(stored) }),
    set: async (value) => { stored = structuredClone(value); },
  };
  const service = createService({
    getDb: () => ({ collection: () => ({ doc: () => ref }) }),
    now: () => date,
    fetchImpl: async (url) => {
      const id = Object.keys(SOURCE_URLS).find((key) => SOURCE_URLS[key].raw === url);
      calls.push(id);
      return failures.has(id) ? { ok: false, status: 503 }
        : { ok: true, text: async () => overrides[id] ?? docs[id] };
    },
  });
  return {
    service, calls, failures, overrides, ref,
    advance: (ms) => { date = new Date(date.getTime() + ms); },
  };
}

test('current-month view keeps independent source dates, complete product coverage and upcoming availability', async () => {
  const { service } = harness();
  const data = await service.resolveSummary();
  assert.equal(data.period, 'December 2026');
  assert.equal(data.meta.lastRunStatus, 'success');
  assert.equal(data.products.cdp.releases[0].period, 'October 2026');
  assert.equal(data.products.ajoJ.releases[0].period, 'November 2026');
  assert.equal(data.products.ajo.releases[0].period, 'December 2026');
  assert.ok(data.products.aem.releases[0].sections.length);
  assert.ok(data.products.genstudio.releases[0].sections.length);
  assert.ok(data.products.brandVisibility.releases[0].sections.length);
  assert.equal(data.products.target.releases[0].sections[0].items[0].availability, 'upcoming');
  assert.equal(data.products.target.releases[1].sections[0].items[0].availability, 'published');
});

test('HTTP and parse failures retain last-known-good releases and source-specific success timestamps', async () => {
  const h = harness();
  const first = await h.service.refreshScheduled();
  h.advance(CACHE_TTL_MS);
  h.failures.add('target');
  h.overrides.ajo = 'The source layout changed.';
  const partial = await h.service.resolveSummary({ forceRefresh: true });
  assert.equal(partial.meta.lastRunStatus, 'partial');
  assert.equal(partial.products.target.status, 'stale');
  assert.equal(partial.products.ajoJ.status, 'stale');
  assert.deepEqual(partial.products.target.releases, first.products.target.releases);
  assert.equal(partial.products.target.lastSuccessAt, first.products.target.lastSuccessAt);
  assert.notEqual(partial.products.cdp.lastSuccessAt, first.products.cdp.lastSuccessAt);
  assert.equal(partial.meta.lastSuccessAt, first.meta.lastSuccessAt);
  for (const id of Object.keys(SOURCE_URLS)) h.failures.add(id);
  const failed = await h.service.resolveSummary({ forceRefresh: true });
  assert.equal(failed.meta.lastRunStatus, 'failed');
  assert.equal(failed.source, 'stale');
  assert.deepEqual(failed.products.cdp.releases, first.products.cdp.releases);
});

test('cached snapshots roll the month and year forward without fetching or relabelling old releases', async () => {
  const h = harness('2026-12-31T23:59:00Z');
  await h.service.resolveSummary();
  const count = h.calls.length;
  h.advance(120000);
  const january = await h.service.resolveSummary();
  assert.equal(h.calls.length, count);
  assert.equal(january.period, 'January 2027');
  assert.equal(january.products.ajo.releases[0].period, 'December 2026');
  assert.equal(january.products.target.releases[0].sections[0].items[0].availability, 'published');
});

test('scheduled refresh persists health and fails visibly when sources fail; manual refresh cannot mask overdue background work', async () => {
  const h = harness();
  const first = await h.service.refreshScheduled();
  h.advance(CACHE_TTL_MS * 3);
  const manual = await h.service.resolveSummary({ forceRefresh: true });
  assert.equal(manual.meta.overdue, true);
  assert.equal(manual.meta.lastScheduledAt, first.meta.lastScheduledAt);
  h.failures.add('target');
  await assert.rejects(h.service.refreshScheduled(), /partial: target/);
  const cached = await h.service.resolveSummary();
  assert.equal(cached.meta.lastRunStatus, 'partial');
  assert.equal(cached.meta.overdue, false);
});

test('a first-run source failure is unavailable, not a successful zero count or a bundled snapshot', async () => {
  const h = harness();
  h.failures.add('brandVisibility');
  const result = await h.service.resolveSummary();
  assert.equal(result.products.brandVisibility.status, 'unavailable');
  assert.deepEqual(result.products.brandVisibility.releases, []);
  assert.equal(result.meta.sources.brandVisibility.lastSuccessAt, null);
  assert.equal(result.meta.lastRunStatus, 'partial');
});

test('cache read/write failures return an error rather than claiming refresh success', async () => {
  for (const operation of ['get', 'set']) {
    const h = harness();
    h.ref[operation] = async () => { throw new Error('Storage unavailable'); };
    const response = {
      set() {}, status(code) { this.code = code; return this; },
      json(body) { this.body = body; return this; },
    };
    await h.service.handleSummary({ method: 'GET', query: {} }, response);
    assert.equal(response.code, 502);
    assert.match(response.body.error, /Could not load/);
  }
});

test('overlapping requests share one refresh and newly observed months retain previous snapshots', async () => {
  const h = harness();
  await Promise.all([h.service.resolveSummary(), h.service.resolveSummary()]);
  assert.equal(h.calls.length, Object.keys(SOURCE_URLS).length);
  h.overrides.genstudio = docs.genstudio.replace('2026.10.15', '2026.12.03');
  const next = await h.service.resolveSummary({ forceRefresh: true });
  assert.deepEqual(next.products.genstudio.releases.map((entry) => entry.periodId), ['2026-12', '2026-10']);
});
