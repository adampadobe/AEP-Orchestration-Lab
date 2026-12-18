const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { chromium } = require('playwright');

const root = path.resolve(__dirname, '../web');
const home = 'http://aep.test/profile-viewer/home-new.html';

// Stub only the Firebase SDK boundary; Home, sandbox sync and onboarding are the real scripts.
function installFirebaseFixture() {
  const listeners = new Set();
  const tokenListeners = new Set();
  const calls = window.__firebaseCalls = [];
  function makeUser(kind) {
    if (!kind) return null;
    return {
      uid: kind === 'adobe' ? 'fixture-adobe' : 'fixture-anonymous',
      email: kind === 'adobe' ? 'demo@adobe.com' : null,
      displayName: kind === 'adobe' ? 'Demo User' : null,
      isAnonymous: kind !== 'adobe',
      getIdToken: () => window.__fixtureTokenError && kind === 'adobe'
        ? Promise.reject(new Error('Fixture token failure'))
        : Promise.resolve('fixture-id-token'),
      reload: () => Promise.resolve(),
      updateProfile: () => Promise.resolve(),
    };
  }
  const auth = {
    currentUser: makeUser(sessionStorage.getItem('fixtureFirebaseUser')),
    onAuthStateChanged(callback) {
      listeners.add(callback);
      setTimeout(() => { if (listeners.has(callback)) callback(auth.currentUser); }, 0);
      return () => listeners.delete(callback);
    },
    onIdTokenChanged(callback) {
      tokenListeners.add(callback);
      setTimeout(() => { if (tokenListeners.has(callback)) callback(auth.currentUser); }, 0);
      return () => tokenListeners.delete(callback);
    },
    signInAnonymously() {
      calls.push('anonymous');
      setUser('anonymous');
      return Promise.resolve({ user: auth.currentUser });
    },
    signInWithEmailAndPassword(email, password) {
      calls.push('login');
      if (password !== 'fixture-password') {
        return Promise.reject({ code: 'auth/invalid-credential' });
      }
      setUser('adobe');
      return Promise.resolve({ user: auth.currentUser });
    },
    createUserWithEmailAndPassword() {
      calls.push('signup');
      setUser('adobe');
      return Promise.resolve({ user: auth.currentUser });
    },
    signOut() {
      calls.push('signout');
      setUser('');
      return Promise.resolve();
    },
  };
  function setUser(kind) {
    if (kind) sessionStorage.setItem('fixtureFirebaseUser', kind);
    else sessionStorage.removeItem('fixtureFirebaseUser');
    auth.currentUser = makeUser(kind);
    setTimeout(() => {
      for (const listener of listeners) listener(auth.currentUser);
      for (const listener of tokenListeners) listener(auth.currentUser);
    }, 0);
  }
  window.firebase = {
    apps: [],
    initializeApp() { this.apps.push({}); },
    auth: () => auth,
  };
}

