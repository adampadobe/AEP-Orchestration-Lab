import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { parseNav, flattenNav, buildCatalogue, isTrackable } from './lab-nav-catalogue.mjs';
import { verifyNavigation } from './verify-lab-navigation.mjs';

const require = createRequire(import.meta.url);
const data = require('../web/profile-viewer/aep-lab-nav-data.js');
const root = fileURLToPath(new URL('../', import.meta.url));
const nav = parseNav(readFileSync(new URL('../web/profile-viewer/aep-lab-nav.js', import.meta.url), 'utf8'));
const records = data.create(nav, []);
const baseline = JSON.parse(readFileSync(new URL('./fixtures/lab-navigation-baseline.json', import.meta.url), 'utf8'));

test('one traversal retains every legacy URL, nested channel and meaningful variant', () => {
  const flattened = flattenNav(nav);
  assert.deepEqual(flattened.map((page) => page.href), baseline.launchHrefs);
  for (const href of baseline.launchHrefs) {
    assert.ok(records.some((record) => record.href === href), href);
  }
  const arm = data.find(records, 'armcom-demo.html?frame=developer/index.html');
  assert.equal(arm.href, 'armcom-demo.html?frame=developer/index.html');
  assert.notEqual(arm.id, data.find(records, 'armcom-demo.html').id);
  assert.notEqual(data.find(records, 'ferrari-world-abu-dhabi/index.html').id,
    data.find(records, 'wb-world-abu-dhabi/index.html').id);
  assert.equal(data.find(records, '/atlantis').href, '/atlantis');
  assert.equal(data.find(records, '/profile-viewer/aviva-target-demo.html').href, '/profile-viewer/aviva-target-demo.html');
  assert.equal(data.find(records, 'home.html').href, 'home-new.html');
  assert.equal(data.find(records, 'journey-arbitration-v2.html').href, 'journey-arbitration-v3.html');
  assert.equal(data.find(records, 'unrelated/index.html'), null);
});

test('direct items, nested groups and arbitrary channel nesting share traversal', () => {
  const seen = [];
  data.traverse([{ href: 'home.html' }, { items: [{ href: 'one.html' }],
    subgroups: [{ channels: [{ items: [{ href: 'two.html' }] }] }] }],
  (item) => seen.push(item.href));
  assert.deepEqual(seen, ['home.html', 'one.html', 'two.html']);
});

test('generated legacy and recipe entries preserve actual paired output variants', () => {
  const generated = [{
    fileSlug: 'fixture', href: 'fixture-demo.html', label: 'Fixture',
    collection: 'customer-demos', instanceId: 'fixture-1', revision: 2,
    recipeId: 'loyalty.v1', recipeVersion: 1, demoMeta: { owners: ['fixture'] },
    variants: [{ href: 'fixture-demo.html', channel: 'Web' },
      { href: 'fixture-mobile-demo.html', channel: 'Mobile' },
      { href: 'fixture-demo.html?frame=email/index.html', label: 'Email preview', channel: 'Email preview' }],
  }];
  const output = data.create(nav, generated).filter((record) => record.instanceId === 'fixture-1');
  assert.equal(output.length, 3);
  assert.deepEqual(output.map((record) => record.channel), ['Web', 'Mobile', 'Email preview']);
  assert.equal(output[2].href, 'fixture-demo.html?frame=email/index.html');
  assert.equal(output[1].familyId, output[0].familyId);
  assert.equal(output[0].recipeId, 'loyalty.v1');
  assert.equal(data.create(nav, [{ fileSlug: 'old', href: 'old-demo.html', customerName: 'Old generator' }])
    .find((record) => record.href === 'old-demo.html').collection, 'customer-demos');
});

test('invalid/colliding generated records fail visibly instead of truncating inventory', () => {
  for (const entries of [
    [{ href: 'index.html' }],
    [{ href: 'one.html', variants: [{ id: 'same', href: 'two.html' }, { id: 'same', href: 'three.html' }] }],
    [{ href: 'javascript:alert(1)' }],
    [{ href: '//external.test/demo.html' }],
    [{ href: '../outside.html' }],
    [{ href: 'demo.html', collection: 'unknown' }],
    [{ href: 'demo.html', demoMeta: { owners: 'invalid' } }],
    [{}],
  ]) assert.throws(() => data.create(nav, entries));
});

