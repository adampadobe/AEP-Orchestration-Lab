'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  createGmailScheduler, createGmailSchedulerStore, validateGmailSchedulerConfig, LEASE_MS,
} = require('../gmailScheduler');
const { createGmailCredentialStore } = require('../gmailCredentialStore');

function memoryDb() {
  const docs = new Map();
  let queue = Promise.resolve();
  const collection = (path, filters = [], direction = 'asc', size = Infinity) => ({
    doc: (id) => ref(`${path}/${id}`),
    where: (field, op, value) => collection(path, [...filters, [field, op, value]], direction, size),
    orderBy: (_, value) => collection(path, filters, value, size),
    limit: (value) => collection(path, filters, direction, value),
    async get() {
      const entries = [...docs.entries()].filter(([key, value]) => key.startsWith(`${path}/`) &&
        !key.slice(path.length + 1).includes('/') && filters.every(([field, op, bound]) =>
          op === '>=' ? value[field] >= bound : value[field] < bound));
      entries.sort((a, b) => direction === 'desc' ? b[1].at.localeCompare(a[1].at) : a[1].at.localeCompare(b[1].at));
      return { docs: entries.slice(0, size).map(([key]) => snapshot(key)) };
    },
  });
  const ref = (path) => ({
    path,
    collection: (name) => collection(`${path}/${name}`),
    async get() { return snapshot(path); },
  });
  const snapshot = (path) => ({
    exists: docs.has(path),
    data: () => docs.has(path) ? structuredClone(docs.get(path)) : undefined,
  });
  return {
    docs,
    collection: (name) => collection(name),
    runTransaction(fn) {
      const execute = async () => {
        const writes = [];
        const result = await fn({
          get: async (target) => snapshot(target.path),
          set: (target, value) => writes.push([target.path, structuredClone(value)]),
        });
        for (const [path, value] of writes) docs.set(path, value);
        return result;
      };
      const current = queue.then(execute);
      queue = current.catch(() => {});
      return current;
    },
  };
}

function fixture(overrides = {}) {
  const db = memoryDb();
  const store = createGmailSchedulerStore(db);
  let time = new Date('2026-12-07T12:00:00.000Z');
  const calls = [];
  const logs = [];
  const actions = {
    listMessages: async () => ({ status: 'complete', messages: [{ id: 'secret-message-id' }] }),
    candidates: async () => ({ status: 'complete', links: [
      { kind: 'click', id: 'a'.repeat(64) }, { kind: 'unsubscribe', id: 'b'.repeat(64) },
    ] }),
    execute: async (action) => { calls.push(action); return { status: 'http_2xx' }; },
    ...overrides,
  };
  const scheduler = createGmailScheduler({ store, actions, clock: () => time, random: () => 0.5,
    sleep: async () => {}, logger: { info: (event) => logs.push(event) } });
  return { db, store, scheduler, calls, logs, setTime: (date) => { time = date; } };
}
const enabled = { enabled: true, clickProbability: 1, unsubscribeProbability: 1 };
async function commitTransition(db, owner, transitionId) {
  const store = createGmailCredentialStore(db, owner);
  const id = 'a'.repeat(64);
  const old = await store.read(id);
  await store.compareAndSwap(id, old?.revision ?? null, { revision: (old ? 'B' : 'A').repeat(32) },
    { id: transitionId, evidence: 'connected' });
}
async function configureAndStart(scheduler, owner, config = enabled) {
  await scheduler.saveConfig(owner, { ...config, enabled: false });
  const { revision } = await scheduler.beginPreview(owner);
  await scheduler.markPreview(owner, revision);
  await scheduler.start(owner);
}

test('default is paused, owners isolated, and config validated', async () => {
  const { scheduler, calls } = fixture();
  assert.equal((await scheduler.getConfig('owner-a')).config.enabled, false);
  assert.equal((await scheduler.run('owner-a')).status, 'paused');
  await configureAndStart(scheduler, 'owner-a');
  assert.equal((await scheduler.run('owner-b')).status, 'paused');
  assert.equal(calls.length, 0);
  for (const invalid of [{ enabled: 'true' }, { timezone: 'not/a-zone' }, { startMinute: 20, endMinute: 20 },
    { days: [1, 1] }, { clickProbability: NaN }, { unsubscribeProbability: 1.1 },
    { maxMessages: 51 }, { queryWindowHours: 0 }, { delayMs: -1 }, { intervalMinutes: 0 }, { extra: true }]) {
    assert.throws(() => validateGmailSchedulerConfig(invalid), { code: 'GMAIL_SCHEDULER_INVALID_CONFIG' });
  }
});

