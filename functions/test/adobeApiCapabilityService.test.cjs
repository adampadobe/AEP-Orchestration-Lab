'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  ADOBE_API_CAPABILITIES,
  BASE_IMS_SCOPES,
  TOKEN_PROFILES,
  capabilityCatalog,
} = require('../adobeApiCapabilityRegistry');
const {
  AJO_SUPPRESSION_URL,
  GENSTUDIO_EXPERIENCES_URL,
  createAdobeApiCapabilityService,
  normalizeExperience,
  redactAddresses,
} = require('../adobeApiCapabilityService');

test('capability catalog keeps 35 unique services and action-specific token profiles', () => {
  assert.equal(ADOBE_API_CAPABILITIES.length, 35);
  assert.equal(new Set(ADOBE_API_CAPABILITIES.map((item) => item.id)).size, 35);
  assert.equal(capabilityCatalog().totals.services, 35);
  assert.ok(ADOBE_API_CAPABILITIES.find((item) => item.id === 'journey-optimizer').scopes.includes('cjm.suppression_service.client.all'));
  assert.ok(ADOBE_API_CAPABILITIES.find((item) => item.id === 'genstudio').scopes.includes('aem.experimental'));
  assert.ok(TOKEN_PROFILES.ajoSuppressionRead.includes('cjm.suppression_service.client.all'));
  assert.equal(TOKEN_PROFILES.ajoSuppressionRead.includes('cjm.suppression_service.client.delete'), false);
  assert.ok(BASE_IMS_SCOPES.every((scope) => TOKEN_PROFILES.genstudioRead.includes(scope)));
  assert.ok(TOKEN_PROFILES.genstudioRead.length < 10, 'token profile should stay narrow');
});

test('address redaction masks nested email and domain fields', () => {
  assert.deepEqual(redactAddresses({ items: [{
    address: 'person@example.com',
    domain: 'example.com',
    entity: { type: 'email', entityValue: 'person@example.com' },
    reason: 'manual',
  }] }), {
    items: [{
      address: 'p***@***.com',
      domain: '***.com',
      entity: { type: 'email', entityValue: 'p***@***.com' },
      reason: 'manual',
    }],
  });
});

test('normalizes additive GenStudio summaries without exposing arbitrary asset fields', () => {
  assert.deepEqual(normalizeExperience({
    experienceId: 'exp-1', title: 'Approved card', channel: 'email', languages: ['en_US'],
    brands: [{ name: 'Example' }], campaigns: [{ name: 'Launch' }], assets: [{ secret: true }],
  }), {
    id: 'exp-1', title: 'Approved card', channel: 'email', languages: ['en_US'], brands: ['Example'],
    campaigns: ['Launch'], createdAt: null, modifiedAt: null, selfLink: '',
  });
});

test('read-only probes use fixed hosts, bounded results, narrow scopes, and sandbox headers', async () => {
  const previousFetch = global.fetch;
  const calls = [];
  const scopes = [];
  global.fetch = async (url, init) => {
    calls.push({ url: String(url), init });
    if (String(url).startsWith(AJO_SUPPRESSION_URL)) {
      return new Response(JSON.stringify({ items: [{
        entity: { type: 'email', entityValue: 'person@example.com' }, reason: 'manual',
      }] }), { status: 200 });
    }
    return new Response(JSON.stringify({
      items: [{ experienceId: 'exp-1', title: 'Approved', channel: 'email' }],
      cursor: 'next-page',
    }), { status: 200 });
  };
  const service = createAdobeApiCapabilityService({
    getAccessToken: async (requestedScopes) => { scopes.push(requestedScopes); return 'token'; },
    getClientId: () => 'client-id',
    getImsOrg: () => 'org-id',
  });
  try {
    const ajo = await service.listAjoAddresses({ sandbox: 'apalmer', type: 'allowed', limit: 999 });
    const genstudio = await service.listGenstudioExperiences({ limit: 999, cursor: 'next', language: 'en-US' });
    assert.equal(ajo.limit, 100);
    assert.equal(ajo.data.items[0].entity.entityValue, 'p***@***.com');
    assert.equal(genstudio.limit, 50);
    assert.equal(genstudio.experiences[0].id, 'exp-1');
    assert.deepEqual(genstudio.page, { cursor: 'next-page' });
    const ajoUrl = new URL(calls[0].url);
    assert.equal(ajoUrl.origin + ajoUrl.pathname, AJO_SUPPRESSION_URL);
    assert.equal(ajoUrl.searchParams.get('orderby'), '-creationdate');
    assert.equal(ajoUrl.searchParams.get('limit'), '100');
    assert.equal(calls[0].init.headers['x-sandbox-name'], 'apalmer');
    assert.equal(calls[0].init.redirect, 'manual');
    const genstudioUrl = new URL(calls[1].url);
    assert.equal(genstudioUrl.origin + genstudioUrl.pathname, GENSTUDIO_EXPERIENCES_URL);
    assert.equal(genstudioUrl.searchParams.get('languages'), 'en-US');
    assert.equal(genstudioUrl.searchParams.has('language'), false);
    assert.equal(genstudioUrl.searchParams.get('cursor'), 'next');
    assert.equal(calls[1].init.headers['x-sandbox-name'], undefined);
    assert.equal(calls[1].init.headers['x-ims-org-id'], 'org-id');
    assert.equal(calls[1].init.headers['x-adobe-accept-experimental'], '1');
    assert.equal(calls[1].init.headers['Authorization'], 'Bearer token');
    assert.equal(calls[1].init.headers['x-api-key'], 'client-id');
    assert.equal(calls[1].init.redirect, 'manual');
    assert.ok(scopes[0].includes('cjm.suppression_service.client.all'));
    assert.equal(scopes[0].includes('cjm.suppression_service.client.delete'), false);
    assert.ok(scopes[1].includes('aem.experimental'));
  } finally {
    global.fetch = previousFetch;
  }
});

test('malformed successful upstream responses fail instead of appearing empty', async (t) => {
  const service = createAdobeApiCapabilityService({
    getAccessToken: async () => 'token',
    getClientId: () => 'client-id',
    getImsOrg: () => 'org-id',
  });
  t.mock.method(global, 'fetch', async () => new Response('not json', { status: 200 }));
  await assert.rejects(() => service.listAjoAddresses({ sandbox: 'apalmer' }), {
    status: 502, message: 'AJO suppression API returned invalid JSON.',
  });
  t.mock.method(global, 'fetch', async () => Response.json({ unexpected: true }));
  await assert.rejects(() => service.listGenstudioExperiences(), {
    status: 502, message: 'GenStudio Experience API returned an invalid list.',
  });
});

test('AJO probe rejects unknown list types before authentication', async () => {
  const service = createAdobeApiCapabilityService({
    getAccessToken: async () => { throw new Error('should not authenticate'); },
    getClientId: () => 'client-id',
    getImsOrg: () => 'org-id',
  });
  await assert.rejects(() => service.listAjoAddresses({ sandbox: 'apalmer', type: 'global' }), /client or allowed/);
});
