'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const http = require('node:http');
const path = require('node:path');
const { chromium } = require('playwright');

const root = path.resolve(__dirname, '../web');
const screenshotPages = new Set(['sky-demo.html', 'etihad-demo.html', 'riyadh-air-demo.html',
  'social/linkedin.html', 'etihad-mobile-demo.html', 'fnb-demo.html', 'call-center-demo.html', 'vuse-italia-demo.html',
  'lloyds-loyalty-demo.html', 'jet2-loyalty-demo.html', 'qatar-loyalty-demo.html', 'cp-decisioning-demo.html',
  'call-centre-demo-v1.html', 'demos/llm-demo/llm-demo.html']);

async function notificationGuards(page) {
  const result = await page.evaluate(async () => {
    const drawer = window.DemoProfileDrawer;
    const previous = drawer.getCurrentProfileContext;
    const sandbox = window.AepGlobalSandbox.getSandboxName();
    const ecid = '1'.repeat(38);
    let context = null;
    drawer.getCurrentProfileContext = () => context;
    const errors = [];
    async function attempt(alloy) {
      try {
        await window.envBar.guardWebPushSubscription(alloy);
        return true;
      } catch (error) {
        errors.push(error.message);
        return false;
      }
    }
    try {
      const noProfile = await attempt(async () => ({ identity: { ECID: ecid } }));
      context = { sandbox, ecid, testProfile: false };
      const ordinaryProfile = await attempt(async () => ({ identity: { ECID: ecid } }));
      context = { sandbox, ecid, testProfile: true };
      const wrongVisitor = await attempt(async () => ({ identity: { ECID: '2'.repeat(38) } }));
      const changedSandbox = await attempt(async () => {
        context = { ...context, sandbox: 'another-sandbox' };
        return { identity: { ECID: ecid } };
      });
      context = { sandbox, ecid, testProfile: true };
      const currentVisitor = await attempt(async () => ({ identity: { ECID: ecid } }));
      return { noProfile, ordinaryProfile, wrongVisitor, changedSandbox, currentVisitor, errors };
    } finally {
      drawer.getCurrentProfileContext = previous;
    }
  });
  assert.deepEqual([result.noProfile, result.ordinaryProfile, result.wrongVisitor, result.changedSandbox],
    [false, false, false, false], 'Notification subscription rejects missing/non-test/stale/mismatched visitors');
  assert(result.currentVisitor, 'A current test profile matching the SDK can register');
  assert.equal(result.errors.length, 4, 'Rejected notification actions surface explicit errors');
}

async function customerNamespaceLookup(page) {
  const events = [];
  page.on('request', (request) => {
    if (new URL(request.url()).pathname === '/api/events/generator' && request.method() === 'POST') {
      events.push(request.postDataJSON());
    }
  });
  await page.evaluate(() => {
    const drawer = window.AepProfileDrawer;
    let context = null;
    window.__namespaceLookups = [];
    window.__namespaceMissingEmail = false;
    drawer.getCurrentProfileContext = () => context;
    drawer.loadProfileDataForDrawer = async (identifier, options) => {
      window.__namespaceLookups.push({ identifier, namespace: options.namespace });
      context = {
        identifier, namespace: options.namespace,
        sandbox: window.AepGlobalSandbox.getSandboxName(),
        ecid: '1'.repeat(38), testProfile: true,
        email: window.__namespaceMissingEmail ? null : 'resolved-profile@example.test',
      };
      document.getElementById('infoEcid').textContent = context.ecid;
      return { ok: true, found: true };
    };
    window.alloy = async () => ({ identity: { ECID: '1'.repeat(38) } });
    const namespace = document.getElementById(window.envBar.getConfig().prefix + 'Ns');
    namespace.value = 'ecid';
    namespace.dispatchEvent(new Event('change', { bubbles: true }));
    document.getElementById('customerEmail').value = '1'.repeat(38);
    window.EnvBarCompact.openOverlay({ force: true });
  });
  await page.locator('#queryProfileBtn').click();
  await page.waitForFunction(() => window.__namespaceLookups.length >= 1 &&
    !document.getElementById('queryProfileBtn').disabled);
  assert.equal(events.length, 1, 'Loaded non-email identity sends one customer login event');
  assert.equal(events[0].email, 'resolved-profile@example.test', 'Customer events use resolved email, never the ECID input');
  assert.deepEqual(await page.evaluate(() => window.__namespaceLookups[0]),
    { identifier: '1'.repeat(38), namespace: 'ecid' });
  await page.evaluate(() => {
    window.__namespaceMissingEmail = true;
    const namespace = document.getElementById(window.envBar.getConfig().prefix + 'Ns');
    namespace.value = 'phone';
    namespace.dispatchEvent(new Event('change', { bubbles: true }));
    document.getElementById('customerEmail').value = '+441234567890';
  });
  await page.locator('#queryProfileBtn').click();
  await page.waitForFunction(() => window.__namespaceLookups.some((lookup) => lookup.namespace === 'phone') &&
    !document.getElementById('queryProfileBtn').disabled);
  assert.equal(events.length, 1, 'No synthetic email or login event when lookup has no email');
}

