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

async function sdkStatusStates(page, config, relative, theme, viewport) {
  await page.evaluate(({ prefix }) => {
    const fields = document.getElementById(prefix + 'SdkConfigFields');
    const summary = document.getElementById(prefix + 'SdkConfigSummary');
    const details = document.getElementById(prefix + 'SdkConfigSummaryText');
    const message = document.getElementById(prefix + 'Message');
    window.__sdkStatusFixture = {
      alloy: window.alloy, prefs: window.AepLabEnvBarPrefs, guard: window.AepLabTagsInjectGuard,
      session: window.AepLabTagsInjectSession, storage: window.localStorage.getItem('aepLabEnvConfiguredLocal:linkedinArm'),
      fieldsHidden: fields.hidden, summaryHidden: summary.hidden, details: details.textContent,
      message: message && message.textContent, calls: 0,
    };
    window.AepLabEnvBarPrefs = { readMap: () => ({}) };
    window.AepLabTagsInjectSession = { readLabEnvConfiguredLocal: () => false };
    window.AepLabTagsInjectGuard = { isInProgress: () => false };
    localStorage.removeItem('aepLabEnvConfiguredLocal:linkedinArm');
  }, config);
  try {
    for (const [state, expected] of [
      ['initial', 'Web SDK not loaded'], ['selected', 'Configuration saved'],
      ['stored', 'Configuration saved'], ['queue', 'Web SDK not loaded'],
      ['loading', 'Loading Web SDK…'], ['loading-with-library', 'Loading Web SDK…'],
      ['failed', 'Web SDK setup failed'], ['failed-with-library', 'Web SDK setup failed'],
      ['restoring', 'Restoring Web SDK…'], ['loaded', 'Web SDK loaded'],
    ]) {
      await page.evaluate(({ prefix, state }) => {
        const fields = document.getElementById(prefix + 'SdkConfigFields');
        const summary = document.getElementById(prefix + 'SdkConfigSummary');
        const details = document.getElementById(prefix + 'SdkConfigSummaryText');
        const message = document.getElementById(prefix + 'Message');
        window.alloy = undefined;
        if (state === 'queue' || state === 'loaded' || state.endsWith('-with-library')) {
          window.alloy = () => { window.__sdkStatusFixture.calls++; throw new Error('SDK calls are forbidden'); };
          if (state === 'queue') window.alloy.q = [];
        }
        window.AepLabEnvBarPrefs.readMap = (key) => state === 'stored' && /SelectedLaunchScriptBySandbox$/.test(key)
          ? { apalmer: 'https://assets.adobedtm.com/fixture/launch.js' } : {};
        window.AepLabTagsInjectGuard.isInProgress = () => state.startsWith('loading');
        fields.hidden = state === 'restoring';
        summary.hidden = false;
        details.textContent = state === 'selected'
          ? 'SDK configured for apalmer (https://assets.adobedtm.com/fixture/launch.js).' : '';
        if (message) message.textContent = state.startsWith('failed') ? 'Failed to load script: fixture/launch.js' : '';
        window.dispatchEvent(new CustomEvent('aep-demo-tags-ui-state'));
      }, { prefix: config.prefix, state });
      assert.equal(await page.locator('#aepSpectrumTargetSdkBadge').textContent(), expected, state + ' ' +
        JSON.stringify(await page.evaluate(({ prefix }) => ({
          fields: document.getElementById(prefix + 'SdkConfigFields').hidden,
          summary: document.getElementById(prefix + 'SdkConfigSummary').hidden,
        }), config)));
      assert.equal(await page.locator('#aepSpectrumSdkStatus').textContent(), expected, 'Top-strip status matches ' + state);
      assert.equal(await page.locator('#' + config.prefix + 'SdkConfigSummaryStatus').isVisible(), false,
        'Legacy status hook never duplicates the card status');
      assert.equal(await page.locator('#aepSpectrumTargetSdkBadge').getAttribute('class').then((text) =>
        text.includes('spectrum-env-badge--green')), false, 'No state implies verified delivery');
      assert.equal(await page.locator('#aepSpectrumTargetSdkBadge').evaluate((badge) =>
        getComputedStyle(badge).opacity), '1', 'SDK status is readable, not a dimmed capability badge');
      assert((await page.locator('#aepSpectrumTargetSdkMeta').textContent()).includes('Environment:'),
        'Destination/environment remain available');
      if (state === 'loaded') assert.match(await page.locator('#aepSpectrumTargetSdkExplanation').textContent(),
        /Configuration and event delivery are not verified/);
      if (state === 'queue') assert.match(await page.locator('#aepSpectrumTargetSdkExplanation').textContent(), /startup queue/);
      assert.equal(await page.locator('.spectrum-env-info-bar--card > button.spectrum-btn').textContent(),
        'Edit SDK configuration');
      assert(await page.locator('#' + config.prefix + 'SdkConfigInfo').isVisible(), 'Details access retained');
      const fits = await page.locator('.spectrum-env-card--data-collection').evaluate((card) => {
        const outer = card.getBoundingClientRect();
        return Array.from(card.querySelectorAll('.spectrum-env-sdk-panel, .spectrum-env-sdk-panel__meta, .spectrum-btn'))
          .every((element) => {
            if (!element.getClientRects().length) return true;
            const box = element.getBoundingClientRect();
            return box.left >= outer.left && box.right <= outer.right &&
              element.scrollWidth <= element.clientWidth + 1;
          });
      });
      assert(fits, 'SDK status, explanation and edit control fit at ' + viewport.width + 'px');
    }
    if (process.env.ENV_BAR_SCREENSHOTS && relative === 'sky-demo.html' && [1366, 390].includes(viewport.width)) {
      await fs.mkdir(process.env.ENV_BAR_SCREENSHOTS, { recursive: true });
      await page.locator('.spectrum-env-info-bar--card > button.spectrum-btn').scrollIntoViewIfNeeded();
      assert(await page.locator('#aepSpectrumTargetSdkBadge').evaluate((badge) => {
        const box = badge.getBoundingClientRect();
        return badge.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2));
      }), 'Screenshot shows the SDK status without the sticky profile card covering it');
      await page.screenshot({
        path: path.join(process.env.ENV_BAR_SCREENSHOTS, 'sdk-status-' + theme + '-' + viewport.width + '.png'),
        animations: 'disabled',
      });
    }
    assert.equal(await page.evaluate(() => window.__sdkStatusFixture.calls), 0, 'Rendering never calls Alloy');
  } finally {
    await page.evaluate(({ prefix }) => {
      const saved = window.__sdkStatusFixture;
      window.alloy = saved.alloy;
      window.AepLabEnvBarPrefs = saved.prefs;
      window.AepLabTagsInjectGuard = saved.guard;
      window.AepLabTagsInjectSession = saved.session;
      if (saved.storage === null) localStorage.removeItem('aepLabEnvConfiguredLocal:linkedinArm');
      else localStorage.setItem('aepLabEnvConfiguredLocal:linkedinArm', saved.storage);
      document.getElementById(prefix + 'SdkConfigFields').hidden = saved.fieldsHidden;
      document.getElementById(prefix + 'SdkConfigSummary').hidden = saved.summaryHidden;
      document.getElementById(prefix + 'SdkConfigSummaryText').textContent = saved.details;
      const message = document.getElementById(prefix + 'Message');
      if (message) message.textContent = saved.message;
      delete window.__sdkStatusFixture;
      window.dispatchEvent(new CustomEvent('aep-demo-tags-ui-state'));
    }, config);
  }
}

