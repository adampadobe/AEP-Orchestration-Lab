'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createGmailEngagementRuntime } = require('../gmailEngagementRuntime');
const { createGmailSchedulerStore } = require('../gmailScheduler');

function memoryDb() {
  const docs = new Map();
  let queue = Promise.resolve();
  let failCredentialWrite = false;
  const snapshot = (path) => ({ exists: docs.has(path), data: () => structuredClone(docs.get(path)) });
  const ref = (path) => ({
    path, get: async () => snapshot(path),
    collection: (name) => ({ doc: (id) => ref(`${path}/${name}/${id}`) }),
  });
  return {
    docs,
    failCredentialWrite() { failCredentialWrite = true; },
    collection: (name) => ({ doc: (id) => ref(`${name}/${id}`) }),
    runTransaction(work) {
      const current = queue.then(async () => {
        const writes = [];
        const tx = {
          get: async (target) => snapshot(target.path),
          set: (target, value) => writes.push([target.path, value]),
          create: (target, value) => writes.push([target.path, value]),
          update: (target, value) => writes.push([target.path, { ...docs.get(target.path), ...value }]),
          delete: (target) => writes.push([target.path, undefined]),
        };
        const result = await work(tx);
        if (failCredentialWrite && writes.some(([path]) => path.startsWith('labGmailCredentials/'))) {
          failCredentialWrite = false;
          throw new Error('injected storage error with secret');
        }
        for (const [path, value] of writes) {
          if (value === undefined) docs.delete(path);
          else docs.set(path, structuredClone(value));
        }
        return result;
      });
      queue = current.catch(() => {});
      return current;
    },
  };
}

function fixture() {
  const db = memoryDb();
  const config = {
    ownerUid: 'owner', ownerEmail: 'owner@example.test', expectedEmail: 'gmail@example.test',
    clientId: 'client', clientSecret: 'client-secret-value',
    redirectUri: 'https://lab.example.test/profile-viewer/gmail-engagement.html',
  };
  let user = { uid: 'owner', email: config.ownerEmail, emailVerified: true, disabled: false,
    providerData: [{ providerId: 'password' }] };
  const claims = { uid: 'owner', email: config.ownerEmail, email_verified: true,
    firebase: { sign_in_provider: 'password' } };
  const logs = [];
  const calls = [];
  const mcpResults = [];
  let refreshError = false;
  let refreshHook;
  let googleSubject = 'google-subject-private';
  const auth = {
    getUser: async () => user,
    verifyIdToken: async (token, revoked) => { assert.equal(revoked, true); return claims; },
  };
  const fetchImpl = async (url, options) => {
    calls.push(url);
    if (url === 'https://openidconnect.googleapis.com/v1/userinfo') {
      return Response.json({ email: config.expectedEmail, email_verified: true, sub: googleSubject });
    }
    if (url === 'https://oauth2.googleapis.com/token') {
      if (options.body.get('grant_type') === 'authorization_code') {
        return Response.json({ access_token: 'access-token-private', refresh_token: 'refresh-token-private',
          scope: 'https://www.googleapis.com/auth/gmail.modify' });
      }
      if (refreshError) return Response.json({ error: 'invalid_grant' }, { status: 400 });
      if (refreshHook) await refreshHook();
      return Response.json({ access_token: 'access-token-private' });
    }
    if (url === 'https://oauth2.googleapis.com/revoke') {
      return Response.json({});
    }
    if (url === 'https://gmailmcp.googleapis.com/mcp/v1') {
      return Response.json({ jsonrpc: '2.0', id: 1,
        result: mcpResults.shift() || { resultType: 'complete', structuredContent: { threads: [] } } });
    }
    throw new Error('Unexpected request');
  };
  const opts = { db, auth, config, encryptionKey: Buffer.alloc(32, 7), fetchImpl,
    log: { info: (...args) => logs.push(args), error: (...args) => logs.push(args) } };
  const runtime = createGmailEngagementRuntime(opts);
  async function request(body) {
    const res = {
      headers: {}, set(key, value) { this.headers[key] = value; return this; },
      status(code) { this.statusCode = code; return this; },
      json(value) { this.body = value; return this; },
    };
    await runtime.handler({ method: 'POST', headers: { origin: 'https://lab.example.test',
      authorization: 'Bearer test', 'content-type': 'application/json' }, body }, res);
    return res;
  }
  async function connect() {
    const start = await request({ action: 'start_oauth' });
    assert.equal(start.statusCode, 200);
    const finish = await request({ action: 'finish_oauth', code: 'code',
      state: start.body.state, verifier: start.body.verifier });
    assert.equal(finish.statusCode, 200);
  }
  return { db, config, opts, runtime, request, connect, logs, calls,
    setUser: (next) => { user = next; }, setRefreshError: () => { refreshError = true; },
    setGoogleSubject: (next) => { googleSubject = next; },
    setRefreshHook: (hook) => { refreshHook = hook; }, mcpResults };
}

