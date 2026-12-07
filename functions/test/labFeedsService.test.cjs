'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createService, parseRss, parseMarkdown, parseCaas, validateClassification, normaliseClassification, DEFAULTS, SOURCES } = require('../labFeedsService');

const fixed = new Date('2026-11-22T10:00:00.000Z');
const rss = `<rss><channel>
  <item><title>Salesforce news</title><link>https://example.com/news</link><pubDate>Sat, 21 Nov 2026 10:00:00 GMT</pubDate><description>New CRM feature.</description></item>
  <item><title>Duplicate</title><link>https://example.com/news</link><pubDate>Sat, 21 Nov 2026 10:00:00 GMT</pubDate></item>
</channel></rss>`;

function fakeDb() {
  const docs = new Map();
  const wrap = (value) => {
    if (value instanceof Date) return { toMillis: () => value.getTime() };
    if (Array.isArray(value)) return value.map(wrap);
    if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, wrap(v)]));
    return value;
  };
  const snap = (path) => ({ exists: docs.has(path), data: () => docs.has(path) ? wrap(docs.get(path)) : undefined });
  const doc = (path) => ({
    path, get: async () => snap(path),
    create: async (value) => { if (docs.has(path)) throw Error('Already exists'); docs.set(path, value); },
    set: async (value) => docs.set(path, value),
    collection: (name) => collection(`${path}/${name}`),
  });
  const collection = (path) => ({
    doc: (id) => doc(`${path}/${id}`),
    orderBy: (field) => ({ limit: (count) => ({ get: async () => ({
      docs: [...docs.keys()].filter((key) => key.startsWith(`${path}/`) && !key.slice(path.length + 1).includes('/'))
        .sort((a, b) => (docs.get(a)[field] < docs.get(b)[field] ? 1 : -1)).slice(0, count)
        .map((key) => ({ id: key.slice(path.length + 1), ...snap(key) })),
    }) }) }),
  });
  return {
    docs, collection,
    getAll: async (...refs) => refs.map((ref) => snap(ref.path)),
    runTransaction: async (fn) => fn({
      get: async (ref) => snap(ref.path),
      create: (ref, value) => { if (docs.has(ref.path)) throw Error('Already exists'); docs.set(ref.path, value); },
      set: (ref, value, options) => docs.set(ref.path, options?.merge ? { ...docs.get(ref.path), ...value } : value),
      update: (ref, value) => { if (!docs.has(ref.path)) throw Error('No document to update'); docs.set(ref.path, { ...docs.get(ref.path), ...value }); },
    }),
  };
}

function response(body = rss) {
  return { ok: true, headers: new Headers(), text: async () => body };
}

function classifier(calls) {
  return async (_system, input, options) => {
    const item = JSON.parse(input).source;
    calls.push({ item, options });
    return JSON.stringify({ relevance: 0.9, category: 'CRM', competitors: ['Salesforce'], products: [],
      headline: item.title, soWhat: 'A new CRM feature.', demoableInLab: false });
  };
}

test('parses RSS and Atom and rejects unsafe or undated links', () => {
  assert.equal(parseRss(rss, 'https://example.com').length, 2);
  const atom = `<feed xmlns="http://www.w3.org/2005/Atom"><entry><title>News</title><link href="/story"/><updated>2026-11-20T00:00:00Z</updated></entry></feed>`;
  assert.equal(parseRss(atom, 'https://example.com/feed')[0].sourceUrl, 'https://example.com/story');
  assert.equal(parseRss('<rss><channel><item><title>x</title><link>javascript:alert(1)</link></item></channel></rss>', 'https://example.com').length, 0);
  assert.equal(parseRss('<rss><channel><item><title>x</title><pubDate>Sat, 21 Nov 2026 10:00:00 GMT</pubDate></item></channel></rss>', 'https://example.com').length, 0);
  assert.throws(() => parseRss('<!DOCTYPE rss><rss/>', 'https://example.com'), /DTD/);
});

test('uses source release date and real anchor without inventing a URL', () => {
  const [item] = parseMarkdown("## November '26 release notes {#nov-26-release-notes}\nFeature", { product: 'AJO', link: 'https://example.com/releases' });
  assert.equal(item.sourceUrl, 'https://example.com/releases#nov-26-release-notes');
  assert.equal(item.publishedAt, '2026-11');
  assert.throws(() => parseMarkdown('No date', { product: 'AJO', link: 'https://example.com' }), /date/);
});

