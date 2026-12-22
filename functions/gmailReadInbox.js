'use strict';

const MAX_THREADS = 10;
const MAX_MESSAGES = 200;
const MAX_RECIPIENTS = 200;

function failure(code, message) {
  return Object.assign(new Error(message), { code });
}

function isReadInboxMessage(message) {
  if (!message || typeof message.id !== 'string' || !message.id ||
      (message.labelIds !== undefined &&
        (!Array.isArray(message.labelIds) || message.labelIds.some((label) => typeof label !== 'string')))) {
    throw failure('GMAIL_READ_INVALID_RESPONSE', 'Gmail returned an invalid message.');
  }
  const labels = message.labelIds || [];
  return labels.includes('INBOX') && !labels.includes('UNREAD');
}

function recipients(message, key) {
  const value = message[key];
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > MAX_RECIPIENTS ||
      value.some((address) => typeof address !== 'string' || !address.trim() || address.length > 320)) {
    throw failure('GMAIL_READ_INVALID_RESPONSE', 'Gmail returned invalid recipient metadata.');
  }
  return value;
}

async function callReadTool(client, name, args) {
  const result = await client.callTool(name, args);
  if (result && result.resultType === 'input_required') {
    return { approval: { name, arguments: args, result } };
  }
  if (!result || result.resultType !== 'complete' || result.isError) {
    throw failure('GMAIL_READ_FAILED', 'Gmail could not complete the inbox read.');
  }
  const data = result.structuredContent;
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw failure('GMAIL_READ_INVALID_RESPONSE', 'Gmail returned an invalid inbox response.');
  }
  return { data };
}

async function listReadInboxPage(client, pageToken) {
  if (!client || typeof client.callTool !== 'function' ||
      (pageToken !== undefined && (typeof pageToken !== 'string' || !pageToken || pageToken.length > 4096))) {
    throw failure('GMAIL_READ_INVALID_REQUEST', 'Invalid inbox review request.');
  }
  const searchArgs = { query: 'in:inbox is:read', pageSize: MAX_THREADS, view: 'THREAD_VIEW_IDS_ONLY' };
  if (pageToken !== undefined) searchArgs.pageToken = pageToken;
  const search = await callReadTool(client, 'search_threads', searchArgs);
  if (search.approval) return { status: 'approval_required', approval: search.approval };

  const { threads = [], nextPageToken, omittedContent } = search.data;
  if (!Array.isArray(threads) || threads.length > MAX_THREADS ||
      (nextPageToken !== undefined && (typeof nextPageToken !== 'string' || nextPageToken.length > 4096))) {
    throw failure('GMAIL_READ_INVALID_RESPONSE', 'Gmail returned an invalid thread list.');
  }

  const messages = [];
  const seen = new Set();
  let examined = 0;
  let incompleteThreads = false;
  for (const thread of threads) {
    if (!thread || typeof thread.id !== 'string' || !thread.id) {
      throw failure('GMAIL_READ_INVALID_RESPONSE', 'Gmail returned an invalid thread.');
    }
    const response = await callReadTool(client, 'get_thread', {
      threadId: thread.id,
      messageFormat: 'MINIMAL',
    });
    if (response.approval) return { status: 'approval_required', approval: response.approval };
    const threadMessages = response.data.messages === undefined ? [] : response.data.messages;
    if (!Array.isArray(threadMessages)) {
      throw failure('GMAIL_READ_INVALID_RESPONSE', 'Gmail returned an invalid message list.');
    }
    examined += threadMessages.length;
    if (examined > MAX_MESSAGES) {
      throw failure('GMAIL_READ_LIMIT_EXCEEDED', 'The inbox review page contains too many messages.');
    }
    if (response.data.omittedContent ||
        (Number.isInteger(response.data.messageCount) && response.data.messageCount > threadMessages.length)) {
      incompleteThreads = true;
    }
    for (const message of threadMessages) {
      if (!message || typeof message.id !== 'string' || !message.id || message.id.length > 256) {
        throw failure('GMAIL_READ_INVALID_RESPONSE', 'Gmail returned an invalid message.');
      }
      if (seen.has(message.id)) continue;
      seen.add(message.id);
      const individual = await callReadTool(client, 'get_message', {
        messageId: message.id,
        messageFormat: 'METADATA_ONLY',
      });
      if (individual.approval) return { status: 'approval_required', approval: individual.approval };
      if (individual.data.id !== message.id) {
        throw failure('GMAIL_READ_INVALID_RESPONSE', 'Gmail returned an unexpected message.');
      }
      if (!isReadInboxMessage(individual.data)) continue;
      messages.push({
        id: message.id,
        threadId: thread.id,
        subject: typeof message.subject === 'string' ? message.subject : '',
        sender: typeof individual.data.sender === 'string' ? individual.data.sender : '',
        date: typeof individual.data.date === 'string' ? individual.data.date : '',
        toRecipients: recipients(individual.data, 'toRecipients'),
        ccRecipients: recipients(individual.data, 'ccRecipients'),
        bccRecipients: recipients(individual.data, 'bccRecipients'),
      });
    }
  }
  return {
    status: 'complete',
    messages,
    nextPageToken: nextPageToken || null,
    incomplete: incompleteThreads || Boolean(omittedContent),
  };
}

async function verifyReadInboxMessage(client, messageId) {
  if (!client || typeof client.callTool !== 'function' ||
      typeof messageId !== 'string' || !messageId || messageId.length > 256) {
    throw failure('GMAIL_READ_INVALID_REQUEST', 'Invalid message review request.');
  }
  const args = { messageId, messageFormat: 'METADATA_ONLY' };
  const response = await callReadTool(client, 'get_message', args);
  if (response.approval) return { status: 'approval_required', approval: response.approval };
  if (response.data.id !== messageId) {
    throw failure('GMAIL_READ_INVALID_RESPONSE', 'Gmail returned an unexpected message.');
  }
  return { status: 'complete', eligible: isReadInboxMessage(response.data) };
}

module.exports = { listReadInboxPage, verifyReadInboxMessage };