async function sdkStatusFixture(context, origin) {
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  try {
    await page.route('**/sdk-status-fixture', (route) => route.fulfill({
      contentType: 'text/html',
      body: '<!doctype html><html><head><meta charset="utf-8">' +
        ['style.css', 'home.css', 'shared/demo-env-bar.bundle.css', 'shared/demo-env-bar-spectrum.css',
          'shared/env-bar-compact.css', 'aep-theme.css'].map((file) =>
          '<link rel="stylesheet" href="/profile-viewer/' + file + '">').join('') +
        '</head><body class="home-dashboard-concierge"><div class="mod-demo-top-anchor lab-env-top-anchor">' +
        '<div id="fixtureMount" class="mod-demo-id-inner"></div></div></body></html>',
    }));
    await page.goto(origin + '/sdk-status-fixture');
    await page.addScriptTag({ url: origin + '/profile-viewer/shared/demo-env-strip-spectrum.js' });
    await page.evaluate(() => {
      window.envBarConfig = { prefix: 'fixture', storagePrefix: 'fixture' };
      window.DemoEnvStripSpectrum.mountSpectrumShell(document.getElementById('fixtureMount'),
        { prefix: 'fixture', messageId: 'fixtureMessage' });
      document.querySelector('.lab-env-overlay-panel').hidden = false;
      document.getElementById('sandboxSelect').innerHTML = '<option value="apalmer">apalmer</option>';
      document.getElementById('generatorTarget').innerHTML = '<option>Edge — fixture · apalmer</option>';
    });
    await page.addScriptTag({ url: origin + '/profile-viewer/shared/demo-env-bar-spectrum-sync.js' });
    await page.evaluate(() => window.DemoEnvBarSpectrumSync.init({ prefix: 'fixture' }));
    await page.addScriptTag({ url: origin + '/profile-viewer/shared/env-bar-compact.js' });
    await page.evaluate(() => {
      window.EnvBarCompact.init();
      window.EnvBarCompact.openOverlay({ force: true });
    });
    for (const theme of ['light', 'dark']) {
      for (const viewport of [{ width: 1366, height: 900 }, { width: 390, height: 844 },
        { width: 320, height: 568 }]) {
        await page.setViewportSize(viewport);
        await page.evaluate((theme) => {
          document.documentElement.setAttribute('data-aep-theme', theme);
          window.EnvBarCompact.openOverlay({ force: true });
        }, theme);
        await page.waitForFunction((theme) => getComputedStyle(document.body).getPropertyValue('--dash-surface').trim() ===
          (theme === 'dark' ? '#181b21' : '#ffffff'), theme);
        await sdkStatusStates(page, { prefix: 'fixture' }, 'sky-demo.html', theme, viewport);
      }
    }
    assert.deepEqual(errors, [], 'Side-effect-free SDK fixture has no browser errors');
  } finally {
    await page.close();
  }
}