async function fixture(browser, options = {}) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await context.newPage();
  const requests = [];
  const sandboxRequests = [];
  let status = options.status || 'approved';
  await page.addInitScript(({ user, mode, verifiedAt, workspaceName, workspaceSlug, tokenError, sandboxHost }) => {
    window.__fixtureTokenError = !!tokenError;
    if (sandboxHost) window.__FIREBASE_CONFIG__ = { projectId: 'adbe-gcp0819' };
    if (sessionStorage.getItem('fixtureInitialized')) return;
    sessionStorage.setItem('fixtureInitialized', '1');
    if (user) sessionStorage.setItem('fixtureFirebaseUser', user);
    if (mode) localStorage.setItem('aepAccessMode', mode);
    if (verifiedAt) localStorage.setItem('aepLabEmailVerifiedAt', String(verifiedAt));
    if (workspaceName) localStorage.setItem('aepWorkspaceName', workspaceName);
    if (workspaceSlug) localStorage.setItem('aepWorkspaceSlug', workspaceSlug);
  }, options);
  await page.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.hostname === 'www.gstatic.com' && url.pathname.endsWith('/firebase-app-compat.js')) {
      return route.fulfill({ contentType: 'application/javascript', body: `(${installFirebaseFixture.toString()})();` });
    }
    if (url.hostname === 'www.gstatic.com' && /firebase-(auth|database)-compat\.js$/.test(url.pathname)) {
      return route.fulfill({ contentType: 'application/javascript', body: '' });
    }
    if (url.hostname !== 'aep.test') return route.abort();
    if (url.pathname.startsWith('/api/')) {
      requests.push({ path: url.pathname, method: route.request().method() });
      if (url.pathname === '/api/lab/sandbox-access') {
        if (status !== 'approved') {
          return route.fulfill({ status: 403, json: { ok: false, error: 'Approved Adobe lab account required.' } });
        }
        if (route.request().method() === 'POST') {
          const body = route.request().postDataJSON();
          sandboxRequests.push({ sandbox: body.sandbox, status: 'pending' });
          return route.fulfill({ status: 202, json: { ok: true, status: 'pending', sandbox: body.sandbox } });
        }
        return route.fulfill({
          json: {
            ok: true,
            activeSandboxNames: ['demo'],
            grantedSandboxes: [],
            requests: sandboxRequests,
          },
        });
      }
      if (url.pathname === '/api/lab/lab-access/status') {
        if (status === 'timeout' || status === 'delayed-pending') await new Promise(resolve => setTimeout(resolve, 8500));
        if (status === 'stale-pending') await new Promise(resolve => setTimeout(resolve, 300));
        if (status === 'http-error') return route.fulfill({ status: 503, json: { ok: false } });
        if (status === 'forbidden') return route.fulfill({ status: 403, json: { ok: false } });
        if (status === 'http-false-success') return route.fulfill({ status: 503, json: { ok: true, status: 'approved' } });
        if (status === 'malformed') return route.fulfill({ contentType: 'application/json', body: '{' });
        if (status === 'delayed-pending') return route.fulfill({ json: { ok: true, status: 'pending' } });
        if (status === 'stale-pending') return route.fulfill({ json: { ok: true, status: 'pending' } });
        return route.fulfill({ json: { ok: true, status } });
      }
      if (url.pathname === '/api/lab/lab-access/request-approval-signup') {
        status = 'pending';
        return route.fulfill({ json: { ok: true, pendingApproval: true, emailSent: true } });
      }
      if (url.pathname === '/api/lab/lab-access/request-approval') {
        return route.fulfill({ json: { ok: true, pendingApproval: !!options.savePending } });
      }
      if (url.pathname === '/api/lab/workspace-auth/register-from-id-token') {
        return route.fulfill({ json: { ok: true, workspaceName: 'Demo User', workspaceSlug: 'demo' } });
      }
      if (url.pathname === '/api/lab/workspace-profile') return route.fulfill({ json: { ok: true } });
      return route.fulfill({ status: 503, json: {} });
    }
    const file = path.resolve(root, '.' + url.pathname);
    if (!file.startsWith(root + path.sep)) return route.abort();
    try {
      const type = { '.html': 'text/html', '.css': 'text/css', '.js': 'application/javascript', '.json': 'application/json' }[path.extname(file)];
      return route.fulfill({ contentType: type, body: await fs.readFile(file) });
    } catch (error) {
      if (error.code === 'ENOENT') return route.fulfill({ status: 404, body: '' });
      throw error;
    }
  });
  return { context, page, requests, setStatus: value => { status = value; } };
}

async function assertSandboxCards(page) {
  await page.locator('.home-paths').waitFor();
  await page.waitForFunction(() => document.querySelectorAll('[data-home-sandbox-path]:not([hidden])').length === 3);
  assert.ok(await page.locator('.home-paths').getByRole('link', { name: 'Generate profiles', exact: true }).isVisible());
  assert.ok(await page.locator('.home-paths a[href="brand-scraper.html"]').isVisible());
}

