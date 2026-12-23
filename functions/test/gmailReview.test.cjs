'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createGmailReviewService } = require('../gmailReview');
const { createMemoryGmailReviewStore } = require('../gmailReviewStore');

const ownerId = 'owner';
const accountId = 'account';
const ctx = { ownerId, accountId };
const ok = (data) => ({ resultType: 'complete', structuredContent: data });
const allow = { approval_choice: { action: 'accept', content: { approval_choice: 'ALLOW_ONCE' } } };
const deny = { approval_choice: { action: 'accept', content: { approval_choice: 'DENY_ONCE' } } };
function challenge(state = 'opaque') {
  return {
    resultType: 'input_required', requestState: state,
    inputRequests: { approval_choice: {
      method: 'elicitation/create',
      params: { mode: 'form', message: '**Exact Google message**', requestedSchema: {
        type: 'object', properties: { approval_choice: {
          title: 'Choose', enum: ['ALLOW_ONCE', 'DENY_ONCE'], enumNames: ['Allow once', 'Do not allow'],
        } },
      } },
    } },
  };
}
function fixture(replies, options = {}) {
  const calls = [];
  const logs = [];
  const client = {
    async callTool(name, args, continuation) {
      calls.push({ name, args, continuation });
      assert.ok(replies.length, 'unexpected MCP call');
      const value = replies.shift();
      if (value instanceof Error) throw value;
      return typeof value === 'function' ? value() : value;
    },
  };
  const store = createMemoryGmailReviewStore({ now: options.now });
  return { calls, logs, service: createGmailReviewService({ client, store, logger: (event) => logs.push(event), ...options }) };
}
const firstPage = () => [
  ok({ threads: [{ id: 't' }], nextPageToken: 'next' }),
  ok({ messages: [{ id: 'm', labelIds: ['INBOX', 'UNREAD'] }] }),
  ok({ id: 'm', labelIds: ['INBOX'], subject: 'private' }),
];
async function confirmTrash(f, reviewId) {
  const confirmation = await f.service.requestTrash({ ...ctx, reviewId, messageId: 'm' });
  return f.service.respond({ ...ctx, reviewId, approvalId: confirmation.approvalId, inputResponses: allow });
}

test('paginates, individually inspects, and rejects stale review identity', async () => {
  const f = fixture(firstPage());
  const page = await f.service.startPage(ctx);
  assert.equal(page.nextPageToken, 'next');
  assert.deepEqual(page.messages.map((m) => m.id), ['m']);
  await assert.rejects(f.service.requestTrash({ ...ctx, ownerId: 'other', reviewId: page.reviewId, messageId: 'm' }), { code: 'GMAIL_REVIEW_EXPIRED' });
  await assert.rejects(f.service.requestTrash({ ...ctx, accountId: 'other', reviewId: page.reviewId, messageId: 'm' }), { code: 'GMAIL_REVIEW_EXPIRED' });
  await assert.rejects(f.service.requestTrash({ ...ctx, reviewId: page.reviewId, messageId: 'not-reviewed' }), { code: 'GMAIL_REVIEW_INVALID_REQUEST' });
  assert.equal(f.calls.length, 3);
  assert.ok(!JSON.stringify(f.logs).includes('private'));
});

test('preserves exact Google challenge and response; rechecks after approval before one-message trash', async () => {
  const google = challenge();
  const f = fixture([...firstPage(), ok({ id: 'm', labelIds: ['INBOX'] }), google,
    ok({ id: 'm', labelIds: ['INBOX'] }), ok({})]);
  const page = await f.service.startPage(ctx);
  const pending = await confirmTrash(f, page.reviewId);
  assert.deepEqual(pending.inputRequests, google.inputRequests);
  assert.equal(JSON.stringify(pending).includes('opaque'), false);
  const result = await f.service.respond({ ...ctx, reviewId: page.reviewId, approvalId: pending.approvalId, inputResponses: allow });
  assert.equal(result.status, 'trashed');
  assert.deepEqual(f.calls.slice(3).map((c) => c.name), ['get_message', 'trash_message', 'get_message', 'trash_message']);
  assert.deepEqual(f.calls[6], { name: 'trash_message', args: { messageId: 'm' },
    continuation: { requestState: 'opaque', inputResponses: allow } });
  await assert.rejects(f.service.respond({ ...ctx, reviewId: page.reviewId, approvalId: pending.approvalId, inputResponses: allow }), { code: 'GMAIL_REVIEW_INVALID_REQUEST' });
  await assert.rejects(f.service.requestTrash({ ...ctx, reviewId: page.reviewId, messageId: 'm' }), { code: 'GMAIL_REVIEW_INVALID_REQUEST' });
});