test('run archive is owner-scoped, bounded and contains only aggregate outcomes', async () => {
  const { scheduler, db } = fixture();
  await configureAndStart(scheduler, 'owner-a');
  assert.equal((await scheduler.run('owner-a')).status, 'completed');
  const result = await scheduler.getHistory('owner-a', 2026, 12);
  assert.equal(result.entries.length, 1);
  assert.equal(result.entries[0].status, 'completed');
  assert.equal(result.entries[0].counts.examined, 1);
  assert.doesNotMatch(JSON.stringify(result), /secret-message-id|owner-a/);
  assert.equal((await scheduler.getHistory('owner-b', 2026, 12)).entries.length, 0);
  assert.equal((await scheduler.getHistory('owner-a', 2026, 10)).entries.length, 0);
  await assert.rejects(() => scheduler.getHistory('owner-a', 2026, 13), { code: 'GMAIL_SCHEDULER_INVALID_HISTORY' });
  const archivePath = [...db.docs.keys()].find((key) => key.includes('/runs/')).split('/runs/')[0];
  for (let i = 0; i < 501; i++) {
    db.docs.set(`${archivePath}/runs/test-${i}`, { at: '2026-12-10T00:00:00.000Z', event: 'run', runType: 'scheduled', status: 'completed' });
  }
  const limited = await scheduler.getHistory('owner-a', 2026, 12);
  assert.equal(limited.entries.length, 500);
  assert.equal(limited.incomplete, true);
});

test('sample archive persists only validated aggregate counts for the owner', async () => {
  const { scheduler } = fixture();
  const counts = { examined: 2, unsupported: 1, clickCandidates: 3, clickSelected: 1,
    unsubscribeCandidates: 2, unsubscribeSelected: 0 };
  await scheduler.recordSample('owner-a', 'incomplete', counts);
  const result = await scheduler.getHistory('owner-a', 2026, 12);
  assert.deepEqual(result.entries[0], { at: '2026-12-07T12:00:00.000Z', event: 'run',
    runType: 'sample', status: 'incomplete', counts });
  assert.equal((await scheduler.getHistory('owner-b', 2026, 12)).entries.length, 0);
  await assert.rejects(() => scheduler.recordSample('owner-a', 'complete', { ...counts, url: 'secret' }),
    { code: 'GMAIL_SCHEDULER_INVALID_SAMPLE' });
});

test('start requires a completed preview for the exact current revision', async () => {
  const { scheduler } = fixture();
  await scheduler.saveConfig('a', { ...enabled, enabled: false });
  await assert.rejects(() => scheduler.start('a'), { code: 'GMAIL_SCHEDULER_PREVIEW_REQUIRED' });
  await assert.rejects(() => scheduler.saveConfig('a', enabled), { code: 'GMAIL_SCHEDULER_START_REQUIRED' });
  const old = await scheduler.beginPreview('a');
  await scheduler.saveConfig('a', { ...enabled, enabled: false, maxMessages: 2 });
  await assert.rejects(() => scheduler.markPreview('a', old.revision), { code: 'GMAIL_SCHEDULER_PREVIEW_STALE' });
  await assert.rejects(() => scheduler.start('a'), { code: 'GMAIL_SCHEDULER_PREVIEW_REQUIRED' });
  const current = await scheduler.beginPreview('a');
  await scheduler.markPreview('a', current.revision);
  assert.equal((await scheduler.getConfig('a')).previewReady, true);
  assert.equal((await scheduler.start('a')).status, 'started');
  await assert.rejects(() => scheduler.start('a'), { code: 'GMAIL_SCHEDULER_START_UNAVAILABLE' });
  await scheduler.saveConfig('a', { ...current.config, enabled: false });
  await assert.rejects(() => scheduler.markPreview('a', current.revision), { code: 'GMAIL_SCHEDULER_PREVIEW_STALE' });
  await assert.rejects(() => scheduler.start('a'), { code: 'GMAIL_SCHEDULER_PREVIEW_REQUIRED' });
});

