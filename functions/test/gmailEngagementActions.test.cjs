'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { createGmailEngagementActions } = require('../gmailEngagementActions');
const { createGmailClickOnlyExecutor } = require('../gmailEngagementExecution');

const now = new Date('2026-12-07T10:00:00Z');
const sender = 'Demo <sender@demoemea-ajo.dev.cjmadobe.com>';
const id = (url) => createHash('sha256').update(url).digest('hex');
const complete = (data) => ({ resultType: 'complete', structuredContent:
  data.labelIds && data.sender === undefined ? { ...data, sender } : data });

function fixture(replies) {
  const calls = [];
  const links = [];
  const service = createGmailEngagementActions({
    clock: () => now,
    createClient: async () => ({ searchMessages: async (args) => {
      calls.push({ name: 'searchMessages', args });
      assert.ok(replies.length);
      return replies.shift();
    }, callTool: async (name, args) => {
      calls.push({ name, args });
      assert.ok(replies.length);
      return replies.shift();
    }, trashMessage: async (messageId) => {
      calls.push({ name: 'trashMessage', args: messageId });
      assert.ok(replies.length);
      return replies.shift();
    } }),
    executeLink: async (url) => { links.push(url); return { statusCode: 200 }; },
  });
  return { service, calls, links };
}

test('Trash rechecks inbox eligibility and uses the selected account', async () => {
  const f = fixture([complete({ id: 'm', labelIds: ['INBOX'] }), { status: 'complete' }]);
  assert.deepEqual(await f.service.trashProcessed({ ownerId: 'owner', accountId: 'account', messageId: 'm' }),
    { status: 'complete' });
  assert.deepEqual(f.calls.map((call) => call.name), ['get_message', 'trashMessage']);
  for (const labels of [[], ['TRASH'], ['INBOX', 'SPAM'], ['INBOX', 'TRASH']]) {
    const ineligible = fixture([complete({ id: 'm', labelIds: labels })]);
    assert.equal((await ineligible.service.trashProcessed({ ownerId: 'owner', messageId: 'm' })).status, 'unsupported');
    assert.equal(ineligible.calls.length, 1);
  }
  const approval = fixture([{ resultType: 'input_required' }]);
  assert.equal((await approval.service.trashProcessed({ ownerId: 'owner', messageId: 'm' })).status, 'approval_required');
  assert.equal(approval.calls.length, 1);
});

test('mark as read uses only the documented UNREAD label mutation and skips already-read mail', async () => {
  const f = fixture([complete({ id: 'm', labelIds: ['INBOX', 'UNREAD'] }),
    { resultType: 'complete', structuredContent: { messageId: 'm', labelIds: ['INBOX'] } }]);
  assert.deepEqual(await f.service.markAsRead({ ownerId: 'owner', accountId: 'account', messageId: 'm' }), { status: 'complete' });
  assert.deepEqual(f.calls[1], { name: 'update_message_labels', args: { messageId: 'm', removeLabelIds: ['UNREAD'] } });
  assert.deepEqual(f.links, []);
  const read = fixture([complete({ id: 'm', labelIds: ['INBOX'] })]);
  assert.equal((await read.service.markAsRead({ ownerId: 'owner', messageId: 'm' })).status, 'complete');
  assert.equal(read.calls.length, 1);
});

test('mark as read requires a matching message ID and confirmed removal of UNREAD', async () => {
  for (const structuredContent of [
    undefined, null, [], {}, { messageId: 'other', labelIds: [] },
    { messageId: 1, labelIds: [] }, { messageId: 'm' },
    { messageId: 'm', labelIds: 'INBOX' }, { messageId: 'm', labelIds: [null] },
    { messageId: 'm', labelIds: [''] }, { messageId: 'm', labelIds: ['INBOX', 'UNREAD'] },
  ]) {
    const f = fixture([complete({ id: 'm', labelIds: ['INBOX', 'UNREAD'] }),
      { resultType: 'complete', structuredContent }]);
    assert.equal((await f.service.markAsRead({ ownerId: 'owner', messageId: 'm' })).status, 'unknown');
    assert.equal(f.calls.length, 2);
  }
});

