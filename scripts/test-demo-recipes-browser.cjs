'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { test } = require('node:test');
const { chromium } = require('playwright');
const { buildRecipeFiles } = require('../functions/demoRecipeGeneration');
const { validatePresentation } = require('../functions/demoRecipeContract');
const fixtures = require('./fixtures/demo-recipes.json');

const root = path.resolve(__dirname, '../web');
const origin = 'https://recipe.test';
const id = 'a121d2db-5a7c-4017-844e-333333333333';
const stream = 'a121d2db-5a7c-4017-844e-444444444444';
const mime = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html',
  '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp' };

async function creationHarness(browser, settings = {}) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1100 }, serviceWorkers: 'block' });
  await context.addInitScript(({ origin, workspace, signedOut, sidebarCollapsed }) => {
    localStorage.setItem('aepGlobalSandboxName', 'fixture-one');
    localStorage.setItem('aepDemoNavVisibility', 'all');
    localStorage.setItem('aepBrandScraperRunOptions', '{"analysis":false,"demoWebsite":false}');
    localStorage.setItem('aepTheme', 'dark');
    localStorage.setItem('aepSidebarCollapsed', sidebarCollapsed === false ? '0' : '1');
    if (workspace) {
      localStorage.setItem('aepAccessMode', 'workspace');
      localStorage.setItem('aepWorkspaceSlug', 'fixture-workspace');
    }
    window.__AEP_LAB_CLOUD_FUNCTIONS_ORIGIN__ = origin;
    const callbacks = new Set();
    const auth = { currentUser: signedOut ? null : { uid: 'fixture-user', email: 'fixture@example.test',
      isAnonymous: false, getIdToken: async () => 'fixture-only' },
    onAuthStateChanged(callback) { callbacks.add(callback); queueMicrotask(() => callback(auth.currentUser)); return () => callbacks.delete(callback); },
    onIdTokenChanged() { return () => {}; } };
    window.fixtureLogout = () => { auth.currentUser = null; callbacks.forEach(callback => callback(null)); };
    window.firebase = { apps: [{}], auth: () => auth };
  }, { origin, workspace: settings.workspace, signedOut: settings.signedOut, sidebarCollapsed: settings.sidebarCollapsed });
  const page = await context.newPage(), requests = [], errors = [], unexpected = [];
  const s = settings.workspace ? { scopeType: 'workspace', scopeId: 'fixture-workspace' }
    : { scopeType: 'sandbox', scopeId: 'fixture-one' };
  const record = { scrapeId: 'completed', scrapeStatus: 'complete', customerName: 'Fixture Brand',
    url: 'https://brand.example.test/', ...s,
    ...(settings.regeneration ? { demoGenerationStatus: 'created', demoWebsite: { status: 'created', path: '/profile-viewer/fixture-demo.html' } } : {}) };
  let detailCount = 0, releaseDetail, deferDetail = false, detailStarted;
  const detailWaiting = new Promise(resolve => { detailStarted = resolve; });
  page.on('pageerror', error => errors.push(error.message));
  await context.route('**/*', async route => {
    const request = route.request(), url = new URL(request.url());
    if (url.origin !== origin) {
      if (request.resourceType() === 'script' || request.resourceType() === 'stylesheet' || request.resourceType() === 'image') {
        return route.fulfill({ body: '', contentType: request.resourceType() === 'script' ? 'text/javascript' : 'text/css' });
      }
      unexpected.push(request.method() + ' ' + url.href);
      return route.abort();
    }
    if (url.pathname.endsWith('/aep-lab-sandbox-sync.js')) return route.fulfill({
      contentType: 'text/javascript', body: 'window.AepLabSandboxSync={getAuthHeaders:async()=>({Authorization:"Bearer fixture-only"})};' });
    if (url.pathname.endsWith('/aep-access-onboarding.js')) return route.fulfill({ contentType: 'text/javascript', body: '' });
    if (url.pathname.startsWith('/api/') || url.pathname === '/brandScraperAnalyze') {
      requests.push({ path: url.pathname, method: request.method(), query: Object.fromEntries(url.searchParams),
        body: request.postData() ? request.postDataJSON() : null, authorization: request.headers().authorization });
      if (url.pathname === '/brandScraperAnalyze') {
        if (settings.uncertain) return route.abort('failed');
        return route.fulfill({ json: { scrapeId: 'completed', demoWebsite: settings.buildFailed
          ? { status: 'failed', error: 'Fixture build failed' }
          : { status: 'created', profileViewerDemoHref: 'fixture-demo.html',
            profileViewerMobileDemoHref: 'fixture-mobile-demo.html' } } });
      }
      if (request.method() !== 'GET') {
        if (url.pathname === '/api/aep' && request.postDataJSON().method === 'GET') {
          return route.fulfill({ json: { ok: true, data: { sandboxes: [{ name: 'fixture-one', state: 'active' }] } } });
        }
        unexpected.push(request.method() + ' ' + url.pathname);
        return route.fulfill({ status: 403, json: { error: 'Unexpected fixture write' } });
      }
      if (url.pathname === '/api/brand-scraper/scrapes') {
        if (settings.listDenied) return route.fulfill({ status: 403, json: { error: 'Fixture access denied' } });
        return route.fulfill({ json: { ...s, items: settings.empty ? [] : [record,
          { ...record, scrapeId: 'running', scrapeStatus: 'running' },
          { ...record, scrapeId: 'failed', scrapeStatus: 'failed' }] } });
      }
      if (url.pathname === '/api/brand-scraper/scrapes/completed') {
        detailCount++;
        if (deferDetail) { detailStarted(); await new Promise(resolve => { releaseDetail = resolve; }); }
        if (settings.detailMissing) return route.fulfill({ status: 404, json: { error: 'Fixture scrape missing' } });
        return route.fulfill({ json: { ...record,
          ...(settings.wrongScope ? { scopeId: 'another' } : {}),
          ...(settings.stale && detailCount > 1 ? { scrapeStatus: 'running' } : {}) } });
      }
      if (url.pathname === '/api/image-hosting/sandboxes-used') return route.fulfill({
        json: { sandboxes: [{ name: 'owned-images' }] } });
      if (url.pathname === '/api/image-hosting/library') {
        if (settings.imagesDenied) return route.fulfill({ status: 403, json: { error: 'Fixture image permission denied' } });
        const second = url.searchParams.has('cursor');
        return route.fulfill({ json: { items: settings.imagesEmpty ? [] : [{
          sandbox: settings.wrongImageScope ? 'another' : 'owned-images',
          relPath: second ? 'brand/logo.png' : 'brand/header.png',
          contentType: 'image/png', cdnUrl: second ? '/image-hosting/owned-images/library/brand/logo.png'
            : '/image-hosting/owned-images/library/brand/header.png',
        }], nextCursor: settings.repeatedCursor || (!second && !settings.imagesEmpty) ? 'page-two' : null } });
      }
      return route.fulfill({ json: { ok: true, items: [], sandboxes: [], config: null } });
    }
    if (url.pathname.endsWith('/brand-scraper-demo-nav.json')) return route.fulfill({ json: { entries: [] } });
    const file = path.resolve(root, '.' + url.pathname);
    assert.ok(file.startsWith(root + path.sep));
    try { return await route.fulfill({ contentType: mime[path.extname(file)] || 'application/octet-stream', body: await fs.readFile(file) }); }
    catch (error) { if (error.code !== 'ENOENT') throw error; return route.fulfill({ status: 404, body: '' }); }
  });
  await page.goto(origin + '/profile-viewer/' + (settings.path || 'demo-recipe-create.html?recipe=loyalty.v1'));
  await page.waitForLoadState('networkidle');
  return { context, page, requests, errors, unexpected, record,
    deferDetail: () => { deferDetail = true; }, detailWaiting, releaseDetail: () => releaseDetail() };
}