async function consumers(dir) {
  const files = [];
  for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules') continue;
    const filename = path.join(dir, entry.name);
    if (entry.isDirectory()) files.push(...await consumers(filename));
    else if (entry.name.endsWith('.html') && /<script[^>]*src=["'][^"']*shared\/env-bar\.js/.test(await fs.readFile(filename, 'utf8'))) files.push(filename);
  }
  return files;
}

async function main() {
  const manifest = JSON.parse(await fs.readFile(path.join(root, 'profile-viewer/shared/env-bar-versions.json'), 'utf8'));
  const files = await consumers(path.join(root, 'profile-viewer'));
  assert(files.length >= 58, 'Do not silently remove consumers from the shared contract');
  const selectedFiles = process.env.ENV_BAR_ONLY
    ? files.filter((filename) => path.relative(path.join(root, 'profile-viewer'), filename) === process.env.ENV_BAR_ONLY)
    : files;
  assert(selectedFiles.length, 'Requested consumer exists');
  const server = http.createServer(async (req, res) => {
    const filename = path.resolve(root, '.' + decodeURIComponent(new URL(req.url, 'http://fixture').pathname));
    if (!filename.startsWith(root + path.sep)) { res.writeHead(403).end(); return; }
    try {
      const body = await fs.readFile(filename);
      const type = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml' }[path.extname(filename)];
      res.writeHead(200, { 'Content-Type': type || 'application/octet-stream' }).end(body);
    } catch (error) {
      const missing = error.code === 'ENOENT' || error.code === 'ENOTDIR';
      if (!missing) console.error(error);
      res.writeHead(missing ? 404 : 500).end();
    }
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const origin = 'http://127.0.0.1:' + server.address().port;
  let browser;
  try {
    browser = await chromium.launch({ headless: true });
    for (const filename of selectedFiles) {
      const relative = path.relative(path.join(root, 'profile-viewer'), filename).split(path.sep).join('/');
      const source = await fs.readFile(filename, 'utf8');
      for (const prerequisite of ['firebase-database-config.js', 'firebase-app-compat.js',
        'firebase-auth-compat.js', 'aep-global-sandbox.js', 'aep-lab-sandbox-sync.js']) {
        assert(source.includes(prerequisite), relative + ': shared authentication prerequisite ' + prerequisite);
      }
      const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
      await context.route('**/*', async (route) => {
        const url = new URL(route.request().url());
        if (url.origin !== origin) { await route.fulfill({ contentType: 'text/javascript', body: '' }); return; }
        if (!url.pathname.startsWith('/api/')) { await route.continue(); return; }
        let data = {};
        if (url.pathname === '/api/env-bar-config') data = { ok: true, found: false, config: null };
        else if (url.pathname === '/api/aep' || url.pathname === '/api/sandboxes') data = { sandboxes: [{ name: 'apalmer', title: 'apalmer' }] };
        else if (url.pathname === '/api/events/generator-targets') data = { targets: [{ id: 'lab-event-tool-edge', label: 'Lab Event tool Edge', transport: 'edge', dataStreamId: 'fixture-datastream' }] };
        else if (url.pathname === '/api/tags/reactor') data = { data: [] };
        else if (url.pathname === '/api/lab/user-sandbox-data') data = { keys: {} };
        await route.fulfill({ json: data });
      });
      await context.addInitScript(() => {
        localStorage.setItem('aepGlobalSandboxName', 'apalmer');
        window.firebase = { apps: [{}], auth: () => ({
          currentUser: null, onAuthStateChanged(fn) { fn(null); }, onIdTokenChanged() {},
          signInAnonymously: async () => ({ user: null }),
        }) };
      });
      const page = await context.newPage();
      const pageErrors = [];
      page.on('pageerror', (error) => pageErrors.push(error.message));
      try {
        await page.goto(origin + '/profile-viewer/' + relative, { waitUntil: 'domcontentloaded' });
        await page.waitForFunction(() => window.envBar && window.envBarConfig, null, { timeout: 10000 });
        await page.evaluate(() => window.envBar.ready());
        const config = await page.evaluate(() => window.envBar.getConfig());
        assert(config.prefix, relative + ': retained demo prefix');
        assert.equal(await page.evaluate(() => window.envBar.MANIFEST_VERSION), manifest.manifestVersion, relative);
        assert.equal(await page.locator('script[src*="shared/env-bar.js"]').count(), 1, relative + ': one loader');
        const mode = config.mode;
        assert(['shell', 'journey'].includes(mode), relative + ': no reduced control inventory');
        assert.equal(config.variant, 'spectrum', relative + ': one canonical layout');
        assert.equal(await page.locator('#aepLabNewVisitorBtn').count(), 1, relative + ': shared visitor reset action');
        assert.equal(await page.evaluate(() => typeof window.AepDemoVisitorReset.reset), 'function', relative + ': one shared reset controller');
        assert.equal(await page.evaluate(() => typeof window.AepDemoVisitorAdapters.register), 'function', relative + ': cross-demo visitor cleanup loaded');
        assert.equal(await page.evaluate(() => typeof window.envBar.resetVisitor), 'function', relative + ': reset API');
        for (const id of ['aepDemoEnvSection', 'aepDemoProfileSection', 'aepDemoProfileActions',
          'aepDemoExtensions', 'customerEmail', 'queryProfileBtn', 'infoEcid', 'generatorTarget',
          'siteCloneBcEnabledToggle', 'siteCloneDecisioningEnabledToggle', 'aepDemoActionsEnabledToggle', 'aepDemoRegisterPushBtn',
          'aepDemoCreateProfileBtn']) {
          assert.equal(await page.locator('[id="' + id + '"]').count(), 1, relative + ': one ' + id);
        }
        assert.equal(await page.locator('#aepDemoProfileActions #queryProfileBtn').count(), 1, relative + ': shared lookup ownership');
        assert.equal(await page.locator('#aepDemoProfileActions #aepDemoCreateProfileBtn').count(), 1, relative + ': shared generation ownership');
        assert.equal(await page.locator('script[src*="tui-decisioning-drawer.js"]').count(), 0, relative + ': no copied drawer');
        assert.equal(await page.locator('script[src*="aep-profile-drawer.js"]').count(), 1, relative + ': one canonical drawer');
        assert.equal(await page.locator('#siteCloneBcPrefsMount #siteCloneDecisioningPrefsMount').count(), 0,
          relative + ': Decisioning is independent of Brand Concierge');
        const sharedOrder = await page.evaluate(() => {
          const environment = document.getElementById('aepDemoEnvSection');
          const profile = document.getElementById('aepDemoProfileSection');
          const extensions = document.getElementById('aepDemoExtensions');
          return !!(environment.compareDocumentPosition(profile) & Node.DOCUMENT_POSITION_FOLLOWING) &&
            !!(profile.compareDocumentPosition(extensions) & Node.DOCUMENT_POSITION_FOLLOWING);
        });
        assert(sharedOrder, relative + ': common Environment → Profile → Extensions order');
        for (const [object, method] of [['DemoTagsInjection', 'init'], ['AepDemoWebPush', 'promptAndSubscribe'],
          ['DemoProfileGenerator', 'open'], ['DemoActions', 'init'], ['SiteCloneDecisioningBoot', 'boot']]) {
          assert.equal(await page.evaluate(([object, method]) => typeof window[object]?.[method], [object, method]),
            'function', relative + ': operational shared ' + object + ' adapter');
        }
        if (relative === 'sky-demo.html') await notificationGuards(page);
        if (mode === 'shell' || mode === 'journey') {
          assert.equal(await page.locator('#aepDemoEnvSection').count(), 1, relative + ': one shared configuration');
          assert.equal(await page.locator('.lab-env-toolbar').count(), 1, relative + ': one toolbar');
          assert.equal(await page.locator('link[href*="shared/demo-env-bar-spectrum.css"]').count(), 1, relative + ': shared Spectrum styling');
          await page.evaluate(() => window.envBar.ready());
          assert.equal(await page.locator('#aepDemoEnvSection').count(), 1, relative + ': repeat ready is idempotent');
          assert.equal(await page.locator('.lab-env-menu-control button').count(), 1, relative + ': shared menu control');
          assert.equal(await page.evaluate(() => document.body.hasAttribute('data-lab-menu-user-open')), false, relative + ': menu initially closed');
        }
        if (screenshotPages.has(relative)) {
          for (const theme of ['light', 'dark']) {
            for (const width of [1366, 390]) {
              const height = width === 390 ? 844 : 768;
              await page.setViewportSize({ width, height });
              await page.evaluate((value) => {
                document.documentElement.setAttribute('data-aep-theme', value);
                if (window.EnvBarCompact) window.EnvBarCompact.closeOverlay({ force: true });
              }, theme);
              if ((mode === 'shell' || mode === 'journey') && !config.settingsButtonOnly) {
                const toolbar = page.locator('.lab-env-toolbar');
                await toolbar.waitFor({ state: 'visible' });
                const box = await toolbar.boundingBox();
                assert(box.width <= width + 1, relative + ': toolbar fits ' + width + 'px');
                assert(box.height > 0 && box.height < 200, relative + ': compact shared toolbar');
              }
              if (mode === 'shell' || mode === 'journey') {
                await page.waitForFunction(() => {
                  const sidebar = document.querySelector('.dashboard-sidebar');
                  return !sidebar || sidebar.getBoundingClientRect().right <= 1;
                }, null, { timeout: 2000 });
                const sidebar = await page.locator('.dashboard-sidebar').count()
                  ? await page.locator('.dashboard-sidebar').boundingBox() : null;
                assert(sidebar === null || sidebar.x + sidebar.width <= 1, relative + ': closed menu stays offscreen');
                await page.evaluate(() => {
                  window.EnvBarCompact.openOverlay({ force: true });
                  document.querySelector('.lab-env-overlay-panel').scrollTop = 0;
                });
                for (const id of ['customerEmail', 'queryProfileBtn', 'aepDemoCreateProfileBtn', 'aepDemoRegisterPushBtn']) {
                  const control = page.locator('#' + id);
                  await control.waitFor({ state: 'visible' });
                  const bounds = await control.boundingBox();
                  assert(bounds.x >= -1 && bounds.x + bounds.width <= width + 1,
                    relative + ': ' + id + ' fits the ' + theme + ' ' + width + 'px shared panel');
                  if (id !== 'aepDemoRegisterPushBtn') {
                    assert(bounds.y >= -1 && bounds.y + bounds.height <= height + 1,
                      relative + ': ' + id + ' is initially visible without scrolling configuration');
                  }
                }
                await page.evaluate(() => window.EnvBarCompact.closeOverlay({ force: true }));
              }
              if (process.env.ENV_BAR_SCREENSHOTS) {
                await fs.mkdir(process.env.ENV_BAR_SCREENSHOTS, { recursive: true });
                await page.screenshot({ path: path.join(process.env.ENV_BAR_SCREENSHOTS,
                  relative.replace(/[/.]/g, '-') + '-' + theme + '-' + width + '.png'), animations: 'disabled' });
              }
              if (relative === 'riyadh-air-demo.html') {
                await page.evaluate(() => window.EnvBarCompact.openOverlay({ force: true }));
                await page.locator('#aepLabMenuToggleBtn').click();
                assert.equal(await page.evaluate(() => document.body.hasAttribute('data-lab-menu-user-open')), true);
                await page.locator('#aepLabMenuToggleBtn').click();
                assert.equal(await page.evaluate(() => document.body.hasAttribute('data-lab-menu-user-open')), false);
                await page.evaluate(() => window.EnvBarCompact.closeOverlay({ force: true }));
              }
              if (relative === 'vuse-italia-demo.html') {
                const launcher = page.locator('#vusePresenterLauncher');
                const style = await launcher.evaluate((element) => {
                  const css = getComputedStyle(element), box = element.getBoundingClientRect();
                  return { radius: css.borderRadius, width: box.width, height: box.height, x: box.x, right: box.right };
                });
                assert.equal(style.radius, '50%', 'Vuse presenter matches circular midrail controls');
                assert.equal(style.width, style.height);
                assert(style.x >= 0 && style.right <= width, 'Vuse presenter fits viewport');
                assert.equal(await launcher.locator('svg').count(), 1, 'Same presentation icon as Riyadh Air');
              }
            }
          }
        }
        if (relative === 'vuse-italia-demo.html') {
          await page.evaluate(() => {
            window.dispatchEvent(new StorageEvent('storage', {
              key: 'aep-demo-visitor-invalidated-v1',
              newValue: JSON.stringify({ id: 'fixture-other-tab', oldEcid: '1'.repeat(38), orgId: 'fixture' }),
            }));
          });
          await page.locator('#aepLabVisitorResetStatus').waitFor({ state: 'visible' });
          assert.equal(await page.evaluate(() => window.AepDemoVisitorReset.isBlocked()), true);
          assert.equal(await page.locator('iframe:not([inert])').count(), 0, 'Invalidated iframe cannot receive interaction');
          const submitted = await page.evaluate(() => {
            const form = document.createElement('form');
            document.body.appendChild(form);
            const event = new Event('submit', { bubbles: true, cancelable: true });
            form.dispatchEvent(event);
            form.remove();
            return !event.defaultPrevented;
          });
          assert.equal(submitted, false, 'Invalidated visitor cannot submit via keyboard');
          assert.equal(await page.locator('#aepLabVisitorResetStatus button').filter({ hasText: 'Reload demo' }).isVisible(),
            true, 'Reload recovery remains available');
        }
        if (relative === 'fnb-demo.html' || relative === 'call-center-demo.html') {
          await customerNamespaceLookup(page);
        }
        console.log('OK ' + relative + ' (' + mode + ')');
      } catch (error) {
        const diagnostics = await page.evaluate(() => ({
          lookupCalls: window.__namespaceLookups,
          queryDisabled: document.getElementById('queryProfileBtn')?.disabled,
        }));
        throw new Error(relative + ': ' + error.message + '\n' + JSON.stringify({ pageErrors, ...diagnostics }), { cause: error });
      } finally {
        await context.close();
      }
    }
    console.log('Shared environment bar initialized once on ' + selectedFiles.length + ' selected loader consumers; fixture-only desktop/mobile checks passed.');
  } finally {
    if (browser) await browser.close();
    await new Promise((resolve) => server.close(resolve));
  }
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
