'use strict';
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs/promises');
const path = require('node:path');
const { chromium } = require('playwright');
const OLD = '12345678901234567890123456789012345678';
const FRESH = '22345678901234567890123456789012345678';
const root = path.resolve(__dirname, '../web/profile-viewer/shared');

async function fixture({ legacy = false, lostReservation = false, lostCommit = false, wrongField = false,
  unsigned = false, changedEdgeOnReserve = false, wrongIdentity = false } = {}) {
  const server = http.createServer(async (req, res) => {
    if (['/generator.js', '/strip.js', '/actions.js'].includes(req.url)) {
      res.setHeader('content-type', 'text/javascript');
      res.end(await fs.readFile(path.join(root, {
        '/generator.js': 'demo-profile-generator.js', '/strip.js': 'demo-env-strip-spectrum.js', '/actions.js': 'demo-actions.js',
      }[req.url])));
    } else res.end('<!doctype html><html><body><div id="mount"></div>' +
      '<script src="/strip.js"></script><script src="/actions.js"></script><script src="/generator.js"></script>' +
      '<script>DemoEnvStripSpectrum.mountSpectrumShell(document.getElementById("mount"),{prefix:"fixture"});' +
      'DemoActions.init();DemoProfileGenerator.init({prefix:"fixture"});</script></body></html>');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext();
  const origin = 'http://127.0.0.1:' + server.address().port;
  await context.addInitScript(({ old, fresh, legacy, unsigned }) => {
    const reset = sessionStorage.getItem('fixtureReset') === '1';
    const ecid = reset ? fresh : old;
    window.fixture = { ecid, loads: 0 };
    window.firebase = { auth: () => ({ currentUser: unsigned ? { uid: 'anon', isAnonymous: true } : { uid: 'verified-user' } }) };
    window.AepLabSandboxSync = { getAuthHeaders: async () => ({ Authorization: 'Bearer fixture-only' }) };
    window.AepGlobalSandbox = { getSandboxName: () => 'apalmer' };
    window.DemoLabEdgeConfig = { edgeConfigOverrides: () => ({ datastreamId: 'offline' }) };
    window.DemoTagsInjection = { ensureAlloyReady: async () => async command => {
      if (command === 'getIdentity') return { identity: { ECID: window.fixture.ecid } };
      throw new Error('No experience event or enrollment is allowed in this fixture.');
    } };
    window.AepDemoVisitorReset = {
      isBlocked: () => false, getState: () => ({ status: reset ? 'complete' : 'idle' }),
      reset: async () => { sessionStorage.setItem('fixtureReset', '1'); location.reload(); },
    };
    if (legacy && !sessionStorage.getItem('fixtureLegacySeeded')) {
      sessionStorage.setItem('fixtureLegacySeeded', '1');
      sessionStorage.setItem('lloyds-demo-registration-v1:apalmer', JSON.stringify({
        phase: 'unconfirmed', sandbox: 'apalmer', email: 'legacy@example.com',
        ecid: fresh, firstName: 'Legacy', lastName: 'Demo', customerId: 'CRM-1',
        loyaltyId: 'LOYALTY-1', propensity: 0, points: 0,
      }));
    }
    document.addEventListener('click', event => { if (event.target.id === 'queryProfileBtn') window.fixture.loads++; });
  }, { old: OLD, fresh: FRESH, legacy, unsigned });
  const calls = [], intents = new Map(), stored = new Map();
  let counter = 7, corrupt = wrongField;
  const prefs = () => ({ uid: 'verified-user', sandbox: 'apalmer', baseEmail: 'demo+tag@example.com',
    counterN: counter, nextScaledEmail: `demo+tag-18122026-${counter}@example.com` });
  await context.route('**/api/**', async route => {
    const req = route.request(), url = new URL(req.url()), body = req.postDataJSON();
    calls.push({ path: url.pathname, method: req.method(), body, namespace: url.searchParams.get('namespace') });
    if (url.pathname === '/api/profile/generate' && req.method() === 'GET') {
      const intentId = url.searchParams.get('intentId');
      if (!intentId) return route.fulfill({ json: { ok: true, prefs: prefs() } });
      return route.fulfill({ status: intents.has(intentId) ? 200 : 404,
        json: intents.has(intentId) ? { ok: true, intent: intents.get(intentId) } : { error: 'Reservation not found; reconcile manually.' } });
    }
    if (url.pathname === '/api/profile/generate' && body.action === 'reserve') {
      assert.equal(body.target, 'aep');
      assert.equal(body.previousEcid, OLD);
      assert.equal(body.ecid, FRESH);
      assert.ok(!intents.has(body.intentId));
      const expected = {
        '_demoemea.identification.core.email': prefs().nextScaledEmail,
        '_demoemea.identification.core.ecid': FRESH,
        'person.name.firstName': body.firstName || 'Random',
        '_demoemea.industryFsi.financialProducts.mortgage': false,
        '_demoemea.scoring.core.propensityScore': 0,
        'personalFinances.creditScores': [{ score: 0, provider: 'Test' }],
        testProfile: true,
      };
      const intent = { uid: 'verified-user', sandbox: 'apalmer', intentId: body.intentId,
        ecid: FRESH, scaledEmail: prefs().nextScaledEmail, state: 'reserved',
        persistenceAttributes: expected, industry: body.industry, context: body.context };
      counter++;
      intents.set(body.intentId, intent);
      if (changedEdgeOnReserve) await page.evaluate(() => {
        window.DemoLabEdgeConfig.edgeConfigOverrides = () => ({ datastreamId: 'changed' });
      });
      if (lostReservation) return route.abort('failed');
      return route.fulfill({ json: { ok: true, intent } });
    }
    if (url.pathname === '/api/profile/generate' && body.action === 'commit') {
      const intent = intents.get(body.intentId);
      assert.equal(intent.state, 'reserved');
      assert.equal(body.ecid, FRESH);
      intent.state = 'accepted';
      stored.set(intent.scaledEmail, intent);
      if (lostCommit) return route.abort('failed');
      return route.fulfill({ json: { ok: true, intent } });
    }
    if (url.pathname === '/api/profile/table') {
      const value = url.searchParams.get('identifier');
      const record = stored.get(value) || [...stored.values()].find(record => record.ecid === value);
      const rows = [];
      function flatten(value, path) {
        if (value && typeof value === 'object') {
          for (const [key, child] of Object.entries(value)) flatten(child, path ? path + '.' + key : key);
        } else rows.push({ path, value: typeof value === 'boolean' || typeof value === 'number' ? String(value) : value,
          valueType: typeof value });
      }
      if (record) flatten(record.persistenceAttributes, '');
      if (corrupt) rows.find(row => row.path.endsWith('mortgage')).value = 'true';
      if (wrongIdentity && rows.length) rows.find(row => row.path.endsWith('.ecid')).value = OLD;
      return route.fulfill({ json: { sandbox: 'apalmer', found: !!record, rows } });
    }
    throw new Error('Unexpected mocked API: ' + req.method() + ' ' + url.pathname);
  });
  const page = await context.newPage();
  await page.goto(origin);
  const open = async () => {
    await page.evaluate(() => window.DemoActions.open());
    await page.locator('#aepDemoCreateProfileBtn').click(); await page.waitForTimeout(20);
  };
  const submit = async () => {
    await open();
    await page.locator('#aepDemoGenerationIndustry').selectOption('fsi');
    await page.locator('#aepDemoGenerationFirstName').fill('Custom');
    await page.locator('#aepDemoGenerationSubmit').click();
  };
  return { page, context, calls, intents, stored, open, submit,
    uncorrupt() { corrupt = false; },
    async close() { await context.close(); await browser.close(); await new Promise(resolve => server.close(resolve)); } };
}
async function run() {
  let f = await fixture();
  try {
    await f.open();
    assert.equal(await f.page.locator('#aepDemoGenerationIndustry option').count(), 7);
    assert.equal(await f.page.locator('#aepDemoGenerationLoyalty').isChecked(), false);
    await f.page.locator('#aepDemoGenerationIndustry').selectOption('retail');
    await f.page.locator('#aepDemoGenerationLoyalty').check();
    await f.page.locator('#aepDemoGenerationRefresh').click();
    await f.page.keyboard.press('Escape');
    await f.page.locator('#aepDemoActionsPanel').waitFor({ state: 'visible' });
    assert.equal(await f.page.evaluate(() => document.activeElement.id), 'aepDemoCreateProfileBtn',
      'Native generator Escape restores the same profile panel and creator focus');
    assert.equal(await f.page.evaluate(() => window.fixture.loads), 0, 'Modal restoration never looks up a profile');
    await f.page.keyboard.press('Escape');
    assert.equal(await f.page.locator('#aepDemoActionsPanel').isVisible(), false,
      'The restored panel keeps native Escape dismissal');
    assert.equal(f.calls.filter(call => call.method === 'POST').length, 0);
    await f.submit();
    await f.page.waitForFunction(() => document.getElementById('aepDemoGenerationStatus')?.textContent.startsWith('Profile ready:'));
    assert.equal(f.calls.filter(call => call.body?.action === 'reserve').length, 1);
    assert.equal(f.calls.filter(call => call.body?.action === 'commit').length, 1);
    assert.deepEqual(f.calls.filter(call => call.path === '/api/profile/table').map(call => call.namespace), ['email', 'ecid']);
    assert.equal(await f.page.locator('#customerEmail').inputValue(), [...f.stored.keys()][0]);
    assert.equal(await f.page.evaluate(() => window.fixture.loads), 1);
  } finally { await f.close(); }
  f = await fixture({ wrongField: true });
  try {
    await f.submit();
    await f.page.waitForFunction(() => document.getElementById('aepDemoGenerationStatus')?.textContent.includes('writable fields differ'));
    assert.equal(await f.page.evaluate(() => window.fixture.loads), 0);
    f.uncorrupt();
    await f.open();
    await f.page.locator('#aepDemoGenerationRecover').click();
    await f.page.waitForFunction(() => document.getElementById('aepDemoGenerationStatus')?.textContent.startsWith('Profile ready:'));
    assert.equal(f.calls.filter(call => call.body?.action === 'commit').length, 1);
  } finally { await f.close(); }
  for (const mode of ['lostReservation', 'lostCommit']) {
    f = await fixture({ [mode]: true });
    try {
      await f.submit();
      await f.page.waitForFunction(() => document.getElementById('aepDemoGenerationStatus')?.textContent.includes('Receipt retained'));
      await f.page.reload();
      await f.open();
      await f.page.locator('#aepDemoGenerationRecover').click();
      await f.page.waitForFunction(() => /Profile ready:|still processing/.test(document.getElementById('aepDemoGenerationStatus')?.textContent));
      assert.equal(f.calls.filter(call => call.body?.action === 'reserve').length, 1);
      assert.equal(f.calls.filter(call => call.body?.action === 'commit').length, mode === 'lostCommit' ? 1 : 0);
    } finally { await f.close(); }
  }
  f = await fixture({ unsigned: true });
  try {
    await f.open();
    assert.match(await f.page.locator('#aepDemoGenerationStatus').textContent(), /Sign in/);
    await f.page.locator('#aepDemoGenerationSubmit').click();
    assert.equal(f.calls.length, 0, 'Anonymous sessions cannot fall back to local allocation');
  } finally { await f.close(); }
  f = await fixture({ changedEdgeOnReserve: true });
  try {
    await f.submit();
    await f.page.waitForFunction(() => document.getElementById('aepDemoGenerationStatus')?.textContent.includes('Receipt retained'));
    assert.equal(f.calls.filter(call => call.body?.action === 'reserve').length, 1);
    assert.equal(f.calls.filter(call => call.body?.action === 'commit').length, 0,
      'A datastream change after reservation cannot commit the stale identity');
  } finally { await f.close(); }
  f = await fixture({ wrongIdentity: true });
  try {
    await f.submit();
    await f.page.waitForFunction(() => document.getElementById('aepDemoGenerationStatus')?.textContent.includes('different identity'));
    assert.equal(await f.page.evaluate(() => window.fixture.loads), 0);
    assert.equal(f.calls.filter(call => call.body?.action === 'commit').length, 1);
  } finally { await f.close(); }
  f = await fixture();
  try {
    await f.page.evaluate(() => {
      window.AepProfileGenPrefsSync = { flushPendingSave: async () => ({ ok: false, error: 'Pending save failed' }) };
    });
    await f.open();
    assert.match(await f.page.locator('#aepDemoGenerationStatus').textContent(), /Pending save failed/);
    assert.equal(f.calls.length, 0, 'Pending preference failures block before network allocation');
  } finally { await f.close(); }
  f = await fixture();
  try {
    await f.page.evaluate(() => {
      window.AepLabSandboxSync.getAuthHeaders = async () => {
        window.firebase.auth = () => ({ currentUser: { uid: 'another-account' } });
        return { Authorization: 'Bearer fixture-only' };
      };
    });
    await f.open();
    assert.match(await f.page.locator('#aepDemoGenerationStatus').textContent(), /changed before submission/);
    assert.equal(f.calls.length, 0, 'Account switches during async authentication stop before any API call');
  } finally { await f.close(); }
  console.log('Shared generator browser: preview/cancel, seven industries, fresh SDK identity, exact Email/ECID writable values, zero/false/arrays, lost response recovery, no replay and sign-in passed.');
}
async function runLegacy() {
  const f = await fixture({ legacy: true });
  try {
    await f.open();
    const original = await f.page.evaluate(() => sessionStorage.getItem('lloyds-demo-registration-v1:apalmer'));
    assert.equal(await f.page.locator('#aepDemoGenerationSubmit').isDisabled(), true);
    await f.page.locator('#aepDemoGenerationRecover').click();
    await f.page.waitForFunction(() => document.getElementById('aepDemoGenerationStatus')?.textContent.includes('still processing'));
    assert.equal(f.calls.filter(call => call.method !== 'GET').length, 0);
    assert.equal(await f.page.evaluate(() => sessionStorage.getItem('lloyds-demo-registration-v1:apalmer')), original);
    await f.page.reload();
    await f.open();
    assert.equal(await f.page.locator('#aepDemoGenerationSubmit').isDisabled(), true);
    console.log('Lloyds legacy registration: retained receipt, blocked regeneration, read-only recovery and reload passed.');
  } finally { await f.close(); }
}
module.exports = { run, runLegacy };
if (require.main === module) run().catch(error => { console.error(error); process.exitCode = 1; });