async function selectCreationSource(fixture) {
  await fixture.page.locator('#recipeLoadScrapes').click();
  await fixture.page.locator('#recipeSourceStatus').filter({ hasText: 'Choose a completed' }).waitFor();
  assert.equal(await fixture.page.locator('#recipeScrape option').count(), 2);
  await fixture.page.locator('#recipeScrape').selectOption('completed');
  await fixture.page.locator('#recipeSourceStatus').filter({ hasText: 'Completed scrape loaded' }).waitFor();
}

test('dedicated recipe handoffs build paired previews from completed scoped scrapes without startup writes', async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    for (const recipe of ['loyalty.v1', 'decisioning.v1']) {
      for (const workspace of [false, true]) {
        const fixture = await creationHarness(browser, { workspace,
          path: 'brand-scraper.html?recipe=' + recipe });
        try {
          assert.match(fixture.page.url(), /demo-recipe-create.html\?recipe=/);
          assert.equal(await fixture.page.locator('#recipeCreateHeading').textContent(),
            recipe === 'loyalty.v1' ? 'Create a Loyalty demo' : 'Create a Decisioning demo');
          assert.equal(fixture.requests.filter(request => request.path === '/brandScraperAnalyze').length, 0);
          assert.equal(fixture.requests.filter(request => request.path === '/api/brand-scraper/scrapes').length, 0);
          await selectCreationSource(fixture);
          assert.equal(await fixture.page.locator('#recipeWebsite').inputValue(), fixture.record.url);
          await fixture.page.getByText('Optional logo and reviewed products', { exact: true }).evaluate(element => { element.parentElement.open = true; });
          await fixture.page.locator('#brandScraperRecipeLogo').fill('https://approved.example.test/logo.png');
          await fixture.page.locator('#recipeUseImages').check();
          await fixture.page.locator('#recipeLoadImages').click();
          await fixture.page.locator('#recipeImageStatus').filter({ hasText: 'Published images' }).waitFor();
          await fixture.page.locator('#recipeImage').selectOption('brand/logo.png');
          await fixture.page.locator('#recipeUseImages').uncheck();
          assert.equal(await fixture.page.locator('#brandScraperRecipeLogo').inputValue(), 'https://approved.example.test/logo.png');
          await fixture.page.locator('#recipeUseImages').check();
          assert.equal(await fixture.page.locator('#recipeImage').inputValue(), 'brand/logo.png');
          if (workspace) await fixture.page.locator('#recipeUseImages').uncheck();
          await fixture.page.locator('#brandScraperRecipe').selectOption(recipe === 'loyalty.v1' ? 'decisioning.v1' : 'loyalty.v1');
          await fixture.page.locator('#brandScraperRecipe').selectOption(recipe);
          assert.equal(await fixture.page.locator('#brandScraperCustomerName').inputValue(), 'Fixture Brand');
          for (const width of [1440, 390]) {
            await fixture.page.setViewportSize({ width, height: 1100 });
            for (const theme of ['light', 'dark']) {
              await fixture.page.evaluate(theme => window.AepTheme.setMode(theme), theme);
              assert.equal(await fixture.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
              const captures = process.env.RECIPE_UX_SCREENSHOTS;
              if (captures && !workspace) {
                await fs.mkdir(captures, { recursive: true });
                await fixture.page.evaluate(() => {
                  document.querySelectorAll('.dashboard-main, .dashboard-main-wrap').forEach(element => { element.scrollTop = 0; });
                  window.scrollTo(0, 0);
                });
                await fixture.page.screenshot({ path: path.join(captures, recipe + '-' + width + '-' + theme + '.png') });
              }
            }
          }
          await fixture.page.locator('#recipeConfirmReplace').check();
          await fixture.page.locator('#recipeBuild').click();
          await fixture.page.locator('#recipeBuildStatus').filter({ hasText: 'Branded preview built.' }).waitFor();
          const builds = fixture.requests.filter(request => request.path === '/brandScraperAnalyze');
          assert.equal(builds.length, 1);
          const body = builds[0].body;
          assert.equal(body.mode, 'demo_build');
          assert.equal(body.async, false);
          assert.equal(body.sync, true);
          assert.equal(body.existingScrapeId, 'completed');
          assert.equal(body.regenerateDemoWebsite, true);
          assert.equal(body.overwriteDemoWebsite, true);
          const details = fixture.requests.filter(request => request.path === '/api/brand-scraper/scrapes/completed');
          assert.equal(details.length, 2, 'selection and build both read the actual scoped detail contract');
          assert.ok(details.every(request => request.method === 'GET' && request.authorization === 'Bearer fixture-only' &&
            (workspace ? request.query.scopeType === 'workspace' && request.query.scopeId === 'fixture-workspace' &&
              !request.query.sandbox : request.query.sandbox === 'fixture-one' && !request.query.scopeType)));
          assert.equal(body.recipe.presentation.recipeId, recipe);
          assert.equal(body.recipe.reference, undefined);
          assert.equal(body.recipe.presentation.brand.logoUrl, workspace ? 'https://approved.example.test/logo.png'
            : origin + '/image-hosting/owned-images/library/brand/logo.png');
          assert.equal(validatePresentation(body.recipe.presentation).recipeId, recipe);
          assert.equal(body.sandbox, workspace ? '' : 'fixture-one');
          assert.equal(body.scopeId, workspace ? 'fixture-workspace' : 'fixture-one');
          assert.equal(builds[0].authorization, 'Bearer fixture-only');
          assert.ok(fixture.requests.filter(request => request.path === '/api/image-hosting/library')
            .every(request => request.query.sandbox === 'owned-images'));
          assert.equal(await fixture.page.locator('#recipePreviewLinks a').count(), 2);
          assert.equal(await fixture.page.evaluate(() => localStorage.getItem('aepBrandScraperRunOptions')),
            '{"analysis":false,"demoWebsite":false}');
          assert.equal(await fixture.page.evaluate(() => localStorage.getItem('aepSidebarCollapsed')), '1');
          assert.deepEqual(fixture.errors, []);
          assert.deepEqual(fixture.unexpected, []);
          await fixture.page.evaluate(() => window.fixtureLogout());
          assert.equal(await fixture.page.locator('#recipeImage').inputValue(), '');
          assert.equal(await fixture.page.locator('#recipeScrape').inputValue(), '');
          assert.equal(await fixture.page.locator('#recipePreviewLinks').isVisible(), false);
          assert.equal(await fixture.page.locator('#brandScraperRecipeLogo').inputValue(), 'https://approved.example.test/logo.png');
        } finally { await fixture.context.close(); }
      }
    }
  } finally { await browser.close(); }
});

