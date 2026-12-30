'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createGmailEngagementHandler } = require('../gmailEngagementRoutes');
const { DEFAULT_CONFIG } = require('../gmailScheduler');

const SECRET = 'sensitive-refresh-token-body-url-password';
const ACCOUNT_BINDING = 'a'.repeat(43);
const CONFIG = {
  ownerUid: 'owner-uid', ownerEmail: 'owner@example.test',
  redirectUri: 'https://lab.example.test/profile-viewer/gmail-engagement.html',
};
const CLAIMS = {
  uid: CONFIG.ownerUid, email: CONFIG.ownerEmail, email_verified: true,
  firebase: { sign_in_provider: 'google.com' },
};
const INPUTS = {
  status: {}, history: { year: 2026, month: 12 }, summary: {}, start_oauth: {}, finish_oauth: { code: 'oauth-code', state: 'oauth-state', verifier: 'v'.repeat(43) },
  disconnect: {}, configure: { config: { ...DEFAULT_CONFIG, days: [...DEFAULT_CONFIG.days] } },
  preview: {}, browse_mailbox: { pageToken: 'next', pageRevision: 7 }, simulate_preview: {}, start: {}, pause: {}, recover: { acknowledgeUnknownOutcomes: true },
  engage_manual: { messageIds: ['message-id'] }, engage_batch: { messageIds: ['message-id', 'message-two'] },
  reconcile_credential: { acknowledgeReconciliation: true },
  list_review: {}, request_trash: { reviewId: 'review-id', messageId: 'message-id' },
  request_batch_trash: { reviewId: 'review-id', messageIds: ['message-id'] },
  continue_batch_trash: { reviewId: 'review-id', continuationId: 'continuation-id' },
  batch_trash_status: { reviewId: 'review-id' },
  respond_approval: { reviewId: 'review-id', approvalId: 'approval-id',
    inputResponses: { approval_choice: { action: 'accept', content: { approval_choice: 'ALLOW_ONCE' } } } },
};
const error = (code) => Object.assign(new Error(SECRET), { code, status: 200, body: SECRET, token: SECRET, requestId: SECRET });

function harness(overrides = {}) {
  const calls = [], logs = [];
  const state = { config: { ...DEFAULT_CONFIG }, blocked: false, previewReady: false, gate: null };
  function record(name, work = () => ({})) {
    return async (...args) => { calls.push([name, ...args]); return work(...args); };
  }
  const oauth = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  oauth.searchParams.set('redirect_uri', CONFIG.redirectUri);
  oauth.searchParams.set('state', 'oauth-state');
  const deps = {
    getConfig: () => CONFIG,
    verifyToken: record('verify', () => CLAIMS),
    credentials: {
      status: record('credential.status', () => ({ status: 'connected', refreshToken: SECRET })),
      getServerCredential: record('credential.get', () => ({ reviewAccountBinding: ACCOUNT_BINDING, refreshToken: SECRET, revision: SECRET })),
      disconnect: record('credential.disconnect', () => ({ status: 'disconnected', refreshToken: SECRET, remoteRevocation: 'not_confirmed' })),
      reconcile: record('credential.reconcile', () => ({ status: 'reconciled', enabled: false })),
    },
    connection: {
      start: record('connection.start', () => ({ authorizationUrl: oauth.href, state: 'oauth-state', verifier: 'v'.repeat(43), accessToken: SECRET })),
      complete: record('connection.complete', () => ({ status: 'connected', refreshToken: SECRET })),
    },
    scheduler: {
      getHistory: record('schedule.history', () => ({ entries: [], incomplete: false })),
      getSummary: record('schedule.summary', () => ({ runs: 0, processed: 0, http2xx: 0,
        processedIncomplete: false, http2xxIncomplete: false, incomplete: false, last: null })),
      recordSample: record('schedule.recordSample'),
      getConfig: record('schedule.get', () => ({
        config: state.config, blocked: state.blocked, previewReady: state.previewReady,
        credentialTransitionActive: state.gate !== null,
        history: [{ event: 'completed', at: '2026-12-07T12:00:00.000Z', count: 2, body: SECRET, reason: SECRET }],
        refreshToken: SECRET, lease: { id: SECRET },
      })),
      saveConfig: record('schedule.save', (_, config) => { state.config = config; state.previewReady = false; return config; }),
      invalidatePreview: record('schedule.invalidate', () => {
        state.previewReady = false; state.config.enabled = false;
        return { status: 'paused' };
      }),
      beginPreview: record('schedule.preview', () => {
        if (state.gate) throw error('GMAIL_SCHEDULER_CREDENTIAL_TRANSITION');
        return { config: state.config, revision: 7 };
      }),
      markPreview: record('schedule.mark', () => {
        if (state.gate) throw error('GMAIL_SCHEDULER_CREDENTIAL_TRANSITION');
        state.previewReady = true; return { status: 'preview_ready' };
      }),
      start: record('schedule.start', () => {
        if (state.gate) throw error('GMAIL_SCHEDULER_CREDENTIAL_TRANSITION');
        if (!state.previewReady) throw error('GMAIL_SCHEDULER_PREVIEW_REQUIRED');
        state.config.enabled = true; state.previewReady = false; return { status: 'started', token: SECRET };
      }),
      startBackground: record('schedule.startBackground', () => ({ status: 'started' })),
      stopBackground: record('schedule.stopBackground', () => ({ status: 'stopped' })),
      beginCredentialTransition: record('schedule.transition.begin', () => {
        if (state.gate) throw error('GMAIL_SCHEDULER_CREDENTIAL_TRANSITION');
        state.gate = 'private-transition-id'; state.previewReady = false; state.config.enabled = false;
        return { transitionId: state.gate };
      }),
      finishCredentialTransition: record('schedule.transition.finish', (_, transitionId) => {
        assert.equal(transitionId, state.gate); state.gate = null; return { status: 'paused' };
      }),
      recover: record('schedule.recover', () => { state.blocked = false; state.config.enabled = false; return { status: 'recovered', enabled: false }; }),
    },
    actions: {
      listMessages: record('actions.list', () => ({
        status: 'complete', messages: [{ id: 'message-id', subject: 'Hello', sender: 'sender@example.test', date: '2026-12-07', body: SECRET, html: SECRET, url: SECRET }],
        incomplete: false, accessToken: SECRET,
      })),
      candidates: record('actions.candidates', () => ({ status: 'complete', links: [] })),
      execute: record('actions.execute'),
    },
    immediate: { run: record('immediate.run', () => ({ status: 'completed',
      counts: { examined: 1, http_2xx: 1, unsupported: 0, duplicate: 0, skipped: 0, secret: SECRET }, secret: SECRET })) },
    review: {
      startPage: record('review.page', () => ({ status: 'complete', reviewId: 'review-id', messages: [{ id: 'message-id', body: SECRET }], incomplete: true, nextPageToken: 'opaque-page' })),
      requestTrash: record('review.trash', () => ({ status: 'unknown', requestState: SECRET })),
      requestBatchTrash: record('review.batch', () => ({ status: 'batch_complete',
        results: [{ messageId: 'message-id', status: 'trashed', secret: SECRET }], secret: SECRET })),
      continueBatchTrash: record('review.continue', () => ({ status: 'batch_continue', reviewId: 'review-id',
        continuationId: 'next-id', results: [{ messageId: 'message-id', status: 'trashed', secret: SECRET }],
        remaining: 1, secret: SECRET })),
      batchTrashStatus: record('review.batchStatus', () => ({ status: 'batch_complete',
        results: [], stopped: 'denied', secret: SECRET })),
      respond: record('review.respond', () => ({ status: 'denied', requestState: SECRET })),
    },
    log: { error: (...args) => logs.push(args), info: (...args) => logs.push(args) },
  };
  Object.assign(deps, overrides);
  const handler = createGmailEngagementHandler(deps);
  async function request(action = 'status', payload = INPUTS[action] || {}, changes = {}) {
    const req = {
      method: 'POST',
      headers: { origin: 'https://lab.example.test', authorization: `Bearer ${SECRET}`, 'content-type': 'application/json' },
      body: { action, ...payload }, ...changes,
    };
    const res = { headers: {}, set(key, value) { this.headers[key] = value; return this; },
      status(value) { this.httpStatus = value; return this; }, json(value) { this.body = value; return this; } };
    await handler(req, res);
    return res;
  }
  return { deps, calls, logs, state, record, request };
}

