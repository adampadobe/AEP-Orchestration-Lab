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

  return { callTool };
}

module.exports = { createGmailMcpClient };