test('does not trash a message made unread while approval is pending', async () => {
  const f = fixture([...firstPage(), ok({ id: 'm', labelIds: ['INBOX'] }), challenge(),
    ok({ id: 'm', labelIds: ['INBOX', 'UNREAD'] })]);
  const page = await f.service.startPage(ctx);
  const pending = await confirmTrash(f, page.reviewId);
  assert.equal((await f.service.respond({ ...ctx, reviewId: page.reviewId, approvalId: pending.approvalId, inputResponses: allow })).status, 'no_longer_eligible');
  assert.equal(f.calls.filter((c) => c.name === 'trash_message').length, 1);
});

test('propagates denial unchanged and stops, including after partial page progress', async () => {
  const f = fixture([ok({ threads: [{ id: 't' }] }), challenge('read-state'), { resultType: 'complete', isError: true }]);
  const pending = await f.service.startPage(ctx);
  const result = await f.service.respond({ ...ctx, reviewId: pending.reviewId, approvalId: pending.approvalId, inputResponses: deny });
  assert.equal(result.status, 'denied');
  assert.deepEqual(f.calls[2].continuation, { requestState: 'read-state', inputResponses: deny });
  await assert.rejects(f.service.respond({ ...ctx, reviewId: pending.reviewId, approvalId: pending.approvalId, inputResponses: allow }), { code: 'GMAIL_REVIEW_EXPIRED' });
});

test('continues a read approval without reissuing earlier calls', async () => {
  const f = fixture([ok({ threads: [{ id: 't' }] }), challenge(), ok({ messages: [{ id: 'm' }] }),
    ok({ id: 'm', labelIds: ['INBOX'] })]);
  const pending = await f.service.startPage(ctx);
  const page = await f.service.respond({ ...ctx, reviewId: pending.reviewId, approvalId: pending.approvalId, inputResponses: allow });
  assert.deepEqual(page.messages.map((m) => m.id), ['m']);
  assert.deepEqual(f.calls.map((c) => c.name), ['search_threads', 'get_thread', 'get_thread', 'get_message']);
});

test('preserves thread subject when an individual message read requires approval', async () => {
  const f = fixture([ok({ threads: [{ id: 't' }] }),
    ok({ messages: [{ id: 'm', subject: 'Thread subject' }] }), challenge(),
    ok({ id: 'm', labelIds: ['INBOX'] })]);
  const pending = await f.service.startPage(ctx);
  const result = await f.service.respond({ ...ctx, reviewId: pending.reviewId, approvalId: pending.approvalId, inputResponses: allow });
  assert.equal(result.messages[0].subject, 'Thread subject');
});

test('preserves recipient metadata when a later message read requires approval', async () => {
  const f = fixture([ok({ threads: [{ id: 't' }] }),
    ok({ messages: [{ id: 'm1' }, { id: 'm2' }] }),
    ok({ id: 'm1', labelIds: ['INBOX'], toRecipients: ['to@example.test'], ccRecipients: ['cc@example.test'] }),
    challenge(), ok({ id: 'm2', labelIds: ['INBOX'], bccRecipients: ['bcc@example.test'] })]);
  const pending = await f.service.startPage(ctx);
  const result = await f.service.respond({ ...ctx, reviewId: pending.reviewId, approvalId: pending.approvalId, inputResponses: allow });
  assert.deepEqual(result.messages[0].toRecipients, ['to@example.test']);
  assert.deepEqual(result.messages[0].ccRecipients, ['cc@example.test']);
  assert.deepEqual(result.messages[1].bccRecipients, ['bcc@example.test']);
});