function safeFailure(res, status, code) {
  assert.equal(res.httpStatus, status);
  assert.deepEqual(Object.keys(res.body).sort(), ['code', 'ok', 'requestId']);
  assert.equal(res.body.ok, false);
  assert.equal(res.body.code, code);
  assert.match(res.body.requestId, /^[0-9a-f-]{36}$/);
  assert.equal(JSON.stringify(res.body).includes(SECRET), false);
}

test('credential reconciliation requires explicit acknowledgement and exposes no transition data', async () => {
  const h = harness();
  safeFailure(await h.request('reconcile_credential', {}), 400, 'INVALID_REQUEST');
  safeFailure(await h.request('reconcile_credential', { acknowledgeReconciliation: true, transitionId: 'private' }), 400, 'INVALID_REQUEST');
  const result = await h.request('reconcile_credential');
  assert.equal(result.httpStatus, 200);
  assert.equal(result.body.status, 'reconciled');
  assert.equal(result.body.enabled, false);
  assert.doesNotMatch(JSON.stringify([result.body, h.logs]), /private-transition-id|sensitive-refresh/);
});

test('manual and batch use server-bound account and validated explicit message selection', async () => {
  const h = harness();
  for (const [action, type] of [['engage_manual', 'manual'], ['engage_batch', 'batch']]) {
    const res = await h.request(action);
    assert.equal(res.httpStatus, 200);
    assert.equal(res.body.status, 'completed');
    assert.equal(res.body.counts.http_2xx, 1);
    assert.equal(JSON.stringify(res.body).includes(SECRET), false);
    const input = h.calls.filter((call) => call[0] === 'immediate.run').at(-1)[1];
    assert.deepEqual(input, { ownerId: CONFIG.ownerUid, accountId: ACCOUNT_BINDING,
      runType: type, messageIds: INPUTS[action].messageIds });
  }
  safeFailure(await h.request('engage_manual', { messageIds: ['a', 'b'] }), 400, 'INVALID_REQUEST');
  safeFailure(await h.request('engage_batch', { messageIds: ['a', 'a'] }), 400, 'INVALID_REQUEST');
  safeFailure(await h.request('engage_manual', { messageIds: ['a'], accountId: ACCOUNT_BINDING }), 400, 'INVALID_REQUEST');
});

test('status projects only safe fields; verifies revocation and never starts or reads mail', async () => {
  const h = harness(), res = await h.request();
  assert.equal(res.httpStatus, 200);
  assert.equal(res.headers['Cache-Control'], 'no-store');
  assert.equal(res.headers['Referrer-Policy'], 'no-referrer');
  assert.equal(res.body.connected, true);
  assert.equal(res.body.previewReady, false);
  assert.deepEqual(res.body.trace, [{ event: 'completed', timestamp: '2026-12-07T12:00:00.000Z', count: 2 }]);
  assert.deepEqual(h.calls.map((c) => c[0]), ['verify', 'credential.status', 'schedule.get']);
  assert.deepEqual(h.calls[0], ['verify', SECRET, true]);
  assert.equal(JSON.stringify([res.body, h.logs]).includes(SECRET), false);
});

test('manual and background run settings stay separate from the scheduled configuration', async () => {
  const h = harness();
  const settings = { queryWindowHours: 720, clickProbability: 0.8, unsubscribeProbability: 0.1,
    markAsRead: false, trashAfterEngagement: false };
  const manual = await h.request('run_manual', { settings: { ...settings, maxMessages: 20 } });
  assert.equal(manual.httpStatus, 200);
  assert.equal(manual.body.status, 'completed');
  const manualInput = h.calls.find((call) => call[0] === 'immediate.run')[1];
  assert.equal(manualInput.expectedRevision, undefined);
  assert.equal(h.calls.some((call) => call[0] === 'schedule.preview'), false);
  assert.equal(manualInput.settings.maxMessages, 20);
  assert.equal(manualInput.settings.queryWindowHours, 720);
  assert.equal(manualInput.settings.trashAfterEngagement, false);
  assert.equal(h.calls.some((call) => call[0] === 'schedule.save'), false);

  const batch = await h.request('start_background_batch', { settings, batchCount: 5 });
  assert.equal(batch.body.status, 'started');
  const args = h.calls.find((call) => call[0] === 'schedule.startBackground');
  assert.equal(args[2], ACCOUNT_BINDING);
  assert.equal(args[3].maxMessages, 15);
  assert.equal(args[3].trashAfterEngagement, false);
  assert.equal(args[4], 5);
  assert.equal((await h.request('stop_background_batch')).body.status, 'stopped');
  safeFailure(await h.request('start_background_batch', { settings, batchCount: 2 }), 400, 'INVALID_REQUEST');
  safeFailure(await h.request('run_manual', { settings: { ...settings, maxMessages: 21 } }), 400, 'INVALID_REQUEST');
  safeFailure(await h.request('run_manual', { settings: { ...settings, maxMessages: 5, extra: true } }), 400, 'INVALID_REQUEST');
});

test('status exposes only allowlisted run outcomes and aggregate counts', async () => {
  const h = harness();
  h.deps.scheduler.getConfig = async () => ({
    config: { ...DEFAULT_CONFIG }, blocked: false, previewReady: false,
    history: [{ event: 'run', runType: 'scheduled', status: 'unknown',
      at: '2026-12-07T12:00:00.000Z', counts: { examined: 2, skipped: 1, url: SECRET }, body: SECRET }],
  });
  const res = await h.request();
  assert.deepEqual(res.body.trace, [{ event: 'run', runType: 'scheduled', status: 'unknown',
    timestamp: '2026-12-07T12:00:00.000Z', counts: { examined: 2, skipped: 1 } }]);
  assert.ok(!JSON.stringify(res.body).includes(SECRET));
});