test('mark as read fails closed on approvals, errors and ineligible mail', async () => {
  for (const [result, expected] of [
    [{ resultType: 'input_required' }, 'approval_required'],
    [{ resultType: 'complete', isError: true }, 'unknown'],
    [{ resultType: 'unexpected' }, 'unknown'],
  ]) {
    const f = fixture([complete({ id: 'm', labelIds: ['INBOX', 'UNREAD'] }), result]);
    assert.equal((await f.service.markAsRead({ ownerId: 'owner', messageId: 'm' })).status, expected);
  }
  const f = fixture([complete({ id: 'm', labelIds: ['TRASH', 'UNREAD'] })]);
  assert.equal((await f.service.markAsRead({ ownerId: 'owner', messageId: 'm' })).status, 'unsupported');
  assert.equal(f.calls.length, 1);
});

test('selects individually matched mailbox messages in the configured time window', async () => {
  const f = fixture([
    { messages: [{ id: 'yes' }, { id: 'old' }, { id: 'moved' }] },
    complete({ id: 'yes', subject: 'Demo', sender: 'other@example.test', date: '2026-12-07T09:00:00Z', labelIds: ['INBOX'] }),
    complete({ id: 'old', date: '2026-12-05T09:00:00Z', labelIds: ['INBOX'] }),
    complete({ id: 'moved', date: '2026-12-07T09:00:00Z', labelIds: ['TRASH'] }),
  ]);
  assert.deepEqual(await f.service.listMessages({ ownerId: 'owner', queryWindowHours: 24, maxMessages: 10 }), {
    status: 'complete', messages: [{ id: 'yes', subject: 'Demo', sender: 'other@example.test', date: '2026-12-07T09:00:00Z' }], incomplete: false,
  });
  assert.equal(f.calls[0].args.query, '');
  assert.equal(f.links.length, 0);
});

test('background listing skips processed identifiers across pages without rereading them', async () => {
  const processed = Array.from({ length: 100 }, (_, index) => `old_${index}`);
  const f = fixture([
    { messages: processed.map((messageId) => ({ id: messageId })), nextPageToken: 'next' },
    { messages: [{ id: 'archived' }, { id: 'inbox' }] },
    complete({ id: 'archived', date: '2026-12-01T09:00:00Z', labelIds: [] }),
    complete({ id: 'inbox', date: '2026-12-01T09:00:00Z', labelIds: ['INBOX'] }),
  ]);
  const result = await f.service.listMessages({ ownerId: 'owner', queryWindowHours: 720, maxMessages: 15,
    excludeMessageHashes: processed.map(id), inboxOnly: true });
  assert.deepEqual(result.messages.map((message) => message.id), ['inbox']);
  assert.equal(result.incomplete, false);
  assert.equal(f.calls.filter((call) => call.name === 'get_message').length, 2);
  assert.equal(f.calls[0].args.pageSize, 100);
  assert.equal(f.calls[1].args.pageToken, 'next');
  assert.deepEqual(f.links, []);
});

test('passes the configured search unchanged and includes archived old mail when lookback is zero', async () => {
  const f = fixture([
    { messages: [{ id: 'm' }] },
    complete({ id: 'm', subject: 'Archived', date: '2020-01-01T00:00:00Z', labelIds: [] }),
  ]);
  const result = await f.service.listMessages({ ownerId: 'owner', queryWindowHours: 0, maxMessages: 10,
    searchQuery: '  from:example.test OR subject:"offer"  ' });
  assert.equal(f.calls[0].args.query, 'from:example.test OR subject:"offer"');
  assert.equal(result.messages[0].subject, 'Archived');
  assert.deepEqual(f.links, []);
});