test('handles read approval during the post-approval recheck', async () => {
  const f = fixture([...firstPage(), ok({ id: 'm', labelIds: ['INBOX'] }), challenge('trash'),
    challenge('read'), ok({ id: 'm', labelIds: ['INBOX'] }), ok({})]);
  const page = await f.service.startPage(ctx);
  const trash = await confirmTrash(f, page.reviewId);
  const read = await f.service.respond({ ...ctx, reviewId: page.reviewId, approvalId: trash.approvalId, inputResponses: allow });
  assert.equal(read.tool, 'get_message');
  assert.equal((await f.service.respond({ ...ctx, reviewId: page.reviewId, approvalId: read.approvalId, inputResponses: allow })).status, 'trashed');
  assert.equal(f.calls.at(-1).continuation.requestState, 'trash');
});

test('expires reviews, refuses invalid choices and reports unknown trash outcomes without retry', async () => {
  let time = 0;
  const f = fixture([...firstPage(), ok({ id: 'm', labelIds: ['INBOX'] }), challenge(),
    ok({ id: 'm', labelIds: ['INBOX'] }), new Error('sensitive raw data')], { now: () => time, ttlMs: 100 });
  const page = await f.service.startPage(ctx);
  const pending = await confirmTrash(f, page.reviewId);
  await assert.rejects(f.service.respond({ ...ctx, reviewId: page.reviewId, approvalId: pending.approvalId,
    inputResponses: { approval_choice: { action: 'accept', content: { approval_choice: 'ALLOW_ALWAYS' } } } }), { code: 'GMAIL_REVIEW_INVALID_RESPONSE' });
  assert.equal((await f.service.respond({ ...ctx, reviewId: page.reviewId, approvalId: pending.approvalId, inputResponses: allow })).status, 'unknown');
  await assert.rejects(f.service.requestTrash({ ...ctx, reviewId: page.reviewId, messageId: 'm' }), { code: 'GMAIL_REVIEW_INVALID_REQUEST' });
  time = 100;
  await assert.rejects(f.service.requestTrash({ ...ctx, reviewId: page.reviewId, messageId: 'm' }), { code: 'GMAIL_REVIEW_EXPIRED' });
  assert.ok(!JSON.stringify(f.logs).includes('sensitive'));
});

test('rejects concurrent continuations and does not retry unknown outcomes', async () => {
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const f = fixture([...firstPage(), ok({ id: 'm', labelIds: ['INBOX'] }), challenge(),
    () => gate, new Error('network failure')]);
  const page = await f.service.startPage(ctx);
  const pending = await confirmTrash(f, page.reviewId);
  const args = { ...ctx, reviewId: page.reviewId, approvalId: pending.approvalId, inputResponses: allow };
  const first = f.service.respond(args);
  await assert.rejects(f.service.respond(args), { code: 'GMAIL_REVIEW_BUSY' });
  release(ok({ id: 'm', labelIds: ['INBOX'] }));
  assert.equal((await first).status, 'unknown');
  assert.equal(f.calls.filter((c) => c.name === 'trash_message').length, 2);
});

test('refuses to proceed when review expires during the final recheck', async () => {
  let time = 0;
  const f = fixture([...firstPage(), ok({ id: 'm', labelIds: ['INBOX'] }), challenge(),
    () => { time = 100; return ok({ id: 'm', labelIds: ['INBOX'] }); }], { now: () => time, ttlMs: 100 });
  const page = await f.service.startPage(ctx);
  const pending = await confirmTrash(f, page.reviewId);
  await assert.rejects(f.service.respond({ ...ctx, reviewId: page.reviewId, approvalId: pending.approvalId, inputResponses: allow }),
    { code: 'GMAIL_REVIEW_EXPIRED' });
  assert.equal(f.calls.filter((c) => c.name === 'trash_message').length, 1);
});

test('requires explicit local approval before a trash call and sanitizes failures', async () => {
  const f = fixture([...firstPage(), ok({ id: 'm', labelIds: ['INBOX'] }), ok({})]);
  const page = await f.service.startPage(ctx);
  const confirmation = await f.service.requestTrash({ ...ctx, reviewId: page.reviewId, messageId: 'm' });
  assert.equal(f.calls.length, 3);
  assert.equal((await f.service.respond({ ...ctx, reviewId: page.reviewId, approvalId: confirmation.approvalId,
    inputResponses: allow })).status, 'trashed');
  const bad = fixture([new Error('private@example.com')]);
  await assert.rejects(bad.service.startPage(ctx), { code: 'GMAIL_REVIEW_FAILED', message: 'Gmail review could not be completed.' });
});

