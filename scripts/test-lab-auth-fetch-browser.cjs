'use strict';

const assert = require('node:assert/strict');
const path = require('node:path');
const { test } = require('node:test');
const { chromium } = require('playwright');

const SYNC_SCRIPT = path.join(__dirname, '../web/profile-viewer/aep-lab-sandbox-sync.js');

function firebaseStub() {
  window.__signOutCalls = 0;
  const user = {
    email: 'tester@adobe.com',
    getIdToken: async () => 'fixture-token',
    reload: async () => {},
  };
  const auth = {
    currentUser: user,
    onAuthStateChanged(cb) { setTimeout(() => cb(user), 0); return () => {}; },
    onIdTokenChanged() { return () => {}; },
    signInAnonymously: async () => user,
    signOut: async () => { window.__signOutCalls++; },
  };
  window.firebaseDatabaseConfig = { apiKey: 'fixture-key' };
  window.firebase = { apps: [{}], initializeApp() {}, auth: () => auth };
}

async function openPage(browser, { withFirebase }) {
  const page = await browser.newPage();
  const requests = [];
  await page.route('**/*', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    if (url.pathname.startsWith('/api/')) {
      requests.push({ url: req.url(), authorization: req.headers().authorization });
      if (url.pathname === '/api/denied') {
        return route.fulfill({
          status: 403,
          contentType: 'application/json',
          body: JSON.stringify({ ok: false, code: 'SANDBOX_GRANT_REQUIRED', error: 'No grant' }),
        });
      }
      if (url.pathname === '/api/forbidden-other') {
        return route.fulfill({ status: 403, contentType: 'application/json', body: '{"code":"OTHER"}' });
      }
      return route.fulfill({ contentType: 'application/json', body: '{"ok":true}', headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' } });
    }
    return route.fulfill({ contentType: 'text/html', body: '<!doctype html><html><body class="home-dashboard-concierge"></body></html>' });
  });
  await page.goto('http://aep.test/profile-viewer/profile.html');
  if (withFirebase) await page.evaluate(firebaseStub);
  await page.addScriptTag({ path: SYNC_SCRIPT });
  return { page, requests };
}

test('authFetch attaches the lab token, preserves explicit Authorization and stays same-origin', async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const { page, requests } = await openPage(browser, { withFirebase: true });
    const ok = await page.evaluate(async () => {
      const res = await window.AepLabSandboxSync.authFetch('/api/profile/table?x=1', { headers: { Accept: 'application/json' } });
      return (await res.json()).ok;
    });
    assert.equal(ok, true);
    assert.equal(requests[0].authorization, 'Bearer fixture-token');

    await page.evaluate(() => window.AepLabSandboxSync.authFetch('/api/x', { headers: { authorization: 'Bearer explicit' } }));
    assert.equal(requests[1].authorization, 'Bearer explicit');

    await page.evaluate(() => window.AepLabSandboxSync.authFetch('http://other.test/api/leak'));
    assert.equal(requests[2].url, 'http://other.test/api/leak');
    assert.equal(requests[2].authorization, undefined);
  } finally {
    await browser.close();
  }
});

test('authFetch raises the grant-denied event and notice without logging the user out', async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const { page } = await openPage(browser, { withFirebase: true });
    const result = await page.evaluate(async () => {
      const events = [];
      let forcedLogout = 0;
      window.addEventListener('aep-sandbox-grant-denied', (e) => events.push(e.detail));
      window.addEventListener('aep-access-forced-logout', () => { forcedLogout++; });
      const res = await window.AepLabSandboxSync.authFetch('/api/denied');
      const body = await res.json();
      await window.AepLabSandboxSync.authFetch('/api/forbidden-other');
      return { status: res.status, body, events, forcedLogout, signOutCalls: window.__signOutCalls };
    });
    assert.equal(result.status, 403);
    assert.equal(result.body.code, 'SANDBOX_GRANT_REQUIRED');
    assert.deepEqual(result.events.map((d) => [d.code, d.url]), [['SANDBOX_GRANT_REQUIRED', '/api/denied']]);
    assert.equal(result.forcedLogout, 0);
    assert.equal(result.signOutCalls, 0);
    const notice = page.locator('.aep-sandbox-grant-notice');
    assert.equal(await notice.count(), 1);
    assert.equal(await notice.locator('a').getAttribute('href'), 'home.html?accessSetup=1');
    await notice.locator('button').click();
    assert.equal(await page.locator('.aep-sandbox-grant-notice').count(), 0);
  } finally {
    await browser.close();
  }
});

test('authFetch falls back to plain fetch when Firebase is not configured', async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const { page, requests } = await openPage(browser, { withFirebase: false });
    const status = await page.evaluate(async () => (await window.AepLabSandboxSync.authFetch('/api/sandboxes')).status);
    assert.equal(status, 200);
    assert.equal(requests.length, 1);
    assert.equal(requests[0].authorization, undefined);
  } finally {
    await browser.close();
  }
});