test('reconnect invalidates a preview and pauses running automation', async () => {
  const { scheduler } = fixture();
  await scheduler.saveConfig('a', { ...enabled, enabled: false });
  const preview = await scheduler.beginPreview('a');
  await scheduler.markPreview('a', preview.revision);
  await scheduler.invalidatePreview('a');
  assert.equal((await scheduler.getConfig('a')).previewReady, false);
  await assert.rejects(() => scheduler.start('a'), { code: 'GMAIL_SCHEDULER_PREVIEW_REQUIRED' });
  await assert.rejects(() => scheduler.markPreview('a', preview.revision), { code: 'GMAIL_SCHEDULER_PREVIEW_STALE' });
  await configureAndStart(scheduler, 'a');
  await scheduler.invalidatePreview('a');
  assert.equal((await scheduler.run('a')).status, 'paused');
});

test('preview, configuration and simultaneous start races cannot reuse a receipt', async () => {
  const { scheduler } = fixture();
  await scheduler.saveConfig('a', { ...enabled, enabled: false });
  let preview = await scheduler.beginPreview('a');
  await Promise.allSettled([
    scheduler.markPreview('a', preview.revision),
    scheduler.saveConfig('a', { ...enabled, enabled: false, maxMessages: 3 }),
  ]);
  assert.equal((await scheduler.getConfig('a')).previewReady, false);
  await assert.rejects(() => scheduler.start('a'), { code: 'GMAIL_SCHEDULER_PREVIEW_REQUIRED' });
  preview = await scheduler.beginPreview('a');
  await scheduler.markPreview('a', preview.revision);
  const starts = await Promise.allSettled([scheduler.start('a'), scheduler.start('a')]);
  assert.equal(starts.filter((result) => result.status === 'fulfilled').length, 1);
  await scheduler.saveConfig('a', { ...enabled, enabled: false });
  await assert.rejects(() => scheduler.start('a'), { code: 'GMAIL_SCHEDULER_PREVIEW_REQUIRED' });
  preview = await scheduler.beginPreview('a');
  await scheduler.markPreview('a', preview.revision);
  await Promise.allSettled([scheduler.start('a'), scheduler.invalidatePreview('a')]);
  const state = await scheduler.getConfig('a');
  assert.equal(state.config.enabled, false);
  assert.equal(state.previewReady, false);
  preview = await scheduler.beginPreview('a');
  await scheduler.markPreview('a', preview.revision);
  await Promise.allSettled([
    scheduler.start('a'),
    scheduler.saveConfig('a', { ...enabled, enabled: false, maxMessages: 4 }),
  ]);
  assert.equal((await scheduler.getConfig('a')).config.enabled, false);
  assert.equal((await scheduler.getConfig('a')).previewReady, false);
});

test('credential transition fences in-flight previews and requires a fresh preview afterwards', async () => {
  const { scheduler, logs, db } = fixture();
  await scheduler.saveConfig('a', { ...enabled, enabled: false });
  const preview = await scheduler.beginPreview('a');
  const { transitionId } = await scheduler.beginCredentialTransition('a', 'connect');
  assert.equal((await scheduler.getConfig('a')).credentialTransitionActive, true);
  assert.ok(!JSON.stringify(await scheduler.getConfig('a')).includes(transitionId));
  await assert.rejects(() => scheduler.beginPreview('a'), { code: 'GMAIL_SCHEDULER_CREDENTIAL_TRANSITION' });
  await assert.rejects(() => scheduler.markPreview('a', preview.revision), { code: 'GMAIL_SCHEDULER_CREDENTIAL_TRANSITION' });
  await assert.rejects(() => scheduler.start('a'), { code: 'GMAIL_SCHEDULER_CREDENTIAL_TRANSITION' });
  assert.equal((await scheduler.run('a')).status, 'credential_transition');
  await assert.rejects(() => scheduler.finishCredentialTransition('a', transitionId), { code: 'GMAIL_SCHEDULER_TRANSITION_UNRESOLVED' });
  await commitTransition(db, 'a', transitionId);
  assert.deepEqual(await scheduler.finishCredentialTransition('a', transitionId), { status: 'paused' });
  await assert.rejects(() => scheduler.markPreview('a', preview.revision), { code: 'GMAIL_SCHEDULER_PREVIEW_STALE' });
  await assert.rejects(() => scheduler.start('a'), { code: 'GMAIL_SCHEDULER_PREVIEW_REQUIRED' });
  assert.ok(!JSON.stringify(logs).includes(transitionId));
});