test('exposes subsequent search pages and treats an initial trash transport failure as unknown', async () => {
  const f = fixture([...firstPage(), ok({ threads: [] }),
    ok({ id: 'm', labelIds: ['INBOX'] }), new Error('lost response')]);
  const page = await f.service.startPage(ctx);
  const next = await f.service.startPage({ ...ctx, pageToken: page.nextPageToken });
  assert.equal(next.nextPageToken, null);
  assert.equal(f.calls[3].args.pageToken, 'next');
  assert.equal((await confirmTrash(f, page.reviewId)).status, 'unknown');
  await assert.rejects(f.service.requestTrash({ ...ctx, reviewId: page.reviewId, messageId: 'm' }),
    { code: 'GMAIL_REVIEW_INVALID_REQUEST' });
});

test('denying local confirmation never calls Gmail', async () => {
  const f = fixture(firstPage());
  const page = await f.service.startPage(ctx);
  const confirmation = await f.service.requestTrash({ ...ctx, reviewId: page.reviewId, messageId: 'm' });
  assert.equal((await f.service.respond({ ...ctx, reviewId: page.reviewId, approvalId: confirmation.approvalId,
    inputResponses: deny })).status, 'denied');
  assert.equal(f.calls.length, 3);
});

test('times out a slow inbox page without starting further reads', async () => {
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const f = fixture([() => gate], { pageDeadlineMs: 10 });
  await assert.rejects(f.service.startPage(ctx), { code: 'GMAIL_REVIEW_DEADLINE' });
  release(ok({ threads: [{ id: 't' }] }));
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(f.calls.length, 1);
});

const twoMessages = () => [
  ok({ threads: [{ id: 't' }] }), ok({ messages: [{ id: 'm1' }, { id: 'm2' }] }),
  ok({ id: 'm1', labelIds: ['INBOX'] }), ok({ id: 'm2', labelIds: ['INBOX'] }),
];
async function confirmBatch(f, reviewId, messageIds) {
  const pending = await f.service.requestBatchTrash({ ...ctx, reviewId, messageIds });
  return f.service.respond({ ...ctx, reviewId, approvalId: pending.approvalId, inputResponses: allow });
}

test('a direct batch starts from the selected messages and still requires provider approval', async () => {
  const f = fixture([...twoMessages(), ok({ id: 'm1', labelIds: ['INBOX'] }), challenge('provider'),
    ok({ id: 'm1', labelIds: ['INBOX'] }), ok({})]);
  const { reviewId } = await f.service.startPage(ctx);
  const pending = await f.service.requestBatchTrash({ ...ctx, reviewId, messageIds: ['m1'], startImmediately: true });
  assert.equal(pending.status, 'approval_required');
  assert.deepEqual(f.calls.slice(4).map((call) => call.name), ['get_message', 'trash_message']);
  assert.equal(f.calls.at(-1).continuation, undefined);
  const result = await f.service.respond({ ...ctx, reviewId, approvalId: pending.approvalId, inputResponses: allow });
  assert.deepEqual(result, { status: 'batch_complete', results: [{ messageId: 'm1', status: 'trashed' }] });
  assert.deepEqual(f.calls.at(-1).continuation, { requestState: 'provider', inputResponses: allow });
});

test('a direct batch reports an unchallenged move and does not retry unknown outcomes', async () => {
  for (const [reply, expected] of [[ok({}), 'trashed'], [new Error('lost'), 'unknown']]) {
    const f = fixture([...twoMessages(), ok({ id: 'm1', labelIds: ['INBOX'] }), reply]);
    const { reviewId } = await f.service.startPage(ctx);
    const result = await f.service.requestBatchTrash({ ...ctx, reviewId, messageIds: ['m1'], startImmediately: true });
    assert.equal(result.results[0].status, expected);
    assert.equal(f.calls.filter((call) => call.name === 'trash_message').length, 1);
  }
});

