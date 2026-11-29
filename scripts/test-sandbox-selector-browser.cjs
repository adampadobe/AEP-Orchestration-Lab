'use strict';

const assert = require('node:assert/strict');
const path = require('node:path');
const { test } = require('node:test');
const { chromium } = require('playwright');

test('sandbox selector falls back safely and preserves the selected sandbox', async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    let proxyCalls = 0;
    let fallbackCalls = 0;
    await page.route('http://aep.test/**', async (route) => {
      const url = new URL(route.request().url());
      if (url.pathname === '/api/aep') {
        proxyCalls++;
        return route.fulfill({ contentType: 'application/json', body: '{}' });
      }
      if (url.pathname === '/api/sandboxes') {
        fallbackCalls++;
        return route.fulfill({
          contentType: 'application/json',
          body: JSON.stringify({ sandboxes: [{ name: 'selected', title: 'Selected' }, { name: 'other', title: 'Other' }] }),
        });
      }
      return route.fulfill({ contentType: 'text/html', body: '<select id="sandboxSelect"><option>Loading sandboxes</option></select>' });
    });
    await page.goto('http://aep.test/');
    await page.evaluate(() => localStorage.setItem('aepGlobalSandboxName', 'selected'));
    await page.addScriptTag({ path: path.join(__dirname, '../web/profile-viewer/aep-global-sandbox.js') });
    await page.evaluate(() => window.AepGlobalSandbox.loadSandboxesIntoSelect(document.getElementById('sandboxSelect')));
    assert.equal(await page.locator('#sandboxSelect').inputValue(), 'selected');
    assert.equal(await page.locator('#sandboxSelect option[value="other"]').count(), 1);
    assert.equal(proxyCalls, 1);
    assert.equal(fallbackCalls, 1);
    assert.equal(await page.evaluate(() => localStorage.getItem('aepGlobalSandboxName')), 'selected');

    await page.unroute('http://aep.test/**');
    await page.route('http://aep.test/**', route =>
      route.fulfill({ contentType: 'application/json', body: '{}' }));
    await page.evaluate(() => window.AepGlobalSandbox.loadSandboxesIntoSelect(document.getElementById('sandboxSelect')));
    assert.match(await page.locator('#sandboxSelect').innerText(), /Failed to load sandboxes/);
    assert.equal(await page.evaluate(() => localStorage.getItem('aepGlobalSandboxName')), 'selected');
  } finally {
    await browser.close();
  }
});