test('access gates cannot be cleared with owner/visibility controls', () => {
  const restricted = records.find((record) => record.href === 'my-data-flows.html');
  assert.equal(data.eligible(restricted, { emails: [], visibility: 'all', experimental: true }), false);
  assert.equal(data.eligible(restricted, { emails: [] }, { ignorePreferences: true }), false);
  assert.equal(data.eligible(restricted, { emails: ['apalmer@adobe.com'] }), true);
  assert.equal(data.eligible(restricted, { emails: ['apalmer@adobe.com'], workspace: true }), true);
  assert.equal(data.eligible(data.find(records, 'index.html'), { workspace: true }), false);
  const sandboxRecord = { onlySandboxContains: ['approved'], allowWorkspace: true };
  assert.equal(data.eligible(sandboxRecord, { sandbox: 'other' }, { ignorePreferences: true }), false);
  assert.equal(data.eligible(sandboxRecord, { sandbox: 'approved-demo' }), true);
});

test('unknown owner is not apalmer and shared reusable experiences do not need an owner match', () => {
  const customer = records.find((record) => record.href === 'vuse-italia-demo.html');
  assert.equal(data.eligible(customer, { visibility: 'mine', owner: '', experimental: true }), false);
  assert.equal(data.eligible(customer, { visibility: 'all', owner: '', experimental: true }), true);
  assert.equal(data.eligible(customer, { visibility: 'mine', owner: 'apalmer', experimental: true }), true);
  for (const href of ['ipad-demo.html', 'call-centre-demo-v1.html', 'social/facebook.html']) {
    const shared = data.find(records, href);
    assert.equal(shared.collection, 'reusable-experiences');
    assert.equal(data.eligible(shared, { visibility: 'mine', owner: 'unknown', experimental: true }), true);
    assert.equal(data.eligible(shared, { visibility: 'all', experimental: false }), !shared.inDevelopment);
  }
  assert.match(data.find(records, 'social/facebook.html').purpose, /not established/);
});

test('experimental, hidden, owner, sandbox and workspace rules remain independent', () => {
  const record = data.find(records, 'tui-decisioning-demo.html');
  assert.equal(data.eligible(record, { visibility: 'mine', owner: 'kirkham', sandbox: 'kirkham', experimental: true }), true);
  assert.equal(data.eligible(record, { visibility: 'mine', owner: 'kirkham', sandbox: 'other', experimental: true }), false);
  assert.equal(data.eligible(record, { visibility: 'mine_sandbox', owner: 'other', sandbox: 'kirkham', experimental: true }), true);
  assert.equal(data.eligible(record, { visibility: 'all', experimental: true, hidden: () => true }), false);
  assert.equal(data.eligible(record, { visibility: 'all', experimental: false }), false);
  assert.equal(data.eligible(record, { workspace: true }, { ignorePreferences: true }), !!record.allowWorkspace);
  assert.equal(data.eligible(data.find(records, 'global-settings.html'), { workspace: true, hidden: () => false }), true);
});

test('catalogue includes channel routes without expanding telemetry authorization', () => {
  const catalogue = buildCatalogue(root);
  const hrefs = new Set(catalogue.pages.flatMap((page) => page.launchHrefs));
  for (const href of baseline.launchHrefs) assert.ok(hrefs.has(href), href);
  assert.deepEqual(catalogue.pages.filter((page) => page.tracked).map((page) => page.route).sort(),
    baseline.telemetryRoutes.slice().sort());
  assert.equal(isTrackable(root, 'social/facebook.html'), false);
  assert.equal(isTrackable(root, 'demo-discovery.html'), false);
  assert.ok(catalogue.pages.find((page) => page.route === '/profile-viewer/armcom-demo.html').launchHrefs.length === 3);
});

test('source coverage ledger classifies all mounts, static exceptions and exclusions', () => {
  const result = verifyNavigation(root);
  assert.deepEqual(result.errors, []);
  assert.equal(result.records.find((host) => host.path === 'call-centre-demo-v1.html').mode, 'contact-centre-offcanvas');
  assert.equal(result.records.find((host) => host.path === 'home-new.html').mode, 'deferred');
  assert.equal(result.records.find((host) => host.path === 'oldmutual-demo.html').mode, 'excluded-customer-site');
});