test('recipe shell preserves desktop navigation and opens a default-closed mobile menu without changing saved appearance', async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    for (const sidebarCollapsed of [true, false]) {
      const fixture = await creationHarness(browser, { sidebarCollapsed });
      try {
        const sidebar = fixture.page.locator('#recipeSidebar');
        await sidebar.locator('.dashboard-nav-group-toggle').first().waitFor({ state: 'visible' });
        assert.equal(await fixture.page.locator('#recipeMobileMenu').isVisible(), false);
        if (!sidebarCollapsed) {
          assert.equal(await sidebar.locator('.dashboard-nav-group-label').first().evaluate(element => getComputedStyle(element).opacity), '1');
          const group = sidebar.locator('.dashboard-nav-group-toggle').first();
          if (await group.getAttribute('aria-expanded') === 'true') await group.click();
          await group.click();
          assert.equal(await group.getAttribute('aria-expanded'), 'true');
          await group.click();
          assert.equal(await group.getAttribute('aria-expanded'), 'false');
          const captures = process.env.RECIPE_UX_SCREENSHOTS;
          if (captures) for (const theme of ['light', 'dark']) {
            await fixture.page.evaluate(theme => window.AepTheme.setMode(theme), theme);
            await fs.mkdir(captures, { recursive: true });
            await fixture.page.screenshot({ path: path.join(captures, 'shell-1440-' + theme + '.png') });
          }
        }
        await fixture.page.setViewportSize({ width: 390, height: 1100 });
        const toggle = fixture.page.locator('#recipeMobileMenu');
        await toggle.waitFor({ state: 'visible' });
        await fixture.page.waitForFunction(() => document.getElementById('recipeSidebar').inert);
        assert.equal(await sidebar.isVisible(), false);
        assert.equal(await sidebar.evaluate(element => element.inert), true);
        assert.equal(await toggle.getAttribute('aria-expanded'), 'false');
        assert.ok((await fixture.page.locator('#recipeCreateHeading').boundingBox()).y < 250,
          'closed menu leaves the recipe heading at the top rather than below a static navigation list');
        await toggle.click();
        assert.equal(await sidebar.isVisible(), true);
        assert.equal(await sidebar.evaluate(element => element.inert), false);
        assert.equal(await toggle.getAttribute('aria-expanded'), 'true');
        assert.equal(await sidebar.locator('.dashboard-nav-group-label').first().evaluate(element => getComputedStyle(element).opacity), '1');
        const group = sidebar.locator('.dashboard-nav-group-toggle').first();
        if (await group.getAttribute('aria-expanded') === 'true') await group.click();
        await group.click();
        assert.equal(await group.getAttribute('aria-expanded'), 'true');
        await group.click();
        await fixture.page.keyboard.press('Escape');
        assert.equal(await sidebar.isVisible(), false);
        assert.equal(await toggle.evaluate(element => element === document.activeElement), true);
        await toggle.click();
        await toggle.click();
        assert.equal(await sidebar.isVisible(), false);
        await toggle.click();
        await fixture.page.mouse.click(380, 100);
        assert.equal(await sidebar.isVisible(), false);
        await fixture.page.setViewportSize({ width: 1440, height: 1100 });
        await fixture.page.waitForFunction(() => {
          const sidebar = document.getElementById('recipeSidebar');
          return getComputedStyle(sidebar).display !== 'none' && !sidebar.inert;
        });
        assert.equal(await sidebar.isVisible(), true);
        assert.equal(await sidebar.evaluate(element => element.inert), false);
        assert.equal(await sidebar.getAttribute('aria-hidden'), null);
        assert.equal(await fixture.page.evaluate(() => localStorage.getItem('aepSidebarCollapsed')), sidebarCollapsed ? '1' : '0');
        assert.equal(fixture.requests.filter(request => request.path === '/brandScraperAnalyze').length, 0);
        assert.deepEqual(fixture.errors, []);
        assert.deepEqual(fixture.unexpected, []);
      } finally { await fixture.context.close(); }
    }
  } finally { await browser.close(); }
});

