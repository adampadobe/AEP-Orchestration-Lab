const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { chromium } = require('playwright');

test('optional shared actions are inert until explicitly invoked and isolate sandbox/profile results', async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1100, height: 900 } });
    await page.route('https://fixture.invalid/**', route => route.fulfill({
      contentType: 'text/html', body: '<html><body><label><input id="aepDemoActionsEnabledToggle" type="checkbox">Demo actions</label></body></html>',
    }));
    await page.goto('https://fixture.invalid/');
    const root = path.join(__dirname, '..', 'web', 'profile-viewer', 'shared');
    await page.addStyleTag({ content: fs.readFileSync(path.join(root, 'demo-actions.css'), 'utf8') });
    await page.addScriptTag({ content: fs.readFileSync(path.join(root, 'demo-actions.js'), 'utf8') });
    await page.evaluate(() => {
      window.sandbox = 'one'; window.profile = 'A'; window.calls = [];
      window.AepGlobalSandbox = { getSandboxName: () => window.sandbox };
      window.DemoActions.init({ prefix: 'fixture' });
      window.DemoActions.register({
        id: 'fixture', label: 'Customer scenario', getContextKey: () => window.profile,
        actions: [
          { id: 'read', label: 'Read state', run: async () => {
            window.calls.push('read'); return { message: 'State read. No event sent.' };
          } },
          { id: 'blocked', label: 'Gated event', getAvailability: () => ({ enabled: false, reason: 'Load a test profile first.' }),
            run: async () => window.calls.push('blocked') },
          { id: 'event', label: 'Explicit event', once: true, run: async () => {
            window.calls.push('event');
            await new Promise(resolve => { window.release = resolve; });
            return { message: 'Accepted for old profile; delivery is not verified.' };
          } },
          { id: 'failure', label: 'Uncertain event', once: true, run: async () => {
            window.calls.push('failure'); throw new Error('SDK response was interrupted.');
          } },
        ],
        location: { place: { name: 'Customer place', city: 'Customer city' },
          action: { id: 'location', label: 'Simulate arrival', getAvailability: () => ({
            enabled: false, reason: 'Verify the notification subscription first.',
          }), run: async () => window.calls.push('location') } },
      });
    });
    assert.equal(await page.locator('#aepDemoActionsEnabledToggle').isChecked(), false);
    assert.equal(await page.locator('#aepDemoActionsTrigger').isHidden(), true);
    assert.deepEqual(await page.evaluate(() => window.calls), [], 'Loading/registering does not read, submit, enroll, request permission or geolocate');
    await page.locator('#aepDemoActionsEnabledToggle').check();
    assert.deepEqual(await page.evaluate(() => window.calls), [], 'Enabling changes local UI only');
    assert.equal(await page.getByRole('button', { name: 'Demo actions', exact: true }).count(), 1,
      'Icon-only launcher retains its accessible name');
    assert.equal(await page.locator('#aepDemoActionsTrigger').textContent(), '',
      'Launcher uses an icon rather than a wrapping text label');
    assert.equal(await page.locator('#aepDemoActionsTrigger [data-spectrum-icon="RocketQuickActions"][aria-hidden="true"]').count(), 1,
      'Launcher uses the bundled Spectrum quick-actions icon');
    await page.locator('#aepDemoActionsTrigger').click();
    assert.equal(await page.locator('#aepDemoActionsPanel').isVisible(), true);
    assert.equal(await page.locator('[data-demo-action="blocked"]').isDisabled(), true);
    assert.match(await page.locator('#aepDemoActionsPanel').textContent(), /Load a test profile first/);
    assert.match(await page.locator('#aepDemoActionsPanel').textContent(), /Customer place · Customer city/);
    assert.doesNotMatch(await page.locator('#aepDemoActionsPanel').textContent(), /Coffee|Edinburgh|Rewards/);
    assert.deepEqual(await page.evaluate(() => window.calls), [], 'Opening performs no operation');
    await page.locator('[data-demo-action="read"]').click();
    assert.match(await page.locator('#aepDemoActionsStatus').textContent(), /State read/);
    await page.locator('[data-demo-action="event"]').click();
    await page.evaluate(() => {
      window.profile = 'B';
      window.dispatchEvent(new CustomEvent('aep-profile-drawer-loaded'));
      window.release();
    });
    await page.waitForFunction(() => !document.querySelector('[data-demo-action="read"]').disabled);
    assert.doesNotMatch(await page.locator('#aepDemoActionsStatus').textContent(), /old profile/,
      'Delayed completion cannot be presented as the new profile outcome');
    await page.locator('[data-demo-action="failure"]').click();
    assert.match(await page.locator('#aepDemoActionsStatus').textContent(), /interrupted.*no automatic replay/i);
    assert.equal(await page.locator('[data-demo-action="failure"]').isDisabled(), true);
    await page.evaluate(() => window.DemoActions.refresh());
    assert.equal(await page.locator('[data-demo-action="failure"]').isDisabled(), true, 'Unknown submissions are not replayed by a UI refresh');
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => document.getElementById('aepDemoActionsTrigger').getAttribute('aria-expanded') === 'false');
    assert.equal(await page.evaluate(() => document.activeElement.id), 'aepDemoActionsTrigger');
    await page.evaluate(() => {
      window.sandbox = 'two';
      window.dispatchEvent(new CustomEvent('aep-global-sandbox-change'));
    });
    assert.equal(await page.locator('#aepDemoActionsEnabledToggle').isChecked(), false, 'A different sandbox defaults off');
    await page.evaluate(() => {
      window.sandbox = 'one';
      window.dispatchEvent(new CustomEvent('aep-global-sandbox-change'));
    });
    assert.equal(await page.locator('#aepDemoActionsEnabledToggle').isChecked(), true, 'Explicit preference is restored only for its sandbox');
    for (const width of [1100, 390]) {
      await page.setViewportSize({ width, height: 900 });
      for (const theme of ['', 'dark']) {
        await page.evaluate(theme => document.documentElement.setAttribute('data-aep-theme', theme), theme);
        await page.locator('#aepDemoActionsTrigger').click();
        const bounds = await page.locator('#aepDemoActionsPanel').boundingBox();
        assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= width + 1);
        await page.keyboard.press('Escape');
      }
    }
    await page.locator('#aepDemoActionsEnabledToggle').uncheck();
    assert.equal(await page.locator('#aepDemoActionsTrigger').isHidden(), true);
    assert.deepEqual(await page.evaluate(() => window.calls), ['read', 'event', 'failure']);
    await page.close();
  } finally { await browser.close(); }
});
