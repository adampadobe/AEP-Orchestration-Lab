'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createGmailReviewStore } = require('../gmailReviewStore');
const { createGmailReviewService } = require('../gmailReview');

function fakeFirestore() {
  const docs = new Map();
  let queue = Promise.resolve();
  let failNext = false;
  return {
    docs,
    failNextTransaction() { failNext = true; },
    collection(name) { return { doc: (id) => `${name}/${id}` }; },
    runTransaction(work) {
      const operation = queue.then(async () => {
        if (failNext) { failNext = false; throw new Error('transaction unavailable'); }
        const writes = [];
        const tx = {
          async get(ref) {
            const data = docs.get(ref);
            return { exists: !!data, data: () => structuredClone(data) };
          },
          create(ref, value) { writes.push(() => docs.set(ref, structuredClone(value))); },
          update(ref, value) { writes.push(() => docs.set(ref, { ...docs.get(ref), ...structuredClone(value) })); },
          delete(ref) { writes.push(() => docs.delete(ref)); },
        };
        const result = await work(tx);
        for (const write of writes) write();
        return result;
      });
      queue = operation.catch(() => {});
      return operation;
    },
  };
}
const key = Buffer.alloc(32, 7);
const ownerId = 'owner-secret';
const accountId = 'google-subject-secret';
const ctx = { ownerId, accountId };
const ok = (data) => ({ resultType: 'complete', structuredContent: data });
const allow = { approval_choice: { action: 'accept', content: { approval_choice: 'ALLOW_ONCE' } } };
const challenge = {
  resultType: 'input_required', requestState: 'private-google-state',
  inputRequests: { approval_choice: { method: 'elicitation/create', params: {
    mode: 'form', message: 'private message', requestedSchema: { properties: {
      approval_choice: { title: 'Choose', enum: ['ALLOW_ONCE', 'DENY_ONCE'], enumNames: ['Allow', 'Deny'] },
    } },
  } } },
};

function services(replies, clock = () => 1) {
  const db = fakeFirestore();
  const calls = [];
  const client = {
    async callTool(name, args, continuation) {
      calls.push({ name, args, continuation });
      assert.ok(replies.length);
      const next = replies.shift();
      return typeof next === 'function' ? next() : next;
    },
  };
  const make = () => createGmailReviewService({ client, now: clock, store: createGmailReviewStore({ db, key, now: clock }) });
  return { db, calls, a: make(), b: make() };
}

test('persists encrypted owner- and subject-scoped state, and resumes on another instance', async () => {
  const f = services([
    ok({ threads: [{ id: 't' }], secretUnexpected: 'not persisted' }),
    ok({ messages: [{ id: 'm' }] }),
    ok({ id: 'm', labelIds: ['INBOX'], subject: 'private subject' }),
    ok({ id: 'm', labelIds: ['INBOX'] }), challenge,
    ok({ id: 'm', labelIds: ['INBOX'] }), ok({}),
  ]);
  const page = await f.a.startPage(ctx);
  const confirmation = await f.b.requestTrash({ ...ctx, reviewId: page.reviewId, messageId: 'm' });
  const approval = await f.a.respond({ ...ctx, reviewId: page.reviewId,
    approvalId: confirmation.approvalId, inputResponses: allow });
  const persisted = JSON.stringify([...f.db.docs.values()]);
  for (const value of ['owner-secret', 'google-subject-secret', 'private subject', 'private-google-state', 'private message']) {
    assert.equal(persisted.includes(value), false);
  }
  assert.ok([...f.db.docs.values()][0].expiresAt instanceof Date);
  await assert.rejects(f.a.respond({ ...ctx, accountId: 'wrong', reviewId: page.reviewId,
    approvalId: approval.approvalId, inputResponses: allow }), { code: 'GMAIL_REVIEW_EXPIRED' });
  const result = await f.a.respond({ ...ctx, reviewId: page.reviewId, approvalId: approval.approvalId, inputResponses: allow });
  assert.equal(result.status, 'trashed');
  assert.deepEqual(f.calls.at(-1).continuation, { requestState: 'private-google-state', inputResponses: allow });
  await assert.rejects(f.b.respond({ ...ctx, reviewId: page.reviewId, approvalId: approval.approvalId,
    inputResponses: allow }), { code: 'GMAIL_REVIEW_INVALID_REQUEST' });
});

