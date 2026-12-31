'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createGmailMcpClient } = require('../gmailMcpClient');

function fixture(replies) {
  const requests = [];
  const client = createGmailMcpClient({
    getAccessToken: async () => 'test-token',
    fetchImpl: async (url, options) => {
      requests.push({ url, options, body: options.body ? JSON.parse(options.body) : undefined });
      return replies.shift();
    },
  });
  return { client, requests };
}

test('message search uses the same token without including Spam or Trash', async () => {
  const { client, requests } = fixture([Response.json({ messages: [{ id: 'm', threadId: 't' }] })]);
  assert.deepEqual(await client.searchMessages({ query: 'from:example.test is:unread', pageSize: 50, pageToken: 'next' }),
    { messages: [{ id: 'm', threadId: 't' }] });
  const request = requests[0], url = new URL(request.url);
  assert.equal(url.origin + url.pathname, 'https://gmail.googleapis.com/gmail/v1/users/me/messages');
  assert.equal(url.searchParams.get('q'), 'from:example.test is:unread');
  assert.equal(url.searchParams.get('pageToken'), 'next');
  assert.equal(url.searchParams.has('includeSpamTrash'), false);
  assert.equal(request.options.headers.Authorization, 'Bearer test-token');
  assert.equal(request.options.redirect, 'error');
});

test('message search reports rejected queries and permissions without exposing Google response contents', async () => {
  const { client } = fixture([
    new Response('private query details', { status: 400 }),
    new Response('private permission details', { status: 403 }),
  ]);
  for (const code of ['GMAIL_SEARCH_INVALID_QUERY', 'GMAIL_SEARCH_ACCESS_DENIED']) {
    await assert.rejects(client.searchMessages({ query: 'secret', pageSize: 10 }), (error) =>
      error.code === code && !error.message.includes('private') && !error.message.includes('secret'));
  }
});

test('message search can restrict results to inbox without changing the saved query', async () => {
  const { client, requests } = fixture([Response.json({ messages: [] })]);
  await client.searchMessages({ query: 'from:example.test OR subject:offer', pageSize: 100, inboxOnly: true });
  const url = new URL(requests[0].url);
  assert.equal(url.searchParams.get('labelIds'), 'INBOX');
  assert.equal(url.searchParams.get('q'), 'from:example.test OR subject:offer');
});

test('draft metadata uses Gmail REST without fetching a message body', async () => {
  const { client, requests } = fixture([Response.json({
    id: 'draft1', labelIds: ['DRAFT'], internalDate: '1760000000000',
    payload: { headers: [{ name: 'Subject', value: 'Draft subject' }, { name: 'From', value: 'sender@example.test' }] },
  }), Response.json({ id: 'sent1', labelIds: ['SENT'] })]);
  assert.deepEqual(await client.getDraftMetadata('draft1'), {
    id: 'draft1', labelIds: ['DRAFT'], date: new Date(1760000000000).toISOString(),
    subject: 'Draft subject', sender: 'sender@example.test',
  });
  const url = new URL(requests[0].url);
  assert.equal(url.pathname, '/gmail/v1/users/me/messages/draft1');
  assert.equal(url.searchParams.get('format'), 'metadata');
  assert.deepEqual(url.searchParams.getAll('metadataHeaders'), ['Subject', 'From', 'To']);
  assert.equal(await client.getDraftMetadata('sent1'), null);
});

test('REST fallback reads inbox metadata and confirms mark-as-read', async () => {
  const { client, requests } = fixture([
    Response.json({ id: 'm', labelIds: ['INBOX'], internalDate: '1760000000000',
      payload: { headers: [{ name: 'To', value: 'A Person <a@example.test>, b@example.test' }] } }),
    Response.json({ id: 'm', labelIds: ['INBOX'] }),
    Response.json({ id: 'm', labelIds: ['INBOX', 'UNREAD'] }),
  ]);
  assert.deepEqual((await client.getMessageMetadata('m')).toRecipients, ['a@example.test']);
  assert.deepEqual(await client.markRead('m'), { status: 'complete' });
  assert.equal(requests[1].url, 'https://gmail.googleapis.com/gmail/v1/users/me/messages/m/modify');
  assert.deepEqual(requests[1].body, { removeLabelIds: ['UNREAD'] });
  assert.deepEqual(await client.markRead('m'), { status: 'unknown' });
});

test('draft metadata rejects malformed results and surfaces request failures', async () => {
  const { client } = fixture([
    Response.json({ id: 'other', labelIds: ['DRAFT'], internalDate: '1' }),
    Response.json({ id: 'm', labelIds: ['DRAFT'], internalDate: null }),
    new Response('private response', { status: 403 }),
  ]);
  await assert.rejects(client.getDraftMetadata('m'), { code: 'GMAIL_ENGAGEMENT_INVALID_RESPONSE' });
  await assert.rejects(client.getDraftMetadata('m'), { code: 'GMAIL_ENGAGEMENT_INVALID_RESPONSE' });
  await assert.rejects(client.getDraftMetadata('m'), (error) =>
    error.code === 'GMAIL_SEARCH_HTTP_ERROR' && error.status === 403 && !error.message.includes('private'));
});