test('competing transition/start and duplicate transition races are serialized', async () => {
  const { scheduler, db } = fixture();
  await scheduler.saveConfig('a', { ...enabled, enabled: false });
  const preview = await scheduler.beginPreview('a');
  await scheduler.markPreview('a', preview.revision);
  const [start, transition] = await Promise.allSettled([
    scheduler.start('a'), scheduler.beginCredentialTransition('a', 'connect'),
  ]);
  assert.equal(transition.status, 'fulfilled');
  if (start.status === 'rejected') assert.equal(start.reason.code, 'GMAIL_SCHEDULER_CREDENTIAL_TRANSITION');
  let state = await scheduler.getConfig('a');
  assert.equal(state.config.enabled, false);
  assert.equal(state.previewReady, false);
  assert.equal(state.credentialTransitionActive, true);
  await commitTransition(db, 'a', transition.value.transitionId);
  await scheduler.finishCredentialTransition('a', transition.value.transitionId);
  const attempts = await Promise.allSettled([
    scheduler.beginCredentialTransition('a', 'connect'), scheduler.beginCredentialTransition('a', 'connect'),
  ]);
  assert.equal(attempts.filter((entry) => entry.status === 'fulfilled').length, 1);
  assert.equal(attempts.filter((entry) => entry.status === 'rejected').length, 1);
  const active = attempts.find((entry) => entry.status === 'fulfilled').value.transitionId;
  await assert.rejects(() => scheduler.finishCredentialTransition('a', transition.value.transitionId), { code: 'GMAIL_SCHEDULER_TRANSITION_MISMATCH' });
  await assert.rejects(() => scheduler.finishCredentialTransition('b', active), { code: 'GMAIL_SCHEDULER_TRANSITION_MISMATCH' });
  state = await scheduler.getConfig('a');
  assert.equal(state.credentialTransitionActive, true);
  await commitTransition(db, 'a', active);
  await scheduler.finishCredentialTransition('a', active);
  await assert.rejects(() => scheduler.finishCredentialTransition('a', active), { code: 'GMAIL_SCHEDULER_TRANSITION_MISMATCH' });
});

test('abandoned credential transition does not expire or resume on restart', async () => {
  const { scheduler, db, setTime } = fixture();
  await configureAndStart(scheduler, 'a');
  const { transitionId } = await scheduler.beginCredentialTransition('a', 'connect');
  setTime(new Date('2027-01-07T12:00:00Z'));
  const restarted = createGmailScheduler({
    store: createGmailSchedulerStore(db), actions: {}, logger: { info() {} },
  });
  assert.equal((await restarted.getConfig('a')).credentialTransitionActive, true);
  await assert.rejects(() => restarted.start('a'), { code: 'GMAIL_SCHEDULER_CREDENTIAL_TRANSITION' });
  await assert.rejects(() => restarted.beginCredentialTransition('a', 'connect'), { code: 'GMAIL_SCHEDULER_CREDENTIAL_TRANSITION' });
  await assert.rejects(() => restarted.finishCredentialTransition('a', transitionId), { code: 'GMAIL_SCHEDULER_TRANSITION_UNRESOLVED' });
  assert.equal((await restarted.getConfig('a')).config.enabled, false);
});

test('credential writes require the exact active transition and matching operation', async () => {
  const { db, scheduler } = fixture();
  const { transitionId } = await scheduler.beginCredentialTransition('a', 'connect');
  const store = createGmailCredentialStore(db, 'a');
  const id = 'a'.repeat(64);
  const record = { revision: 'A'.repeat(32) };
  await assert.rejects(() => store.compareAndSwap(id, null, record, { id: 'stale', evidence: 'connected' }));
  await assert.rejects(() => store.compareAndSwap(id, null, record, { id: transitionId, evidence: 'revoked' }));
  await assert.rejects(() => store.compareAndSwap(id, null, record));
  assert.equal(await store.read(id), null);
  await store.compareAndSwap(id, null, record, { id: transitionId, evidence: 'connected' });
  await assert.rejects(() => store.compareAndSwap(id, record.revision, { revision: 'B'.repeat(32) },
    { id: transitionId, evidence: 'connected' }));
  assert.deepEqual(await store.read(id), record);
});