test('parses Adobe CaaS cards in date order and rejects missing or non-Adobe links', () => {
  const card = (url, date) => ({ cardDate: date, contentArea: { title: 'Adobe update', description: 'Details', url } });
  const body = JSON.stringify({ cards: [
    card('https://blog.adobe.com/en/old', '2026-01-01T00:00:00Z'),
    card('https://blog.adobe.com/en/new', '2026-11-01T00:00:00Z'),
    card('https://other.example/unsafe', '2026-11-02T00:00:00Z'),
    card('', '2026-11-03T00:00:00Z'),
  ] });
  const items = parseCaas(body, SOURCES.adobeBlog);
  assert.deepEqual(items.map((item) => item.sourceUrl), ['https://blog.adobe.com/en/new', 'https://blog.adobe.com/en/old']);
  assert.throws(() => parseCaas('{"cards":{}}', SOURCES.adobeBlog), /Invalid/);
  assert.throws(() => parseCaas(JSON.stringify({ cards: Array(5000).fill({}) }), SOURCES.adobeBlog), /truncated/);
});

test('rejects invalid structured results', () => {
  const item = { sourceUrl: 'https://example.com', publishedAt: fixed.toISOString() };
  const value = { relevance: 0.8, category: 'news', competitors: [], products: [], headline: 'x',
    soWhat: 'Relevant update', demoableInLab: false };
  assert.ok(validateClassification(item, value));
  assert.ok(!validateClassification(item, { ...value, soWhat: Array(26).fill('word').join(' ') }));
  assert.ok(!validateClassification(item, { ...value, relevance: 2 }));
});

test('classifies only new URLs, enforces daily cap, and stores run metrics', async () => {
  const db = fakeDb();
  db.docs.set('labFeedConfig/tech-news', { ...DEFAULTS['tech-news'], sources: ['techcrunch'], dailyCap: 1 });
  const calls = [];
  const service = createService({ db, fetchFn: async () => response(), callGemini: classifier(calls), now: () => fixed });
  await service.refresh('tech-news');
  await service.refresh('tech-news');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].options.model, 'gemini-2.5-flash');
  const result = await service.read('tech-news');
  assert.equal(result.items.length, 1);
  assert.equal(result.meta.source, 'live');
  assert.equal(db.docs.get('labFeeds/tech-news').lastRun.fetched, 2);
  assert.equal(db.docs.get('labFeeds/tech-news').budgetUsed, 1);
});

test('daily cap defers remaining new URLs without failing the run', async () => {
  const db = fakeDb();
  db.docs.set('labFeedConfig/tech-news', { ...DEFAULTS['tech-news'], sources: ['techcrunch'], dailyCap: 1 });
  const calls = [];
  const twoItems = rss.replace('https://example.com/news</link><pubDate>Sat, 21 Nov 2026 10:00:00 GMT</pubDate></item>',
    'https://example.com/other</link><pubDate>Sat, 21 Nov 2026 10:00:00 GMT</pubDate></item>');
  const service = createService({ db, fetchFn: async () => response(twoItems), callGemini: classifier(calls), now: () => fixed });
  await service.refresh('tech-news');
  assert.equal(calls.length, 1);
  assert.equal(db.docs.get('labFeeds/tech-news').lastRun.status, 'success');
  assert.equal(db.docs.get('labFeeds/tech-news').lastRun.deferred, 1);
});

test('release documents are classified before newer blog items under the cap', async () => {
  const db = fakeDb();
  db.docs.set('labFeedConfig/adobe-releases', { ...DEFAULTS['adobe-releases'], sources: ['adobeBlog', 'aep'], dailyCap: 1 });
  const calls = [];
  const blog = JSON.stringify({ cards: [{ cardDate: '2026-11-20T00:00:00Z',
    contentArea: { title: 'Recent blog', url: 'https://blog.adobe.com/en/recent' } }] });
  const service = createService({ db, fetchFn: async (url) =>
    response(url === SOURCES.aep.url ? '---\nlast-update: 2026-10-01T00:00:00.000Z\n---\nRelease' : blog),
  callGemini: classifier(calls), now: () => fixed });
  await service.refresh('adobe-releases');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].item.sourceUrl, SOURCES.aep.link);
});

