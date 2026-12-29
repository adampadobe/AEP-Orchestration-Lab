'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createGmailEngagementRuntime } = require('../gmailEngagementRuntime');
const { createGmailSchedulerStore } = require('../gmailScheduler');
const { createGmailCredentialStore } = require('../gmailCredentialStore');
const { createGmailCredentialService } = require('../gmailCredentials');

function memoryDb() {
  const docs = new Map();
  let queue = Promise.resolve();
  let failCredentialWrite = false;
  let writeCount = 0;
  let pauseCredentialCommit;
  let pauseInvalidGrantBegin;
  const snapshot = (path) => ({ exists: docs.has(path), data: () => structuredClone(docs.get(path)) });
  const ref = (path) => ({
    path, get: async () => snapshot(path),
    collection: (name) => ({ doc: (id) => ref(`${path}/${name}/${id}`) }),
  });
  return {
    docs,
    getWriteCount: () => writeCount,
    failCredentialWrite() { failCredentialWrite = true; },
    pauseNextCredentialCommit() {
      let release, entered;
      const wait = new Promise((resolve) => { release = resolve; });
      const started = new Promise((resolve) => { entered = resolve; });
      pauseCredentialCommit = { wait, entered };
      return { started, release };
    },
    pauseNextInvalidGrantBegin() {
      let release, entered;
      const wait = new Promise((resolve) => { release = resolve; });
      const started = new Promise((resolve) => { entered = resolve; });
      pauseInvalidGrantBegin = { wait, entered };
      return { started, release };
    },
    collection: (name) => ({ doc: (id) => ref(`${name}/${id}`) }),
    runTransaction(work) {
      let pause;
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
          writeCount++;
          if (value === undefined) docs.delete(path);
          else docs.set(path, structuredClone(value));
        }
        if (pauseCredentialCommit && writes.some(([path]) => path.startsWith('labGmailCredentials/'))) {
          pause = pauseCredentialCommit;
          pauseCredentialCommit = null;
          pause.entered();
        }
        if (pauseInvalidGrantBegin && writes.some(([path, value]) => path.startsWith('labGmailSchedules/') &&
            value?.credentialTransition?.type === 'invalid_grant' && value.credentialTransition.phase === 'pending')) {
          pause = pauseInvalidGrantBegin;
          pauseInvalidGrantBegin = null;
          pause.entered();
        }
        return result;
      });
      queue = current.catch(() => {});
      return current.then(async (result) => {
        if (pause) await pause.wait;
        return result;
      });
    },
  };
}

function fixture(runtimeOverrides = {}) {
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
  let exchangeHook;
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
        if (exchangeHook) await exchangeHook();
        return Response.json({ access_token: 'access-token-private', refresh_token: 'refresh-token-private',
          scope: 'https://www.googleapis.com/auth/gmail.modify' });
      }
      if (refreshHook) await refreshHook();
      if (refreshError) return Response.json({ error: 'invalid_grant' }, { status: 400 });
      return Response.json({ access_token: 'access-token-private' });
    }
    if (url === 'https://oauth2.googleapis.com/revoke') {
      throw new Error('Revocation is disabled during the pilot');
    }
    if (url.startsWith('https://gmail.googleapis.com/gmail/v1/users/me/messages?')) {
      return Response.json({ messages: [{ id: 'm1', threadId: 't1' }] });
    }
    if (url === 'https://gmailmcp.googleapis.com/mcp/v1') {
      return Response.json({ jsonrpc: '2.0', id: 1,
        result: mcpResults.shift() || { resultType: 'complete', structuredContent: { threads: [] } } });
    }
    throw new Error('Unexpected request');
  };
  const opts = { db, auth, config, encryptionKey: Buffer.alloc(32, 7), fetchImpl,
    log: { info: (...args) => logs.push(args), error: (...args) => logs.push(args) } };
  const runtime = createGmailEngagementRuntime({ ...opts, ...runtimeOverrides });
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
  async function seedDisconnect(evidence) {
    const scheduler = createGmailSchedulerStore(db);
    const { transitionId } = await scheduler.beginCredentialTransition('owner', 'disconnect');
    const credentials = createGmailCredentialService({ storage: createGmailCredentialStore(db, 'owner'),
      encryptionKey: opts.encryptionKey, ownerUid: 'owner', expectedGoogleEmail: config.expectedEmail });
    const owner = { uid: 'owner', email_verified: true, firebase: { sign_in_provider: 'password' } };
    const snapshot = await credentials.getDisconnectSnapshot(owner);
    if (evidence) {
      if (evidence === 'no_token') assert.equal(snapshot.refreshToken, undefined);
      else assert.ok(snapshot.refreshToken);
      await credentials.disconnect(owner, { expectedRevision: snapshot.revision, transitionId,
        evidence: evidence === 'revoked' ? 'revocation_accepted' : evidence });
      if (evidence === 'revoked') {
        const [path, state] = [...db.docs].find(([key]) => key.startsWith('labGmailSchedules/'));
        state.credentialTransition.evidence = 'revoked';
        db.docs.set(path, state);
      }
    }
    return { scheduler, credentials, owner, snapshot, transitionId };
  }
  return { db, config, opts, runtime, request, connect, seedDisconnect, logs, calls,
    setUser: (next) => { user = next; }, setRefreshError: (value = true) => { refreshError = value; },
    setGoogleSubject: (next) => { googleSubject = next; },
    setExchangeHook: (hook) => { exchangeHook = hook; },
    setRefreshHook: (hook) => { refreshHook = hook; }, mcpResults };
}