test('creation rejects missing source, contradictory advanced settings and missing image overrides before building', async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const fixture = await creationHarness(browser);
    try {
      await fixture.page.locator('#recipeCreateForm').evaluate(form => form.dispatchEvent(new Event('submit', { cancelable: true })));
      assert.match(await fixture.page.locator('#recipeBuildStatus').textContent(), /completed brand scrape first/);
      await selectCreationSource(fixture);
      for (const [field, invalid, expected] of [
        ['brandScraperCustomerName', '', /customer name/],
        ['brandScraperRecipeLocale', 'bad_locale', /BCP-47/],
        ['brandScraperRecipeCurrency', 'gbp', /uppercase/],
        ['brandScraperRecipeProducts', '{bad', /valid JSON/],
        ['brandScraperRecipeInstance', id, /positive exact revision/],
      ]) {
        const control = fixture.page.locator('#' + field), previous = await control.inputValue();
        await control.evaluate((element, value) => { element.value = value; }, invalid);
        await fixture.page.locator('#recipeCreateForm').evaluate(form => form.dispatchEvent(new Event('submit', { cancelable: true })));
        assert.match(await fixture.page.locator('#recipeBuildStatus').textContent(), expected);
        await control.evaluate((element, value) => { element.value = value; }, previous);
      }
      await fixture.page.locator('#brandScraperRecipeAdapter').selectOption('travel-airline.v1', { force: true });
      await fixture.page.locator('#recipeCreateForm').evaluate(form => form.dispatchEvent(new Event('submit', { cancelable: true })));
      assert.match(await fixture.page.locator('#recipeBuildStatus').textContent(), /Decisioning recipe.*Travel industry/);
      await fixture.page.locator('#brandScraperRecipeAdapter').selectOption('none', { force: true });
      await fixture.page.locator('#recipeUseImages').evaluate(element => { element.checked = true; });
      await fixture.page.locator('#recipeCreateForm').evaluate(form => form.dispatchEvent(new Event('submit', { cancelable: true })));
      assert.match(await fixture.page.locator('#recipeBuildStatus').textContent(), /existing published logo/);
      assert.equal(fixture.requests.filter(request => request.path === '/brandScraperAnalyze' && request.method === 'POST').length, 0);
      await fixture.page.locator('#recipeUseImages').evaluate(element => { element.checked = false; });
      await fixture.page.locator('#brandScraperRecipe').selectOption('decisioning.v1');
      await fixture.page.locator('#brandScraperRecipeIndustry').selectOption('travel');
      await fixture.page.locator('#brandScraperRecipeAdapter').selectOption('travel-hospitality.v1', { force: true });
      await fixture.page.locator('#brandScraperRecipeInstance').evaluate((element, value) => { element.value = value; }, id);
      await fixture.page.locator('#brandScraperRecipeRevision').evaluate(element => { element.value = '3'; });
      const beforeConsent = fixture.requests.filter(request => request.path === '/api/brand-scraper/scrapes/completed').length;
      await fixture.page.locator('#recipeCreateForm').evaluate(form => form.dispatchEvent(new Event('submit', { cancelable: true })));
      assert.match(await fixture.page.locator('#recipeBuildStatus').textContent(), /Confirm.*replace.*entrypoints/);
      assert.equal(fixture.requests.filter(request => request.path === '/api/brand-scraper/scrapes/completed').length, beforeConsent);
      await fixture.page.locator('#recipeConfirmReplace').check();
      await fixture.page.locator('#brandScraperRecipeCurrency').fill('USD');
      assert.equal(await fixture.page.locator('#recipeConfirmReplace').isChecked(), false, 'changed build settings require renewed consent');
      await fixture.page.locator('#recipeConfirmReplace').check();
      await fixture.page.locator('#recipeBuild').click();
      await fixture.page.locator('#recipeBuildStatus').filter({ hasText: 'Branded preview built.' }).waitFor();
      const body = fixture.requests.find(request => request.path === '/brandScraperAnalyze').body;
      assert.deepEqual(body.recipe.reference, { instanceId: id, revision: 3 });
      assert.equal(body.recipe.presentation.scenario.adapter, 'travel-hospitality.v1');
      assert.equal(body.regenerateDemoWebsite, true);
      assert.equal(body.overwriteDemoWebsite, true);
    } finally { await fixture.context.close(); }
  } finally { await browser.close(); }
});

