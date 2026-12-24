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
    status: 'complete', messages: [{ id: 'yes', subject: 'Demo', sender, date: '2026-12-07T09:00:00Z' }], incomplete: false,
  });
  assert.equal(f.calls[0].args.query, 'in:inbox from:demoemea-ajo.dev.cjmadobe.com newer_than:1d');
  assert.equal(f.links.length, 0);
});

test('preserves Google approval requirements and does not execute links during listing', async () => {
  const f = fixture([{ resultType: 'input_required' }]);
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
      return { callTool: async (name) => name === 'search_threads'
        ? complete({ threads: [] })
        : complete({ id: 'm', labelIds: ['INBOX'], htmlBody: '<a href="https://example.test/a">Read more</a>' }) };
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

test('reaching the requested message limit is not an incomplete provider response', async () => {
  const f = fixture([
    complete({ threads: [{ id: 'a' }], nextPageToken: 'next' }),
    complete({ messages: [{ id: 'm' }, { id: 'n' }] }),
    complete({ id: 'm', date: '2026-12-07T09:00:00Z', labelIds: ['INBOX'] }),
  ]);
  const result = await f.service.listMessages({ ownerId: 'owner', queryWindowHours: 24, maxMessages: 1 });
  assert.deepEqual(result.messages.map((message) => message.id), ['m']);
  assert.equal(result.incomplete, false);
  assert.equal(f.calls.length, 3);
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

test('only exact candidate sender addresses are selected, not lookalikes or malformed headers', async () => {
  const senders = [sender, 'demo@demoemea-ajo.dev.cjmadobe.com.evil.test',
    'demo@sub.demoemea-ajo.dev.cjmadobe.com', 'demo@other.test, demo@demoemea-ajo.dev.cjmadobe.com',
    '', 'demo@DEMOEMEA-AJO.DEV.CJMADOBE.COM'];
  const f = fixture([
    complete({ threads: [{ id: 't' }] }),
    complete({ messages: senders.map((_, n) => ({ id: String(n) })) }),
    ...senders.map((value, n) => complete({ id: String(n), sender: value, date: now.toISOString(), labelIds: ['INBOX'] })),
  ]);
  const result = await f.service.listMessages({ ownerId: 'owner', queryWindowHours: 24, maxMessages: 10 });
  assert.deepEqual(result.messages.map((m) => m.id), ['0', '5']);
});

test('candidates return bounded hash identifiers and execution revalidates sender and link identity', async () => {
  const body = '<a href="https://unsafe.example/a?secret=1">Read</a>' +
    '<a href="https://unsafe.example/b">More</a><a href="https://unsafe.example/u">Unsubscribe</a>';
  const f = fixture([
    complete({ id: 'm', labelIds: ['INBOX'], htmlBody: body }),
    complete({ id: 'm', labelIds: ['INBOX'], sender: 'attacker@example.test', htmlBody: body }),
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

test('truncated link extraction is an explicit failure', async () => {
  for (const data of [{ htmlBody: 'x'.repeat(256 * 1024 + 1) }, { omittedContent: true }]) {
    const f = fixture([complete({ id: 'm', labelIds: ['INBOX'], ...data })]);
    await assert.rejects(f.service.candidates({ ownerId: 'owner', messageId: 'm' }), {
      code: 'GMAIL_ENGAGEMENT_INCOMPLETE_LINKS',
    });
  }
});
