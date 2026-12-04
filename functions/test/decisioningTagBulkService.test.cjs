'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { resolveOfferSelector } = require('../decisioningTagBulkService');

const AUTH = {
  sandbox: 'apalmer',
  accessToken: 'tok',
  clientId: 'cid',
  orgId: 'org@AdobeOrg',
  schemaId: 'https://ns.adobe.com/demoemea/schemas/test',
};
const ITEM_CATALOG_ID = 'xcore:decision-catalog:test';

const names = [
  'FSI Demo | Signature – Concierge & Lounge',
  'FSI Demo | Platinum – 0% First-Year Fee',
  'FSI Demo | Gold – 5% Cashback',
  'FSI Demo | Classic – No Annual Fee',
  'FSI Demo | Personal Loan – Rate from 4.5%',
  'FSI Demo | Savings Boost',
];

function offer(id, name) {
  return {
    id,
    _experience: { decisioning: { decisionitem: { itemCatalogID: ITEM_CATALOG_ID, itemName: name } } },
  };
}

function collection(overrides = {}) {
  const uiModel = {
    operator: 'in',
    value: {
      left: '_experience.decisioning.decisionitem.itemName',
      right: names,
    },
  };
  return {
    id: 'dps:item-collection:test',
    name: 'FSI Demo | Card & Banking Offers',
    constraints: [{
      itemCatalogId: ITEM_CATALOG_ID,
      constraint: `SELECT * FROM offer_items WHERE (_experience.decisioning.decisionitem.itemName IN (${names.map((name) => `'${name.replaceAll("'", "''")}'`).join(',')}) )`,
      uiModel: JSON.stringify(uiModel),
      ...overrides,
    }],
  };
}

function response(data, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });
}

async function withFetch(impl, fn) {
  const original = globalThis.fetch;
  globalThis.fetch = impl;
  try {
    return await fn();
  } finally {
    globalThis.fetch = original;
  }
}

test('resolves a single itemName IN collection predicate to exact offer IDs', async () => {
  await withFetch(async (url) => {
    const href = String(url);
    if (href.includes('/offer-items?')) {
      return response({ results: names.map((name, index) => offer(`offer-${index + 1}`, name)) });
    }
    if (href.endsWith('/item-collections/dps%3Aitem-collection%3Atest')) {
      return response(collection());
    }
    return response({}, 404);
  }, async () => {
    const result = await resolveOfferSelector(AUTH, { collection: 'dps:item-collection:test' });
    assert.equal(result.ok, true);
    assert.deepEqual(result.offers, names.map((name, index) => ({ id: `offer-${index + 1}`, name })));
  });
});

test('fails closed when the collection predicate contains additional conditions', async () => {
  const invalid = collection();
  invalid.constraints[0].constraint += ' OR _experience.decisioning.decisionitem.itemPriority > 0';
  await withFetch(async (url) => {
    const href = String(url);
    if (href.includes('/offer-items?')) {
      return response({ results: names.map((name, index) => offer(`offer-${index + 1}`, name)) });
    }
    if (href.endsWith('/item-collections/dps%3Aitem-collection%3Atest')) return response(invalid);
    return response({}, 404);
  }, async () => {
    const result = await resolveOfferSelector(AUTH, { collection: 'dps:item-collection:test' });
    assert.equal(result.ok, false);
    assert.equal(result.status, 501);
    assert.match(result.error, /does not match its supported uiModel predicate/);
  });
});

test('fails closed when a predicate name is missing from the first catalog page', async () => {
  await withFetch(async (url) => {
    const href = String(url);
    if (href.includes('/offer-items?')) {
      return response({ results: names.slice(0, -1).map((name, index) => offer(`offer-${index + 1}`, name)) });
    }
    if (href.endsWith('/item-collections/dps%3Aitem-collection%3Atest')) return response(collection());
    return response({}, 404);
  }, async () => {
    const result = await resolveOfferSelector(AUTH, { collection: 'dps:item-collection:test' });
    assert.equal(result.ok, false);
    assert.equal(result.status, 501);
    assert.match(result.error, /not present on the first catalog page/);
  });
});

test('fails closed when predicate names are ambiguous in the catalog', async () => {
  await withFetch(async (url) => {
    const href = String(url);
    if (href.includes('/offer-items?')) {
      return response({ results: [...names.map((name, index) => offer(`offer-${index + 1}`, name)), offer('duplicate', names[0])] });
    }
    if (href.endsWith('/item-collections/dps%3Aitem-collection%3Atest')) return response(collection());
    return response({}, 404);
  }, async () => {
    const result = await resolveOfferSelector(AUTH, { collection: 'dps:item-collection:test' });
    assert.equal(result.ok, false);
    assert.equal(result.status, 409);
    assert.match(result.error, /ambiguous offer names/);
  });
});

test('does not resolve collection names against a different item catalog', async () => {
  await withFetch(async (url) => {
    const href = String(url);
    if (href.includes('/offer-items?')) {
      return response({ results: names.map((name, index) => {
        const item = offer(`offer-${index + 1}`, name);
        item._experience.decisioning.decisionitem.itemCatalogID = 'xcore:decision-catalog:other';
        return item;
      }) });
    }
    if (href.endsWith('/item-collections/dps%3Aitem-collection%3Atest')) return response(collection());
    return response({}, 404);
  }, async () => {
    const result = await resolveOfferSelector(AUTH, { collection: 'dps:item-collection:test' });
    assert.equal(result.ok, false);
    assert.equal(result.status, 501);
    assert.match(result.error, /not present on the first catalog page/);
  });
});
