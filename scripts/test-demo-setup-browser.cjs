'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { chromium } = require('playwright');

const root = path.join(__dirname, '..', 'web', 'profile-viewer');
const instanceId = 'a121d2db-5a7c-4017-844e-333333333333';
const operationId = 'a121d2db-5a7c-4017-844e-444444444444';
const instance = { instanceId, revision: 1, fingerprint: 'bound-epoch', bindings: { placements: [
  { id: 'hero', channel: 'code', pageUrl: 'https://example.com/exact', location: 'hero-location', format: 'json' },
  { id: 'already-bound', channel: 'web', pageUrl: 'https://example.com/', channelId: operationId },
] },
  presentation: { contractVersion: 1, recipeId: 'decisioning.v1', brand: { name: 'Example' }, scenario: { industry: 'travel', adapter: 'none' } } };

test('shared setup is inert, confirms exact scope, retains uncertainty and clears stale evidence', async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1100, height: 900 } });
    const calls = [];
    let deferReadiness, releaseReadiness, readinessStarted, instanceForRead = instance;
    const readinessWaiting = new Promise((resolve) => { readinessStarted = resolve; });
    const operation = { operationId, instanceId, revision: 1, fingerprint: 'a'.repeat(64), state: 'preview',
      expiresAt: Date.now() + 900000, confirmationPhrase: 'APPLY EXACT SCOPED CHANGES',
      steps: [{ id: 'draft', adapter: 'campaign-draft', params: { name: 'Reviewed' }, reviewed: { payload: { name: 'Reviewed' }, warning: 'Empty draft only.' } }] };
    await page.route('https://fixture.invalid/**', async (route) => {
      const request = route.request();
      if (!request.url().includes('/api/lab/demo-setup')) return route.fulfill({
        contentType: 'text/html', body: '<html><body class="home-dashboard-concierge"><div id="aepDemoExtensions"></div></body></html>',
      });
      const input = request.method() === 'GET' ? Object.fromEntries(new URL(request.url()).searchParams) : request.postDataJSON();
      calls.push(input);
      let payload = { ok: true }, status = 200;
      if (input.action === 'instance') payload.instance = instanceForRead;
      if (input.action === 'preview') payload.operation = { ...operation, steps: input.steps.map((step) => ({
        ...step, reviewed: { payload: step.params, warning: 'Draft only.' },
      })) };
      if (input.action === 'readiness') {
        if (deferReadiness) await new Promise((resolve) => { releaseReadiness = resolve; readinessStarted(); });
        payload.report = { revision: 1, bindingFingerprint: instance.fingerprint, status: 'unknown',
          observedAt: new Date().toISOString(), expiresAt: new Date(Date.now() + 300000).toISOString(),
          capabilities: [{ name: 'browser-sdk', status: 'unknown', detail: 'Not observed.', remediation: 'Inspect the actual page.' }] };
      }
      if (input.action === 'apply') {
        status = 502;
        payload = { ok: false, error: 'Submission uncertain. Do not retry.', operation: { ...operation, state: 'reconciliation-required' } };
      }
      if (input.action === 'status') payload.operation = { ...operation, state: 'reconciliation-required', observations: [], recovery: 'Never replay.' };
      return route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(payload) });
    });
    await page.goto('https://fixture.invalid/');
    for (const file of ['home.css', 'lab-demo-setup.css', 'aep-theme.css']) await page.addStyleTag({ content: fs.readFileSync(path.join(root, file), 'utf8') });
    await page.addScriptTag({ content: fs.readFileSync(path.join(root, 'lab-demo-setup.js'), 'utf8') });
    await page.evaluate(({ instanceId }) => {
      window.currentSandbox = 'one';
      window.setup = LabDemoSetup.mount('#aepDemoExtensions', {
        instanceId, sandbox: () => window.currentSandbox,
        getAuthHeaders: async () => ({ Authorization: 'Bearer fixture-only' }),
      });
    }, { instanceId });
    assert.deepEqual(calls, [], 'Mount does not read, provision, create profiles, reserve identities, send events or evaluate Edge');
    assert.equal(await page.getByRole('button', { name: 'Review selected draft', exact: true }).isDisabled(), true);
    await page.getByRole('button', { name: 'Load scoped instance', exact: true }).click();
    await page.waitForFunction(() => document.querySelector('[role="status"]').textContent.includes('Loaded revision'));
    await page.getByRole('button', { name: 'Check setup (read-only)', exact: true }).click();
    await page.waitForFunction(() => document.querySelector('[role="status"]').textContent.includes('Overall: unknown'));
    assert.equal(calls.filter((call) => call.action === 'readiness').length, 1);
    assert.equal(await page.getByLabel('Exact saved placement').locator('option').count(), 1, 'Bound placements cannot create another channel');
    assert.equal(await page.getByLabel('Saved channel location').inputValue(), 'hero-location');
    assert.equal(await page.getByLabel('Saved channel format').inputValue(), 'json');
    await page.getByLabel('Draft name', { exact: true }).fill('Channel-review');
    await page.getByRole('button', { name: 'Review selected draft', exact: true }).click();
    await page.waitForFunction(() => document.querySelector('pre').textContent.includes('APPLY EXACT'));
    assert.deepEqual(calls.find((call) => call.action === 'preview').steps, [{
      id: 'guided-draft', adapter: 'channel-draft',
      params: { name: 'Channel-review', channel: 'code', url: 'https://example.com/exact', location: 'hero-location', format: 'json' },
    }]);
    await page.getByLabel('Draft type', { exact: true }).selectOption('campaign-draft');
    assert.equal(await page.getByRole('button', { name: 'Apply exactly reviewed changes', exact: true }).isDisabled(), true, 'Changing the guided selection invalidates the old review');
    await page.getByLabel('Draft name', { exact: true }).fill('Reviewed');
    await page.getByRole('button', { name: 'Review selected draft', exact: true }).click();
    await page.waitForFunction(() => document.querySelector('pre').textContent.includes('APPLY EXACT'));
    assert.deepEqual(calls.filter((call) => call.action === 'preview').at(-1).steps, [{
      id: 'guided-draft', adapter: 'campaign-draft', params: { name: 'Reviewed' },
    }]);
    await page.getByRole('button', { name: 'Apply exactly reviewed changes', exact: true }).click();
    assert.equal(calls.filter((call) => call.action === 'apply').length, 0, 'No write before exact confirmation');
    await page.getByLabel('Type the exact confirmation phrase shown in the review').fill(operation.confirmationPhrase);
    await page.getByLabel('I confirm these exact scoped changes', { exact: true }).check();
    await page.getByRole('button', { name: 'Apply exactly reviewed changes', exact: true }).click();
    await page.waitForFunction(() => document.querySelector('[role="status"]').textContent.includes('uncertain'));
    assert.equal(calls.filter((call) => call.action === 'apply').length, 1);
    assert.equal(await page.getByRole('button', { name: 'Apply exactly reviewed changes', exact: true }).isDisabled(), true);
    assert.equal(await page.getByRole('button', { name: 'Review selected draft', exact: true }).isDisabled(), true, 'Uncertain submission cannot mint another guided intent');
    assert.equal(await page.getByLabel('Original operation ID', { exact: false }).inputValue(), operationId);
    await page.getByRole('button', { name: 'Read original operation / recover read-only', exact: true }).click();
    await page.waitForFunction(() => document.querySelector('[role="status"]').textContent.includes('Read-only recovery'));
    assert.equal(calls.filter((call) => call.action === 'apply').length, 1, 'Recovery never replays');
    deferReadiness = true;
    await page.getByRole('button', { name: 'Check setup (read-only)', exact: true }).click();
    await readinessWaiting;
    await page.evaluate(() => { window.currentSandbox = 'two'; window.dispatchEvent(new CustomEvent('aep-global-sandbox-change')); });
    if (releaseReadiness) releaseReadiness();
    await page.waitForFunction(() => document.querySelector('[role="status"]').textContent.includes('Context changed'));
    assert.equal(await page.locator('.lab-demo-setup ul li').count(), 0, 'Stale report is cleared on scope change');
    assert.equal(await page.getByLabel('Private exact-ID bindings JSON (use existing resources)').inputValue(), '{}');
    instanceForRead = { ...instance, bindings: {} };
    await page.getByRole('button', { name: 'Load scoped instance', exact: true }).click();
    await page.waitForFunction(() => document.querySelector('[role="status"]').textContent.includes('Loaded revision'));
    await page.getByLabel('Draft type', { exact: true }).selectOption('channel-draft');
    assert.equal(await page.getByRole('button', { name: 'Review selected draft', exact: true }).isDisabled(), true);
    assert.match(await page.getByRole('region', { name: 'Guided draft setup' }).textContent(), /No applicable unbound saved placement/);
    for (const width of [1100, 390]) {
      await page.setViewportSize({ width, height: 900 });
      for (const theme of ['', 'dark']) {
        await page.evaluate((theme) => document.documentElement.setAttribute('data-aep-theme', theme), theme);
        const bounds = await page.locator('.lab-demo-setup').boundingBox();
        assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= width + 1, 'Shared panel fits both themes/widths');
      }
    }
    assert.ok(calls.every((call) => ['instance', 'readiness', 'preview', 'apply', 'status'].includes(call.action)));
    await page.evaluate(() => window.setup.destroy());
    await page.close();
  } finally { await browser.close(); }
});
