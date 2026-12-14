'use strict';
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const OLD = '12345678901234567890123456789012345678';
const fresh = n => String(n + 2) + OLD.slice(1);

async function main() {
  const { createPreviewServer } = await import('./preview-cp-decisioning.mjs');
  const server = createPreviewServer();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = 'http://127.0.0.1:' + server.address().port;
  let browser;
  try {
    browser = await chromium.launch({ headless: true });
    const context = await browser.newContext({ viewport: { width: 1500, height: 1000 } });
    const creates = [], lookups = [], errors = [];
    const records = new Map();
    let delay = 0, unavailable = false, unknownWrite = false, wrongSandbox = false, wrongField = false;
    let capabilityAvailable = true;
    await context.addInitScript(({ old }) => {
      localStorage.setItem('aepDemoNavOwnerHandle', 'kirkham');
      if (!localStorage.getItem('aepGlobalSandboxName')) localStorage.setItem('aepGlobalSandboxName', 'kirkham');
      const reset = sessionStorage.getItem('aep-demo-visitor-reset-v1');
      if (reset) {
        const count = Number(sessionStorage.getItem('fixture-visitor-count') || '0') + 1;
        sessionStorage.setItem('fixture-visitor-count', String(count));
        sessionStorage.setItem('fixture-ecid', sessionStorage.getItem('fixture-same-ecid') ?
          JSON.parse(reset).oldEcid : String(count + 1) + old.slice(1));
      }
      const ecid = sessionStorage.getItem('fixture-ecid') || old;
      window.fixtureEcid = ecid;
      window.fixtureEvents = [];
      window.alloy = async (command, payload) => {
        if (command === 'getIdentity') return { identity: { ECID: ecid } };
        if (command === 'sendEvent') window.fixtureEvents.push(payload);
        return {};
      };
      document.cookie = 'kndctr_TEST_AdobeOrg_identity=fixture; Path=/';
    }, { old: OLD });
    await context.route('**/*', async route => {
      const req = route.request(), url = new URL(req.url());
      if (url.origin !== origin) return route.fulfill({ body: '', contentType: 'text/javascript' });
      if (!url.pathname.startsWith('/api/')) return route.continue();
      let data = { ok: true };
      if (url.pathname === '/api/aep') data = { status: 200, platform_response: { sandboxes: [
        { name: 'kirkham', title: 'Kirkham fixture', type: 'development', state: 'active' },
        { name: 'other-demo', title: 'Other fixture', type: 'development', state: 'active' },
      ] } };
      else if (url.pathname === '/api/profile/generate') {
        if (req.method() === 'GET') return route.fulfill({ json: {
          supported: capabilityAvailable, registrationMode: 'loyalty-demo', sandbox: url.searchParams.get('sandbox'),
        } });
        const body = req.postDataJSON();
        creates.push(body);
        assert.equal(body.registrationMode, 'loyalty-demo');
        assert.notEqual(body.ecid, body.previousEcid);
        records.set(body.email, body);
        if (unknownWrite) return route.abort('failed');
        data = { ok: true, accepted: true, sandbox: body.sandbox, email: body.email, ecid: body.ecid,
          xdmKey: '_demoemea', receipt: { stage: 'inlet-accepted', retrySafe: false }, persistenceAttributes: {} };
      } else if (url.pathname === '/api/profile/table') {
        const email = url.searchParams.get('identifier'), record = records.get(email);
        lookups.push({ email, time: Date.now(), sandbox: url.searchParams.get('sandbox') });
        data = { found: false, rows: [], sandbox: url.searchParams.get('sandbox') };
        if (record && !unavailable && delay-- <= 0) {
          const expected = {
            'person.name.firstName': record.firstName, 'person.name.lastName': record.lastName,
            '_demoemea.identification.core.email': record.email, '_demoemea.identification.core.ecid': record.ecid,
            '_demoemea.identification.core.crmId': record.customerId,
            '_demoemea.identification.core.loyaltyId': record.loyaltyId,
            '_demoemea.scoring.core.propensityScore': wrongField ? 0 : record.propensity,
            '_demoemea.loyaltyDetails.points': record.points, testProfile: true,
            ...Object.fromEntries(['collect', 'share', 'personalize.content', 'marketing.any', 'marketing.email',
              'marketing.sms', 'marketing.push', 'marketing.whatsApp', 'marketing.call', 'marketing.fax',
              'marketing.postalMail', 'marketing.commercialEmail'].map(path => [`consents.${path}.val`, 'y'])),
          };
          data = { found: true, profileEmail: email, ecid: record.ecid,
            sandbox: wrongSandbox ? 'wrong-sandbox' : record.sandbox, rows: Object.entries(expected)
              .map(([path, value]) => ({ path, value, valueType: typeof value })) };
        }
      } else if (url.pathname === '/api/ajo-loyalty') {
        assert.equal(req.method(), 'GET', 'Registration does not sign up a Loyalty member');
        data = { ok: true, data: url.searchParams.get('action') === 'config' ? { namespace: 'loyaltyId' } : { challengeList: [] } };
      } else if (url.pathname === '/api/profile/consent') data = { found: true, channels: {} };
      else if (url.pathname === '/api/profile/events') data = { events: [] };
      else if (url.pathname === '/api/profile/audiences') data = { realized: [], exited: [] };
      else if (url.pathname === '/api/env-bar-config') data = { config: null };
      else if (url.pathname === '/api/events/generator-targets') data = { targets: [] };
      else if (url.pathname === '/api/tags/reactor') data = { ok: true, items: [] };
      else if (url.pathname === '/api/events/datastreams') data = { data: [] };
      else if (url.pathname === '/api/image-hosting/library') data = { items: [] };
      return route.fulfill({ json: data });
    });
    const page = await context.newPage();
    page.on('pageerror', error => errors.push(error.message));
    const setup = async () => {
      await page.waitForFunction(() => !!document.getElementById('loyaltyRetryProfile'));
      await page.evaluate(() => {
        window.DemoTagsInjection.ensureAlloyReady = async () => window.alloy;
        window.DemoLabEdgeConfig.edgeConfigOverrides = () => ({});
        window.EnvBarCompact.undock();
        window.envBar.openOverlay({ pinned: true });
      });
    };
    const register = async () => {
      await setup();
      await page.locator('#loyaltyCreateProfile').click();
      await page.locator('#loyaltyRegistrationFirstName').fill('Alex');
      await page.locator('#loyaltyRegistrationLastName').fill('Demo');
      await page.locator('#loyaltyRegistrationForm input[type=checkbox]').check();
      const email = await page.locator('#loyaltyRegistrationEmail').inputValue();
      assert.match(email, /^kirkham\+\d{8}-\d{2,}@adobetest\.com$/);
      await Promise.all([page.waitForEvent('load'), page.locator('#loyaltyRegistrationSubmit').click()]);
      await setup();
      return email;
    };
    await page.goto(origin + '/profile-viewer/lloyds-loyalty-demo.html');
    await setup();
    assert.equal(await page.locator('#queryProfileBtn + #loyaltyCreateProfile').count(), 1);
    capabilityAvailable = false;
    await page.locator('#loyaltyCreateProfile').click();
    await page.locator('#loyaltyRegistrationFirstName').fill('Alex');
    await page.locator('#loyaltyRegistrationLastName').fill('Demo');
    await page.locator('#loyaltyRegistrationForm input[type=checkbox]').check();
    await page.locator('#loyaltyRegistrationSubmit').click();
    await page.waitForFunction(() => document.getElementById('loyaltyRegistrationFormStatus').textContent.includes('not available'));
    assert.equal(creates.length, 0);
    assert.equal(await page.evaluate(() => sessionStorage.getItem('aep-demo-visitor-reset-v1')), null);
    await page.locator('#loyaltyRegistrationClose').click();
    capabilityAvailable = true;
    delay = 1;
    const email1 = await register();
    await page.waitForFunction(() => document.getElementById('loyaltyRegistrationStatus').textContent.startsWith('Profile ready.'), { timeout: 20000 });
    assert.equal(creates.length, 1);
    assert.equal(creates[0].ecid, fresh(0));
    assert.equal(await page.locator('#customerEmail').inputValue(), email1);
    assert.equal(await page.locator('#lloydsLoyaltyNs').inputValue(), 'email');
    assert.equal(await page.locator('#loyaltyHomeName').textContent(), 'Alex');
    await page.waitForFunction(() => document.getElementById('loyaltyRegistrationReadiness').textContent.includes('Loyalty: state verified'));
    assert.match(await page.locator('#loyaltyRegistrationReadiness').textContent(), /Journey: not verified/);
    await page.evaluate(() => {
      document.getElementById('loyaltyLocationPanel').showPopover();
      document.getElementById('loyaltyAbandon').click();
    });
    await page.waitForFunction(() => window.fixtureEvents.some(e => e.xdm?.eventType === 'rewards.interest'));
    const event = await page.evaluate(() => window.fixtureEvents.find(e => e.xdm?.eventType === 'rewards.interest'));
    assert.equal(event.xdm._demoemea.identification.core.ecid, creates[0].ecid);
    assert.equal(event.xdm._demoemea.identification.core.email, email1);

    unavailable = true;
    const email2 = await register();
    await page.waitForFunction(() => document.getElementById('loyaltyRegistrationStatus').textContent.includes('Waiting for Profile'));
    assert.equal(creates.length, 2);
    assert.notEqual(creates[1].ecid, creates[0].ecid);
    assert.notEqual(email2, email1);
    // Advance the real controller's timers, not a shortened production polling limit.
    await page.clock.install();
    for (let i = 0; i < 32; i++) { await page.clock.runFor(3000); await page.waitForTimeout(10); }
    await page.waitForFunction(() => document.getElementById('loyaltyRegistrationStatus').textContent.includes('Profile still processing'));
    assert.equal(creates.length, 2);
    assert.equal(await page.locator('#loyaltyRegistrationRecovery').isVisible(), true);
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.locator('#loyaltyRegistrationCopy').click();
    const copied = await page.evaluate(() => navigator.clipboard.readText());
    assert.match(copied, /Email: kirkham\+\d{8}-\d+@adobetest.com/);
    for (const label of ['Customer ID:', 'Loyalty ID:', 'ECID:', 'Sandbox: kirkham']) assert.ok(copied.includes(label));
    await page.locator('#loyaltyRegistrationWait').click();
    unavailable = false; wrongField = true;
    await page.clock.runFor(3000); await page.waitForTimeout(100);
    assert.equal(await page.locator('#customerEmail').inputValue(), '', 'Partial attributes are not automatically loaded');
    wrongField = false;
    await page.clock.runFor(3000);
    await page.waitForFunction(() => document.getElementById('loyaltyRegistrationStatus').textContent.startsWith('Profile ready.'));
    assert.equal(creates.length, 2, 'Keep waiting never repeats ingestion');
    assert.equal(await page.locator('#customerEmail').inputValue(), email2);
    await page.clock.resume();

    // Reload preserves an acknowledged registration, and Retry lookup only reads.
    await page.reload(); await setup();
    await page.locator('#loyaltyRegistrationRetry').click();
    await page.waitForFunction(() => document.getElementById('loyaltyHomeName').textContent === 'Alex');
    assert.equal(creates.length, 2);

    await page.evaluate(() => {
      document.getElementById('sandboxSelect').value = 'other-demo';
      document.getElementById('sandboxSelect').dispatchEvent(new Event('change'));
    });
    await setup();
    await page.locator('#loyaltyCreateProfile').click();
    assert.match(await page.locator('#loyaltyRegistrationEmail').inputValue(), /^other-demo\+/);
    await page.locator('#loyaltyRegistrationForm details summary').click();
    await page.locator('#loyaltyRegistrationEmailPrefix').fill('team');
    await page.locator('#loyaltyRegistrationEmailDomain').fill('adobetest.com');
    await page.locator('#loyaltyRegistrationEmailConvention').click();
    assert.match(await page.locator('#loyaltyRegistrationEmail').inputValue(), /^team\+/);
    await page.locator('#loyaltyRegistrationClose').click();
    assert.equal(creates.length, 2, 'Sandbox switching and editing conventions do not write profiles');
    await page.evaluate(() => {
      document.getElementById('sandboxSelect').value = 'kirkham';
      document.getElementById('sandboxSelect').dispatchEvent(new Event('change'));
    });
    unknownWrite = true; wrongSandbox = true;
    const email3 = await register();
    await page.waitForFunction(() => /different or unverified sandbox/.test(
      document.getElementById('loyaltyRegistrationStatus').textContent));
    assert.equal(creates.length, 3);
    assert.equal(await page.locator('#customerEmail').inputValue(), '', 'Wrong-sandbox responses cannot auto-load');
    wrongSandbox = false;
    await page.locator('#loyaltyRegistrationRetry').click();
    await page.waitForFunction(() => document.getElementById('loyaltyRegistrationStatus').textContent.startsWith('Profile ready.'));
    assert.equal(await page.locator('#customerEmail').inputValue(), email3);
    assert.equal(creates.length, 3, 'Unknown write outcome is recovered by verified lookup, never resubmission');
    await page.evaluate(() => sessionStorage.setItem('fixture-same-ecid', '1'));
    await register();
    await page.waitForFunction(() => window.AepDemoVisitorReset.getState().status === 'error');
    assert.equal(creates.length, 3, 'Same-ECID reset stops before ingestion');
    assert.equal(await page.locator('#customerEmail').inputValue(), '');
    assert.equal(errors.length, 0, errors.join('\n'));
    console.log('Lloyds registration browser: creation, isolated visitors, auto-load, 90s recovery, retries, switching, unknown outcomes, isolation failure and subsequent events passed.');
    await context.close();
  } finally {
    await browser?.close();
    await new Promise(resolve => server.close(resolve));
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
