'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { chromium } = require('playwright');
const { PRODUCTS, SOURCES } = require('../functions/releaseNotesProducts');

const root = path.resolve(__dirname, '../web');
const checkedAt = '2026-12-04T10:00:00Z';

function snapshot() {
  const record = (periodId, title, releaseDate = null) => ({
    periodId, period: new Date(periodId + '-01T00:00:00Z').toLocaleString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' }),
    releaseDate, sourceUrl: 'https://experienceleague.adobe.com/en/docs/example',
    sections: [{ title: 'Features', items: [{ title, body: 'Verified feature description.', badge: 'Update', availableOn: releaseDate }] }],
  });
  const products = Object.fromEntries(PRODUCTS.map((meta) => [meta.id, {
    ...meta, releaseNotesUrl: SOURCES[meta.sourceId].experienceLeague,
    status: 'current', lastSuccessAt: checkedAt,
    releases: [record('2026-12', meta.name + ' update', '2026-12-02')],
  }]));
  products.cdp.releases = [record('2026-10', 'October activation update', '2026-10-27')];
  products.ajoJ.releases = [record('2026-11', 'November journey update', '2026-11-16')];
  products.target.releases = [record('2026-12', 'Upcoming Target menu', '2026-12-10'),
    record('2026-11', 'November Target menu', '2026-11-12')];
  products.brandVisibility.releases.push(record('2026-12', 'Second December update', '2026-12-01'));
  return {
    schemaVersion: 3, source: 'experience-league', fetchedAt: checkedAt,
    productOrder: PRODUCTS.map((product) => product.id), products,
    meta: {
      lastRunStatus: 'success', lastAttemptAt: checkedAt, lastSuccessAt: checkedAt,
      lastScheduledAt: checkedAt, nextRefreshAt: '2026-12-05T10:00:00Z', overdue: false,
      sources: Object.fromEntries(Object.keys(SOURCES).map((id) => [id, { status: 'success' }])),
    },
  };
}