test('batch requires one server confirmation and denial or cancel makes no Gmail calls', async () => {
  for (const [inputResponses, status] of [[deny, 'denied'], [{ approval_choice: { action: 'cancel' } }, 'cancelled']]) {
    const f = fixture(twoMessages());
    const { reviewId } = await f.service.startPage(ctx);
    const pending = await f.service.requestBatchTrash({ ...ctx, reviewId, messageIds: ['m1', 'm2'] });
    assert.equal(pending.status, 'approval_required');
    assert.match(pending.inputRequests.approval_choice.params.message, /2 selected messages/);
    assert.equal(f.calls.length, 4);
    assert.deepEqual(await f.service.respond({ ...ctx, reviewId, approvalId: pending.approvalId, inputResponses }),
      { status: 'batch_complete', results: [], stopped: status });
    assert.equal(f.calls.length, 4);
  }
});

test('batch rejects invalid selections and binds the entire selection to owner and account', async () => {
  const f = fixture(twoMessages());
  const { reviewId } = await f.service.startPage(ctx);
  for (const messageIds of [[], ['m1', 'm1'], ['m1', 'missing'], Array(201).fill('m1')]) {
    for (const startImmediately of [false, true]) {
      await assert.rejects(f.service.requestBatchTrash({ ...ctx, reviewId, messageIds, startImmediately }), { code: 'GMAIL_REVIEW_INVALID_REQUEST' });
    }
  }
  for (const identity of [{ ownerId: 'other' }, { accountId: 'other' }]) {
    await assert.rejects(f.service.requestBatchTrash({ ...ctx, ...identity, reviewId, messageIds: ['m1'] }), { code: 'GMAIL_REVIEW_EXPIRED' });
  }
  assert.equal(f.calls.length, 4);
});

test('batch stops after a stale unread item and preserves earlier success', async () => {
  const f = fixture([...twoMessages(), ok({ id: 'm1', labelIds: ['INBOX'] }), ok({}),
    ok({ id: 'm2', labelIds: ['INBOX', 'UNREAD'] })]);
  const { reviewId } = await f.service.startPage(ctx);
  const progress = await confirmBatch(f, reviewId, ['m1', 'm2']);
  assert.equal(progress.status, 'batch_continue');
  assert.equal(progress.remaining, 1);
  assert.equal(f.calls.length, 6);
  const result = await f.service.continueBatchTrash({ ...ctx, reviewId, continuationId: progress.continuationId });
  assert.deepEqual(result, { status: 'batch_complete', results: [
    { messageId: 'm1', status: 'trashed' }, { messageId: 'm2', status: 'no_longer_eligible' },
  ], stopped: 'no_longer_eligible' });
  assert.deepEqual(f.calls.slice(4).map((call) => [call.name, call.args.messageId]),
    [['get_message', 'm1'], ['trash_message', 'm1'], ['get_message', 'm2']]);
});

test('batch pauses after one item even as time advances, and never resumes an expired review', async () => {
  let time = 0;
  const f = fixture([...twoMessages(), ok({ id: 'm1', labelIds: ['INBOX'] }),
    () => { time = 99; return ok({}); }], { now: () => time, ttlMs: 100 });
  const { reviewId } = await f.service.startPage(ctx);
  const progress = await confirmBatch(f, reviewId, ['m1', 'm2']);
  assert.equal(progress.status, 'batch_continue');
  assert.deepEqual(progress.results, [{ messageId: 'm1', status: 'trashed' }]);
  assert.deepEqual(await f.service.batchTrashStatus({ ...ctx, reviewId }), progress);
  assert.equal(f.calls.length, 6);
  time = 100;
  await assert.rejects(f.service.continueBatchTrash({ ...ctx, reviewId, continuationId: progress.continuationId }),
    { code: 'GMAIL_REVIEW_EXPIRED' });
  assert.equal(f.calls.length, 6);
});

test('batch stops on unknown trash outcome without retry or subsequent calls', async () => {
  const f = fixture([...twoMessages(), ok({ id: 'm1', labelIds: ['INBOX'] }), new Error('private')]);
  const { reviewId } = await f.service.startPage(ctx);
  const result = await confirmBatch(f, reviewId, ['m1', 'm2']);
  assert.deepEqual(result, { status: 'batch_complete', results: [{ messageId: 'm1', status: 'unknown' }], stopped: 'unknown' });
  await assert.rejects(f.service.requestBatchTrash({ ...ctx, reviewId, messageIds: ['m1'] }), { code: 'GMAIL_REVIEW_INVALID_REQUEST' });
  assert.equal(f.calls.length, 6);
});