test('invalid model output is not stored and its failure is recorded', async () => {
  const db = fakeDb();
  db.docs.set('labFeedConfig/tech-news', { ...DEFAULTS['tech-news'], sources: ['techcrunch'] });
  const service = createService({ db, fetchFn: async () => response(), callGemini: async () => '{"relevance":2}', now: () => fixed });
  await service.refresh('tech-news');
  const result = await service.read('tech-news');
  assert.equal(result.items.length, 0);
  assert.equal(result.meta.source, 'stale');
  assert.match(db.docs.get('labFeeds/tech-news').lastRun.errors[0], /Invalid classification/);
});

test('failed sources preserve cached items but are marked stale', async () => {
  const db = fakeDb();
  db.docs.set('labFeedConfig/tech-news', { ...DEFAULTS['tech-news'], sources: ['techcrunch'] });
  let fails = false;
  const service = createService({ db, fetchFn: async () => fails ? { ok: false, status: 503 } : response(), callGemini: classifier([]), now: () => fixed });
  assert.equal((await service.read('tech-news')).meta.source, 'fallback');
  await service.refresh('tech-news');
  fails = true;
  await assert.rejects(service.refresh('tech-news'), /refresh failed/);
  const result = await service.read('tech-news');
  assert.equal(result.meta.source, 'stale');
  assert.equal(result.meta.lastRunStatus, 'failed');
  assert.equal(result.items.length, 1);
});

test('HTTP handler supports ETag and rejects unknown feeds', async () => {
  const service = createService({ db: fakeDb(), callGemini: classifier([]), now: () => fixed });
  const res = () => ({ headers: {}, set(k, v) { this.headers[k] = v; return this; },
    status(code) { this.code = code; return this; }, json(value) { this.body = value; return this; },
    send(value) { this.body = value; return this; } });
  const first = res();
  await service.handle({ method: 'GET', path: '/api/lab/feeds/tech-news', headers: {} }, first);
  assert.equal(first.code, 200);
  const cached = res();
  await service.handle({ method: 'GET', path: '/api/lab/feeds/tech-news', headers: { 'if-none-match': first.headers.ETag } }, cached);
  assert.equal(cached.code, 304);
  const missing = res();
  await service.handle({ method: 'GET', path: '/api/lab/feeds/nope', headers: {} }, missing);
  assert.equal(missing.code, 404);
});

test('feedback votes are counted per user, can change, and hide heavily down-voted items', async () => {
  const db = fakeDb();
  db.docs.set('labFeedConfig/tech-news', { ...DEFAULTS['tech-news'], sources: ['techcrunch'] });
  const service = createService({ db, fetchFn: async () => response(), callGemini: classifier([]), now: () => fixed });
  await service.refresh('tech-news');
  const [item] = (await service.read('tech-news')).items;
  assert.match(item.id, /^[0-9a-f]{64}$/);
  assert.deepEqual(item.votes, { up: 0, down: 0 });
  assert.deepEqual((await service.vote('tech-news', 'a', { id: item.id, vote: 'up' })).votes, { up: 1, down: 0 });
  assert.deepEqual((await service.vote('tech-news', 'a', { id: item.id, vote: 'up' })).votes, { up: 1, down: 0 });
  assert.deepEqual((await service.vote('tech-news', 'a', { id: item.id, vote: 'down' })).votes, { up: 0, down: 1 });
  assert.equal((await service.read('tech-news')).items.length, 1);
  await service.vote('tech-news', 'b', { id: item.id, vote: 'down' });
  assert.equal((await service.read('tech-news')).items.length, 0);
  await service.vote('tech-news', 'b', { id: item.id, vote: 'none' });
  assert.deepEqual((await service.read('tech-news')).items[0].votes, { up: 0, down: 1 });
  await assert.rejects(service.vote('tech-news', 'a', { id: 'x', vote: 'up' }), (e) => e.status === 400);
  await assert.rejects(service.vote('tech-news', 'a', { id: 'f'.repeat(64), vote: 'up' }), (e) => e.status === 404);
});