test('transaction lock rejects concurrent consumers on different instances', async () => {
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const f = services([ok({ threads: [{ id: 't' }] }), challenge, () => gate, ok({ messages: [] })]);
  const pending = await f.a.startPage(ctx);
  const input = { ...ctx, reviewId: pending.reviewId, approvalId: pending.approvalId, inputResponses: allow };
  const active = f.a.respond(input);
  while (f.calls.length < 3) await new Promise((resolve) => setImmediate(resolve));
  await assert.rejects(f.b.respond(input), { code: 'GMAIL_REVIEW_BUSY' });
  release(ok({ messages: [] }));
  assert.equal((await active).status, 'complete');
  assert.equal(f.calls.length, 3);
});

test('expiry and ciphertext tampering fail closed', async () => {
  let time = 0;
  const f = services([ok({ threads: [] }), ok({ threads: [] })], () => time);
  const first = await f.a.startPage(ctx);
  time = 600000;
  await assert.rejects(f.b.requestTrash({ ...ctx, reviewId: first.reviewId, messageId: 'm' }), { code: 'GMAIL_REVIEW_EXPIRED' });
  assert.equal(f.db.docs.has(`labGmailReviewSessions/${first.reviewId}`), false);
  const second = await f.a.startPage(ctx);
  const ref = `labGmailReviewSessions/${second.reviewId}`;
  const data = f.db.docs.get(ref);
  data.tag = Buffer.alloc(16).toString('base64');
  await assert.rejects(f.b.requestTrash({ ...ctx, reviewId: second.reviewId, messageId: 'm' }), { code: 'GMAIL_REVIEW_INVALID_STATE' });
});

test('failure to commit after a consumer locks leaves it unreplayable until expiry', async () => {
  const db = fakeFirestore();
  const store1 = createGmailReviewStore({ db, key, now: () => 10 });
  const store2 = createGmailReviewStore({ db, key, now: () => 10 });
  const id = 'a'.repeat(43);
  const identity = { ...ctx, reviewId: id };
  await store1.create({ id, ...ctx, expiresAt: 1000, phase: 'page' });
  await assert.rejects(store1.run(identity, async () => { db.failNextTransaction(); return 'sent'; }));
  await assert.rejects(store2.run(identity, async () => assert.fail('must not replay')), { code: 'GMAIL_REVIEW_BUSY' });
});

test('never accepts credential fields or a missing key and does not default to memory', async () => {
  assert.throws(() => createGmailReviewStore({ db: fakeFirestore() }), TypeError);
  assert.throws(() => createGmailReviewService({ client: { callTool() {} } }), TypeError);
  const store = createGmailReviewStore({ db: fakeFirestore(), key, now: () => 10 });
  await assert.rejects(store.create({ id: 'a'.repeat(43), ...ctx, expiresAt: 1000,
    cache: [{ access_token: 'must-not-persist' }] }), { code: 'GMAIL_REVIEW_INVALID_STATE' });
});

test('caches only required Gmail fields and never persists incidental token fields', async () => {
  const f = services([
    ok({ threads: [{ id: 't', access_token: 'secret' }], access_token: 'secret' }),
    challenge,
  ]);
  const pending = await f.a.startPage(ctx);
  const store = createGmailReviewStore({ db: f.db, key, now: () => 1 });
  const cached = await store.run({ ...ctx, reviewId: pending.reviewId }, (state) => state.cache);
  assert.equal(JSON.stringify(cached).includes('secret'), false);
  assert.deepEqual(cached[0].result.structuredContent.threads, [{ id: 't' }]);
});