test('requires complete configuration and a secret-provided 32-byte key', () => {
  const f = fixture();
  for (const override of [
    { encryptionKey: Buffer.alloc(31) }, { encryptionKey: 'not-a-key' },
    { config: { ...f.config, ownerUid: '' } },
    { config: { ...f.config, redirectUri: 'http://lab.example.test/profile-viewer/gmail-engagement.html' } },
    { auth: { verifyIdToken() {} } },
  ]) assert.throws(() => createGmailEngagementRuntime({ ...f.opts, ...override }), { code: 'CONFIGURATION_REQUIRED' });
});

test('dispatch validates live owner and pauses without registering or executing automation', async () => {
  const f = fixture();
  const store = createGmailSchedulerStore(f.db);
  await store.saveConfig('owner', { enabled: false });
  const receipt = await store.beginPreview('owner');
  await store.markPreview('owner', receipt.revision);
  await store.start('owner');
  assert.deepEqual(await f.runtime.dispatch(), { status: 'automation_disabled' });
  assert.equal((await store.getConfig('owner')).config.enabled, false);
  for (const user of [
    { uid: 'owner', email: f.config.ownerEmail, emailVerified: false, disabled: false, providerData: [{ providerId: 'password' }] },
    { uid: 'owner', email: f.config.ownerEmail, emailVerified: true, disabled: true, providerData: [{ providerId: 'password' }] },
    { uid: 'owner', email: f.config.ownerEmail, emailVerified: true, disabled: false, providerData: [] },
    { uid: 'owner', email: 'other@example.test', emailVerified: true, disabled: false, providerData: [{ providerId: 'password' }] },
    null,
  ]) {
    f.setUser(user);
    await assert.rejects(f.runtime.dispatch(), { code: 'GMAIL_OWNER_REQUIRED' });
    assert.equal((await store.getConfig('owner')).config.enabled, false);
  }
  assert.equal(f.calls.length, 0);
});

test('OAuth, review and refresh use owner-bound encrypted state and never return tokens', async () => {
  const f = fixture();
  await f.connect();
  const review = await f.request({ action: 'list_review' });
  assert.equal(review.statusCode, 200);
  assert.equal(review.body.status, 'complete');
  const status = await f.request({ action: 'status' });
  assert.equal(status.body.connected, true);
  assert.equal(status.body.automationAvailable, false);
  const output = JSON.stringify([review.body, status.body, f.logs, [...f.db.docs.values()]]);
  for (const secret of ['client-secret-value', 'access-token-private', 'refresh-token-private', 'google-subject-private']) {
    assert.equal(output.includes(secret), false);
  }
  const start = await f.request({ action: 'start' });
  assert.equal(start.statusCode, 409);
  assert.equal(start.body.code, 'GMAIL_ENGAGEMENT_AUTOMATION_DISABLED');
  assert.equal((await createGmailSchedulerStore(f.db).getConfig('owner')).config.enabled, false);
});

test('invalid_grant gates credential mutation and leaves scheduler paused', async () => {
  const f = fixture();
  await f.connect();
  f.setRefreshError();
  const preview = await f.request({ action: 'preview' });
  assert.notEqual(preview.statusCode, 200);
  const status = await f.request({ action: 'status' });
  assert.equal(status.body.connected, false);
  const state = await createGmailSchedulerStore(f.db).getConfig('owner');
  assert.equal(state.config.enabled, false);
  assert.equal(state.credentialTransitionActive, false);
  assert.equal(state.previewReady, false);
});

