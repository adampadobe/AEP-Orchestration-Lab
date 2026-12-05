'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  extractItems,
  normalizeOfferItem,
  normalizeItemCollection,
  normalizeSelectionStrategy,
  normalizeTag,
  isAllowedPath,
  clampLimit,
  listCatalogEntities,
  resolveEntityIdOrName,
} = require('../decisioningCatalogService');
const { assessCatalogHealth, assessDecisioningCatalog } = require('../decisioningCatalogAssessService');

function response(data, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });
}

function withFetch(impl, fn) {
  const original = globalThis.fetch;
  globalThis.fetch = impl;
  return Promise.resolve(fn()).finally(() => {
    globalThis.fetch = original;
  });
}

const AUTH = { sandbox: 'apalmer', accessToken: 'tok', clientId: 'cid', orgId: 'org@AdobeOrg' };

test('extractItems handles results, _embedded, and arrays', () => {
  assert.equal(extractItems({ results: [{ id: 'a' }] }).length, 1);
  assert.equal(extractItems({ _embedded: { results: [{ id: 'b' }] } }).length, 1);
  assert.equal(extractItems([{ id: 'c' }]).length, 1);
});

test('isAllowedPath rejects arbitrary platform paths', () => {
  assert.equal(isAllowedPath('/data/core/dps/offer-items'), true);
  assert.equal(isAllowedPath('/data/core/dps/offer-items/uuid'), true);
  assert.equal(isAllowedPath('/data/core/dps/tags'), true);
  assert.equal(isAllowedPath('/data/core/ups/segment/definitions/x'), false);
});

test('normalizeTag maps id/name/version — confirmed live shape (no separate raw UUID field)', () => {
  const norm = normalizeTag({ id: 'dps:tag:1ae3b5a203797a2b', name: 'Travel - Mobile App', etag: 1, created: '2025-06-24T19:21:39.534Z' });
  assert.equal(norm.id, 'dps:tag:1ae3b5a203797a2b');
  assert.equal(norm.name, 'Travel - Mobile App');
  assert.equal(norm.version, 1);
});

test('clampLimit defaults to 50 and caps at 50', () => {
  assert.equal(clampLimit(undefined), 50);
  assert.equal(clampLimit(200), 50);
  assert.equal(clampLimit(10), 10);
});

test('listCatalogEntities follows DPS next links through an opaque entity-scoped cursor', async () => {
  const calls = [];
  await withFetch(async (url) => {
    const parsed = new URL(String(url));
    calls.push(parsed);
    if (!parsed.searchParams.has('start')) {
      return response({
        results: [{ id: 'offer-1', name: 'One' }, { id: 'offer-2', name: 'Two' }],
        total: 3,
        _links: { next: { href: '/offer-items?orderby=-modified&limit=2&start=2026-01-02T03%3A04%3A05.000Z' } },
      });
    }
    return response({ results: [{ id: 'offer-3', name: 'Three' }], total: 3 });
  }, async () => {
    const first = await listCatalogEntities({ ...AUTH, entityType: 'offer-items', schemaId: 'schema-1', limit: 2 });
    assert.equal(first.ok, true);
    assert.equal(first.count, 2);
    assert.equal(first.total, 3);
    assert.equal(first.hasMore, true);
    assert.equal(typeof first.nextCursor, 'string');

    const second = await listCatalogEntities({
      ...AUTH,
      entityType: 'offer-items',
      schemaId: 'schema-1',
      limit: 2,
      cursor: first.nextCursor,
    });
    assert.equal(second.ok, true);
    assert.equal(second.count, 1);
    assert.equal(second.hasMore, false);
    assert.equal(second.nextCursor, null);
    assert.deepEqual(calls.map((url) => url.pathname), [
      '/data/core/dps/offer-items',
      '/data/core/dps/offer-items',
    ]);
    assert.equal(calls[1].searchParams.get('start'), '2026-01-02T03:04:05.000Z');
    assert.equal(calls[1].searchParams.get('limit'), '2');

    const wrongEntity = await listCatalogEntities({
      ...AUTH,
      entityType: 'item-collections',
      cursor: first.nextCursor,
    });
    assert.equal(wrongEntity.ok, false);
    assert.equal(wrongEntity.status, 400);
    assert.equal(calls.length, 2);
  });
});