async function main() {
  const browser = await chromium.launch({
    headless: true,
    ...(process.env.CHROME_EXECUTABLE_PATH ? { executablePath: process.env.CHROME_EXECUTABLE_PATH } : {}),
  });
  try {
    {
      const { context, page, requests } = await fixture(browser);
      try {
        await page.goto(home);
        await page.locator('#aepAccessOnbStepSignIn:visible').waitFor();
        await page.waitForFunction(() => window.__firebaseCalls.includes('anonymous'));
        assert.equal(await page.locator('.home-paths').count(), 0, 'anonymous Firebase sync does not bypass the Home gate');
        await page.locator('#aepAccessOnbSecondaryAuthBtn').click();
        await page.locator('#aepAccessOnbEmail').fill('outside@example.com');
        await page.locator('#aepAccessOnbPassword').fill('fixture-password');
        await page.locator('#aepAccessOnbPrimaryAuthBtn').click();
        await page.waitForFunction(() => document.querySelector('#aepAccessOnbMsg').textContent.includes('@adobe.com'));
        assert.equal(await page.evaluate(() => window.__firebaseCalls.includes('login')), false);
        await page.locator('#aepAccessOnbEmail').fill('demo@adobe.com');
        await page.locator('#aepAccessOnbPassword').fill('incorrect-password');
        await page.locator('#aepAccessOnbPrimaryAuthBtn').click();
        await page.waitForFunction(() => document.querySelector('#aepAccessOnbMsg').textContent.includes('Incorrect password'));
        assert.equal(await page.locator('.home-paths').count(), 0, 'failed login does not mount workflows');
        await page.locator('#aepAccessOnbPassword').fill('fixture-password');
        await page.locator('#aepAccessOnbPrimaryAuthBtn').click();
        await page.locator('#aepAccessOnbStepMode:visible').waitFor();
        await page.waitForFunction(() =>
          Array.from(document.querySelector('#aepAccessOnbSandboxGrantSelect').options)
            .some(option => option.value === 'demo'));
        const grantRequest = page.waitForRequest(request =>
          request.url().endsWith('/api/lab/sandbox-access') && request.method() === 'POST');
        await page.locator('#aepAccessOnbSandboxGrantBtn').click();
        const submittedGrant = await grantRequest;
        assert.deepEqual(JSON.parse(submittedGrant.postData()), { sandbox: 'demo' });
        await page.waitForFunction(() => document.querySelector('#aepAccessOnbSandboxGrantStatus').textContent.includes('pending administrator approval'));
        await page.locator('#aepAccessOnbSaveBtn').click();
        await assertSandboxCards(page);
        assert.ok(requests.some(r => r.path === '/api/lab/lab-access/request-approval' && r.method === 'POST'));

        await page.reload();
        await assertSandboxCards(page);
        assert.equal(await page.locator('#aepAccessOnbStepSignIn:visible').count(), 0, 'restored approved session skips the gate');
        await Promise.all([
          page.waitForURL('**/profile-viewer/profile-generation.html'),
          page.locator('.home-paths').getByRole('link', { name: 'Generate profiles', exact: true }).click(),
        ]);
        await page.goBack();
        await assertSandboxCards(page);

        page.once('dialog', dialog => dialog.dismiss());
        await page.locator('#aepAccessToggleWorkspace').click();
        await assertSandboxCards(page);

        page.on('dialog', dialog => dialog.accept());
        await page.locator('#aepAccessToggleWorkspace').click();
        await page.locator('#aepAccessOnbStepMode:visible').waitFor();
        assert.equal(await page.locator('#aepAccessOnbWorkspace').isChecked(), true);
        await page.locator('#aepAccessOnbFirstName').fill('Demo');
        await page.locator('#aepAccessOnbLastName').fill('User');
        await page.locator('#aepAccessOnbSaveBtn').click();
        await page.locator('#homePathsSandboxHint:visible').waitFor();
        await page.waitForFunction(() => document.querySelector('#aepAccessToggleWorkspace').getAttribute('aria-pressed') === 'true');
        assert.equal(await page.locator('[data-home-sandbox-path]:visible').count(), 0);
        assert.ok(await page.locator('.home-paths a[href="brand-scraper.html"]').isVisible());
        assert.ok(requests.some(r => r.path === '/api/lab/workspace-profile' && r.method === 'POST'));
        await page.reload();
        await page.locator('#homePathsSandboxHint:visible').waitFor();
        assert.equal(await page.locator('[data-home-sandbox-path]:visible').count(), 0, 'restored workspace keeps sandbox workflows hidden');
        assert.ok(await page.locator('.home-paths a[href="demo-discovery.html?collection=reusable-experiences"]').isVisible());
        await page.locator('#aepAccessToggleSandbox').click();
        await assertSandboxCards(page);
        await page.locator('#aepAccessToggleWorkspace').click();
        await page.waitForFunction(() => document.querySelector('#aepAccessToggleWorkspace').getAttribute('aria-pressed') === 'true');
        assert.equal(await page.locator('[data-home-sandbox-path]:visible').count(), 0, 'saved workspace switches without repeating onboarding');
      } finally {
        await context.close();
      }
    }
    {
      const { context, page, setStatus } = await fixture(browser, { status: 'missing' });
      try {
        await page.goto(home);
        await page.locator('#aepAccessOnbStepSignIn:visible').waitFor();
        await page.locator('#aepAccessOnbSignupFirstName').fill('Demo');
        await page.locator('#aepAccessOnbSignupLastName').fill('User');
        await page.locator('#aepAccessOnbEmail').fill('demo@adobe.com');
        await page.locator('#aepAccessOnbPassword').fill('fixture-password');
        await page.locator('#aepAccessOnbPasswordConfirm').fill('fixture-password');
        await page.locator('#aepAccessOnbPrimaryAuthBtn').click();
        await page.locator('#aepAccessOnbHoldPanel:visible').waitFor();
        assert.equal(await page.locator('.home-paths').count(), 0);
        await page.reload();
        await page.locator('#aepAccessOnbHoldPanel:visible').waitFor();
        assert.equal(await page.locator('.home-paths').count(), 0, 'pending approval remains gated on reload');
        setStatus('approved');
        await page.locator('#aepAccessOnbHoldLoginBtn').click();
        assert.equal(await page.locator('#aepAccessOnbEmail').inputValue(), 'demo@adobe.com');
        await page.locator('#aepAccessOnbPassword').fill('fixture-password');
        await page.locator('#aepAccessOnbPrimaryAuthBtn').click();
        await page.locator('#aepAccessOnbStepMode:visible').waitFor();
        await page.locator('#aepAccessOnbSaveBtn').click();
        await assertSandboxCards(page);
      } finally {
        await context.close();
      }
    }
    {
      const { context, page } = await fixture(browser, {
        user: 'adobe', mode: 'workspace', status: 'pending', workspaceName: 'Demo User',
        workspaceSlug: 'demo', verifiedAt: Date.now(),
      });
      try {
        await page.goto(home);
        await page.locator('#aepAccessOnbHoldPanel:visible').waitFor();
        assert.equal(await page.locator('.home-paths').count(), 0);
        assert.equal(await page.evaluate(() => window.firebase.auth().currentUser), null, 'pending account is signed out');
        assert.deepEqual(await page.evaluate(() => [
          localStorage.getItem('aepAccessMode'),
          localStorage.getItem('aepWorkspaceName'),
          localStorage.getItem('aepWorkspaceSlug'),
          localStorage.getItem('aepLabEmailVerifiedAt'),
        ]), [null, null, null, null], 'pending lockout clears the saved mode, workspace and verification');
        await page.reload();
        await page.locator('#aepAccessOnbHoldPanel:visible').waitFor();
        assert.equal(await page.locator('.home-paths').count(), 0, 'pending restored account stays gated on reload');
      } finally {
        await context.close();
      }
    }
    for (const options of [{ status: 'error' }, { status: 'forbidden', sandboxHost: true }]) {
      const { context, page } = await fixture(browser, options);
      try {
        await page.goto(home);
        await page.locator('#aepAccessOnbStepSignIn:visible').waitFor();
        await page.locator('#aepAccessOnbSecondaryAuthBtn').click();
        await page.locator('#aepAccessOnbEmail').fill('demo@adobe.com');
        await page.locator('#aepAccessOnbPassword').fill('fixture-password');
        await page.locator('#aepAccessOnbPrimaryAuthBtn').click();
        await page.waitForFunction(() => document.querySelector('#aepAccessOnbMsg').textContent.includes('Could not verify lab access status'));
        assert.equal(await page.locator('.home-paths').count(), 0, 'failed access check does not mount workflows');
      } finally {
        await context.close();
      }
    }
    for (const options of [
      { status: 'error' },
      { status: 'http-error' },
      { status: 'http-false-success' },
      { status: 'malformed' },
      { tokenError: true },
      { status: 'timeout' },
      { status: 'forbidden', sandboxHost: true },
    ]) {
      const { context, page, setStatus } = await fixture(browser, { user: 'adobe', mode: 'sandbox', ...options });
      try {
        await page.goto(home);
        await page.waitForFunction(() => document.querySelector('.home-paths') || document.body.classList.contains('aep-access-onboarding-open'), null, { timeout: 12000 });
        assert.equal(await page.locator('.home-paths').count(), 0, 'restored session with an access-status error should stay gated');
        await page.waitForFunction(() => document.querySelector('#aepAccessOnbMsg').textContent.includes('Could not verify lab access status'));
        assert.equal(await page.locator('#aepAccessOnbTitleSignIn').textContent(), 'Log in');
        assert.equal(await page.evaluate(() => localStorage.getItem('aepAccessMode')), 'sandbox', 'temporary failure preserves the saved mode');
        if (options.status === 'error' || options.status === 'forbidden') {
          setStatus('approved');
          await page.locator('#aepAccessOnbEmail').fill('demo@adobe.com');
          await page.locator('#aepAccessOnbPassword').fill('fixture-password');
          await page.locator('#aepAccessOnbPrimaryAuthBtn').click();
          await page.locator('#aepAccessOnbStepMode:visible').waitFor();
          await page.locator('#aepAccessOnbSaveBtn').click();
          await assertSandboxCards(page);
        }
        {
          const { context, page } = await fixture(browser, { user: 'adobe', mode: 'sandbox', status: 'delayed-pending' });
          try {
            await page.goto(home);
            await page.waitForFunction(() => document.querySelector('#aepAccessOnbMsg').textContent.includes('Could not verify lab access status'), null, { timeout: 12000 });
            assert.equal(await page.locator('.home-paths').count(), 0, 'auth timeout does not mount workflows while approval is unresolved');
            await page.locator('#aepAccessOnbHoldPanel:visible').waitFor({ timeout: 12000 });
            assert.equal(await page.evaluate(() => localStorage.getItem('aepAccessMode')), null, 'late pending response still clears the saved mode');
            assert.equal(await page.locator('.home-paths').count(), 0);
          } finally {
            await context.close();
          }
        }
        {
          const { context, page } = await fixture(browser, { user: 'adobe', mode: 'sandbox', status: 'stale-pending' });
          try {
            const request = page.waitForRequest('**/api/lab/lab-access/status');
            const response = page.waitForResponse('**/api/lab/lab-access/status');
            await page.goto(home);
            await request;
            await page.evaluate(() => window.firebase.auth().signInAnonymously());
            await response;
            await page.locator('#aepAccessOnbStepSignIn:visible').waitFor();
            assert.equal(await page.evaluate(() => window.firebase.auth().currentUser.isAnonymous), true, 'stale pending result does not sign out a different user');
            assert.equal(await page.evaluate(() => localStorage.getItem('aepAccessMode')), 'sandbox');
            assert.equal(await page.locator('.home-paths').count(), 0, 'replacement guest remains gated');
          } finally {
            await context.close();
          }
        }
        {
          const { context, page, setStatus } = await fixture(browser, { user: 'adobe', mode: 'sandbox' });
          try {
            await page.goto(home);
            await assertSandboxCards(page);
            setStatus('stale-pending');
            const request = page.waitForRequest('**/api/lab/lab-access/status');
            const response = page.waitForResponse('**/api/lab/lab-access/status');
            await page.locator('#aepAccessModeOpenBtn').click();
            await request;
            await page.evaluate(() => window.firebase.auth().signInAnonymously());
            await response;
            await page.waitForTimeout(100);
            assert.equal(await page.evaluate(() => window.firebase.auth().currentUser.isAnonymous), true, 'stale setup result does not sign out a different user');
            assert.equal(await page.evaluate(() => localStorage.getItem('aepAccessMode')), 'sandbox');
            assert.equal(await page.evaluate(() => document.body.classList.contains('aep-access-gate-active')), true);
          } finally {
            await context.close();
          }
        }
        {
          const { context, page } = await fixture(browser, { user: 'adobe', mode: 'sandbox', savePending: true });
          try {
            await page.goto(home);
            await assertSandboxCards(page);
            await page.locator('#aepAccessModeOpenBtn').click();
            await page.locator('#aepAccessOnbStepMode:visible').waitFor();
            await page.locator('#aepAccessOnbSaveBtn').click();
            await page.locator('#aepAccessOnbHoldPanel:visible').waitFor();
            assert.equal(await page.evaluate(() => localStorage.getItem('aepAccessMode')), null, 'pending mode-save clears the saved mode');
            assert.equal(await page.evaluate(() => document.body.classList.contains('aep-access-gate-active')), true);
            await page.reload();
            await page.locator('#aepAccessOnbHoldPanel:visible').waitFor();
            assert.equal(await page.locator('.home-paths').count(), 0);
          } finally {
            await context.close();
          }
        }
        for (const sandboxHost of [false, true]) {
          const { context, page } = await fixture(browser, { user: 'adobe', mode: 'sandbox', status: 'missing', sandboxHost });
          try {
            await page.goto(home);
            await assertSandboxCards(page);
          } finally {
            await context.close();
          }
        }
      } finally {
        await context.close();
      }
    }
    {
      const { context, page, requests } = await fixture(browser, { mode: 'sandbox' });
      try {
        await page.goto(home);
        await page.locator('#aepAccessOnbStepSignIn:visible').waitFor();
        await page.waitForFunction(() => window.__firebaseCalls.includes('anonymous'));
        assert.equal(await page.locator('.home-paths').count(), 0, 'saved mode does not bypass the gate for an anonymous guest');
        assert.equal(requests.some(r => r.path === '/api/lab/lab-access/status'), false, 'anonymous Firebase sync does not require the approval API');
      } finally {
        await context.close();
      }
    }
    {
      const { context, page } = await fixture(browser, { user: 'adobe', mode: 'sandbox', verifiedAt: Date.now() - 8 * 86400000 });
      try {
        await page.goto(home);
        await page.waitForFunction(() => document.querySelector('#aepAccessOnbKickerSignIn').textContent === 'Session expired');
        assert.equal(await page.locator('.home-paths').count(), 0, 'expired restored session remains gated');
        await page.locator('#aepAccessOnbEmail').fill('demo@adobe.com');
        await page.locator('#aepAccessOnbPassword').fill('fixture-password');
        await page.locator('#aepAccessOnbPrimaryAuthBtn').click();
        await page.locator('#aepAccessOnbStepMode:visible').waitFor();
        await page.locator('#aepAccessOnbSaveBtn').click();
        await assertSandboxCards(page);
        assert.equal(await page.evaluate(() => localStorage.getItem('aepLabEmailReauthPending')), null);
      } finally {
        await context.close();
      }
    }
    console.log('Home onboarding workflow checks passed (Firebase and lab APIs are mocked)');
  } finally {
    await browser.close();
  }
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