test('moves a message to Trash via Gmail REST only when the returned message confirms it', async () => {
  const { client, requests } = fixture([Response.json({ id: 'm1', labelIds: ['TRASH'] })]);
  assert.deepEqual(await client.trashMessage('m1'), { status: 'complete' });
  assert.equal(requests[0].url, 'https://gmail.googleapis.com/gmail/v1/users/me/messages/m1/trash');
  assert.equal(requests[0].options.method, 'POST');
  assert.equal(requests[0].options.headers.Authorization, 'Bearer test-token');
  assert.equal(requests[0].options.redirect, 'error');
  assert.equal(requests[0].options.body, undefined);
});

test('rejects invalid IDs, failed requests and unconfirmed Trash responses', async () => {
  const { client, requests } = fixture([
    new Response('private response', { status: 403 }),
    Response.json({ id: 'other', labelIds: ['TRASH'] }),
    Response.json({ id: 'm', labelIds: ['INBOX'] }),
    new Response('not json'),
  ]);
  await assert.rejects(client.trashMessage('../m'), { code: 'GMAIL_TRASH_INVALID_REQUEST' });
  assert.equal(requests.length, 0);
  await assert.rejects(client.trashMessage('m'), (err) =>
    err.code === 'GMAIL_TRASH_HTTP_ERROR' && err.status === 403 && !err.message.includes('private'));
  await assert.rejects(client.trashMessage('m'), { code: 'GMAIL_TRASH_INVALID_RESPONSE' });
  await assert.rejects(client.trashMessage('m'), { code: 'GMAIL_TRASH_INVALID_RESPONSE' });
  await assert.rejects(client.trashMessage('m'), { code: 'GMAIL_MCP_INVALID_RESPONSE' });
});

test('reads the delivered HTML and text bodies from a nested Gmail REST payload', async () => {
  const data = (value) => Buffer.from(value).toString('base64url');
  const { client, requests } = fixture([Response.json({ id: 'm1', payload: { mimeType: 'multipart/mixed', parts: [
    { mimeType: 'multipart/alternative', parts: [
      { mimeType: 'text/plain', body: { data: data('plain') } },
      { mimeType: 'text/html', body: { data: data('<a href="https://example.test/t?a=1&amp;b=é">x</a>') } },
    ] },
    { mimeType: 'text/html', filename: 'attachment.html', body: { data: data('<a>ignored</a>') } },
  ] } }), Response.json({ id: 'other' })]);
  assert.deepEqual(await client.getRawBodies('m1'),
    { htmlBody: '<a href="https://example.test/t?a=1&amp;b=é">x</a>', plaintextBody: 'plain' });
  assert.equal(requests[0].url, 'https://gmail.googleapis.com/gmail/v1/users/me/messages/m1?format=full');
  await assert.rejects(client.getRawBodies('m1'), { code: 'GMAIL_ENGAGEMENT_INVALID_RESPONSE' });
});

function reply(result, contentType = 'application/json') {
  const message = JSON.stringify({ jsonrpc: '2.0', id: 1, result });
  return new Response(contentType === 'text/event-stream' ? `data: ${message}\n\n` : message, {
    headers: { 'content-type': contentType },
  });
}

test('calls Gmail MCP with stateless elicitation capabilities and accepts JSON or SSE', async () => {
  const { client, requests } = fixture([
    reply({ resultType: 'complete', structuredContent: { threads: [] } }),
    reply({ resultType: 'complete', structuredContent: { id: 'm1' } }, 'text/event-stream'),
  ]);
  assert.deepEqual((await client.callTool('search_threads', { query: 'in:inbox' })).structuredContent, { threads: [] });
  assert.equal((await client.callTool('get_message', { messageId: 'm1' })).structuredContent.id, 'm1');
  const request = requests[0];
  assert.equal(request.url, 'https://gmailmcp.googleapis.com/mcp/v1');
  assert.equal(request.options.redirect, 'error');
  assert.equal(request.options.headers.Authorization, 'Bearer test-token');
  assert.equal(request.options.headers['MCP-Protocol-Version'], '2026-07-28');
  assert.equal(request.options.headers['Mcp-Method'], request.body.method);
  assert.equal(request.options.headers['Mcp-Name'], request.body.params.name);
  assert.deepEqual(request.body.params._meta['io.modelcontextprotocol/clientCapabilities'], { elicitation: { form: {} } });
});

