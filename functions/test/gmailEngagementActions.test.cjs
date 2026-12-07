'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createGmailEngagementActions } = require('../gmailEngagementActions');

const now = new Date('2026-12-07T10:00:00Z');
const complete = (data) => ({ resultType: 'complete', structuredContent: data });

function fixture(replies) {
  const calls = [];
  const links = [];
  const service = createGmailEngagementActions({
    clock: () => now,
    createClient: async () => ({ callTool: async (name, args) => {
      calls.push({ name, args });
      assert.ok(replies.length);
      return replies.shift();
    } }),
    executeLink: async (url) => { links.push(url); return { statusCode: 200 }; },
  });
  return { service, calls, links };
}

test('selects only individually eligible inbox messages in the configured time window', async () => {
  const f = fixture([
    complete({ threads: [{ id: 'thread' }] }),
    complete({ messages: [{ id: 'yes', subject: 'Demo' }, { id: 'old' }, { id: 'moved' }] }),
    complete({ id: 'yes', date: '2026-12-07T09:00:00Z', labelIds: ['INBOX'] }),
    complete({ id: 'old', date: '2026-12-05T09:00:00Z', labelIds: ['INBOX'] }),
    complete({ id: 'moved', date: '2026-12-07T09:00:00Z', labelIds: ['TRASH'] }),
  ]);
  assert.deepEqual(await f.service.listMessages({ ownerId: 'owner', queryWindowHours: 24, maxMessages: 10 }), {
    status: 'complete', messages: [{ id: 'yes', subject: 'Demo', sender: '', date: '2026-12-07T09:00:00Z' }], incomplete: false,
  });
  assert.equal(f.calls[0].args.query, 'in:inbox newer_than:1d');
  assert.equal(f.links.length, 0);
});

test('preserves Google approval requirements and does not execute links during listing', async () => {
  const f = fixture([{ resultType: 'input_required' }]);
  assert.deepEqual(await f.service.listMessages({ ownerId: 'owner', queryWindowHours: 24, maxMessages: 10 }), {
    status: 'approval_required',
  });
  assert.equal(f.links.length, 0);
});

test('rechecks the message before executing one matching link', async () => {
  const f = fixture([
    complete({ id: 'm', labelIds: ['INBOX'], htmlBody: '<a href="https://example.test/a">Read more</a><a href="https://example.test/u">Unsubscribe</a>' }),
    complete({ id: 'm', labelIds: ['TRASH'], htmlBody: '<a href="https://example.test/a">Read more</a>' }),
  ]);
  assert.deepEqual(await f.service.execute({ ownerId: 'owner', messageId: 'm', kind: 'unsubscribe' }), { status: 'completed' });
  assert.deepEqual(f.links, ['https://example.test/u']);
  assert.deepEqual(await f.service.execute({ ownerId: 'owner', messageId: 'm', kind: 'click' }), { status: 'unsupported' });
  assert.equal(f.links.length, 1);
});

test('fails closed on malformed messages and loops in pagination', async () => {
  const malformed = fixture([
    complete({ threads: [{ id: 'thread' }] }),
    complete({ messages: [{ id: 'm' }] }),
    complete({ id: 'm', labelIds: ['INBOX'] }),
  ]);
  await assert.rejects(malformed.service.listMessages({ ownerId: 'owner', queryWindowHours: 24, maxMessages: 10 }), {
    code: 'GMAIL_ENGAGEMENT_INVALID_MESSAGE',
  });
  const loop = fixture([complete({ nextPageToken: 'same' }), complete({ nextPageToken: 'same' })]);
  await assert.rejects(loop.service.listMessages({ ownerId: 'owner', queryWindowHours: 24, maxMessages: 10 }), {
    code: 'GMAIL_ENGAGEMENT_INVALID_RESPONSE',
  });
});

test('paginates threads, deduplicates messages and reports incomplete results', async () => {
  const f = fixture([
    complete({ threads: [{ id: 'a' }], nextPageToken: 'next' }),
    complete({ messages: [{ id: 'm' }] }),
    complete({ id: 'm', date: '2026-12-07T09:00:00Z', labelIds: ['INBOX'] }),
    complete({ threads: [{ id: 'b' }], omittedContent: true }),
    complete({ messages: [{ id: 'm' }, { id: 'n' }] }),
    complete({ id: 'n', date: '2026-12-07T09:30:00Z', labelIds: ['INBOX'] }),
  ]);
  const result = await f.service.listMessages({ ownerId: 'owner', queryWindowHours: 24, maxMessages: 10 });
  assert.deepEqual(result.messages.map((message) => message.id), ['m', 'n']);
  assert.equal(result.incomplete, true);
  assert.equal(f.calls[3].args.pageToken, 'next');
  assert.equal(f.calls.filter((call) => call.name === 'get_message').length, 2);
});

test('does not execute a link when individual message approval is required', async () => {
  const f = fixture([
    complete({ threads: [{ id: 'a' }] }),
    complete({ messages: [{ id: 'm' }] }),
    { resultType: 'input_required' },
  ]);
  assert.deepEqual(await f.service.listMessages({ ownerId: 'owner', queryWindowHours: 24, maxMessages: 10 }), {
    status: 'approval_required',
  });
  assert.deepEqual(f.links, []);
});

test('treats a non-success HTTP response as failure, not a confirmed outcome', async () => {
  const service = createGmailEngagementActions({
    createClient: async () => ({ callTool: async () => complete({
      id: 'm', labelIds: ['INBOX'], htmlBody: '<a href="https://example.test/a">Read</a>',
    }) }),
    executeLink: async () => ({ statusCode: 404 }),
  });
  assert.deepEqual(await service.execute({ ownerId: 'owner', messageId: 'm', kind: 'click' }), { status: 'failed' });
});