test('history validates the month and projects only owner-scoped sanitized records', async () => {
  const h = harness();
  h.deps.scheduler.getHistory = h.record('schedule.history', () => ({
    entries: [{ at: '2026-12-07T12:00:00.000Z', event: 'run', runType: 'scheduled', status: 'completed',
      body: SECRET, counts: { examined: 2, url: SECRET } }], incomplete: true,
  }));
  const res = await h.request('history');
  assert.equal(res.httpStatus, 200);
  assert.deepEqual(res.body.entries, [{ timestamp: '2026-12-07T12:00:00.000Z', event: 'run',
    runType: 'scheduled', status: 'completed', counts: { examined: 2 } }]);
  assert.equal(res.body.incomplete, true);
  assert.deepEqual(h.calls.find((call) => call[0] === 'schedule.history'), ['schedule.history', CONFIG.ownerUid, 2026, 12]);
  assert.ok(!JSON.stringify(res.body).includes(SECRET));
  safeFailure(await h.request('history', { year: 2026, month: 13 }), 400, 'INVALID_REQUEST');
});

test('summary is owner scoped and projects aggregate values only', async () => {
  const h = harness();
  h.deps.scheduler.getSummary = h.record('schedule.summary', () => ({ runs: 2, processed: 1, http2xx: 4,
    processedIncomplete: true, http2xxIncomplete: false, incomplete: false,
    last: { timestamp: '2026-12-07T12:00:00.000Z', runType: 'manual', status: 'completed', body: SECRET },
    body: SECRET }));
  const res = await h.request('summary');
  assert.equal(res.httpStatus, 200);
  assert.deepEqual(res.body.last, { timestamp: '2026-12-07T12:00:00.000Z', runType: 'manual', status: 'completed' });
  assert.deepEqual(h.calls.find((call) => call[0] === 'schedule.summary'), ['schedule.summary', CONFIG.ownerUid]);
  assert.equal(JSON.stringify(res.body).includes(SECRET), false);
  h.deps.scheduler.getSummary = async () => ({ runs: -1 });
  assert.notEqual((await h.request('summary')).httpStatus, 200);
});

test('history labels hypothetical samples separately from scheduled engagement', async () => {
  const h = harness();
  h.deps.scheduler.getHistory = h.record('schedule.history', () => ({
    entries: [{ at: '2026-12-07T12:00:00.000Z', event: 'run', runType: 'sample', status: 'complete',
      counts: { examined: 1, clickCandidates: 2, clickSelected: 1, unsubscribeCandidates: 1, unsubscribeSelected: 0 } }],
    incomplete: false,
  }));
  const res = await h.request('history');
  assert.equal(res.body.entries[0].runType, 'sample');
  assert.equal(res.body.entries[0].counts.clickSelected, 1);
});

test('history projects bounded message details and removes links and private extra fields', async () => {
  const h = harness();
  h.deps.scheduler.getHistory = h.record('schedule.history', () => ({
    entries: [{ at: '2026-12-07T12:00:00.000Z', event: 'run', runType: 'scheduled', status: 'completed',
      messages: [{ subject: 'Offer https://example.test/?secret=1', sender: 'sender@example.test',
        status: 'completed', click2xx: 1, unsubscribe2xx: 0, skipped: 2, duplicate: 0, unsupported: 0, trashStatus: 'trashed',
        id: SECRET, body: SECRET }] }], incomplete: false,
  }));
  const res = await h.request('history');
  assert.equal(res.httpStatus, 200);
  assert.deepEqual(res.body.entries[0].messages, [{ subject: 'Offer [link omitted]', sender: 'sender@example.test',
    status: 'completed', click2xx: 1, unsubscribe2xx: 0, skipped: 2, duplicate: 0, unsupported: 0, trashStatus: 'trashed' }]);
  assert.doesNotMatch(JSON.stringify(res.body), /secret=1|sensitive-refresh/);
  h.deps.scheduler.getHistory = async () => ({ entries: [{ at: '2026-12-07T12:00:00.000Z', event: 'run',
    runType: 'scheduled', status: 'completed', messages: Array(51).fill({}) }], incomplete: false });
  assert.notEqual((await h.request('history')).httpStatus, 200);
});

test('history projects manual and batch attempts without exposing private fields', async () => {
  const h = harness();
  h.deps.scheduler.getHistory = h.record('schedule.history', () => ({
    entries: ['manual', 'batch'].map((runType) => ({ at: '2026-12-07T12:00:00.000Z',
      event: 'run', runType, status: 'interrupted', counts: { examined: 1, url: SECRET }, body: SECRET })),
    incomplete: false,
  }));
  const res = await h.request('history');
  assert.equal(res.httpStatus, 200);
  assert.deepEqual(res.body.entries.map((entry) => entry.runType), ['manual', 'batch']);
  assert.ok(!JSON.stringify(res.body).includes(SECRET));
});

test('history exposes a stopped redirect as an observation without destination data', async () => {
  const h = harness();
  h.deps.scheduler.getHistory = h.record('schedule.history', () => ({
    entries: [{ at: '2026-12-07T12:00:00.000Z', event: 'run', runType: 'manual',
      status: 'http_redirect', url: SECRET, counts: { http_2xx: 0 } }], incomplete: false,
  }));
  const response = await h.request('history');
  assert.equal(response.httpStatus, 200);
  assert.equal(response.body.entries[0].status, 'http_redirect');
  assert.equal(JSON.stringify(response.body).includes(SECRET), false);
});