test('returns a Google approval challenge without answering it, and submits only an explicit response', async () => {
  const challenge = {
    resultType: 'input_required',
    requestState: 'opaque-bound-state',
    inputRequests: { approval_choice: { method: 'elicitation/create', params: { mode: 'form' } } },
  };
  const { client, requests } = fixture([reply(challenge), reply({ resultType: 'complete' })]);
  const args = { messageId: 'm1' };
  assert.deepEqual(await client.callTool('trash_message', args), challenge);
  assert.equal(requests.length, 1);
  assert.equal(requests[0].body.params.inputResponses, undefined);
  const inputResponses = { approval_choice: { action: 'accept', content: { approval_choice: 'ALLOW_ONCE' } } };
  await client.callTool('trash_message', args, { requestState: challenge.requestState, inputResponses });
  assert.deepEqual(requests[1].body.params.arguments, args);
  assert.equal(requests[1].body.params.requestState, challenge.requestState);
  assert.deepEqual(requests[1].body.params.inputResponses, inputResponses);
});

test('leaves Google denial visible instead of retrying or treating it as success', async () => {
  const denied = { resultType: 'complete', isError: true, content: [{ type: 'text', text: 'Action canceled.' }] };
  const { client, requests } = fixture([reply(denied)]);
  assert.deepEqual(await client.callTool('trash_message', { messageId: 'm1' }), denied);
  assert.equal(requests.length, 1);
});

test('rejects unauthorized tools, malformed continuations and missing credentials before fetching', async () => {
  const { client, requests } = fixture([]);
  await assert.rejects(client.callTool('send_message', {}), { code: 'GMAIL_MCP_INVALID_REQUEST' });
  await assert.rejects(client.callTool('trash_message', { messageId: 'm1' }, { requestState: 'state' }), {
    code: 'GMAIL_MCP_INVALID_REQUEST',
  });
  const noToken = createGmailMcpClient({ getAccessToken: async () => '', fetchImpl: async () => assert.fail() });
  await assert.rejects(noToken.callTool('get_message', { messageId: 'm1' }), { code: 'GMAIL_MCP_AUTH_REQUIRED' });
  assert.equal(requests.length, 0);
});

test('surfaces HTTP, RPC and malformed responses without leaking their content', async () => {
  const { client } = fixture([
    new Response('sensitive response', { status: 401 }),
    new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, error: { code: -32021, message: 'sensitive' } }), {
      headers: { 'content-type': 'application/json' },
    }),
    new Response('not json', { headers: { 'content-type': 'application/json' } }),
  ]);
  await assert.rejects(client.callTool('get_message', {}), (error) =>
    error.code === 'GMAIL_MCP_HTTP_ERROR' && error.status === 401 && !error.message.includes('sensitive'));
  await assert.rejects(client.callTool('get_message', {}), (error) =>
    error.code === 'GMAIL_MCP_RPC_ERROR' && error.rpcCode === -32021 && !error.message.includes('sensitive'));
  await assert.rejects(client.callTool('get_message', {}), { code: 'GMAIL_MCP_INVALID_RESPONSE' });
});

test('exposes only bounded, classified HTTP diagnostics rather than Google error content', async () => {
  const { client } = fixture([
    new Response(JSON.stringify({
      error: {
        code: 400,
        status: 'INVALID_ARGUMENT',
        message: 'invalid parameter: secret body',
        details: [{ reason: 'MissingRequiredClientCapability', description: 'private message' }],
      },
    }), { status: 400, headers: { 'content-type': 'application/json' } }),
  ]);
  await assert.rejects(client.callTool('search_threads', {}), (error) => {
    assert.equal(error.status, 400);
    assert.equal(error.googleStatus, 'INVALID_ARGUMENT');
    assert.deepEqual(error.categories, ['missing_client_capability', 'invalid_argument']);
    assert.doesNotMatch(JSON.stringify(error), /secret body|private message/);
    return true;
  });
});

test('identifies MCP header mismatch without exposing server messages', async () => {
  const { client } = fixture([new Response(JSON.stringify({
    jsonrpc: '2.0', id: 1, error: { code: -32020, message: 'private value' },
  }), { status: 400 })]);
  await assert.rejects(client.callTool('search_threads', {}), (error) => {
    assert.equal(error.rpcCode, -32020);
    assert.deepEqual(error.categories, ['header_mismatch']);
    assert.doesNotMatch(JSON.stringify(error), /private value/);
    return true;
  });
});

test('rejects oversized responses', async () => {
  const { client } = fixture([new Response('x'.repeat(2 * 1024 * 1024 + 1), {
    headers: { 'content-type': 'application/json' },
  })]);
  await assert.rejects(client.callTool('get_message', {}), { code: 'GMAIL_MCP_RESPONSE_TOO_LARGE' });
});