async function sharedLayout(page, config, relative) {
  const unexpectedWrites = [];
  const trackWrites = (request) => {
    if (request.method() === 'POST' && /\/api\/(?:profile\/generate|events\/generator)$/.test(new URL(request.url()).pathname)) {
      unexpectedWrites.push(request.url());
    }
  };
  page.on('request', trackWrites);
  await page.evaluate(() => {
    window.__layoutPermissionPrompts = 0;
    Notification.requestPermission = async () => { window.__layoutPermissionPrompts++; return 'denied'; };
    window.__layoutParents = Array.from(document.querySelectorAll(
      '#aepDemoActionsEnabledToggle, #siteCloneBcEnabledToggle, #siteCloneDecisioningEnabledToggle'))
      .map((element) => [element, element.parentElement]);
  });
  const settle = () => page.evaluate(() => new Promise((resolve) =>
    requestAnimationFrame(() => requestAnimationFrame(resolve))));
  async function features(mask) {
    await page.evaluate((mask) => {
      ['siteCloneBcEnabledToggle', 'siteCloneDecisioningEnabledToggle', 'aepDemoActionsEnabledToggle']
        .forEach((id, index) => {
          const element = document.getElementById(id);
          const enabled = !!(mask & (1 << index));
          if (element.checked === enabled) return;
          element.checked = enabled;
          element.dispatchEvent(new Event('change', { bubbles: true }));
        });
    }, mask);
    await settle();
  }
  try {
    await features(7);
    await page.locator('.bcp-panel-trigger').waitFor({ state: 'visible', timeout: 5000 });
    await page.locator('.dpm-panel-trigger').waitFor({ state: 'visible', timeout: 5000 });
    for (const theme of ['light', 'dark']) {
      for (const viewport of [{ width: 1366, height: 768 }, { width: 390, height: 844 },
        { width: 320, height: 568 }, { width: 844, height: 320 }]) {
        await page.setViewportSize(viewport);
        await page.evaluate((theme) => {
          document.documentElement.setAttribute('data-aep-theme', theme);
          window.EnvBarCompact.closeOverlay({ force: true });
          window.EnvBarCompact.dock();
        }, theme);
        const launcherSizes = await page.evaluate(() =>
          ['.aep-demo-actions-trigger', '.dpm-panel-trigger'].map((selector) => {
            const element = document.querySelector(selector);
            const box = element.getBoundingClientRect();
            return { width: box.width, height: box.height, radius: getComputedStyle(element).borderRadius };
          }));
        assert(launcherSizes[0].width > 0 && launcherSizes[0].width === launcherSizes[0].height,
          relative + ': Demo actions uses a circular icon launcher');
        assert.deepEqual(launcherSizes[0], launcherSizes[1],
          relative + ': Demo actions matches the Decisioning launcher size in ' + theme + ' ' + viewport.width + 'px');
        for (const mask of [0, 1, 2, 3, 4, 5, 6, 7, 0, 7]) {
          await features(mask);
          const controls = await page.evaluate(() => Array.from(document.querySelectorAll('[data-lab-midrail-item]'))
            .flatMap((element) => {
              const trigger = element.querySelector('.bcp-panel-trigger, .dpm-panel-trigger') || element;
              const style = getComputedStyle(trigger), box = trigger.getBoundingClientRect();
              if (!box.width || !box.height || style.visibility === 'hidden' || style.display === 'none') return [];
              return [{ name: element.className, top: box.top, bottom: box.bottom, left: box.left, right: box.right }];
            }).sort((a, b) => a.top - b.top));
          assert(controls.length >= 1, relative + ': settings/fullscreen controls remain available');
          const gaps = [];
          for (let index = 0; index < controls.length; index++) {
            const control = controls[index];
            assert(control.top >= -1 && control.bottom <= viewport.height + 1 &&
              control.left >= -1 && control.right <= viewport.width + 1,
            relative + ': launcher fits ' + JSON.stringify({ mask, viewport, control }));
            if (index) {
              const gap = control.top - controls[index - 1].bottom;
              assert(gap >= 0, relative + ': no overlapping launchers: ' + JSON.stringify(controls));
              gaps.push(gap);
            }
          }
          assert(!gaps.length || Math.max(...gaps) - Math.min(...gaps) < 1,
            relative + ': disabled controls leave no reserved gaps: ' + JSON.stringify(controls));
          for (const [selector, bit] of [['.bcp-panel-anchor', 1], ['.dpm-panel-anchor', 2], ['.aep-demo-actions-trigger', 4]]) {
            assert.equal(controls.some((control) => control.name.split(' ').includes(selector.slice(1))),
              bit === 4 || !!(mask & bit),
              relative + ': customer integrations track their pills; common profile launcher stays reachable');
          }
        }
        await page.evaluate(() => {
          document.documentElement.style.fontSize = '20px';
          const late = document.createElement('button');
          late.id = 'fixtureLateLauncher';
          late.className = 'aep-fullscreen-btn aep-fullscreen-btn--midrail';
          late.textContent = 'Late';
          document.body.append(late);
        });
        await settle();
        const lateFits = await page.locator('#fixtureLateLauncher').evaluate((element) => {
          const box = element.getBoundingClientRect();
          return element.hasAttribute('data-lab-midrail-item') && box.top >= 0 && box.bottom <= innerHeight;
        });
        assert(lateFits, 'Late-mounted launcher joins the stack after text-size changes');
        await page.locator('#fixtureLateLauncher').evaluate((element) => { element.hidden = true; });
        await settle();
        assert.equal(await page.locator('#fixtureLateLauncher').isVisible(), false, 'Native hidden state takes no launcher space');
        await page.locator('#fixtureLateLauncher').evaluate((element) => element.remove());
        await page.evaluate(() => { document.documentElement.style.fontSize = ''; });
        await settle();
        for (const [trigger, panel] of [['.bcp-panel-trigger', '.bcp-panel-shell'],
          ['.dpm-panel-trigger', '.dpm-panel-shell'], ['#aepDemoActionsTrigger', '#aepDemoActionsPanel']]) {
          await page.locator(trigger).click();
          await page.locator(panel).waitFor({ state: 'visible' });
          await page.waitForFunction((selector) => document.querySelector(selector).getAnimations().length === 0, panel);
          await settle();
          const box = await page.locator(panel).boundingBox();
          assert(box.x >= -1 && box.x + box.width <= viewport.width + 1 &&
            box.y >= -1 && box.y + box.height <= viewport.height + 1,
          relative + ': popout stays inside viewport: ' + JSON.stringify({ panel, viewport, box }));
          const launcherLeft = await page.evaluate(() => Math.min(...Array.from(
            document.querySelectorAll('[data-lab-midrail-item]')).flatMap((element) => {
            const button = element.querySelector('.bcp-panel-trigger, .dpm-panel-trigger') || element;
            const box = button.getBoundingClientRect();
            return box.width && getComputedStyle(button).visibility !== 'hidden' ? [box.left] : [];
          })));
          assert(box.x + box.width <= launcherLeft + 1, relative + ': open popout clears every launcher');
          await page.keyboard.press('Escape');
          await page.mouse.click(1, viewport.height - 1);
        }
        await page.evaluate(({ prefix }) => {
          window.EnvBarCompact.undock();
          window.EnvBarCompact.openOverlay({ force: true });
          const summary = document.getElementById(prefix + 'SdkConfigSummary');
          summary.hidden = false;
          document.getElementById(prefix + 'SdkConfigSummaryText').textContent =
            'SDK configured for apalmer (https://assets.adobedtm.com/' + 'a'.repeat(160) + '/launch-development.min.js).';
          document.getElementById('aepSpectrumTargetSdkMeta').textContent =
            'Datastream: ' + 'b'.repeat(120);
        }, config);
        await settle();
        const fit = await page.locator('.spectrum-env-card--data-collection').evaluate((card) => {
          const outer = card.getBoundingClientRect();
          return Array.from(card.querySelectorAll('.spectrum-env-sdk-summary, .spectrum-env-info-bar--card, .spectrum-env-info-bar--card button, .spectrum-env-sdk-panel__meta'))
            .map((element) => {
              const box = element.getBoundingClientRect();
              return { className: element.className, fits: box.left >= outer.left && box.right <= outer.right &&
                box.top >= outer.top && box.bottom <= outer.bottom &&
                element.scrollWidth <= element.clientWidth + 1 };
            });
        });
        assert(fit.length >= 5 && fit.every((item) => item.fits),
          relative + ': SDK URL, status and action fit the ' + viewport.width + 'px card: ' + JSON.stringify(fit));
        const info = page.locator('#' + config.prefix + 'SdkConfigInfo');
        const details = page.locator('#' + config.prefix + 'SdkConfigSummaryText');
        const status = page.locator('#' + config.prefix + 'SdkConfigSummaryStatus');
        const fullString = await details.textContent();
        const dimensions = () => page.locator('.lab-env-overlay-panel').evaluate((menu) => ({
          menu: menu.getBoundingClientRect().height, scroll: menu.scrollHeight,
          summary: menu.querySelector('.spectrum-env-info-bar--card').getBoundingClientRect().height,
        }));
        await settle();
        const compactSize = await dimensions();
        await details.evaluate((element) => { element.textContent = 'SDK configured for apalmer (launch.js).'; });
        await settle();
        assert.deepEqual(await dimensions(), compactSize, 'Long SDK URL does not enlarge the summary or menu');
        const runtimeLoaded = await page.evaluate(() => typeof window.alloy === 'function' && !Array.isArray(window.alloy.q));
        await details.evaluate((element) => { element.textContent = 'SDK configuration unavailable.'; });
        await page.waitForFunction(({ id, expected }) => document.getElementById(id).textContent === expected,
          { id: config.prefix + 'SdkConfigSummaryStatus', expected: runtimeLoaded ? 'Web SDK loaded' : 'Web SDK not loaded' });
        await details.evaluate((element, value) => { element.textContent = value; }, fullString);
        await page.waitForFunction(({ id, expected }) => document.getElementById(id).textContent === expected,
          { id: config.prefix + 'SdkConfigSummaryStatus', expected: runtimeLoaded ? 'Web SDK loaded' : 'Configuration saved' });
        await page.evaluate(() => {
          window.__layoutPreviousAlloy = window.alloy;
          window.alloy = async () => ({});
          window.dispatchEvent(new CustomEvent('aep-demo-tags-ui-state'));
        });
        assert.equal(await status.textContent(), 'Web SDK loaded', 'Runtime-present status stays concise');
        await page.evaluate(() => {
          window.alloy = window.__layoutPreviousAlloy;
          delete window.__layoutPreviousAlloy;
          window.dispatchEvent(new CustomEvent('aep-demo-tags-ui-state'));
        });
        await details.waitFor({ state: 'hidden' });
        await info.hover();
        await details.waitFor({ state: 'visible' });
        assert.equal(await details.textContent(), fullString, 'Info hover reveals the exact, untruncated SDK string');
        assert.deepEqual(await dimensions(), compactSize, 'Hover details stay out of menu layout');
        const detailBox = await details.boundingBox();
        assert(detailBox.x >= 0 && detailBox.x + detailBox.width <= viewport.width &&
          detailBox.y >= 0 && detailBox.y + detailBox.height <= viewport.height,
        'SDK details fit the viewport without clipping');
        await page.mouse.move(detailBox.x + 12, detailBox.y + 12);
        await page.waitForFunction((id) => document.getElementById(id).matches(':hover'),
          config.prefix + 'SdkConfigSummaryText');
        await page.mouse.move(1, 1);
        await details.waitFor({ state: 'hidden' });
        await info.hover();
        await details.waitFor({ state: 'visible' });
        if (process.env.ENV_BAR_SCREENSHOTS && theme === 'light' && viewport.width === 1366) {
          await fs.mkdir(process.env.ENV_BAR_SCREENSHOTS, { recursive: true });
          await page.screenshot({ path: path.join(process.env.ENV_BAR_SCREENSHOTS,
            relative.replace('.html', '') + '-sdk-details.png'), animations: 'disabled' });
        }
        await info.press('Escape');
        await details.waitFor({ state: 'hidden' });
        assert(await page.evaluate(() => window.EnvBarCompact.isOpen()), 'Escape dismisses details, not the environment menu');
        const changeSdk = page.locator('.spectrum-env-info-bar--card > button.spectrum-btn');
        await changeSdk.focus();
        await info.focus();
        await details.waitFor({ state: 'visible' });
        await info.press('Escape');
        await changeSdk.focus();
        await info.evaluate((element) => element.click());
        await details.waitFor({ state: 'visible' });
        await page.evaluate(() => window.EnvBarCompact.closeOverlay({ force: true }));
        await details.waitFor({ state: 'hidden' });
        await page.evaluate(() => window.EnvBarCompact.openOverlay({ force: true }));
        if (process.env.ENV_BAR_SCREENSHOTS && theme === 'light' && viewport.width === 1366) {
          await page.screenshot({ path: path.join(process.env.ENV_BAR_SCREENSHOTS,
            relative.replace('.html', '') + '-sdk-and-pills.png'), animations: 'disabled' });
        }
      }
    }
    await page.evaluate(() => window.EnvBarCompact.openOverlay({ force: true }));
    const actions = page.locator('#aepDemoActionsEnabledToggle');
    const previous = await actions.isChecked();
    await actions.focus();
    await page.keyboard.press('Space');
    assert.equal(await actions.isChecked(), !previous, 'Enable pill keeps native keyboard checkbox behaviour');
    assert.equal(await page.evaluate(() => window.__layoutParents.every(([element, parent]) => element.parentElement === parent)),
      true, 'Layout preserves shared control ownership and focus DOM');
    assert.equal(await page.evaluate(() => window.__layoutPermissionPrompts), 0, 'Enable/open never requests notification permission');
    assert.deepEqual(unexpectedWrites, [], 'Layout, pills and opening panels never create profiles or send events');
  } finally {
    page.off('request', trackWrites);
  }
}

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
    window.DemoActions.open();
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
        if (relative === 'sky-demo.html') await sdkStatusFixture(context, origin);
        assert(config.prefix, relative + ': retained demo prefix');
        assert.equal(await page.evaluate(() => window.envBar.MANIFEST_VERSION), manifest.manifestVersion, relative);
        assert.equal(await page.locator('script[src*="shared/env-bar.js"]').count(), 1, relative + ': one loader');
        assert.equal(await page.locator('#aepDemoActionsTrigger').getAttribute('aria-label'), 'Demo actions',
          relative + ': shared icon launcher has an accessible name');
        assert.equal(await page.locator('#aepDemoActionsTrigger').textContent(), '',
          relative + ': no customer-specific text launcher');
        assert.equal(await page.locator('#aepDemoActionsTrigger [data-spectrum-icon="RocketQuickActions"]').count(), 1,
          relative + ': same Spectrum quick-actions icon');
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
        for (const id of ['siteCloneBcEnabledToggle', 'siteCloneDecisioningEnabledToggle',
          config.prefix + 'WebPushOnInjectToggle', 'aepDemoActionsEnabledToggle']) {
          const pill = await page.locator('#' + id).evaluate((element) => ({
            radius: getComputedStyle(element.closest('label')).borderRadius,
            description: document.getElementById(element.getAttribute('aria-describedby'))?.textContent,
            name: element.getAttribute('aria-label'),
          }));
          assert.equal(pill.radius, '999px', relative + ': consistent rounded enable pill ' + id);
          assert(pill.description?.length > 20 && pill.name?.startsWith('Enable'),
            relative + ': named capability and help text for ' + id);
        }
        assert(await page.locator('.spectrum-env-card--data-collection .spectrum-env-adobe-logo').evaluate(async (element) => {
          const url = getComputedStyle(element).backgroundImage.match(/url\("([^"]+)"\)/)?.[1];
          if (!url?.endsWith('/images/adobe-icon.svg')) return false;
          const image = new Image();
          return new Promise((resolve) => {
            image.onload = () => resolve(image.naturalWidth > 0);
            image.onerror = () => resolve(false);
            image.src = url;
          });
        }), relative + ': official Adobe tile resolves, including nested consumers');
        const workflowIcons = await page.locator('[data-spectrum-icon]').evaluateAll(async (elements) => {
          const urls = elements.map((element) => {
            const name = element.dataset.spectrumIcon;
            const mask = getComputedStyle(element).maskImage;
            const url = mask.match(/url\("([^"]+)"\)/)?.[1];
            return url?.endsWith('/vendor/spectrum-workflow-icons/S2_Icon_' + name + '_20_N.svg') ? url : null;
          });
          if (!urls.length || urls.includes(null)) return false;
          return (await Promise.all([...new Set(urls)].map((url) => new Promise((resolve) => {
            const image = new Image();
            image.onload = () => resolve(image.naturalWidth > 0);
            image.onerror = () => resolve(false);
            image.src = url;
          })))).every(Boolean);
        });
        assert(workflowIcons, relative + ': Spectrum 2 workflow icons load from the canonical AEP/apps library');
        const sharedOrder = await page.evaluate(() => {
          const environment = document.getElementById('aepDemoEnvSection');
          const profile = document.getElementById('aepDemoProfileSection');
          const extensions = document.getElementById('aepDemoExtensions');
          return environment.closest('#aepLabEnvOverlayPanel') === extensions.closest('#aepLabEnvOverlayPanel') &&
            !!(environment.compareDocumentPosition(extensions) & Node.DOCUMENT_POSITION_FOLLOWING) &&
            profile.closest('#aepDemoActionsPanel')?.parentElement === document.body &&
            !document.getElementById('aepLabEnvOverlayPanel').contains(profile);
        });
        assert(sharedOrder, relative + ': configuration owns Environment/Extensions; body-root Demo actions owns Profile');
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
                const enablePills = await page.evaluate((prefix) =>
                  ['siteCloneDecisioningEnabledToggle', prefix + 'WebPushOnInjectToggle', 'aepDemoActionsEnabledToggle']
                    .map((id) => ({
                      id,
                      height: document.getElementById(id).closest('label').getBoundingClientRect().height,
                    })), config.prefix);
                for (const pill of enablePills.slice(1)) {
                  assert(Math.abs(pill.height - enablePills[0].height) < 1,
                    relative + ': ' + pill.id + ' matches Decisioning pill height in ' + theme + ' ' + width +
                    'px panel: ' + JSON.stringify(enablePills));
                }
                const pushControl = page.locator('#aepDemoRegisterPushBtn');
                await pushControl.scrollIntoViewIfNeeded();
                assert(await pushControl.isVisible(), relative + ': notification action stays in configuration');
                await page.evaluate(() => window.DemoActions.open());
                for (const id of ['customerEmail', 'queryProfileBtn', 'aepDemoCreateProfileBtn']) {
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
                await page.evaluate(() => document.getElementById('aepDemoActionsPanel').hidePopover());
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
        if (relative === 'lloyds-loyalty-demo.html' || relative === 'qatar-loyalty-demo.html' || relative === 'vuse-italia-demo.html') {
          await sharedLayout(page, config, relative);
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
