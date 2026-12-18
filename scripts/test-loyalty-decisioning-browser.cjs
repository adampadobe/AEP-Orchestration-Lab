const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { chromium } = require('playwright');

const root = path.join(__dirname, '..', 'web', 'profile-viewer');
const source = fs.readFileSync(path.join(root, 'lloyds-loyalty-demo.js'), 'utf8');
const defaultSurface = 'web://aep-orchestration-lab.web.app/profile-viewer/content-decision-live-edge.html#featured-offers';
// Exercise the real renderer/listener/request with an offline profile-event boundary.
const fixtureSource = source.replace(
  "global.envBar.ready().then(init).catch(error => message('Demo initialization failed: ' + error.message, true));",
  `prepareProfileEvent = async () => ({
    alloy: global.alloy, identityMap: { Email: [{ id: 'fixture@example.invalid' }] },
    edgeOptions: global.DemoLabEdgeConfig.edgeConfigOverrides(),
    edgeSnapshot: JSON.stringify(global.DemoLabEdgeConfig.edgeConfigOverrides()), eventXdm: {}
  });
  global.fixture = {
    start() { selectedProfileKey = profileKey(); loaded = { rows: [] }; featuredReady = true;
      if (pendingFeaturedOffers && matchesFeaturedContext(pendingFeaturedContext)) renderAjoFeaturedOffers();
      else waitForFeaturedOffers(); },
    parse: extractFeaturedOffers,
    request(refresh = false) { return fetchFeaturedOffers(context(), version, refresh); },
    change(identifier) { version++; $('customerEmail').value = identifier; selectedProfileKey = profileKey();
      pendingFeaturedOffers = null; pendingFeaturedContext = null; lastAjoSignature = null;
      clearFeaturedDisplay(); waitForFeaturedOffers(); },
    dispose() { clearTimeout(featuredFallbackTimer); clearTimeout(toastTimer); clearFeaturedDisplay(); },
    pending() { return pendingFeaturedOffers; }
  };`,
);
assert.notEqual(fixtureSource, source, 'Fixture must replace only app initialization');

async function fixture(browser, options = {}) {
  const page = await browser.newPage({ viewport: { width: 1100, height: 900 } });
  await page.clock.install();
  await page.route('**/*', route => route.fulfill({ status: 204, body: '' }));
  const ids = ['loyaltyFeaturedStatus', 'loyaltyReturnedCount', 'loyaltyReturnedOffers',
    'loyaltySavedOffers', 'ContentCardContainerLoyalty', 'loyaltyStatus', 'loyaltyRun',
    'loyaltyRefresh', 'loyaltyAbandon', 'loyaltyAppToast', 'loyaltyWebNotice',
    'loyaltyDecisionOfferSheet'];
  await page.setContent(`<html><body class="home-dashboard-concierge lloyds-loyalty-page tui-demo-shell">
    ${ids.map(id => `<div id="${id}"></div>`).join('')}
    <div id="dpmPanelAnchor" class="dpm-panel-anchor is-visible">Decisioning editor</div>
    <div id="loyaltyOfferCarousel"><div id="loyaltyFeaturedOffers"></div></div><div id="loyaltyOfferDots"></div>
    <input id="customerEmail" value="fixture@example.invalid"><input id="lloydsLoyaltyNs" value="email">
    ${['loyaltyRegion', 'loyaltyMember', 'loyaltyChallenge', 'loyaltyTest', 'loyaltyParticipation',
      'loyaltySurface', 'loyaltyTenant', 'generatorTarget'].map(id => `<input id="${id}">`).join('')}
    </body></html>`);
  for (const file of ['lloyds-loyalty-demo.css', 'tui-decisioning-demo.css',
    'decisioning-profile-module/decisioning-profile-panel.css']) {
    await page.addStyleTag({ content: fs.readFileSync(path.join(root, file), 'utf8') });
  }
  await page.evaluate(options => {
    window.LoyaltyDemoConfig = options;
    window.envBarConfig = { decisioning: options.surface ? { featuredOffersSurface: options.surface } : {} };
    window.AepGlobalSandbox = { getSandboxName: () => 'fixture-sandbox' };
    window.DemoLabEdgeConfig = { edgeConfigOverrides: () => ({ edgeConfigOverrides: { datastreamId: 'fixture-stream' } }) };
    window.sdkEvents = [];
    window.alloy = async (command, payload) => {
      window.sdkEvents.push({ command, payload });
      if (window.rejectDecision) throw new Error('Offline transport failure');
      if (window.holdDecision) await new Promise(resolve => { window.releaseDecision = resolve; });
      return window.decisionResult || { propositions: [] };
    };
    window.EnvBarCompact = { isPinned: () => true };
    if (options.early) {
      const add = window.addEventListener;
      window.addEventListener = function (type, listener, opts) {
        add.call(this, type, listener, opts);
        if (type !== 'ajo:featured-offers') return;
        window.addEventListener = add;
        window.dispatchEvent(new CustomEvent(type, { detail: {
          offers: [{ id: 'early', title: 'Early correlated creative' }],
          context: { profileKey: JSON.stringify(['fixture-sandbox', 'email', 'fixture@example.invalid']),
            version: 0, requestId: 0, surface: options.surface ||
              'web://aep-orchestration-lab.web.app/profile-viewer/content-decision-live-edge.html#featured-offers' },
        } }));
      };
    }
  }, options);
  await page.addScriptTag({ content: fs.readFileSync(path.join(root, 'lloyds-loyalty-model.js'), 'utf8') });
  await page.addScriptTag({ content: fixtureSource });
  await page.evaluate(() => window.fixture.start());
  return page;
}