test('batch forwards provider denial and never processes later messages', async () => {
  const f = fixture([...twoMessages(), ok({ id: 'm1', labelIds: ['INBOX'] }), challenge('batch'), ok({})]);
  const { reviewId } = await f.service.startPage(ctx);
  const pending = await confirmBatch(f, reviewId, ['m1', 'm2']);
  const result = await f.service.respond({ ...ctx, reviewId, approvalId: pending.approvalId, inputResponses: deny });
  assert.deepEqual(result, { status: 'batch_complete', results: [{ messageId: 'm1', status: 'denied' }], stopped: 'denied' });
  assert.deepEqual(f.calls.at(-1).continuation, { requestState: 'batch', inputResponses: deny });
  assert.equal(f.calls.length, 7);
});

test('batch rechecks after approval, and stops if the message becomes unread', async () => {
  const f = fixture([...twoMessages(), ok({ id: 'm1', labelIds: ['INBOX'] }), challenge('batch'),
    ok({ id: 'm1', labelIds: ['INBOX', 'UNREAD'] })]);
  const { reviewId } = await f.service.startPage(ctx);
  const pending = await confirmBatch(f, reviewId, ['m1', 'm2']);
  const result = await f.service.respond({ ...ctx, reviewId, approvalId: pending.approvalId, inputResponses: allow });
  assert.deepEqual(result, { status: 'batch_complete', results: [{ messageId: 'm1', status: 'no_longer_eligible' }],
    stopped: 'no_longer_eligible' });
  assert.equal(f.calls.filter((call) => call.name === 'trash_message').length, 1);
});

test('batch forwards cancel exactly and stops; a lost cancellation result is unknown', async () => {
  for (const fail of [false, true]) {
    const f = fixture([...twoMessages(), ok({ id: 'm1', labelIds: ['INBOX'] }), challenge('batch'),
      fail ? new Error('lost') : ok({})]);
    const { reviewId } = await f.service.startPage(ctx);
    const pending = await confirmBatch(f, reviewId, ['m1', 'm2']);
    const inputResponses = { approval_choice: { action: 'cancel' } };
    const status = fail ? 'unknown' : 'cancelled';
    const result = await f.service.respond({ ...ctx, reviewId, approvalId: pending.approvalId, inputResponses });
    assert.deepEqual(result, { status: 'batch_complete', results: [{ messageId: 'm1', status }], stopped: status });
    assert.deepEqual(f.calls.at(-1).continuation, { requestState: 'batch', inputResponses });
    assert.equal(f.calls.length, 7);
  }
});

test('batch resumes a read challenge without implicitly approving a later trash challenge', async () => {
  const f = fixture([...twoMessages(), challenge('read'),
    ok({ id: 'm1', labelIds: ['INBOX'] }), challenge('trash'),
    ok({ id: 'm1', labelIds: ['INBOX'] }), ok({})]);
  const { reviewId } = await f.service.startPage(ctx);
  const read = await confirmBatch(f, reviewId, ['m1']);
  const trash = await f.service.respond({ ...ctx, reviewId, approvalId: read.approvalId, inputResponses: allow });
  assert.equal(trash.status, 'approval_required');
  assert.equal(f.calls.at(-1).continuation, undefined);
  const result = await f.service.respond({ ...ctx, reviewId, approvalId: trash.approvalId, inputResponses: allow });
  assert.deepEqual(result, { status: 'batch_complete', results: [{ messageId: 'm1', status: 'trashed' }] });
});

test('batch surfaces read failures as blocked, without sending a trash request', async () => {
  const f = fixture([...twoMessages(), new Error('private')]);
  const { reviewId } = await f.service.startPage(ctx);
  assert.deepEqual(await confirmBatch(f, reviewId, ['m1', 'm2']),
    { status: 'batch_complete', results: [{ messageId: 'm1', status: 'blocked' }], stopped: 'blocked' });
  assert.equal(f.calls.length, 5);
});