test('previews drafts with REST metadata when Gmail MCP cannot read them, without executing actions', async () => {
  const calls = [];
  const draft = { id: 'draft1', labelIds: ['DRAFT'], date: '2026-12-07T09:00:00Z',
    subject: 'Draft subject', sender: 'sender@example.test' };
  const service = createGmailEngagementActions({
    clock: () => now,
    createClient: async () => ({
      searchMessages: async () => ({ messages: [{ id: 'draft1' }] }),
      callTool: async (name) => { calls.push(name); return { resultType: 'complete', isError: true }; },
      getDraftMetadata: async (messageId) => { calls.push(messageId); return draft; },
    }),
    executeLink: async () => assert.fail('draft links must not be executed'),
  });
  assert.deepEqual(await service.listMessages({ ownerId: 'owner', queryWindowHours: 0, maxMessages: 10 }), {
    status: 'complete', messages: [{ id: draft.id, subject: draft.subject, sender: draft.sender, date: draft.date }], incomplete: false,
  });
  assert.equal((await service.candidates({ ownerId: 'owner', messageId: 'draft1' })).status, 'unsupported');
  assert.deepEqual(calls, ['get_message', 'draft1', 'get_message', 'draft1']);
});

test('does not hide Gmail errors when the failed message is not a draft', async () => {
  const service = createGmailEngagementActions({
    createClient: async () => ({
      searchMessages: async () => ({ messages: [{ id: 'm' }] }),
      callTool: async () => ({ resultType: 'complete', isError: true }),
      getDraftMetadata: async () => null,
    }),
    executeLink: async () => assert.fail(),
  });
  await assert.rejects(service.listMessages({ ownerId: 'owner', queryWindowHours: 0, maxMessages: 10 }),
    { code: 'GMAIL_ENGAGEMENT_READ_FAILED' });
});

test('falls back to Gmail REST when the MCP server cannot read messages', async () => {
  const calls = [];
  const inbox = { labelIds: ['INBOX', 'UNREAD'], date: '2026-12-07T09:00:00Z', subject: 'S', sender };
  const service = createGmailEngagementActions({
    clock: () => now,
    createClient: async () => ({
      searchMessages: async () => ({ messages: [{ id: 'gone' }, { id: 'm' }, { id: 'n' }] }),
      callTool: async (name) => { calls.push(name); return { resultType: 'complete', isError: true }; },
      getMessageMetadata: async (messageId) => {
        if (messageId === 'gone') throw Object.assign(new Error('missing'), { status: 404 });
        return { ...inbox, id: messageId };
      },
      markRead: async () => { calls.push('markRead'); return { status: 'complete' }; },
    }),
    executeLink: async () => assert.fail(),
  });
  const listed = await service.listMessages({ ownerId: 'owner', queryWindowHours: 0, maxMessages: 10 });
  assert.deepEqual(listed.messages.map((message) => message.id), ['m', 'n']);
  assert.deepEqual(calls, ['get_message', 'get_message']);
  calls.length = 0;
  assert.deepEqual(await service.markAsRead({ ownerId: 'owner', messageId: 'm' }), { status: 'complete' });
  assert.deepEqual(calls, ['get_message', 'markRead']);
});

test('rejects invalid search inputs before reading Gmail', async () => {
  const f = fixture([]);
  for (const searchQuery of ['x'.repeat(1025), 'from:a\nis:unread', 3]) {
    await assert.rejects(f.service.listMessages({ ownerId: 'owner', queryWindowHours: 0, maxMessages: 10, searchQuery }),
      { code: 'GMAIL_ENGAGEMENT_INVALID_REQUEST' });
  }
  assert.equal(f.calls.length, 0);
});

test('preserves Google approval requirements and does not execute links during listing', async () => {
  const f = fixture([{ messages: [{ id: 'm' }] }, { resultType: 'input_required' }]);
  assert.deepEqual(await f.service.listMessages({ ownerId: 'owner', queryWindowHours: 24, maxMessages: 10 }), {
    status: 'approval_required',
  });
  assert.equal(f.links.length, 0);
});