test('offer continuation pins its resolved schema and rejects conflicting or unsafe cursors', async () => {
  let configReads = 0;
  const headers = [];
  await withFetch(async (url, opts) => {
    headers.push(opts.headers['x-schema-id']);
    return response(new URL(String(url)).searchParams.has('start')
      ? { results: [{ id: 'later' }] }
      : { results: [{ id: 'first' }], _links: { next: { href: '/offer-items?limit=50&start=next' } } });
  }, async () => {
    const options = {
      ...AUTH, entityType: 'offer-items',
      getCatalogConfig: async () => ({ schemaId: ++configReads === 1 ? 'schema-a' : 'schema-b' }),
    };
    const first = await listCatalogEntities(options);
    const next = await listCatalogEntities({ ...options, cursor: first.nextCursor });
    assert.equal(next.ok, true);
    assert.equal(next.schema.schemaId, 'schema-a');
    assert.deepEqual(headers, ['schema-a', 'schema-a']);
    assert.equal(configReads, 1);
    const mismatch = await listCatalogEntities({ ...options, cursor: first.nextCursor, schemaId: 'schema-b' });
    assert.equal(mismatch.status, 400);
    assert.match(mismatch.error, /does not match/);
    assert.equal(headers.length, 2);

    const legacy = Buffer.from(JSON.stringify({
      entityType: 'offer-items', params: { limit: ['50'], start: ['next'] },
    })).toString('base64url');
    const unsafe = await listCatalogEntities({ ...options, cursor: legacy });
    assert.equal(unsafe.status, 400);
    assert.match(unsafe.error, /requires an explicit schemaId/);
    const safe = await listCatalogEntities({ ...options, cursor: legacy, schemaId: 'schema-a' });
    assert.equal(safe.ok, true);
    assert.equal(headers.at(-1), 'schema-a');

    const malformed = Buffer.from(JSON.stringify({
      entityType: 'offer-items', params: { limit: ['50'], start: ['next'] }, schemaId: 'schema\nbad',
    })).toString('base64url');
    const invalid = await listCatalogEntities({ ...options, cursor: malformed });
    assert.equal(invalid.status, 400);
    assert.match(invalid.error, /invalid catalog schema/);
    assert.equal(headers.length, 3);
  });
});

test('raw list rows are opt-in and retain collection rules', async () => {
  const raw = { id: 'c1', name: 'Collection', constraints: [{ uiModel: '{"operator":"in"}' }] };
  await withFetch(async () => response({ results: [raw] }), async () => {
    const standard = await listCatalogEntities({ ...AUTH, entityType: 'item-collections' });
    const viewer = await listCatalogEntities({ ...AUTH, entityType: 'item-collections', includeRaw: true });
    assert.equal(standard.rawItems, undefined);
    assert.deepEqual(viewer.rawItems, [raw]);
  });
});

test('assessment includes later pages and refuses incomplete scans', async () => {
  let failSecondPage = false;
  await withFetch(async (url) => {
    const parsed = new URL(String(url));
    const type = parsed.pathname.split('/').pop();
    if (type === 'offer-items' && parsed.searchParams.has('start')) {
      if (failSecondPage) return response({ message: 'page unavailable' }, 503);
      return response({ results: [{ id: 'late', _experience: { decisioning: { decisionitem: {
        itemName: 'Expired', itemCalendarConstraints: { endDate: '2020-01-01T00:00:00Z' },
      } } } }] });
    }
    if (type === 'offer-items') return response({
      results: [{ id: 'active' }],
      _links: { next: { href: '/offer-items?limit=50&start=next' } },
    });
    if (type === 'selection-strategies') return response({ results: [{ id: 's1', rank: { order: { orderEvaluationType: 'static' } } }] });
    return response({ results: [] });
  }, async () => {
    const report = await assessDecisioningCatalog({ ...AUTH, schemaId: 'schema-1' });
    assert.equal(report.ok, true);
    assert.equal(report.counts.offers, 2);
    assert.equal(report.findings.expiredOffers[0].id, 'late');
    failSecondPage = true;
    const incomplete = await assessDecisioningCatalog({ ...AUTH, schemaId: 'schema-1' });
    assert.equal(incomplete.ok, false);
    assert.equal(incomplete.summary, undefined);
    assert.equal(incomplete.fetchErrors[0].entityType, 'offer-items');
  });
});

test('assessment pins the first resolved offer schema across pages when config changes', async () => {
  const headers = [];
  let configReads = 0;
  await withFetch(async (url, opts) => {
    const parsed = new URL(String(url));
    if (parsed.pathname.endsWith('/offer-items')) {
      headers.push(opts.headers['x-schema-id']);
      return response(parsed.searchParams.has('start')
        ? { results: [{ id: 'later' }] }
        : { results: [{ id: 'first' }], _links: { next: { href: '/offer-items?limit=50&start=next' } } });
    }
    return response({ results: [] });
  }, async () => {
    const report = await assessDecisioningCatalog({
      ...AUTH,
      getCatalogConfig: async () => ({ schemaId: ++configReads === 1 ? 'schema-a' : 'schema-b' }),
    });
    assert.equal(report.ok, true);
    assert.equal(report.counts.offers, 2);
    assert.equal(report.schema.schemaId, 'schema-a');
    assert.equal(report.schema.source, 'firestore');
    assert.deepEqual(headers, ['schema-a', 'schema-a']);
    assert.equal(configReads, 1);
  });
});