test('refresh passes recent liked and disliked headlines to Gemini', async () => {
  const db = fakeDb();
  db.docs.set('labFeedConfig/tech-news', { ...DEFAULTS['tech-news'], sources: ['techcrunch'] });
  db.docs.set('labFeeds/tech-news/feedback/1', { vote: 'up', headline: 'Liked', category: 'CRM', updatedAt: fixed });
  db.docs.set('labFeeds/tech-news/feedback/2', { vote: 'down', headline: 'Disliked', category: 'AI', updatedAt: fixed });
  db.docs.set('labFeeds/tech-news/feedback/3', { vote: 'up', headline: 'Old', category: 'AI', updatedAt: new Date('2026-01-01T00:00:00Z') });
  const inputs = [];
  const base = classifier([]);
  const service = createService({ db, fetchFn: async () => response(), now: () => fixed,
    callGemini: async (system, input, options) => { inputs.push({ system, input: JSON.parse(input) }); return base(system, input, options); } });
  await service.refresh('tech-news');
  assert.deepEqual(inputs[0].input.labFeedback, { liked: [{ headline: 'Liked', category: 'CRM' }], disliked: [{ headline: 'Disliked', category: 'AI' }] });
  assert.match(inputs[0].system, /labFeedback/);
});

test('feedback endpoint requires POST and an authorized user', async () => {
  const unauthorized = Object.assign(new Error('Sign in'), { status: 401 });
  const service = createService({ db: fakeDb(), callGemini: classifier([]), now: () => fixed, authorize: async () => { throw unauthorized; } });
  const res = () => ({ headers: {}, set(k, v) { this.headers[k] = v; return this; },
    status(code) { this.code = code; return this; }, json(value) { this.body = value; return this; } });
  const denied = res();
  await service.handle({ method: 'POST', path: '/api/lab/feeds/tech-news/feedback', headers: {}, body: {} }, denied);
  assert.equal(denied.code, 401);
  assert.equal(denied.headers['Cache-Control'], 'private, no-store');
  const get = res();
  await service.handle({ method: 'GET', path: '/api/lab/feeds/tech-news/feedback', headers: {} }, get);
  assert.equal(get.code, 405);
});

test('failed release-summary sources are explicit and never blend in bundled highlights', async () => {
  const service = require('../releaseNotesSummaryService');
  const originalFetch = global.fetch;
  global.fetch = async (url) => url === service.SOURCE_URLS.aep.raw
    ? { ok: true, text: async () => '---\ntitle: Adobe Experience Platform Release Notes June 2026\n---\n' }
    : { ok: false, status: 503 };
  try {
    const live = await service.fetchLiveSummary();
    assert.equal(live.source, 'stale');
    assert.equal(live.meta.lastRunStatus, 'failed');
    assert.equal(live.products.cdp.status, 'unavailable');
    assert.deepEqual(live.products.cdp.releases, []);
    assert.deepEqual(live.products.target.releases, []);
    assert.equal(service.getFallbackPeriod().source, 'fallback');
  } finally {
    global.fetch = originalFetch;
  }
});

test('ignores retired stored sources, sends JSON Accept to CaaS and trims long summaries', async () => {
  const db = fakeDb();
  db.docs.set('labFeedConfig/adobe-releases', { ...DEFAULTS['adobe-releases'], sources: ['retired', 'adobeBlog'] });
  const accepts = [];
  const blog = JSON.stringify({ cards: [{ cardDate: '2026-11-20T00:00:00Z',
    contentArea: { title: 'Recent blog', url: 'https://blog.adobe.com/en/recent' } }] });
  const service = createService({ db, fetchFn: async (_url, init) => { accepts.push(init.headers.Accept); return response(blog); },
    callGemini: async () => JSON.stringify({ relevance: 0.9, category: 'news', competitors: [], products: [],
      headline: 'Recent blog', soWhat: Array(40).fill('word').join(' '), demoableInLab: false }), now: () => fixed });
  await service.refresh('adobe-releases');
  assert.deepEqual(accepts, ['application/json']);
  assert.equal(db.docs.get('labFeeds/adobe-releases').lastRun.status, 'success');
  const [item] = (await service.read('adobe-releases')).items;
  assert.equal(item.soWhat.split(' ').length, 25);
  assert.equal(item.sourceUrl, 'https://blog.adobe.com/en/recent');
});

test('normalises long model lists and headlines but still rejects wrong types', () => {
  const long = (n) => Array.from({ length: n }, (_, i) => `Product ${i} ${'x'.repeat(i === 0 ? 150 : 0)}`);
  const value = normaliseClassification({ relevance: 0.7, category: 'release', competitors: [], products: [...long(30), 'Product 1 ', ''],
    headline: 'h'.repeat(400), soWhat: 'Useful', demoableInLab: true });
  assert.equal(value.products.length, 20);
  assert.ok(value.products.every((p) => p.length <= 100));
  assert.equal(value.headline.length, 300);
  assert.ok(validateClassification({}, value));
  assert.ok(!validateClassification({}, normaliseClassification({ ...value, products: 'AEP' })));
  assert.ok(!validateClassification({}, normaliseClassification({ ...value, demoableInLab: 'yes' })));
});