test('simulation reads keep the same credential binding for list and link inspection', async () => {
  const bindings = [];
  const service = createGmailEngagementActions({
    clock: () => now,
    createClient: async (ownerId, accountId) => {
      bindings.push([ownerId, accountId]);
      return { searchMessages: async () => ({ messages: [] }),
        callTool: async () => complete({ id: 'm', labelIds: ['INBOX'], htmlBody: '<a href="https://example.test/a">Read more</a>' }) };
    },
    executeLink: async () => { throw new Error('must not execute'); },
  });
  await service.listMessages({ ownerId: 'owner', accountId: 'binding', queryWindowHours: 24, maxMessages: 10 });
  await service.candidates({ ownerId: 'owner', accountId: 'binding', messageId: 'm' });
  assert.deepEqual(bindings, [['owner', 'binding'], ['owner', 'binding']]);
});

test('link execution binds its message read to the same account', async () => {
  const bindings = [];
  const service = createGmailEngagementActions({
    createClient: async (...args) => { bindings.push(args); return { callTool: async () => complete({
      id: 'm', labelIds: ['INBOX'], htmlBody: '<a href="https://example.test/a">Read</a>',
    }) }; },
    executeLink: async () => ({ statusCode: 200 }),
  });
  await service.execute({ ownerId: 'owner', accountId: 'binding', messageId: 'm', kind: 'click', id: id('https://example.test/a') });
  assert.deepEqual(bindings, [['owner', 'binding']]);
});

test('click-only execution rejects unsubscribe candidates before the executor is called', async () => {
  let requests = 0;
  const service = createGmailEngagementActions({
    createClient: async () => ({ callTool: async () => complete({
      id: 'm', labelIds: ['INBOX'], htmlBody: '<a href="https://example.test/u">Unsubscribe</a>',
    }) }),
    executeLink: createGmailClickOnlyExecutor({ execute: async () => { requests++; return { statusCode: 200 }; } }),
  });
  await assert.rejects(service.execute({ ownerId: 'owner', messageId: 'm', kind: 'unsubscribe',
    id: id('https://example.test/u') }), { code: 'POLICY_DENIED' });
  assert.equal(requests, 0);
});

test('samples labeled image links without executing them', async () => {
  const f = fixture([complete({
    id: 'm', labelIds: ['INBOX'],
    htmlBody: '<a href="https://example.test/offer"><img alt="View offer" src="https://example.test/image"></a>',
  })]);
  assert.deepEqual(await f.service.candidates({ ownerId: 'owner', messageId: 'm' }), {
    status: 'complete', links: [{ kind: 'click', id: id('https://example.test/offer'), label: 'View offer' }],
  });
  assert.deepEqual(f.links, []);
});

test('rechecks the message before executing one matching link', async () => {
  const f = fixture([
    complete({ id: 'm', labelIds: ['INBOX'], htmlBody: '<a href="https://example.test/a">Read more</a><a href="https://example.test/u">Unsubscribe</a>' }),
    complete({ id: 'm', labelIds: ['TRASH'], htmlBody: '<a href="https://example.test/a">Read more</a>' }),
  ]);
  assert.deepEqual(await f.service.execute({ ownerId: 'owner', messageId: 'm', kind: 'unsubscribe', id: id('https://example.test/u') }), { status: 'http_2xx' });
  assert.deepEqual(f.links, ['https://example.test/u']);
  assert.deepEqual(await f.service.execute({ ownerId: 'owner', messageId: 'm', kind: 'click', id: id('https://example.test/a') }), { status: 'unsupported' });
  assert.equal(f.links.length, 1);
});

