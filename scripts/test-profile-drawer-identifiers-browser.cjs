const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { buildConsentGetPayload } = require('../functions/profileConsentPayload.js');

async function main() {
  const { createPreviewServer } = await import('./preview-cp-decisioning.mjs');
  const server = createPreviewServer({ fixtureOnly: true });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = 'http://127.0.0.1:' + server.address().port;
  let browser;
  try {
    browser = await chromium.launch({ headless: true });
    for (const [runtime, loyaltyModel] of [
      ['aep-profile-drawer', false], ['tui-decisioning-drawer', false], ['tui-decisioning-drawer', true],
    ]) {
      const context = await browser.newContext({ viewport: { width: 1600, height: 1100 } });
      const errors = [], writes = [];
      let activityEvents = [], holdNextEvents = false, releaseEvents, eventsHeld;
      const eventReads = [];
      let entity = {
        person: { name: { firstName: 'Alex' } },
        personalEmail: { address: 'first@example.invalid' },
        mobilePhone: { number: '+441234567890' },
        _ownTenant: { identification: { core: { loyaltyId: 'LYL-00123', ecid: '12345678901234567890123456789012345678' } } },
      };
      await context.route('**/*', async route => {
        const request = route.request(), url = new URL(request.url());
        if (url.origin !== origin) return route.fulfill({ body: '', contentType: 'text/javascript' });
        if (url.pathname === '/__drawer-fixture') return route.fulfill({
          contentType: 'text/html; charset=utf-8', body: '<!doctype html><html><head><meta charset="utf-8">' +
            '<link rel="stylesheet" href="/profile-viewer/home.css">' +
            '<link rel="stylesheet" href="/profile-viewer/' + runtime + '.css">' +
            '<link rel="stylesheet" href="/profile-viewer/decisioning-profile-hero.css">' +
            '<link rel="stylesheet" href="/profile-viewer/aep-theme.css">' +
            '</head><body class="home-dashboard-concierge aep-profile-drawer-open">' +
            '<input id="customerEmail"><div id="profileViewerModalMount"></div>' +
            '<script src="/profile-viewer/email-engagement-metrics.js"></script>' +
            '<script src="/profile-viewer/tui-decisioning-attribution.js"></script>' +
            '<script src="/profile-viewer/' + runtime + '.js"></script>' +
            '<script src="/profile-viewer/shared/profile-viewer-modal.js"></script></body></html>',
        });
        if (!url.pathname.startsWith('/api/')) return route.continue();
        if (request.method() !== 'GET') writes.push(url.pathname);
        const eventSnapshot = activityEvents;
        if (url.pathname === '/api/profile/events') {
          eventReads.push({ identifier: url.searchParams.get('identifier'), namespace: url.searchParams.get('namespace'),
            realtime: url.searchParams.get('realtime') });
          if (holdNextEvents) {
            holdNextEvents = false;
            await new Promise(resolve => { releaseEvents = resolve; eventsHeld(); });
          }
        }
        const data = url.pathname === '/api/profile/consent' ? buildConsentGetPayload('', { profile: { entity } })
          : url.pathname === '/api/profile/events' ? { events: eventSnapshot }
          : url.pathname === '/api/profile/audiences' ? { realized: [], exited: [] } : { targets: [] };
        return route.fulfill({ json: data });
      });
      const page = await context.newPage();
      page.on('pageerror', error => errors.push(error.message));
      await page.goto(origin + '/__drawer-fixture');
      await page.evaluate(() => {
        window.__copied = [];
        Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
          writeText: async value => { window.__copied.push(value); },
        } });
      });
      async function lookup() {
        assert.equal(await page.evaluate(() => window.DemoProfileDrawer.loadProfileDataForDrawer('first@example.invalid')), true);
        await page.locator('#profileDrawer').focus();
      }
      await lookup();
      assert.equal(await page.evaluate(() => window.DemoProfileDrawer.getLastLookedUpProfile().phone), '+441234567890');
      const identifiers = [['Email', 'first@example.invalid'], ['Phone', '+441234567890'],
        ['LoyaltyId', 'LYL-00123'], ['Ecid', '12345678901234567890123456789012345678']];
      for (const theme of ['light', 'dark']) {
        await page.evaluate(theme => document.documentElement.setAttribute('data-aep-theme', theme), theme);
        for (const [key, value] of identifiers) {
          const button = page.locator('#profileDrawer' + key + 'Copy');
          assert.equal(await button.isVisible(), true, runtime + ': ' + key + ' visible in ' + theme);
          await button.click();
          await page.waitForFunction(value => window.__copied.at(-1) === value, value);
        }
      }
      await page.evaluate(loyaltyModel => {
        window.DecisioningDemoModel = { profileKpis: [], fields: [
          { key: 'consent', group: 'Consent', label: 'Email consent' },
          ...(loyaltyModel ? [{ key: 'loyaltyId', group: 'Loyalty', label: 'Loyalty ID' }] : []),
        ] };
        window.__signals = { consent: 'out' };
        window.TuiDecisioningDrawer = { getSignals: () => window.__signals ? {
          ...window.__signals,
          ...(loyaltyModel && !window.__omitSignalLoyaltyId
            ? { loyaltyId: window.DemoProfileDrawer.getLastLookedUpProfile()?.loyaltyId ?? undefined } : {}),
        } : null };
      }, loyaltyModel);
      await page.addScriptTag({ url: origin + '/profile-viewer/tui-profile-hero.js' });
      await page.waitForSelector('#tuiPhEmail');
      const contactTab = page.getByRole('tab', { name: 'Contact', exact: true });
      const loyaltyTab = page.getByRole('tab', { name: 'Loyalty', exact: true });
      const loyaltyValue = loyaltyModel ? '#tuiPhSignal-loyaltyId' : '#tuiPhLoyaltyId';
      const loyaltyCopy = loyaltyModel ? '#tuiPhSignalLoyaltyIdCopy' : '#tuiPhLoyaltyIdCopy';
      assert.equal(await page.locator('#tuiPhLoyaltyId').count(), loyaltyModel ? 0 : 1,
        'Contact omits Loyalty ID only when it is available in the Loyalty tab');
      assert.deepEqual(await page.locator('#tuiPhPanel-0 dt').allTextContents(),
        loyaltyModel ? ['Email', 'Phone', 'City'] : ['Email', 'Phone', 'Loyalty ID', 'City']);
      assert.equal(await page.locator(loyaltyValue).textContent(), 'LYL-00123');
      for (const theme of ['light', 'dark']) {
        await page.evaluate(theme => document.documentElement.setAttribute('data-aep-theme', theme), theme);
        await contactTab.click();
        for (const [key, value] of identifiers.filter(([key]) => key !== 'LoyaltyId')) {
          const button = page.locator(key === 'Ecid' ? '#tuiCopyEcid' : '#tuiPh' + key + 'Copy');
          const previous = await page.evaluate(() => window.__copied.length);
          await button.click();
          await page.waitForFunction(count => window.__copied.length === count + 1, previous);
          assert.equal(await page.evaluate(() => window.__copied.at(-1)), value, 'Copies the raw current ' + key);
        }
        if (loyaltyModel) await loyaltyTab.click();
        await page.locator(loyaltyCopy).click();
        await page.waitForFunction(() => window.__copied.at(-1) === 'LYL-00123');
      }
      await contactTab.click();
      if (loyaltyModel) {
        await page.evaluate(() => { window.__omitSignalLoyaltyId = true; });
      }
      await page.waitForFunction(() => !document.getElementById('tuiPhEmailCopy').classList.contains('is-copied'));
      await page.evaluate(() => {
        navigator.clipboard.writeText = () => new Promise(resolve => { window.__finishCopy = resolve; });
      });
      await page.locator('#tuiPhEmailCopy').click();
      entity.personalEmail.address = 'second@example.invalid';
      entity.mobilePhone.number = '+449876543210';
      entity._ownTenant.identification.core.loyaltyId = 'LYL-00456';
      await lookup();
      await page.waitForFunction(selector => document.querySelector(selector).textContent === 'LYL-00456', loyaltyValue);
      await page.evaluate(async () => {
        window.__finishCopy();
        await Promise.resolve();
        navigator.clipboard.writeText = async value => { window.__copied.push(value); };
      });
      assert.equal(await page.locator('#tuiPhEmailCopy').evaluate(button => button.classList.contains('is-copied')), false,
        'A delayed copy result cannot claim the replacement profile value was copied');
      await page.locator('#tuiPhEmailCopy').click();
      await page.waitForFunction(() => window.__copied.at(-1) === 'second@example.invalid');
      if (loyaltyModel) await loyaltyTab.click();
      await page.locator(loyaltyCopy).click();
      await page.waitForFunction(() => window.__copied.at(-1) === 'LYL-00456');
      if (loyaltyModel) await contactTab.click();

      await page.evaluate(() => {
        navigator.clipboard.writeText = async () => { throw new Error('Fixture clipboard denied'); };
        window.__fallback = [];
        document.execCommand = command => {
          assertCopyCommand(command);
          window.__fallback.push(document.querySelector('textarea[readonly]').value);
          return window.__fallbackSucceeds;
        };
        function assertCopyCommand(command) { if (command !== 'copy') throw new Error('Unexpected clipboard command'); }
        window.__fallbackSucceeds = true;
      });
      await page.locator('#tuiPhPhoneCopy').click();
      await page.waitForFunction(() => window.__fallback.at(-1) === '+449876543210');
      assert.equal(await page.locator('.tui-copy-feedback').textContent(), 'Copied to clipboard');
      assert.equal(await page.locator('#tuiPhPhoneCopy').evaluate(button => document.activeElement === button), true,
        'Clipboard fallback preserves keyboard focus in the drawer');
      await page.evaluate(() => { window.__fallbackSucceeds = false; });
      if (loyaltyModel) await loyaltyTab.click();
      await page.locator(loyaltyCopy).click();
      await page.waitForFunction(() => document.querySelector('.tui-copy-feedback').textContent.includes('Copy unavailable'));
      assert.equal(await page.locator(loyaltyCopy).evaluate(button => button.classList.contains('is-copied')), false,
        'A false fallback result must never show success');
      if (loyaltyModel) await contactTab.click();
      await page.evaluate(() => { document.execCommand = () => { throw new Error('Fixture fallback denied'); }; });
      await page.locator('#tuiPhPhoneCopy').click();
      await page.waitForFunction(() => document.getElementById('tuiPhPhoneCopy').title.includes('Copy unavailable'));
      assert.equal(await page.locator('textarea[readonly]').count(), 0, 'Fallback failures clean up the temporary control');
      assert.equal(await page.locator('#tuiPhPhoneCopy').evaluate(button => document.activeElement === button), true);

      delete entity.mobilePhone;
      delete entity._ownTenant.identification.core.loyaltyId;
      await lookup();
      await page.waitForFunction(selector => document.querySelector(selector).textContent === 'Not set', loyaltyValue);
      if (loyaltyModel) await loyaltyTab.click();
      for (const selector of ['#profileDrawerPhoneCopy', '#profileDrawerLoyaltyIdCopy', '#tuiPhPhoneCopy', loyaltyCopy]) {
        assert.equal(await page.locator(selector).isVisible(), false);
        assert.equal(await page.locator(selector).isDisabled(), true);
      }
      await page.evaluate(() => {
        window.__signals = null;
        window.DemoProfileDrawer.clearDrawerVisitorState();
        window.dispatchEvent(new Event('tui-profile-changed'));
      });
      await page.waitForFunction(selector => document.querySelector(selector).textContent === 'Not loaded', loyaltyValue);
      for (const key of ['Email', 'Phone']) {
        assert.equal(await page.locator('#tuiPh' + key + 'Copy').isVisible(), false, 'Reset removes old identifiers');
      }
      assert.equal(await page.locator(loyaltyCopy).isVisible(), false, 'Reset removes the old Loyalty ID');
      assert.equal(await page.locator(loyaltyCopy).isDisabled(), true);
      assert.equal(await page.locator('#tuiCopyEcid').isDisabled(), true);
      if (loyaltyModel) {
        await page.evaluate(() => {
          document.getElementById('customerEmail').value = 'first@example.invalid';
          window.DemoProfileDrawer.init({ emailGetter: () => document.getElementById('customerEmail').value,
            realtimeEvents: true });
          window.DemoProfileDrawer.initHover();
        });
        eventReads.length = 0;
        await lookup();
        const open = () => page.locator('#profileHoverZone').dispatchEvent('mouseenter');
        const close = async () => {
          await page.locator('#profileDrawer').dispatchEvent('mouseleave');
          await page.waitForFunction(() => !document.body.classList.contains('aep-profile-drawer-open'));
        };
        await open();
        await close();
        await open();
        const current = Date.now();
        activityEvents = [{ entityId: 'live-challenge', eventType: 'decisioning.propositionInteract',
          eventName: 'Challenge joined', timestamp: current, rows: [] },
        { entityId: 'live-email', eventType: 'message.feedback', eventName: 'message.feedback', timestamp: current - 1,
          rows: [{ path: '_experience.customerJourneyManagement.emailChannelContext.namespace', value: 'Email' },
            { path: '_experience.customerJourneyManagement.messageDeliveryfeedback.feedbackStatus', value: 'sent' }] }];
        await page.waitForFunction(() => window.DemoProfileDrawer.getLastLookedUpProfile()?.emailSendsLast24h === 1,
          null, { timeout: 5000 });
        assert.match(await page.locator('#profileDrawerEvents').textContent(), /Challenge Joined/i,
          'Reopening the drawer resumes automatic event reads without another profile load');
        assert.equal(await page.locator('#profileDrawerMessageSentValue').textContent(), '1',
          'The email block is recalculated from the same refreshed event list');
        await page.evaluate(() => window.DemoProfileDrawer.refreshBrowserEcidFromAlloy({
          ecid: '99999999999999999999999999999999999999', force: true,
        }));
        await close();
        await open();
        await page.waitForFunction(() => window.DemoProfileDrawer.getLastLookedUpProfile()?.events?.length === 2);
        assert.ok(eventReads.every(read => read.identifier === 'first@example.invalid' &&
          read.namespace === 'email' && read.realtime === 'true'),
        'Reopen and late browser identity restoration never replace the selected email with a legacy ECID');

        await close();
        holdNextEvents = true;
        const held = new Promise(resolve => { eventsHeld = resolve; });
        await page.evaluate(() => { window.__pendingEvents = window.DemoProfileDrawer.refreshDrawerEventsForLoadedProfile(); });
        await held;
        activityEvents = [{ entityId: 'replacement-event', eventType: 'rewards.interest',
          eventName: 'Replacement profile activity', timestamp: current + 1, rows: [] }];
        await page.evaluate(async () => {
          document.getElementById('customerEmail').value = 'replacement@example.invalid';
          await window.DemoProfileDrawer.loadProfileDataForDrawer('replacement@example.invalid');
        });
        releaseEvents();
        await page.evaluate(() => window.__pendingEvents);
        assert.equal(await page.locator('#profileDrawerMessageSentValue').textContent(), '0');
        assert.match(await page.locator('#profileDrawerEvents').textContent(), /Replacement Profile Activity/i,
          'A delayed previous-member response cannot overwrite current events or email totals');
        assert.doesNotMatch(await page.locator('#profileDrawerEvents').textContent(), /Challenge Joined/i);
        const cardRows = [
          { path: '_experience.decisioning.propositions.0.scope',
            value: 'web://example.test/page#ContentCardContainerLoyalty' },
          { path: '_experience.decisioning.propositions.0.scopeDetails.decisionProvider', value: 'AJO' },
          { path: '_experience.decisioning.propositions.0.items.0.id', value: 'fixture-content-item' },
        ];
        activityEvents = ['send', 'display', 'interact'].map((kind, index) => ({
          entityId: 'content-card-' + kind, eventName: 'Lloyds Loyalty', timestamp: current + 10 - index,
          rows: [...cardRows, { path: '_experience.decisioning.propositionEventType.' + kind, value: 1 }],
        }));
        for (const eventTimeline of ['classic', 'compact']) {
          await page.evaluate(async eventTimeline => {
            window.DemoProfileDrawer.init({ realtimeEvents: true, eventTimeline });
            await window.DemoProfileDrawer.refreshDrawerEventsForLoadedProfile();
          }, eventTimeline);
          assert.deepEqual(await page.locator('.aep-profile-drawer-event-title').allTextContents(),
            ['Proposition delivery', 'Content Card viewed', 'Content Card clicked']);
          assert.ok((await page.locator('.aep-profile-drawer-event-sub').allTextContents())
            .every(text => text.startsWith('Content Card')), 'Friendly channel is shown beneath each event');
          assert.doesNotMatch(await page.locator('#profileDrawerEvents').textContent(), /ContentCardContainer/);
        }
      }
      assert.deepEqual(errors, []);
      assert.deepEqual(writes, [], 'Identifier display and copying never writes profile or Adobe state');
      await context.close();
    }
    console.log('Shared drawer identifiers passed: both runtimes, classic/compact, both themes, copy fallback, profile switching and reset.');
  } finally {
    if (browser) await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