test('invalid-grant gate requires a matching credential in the same transaction', async () => {
  const { db, scheduler } = fixture();
  const credential = db.collection('labGmailCredentials').doc('a'.repeat(64));
  const oldRevision = 'A'.repeat(32);
  const currentRevision = 'B'.repeat(32);
  await assert.rejects(() => scheduler.beginCredentialTransition('a', 'invalid_grant', oldRevision),
    { code: 'GMAIL_SCHEDULER_INVALID_TRANSITION' });
  await assert.rejects(() => scheduler.beginCredentialTransition('a', 'invalid_grant', oldRevision, credential),
    { code: 'GMAIL_CREDENTIAL_CONFLICT' });
  await db.runTransaction(async (tx) => tx.set(credential, { revision: currentRevision }));
  await assert.rejects(() => scheduler.beginCredentialTransition('a', 'invalid_grant', oldRevision, credential),
    { code: 'GMAIL_CREDENTIAL_CONFLICT' });
  assert.equal((await scheduler.getConfig('a')).credentialTransitionActive, false);
  const begun = await scheduler.beginCredentialTransition('a', 'invalid_grant', currentRevision, credential);
  assert.ok(begun.transitionId);
  assert.equal((await scheduler.getConfig('a')).credentialTransitionActive, true);
});

test('credential change prevents subsequent actions without cancelling an in-flight action', async () => {
  let enter;
  const entered = new Promise((resolve) => { enter = resolve; });
  let release;
  const wait = new Promise((resolve) => { release = resolve; });
  let executed = 0;
  const { scheduler, db } = fixture({
    execute: async () => { executed++; enter(); await wait; return { status: 'http_2xx' }; },
  });
  await configureAndStart(scheduler, 'a');
  const run = scheduler.run('a');
  await entered;
  const { transitionId } = await scheduler.beginCredentialTransition('a', 'connect');
  await commitTransition(db, 'a', transitionId);
  await scheduler.finishCredentialTransition('a', transitionId);
  release();
  assert.equal((await run).status, 'stopped');
  assert.equal(executed, 1);
});

test('independent probabilities and durable message/action idempotency', async () => {
  const { scheduler, calls, db, logs, setTime } = fixture();
  await configureAndStart(scheduler, 'owner-a', { ...enabled, unsubscribeProbability: 0 });
  assert.deepEqual((await scheduler.run('owner-a')).counts, { examined: 1, http_2xx: 1, unsupported: 0, duplicate: 0, skipped: 1 });
  assert.equal((await scheduler.run('owner-a')).status, 'backoff');
  setTime(new Date('2026-12-07T12:15:00Z'));
  assert.equal((await scheduler.run('owner-a')).counts.duplicate, 2);
  setTime(new Date('2026-12-07T12:30:00Z'));
  await configureAndStart(scheduler, 'owner-a', { ...enabled, clickProbability: 0 });
  assert.equal((await scheduler.run('owner-a')).counts.http_2xx, 0);
  await configureAndStart(scheduler, 'owner-b');
  assert.equal((await scheduler.run('owner-b')).counts.http_2xx, 2);
  assert.deepEqual(calls.map((x) => x.kind), ['click', 'click', 'unsubscribe']);
  const stored = JSON.stringify([...db.docs]);
  assert.ok(!stored.includes('secret-message-id'));
  assert.ok(!JSON.stringify(logs).includes('secret-message-id'));
});

test('per-link decisions including skips persist across concurrent runs and rate changes', async () => {
  const db = memoryDb();
  const store = createGmailSchedulerStore(db);
  let time = new Date('2026-12-07T12:00:00Z');
  let samples = 0;
  const values = [0.1, 0.9, 0.2, 0.8];
  const executed = [];
  const scheduler = createGmailScheduler({
    store, clock: () => time, random: () => { assert.ok(samples < values.length); return values[samples++]; },
    logger: { info() {} },
    actions: {
      listMessages: async () => ({ status: 'complete', messages: [{ id: 'm' }] }),
      candidates: async () => ({ status: 'complete', links: [
        { kind: 'click', id: '1'.repeat(64) }, { kind: 'click', id: '2'.repeat(64) },
        { kind: 'unsubscribe', id: '3'.repeat(64) }, { kind: 'unsubscribe', id: '4'.repeat(64) },
      ] }),
      execute: async (action) => { executed.push(action); return { status: 'http_2xx' }; },
    },
  });
  await configureAndStart(scheduler, 'owner', { ...enabled, clickProbability: 0.5, unsubscribeProbability: 0.5 });
  const results = await Promise.all([scheduler.run('owner'), scheduler.run('owner')]);
  assert.deepEqual(results.map((r) => r.status).sort(), ['busy', 'completed']);
  const done = results.find((r) => r.status === 'completed');
  assert.equal(done.counts.http_2xx, 2);
  assert.equal(done.counts.skipped, 2);
  assert.deepEqual(executed.map((entry) => entry.id), ['1'.repeat(64), '3'.repeat(64)]);
  time = new Date('2026-12-07T12:15:00Z');
  await configureAndStart(scheduler, 'owner', { ...enabled, clickProbability: 1, unsubscribeProbability: 0 });
  assert.equal((await scheduler.run('owner')).counts.duplicate, 4);
  assert.equal(samples, 4);
  assert.equal(executed.length, 2);
  assert.ok(!JSON.stringify([...db.docs]).includes('https://'));
});

