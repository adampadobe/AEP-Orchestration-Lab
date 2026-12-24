'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createGmailDestinationPolicy } = require('../gmailDestinationPolicy');
const { createGmailLinkExecutor } = require('../gmailLinkExecutor');

const entry = 'https://campaign.example.test/visit';
const destination = 'https://landing.example.test/welcome';
const manifest = () => ({
  version: 'fixture-v1',
  entrypoints: [entry],
  redirects: [{ from: entry, to: destination }],
});

test('allows only exact entrypoints and explicitly reviewed redirect edges', () => {
  const policy = createGmailDestinationPolicy(manifest());
  assert.equal(policy.version, 'fixture-v1');
  assert.equal(policy.authorize({ url: entry, redirectFrom: null }), true);
  assert.equal(policy.authorize({ url: destination, redirectFrom: entry }), true);
  for (const request of [
    { url: destination, redirectFrom: null },
    { url: `${entry}?id=123`, redirectFrom: null },
    { url: `${entry}/other`, redirectFrom: null },
    { url: destination, redirectFrom: 'https://other.example.test/visit' },
    { url: entry, redirectFrom: destination },
    { url: entry },
    {}, null,
  ]) assert.equal(policy.authorize(request), false);
});

test('rejects malformed, ambiguous, or overly broad policy entries', () => {
  const urls = [
    'http://campaign.example.test/visit', 'https://user@campaign.example.test/visit',
    'https://campaign.example.test/visit?token=private', 'https://campaign.example.test/visit?',
    'https://campaign.example.test/visit#', 'https://campaign.example.test:8443/visit',
    'https://127.0.0.1/visit', 'https://campaign.example.test/a/../visit',
    'https://campaign.example.test/a%2Fb', 'https://campaign.example.test./visit',
    'https://CAMPAIGN.example.test/visit', 'https://campaign.example.test/visit\n',
  ];
  for (const url of urls) {
    assert.throws(() => createGmailDestinationPolicy({ ...manifest(), entrypoints: [url] }),
      { code: 'GMAIL_DESTINATION_POLICY_INVALID' }, url);
  }
  for (const invalid of [
    { ...manifest(), extra: true },
    { ...manifest(), version: '' },
    { ...manifest(), entrypoints: [entry, entry] },
    { ...manifest(), entrypoints: Array(101).fill(entry) },
    { ...manifest(), redirects: [{ from: entry, to: destination, any: true }] },
    { ...manifest(), redirects: [{ from: entry, to: destination }, { from: entry, to: destination }] },
  ]) assert.throws(() => createGmailDestinationPolicy(invalid), { code: 'GMAIL_DESTINATION_POLICY_INVALID' });
});

test('snapshots policy and denies unapproved URLs before any network access', async () => {
  const input = manifest();
  const policy = createGmailDestinationPolicy(input);
  input.entrypoints.push('https://other.example.test/visit');
  input.redirects[0].to = 'https://other.example.test/visit';
  let lookups = 0;
  const execute = createGmailLinkExecutor({
    authorize: policy.authorize,
    lookup: async () => { lookups++; return []; },
  });
  await assert.rejects(execute('https://other.example.test/visit'), { code: 'POLICY_DENIED' });
  await assert.rejects(execute(`${entry}?tracking=1`), { code: 'POLICY_DENIED' });
  assert.equal(lookups, 0);
  assert.equal(policy.authorize({ url: destination, redirectFrom: entry }), true);
});

test('a personalized click-shaped query remains denied before DNS', async () => {
  const policy = createGmailDestinationPolicy({ version: 'fixture', entrypoints: [
    'https://example.test/ee/v1/click',
  ], redirects: [] });
  let lookups = 0;
  const execute = createGmailLinkExecutor({
    authorize: policy.authorize,
    lookup: async () => { lookups++; return []; },
  });
  const synthetic = 'https://example.test/ee/v1/click?params=x&pid=x&tuid=x&configId=x';
  await assert.rejects(execute(synthetic), { code: 'POLICY_DENIED' });
  assert.equal(lookups, 0);
});
