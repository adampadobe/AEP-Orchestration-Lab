const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium } = require('playwright');

async function main() {
  const { createPreviewServer } = await import('./preview-cp-decisioning.mjs');
  const server = createPreviewServer({ fixtureOnly: true });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = 'http://127.0.0.1:' + server.address().port;
  let browser;
  try {
    browser = await chromium.launch({ headless: true });
    const context = await browser.newContext({ viewport: { width: 1500, height: 1100 }, reducedMotion: 'reduce' });
    const errors = [], stateReads = [], writes = [], profileReads = [], eventReads = [];
    let spend, qatarStateFail = false, qatarProfileFail = false, restoredTagsFixture = true;
    let qatarDefinitionSingleTrans = false, qatarChallengeSingleTrans = false;
    const task = { taskId: 'jet2-spend-task-fixture', taskName: 'Generic Spend fixture',
      taskType: 'purchase', taskClass: 'spend', taskState: 'incomplete',
      variables: { spendMin: 50, singleTrans: false, include: { valuesSet: ['*'] } } };
    await context.addInitScript(() => {
      localStorage.setItem('aepDemoNavOwnerHandle', 'kirkham');
      localStorage.setItem('lloydsLoyaltyNs', 'ecid');
    });
    const demoSchemaChecks = [];
    const fixtureRoute = async route => {
      const request = route.request(), url = new URL(request.url());
      if (url.origin !== origin) return route.fulfill({ contentType: 'text/javascript', body: '' });
      if (!url.pathname.startsWith('/api/')) return route.continue();
      let data = { ok: true };
      if (url.pathname === '/api/aep') {
        assert.equal(request.postDataJSON().method, 'GET');
        data = { status: 200, platform_response: { sandboxes: [
          { name: 'kirkham', title: 'Offline sandbox', type: 'development', state: 'active' },
          { name: 'apalmer', title: 'Offline sandbox', type: 'development', state: 'active' },
        ] } };
      } else if (request.method() !== 'GET') {
        writes.push(url.pathname);
      } else if (url.pathname === '/api/profile/table') {
        profileReads.push(Object.fromEntries(url.searchParams));
        if (qatarProfileFail) return route.fulfill({ status: 404, json: {
          code: 'UPS_ENTITY_NOT_FOUND',
          error: 'Entity not found. Ingestion or identity indexing may still be pending; retry reads only, not profile generation.',
        } });
        data = { found: true, ecid: '12345678901234567890123456789012345678',
          profileEmail: url.searchParams.get('identifier'), rows: [
            { path: 'person.name.firstName', value: 'Alex', valueType: 'string' },
            { path: 'testProfile', value: true, valueType: 'boolean' },
            { path: '_demoemea.identification.core.loyaltyId', value: 'jet2-member-fixture', valueType: 'string' },
            ...(url.searchParams.get('identifier') === 'qatar-fixture@example.invalid' ? [
              { path: '_demoemea.loyalty.tier', value: 'Platinum', valueType: 'string' },
              { path: '_demoemea.loyalty.points', value: 3000, valueType: 'number' },
            ] : []),
          ] };
      } else if (url.pathname === '/api/profile/consent') {
        data = { found: true, firstName: 'Alex', email: url.searchParams.get('identifier'),
          loyaltyStatus: url.searchParams.get('identifier') === 'qatar-fixture@example.invalid' ? 'Platinum' : null,
          ecid: '12345678901234567890123456789012345678', channels: { email: 'out', sms: null, push: null } };
      } else if (url.pathname === '/api/ajo-loyalty') {
        const action = url.searchParams.get('action');
        if (qatarStateFail && action === 'profile_state') {
          return route.fulfill({ status: 503, json: { ok: false, error: 'Offline Loyalty state unavailable' } });
        }
        if (action === 'config') data = { ok: true, data: { namespace: 'loyaltyId' } };
        else if (action === 'challenge_get') data = { ok: true, data: {
          _id: url.searchParams.get('challenge_id'), name: 'Adobe metadata fixture', singleTrans: qatarDefinitionSingleTrans,
        } };
        else {
          stateReads.push(Object.fromEntries(url.searchParams));
          data = { ok: true, data: { challengeList: [
            { challenge_id: 'jet2-spend-fixture', challengeName: 'Adobe Spend challenge fixture', optedIn: true,
              state: 'active', singleTrans: qatarChallengeSingleTrans,
              tasks: [{ ...task, ...(spend === undefined ? {} : { accumulators: { spend } }) }] },
            { challenge_id: 'jet2-available-fixture', challengeName: 'Available challenge fixture', optedIn: false, tasks: [] },
          ] } };
        }
      } else if (url.pathname === '/api/env-bar-config') data = { config: null };
      else if (url.pathname === '/api/generic-profile-connection') data = { record: { streaming: {
        url: 'https://example.invalid/offline-profile-stream', flowId: 'offline-profile-flow',
      } } };
      else if (url.pathname === '/api/events/generator-targets') data = { targets: [] };
      else if (url.pathname === '/api/profile/events') {
        eventReads.push(Object.fromEntries(url.searchParams));
        data = { events: [] };
      }
      else if (url.pathname === '/api/events/config') data = { record: { datastreamId: 'jet2-offline-stream', schemaId: 'fixture-schema' } };
      else if (url.pathname === '/api/schema-viewer/demo/event-check') {
        demoSchemaChecks.push(url.searchParams.get('use'));
        // Production has no demo bindings: the narrow route answers unbound and the page uses the legacy registry read.
        return route.fulfill({ status: 403, json: { ok: false, code: 'DEMO_BINDING_NOT_ENABLED', error: 'Demo schema check is not enabled for this target.' } });
      }
      else if (url.pathname === '/api/schema-viewer/registry') data = { schema: { properties: {
        _experience: { properties: { ajo: { properties: { loyalty: { properties: { challenge: { properties: {
          id: { type: 'string' }, name: { type: 'string' },
          metadata: { type: 'object', additionalProperties: { type: 'string' } },
        } } } } } } } },
      } } };
      else if (url.pathname === '/api/profile/audiences') data = { realized: [], exited: [] };
      else if (url.pathname === '/api/image-hosting/library') data = { items: [] };
      else if (url.pathname === '/api/tags/reactor') data = { ok: true, items: restoredTagsFixture ? ({
        companies: [{ id: 'CO-fixture', attributes: { name: 'Offline company' } }],
        properties: [{ id: 'PR-fixture', attributes: { name: 'kirkham offline property' } },
          { id: 'PR-alternative', attributes: { name: 'kirkham alternative property' } }],
        environments: [{ name: 'Development', stage: 'development',
          scriptUrl: 'https://assets.adobedtm.com/fixture/launch-fixture-development.min.js' }],
      })[url.searchParams.get('resource')] || [] : [] };
      else if (url.pathname === '/api/events/datastreams') data = { data: [] };
      return route.fulfill({ json: data });
    };
    await context.route('**/*', fixtureRoute);
    const restoredContext = await browser.newContext({ viewport: { width: 1500, height: 1100 }, reducedMotion: 'reduce' });
    await restoredContext.route('**/*', fixtureRoute);
    await restoredContext.addInitScript(() => {
      localStorage.setItem('aepDemoNavOwnerHandle', 'kirkham');
      localStorage.setItem('aepGlobalSandboxName', 'kirkham');
      const script = 'https://assets.adobedtm.com/fixture/launch-fixture-development.min.js';
      for (const [key, value] of Object.entries({
        SdkConfiguredBySandbox: 1, SelectedLaunchScriptBySandbox: script,
        LastResolvedEcidBySandbox: '12345678901234567890123456789012345678',
        SelectedTagsCompanyBySandbox: 'CO-fixture',
        SelectedTagsPropertyBySandbox: { propertyId: 'PR-fixture', propertyLabel: 'kirkham offline property (PR-fixture)' },
        SelectedTagsEnvironmentBySandbox: encodeURIComponent(script),
      })) localStorage.setItem('jet2Loyalty' + key, JSON.stringify({ kirkham: value }));
    });
    const restoredPage = await restoredContext.newPage();
    restoredPage.on('pageerror', error => errors.push(error.message));
    await restoredPage.goto(origin + '/profile-viewer/jet2-loyalty-demo.html');
    await restoredPage.waitForFunction(() => document.getElementById('loyaltyRetryProfile'));
    assert.doesNotMatch(await restoredPage.locator('#loyaltyStatus').textContent(), /Demo initialization failed/,
      'Saved SDK/ECID restoration mounts shared notification controls before readiness callbacks');
    await restoredPage.waitForFunction(() => document.getElementById('jet2LoyaltyTagsEnvironment').options.length > 1);
    await restoredPage.evaluate(() => { window.EnvBarCompact.undock(); window.envBar.openOverlay(); });
    await restoredPage.locator('#jet2LoyaltyTagsProperty').fill('');
    await restoredPage.waitForFunction(() => document.getElementById('jet2LoyaltyTagsPropertyList').options.length === 2);
    await restoredPage.locator('#jet2LoyaltyTagsProperty').fill('kirkham alternative property (PR-alternative)');
    await restoredPage.locator('#jet2LoyaltyTagsProperty').dispatchEvent('change');
    await restoredPage.waitForFunction(() => document.getElementById('jet2LoyaltyTagsEnvironment').options.length > 1);
    await restoredPage.locator('#aepLabEnvDockToolbarBtn').click();
    await restoredPage.waitForFunction(() => document.querySelector('.tui-live-actions').getBoundingClientRect().top < 1);
    await restoredPage.reload();
    await restoredPage.waitForFunction(() => document.getElementById('loyaltyRetryProfile'));
    await restoredPage.waitForFunction(() => document.querySelector('.tui-live-actions').getBoundingClientRect().top < 1);
    assert.equal(await restoredPage.locator('#aepLabEnvFloatingDockBtn').isVisible(), true,
      'Saved docked configuration leaves no top gap and retains the side configuration button');
    await restoredContext.close();
    restoredTagsFixture = false;
    const page = await context.newPage();
    const clickDemoAction = async id => {
      await page.evaluate(() => {
        window.envBar.openOverlay();
        const toggle = document.getElementById('aepDemoActionsEnabledToggle');
        if (!toggle.checked) toggle.click();
        window.EnvBarCompact.closeOverlay({ force: true });
      });
      if (!await page.locator('#aepDemoActionsPanel').isVisible()) await page.locator('#aepDemoActionsTrigger').click();
      await page.locator('[data-demo-action="' + id + '"]').click();
      await page.evaluate(() => document.getElementById('aepDemoActionsPanel').hidePopover());
    };
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(origin + '/profile-viewer/jet2-loyalty-demo.html');
    await page.waitForFunction(() => document.getElementById('loyaltyRetryProfile'));
    assert.equal(await page.locator('.tui-live-actions #loyaltyRun, .tui-live-actions #loyaltyRefresh, .tui-live-actions #loyaltyAbandon').count(), 0);
    assert.equal(await page.locator('#aepDemoActionsPanel #loyaltyRun, #aepDemoActionsPanel #loyaltyRefresh, #aepDemoActionsPanel #loyaltyAbandon').count(), 3);
    assert.equal(await page.locator('#aepDemoActionsPanel #loyaltyLocationEntry').count(), 1);
    assert.equal(await page.locator('#loyaltyLocationPanel').count(), 0);
    assert.equal(await page.locator('#aepDemoActionsPanel [data-demo-action="location-entry"]').count(), 0,
      'Jet2 does not inherit the Lloyds coffee-location scenario');
    assert.equal(await page.locator('#aepDemoProfileActions #queryProfileBtn').count(), 1);
    assert.equal(await page.locator('.spectrum-env-card--notifications #aepDemoRegisterPushBtn').count(), 1,
      'Notifications use the common settings action, not a private loyalty wrapper');
    assert.equal(await page.locator('#loyaltyPushNotification, #loyaltyFreeCoffee').count(), 0,
      'Jet2 control parity does not copy the Lloyds coffee redemption experience');
    assert.equal(await page.locator('#aepDemoExtensions .loyalty-evidence').count(), 1);
    await page.evaluate(() => document.getElementById('aepDemoActionsEnabledToggle').click());
    assert.equal(await page.title(), 'Jet2holidays | Loyalty');
    assert.equal(await page.locator('#jet2LoyaltyNs').count(), 1);
    assert.equal(await page.locator('#lloydsLoyaltyNs').count(), 0, 'Jet2 owns independent environment/identity controls');
    assert.notEqual(await page.locator('#jet2LoyaltyNs').inputValue(), 'ecid', 'Lloyds preferences are not inherited');
    assert.equal(await page.locator('.ContentCardContainer, .ContentCardContainerLoyalty').count(), 0);
    assert.equal(await page.locator('#loyaltyHomeName').textContent(), 'Your holidays');
    assert.equal(await page.locator('.jet2-logo').first().evaluate(image => image.complete && image.naturalWidth > 0), true);
    await page.waitForFunction(() => window.AepLabNav?.findDestination('jet2-loyalty-demo.html'));
    assert.equal(await page.locator('.dashboard-sidebar a[href="demo-discovery.html?collection=customer-demos"]').count(), 1,
      'Jet2 Loyalty is discoverable through customer demos');
    assert.equal(stateReads.length, 0, 'No member is guessed before profile resolution');
    await page.evaluate(() => {
      window.AepGlobalSandbox.setSelected('kirkham');
      window.__sdkPurchases = [];
      window.__cardInteractions = [];
      window.__tracking = [];
      window.__subscriptionChecks = [];
      window.__pushWrites = [];
      Object.defineProperty(Notification, 'permission', { configurable: true, value: 'granted' });
      window.AepDemoWebPush.hasCurrentSubscription = async options => {
        window.__subscriptionChecks.push(options);
        return true;
      };
      window.DemoLabEdgeConfig.edgeConfigOverrides = () => ({ edgeConfigOverrides: { datastreamId: 'jet2-offline-stream' } });
      window.alloy = async (command, options) => {
        if (command === 'getIdentity') return { identity: { ECID: '12345678901234567890123456789012345678' } };
        if (command === 'sendPushSubscription' || options?.xdm?.eventType === 'lloyds.loyalty.identity.stitch') {
          window.__pushWrites.push(command);
        }
        if (command === 'subscribeRulesetItems') { window.__subscription = options; return; }
        if (command !== 'sendEvent') return {};
        if (options.xdm?.eventType === 'commerce.purchases') {
          window.__sdkPurchases.push(options);
          await new Promise(resolve => { window.__releasePurchase = resolve; });
          return { requestId: 'jet2-offline-accepted' };
        }
        if (options.xdm?.eventType === 'decisioning.propositionInteract') window.__cardInteractions.push(options);
        if (options.personalization?.surfaces?.[0]?.endsWith('#featured-offers')) return { propositions: [] };
        if (options.personalization?.surfaces && window.__subscription) {
          window.__cards = [1, 2].map(rank => ({
            id: 'jet2-proposition-' + rank, scope: window.__subscription.surfaces[0],
            scopeDetails: { decisionProvider: 'AJO', rank, correlationID: 'jet2-correlation-' + rank,
              characteristics: { source: 'journey', eventToken: 'jet2-event-' + rank } },
            items: [{ id: 'jet2-item-' + rank, schema: 'https://ns.adobe.com/personalization/message/content-card',
              data: { content: { title: 'Adobe card ' + rank, body: 'Adobe supplied body ' + rank,
                imageUrl: new URL('/profile-viewer/jet2-loyalty/beach.jpg', location.href).href,
                actionUrl: '#loyalty-challenges',
                buttons: [{ text: { content: 'View tasks ' + rank }, interactId: 'viewTasks' }] },
                meta: { challengeId: rank === 2 ? 'jet2-spend-fixture' : 'jet2-challenge-' + rank } } }],
          }));
          window.__subscription.callback({ propositions: window.__cards }, async (type, selected) => {
            window.__tracking.push({ type, selected });
          });
        }
        return { propositions: [] };
      };
    });
    await page.evaluate(() => window.DemoActions.open());
    await page.locator('#customerEmail').fill('jet2-fixture@example.invalid');
    await page.locator('#queryProfileBtn').click();
    await page.evaluate(() => document.getElementById('aepDemoActionsPanel').hidePopover());
    try {
      await page.waitForFunction(() => document.querySelector('#ContentCardContainerLoyalty h3')?.textContent === 'Adobe card 2' &&
        document.querySelector('#loyaltyTasks [data-spend-purchase]') && !document.getElementById('queryProfileBtn').disabled);
    } catch (error) {
      console.error('Jet2 profile fixture failed', { errors, stateReads,
        status: await page.locator('#loyaltyStatus').textContent(),
        tasks: await page.locator('#loyaltyTasks').textContent(),
        notification: await page.locator('#loyaltyNotificationStatus').textContent() });
      throw error;
    }
    assert.equal(stateReads[0].profile_id, 'jet2-member-fixture', 'Automatic state read uses the resolved scalar Loyalty member');
    await page.waitForFunction(() => document.getElementById('loyaltyNotificationStatus').textContent.includes('Notifications enabled'));
    await page.waitForFunction(() => document.getElementById('tuiPhLoyaltyNotifications')?.textContent.includes('Notifications enabled'));
    assert.equal(await page.locator('#jet2LoyaltyWebPushRetryBtn').isDisabled(), true);
    assert.deepEqual(await page.evaluate(() => window.__subscriptionChecks), [{
      ecid: '12345678901234567890123456789012345678', datastreamId: 'jet2-offline-stream',
    }], 'Existing notifications are checked for the resolved profile and selected datastream');
    assert.deepEqual(await page.evaluate(() => window.__pushWrites), [], 'Loading Jet2 never automatically registers notifications');
    assert.equal(eventReads.some(read => read.realtime === 'true' && read.identifier === 'jet2-fixture@example.invalid'), true,
      'Jet2 uses the same exact-selected-identity realtime event source as Lloyds');
    assert.doesNotMatch(await page.locator('body').textContent(), /Browser\/profile subscription status only/);
    assert.equal(await page.locator('#loyaltyTasks .loyalty-challenge').count(), 1);
    assert.equal(await page.locator('#loyaltyAvailable .loyalty-available-card').count(), 1);
    assert.equal(await page.locator('#ContentCardContainerLoyalty article').count(), 2);
    assert.equal(await page.locator('#ContentCardContainerLoyalty article img').count(), 2, 'Each Adobe-supplied card image is preserved');
    assert.equal(await page.locator('.loyalty-card-dots button').count(), 2);
    assert.deepEqual(await page.evaluate(() => window.LoyaltyDemoContentCardDebug.getEvaluated().propositions.map(p => p.id)),
      ['jet2-proposition-1', 'jet2-proposition-2'], 'Raw Adobe response remains complete before ranking');
    await page.locator('.loyalty-phone-nav [data-phone-view="rewards"]').click();
    await page.locator('#ContentCardContainerLoyalty article[data-primary="true"] button').filter({ hasText: 'View tasks 2' }).click();
    await page.waitForFunction(() => window.__cardInteractions.length === 1 && !document.getElementById('queryProfileBtn').disabled);
    const interaction = await page.evaluate(() => window.__cardInteractions.at(-1));
    assert.equal(interaction.xdm._experience.decisioning.propositions[0].id, 'jet2-proposition-2');
    assert.equal(interaction.xdm._experience.decisioning.propositions[0].items[0].id, 'jet2-item-2');
    assert.equal(interaction.xdm._experience.decisioning.propositions[0].scopeDetails.correlationID, 'jet2-correlation-2');
    assert.equal(interaction.xdm._experience.ajo.loyalty.challenge.id, 'jet2-spend-fixture');
    assert.equal(interaction.xdm._experience.ajo.loyalty.challenge.metadata.consequenceId, 'jet2-item-2');
    const featuredOffers = Array.from({ length: 9 }, (_, index) => ({
      id: 'jet2-featured-fixture-' + index, merchant: 'Separate Adobe offer ' + index,
      title: 'Independent Decisioning fixture ' + index, propositionId: 'jet2-featured-proposition-' + index,
      propositionItemId: 'jet2-featured-item-' + index,
    }));
    await page.evaluate(offers => window.dispatchEvent(new CustomEvent('ajo:featured-offers', {
      detail: { offers, context: window.LoyaltyDemoFeaturedOffers.getContext() },
    })), featuredOffers);
    assert.deepEqual(await page.locator('.loyalty-featured-body h4').allTextContents(),
      featuredOffers.map(offer => offer.title), 'All returned offers retain Adobe order without a count cap');
    assert.deepEqual(await page.locator('#loyaltyReturnedOffers pre').evaluateAll(elements =>
      elements.map(element => JSON.parse(element.textContent))), featuredOffers, 'All items retain individual attribution in Profile offers');
    await page.evaluate(() => {
      const toggle = document.getElementById('aepDemoActionsEnabledToggle');
      if (!toggle.checked) toggle.click();
    });
    const featured = await page.locator('#loyaltyFeaturedOffers').innerHTML();
    for (const width of [1500, 390]) {
      await page.setViewportSize({ width, height: 1100 });
      for (const theme of ['light', 'dark']) {
        await page.mouse.move(0, 0);
        await page.locator('#profileHoverZone').dispatchEvent('mouseleave');
        await page.evaluate(theme => document.documentElement.setAttribute('data-aep-theme', theme), theme);
        await page.evaluate(() => {
          window.EnvBarCompact.undock();
          window.envBar.openOverlay();
          window.EnvBarCompact.minimizeToProfileLookup();
          window.DemoActions.open();
        });
        if (!await page.locator('#customerEmail').isVisible()) await page.locator('#aepDemoProfileDisclosure').click();
        assert.equal(await page.locator('#aepDemoEnvSection').isVisible(), false);
        assert.equal(await page.locator('#customerEmail').isVisible(), true);
        assert.equal(await page.locator('.loyalty-evidence').isVisible(), false);
        assert.equal(await page.locator('#aepDemoProfileActions #queryProfileBtn').isVisible(), true);
        assert.equal(await page.locator('#aepDemoRegisterPushBtn').isVisible(), false,
          'Common notification settings remain in the full setup view in ' + width + '/' + theme);
        if (process.env.AEP_JET2_SCREENSHOTS) await page.screenshot({
          path: path.join(process.env.AEP_JET2_SCREENSHOTS, `jet2-profile-controls-${width}-${theme}.png`),
        });
        await page.keyboard.press('Escape');
        await page.evaluate(() => window.EnvBarCompact.dock());
        await page.waitForFunction(() => document.querySelector('.tui-live-actions').getBoundingClientRect().top < 1);
        const toggle = page.locator('#aepDemoActionsTrigger');
        await toggle.hover();
        await toggle.evaluate(async button => {
          for (const animation of button.ownerDocument.getAnimations()) {
            if (animation.effect.getTiming().iterations !== Infinity) await animation.finished;
          }
        });
        const before = await toggle.boundingBox();
        await page.mouse.move(before.x + before.width / 2, before.y + before.height / 2);
        await page.mouse.down();
        const pressed = await toggle.boundingBox();
        assert.ok(Math.abs(pressed.y - before.y) < 1 && Math.abs(pressed.x - before.x) < 1,
          'Demo actions stays fixed while pressed in ' + width + '/' + theme);
        await page.mouse.up();
        await page.waitForFunction(() => document.getElementById('aepDemoActionsTrigger').getAttribute('aria-expanded') === 'true');
        const panel = await page.locator('#aepDemoActionsPanel').boundingBox();
        assert.ok(panel.x >= 0 && panel.x + panel.width <= width && panel.y >= 0 && panel.y + panel.height <= 1100,
          'Demo actions fits the viewport in ' + width + '/' + theme);
        if (process.env.AEP_JET2_SCREENSHOTS) await page.screenshot({
          path: path.join(process.env.AEP_JET2_SCREENSHOTS, `jet2-demo-actions-${width}-${theme}.png`),
        });
        await page.keyboard.press('Escape');
        assert.equal(await page.evaluate(() => document.activeElement.id), 'aepDemoActionsTrigger',
          'Dismissing Demo actions restores focus to its side button');
        await page.mouse.move(0, 0);
        await page.locator('#profileHoverZone').dispatchEvent('mouseleave');
        const bounds = await page.locator('#loyaltyChallengeCarousel').evaluate(element => {
          const first = element.querySelector('article'), a = first.getBoundingClientRect(), b = element.getBoundingClientRect();
          return { left: b.left, right: b.right, viewport: innerWidth, nextPeek: a.width < element.clientWidth,
            snap: getComputedStyle(element).scrollSnapType, accent: getComputedStyle(document.body).getPropertyValue('--dash-loyalty-accent').trim() };
        });
        assert.ok(bounds.left >= 0 && bounds.right <= bounds.viewport, 'Challenge viewport fits ' + width + '/' + theme);
        assert.equal(bounds.nextPeek, true, 'Multiple-card layout retains the next-card peek');
        assert.match(bounds.snap, /x/);
        assert.equal(bounds.accent, 'rgb(242, 140, 0)', 'Jet2 tokens survive the last-loaded dark stylesheet');
        if (process.env.AEP_JET2_SCREENSHOTS) await page.screenshot({
          path: path.join(process.env.AEP_JET2_SCREENSHOTS, `jet2-loyalty-${width}-${theme}.png`), fullPage: true,
        });
      }
    }
    await page.setViewportSize({ width: 1500, height: 1100 });
    await page.locator('#loyaltyChallengeCarousel').focus();
    await page.keyboard.press('End');
    await page.waitForFunction(() => document.querySelector('#ContentCardContainerLoyalty article[data-primary="true"] h3')?.textContent === 'Adobe card 1');
    await page.evaluate(() => window.__subscription.callback({ propositions: [window.__cards[0]] }, async () => {}));
    await page.waitForFunction(() => document.querySelectorAll('#ContentCardContainerLoyalty article').length === 1);
    assert.equal(await page.locator('.loyalty-card-dots button').count(), 0, 'One card has no unnecessary carousel navigation');
    assert.equal(await page.locator('#loyaltyChallengeCarousel').evaluate(element =>
      Math.abs(element.scrollWidth - element.clientWidth) <= 1), true, 'Single card leaves no empty scroll space');
    await page.locator('[data-loyalty-preview="web"]').click();
    assert.equal(await page.locator('#loyaltyWebChallenge #ContentCardContainerLoyalty article').count(), 1);
    assert.equal(await page.locator('#loyaltyWebOffers .loyalty-featured-offer').count(), featuredOffers.length);
    for (const width of [1500, 390]) {
      await page.setViewportSize({ width, height: 1100 });
      for (const theme of ['light', 'dark']) {
        await page.mouse.move(0, 0);
        await page.locator('#profileHoverZone').dispatchEvent('mouseleave');
        await page.evaluate(theme => document.documentElement.setAttribute('data-aep-theme', theme), theme);
        assert.equal(await page.locator('#loyaltyWebPreview').evaluate(element =>
          element.getBoundingClientRect().width <= innerWidth), true, 'Web preview fits ' + width + '/' + theme);
        if (process.env.AEP_JET2_SCREENSHOTS) await page.screenshot({
          path: path.join(process.env.AEP_JET2_SCREENSHOTS, `jet2-loyalty-web-${width}-${theme}.png`), fullPage: true,
        });
      }
    }
    await page.setViewportSize({ width: 1500, height: 1100 });
    await page.locator('[data-loyalty-preview="mobile"]').click();
    assert.equal(await page.locator('.loyalty-phone #ContentCardContainerLoyalty article').count(), 1);
    await page.evaluate(() => window.__subscription.callback({ propositions: window.__cards }, async () => {}));
    await page.waitForFunction(() => document.querySelectorAll('#ContentCardContainerLoyalty article').length === 2);
    const control = page.locator('#loyaltyTasks [data-spend-purchase]');
    assert.equal(await page.locator('.loyalty-phone [data-spend-purchase]').count(), 0);
    assert.match(await page.locator('#loyaltyTasks').textContent(), /Progress not yet reported/);
    for (let number = 1; number <= 2; number++) {
      await control.click();
      await page.waitForFunction(() => typeof window.__releasePurchase === 'function');
      assert.equal(await control.isDisabled(), true);
      assert.equal(await page.evaluate(() => window.__sdkPurchases.length), number);
      spend = number * 10;
      await page.evaluate(() => { window.__releasePurchase(); delete window.__releasePurchase; });
      await page.waitForFunction(() => window.LoyaltyDemoSpendDebug.getLatest()?.sdkAccepted === true);
      assert.equal(await page.evaluate(() => window.LoyaltyDemoSpendDebug.getLatest().poll.responses.length), 0);
      assert.doesNotMatch(await page.locator('#loyaltyTasks').textContent(), new RegExp('£' + spend + ' spent'),
        'SDK acceptance alone never adds local Spend progress');
      assert.doesNotMatch(await page.locator('#ContentCardContainerLoyalty').textContent(), new RegExp('£' + spend + ' spent'),
        'The customer card also waits for Adobe state, not purchase acceptance');
      await page.waitForFunction(spend => window.LoyaltyDemoSpendDebug.getLatest()?.poll?.stopReason
        ?.startsWith('Adobe returned updated Spend: ' + spend + '.'), spend);
      assert.match(await page.locator('#loyaltyTasks').textContent(), new RegExp('£' + spend + ' spent'));
      assert.match(await page.locator('#ContentCardContainerLoyalty .loyalty-customer-spend').textContent(), new RegExp('£' + spend + ' spent'));
    }
    const purchases = await page.evaluate(() => window.__sdkPurchases);
    assert.notEqual(purchases[0].xdm._id, purchases[1].xdm._id);
    assert.notEqual(purchases[0].xdm.commerce.order.purchaseID, purchases[1].xdm.commerce.order.purchaseID);
    for (const purchase of purchases) {
      assert.equal(purchase.xdm.commerce.order.priceTotal, 10);
      assert.equal(purchase.xdm.commerce.order.currencyCode, 'GBP');
      assert.equal(purchase.xdm.productListItems[0].quantity, 1);
      assert.equal(purchase.xdm._demoemea.identification.core.loyaltyId, 'jet2-member-fixture');
      assert.equal(purchase.xdm._experience.ajo.loyalty.challenge.id, 'jet2-spend-fixture');
      assert.equal(purchase.xdm._experience.ajo.loyalty.challenge.metadata.taskId, task.taskId);
      assert.equal(purchase.xdm._experience.ajo.loyalty.challenge.metadata.qualification, 'notConfirmed');
      assert.equal(purchase.xdm._experience.decisioning, undefined);
    }
    assert.equal(await page.locator('#loyaltyFeaturedOffers').innerHTML(), featured, 'Cards and Spend never replace Featured Offers');
    assert.deepEqual(writes, [], 'No automatic signup, provider write or production request');
    assert.deepEqual(errors, []);
    assert.ok(demoSchemaChecks.includes('loyalty-challenge'), 'Loyalty event context prefers the narrow demo schema check');
    console.log('Jet2 Loyalty: shared docked controls, restored Tags, notification drawer, isolated settings, ranked cards, mobile/themes and real purchase contract passed.');

    await page.evaluate(() => window.EnvBarCompact.undock());
    await page.goto(origin + '/profile-viewer/qatar-loyalty-demo.html');
    await page.waitForFunction(() => document.getElementById('loyaltyTenant') && window.LoyaltyDemoSpendDebug);
    assert.equal(await page.title(), 'Qatar Airways | Loyalty');
    assert.equal(await page.locator('#qatarLoyaltyNs').count(), 1);
    assert.equal(await page.locator('#jet2LoyaltyNs').count(), 0);
    assert.equal(await page.locator('#qatarProfileReadiness').textContent(), 'Not loaded');
    assert.equal(await page.locator('#qatarStateReadiness').textContent(), 'Not yet read');
    assert.equal(await page.locator('#qatarPurchaseReadiness').textContent(), 'No purchase sent');
    assert.equal(await page.locator('#loyaltySurface').inputValue(),
      'web://127.0.0.1:' + server.address().port + '/profile-viewer/content-decision-live-edge.html#ContentCardContainerLoyalty');
    const tenantInput = page.locator('#loyaltyTenant');
    const tenantOptions = () => page.locator('#loyaltyTenantHistory option').evaluateAll(options => options.map(option => option.value));
    const enterTenant = async value => {
      await page.evaluate(() => window.EnvBarCompact.openOverlay({ pinned: true }));
      if (!await page.locator('.loyalty-settings').evaluate(element => element.open)) {
        await page.locator('.loyalty-settings summary').click();
      }
      await tenantInput.fill(value);
      await tenantInput.press('Tab');
    };
    await page.evaluate(() => {
      window.AepGlobalSandbox.setSelected('kirkham');
      window.EnvBarCompact.openOverlay({ pinned: true });
    });
    assert.equal(await tenantInput.getAttribute('list'), 'loyaltyTenantHistory');
    for (const value of ['_travelFixture', '_demoemea', '_travelFixture', '_experience', 'not a tenant', '']) {
      await enterTenant(value);
    }
    const setRegion = value => page.evaluate(next => {
      const select = document.getElementById('loyaltyRegion');
      select.value = next; select.dispatchEvent(new Event('change', { bubbles: true }));
    }, value);
    assert.deepEqual(await tenantOptions(), ['_travelFixture', '_demoemea'],
      'Valid entries are deduplicated and ordered by most recently used; invalid/reserved entries are not cached');
    await setRegion('nld2');
    await page.reload();
    await page.waitForFunction(() => document.getElementById('loyaltyTenantHistory'));
    assert.equal(await tenantInput.inputValue(), '_travelFixture', 'The last namespace survives reload');
    assert.equal(await page.locator('#loyaltyRegion').inputValue(), 'nld2', 'The State region override survives reload');
    assert.deepEqual(await tenantOptions(), ['_travelFixture', '_demoemea']);
    await page.evaluate(() => {
      window.EnvBarCompact.openOverlay({ pinned: true });
      window.AepGlobalSandbox.setSelected('apalmer');
    });
    assert.equal(await tenantInput.inputValue(), '', 'A different sandbox does not inherit the previous tenant');
    assert.equal(await page.locator('#loyaltyRegion').inputValue(), '', 'A different sandbox does not inherit the region override');
    assert.deepEqual(await tenantOptions(), []);
    await enterTenant('_apalmerFixture');
    await enterTenant('_demoemea');
    await page.evaluate(() => window.AepGlobalSandbox.setSelected('kirkham'));
    assert.equal(await tenantInput.inputValue(), '_travelFixture');
    assert.equal(await page.locator('#loyaltyRegion').inputValue(), 'nld2', 'Region overrides are restored per sandbox');
    await setRegion('');
    assert.deepEqual(await tenantOptions(), ['_travelFixture', '_demoemea']);
    await page.evaluate(() => window.AepGlobalSandbox.setSelected('apalmer'));
    assert.equal(await tenantInput.inputValue(), '_demoemea');
    assert.deepEqual(await tenantOptions(), ['_demoemea', '_apalmerFixture']);
    await page.evaluate(() => {
      const setItem = Storage.prototype.setItem;
      Storage.prototype.setItem = function (key, value) {
        if (key.startsWith('aep-loyalty-event-tenants-v1:')) throw new DOMException('Fixture: storage is disabled', 'SecurityError');
        return setItem.call(this, key, value);
      };
    });
    await enterTenant('_manualFixture');
    assert.equal(await tenantInput.inputValue(), '_manualFixture', 'Manual entry remains available if caching fails');
    assert.ok(await page.evaluate(() => window.LoyaltyDemoDiagnostics.getRecent().some(entry =>
      entry.event === 'tenant-history-unavailable' && entry.operation === 'write')),
      'Unavailable persistence is explicitly diagnosed');
    await page.reload();
    await page.waitForFunction(() => document.getElementById('loyaltyTenantHistory'));
    await page.evaluate(() => {
      window.EnvBarCompact.openOverlay({ pinned: true });
      window.AepGlobalSandbox.setSelected('apalmer');
    });
    assert.equal(await tenantInput.inputValue(), '_demoemea', 'A failed cache write never replaces the saved namespace');
    await page.evaluate(() => {
      window.EnvBarCompact.closeOverlay({ force: true });
      window.EnvBarCompact.openOverlay({ pinned: false });
    });
    await page.evaluate(() => {
      localStorage.setItem('aepDemoNavOwnerHandle', 'apalmer');
      window.AepGlobalSandbox.setSelected('apalmer');
      document.getElementById('loyaltyTenant').value = '_demoemea';
      window.__qatarPurchases = [];
      window.__qatarSdkEvents = [];
      window.DemoLabEdgeConfig.edgeConfigOverrides = () => ({ edgeConfigOverrides: { datastreamId: 'jet2-offline-stream' } });
      window.alloy = async (command, options) => {
        if (command === 'getIdentity') return { identity: { ECID: '12345678901234567890123456789012345678' } };
        if (command === 'subscribeRulesetItems') { window.__qatarSubscription = options; return; }
        if (command === 'sendEvent') window.__qatarSdkEvents.push(options);
        if (command === 'sendEvent' && options.xdm?.eventType === 'commerce.purchases') {
          window.__qatarPurchases.push(options);
          return { requestId: 'qatar-offline-accepted' };
        }
        if (command === 'sendEvent' && options.personalization?.surfaces?.[0]?.endsWith('#featured-offers')) {
          return { propositions: [{
            id: 'qatar-featured-proposition', scope: options.personalization.surfaces[0],
            scopeDetails: { decisionProvider: 'AJO', correlationID: 'qatar-featured-correlation' },
            items: [{ id: 'qatar-featured-wrapper',
              schema: 'https://ns.adobe.com/personalization/json-content-item',
              data: { content: { title: 'Claim fixture upgrade', image: '', text: window.__qatarOfferText || 'Fixture business upgrade',
                url: 'https://example.invalid/fixture-offer', ...(window.__qatarOfferText ? {
                  image: 'https://example.invalid/fixture.jpg', detailDescription: 'Fixture description from campaign',
                } : {}) } } }],
          }] };
        }
        if (command === 'sendEvent' && options.personalization?.surfaces?.[0]?.endsWith('#ContentCardContainerLoyalty') && window.__qatarSubscription) {
          const cards = [1, 2].map(rank => ({
            id: 'qatar-proposition-' + rank, scope: window.__qatarSubscription.surfaces[0],
            scopeDetails: { decisionProvider: 'AJO', rank, correlationID: 'qatar-correlation-' + rank },
            items: [{ id: 'qatar-item-' + rank, schema: 'https://ns.adobe.com/personalization/message/content-card',
              data: { content: { title: 'Adobe travel card ' + rank, body: 'Adobe supplied content' },
                meta: { challengeId: rank === 2 ? 'jet2-spend-fixture' : 'another-fixture' } } }],
          }));
          window.__qatarSubscription.callback({ propositions: cards }, async () => {});
        }
        return { propositions: [] };
      };
    });
    qatarProfileFail = true;
    await page.evaluate(() => window.DemoActions.open());
    await page.locator('#customerEmail').fill('qatar-fixture@example.invalid');
    await page.locator('#queryProfileBtn').click();
    await page.locator('#loyaltyRetryProfile').waitFor({ state: 'visible' });
    assert.match(await page.locator('#loyaltyStatus').textContent(), /Entity not found/);
    assert.equal(await page.locator('#loyaltyRun').isDisabled(), true);
    assert.deepEqual(await page.evaluate(() => window.__qatarSdkEvents), []);
    const failureDiagnostics = await page.evaluate(() => window.LoyaltyDemoDiagnostics.getRecent());
    assert.ok(failureDiagnostics.some(entry => entry.event === 'request-failed' &&
      entry.endpoint === '/api/profile/table' && entry.status === 404 && entry.category === 'profile-not-indexed'));
    assert.ok(failureDiagnostics.some(entry => entry.event === 'operation-failed'));
    assert.equal(JSON.stringify(failureDiagnostics).includes('qatar-fixture@example.invalid'), false);
    assert.equal(JSON.stringify(failureDiagnostics).includes('identifier='), false);
    await page.evaluate(() => window.EnvBarCompact.closeOverlay({ force: true }));
    await page.locator('#loyaltyRetryProfile').click();
    await page.waitForFunction(() => !document.getElementById('loyaltyRetryProfile').disabled);
    assert.equal(await page.locator('#loyaltyRetryProfile').isVisible(), true, 'Failed explicit retry remains recoverable');
    qatarProfileFail = false;
    const beforeRetryStateReads = stateReads.length;
    await page.locator('#loyaltyRetryProfile').click();
    await page.waitForFunction(() => document.getElementById('qatarProfileReadiness').textContent === 'Profile resolved' &&
      !document.getElementById('queryProfileBtn').disabled);
    await page.waitForFunction(() => document.getElementById('tuiPhSignal-loyaltyId')?.textContent === 'jet2-member-fixture');
    assert.deepEqual(await page.locator('#tuiPhPanel-0 dt').allTextContents(), ['Email', 'Phone', 'City']);
    assert.equal(await page.locator('#tuiPhSignal-loyaltyId').evaluate(element => {
      const panel = element.closest('[role="tabpanel"]');
      return document.getElementById(panel.getAttribute('aria-labelledby')).textContent;
    }), 'Loyalty');
    assert.equal(await page.locator('#tuiPhSignalLoyaltyIdCopy').isDisabled(), false);
    assert.equal(await page.locator('#loyaltyRetryProfile').isHidden(), true);
    assert.equal(stateReads.length, beforeRetryStateReads, 'Lookup retry does not schedule other operations');
    assert.deepEqual(await page.evaluate(() => window.__qatarSdkEvents), [], 'Lookup retry never sends SDK events');
    assert.ok(profileReads.slice(-3).every(read => read.identifier === 'qatar-fixture@example.invalid'),
      'Read retries preserve the selected identity');
    await clickDemoAction('refresh-content');
    await page.waitForFunction(() => document.querySelectorAll('#ContentCardContainerLoyalty article').length === 2 &&
      !document.getElementById('queryProfileBtn').disabled);
    await clickDemoAction('read-loyalty');
    await page.waitForFunction(() => document.querySelector('#loyaltyTasks [data-spend-purchase]') &&
      !document.getElementById('queryProfileBtn').disabled);
    assert.equal(stateReads.at(-1).profile_id, 'jet2-member-fixture');
    assert.equal(stateReads.at(-1).sandbox, 'apalmer');
    assert.equal(await page.locator('#loyaltyMember').inputValue(), 'jet2-member-fixture', 'The resolved State member fills the identifier field');
    assert.equal(await page.locator('#loyaltyMember').getAttribute('data-resolved'), 'jet2-member-fixture');
    assert.doesNotMatch(await page.locator('#loyaltyStatus').textContent(), /context changed/i, 'Filling the resolved member does not discard in-flight work');
    assert.match(await page.locator('#loyaltyTasks').textContent(), /QAR/);
    assert.ok((await page.evaluate(() => window.__qatarSubscription.surfaces[0])).includes('/content-decision-live-edge.html#ContentCardContainerLoyalty'));
    await page.waitForFunction(() => document.querySelectorAll('#ContentCardContainerLoyalty article').length === 2);
    await page.waitForFunction(() => document.getElementById('qatarCardReadiness').textContent === 'Adobe returned 2 cards');
    await page.waitForFunction(() => document.querySelector('.loyalty-featured-body h4')?.textContent === 'Fixture business upgrade');
    assert.equal(await page.locator('#qatarProfileReadiness').textContent(), 'Profile resolved');
    assert.equal(await page.locator('#qatarJoinReadiness').textContent(), 'Joined challenge reported by Adobe');
    assert.match(await page.locator('#qatarStateReadiness').textContent(), /^Read /);
    assert.equal(await page.locator('#ContentCardContainerLoyalty article').first().locator('h3').textContent(), 'Adobe travel card 2');
    assert.equal(await page.locator('#loyaltyReturnedOffers .loyalty-returned-offer').count(), 1,
      'Qatar renders the delivered JSON-content item without a Tags event rule');
    const qatarFeaturedOffer = JSON.parse(await page.locator('#loyaltyReturnedOffers .loyalty-returned-offer pre').textContent());
    assert.equal(qatarFeaturedOffer.id, 'qatar-featured-wrapper');
    assert.equal(qatarFeaturedOffer.idSource, 'wrapper-item');
    assert.equal(qatarFeaturedOffer.propositionId, 'qatar-featured-proposition');
    assert.equal(qatarFeaturedOffer.propositionItemId, 'qatar-featured-wrapper');
    assert.equal(qatarFeaturedOffer.cta, 'Claim fixture upgrade');
    assert.equal(qatarFeaturedOffer.url, 'https://example.invalid/fixture-offer');
    const featuredCard = page.locator('#loyaltyFeaturedOffers article').first();
    assert.doesNotMatch(await featuredCard.textContent(), /Adobe offer|Not specified/);
    assert.equal(await featuredCard.locator('.loyalty-merchant-logo').count(), 0);
    assert.equal(await featuredCard.locator('.loyalty-featured-cta').getAttribute('href'), 'https://example.invalid/fixture-offer');
    assert.equal(await featuredCard.locator('.loyalty-featured-art').evaluate(element => element.style.backgroundImage), '');
    assert.equal(await featuredCard.locator('[data-save-preview-offer]').textContent(), 'Send demo purchase');
    const profileUpdates = [];
    await page.route('**/api/profile/update', async route => {
      profileUpdates.push(route.request().postDataJSON());
      await route.fulfill({ json: { ok: true } });
    });
    await page.evaluate(() => {
      const toggle = document.getElementById('siteCloneDecisioningEnabledToggle');
      toggle.checked = true;
      toggle.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await page.locator('#dpmPanelTrigger').waitFor({ state: 'visible' });
    const mountedApply = await page.locator('#cdMicroProfileApply').elementHandle();
    await page.waitForTimeout(1300);
    assert.equal(await mountedApply.evaluate(button => button.isConnected), true,
      'Delayed boot retries cannot replace the mounted editor or discard its in-flight state');
    for (const width of [1500, 390]) {
      await page.setViewportSize({ width, height: 1100 });
      for (const theme of ['light', 'dark']) {
        await page.evaluate(value => document.documentElement.setAttribute('data-aep-theme', value), theme);
        assert.equal(await page.locator('#dpmPanelTrigger').isVisible(), true,
          'Qatar restores the Decisioning trigger at ' + width + 'px in ' + theme + ' mode');
        await page.locator('#dpmPanelTrigger').click();
        await page.locator('#dpmPanelShell.is-open').waitFor({ state: 'visible' });
        await page.waitForFunction(() => document.getElementById('cdMicroProfileTierValue')?.textContent === 'Platinum');
        assert.equal(await page.locator('#cdMicroProfileTier').isEnabled(), true);
        await page.locator('#dpmPanelClose').click();
      }
    }
    await page.setViewportSize({ width: 1500, height: 1100 });
    assert.deepEqual(profileUpdates, [], 'Opening the editor never applies profile changes');
    await page.locator('#dpmPanelTrigger').click();
    await page.locator('#dpmPanelShell.is-open').waitFor({ state: 'visible' });
    await page.waitForFunction(() => document.getElementById('cdMicroProfileTierValue')?.textContent === 'Platinum');
    const featuredRequestCount = () => page.evaluate(() => window.__qatarSdkEvents.filter(options =>
      options.personalization?.surfaces?.[0]?.endsWith('#featured-offers')).length);
    await page.locator('#dpmPanelShell.is-open').waitFor({ state: 'visible' });
    await page.waitForFunction(() => document.getElementById('cdMicroProfileTierValue')?.textContent === 'Platinum');
    const beforeProfileEdit = await featuredRequestCount();
    await page.locator('#cdMicroProfileTier').fill('2');
    await page.evaluate(() => new Promise(resolve => {
      window.addEventListener('decisioning-profile-updated', function settled(event) {
        if (event.detail?.loading || !event.detail?.ok) return;
        window.removeEventListener('decisioning-profile-updated', settled);
        resolve();
      });
      window.dispatchEvent(new CustomEvent('aep-profile-drawer-loaded', { detail: { found: true } }));
    }));
    assert.equal(await page.locator('#cdMicroProfileTier').inputValue(), '2',
      'A background re-read of the same profile keeps unsaved panel edits');
    await page.locator('#cdMicroProfileApply').click();
    await page.waitForFunction(() => !document.getElementById('cdMicroProfileApply').disabled);
    assert.match(await page.locator('#cdMicroProfileStatus').textContent(), /^Updated\./);
    assert.equal(profileUpdates.length, 1);
    assert.equal(profileUpdates[0].email, 'qatar-fixture@example.invalid');
    assert.equal(profileUpdates[0].ecid, '12345678901234567890123456789012345678');
    assert.equal(profileUpdates[0].sandbox, 'apalmer');
    assert.deepEqual(profileUpdates[0].updates, [
      { path: 'loyalty.tier', value: 'Gold' }, { path: 'loyaltyDetails.level', value: 'Gold' },
    ]);
    assert.equal(await featuredRequestCount(), beforeProfileEdit, 'Apply does not automatically re-evaluate offers');
    await page.evaluate(() => { window.__qatarOfferText = 'Fixture Gold offer'; });
    await page.locator('#cdMicroProfileRunBtn').click();
    await page.waitForFunction(() => document.querySelector('.loyalty-featured-body h4')?.textContent === 'Fixture Gold offer' &&
      !document.getElementById('queryProfileBtn').disabled);
    assert.equal(await featuredRequestCount(), beforeProfileEdit + 1,
      'Panel Run explicitly re-requests Featured Offers for the same person after an attribute edit');
    assert.equal(await featuredCard.locator('.loyalty-featured-description').textContent(), 'Fixture description from campaign',
      'Changed creative updates even when Adobe returns the same wrapper ID');
    assert.match(await featuredCard.locator('.loyalty-featured-art').evaluate(element => element.style.backgroundImage), /fixture\.jpg/);
    assert.match(await featuredCard.locator('.loyalty-featured-art').evaluate(element => element.style.backgroundImage), /linear-gradient/,
      'A branded fallback remains behind an unavailable image');
    assert.equal(await page.locator('#ContentCardContainerLoyalty article').count(), 2);
    await page.locator('#dpmPanelClose').click();
    await page.evaluate(() => {
      const toggle = document.getElementById('siteCloneDecisioningEnabledToggle');
      toggle.checked = false;
      toggle.dispatchEvent(new Event('change', { bubbles: true }));
    });
    assert.equal(await page.locator('#dpmPanelTrigger').isVisible(), false, 'The Enable control still hides the editor');
    await page.locator('.loyalty-phone-nav [data-phone-view="rewards"]').click();
    for (const theme of ['light', 'dark']) {
      await page.setViewportSize({ width: 390, height: 1100 });
      await page.evaluate(value => document.documentElement.setAttribute('data-aep-theme', value), theme);
      assert.equal(await featuredCard.locator('.loyalty-featured-cta').isVisible(), true,
        await featuredCard.locator('.loyalty-featured-cta').evaluate(element => {
          const hidden = [];
          for (let node = element; node; node = node.parentElement) {
            const style = getComputedStyle(node);
            if (node.hidden || style.display === 'none' || style.visibility === 'hidden') {
              hidden.push({ id: node.id, className: node.className, display: style.display, hidden: node.hidden });
            }
          }
          return 'Returned offer CTA has hidden ancestors: ' + JSON.stringify(hidden);
        }));
      assert.equal(await featuredCard.evaluate(element => element.scrollWidth <= element.clientWidth), true,
        'Featured creative fits the mobile card in ' + theme + ' mode');
    }
    await page.setViewportSize({ width: 1500, height: 1100 });
    const purchasesBeforeCta = await page.evaluate(() => window.__qatarPurchases.length);
    const popupPromise = page.waitForEvent('popup');
    await featuredCard.locator('.loyalty-featured-cta').click();
    const popup = await popupPromise;
    await popup.waitForLoadState('domcontentloaded');
    assert.equal(popup.url(), 'https://example.invalid/fixture-offer');
    await popup.close();
    assert.equal(await page.evaluate(() => window.__qatarPurchases.length), purchasesBeforeCta,
      'Opening the campaign destination never sends a demo purchase');
    await featuredCard.click();
    assert.match(await page.locator('#loyaltyDecisionOfferSheet').textContent(), /Claim fixture upgrade/);
    assert.equal(await page.locator('#loyaltyDecisionOfferSheet .loyalty-featured-cta').getAttribute('href'),
      'https://example.invalid/fixture-offer');
    await page.keyboard.press('Tab');
    assert.equal(await page.evaluate(() => document.activeElement?.classList.contains('loyalty-featured-cta')), true,
      'The dialog CTA is keyboard accessible');
    await page.locator('#loyaltyDecisionOfferSheet [aria-label="Close offer"]').click();
    await page.evaluate(() => window.dispatchEvent(new CustomEvent('ajo:featured-offers', { detail: {
      context: window.LoyaltyDemoFeaturedOffers.getContext(), offers: [{
      id: 'unsafe-fixture', merchant: 'Fixture', title: 'Unsafe fixture', cta: 'Open',
      url: 'javascript:alert(1)', image: 'javascript:alert(1)',
    }] } })));
    assert.equal(await page.locator('#loyaltyFeaturedOffers .loyalty-featured-cta').count(), 0);
    assert.equal(await page.locator('#loyaltyFeaturedOffers .loyalty-featured-art').evaluate(element => element.style.backgroundImage), '',
      'Unsafe image and CTA URLs are not rendered');
    await page.evaluate(() => window.dispatchEvent(new CustomEvent('ajo:featured-offers', { detail: {
      context: window.LoyaltyDemoFeaturedOffers.getContext(), offers:
      Array.from({ length: 9 }, (_, index) => ({ id: 'travel-' + index, merchant: 'Travel', title: 'Offer ' + index })),
    } })));
    assert.equal(await page.locator('#loyaltyFeaturedOffers .loyalty-featured-offer').count(), 9);
    await page.locator('[data-loyalty-preview="web"]').click();
    assert.equal(await page.locator('#loyaltyWebChallenge #ContentCardContainerLoyalty article').count(), 2);
    for (const theme of ['light', 'dark']) {
      await page.setViewportSize({ width: 390, height: 1100 });
      await page.evaluate(value => document.documentElement.setAttribute('data-aep-theme', value), theme);
      assert.equal(await page.locator('#loyaltyWebPreview').evaluate(element => element.getBoundingClientRect().width <= innerWidth), true);
      assert.equal(await page.locator('.qatar-presenter').evaluate(element => {
        const bounds = element.getBoundingClientRect();
        return bounds.left >= 0 && bounds.right <= innerWidth && element.scrollWidth <= element.clientWidth;
      }), true, 'Presenter guide fits small viewport in ' + theme + ' mode');
    }
    await page.setViewportSize({ width: 1500, height: 1100 });
    await page.locator('#loyaltyTasks [data-spend-purchase]').click();
    await page.waitForFunction(() => window.__qatarPurchases.length === 1);
    const qatarPurchase = await page.evaluate(() => window.__qatarPurchases[0]);
    assert.equal(qatarPurchase.xdm.commerce.order.currencyCode, 'QAR');
    assert.equal(qatarPurchase.xdm.productListItems[0].currencyCode, 'QAR');
    assert.equal(qatarPurchase.xdm.commerce.order.priceTotal, 10);
    await page.waitForFunction(() => document.getElementById('qatarPurchaseReadiness').textContent.includes('Accepted by Web SDK'));
    assert.match(await page.locator('#qatarPurchaseReadiness').textContent(), /qualification not confirmed/);
    assert.equal(await page.locator('#loyaltyPartnerOffers').isVisible(), false);
    spend = 30;
    await page.waitForFunction(() => window.LoyaltyDemoSpendDebug.getLatest()?.poll?.stopReason
      ?.startsWith('Adobe returned updated Spend: 30.'));
    // The accepted purchase schedules background Content Card reads that replace the status text and
    // ignore clicks while busy; let them finish so the state reads below are deterministic.
    await page.waitForFunction(() => window.LoyaltyDemoContentCardDebug.getRefresh()?.status === 'stopped',
      null, { timeout: 45000 });
    const refreshQatarState = async () => {
      const before = stateReads.length;
      await clickDemoAction('read-loyalty');
      await page.waitForFunction(() => document.getElementById('loyaltyStatus').textContent.includes('Task state refreshed from Adobe.') &&
        !document.getElementById('queryProfileBtn').disabled);
      assert.ok(stateReads.length > before);
    };
    const qatarSpendControl = page.locator('#loyaltyTasks [data-spend-purchase]');
    qatarDefinitionSingleTrans = true;
    await refreshQatarState();
    assert.match(await qatarSpendControl.textContent(), /QAR\s*50/, 'A challenge-level single transaction exposes QAR 50');
    assert.equal(await page.locator('.loyalty-phone [data-spend-purchase]').count(), 0);
    const staleQatarSpendControl = await qatarSpendControl.elementHandle();
    qatarDefinitionSingleTrans = false;
    await refreshQatarState();
    assert.match(await qatarSpendControl.textContent(), /QAR\s*10/, 'Cumulative Spend retains the QAR 10 control');
    await staleQatarSpendControl.evaluate(button => { button.disabled = false; button.click(); });
    await page.waitForFunction(() => document.getElementById('loyaltyStatus').textContent.includes(
      'Resolve this Loyalty member and retrieve an active opted-in Spend task') &&
      !document.getElementById('queryProfileBtn').disabled);
    assert.equal(await page.evaluate(() => window.__qatarPurchases.length), 1,
      'A stale QAR 50 control cannot send after the task changes to cumulative');
    await staleQatarSpendControl.dispose();
    qatarDefinitionSingleTrans = true;
    task.variables.spendMin = 60;
    await refreshQatarState();
    assert.equal(await qatarSpendControl.count(), 0, 'QAR 50 cannot satisfy a higher single-transaction target');
    task.variables.spendMin = 50;
    task.variables.currencyCode = 'GBP';
    await refreshQatarState();
    assert.equal(await qatarSpendControl.count(), 0, 'An explicit currency mismatch still blocks the purchase');
    delete task.variables.currencyCode;
    task.variables.exclude = { valuesSet: ['*'] };
    await refreshQatarState();
    assert.equal(await qatarSpendControl.count(), 0, 'An excluded SKU still blocks the purchase');
    delete task.variables.exclude;
    qatarDefinitionSingleTrans = false;
    qatarChallengeSingleTrans = true;
    await refreshQatarState();
    assert.match(await qatarSpendControl.textContent(), /QAR\s*50/, 'The challenge state also enforces the single transaction');
    qatarChallengeSingleTrans = false;
    task.variables.singleTrans = true;
    await refreshQatarState();
    assert.match(await qatarSpendControl.textContent(), /QAR\s*50/, 'A task-level single transaction also exposes QAR 50');
    task.variables.singleTrans = false;
    qatarDefinitionSingleTrans = true;
    await refreshQatarState();
    assert.equal(await page.evaluate(() => window.__qatarPurchases.length), 1, 'State reads never send a purchase');
    await qatarSpendControl.click();
    await page.waitForFunction(() => window.__qatarPurchases.length === 2 &&
      window.LoyaltyDemoSpendDebug.getLatest()?.sdkAccepted === true);
    const qatarSinglePurchase = await page.evaluate(() => window.__qatarPurchases[1]);
    assert.equal(qatarSinglePurchase.xdm.eventType, 'commerce.purchases');
    assert.equal(qatarSinglePurchase.xdm.commerce.purchases.value, 1);
    assert.equal(qatarSinglePurchase.xdm.commerce.order.priceTotal, 50);
    assert.equal(qatarSinglePurchase.xdm.commerce.order.currencyCode, 'QAR');
    assert.equal(qatarSinglePurchase.xdm.productListItems.length, 1);
    assert.equal(qatarSinglePurchase.xdm.productListItems[0].priceTotal, 50);
    assert.equal(qatarSinglePurchase.xdm.productListItems[0].currencyCode, 'QAR');
    assert.equal(qatarSinglePurchase.xdm.productListItems[0].quantity, 1);
    assert.equal(qatarSinglePurchase.xdm.identityMap.ECID[0].id, '12345678901234567890123456789012345678');
    assert.equal(qatarSinglePurchase.xdm.identityMap.Email[0].id, 'qatar-fixture@example.invalid');
    assert.equal(qatarSinglePurchase.xdm.identityMap.loyaltyId[0].id, 'jet2-member-fixture');
    assert.equal(qatarSinglePurchase.xdm._demoemea.identification.core.loyaltyId, 'jet2-member-fixture');
    assert.equal(qatarSinglePurchase.xdm._experience.ajo.loyalty.challenge.id, 'jet2-spend-fixture');
    assert.equal(qatarSinglePurchase.xdm._experience.ajo.loyalty.challenge.metadata.taskId, 'jet2-spend-task-fixture');
    assert.equal(qatarSinglePurchase.xdm._experience.ajo.loyalty.challenge.metadata.qualification, 'notConfirmed');
    assert.notEqual(qatarSinglePurchase.xdm._id, qatarPurchase.xdm._id);
    assert.notEqual(qatarSinglePurchase.xdm.commerce.order.purchaseID, qatarPurchase.xdm.commerce.order.purchaseID);
    assert.match(await page.locator('#loyaltyTasks').textContent(), /QAR\s*30 spent/,
      'SDK acceptance does not change the reported Spend');
    spend = 50;
    await page.waitForFunction(() => window.LoyaltyDemoSpendDebug.getLatest()?.poll?.stopReason
      ?.startsWith('Adobe returned updated Spend: 50.'));
    assert.match(await page.locator('#loyaltyTasks').textContent(), /QAR\s*50 spent/,
      'Progress only changes after the Adobe state read');
    assert.match(await page.locator('#loyaltyTasks').textContent(), /0\s*\/\s*1/,
      'Reaching the goal does not fabricate task completion');
    await page.evaluate(() => {
      const input = document.getElementById('loyaltyMember');
      input.value = ''; input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    const beforeClearedRead = stateReads.length;
    await clickDemoAction('read-loyalty');
    while (stateReads.length === beforeClearedRead) await page.waitForTimeout(50);
    await page.waitForFunction(() => /^Read /.test(document.getElementById('loyaltyUpdated').textContent) &&
      !document.getElementById('queryProfileBtn').disabled);
    assert.equal(stateReads.at(-1).profile_id, 'jet2-member-fixture', 'Clearing the field resolves the member again');
    assert.equal(await page.locator('#loyaltyMember').inputValue(), 'jet2-member-fixture', 'The re-resolved member fills the cleared field');
    await page.evaluate(() => {
      const input = document.getElementById('loyaltyMember');
      input.value = 'manual-member-fixture'; input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    assert.equal(await page.locator('#loyaltyMember').getAttribute('data-resolved'), null, 'Typing turns the value into a manual override');
    const beforeManualRead = stateReads.length;
    await clickDemoAction('read-loyalty');
    while (stateReads.length === beforeManualRead) await page.waitForTimeout(50);
    await page.waitForFunction(() => /^Read /.test(document.getElementById('loyaltyUpdated').textContent) &&
      !document.getElementById('queryProfileBtn').disabled);
    assert.equal(stateReads.at(-1).profile_id, 'manual-member-fixture', 'A typed member identifier overrides the resolved one');
    assert.equal(await page.locator('#loyaltyMember').inputValue(), 'manual-member-fixture');
    qatarStateFail = true;
    await clickDemoAction('read-loyalty');
    await page.waitForFunction(() => document.getElementById('qatarReadinessError').textContent.includes('Offline Loyalty state unavailable'));
    assert.equal(await page.locator('#qatarStateReadiness').textContent(), 'Last read unavailable or may be stale');
    assert.equal(await page.locator('#qatarJoinReadiness').textContent(), 'Participation not yet read');
    await page.evaluate(() => {
      const input = document.getElementById('customerEmail');
      input.value = 'another-fixture@example.invalid';
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    assert.equal(await page.locator('#qatarProfileReadiness').textContent(), 'Not loaded');
    assert.equal(await page.locator('#qatarPurchaseReadiness').textContent(), 'No purchase sent');
    assert.equal(await page.locator('#qatarCardReadiness').textContent(), 'Not requested or no response captured');
    assert.equal(await page.locator('#loyaltyMember').inputValue(), '', 'An identity change clears the member identifier');
    assert.equal(await page.locator('#qatarReadinessError').isHidden(), true);
    assert.equal(await page.evaluate(() => window.__qatarPurchases.length), 2, 'No purchase replay on error or identity change');
    await page.evaluate(() => {
      const surface = document.getElementById('loyaltySurface');
      surface.value = 'web://example.invalid/other#ContentCardContainerLoyalty';
      surface.dispatchEvent(new Event('input', { bubbles: true }));
      window.AepGlobalSandbox.setSelected('kirkham');
    });
    assert.equal(await page.locator('#loyaltySurface').inputValue(),
      'web://127.0.0.1:' + server.address().port + '/profile-viewer/content-decision-live-edge.html#ContentCardContainerLoyalty',
      'Sandbox change restores the shared surface');
    const resetPage = await context.newPage();
    resetPage.on('pageerror', error => errors.push(error.message));
    await resetPage.addInitScript(() => {
      sessionStorage.setItem('aep-demo-visitor-reset-v1', JSON.stringify({
        version: 1, id: 'qatar-reset-fixture', oldEcid: '1'.repeat(38),
        status: 'error', orgId: 'fixture', prefix: 'qatarLoyalty', sandbox: 'apalmer',
      }));
      window.__resetEcid = '1'.repeat(38);
      window.__resetCommands = [];
      window.alloy = async command => {
        window.__resetCommands.push(command);
        return command === 'getIdentity' ? { identity: { ECID: window.__resetEcid } } : {};
      };
    });
    await resetPage.goto(origin + '/profile-viewer/qatar-loyalty-demo.html');
    await resetPage.locator('#aepLabRetryVisitorVerification').waitFor({ state: 'visible' });
    await resetPage.waitForFunction(() => window.LoyaltyDemoDiagnostics);
    assert.equal(await resetPage.locator('#queryProfileBtn').isDisabled(), true, 'Reset recovery comes before Profile lookup');
    assert.equal(await resetPage.locator('#aepLabRetryVisitorReset').isVisible(), true);
    resetPage.once('dialog', dialog => dialog.dismiss());
    await resetPage.locator('#aepLabRetryVisitorReset').click();
    assert.equal(await resetPage.evaluate(() => window.AepDemoVisitorReset.isBlocked()), true,
      'Cancelling a fresh reset cannot unblock a failed verification');
    await resetPage.locator('#aepLabRetryVisitorVerification').click();
    await resetPage.waitForFunction(() => window.AepDemoVisitorReset.getState().status === 'error');
    assert.equal(await resetPage.locator('#aepLabRetryVisitorVerification').isVisible(), true);
    assert.equal(await resetPage.locator('#queryProfileBtn').isDisabled(), true);
    for (const theme of ['light', 'dark']) {
      await resetPage.setViewportSize({ width: 390, height: 900 });
      await resetPage.evaluate(value => document.documentElement.setAttribute('data-aep-theme', value), theme);
      assert.equal(await resetPage.locator('#aepLabVisitorResetStatus').evaluate(element =>
        element.scrollWidth <= element.clientWidth), true, 'Recovery controls fit the mobile banner in ' + theme);
    }
    await resetPage.evaluate(() => { window.__resetEcid = '2'.repeat(38); });
    await resetPage.locator('#aepLabRetryVisitorVerification').click();
    await resetPage.locator('#aepLabVisitorResetStatus').waitFor({ state: 'hidden' });
    assert.equal(await resetPage.evaluate(() => window.AepDemoVisitorReset.isBlocked()), false);
    assert.equal(await resetPage.locator('#queryProfileBtn').isEnabled(), true);
    assert.equal(await resetPage.evaluate(() => sessionStorage.getItem('aep-demo-visitor-reset-v1')), null);
    assert.ok((await resetPage.evaluate(() => window.__resetCommands)).every(command => command === 'getIdentity'),
      'Verification recovery issues identity reads only');
    await resetPage.close();
    assert.deepEqual(writes, []);
    assert.deepEqual(errors, []);
  } finally {
    if (browser) await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