test('reservations atomically persist skips and never resample existing decisions', async () => {
  const { scheduler, store } = fixture();
  await configureAndStart(scheduler, 'owner');
  const now = new Date('2026-12-07T12:00:00Z');
  const claim = await store.claim('owner', now);
  let samples = 0;
  const reserve = () => store.reserve('owner', claim.lease, 'm', 'click', now, 'a'.repeat(64),
    0, () => { samples++; return 0.5; });
  assert.deepEqual((await Promise.all([reserve(), reserve()])).map((r) => r.status).sort(), ['duplicate', 'skipped']);
  assert.equal(samples, 1);
});

test('legacy unsubscribe decisions prevent per-link retries and new links honor 0% and 100%', async () => {
  const { scheduler, store } = fixture();
  await configureAndStart(scheduler, 'owner');
  const now = new Date('2026-12-07T12:00:00Z');
  const { lease } = await store.claim('owner', now);
  assert.equal((await store.reserve('owner', lease, 'old', 'unsubscribe', now, undefined, 0, () => 0.5)).status, 'skipped');
  for (const id of ['a'.repeat(64), 'b'.repeat(64)]) {
    assert.equal((await store.reserve('owner', lease, 'old', 'unsubscribe', now, id, 1, () => 0.5)).status, 'duplicate');
  }
  assert.equal((await store.reserve('owner', lease, 'new', 'unsubscribe', now, 'a'.repeat(64), 0, () => 0.5)).status, 'skipped');
  assert.equal((await store.reserve('owner', lease, 'new', 'unsubscribe', now, 'b'.repeat(64), 1, () => 0.5)).status, 'reserved');
});

test('overlapping runs use one lease and changed configuration stops the next action', async () => {
  let enter;
  const entered = new Promise((resolve) => { enter = resolve; });
  let release;
  const wait = new Promise((resolve) => { release = resolve; });
  const { scheduler } = fixture({
    execute: async () => { enter(); await wait; return { status: 'http_2xx' }; },
  });
  await configureAndStart(scheduler, 'a');
  const first = scheduler.run('a');
  await entered;
  assert.equal((await scheduler.run('a')).status, 'busy');
  await scheduler.saveConfig('a', { ...enabled, enabled: false });
  release();
  const result = await first;
  assert.equal(result.status, 'stopped');
  assert.equal(result.counts.http_2xx, 1);
  assert.equal((await scheduler.run('a')).status, 'paused');
});

test('unknown outcome pauses and cannot be restarted or repeated', async () => {
  let calls = 0;
  const { scheduler, logs } = fixture({ execute: async () => { calls++; throw new Error('sensitive URL and content'); } });
  await configureAndStart(scheduler, 'a');
  assert.equal((await scheduler.run('a')).status, 'unknown');
  assert.equal((await scheduler.getConfig('a')).blocked, true);
  assert.equal((await scheduler.run('a')).status, 'attention_required');
  await assert.rejects(() => scheduler.start('a'), { code: 'GMAIL_SCHEDULER_ATTENTION_REQUIRED' });
  assert.equal(calls, 1);
  assert.ok(!JSON.stringify(logs).includes('sensitive'));
  const history = (await scheduler.getConfig('a')).history;
  assert.equal(history.at(-1).event, 'run');
  assert.equal(history.at(-1).status, 'unknown');
  assert.equal(history.at(-1).counts.examined, 1);
  assert.ok(!JSON.stringify(history).includes('sensitive'));
});

test('completed attempts persist sanitized counts without message identifiers', async () => {
  const { scheduler } = fixture();
  await configureAndStart(scheduler, 'a', { ...enabled, unsubscribeProbability: 0 });
  await scheduler.run('a');
  const entry = (await scheduler.getConfig('a')).history.at(-1);
  assert.equal(entry.event, 'run');
  assert.equal(entry.runType, 'scheduled');
  assert.equal(entry.status, 'completed');
  assert.equal(entry.counts.http_2xx, 1);
  assert.equal(entry.counts.skipped, 1);
  assert.ok(!JSON.stringify(entry).includes('secret-message-id'));
});