test('sample returns URL-free per-link outcomes from independent probabilities without executing', async () => {
  const h = harness();
  h.state.config = { ...DEFAULT_CONFIG, clickProbability: 0, unsubscribeProbability: 1, markAsRead: true, trashAfterEngagement: true };
  h.deps.actions.markAsRead = h.record('actions.markAsRead', () => { throw new Error('must not mutate'); });
  h.deps.actions.trashProcessed = h.record('actions.trashProcessed', () => { throw new Error('must not mutate'); });
  h.deps.actions.candidates = h.record('actions.candidates', () => ({ status: 'complete', links: [
    { kind: 'click', id: 'a'.repeat(64), label: 'Read more', url: 'https://private.example/landing?token=secret' },
    { kind: 'click', id: 'b'.repeat(64), label: 'View offer' },
    { kind: 'unsubscribe', id: 'c'.repeat(64), label: 'Unsubscribe' },
    { kind: 'unsubscribe', id: 'd'.repeat(64), label: 'Manage preferences' },
  ] }));
  const res = await h.request('simulate_preview');
  assert.equal(res.httpStatus, 200);
  assert.deepEqual(res.body.counts, { examined: 1, unsupported: 0, clickCandidates: 2, clickSelected: 0,
    unsubscribeCandidates: 2, unsubscribeSelected: 2 });
  assert.deepEqual(res.body.messages, [{ subject: 'Hello', sender: 'sender@example.test', status: 'inspected',
    clickCandidates: 2, clickSelected: 0, unsubscribeCandidates: 2, unsubscribeSelected: 2,
    links: [
      { kind: 'click', label: 'Read more', decision: 'would_skip' },
      { kind: 'click', label: 'View offer', decision: 'would_skip' },
      { kind: 'unsubscribe', label: 'Unsubscribe', decision: 'would_attempt' },
      { kind: 'unsubscribe', label: 'Manage preferences', decision: 'would_attempt' },
    ] }]);
  assert.equal(res.body.status, 'complete');
  assert.equal(h.calls.some((item) => item[0] === 'actions.execute'), false);
  assert.equal(h.calls.some((item) => item[0] === 'actions.markAsRead'), false);
  assert.equal(h.calls.some((item) => item[0] === 'actions.trashProcessed'), false);
  assert.equal(h.calls.some((item) => item[0] === 'schedule.mark'), false);
  assert.equal(h.calls.find((item) => item[0] === 'schedule.recordSample')[2], 'complete');
  assert.doesNotMatch(JSON.stringify(h.calls.find((item) => item[0] === 'schedule.recordSample')),
    /Hello|sender@example|message-id|sensitive-refresh|Read more|View offer|Unsubscribe|Manage preferences/);
  assert.equal(h.calls.find((item) => item[0] === 'actions.candidates')[1].accountId, ACCOUNT_BINDING);
  assert.doesNotMatch(JSON.stringify(res.body), /sensitive-refresh|message-id|aaaaaaaa|https?:\/\/|private\.example/);
});

test('sample rejects destination-like labels instead of returning a URL', async () => {
  const h = harness();
  h.deps.actions.candidates = h.record('actions.candidates', () => ({ status: 'complete', links: [
    { kind: 'click', id: 'a'.repeat(64), label: 'https://example.test/private?token=secret' },
  ] }));
  const res = await h.request('simulate_preview');
  assert.equal(res.httpStatus, 500);
  assert.equal(res.body.code, 'GMAIL_ENGAGEMENT_FAILED');
  assert.doesNotMatch(JSON.stringify(res.body), /example\.test|private|secret/);
  assert.equal(h.calls.find((item) => item[0] === 'schedule.recordSample')[2], 'failed');
});

test('a failed sample archive write is reported as an error rather than a saved sample', async () => {
  const h = harness();
  h.deps.scheduler.recordSample = async () => { throw error('GMAIL_CREDENTIAL_STORAGE'); };
  safeFailure(await h.request('simulate_preview'), 503, 'GMAIL_CREDENTIAL_STORAGE');
});

test('sample reports incomplete and approval-required reads without execution', async () => {
  for (const status of ['approval_required', 'incomplete', 'unsupported']) {
    const h = harness();
    if (status === 'approval_required') h.deps.actions.candidates = h.record('actions.candidates', () => ({ status }));
    else if (status === 'unsupported') h.deps.actions.candidates = h.record('actions.candidates', () => ({ status }));
    else h.deps.actions.listMessages = h.record('actions.list', () => ({
      status: 'complete', messages: [{ id: 'message-id' }], incomplete: true,
    }));
    const res = await h.request('simulate_preview');
    assert.equal(res.body.status, status === 'unsupported' ? 'incomplete' : status);
    if (status === 'unsupported') assert.deepEqual(res.body.messages, [{ subject: 'Hello', sender: 'sender@example.test',
      status: 'unsupported', clickCandidates: 0, clickSelected: 0, unsubscribeCandidates: 0, unsubscribeSelected: 0, links: [] }]);
    if (status === 'approval_required') assert.deepEqual(res.body.messages, []);
    assert.equal(h.calls.some((item) => item[0] === 'actions.execute'), false);
  }
});

test('sample read failures are recorded without leaking error content or retrying archive writes', async () => {
  const h = harness();
  h.deps.actions.candidates = async () => { throw error('GMAIL_ENGAGEMENT_READ_FAILED'); };
  const res = await h.request('simulate_preview');
  safeFailure(res, 502, 'GMAIL_ENGAGEMENT_READ_FAILED');
  const writes = h.calls.filter((item) => item[0] === 'schedule.recordSample');
  assert.equal(writes.length, 1);
  assert.equal(writes[0][2], 'failed');
  assert.doesNotMatch(JSON.stringify(writes), /sensitive-refresh/);
});

test('wrong method, origin, bearer, content type and configuration fail closed', async () => {
  for (const method of ['GET', 'OPTIONS', 'DELETE']) {
    const h = harness();
    safeFailure(await h.request('status', {}, { method }), 405, 'METHOD_NOT_ALLOWED');
    assert.equal(h.calls.length, 0);
  }
  for (const origin of [undefined, 'null', 'https://lab.example.test.evil', 'http://lab.example.test', 'https://lab.example.test/']) {
    const h = harness();
    safeFailure(await h.request('status', {}, { headers: { origin } }), 403, 'ORIGIN_NOT_ALLOWED');
    assert.equal(h.calls.length, 0);
  }
  for (const authorization of [undefined, 'Basic secret', 'Bearer', 'Bearer one two']) {
    const h = harness();
    safeFailure(await h.request('status', {}, { headers: { origin: 'https://lab.example.test', authorization } }), 401, 'SIGN_IN_REQUIRED');
    assert.equal(h.calls.length, 0);
  }
  const h = harness();
  safeFailure(await h.request('status', {}, { headers: {
    origin: 'https://lab.example.test', authorization: 'Bearer token', 'content-type': 'text/plain',
  } }), 415, 'INVALID_CONTENT_TYPE');
  for (const config of [null, {}, { ...CONFIG, ownerUid: '' }, { ...CONFIG, ownerEmail: '' },
    { ...CONFIG, redirectUri: 'http://lab.example.test/profile-viewer/gmail-engagement.html' },
    { ...CONFIG, redirectUri: `${CONFIG.redirectUri}?token=${SECRET}` },
    { ...CONFIG, redirectUri: 'https://lab.example.test/profile-viewer/gmail-diagnostics.html' }]) {
    safeFailure(await harness({ getConfig: () => config }).request(), 503, 'CONFIGURATION_REQUIRED');
  }
});

