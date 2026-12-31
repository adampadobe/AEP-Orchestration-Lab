'use strict';

const ENDPOINT = 'https://gmailmcp.googleapis.com/mcp/v1';
const PROTOCOL_VERSION = '2026-07-28';
const MAX_RESPONSE_BYTES = 2 * 1024 * 1024;
const TOOLS = new Set([
  'search_threads',
  'get_thread',
  'get_message',
  'update_message_labels',
  'trash_message',
]);

function failure(code, message) {
  return Object.assign(new Error(message), { code });
}

async function readResponse(response) {
  if (!response.body) throw failure('GMAIL_MCP_EMPTY_RESPONSE', 'Gmail MCP returned an empty response.');
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let bytes = 0;
  let text = '';
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > MAX_RESPONSE_BYTES) {
        await reader.cancel();
        throw failure('GMAIL_MCP_RESPONSE_TOO_LARGE', 'Gmail MCP response exceeded the size limit.');
      }
      text += decoder.decode(value, { stream: true });
    }
    return text + decoder.decode();
  } finally {
    reader.releaseLock();
  }
}

function parseResponse(text, contentType) {
  let payload = text;
  if (/^text\/event-stream(?:;|$)/i.test(contentType)) {
    const events = text.split(/\r?\n\r?\n/);
    const messages = events.map((event) => event.split(/\r?\n/)
      .filter((line) => line.startsWith('data:'))
      .map((line) => line.slice(5).replace(/^ /, '')).join('\n')).filter(Boolean);
    if (messages.length !== 1) {
      throw failure('GMAIL_MCP_INVALID_RESPONSE', 'Gmail MCP returned an unexpected event stream.');
    }
    [payload] = messages;
  } else if (!/^application\/json(?:;|$)/i.test(contentType)) {
    throw failure('GMAIL_MCP_INVALID_RESPONSE', 'Gmail MCP returned an unsupported content type.');
  }
  try {
    return JSON.parse(payload);
  } catch {
    throw failure('GMAIL_MCP_INVALID_RESPONSE', 'Gmail MCP returned invalid JSON.');
  }
}

function httpErrorDiagnostics(text) {
  let payload;
  try {
    payload = JSON.parse(text);
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    return {};
  }
  const detail = payload && payload.error;
  if (!detail || typeof detail !== 'object') return {};
  const result = {};
  if (payload.jsonrpc === '2.0' && Number.isInteger(detail.code)) result.rpcCode = detail.code;
  if (typeof detail.status === 'string' && [
    'INVALID_ARGUMENT', 'FAILED_PRECONDITION', 'PERMISSION_DENIED',
    'UNAUTHENTICATED', 'RESOURCE_EXHAUSTED', 'UNAVAILABLE',
  ].includes(detail.status)) result.googleStatus = detail.status;
  const messages = [detail.message];
  if (Array.isArray(detail.details)) {
    for (const item of detail.details) {
      if (item && typeof item === 'object') {
        messages.push(item.reason, item.description);
      }
    }
  }
  const combined = messages.filter((value) => typeof value === 'string').join(' ');
  const categories = [
    ['missing_client_capability', /MissingRequiredClientCapability|client capability/i],
    ['protocol_version', /protocol.?version/i],
    ['invalid_argument', /invalid argument|invalid parameter/i],
    ['insufficient_scope', /insufficient.{0,30}scope|scope.{0,30}insufficient/i],
    ['api_disabled', /SERVICE_DISABLED|API.{0,30}(?:disabled|not enabled)/i],
    ['agent_client_required', /AI.powered agent|agent.{0,30}client/i],
    ['invalid_token', /invalid.{0,10}token/i],
  ];
  result.categories = categories.filter(([, pattern]) => pattern.test(combined)).map(([name]) => name);
  if (result.rpcCode === -32020) result.categories.push('header_mismatch');
  return result;
}