test('only observed 2xx is counted, while non-2xx or legacy completed outcomes pause', async () => {
  for (const [result, expected] of [['http_2xx', 'completed'], ['http_non_2xx', 'http_non_2xx'], ['completed', 'unknown']]) {
    const { scheduler, db } = fixture({ execute: async () => ({ status: result }) });
    await configureAndStart(scheduler, 'owner', { ...enabled, unsubscribeProbability: 0 });
    const run = await scheduler.run('owner');
    assert.equal(run.status, expected);
    assert.equal(run.counts.http_2xx, result === 'http_2xx' ? 1 : 0);
    const action = [...db.docs.entries()].find(([path]) => path.includes('/actions/'))[1];
    assert.equal(action.status, result === 'completed' ? 'unknown' : result);
    assert.equal((await scheduler.getConfig('owner')).blocked, result !== 'http_2xx');
  }
});

test('abandoned lease never replays and pauses on expiry', async () => {
  const { scheduler, store, setTime } = fixture();
  await configureAndStart(scheduler, 'a');
  const now = new Date('2026-12-07T12:00:00.000Z');
  const claim = await store.claim('a', now);
  assert.equal(claim.status, 'claimed');
  await store.reserve('a', claim.lease, 'id', 'click', now);
  setTime(new Date(now.getTime() + LEASE_MS));
  assert.equal((await scheduler.run('a')).status, 'attention_required');
  assert.equal((await scheduler.getConfig('a')).config.enabled, false);
});

test('manual recovery requires acknowledgement and lease expiry, and remains paused', async () => {
  const { scheduler, setTime, calls } = fixture({ execute: async () => ({ status: 'unknown' }) });
  await configureAndStart(scheduler, 'a');
  assert.equal((await scheduler.run('a')).status, 'unknown');
  assert.equal((await scheduler.getConfig('a')).recoveryEligibleAt, '2026-12-07T12:10:00.000Z');
  await assert.rejects(() => scheduler.recover('a', {}), { code: 'GMAIL_SCHEDULER_ACK_REQUIRED' });
  await assert.rejects(() => scheduler.recover('a', { acknowledgeUnknownOutcomes: true }), { code: 'GMAIL_SCHEDULER_RECOVERY_UNAVAILABLE' });
  await assert.rejects(() => scheduler.recover('b', { acknowledgeUnknownOutcomes: true }), { code: 'GMAIL_SCHEDULER_RECOVERY_UNAVAILABLE' });
  setTime(new Date('2026-12-07T12:10:00Z'));
  assert.deepEqual(await scheduler.recover('a', { acknowledgeUnknownOutcomes: true }), { status: 'recovered', enabled: false });
  assert.equal((await scheduler.getConfig('a')).blocked, false);
  assert.equal((await scheduler.run('a')).status, 'paused');
  assert.equal(calls.length, 0);
});

test('recovery never removes or retries a stale pending action', async () => {
  const { scheduler, store, db, setTime, calls } = fixture();
  await configureAndStart(scheduler, 'a', { ...enabled, intervalMinutes: 1, unsubscribeProbability: 0 });
  const now = new Date('2026-12-07T12:00:00Z');
  const claim = await store.claim('a', now);
  assert.equal((await store.reserve('a', claim.lease, 'secret-message-id', 'click', now)).status, 'reserved');
  const actionKey = [...db.docs.keys()].find((key) => key.includes('/actions/'));
  const before = structuredClone(db.docs.get(actionKey));
  setTime(new Date(now.getTime() + LEASE_MS));
  assert.equal((await scheduler.run('a')).status, 'attention_required');
  await scheduler.recover('a', { acknowledgeUnknownOutcomes: true });
  await assert.rejects(() => store.finishAction('a', claim.lease, 'secret-message-id', 'click', 'http_2xx',
    new Date(now.getTime() + LEASE_MS)), { code: 'GMAIL_SCHEDULER_LEASE_LOST' });
  await configureAndStart(scheduler, 'a', { ...enabled, intervalMinutes: 1, unsubscribeProbability: 0 });
  assert.equal((await scheduler.run('a')).counts.duplicate, 1);
  assert.deepEqual(db.docs.get(actionKey), before);
  assert.equal(calls.length, 0);
});