test('unsupported recipes, source failures, image failures and uncertain builds stay explicit and never fall back to live actions', async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    for (const settings of [
      { path: 'brand-scraper.html?recipe=unknown' }, { listDenied: true }, { empty: true },
      { detailMissing: true }, { wrongScope: true }, { stale: true },
      { imagesDenied: true }, { imagesEmpty: true }, { wrongImageScope: true }, { repeatedCursor: true },
      { signedOut: true }, { uncertain: true }, { buildFailed: true },
    ]) {
      const fixture = await creationHarness(browser, settings);
      try {
        if (settings.path) {
          assert.match(await fixture.page.locator('#recipeUnsupported').textContent(), /Unsupported recipe: unknown/);
          assert.equal(await fixture.page.locator('#recipeCreateForm').isVisible(), false);
        } else if (settings.listDenied || settings.empty || settings.signedOut) {
          await fixture.page.locator('#recipeLoadScrapes').click();
          await fixture.page.locator('#recipeSourceStatus').filter({ hasText: /denied|No completed|Sign in/ }).waitFor();
        } else if (settings.detailMissing || settings.wrongScope) {
          await fixture.page.locator('#recipeLoadScrapes').click();
          await fixture.page.locator('#recipeScrape').selectOption('completed');
          await fixture.page.locator('#recipeSourceStatus').filter({ hasText: /missing|current authorized scope/ }).waitFor();
        } else {
          await selectCreationSource(fixture);
          if (settings.imagesDenied || settings.imagesEmpty || settings.wrongImageScope || settings.repeatedCursor) {
            await fixture.page.getByText('Optional logo and reviewed products', { exact: true }).evaluate(element => { element.parentElement.open = true; });
            await fixture.page.locator('#recipeUseImages').check();
            await fixture.page.locator('#recipeLoadImages').click();
            await fixture.page.locator('#recipeImageStatus').filter({ hasText: /permission denied|No published|does not match|pagination cursor/ }).waitFor();
          }
          await fixture.page.locator('#recipeConfirmReplace').check();
          await fixture.page.locator('#recipeBuild').click();
          await fixture.page.locator('#recipeBuildStatus').filter({ hasText: /completed scrape|published logo|will not be retried/ }).waitFor();
          assert.equal(await fixture.page.locator('#recipePreviewLinks').isVisible(), false);
          if (settings.uncertain || settings.buildFailed) {
            assert.equal(await fixture.page.locator('#recipeBuild').isDisabled(), true);
            assert.equal(fixture.requests.filter(request => request.path === '/brandScraperAnalyze').length, 1);
          }
        }
        if (!settings.uncertain && !settings.buildFailed) {
          assert.equal(fixture.requests.filter(request => request.path === '/brandScraperAnalyze').length, 0);
        }
        assert.deepEqual(fixture.unexpected, []);
      } finally { await fixture.context.close(); }
    }
  } finally { await browser.close(); }
});

test('account/scope changes discard delayed sources and ordinary scraper return links preserve analysis preferences', async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    for (const change of ['scope', 'logout']) {
      const fixture = await creationHarness(browser);
      try {
        await fixture.page.locator('#recipeLoadScrapes').click();
        fixture.deferDetail();
        await fixture.page.locator('#recipeScrape').selectOption('completed');
        await fixture.detailWaiting;
        await fixture.page.evaluate(change => {
          if (change === 'logout') window.fixtureLogout();
          else {
            localStorage.setItem('aepGlobalSandboxName', 'fixture-two');
            window.dispatchEvent(new CustomEvent('aep-global-sandbox-change'));
          }
        }, change);
        fixture.releaseDetail();
        await fixture.page.waitForLoadState('networkidle');
        assert.equal(await fixture.page.locator('#recipeWebsite').inputValue(), '');
        assert.equal(await fixture.page.locator('#recipeScrape').inputValue(), '');
        assert.equal(fixture.requests.filter(request => request.path === '/brandScraperAnalyze').length, 0);
      } finally { await fixture.context.close(); }
    }
    const fixture = await creationHarness(browser, {
      path: 'brand-scraper.html?returnTo=' + encodeURIComponent('demo-recipe-create.html?recipe=decisioning.v1') });
    try {
      assert.match(fixture.page.url(), /brand-scraper.html\?returnTo=/);
      assert.match(await fixture.page.locator('#brandScraperRecipeReturn a').getAttribute('href'), /demo-recipe-create.html\?recipe=decisioning.v1/);
      assert.equal(await fixture.page.locator('#brandScraperRun').textContent(), 'Analyse');
      assert.equal(await fixture.page.locator('#brandScraperRecipe').inputValue(), '');
      assert.equal(await fixture.page.locator('input[data-run-option="demoWebsite"]').isChecked(), false);
      assert.equal(await fixture.page.evaluate(() => localStorage.getItem('aepBrandScraperRunOptions')), '{"analysis":false,"demoWebsite":false}');
      assert.equal(fixture.requests.filter(request => request.path === '/brandScraperAnalyze' && request.method === 'POST').length, 0);
    } finally { await fixture.context.close(); }
  } finally { await browser.close(); }
});

test('ordinary Brand Scraper history still regenerates with the selected recipe contract', async () => {
  const browser = await chromium.launch({ headless: true });
  const fixture = await creationHarness(browser, { path: 'brand-scraper.html', regeneration: true });
  try {
    await fixture.page.locator('#brandScraperRecipePanel').evaluate(element => { element.open = true; });
    await fixture.page.locator('#brandScraperRecipe').selectOption('decisioning.v1');
    await fixture.page.locator('#brandScraperRecipeIndustry').selectOption('travel');
    await fixture.page.locator('#brandScraperRecipeAdapter').selectOption('travel-airline.v1');
    await fixture.page.locator('#brandScraperRecipeInstance').fill(id);
    await fixture.page.locator('#brandScraperRecipeRevision').fill('2');
    fixture.page.on('dialog', dialog => dialog.accept());
    await fixture.page.locator('#brandScraperHistoryList [data-scrape-id="completed"] button[data-action="regen-demo"]').click();
    await fixture.page.waitForFunction(() => document.getElementById('brandScraperStatus').textContent.includes('regeneration started'));
    const calls = fixture.requests.filter(request => request.path === '/brandScraperAnalyze' && request.method === 'POST');
    assert.equal(calls.length, 1);
    assert.equal(calls[0].body.mode, 'demo_build');
    assert.equal(calls[0].body.existingScrapeId, 'completed');
    assert.equal(calls[0].body.recipe.presentation.recipeId, 'decisioning.v1');
    assert.equal(calls[0].body.recipe.presentation.scenario.adapter, 'travel-airline.v1');
    assert.deepEqual(calls[0].body.recipe.reference, { instanceId: id, revision: 2 });
    assert.equal(calls[0].body.regenerateDemoWebsite, true);
    assert.equal(calls[0].body.overwriteDemoWebsite, true);
    assert.deepEqual(fixture.errors, []);
  } finally { await fixture.context.close(); await browser.close(); }
});