test('listCatalogEntities rejects unsafe or malformed DPS pagination links', async () => {
  await withFetch(async () => response({
    results: [],
    _links: { next: { href: 'https://attacker.example/offer-items?limit=50&start=x' } },
  }), async () => {
    const result = await listCatalogEntities({ ...AUTH, entityType: 'item-collections' });
    assert.equal(result.ok, false);
    assert.equal(result.status, 502);
    assert.match(result.error, /unsupported next-page link/);
  });
});

test('listCatalogEntities rejects malformed pages and next links', async () => {
  for (const data of [{}, { results: [], _links: { next: {} } }]) {
    await withFetch(async () => response(data), async () => {
      const result = await listCatalogEntities({ ...AUTH, entityType: 'tags' });
      assert.equal(result.ok, false);
      assert.equal(result.status, 502);
      assert.match(result.error, /invalid catalog/);
    });
  }
});

test('listCatalogEntities rejects forged cursors outside the bounded paging contract', async () => {
  let calls = 0;
  const cursor = Buffer.from(JSON.stringify({
    entityType: 'item-collections',
    params: { limit: ['500'], start: ['next'] },
  })).toString('base64url');
  await withFetch(async () => {
    calls += 1;
    return response({ results: [] });
  }, async () => {
    const result = await listCatalogEntities({ ...AUTH, entityType: 'item-collections', cursor });
    assert.equal(result.ok, false);
    assert.equal(result.status, 400);
    assert.equal(calls, 0);
  });
});

test('normalizeOfferItem maps decision item calendar and tags', () => {
  const item = {
    id: 'offer-1',
    _experience: {
      decisioning: {
        decisionitem: {
          itemName: 'Summer promo',
          itemPriority: 3,
          itemCalendarConstraints: { startDate: '2026-01-01T00:00:00Z', endDate: '2027-01-01T00:00:00Z' },
          itemTagDetails: [{ name: 'seasonal' }],
        },
      },
    },
  };
  const norm = normalizeOfferItem(item);
  assert.equal(norm.name, 'Summer promo');
  assert.equal(norm.priority, 3);
  assert.equal(norm.lifecycleStatus, 'Active');
  assert.deepEqual(norm.tags, ['seasonal']);
});

test('normalizeItemCollection counts constraints', () => {
  const norm = normalizeItemCollection({
    id: 'c1',
    name: 'Tagged offers',
    constraints: [{ uiModel: '{}' }],
    etag: 2,
  });
  assert.equal(norm.constraintCount, 1);
  assert.equal(norm.hasRules, true);
});

test('normalizeSelectionStrategy extracts rank and collection', () => {
  const norm = normalizeSelectionStrategy({
    id: 's1',
    name: 'Hero strategy',
    rank: { priority: 1, order: { orderEvaluationType: 'static' } },
    optionSelection: { filterName: 'Hero collection' },
    profileConstraint: { profileConstraintType: 'none' },
  });
  assert.equal(norm.rankingType, 'static');
  assert.equal(norm.collectionName, 'Hero collection');
});

test('assessCatalogHealth flags expired offers and duplicate priorities', () => {
  const report = assessCatalogHealth({
    offers: [
      {
        id: 'o1',
        name: 'Old',
        endDate: '2020-01-01T00:00:00Z',
        lifecycleStatus: 'Expired',
        tags: [],
      },
      {
        id: 'o2',
        name: 'Future',
        startDate: '2099-01-01T00:00:00Z',
        lifecycleStatus: 'Scheduled',
        tags: ['a'],
      },
    ],
    collections: [{ id: 'c1', name: 'Empty', hasRules: false, constraintCount: 0 }],
    strategies: [
      { id: 's1', name: 'A', priority: 1, rankingType: null },
      { id: 's2', name: 'B', priority: 1, rankingType: 'static' },
    ],
  });

  assert.equal(report.findings.expiredOffers.length, 1);
  assert.equal(report.findings.scheduledOffers.length, 1);
  assert.equal(report.findings.emptyCollections.length, 1);
  assert.equal(report.findings.strategiesWithoutRanking.length, 1);
  assert.equal(report.findings.duplicateStrategyPriorities.length, 1);
  assert.ok(report.suggestions.length >= 4);
  assert.equal(report.summary.healthy, false);
});

