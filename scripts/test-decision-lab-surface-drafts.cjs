const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium } = require('playwright');

test('surface drafts persist, import and report publish failures', async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.setContent(`
      <input id="edgeConfigId"><input id="cdLabLaunchUrl">
      <input id="cdLabTagsProperty"><input id="cdLabTargetPageUrl">
      <select id="cdLabEdgeMode"><option value="surfaces">Surfaces</option></select>
      <div id="cdLabPlacementsList"></div><div id="cdLabLaunchPreview"></div>
      <p id="cdLabPlacementSaveStatus"></p><p id="cdLabSaveStatus"></p>
      <p id="cdLabPublishStatus"></p><p id="cdLabPlacementKeyMsg"></p>
      <button id="cdLabImportTagsBtn"></button><button id="cdLabPublishLaunchBtn"></button>
      <button id="cdLabApplyLaunchBtn"></button>
    `);
    await page.evaluate(() => {
      window.AepGlobalSandbox = { getSandboxName: () => 'fixture-sandbox' };
      window.confirm = () => true;
      window.__record = {
        datastreamId: 'fixture-datastream', launchScriptUrl: 'https://example.invalid/launch.js',
        tagsPropertyRef: 'fixture-property', targetPageUrl: 'https://example.invalid/demo',
        placements: [{ key: 'custom', fragment: 'custom-slot', label: 'Custom', type: 'contentCard' }],
      };
      window.__saveFails = false;
      window.__publishCalls = 0;
      window.__applyCalls = 0;
      window.__publishSucceeds = false;
      window.__deferSave = false;
      window.CdLabConfigApi = {
        fetchDecisionLabConfig: async () => ({ ok: true, record: structuredClone(window.__record) }),
        saveDecisionLabConfig: async patch => {
          if (window.__saveFails) return { ok: false, error: 'Fixture save failure' };
          if (window.__deferSave) await new Promise(resolve => { window.__releaseSave = resolve; });
          Object.assign(window.__record, structuredClone(patch));
          return { ok: true, record: structuredClone(window.__record) };
        },
        labAuthFetch: async url => {
          if (url.includes('apply-launch-rule')) window.__applyCalls++;
          if (url.includes('preview-launch-rule')) return { ok: true, status: 200, json: async () => ({
            ok: true, target: { host: 'example.invalid', path: '/demo' },
            currentSurfaces: ['web://example.invalid/demo#ContentCardContainerLoyalty', 'web://example.invalid/other#ignored'],
            diff: {},
          }) };
          return { ok: true, json: async () => ({ items: [] }) };
        },
      };
      window.fetch = async () => {
        window.__publishCalls++;
        if (window.__publishSucceeds) return { ok: true, status: 200, json: async () => ({
          ok: true, publishedToEnvironment: true,
          publish: { ok: true, environment: { name: 'Development' }, build: { buildId: 'BLD1', status: 'succeeded' } },
        }) };
        return { ok: true, status: 200, json: async () => ({
          ok: true, publishedToEnvironment: false,
          publish: { ok: false, step: 'buildFailed', error: 'Fixture build failed', build: { status: 'failed' } },
        }) };
      };
    });
    await page.addScriptTag({ path: path.resolve('web/profile-viewer/content-decision-live-edge-ui.js') });
    await page.evaluate(() => window.CdLabUi.bootstrapAfterAuth());

    await page.locator('.cd-lab-placement-label').fill('Edited');
    await page.waitForFunction(() => document.getElementById('cdLabPlacementSaveStatus').textContent.includes('saved to Firebase'));
    assert.equal(await page.evaluate(() => window.__record.placements[0].type), 'contentCard');
    await page.evaluate(() => window.CdLabUi.fetchConfigFromFirebase());
    assert.equal(await page.locator('.cd-lab-placement-label').inputValue(), 'Edited');
    assert.equal(await page.locator('.cd-lab-placement-type').inputValue(), 'contentCard');

    await page.locator('#cdLabImportTagsBtn').click();
    await page.waitForFunction(() => window.__record.placements.length === 2);
    const placements = await page.evaluate(() => window.__record.placements);
    assert.deepEqual(placements.map(p => p.fragment), ['custom-slot', 'ContentCardContainerLoyalty']);
    assert.equal(placements[1].type, 'contentCard');

    await page.locator('#cdLabPublishLaunchBtn').click();
    await page.waitForFunction(() => document.getElementById('cdLabLaunchPreview').textContent.includes('Fixture build failed'));
    assert.match(await page.locator('#cdLabLaunchPreview').textContent(), /rule was applied.*did not complete/i);
    assert.equal(await page.evaluate(() => window.__record.lastLaunchPublish), undefined);
    assert.equal(await page.evaluate(() => window.__publishCalls), 1);
    await page.evaluate(() => { window.__publishSucceeds = true; });
    await page.locator('#cdLabPublishLaunchBtn').click();
    await page.waitForFunction(() => window.__record.lastLaunchPublish?.buildId === 'BLD1');
    assert.equal(await page.evaluate(() => window.__record.lastLaunchPublish.buildStatus), 'succeeded');
    await page.evaluate(() => { window.__saveFails = true; });
    await page.locator('#cdLabPublishLaunchBtn').click();
    await page.waitForFunction(() => document.getElementById('cdLabLaunchPreview').textContent.includes('Fixture save failure'));
    assert.equal(await page.evaluate(() => window.__publishCalls), 2);

    await page.evaluate(() => { window.__saveFails = false; window.__deferSave = true; });
    await page.locator('#cdLabApplyLaunchBtn').click();
    await page.waitForFunction(() => typeof window.__releaseSave === 'function');
    await page.locator('#cdLabTagsProperty').fill('changed-property');
    await page.evaluate(() => { window.__deferSave = false; window.__releaseSave(); });
    await page.waitForFunction(() => document.getElementById('cdLabLaunchPreview').textContent.includes('changed while saving'));
    assert.equal(await page.evaluate(() => window.__applyCalls), 0);
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
});