async function harness(browser, { presentation, channel = 'web', mode = 'exact', sandbox = 'fixture-one', instanceId = id, editable = false }) {
  presentation = validatePresentation(presentation);
  const slug = 'fixture-' + instanceId.slice(-4) + '-' + presentation.recipeId.split('.')[0];
  const generated = buildRecipeFiles({ presentation,
    reference: mode === 'unbound' ? undefined : { instanceId, revision: 1 }, fileSlug: slug });
  const files = new Map(generated.files.map(file => ['/profile-viewer/' + file.name, file]));
  const loyalty = presentation.recipeId === 'loyalty.v1';
  const pagePath = '/profile-viewer/' + slug + (channel === 'mobile' ? '-mobile-demo.html' : '-demo.html');
  const bindings = {
    profile: [{ industry: 'generic', schemaId: 'https://ns.adobe.com/fixture/profile', datasetId: 'fixture-dataset', flowId: stream, namespace: 'Email' }],
    tags: { propertyId: 'PR-fixture', environmentId: 'EN-fixture',
      libraryUrl: 'https://assets.adobedtm.com/fixture/launch-fixture.min.js', datastreamId: stream },
    event: { schemaId: 'https://ns.adobe.com/fixture/event', datasetId: 'fixture-events', datastreamId: stream },
    decisioning: { schemaId: 'https://ns.adobe.com/fixture/decision', entities: [{ type: 'offer-items', id: 'dps:fixture:offer' }] },
    placements: (loyalty ? ['#ContentCardContainerLoyalty', '#featured-offers'] : ['#hero-banner'])
      .map(mount => ({ id: mount.slice(1), mount, pageUrl: origin + pagePath, channel: 'code', format: 'json', location: mount.slice(1) })),
    ...(loyalty ? { loyalty: { namespace: 'loyaltyId', challengeIds: ['fixture-challenge'],
      eventSchemaId: 'https://ns.adobe.com/fixture/event', eventDatasetId: 'fixture-events' } } : {}),
  };
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, serviceWorkers: 'block' });
  await context.addInitScript(({ sandbox, signedOut }) => {
    localStorage.setItem('aepGlobalSandboxName', sandbox);
    localStorage.setItem('aepDemoNavVisibility', 'all');
    const listeners = new Set();
    const makeUser = () => ({ uid: 'recipe-fixture', email: 'fixture@example.test', isAnonymous: false,
      getIdToken: async () => 'fixture-only', reload: async () => {} });
    const auth = {
      currentUser: signedOut ? null : makeUser(),
      onAuthStateChanged(callback) { listeners.add(callback); queueMicrotask(() => callback(auth.currentUser)); return () => listeners.delete(callback); },
      onIdTokenChanged() { return () => {}; },
    };
    window.fixtureSetUser = signedIn => {
      auth.currentUser = signedIn ? makeUser() : null;
      listeners.forEach(callback => callback(auth.currentUser));
    };
    window.firebase = { apps: [{}], auth: () => auth, initializeApp() {} };
  }, { sandbox, signedOut: mode === 'signed-out' });
  const page = await context.newPage(), requests = [], unexpected = [], errors = [];
  let release, started, instanceRevision = 1, savedPresentation = presentation, savedBindings = bindings;
  let releaseProfile, profileStarted, profileFinished, deferProfile = false;
  const profileWaiting = new Promise(resolve => { profileStarted = resolve; });
  const profileComplete = new Promise(resolve => { profileFinished = resolve; });
  const waiting = new Promise(resolve => { started = resolve; });
  page.on('pageerror', error => errors.push(error.message));
  await context.route('**/*', async route => {
    const request = route.request(), url = new URL(request.url());
    if (url.origin !== origin) {
      if (url.hostname === 'www.gstatic.com') return route.fulfill({ contentType: 'text/javascript', body: '' });
      if (request.resourceType() === 'image') return route.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg"/>' });
      unexpected.push(url.origin + url.pathname);
      return route.abort('blockedbyclient');
    }
    if (url.pathname === '/profile-viewer/aep-lab-sandbox-sync.js') {
      return route.fulfill({ contentType: 'text/javascript',
        body: 'window.AepLabSandboxSync={getAuthHeaders:async()=>({Authorization:"Bearer fixture-only"})};' });
    }
    if (url.pathname.startsWith('/api/')) {
      requests.push({ path: url.pathname, method: request.method(), query: Object.fromEntries(url.searchParams) });
      if (editable && url.pathname === '/api/lab/demo-setup' && request.method() === 'POST') {
        const input = request.postDataJSON();
        assert.equal(input.action, 'save');
        assert.equal(input.instanceId, instanceId);
        assert.equal(input.expectedRevision, instanceRevision);
        savedPresentation = input.presentation;
        savedBindings = input.bindings;
        instanceRevision++;
        return route.fulfill({ json: { ok: true, instance: { instanceId, revision: instanceRevision,
          presentation: savedPresentation, bindings: savedBindings } } });
      }
      if (url.pathname === '/api/aep' && request.method() === 'POST') {
        const proxy = request.postDataJSON();
        if (proxy.method === 'GET' && proxy.path === '/data/foundation/sandbox-management/sandboxes') {
          return route.fulfill({ json: { ok: true, data: { sandboxes: [{ name: sandbox, title: sandbox, state: 'active' }] } } });
        }
      }
      if (url.pathname === '/api/lab/env-bar-preferences' && request.method() === 'POST') {
        return route.fulfill({ json: { ok: true } });
      }
      if (request.method() !== 'GET') {
        unexpected.push(request.method() + ' ' + url.pathname);
        return route.fulfill({ status: 403, json: { error: 'Unexpected fixture write rejected.' } });
      }
      let data = { ok: true };
      if (url.pathname === '/api/lab/demo-setup') {
        assert.equal(request.headers().authorization, 'Bearer fixture-only');
        if (mode === 'deferred') { started(); await new Promise(resolve => { release = resolve; }); }
        if (mode === 'missing') return route.fulfill({ status: 404, json: { ok: false, error: 'Instance not found in authorized scope.' } });
        data.instance = { instanceId: mode === 'wrong-instance' ? '00000000-0000-4000-8000-000000000001' : instanceId,
          revision: mode === 'wrong-revision' ? 2 : instanceRevision,
          presentation: mode === 'wrong-presentation' ? { ...presentation, brand: { name: 'Another brand' } } : savedPresentation,
          bindings: mode === 'wrong-placement' ? { ...bindings, placements: [] }
            : mode === 'missing-private' ? {} : savedBindings };
      } else if (url.pathname === '/api/profile/table') {
        if (deferProfile) {
          profileStarted(request);
          await new Promise(resolve => { releaseProfile = resolve; });
        }
        data = { found: true, profileEmail: 'fixture@example.test', rows: [
          { path: 'person.name.firstName', value: 'ObsoleteRevisionProfile' },
          { path: 'testProfile', value: true },
          { path: 'consents.marketing.email.val', value: 'y' },
          { path: 'consents.personalize.content.val', value: 'y' },
        ], industries: {} };
        await route.fulfill({ json: data });
        profileFinished();
        return;
      } else if (url.pathname === '/api/schema-viewer/registry') {
        data.schema = mode === 'missing-tenant' ? {} : { 'meta:tenantNamespace': '_fixtureTenant', version: '1.0', properties: {} };
      } else if (url.pathname === '/api/aep') {
        return route.fulfill({ status: 403, json: { error: 'Fixture rejects platform proxy; no mutations or live fallback.' } });
      } else if (url.pathname === '/api/events/generator-targets') data.targets = [];
      else if (url.pathname === '/api/tags/reactor') data.items = [];
      else if (url.pathname === '/api/events/datastreams') data.data = [];
      else if (url.pathname === '/api/image-hosting/library') data.items = [];
      else if (url.pathname === '/api/sandboxes') data.sandboxes = [{ name: sandbox, title: sandbox, state: 'active' }];
      else if (url.pathname === '/api/profile/consent') data = { found: false, channels: {} };
      else if (url.pathname === '/api/profile/events') data.events = [];
      else if (url.pathname === '/api/profile/audiences') data = { realized: [], exited: [] };
      else if (url.pathname === '/api/env-bar-config') data.config = null;
      return route.fulfill({ json: data });
    }
    if (files.has(url.pathname)) {
      const file = files.get(url.pathname);
      return route.fulfill({ contentType: file.contentType, body: file.content });
    }
    if (url.pathname.endsWith('/brand-scraper-demo-nav.json')) return route.fulfill({ json: { entries: [] } });
    const file = path.resolve(root, '.' + url.pathname);
    assert.ok(file.startsWith(root + path.sep));
    try {
      let body = await fs.readFile(file);
      if (url.pathname.endsWith('/shared/site-clone-decisioning-boot.js')) {
        body = Buffer.concat([body, Buffer.from(`
          const fixtureOriginalSetRunAction = window.SiteCloneDecisioningBoot.setRunAction;
          window.SiteCloneDecisioningBoot.setRunAction = function (action) {
            window.fixtureRunRegistrations = (window.fixtureRunRegistrations || 0) + 1;
            window.fixtureRunDecision = action;
            return fixtureOriginalSetRunAction.call(this, action);
          };`)]);
      }
      return await route.fulfill({ contentType: mime[path.extname(file)] || 'application/octet-stream', body });
    }
    catch (error) {
      if (error.code !== 'ENOENT') throw error;
      return route.fulfill({ status: 404, body: 'No fixture asset: ' + url.pathname });
    }
  });
  await page.goto(origin + pagePath);
  await page.evaluate(async () => {
    await window.envBar.ready();
    window.EnvBarCompact.undock();
    window.envBar.openOverlay();
  });
  const status = page.locator('#labDemoRecipeStatus');
  return { context, page, status, requests, errors, unexpected, bindings, waiting, release: () => release(),
    deferProfile: () => { deferProfile = true; }, profileWaiting, profileComplete,
    releaseProfile: () => releaseProfile(),
    engine: () => page.evaluate(loyalty => loyalty ? !!window.LoyaltyDemoDiagnostics : !!window.TuiDecisioningDrawer, loyalty) };
}