async function main() {
  const browser = await chromium.launch({
    headless: true,
    ...(process.env.CHROME_EXECUTABLE_PATH ? { executablePath: process.env.CHROME_EXECUTABLE_PATH } : {}),
  });
  try {
    for (const theme of ['light', 'dark']) {
      const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
      await page.clock.install({ time: new Date(checkedAt) });
      await page.addInitScript((theme) => localStorage.setItem('aepTheme', theme), theme);
      let payload = snapshot();
      let failed = false;
      const errors = [];
      page.on('pageerror', (error) => errors.push(error.message));
      await page.route('**/*', async (route) => {
        const url = new URL(route.request().url());
        if (url.pathname.endsWith('/aep-access-onboarding.js')) {
          return route.fulfill({ contentType: 'application/javascript', body: 'window.AepAccessOnboarding={init:function(){}};' });
        }
        if (url.pathname.endsWith('/aep-lab-sandbox-sync.js')) {
          return route.fulfill({ contentType: 'application/javascript', body: 'window.AepLabSandboxSync={whenReady:Promise.resolve(),getAuthHeaders:function(){return Promise.resolve({});}};' });
        }
        if (url.pathname === '/api/release-notes/summary') {
          return route.fulfill(failed ? { status: 503, json: {} } : { json: payload });
        }
        if (url.hostname !== 'aep.test') return route.abort();
        if (url.pathname.startsWith('/api/')) return route.fulfill({ status: 503, json: {} });
        const file = path.resolve(root, '.' + url.pathname);
        if (!file.startsWith(root + path.sep)) return route.abort();
        try {
          return route.fulfill({
            contentType: { '.html': 'text/html', '.css': 'text/css', '.js': 'application/javascript', '.json': 'application/json' }[path.extname(file)],
            body: await fs.readFile(file),
          });
        } catch (error) {
          if (error.code === 'ENOENT') return route.fulfill({ status: 404, body: '' });
          throw error;
        }
      });
      await page.goto('http://aep.test/profile-viewer/home-new.html');
      await page.evaluate(() => {
        const template = document.getElementById('aepDeferredDashboardShell');
        document.getElementById('aepDashboardMount').replaceWith(template.content.cloneNode(true));
        template.remove();
        window.dispatchEvent(new Event('aep-deferred-dashboard-mounted'));
      });
      const tab = (id) => page.locator(`#homeReleaseTabs [data-product="${id}"]`);
      const refresh = async () => {
        const response = page.waitForResponse('**/api/release-notes/summary?refresh=1');
        await page.locator('#homeReleaseRefresh').click();
        await response;
        await page.waitForFunction(() => !document.getElementById('homeReleaseRefresh').disabled);
      };
      await page.waitForFunction(() => document.getElementById('homeReleasePeriod').textContent === 'December 2026');
      assert.equal(await page.locator('#homeReleaseTabs [role="tab"]').count(), PRODUCTS.length);
      assert.match(await page.locator('#homeReleasePeriodSelect option:checked').innerText(), /December 2026 \(current month\)/);
      assert.match(await page.locator('#homeReleaseProductMeta').innerText(), /Latest known: October 2026/);
      assert.match(await page.locator('#homeReleaseTimestamp').innerText(), /Checked/);
      assert.doesNotMatch(await page.locator('#homeReleaseTimestamp').innerText(), /updated|Live/);
      await tab('brandVisibility').click();
      assert.equal(await page.locator('#homeReleaseGrid article').count(), 2, 'combine daily entries within one month');
      assert.equal(await page.locator('#homeReleaseProductMeta a').getAttribute('href'), SOURCES.brandVisibility.experienceLeague);
      await tab('target').click();
      assert.match(await page.locator('#homeReleaseGrid').innerText(), /Upcoming/);
      assert.match(await page.locator('#homeReleaseGrid').innerText(), /2026-12-10/);
      await page.locator('#homeReleaseExpand').click();
      assert.match(await page.locator('#homeReleaseDrawerSections').innerText(), /Upcoming Target menu/);
      await page.locator('#homeReleaseDrawerClose').click();
      await page.locator('#homeReleasePeriodSelect').selectOption('2026-11');
      await page.locator('#homeReleaseExpand').click();
      assert.match(await page.locator('#homeReleaseDrawerTitle').innerText(), /November 2026/);
      assert.doesNotMatch(await page.locator('#homeReleaseDrawerSections').innerText(), /Upcoming Target/);
      await page.keyboard.press('Escape');
      await page.locator('#homeReleasePeriodSelect').selectOption('june-2026');
      assert.match(await page.locator('#homeReleaseHealth').innerText(), /Archived snapshot/);
      await page.locator('#homeReleasePeriodSelect').selectOption('__live__');
      if (process.env.HOME_RELEASE_SCREENSHOTS) {
        await fs.mkdir(process.env.HOME_RELEASE_SCREENSHOTS, { recursive: true });
        await tab('brandVisibility').click();
        await page.locator('#homeReleasePanel').screenshot({
          path: path.join(process.env.HOME_RELEASE_SCREENSHOTS, `homepage-releases-${theme}.png`),
        });
      }

      payload.meta.lastRunStatus = 'partial';
      payload.meta.sources.cja.status = 'failed';
      payload.meta.overdue = true;
      payload.products.cja.status = 'unavailable';
      payload.products.cja.releases = [];
      await refresh();
      assert.match(await page.locator('#homeReleaseHealth').innerText(), /Refresh overdue.*Some sources failed: cja/);
      await tab('cja').click();
      assert.match(await tab('cja').innerText(), /\?/);
      assert.match(await page.locator('#homeReleaseFootNote').innerText(), /Count unavailable/);
      assert.match(await page.locator('#homeReleaseProductMeta').innerText(), /Source unavailable/);

      await tab('target').click();
      failed = true;
      await page.clock.runFor(30 * 60 * 1000);
      await page.waitForFunction(() => !document.getElementById('homeReleaseAlert').hidden);
      assert.match(await page.locator('#homeReleaseGrid').innerText(), /Upcoming Target menu/);
      assert.match(await page.locator('#homeReleaseAlert').innerText(), /retaining previously displayed/);
      failed = false;
      payload = snapshot();
      await page.clock.setSystemTime(new Date('2027-01-01T00:01:00Z'));
      await refresh();
      assert.equal(await page.locator('#homeReleasePeriod').textContent(), 'January 2027');
      assert.match(await page.locator('#homeReleaseProductMeta').innerText(), /Latest known: December 2026/);
      assert.doesNotMatch(await page.locator('#homeReleaseGrid .home-release-status-badge').innerText(), /Upcoming/);

      for (const width of [1280, 375]) {
        await page.setViewportSize({ width, height: 900 });
        const bounds = await page.locator('#homeReleasePanel').evaluate((panel) => ({
          scroll: panel.scrollWidth, width: panel.clientWidth, right: panel.getBoundingClientRect().right,
          overflowing: [...panel.querySelectorAll('*')].filter((el) => el.getBoundingClientRect().right > panel.getBoundingClientRect().right)
            .slice(0, 6).map((el) => ({ class: el.className, width: el.getBoundingClientRect().width })),
        }));
        assert.ok(bounds.scroll <= bounds.width && bounds.right <= width,
          `release panel fits ${theme} at ${width}px: ${JSON.stringify(bounds)}`);
      }
      assert.deepEqual(errors, [], 'no homepage JavaScript errors');
      await page.close();
    }
    console.log('Home release-summary browser checks passed');
  } finally {
    await browser.close();
  }
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