test('invalid/revoked token and cross-owner identities cannot reach any service for any action', async () => {
  const identities = [null, {}, { ...CLAIMS, uid: 'other-owner' }, { ...CLAIMS, email: 'other@example.test' },
    { ...CLAIMS, email_verified: false }, { ...CLAIMS, email_verified: 'true' },
    { ...CLAIMS, firebase: { sign_in_provider: 'anonymous' } }, { ...CLAIMS, firebase: {} },
    { ...CLAIMS, firebase: undefined }];
  for (const action of Object.keys(INPUTS)) {
    for (const identity of identities) {
      const h = harness({ verifyToken: async () => identity });
      safeFailure(await h.request(action), 403, 'GMAIL_OWNER_REQUIRED');
      assert.equal(h.calls.length, 0);
    }
    const h = harness({ verifyToken: async () => { throw error(SECRET); } });
    safeFailure(await h.request(action), 401, 'SIGN_IN_REQUIRED');
  }
});

test('normalized verified owner email is accepted but exact owner UID is required', async () => {
  assert.equal((await harness({ verifyToken: async () => ({ ...CLAIMS, email: ' OWNER@EXAMPLE.TEST ' }) }).request()).httpStatus, 200);
  safeFailure(await harness({ verifyToken: async () => ({ ...CLAIMS, uid: ' owner-uid ' }) }).request(), 403, 'GMAIL_OWNER_REQUIRED');
});

test('all actions reject client-selected owner/account/credentials or unknown fields', async () => {
  for (const action of Object.keys(INPUTS)) {
    for (const field of ['ownerId', 'ownerUid', 'accountId', 'googleSubject', 'requestState', 'refreshToken', 'url', 'run']) {
      const h = harness();
      safeFailure(await h.request(action, { ...INPUTS[action], [field]: SECRET }), 400, 'INVALID_REQUEST');
      assert.deepEqual(h.calls.map((c) => c[0]), ['verify']);
    }
  }
  for (const body of [null, [], 'status', {}, { action: 'execute' }, { action: 'run' }, { action: '__proto__' }]) {
    safeFailure(await harness().request('status', {}, { body }), 400, 'INVALID_REQUEST');
  }
});

test('configure enforces paused, bounded configuration and cannot enable automation', async () => {
  for (const config of [undefined, [], { enabled: true }, { ...DEFAULT_CONFIG, enabled: false, ownerId: SECRET },
    { ...DEFAULT_CONFIG, maxMessages: 51 }, { ...DEFAULT_CONFIG, timezone: SECRET },
    { ...DEFAULT_CONFIG, clickProbability: NaN }]) {
    const h = harness(), res = await h.request('configure', { config });
    assert.equal(res.httpStatus, 400);
    assert.equal(h.calls.some((c) => c[0] === 'schedule.save'), false);
  }
  const h = harness();
  assert.equal((await h.request('configure')).body.status, 'configured');
  const saved = h.calls.find((c) => c[0] === 'schedule.save');
  assert.equal(saved[1], CLAIMS.uid); assert.equal(saved[2].enabled, false);
  assert.equal(h.calls.some((c) => c[0] === 'schedule.start'), false);
});

test('preview uses trusted owner/config, surfaces incomplete and gates start on complete preview', async () => {
  const h = harness();
  h.state.config.markAsRead = true;
  h.state.config.trashAfterEngagement = true;
  h.deps.actions.markAsRead = h.record('actions.markAsRead', () => { throw new Error('must not mutate'); });
  h.deps.actions.trashProcessed = h.record('actions.trashProcessed', () => { throw new Error('must not mutate'); });
  safeFailure(await h.request('start'), 409, 'GMAIL_SCHEDULER_PREVIEW_REQUIRED');
  const preview = await h.request('preview');
  assert.equal(h.calls.some((item) => item[0] === 'actions.markAsRead'), false);
  assert.equal(h.calls.some((item) => item[0] === 'actions.trashProcessed'), false);
  assert.equal(preview.body.incomplete, false); assert.equal(preview.body.previewReady, true);
  assert.equal(JSON.stringify(preview.body).includes(SECRET), false);
  assert.deepEqual(h.calls.find((c) => c[0] === 'actions.list')[1], {
    ownerId: CLAIMS.uid, accountId: ACCOUNT_BINDING, queryWindowHours: 0, maxMessages: 10, searchQuery: '',
  });
  assert.deepEqual(h.calls.find((c) => c[0] === 'schedule.mark'), ['schedule.mark', CLAIMS.uid, 7]);
  assert.equal((await h.request('start')).body.status, 'started');
  safeFailure(await h.request('start'), 409, 'GMAIL_SCHEDULER_PREVIEW_REQUIRED');
  assert.equal(h.calls.some((c) => c[0] === 'actions.execute'), false);
});

test('saved Gmail search is trimmed and used by preview and sample', async () => {
  const h = harness();
  const saved = await h.request('configure', { config: { ...DEFAULT_CONFIG, searchQuery: '  from:example.test  ' } });
  assert.equal(saved.body.status, 'configured');
  assert.equal(h.state.config.searchQuery, 'from:example.test');
  assert.equal((await h.request('preview')).body.status, 'complete');
  assert.equal((await h.request('simulate_preview')).body.status, 'complete');
  assert.deepEqual(h.calls.filter((c) => c[0] === 'actions.list').map((c) => c[1].searchQuery),
    ['from:example.test', 'from:example.test']);
  assert.equal(h.calls.some((c) => c[0] === 'actions.execute'), false);
});

test('read-only mailbox pages keep the saved filter and reject stale configurations', async () => {
  const h = harness();
  h.state.config.searchQuery = 'subject:demo';
  h.deps.actions.listMessages = h.record('actions.list', () => ({
    status: 'complete', messages: [{ id: 'm' }], incomplete: false, nextPageToken: 'after',
  }));
  const page = await h.request('browse_mailbox', { pageToken: 'next', pageRevision: 7 });
  assert.equal(page.body.nextPageToken, 'after');
  assert.equal(page.body.pageRevision, 7);
  assert.deepEqual(h.calls.find((c) => c[0] === 'actions.list')[1], {
    ownerId: CLAIMS.uid, accountId: ACCOUNT_BINDING, queryWindowHours: 0, maxMessages: 10,
    searchQuery: 'subject:demo', pageToken: 'next',
  });
  assert.equal(h.calls.some((c) => ['schedule.mark', 'schedule.invalidate', 'actions.execute'].includes(c[0])), false);
  safeFailure(await h.request('browse_mailbox', { pageToken: 'next', pageRevision: 8 }), 409, 'GMAIL_SCHEDULER_PREVIEW_STALE');
});

test('mailbox page reads cannot return results after settings change in flight', async () => {
  const h = harness();
  let revision = 7;
  h.deps.scheduler.beginPreview = h.record('schedule.preview', () => ({ config: h.state.config, revision }));
  h.deps.actions.listMessages = h.record('actions.list', () => {
    revision = 8;
    return { status: 'complete', messages: [{ id: 'm' }], incomplete: false };
  });
  safeFailure(await h.request('browse_mailbox', { pageToken: 'next', pageRevision: 7 }), 409, 'GMAIL_SCHEDULER_PREVIEW_STALE');
  assert.equal(h.calls.some((c) => c[0] === 'schedule.mark'), false);
});