test('config-only recipe shells start real shared engines only for exact private bindings, with paired channel previews', async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const active = [];
    for (const [index, presentation] of fixtures.slice(0, 2).entries()) {
      for (const channel of ['web', 'mobile']) {
        const fixture = await harness(browser, { presentation, channel, sandbox: index ? 'fixture-two' : 'fixture-one',
          instanceId: id.slice(0, -1) + String(index + 1) });
        active.push(fixture);
        await fixture.page.waitForFunction(() => window.fixtureRunRegistrations >= 2 && window.DemoRecipeRuntime && (
          window.LabDemoRecipe.presentation.recipeId === 'loyalty.v1'
            ? window.LoyaltyDemoDiagnostics && document.getElementById('loyaltyRetryProfile')
            : window.TuiDecisioningDrawer && document.getElementById('customerEmail'))).catch(async error => {
          error.message += '\n' + JSON.stringify({ status: await fixture.status.textContent(), errors: fixture.errors, requests: fixture.requests });
          throw error;
        });
        assert.equal(await fixture.engine(), true);
        assert.match(await fixture.page.evaluate(async () => {
          try { await window.fixtureRunDecision(); return 'Unexpected decision success'; }
          catch (error) { return error.message; }
        }), index ? /Load only the Tags library approved/ : /Look up .*profile/,
        'The real registered engine enforces its missing runtime prerequisite before decision execution');
        assert.doesNotMatch(await fixture.status.textContent(), /initialization failed|Branded preview only/i);
        assert.equal(await fixture.page.evaluate(() => window.envBarConfig.decisioning.eventTenantNamespace), '_fixtureTenant');
        assert.ok(fixture.requests.some(request => request.path === '/api/lab/demo-setup' && request.query.sandbox === (index ? 'fixture-two' : 'fixture-one')));
        for (const width of [1440, 390]) {
          await fixture.page.setViewportSize({ width, height: 1000 });
          for (const theme of ['light', 'dark']) {
            await fixture.page.evaluate(theme => window.AepTheme.setMode(theme), theme);
            assert.equal(await fixture.page.title(), presentation.brand.name + (index ? ' | Decisioning' : ' | Loyalty'));
          }
        }
        assert.deepEqual(fixture.errors, []);
        assert.deepEqual(fixture.unexpected, []);
      }
    }
    assert.notEqual(await active[0].page.evaluate(() => window.LabDemoRecipe.instanceId),
      await active[2].page.evaluate(() => window.LabDemoRecipe.instanceId), 'Simultaneous brands retain distinct bindings');
    assert.notEqual(await active[0].page.evaluate(() => window.envBarConfig.decisioning.surfaces[0]),
      await active[1].page.evaluate(() => window.envBarConfig.decisioning.surfaces[0]), 'Paired channels use exact page surfaces');
    for (const fixture of active) await fixture.context.close();
  } finally { await browser.close(); }
});