test('read approval, action approval, and malformed results pause rather than succeed', async () => {
  for (const [actions, expected] of [
    [{ listMessages: async () => ({ status: 'approval_required' }) }, 'approval_required'],
    [{ execute: async () => ({ status: 'approval_required' }) }, 'approval_required'],
    [{ execute: async () => ({ status: 'something_else' }) }, 'unknown'],
    [{ listMessages: async () => ({ status: 'complete', messages: [{ id: '' }] }) }, 'internal_error'],
  ]) {
    const { scheduler } = fixture(actions);
    await configureAndStart(scheduler, 'a');
    assert.equal((await scheduler.run('a')).status, expected);
    assert.equal((await scheduler.getConfig('a')).blocked, true);
  }
});

test('incomplete message listings stop before any link action and are recorded distinctly', async () => {
  const { scheduler, calls } = fixture({
    listMessages: async () => ({ status: 'complete', messages: [{ id: 'm' }], incomplete: true }),
  });
  await configureAndStart(scheduler, 'a');
  assert.equal((await scheduler.run('a')).status, 'incomplete');
  assert.equal((await scheduler.getConfig('a')).history.at(-1).status, 'incomplete');
  assert.equal(calls.length, 0);
});

test('schedule honors timezone and bounds, including day and end-exclusive minute', async () => {
  const { scheduler, setTime } = fixture();
  await configureAndStart(scheduler, 'a', { ...enabled, timezone: 'America/New_York', days: [1], startMinute: 420, endMinute: 421 });
  assert.equal((await scheduler.run('a')).status, 'completed');
  setTime(new Date('2026-12-07T12:01:00Z'));
  assert.equal((await scheduler.run('a')).status, 'outside_window');
  setTime(new Date('2026-12-08T12:00:00Z'));
  assert.equal((await scheduler.run('a')).status, 'outside_window');
});

test('storage read errors are fail closed and never call actions', async () => {
  let count = 0;
  const scheduler = createGmailScheduler({
    store: { claim: async () => { throw new Error('private data'); } },
    actions: { listMessages: async () => { count++; } }, logger: { info() {} },
  });
  assert.equal((await scheduler.run('a')).status, 'internal_error');
  assert.equal(count, 0);
});

test('reservation failures and failed outcome persistence fail closed', async () => {
  for (const failedMethod of ['reserve', 'finishAction']) {
    const db = memoryDb();
    const durable = createGmailSchedulerStore(db);
    const store = { ...durable, [failedMethod]: async () => { throw new Error('private data'); } };
    let attempts = 0;
    const scheduler = createGmailScheduler({
      store, clock: () => new Date('2026-12-07T12:00:00Z'), random: () => 0,
      actions: {
        listMessages: async () => ({ status: 'complete', messages: [{ id: 'm' }] }),
        candidates: async () => ({ status: 'complete', links: [{ kind: 'click', id: 'a'.repeat(64) }] }),
        execute: async () => { attempts++; return { status: 'http_2xx' }; },
      }, logger: { info() {} },
    });
    await configureAndStart(scheduler, 'a');
    assert.equal((await scheduler.run('a')).status, 'internal_error');
    assert.equal((await scheduler.getConfig('a')).blocked, true);
    assert.equal((await scheduler.run('a')).status, 'attention_required');
    assert.equal(attempts, failedMethod === 'reserve' ? 0 : 1);
  }
});

test('corrupt persisted control fails closed rather than treating it as unblocked', async () => {
  const { scheduler, db, calls } = fixture();
  await configureAndStart(scheduler, 'a');
  const root = [...db.docs.keys()].find((key) => key.split('/').length === 2);
  db.docs.get(root).blocked = 'invalid';
  assert.equal((await scheduler.run('a')).status, 'internal_error');
  assert.equal(calls.length, 0);
});

test('unsupported is recorded without retry and oversized batches fail closed', async () => {
  const { scheduler, setTime } = fixture({ execute: async () => ({ status: 'unsupported' }) });
  await configureAndStart(scheduler, 'a', { ...enabled, unsubscribeProbability: 0 });
  assert.equal((await scheduler.run('a')).counts.unsupported, 1);
  setTime(new Date('2026-12-07T12:15:00Z'));
  assert.equal((await scheduler.run('a')).counts.duplicate, 2);
  const second = fixture({ listMessages: async () => ({ status: 'complete', messages: [{ id: 'a' }, { id: 'b' }] }) });
  await configureAndStart(second.scheduler, 'a', { ...enabled, maxMessages: 1 });
  assert.equal((await second.scheduler.run('a')).status, 'internal_error');
  assert.equal((await second.scheduler.getConfig('a')).blocked, true);
});