test('preview returns a page cursor tied to its saved configuration revision', async () => {
  const h = harness();
  h.deps.actions.listMessages = h.record('actions.list', () => ({
    status: 'complete', messages: [{ id: 'm' }], incomplete: false, nextPageToken: 'next',
  }));
  const res = await h.request('preview');
  assert.equal(res.body.nextPageToken, 'next');
  assert.equal(res.body.pageRevision, 7);
  assert.equal(res.body.previewReady, true);
});

test('approval-required, invalid or failed previews never authorize start or answer approvals', async () => {
  const previews = [
    { status: 'approval_required', requestState: SECRET },
    { status: 'complete', incomplete: false, messages: [{ id: 'invalid id' }] },
    { status: 'complete', messages: [] }, { status: 'failed' },
  ];
  for (const preview of previews) {
    const h = harness();
    h.state.previewReady = true;
    h.deps.actions.listMessages = h.record('actions.list', () => preview);
    const res = await h.request('preview');
    assert.equal(h.state.previewReady, false);
    assert.equal(h.calls.some((c) => c[0] === 'schedule.mark' || c[0] === 'review.respond'), false);
    if (res.httpStatus === 200) assert.equal(res.body.previewReady, false);
    assert.equal(JSON.stringify([res.body, h.logs]).includes(SECRET), false);
    safeFailure(await h.request('start'), 409, 'GMAIL_SCHEDULER_PREVIEW_REQUIRED');
  }
  const h = harness();
  h.deps.actions.listMessages = async () => { throw error('GMAIL_ENGAGEMENT_READ_FAILED'); };
  safeFailure(await h.request('preview'), 502, 'GMAIL_ENGAGEMENT_READ_FAILED');
});

test('partial preview authorizes start with available messages', async () => {
  const h = harness();
  h.deps.actions.listMessages = h.record('actions.list', () => ({ status: 'complete', incomplete: true, messages: [{ id: 'm' }] }));
  const res = await h.request('preview');
  assert.equal(res.body.previewReady, true);
  assert.equal(h.state.previewReady, true);
  assert.equal(h.calls.some((c) => c[0] === 'schedule.mark'), true);
});

test('a changed account binding during preview cannot authorize a start', async () => {
  const h = harness();
  h.state.previewReady = true;
  h.deps.actions.listMessages = async ({ accountId }) => {
    assert.equal(accountId, ACCOUNT_BINDING);
    throw error('GMAIL_REVIEW_EXPIRED');
  };
  safeFailure(await h.request('preview'), 409, 'GMAIL_REVIEW_EXPIRED');
  assert.equal(h.state.previewReady, false);
  assert.equal(h.calls.some((c) => c[0] === 'schedule.mark'), false);
  safeFailure(await h.request('start'), 409, 'GMAIL_SCHEDULER_PREVIEW_REQUIRED');
});

test('changed revision rejects marking preview; enabled scheduler must first be paused', async () => {
  const h = harness();
  h.deps.scheduler.markPreview = async () => { throw error('GMAIL_SCHEDULER_PREVIEW_STALE'); };
  safeFailure(await h.request('preview'), 409, 'GMAIL_SCHEDULER_PREVIEW_STALE');
  h.state.config.enabled = true;
  const before = h.calls.length;
  safeFailure(await h.request('preview'), 409, 'GMAIL_SCHEDULER_PAUSE_REQUIRED');
  assert.equal(h.calls.slice(before).some((c) => c[0] === 'schedule.invalidate'), false);
});

test('OAuth start invalidates preview without spanning browser consent; output is allowlisted', async () => {
  const h = harness(); h.state.previewReady = true;
  const res = await h.request('start_oauth');
  assert.equal(res.httpStatus, 200); assert.equal(h.state.previewReady, false);
  assert.deepEqual(h.calls.map((c) => c[0]), ['verify', 'schedule.invalidate', 'schedule.preview', 'connection.start', 'schedule.preview']);
  assert.equal(JSON.stringify([res.body, h.logs]).includes(SECRET), false);
  assert.equal(h.state.gate, null);
});

test('OAuth start refuses an active transition or a transition begun while the URL was minted', async () => {
  const active = harness();
  active.state.gate = 'private-transition-id';
  safeFailure(await active.request('start_oauth'), 409, 'GMAIL_SCHEDULER_CREDENTIAL_TRANSITION');
  assert.equal(active.calls.some((c) => c[0] === 'connection.start'), false);

  const racing = harness();
  const start = racing.deps.connection.start;
  racing.deps.connection.start = async (...args) => {
    const result = await start(...args);
    racing.state.gate = 'private-transition-id';
    return result;
  };
  safeFailure(await racing.request('start_oauth'), 409, 'GMAIL_SCHEDULER_CREDENTIAL_TRANSITION');

  const finished = harness();
  let calls = 0;
  finished.deps.scheduler.beginPreview = async () => ({ revision: ++calls });
  safeFailure(await finished.request('start_oauth'), 409, 'GMAIL_SCHEDULER_PREVIEW_STALE');
});

test('OAuth URL validation rejects foreign callbacks, upstream tokens and foreign endpoints', async () => {
  for (const url of ['https://evil.example.test', 'https://accounts.google.com/o/oauth2/v2/auth?access_token=token',
    'https://accounts.google.com/o/oauth2/v2/auth?redirect_uri=https://evil.example.test&state=oauth-state']) {
    const h = harness();
    h.deps.connection.start = async () => ({ authorizationUrl: url, state: 'oauth-state', verifier: 'v'.repeat(43) });
    safeFailure(await h.request('start_oauth'), 500, 'GMAIL_ENGAGEMENT_FAILED');
  }
});

test('OAuth completion serializes credential changes and remains paused', async () => {
  const h = harness(); h.state.config.enabled = true; h.state.previewReady = true;
  const res = await h.request('finish_oauth');
  assert.equal(res.httpStatus, 200); assert.equal(h.state.config.enabled, false); assert.equal(h.state.previewReady, false);
  const names = h.calls.map((c) => c[0]);
  assert.equal(names[1], 'schedule.transition.begin');
  assert.equal(names.at(-1), 'schedule.transition.finish');
  assert.equal(h.state.gate, null);
  assert.equal(JSON.stringify([res.body, h.logs]).includes('private-transition-id'), false);
  assert.equal(JSON.stringify([res.body, h.logs]).includes(SECRET), false);
});

test('disconnect is disabled before any credential or schedule access, including existing gates', async () => {
  for (const gate of [null, 'private-transition-id']) {
    const h = harness();
    h.state.gate = gate;
    h.state.config.enabled = true;
    h.state.previewReady = true;
    const before = structuredClone(h.state);
    safeFailure(await h.request('disconnect'), 409, 'GMAIL_DISCONNECT_DISABLED');
    assert.deepEqual(h.calls.map((c) => c[0]), ['verify']);
    assert.deepEqual(h.state, before);
  }
});