test('assessCatalogHealth healthy when active offers and ranked strategies', () => {
  const report = assessCatalogHealth({
    offers: [{ id: 'o1', name: 'Live', lifecycleStatus: 'Active', tags: ['demo'] }],
    collections: [{ id: 'c1', name: 'All', hasRules: true, constraintCount: 1 }],
    strategies: [{ id: 's1', name: 'Main', priority: 1, rankingType: 'static' }],
  });
  assert.equal(report.summary.healthy, true);
  assert.equal(report.summary.issueCount, 0);
});

test('resolveEntityIdOrName resolves a literal id with a single lookup, no list call', async () => {
  const calls = [];
  await withFetch(
    async (url) => {
      calls.push(String(url));
      return response({ id: 'dps:ranking-function:rf-1', name: 'Weather boost' });
    },
    async () => {
      const resolved = await resolveEntityIdOrName({ ...AUTH, entityType: 'ranking-formulas', idOrName: 'dps:ranking-function:rf-1' });
      assert.equal(resolved.ok, true);
      assert.equal(resolved.resolvedFrom, 'id');
      assert.equal(resolved.id, 'dps:ranking-function:rf-1');
      assert.equal(calls.length, 1);
    },
  );
});

test('resolveEntityIdOrName falls back to an exact name match on 404', async () => {
  await withFetch(
    async (url) => {
      const href = String(url);
      if (href.endsWith('/ranking-formulas/Weather%20Boost')) return response({}, 404);
      if (href.includes('/ranking-formulas?')) return response({ results: [{ id: 'dps:ranking-function:rf-1', name: 'Weather Boost' }] });
      return response({ id: 'dps:ranking-function:rf-1', name: 'Weather Boost' });
    },
    async () => {
      const resolved = await resolveEntityIdOrName({ ...AUTH, entityType: 'ranking-formulas', idOrName: 'Weather Boost' });
      assert.equal(resolved.ok, true);
      assert.equal(resolved.resolvedFrom, 'name');
      assert.equal(resolved.id, 'dps:ranking-function:rf-1');
    },
  );
});

test('resolveEntityIdOrName also falls back on 400 — confirmed live that DPS rejects a spaced id-shaped path with 400, not 404', async () => {
  await withFetch(
    async (url) => {
      const href = String(url);
      if (href.endsWith('/offer-rules/High%20Churn%20Risk')) return response({}, 400);
      if (href.includes('/offer-rules?')) return response({ results: [{ id: 'dps:eligibility-rule:hcr-1', name: 'High Churn Risk' }] });
      return response({ id: 'dps:eligibility-rule:hcr-1', name: 'High Churn Risk' });
    },
    async () => {
      const resolved = await resolveEntityIdOrName({ ...AUTH, entityType: 'offer-rules', idOrName: 'High Churn Risk' });
      assert.equal(resolved.ok, true);
      assert.equal(resolved.resolvedFrom, 'name');
      assert.equal(resolved.id, 'dps:eligibility-rule:hcr-1');
    },
  );
});

test('resolveEntityIdOrName reports ambiguous name matches and not-found', async () => {
  await withFetch(
    async (url) => {
      const href = String(url);
      if (href.includes('?')) {
        return response({
          results: [
            { id: 'dps:ranking-function:rf-1', name: 'Weather Boost' },
            { id: 'dps:ranking-function:rf-2', name: 'Weather Boost' },
          ],
        });
      }
      return response({}, 404);
    },
    async () => {
      const ambiguous = await resolveEntityIdOrName({ ...AUTH, entityType: 'ranking-formulas', idOrName: 'Weather Boost' });
      assert.equal(ambiguous.ok, false);
      assert.equal(ambiguous.status, 409);
      assert.equal(ambiguous.matches.length, 2);

      const notFound = await resolveEntityIdOrName({ ...AUTH, entityType: 'ranking-formulas', idOrName: 'Nonexistent' });
      assert.equal(notFound.ok, false);
      assert.equal(notFound.status, 404);
    },
  );
});

test('resolveEntityIdOrName never masks a non-404 error (e.g. 403) as not-found', async () => {
  const calls = [];
  await withFetch(
    async (url) => {
      calls.push(String(url));
      return response({ error: 'forbidden' }, 403);
    },
    async () => {
      const resolved = await resolveEntityIdOrName({ ...AUTH, entityType: 'ranking-formulas', idOrName: 'anything' });
      assert.equal(resolved.ok, false);
      assert.equal(resolved.status, 403);
      assert.equal(calls.length, 1);
    },
  );
});