test('fails closed on malformed messages and loops in pagination', async () => {
  const malformed = fixture([
    { messages: [{ id: 'm' }] },
    complete({ id: 'm', labelIds: ['INBOX'] }),
  ]);
  await assert.rejects(malformed.service.listMessages({ ownerId: 'owner', queryWindowHours: 24, maxMessages: 10 }), {
    code: 'GMAIL_ENGAGEMENT_INVALID_MESSAGE',
  });
  const loop = fixture([{ nextPageToken: 'same' }, { nextPageToken: 'same' }]);
  await assert.rejects(loop.service.listMessages({ ownerId: 'owner', queryWindowHours: 24, maxMessages: 10 }), {
    code: 'GMAIL_ENGAGEMENT_INVALID_RESPONSE',
  });
});

test('paginates message results and deduplicates message IDs', async () => {
  const f = fixture([
    { messages: [{ id: 'm' }], nextPageToken: 'next' },
    complete({ id: 'm', date: '2026-12-07T09:00:00Z', labelIds: ['INBOX'] }),
    { messages: [{ id: 'm' }, { id: 'n' }] },
    complete({ id: 'n', date: '2026-12-07T09:30:00Z', labelIds: ['INBOX'] }),
  ]);
  const result = await f.service.listMessages({ ownerId: 'owner', queryWindowHours: 24, maxMessages: 10 });
  assert.deepEqual(result.messages.map((message) => message.id), ['m', 'n']);
  assert.equal(result.incomplete, false);
  assert.equal(f.calls[2].args.pageToken, 'next');
  assert.equal(f.calls.filter((call) => call.name === 'get_message').length, 2);
});

test('reaching the requested message limit is not an incomplete provider response', async () => {
  const f = fixture([
    { messages: [{ id: 'm' }], nextPageToken: 'next' },
    complete({ id: 'm', date: '2026-12-07T09:00:00Z', labelIds: ['INBOX'] }),
  ]);
  const result = await f.service.listMessages({ ownerId: 'owner', queryWindowHours: 24, maxMessages: 1 });
  assert.deepEqual(result.messages.map((message) => message.id), ['m']);
  assert.equal(result.nextPageToken, 'next');
  assert.equal(result.incomplete, false);
  assert.equal(f.calls.length, 2);
});

test('pagination resumes without skipping messages and preserves the search', async () => {
  const f = fixture([
    { messages: [{ id: 'm1' }], nextPageToken: 'next' },
    complete({ id: 'm1', date: now.toISOString(), labelIds: ['INBOX'] }),
    { messages: [{ id: 'm2' }] },
    complete({ id: 'm2', date: now.toISOString(), labelIds: [] }),
  ]);
  const options = { ownerId: 'owner', queryWindowHours: 0, maxMessages: 1, searchQuery: 'from:example.test' };
  const first = await f.service.listMessages(options);
  const second = await f.service.listMessages({ ...options, pageToken: first.nextPageToken });
  assert.deepEqual(first.messages.map((m) => m.id), ['m1']);
  assert.deepEqual(second.messages.map((m) => m.id), ['m2']);
  assert.deepEqual(f.calls.filter((call) => call.name === 'searchMessages').map((call) => call.args), [
    { query: 'from:example.test', pageSize: 1 },
    { query: 'from:example.test', pageSize: 1, pageToken: 'next' },
  ]);
  assert.equal(second.nextPageToken, undefined);
});

test('rejects a repeated continuation token even when the page fills the limit', async () => {
  const f = fixture([
    { messages: [{ id: 'm' }], nextPageToken: 'same' },
    complete({ id: 'm', date: now.toISOString(), labelIds: [] }),
  ]);
  await assert.rejects(f.service.listMessages({ ownerId: 'owner', queryWindowHours: 0,
    maxMessages: 1, pageToken: 'same' }), { code: 'GMAIL_ENGAGEMENT_INVALID_RESPONSE' });
});