test('requires complete configuration and a secret-provided 32-byte key', () => {
  const f = fixture();
  for (const override of [
    { encryptionKey: Buffer.alloc(31) }, { encryptionKey: 'not-a-key' },
    { config: { ...f.config, ownerUid: '' } },
    { config: { ...f.config, redirectUri: 'http://lab.example.test/profile-viewer/gmail-engagement.html' } },
    { auth: { verifyIdToken() {} } },
    { linkExecutor: true },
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

test('runtime uses its owner-bound token for Gmail search and MCP message reads', async () => {
  const f = fixture();
  await f.connect();
  const config = (await f.request({ action: 'status' })).body.config;
  assert.equal((await f.request({ action: 'configure', config: { ...config, searchQuery: 'from:example.test' } })).statusCode, 200);
  f.mcpResults.push({ resultType: 'complete', structuredContent: {
    id: 'm1', subject: 'Demo', sender: 'sender@example.test', date: new Date().toISOString(), labelIds: ['INBOX'],
  } });
  const preview = await f.request({ action: 'preview' });
  assert.equal(preview.statusCode, 200);
  assert.equal(preview.body.messages[0].id, 'm1');
  const search = f.calls.find((url) => url.startsWith('https://gmail.googleapis.com/gmail/v1/users/me/messages?'));
  assert.equal(new URL(search).searchParams.get('q'), 'from:example.test');
  assert.equal(preview.body.previewReady, true);
  assert.equal((await f.request({ action: 'start' })).body.code, 'GMAIL_ENGAGEMENT_AUTOMATION_DISABLED');
});

test('background job can run after the initiating request ends without enabling the schedule', async () => {
  const f = fixture({ linkExecutor: async () => ({ statusCode: 200 }) });
  await f.connect();
  const start = await f.request({ action: 'start_background_batch', batchCount: 1, settings: {
    queryWindowHours: 720, clickProbability: 0, unsubscribeProbability: 0,
    markAsRead: false, trashAfterEngagement: false,
  } });
  assert.equal(start.body.status, 'started');
  const message = { id: 'm1', subject: 'Demo', sender: 'sender@example.test',
    date: new Date().toISOString(), labelIds: ['INBOX'] };
  f.mcpResults.push({ resultType: 'complete', structuredContent: message },
    { resultType: 'complete', structuredContent: message });
  const restarted = createGmailEngagementRuntime({ ...f.opts, linkExecutor: async () => ({ statusCode: 200 }) });
  const outcome = await restarted.dispatch();
  assert.equal(outcome.status, 'completed');
  const status = await f.request({ action: 'status' });
  assert.equal(status.body.backgroundJob.status, 'completed');
  assert.equal(status.body.backgroundJob.processedMessages, 1);
  assert.equal(status.body.config.enabled, false);
  assert.equal(f.calls.some((url) => url.includes('/trash')), false);
});

test('injected execution composes authenticated preview, manual actions and scheduled dispatch', async () => {
  const calls = [];
  const f = fixture({ linkExecutor: async (url, options) => {
    calls.push({ url, ...options });
    return { statusCode: 200 };
  } });
  await f.connect();
  const initial = await f.request({ action: 'status' });
  assert.equal(initial.body.automationAvailable, true);
  assert.equal((await f.request({ action: 'configure', config: {
    ...initial.body.config, searchQuery: 'subject:demo', clickProbability: 1, unsubscribeProbability: 1,
  } })).statusCode, 200);
  const message = {
    id: 'm1', subject: 'Demo', sender: 'sender@demoemea-ajo.dev.cjmadobe.com',
    date: new Date().toISOString(), labelIds: ['INBOX'],
    htmlBody: '<a href="https://example.test/click">Read</a>' +
      '<a href="https://example.test/unsubscribe">Unsubscribe</a>',
  };
  const pushReads = (count) => {
    for (let i = 0; i < count; i++) f.mcpResults.push({ resultType: 'complete', structuredContent: message });
  };
  pushReads(1);
  assert.equal((await f.request({ action: 'preview' })).body.previewReady, true);
  pushReads(4);
  const manual = await f.request({ action: 'engage_manual', messageIds: ['m1'] });
  assert.equal(manual.body.status, 'completed');
  assert.equal(manual.body.counts.http_2xx, 2);
  assert.deepEqual(calls.map(({ kind }) => kind), ['click', 'unsubscribe']);
  assert.ok(calls.every(({ redirectMode }) => redirectMode === 'follow'));

  pushReads(1);
  assert.equal((await f.request({ action: 'preview' })).body.previewReady, true);
  assert.equal((await f.request({ action: 'start' })).body.status, 'started');
  pushReads(2);
  const dispatch = await f.runtime.dispatch();
  assert.equal(dispatch.status, 'completed');
  assert.equal(dispatch.counts.duplicate, 2);
  assert.equal(calls.length, 2);
  assert.doesNotMatch(JSON.stringify(f.logs), /example\.test\/(?:click|unsubscribe)/);
});

test('production manual and batch remain disabled without reading Gmail or executing links', async () => {
  const f = fixture();
  await f.connect();
  const before = f.calls.length;
  for (const action of ['engage_manual', 'engage_batch']) {
    const result = await f.request({ action, messageIds: ['message'] });
    assert.equal(result.statusCode, 409);
    assert.equal(result.body.code, 'GMAIL_ENGAGEMENT_AUTOMATION_DISABLED');
  }
  assert.equal(f.calls.length, before);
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
  const batch = await f.request({ action: 'request_batch_trash', reviewId: page.body.reviewId, messageIds: ['message'] });
  assert.notEqual(batch.statusCode, 200);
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

test('disconnect is disabled without fetching or mutating connected, disconnected or gated state', async () => {
  for (const kind of ['connected', 'disconnected', 'pending', 'accepted', 'legacy']) {
    const f = fixture();
    if (kind !== 'disconnected') await f.connect();
    if (kind === 'pending') await f.seedDisconnect();
    if (kind === 'accepted') await f.seedDisconnect('revocation_accepted');
    if (kind === 'legacy') {
      await f.seedDisconnect();
      const [path, state] = [...f.db.docs].find(([key]) => key.startsWith('labGmailSchedules/'));
      state.credentialTransition = { id: state.credentialTransition.id };
      f.db.docs.set(path, state);
    }
    const before = structuredClone([...f.db.docs]);
    const calls = [...f.calls];
    const writes = f.db.getWriteCount();
    const result = await f.request({ action: 'disconnect' });
    assert.equal(result.statusCode, 409, kind);
    assert.equal(result.body.code, 'GMAIL_DISCONNECT_DISABLED', kind);
    assert.deepEqual([...f.db.docs], before, kind);
    assert.equal(f.db.getWriteCount(), writes, kind);
    assert.deepEqual(f.calls, calls, kind);
    assert.equal(f.calls.includes('https://oauth2.googleapis.com/revoke'), false, kind);
  }
});

test('accepted, unknown and legacy revoked disconnect evidence remains locked', async () => {
  for (const evidence of ['revocation_accepted', 'revocation_unknown', 'revoked']) {
    const f = fixture();
    await f.connect();
    const oldStart = await f.request({ action: 'start_oauth' });
    const { scheduler, transitionId } = await f.seedDisconnect(evidence);
    const status = await f.request({ action: 'status' });
    assert.equal(status.body.connected, false, evidence);
    assert.equal(status.body.credentialTransitionActive, true, evidence);
    assert.equal(status.body.config.enabled, false, evidence);
    assert.equal((await f.request({ action: 'reconcile_credential', acknowledgeReconciliation: true })).body.code,
      'GMAIL_CREDENTIAL_RECOVERY_UNAVAILABLE', evidence);
    await assert.rejects(scheduler.finishCredentialTransition('owner', transitionId),
      { code: 'GMAIL_SCHEDULER_TRANSITION_UNRESOLVED' });
    assert.equal((await f.request({ action: 'start_oauth' })).body.code, 'GMAIL_SCHEDULER_CREDENTIAL_TRANSITION');
    assert.equal((await f.request({ action: 'finish_oauth', code: 'code', state: oldStart.body.state,
      verifier: oldStart.body.verifier })).body.code, 'GMAIL_SCHEDULER_CREDENTIAL_TRANSITION');
    assert.equal(f.calls.includes('https://oauth2.googleapis.com/revoke'), false);
  }
});

test('pending disconnect remains locked even after a simulated late local write', async () => {
  const f = fixture();
  await f.connect();
  const seeded = await f.seedDisconnect();
  assert.equal((await f.request({ action: 'reconcile_credential', acknowledgeReconciliation: true })).body.code,
    'GMAIL_CREDENTIAL_RECOVERY_UNAVAILABLE');
  assert.equal((await f.request({ action: 'start_oauth' })).body.code, 'GMAIL_SCHEDULER_CREDENTIAL_TRANSITION');
  await seeded.credentials.disconnect(seeded.owner, { expectedRevision: seeded.snapshot.revision,
    transitionId: seeded.transitionId, evidence: 'revocation_accepted' });
  assert.equal((await f.request({ action: 'reconcile_credential', acknowledgeReconciliation: true })).body.code,
    'GMAIL_CREDENTIAL_RECOVERY_UNAVAILABLE');
  await assert.rejects(seeded.scheduler.finishCredentialTransition('owner', seeded.transitionId),
    { code: 'GMAIL_SCHEDULER_TRANSITION_UNRESOLVED' });
  assert.equal((await seeded.scheduler.getConfig('owner')).credentialTransitionActive, true);
  assert.equal(f.calls.includes('https://oauth2.googleapis.com/revoke'), false);
});

test('owner reconciles an atomically committed transition without letting its late writer clear a newer gate', async () => {
  const f = fixture();
  const start = await f.request({ action: 'start_oauth' });
  const pause = f.db.pauseNextCredentialCommit();
  const first = f.request({ action: 'finish_oauth', code: 'code', state: start.body.state, verifier: start.body.verifier });
  await pause.started;
  const state = await createGmailSchedulerStore(f.db).getConfig('owner');
  assert.equal(state.credentialTransitionActive, true);
  assert.equal((await f.request({ action: 'reconcile_credential' })).statusCode, 400);
  const recovered = await f.request({ action: 'reconcile_credential', acknowledgeReconciliation: true });
  assert.deepEqual({ status: recovered.body.status, enabled: recovered.body.enabled }, { status: 'reconciled', enabled: false });
  const secondStart = await f.request({ action: 'start_oauth' });
  const secondPause = f.db.pauseNextCredentialCommit();
  const second = f.request({ action: 'finish_oauth', code: 'code',
    state: secondStart.body.state, verifier: secondStart.body.verifier });
  await secondPause.started;
  pause.release();
  assert.notEqual((await first).statusCode, 200);
  assert.equal((await createGmailSchedulerStore(f.db).getConfig('owner')).credentialTransitionActive, true);
  secondPause.release();
  assert.equal((await second).statusCode, 200);
  const status = await f.request({ action: 'status' });
  assert.equal(status.body.connected, true);
  assert.equal(status.body.credentialTransitionActive, false);
  assert.equal(status.body.previewReady, false);
  assert.equal(status.body.automationAvailable, false);
  assert.doesNotMatch(JSON.stringify([recovered.body, f.logs]), /refresh-token-private|google-subject-private/);
});

test('committed invalid-grant and safe disconnect outcomes can be reconciled', async () => {
  for (const kind of ['invalid_grant', 'no_token']) {
    const f = fixture();
    if (kind !== 'no_token') await f.connect();
    if (kind === 'invalid_grant') f.setRefreshError();
    let pause, pending;
    if (kind === 'invalid_grant') {
      pause = f.db.pauseNextCredentialCommit();
      pending = f.request({ action: 'preview' });
      await pause.started;
    } else {
      await f.seedDisconnect('no_token');
    }
    const result = await f.request({ action: 'reconcile_credential', acknowledgeReconciliation: true });
    assert.equal(result.body.status, 'reconciled', kind);
    if (pause) {
      pause.release();
      await pending;
    }
    const status = await f.request({ action: 'status' });
    assert.equal(status.body.connected, false);
    assert.equal(status.body.credentialTransitionActive, false);
    assert.equal(status.body.config.enabled, false);
  }
});

test('legacy, pending disconnect and inconsistent transition evidence cannot be reconciled', async () => {
  for (const kind of ['legacy', 'pending_disconnect', 'revision', 'integrity']) {
    const f = fixture();
    const start = await f.request({ action: 'start_oauth' });
    const pause = f.db.pauseNextCredentialCommit();
    const first = f.request({ action: 'finish_oauth', code: 'code', state: start.body.state, verifier: start.body.verifier });
    await pause.started;
    const [schedulePath, state] = [...f.db.docs].find(([path]) => path.startsWith('labGmailSchedules/'));
    if (kind === 'legacy') state.credentialTransition = { id: state.credentialTransition.id };
    if (kind === 'pending_disconnect') {
      state.credentialTransition.type = 'disconnect';
      state.credentialTransition.phase = 'pending';
    }
    if (kind === 'revision') state.credentialTransition.credentialRevision = 'Z'.repeat(32);
    f.db.docs.set(schedulePath, state);
    if (kind === 'integrity') {
      const [path, record] = [...f.db.docs].find(([key]) => key.startsWith('labGmailCredentials/'));
      record.tag = 'A'.repeat(22);
      f.db.docs.set(path, record);
    }
    const result = await f.request({ action: 'reconcile_credential', acknowledgeReconciliation: true });
    assert.notEqual(result.statusCode, 200, kind);
    assert.equal((await createGmailSchedulerStore(f.db).getConfig('owner')).credentialTransitionActive, true);
    pause.release();
    await first;
  }
});

test('pending connect reconciliation fences in-flight and replayed OAuth writes, including an absent credential', async () => {
  for (const existing of [false, true]) {
    const f = fixture();
    if (existing) await f.connect();
    const start = await f.request({ action: 'start_oauth' });
    let release, entered;
    const wait = new Promise((resolve) => { release = resolve; });
    const started = new Promise((resolve) => { entered = resolve; });
    f.setExchangeHook(async () => { entered(); await wait; });
    const old = f.request({ action: 'finish_oauth', code: 'code', state: start.body.state, verifier: start.body.verifier });
    await started;
    const recovery = await f.request({ action: 'reconcile_credential', acknowledgeReconciliation: true });
    assert.equal(recovery.body.status, 'reconciled');
    let status = await f.request({ action: 'status' });
    assert.equal(status.body.connected, existing);
    assert.equal(status.body.credentialTransitionActive, false);
    f.setExchangeHook(null);
    const replay = await f.request({ action: 'finish_oauth', code: 'code', state: start.body.state, verifier: start.body.verifier });
    assert.notEqual(replay.statusCode, 200);
    assert.equal((await f.request({ action: 'reconcile_credential', acknowledgeReconciliation: true })).body.status, 'reconciled');
    await f.connect();
    release();
    assert.notEqual((await old).statusCode, 200);
    status = await f.request({ action: 'status' });
    assert.equal(status.body.connected, true);
    assert.equal(status.body.credentialTransitionActive, false);
  }
});

test('pending invalid-grant recovery fences its late writer and requires reconnection', async () => {
  const f = fixture();
  await f.connect();
  f.setRefreshError();
  const pause = f.db.pauseNextInvalidGrantBegin();
  const pending = f.request({ action: 'preview' });
  await pause.started;
  assert.equal((await f.request({ action: 'reconcile_credential', acknowledgeReconciliation: true })).body.status, 'reconciled');
  assert.equal((await f.request({ action: 'status' })).body.connected, false);
  await f.connect();
  pause.release();
  assert.notEqual((await pending).statusCode, 200);
  const status = await f.request({ action: 'status' });
  assert.equal(status.body.connected, true);
  assert.equal(status.body.credentialTransitionActive, false);
});

test('pending invalid-grant without matching credential revision remains locked', async () => {
  const f = fixture();
  await f.connect();
  f.setRefreshError();
  const pause = f.db.pauseNextInvalidGrantBegin();
  const pending = f.request({ action: 'preview' });
  await pause.started;
  const [path, state] = [...f.db.docs].find(([key]) => key.startsWith('labGmailSchedules/'));
  state.credentialTransition.credentialRevision = 'Z'.repeat(32);
  f.db.docs.set(path, state);
  const result = await f.request({ action: 'reconcile_credential', acknowledgeReconciliation: true });
  assert.equal(result.body.code, 'GMAIL_CREDENTIAL_RECOVERY_UNAVAILABLE');
  assert.equal((await createGmailSchedulerStore(f.db).getConfig('owner')).credentialTransitionActive, true);
  pause.release();
  await pending;
});

test('a stale invalid-grant cannot create a gate or block a newer credential', async () => {
  const f = fixture();
  await f.connect();
  let release, entered;
  const wait = new Promise((resolve) => { release = resolve; });
  const started = new Promise((resolve) => { entered = resolve; });
  f.setRefreshHook(async () => { entered(); await wait; });
  f.setRefreshError();
  const pending = f.request({ action: 'list_review' });
  await started;
  f.setGoogleSubject('replacement-subject');
  await f.connect();
  release();
  const stale = await pending;
  assert.notEqual(stale.statusCode, 200);
  const status = await f.request({ action: 'status' });
  assert.equal(status.body.connected, true);
  assert.equal(status.body.credentialTransitionActive, false);
  const credentials = createGmailCredentialService({ storage: createGmailCredentialStore(f.db, 'owner'),
    encryptionKey: f.opts.encryptionKey, ownerUid: 'owner', expectedGoogleEmail: f.config.expectedEmail });
  const owner = { uid: 'owner', email_verified: true, firebase: { sign_in_provider: 'password' } };
  assert.equal((await credentials.getServerCredential(owner)).googleSubject, 'replacement-subject');
  f.setRefreshHook(null);
  f.setRefreshError(false);
  assert.equal((await f.request({ action: 'list_review' })).statusCode, 200);
});

test('reconciliation requires the verified live owner', async () => {
  const f = fixture();
  f.setUser({ uid: 'owner', email: f.config.ownerEmail, emailVerified: false, disabled: false,
    providerData: [{ providerId: 'password' }] });
  const result = await f.request({ action: 'reconcile_credential', acknowledgeReconciliation: true });
  assert.notEqual(result.statusCode, 200);
  assert.equal(f.calls.length, 0);
});