test('unknown credential mutation outcome stays gated and blocks preview/start with no unlock', async () => {
  const h = harness();
  h.deps.connection.complete = h.record('connection.complete', () => { throw error('unknown-token'); });
  safeFailure(await h.request('finish_oauth'), 500, 'GMAIL_ENGAGEMENT_FAILED');
  assert.equal(h.calls.some((c) => c[0] === 'schedule.transition.finish'), false);
  assert.equal(h.state.gate, 'private-transition-id');
  safeFailure(await h.request('start'), 409, 'GMAIL_SCHEDULER_CREDENTIAL_TRANSITION');
  safeFailure(await h.request('preview'), 409, 'GMAIL_SCHEDULER_CREDENTIAL_TRANSITION');
  safeFailure(await h.request('disconnect'), 409, 'GMAIL_DISCONNECT_DISABLED');
  assert.equal(h.state.gate, 'private-transition-id');
});

test('pause is available without Gmail credentials and recovery requires explicit acknowledgement', async () => {
  const h = harness();
  h.deps.credentials.getServerCredential = async () => { throw error('GMAIL_NOT_CONNECTED'); };
  assert.equal((await h.request('pause')).body.status, 'paused');
  for (const acknowledgement of [undefined, false, 'true', 1]) {
    safeFailure(await h.request('recover', { acknowledgeUnknownOutcomes: acknowledgement }), 400, 'INVALID_REQUEST');
  }
  assert.equal((await h.request('recover')).body.enabled, false);
  assert.deepEqual(h.calls.find((c) => c[0] === 'schedule.recover'), ['schedule.recover', CLAIMS.uid, { acknowledgeUnknownOutcomes: true }]);
});

test('review and manual responses bind account only to server credential; never automatically approve', async () => {
  const h = harness();
  const page = await h.request('list_review', { pageToken: 'opaque-page' });
  assert.equal(page.body.incomplete, true); assert.equal(page.body.nextPageToken, 'opaque-page');
  assert.deepEqual(h.calls.find((c) => c[0] === 'review.page')[1], {
    ownerId: CLAIMS.uid, accountId: ACCOUNT_BINDING, pageToken: 'opaque-page',
  });
  assert.equal(h.calls.some((c) => c[0] === 'review.respond' || c[0] === 'review.trash'), false);
  await h.request('request_trash');
  assert.deepEqual(h.calls.find((c) => c[0] === 'review.trash')[1], {
    ownerId: CLAIMS.uid, accountId: ACCOUNT_BINDING, reviewId: 'review-id', messageId: 'message-id',
  });
  await h.request('respond_approval');
  assert.deepEqual(h.calls.find((c) => c[0] === 'review.respond')[1].inputResponses, INPUTS.respond_approval.inputResponses);
  assert.equal(JSON.stringify([page.body, h.logs]).includes(SECRET), false);
});

test('review exposes bounded recipient metadata and rejects malformed addresses', async () => {
  const h = harness();
  const page = (toRecipients) => ({ status: 'complete', reviewId: 'review-id', incomplete: false,
    messages: [{ id: 'message-id', toRecipients, ccRecipients: ['cc@example.test'], bccRecipients: ['bcc@example.test'], body: SECRET }] });
  h.deps.review.startPage = async () => page(['to@example.test']);
  const response = await h.request('list_review');
  assert.deepEqual(response.body.messages[0], { id: 'message-id', toRecipients: ['to@example.test'],
    ccRecipients: ['cc@example.test'], bccRecipients: ['bcc@example.test'] });
  assert.equal(JSON.stringify(response.body).includes(SECRET), false);
  for (const invalid of ['to@example.test', [null], [''], ['x'.repeat(321)], Array(201).fill('a@example.test')]) {
    h.deps.review.startPage = async () => page(invalid);
    assert.equal((await h.request('list_review')).httpStatus, 500);
  }
});

test('review continuations use current credential binding, never a client-supplied prior binding', async () => {
  const h = harness();
  let binding = ACCOUNT_BINDING;
  const newBinding = 'b'.repeat(43);
  h.deps.credentials.getServerCredential = async () => ({ reviewAccountBinding: binding });
  h.deps.review.respond = h.record('review.respond', ({ accountId }) => {
    if (accountId !== ACCOUNT_BINDING) throw error('GMAIL_REVIEW_EXPIRED');
    return { status: 'denied' };
  });
  assert.equal((await h.request('list_review')).httpStatus, 200);
  binding = newBinding;
  safeFailure(await h.request('respond_approval'), 409, 'GMAIL_REVIEW_EXPIRED');
  assert.equal(h.calls.find((c) => c[0] === 'review.respond')[1].accountId, newBinding);
  safeFailure(await h.request('respond_approval', {
    ...INPUTS.respond_approval, accountId: ACCOUNT_BINDING,
  }), 400, 'INVALID_REQUEST');
});

test('disconnected/reconnect-needed credentials cannot preview, start, configure or review', async () => {
  for (const action of ['preview', 'start', 'configure', 'list_review', 'request_trash', 'respond_approval']) {
    for (const code of ['GMAIL_NOT_CONNECTED', 'GMAIL_RECONNECT_NEEDED']) {
      const h = harness();
      h.deps.credentials.getServerCredential = async () => { throw error(code); };
      safeFailure(await h.request(action), 409, code);
      assert.deepEqual(h.calls.map((c) => c[0]), ['verify']);
    }
  }
});

test('batch route validates selections and projects bounded, consistent results', async () => {
  const h = harness();
  for (const messageIds of [[], ['message-id', 'message-id'], ['bad id'], Array(201).fill('id')]) {
    safeFailure(await h.request('request_batch_trash', { reviewId: 'review-id', messageIds }), 400, 'INVALID_REQUEST');
  }
  assert.equal(h.calls.some((c) => c[0] === 'review.batch'), false);
  const response = await h.request('request_batch_trash');
  assert.equal(response.httpStatus, 200);
  assert.deepEqual(response.body.results, [{ messageId: 'message-id', status: 'trashed' }]);
  assert.equal(JSON.stringify(response.body).includes(SECRET), false);
  assert.deepEqual(h.calls.find((c) => c[0] === 'review.batch')[1], {
    ownerId: CLAIMS.uid, accountId: ACCOUNT_BINDING, reviewId: 'review-id', messageIds: ['message-id'],
  });
  assert.equal((await h.request('request_batch_trash', { ...INPUTS.request_batch_trash, startImmediately: true })).httpStatus, 200);
  assert.equal(h.calls.filter((c) => c[0] === 'review.batch').at(-1)[1].startImmediately, true);
  for (const startImmediately of [false, 'true', null]) {
    safeFailure(await h.request('request_batch_trash', { ...INPUTS.request_batch_trash, startImmediately }), 400, 'INVALID_REQUEST');
  }
  for (const result of [
    { status: 'batch_complete', results: [] },
    { status: 'batch_complete', results: [{ messageId: 'x', status: 'unknown' }] },
    { status: 'batch_complete', results: [{ messageId: 'x', status: 'trashed' }], stopped: 'unknown' },
    { status: 'batch_complete', results: [{ messageId: 'x', status: 'unknown' }, { messageId: 'y', status: 'trashed' }], stopped: 'unknown' },
    { status: 'batch_complete', results: [{ messageId: 'x', status: 'trashed' }, { messageId: 'x', status: 'trashed' }] },
  ]) {
    h.deps.review.requestBatchTrash = async () => result;
    safeFailure(await h.request('request_batch_trash'), 500, 'GMAIL_ENGAGEMENT_FAILED');
  }
});