test('does not execute a link when individual message approval is required', async () => {
  const f = fixture([
    { messages: [{ id: 'm' }] },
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

  assert.deepEqual(await service.execute({ ownerId: 'owner', messageId: 'm', kind: 'click', id: id('https://example.test/a') }), { status: 'http_non_2xx' });
});

test('reports only HTTP response categories for either link kind', async () => {
  for (const kind of ['click', 'unsubscribe']) {
    for (const [statusCode, status] of [[204, 'http_2xx'], [302, 'http_non_2xx'], [503, 'http_non_2xx'], [999, 'unknown'], [null, 'unknown']]) {
      const label = kind === 'click' ? 'Read' : 'Unsubscribe';
      const service = createGmailEngagementActions({
        createClient: async () => ({ callTool: async () => complete({
          id: 'm', labelIds: ['INBOX'], htmlBody: `<a href="https://example.test/a">${label}</a>`,
        }) }),
        executeLink: async () => ({ statusCode }),
      });
      assert.deepEqual(await service.execute({ ownerId: 'owner', messageId: 'm', kind, id: id('https://example.test/a') }), { status });
    }
  }
});

test('a stopped click redirect is observed, not reported as a successful click', async () => {
  for (const [kind, response, expected] of [
    ['click', { statusCode: 302, stoppedAtRedirect: true, redirectCount: 0, responseBytes: 0 }, 'http_redirect'],
    ['unsubscribe', { statusCode: 302, stoppedAtRedirect: true, redirectCount: 0, responseBytes: 0 }, 'http_non_2xx'],
    ['click', { statusCode: 200, stoppedAtRedirect: true, redirectCount: 0, responseBytes: 0 }, 'unknown'],
    ['click', { statusCode: 302, stoppedAtRedirect: true, redirectCount: 1, responseBytes: 0 }, 'unknown'],
    ['click', { statusCode: 302, stoppedAtRedirect: false, redirectCount: 0, responseBytes: 0 }, 'unknown'],
  ]) {
    const service = createGmailEngagementActions({
      createClient: async () => ({ callTool: async () => complete({
        id: 'm', labelIds: ['INBOX'], htmlBody: `<a href="https://example.test/a">${kind === 'click' ? 'Read' : 'Unsubscribe'}</a>`,
      }) }),
      executeLink: async () => response,
    });
    assert.deepEqual(await service.execute({ ownerId: 'owner', messageId: 'm', kind, id: id('https://example.test/a') }), { status: expected });
  }
});

test('mailbox preview includes messages from all senders', async () => {
  const senders = [sender, 'demo@demoemea-ajo.dev.cjmadobe.com.evil.test',
    'demo@sub.demoemea-ajo.dev.cjmadobe.com', 'demo@other.test, demo@demoemea-ajo.dev.cjmadobe.com',
    '', 'demo@DEMOEMEA-AJO.DEV.CJMADOBE.COM'];
  const f = fixture([
    { messages: senders.map((_, n) => ({ id: String(n) })) },
    ...senders.map((value, n) => complete({ id: String(n), sender: value, date: now.toISOString(), labelIds: ['INBOX'] })),
  ]);
  const result = await f.service.listMessages({ ownerId: 'owner', queryWindowHours: 24, maxMessages: 10 });
  assert.deepEqual(result.messages.map((m) => m.id), ['0', '1', '2', '3', '4', '5']);
});

test('candidates support other senders and execution revalidates message labels and link identity', async () => {
  const body = '<a href="https://unsafe.example/a?secret=1">Read</a>' +
    '<a href="https://unsafe.example/b">More</a><a href="https://unsafe.example/u">Unsubscribe</a>';
  const f = fixture([
    complete({ id: 'm', labelIds: ['INBOX'], htmlBody: body }),
    complete({ id: 'm', labelIds: ['INBOX', 'TRASH'], sender: 'other@example.test', htmlBody: body }),
    complete({ id: 'm', labelIds: ['INBOX'], htmlBody: body }),
  ]);
  const result = await f.service.candidates({ ownerId: 'owner', messageId: 'm' });
  assert.deepEqual(result.links, [
    { kind: 'click', id: id('https://unsafe.example/a?secret=1'), label: 'Read' },
    { kind: 'click', id: id('https://unsafe.example/b'), label: 'More' },
    { kind: 'unsubscribe', id: id('https://unsafe.example/u'), label: 'Unsubscribe' },
  ]);
  assert.ok(!JSON.stringify(result).includes('unsafe.example'));
  assert.deepEqual(await f.service.execute({ ownerId: 'owner', messageId: 'm', ...result.links[0] }), { status: 'unsupported' });
  assert.deepEqual(await f.service.execute({ ownerId: 'owner', messageId: 'm', kind: 'click', id: 'f'.repeat(64) }), { status: 'unsupported' });
  assert.deepEqual(f.links, []);
});

test('inspects and executes selected inbox messages from any sender', async () => {
  const body = '<a href="https://example.test/a">Read</a>';
  const f = fixture([
    complete({ id: 'm', labelIds: ['INBOX'], sender: 'other@example.test', htmlBody: body }),
    complete({ id: 'm', labelIds: ['INBOX'], sender: 'other@example.test', htmlBody: body }),
  ]);
  const candidates = await f.service.candidates({ ownerId: 'owner', messageId: 'm' });
  assert.equal(candidates.status, 'complete');
  assert.deepEqual(await f.service.execute({ ownerId: 'owner', messageId: 'm',
    kind: 'click', id: candidates.links[0].id }), { status: 'http_2xx' });
});
test('truncated and omitted content still exposes available links', async () => {
  for (const data of [{ htmlBody: '<a href="https://example.test/a">Read</a>' + 'x'.repeat(256 * 1024) },
    { htmlBody: '<a href="https://example.test/a">Read</a>', omittedContent: true }]) {
    const f = fixture([complete({ id: 'm', labelIds: ['INBOX'], ...data })]);
    const result = await f.service.candidates({ ownerId: 'owner', messageId: 'm' });
    assert.equal(result.status, 'complete');
    assert.equal(result.links[0].id, id('https://example.test/a'));
  }
});

test('tracking requests use the delivered HTML, fall back to MCP, and log hosts only', async () => {
  const calls = [], logs = [];
  let raw = async () => ({ htmlBody: '<img src="https://track.example.test/open?secret=1">', plaintextBody: '' });
  const service = createGmailEngagementActions({
    createClient: async () => ({
      callTool: async () => complete({ id: 'm', labelIds: ['INBOX'], htmlBody: '<img src="https://proxy.example.test/p">' }),
      getRawBodies: () => raw(),
    }),
    executeLink: async (url) => { calls.push(url); return { statusCode: 200 }; },
    log: { info: (_tag, entry) => logs.push(entry) },
  });
  await service.open({ ownerId: 'owner', messageId: 'm' });
  raw = async () => { throw new Error('unavailable'); };
  await service.open({ ownerId: 'owner', messageId: 'm' });
  assert.deepEqual(calls, ['https://track.example.test/open?secret=1', 'https://proxy.example.test/p']);
  assert.doesNotMatch(JSON.stringify(logs), /secret/);
});

test('open loads eligible image URLs and ignores individual request failures', async () => {
  const calls = [];
  const service = createGmailEngagementActions({
    createClient: async () => ({ callTool: async () => complete({ id: 'm', labelIds: ['INBOX'],
      htmlBody: '<img src="https://example.test/one"><img src="https://example.test/two">' }) }),
    executeLink: async (url, options) => { calls.push([url, options]); if (url.endsWith('one')) throw new Error('network'); },
  });
  assert.deepEqual(await service.open({ ownerId: 'owner', accountId: 'account', messageId: 'm' }),
    { status: 'complete', images: 2 });
  assert.deepEqual(calls, [['https://example.test/one', { kind: 'open' }], ['https://example.test/two', { kind: 'open' }]]);
});