function createGmailMcpClient({ getAccessToken, fetchImpl = fetch }) {
  if (typeof getAccessToken !== 'function' || typeof fetchImpl !== 'function') {
    throw new TypeError('Gmail MCP requires an access-token provider and fetch implementation.');
  }

  async function callTool(name, args, continuation) {
    if (!TOOLS.has(name) || !args || typeof args !== 'object' || Array.isArray(args)) {
      throw failure('GMAIL_MCP_INVALID_REQUEST', 'Invalid Gmail MCP tool request.');
    }
    if (continuation && (
      typeof continuation.requestState !== 'string' || !continuation.requestState ||
      !continuation.inputResponses || typeof continuation.inputResponses !== 'object' ||
      Array.isArray(continuation.inputResponses)
    )) {
      throw failure('GMAIL_MCP_INVALID_REQUEST', 'Invalid Gmail MCP approval response.');
    }
    const token = await getAccessToken();
    if (typeof token !== 'string' || !token.trim()) {
      throw failure('GMAIL_MCP_AUTH_REQUIRED', 'Gmail authorization is required.');
    }
    const params = {
      name,
      arguments: args,
      _meta: {
        'io.modelcontextprotocol/protocolVersion': PROTOCOL_VERSION,
        'io.modelcontextprotocol/clientInfo': { name: 'AEP Orchestration Lab', version: '1.0.0' },
        'io.modelcontextprotocol/clientCapabilities': { elicitation: { form: {} } },
      },
    };
    if (continuation) {
      params.requestState = continuation.requestState;
      params.inputResponses = continuation.inputResponses;
    }
    const response = await fetchImpl(ENDPOINT, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
        'MCP-Protocol-Version': PROTOCOL_VERSION,
        'Mcp-Method': 'tools/call',
        'Mcp-Name': name,
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params }),
      redirect: 'error',
      signal: AbortSignal.timeout(30000),
    });
    if (!response.ok) {
      const diagnostics = response.body ? httpErrorDiagnostics(await readResponse(response)) : {};
      throw Object.assign(failure('GMAIL_MCP_HTTP_ERROR', 'Gmail MCP request failed.'), {
        status: response.status,
        ...diagnostics,
      });
    }
    const message = parseResponse(await readResponse(response), response.headers.get('content-type') || '');
    if (!message || message.jsonrpc !== '2.0' || message.id !== 1) {
      throw failure('GMAIL_MCP_INVALID_RESPONSE', 'Gmail MCP returned an invalid RPC response.');
    }
    if (message.error) {
      throw Object.assign(failure('GMAIL_MCP_RPC_ERROR', 'Gmail MCP rejected the request.'), {
        rpcCode: message.error.code,
      });
    }
    if (!message.result || !['complete', 'input_required'].includes(message.result.resultType)) {
      throw failure('GMAIL_MCP_INVALID_RESPONSE', 'Gmail MCP returned an invalid tool result.');
    }
    return message.result;
  }

  async function searchMessages({ query, pageToken, pageSize, inboxOnly = false }) {
    if (typeof query !== 'string' || query.length > 1024 ||
        !Number.isInteger(pageSize) || pageSize < 1 || pageSize > 100 ||
        typeof inboxOnly !== 'boolean' ||
        (pageToken !== undefined && (typeof pageToken !== 'string' || !pageToken || pageToken.length > 4096))) {
      throw failure('GMAIL_SEARCH_INVALID_REQUEST', 'Invalid Gmail search request.');
    }
    const token = await getAccessToken();
    if (typeof token !== 'string' || !token.trim()) {
      throw failure('GMAIL_MCP_AUTH_REQUIRED', 'Gmail authorization is required.');
    }
    const url = new URL('https://gmail.googleapis.com/gmail/v1/users/me/messages');
    url.searchParams.set('maxResults', String(pageSize));
    if (query) url.searchParams.set('q', query);
    if (inboxOnly) url.searchParams.set('labelIds', 'INBOX');
    if (pageToken) url.searchParams.set('pageToken', pageToken);
    const response = await fetchImpl(url.toString(), {
      method: 'GET', headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
      redirect: 'error', signal: AbortSignal.timeout(30000),
    });
    if (!response.ok) {
      const code = response.status === 400 ? 'GMAIL_SEARCH_INVALID_QUERY'
        : response.status === 401 || response.status === 403 ? 'GMAIL_SEARCH_ACCESS_DENIED'
          : 'GMAIL_SEARCH_HTTP_ERROR';
      throw Object.assign(failure(code, 'Gmail message search failed.'), { status: response.status });
    }
    return parseResponse(await readResponse(response), response.headers.get('content-type') || '');
  }

  async function getDraftMetadata(messageId) {
    return getMessageMetadata(messageId, { draftOnly: true });
  }

  async function getMessageMetadata(messageId, { draftOnly = false } = {}) {
    if (typeof messageId !== 'string' || !/^[A-Za-z0-9_-]{1,256}$/.test(messageId)) {
      throw failure('GMAIL_SEARCH_INVALID_REQUEST', 'Invalid Gmail message ID.');
    }
    const token = await getAccessToken();
    if (typeof token !== 'string' || !token.trim()) {
      throw failure('GMAIL_MCP_AUTH_REQUIRED', 'Gmail authorization is required.');
    }
    const url = new URL(`https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(messageId)}`);
    url.searchParams.set('format', 'metadata');
    url.searchParams.append('metadataHeaders', 'Subject');
    url.searchParams.append('metadataHeaders', 'From');
    url.searchParams.append('metadataHeaders', 'To');
    const response = await fetchImpl(url.toString(), {
      method: 'GET', headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
      redirect: 'error', signal: AbortSignal.timeout(30000),
    });
    if (!response.ok) {
      throw Object.assign(failure('GMAIL_SEARCH_HTTP_ERROR', 'Gmail message metadata request failed.'), { status: response.status });
    }
    const message = parseResponse(await readResponse(response), response.headers.get('content-type') || '');
    if (!message || message.id !== messageId || !Array.isArray(message.labelIds) ||
        message.labelIds.some((label) => typeof label !== 'string')) {
      throw failure('GMAIL_ENGAGEMENT_INVALID_RESPONSE', 'Gmail returned invalid message metadata.');
    }
    if (draftOnly && !message.labelIds.includes('DRAFT')) return null;
    const timestamp = Number(message.internalDate);
    if (typeof message.internalDate !== 'string' || !/^\d+$/.test(message.internalDate) ||
        !Number.isSafeInteger(timestamp) || timestamp < 0 || !Number.isFinite(new Date(timestamp).getTime())) {
      throw failure('GMAIL_ENGAGEMENT_INVALID_RESPONSE', 'Gmail returned an invalid message date.');
    }
    const headers = message.payload?.headers;
    if (headers !== undefined && (!Array.isArray(headers) ||
        headers.some((header) => !header || typeof header.name !== 'string' || typeof header.value !== 'string'))) {
      throw failure('GMAIL_ENGAGEMENT_INVALID_RESPONSE', 'Gmail returned invalid message headers.');
    }
    const header = (name) => (headers || []).find((item) => item.name.toLowerCase() === name)?.value || '';
    const recipient = header('to').split(',')[0];
    const address = (/<([^<>]+)>/.exec(recipient)?.[1] || recipient).trim();
    return { id: message.id, labelIds: message.labelIds, date: new Date(timestamp).toISOString(),
      subject: header('subject'), sender: header('from'), ...(address ? { toRecipients: [address] } : {}) };
  }

  async function markRead(messageId) {
    if (typeof messageId !== 'string' || !/^[A-Za-z0-9_-]{1,256}$/.test(messageId)) {
      throw failure('GMAIL_SEARCH_INVALID_REQUEST', 'Invalid Gmail message ID.');
    }
    const token = await getAccessToken();
    if (typeof token !== 'string' || !token.trim()) {
      throw failure('GMAIL_MCP_AUTH_REQUIRED', 'Gmail authorization is required.');
    }
    const response = await fetchImpl(
      `https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(messageId)}/modify`,
      { method: 'POST',
        headers: { Authorization: `Bearer ${token}`, Accept: 'application/json', 'Content-Type': 'application/json' },
        body: JSON.stringify({ removeLabelIds: ['UNREAD'] }),
        redirect: 'error', signal: AbortSignal.timeout(30000) });
    if (!response.ok) {
      throw Object.assign(failure('GMAIL_SEARCH_HTTP_ERROR', 'Gmail could not mark the message as read.'),
        { status: response.status });
    }
    const message = parseResponse(await readResponse(response), response.headers.get('content-type') || '');
    const confirmed = message?.id === messageId &&
      (message.labelIds === undefined || (Array.isArray(message.labelIds) && !message.labelIds.includes('UNREAD')));
    return { status: confirmed ? 'complete' : 'unknown' };
  }

  // The MCP body is a processed rendering; tracking links and pixels need the HTML as delivered.
  async function getRawBodies(messageId) {
    if (typeof messageId !== 'string' || !/^[A-Za-z0-9_-]{1,256}$/.test(messageId)) {
      throw failure('GMAIL_SEARCH_INVALID_REQUEST', 'Invalid Gmail message ID.');
    }
    const token = await getAccessToken();
    if (typeof token !== 'string' || !token.trim()) {
      throw failure('GMAIL_MCP_AUTH_REQUIRED', 'Gmail authorization is required.');
    }
    const url = `https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(messageId)}?format=full`;
    const response = await fetchImpl(url, {
      method: 'GET', headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
      redirect: 'error', signal: AbortSignal.timeout(30000),
    });
    if (!response.ok) {
      throw Object.assign(failure('GMAIL_SEARCH_HTTP_ERROR', 'Gmail message request failed.'), { status: response.status });
    }
    const message = parseResponse(await readResponse(response), response.headers.get('content-type') || '');
    if (!message || message.id !== messageId) {
      throw failure('GMAIL_ENGAGEMENT_INVALID_RESPONSE', 'Gmail returned an invalid message.');
    }
    const bodies = { 'text/html': '', 'text/plain': '' };
    const visit = (part, depth) => {
      if (!part || depth > 10) return;
      if (!part.filename && typeof part.body?.data === 'string' && Object.hasOwn(bodies, part.mimeType)) {
        bodies[part.mimeType] += Buffer.from(part.body.data, 'base64url').toString('utf8');
      }
      if (Array.isArray(part.parts)) part.parts.forEach((child) => visit(child, depth + 1));
    };
    visit(message.payload, 0);
    return { htmlBody: bodies['text/html'], plaintextBody: bodies['text/plain'] };
  }

  async function trashMessage(messageId) {
    if (typeof messageId !== 'string' || !/^[A-Za-z0-9_-]{1,256}$/.test(messageId)) {
      throw failure('GMAIL_TRASH_INVALID_REQUEST', 'Invalid Gmail message ID.');
    }
    const token = await getAccessToken();
    if (typeof token !== 'string' || !token.trim()) {
      throw failure('GMAIL_MCP_AUTH_REQUIRED', 'Gmail authorization is required.');
    }
    const response = await fetchImpl(
      `https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(messageId)}/trash`,
      { method: 'POST', headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
        redirect: 'error', signal: AbortSignal.timeout(30000) });
    if (!response.ok) {
      throw Object.assign(failure('GMAIL_TRASH_HTTP_ERROR', 'Gmail could not move the message to Trash.'),
        { status: response.status });
    }
    const message = parseResponse(await readResponse(response), response.headers.get('content-type') || '');
    if (!message || message.id !== messageId || !Array.isArray(message.labelIds) ||
        message.labelIds.some((label) => typeof label !== 'string') || !message.labelIds.includes('TRASH')) {
      throw failure('GMAIL_TRASH_INVALID_RESPONSE', 'Gmail did not confirm the message was moved to Trash.');
    }
    return { status: 'complete' };
  }

  return { callTool, searchMessages, getDraftMetadata, getMessageMetadata, getRawBodies, markRead, trashMessage };
}

module.exports = { createGmailMcpClient };
