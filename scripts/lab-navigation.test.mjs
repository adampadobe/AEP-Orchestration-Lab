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

test('new standalone Lab workflow pages retain the shared accessible page banner', () => {
  const workflowPages = ['demo-discovery.html', 'gmail-tools.html'];
  for (const page of workflowPages) {
    const html = readFileSync(new URL('../web/profile-viewer/' + page, import.meta.url), 'utf8');
    const banners = html.match(/<section\b[^>]*class="[^"]*\bdashboard-hero--page-banner\b[^"]*"[^>]*>[\s\S]*?<\/section>/g) || [];
    assert.equal(banners.length, 1, page);
    const banner = banners[0];
    const headingId = banner.match(/aria-labelledby="([^"]+)"/)?.[1];
    assert.ok(headingId, page + ': named banner');
    assert.ok(banner.includes('id="' + headingId + '" class="dashboard-hero-title"'), page + ': linked title');
    for (const markup of ['<div class="dashboard-hero-inner">', '<header class="dashboard-hero-header">',
      '<p class="dashboard-hero-subtitle">']) assert.ok(banner.includes(markup), page + ': ' + markup);
    assert.match(html, /href="home\.css\?[^"]+"/);
    assert.match(html, /href="aep-theme\.css\?[^"]+"/);
    assert.ok(html.indexOf('home.css?') < html.indexOf('aep-theme.css?'), page + ': shared theme stylesheet order');
  }
  assert.doesNotMatch(readFileSync(new URL('../web/profile-viewer/demo-discovery.css', import.meta.url), 'utf8'),
    /\.dashboard-hero/, 'discovery must not duplicate or override the shared banner styles');
});