test('shared response-driven Decisioning preserves context, creative and explicit action boundaries', async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await fixture(browser);
    await page.clock.fastForward(5500);
    assert.equal(await page.locator('.loyalty-featured-offer').count(), 0, 'No implicit authored fallback');
    const offers = Array.from({ length: 9 }, (_, i) => ({ id: 'item-' + i, title: 'Returned ' + i,
      description: 'Adobe description ' + i, cta: 'Read details', url: 'https://example.invalid/offer/' + i,
      image: 'javascript:invalid', merchant: i ? 'New merchant ' + i : undefined }));
    await page.evaluate(offers => window.dispatchEvent(new CustomEvent('ajo:featured-offers', {
      detail: { offers, context: window.LoyaltyDemoFeaturedOffers.getContext() },
    })), offers);
    assert.deepEqual(await page.locator('.loyalty-featured-body h4').allTextContents(), offers.map(item => item.title));
    assert.equal(await page.locator('.loyalty-featured-description').first().textContent(), 'Adobe description 0');
    assert.equal(await page.locator('.loyalty-featured-cta').first().getAttribute('href'), 'https://example.invalid/offer/0');
    assert.equal(await page.locator('.loyalty-featured-art').first().evaluate(el => el.style.backgroundImage), '');
    assert.doesNotMatch(await page.locator('.loyalty-featured-offer').first().textContent(), /Not specified|Adobe offer/);
    assert.equal(await page.locator('.loyalty-featured-offer').first().locator('.loyalty-merchant-logo').count(), 0);
    await page.evaluate(() => document.querySelector('.loyalty-featured-cta').addEventListener('click', event => event.preventDefault()));
    await page.locator('.loyalty-featured-cta').first().click();
    assert.equal(await page.locator('#loyaltyDecisionOfferSheet .loyalty-offer-sheet').count(), 0,
      'CTA interaction is separate from the detail sheet and commerce');
    assert.deepEqual(await page.evaluate(() => window.sdkEvents), []);
    for (const theme of ['', 'dark']) {
      await page.evaluate(theme => document.documentElement.setAttribute('data-aep-theme', theme), theme);
      for (const width of [1100, 390]) {
        await page.setViewportSize({ width, height: 900 });
        assert.equal(await page.locator('#dpmPanelAnchor').isVisible(), true, 'Common editor is not hidden by TUI chrome');
      }
    }
    await page.evaluate(offers => window.dispatchEvent(new CustomEvent('ajo:featured-offers', {
      detail: { offers: [{ ...offers[0], title: 'Same-ID changed creative', url: 'data:text/html,invalid',
        image: 'https://example.invalid/creative.png' }],
        context: window.LoyaltyDemoFeaturedOffers.getContext() },
    })), offers);
    assert.equal(await page.locator('.loyalty-featured-body h4').textContent(), 'Same-ID changed creative');
    assert.equal(await page.locator('.loyalty-featured-cta').count(), 0);
    assert.match(await page.locator('.loyalty-featured-art').evaluate(el => el.style.backgroundImage), /creative\.png.*linear-gradient/);
    assert.doesNotMatch(await page.locator('.loyalty-featured-art').evaluate(el => el.style.backgroundImage), /qatar/);
    await page.locator('.loyalty-featured-offer').click();
    assert.match(await page.locator('#loyaltyDecisionOfferSheet').textContent(), /separate action/);
    await page.locator('.loyalty-offer-close').click();
    await page.locator('[data-save-preview-offer]').click();
    assert.match(await page.locator('#loyaltyStatus').textContent(), /no SKU/i);
    assert.deepEqual(await page.evaluate(() => window.sdkEvents), [], 'Viewing and absent-SKU purchase never send SDK events');
    await page.evaluate(() => {
      window.oldContext = window.LoyaltyDemoFeaturedOffers.getContext();
      window.fixture.change('another@example.invalid');
      for (const context of [undefined, window.oldContext]) {
        window.dispatchEvent(new CustomEvent('ajo:featured-offers', {
          detail: { context, offers: [{ id: 'late', title: 'Wrong profile' }] },
        }));
      }
    });
    assert.equal(await page.locator('.loyalty-featured-offer').count(), 0, 'Unscoped and previous-profile events cannot contaminate the current identity');
    await page.evaluate(() => window.fixture.dispose());
    await page.close();

    const direct = await fixture(browser, { surface: 'web://example.invalid/reviewed#featured' });
    await direct.evaluate(() => {
      window.decisionResult = { propositions: [{ id: 'original-proposition',
        scope: 'web://example.invalid/reviewed#featured', scopeDetails: { decisionProvider: 'AJO' },
        items: [{ id: 'wrapper', schema: 'https://ns.adobe.com/personalization/json-content-item',
          data: { contentType: 'application/json', content: JSON.stringify({
            title: 'Read destination', text: 'Wrapper creative', image: '', url: 'https://example.invalid/destination',
            propositionId: 'untrusted-content-attribution',
          }) } }] }] };
      return window.fixture.request();
    });
    assert.equal(await direct.locator('.loyalty-featured-body h4').textContent(), 'Wrapper creative');
    const parsed = await direct.evaluate(() => window.fixture.pending()[0]);
    assert.equal(parsed.idSource, 'wrapper-item');
    assert.equal(parsed.propositionId, 'original-proposition');
    assert.equal(parsed.propositionItemId, 'wrapper');
    assert.equal(parsed.sku, undefined);
    assert.equal(parsed.offerId, undefined);
    assert.equal(await direct.evaluate(() => window.sdkEvents[0].payload.personalization.surfaces[0]), 'web://example.invalid/reviewed#featured');
    await direct.evaluate(async () => {
      window.decisionResult = { unexpected: 'Unsupported response envelope' };
      await window.fixture.request(true).catch(() => {});
    });
    assert.equal(await direct.locator('.loyalty-featured-body h4').textContent(), 'Wrapper creative',
      'An unsupported response is not an authoritative empty decision');
    assert.deepEqual(await direct.evaluate(() => window.LoyaltyDemoFeaturedOffers.getLastResponse()),
      { unexpected: 'Unsupported response envelope' });
    await direct.evaluate(async () => {
      window.contextBeforeRefresh = window.LoyaltyDemoFeaturedOffers.getContext();
      window.rejectDecision = true;
      await window.fixture.request(true).catch(() => {});
    });
    assert.equal(await direct.locator('.loyalty-featured-body h4').textContent(), 'Wrapper creative');
    assert.match(await direct.locator('#loyaltyFeaturedStatus').textContent(), /stale.*no automatic retry/i);
    const before = await direct.evaluate(() => window.sdkEvents.length);
    await direct.evaluate(() => window.fixture.request());
    assert.equal(await direct.evaluate(() => window.sdkEvents.length), before, 'Uncertain request is not replayed automatically');
    await direct.evaluate(async () => {
      window.rejectDecision = false;
      window.decisionResult = { propositions: [] };
      await window.fixture.request(true);
      window.dispatchEvent(new CustomEvent('ajo:featured-offers', { detail: {
        context: window.contextBeforeRefresh, offers: [{ id: 'late', title: 'Old request' }],
      } }));
    });
    assert.equal(await direct.locator('.loyalty-featured-offer').count(), 0, 'Authoritative empty clears obsolete creative; old same-profile request cannot restore it');
    assert.equal(await direct.locator('#loyaltyReturnedCount').textContent(), '0 returned items');
    assert.match(await direct.locator('#loyaltyFeaturedStatus').textContent(), /No personalised offers returned/);
    await direct.evaluate(() => window.fixture.dispose());
    await direct.close();

    const early = await fixture(browser, { early: true });
    assert.equal(await early.locator('.loyalty-featured-body h4').textContent(), 'Early correlated creative');
    await early.evaluate(() => window.fixture.dispose());
    await early.close();
    const preview = await fixture(browser, { offerPreviewMode: true, useFallbackOffers: true });
    await preview.clock.fastForward(5500);
    assert.equal(await preview.locator('.loyalty-featured-offer').count(), 6);
    assert.match(await preview.locator('#loyaltyFeaturedStatus').textContent(), /authored fixtures, not Adobe decisions/);
    await preview.evaluate(() => window.fixture.dispose());
    await preview.close();
  } finally {
    await browser.close();
  }
});