test('missing, mismatched and unreadable private setup never starts a live engine or guesses a tenant', async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    for (const presentation of fixtures.slice(0, 2)) {
      for (const mode of ['signed-out', 'unbound', 'missing', 'wrong-instance', 'wrong-revision',
        'wrong-presentation', 'missing-private', 'wrong-placement', 'missing-tenant']) {
        const fixture = await harness(browser, { presentation, mode });
        await fixture.status.filter({ hasText: /Branded preview only/ }).waitFor();
        assert.equal(await fixture.engine(), false);
        if (mode === 'signed-out' || mode === 'unbound') {
          assert.equal(fixture.requests.filter(request => request.path === '/api/lab/demo-setup').length, 0);
        }
        assert.deepEqual(fixture.unexpected, []);
        await fixture.context.close();
      }
    }
  } finally { await browser.close(); }
});

test('logout and sandbox changes discard delayed private setup before engine boot', async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    for (const presentation of fixtures.slice(0, 2)) {
      for (const change of ['logout', 'sandbox', 'aep-access-scope-change', 'aep-access-forced-logout', 'aep-sandbox-grant-denied']) {
        const fixture = await harness(browser, { presentation, mode: 'deferred' });
        await fixture.waiting;
        if (change === 'logout') await fixture.page.evaluate(() => window.fixtureSetUser(false));
        else if (change === 'sandbox') await fixture.page.evaluate(() => {
          window.AepGlobalSandbox.setSelected('fixture-two');
          window.dispatchEvent(new CustomEvent('aep-global-sandbox-change'));
        });

        else await fixture.page.evaluate(event => window.dispatchEvent(new CustomEvent(event)), change);
        fixture.release();
        if (change === 'sandbox') await fixture.page.evaluate(() => window.fixtureSetUser(false));
        await fixture.status.filter({ hasText: /Sign in|Context changed/ }).waitFor();
        assert.equal(await fixture.engine(), false);
        await fixture.context.close();
      }
    }
  } finally { await browser.close(); }
});

test('saving a new private revision revokes actual engines and discards delayed profile results until regeneration', async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    for (const presentation of fixtures.slice(0, 2)) {
      const fixture = await harness(browser, { presentation, editable: true });
      try {
        await fixture.page.waitForFunction(() => window.fixtureRunRegistrations >= 2);
        await fixture.page.evaluate(() => { window.EnvBarCompact.undock(); window.envBar.openOverlay(); });
        const setup = fixture.page.locator('#labDemoRecipeSetup');
        await setup.getByRole('button', { name: 'Load scoped instance', exact: true }).click();
        await setup.getByRole('status').filter({ hasText: 'Loaded revision 1' }).waitFor();
        assert.equal(await fixture.page.evaluate(() => {
          window.DemoRecipeRuntime.assertContext({ browser: false }); return true;
        }), true, 'Reloading the same compatible revision preserves its runtime authorization');
        fixture.deferProfile();
        await fixture.page.evaluate(() => window.DemoActions.open());
        await fixture.page.locator('#customerEmail').fill('fixture@example.test');
        await fixture.page.locator('#queryProfileBtn').click();
        const pendingProfile = await fixture.profileWaiting;
        await fixture.page.evaluate(() => { window.EnvBarCompact.undock(); window.envBar.openOverlay(); });
        await setup.getByText('Advanced: presentation and private exact-ID bindings', { exact: true }).click();
        const bindingsInput = setup.getByLabel('Private exact-ID bindings JSON (use existing resources)');
        const changedBindings = JSON.parse(await bindingsInput.inputValue());
        changedBindings.tags.libraryUrl = 'https://assets.adobedtm.com/fixture/launch-revision-two.min.js';
        await bindingsInput.fill(JSON.stringify(changedBindings));
        await setup.getByRole('button', { name: 'Save scoped instance / use existing bindings', exact: true }).click();
        await fixture.status.filter({ hasText: 'Regenerate this preview' }).waitFor();
        assert.match(await fixture.page.evaluate(() => {
          try { window.DemoRecipeRuntime.assertContext({ browser: false }); return 'Unexpected authorization'; }
          catch (error) { return error.message; }
        }), /Resolve the exact authorised recipe instance/);
        fixture.releaseProfile();
        const response = await pendingProfile.response();
        if (response) await response.finished();
        await fixture.profileComplete;
        await fixture.page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
        await fixture.page.waitForFunction(() => !document.getElementById('queryProfileBtn').disabled);
        assert.equal(await fixture.page.evaluate(() => window.DemoProfileDrawer.getLastLookedUpProfile()), null,
          'A delayed old-revision profile must not repopulate the common drawer');
        assert.equal(await fixture.page.locator('body').getByText('ObsoleteRevisionProfile', { exact: true }).count(), 0);
        const before = fixture.requests.length;
        assert.match(await fixture.page.evaluate(async () => {
          try { await window.fixtureRunDecision(); return 'Unexpected decision success'; }
          catch (error) { return error.message; }
        }), /Look up .*profile|Resolve the exact authorised recipe instance/,
        'The original real engine callback cannot execute another decision after a new revision');
        assert.equal(fixture.requests.length, before, 'A revoked engine cannot start new API calls');
        await fixture.page.evaluate(() => window.fixtureSetUser(true));
        assert.match(await fixture.status.textContent(), /Regenerate this preview/);
        assert.deepEqual(fixture.errors, []);
        assert.deepEqual(fixture.unexpected, []);
      } finally { await fixture.context.close(); }
    }
  } finally { await browser.close(); }
});