test('one traversal retains every legacy URL, nested channel and meaningful variant', () => {
  const flattened = flattenNav(nav);
  assert.deepEqual(flattened.filter((page) => page.href !== 'gmail-tools.html').map((page) => page.href), baseline.launchHrefs);
  assert.equal(flattened.filter((page) => page.href === 'gmail-tools.html').length, 1);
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

test('four collection links embed distinct existing Spectrum 2 artwork with inherited theme color', () => {
  const expected = {
    'customer-demos': 'S2_Icon_Buildings_20_N.svg',
    'reusable-experiences': 'S2_Icon_DeviceMultiscreen_20_N.svg',
    'demo-recipes': 'S2_Icon_Template_20_N.svg',
    'create-demo': 'S2_Icon_ProjectCreate_20_N.svg',
  };
  const shapes = (svg) => (svg.match(/<(?:path|circle)\b[^>]*\/>/g) || [])
    .map((shape) => shape.replace(/\sfill="[^"]*"/g, ''));
  const icons = [];
  for (const [id, file] of Object.entries(expected)) {
    const record = records.find((item) => item.id === id);
    const source = readFileSync(new URL('../web/profile-viewer/vendor/spectrum-workflow-icons/' + file, import.meta.url), 'utf8');
    assert.deepEqual(shapes(record.ico), shapes(source), id + ': exact vendored geometry');
    assert.match(record.ico, /width="16" height="16" viewBox="0 0 20 20" fill="currentColor"/);
    assert.match(record.ico, /aria-hidden="true" focusable="false"/);
    assert.ok(record.ico.includes('data-nav-spectrum-icon="' + file + '"'));
    assert.doesNotMatch(record.ico, /\bdata-spectrum-icon=/, 'inline nav artwork must not claim the shared CSS-mask contract');
    assert.doesNotMatch(record.ico, /<image|<use|#222/);
    icons.push(record.ico);
  }
  assert.equal(new Set(icons).size, 4);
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
    [{ href: 'demo.html', variants: [{ href: 'demo.html', channel: 'Web' }, { href: 'demo.html?v=old', channel: 'Mobile' }] }],
    [{ href: 'vuse-italia-demo.html', customerName: 'Unrelated customer' }],
    [{ href: 'vuse-italia-demo.html', customerName: 'Vuse Italia', demoMeta: { owners: ['another-owner'] } }],
    [{ href: 'vuse-italia-demo.html', customerName: 'Vuse Italia' },
      { href: '/profile-viewer/vuse-italia-demo.html', customerName: 'Vuse Italia' }],
    [{}],
  ]) assert.throws(() => data.create(nav, entries));
});

test('legacy static/generated overlaps reconcile exact destinations and retain both visibility keys', () => {
  const output = data.create(nav, [
    { id: 'demoScrapeVuseItalia', label: 'Vuse Italia', fileSlug: 'vuse-italia',
      href: 'vuse-italia-demo.html', customerName: 'Vuse Italia', inDevelopment: false,
      demoMeta: { owners: ['apalmer'], source: 'brand_scraper', sandboxes: ['apalmer'] } },
    { id: 'demoScrapeSkyNews', label: 'Sky News', fileSlug: 'sky-news',
      href: 'sky-news-demo.html', customerName: 'Sky News', inDevelopment: false,
      demoMeta: { owners: ['kirkham'], source: 'brand_scraper', sandboxes: ['kirkham'] } },
  ]);
  const vuse = data.find(output, 'vuse-italia-demo.html');
  assert.equal(output.filter((record) => record.route === vuse.route).length, 1);
  assert.equal(vuse.id, data.find(records, 'vuse-italia-demo.html').id);
  assert.equal(vuse.familyId, 'demoVuseItalia');
  assert.deepEqual(vuse.demoMeta, { owners: ['apalmer'], source: 'brand_scraper', sandboxes: ['apalmer'] });
  for (const key of ['vuseItaliaWebDemo', 'bsDemo_vuse_italia']) {
    assert.equal(data.eligible(vuse, { experimental: true, hidden: (record) => record.navHideKey === key }), false);
  }
  assert.equal(data.eligible(vuse, { experimental: true,
    hidden: (record) => record.id === 'generated:/profile-viewer/vuse-italia-demo.html' }), false);
  const sky = data.find(output, 'sky-news-demo.html');
  assert.equal(sky.brand, 'Sky');
  assert.equal(sky.inDevelopment, true, 'generated false cannot remove the static opt-in gate');
  assert.equal(data.eligible(sky, { experimental: false }, { ignorePreferences: false }), false);
  assert.deepEqual(sky.demoMeta.owners, ['kirkham']);
});

test('reconciled variants retain restrictions and join their declared static customer family', () => {
  const href = 'vuse-italia-demo.html';
  const localNav = [{ group: 'Demos', id: 'demos', subgroups: [{ id: 'vuse', label: 'Vuse Italia',
    items: [{ href, label: 'Vuse Italia', onlyUserEmails: ['permitted@example.test'],
      onlySandboxContains: ['approved'], demoMeta: { owners: ['apalmer'] } }] }] }];
  const output = data.create(localNav, [{ id: 'generated-vuse', href, customerName: 'Vuse Italia',
    allowWorkspace: true, variants: [{ href: 'vuse-italia-mobile-demo.html', channel: 'Mobile' },
      { href: 'vuse-italia-demo.html?frame=email/index.html', channel: 'Email' }] }]);
  const merged = data.find(output, href);
  assert.equal(data.eligible(merged, { emails: [], sandbox: 'approved' }, { ignorePreferences: true }), false);
  assert.equal(data.eligible(merged, { emails: ['permitted@example.test'], sandbox: 'other' }, { ignorePreferences: true }), false);
  assert.equal(data.eligible(merged, { emails: ['permitted@example.test'], sandbox: 'approved', workspace: true }), false);
  const mobile = data.find(output, 'vuse-italia-mobile-demo.html');
  assert.equal(data.eligible(mobile, { emails: [], sandbox: 'approved' }, { ignorePreferences: true }), false);
  assert.equal(data.eligible(mobile, { emails: ['permitted@example.test'], sandbox: 'approved' }), true);
  assert.equal(data.customerGroups(output.filter((record) => record.collection === 'customer-demos')).length, 1);
  assert.ok(data.find(output, 'vuse-italia-demo.html?frame=email/index.html'));
  assert.throws(() => data.create(localNav, [{ href, customerName: 'Vuse Italia', onlyUserEmails: ['other@example.test'] }]),
    /Conflicting navigation onlyUserEmails/);
});

test('customer grouping uses declared brand, preserves query variants, and accepts only prefiltered results', () => {
  const customerRecords = records.filter((record) => record.collection === 'customer-demos');
  const groups = data.customerGroups(customerRecords);
  const arm = groups.find((group) => group.label === 'Arm');
  const qatar = groups.find((group) => group.label === 'Qatar Airways');
  assert.equal(qatar.records.length, 3);
  assert.ok(arm.records.some((record) => record.href === 'armcom-demo.html'));
  assert.ok(arm.records.some((record) => record.href === 'armcom-demo.html?frame=developer/index.html'));
  assert.ok(arm.records.some((record) => record.href === 'armcom-demo.html?frame=resources/email-nurture.html'));
  assert.equal(groups.flatMap((group) => group.records).length, customerRecords.length);
  const permitted = customerRecords.filter((record) => data.eligible(record, {
    visibility: 'mine', owner: 'apalmer', sandbox: 'apalmer', experimental: false,
  }));
  const filtered = data.customerGroups(permitted.filter((record) => record.channel === 'Mobile'));
  assert.deepEqual(filtered.flatMap((group) => group.records), permitted.filter((record) => record.channel === 'Mobile'));
  assert.ok(groups.every((group) => group.records.every((record) => record.collection === 'customer-demos')));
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

test('demo inbox is a Settings capability, absent from discovery, with independent gates and diagnostics', () => {
  const inbox = data.find(records, 'gmail-engagement.html');
  const diagnostics = data.find(records, 'gmail-diagnostics.html');
  assert.equal(inbox.id, 'nav:/profile-viewer/gmail-engagement.html');
  assert.equal(inbox.href, 'gmail-engagement.html');
  assert.equal(inbox.label, 'Demo inbox engagement');
  assert.equal(inbox.groupId, 'settings');
  assert.equal(inbox.group, 'Settings & connections');
  assert.equal(inbox.hubHref, 'gmail-tools.html');
  assert.equal(diagnostics.hubHref, 'gmail-tools.html');
  assert.equal(inbox.collection, '');
  assert.equal(inbox.brand, '');
  assert.equal(inbox.channel, 'Email');
  assert.equal(inbox.subtype, 'capability');
  assert.equal(data.eligible(inbox, { visibility: 'mine', owner: 'unknown', experimental: true }), true);
  assert.equal(records.filter((record) => record.route === inbox.route).length, 1);
  assert.ok(!records.filter((record) => data.collections.includes(record.collection))
    .some((record) => record.route === inbox.route), 'not in any Discovery collection');
  assert.match(inbox.purpose, /Gmail/);
  assert.doesNotMatch(inbox.purpose, /RTDB/);
  assert.ok(inbox.aliases.includes('Gmail engagement'));
  for (const [record, key] of [[inbox, 'gmailEngagement'], [diagnostics, 'gmailDiagnostics']]) {
    assert.equal(record.navHideKey, key);
    assert.equal(record.inDevelopment, true);
    assert.equal(data.eligible(record, { experimental: false }), false);
    assert.equal(data.eligible(record, { experimental: true }), true);
    assert.equal(data.eligible(record, { workspace: true, experimental: true }), false);
    assert.equal(data.eligible(record, { experimental: true, hidden: (item) => item.navHideKey === key }), false);
    assert.equal(data.eligible(record, { experimental: true, hidden: (item) => item.id === record.id }), false);
  }
  assert.equal(data.eligible(inbox, { experimental: true, hidden: (item) => item.navHideKey === 'demos' }), true);
  assert.equal(data.eligible(inbox, { experimental: true, hidden: (item) => item.navHideKey === 'gmailDiagnostics' }), true);
  assert.equal(data.eligible(diagnostics, { experimental: true, hidden: (item) => item.navHideKey === 'gmailEngagement' }), true);
  assert.equal(diagnostics.groupId, 'settings');
  assert.equal(diagnostics.collection, '');
  assert.equal(diagnostics.id, 'nav:/profile-viewer/gmail-diagnostics.html');
  const catalogue = buildCatalogue(root).pages;
  assert.equal(catalogue.find((page) => page.route === inbox.route).navGroupId, 'settings');
  assert.equal(catalogue.find((page) => page.route === diagnostics.route).navGroupId, 'settings');
});

test('Gmail hub eligibility is the union of its independently gated tools, not a bypass', () => {
  const hub = data.find(records, 'gmail-tools.html');
  assert.equal(hub.label, 'Gmail');
  assert.equal(hub.groupId, 'settings');
  assert.equal(hub.collection, '');
  assert.equal(hub.skipNavVisibilityOption, true);
  assert.deepEqual(hub.members.map((record) => record.href), ['gmail-engagement.html', 'gmail-diagnostics.html']);
  assert.equal(data.eligible(hub, { experimental: true }), true);
  assert.equal(data.eligible(hub, { experimental: false }), false);
  assert.equal(data.eligible(hub, { experimental: true, workspace: true }, { ignorePreferences: true }), false);
  for (const hiddenKeys of [
    ['gmailEngagement'], ['gmailDiagnostics'], ['gmailEngagement', 'gmailDiagnostics'],
  ]) {
    assert.equal(data.eligible(hub, { experimental: true,
      hidden: (record) => hiddenKeys.includes(record.navHideKey) }), hiddenKeys.length < 2);
  }
  const restricted = data.create([{ group: 'Tools', id: 'tools', items: [
    { href: 'gmail-tools.html', hub: true },
    { href: 'gmail-engagement.html', hubHref: 'gmail-tools.html', onlyUserEmails: ['permitted@example.test'] },
    { href: 'gmail-diagnostics.html', hubHref: 'gmail-tools.html', onlySandboxContains: ['approved'] },
  ] }], []);
  const restrictedHub = data.find(restricted, 'gmail-tools.html');
  assert.equal(data.eligible(restrictedHub, { emails: [], sandbox: 'other' }, { ignorePreferences: true }), false);
  assert.equal(data.eligible(restrictedHub, { emails: ['permitted@example.test'], sandbox: 'other' }), true);
  assert.equal(data.eligible(restrictedHub, { emails: [], sandbox: 'approved' }), true);
});

test('Gmail flow shares the complete saved appearance setup and keeps existing tools and visibility controls', () => {
  for (const href of ['gmail-tools.html', 'gmail-engagement.html', 'gmail-diagnostics.html']) {
    const html = readFileSync(new URL('../web/profile-viewer/' + href, import.meta.url), 'utf8');
    assert.match(html, /<script src="aep-head-sync\.js\?[^"]+"><\/script>/);
    assert.ok(html.indexOf('aep-head-sync.js') < html.indexOf('<link rel="stylesheet"'), href + ': paint-time preferences');
    assert.match(html, /aep-theme-palettes\.css\?/);
    assert.match(html, /aep-theme-prefs\.js\?/);
    assert.match([...html.matchAll(/<link rel="stylesheet" href="([^"]+)"/g)].at(-1)[1], /^aep-theme\.css\?/);
    if (href === 'gmail-engagement.html') {
      assert.match(html, /<a href="gmail-tools\.html"[^>]*aria-label="Back to Gmail tools"[^>]*><svg aria-hidden="true"/);
    } else if (href === 'gmail-diagnostics.html') {
      assert.match(html, /href="gmail-tools\.html"[^>]*>Back to Gmail tools/);
    }
  }
  const hub = readFileSync(new URL('../web/profile-viewer/gmail-tools.html', import.meta.url), 'utf8');
  assert.doesNotMatch(hub, /<iframe|src="gmail-(?:engagement|diagnostics)\.js/);
  assert.equal(buildCatalogue(root).pages.find((page) => page.route === '/profile-viewer/gmail-tools.html').tracked, false);
});

test('RTDB and webhook placement preserves direct destinations, preferences and independent gates', () => {
  const catalogue = buildCatalogue(root).pages;
  for (const [href, groupId, group, label] of [
    ['firebase-database.html', 'demos', 'Demos & assets', 'Real-time database'],
    ['webhooks.html', 'settings', 'Settings & connections', 'Webhook inbox'],
  ]) {
    const record = data.find(records, href);
    const id = 'nav:/profile-viewer/' + href;
    assert.equal(record.id, id);
    assert.equal(record.href, href);
    assert.equal(record.route, '/profile-viewer/' + href);
    assert.equal(record.label, label);
    assert.equal(record.groupId, groupId);
    assert.equal(record.group, group);
    assert.equal(record.collection, '');
    assert.equal(record.brand, '');
    assert.equal(records.filter((item) => item.route === record.route).length, 1);
    assert.equal(data.eligible(record, { visibility: 'mine', owner: 'unknown' }), true);
    assert.equal(data.eligible(record, { hidden: (item) => item.id === id }), false);
    assert.equal(data.eligible(record, { hidden: (item) => item.id === id }, { ignorePreferences: true }), true);
    assert.equal(data.eligible(record, { workspace: true }, { ignorePreferences: true }), false);
    const legacy = [];
    data.traverse(nav, (item) => { if (item.href === href) legacy.push(item); });
    for (const field of ['navHideKey', 'inDevelopment', 'allowWorkspace', 'onlyUserEmails', 'onlySandboxContains']) {
      assert.deepEqual(record[field], legacy[0][field], href + ': ' + field);
    }
    const gated = data.find(data.create([{ group: 'Tools', id: 'tools', items: [{
      ...legacy[0], inDevelopment: true, navHideKey: 'fixture-hide', allowWorkspace: true,
      onlyUserEmails: ['permitted@example.test'], onlySandboxContains: ['approved'],
    }] }], []), href);
    const permitted = { emails: ['permitted@example.test'], sandbox: 'approved', experimental: true };
    assert.equal(data.eligible(gated, permitted), true);
    assert.equal(data.eligible(gated, { ...permitted, emails: [] }, { ignorePreferences: true }), false);
    assert.equal(data.eligible(gated, { ...permitted, sandbox: 'other' }, { ignorePreferences: true }), false);
    assert.equal(data.eligible(gated, { ...permitted, experimental: false }), false);
    assert.equal(data.eligible(gated, { ...permitted, hidden: (item) => item.navHideKey === 'fixture-hide' }), false);
    assert.equal(data.eligible(gated, { ...permitted, workspace: true }), true);
    const page = catalogue.find((item) => item.route === record.route);
    assert.equal(page.navGroupId, groupId);
    assert.equal(page.label, label);
    assert.equal(page.subgroup, null);
    assert.deepEqual(page.destinationIds, [id]);
  }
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
