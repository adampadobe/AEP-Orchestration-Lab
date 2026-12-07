'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

const script = fs.readFileSync(path.join(__dirname, '../../web/profile-viewer/gmail-diagnostics.js'), 'utf8');

function setup({ callback, initialStorage = {}, reply, responseStatus = 200 }) {
  const elements = {};
  for (const id of ['gmail-test', 'gmail-auth-status', 'gmail-result', 'gmail-trace']) {
    elements[id] = {
      textContent: '', disabled: false, children: [],
      appendChild(child) { this.children.push(child); },
      replaceChildren() { this.children = []; },
      addEventListener(_type, fn) { this.listener = fn; },
    };
  }
  const storage = new Map(Object.entries(initialStorage));
  const sessionStorage = {
    getItem: (key) => storage.get(key) || null,
    setItem: (key, value) => storage.set(key, value),
    removeItem: (key) => storage.delete(key),
  };
  const calls = [];
  const user = { isAnonymous: false, getIdToken: async () => 'firebase-token' };
  const auth = { currentUser: user, onAuthStateChanged(fn) { fn(user); } };
  const firebase = { apps: [{}], auth: () => auth };
  const window = { firebase, firebaseDatabaseConfig: {}, gmailDiagnosticCallback: callback };
  const location = { assign(value) { this.assigned = value; } };
  const fetch = async (url, init) => {
    calls.push({ url, init });
    return { ok: responseStatus < 400, status: responseStatus, json: async () => reply };
  };
  vm.runInNewContext(script, {
    window, firebase, sessionStorage, location, fetch, URL,
    document: {
      getElementById: (id) => elements[id],
      createElement: () => ({ textContent: '' }),
    },
  });
  return { elements, storage, location, calls };
}

test('starts a manual OAuth test without storing a Google access token', async () => {
  const reply = {
    ok: true, state: 'test-state', verifier: 'test-verifier',
    authorizationUrl: 'https://accounts.google.com/o/oauth2/v2/auth?state=test-state',
  };
  const ui = setup({ reply });
  await ui.elements['gmail-test'].listener();
  assert.equal(ui.calls[0].url, '/api/gmail-diagnostics');
  assert.equal(JSON.parse(ui.calls[0].init.body).action, 'start');
  assert.equal(ui.location.assigned, reply.authorizationUrl);
  assert.deepEqual(JSON.parse(ui.storage.get('aepGmailDiagnosticState')), { state: 'test-state', verifier: 'test-verifier' });
});

test('uses and clears the browser callback state and displays the redacted trace', async () => {
  const ui = setup({
    callback: { code: 'code', state: 'test-state' },
    initialStorage: { aepGmailDiagnosticState: JSON.stringify({ state: 'test-state', verifier: 'test-verifier' }) },
    reply: { ok: true, status: 'complete', stages: ['google_account_verified', 'read_only_search_succeeded'] },
  });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(ui.storage.has('aepGmailDiagnosticState'), false);
  assert.equal(JSON.parse(ui.calls[0].init.body).action, 'complete');
  assert.match(ui.elements['gmail-result'].textContent, /succeeded/);
  assert.equal(ui.elements['gmail-trace'].children.length, 3);
});

test('rejects a callback from a different browser session without a server call', async () => {
  const ui = setup({
    callback: { code: 'code', state: 'wrong-state' },
    initialStorage: { aepGmailDiagnosticState: JSON.stringify({ state: 'test-state', verifier: 'test-verifier' }) },
    reply: {},
  });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(ui.calls.length, 0);
  assert.match(ui.elements['gmail-result'].textContent, /expired or did not match/);
  assert.equal(ui.storage.has('aepGmailDiagnosticState'), false);
});

test('displays completed stages, the trace ID and a sanitized Google failure', async () => {
  const ui = setup({
    callback: { code: 'code', state: 'test-state' },
    initialStorage: { aepGmailDiagnosticState: JSON.stringify({ state: 'test-state', verifier: 'test-verifier' }) },
    responseStatus: 502,
    reply: {
      ok: false, code: 'OAUTH_REFRESH_FAILED', upstreamHttpStatus: 400,
      stages: ['authorization_code_exchanged'], requestId: 'trace-id',
    },
  });
  await new Promise((resolve) => setImmediate(resolve));
  assert.match(ui.elements['gmail-result'].textContent, /OAUTH_REFRESH_FAILED.*Google HTTP 400/);
  assert.deepEqual(ui.elements['gmail-trace'].children.map((item) => item.textContent), [
    'Google returned the sign-in response.', 'Google authorization completed.', 'Trace ID: trace-id',
  ]);
});
