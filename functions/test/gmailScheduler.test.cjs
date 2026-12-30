'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const {
  createGmailScheduler, createGmailSchedulerStore, createGmailImmediateRunner, validateGmailSchedulerConfig, LEASE_MS,
} = require('../gmailScheduler');
const { createGmailCredentialStore } = require('../gmailCredentialStore');
const { createGmailClickOnlyExecutor, createGmailEngagementLinkExecutor, createGmailEngagementExecution } = require('../gmailEngagementExecution');
const { createGmailEngagementActions } = require('../gmailEngagementActions');
const { createGmailEngagementHandler } = require('../gmailEngagementRoutes');
const { createGmailDestinationPolicy } = require('../gmailDestinationPolicy');

function memoryDb() {
  const docs = new Map();
  let queue = Promise.resolve();
  const collection = (path, filters = [], direction = 'asc', size = Infinity, fields = null) => ({
    doc: (id) => ref(`${path}/${id}`),
    where: (field, op, value) => collection(path, [...filters, [field, op, value]], direction, size, fields),
    orderBy: (_, value) => collection(path, filters, value, size, fields),
    limit: (value) => collection(path, filters, direction, value, fields),
    select: (...value) => collection(path, filters, direction, size, value),
    async get() {
      const entries = [...docs.entries()].filter(([key, value]) => key.startsWith(`${path}/`) &&
        !key.slice(path.length + 1).includes('/') && filters.every(([field, op, bound]) =>
          op === '>=' ? value[field] >= bound : value[field] < bound));
      entries.sort((a, b) => direction === 'desc' ? b[1].at.localeCompare(a[1].at) : a[1].at.localeCompare(b[1].at));
      return { docs: entries.slice(0, size).map(([key, value]) => fields
        ? { data: () => structuredClone(Object.fromEntries(fields.filter((field) => Object.hasOwn(value, field))
          .map((field) => [field, value[field]]))) } : snapshot(key)) };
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
          set: (target, value, options) => writes.push([target.path, structuredClone(value), options]),
        });
        for (const [path, value, options] of writes) {
          docs.set(path, options?.merge ? { ...docs.get(path), ...value } : value);
        }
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
    listMessages: async () => ({ status: 'complete', messages: [{ id: 'secret-message-id' }], incomplete: false }),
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
const messageHash = (id) => createHash('sha256').update(id).digest('hex');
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

test('background batches survive dispatcher restart, exclude processed mail and interleave scheduled runs', async () => {
  const f = fixture();
  let time = new Date('2026-12-07T12:00:00Z');
  const accountId = 'a'.repeat(43);
  const ids = Array.from({ length: 75 }, (_, index) => `message_${index}`);
  const batchReads = [], scheduledReads = [];
  const actions = {
    listMessages: async (input) => {
      if (!input.excludeMessageHashes) {
        scheduledReads.push(input);
        return { status: 'complete', messages: [], incomplete: false };
      }
      const excluded = new Set(input.excludeMessageHashes);
      const selected = ids.filter((id) => !excluded.has(messageHash(id))).slice(0, input.maxMessages);
      batchReads.push(selected);
      return { status: 'complete', messages: selected.map((id) => ({ id })), incomplete: false };
    },
    candidates: async () => ({ status: 'complete', links: [] }),
    execute: async () => { throw new Error('No links expected'); },
  };
  const execution = () => createGmailEngagementExecution({ ownerId: 'owner', store: f.store, actions,
    verifyOwner: async () => true, getAccountBinding: async () => accountId, clock: () => time,
    logger: { info() {} } });
  let worker = execution();
  await configureAndStart(worker.scheduler, 'owner', { intervalMinutes: 1 });
  const scheduledConfig = (await worker.scheduler.getConfig('owner')).config;
  await worker.scheduler.startBackground('owner', accountId,
    { ...scheduledConfig, enabled: false, maxMessages: 15 }, 5);
  for (let batch = 0; batch < 5; batch++) {
    time = new Date(Date.parse('2026-12-07T12:00:00Z') + batch * 5 * 60000);
    worker = execution();
    assert.equal((await worker.dispatch()).status, 'completed');
    if (batch < 4) {
      time = new Date(time.getTime() + 60000);
      assert.equal((await worker.dispatch()).status, 'completed');
    }
  }
  const state = await worker.scheduler.getConfig('owner');
  assert.equal(state.backgroundJob.status, 'completed');
  assert.equal(state.backgroundJob.completedBatches, 5);
  assert.equal(state.backgroundJob.processedMessages, 75);
  assert.equal(new Set(batchReads.flat()).size, 75);
  assert.equal(scheduledReads.length, 4);
  assert.equal(state.config.enabled, true);
  assert.equal(JSON.stringify(state).includes(accountId), false);
  assert.equal(JSON.stringify(state).includes('message_0'), false);
});

test('stopping an in-flight background batch prevents the next action', async () => {
  const f = fixture();
  const now = new Date('2026-12-07T12:00:00Z');
  const accountId = 'a'.repeat(43);
  let release, started;
  const entered = new Promise((resolve) => { started = resolve; });
  const wait = new Promise((resolve) => { release = resolve; });
  const called = [];
  const actions = {
    listMessages: async () => ({ status: 'complete', messages: [{ id: 'm1' }, { id: 'm2' }], incomplete: false }),
    candidates: async () => ({ status: 'complete', links: [{ kind: 'click', id: 'a'.repeat(64) }] }),
    execute: async ({ messageId }) => { called.push(messageId); started(); await wait; return { status: 'http_2xx' }; },
  };
  const worker = createGmailEngagementExecution({ ownerId: 'owner', store: f.store, actions,
    verifyOwner: async () => true, getAccountBinding: async () => accountId, clock: () => now,
    logger: { info() {} } });
  await worker.scheduler.startBackground('owner', accountId,
    { maxMessages: 15, clickProbability: 1 }, 5);
  const running = worker.dispatch();
  await entered;
  assert.equal((await worker.scheduler.stopBackground('owner')).status, 'stopped');
  release();
  assert.equal((await running).status, 'stopped');
  assert.deepEqual(called, ['m1']);
  assert.equal((await worker.scheduler.getConfig('owner')).backgroundJob.status, 'stopped');
});

test('expired background leases resume; changed accounts remain blocked', async () => {
  for (const changedAccount of [false, true]) {
    const f = fixture();
    let time = new Date('2026-12-07T12:00:00Z');
    const accountId = 'a'.repeat(43);
    let lists = 0;
    const actions = { listMessages: async () => { lists++; return { status: 'complete', messages: [], incomplete: false }; },
      candidates: async () => ({ status: 'complete', links: [] }), execute: async () => ({ status: 'http_2xx' }) };
    const worker = createGmailEngagementExecution({ ownerId: 'owner', store: f.store, actions,
      verifyOwner: async () => true, getAccountBinding: async () => changedAccount ? 'b'.repeat(43) : accountId,
      clock: () => time, logger: { info() {} } });
    await worker.scheduler.startBackground('owner', accountId, { maxMessages: 15 }, 5);
    if (!changedAccount) {
      assert.equal((await f.store.claimBackground('owner', accountId, time)).status, 'claimed');
      time = new Date(time.getTime() + LEASE_MS + 1);
    }
    assert.equal((await worker.dispatch()).status, changedAccount ? 'attention_required' : 'completed');
    const state = await worker.scheduler.getConfig('owner');
    assert.equal(state.blocked, changedAccount);
    assert.equal(state.backgroundJob.status, changedAccount ? 'failed' : 'completed');
    assert.equal(lists, changedAccount ? 0 : 1);
    if (!changedAccount) assert.ok(state.history.some((entry) => entry.status === 'interrupted'));
  }
});

test('background transient list and internal errors retry twice and fail on the third', async () => {
  for (const kind of ['list_failed', 'internal_error']) {
    const f = fixture();
    let time = new Date('2026-12-07T12:00:00Z');
    const accountId = 'a'.repeat(43);
    const actions = {
      listMessages: async () => { if (kind === 'list_failed') throw new Error('network');
        return { status: 'complete', incomplete: false, messages: [{ id: '' }] }; },
      candidates: async () => ({ status: 'complete', links: [] }), execute: async () => ({ status: 'http_2xx' }),
    };
    const worker = createGmailEngagementExecution({ ownerId: 'owner', store: f.store, actions,
      verifyOwner: async () => true, getAccountBinding: async () => accountId, clock: () => time, logger: { info() {} } });
    await worker.scheduler.startBackground('owner', accountId, { maxMessages: 15 }, 5);
    for (let attempt = 1; attempt <= 3; attempt++) {
      assert.equal((await worker.dispatch()).status, kind);
      const state = await worker.scheduler.getConfig('owner');
      assert.equal(state.blocked, false);
      assert.equal(state.backgroundJob.status, attempt < 3 ? 'running' : 'failed');
      if (attempt < 3) time = new Date(time.getTime() + 5 * 60000);
    }
  }
});

test('open runs once per message across manual and scheduled runs even on image failures', async () => {
  const f = fixture();
  let opens = 0;
  const actions = { listMessages: async () => ({ status: 'complete', incomplete: false, messages: [{ id: 'm' }] }),
    open: async () => { opens++; throw new Error('image failed'); },
    candidates: async () => ({ status: 'complete', links: [] }), execute: async () => ({ status: 'http_2xx' }) };
  const now = new Date('2026-12-07T12:00:00Z');
  const scheduler = createGmailScheduler({ store: f.store, actions, clock: () => now, logger: { info() {} } });
  await scheduler.saveConfig('owner', { enabled: false });
  const preview = await scheduler.beginPreview('owner');
  await scheduler.markPreview('owner', preview.revision);
  const runner = createGmailImmediateRunner({ store: f.store, actions, clock: () => now });
  assert.equal((await runner.run({ ownerId: 'owner', accountId: 'a'.repeat(43), runType: 'manual', messageIds: ['m'] })).status, 'completed');
  await scheduler.start('owner');
  assert.equal((await scheduler.run('owner')).status, 'completed');
  assert.equal(opens, 1);
  assert.equal([...f.db.docs.values()].filter((entry) => entry.kind === 'open').length, 1);
});

test('account changes during open, candidates, click, read or trash stop subsequent messages', async () => {
  for (const step of ['open', 'candidates', 'execute', 'markAsRead', 'trashProcessed']) {
    const f = fixture();
    const visited = [];
    const fail = async ({ messageId }) => { visited.push(messageId); throw Object.assign(new Error('changed'), { code: 'GMAIL_REVIEW_EXPIRED' }); };
    const actions = { listMessages: async () => ({ status: 'complete', incomplete: false, messages: [{ id: 'm1' }, { id: 'm2' }] }),
      open: async () => ({ status: 'complete' }),
      candidates: async () => ({ status: 'complete', links: [{ kind: 'click', id: 'a'.repeat(64) }] }),
      execute: async () => ({ status: 'http_2xx' }), markAsRead: async () => ({ status: 'complete' }),
      trashProcessed: async () => ({ status: 'complete' }), [step]: fail };
    await f.scheduler.saveConfig('owner', { clickProbability: 1, markAsRead: true, trashAfterEngagement: true });
    const preview = await f.scheduler.beginPreview('owner');
    await f.scheduler.markPreview('owner', preview.revision);
    const runner = createGmailImmediateRunner({ store: f.store, actions, random: () => 0,
      clock: () => new Date('2026-12-07T12:00:00Z') });
    const result = await runner.run({ ownerId: 'owner', accountId: 'a'.repeat(43), runType: 'batch', messageIds: ['m1', 'm2'] });
    assert.equal(result.status, 'internal_error', step);
    assert.deepEqual(visited, ['m1'], step);
  }
});

test('approval during image open blocks subsequent runs until recovery', async () => {
  const f = fixture({ open: async () => ({ status: 'approval_required' }) });
  await configureAndStart(f.scheduler, 'owner');
  assert.equal((await f.scheduler.run('owner')).status, 'approval_required');
  assert.equal((await f.scheduler.getConfig('owner')).blocked, true);
  assert.equal((await f.scheduler.run('owner')).status, 'attention_required');
  assert.equal(f.calls.length, 0);
});

test('approval recovery requires acknowledgment and the original lease expiry', async () => {
  const f = fixture({ execute: async () => ({ status: 'approval_required' }) });
  await configureAndStart(f.scheduler, 'owner');
  assert.equal((await f.scheduler.run('owner')).status, 'approval_required');
  await assert.rejects(() => f.scheduler.recover('owner', {}), { code: 'GMAIL_SCHEDULER_ACK_REQUIRED' });
  await assert.rejects(() => f.scheduler.recover('owner', { acknowledgeUnknownOutcomes: true }),
    { code: 'GMAIL_SCHEDULER_RECOVERY_UNAVAILABLE' });
  f.setTime(new Date('2026-12-07T12:10:00Z'));
  assert.deepEqual(await f.scheduler.recover('owner', { acknowledgeUnknownOutcomes: true }),
    { status: 'recovered', enabled: false });
  assert.equal((await f.scheduler.getConfig('owner')).previewReady, false);
  assert.equal((await f.scheduler.run('owner')).status, 'paused');
});

test('manual run processes a selected message from a partial list', async () => {
  const f = fixture();
  const preview = await f.scheduler.beginPreview('owner');
  await f.scheduler.markPreview('owner', preview.revision);
  let inspected = 0;
  const runner = createGmailImmediateRunner({ store: f.store, clock: () => new Date('2026-12-07T12:00:00Z'), actions: {
    listMessages: async () => ({ status: 'complete', incomplete: true, messages: [{ id: 'm' }] }),
    candidates: async () => { inspected++; return { status: 'complete', links: [] }; },
  } });
  assert.equal((await runner.run({ ownerId: 'owner', accountId: 'a'.repeat(43), runType: 'manual', messageIds: ['m'] })).status, 'completed');
  assert.equal(inspected, 1);
});

test('duplicate dispatcher delivery cannot run two background batches at once', async () => {
  const f = fixture();
  const now = new Date('2026-12-07T12:00:00Z');
  const accountId = 'a'.repeat(43);
  let release, entered;
  const waiting = new Promise((resolve) => { release = resolve; });
  const started = new Promise((resolve) => { entered = resolve; });
  let lists = 0;
  const actions = {
    listMessages: async () => { lists++; entered(); await waiting; return { status: 'complete', messages: [], incomplete: false }; },
    candidates: async () => ({ status: 'complete', links: [] }),
    execute: async () => ({ status: 'http_2xx' }),
  };
  const worker = createGmailEngagementExecution({ ownerId: 'owner', store: f.store, actions,
    verifyOwner: async () => true, getAccountBinding: async () => accountId, clock: () => now,
    logger: { info() {} } });
  await worker.scheduler.startBackground('owner', accountId, { maxMessages: 15 }, 5);
  const first = worker.dispatch();
  await started;
  assert.equal((await worker.dispatch()).status, 'busy');
  release();
  assert.equal((await first).status, 'completed');
  assert.equal(lists, 1);
});

test('a background action with unknown outcome completes and continues the job', async () => {
  const f = fixture();
  const accountId = 'a'.repeat(43);
  const calls = [];
  const actions = {
    listMessages: async () => ({ status: 'complete', messages: [{ id: 'm1' }, { id: 'm2' }], incomplete: false }),
    candidates: async () => ({ status: 'complete', links: [{ kind: 'click', id: 'a'.repeat(64) }] }),
    execute: async ({ messageId }) => { calls.push(messageId); return { status: 'unknown' }; },
  };
  const worker = createGmailEngagementExecution({ ownerId: 'owner', store: f.store, actions,
    verifyOwner: async () => true, getAccountBinding: async () => accountId,
    clock: () => new Date('2026-12-07T12:00:00Z'), random: () => 0.1, logger: { info() {} } });
  await configureAndStart(worker.scheduler, 'owner');
  await worker.scheduler.startBackground('owner', accountId, { maxMessages: 15, clickProbability: 1 }, 5);
  assert.equal((await worker.dispatch()).status, 'completed');
  const state = await worker.scheduler.getConfig('owner');
  assert.equal(state.blocked, false);
  assert.equal(state.backgroundJob.status, 'running');
  assert.equal(state.config.enabled, true);
  assert.deepEqual(calls, ['m1', 'm2']);
});

test('background processes partial listings but rejects repeated IDs without blocking', async () => {
  for (const repeated of [false, true]) {
    const f = fixture();
    const accountId = 'a'.repeat(43);
    let time = new Date('2026-12-07T12:00:00Z');
    let calls = 0;
    const actions = {
      listMessages: async () => ({ status: 'complete', messages: [{ id: 'm1' }], incomplete: !repeated }),
      candidates: async () => { calls++; return { status: 'complete', links: [] }; },
      execute: async () => assert.fail('No link should execute'),
    };
    const worker = createGmailEngagementExecution({ ownerId: 'owner', store: f.store, actions,
      verifyOwner: async () => true, getAccountBinding: async () => accountId, clock: () => time,
      logger: { info() {} } });
    await worker.scheduler.startBackground('owner', accountId, { maxMessages: 15 }, 5);
    if (repeated) {
      assert.equal((await worker.dispatch()).status, 'completed');
      time = new Date(time.getTime() + 5 * 60000);
      assert.equal((await worker.dispatch()).status, 'internal_error');
      assert.equal(calls, 1);
    } else {
      assert.equal((await worker.dispatch()).status, 'completed');
      assert.equal(calls, 1);
    }
    const state = await worker.scheduler.getConfig('owner');
    assert.equal(state.blocked, false);
    assert.equal(state.backgroundJob.status, 'running');
  }
});

test('configured manual run needs no preview and does not change scheduled settings', async () => {
  const f = fixture();
  const now = new Date('2026-12-07T12:00:00Z');
  const settings = { maxMessages: 20, queryWindowHours: 720, clickProbability: 1,
    unsubscribeProbability: 0, markAsRead: false, trashAfterEngagement: false, delayMs: 0 };
  await f.scheduler.saveConfig('owner', { searchQuery: 'from:example.test', clickProbability: 0 });
  const preview = await f.scheduler.beginPreview('owner');
  await f.scheduler.markPreview('owner', preview.revision);
  const reads = [], clicks = [];
  const runner = createGmailImmediateRunner({ store: f.store, clock: () => now, random: () => 0.1,
    actions: {
      listMessages: async (input) => { reads.push(input); return { status: 'complete',
        messages: [{ id: 'm1' }, { id: 'm2' }], incomplete: false }; },
      candidates: async () => ({ status: 'complete', links: [{ kind: 'click', id: 'a'.repeat(64) }] }),
      execute: async ({ messageId }) => { clicks.push(messageId); return { status: 'http_2xx' }; },
    } });
  const outcome = await runner.run({ ownerId: 'owner', accountId: 'a'.repeat(43), runType: 'manual',
    messageIds: ['m1', 'm2'], expectedRevision: preview.revision, settings });
  assert.equal(outcome.status, 'completed');
  assert.deepEqual(clicks, ['m1', 'm2']);
  assert.equal(reads[0].queryWindowHours, 720);
  assert.equal(reads[0].inboxOnly, true);
  assert.equal(reads[0].searchQuery, 'from:example.test');
  assert.equal((await f.scheduler.getConfig('owner')).config.clickProbability, 0);
  await f.scheduler.saveConfig('owner', { searchQuery: 'from:other.test' });
  assert.equal((await runner.run({ ownerId: 'owner', accountId: 'a'.repeat(43), runType: 'manual',
    messageIds: ['m1'], settings })).status, 'completed');
  assert.equal((await runner.run({ ownerId: 'owner', accountId: 'a'.repeat(43), runType: 'manual',
    messageIds: ['m1'], expectedRevision: preview.revision })).status, 'preview_required');
});

test('default is paused, owners isolated, and config validated', async () => {
  const { scheduler, calls } = fixture();
  assert.equal((await scheduler.getConfig('owner-a')).config.enabled, false);
  assert.equal((await scheduler.run('owner-a')).status, 'paused');
  await configureAndStart(scheduler, 'owner-a');
  assert.equal((await scheduler.run('owner-b')).status, 'paused');
  assert.equal(calls.length, 0);
  for (const invalid of [{ enabled: 'true' }, { timezone: 'not/a-zone' }, { startMinute: 20, endMinute: 20 },
    { days: [1, 1] }, { clickProbability: NaN }, { unsubscribeProbability: 1.1 },
    { maxMessages: 51 }, { queryWindowHours: -1 }, { queryWindowHours: 721 }, { delayMs: -1 }, { intervalMinutes: 0 },
    { searchQuery: 'x'.repeat(1025) }, { searchQuery: 'a\nb' }, { searchQuery: 1 },
    { scheduleMode: 'invalid' }, { markAsRead: 'true' }, { trashAfterEngagement: 'true' }, { extra: true }]) {
    assert.throws(() => validateGmailSchedulerConfig(invalid), { code: 'GMAIL_SCHEDULER_INVALID_CONFIG' });
  }
});

test('Trash defaults off and follows link actions for scheduled runs with bound credentials', async () => {
  assert.equal(validateGmailSchedulerConfig({}).trashAfterEngagement, false);
  const f = fixture();
  const order = [];
  const binding = 'b'.repeat(43);
  const actions = {
    listMessages: async () => ({ status: 'complete', messages: [{ id: 'm' }], incomplete: false }),
    candidates: async () => ({ status: 'complete', links: [{ kind: 'click', id: 'a'.repeat(64) }] }),
    execute: async () => { order.push('link'); return { status: 'http_2xx' }; },
    trashProcessed: async (input) => { order.push(['trash', input.accountId]); return { status: 'complete' }; },
  };
  const execution = createGmailEngagementExecution({ ownerId: 'owner', store: f.store, actions,
    verifyOwner: async () => true, getAccountBinding: async () => binding,
    clock: () => new Date('2026-12-07T12:00:00Z'), logger: { info() {} } });
  await configureAndStart(execution.scheduler, 'owner', { clickProbability: 1, trashAfterEngagement: true });
  assert.equal((await execution.dispatch()).status, 'completed');
  assert.deepEqual(order, ['link', ['trash', binding]]);
  const history = await execution.scheduler.getHistory('owner', 2026, 12);
  assert.equal(history.entries[0].messages[0].trashStatus, 'trashed');
  assert.equal([...f.db.docs.values()].find((v) => v.kind === 'trash').status, 'http_2xx');
});

test('manual and batch Trash is opt-in, bound and not repeated', async () => {
  for (const runType of ['manual', 'batch']) {
    for (const enabledTrash of [false, true]) {
      const f = fixture();
      const calls = [];
      const accountId = 'a'.repeat(43);
      const actions = {
        listMessages: async () => ({ status: 'complete', messages: [{ id: 'm' }], incomplete: false }),
        candidates: async () => ({ status: 'complete', links: [] }),
        trashProcessed: async (input) => { calls.push(input); return { status: 'complete' }; },
      };
      await f.scheduler.saveConfig('owner', { trashAfterEngagement: enabledTrash });
      const runner = createGmailImmediateRunner({ store: f.store, actions, clock: () => new Date('2026-12-07T12:00:00Z') });
      for (let i = 0; i < 2; i++) {
        const { revision } = await f.scheduler.beginPreview('owner');
        await f.scheduler.markPreview('owner', revision);
        assert.equal((await runner.run({ ownerId: 'owner', accountId, runType, messageIds: ['m'] })).status, 'completed');
      }
      assert.equal(calls.length, enabledTrash ? 1 : 0);
      if (enabledTrash) assert.equal(calls[0].accountId, accountId);
      const history = await f.scheduler.getHistory('owner', 2026, 12);
      if (enabledTrash) assert.deepEqual(history.entries.map((entry) => entry.messages[0].trashStatus).sort(),
        ['previously_recorded', 'trashed']);
      else assert.equal(history.entries[0].messages[0].trashStatus, undefined);
    }
  }
});

test('Trash approval stops while failures do not block later runs', async () => {
  for (const status of ['approval_required', 'unknown', 'throws']) {
    const f = fixture();
    let calls = 0;
    await f.scheduler.saveConfig('owner', { trashAfterEngagement: true });
    const { revision } = await f.scheduler.beginPreview('owner');
    await f.scheduler.markPreview('owner', revision);
    const runner = createGmailImmediateRunner({ store: f.store, clock: () => new Date('2026-12-07T12:00:00Z'),
      actions: {
        listMessages: async () => ({ status: 'complete', messages: [{ id: 'm' }], incomplete: false }),
        candidates: async () => ({ status: 'complete', links: [] }),
        trashProcessed: async () => { calls++; if (status === 'throws') throw new Error('network'); return { status }; },
      } });
    const input = { ownerId: 'owner', accountId: 'a'.repeat(43), runType: 'manual', messageIds: ['m'] };
    assert.equal((await runner.run(input)).status, status === 'approval_required' ? 'approval_required' : 'completed');
    assert.equal((await f.scheduler.getConfig('owner')).blocked, status === 'approval_required');
    assert.equal((await runner.run(input)).status, status === 'approval_required' ? 'attention_required' : 'completed');
    assert.equal(calls, 1);
  }
});

test('unsupported links are counted and do not block processing', async () => {
  for (const runType of ['scheduled', 'manual']) {
    const f = fixture();
    let trashCalls = 0;
    const actions = { listMessages: async () => ({ status: 'complete', messages: [{ id: 'm' }], incomplete: false }),
      candidates: async () => ({ status: 'complete', links: [{ kind: 'click', id: 'a'.repeat(64) }] }),
      execute: async () => ({ status: 'unsupported' }),
      trashProcessed: async () => { trashCalls++; return { status: 'complete' }; } };
    let result;
    if (runType === 'scheduled') {
      const scheduler = createGmailScheduler({ store: f.store, actions, random: () => 0,
        clock: () => new Date('2026-12-07T12:00:00Z'), logger: { info() {} } });
      await configureAndStart(scheduler, 'owner', { trashAfterEngagement: true, clickProbability: 1 });
      result = await scheduler.run('owner');
    } else {
      await f.scheduler.saveConfig('owner', { trashAfterEngagement: true, clickProbability: 1 });
      const { revision } = await f.scheduler.beginPreview('owner');
      await f.scheduler.markPreview('owner', revision);
      result = await createGmailImmediateRunner({ store: f.store, actions, random: () => 0,
        clock: () => new Date('2026-12-07T12:00:00Z') }).run({ ownerId: 'owner', accountId: 'a'.repeat(43), runType, messageIds: ['m'] });
    }
    assert.equal(result.status, 'completed');
    assert.equal(result.counts.unsupported, 1);
    assert.equal(trashCalls, 1);
    assert.equal((await f.scheduler.getConfig('owner')).blocked, false);
  }
});





test('pausing a scheduled run before Trash reservation prevents the mutation', async () => {
  const f = fixture();
  let trashCalls = 0;
  const actions = {
    listMessages: async () => ({ status: 'complete', messages: [{ id: 'm' }], incomplete: false }),
    candidates: async () => {
      await f.store.invalidatePreview('owner');
      return { status: 'complete', links: [] };
    },
    trashProcessed: async () => { trashCalls++; return { status: 'complete' }; },
  };
  const scheduler = createGmailScheduler({ store: f.store, actions, clock: () => new Date('2026-12-07T12:00:00Z'),
    logger: { info() {} } });
  await configureAndStart(scheduler, 'owner', { trashAfterEngagement: true });
  assert.equal((await scheduler.run('owner')).status, 'stopped');
  assert.equal(trashCalls, 0);
});

test('completed and interrupted runs retain bounded owner-only message details without links or identifiers', async () => {
  const f = fixture({
    listMessages: async () => ({ status: 'complete', incomplete: false, messages: [{
      id: 'private-id', subject: 'Offer https://example.test/personal?token=secret', sender: 'sender@example.test',
      body: 'private body', recipient: 'reader+a1@example.test',
    }] }),
    candidates: async () => ({ status: 'complete', links: [{ kind: 'click', id: 'a'.repeat(64) }] }),
  });
  await configureAndStart(f.scheduler, 'owner');
  assert.equal((await f.scheduler.run('owner')).status, 'completed');
  let history = await f.scheduler.getHistory('owner', 2026, 12);
  assert.deepEqual(history.entries[0].messages, [{
    subject: 'Offer [link omitted]', sender: 'sender@example.test', recipient: 'reader+a1@example.test', status: 'completed',
    click2xx: 1, unsubscribe2xx: 0, skipped: 0, duplicate: 0, unsupported: 0,
  }]);
  assert.doesNotMatch(JSON.stringify(history), /private-id|private body|token=secret/);
  assert.deepEqual((await f.scheduler.getHistory('another-owner', 2026, 12)).entries, []);

  const failed = fixture({
    listMessages: async () => ({ status: 'complete', incomplete: false, messages: [{ id: 'm', subject: 'Interrupted' }] }),
    candidates: async () => ({ status: 'complete', links: [{ kind: 'click', id: 'b'.repeat(64) }] }),
    execute: async () => ({ status: 'approval_required' }),
  });
  await configureAndStart(failed.scheduler, 'owner');
  assert.equal((await failed.scheduler.run('owner')).status, 'approval_required');
  history = await failed.scheduler.getHistory('owner', 2026, 12);
  assert.equal(history.entries[0].status, 'approval_required');
  assert.equal(history.entries[0].messages[0].status, 'in_progress');
  assert.equal(history.entries[0].messages[0].subject, 'Interrupted');
});

test('manual runs retain selected message details, not unselected messages', async () => {
  const f = fixture();
  await f.scheduler.saveConfig('owner', { maxMessages: 2 });
  const preview = await f.scheduler.beginPreview('owner');
  await f.scheduler.markPreview('owner', preview.revision);
  const runner = createGmailImmediateRunner({ store: f.store, clock: () => new Date('2026-12-07T12:00:00Z'),
    actions: {
      listMessages: async () => ({ status: 'complete', incomplete: false, messages: [
        { id: 'm1', subject: 'Selected', sender: 'sender@example.test' },
        { id: 'm2', subject: 'Unselected' },
      ] }),
      candidates: async () => ({ status: 'complete', links: [] }),
    } });
  assert.equal((await runner.run({ ownerId: 'owner', accountId: 'a'.repeat(43), runType: 'manual', messageIds: ['m1'] })).status, 'completed');
  const history = await f.scheduler.getHistory('owner', 2026, 12);
  assert.deepEqual(history.entries[0].messages.map((message) => message.subject), ['Selected']);
});

test('summary counts recorded runs and completed messages, excluding samples and flagging older records', async () => {
  const f = fixture({ listMessages: async () => ({ status: 'complete', incomplete: false,
    messages: [{ id: 'm', subject: 'Private subject', sender: 'sender@example.test' }] }) });
  await configureAndStart(f.scheduler, 'owner');
  assert.equal((await f.scheduler.run('owner')).status, 'completed');
  const runPath = [...f.db.docs.keys()].find((key) => key.includes('/runs/'));
  const root = runPath.slice(0, runPath.indexOf('/runs/'));
  f.db.docs.set(`${root}/runs/old`, { at: '2026-12-06T12:00:00.000Z', event: 'run', runType: 'manual',
    status: 'completed', counts: { examined: 7, http_2xx: 4 } });
  f.db.docs.set(`${root}/runs/sample`, { at: '2026-12-07T13:00:00.000Z', event: 'run',
    runType: 'sample', status: 'complete', counts: { http_2xx: 500 } });
  const summary = await f.scheduler.getSummary('owner');
  assert.deepEqual(summary, { runs: 2, processed: 1, http2xx: 6, processedIncomplete: true,
    http2xxIncomplete: false, incomplete: false,
    last: { timestamp: '2026-12-07T12:00:00.000Z', runType: 'scheduled', status: 'completed' } });
  assert.doesNotMatch(JSON.stringify(summary), /Private subject|sender@example/);
  assert.equal((await f.scheduler.getSummary('other-owner')).runs, 0);
  f.db.docs.get(`${root}/runs/old`).processedCount = -1;
  await assert.rejects(() => f.scheduler.getSummary('owner'), { code: 'GMAIL_SCHEDULER_INVALID_HISTORY' });
  delete f.db.docs.get(`${root}/runs/old`).processedCount;
  for (let i = 0; i < 501; i++) {
    f.db.docs.set(`${root}/runs/sample-${i}`, { at: '2026-12-08T12:00:00.000Z', event: 'run',
      runType: 'sample', status: 'complete' });
  }
  const capped = await f.scheduler.getSummary('owner');
  assert.equal(capped.incomplete, true);
  assert.equal(capped.runs, 0);
});

test('mark as read defaults off for existing settings and runs after processing under the lease', async () => {
  assert.equal(validateGmailSchedulerConfig({}).markAsRead, false);
  const order = [];
  const f = fixture({
    candidates: async () => ({ status: 'complete', links: [{ kind: 'click', id: 'a'.repeat(64) }] }),
    execute: async () => { order.push('link'); return { status: 'http_2xx' }; },
    markAsRead: async (input) => { order.push('read:' + input.messageId); return { status: 'complete' }; },
  });
  await configureAndStart(f.scheduler, 'old', { ...enabled });
  assert.equal((await f.scheduler.run('old')).status, 'completed');
  assert.deepEqual(order, ['link']);
  order.length = 0;
  await configureAndStart(f.scheduler, 'new', { ...enabled, markAsRead: true });
  assert.equal((await f.scheduler.run('new')).status, 'completed');
  assert.deepEqual(order, ['link', 'read:secret-message-id']);
  const readRecord = [...f.db.docs.values()].find((v) => v.kind === 'mark_read');
  assert.equal(readRecord.status, 'http_2xx');
});

test('manual mark as read retains account binding and tolerates failures', async () => {
  for (const status of ['approval_required', 'unknown', 'throws']) {
    const seen = [];
    const f = fixture();
    await f.scheduler.saveConfig('owner', { markAsRead: true });
    const { revision } = await f.scheduler.beginPreview('owner');
    await f.scheduler.markPreview('owner', revision);
    const immediate = createGmailImmediateRunner({ store: f.store, clock: () => new Date('2026-12-07T12:00:00Z'),
      actions: {
        listMessages: async () => ({ status: 'complete', messages: [{ id: 'm' }], incomplete: false }),
        candidates: async () => ({ status: 'complete', links: [] }),
        markAsRead: async (input) => { seen.push(input); if (status === 'throws') throw new Error('failed'); return { status }; },
      } });
    const input = { ownerId: 'owner', accountId: 'a'.repeat(43), runType: 'manual', messageIds: ['m'] };
    assert.equal((await immediate.run(input)).status, status === 'approval_required' ? 'approval_required' : 'completed');
    assert.equal(seen[0].accountId, input.accountId);
    assert.equal((await f.scheduler.getConfig('owner')).blocked, status === 'approval_required');
    assert.equal((await immediate.run(input)).status, status === 'approval_required' ? 'attention_required' : 'completed');
    assert.equal(seen.length, 1);
  }
});

test('batch marks selected messages after processing, without repeating recorded marks', async () => {
  const f = fixture();
  const marked = [];
  const actions = {
    listMessages: async () => ({ status: 'complete', messages: [{ id: 'm1' }, { id: 'm2' }], incomplete: false }),
    candidates: async () => ({ status: 'complete', links: [] }),
    markAsRead: async ({ messageId, accountId }) => { marked.push([messageId, accountId]); return { status: 'complete' }; },
  };
  await f.scheduler.saveConfig('owner', { markAsRead: true });
  const immediate = createGmailImmediateRunner({ store: f.store, actions, clock: () => new Date('2026-12-07T12:00:00Z') });
  for (let i = 0; i < 2; i++) {
    const { revision } = await f.scheduler.beginPreview('owner');
    await f.scheduler.markPreview('owner', revision);
    assert.equal((await immediate.run({ ownerId: 'owner', accountId: 'a'.repeat(43), runType: 'batch',
      messageIds: ['m1', 'm2'] })).status, 'completed');
  }
  assert.deepEqual(marked, [['m1', 'a'.repeat(43)], ['m2', 'a'.repeat(43)]]);
});

test('scheduled marking retains account binding and respects a pause before reservation', async () => {
  for (const pause of [false, true]) {
    const f = fixture();
    const reads = [];
    const binding = 'b'.repeat(43);
    const actions = {
      listMessages: async () => ({ status: 'complete', messages: [{ id: 'm' }], incomplete: false }),
      candidates: async () => {
        if (pause) await f.store.invalidatePreview('owner');
        return { status: 'complete', links: [] };
      },
      execute: async () => ({ status: 'http_2xx' }),
      markAsRead: async (input) => { reads.push(input); return { status: 'complete' }; },
    };
    const execution = createGmailEngagementExecution({ ownerId: 'owner', store: f.store, actions,
      verifyOwner: async () => true, getAccountBinding: async () => binding,
      clock: () => new Date('2026-12-07T12:00:00Z'), logger: { info() {} } });
    await configureAndStart(execution.scheduler, 'owner', { markAsRead: true });
    assert.equal((await execution.dispatch()).status, pause ? 'stopped' : 'completed');
    assert.equal(reads.length, pause ? 0 : 1);
    if (!pause) assert.equal(reads[0].accountId, binding);
  }
});

test('scheduled marking stops for approval but ignores unknown outcome', async () => {
  for (const status of ['approval_required', 'unknown']) {
    const f = fixture({ candidates: async () => ({ status: 'complete', links: [] }),
      markAsRead: async () => ({ status }) });
    await configureAndStart(f.scheduler, 'owner', { markAsRead: true });
    assert.equal((await f.scheduler.run('owner')).status, status === 'approval_required' ? status : 'completed');
    const state = await f.scheduler.getConfig('owner');
    assert.equal(state.blocked, status === 'approval_required');
    assert.equal(state.config.enabled, status !== 'approval_required');
  }
});

test('saved search is propagated to scheduled and immediate selection', async () => {
  const queries = [];
  const f = fixture({ listMessages: async (args) => {
    queries.push(args.searchQuery);
    return { status: 'complete', messages: [], incomplete: false };
  } });
  await configureAndStart(f.scheduler, 'scheduled-owner', { ...enabled, searchQuery: '  subject:demo  ' });
  assert.equal((await f.scheduler.run('scheduled-owner')).status, 'completed');
  await f.scheduler.saveConfig('manual-owner', { enabled: false, searchQuery: ' from:example.test ' });
  const { revision } = await f.scheduler.beginPreview('manual-owner');
  await f.scheduler.markPreview('manual-owner', revision);
  const immediate = createGmailImmediateRunner({ store: f.store, actions: {
    listMessages: async (args) => { queries.push(args.searchQuery); return { status: 'complete', messages: [], incomplete: false }; },
  }, clock: () => new Date('2026-12-07T12:00:00Z') });
  const result = await immediate.run({ ownerId: 'manual-owner', accountId: 'a'.repeat(43), runType: 'manual', messageIds: ['m'] });
  assert.equal(result.status, 'selection_changed');
  assert.deepEqual(queries, ['subject:demo', 'from:example.test']);
});

test('message search failures are recorded without exposing search or provider details', async () => {
  const actions = { listMessages: async () => { throw new Error('private query and provider details'); } };
  const f = fixture(actions);
  await configureAndStart(f.scheduler, 'scheduled-owner', { ...enabled, searchQuery: 'private search' });
  assert.equal((await f.scheduler.run('scheduled-owner')).status, 'list_failed');
  const scheduled = await f.scheduler.getHistory('scheduled-owner', 2026, 12);
  assert.equal(scheduled.entries[0].status, 'list_failed');
  assert.doesNotMatch(JSON.stringify(scheduled), /private/);

  await f.scheduler.saveConfig('manual-owner', { enabled: false });
  const { revision } = await f.scheduler.beginPreview('manual-owner');
  await f.scheduler.markPreview('manual-owner', revision);
  const immediate = createGmailImmediateRunner({ store: f.store, actions,
    clock: () => new Date('2026-12-07T12:00:00Z') });
  assert.equal((await immediate.run({ ownerId: 'manual-owner', accountId: 'a'.repeat(43),
    runType: 'manual', messageIds: ['m'] })).status, 'list_failed');
  const manual = await f.scheduler.getHistory('manual-owner', 2026, 12);
  assert.equal(manual.entries[0].status, 'list_failed');
  assert.doesNotMatch(JSON.stringify(manual), /private/);
});

test('automatic schedule chooses and persists a bounded random delay without a timetable', async () => {
  const db = memoryDb();
  const store = createGmailSchedulerStore(db, { random: () => 0.999 });
  const scheduler = createGmailScheduler({ store, actions: {
    listMessages: async () => ({ status: 'complete', messages: [], incomplete: false }),
  }, clock: () => new Date('2026-12-07T12:00:00Z'), logger: { info() {} } });
  assert.equal((await scheduler.getConfig('new-owner')).config.scheduleMode, 'automatic');
  assert.equal(validateGmailSchedulerConfig({}).scheduleMode, 'fixed');
  await scheduler.saveConfig('legacy-owner', { enabled: false, days: [1], startMinute: 60, endMinute: 120 });
  assert.equal((await scheduler.getConfig('legacy-owner')).config.scheduleMode, 'fixed');
  await configureAndStart(scheduler, 'owner', {
    ...enabled, scheduleMode: 'automatic', days: [0], startMinute: 0, endMinute: 1, intervalMinutes: 15,
  });
  assert.equal((await scheduler.run('owner')).status, 'completed');
  const stored = [...db.docs.values()].find((state) => state.config?.enabled === true);
  assert.equal(stored.nextRunAt, Date.parse('2026-12-07T12:29:00Z'));
  assert.equal((await store.claim('owner', new Date('2026-12-07T12:28:59Z'))).status, 'backoff');
  const restarted = createGmailSchedulerStore(db, { random: () => 0 });
  assert.equal((await restarted.claim('owner', new Date('2026-12-07T12:29:00Z'))).status, 'claimed');
});

test('automatic schedule caps delays and rejects invalid randomness without claiming', async () => {
  for (const [sample, interval, expected] of [[0, 15, 15], [0.999, 1440, 1440]]) {
    const db = memoryDb();
    const store = createGmailSchedulerStore(db, { random: () => sample });
    const scheduler = createGmailScheduler({ store, actions: {}, logger: { info() {} } });
    await configureAndStart(scheduler, 'owner', { ...enabled, scheduleMode: 'automatic', intervalMinutes: interval });
    const now = new Date('2026-12-07T12:00:00Z');
    assert.equal((await store.claim('owner', now)).status, 'claimed');
    const stored = [...db.docs.values()][0];
    assert.equal(stored.nextRunAt, now.getTime() + expected * 60_000);
  }
  const db = memoryDb();
  const store = createGmailSchedulerStore(db, { random: () => 1 });
  const scheduler = createGmailScheduler({ store, actions: {}, logger: { info() {} } });
  await configureAndStart(scheduler, 'owner', { ...enabled, scheduleMode: 'automatic' });
  await assert.rejects(() => store.claim('owner', new Date('2026-12-07T12:00:00Z')),
    { code: 'GMAIL_SCHEDULER_INVALID_RANDOM' });
  assert.equal([...db.docs.values()][0].lease, null);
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
      listMessages: async () => ({ status: 'complete', messages: [{ id: 'm' }], incomplete: false }),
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

test('manual, batch and scheduled runs share a lease and durable action decisions', async () => {
  const { scheduler, store } = fixture();
  const now = new Date('2026-12-07T12:00:00Z');
  await scheduler.saveConfig('owner', { ...enabled, enabled: false });
  assert.equal((await store.claimImmediate('owner', 'manual', now)).status, 'preview_required');
  const preview = await scheduler.beginPreview('owner');
  await scheduler.markPreview('owner', preview.revision);
  const manual = await store.claimImmediate('owner', 'manual', now);
  assert.equal(manual.status, 'claimed');
  assert.equal((await store.claimImmediate('owner', 'batch', now)).status, 'busy');
  await assert.rejects(() => scheduler.start('owner'), { code: 'GMAIL_SCHEDULER_START_UNAVAILABLE' });
  assert.equal((await store.reserve('owner', manual.lease, 'm', 'click', now, 'a'.repeat(64), 1, () => 0)).status, 'reserved');
  await store.finishAction('owner', manual.lease, 'm', 'click', 'http_2xx', now, 'a'.repeat(64));
  await store.end('owner', manual.lease, 'completed', now, { examined: 1, http_2xx: 1 });
  const batch = await store.claimImmediate('owner', 'batch', now);
  assert.equal((await store.reserve('owner', batch.lease, 'm', 'click', now, 'a'.repeat(64), 1, () => 0)).status, 'duplicate');
  await store.end('owner', batch.lease, 'completed', now, { examined: 1, duplicate: 1 });
  await scheduler.start('owner');
  const scheduled = await store.claim('owner', now);
  assert.equal((await store.reserve('owner', scheduled.lease, 'm', 'click', now, 'a'.repeat(64), 1, () => 0)).status, 'duplicate');
  await store.end('owner', scheduled.lease, 'completed', now, { examined: 1, duplicate: 1 });
  const history = (await scheduler.getHistory('owner', 2026, 12)).entries;
  assert.deepEqual(history.map((entry) => entry.runType).sort(), ['batch', 'manual', 'scheduled']);
  assert.ok(!JSON.stringify(history).includes('"m"'));
  assert.throws(() => store.claimImmediate('owner', 'scheduled', now), { code: 'GMAIL_SCHEDULER_INVALID_RUN_TYPE' });
});

test('immediate runs recheck account-bound selections and share durable decisions', async () => {
  const { scheduler, store } = fixture();
  await scheduler.saveConfig('owner', { ...enabled, enabled: false });
  const preview = await scheduler.beginPreview('owner');
  await scheduler.markPreview('owner', preview.revision);
  const calls = [];
  const actions = {
    listMessages: async (input) => { calls.push(['list', input]); return { status: 'complete', incomplete: false, messages: [{ id: 'm1' }, { id: 'm2' }] }; },
    candidates: async (input) => { calls.push(['candidates', input]); return { status: 'complete', links: [{ kind: 'click', id: 'a'.repeat(64) }] }; },
    execute: async (input) => { calls.push(['execute', input]); return { status: 'http_2xx' }; },
  };
  const runner = createGmailImmediateRunner({ store, actions, clock: () => new Date('2026-12-07T12:00:00Z'), random: () => 0 });
  const binding = { ownerId: 'owner', accountId: 'a'.repeat(43) };
  const first = await runner.run({ ...binding, runType: 'manual', messageIds: ['m1'] });
  assert.equal(first.status, 'completed');
  assert.equal(first.counts.http_2xx, 1);
  const second = await runner.run({ ...binding, runType: 'batch', messageIds: ['m1', 'm2'] });
  assert.deepEqual(second.counts, { examined: 2, http_2xx: 1, unsupported: 0, duplicate: 1, skipped: 0 });
  assert.equal(calls.filter(([kind]) => kind === 'execute').length, 2);
  assert.ok(calls.every(([, input]) => input.ownerId === binding.ownerId && input.accountId === binding.accountId));
  assert.deepEqual((await scheduler.getHistory('owner', 2026, 12)).entries.map((entry) => entry.runType).sort(), ['batch', 'manual']);
});

test('immediate runs fail closed for invalid, stale and approval-required selections', async () => {
  for (const [listing, expected] of [
    [{ status: 'complete', incomplete: false, messages: [{ id: 'other' }] }, 'selection_changed'],
    [{ status: 'approval_required' }, 'approval_required'],
  ]) {
    const { scheduler, store } = fixture();
    const preview = await scheduler.beginPreview('owner');
    await scheduler.markPreview('owner', preview.revision);
    let inspected = 0;
    const runner = createGmailImmediateRunner({ store, clock: () => new Date('2026-12-07T12:00:00Z'), actions: {
      listMessages: async () => listing, candidates: async () => { inspected++; }, execute: async () => { inspected++; },
    } });
    const result = await runner.run({ ownerId: 'owner', accountId: 'a'.repeat(43), runType: 'manual', messageIds: ['m'] });
    assert.equal(result.status, expected);
    assert.equal(inspected, 0);
    assert.equal((await scheduler.getHistory('owner', 2026, 12)).entries[0].status,
      expected === 'selection_changed' ? 'stopped' : expected);
  }
  const { store } = fixture();
  const runner = createGmailImmediateRunner({ store, actions: {} });
  for (const input of [
    { ownerId: 'owner', accountId: 'bad', runType: 'manual', messageIds: ['m'] },
    { ownerId: 'owner', accountId: 'a'.repeat(43), runType: 'manual', messageIds: ['m', 'n'] },
    { ownerId: 'owner', accountId: 'a'.repeat(43), runType: 'batch', messageIds: ['m', 'm'] },
  ]) await assert.rejects(() => runner.run(input), { code: 'GMAIL_SCHEDULER_INVALID_SELECTION' });
});

test('server-selected manual runs skip messages that are no longer unread', async () => {
  const { scheduler, store } = fixture();
  await scheduler.saveConfig('owner', { ...enabled, enabled: false });
  const clicked = [];
  const runner = createGmailImmediateRunner({ store, clock: () => new Date('2026-12-07T12:00:00Z'), random: () => 0, actions: {
    listMessages: async () => ({ status: 'complete', incomplete: false, messages: [{ id: 'm2' }] }),
    candidates: async ({ messageId }) => { clicked.push(messageId); return { status: 'complete', links: [{ kind: 'click', id: 'a'.repeat(64) }] }; },
    execute: async () => ({ status: 'http_2xx' }),
  } });
  const result = await runner.run({ ownerId: 'owner', accountId: 'a'.repeat(43), runType: 'manual', messageIds: ['m1', 'm2'], settings: enabled });
  assert.equal(result.status, 'completed');
  assert.equal(result.counts.examined, 1);
  assert.deepEqual(clicked, ['m2']);
});

test('immediate batch counts thrown link attempts and processes remaining messages', async () => {
  const { scheduler, store } = fixture();
  await scheduler.saveConfig('owner', { ...enabled, enabled: false });
  const preview = await scheduler.beginPreview('owner');
  await scheduler.markPreview('owner', preview.revision);
  let executed = 0;
  const runner = createGmailImmediateRunner({ store, clock: () => new Date('2026-12-07T12:00:00Z'), random: () => 0, actions: {
    listMessages: async () => ({ status: 'complete', incomplete: false, messages: [{ id: 'm1' }, { id: 'm2' }] }),
    candidates: async () => ({ status: 'complete', links: [{ kind: 'click', id: 'a'.repeat(64) }] }),
    execute: async () => { executed++; throw new Error('private'); },
  } });
  const result = await runner.run({ ownerId: 'owner', accountId: 'a'.repeat(43), runType: 'batch', messageIds: ['m1', 'm2'] });
  assert.equal(result.status, 'completed');
  assert.equal(result.counts.http_2xx, 2);
  assert.equal(executed, 2);
  assert.equal((await scheduler.getConfig('owner')).blocked, false);
  assert.equal((await scheduler.getHistory('owner', 2026, 12)).entries[0].status, 'completed');
});

test('destination policy denial is unsupported and processing continues', async () => {
  const { scheduler, store } = fixture();
  await scheduler.saveConfig('owner', { ...enabled, enabled: false });
  const preview = await scheduler.beginPreview('owner');
  await scheduler.markPreview('owner', preview.revision);
  let executed = 0;
  const runner = createGmailImmediateRunner({ store, clock: () => new Date('2026-12-07T12:00:00Z'), random: () => 0, actions: {
    listMessages: async () => ({ status: 'complete', incomplete: false, messages: [{ id: 'm1' }, { id: 'm2' }] }),
    candidates: async () => ({ status: 'complete', links: [{ kind: 'click', id: 'a'.repeat(64) }] }),
    execute: async () => { executed++; throw Object.assign(new Error('private'), { code: 'POLICY_DENIED' }); },
  } });
  const result = await runner.run({ ownerId: 'owner', accountId: 'a'.repeat(43), runType: 'batch', messageIds: ['m1', 'm2'] });
  assert.equal(result.status, 'completed');
  assert.equal(executed, 2);
  assert.equal(result.counts.unsupported, 2);
  assert.equal((await scheduler.getConfig('owner')).blocked, false);
  assert.equal((await scheduler.getHistory('owner', 2026, 12)).entries[0].status, 'completed');
});

test('a scheduled redirect is counted and processing continues', async () => {
  let executed = 0;
  const { scheduler } = fixture({ execute: async () => { executed++; return { status: 'http_redirect' }; } });
  await configureAndStart(scheduler, 'owner');
  const result = await scheduler.run('owner');
  assert.equal(result.status, 'completed');
  assert.equal(result.counts.http_2xx, 2);
  assert.equal(executed, 2);
  assert.equal((await scheduler.getConfig('owner')).blocked, false);
  assert.equal((await scheduler.getHistory('owner', 2026, 12)).entries[0].status, 'completed');
});

test('a manual redirect is counted and recorded as an attempted click', async () => {
  const { scheduler, store } = fixture();
  await scheduler.saveConfig('owner', { ...enabled, enabled: false });
  const preview = await scheduler.beginPreview('owner');
  await scheduler.markPreview('owner', preview.revision);
  const runner = createGmailImmediateRunner({ store, clock: () => new Date('2026-12-07T12:00:00Z'), random: () => 0, actions: {
    listMessages: async () => ({ status: 'complete', incomplete: false, messages: [{ id: 'm' }] }),
    candidates: async () => ({ status: 'complete', links: [{ kind: 'click', id: 'a'.repeat(64) }] }),
    execute: async () => ({ status: 'http_redirect' }),
  } });
  const result = await runner.run({ ownerId: 'owner', accountId: 'a'.repeat(43), runType: 'manual', messageIds: ['m'] });
  assert.equal(result.status, 'completed');
  assert.equal(result.counts.http_2xx, 1);
  assert.equal((await scheduler.getConfig('owner')).blocked, false);
  assert.equal((await scheduler.getHistory('owner', 2026, 12)).entries[0].status, 'completed');
});

test('immediate runner stops before executing after configuration changes', async () => {
  const { scheduler, store } = fixture();
  await scheduler.saveConfig('owner', { ...enabled, enabled: false });
  const preview = await scheduler.beginPreview('owner');
  await scheduler.markPreview('owner', preview.revision);
  let executed = 0;
  const runner = createGmailImmediateRunner({ store, clock: () => new Date('2026-12-07T12:00:00Z'), actions: {
    listMessages: async () => {
      await scheduler.saveConfig('owner', { ...enabled, enabled: false });
      return { status: 'complete', incomplete: false, messages: [{ id: 'm' }] };
    },
    candidates: async () => ({ status: 'complete', links: [{ kind: 'click', id: 'a'.repeat(64) }] }),
    execute: async () => { executed++; },
  } });
  assert.equal((await runner.run({ ownerId: 'owner', accountId: 'a'.repeat(43), runType: 'manual', messageIds: ['m'] })).status, 'stopped');
  assert.equal(executed, 0);
});

test('immediate runner records skipped decisions and skips malformed candidates and stops for approval', async () => {
  for (const [candidate, expected] of [
    [{ status: 'approval_required' }, 'approval_required'],
    [{ status: 'complete', links: [{ kind: 'click', id: 'bad' }] }, 'completed'],
    [{ status: 'complete', links: [{ kind: 'click', id: 'a'.repeat(64) }] }, 'completed'],
  ]) {
    const { scheduler, store } = fixture();
    await scheduler.saveConfig('owner', { ...enabled, enabled: false, clickProbability: 0 });
    const preview = await scheduler.beginPreview('owner');
    await scheduler.markPreview('owner', preview.revision);
    let executed = 0;
    const runner = createGmailImmediateRunner({ store, clock: () => new Date('2026-12-07T12:00:00Z'), random: () => 0, actions: {
      listMessages: async () => ({ status: 'complete', incomplete: false, messages: [{ id: 'm' }] }),
      candidates: async () => candidate, execute: async () => { executed++; },
    } });
    const result = await runner.run({ ownerId: 'owner', accountId: 'a'.repeat(43), runType: 'manual', messageIds: ['m'] });
    assert.equal(result.status, expected);
    assert.equal(result.counts.skipped, candidate.links?.[0]?.id === 'a'.repeat(64) ? 1 : 0);
    assert.equal(executed, 0);
  }
});

test('direct manual run works while the schedule is enabled and blocks overlap', async () => {
  const { scheduler, store } = fixture();
  const now = new Date('2026-12-07T12:00:00Z');
  await configureAndStart(scheduler, 'owner');
  const direct = await store.claimImmediate('owner', 'manual', now, undefined, true);
  assert.equal(direct.status, 'claimed');
  assert.equal((await store.reserve('owner', direct.lease, 'm', 'click', now)).status, 'reserved');
  assert.equal((await store.claim('owner', now)).status, 'busy');
  assert.equal((await scheduler.getConfig('owner')).config.enabled, true);
  await scheduler.invalidatePreview('owner');
  assert.equal((await store.reserve('owner', direct.lease, 'n', 'click', now)).status, 'stopped');
});

test('immediate leases respect preview invalidation and release on expiry', async () => {
  for (const type of ['manual', 'batch']) {
    const { scheduler, store } = fixture();
    const now = new Date('2026-12-07T12:00:00Z');
    await configureAndStart(scheduler, 'owner');
    assert.equal((await store.claimImmediate('owner', type, now)).status, 'pause_required');
    await scheduler.invalidatePreview('owner');
    let preview = await scheduler.beginPreview('owner');
    await scheduler.markPreview('owner', preview.revision);
    const first = await store.claimImmediate('owner', type, now);
    await scheduler.invalidatePreview('owner');
    assert.equal((await store.reserve('owner', first.lease, 'm', 'click', now)).status, 'stopped');
    preview = await scheduler.beginPreview('owner');
    await scheduler.markPreview('owner', preview.revision);
    const later = new Date(now.getTime() + LEASE_MS);
    const second = await store.claimImmediate('owner', type, later);
    assert.equal(second.status, 'claimed');
    assert.equal((await scheduler.getConfig('owner')).blocked, false);
    assert.ok((await scheduler.getHistory('owner', 2026, 12)).entries.some((entry) => entry.status === 'interrupted'));
    await assert.rejects(() => store.finishAction('owner', first.lease, 'm', 'click', 'http_2xx', later),
      { code: 'GMAIL_SCHEDULER_LEASE_LOST' });
  }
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

test('thrown attempts are counted without leaking details or blocking', async () => {
  let calls = 0;
  const { scheduler, logs } = fixture({ execute: async () => { calls++; throw new Error('sensitive URL and content'); } });
  await configureAndStart(scheduler, 'a');
  assert.equal((await scheduler.run('a')).status, 'completed');
  assert.equal((await scheduler.getConfig('a')).blocked, false);
  assert.equal((await scheduler.run('a')).status, 'backoff');
  assert.equal(calls, 2);
  assert.ok(!JSON.stringify(logs).includes('sensitive'));
  const history = (await scheduler.getConfig('a')).history;
  assert.equal(history.at(-1).event, 'run');
  assert.equal(history.at(-1).status, 'completed');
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

test('click outcomes count as attempts and never block the next link or run', async () => {
  for (const result of ['http_2xx', 'http_non_2xx', 'http_redirect', 'unknown', 'completed']) {
    let attempts = 0;
    const { scheduler, db, setTime } = fixture({ execute: async () => { attempts++; return { status: result }; } });
    await configureAndStart(scheduler, 'owner');
    const run = await scheduler.run('owner');
    assert.equal(run.status, 'completed');
    assert.equal(run.counts.http_2xx, 2);
    assert.equal(attempts, 2);
    assert.ok([...db.docs.values()].filter((entry) => ['click', 'unsubscribe'].includes(entry.kind))
      .every((entry) => entry.status === 'http_2xx'));
    assert.equal((await scheduler.getConfig('owner')).blocked, false);
    setTime(new Date('2026-12-07T12:15:00Z'));
    assert.equal((await scheduler.run('owner')).status, 'completed');
  }
});

test('expired lease is recorded interrupted and the next claim proceeds', async () => {
  const { scheduler, store } = fixture();
  await configureAndStart(scheduler, 'a');
  const now = new Date('2026-12-07T12:00:00Z');
  const claim = await store.claim('a', now);
  assert.equal(claim.status, 'claimed');
  await store.reserve('a', claim.lease, 'id', 'click', now);
  const next = await store.claim('a', new Date(now.getTime() + LEASE_MS + 15 * 60000));
  assert.equal(next.status, 'claimed');
  assert.notEqual(next.lease.id, claim.lease.id);
  assert.equal((await store.reserve('a', next.lease, 'id', 'click', new Date(now.getTime() + LEASE_MS + 15 * 60000))).status, 'duplicate');
  assert.equal((await scheduler.getConfig('a')).blocked, false);
  assert.ok((await scheduler.getHistory('a', 2026, 12)).entries.some((entry) => entry.status === 'interrupted'));
});





test('approvals stop while malformed messages do not block scheduling', async () => {
  for (const [actions, expected] of [
    [{ listMessages: async () => ({ status: 'approval_required' }) }, 'approval_required'],
    [{ execute: async () => ({ status: 'approval_required' }) }, 'approval_required'],
    [{ listMessages: async () => ({ status: 'complete', incomplete: false, messages: [{ id: '' }] }) }, 'internal_error'],
  ]) {
    const { scheduler } = fixture(actions);
    await configureAndStart(scheduler, 'a');
    assert.equal((await scheduler.run('a')).status, expected);
    assert.equal((await scheduler.getConfig('a')).blocked, expected === 'approval_required');
  }
});

test('partial message listings process available messages', async () => {
  const { scheduler, calls } = fixture({
    listMessages: async () => ({ status: 'complete', messages: [{ id: 'm' }], incomplete: true }),
  });
  await configureAndStart(scheduler, 'a');
  assert.equal((await scheduler.run('a')).status, 'completed');
  assert.equal((await scheduler.getConfig('a')).history.at(-1).status, 'completed');
  assert.equal(calls.length, 2);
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

test('reservation or persistence failures stop this run without blocking later runs', async () => {
  for (const failedMethod of ['reserve', 'finishAction']) {
    const db = memoryDb();
    const durable = createGmailSchedulerStore(db);
    const store = { ...durable, [failedMethod]: async () => { throw new Error('private data'); } };
    let attempts = 0;
    const scheduler = createGmailScheduler({
      store, clock: () => new Date('2026-12-07T12:00:00Z'), random: () => 0,
      actions: {
        listMessages: async () => ({ status: 'complete', messages: [{ id: 'm' }], incomplete: false }),
        candidates: async () => ({ status: 'complete', links: [{ kind: 'click', id: 'a'.repeat(64) }] }),
        execute: async () => { attempts++; return { status: 'http_2xx' }; },
      }, logger: { info() {} },
    });
    await configureAndStart(scheduler, 'a');
    assert.equal((await scheduler.run('a')).status, 'internal_error');
    assert.equal((await scheduler.getConfig('a')).blocked, false);
    assert.equal((await scheduler.run('a')).status, 'backoff');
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
  const second = fixture({ listMessages: async () => ({ status: 'complete', messages: [{ id: 'a' }, { id: 'b' }], incomplete: false }) });
  await configureAndStart(second.scheduler, 'a', { ...enabled, maxMessages: 1 });
  assert.equal((await second.scheduler.run('a')).status, 'internal_error');
  assert.equal((await second.scheduler.getConfig('a')).blocked, false);
});

test('scheduled selection requires an explicit completeness indication', async () => {
  const { scheduler, calls } = fixture({
    listMessages: async () => ({ status: 'complete', messages: [{ id: 'm' }] }),
  });
  await configureAndStart(scheduler, 'owner');
  assert.equal((await scheduler.run('owner')).status, 'internal_error');
  assert.equal(calls.length, 0);
  assert.equal((await scheduler.getConfig('owner')).blocked, false);
});

test('unregistered execution composition connects routes, runners and account-bound dispatch offline', async () => {
  const db = memoryDb(), store = createGmailSchedulerStore(db);
  const accountId = 'a'.repeat(43), bindings = [], attempted = [];
  const now = new Date('2026-12-07T12:00:00Z');
  const messages = ['m1', 'm2', 'm3'];
  const urls = messages.map((id) => `https://example.test/${id}`);
  const policy = createGmailDestinationPolicy({ version: 'test', entrypoints: urls, redirects: [] });
  const actions = createGmailEngagementActions({
    clock: () => now,
    createClient: async (owner, binding) => {
      bindings.push([owner, binding]);
      return { searchMessages: async () => ({ messages: messages.map((id) => ({ id })) }),
        callTool: async (name, args) => {
        assert.equal(name, 'get_message');
        const index = messages.indexOf(args.messageId);
        assert.notEqual(index, -1);
        const data = { id: args.messageId, sender: 'sender@demoemea-ajo.dev.cjmadobe.com',
          date: '2026-12-07T11:00:00Z', labelIds: ['INBOX'],
          htmlBody: `<a href="${urls[index]}">Read</a>` };
        return { resultType: 'complete', structuredContent: data };
      } };
    },
    executeLink: async (url) => {
      if (!policy.authorize({ url, redirectFrom: null })) throw Object.assign(new Error(), { code: 'POLICY_DENIED' });
      attempted.push(url);
      return { statusCode: 200 };
    },
  });
  const execution = createGmailEngagementExecution({ ownerId: 'owner', store, actions,
    verifyOwner: async () => true, getAccountBinding: async () => accountId,
    clock: () => now, random: () => 0, logger: { info() {} } });
  assert.equal(execution.scheduler.run, undefined);
  assert.deepEqual(await execution.dispatch(), { status: 'paused' });
  assert.equal(bindings.length, 0);
  const config = { ownerUid: 'owner', ownerEmail: 'owner@example.test',
    redirectUri: 'https://lab.example.test/profile-viewer/gmail-engagement.html' };
  const handler = createGmailEngagementHandler({
    getConfig: () => config,
    verifyToken: async () => ({ uid: 'owner', email: config.ownerEmail, email_verified: true,
      firebase: { sign_in_provider: 'password' } }),
    credentials: { getServerCredential: async () => ({ reviewAccountBinding: accountId }) },
    scheduler: execution.scheduler, actions, immediate: execution.immediate,
    log: { info() {}, error() {} },
  });
  async function request(body) {
    const res = { set() { return this; }, status(code) { this.code = code; return this; },
      json(value) { this.body = value; return this; } };
    await handler({ method: 'POST', headers: { origin: 'https://lab.example.test',
      authorization: 'Bearer test', 'content-type': 'application/json' }, body }, res);
    assert.equal(res.code, 200);
    return res.body;
  }
  await request({ action: 'configure', config: { enabled: false, maxMessages: 3, clickProbability: 1 } });
  await request({ action: 'preview' });
  assert.equal((await request({ action: 'engage_manual', messageIds: ['m1'] })).status, 'completed');
  await request({ action: 'preview' });
  const batch = await request({ action: 'engage_batch', messageIds: ['m1', 'm2'] });
  assert.equal(batch.status, 'completed');
  assert.equal(batch.counts.duplicate, 1);
  await request({ action: 'preview' });
  await request({ action: 'start' });
  bindings.length = 0;
  const scheduled = await execution.dispatch();
  assert.equal(scheduled.status, 'completed');
  assert.equal(scheduled.counts.duplicate, 2);
  assert.deepEqual(attempted, urls);
  assert.ok(bindings.length > 0);
  assert.ok(bindings.every(([owner, binding]) => owner === 'owner' && binding === accountId));
  const history = await execution.scheduler.getHistory('owner', 2026, 12);
  assert.deepEqual(history.entries.map((entry) => entry.runType).sort(), ['batch', 'manual', 'scheduled']);
  assert.equal(JSON.stringify(history).includes('example.test'), false);
});

test('unregistered dispatch pauses on invalid owner or account binding', async () => {
  for (const [verifyOwner, getAccountBinding, code] of [
    [async () => false, async () => 'a'.repeat(43), 'GMAIL_OWNER_REQUIRED'],
    [async () => true, async () => 'invalid', 'GMAIL_REVIEW_EXPIRED'],
    [async () => { throw new Error('private'); }, async () => 'a'.repeat(43), 'GMAIL_DISPATCH_OWNER_UNAVAILABLE'],
    [async () => true, async () => { throw new Error('private'); }, 'GMAIL_DISPATCH_ACCOUNT_UNAVAILABLE'],
  ]) {
    const { store, scheduler, calls } = fixture();
    await configureAndStart(scheduler, 'owner');
    const execution = createGmailEngagementExecution({ ownerId: 'owner', store, verifyOwner, getAccountBinding,
      actions: { listMessages: async () => { calls.push('list'); }, candidates() {}, execute() {} } });
    await assert.rejects(execution.dispatch(), { code });
    assert.equal((await store.getConfig('owner')).config.enabled, false);
    assert.deepEqual(calls, []);
  }
});

test('scheduled dispatch pauses an enabled legacy state until a fresh start', async () => {
  const { db, store, scheduler } = fixture();
  await configureAndStart(scheduler, 'owner');
  const [, state] = [...db.docs].find(([path]) => path.startsWith('labGmailSchedules/'));
  delete state.automationActivated;
  let listed = 0;
  const execution = createGmailEngagementExecution({
    ownerId: 'owner', store, verifyOwner: async () => true,
    getAccountBinding: async () => 'a'.repeat(43),
    actions: { listMessages: async () => { listed++; }, candidates() {}, execute() {} },
  });
  assert.deepEqual(await execution.dispatch(), { status: 'paused', counts: {
    examined: 0, http_2xx: 0, unsupported: 0, duplicate: 0, skipped: 0,
  } });
  assert.equal((await store.getConfig('owner')).config.enabled, false);
  assert.equal(listed, 0);
});

test('unregistered dispatch cannot switch accounts between list and execution', async () => {
  const { store, scheduler } = fixture();
  const initial = 'a'.repeat(43), changed = 'b'.repeat(43);
  let current = initial, executions = 0;
  const actions = {
    async listMessages({ accountId }) {
      assert.equal(accountId, current);
      current = changed;
      return { status: 'complete', messages: [{ id: 'm1' }], incomplete: false };
    },
    async candidates({ accountId }) {
      if (accountId !== current) throw Object.assign(new Error('expired'), { code: 'GMAIL_REVIEW_EXPIRED' });
      return { status: 'complete', links: [{ kind: 'click', id: 'a'.repeat(64) }] };
    },
    async execute() { executions++; return { status: 'http_2xx' }; },
  };
  await configureAndStart(scheduler, 'owner');
  const execution = createGmailEngagementExecution({ ownerId: 'owner', store, actions,
    verifyOwner: async () => true, getAccountBinding: async () => initial,
    logger: { info() {} } });
  assert.equal((await execution.dispatch()).status, 'internal_error');
  assert.equal(executions, 0);
  assert.equal((await store.getConfig('owner')).blocked, false);
});

test('unregistered dispatch counts mock destination-policy denial as unsupported', async () => {
  const { store, scheduler } = fixture();
  let attempts = 0;
  const actions = {
    listMessages: async () => ({ status: 'complete', messages: [{ id: 'm1' }], incomplete: false }),
    candidates: async () => ({ status: 'complete', links: [
      { kind: 'click', id: 'a'.repeat(64) }, { kind: 'click', id: 'b'.repeat(64) },
    ] }),
    execute: async () => { attempts++; throw Object.assign(new Error(), { code: 'POLICY_DENIED' }); },
  };
  await configureAndStart(scheduler, 'owner');
  const execution = createGmailEngagementExecution({ ownerId: 'owner', store, actions,
    verifyOwner: async () => true, getAccountBinding: async () => 'a'.repeat(43),
    logger: { info() {} } });
  assert.equal((await execution.dispatch()).status, 'completed');
  assert.equal(attempts, 2);
  assert.equal((await store.getConfig('owner')).blocked, false);
  assert.equal(attempts, 2);
});

test('unregistered dispatch counts first-hop redirects and processes both messages', async () => {
  const { store, scheduler } = fixture();
  const now = new Date('2026-12-07T12:00:00Z');
  let requests = 0;
  const actions = createGmailEngagementActions({
    clock: () => now,
    createClient: async (_, accountId) => {
      assert.equal(accountId, 'a'.repeat(43));
      return { searchMessages: async () => ({ messages: [{ id: 'm1' }, { id: 'm2' }] }),
        callTool: async (name, args) => {
        assert.equal(name, 'get_message');
        const data = { id: args.messageId, sender: 'sender@demoemea-ajo.dev.cjmadobe.com',
          date: '2026-12-07T11:00:00Z', labelIds: ['INBOX'],
          htmlBody: `<a href="https://example.test/${args.messageId}">Read</a>` };
        return { resultType: 'complete', structuredContent: data };
      } };
    },
    executeLink: createGmailClickOnlyExecutor({ execute: async (_, options) => {
      assert.deepEqual(options, { redirectMode: 'stop' });
      requests++;
      return { statusCode: 302, stoppedAtRedirect: true, redirectCount: 0, responseBytes: 0 };
    } }),
  });
  await configureAndStart(scheduler, 'owner', { ...enabled, maxMessages: 2, unsubscribeProbability: 0 });
  const execution = createGmailEngagementExecution({ ownerId: 'owner', store, actions,
    verifyOwner: async () => true, getAccountBinding: async () => 'a'.repeat(43),
    clock: () => now, random: () => 0, logger: { info() {} } });
  const result = await execution.dispatch();
  assert.equal(result.status, 'completed');
  assert.equal(result.counts.http_2xx, 2);
  assert.equal(requests, 2);
  const history = await execution.scheduler.getHistory('owner', 2026, 12);
  assert.equal(history.entries[0].status, 'completed');
  assert.equal(history.entries[0].counts.http_2xx, 2);
  assert.equal(JSON.stringify(history).includes('example.test'), false);
  assert.equal((await store.getConfig('owner')).blocked, false);
});

test('click-only executor rejects unsubscribes and forces first-hop mode', async () => {
  const calls = [];
  const execute = createGmailClickOnlyExecutor({ execute: async (...args) => { calls.push(args); return { statusCode: 200 }; } });
  assert.throws(() => execute('https://example.test/a', { kind: 'unsubscribe' }), { code: 'POLICY_DENIED' });
  assert.throws(() => execute('https://example.test/a'), { code: 'POLICY_DENIED' });
  assert.deepEqual(calls, []);
  await execute('https://example.test/a', { kind: 'click', redirectMode: 'follow' });
  assert.deepEqual(calls, [['https://example.test/a', { redirectMode: 'stop' }]]);
});

test('engagement link adapter forwards click and unsubscribe context and rejects unknown actions', async () => {
  const calls = [];
  const execute = createGmailEngagementLinkExecutor({
    execute: async (...args) => { calls.push(args); return { statusCode: 200 }; },
  });
  assert.throws(() => createGmailEngagementLinkExecutor(), { code: 'CONFIGURATION_REQUIRED' });
  assert.throws(() => execute('https://example.test/a', { kind: 'other' }), { code: 'POLICY_DENIED' });
  assert.throws(() => execute('https://example.test/a'), { code: 'POLICY_DENIED' });
  for (const kind of ['click', 'unsubscribe']) await execute('https://example.test/a', { kind });
  assert.deepEqual(calls, [
    ['https://example.test/a', { kind: 'click', redirectMode: 'follow' }],
    ['https://example.test/a', { kind: 'unsubscribe', redirectMode: 'follow' }],
  ]);
});

test('unregistered scheduler uses the saved query and performs each selected action only once', async () => {
  const { store, scheduler } = fixture();
  let now = new Date('2026-12-07T12:00:00Z');
  const queries = [];
  const requests = [];
  const accountId = 'a'.repeat(43);
  const actions = createGmailEngagementActions({
    clock: () => now,
    createClient: async (ownerId, binding) => {
      assert.equal(ownerId, 'owner');
      assert.equal(binding, accountId);
      return {
        searchMessages: async ({ query }) => { queries.push(query); return { messages: [{ id: 'm1' }] }; },
        callTool: async (_, { messageId }) => ({
          resultType: 'complete',
          structuredContent: {
            id: messageId, sender: 'sender@demoemea-ajo.dev.cjmadobe.com',
            date: '2026-12-07T11:00:00Z', labelIds: ['INBOX'],
            htmlBody: '<a href="https://example.test/click">Read</a>' +
              '<a href="https://example.test/unsubscribe">Unsubscribe</a>',
          },
        }),
      };
    },
    executeLink: createGmailEngagementLinkExecutor({
      execute: async (url, options) => { requests.push({ url, ...options }); return { statusCode: 200 }; },
    }),
  });
  await configureAndStart(scheduler, 'owner', { ...enabled, searchQuery: 'subject:demo' });
  const execution = createGmailEngagementExecution({
    ownerId: 'owner', store, actions, clock: () => now, random: () => 0,
    verifyOwner: async () => true, getAccountBinding: async () => accountId, logger: { info() {} },
  });
  const first = await execution.dispatch();
  assert.equal(first.status, 'completed');
  assert.equal(first.counts.http_2xx, 2);
  assert.deepEqual(requests.map(({ kind }) => kind), ['click', 'unsubscribe']);
  assert.ok(requests.every(({ redirectMode }) => redirectMode === 'follow'));
  now = new Date('2026-12-07T12:30:00Z');
  const second = await execution.dispatch();
  assert.equal(second.status, 'completed');
  assert.equal(second.counts.duplicate, 2);
  assert.equal(requests.length, 2);
  assert.deepEqual(queries, ['subject:demo', 'subject:demo']);
});