function rateLimited() {
  return Object.assign(new Error('Vertex AI Gemini (gemini-2.5-flash) is rate-limited (RESOURCE_EXHAUSTED / 429).'), { code: 'RATE_LIMITED' });
}

const twoItemRss = rss.replace('https://example.com/news</link><pubDate>Sat, 21 Nov 2026 10:00:00 GMT</pubDate></item>',
  'https://example.com/other</link><pubDate>Sat, 21 Nov 2026 10:00:00 GMT</pubDate></item>');

test('backs off and retries an item when Gemini returns 429', async () => {
  const db = fakeDb();
  db.docs.set('labFeedConfig/tech-news', { ...DEFAULTS['tech-news'], sources: ['techcrunch'] });
  const calls = [];
  const base = classifier(calls);
  let failures = 1;
  const sleeps = [];
  const service = createService({ db, fetchFn: async () => response(), now: () => fixed, sleep: async (ms) => sleeps.push(ms),
    callGemini: async (...args) => { if (failures-- > 0) throw rateLimited(); return base(...args); } });
  await service.refresh('tech-news');
  assert.deepEqual(sleeps, [20000]);
  assert.equal(db.docs.get('labFeeds/tech-news').lastRun.status, 'success');
  assert.equal((await service.read('tech-news')).items.length, 1);
});

test('persistent Gemini 429 stops the run and defers the remaining items', async () => {
  const db = fakeDb();
  db.docs.set('labFeedConfig/tech-news', { ...DEFAULTS['tech-news'], sources: ['techcrunch'] });
  let calls = 0;
  const sleeps = [];
  const service = createService({ db, fetchFn: async () => response(twoItemRss), now: () => fixed, sleep: async (ms) => sleeps.push(ms),
    callGemini: async () => { calls++; throw rateLimited(); } });
  await service.refresh('tech-news');
  const run = db.docs.get('labFeeds/tech-news').lastRun;
  assert.equal(calls, 3);
  assert.deepEqual(sleeps, [20000, 40000]);
  assert.equal(run.status, 'partial');
  assert.equal(run.deferred, 2);
  assert.deepEqual(run.errors, ['Classification deferred: Gemini rate-limited; 2 items left for the next run']);
  assert.equal((await service.read('tech-news')).meta.source, 'stale');
});

test('a recent partial run that refreshed items is live until it is overdue', async () => {
  const db = fakeDb();
  db.docs.set('labFeedConfig/tech-news', { ...DEFAULTS['tech-news'], sources: ['techcrunch', 'verge'] });
  let clock = fixed;
  const service = createService({ db, now: () => clock, callGemini: classifier([]),
    fetchFn: async (url) => url === SOURCES.verge.url ? { ok: false, status: 429 } : response() });
  await service.refresh('tech-news');
  const recent = await service.read('tech-news');
  assert.deepEqual(recent.meta, { fetchedAt: fixed.toISOString(), source: 'live', lastRunStatus: 'partial' });
  assert.equal(recent.items.length, 1);
  clock = new Date(fixed.getTime() + 5 * 3600000);
  assert.equal((await service.read('tech-news')).meta.source, 'stale');
});

test('replaces retired martech with SAP and overwrites the previous run metrics', async () => {
  const db = fakeDb();
  db.docs.set('labFeedConfig/tech-news', { ...DEFAULTS['tech-news'], sources: ['martech', 'sap'] });
  db.docs.set('labFeeds/tech-news', { lastRun: { sources: { venturebeat: { status: 'error', error: 'HTTP 429' } } } });
  const urls = [];
  const service = createService({ db, fetchFn: async (url) => { urls.push(url); return response(); }, callGemini: classifier([]), now: () => fixed });
  await service.refresh('tech-news');
  assert.deepEqual(urls, [SOURCES.sap.url]);
  assert.ok(!Object.hasOwn(SOURCES, 'martech'));
  assert.deepEqual(Object.keys(db.docs.get('labFeeds/tech-news').lastRun.sources), ['sap']);
});