test('batch continuation and read-only recovery are identity-bound and sanitized', async () => {
  const h = harness();
  const progress = await h.request('continue_batch_trash');
  assert.equal(progress.httpStatus, 200);
  assert.deepEqual({ ...progress.body, requestId: undefined, ok: undefined }, {
    status: 'batch_continue', reviewId: 'review-id', continuationId: 'next-id',
    results: [{ messageId: 'message-id', status: 'trashed' }], remaining: 1,
    requestId: undefined, ok: undefined,
  });
  assert.deepEqual(h.calls.find((c) => c[0] === 'review.continue')[1], {
    ownerId: CLAIMS.uid, accountId: ACCOUNT_BINDING, reviewId: 'review-id', continuationId: 'continuation-id',
  });
  const status = await h.request('batch_trash_status');
  assert.deepEqual(status.body.results, []);
  assert.equal(status.body.stopped, 'denied');
  assert.equal(JSON.stringify([progress.body, status.body]).includes(SECRET), false);
  assert.deepEqual(h.calls.find((c) => c[0] === 'review.batchStatus')[1],
    { ownerId: CLAIMS.uid, accountId: ACCOUNT_BINDING, reviewId: 'review-id' });
  safeFailure(await h.request('continue_batch_trash', { reviewId: 'review-id', continuationId: 'bad id' }), 400, 'INVALID_REQUEST');
  h.deps.review.continueBatchTrash = async () => ({ status: 'batch_continue', reviewId: 'review-id',
    continuationId: 'next', results: [{ messageId: 'm', status: 'unknown' }], remaining: 1 });
  safeFailure(await h.request('continue_batch_trash'), 500, 'GMAIL_ENGAGEMENT_FAILED');
});

test('manual input validation rejects empty, oversized, forged and extra approval data', async () => {
  const bad = [null, {}, { approval_choice: { action: 'accept' } },
    { approval_choice: { action: 'accept', content: { approval_choice: 'ALLOW_ONCE', token: SECRET } } },
    { approval_choice: { action: 'accept', content: { approval_choice: 'ALLOW_ONCE' }, requestState: SECRET } },
    { approval_choice: { action: 'cancel', content: {} } },
    { approval_choice: { action: 'accept', content: { approval_choice: 'x'.repeat(257) } } },
    { approval_choice: { action: 'cancel' }, another: {} }];
  for (const inputResponses of bad) {
    const h = harness();
    safeFailure(await h.request('respond_approval', { ...INPUTS.respond_approval, inputResponses }), 400, 'INVALID_REQUEST');
    assert.equal(h.calls.some((c) => c[0] === 'review.respond'), false);
  }
  for (const action of ['cancel', 'decline']) {
    const h = harness();
    await h.request('respond_approval', { ...INPUTS.respond_approval, inputResponses: { approval_choice: { action } } });
    assert.deepEqual(h.calls.find((c) => c[0] === 'review.respond')[1].inputResponses, { approval_choice: { action } });
  }
  const h = harness();
  h.deps.review.respond = async () => { throw error('GMAIL_REVIEW_INVALID_RESPONSE'); };
  safeFailure(await h.request('respond_approval'), 400, 'GMAIL_REVIEW_INVALID_RESPONSE');
});

test('approval forms expose only supported fields, never requestState, bodies or token extensions', async () => {
  const h = harness();
  const challenge = {
    status: 'approval_required', reviewId: 'review-id', approvalId: 'approval-id', requestState: SECRET,
    inputRequests: { approval_choice: { method: 'elicitation/create', token: SECRET, params: {
      mode: 'form', message: 'Allow this action?', token: SECRET, requestedSchema: {
        type: 'object', body: SECRET, properties: {
          approval_choice: { type: 'string', enum: ['ALLOW_ONCE', 'DENY_ONCE'], enumNames: ['Allow once', 'Deny once'], title: 'Choose', token: SECRET },
        },
      },
    } } },
  };
  h.deps.review.requestTrash = async () => challenge;
  const res = await h.request('request_trash');
  assert.equal(res.httpStatus, 200);
  assert.equal(res.body.status, 'approval_required');
  assert.equal(JSON.stringify([res.body, h.logs]).includes(SECRET), false);
  assert.equal(h.calls.some((c) => c[0] === 'review.respond'), false);
  challenge.inputRequests.approval_choice.params.requestedSchema.properties.other = { type: 'string' };
  safeFailure(await h.request('request_trash'), 500, 'GMAIL_ENGAGEMENT_FAILED');
});

test('service error status/code/requestId/upstream contents are never blindly reflected', async () => {
  for (const failure of [error('GMAIL_REVIEW_EXPIRED'), error(`TOKEN_${SECRET}`), null, SECRET]) {
    const h = harness();
    h.deps.review.startPage = async () => { throw failure; };
    const known = failure?.code === 'GMAIL_REVIEW_EXPIRED';
    safeFailure(await h.request('list_review'), known ? 409 : 500, known ? failure.code : 'GMAIL_ENGAGEMENT_FAILED');
    assert.equal(JSON.stringify(h.logs).includes(SECRET), false);
  }
});

test('missing transition/credential methods and malformed service results fail closed', async () => {
  const h = harness();
  delete h.deps.scheduler.beginCredentialTransition;
  safeFailure(await h.request('finish_oauth'), 503, 'CONFIGURATION_REQUIRED');
  assert.equal(h.calls.some((c) => c[0] === 'credential.disconnect'), false);
  for (const credential of [
    { accountId: 'untrusted', refreshToken: SECRET },
    { googleSubject: 'trusted-google-sub', revision: 'r'.repeat(32) },
    { reviewAccountBinding: 'bad' },
  ]) {
    h.deps.credentials.getServerCredential = async () => credential;
    safeFailure(await h.request('list_review'), 500, 'GMAIL_ENGAGEMENT_FAILED');
  }
  h.deps.credentials.status = async () => ({ status: SECRET });
  safeFailure(await h.request('status'), 500, 'GMAIL_ENGAGEMENT_FAILED');
});

test('logging failures cannot escape sanitized HTTP errors or change successful behavior', async () => {
  const h = harness({ log: { info() { throw error(SECRET); }, error() { throw error(SECRET); } } });
  assert.equal((await h.request()).httpStatus, 200);
  safeFailure(await h.request('execute'), 400, 'INVALID_REQUEST');
});
