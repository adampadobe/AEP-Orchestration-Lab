/**
 * Mock-only navigation host contract tests. Reads every real host mount/body and
 * shared styles, but does not execute customer runtimes or contact Adobe/Firebase.
 */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright';

const ui = new URL('../web/profile-viewer/', import.meta.url);
const ledger = JSON.parse(await readFile(new URL('../docs/lab-navigation-hosts.json', import.meta.url), 'utf8'));
const assets = new Map(await Promise.all(
  ['aep-lab-nav.js', 'aep-lab-nav-data.js', 'aep-theme.js', 'style.css', 'home.css',
    'aep-theme.css', 'recent-access.js', 'demo-discovery.js', 'demo-discovery.css'].map(async (name) => [name, await readFile(new URL(name, ui), 'utf8')]),
));
const browser = await chromium.launch({ headless: true });
try {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  let manifestFails = false;
  const generated = {
    fileSlug: 'navigation-fixture', label: 'Navigation fixture', href: 'fixture-demo.html',
    demoMeta: { owners: ['fixture'] }, variants: [{ href: 'fixture-mobile-demo.html', channel: 'Mobile' }],
  };
  await context.addInitScript(() => {
    localStorage.setItem('aepDemoNavVisibility', 'all');
    localStorage.setItem('aepShowInDevCapabilities___default__', '1');
    const user = { uid: 'nav-fixture', email: 'fixture@example.test', displayName: 'Navigation Fixture',
      isAnonymous: false, getIdToken: async () => 'fixture-only' };
    const auth = { currentUser: user, onAuthStateChanged(callback) { window.fixtureAuthChanged = callback; } };
    window.firebase = { auth: () => auth };
  });
  const errors = [];
  const page = await context.newPage();
  page.on('pageerror', (error) => errors.push(error.message));
  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    const name = url.pathname.split('/').pop();
    if (name === 'brand-scraper-demo-nav.json') {
      return route.fulfill(manifestFails ? { status: 503, body: 'unavailable' } : { json: { entries: [generated] } });
    }
    if (url.pathname === '/api/lab/workspace-profile') {
      return route.fulfill({ json: { profile: { firstName: 'Navigation', lastName: 'Fixture' } } });
    }
    if (assets.has(name)) return route.fulfill({ contentType: name.endsWith('.css') ? 'text/css' : 'text/javascript', body: assets.get(name) });
    return route.fulfill({ body: '' });
  });

  for (const host of ledger.hosts.filter((entry) => !entry.mode.startsWith('excluded-'))) {
    const source = await readFile(new URL(host.path, ui), 'utf8');
    const mount = /<aside\b[^>]*class=["'][^"']*\bdashboard-sidebar\b[^"']*["'][^>]*>[\s\S]*?<\/aside>/.exec(source)[0];
    const bodyClass = /<body[^>]*class="([^"]*)"/.exec(source)?.[1] || 'home-dashboard-concierge';
    const close = /<button[^>]*id="ccNavCloseBtn"[\s\S]*?<\/button>/.exec(mount)?.[0];
    const sidebar = host.mode === 'contact-centre-offcanvas'
      ? `<aside class="dashboard-sidebar" id="ccSidebar" aria-hidden="true">${close}</aside>` : mount;
    const html = `<!doctype html><html><head>
      <link rel="stylesheet" href="/profile-viewer/style.css"><link rel="stylesheet" href="/profile-viewer/home.css">
      <link rel="stylesheet" href="/profile-viewer/aep-theme.css"><script id="aepLabUsageTelemetryScript"></script>
      </head><body class="${bodyClass}">${host.mode === 'deferred' ? `<template id="fixtureDeferred">${sidebar}</template><div id="fixtureMount"></div>` : sidebar}
      <script>window.fixtureCloseButton=document.getElementById('ccNavCloseBtn');</script>
      <script src="/profile-viewer/aep-theme.js"></script><script src="/profile-viewer/aep-lab-nav.js"></script></body></html>`;
    const url = 'http://nav.test/profile-viewer/' + host.path;
    await page.route(url, (route) => route.fulfill({ contentType: 'text/html', body: html }), { times: 1 });
    await page.goto(url);
    if (host.mode === 'deferred') {
      await page.evaluate(() => {
        document.getElementById('fixtureMount').append(document.getElementById('fixtureDeferred').content.cloneNode(true));
        window.dispatchEvent(new Event('aep-deferred-dashboard-mounted'));
      });
    }
    await page.waitForFunction(() => document.querySelector('.dashboard-sidebar-sub')?.textContent === 'Orchestration Lab');
    assert.equal(await page.locator('.dashboard-sidebar-nav').count(), 1, host.path);
    assert.deepEqual(await page.locator('.dashboard-nav-group-label').allTextContents(), [
      'Profiles & data', 'Journeys & events', 'Decisioning', 'Demos & assets', 'Architecture', 'Settings & connections',
    ], host.path);
    assert.equal(await page.getByText('Usage statistics', { exact: true }).count(), 0, 'restricted metadata: ' + host.path);
    assert.equal(await page.getByText('Data flows & health', { exact: true }).count(), 0, 'restricted metadata: ' + host.path);
    const links = await page.locator('.dashboard-sidebar-nav a').evaluateAll((nodes) => nodes.map((node) => new URL(node.href).pathname));
    assert.ok(links.every((path) => path.startsWith('/profile-viewer/')), host.path + ': nested paths');
    if (host.mode === 'contact-centre-offcanvas') {
      assert.equal(await page.evaluate(() => document.getElementById('ccNavCloseBtn') === window.fixtureCloseButton), true);
      assert.equal(await page.locator('#ccSidebar').getAttribute('aria-hidden'), 'true');
    }
    if (host.mode === 'social-flyout') {
      for (const width of [390, 1440]) {
        await page.setViewportSize({ width, height: 1000 });
        await page.getByRole('button', { name: 'Lab menu', exact: true }).click();
        assert.equal(await page.locator('body').evaluate((body) => body.classList.contains('aep-lab-nav-pinned')), true);
        await page.keyboard.press('Escape');
        assert.equal(await page.locator('#aepLabNavLauncher').getAttribute('aria-expanded'), 'false');
        assert.equal(await page.locator('#aepLabNavLauncher').evaluate((element) => element === document.activeElement), true);
      }
    }
    for (const theme of ['light', 'dark']) {
      await page.evaluate((value) => window.AepTheme.setMode(value), theme);
      assert.equal(await page.locator('.dashboard-sidebar-name').textContent(), 'AEP');
    }
    await page.evaluate(() => window.dispatchEvent(new Event('aep-access-scope-change')));
    assert.equal(await page.locator('.dashboard-sidebar-nav').count(), 1, host.path + ': rebuild');
    assert.equal(await page.locator('.dashboard-nav-tooltip').count(), 1, host.path + ': no tooltip leak');
  }

  await page.waitForFunction(() => window.AepLabNav.getInventoryState().status === 'ready');
  assert.ok(await page.evaluate(() => window.AepLabNav.getDestinations().some((record) => record.href === 'fixture-mobile-demo.html')));
  manifestFails = true;
  await page.evaluate(() => window.AepLabNav.refreshInventory());
  assert.equal(await page.evaluate(() => window.AepLabNav.getInventoryState().status), 'error');
  assert.ok(await page.evaluate(() => window.AepLabNav.getDestinations().some((record) => record.href === 'fixture-mobile-demo.html')), 'failure retains last-known inventory');
  assert.ok(await page.locator('.dashboard-sidebar-nav a').count() > 0, 'failure retains static navigation');
  manifestFails = false;
  await page.evaluate(() => window.AepLabNav.refreshInventory());
  assert.equal(await page.evaluate(() => window.AepLabNav.getInventoryState().status), 'ready');
  const discoverySource = (await readFile(new URL('demo-discovery.html', ui), 'utf8'))
    .replace(/<script\b[^>]*src="([^"]*)"[^>]*><\/script>/g, (tag, src) =>
      ['aep-lab-nav.js', 'aep-theme.js', 'demo-discovery.js'].some((name) => src.split('?')[0] === name) ? tag : '');
  const discoveryUrl = 'http://nav.test/profile-viewer/demo-discovery.html?collection=customer-demos';
  await page.route(discoveryUrl, (route) => route.fulfill({ contentType: 'text/html', body: discoverySource }), { times: 1 });
  await page.goto(discoveryUrl);
  await page.waitForFunction(() => window.AepLabNav?.getInventoryState().status === 'ready');
  await page.locator('#demoDiscoverySearch').fill('Navigation fixture');
  assert.equal(await page.locator('.demo-discovery-card').count(), 2, 'generated paired channels');
  await page.locator('#demoDiscoveryChannel').selectOption('Mobile');
  assert.equal(await page.locator('.demo-discovery-card').count(), 1);
  await page.locator('#demoDiscoverySearch').fill('no-such-navigation-fixture');
  assert.equal(await page.locator('.demo-discovery-card').count(), 0);
  assert.match(await page.locator('#demoDiscoveryStatus').textContent(), /No matches/);
  await page.getByRole('button', { name: 'Clear filters', exact: true }).click();
  await page.waitForFunction(() => document.querySelectorAll('.demo-discovery-card').length > 2);
  manifestFails = true;
  await page.evaluate(() => window.AepLabNav.refreshInventory());
  assert.equal(await page.locator('#demoDiscoveryInventoryError').isVisible(), true);
  manifestFails = false;
  await page.getByRole('button', { name: 'Retry generated inventory' }).click();
  await page.waitForFunction(() => window.AepLabNav.getInventoryState().status === 'ready');
  assert.equal(await page.locator('#demoDiscoveryInventoryError').isVisible(), false);
  await page.locator('details').filter({ has: page.locator('#demoDiscoveryExperimental') }).locator('summary').click();
  await page.locator('#demoDiscoveryExperimental').uncheck();
  assert.equal(await page.evaluate(() => window.AepNavInDev.isInDevCapabilitiesEnabled()), false);
  await page.locator('#demoDiscoveryExperimental').check();
  assert.equal(await page.evaluate(() => window.AepNavInDev.isInDevCapabilitiesEnabled()), true);
  const recipeUrl = 'http://nav.test/profile-viewer/demo-discovery.html?collection=demo-recipes&recipe=decisioning.v1';
  await page.route(recipeUrl, (route) => route.fulfill({ contentType: 'text/html', body: discoverySource }), { times: 1 });
  await page.goto(recipeUrl);
  await page.waitForFunction(() => window.AepLabNav?.getInventoryState().status === 'ready');
  assert.equal(await page.locator('#demoDiscoveryRecipe').inputValue(), 'decisioning.v1');
  assert.equal(await page.locator('.demo-discovery-card').count(), 1);
  await page.evaluate(() => {
    localStorage.removeItem('aepDemoNavOwnerHandle');
    localStorage.removeItem('aepDemoNavVisibility');
    window.firebase.auth().currentUser = null;
    window.fixtureAuthChanged();
  });
  assert.equal(await page.evaluate(() => window.AepNavInDev.getDemoNavOwnerHandle()), '');
  assert.equal(await page.evaluate(() => window.AepNavInDev.getDemoNavVisibility()), 'all');
  assert.deepEqual(errors, []);
  await context.close();
  console.log('Navigation host contracts passed: all classified mounts, themes, deferred/nested/off-canvas hosts, generated failure/retry and unknown owners.');
} finally {
  await browser.close();
}
