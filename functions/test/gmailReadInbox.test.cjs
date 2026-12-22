'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { listReadInboxPage, verifyReadInboxMessage } = require('../gmailReadInbox');

function client(replies) {
  const calls = [];
  return {
    calls,
    async callTool(name, args) {
      calls.push({ name, args });
      assert.ok(replies.length, 'unexpected MCP call');
      return replies.shift();
    },
  };
}

function complete(data) {
  return { resultType: 'complete', structuredContent: data };
}

test('expands threads and selects only individually read inbox messages', async () => {
  const c = client([
    complete({ threads: [{ id: 't1' }, { id: 't2' }], nextPageToken: 'next' }),
    complete({ messages: [
      { id: 'read', subject: 'Thread subject', labelIds: ['INBOX'] },
      { id: 'unread', labelIds: ['INBOX', 'UNREAD'] },
      { id: 'archived', labelIds: [] },
    ] }),
    complete({ id: 'read', labelIds: ['INBOX'], toRecipients: ['to@example.test'],
      ccRecipients: ['cc@example.test'], bccRecipients: ['bcc@example.test'] }),
    complete({ id: 'unread', labelIds: ['INBOX', 'UNREAD'] }),
    complete({ id: 'archived', labelIds: [] }),
    complete({ messages: [
      { id: 'read', labelIds: ['INBOX'] },
      { id: 'read2', labelIds: ['INBOX'] },
    ] }),
    complete({ id: 'read2', labelIds: ['INBOX'] }),
  ]);
  const page = await listReadInboxPage(c, 'previous');
  assert.deepEqual(page.messages.map((m) => m.id), ['read', 'read2']);
  assert.equal(page.messages[0].subject, 'Thread subject');
  assert.deepEqual(page.messages[0].toRecipients, ['to@example.test']);
  assert.deepEqual(page.messages[0].ccRecipients, ['cc@example.test']);
  assert.deepEqual(page.messages[0].bccRecipients, ['bcc@example.test']);
  assert.deepEqual(page.messages[1].toRecipients, []);
  assert.equal(page.nextPageToken, 'next');
  assert.equal(page.incomplete, false);
  assert.deepEqual(c.calls[0].args, {
    query: 'in:inbox is:read', pageSize: 10, view: 'THREAD_VIEW_IDS_ONLY', pageToken: 'previous',
  });
  assert.deepEqual(c.calls[1], { name: 'get_thread', args: { threadId: 't1', messageFormat: 'MINIMAL' } });
  assert.ok(c.calls.every((call) => ['search_threads', 'get_thread', 'get_message'].includes(call.name)));
});

test('rejects malformed or oversized recipient metadata', async () => {
  for (const toRecipients of ['not-an-array', [null], [''], ['x'.repeat(321)], Array(201).fill('a@example.test')]) {
    await assert.rejects(listReadInboxPage(client([
      complete({ threads: [{ id: 't' }] }),
      complete({ messages: [{ id: 'm' }] }),
      complete({ id: 'm', labelIds: ['INBOX'], toRecipients }),
    ])), { code: 'GMAIL_READ_INVALID_RESPONSE' });
  }
});

test('returns an empty result for Gmail empty search responses and flags omitted content', async () => {
  assert.deepEqual(await listReadInboxPage(client([complete({})])), {
    status: 'complete', messages: [], nextPageToken: null, incomplete: false,
  });
  const page = await listReadInboxPage(client([
    complete({ threads: [{ id: 't' }], omittedContent: { count: 1 } }),
    complete({ messageCount: 2, messages: [{ id: 'm', labelIds: ['INBOX'] }] }),
    complete({ id: 'm', labelIds: ['INBOX'] }),
  ]));
  assert.equal(page.incomplete, true);
});

test('returns the exact Google approval challenge without answering or continuing', async () => {
  const challenge = { resultType: 'input_required', requestState: 'opaque', inputRequests: { approval_choice: {} } };
  const c = client([complete({ threads: [{ id: 't' }] }), challenge]);
  const result = await listReadInboxPage(c);
  assert.deepEqual(result, {
    status: 'approval_required',
    approval: { name: 'get_thread', arguments: { threadId: 't', messageFormat: 'MINIMAL' }, result: challenge },
  });
  assert.equal(c.calls.length, 2);
});

test('fails closed on errors and malformed or excessive responses', async () => {
  await assert.rejects(listReadInboxPage(client([{ resultType: 'complete', isError: true }])), { code: 'GMAIL_READ_FAILED' });
  await assert.rejects(listReadInboxPage(client([complete({ threads: 'invalid' })])), { code: 'GMAIL_READ_INVALID_RESPONSE' });
  await assert.rejects(listReadInboxPage(client([
    complete({ threads: [{ id: 't' }] }),
    complete({ messages: [{ id: 'm', labelIds: 'INBOX' }] }),
    complete({ id: 'm', labelIds: 'INBOX' }),
  ])), { code: 'GMAIL_READ_INVALID_RESPONSE' });
  await assert.rejects(listReadInboxPage(client([
    complete({ threads: [{ id: 't' }] }),
    complete({ messages: Array.from({ length: 201 }, (_, i) => ({ id: String(i) })) }),
  ])), { code: 'GMAIL_READ_LIMIT_EXCEEDED' });
});

test('rechecks the individual message and rejects unread, moved or mismatched messages', async () => {
  const c = client([
    complete({ id: 'm', labelIds: ['INBOX'] }),
    complete({ id: 'm', labelIds: ['INBOX', 'UNREAD'] }),
    complete({ id: 'm', labelIds: ['TRASH'] }),
    complete({ id: 'other', labelIds: ['INBOX'] }),
  ]);
  assert.equal((await verifyReadInboxMessage(c, 'm')).eligible, true);
  assert.equal((await verifyReadInboxMessage(c, 'm')).eligible, false);
  assert.equal((await verifyReadInboxMessage(c, 'm')).eligible, false);
  await assert.rejects(verifyReadInboxMessage(c, 'm'), { code: 'GMAIL_READ_INVALID_RESPONSE' });
  assert.deepEqual(c.calls[0], { name: 'get_message', args: { messageId: 'm', messageFormat: 'METADATA_ONLY' } });
});

test('does not bypass Google approval or accept malformed labels during recheck', async () => {
  const challenge = { resultType: 'input_required', requestState: 'opaque', inputRequests: {} };
  const c = client([challenge]);
  assert.deepEqual(await verifyReadInboxMessage(c, 'm'), {
    status: 'approval_required',
    approval: { name: 'get_message', arguments: { messageId: 'm', messageFormat: 'METADATA_ONLY' }, result: challenge },
  });
  assert.equal(c.calls.length, 1);
  await assert.rejects(verifyReadInboxMessage(client([complete({ id: 'm', labelIds: ['INBOX', null] })]), 'm'), {
    code: 'GMAIL_READ_INVALID_RESPONSE',
  });
});
