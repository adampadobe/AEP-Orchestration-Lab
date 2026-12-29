/**
 * Mock-only navigation host contract tests. Reads every real host mount/body and
 * shared styles, but does not execute customer runtimes or contact Adobe/Firebase.
 */
import assert from 'node:assert/strict';
import { readFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium } from 'playwright';

const ui = new URL('../web/profile-viewer/', import.meta.url);
const ledger = JSON.parse(await readFile(new URL('../docs/lab-navigation-hosts.json', import.meta.url), 'utf8'));
const assets = new Map(await Promise.all(
  ['aep-lab-nav.js', 'aep-lab-nav-data.js', 'aep-theme.js', 'style.css', 'home.css',
    'aep-theme.css', 'aep-head-sync.js', 'aep-theme-prefs.js', 'aep-theme-palettes.css',
    'recent-access.js', 'demo-discovery.js', 'demo-discovery.css',
    'images/ecosystem-vendor-logos/facebook.svg', 'images/ecosystem-vendor-logos/linkedin.svg',
    'images/ecosystem-vendor-logos/tiktok.svg',
    'vendor/spectrum-workflow-icons/S2_Icon_DeviceTablet_20_N.svg',
    'vendor/spectrum-workflow-icons/S2_Icon_CallCenter_20_N.svg',
    'vendor/spectrum-workflow-icons/S2_Icon_Gift_20_N.svg',
    'vendor/spectrum-workflow-icons/S2_Icon_ShareAndroid_20_N.svg',
    'gmail-tools.js', 'gmail-engagement.js', 'gmail-engagement.css',
    'gmail-diagnostics.js', 'gmail-diagnostics.css'].map(async (name) => [name, await readFile(new URL(name, ui), 'utf8')]),
));
const logo = await readFile(new URL('images/adobe-brand-mark.png', ui));
const gmailMark = await readFile(new URL('images/gmail.png', ui));
const browser = await chromium.launch({ headless: true });
let releaseManifest;
try {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  let manifestFails = false;
  let contractFails = false;
  let manifestConflicts = false;
  let manifestGate = null;
  const generated = {
    fileSlug: 'navigation-fixture', label: 'Navigation fixture', href: 'fixture-demo.html',
    demoMeta: { owners: ['fixture'], sandboxes: ['fixture-sandbox'] },
    variants: [{ href: 'fixture-mobile-demo.html', channel: 'Mobile' }],
  };
  const restricted = { fileSlug: 'restricted-fixture', customerName: 'Restricted fixture',
    href: 'restricted-fixture-demo.html', onlyUserEmails: ['restricted@example.test'],
    demoMeta: { owners: ['restricted-fixture-owner'] } };
  // Public legacy manifest shape: the same destination also exists in static NAV.
  const legacyOverlaps = [
    { id: 'demoScrapeVuseItalia', label: 'Vuse Italia', fileSlug: 'vuse-italia',
      href: 'vuse-italia-demo.html', customerName: 'Vuse Italia', inDevelopment: false,
      demoMeta: { owners: ['apalmer'], source: 'brand_scraper', sandboxes: ['apalmer'] } },
    { id: 'demoScrapeSkyNews', label: 'Sky News', fileSlug: 'sky-news',
      href: 'sky-news-demo.html', customerName: 'Sky News', inDevelopment: false,
      demoMeta: { owners: ['kirkham'], source: 'brand_scraper', sandboxes: ['kirkham'] } },
  ];
  await context.addInitScript(() => {
    localStorage.setItem('aepDemoNavVisibility', 'all');
    localStorage.setItem('aepShowInDevCapabilities___default__', '1');
    const user = { uid: 'nav-fixture', email: 'fixture@example.test', displayName: 'Navigation Fixture',
      isAnonymous: false, getIdToken: async () => 'fixture-only' };
    const auth = { currentUser: user, onAuthStateChanged(callback) { window.fixtureAuthChanged = callback; } };
    window.firebase = { auth: () => auth };
  });
  const errors = [];
  const unexpectedApi = [];
  const page = await context.newPage();
  page.on('pageerror', (error) => errors.push(error.message));
  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (url.hostname !== 'nav.test') return route.abort('blockedbyclient');
    if (route.request().method() !== 'GET') {
      unexpectedApi.push(route.request().method() + ' ' + url.pathname);
      return route.abort('blockedbyclient');
    }
    const name = url.pathname.split('/').pop();
    if (name === 'aep-lab-nav-data.js' && contractFails) return route.abort('failed');
    if (name === 'brand-scraper-demo-nav.json') {
      if (manifestGate) await manifestGate;
      return route.fulfill(manifestFails ? { status: 503, body: 'unavailable' } : {
        json: { entries: [generated, restricted, ...legacyOverlaps, ...(manifestConflicts
          ? [{ href: 'vuse-italia-demo.html', customerName: 'Conflicting fixture' }] : [])] },
      });
    }
    if (url.pathname === '/api/lab/workspace-profile') {
      return route.fulfill({ json: { profile: { firstName: 'Navigation', lastName: 'Fixture' } } });
    }
    if (url.pathname === '/profile-viewer/images/adobe-brand-mark.png') {
      return route.fulfill({ contentType: 'image/png', body: logo });
    }
    if (url.pathname === '/profile-viewer/images/gmail.png') {
      return route.fulfill({ contentType: 'image/png', body: gmailMark });
    }
    const asset = assets.has(name) ? name : url.pathname.replace(/^\/profile-viewer\//, '');
    if (assets.has(asset)) return route.fulfill({
      contentType: asset.endsWith('.svg') ? 'image/svg+xml' : asset.endsWith('.css') ? 'text/css' : 'text/javascript',
      body: assets.get(asset),
    });
    if (url.pathname.startsWith('/api/')) unexpectedApi.push(url.pathname);
    return route.abort('blockedbyclient');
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
    for (const [href, group, label] of [
      ['firebase-database.html', 'demos', 'Real-time database'],
      ['webhooks.html', 'settings', 'Webhook inbox'],
      ['gmail-tools.html', 'settings', 'Gmail'],
    ]) {
      const link = page.locator('.dashboard-sidebar-nav a[href$="' + href + '"]');
      assert.equal(await link.count(), 1, host.path + ': no duplicate ' + href);
      assert.equal(await link.textContent(), label, host.path + ': canonical label');
      assert.equal(await link.evaluate((node) => node.closest('[data-group]')?.getAttribute('data-group')),
        group, host.path + ': direct group placement');
    }
    assert.equal(await page.locator('.dashboard-sidebar-nav a[href$="gmail-engagement.html"], .dashboard-sidebar-nav a[href$="gmail-diagnostics.html"]').count(),
      0, host.path + ': Gmail tools are consolidated, not duplicated sidebar siblings');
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

  const continuityHtml = `<!doctype html><html><head>
    <link rel="stylesheet" href="/profile-viewer/style.css"><link rel="stylesheet" href="/profile-viewer/home.css">
    <link rel="stylesheet" href="/profile-viewer/aep-theme.css"><script id="aepLabUsageTelemetryScript"></script>
    </head><body class="home-dashboard-concierge"><div class="dashboard-shell">
    <aside class="dashboard-sidebar" aria-label="Primary"></aside><div class="dashboard-main-wrap">
    <main style="min-height:2200px">Fixture-only continuity page</main></div></div>
    <script src="/profile-viewer/aep-theme.js"></script><script src="/profile-viewer/aep-lab-nav.js"></script></body></html>`;
  for (const name of ['schema-viewer.html', 'journeys.html']) {
    await page.route('http://nav.test/profile-viewer/' + name + '*',
      (route) => route.fulfill({ contentType: 'text/html', body: new URL(route.request().url()).searchParams.has('hidden')
        ? continuityHtml.replace('class="dashboard-sidebar" aria-label="Primary"', 'class="dashboard-sidebar" aria-label="Primary" style="display:none"')
        : continuityHtml }));
  }
  await page.addInitScript(() => {
    function firstPaint() {
      const nav = document.querySelector('.dashboard-sidebar-nav');
      if (nav) window.fixtureNavFirstPaint = nav.scrollTop;
      else requestAnimationFrame(firstPaint);
    }
    requestAnimationFrame(firstPaint);
  });
  const navTop = () => page.locator('.dashboard-sidebar-nav').evaluate((nav) => nav.scrollTop);
  for (const theme of ['light', 'dark']) {
    await page.setViewportSize({ width: 1440, height: 520 });
    await page.emulateMedia({ reducedMotion: theme === 'dark' ? 'reduce' : 'no-preference' });
    await page.goto('http://nav.test/profile-viewer/schema-viewer.html');
    await page.waitForFunction(() => window.AepLabNav?.getInventoryState().status === 'ready');
    await page.evaluate((value) => window.AepTheme.setMode(value), theme);
    const architecture = page.locator('[data-group="architecture"] > button');
    if (await architecture.getAttribute('aria-expanded') === 'true') await architecture.click();
    const before = await page.locator('.dashboard-sidebar-nav').evaluate(async (nav) => {
      const target = nav.querySelector('a[href="journeys.html"]');
      nav.scrollTop += target.getBoundingClientRect().top - nav.getBoundingClientRect().top - 60;
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      return nav.scrollTop;
    });
    assert.ok(before > 100, 'fixture actually scrolls the shared sidebar');
    manifestGate = new Promise((resolve) => { releaseManifest = resolve; });
    await page.getByRole('link', { name: 'AJO Journeys', exact: true }).click();
    await page.waitForFunction(() => window.AepLabNav && document.querySelector('.dashboard-sidebar-nav'));
    await page.evaluate(() => new Promise(requestAnimationFrame));
    assert.ok(Math.abs(await navTop() - before) <= 1, theme + ': navigation keeps sidebar position before inventory');
    assert.ok(Math.abs(await page.evaluate(() => window.fixtureNavFirstPaint) - before) <= 1,
      theme + ': first painted navigation is already restored');
    assert.equal(await architecture.getAttribute('aria-expanded'), 'false', 'intentional collapsed group survives navigation');
    assert.equal(await page.locator('.dashboard-sidebar-nav a[aria-current="page"]').textContent(), 'AJO Journeys');
    const changed = await page.locator('.dashboard-sidebar-nav').evaluate((nav) => {
      nav.scrollTop += 30;
      return nav.scrollTop;
    });
    await page.locator('.dashboard-main-wrap').evaluate((main) => { main.scrollTop = 180; });
    assert.equal(await page.locator('.dashboard-main-wrap').evaluate((main) => main.scrollTop), 180,
      'fixture actually scrolls main content independently');
    releaseManifest();
    releaseManifest = null;
    manifestGate = null;
    await page.waitForFunction(() => window.AepLabNav.getInventoryState().status === 'ready');
    assert.ok(Math.abs(await navTop() - changed) <= 1, 'async inventory keeps newer user scroll, not the saved arrival position');
    assert.equal(await page.locator('.dashboard-main-wrap').evaluate((main) => main.scrollTop), 180, 'rebuild never scrolls main content');
    await page.getByRole('link', { name: 'AJO Journeys', exact: true }).focus();
    await page.evaluate(() => window.dispatchEvent(new Event('aep-access-scope-change')));
    assert.equal(await page.locator('.dashboard-sidebar-nav a[aria-current="page"]').evaluate((link) => link === document.activeElement), true);
    assert.ok(Math.abs(await navTop() - changed) <= 1, 'focus restoration does not scroll the menu');
    await page.goBack();
    await page.waitForFunction(() => window.AepLabNav?.getInventoryState().status === 'ready');
    assert.ok(Math.abs(await navTop() - changed) <= 1, 'Back keeps the latest shared menu position');
    await page.goForward();
    await page.waitForFunction(() => window.AepLabNav?.getInventoryState().status === 'ready');
    assert.ok(Math.abs(await navTop() - changed) <= 1, 'Forward keeps the latest shared menu position');
    await page.setViewportSize({ width: 390, height: 700 });
    await page.evaluate(() => { window.scrollTo(0, 250); });
    await page.evaluate(() => window.dispatchEvent(new Event('aep-access-scope-change')));
    assert.equal(await page.evaluate(() => window.scrollY), 250, 'mobile rebuild does not restore desktop position into document scroll');
    assert.equal(await page.locator('.dashboard-sidebar-nav').evaluate((nav) => getComputedStyle(nav).overflowY), 'visible');
    await page.setViewportSize({ width: 1440, height: 520 });
    await page.goto('http://nav.test/profile-viewer/schema-viewer.html?hidden=1');
    await page.waitForFunction(() => window.AepLabNav?.getInventoryState().status === 'ready');
    await page.locator('.dashboard-sidebar').evaluate((sidebar) => { sidebar.style.display = ''; });
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    assert.ok(Math.abs(await navTop() - changed) <= 1, 'hidden/deferred sidebar restores only once its own scroll box is visible');
  }
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.setViewportSize({ width: 1440, height: 1000 });

  await page.setViewportSize({ width: 1440, height: 520 });
  const unavailableStorage = await page.locator('.dashboard-sidebar-nav').evaluate(async (nav) => {
    nav.scrollTop = 180;
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const before = nav.scrollTop;
    const getItem = Storage.prototype.getItem;
    Storage.prototype.getItem = function (key) {
      if (this === sessionStorage && key === 'aepLabNavScroll_v1') throw new DOMException('Fixture storage unavailable', 'SecurityError');
      return getItem.call(this, key);
    };
    window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
    window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
    Storage.prototype.getItem = getItem;
    return { before, after: nav.scrollTop };
  });
  assert.ok(unavailableStorage.before > 100, 'unavailable-storage fixture starts at an actual scrolled position');
  assert.equal(unavailableStorage.after, unavailableStorage.before, 'unavailable tab storage never resets a restored document');

  for (const theme of ['light', 'dark']) {
    await page.evaluate((value) => window.AepTheme.setMode(value), theme);
    for (const [width, collapsed] of [[1440, false], [1440, true], [390, true]]) {
      await page.setViewportSize({ width, height: 1000 });
      if (width === 1440 && await page.locator('.dashboard-sidebar').evaluate((sidebar) =>
        sidebar.classList.contains('dashboard-sidebar--collapsed')) !== collapsed) {
        await page.locator('.dashboard-sidebar-toggle').click();
      }
      const iconNames = [];
      for (const [id, label] of [['customer-demos', 'Customer demos'], ['reusable-experiences', 'Reusable experiences'],
        ['demo-recipes', 'Demo recipes']]) {
        const link = page.getByRole('link', { name: label, exact: true });
        assert.equal(await link.getAttribute('data-aep-destination-id'), id);
        const icon = await link.locator('svg').evaluate((svg) => ({
          name: svg.dataset.navSpectrumIcon, width: svg.getBoundingClientRect().width, height: svg.getBoundingClientRect().height,
          fill: getComputedStyle(svg.querySelector('path')).fill, color: getComputedStyle(svg.closest('a')).color,
          hidden: svg.getAttribute('aria-hidden'), focusable: svg.getAttribute('focusable'),
        }));
        assert.equal(icon.width, width === 390 ? 0 : 16, `${width}/${theme}/${id}: desktop geometry / existing label-only mobile`);
        assert.equal(icon.height, width === 390 ? 0 : 16, `${width}/${theme}/${id}: desktop geometry / existing label-only mobile`);
        assert.equal(icon.fill, icon.color, `${width}/${theme}/${id}: inherits link contrast`);
        assert.equal(icon.hidden, 'true');
        assert.equal(icon.focusable, 'false');
        iconNames.push(icon.name);
      }
      assert.equal(new Set(iconNames).size, 3, 'three distinct collection icons');
      assert.equal(await page.locator('.dashboard-sidebar').getByRole('link', { name: 'Create a demo', exact: true }).count(), 0,
        'redundant standalone creation entry is absent in every menu layout');
      if (process.env.NAVIGATION_FOLLOWUP_SCREENSHOTS) {
        await mkdir(process.env.NAVIGATION_FOLLOWUP_SCREENSHOTS, { recursive: true });
        await page.locator('[data-group="demos"]').screenshot({
          path: join(process.env.NAVIGATION_FOLLOWUP_SCREENSHOTS, `collections-${width}-${theme}-${collapsed ? 'collapsed' : 'expanded'}.png`),
          animations: 'disabled',
        });
      }
    }
  }
  await page.setViewportSize({ width: 1440, height: 1000 });
  if (await page.locator('.dashboard-sidebar').evaluate((sidebar) => sidebar.classList.contains('dashboard-sidebar--collapsed'))) {
    await page.locator('.dashboard-sidebar-toggle').click();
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
  const appearanceScripts = ['aep-lab-nav.js', 'aep-theme.js', 'aep-head-sync.js', 'aep-theme-prefs.js'];
  const discoverySource = (await readFile(new URL('demo-discovery.html', ui), 'utf8'))
    .replace(/<script\b[^>]*src="([^"]*)"[^>]*><\/script>/g, (tag, src) =>
      [...appearanceScripts, 'demo-discovery.js'].includes(src.split('?')[0]) ? tag : '');
  const discoveryUrl = 'http://nav.test/profile-viewer/demo-discovery.html?collection=customer-demos';
  await page.route('http://nav.test/profile-viewer/demo-discovery.html*',
    (route) => route.fulfill({ contentType: 'text/html', body: discoverySource }));
  await page.goto(discoveryUrl);
  await page.waitForFunction(() => window.AepLabNav?.getInventoryState().status === 'ready');
  const banner = page.getByRole('region', { name: 'Discover a demo', exact: true });
  assert.equal(await banner.count(), 1);
  assert.equal(await banner.locator('.dashboard-hero-inner > .dashboard-hero-header > h2.dashboard-hero-title').textContent(), 'Discover a demo');
  assert.equal(await banner.locator('.dashboard-hero-subtitle').count(), 1);
  const controls = page.getByRole('region', { name: 'Discovery controls', exact: true });
  assert.equal(await controls.count(), 1);
  const imageHostingSource = await readFile(new URL('image-hosting.html', ui), 'utf8');
  for (const [view, imageHostingId] of [['Tiles', 'ihGridView'], ['List', 'ihListView']]) {
    const sourceSvg = new RegExp('id="' + imageHostingId + '"[^>]*>\\s*(<svg[^>]*>)([\\s\\S]*?)</svg>').exec(imageHostingSource);
    const button = page.getByRole('button', { name: view, exact: true });
    assert.equal(await button.locator('svg').getAttribute('aria-hidden'), 'true');
    assert.equal(await button.locator('svg').getAttribute('focusable'), 'false');
    const expected = await page.evaluate((svg) => new DOMParser().parseFromString(svg, 'text/html')
      .querySelector('svg').innerHTML, sourceSvg[1] + sourceSvg[2] + '</svg>');
    assert.equal(await button.locator('svg').innerHTML(), expected, view + ': exact Image hosting geometry');
  }
  for (const selector of ['.demo-discovery-tabs', '#demoDiscoveryFilters', '.demo-discovery-advanced',
    '.demo-discovery-view', '#demoDiscoveryPreferenceError', '#demoDiscoveryStatus',
    '#demoDiscoveryInventoryError', '#demoDiscoveryRetry']) {
    assert.equal(await controls.locator(selector).count(), 1, selector + ': belongs to the controls card');
  }
  assert.equal(await controls.locator('.dashboard-hero, #demoDiscoveryResults').count(), 0, 'hero and results remain outside controls');
  await page.locator('#demoDiscoverySearch').focus();
  for (const id of ['demoDiscoveryOwner', 'demoDiscoveryChannel', 'demoDiscoveryRecipe', 'demoDiscoverySandbox']) {
    await page.keyboard.press('Tab');
    assert.equal(await page.evaluate(() => document.activeElement.id), id, 'filter keyboard order');
  }
  const settingsSource = (await readFile(new URL('global-settings.html', ui), 'utf8'))
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/g, (tag) => {
      const src = /\bsrc="([^"]*)"/.exec(tag)?.[1];
      return src && appearanceScripts.includes(src.split('?')[0]) ? tag : '';
    });
  await page.route('http://nav.test/profile-viewer/global-settings.html*',
    (route) => route.fulfill({ contentType: 'text/html', body: settingsSource }));
  const appearance = () => page.evaluate(() => {
    const body = getComputedStyle(document.body);
    return {
      palette: document.documentElement.getAttribute('data-aep-menu-palette'),
      background: document.documentElement.getAttribute('data-aep-bg-preset'),
      tokens: ['--dash-bg', '--dash-surface', '--menu-bg', '--menu-fg', '--menu-nav-active-bg']
        .map((name) => body.getPropertyValue(name).trim()),
      sidebar: getComputedStyle(document.querySelector('.dashboard-sidebar')).backgroundColor,
    };
  });
  for (const theme of ['light', 'dark']) {
    for (const palette of ['slate', 'ocean']) {
      await page.goto('http://nav.test/profile-viewer/global-settings.html');
      await page.waitForFunction(() => window.AepLabNav && window.AepThemePrefs);
      await page.evaluate(({ theme, palette }) => {
        window.AepTheme.setMode(theme);
        window.AepThemePrefs.setMenuPalette(palette);
        window.AepThemePrefs.setBgPreset('warm');
      }, { theme, palette });
      const expected = await appearance();
      assert.equal(expected.palette, palette);
      assert.equal(expected.background, 'warm');
      await page.getByRole('link', { name: 'Customer demos', exact: true }).click();
      await page.waitForFunction(() => window.AepLabNav?.getInventoryState().status === 'ready');
      assert.deepEqual(await appearance(), expected, 'saved appearance follows settings to Discovery');
      await page.reload();
      await page.waitForFunction(() => window.AepLabNav?.getInventoryState().status === 'ready');
      assert.deepEqual(await appearance(), expected, 'saved appearance survives Discovery refresh');
      assert.match(await page.locator('head link[rel="stylesheet"]').last().getAttribute('href'),
        /^aep-theme\.css(?:\?|$)/, 'shared theme remains the final stylesheet');
      const surface = await controls.evaluate((element) => {
        const style = getComputedStyle(element);
        const probe = document.createElement('span');
        probe.style.background = 'var(--dash-surface)';
        element.append(probe);
        const tokenColor = getComputedStyle(probe).backgroundColor;
        probe.remove();
        return { actual: style.backgroundColor, tokenColor };
      });
      assert.equal(surface.actual, surface.tokenColor, 'controls use the selected shared surface');
    }
  }
  assert.equal(await page.locator('#demoDiscoveryResults').getAttribute('data-view'), 'tiles');
  assert.equal(await page.getByRole('button', { name: 'Tiles', exact: true }).getAttribute('aria-pressed'), 'true');
  assert.equal(await page.locator('#demoDiscoveryOwner option[value="restricted-fixture-owner"]').count(), 0);
  assert.equal(await page.locator('.demo-discovery-card h3').filter({ hasText: 'Restricted fixture' }).count(), 0);
  await page.locator('#demoDiscoverySearch').fill('Qatar');
  assert.equal(await page.locator('.demo-discovery-card').count(), 1);
  assert.equal(await page.locator('.demo-discovery-card h3').textContent(), 'Qatar Airways');
  assert.equal(await page.locator('.demo-discovery-destination').count(), 3);
  assert.match(await page.locator('#demoDiscoveryStatus').textContent(), /1 customer group \/ 3 matching permitted launch variants/);
  await page.locator('#demoDiscoverySearch').fill('Arm');
  const armHrefs = await page.locator('.demo-discovery-card').filter({ has: page.getByRole('heading', { name: 'Arm', exact: true, level: 3 }) })
    .locator('a').evaluateAll((links) => links.map((link) => link.getAttribute('href')));
  for (const href of ['arm-journey.html', 'armcom-demo.html', 'armcom-demo.html?frame=developer/index.html',
    'armcom-demo.html?frame=resources/email-nurture.html']) assert.ok(armHrefs.includes(href), href);
  await page.locator('#demoDiscoverySearch').fill('Navigation fixture');
  assert.equal(await page.locator('.demo-discovery-card').count(), 1, 'one generated customer');
  assert.equal(await page.locator('.demo-discovery-destination').count(), 2, 'generated paired channels');
  await page.locator('#demoDiscoveryOwner').selectOption('fixture');
  await page.evaluate(() => localStorage.setItem('aepGlobalSandboxName', 'other-sandbox'));
  await page.locator('#demoDiscoverySandbox').check();
  assert.equal(await page.locator('.demo-discovery-card').count(), 0, 'undeclared sandbox is not compatible');
  await page.evaluate(() => localStorage.setItem('aepGlobalSandboxName', 'fixture-sandbox'));
  await page.locator('#demoDiscoverySandbox').uncheck();
  await page.locator('#demoDiscoverySandbox').check();
  assert.equal(await page.locator('.demo-discovery-destination').count(), 2);
  await page.locator('#demoDiscoveryChannel').selectOption('Mobile');
  assert.equal(await page.locator('.demo-discovery-card').count(), 1);
  assert.equal(await page.locator('.demo-discovery-destination').count(), 1);
  assert.match(await page.locator('#demoDiscoveryStatus').textContent(), /1 customer group \/ 1 matching permitted launch variant\./);
  await page.getByRole('button', { name: 'List', exact: true }).focus();
  await page.keyboard.press('Enter');
  assert.equal(await page.locator('#demoDiscoveryResults').getAttribute('data-view'), 'list');
  assert.equal(await page.getByRole('button', { name: 'List', exact: true }).getAttribute('aria-pressed'), 'true');
  assert.equal(await page.evaluate(() => localStorage.getItem('aepDemoDiscoveryView')), 'list');
  assert.equal(await page.locator('.demo-discovery-destination').count(), 1, 'layout does not reset filters');
  await page.locator('#demoDiscoverySearch').fill('no-such-navigation-fixture');
  assert.equal(await page.locator('.demo-discovery-card').count(), 0);
  assert.match(await page.locator('#demoDiscoveryStatus').textContent(), /No matches/);
  await page.getByRole('button', { name: 'Clear filters', exact: true }).click();
  await page.waitForFunction(() => document.querySelectorAll('.demo-discovery-card').length > 2);
  assert.equal(await page.locator('#demoDiscoveryResults').getAttribute('data-view'), 'list', 'clear filters preserves view');
  await page.reload();
  await page.waitForFunction(() => window.AepLabNav?.getInventoryState().status === 'ready');
  assert.equal(await page.locator('#demoDiscoveryResults').getAttribute('data-view'), 'list', 'list persists after reload');
  await page.getByRole('button', { name: 'Tiles', exact: true }).click();
  await page.reload();
  await page.waitForFunction(() => window.AepLabNav?.getInventoryState().status === 'ready');
  assert.equal(await page.locator('#demoDiscoveryResults').getAttribute('data-view'), 'tiles', 'tiles persists after reload');
  await page.locator('#demoDiscoverySearch').fill('Vuse Italia');
  assert.equal(await page.locator('.demo-discovery-destination').count(), 1, 'static/generated alias is not a second launch variant');
  manifestConflicts = true;
  await page.evaluate(() => window.AepLabNav.refreshInventory());
  assert.equal(await page.locator('#demoDiscoveryInventoryError').isVisible(), true);
  assert.equal(await page.locator('.demo-discovery-destination').count(), 1, 'conflict retains last-known inventory');
  manifestConflicts = false;
  await page.evaluate(() => window.AepLabNav.refreshInventory());
  assert.equal(await page.locator('#demoDiscoveryInventoryError').isVisible(), false);
  await page.evaluate(() => {
    localStorage.setItem('aepNavHideInDev_bsDemo_vuse_italia', '1');
    window.dispatchEvent(new Event('aep-nav-indev-visibility-change'));
  });
  assert.equal(await page.locator('.demo-discovery-card').count(), 0, 'generated hide key also hides its static alias');
  await page.getByRole('button', { name: 'Browse permitted demos', exact: true }).click();
  await page.locator('#demoDiscoverySearch').fill('Vuse Italia');
  assert.equal(await page.locator('.demo-discovery-destination').count(), 1);
  assert.equal(await page.locator('#demoDiscoveryOwner option[value="restricted-fixture-owner"]').count(), 0,
    'browse recovery never exposes restricted customer metadata');
  await page.evaluate(() => localStorage.removeItem('aepNavHideInDev_bsDemo_vuse_italia'));
  await page.locator('#demoDiscoverySearch').fill('Qatar');
  const bannerBackgrounds = new Map();
  for (const width of [1440, 390, 320]) {
    await page.setViewportSize({ width, height: width === 1440 ? 1800 : 1000 });
    for (const theme of ['light', 'dark']) {
      await page.evaluate((value) => window.AepTheme.setMode(value), theme);
      for (const view of ['Tiles', 'List']) {
        await page.getByRole('button', { name: view, exact: true }).click();
        for (const expanded of [true, false]) {
          await controls.locator('details').evaluate((element, open) => { element.open = open; }, expanded);
          const card = await controls.evaluate((element) => {
            const box = element.getBoundingClientRect();
            const style = getComputedStyle(element);
            return {
              left: box.left, right: box.right, scroll: element.scrollWidth, client: element.clientWidth,
              radius: parseFloat(style.borderTopLeftRadius), border: parseFloat(style.borderTopWidth),
              shadow: style.boxShadow,
              contained: [...element.querySelectorAll('a, input, select, button, summary, p')]
                .filter((child) => child.getClientRects().length).every((child) => {
                  const rect = child.getBoundingClientRect();
                  return rect.left >= box.left && rect.right <= box.right + 1;
                }),
              documentFits: document.documentElement.scrollWidth <= window.innerWidth,
              heroBefore: document.querySelector('.dashboard-hero').getBoundingClientRect().bottom <= box.top,
              resultsAfter: document.getElementById('demoDiscoveryResults').getBoundingClientRect().top >= box.bottom,
            };
          });
          assert.ok(card.left >= 0 && card.right <= width && card.scroll <= card.client + 1 && card.contained && card.documentFits,
            `${width}/${theme}/${view}/${expanded}: controls and page fit without overflow`);
          assert.ok(card.radius > 0 && card.border > 0 && card.shadow !== 'none', 'shared rounded controls surface');
          assert.ok(card.heroBefore && card.resultsAfter, 'controls surface sits between hero and results');
        }
        const header = await banner.locator('.dashboard-hero-inner').evaluate((element) => {
          const style = getComputedStyle(element);
          const box = element.getBoundingClientRect();
          const title = element.querySelector('.dashboard-hero-title');
          const subtitle = element.querySelector('.dashboard-hero-subtitle');
          return {
            width: box.width, scroll: element.scrollWidth, client: element.clientWidth,
            radius: parseFloat(style.borderTopLeftRadius), border: parseFloat(style.borderTopWidth),
            shadow: style.boxShadow, background: style.backgroundImage,
            titleAlign: getComputedStyle(title).textAlign, subtitleAlign: getComputedStyle(subtitle).textAlign,
            titleContained: title.getBoundingClientRect().right <= box.right + 1,
            subtitleContained: subtitle.getBoundingClientRect().right <= box.right + 1,
          };
        });
        assert.ok(header.width > 0 && header.scroll <= header.client + 1, `${width}/${theme}/${view}: header fits`);
        assert.ok(header.radius > 0 && header.border > 0 && header.shadow !== 'none', 'shared rounded title surface');
        assert.notEqual(header.background, 'none', 'shared theme surface is applied');
        bannerBackgrounds.set(theme, header.background);
        assert.equal(header.titleAlign, 'center');
        assert.equal(header.subtitleAlign, 'center');
        assert.ok(header.titleContained && header.subtitleContained, 'title and purpose stay within the bar');
        const layout = await page.locator('#demoDiscoveryResults').evaluate((element) => {
          const box = element.getBoundingClientRect();
          return { width: box.width, scroll: element.scrollWidth, client: element.clientWidth };
        });
        assert.ok(layout.width > 0 && layout.scroll <= layout.client + 1, `${width}/${theme}/${view}: no result overflow`);
        assert.equal(await page.locator('.demo-discovery-destination').count(), 3);
        if (process.env.DEMO_DISCOVERY_SCREENSHOTS) {
          await mkdir(process.env.DEMO_DISCOVERY_SCREENSHOTS, { recursive: true });
          await page.screenshot({ path: join(process.env.DEMO_DISCOVERY_SCREENSHOTS, `discovery-${width}-${theme}-ocean-warm-${view.toLowerCase()}.png`), fullPage: true, animations: 'disabled' });
        }
      }
    }
  }
  assert.notEqual(bannerBackgrounds.get('light'), bannerBackgrounds.get('dark'), 'shared title surface changes with the explicit theme');
  await page.setViewportSize({ width: 1440, height: 1000 });
  manifestFails = true;
  await page.evaluate(() => window.AepLabNav.refreshInventory());
  assert.equal(await page.evaluate(() => window.AepLabNav.getInventoryState().status), 'error');
  await page.locator('#demoDiscoveryInventoryError').waitFor({ state: 'visible' });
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
  const recipeIconLoads = Promise.all(['Gift', 'ShareAndroid'].map((icon) =>
    page.waitForResponse((response) =>
      response.url().endsWith('/S2_Icon_' + icon + '_20_N.svg') && response.ok())));
  await page.goto(recipeUrl);
  await page.waitForFunction(() => window.AepLabNav?.getInventoryState().status === 'ready');
  assert.equal(await page.locator('#demoDiscoveryRecipe').inputValue(), 'decisioning.v1');
  assert.equal(await page.locator('.demo-discovery-card').count(), 1);
  assert.match(await page.locator('#demoDiscoveryStatus').textContent(), /1 matching permitted recipe\./);
  await page.locator('#demoDiscoveryRecipe').selectOption('');
  await recipeIconLoads;
  const recipeCards = page.locator('.demo-discovery-card');
  assert.equal(await recipeCards.count(), 2);
  const recipeContents = await recipeCards.allTextContents();
  const recipeLinks = await recipeCards.locator('a').evaluateAll((links) => links.map((link) => link.getAttribute('href')));
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: width === 1440 ? 1800 : 1000 });
    for (const theme of ['light', 'dark']) {
      await page.evaluate((value) => window.AepTheme.setMode(value), theme);
      for (const view of ['Tiles', 'List']) {
        await page.getByRole('button', { name: view, exact: true }).click();
        assert.deepEqual(await recipeCards.allTextContents(), recipeContents, 'recipe copy and disclaimers are unchanged across layouts');
        assert.deepEqual(await recipeCards.locator('a').evaluateAll((links) => links.map((link) => link.getAttribute('href'))),
          recipeLinks, 'recipe preview and creation links are unchanged across layouts');
        for (const [label, recipeId, icon] of [['Loyalty', 'loyalty.v1', 'Gift'], ['Decisioning', 'decisioning.v1', 'ShareAndroid']]) {
          const card = recipeCards.filter({ has: page.getByRole('heading', { name: label + ' recipe', exact: true }) });
          const badge = card.locator('h3 .demo-discovery-entry-icon');
          const mark = badge.locator('.demo-discovery-entry-mark');
          assert.equal(await badge.count(), 1);
          assert.equal(await badge.getAttribute('aria-hidden'), 'true');
          assert.equal(await badge.locator('[tabindex], a, button, [role="img"]').count(), 0, 'badge adds no focus target or duplicate accessible name');
          assert.match(await mark.evaluate((element) => getComputedStyle(element).maskImage),
            new RegExp('S2_Icon_' + icon + '_20_N\\.svg'));
          assert.deepEqual(await badge.evaluate((element) => {
            const box = element.getBoundingClientRect();
            return { width: box.width, height: box.height };
          }), { width: 48, height: 48 }, 'same shared badge scale as reusable entries');
          assert.equal(await card.getByRole('link', { name: 'Create from recipe', exact: true }).getAttribute('href'),
            'demo-recipe-create.html?recipe=' + encodeURIComponent(recipeId));
          assert.equal(await card.evaluate((element) => {
            const box = element.getBoundingClientRect();
            return box.left >= 0 && box.right <= innerWidth && element.scrollWidth <= element.clientWidth + 1 &&
              document.documentElement.scrollWidth <= innerWidth;
          }), true, `${width}/${theme}/${view}: recipe card fits`);
        }
        if (process.env.DEMO_DISCOVERY_SCREENSHOTS) {
          await page.screenshot({ path: join(process.env.DEMO_DISCOVERY_SCREENSHOTS,
            `recipe-icons-${width}-${theme}-ocean-warm-${view.toLowerCase()}.png`), fullPage: true, animations: 'disabled' });
          await page.locator('#demoDiscoveryResults').screenshot({ path: join(process.env.DEMO_DISCOVERY_SCREENSHOTS,
            `recipe-cards-${width}-${theme}-ocean-warm-${view.toLowerCase()}.png`), animations: 'disabled' });
        }
      }
    }
  }
  await page.goto('http://nav.test/profile-viewer/demo-discovery.html?collection=demo-recipes&create=1');
  await page.waitForFunction(() => window.AepLabNav?.getInventoryState().status === 'ready');
  assert.equal(await page.locator('.demo-discovery-card').count(), 2, 'old creation deep link still opens the recipes');
  assert.equal(await page.getByRole('link', { name: 'Create from recipe', exact: true }).count(), 2,
    'creation remains available on each recipe card');
  assert.equal(await page.evaluate(() => window.AepLabNav.findDestination(location.pathname + location.search).id), 'create-demo',
    'legacy destination identity and its saved visibility preference remain intact');
  assert.equal(await page.locator('.dashboard-sidebar a[data-aep-destination-id="demo-recipes"][aria-current="page"]').count(), 1,
    'old creation deep link selects the retained Demo recipes entry');
  await page.evaluate(() => localStorage.setItem('aepNavShow_create-demo', '0'));
  await page.reload();
  await page.waitForFunction(() => window.AepLabNav?.getInventoryState().status === 'ready');
  assert.equal(await page.evaluate(() => window.AepLabNav.getDestinations().some((record) => record.id === 'create-demo')), false,
    'legacy visibility preference still applies to the destination inventory');
  assert.equal(await page.getByRole('link', { name: 'Create from recipe', exact: true }).count(), 2,
    'hiding the old shortcut does not remove either recipe creation action');
  await page.evaluate(() => localStorage.removeItem('aepNavShow_create-demo'));
  await page.goto('http://nav.test/profile-viewer/demo-discovery.html?collection=reusable-experiences');
  await page.waitForFunction(() => window.AepLabNav?.getInventoryState().status === 'ready');
  assert.ok(await page.locator('.demo-discovery-card').count() >= 3);
  assert.equal(await page.locator('.demo-discovery-card h3').filter({ hasText: 'Qatar' }).count(), 0);
  assert.doesNotMatch(await page.locator('#demoDiscoveryStatus').textContent(), /customer groups/);
  const socialCard = page.locator('.demo-discovery-card').filter({
    has: page.getByRole('heading', { name: 'Social', exact: true, level: 3 }),
  });
  const socialHrefs = ['social/facebook.html', 'social/linkedin.html', 'social/tiktok.html'];
  const socialLabels = ['Facebook', 'LinkedIn', 'TikTok — Profile'];
  const socialRecords = await page.evaluate(() => window.AepLabNav.getDestinations()
    .filter((record) => record.familyId === 'demoSocial'));
  assert.deepEqual(socialRecords.map((record) => record.href), socialHrefs);
  const reusableVariants = await page.locator('.demo-discovery-destination').count();
  assert.equal(await page.locator('.demo-discovery-card').count(), reusableVariants - 2,
    'only the three Social destinations consolidate; other reusable cards are unchanged');
  for (const [href, icon] of [['ipad-demo.html', 'DeviceTablet'], ['call-centre-demo-v1.html', 'CallCenter']]) {
    const card = page.locator('.demo-discovery-card').filter({ has: page.locator('a[href="' + href + '"]') });
    const mark = card.locator('h3 .demo-discovery-entry-mark');
    assert.equal(await mark.count(), 1, 'one distinct Spectrum entry icon for ' + href);
    assert.match(await mark.evaluate((element) => getComputedStyle(element).maskImage),
      new RegExp('S2_Icon_' + icon + '_20_N\\.svg'));
    assert.equal(await card.locator('.demo-discovery-entry-icon').getAttribute('aria-hidden'), 'true');
  }
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: width === 1440 ? 1800 : 1000 });
    for (const theme of ['light', 'dark']) {
      await page.evaluate((value) => window.AepTheme.setMode(value), theme);
      for (const view of ['Tiles', 'List']) {
        await page.getByRole('button', { name: view, exact: true }).click();
        if (process.env.DEMO_DISCOVERY_SCREENSHOTS) {
          await page.screenshot({ path: join(process.env.DEMO_DISCOVERY_SCREENSHOTS, `reusable-icons-${width}-${theme}-ocean-warm-${view.toLowerCase()}.png`), fullPage: true, animations: 'disabled' });
        }
      }
    }
  }
  await page.locator('#demoDiscoverySearch').fill('Social');
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: width === 1440 ? 1800 : 1000 });
    for (const theme of ['light', 'dark']) {
      await page.evaluate((value) => window.AepTheme.setMode(value), theme);
      for (const view of ['Tiles', 'List']) {
        await page.getByRole('button', { name: view, exact: true }).click();
        assert.equal(await page.locator('.demo-discovery-card').count(), 1, 'one Social card in ' + view);
        assert.deepEqual(await socialCard.locator('a').evaluateAll((links) => links.map((link) => link.getAttribute('href'))), socialHrefs);
        assert.deepEqual(await socialCard.locator('h4').allTextContents(), socialLabels);
        for (const [index, label] of socialLabels.entries()) {
          assert.equal(await socialCard.getByRole('link', { name: 'Open ' + label + ' (Web)', exact: true })
            .getAttribute('href'), socialHrefs[index], 'platform-only launch link keeps its accessible name and URL');
          assert.equal(await socialCard.getByRole('navigation', { name: label + ' actions', exact: true }).count(), 1);
        }
        assert.match(await socialCard.locator('.demo-discovery-count').textContent(), /^3 matching launch variants$/);
        assert.match(await page.locator('#demoDiscoveryStatus').textContent(), /3 matching permitted launch variants\./);
        for (const destination of await socialCard.locator('.demo-discovery-destination').all()) {
          assert.match(await destination.locator('p').textContent(), /Presenter mock.*real social activation are not established/);
          assert.match(await destination.locator('small').textContent(), /Experimental/);
          const image = destination.locator('.demo-discovery-entry-brand');
          await image.evaluate((element) => element.decode());
          assert.equal(await image.getAttribute('alt'), '');
          assert.equal(await image.locator('..').getAttribute('aria-hidden'), 'true');
          assert.deepEqual(await image.evaluate((element) => ({
            loaded: element.complete && element.naturalWidth > 0,
            filter: getComputedStyle(element).filter,
            width: element.getBoundingClientRect().width >= 16,
          })), { loaded: true, filter: 'none', width: true }, 'source-colour brand mark is decorative, loaded and legible');
        }
        assert.deepEqual(await socialCard.locator('.demo-discovery-entry-brand').evaluateAll((images) =>
          images.map((image) => image.getAttribute('src'))),
        ['facebook', 'linkedin', 'tiktok'].map((brand) => 'images/ecosystem-vendor-logos/' + brand + '.svg'));
        assert.equal(await socialCard.evaluate((element) => {
          const box = element.getBoundingClientRect();
          return box.left >= 0 && box.right <= innerWidth && element.scrollWidth <= element.clientWidth + 1 &&
            document.documentElement.scrollWidth <= innerWidth;
        }), true, `${width}/${theme}/${view}: Social fits the shared layout`);
        if (process.env.DEMO_DISCOVERY_SCREENSHOTS) {
          await page.screenshot({ path: join(process.env.DEMO_DISCOVERY_SCREENSHOTS, `social-${width}-${theme}-ocean-warm-${view.toLowerCase()}.png`), fullPage: true, animations: 'disabled' });
        }
      }
    }
  }
  for (const [index, query] of ['Facebook', 'LinkedIn', 'TikTok'].entries()) {
    for (const term of [query, socialRecords[index].label]) {
      await page.locator('#demoDiscoverySearch').fill(term);
      assert.equal(await socialCard.count(), 1, 'filtered Social keeps its family label for ' + term);
      assert.deepEqual(await socialCard.locator('a').evaluateAll((links) => links.map((link) => link.getAttribute('href'))), [socialHrefs[index]]);
      assert.match(await page.locator('#demoDiscoveryStatus').textContent(), /1 matching permitted launch variant\./);
    }
  }
  await page.locator('#demoDiscoverySearch').fill('Social');
  await page.locator('#demoDiscoveryChannel').selectOption('Web');
  await page.locator('#demoDiscoveryOwner').selectOption('apalmer');
  assert.equal(await socialCard.locator('a').count(), 3, 'per-entry owner/channel filters retain matching Social variants');
  await page.locator('#demoDiscoverySandbox').check();
  assert.equal(await socialCard.count(), 0, 'Social does not invent declared sandbox compatibility');
  await page.locator('#demoDiscoverySandbox').uncheck();
  for (const record of socialRecords) {
    await page.evaluate((key) => {
      localStorage.setItem(key, '1');
      window.dispatchEvent(new Event('aep-nav-indev-visibility-change'));
    }, 'aepNavHideInDev_' + record.navHideKey);
    assert.deepEqual(await socialCard.locator('a').evaluateAll((links) => links.map((link) => link.getAttribute('href'))),
      socialHrefs.filter((href) => href !== record.href), 'individual hidden Social variants stay hidden');
    await page.evaluate((key) => {
      localStorage.removeItem(key);
      window.dispatchEvent(new Event('aep-nav-indev-visibility-change'));
    }, 'aepNavHideInDev_' + record.navHideKey);
  }
  await controls.locator('summary').click();
  await page.locator('#demoDiscoveryExperimental').uncheck();
  assert.equal(await socialCard.count(), 0, 'no empty Social card when experimental entries are ineligible');
  await page.locator('#demoDiscoveryExperimental').check();
  assert.equal(await socialCard.locator('a').count(), 3);
  await page.getByRole('button', { name: 'Clear filters', exact: true }).click();
  await page.waitForFunction(() => document.getElementById('demoDiscoverySearch').value === '' &&
    document.querySelectorAll('.demo-discovery-card').length > 1);
  await page.setViewportSize({ width: 1440, height: 1000 });
  const inboxLink = page.locator('#demoDiscoveryResults a[href="gmail-engagement.html"]');
  const inboxNavLink = page.locator('.dashboard-sidebar-nav a[href$="gmail-engagement.html"]');
  const diagnosticsNavLink = page.locator('.dashboard-sidebar-nav a[href$="gmail-diagnostics.html"]');
  const gmailHubLink = page.locator('.dashboard-sidebar-nav a[href$="gmail-tools.html"]');
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 1000 });
    for (const theme of ['light', 'dark']) {
      await page.evaluate((value) => window.AepTheme.setMode(value), theme);
      for (const view of ['Tiles', 'List']) {
        await page.getByRole('button', { name: view, exact: true }).click();
        assert.equal(await inboxLink.count(), 0, 'inbox is absent from reusable experiences in ' + view);
        assert.equal(await page.locator('#demoDiscoveryResults').getByText('Demo inbox engagement').count(), 0);
        assert.equal(await gmailHubLink.count(), 1, 'one Gmail area, not separate tool siblings');
        assert.equal(await gmailHubLink.textContent(), 'Gmail');
        assert.equal(await gmailHubLink.evaluate((node) => node.closest('[data-group]')?.getAttribute('data-group')), 'settings');
        assert.equal(await inboxNavLink.count(), 0);
        assert.equal(await diagnosticsNavLink.count(), 0);
      }
    }
  }
  await page.setViewportSize({ width: 1440, height: 1000 });
  for (const [file, runtime] of [
    ['gmail-tools.html', 'gmail-tools.js'],
    ['gmail-engagement.html', 'gmail-engagement.js'],
    ['gmail-diagnostics.html', 'gmail-diagnostics.js'],
  ]) {
    const source = (await readFile(new URL(file, ui), 'utf8'))
      .replace(/<script\b[^>]*src="([^"]*)"[^>]*><\/script>/g, (tag, src) =>
        [...appearanceScripts, runtime].includes(src.split('?')[0]) ? tag : '');
    await page.route('http://nav.test/profile-viewer/' + file,
      (route) => route.fulfill({ contentType: 'text/html', body: source }));
  }
  const hubUrl = 'http://nav.test/profile-viewer/gmail-tools.html';
  await page.goto(hubUrl);
  await page.waitForFunction(() => window.AepLabNav?.getInventoryState().status === 'ready');
  const hubResults = page.locator('#gmailToolsResults');
  const inboxTile = hubResults.locator('a[href="gmail-engagement.html"]');
  const diagnosticsTile = hubResults.locator('a[href="gmail-diagnostics.html"]');
  const visibilityOptions = await page.evaluate(() => window.AepNavInDev.getMenuVisibilityOptions()
    .filter((record) => record.href.startsWith('gmail-')).map((record) => record.navHideKey));
  assert.deepEqual(visibilityOptions, ['gmailEngagement', 'gmailDiagnostics'],
    'existing independent tool visibility controls remain; hub adds no third preference');
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 1000 });
    for (const theme of ['light', 'dark']) {
      await page.evaluate((value) => {
        window.AepTheme.setMode(value);
        window.AepThemePrefs.setMenuPalette('ocean');
        window.AepThemePrefs.setBgPreset('warm');
      }, theme);
      const expected = await appearance();
      await page.reload();
      await page.waitForFunction(() => window.AepLabNav?.getInventoryState().status === 'ready');
      assert.deepEqual(await appearance(), expected, 'Gmail hub retains saved palette/background after refresh');
      assert.equal(await page.getByRole('region', { name: 'Gmail', exact: true }).count(), 1, 'shared accessible title banner');
      assert.equal(await hubResults.locator('article').count(), 2);
      assert.deepEqual(await hubResults.locator('h3').allTextContents(), ['Inbox automation', 'Diagnostics']);
      assert.equal(await hubResults.locator('img[src="images/gmail.png"][alt=""]').count(), 2);
      for (const tile of [inboxTile, diagnosticsTile]) {
        assert.equal(await tile.evaluate((link) =>
          link.classList.contains('btn') && link.classList.contains('btn-primary') &&
          getComputedStyle(link).textDecorationLine === 'none' &&
          getComputedStyle(link).backgroundColor !== 'rgba(0, 0, 0, 0)'), true,
        'each tool link is displayed as a button inside its card');
      }
      assert.ok(await hubResults.locator('img').evaluateAll((images) => images.every((image) => image.complete && image.naturalWidth === 96)),
        'both tiles use the real local Gmail mark, not a missing or hotlinked image');
      const layout = await hubResults.locator('article').evaluateAll((cards) => cards.map((card) => {
        const box = card.getBoundingClientRect();
        const button = card.querySelector('a').getBoundingClientRect();
        const style = getComputedStyle(card);
        return { top: box.top, left: box.left, right: box.right, width: box.width,
          buttonBottom: button.bottom,
          bottomGap: box.bottom - button.bottom - parseFloat(style.paddingBottom) - parseFloat(style.borderBottomWidth),
          scroll: card.scrollWidth, client: card.clientWidth };
      }));
      assert.ok(layout.every((box) => box.width > 0 && box.left >= 0 && box.right <= width && box.scroll <= box.client + 1));
      assert.equal(layout[0].top === layout[1].top, width === 1440, 'tiles wrap into one column on mobile');
      assert.ok(layout.every((box) => Math.abs(box.bottomGap) < 1), 'each button is aligned to the bottom of its card');
      if (width === 1440) {
        assert.ok(Math.abs(layout[0].buttonBottom - layout[1].buttonBottom) < 1, 'side-by-side buttons share a baseline');
      }
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
      assert.equal(await gmailHubLink.getAttribute('aria-current'), 'page');
      await inboxTile.focus();
      await page.keyboard.press('Tab');
      assert.equal(await diagnosticsTile.evaluate((link) => link === document.activeElement), true, 'tool links have natural keyboard order');
      if (process.env.DEMO_DISCOVERY_SCREENSHOTS) {
        if (width === 1440) {
          const settingsGroup = page.locator('[data-group="settings"] > button');
          if (await settingsGroup.getAttribute('aria-expanded') === 'false') await settingsGroup.click();
          await gmailHubLink.scrollIntoViewIfNeeded();
        }
        await page.screenshot({ path: join(process.env.DEMO_DISCOVERY_SCREENSHOTS,
          `gmail-hub-${width}-${theme}-ocean-warm.png`), fullPage: true, animations: 'disabled' });
      }
      for (const [tile, file, control] of [
        [inboxTile, 'gmail-engagement.html', '#gmail-connect'],
        [diagnosticsTile, 'gmail-diagnostics.html', '#gmail-test'],
      ]) {
        await tile.click();
        assert.equal(page.url(), 'http://nav.test/profile-viewer/' + file, 'original tool URL is retained');
        await page.waitForFunction(() => window.AepLabNav?.getInventoryState().status === 'ready');
        assert.deepEqual(await appearance(), expected, file + ': saved appearance follows the hub');
        assert.equal(await gmailHubLink.getAttribute('aria-current'), 'page', file + ': Gmail area stays selected');
        assert.equal(await page.locator(control).isDisabled(), true, 'mock never authorizes or starts Gmail actions');
        await page.getByRole('link', { name: 'Back to Gmail tools', exact: true }).click();
        await page.waitForFunction(() => window.AepLabNav?.getInventoryState().status === 'ready');
        assert.equal(page.url(), hubUrl);
        assert.deepEqual(await appearance(), expected, 'return to hub keeps appearance');
      }
    }
  }
  await page.setViewportSize({ width: 1440, height: 1000 });
  for (const [key, value] of [
    ['aepNavHideInDev_gmailEngagement', '1'],
    ['aepNavShow_nav:/profile-viewer/gmail-engagement.html', '0'],
  ]) {
    await page.evaluate(({ key, value }) => {
      localStorage.setItem(key, value);
      window.dispatchEvent(new Event('aep-nav-indev-visibility-change'));
    }, { key, value });
    assert.equal(await inboxTile.count(), 0, key + ': remembered inbox hide preference still applies');
    assert.equal(await diagnosticsTile.count(), 1, 'hiding inbox does not hide diagnostics');
    assert.equal(await gmailHubLink.count(), 1, 'diagnostics alone keeps hub discoverable');
    await page.reload();
    await page.waitForFunction(() => window.AepLabNav?.getInventoryState().status === 'ready');
    assert.equal(await inboxTile.count(), 0, key + ': hidden preference survives reload');
    await page.evaluate((key) => {
      localStorage.removeItem(key);
      window.dispatchEvent(new Event('aep-nav-indev-visibility-change'));
    }, key);
    assert.equal(await inboxTile.count(), 1);
  }
  for (const hidden of [true, false]) {
    await page.evaluate((hidden) => {
      for (const key of ['gmailEngagement', 'gmailDiagnostics']) {
        if (hidden) localStorage.setItem('aepNavHideInDev_' + key, '1');
        else localStorage.removeItem('aepNavHideInDev_' + key);
      }
      window.dispatchEvent(new Event('aep-nav-indev-visibility-change'));
    }, hidden);
    assert.equal(await hubResults.locator('article').count(), hidden ? 0 : 2);
    assert.equal(await gmailHubLink.count(), hidden ? 0 : 1, 'hub disappears only when both tools are ineligible');
    if (hidden) assert.match(await page.locator('#gmailToolsStatus').textContent(), /No Gmail tools/);
  }
  for (const [key, value, event] of [
    ['aepNavHideInDev_gmailDiagnostics', '1', 'aep-nav-indev-visibility-change'],
    ['aepNavShow_nav:/profile-viewer/gmail-diagnostics.html', '0', 'aep-nav-indev-visibility-change'],
    ['aepAccessMode', 'workspace', 'aep-access-scope-change'],
  ]) {
    await page.evaluate(({ key, value, event }) => {
      localStorage.setItem(key, value);
      window.dispatchEvent(new Event(event));
    }, { key, value, event });
    assert.equal(await diagnosticsTile.count(), 0);
    assert.equal(await inboxTile.count(), key === 'aepAccessMode' ? 0 : 1);
    assert.equal(await gmailHubLink.count(), key === 'aepAccessMode' ? 0 : 1);
    await page.evaluate(({ key, event }) => {
      localStorage.removeItem(key);
      window.dispatchEvent(new Event(event));
    }, { key, event });
  }
  for (const enabled of [false, true]) {
    await page.evaluate((enabled) => {
      window.AepNavInDev.setInDevCapabilitiesEnabled(enabled);
      window.dispatchEvent(new Event('aep-nav-indev-visibility-change'));
    }, enabled);
    assert.equal(await hubResults.locator('article').count(), enabled ? 2 : 0);
    assert.equal(await gmailHubLink.count(), enabled ? 1 : 0, 'hub inherits per-sandbox experimental gate');
  }
  await page.evaluate(() => {
    window.fixtureEligibility = window.AepLabNav.isEligible;
    window.AepLabNav.isEligible = () => false;
  });
  await inboxTile.click();
  assert.equal(page.url(), hubUrl, 'a stale tile cannot launch after eligibility is revoked');
  assert.equal(await hubResults.locator('a').count(), 0, 'stale links are removed');
  await page.evaluate(() => {
    window.AepLabNav.isEligible = window.fixtureEligibility;
    delete window.fixtureEligibility;
    window.dispatchEvent(new Event('aep-lab-nav-updated'));
  });
  await page.goto('http://nav.test/profile-viewer/gmail-engagement.html');
  await page.waitForFunction(() => window.AepLabNav?.getInventoryState().status === 'ready');
  assert.equal(await gmailHubLink.getAttribute('aria-current'), 'page', 'original inbox URL selects the Gmail area');
  const diagnosticsLink = page.locator('#gmail-diagnostics-link');
  assert.equal(await diagnosticsLink.count(), 1, 'one diagnostics shortcut');
  assert.equal(await diagnosticsLink.getAttribute('href'), 'gmail-diagnostics.html');
  assert.equal(await diagnosticsLink.isVisible(), true);
  assert.equal(await page.locator('#gmail-connect').isDisabled(), true, 'fixture does not initialize Gmail auth or actions');
  assert.match(await page.locator('#gmail-auth-status').textContent(), /unavailable/);
  for (const [key, value, event] of [
    ['aepNavHideInDev_gmailDiagnostics', '1', 'aep-nav-indev-visibility-change'],
    ['aepNavShow_nav:/profile-viewer/gmail-diagnostics.html', '0', 'aep-nav-indev-visibility-change'],
    ['aepAccessMode', 'workspace', 'aep-access-scope-change'],
  ]) {
    const previous = await page.evaluate((name) => localStorage.getItem(name), key);
    await page.evaluate(({ key, value, event }) => {
      localStorage.setItem(key, value);
      window.dispatchEvent(new Event(event));
    }, { key, value, event });
    assert.equal(await diagnosticsLink.isVisible(), false, key + ': shortcut respects diagnostics eligibility');
    assert.equal(await page.locator('.dashboard-sidebar-nav a[href$="gmail-diagnostics.html"]').count(), 0);
    assert.equal(await gmailHubLink.count(), key === 'aepAccessMode' ? 0 : 1,
      'diagnostics preferences do not hide inbox; workspace gate still applies independently');
    await page.evaluate(({ key, previous, event }) => {
      if (previous === null) localStorage.removeItem(key); else localStorage.setItem(key, previous);
      window.dispatchEvent(new Event(event));
    }, { key, previous, event });
    assert.equal(await diagnosticsLink.isVisible(), true, key + ': eligible shortcut is restored');
  }
  for (const enabled of [false, true]) {
    await page.evaluate((value) => {
      window.AepNavInDev.setInDevCapabilitiesEnabled(value);
      window.dispatchEvent(new Event('aep-nav-indev-visibility-change'));
    }, enabled);
    assert.equal(await diagnosticsLink.isVisible(), enabled, 'shortcut follows the actual per-sandbox experimental toggle');
    assert.equal(await gmailHubLink.count(), enabled ? 1 : 0, 'inbox retains its experimental gate');
  }
  contractFails = true;
  await page.goto(hubUrl);
  await page.waitForFunction(() => window.AepLabNav?.getInventoryState().status === 'error');
  assert.match(await page.locator('#gmailToolsStatus').textContent(), /Navigation metadata could not load/);
  assert.equal(await hubResults.locator('a').count(), 0, 'metadata failure never defaults to permitted tool links');
  contractFails = false;
  await page.goto('http://nav.test/profile-viewer/demo-discovery.html?collection=reusable-experiences');
  await page.waitForFunction(() => window.AepLabNav?.getInventoryState().status === 'ready');
  await page.evaluate(() => localStorage.setItem('aepDemoDiscoveryView', '<invalid>'));
  await page.reload();
  await page.waitForFunction(() => window.AepLabNav?.getInventoryState().status === 'ready');
  assert.equal(await page.locator('#demoDiscoveryResults').getAttribute('data-view'), 'tiles', 'invalid preference fails safely');
  await page.evaluate(() => {
    const setItem = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key === 'aepDemoDiscoveryView') throw new DOMException('Fixture storage unavailable', 'SecurityError');
      return setItem.call(this, key, value);
    };
  });
  await page.getByRole('button', { name: 'List', exact: true }).click();
  assert.equal(await page.locator('#demoDiscoveryResults').getAttribute('data-view'), 'list');
  assert.match(await page.locator('#demoDiscoveryPreferenceError').textContent(), /could not be saved/);
  await page.addInitScript(() => {
    const getItem = Storage.prototype.getItem;
    Storage.prototype.getItem = function (key) {
      if (key === 'aepDemoDiscoveryView') throw new DOMException('Fixture storage unavailable', 'SecurityError');
      return getItem.call(this, key);
    };
  });
  await page.reload();
  await page.waitForFunction(() => window.AepLabNav?.getInventoryState().status === 'ready');
  assert.equal(await page.locator('#demoDiscoveryResults').getAttribute('data-view'), 'tiles');
  assert.match(await page.locator('#demoDiscoveryPreferenceError').textContent(), /could not be read/);
  await page.evaluate(() => {
    localStorage.removeItem('aepDemoNavOwnerHandle');
    localStorage.removeItem('aepDemoNavVisibility');
    window.firebase.auth().currentUser = null;
    window.fixtureAuthChanged();
  });
  assert.equal(await page.evaluate(() => window.AepNavInDev.getDemoNavOwnerHandle()), '');
  assert.equal(await page.evaluate(() => window.AepNavInDev.getDemoNavVisibility()), 'all');
  assert.deepEqual(errors, []);
  assert.deepEqual(unexpectedApi, [], 'no automatic API writes or unmocked reads');
  await context.close();
  console.log('Navigation host contracts passed: all classified mounts; grouped customer/query/channel links; filters/counts; keyboard Tiles/List and persisted/invalid/unavailable storage; shared titlebar in both themes; actual cross-document/first-paint/Back/Forward/hidden-layout/sidebar scroll continuity; newer user scroll and main scroll preserved during async rebuild; reduced motion/mobile; distinct Spectrum 2 collection icons; one Settings Gmail hub, independently gated tiles, original tool URLs, saved palette/background round trips, local Gmail marks, stale-link and metadata-failure protection, no reusable inbox entry; legacy overlaps, conflict/failure/retry; unknown owners; zero unmocked API calls or writes.');
} finally {
  if (releaseManifest) releaseManifest();
  await browser.close();
}