test('batch persists partial progress and requires each provider approval across instances', async () => {
  const f = services([
    ok({ threads: [{ id: 't' }] }), ok({ messages: [{ id: 'm1' }, { id: 'm2' }] }),
    ok({ id: 'm1', labelIds: ['INBOX'] }), ok({ id: 'm2', labelIds: ['INBOX'] }),
    ok({ id: 'm1', labelIds: ['INBOX'] }), challenge,
    ok({ id: 'm1', labelIds: ['INBOX'] }), ok({}),
    ok({ id: 'm2', labelIds: ['INBOX'] }), challenge,
    ok({ id: 'm2', labelIds: ['INBOX'] }), ok({}),
  ]);
  const { reviewId } = await f.a.startPage(ctx);
  const local = await f.a.requestBatchTrash({ ...ctx, reviewId, messageIds: ['m1', 'm2'] });
  assert.equal(f.calls.length, 4);
  const first = await f.a.respond({ ...ctx, reviewId, approvalId: local.approvalId, inputResponses: allow });
  assert.equal(first.status, 'approval_required');
  await assert.rejects(f.b.respond({ ...ctx, accountId: 'wrong', reviewId, approvalId: first.approvalId, inputResponses: allow }),
    { code: 'GMAIL_REVIEW_EXPIRED' });
  const progress = await f.b.respond({ ...ctx, reviewId, approvalId: first.approvalId, inputResponses: allow });
  assert.equal(progress.status, 'batch_continue');
  assert.equal(progress.remaining, 1);
  assert.deepEqual(await f.a.batchTrashStatus({ ...ctx, reviewId }), progress);
  assert.equal(f.calls.length, 8);
  const second = await f.a.continueBatchTrash({ ...ctx, reviewId, continuationId: progress.continuationId });
  assert.equal(second.status, 'approval_required');
  assert.notEqual(first.approvalId, second.approvalId);
  await assert.rejects(f.a.respond({ ...ctx, reviewId, approvalId: first.approvalId, inputResponses: allow }),
    { code: 'GMAIL_REVIEW_INVALID_REQUEST' });
  const result = await f.a.respond({ ...ctx, reviewId, approvalId: second.approvalId, inputResponses: allow });
  assert.deepEqual(result, { status: 'batch_complete', results: [
    { messageId: 'm1', status: 'trashed' }, { messageId: 'm2', status: 'trashed' },
  ] });
  assert.equal(f.calls.filter((call) => call.name === 'trash_message').length, 4);
  assert.deepEqual(await f.b.batchTrashStatus({ ...ctx, reviewId }), result);
  await assert.rejects(f.b.continueBatchTrash({ ...ctx, reviewId, continuationId: progress.continuationId }),
    { code: 'GMAIL_REVIEW_INVALID_REQUEST' });
});

test('batch continuation is transactionally locked across instances', async () => {
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const f = services([
    ok({ threads: [{ id: 't' }] }), ok({ messages: [{ id: 'm' }] }),
    ok({ id: 'm', labelIds: ['INBOX'] }), ok({ id: 'm', labelIds: ['INBOX'] }), challenge,
    () => gate, ok({}),
  ]);
  const { reviewId } = await f.a.startPage(ctx);
  const local = await f.a.requestBatchTrash({ ...ctx, reviewId, messageIds: ['m'] });
  const pending = await f.a.respond({ ...ctx, reviewId, approvalId: local.approvalId, inputResponses: allow });
  const args = { ...ctx, reviewId, approvalId: pending.approvalId, inputResponses: allow };
  const active = f.a.respond(args);
  while (f.calls.length < 6) await new Promise((resolve) => setImmediate(resolve));
  await assert.rejects(f.b.respond(args), { code: 'GMAIL_REVIEW_BUSY' });
  release(ok({ id: 'm', labelIds: ['INBOX'] }));
  assert.equal((await active).status, 'batch_complete');
  assert.equal(f.calls.filter((call) => call.name === 'trash_message').length, 2);
});

test('an uncommitted batch outcome remains locked and cannot be replayed or recovered as success', async () => {
  let f;
  f = services([
    ok({ threads: [{ id: 't' }] }), ok({ messages: [{ id: 'm' }] }),
    ok({ id: 'm', labelIds: ['INBOX'] }), ok({ id: 'm', labelIds: ['INBOX'] }),
    () => { f.db.failNextTransaction(); return ok({}); },
  ]);
  const { reviewId } = await f.a.startPage(ctx);
  const local = await f.a.requestBatchTrash({ ...ctx, reviewId, messageIds: ['m'] });
  await assert.rejects(f.a.respond({ ...ctx, reviewId, approvalId: local.approvalId, inputResponses: allow }),
    { code: 'GMAIL_REVIEW_STORE_FAILED' });
  await assert.rejects(f.b.batchTrashStatus({ ...ctx, reviewId }), { code: 'GMAIL_REVIEW_BUSY' });
  await assert.rejects(f.b.respond({ ...ctx, reviewId, approvalId: local.approvalId, inputResponses: allow }),
    { code: 'GMAIL_REVIEW_BUSY' });
  assert.equal(f.calls.filter((call) => call.name === 'trash_message').length, 1);
});
