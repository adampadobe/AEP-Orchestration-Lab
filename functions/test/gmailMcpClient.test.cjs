'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createGmailMcpClient } = require('../gmailMcpClient');

function fixture(replies) {
  const requests = [];
  const client = createGmailMcpClient({
    getAccessToken: async () => 'test-token',
    fetchImpl: async (url, options) => {
      requests.push({ url, options, body: JSON.parse(options.body) });
      return replies.shift();
    },
  });
  return { client, requests };
}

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
