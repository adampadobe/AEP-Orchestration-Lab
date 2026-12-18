const assert = require('node:assert/strict');
const { chromium } = require('playwright');

async function main() {
  const { createPreviewServer } = await import('./preview-cp-decisioning.mjs');
  const server = createPreviewServer({ fixtureOnly: true });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = 'http://127.0.0.1:' + server.address().port;
  let browser;
  try {
    browser = await chromium.launch({ headless: true });
    for (const runtime of ['aep-profile-drawer', 'tui-decisioning-drawer']) {
      const context = await browser.newContext();
      const page = await context.newPage();
      const reads = [], errors = [], writes = [], pending = new Set();
      let held, hold, failEvents = false, failAudiences = false, testProfile = true;
      const ecidA = '11111111111111111111111111111111111111';
      const ecidB = '22222222222222222222222222222222222222';
      page.on('pageerror', error => errors.push(error.message));
      function holdNext(path, identifier) {
        let notify;
        const ready = new Promise(resolve => { notify = resolve; });
        hold = { path, identifier, notify };
        return ready;
      }
      await context.route('**/*', async route => {
        const request = route.request(), url = new URL(request.url());
        if (url.origin !== origin) return route.fulfill({ body: '', contentType: 'text/javascript' });
        if (url.pathname === '/__drawer-lifecycle') return route.fulfill({
          contentType: 'text/html',
          body: '<!doctype html><html><head><link rel="stylesheet" href="/profile-viewer/home.css">' +
            '<link rel="stylesheet" href="/profile-viewer/' + runtime + '.css">' +
            '<link rel="stylesheet" href="/profile-viewer/aep-theme.css"></head>' +
            '<body class="home-dashboard-concierge aep-profile-drawer-open"><input id="customerEmail">' +
            '<div id="profileViewerModalMount"></div>' +
            '<script src="/profile-viewer/email-engagement-metrics.js"></script>' +
            '<script src="/profile-viewer/tui-decisioning-attribution.js"></script>' +
            '<script src="/profile-viewer/' + runtime + '.js"></script>' +
            '<script src="/profile-viewer/shared/profile-viewer-modal.js"></script></body></html>',
        });
        if (!url.pathname.startsWith('/api/')) return route.continue();
        if (request.method() !== 'GET') writes.push(url.pathname);
        const identifier = url.searchParams.get('identifier');
        reads.push({ path: url.pathname, identifier, namespace: url.searchParams.get('namespace') });
        const id = identifier || '';
        const payload = url.pathname.endsWith('/consent')
          ? { found: true, firstName: id, email: id.includes('@') ? id :
            id === ecidB ? 'resolved@example.invalid' : null,
            ecid: id.startsWith('a') ? ecidA : ecidB, testProfile }
          : url.pathname.endsWith('/events')
            ? { events: [{ entityId: id + '-event', eventType: 'commerce.purchases',
              eventName: id + ' activity', timestamp: Date.now(), rows: [] }] }
            : url.pathname.endsWith('/audiences')
              ? { realized: [{ segmentId: id + '-audience', name: id + ' audience' }], exited: [] }
              : { targets: [] };
        if (hold && hold.path === url.pathname && hold.identifier === identifier) {
          const current = hold;
          hold = null;
          await new Promise(resolve => {
            held = resolve;
            pending.add(resolve);
            current.notify();
          });
        }
        if (url.pathname.endsWith('/events') && failEvents ||
            url.pathname.endsWith('/audiences') && failAudiences) {
          return route.fulfill({ status: 503, json: { error: 'Fixture unavailable' } });
        }
        return route.fulfill({ json: payload });
      });
      const load = identifier => page.evaluate(id =>
        window.DemoProfileDrawer.loadProfileDataForDrawer(id, { sendApplicationLogin: false }), identifier);
      const current = () => page.evaluate(() => window.DemoProfileDrawer.getCurrentProfileContext());
      const release = () => { const resolve = held; held = null; pending.delete(resolve); resolve(); };
      try {
        await page.goto(origin + '/__drawer-lifecycle');
        await page.evaluate(() => {
          window.__sandbox = 'first';
          window.__namespace = 'crm';
          window.__hidden = false;
          Object.defineProperty(document, 'hidden', { configurable: true, get: () => window.__hidden });
          window.AepGlobalSandbox = {
            getSandboxParam: () => '&sandbox=' + window.__sandbox,
            getSandboxName: () => window.__sandbox,
          };
          window.AepIdentityPicker = { getNamespace: () => window.__namespace };
          window.__polls = new Map();
          let intervalId = 0;
          window.setInterval = (run, ms) => { const id = ++intervalId; window.__polls.set(id, { run, ms }); return id; };
          window.clearInterval = id => window.__polls.delete(id);
          window.DemoProfileDrawer.init({});
        });

        // This is the canonical A -> B regression: A's consent response arrives last.
        let ready = holdNext('/api/profile/consent', 'a@example.invalid');
        await page.evaluate(() => {
          window.__a = window.DemoProfileDrawer.loadProfileDataForDrawer('a@example.invalid');
        });
        await ready;
        assert.equal(await current(), null, 'A pending lookup cannot authorise selected-profile actions');
        assert.equal(await load('b@example.invalid'), true);
        release();
        assert.equal(await page.evaluate(() => window.__a), false);
        assert.equal((await current()).identifier, 'b@example.invalid');
        assert.equal(await page.locator('#profileDrawerEmail').textContent(), 'b@example.invalid');
        assert.equal((await current()).ecid, ecidB);
        assert.equal((await current()).testProfile, true);

        await load(ecidB);
        assert.deepEqual(await current(), {
          identifier: ecidB, namespace: 'ecid', sandbox: 'first',
          email: 'resolved@example.invalid', ecid: ecidB, testProfile: true,
        }, 'Non-email lookup exposes only the authoritative resolved profile email');
        await load('b@example.invalid');

        await page.evaluate(() => window.DemoProfileDrawer.refreshBrowserEcidFromAlloy({
          ecid: '99999999999999999999999999999999999999', force: true, skipEvents: true,
        }));
        assert.equal((await current()).ecid, ecidB);
        assert.equal(await page.locator('#profileDrawerDesktopId').textContent(), ecidB);

        ready = holdNext('/api/profile/consent', 'b@example.invalid');
        const before = reads.filter(read => read.path.endsWith('/consent')).length;
        await page.evaluate(() => {
          window.__messages = [];
          window.__dedupA = window.DemoProfileDrawer.loadProfileDataForDrawer('b@example.invalid', {
            onUserMessage: text => window.__messages.push('first:' + text),
          });
          window.__dedupB = window.DemoProfileDrawer.loadProfileDataForDrawer('b@example.invalid', {
            onUserMessage: text => window.__messages.push('second:' + text),
          });
        });
        await ready;
        assert.equal(await current(), null);
        release();
        assert.deepEqual(await page.evaluate(() => Promise.all([window.__dedupA, window.__dedupB])), [true, true]);
        assert.equal(reads.filter(read => read.path.endsWith('/consent')).length - before, 1);
        assert.equal(await page.evaluate(() => window.__messages.length), 2);

        for (const [path, method] of [['events', 'refreshDrawerEventsForLoadedProfile'],
          ['audiences', 'refreshDrawerAudiencesForIdentity']]) {
          ready = holdNext('/api/profile/' + path, 'b@example.invalid');
          const beforeReads = reads.filter(read => read.path.endsWith('/' + path)).length;
          await page.evaluate(method => {
            const api = window.DemoProfileDrawer;
            window.__dedupA = api[method]('b@example.invalid', 'email');
            window.__dedupB = api[method]('b@example.invalid', 'email');
          }, method);
          await ready;
          release();
          await page.evaluate(() => Promise.all([window.__dedupA, window.__dedupB]));
          assert.equal(reads.filter(read => read.path.endsWith('/' + path)).length - beforeReads, 1,
            'Concurrent ' + path + ' reads share one in-flight request');
        }

        // Late activity and audience responses cannot patch another selected profile.
        for (const [path, method] of [['events', 'refreshDrawerEventsForLoadedProfile'],
          ['audiences', 'refreshDrawerAudiencesForIdentity']]) {
          ready = holdNext('/api/profile/' + path, 'b@example.invalid');
          await page.evaluate(method => {
            const api = window.DemoProfileDrawer;
            window.__late = api[method]('b@example.invalid', 'email');
          }, method);
          await ready;
          await load('a@example.invalid');
          release();
          await page.evaluate(() => window.__late);
          const snapshot = await page.evaluate(() => window.DemoProfileDrawer.getLastProfile());
          assert.equal(snapshot.email, 'a@example.invalid');
          assert.equal(snapshot.events[0].entityId, 'a@example.invalid-event');
          assert.equal(snapshot.audiences.realized[0].segmentId, 'a@example.invalid-audience');
          await load('b@example.invalid');
        }

        const lastGood = await page.evaluate(() => window.DemoProfileDrawer.getLastProfile());
        failEvents = true;
        failAudiences = true;
        await page.evaluate(() => Promise.all([
          window.DemoProfileDrawer.refreshDrawerEventsForLoadedProfile(),
          window.DemoProfileDrawer.refreshDrawerAudiencesForIdentity('b@example.invalid', 'email'),
        ]));
        assert.deepEqual(await page.evaluate(() => window.DemoProfileDrawer.getLastProfile()), lastGood);
        assert.match(await page.locator('#profileDrawerStatus').textContent(), /Events refresh failed.*503/);
        assert.match(await page.locator('#profileDrawerStatus').textContent(), /Audiences refresh failed.*503/);
        await load('b@example.invalid');
        assert.deepEqual((await page.evaluate(() => window.DemoProfileDrawer.getLastProfile())).events, lastGood.events,
          'A full refresh failure also preserves last-good activity');
        failEvents = false;
        failAudiences = false;
        await load('b@example.invalid');
        assert.equal(await page.locator('#profileDrawerStatus').isVisible(), false);
        await page.evaluate(() => {
          window.__hidden = true;
          document.dispatchEvent(new Event('visibilitychange'));
        });
        assert.equal(await page.evaluate(() => window.__polls.size), 0);
        const hiddenReads = reads.length;
        await page.evaluate(() => window.dispatchEvent(new Event('focus')));
        assert.equal(reads.length, hiddenReads, 'Hidden focus events do not poll');
        await page.evaluate(() => {
          window.__hidden = false;
          document.body.classList.add('aep-profile-drawer-open');
          document.dispatchEvent(new Event('visibilitychange'));
        });
        await page.waitForFunction(() => window.__polls.size === 1);
        assert.deepEqual(await page.evaluate(() => [...window.__polls.values()].map(poll => poll.ms)), [5000],
          'Ordinary demos do not inherit unconditional one-second polling');
        await page.waitForFunction(() => window.DemoProfileDrawer.getLastProfile()?.events?.length === 1);

        ready = holdNext('/api/profile/events', 'b@example.invalid');
        await page.evaluate(() => {
          window.__late = window.DemoProfileDrawer.refreshDrawerEventsForLoadedProfile();
        });
        await ready;
        await page.evaluate(() => {
          window.__sandbox = 'second';
          window.dispatchEvent(new Event('aep-global-sandbox-change'));
        });
        release();
        await page.evaluate(() => window.__late);
        assert.equal(await current(), null);
        assert.equal(await page.evaluate(() => window.DemoProfileDrawer.getLastProfile()), null);

        ready = holdNext('/api/profile/consent', 'a@example.invalid');
        await page.evaluate(() => {
          window.__late = window.DemoProfileDrawer.loadProfileDataForDrawer('a@example.invalid');
        });
        await ready;
        await page.evaluate(() => { window.__sandbox = 'third'; });
        release();
        assert.equal(await page.evaluate(() => window.__late), false,
          'A changed sandbox rejects responses even before a shared change event arrives');
        assert.equal(await current(), null);

        ready = holdNext('/api/profile/consent', 'ambiguous-id');
        await page.evaluate(() => {
          window.__late = window.DemoProfileDrawer.loadProfileDataForDrawer('ambiguous-id');
        });
        await ready;
        await page.evaluate(() => { window.__namespace = 'loyalty'; });
        release();
        assert.equal(await page.evaluate(() => window.__late), false);
        assert.equal(await current(), null);
        ready = holdNext('/api/profile/consent', 'a@example.invalid');
        await page.evaluate(() => {
          window.__late = window.DemoProfileDrawer.loadProfileDataForDrawer('a@example.invalid');
        });
        await ready;
        await page.evaluate(() => window.dispatchEvent(new Event('aep-demo-visitor-reset-start')));
        release();
        assert.equal(await page.evaluate(() => window.__late), false);
        assert.equal(await page.evaluate(() => window.DemoProfileDrawer.getLastProfile()), null,
          'A delayed lookup cannot restore a visitor after reset');
        await page.evaluate(() => window.DemoProfileDrawer.loadProfileDataForDrawer('441234567890', {
          namespace: 'phone', sendApplicationLogin: false,
        }));
        assert.equal((await current()).namespace, 'phone',
          'Explicit full-bar namespace overrides legacy email/ECID shape inference');
        assert.equal((await current()).email, null, 'A non-email identifier never becomes a synthetic email');
        assert.ok(reads.some(read => read.identifier === '441234567890' && read.namespace === 'phone'));
        await Promise.all([
          page.waitForResponse(response => response.url().includes('/api/profile/consent')),
          page.locator('.aep-profile-drawer-refresh-btn').dispatchEvent('click'),
        ]);
        await page.waitForFunction(() => window.DemoProfileDrawer.getCurrentProfileContext()?.namespace === 'phone');
        assert.ok(reads.filter(read => read.identifier === '441234567890').every(read => read.namespace === 'phone'),
          'Common refresh retains the selected explicit namespace');
        testProfile = false;
        await load('b@example.invalid');
        assert.equal((await current()).testProfile, false);
        testProfile = undefined;
        await load('b@example.invalid');
        assert.equal((await current()).testProfile, null, 'Absent test-profile proof never becomes permission');
        testProfile = true;
        await load('b@example.invalid');
        await page.addScriptTag({ url: origin + '/profile-viewer/tui-profile-hero.js' });
        assert.equal(await page.locator('#tuiPhEmail').textContent(), 'b@example.invalid',
          'The shared hero works without a private Decisioning model');
        const originalApi = await page.evaluate(() => {
          window.__originalApi = window.DemoProfileDrawer;
          return true;
        });
        await page.addScriptTag({ url: origin + '/profile-viewer/aep-profile-drawer.js' });
        assert.equal(await page.evaluate(() => window.DemoProfileDrawer === window.__originalApi), originalApi);
        await page.evaluate(() => window.dispatchEvent(new Event('aep-demo-visitor-reset-start')));
        assert.equal(await current(), null);
        await page.waitForFunction(() => document.getElementById('tuiPhEmail').textContent === 'Not loaded');
        assert.deepEqual(errors, [], runtime + ': browser errors');
        assert.deepEqual(writes, [], 'Drawer lifecycle tests must never mutate a backend');
      } finally {
        for (const resolve of pending) resolve();
        await context.close();
      }
    }
    console.log('Shared drawer lifecycle passed: stale profile/events/audiences, environment/reset guards, deduplication, errors, polling, safe context and generic hero.');
  } finally {
    if (browser) await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