test('review sessions cannot cross Google account reconnection', async () => {
  const f = fixture();
  await f.connect();
  const page = await f.request({ action: 'list_review' });
  assert.equal(page.statusCode, 200);
  f.setGoogleSubject('other-google-subject');
  await f.connect();
  const before = f.calls.length;
  const result = await f.request({ action: 'request_trash', reviewId: page.body.reviewId, messageId: 'message' });
  assert.notEqual(result.statusCode, 200);
  assert.equal(f.calls.length, before);
});

test('a pending review approval cannot survive reconnection to the same Google subject', async () => {
  const f = fixture();
  await f.connect();
  f.mcpResults.push({
    resultType: 'input_required', requestState: 'private-state',
    inputRequests: { approval_choice: { method: 'elicitation/create', params: {
      mode: 'form', message: 'Approve?', requestedSchema: { type: 'object',
        properties: { approval_choice: { type: 'string', enum: ['ALLOW_ONCE', 'DENY_ONCE'] } },
        required: ['approval_choice'],
      },
    } } },
  });
  const page = await f.request({ action: 'list_review' });
  assert.equal(page.statusCode, 200);
  assert.equal(page.body.status, 'approval_required');
  await f.request({ action: 'disconnect' });
  await f.connect();
  const before = f.calls.length;
  const response = await f.request({ action: 'respond_approval', reviewId: page.body.reviewId,
    approvalId: page.body.approvalId, inputResponses: {
      approval_choice: { action: 'accept', content: { approval_choice: 'ALLOW_ONCE' } },
    },
  });
  assert.notEqual(response.statusCode, 200);
  assert.equal(f.calls.length, before);
  assert.equal(JSON.stringify(response.body).includes('private-state'), false);
});

test('a refresh in flight cannot use an obsolete credential after same-account reconnection', async () => {
  const f = fixture();
  await f.connect();
  let release, started;
  const waiting = new Promise((resolve) => { release = resolve; });
  const entered = new Promise((resolve) => { started = resolve; });
  f.setRefreshHook(async () => { started(); await waiting; });
  const review = f.request({ action: 'list_review' });
  await entered;
  await f.request({ action: 'disconnect' });
  await f.connect();
  const before = f.calls.length;
  release();
  const result = await review;
  assert.notEqual(result.statusCode, 200);
  assert.equal(f.calls.length, before);
});

test('failed invalid_grant mutation retains the durable transition fence', async () => {
  const f = fixture();
  await f.connect();
  f.setRefreshError();
  f.db.failCredentialWrite();
  const preview = await f.request({ action: 'preview' });
  assert.notEqual(preview.statusCode, 200);
  const state = await createGmailSchedulerStore(f.db).getConfig('owner');
  assert.equal(state.credentialTransitionActive, true);
  assert.equal(state.config.enabled, false);
  assert.equal(state.previewReady, false);
});

test('disconnect revokes with a held transition and removes the local credential', async () => {
  const f = fixture();
  await f.connect();
  const result = await f.request({ action: 'disconnect' });
  assert.equal(result.statusCode, 200);
  assert.equal(result.body.remoteRevocation, 'revoked');
  assert.ok(f.calls.includes('https://oauth2.googleapis.com/revoke'));
  const state = await createGmailSchedulerStore(f.db).getConfig('owner');
  assert.equal(state.credentialTransitionActive, false);
  assert.equal(state.config.enabled, false);
  assert.equal((await f.request({ action: 'status' })).body.connected, false);
  assert.equal(JSON.stringify([result.body, f.logs]).includes('refresh-token-private'), false);
});

test('disconnect retains the transition when local credential removal is unconfirmed', async () => {
  const f = fixture();
  await f.connect();
  f.db.failCredentialWrite();
  const result = await f.request({ action: 'disconnect' });
  assert.notEqual(result.statusCode, 200);
  const state = await createGmailSchedulerStore(f.db).getConfig('owner');
  assert.equal(state.credentialTransitionActive, true);
  assert.equal(state.config.enabled, false);
});
