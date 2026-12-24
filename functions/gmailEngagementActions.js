'use strict';

const { createHash } = require('node:crypto');
const { extractGmailLinks } = require('./gmailLinkExtraction');

const PAGE_SIZE = 10;
const MAX_PAGES = 10;
const MAX_MESSAGES_PER_THREAD = 200;
const MAX_EXAMINED = 200;
const SENDER_DOMAIN = 'demoemea-ajo.dev.cjmadobe.com';
const linkId = (url) => createHash('sha256').update(url).digest('hex');

function candidateSender(sender) {
  if (typeof sender !== 'string' || sender.length > 512 || /[\r\n]/.test(sender)) return false;
  const value = sender.trim();
  const match = /^(?:[^<>]*<)?([a-z0-9.!#$%&'*+/=?^_`{|}~-]+)@([a-z0-9.-]+)>?$/i.exec(value);
  if (!match || (value.includes('<') !== value.endsWith('>'))) return false;
  return match[2].toLowerCase() === SENDER_DOMAIN;
}

function failure(code) {
  return Object.assign(new Error(code), { code });
}

function createGmailEngagementActions({ createClient, executeLink, clock = () => new Date() }) {
  if (typeof createClient !== 'function' || typeof executeLink !== 'function' || typeof clock !== 'function') {
    throw new TypeError('Invalid Gmail engagement action dependencies.');
  }

  async function read(client, name, args) {
    const result = await client.callTool(name, args);
    if (result?.resultType === 'input_required') return { status: 'approval_required' };
    if (!result || result.resultType !== 'complete' || result.isError ||
        !result.structuredContent || typeof result.structuredContent !== 'object' ||
        Array.isArray(result.structuredContent)) throw failure('GMAIL_ENGAGEMENT_READ_FAILED');
    return { status: 'complete', data: result.structuredContent };
  }

  function eligible(message, cutoff, upperBound) {
    if (!message || typeof message.id !== 'string' || !message.id || message.id.length > 256 ||
        !Array.isArray(message.labelIds) || message.labelIds.some((label) => typeof label !== 'string')) {
      throw failure('GMAIL_ENGAGEMENT_INVALID_MESSAGE');
    }
    const time = typeof message.date === 'string' ? Date.parse(message.date) : NaN;
    if (!Number.isFinite(time)) throw failure('GMAIL_ENGAGEMENT_INVALID_MESSAGE');
    return message.labelIds.includes('INBOX') && time >= cutoff && time <= upperBound;
  }

  async function listMessages({ ownerId, accountId, queryWindowHours, maxMessages }) {
    if (typeof ownerId !== 'string' || !ownerId ||
        !Number.isInteger(queryWindowHours) || queryWindowHours < 1 || queryWindowHours > 168 ||
        !Number.isInteger(maxMessages) || maxMessages < 1 || maxMessages > 50) {
      throw failure('GMAIL_ENGAGEMENT_INVALID_REQUEST');
    }
    const current = clock().getTime();
    if (!Number.isFinite(current)) throw failure('GMAIL_ENGAGEMENT_INVALID_TIME');
    const cutoff = current - queryWindowHours * 3600000;
    const client = await createClient(ownerId, accountId);
    const messages = [];
    const seenMessages = new Set();
    const seenPages = new Set();
    let examined = 0;
    let pageToken;
    let incomplete = false;
    for (let page = 0; page < MAX_PAGES && messages.length < maxMessages; page++) {
      const args = {
        query: `in:inbox from:${SENDER_DOMAIN} newer_than:${Math.ceil(queryWindowHours / 24)}d`,
        pageSize: PAGE_SIZE, view: 'THREAD_VIEW_IDS_ONLY',
        ...(pageToken ? { pageToken } : {}),
      };
      const result = await read(client, 'search_threads', args);
      if (result.status !== 'complete') return result;
      const { threads = [], nextPageToken, omittedContent } = result.data;
      if (!Array.isArray(threads) || threads.length > PAGE_SIZE ||
          (nextPageToken !== undefined && (typeof nextPageToken !== 'string' || nextPageToken.length > 4096))) {
        throw failure('GMAIL_ENGAGEMENT_INVALID_RESPONSE');
      }
      if (omittedContent) incomplete = true;
      for (const thread of threads) {
        if (!thread || typeof thread.id !== 'string' || !thread.id || thread.id.length > 256) {
          throw failure('GMAIL_ENGAGEMENT_INVALID_RESPONSE');
        }
        const detail = await read(client, 'get_thread', { threadId: thread.id, messageFormat: 'MINIMAL' });
        if (detail.status !== 'complete') return detail;
        const items = detail.data.messages === undefined ? [] : detail.data.messages;
        if (!Array.isArray(items) || items.length > MAX_MESSAGES_PER_THREAD) {
          throw failure('GMAIL_ENGAGEMENT_INVALID_RESPONSE');
        }
        if (detail.data.omittedContent ||
            (Number.isInteger(detail.data.messageCount) && detail.data.messageCount > items.length)) incomplete = true;
        for (const message of items) {
          if (!message || typeof message.id !== 'string' || !message.id || message.id.length > 256) {
            throw failure('GMAIL_ENGAGEMENT_INVALID_MESSAGE');
          }
          if (seenMessages.has(message.id)) continue;
          seenMessages.add(message.id);
          if (++examined > MAX_EXAMINED) return { status: 'complete', messages, incomplete: true };
          const individual = await read(client, 'get_message', { messageId: message.id, messageFormat: 'METADATA_ONLY' });
          if (individual.status !== 'complete') return individual;
          if (individual.data.id !== message.id) throw failure('GMAIL_ENGAGEMENT_INVALID_RESPONSE');
          const metadata = individual.data;
          if (eligible(metadata, cutoff, current) && candidateSender(metadata.sender)) {
            messages.push({
              id: metadata.id,
              subject: typeof message.subject === 'string' ? message.subject : '',
              sender: typeof metadata.sender === 'string' ? metadata.sender : '',
              date: metadata.date,
            });
            if (messages.length === maxMessages) return { status: 'complete', messages, incomplete };
          }
        }
        if (messages.length === maxMessages) break;
      }
      if (!nextPageToken) return { status: 'complete', messages, incomplete };
      if (seenPages.has(nextPageToken)) throw failure('GMAIL_ENGAGEMENT_INVALID_RESPONSE');
      seenPages.add(nextPageToken);
      pageToken = nextPageToken;
    }
    return { status: 'complete', messages, incomplete: true };
  }

  async function candidates({ ownerId, accountId, messageId }) {
    if (typeof ownerId !== 'string' || !ownerId || typeof messageId !== 'string' ||
        !messageId || messageId.length > 256) {
      throw failure('GMAIL_ENGAGEMENT_INVALID_REQUEST');
    }
    const client = await createClient(ownerId, accountId);
    const message = await read(client, 'get_message', { messageId, messageFormat: 'FULL_CONTENT' });
    if (message.status !== 'complete') return message;
    const data = message.data;
    if (data.id !== messageId || !Array.isArray(data.labelIds) ||
        data.labelIds.some((label) => typeof label !== 'string')) throw failure('GMAIL_ENGAGEMENT_INVALID_RESPONSE');
    if (!data.labelIds.includes('INBOX') || !candidateSender(data.sender)) return { status: 'unsupported' };
    if (data.omittedContent) throw failure('GMAIL_ENGAGEMENT_INCOMPLETE_LINKS');
    const extracted = extractGmailLinks(data, { includeLabels: true });
    if (extracted.diagnostics.truncated) throw failure('GMAIL_ENGAGEMENT_INCOMPLETE_LINKS');
    return { status: 'complete', links: extracted.links.map((link) =>
      ({ kind: link.kind, id: linkId(link.url), label: link.label })) };
  }

  async function execute({ ownerId, accountId, messageId, kind, id }) {
    if (typeof ownerId !== 'string' || !ownerId || typeof messageId !== 'string' ||
        !messageId || messageId.length > 256 || !['click', 'unsubscribe'].includes(kind) ||
        typeof id !== 'string' || !/^[0-9a-f]{64}$/.test(id)) {
      throw failure('GMAIL_ENGAGEMENT_INVALID_REQUEST');
    }
    const client = await createClient(ownerId, accountId);
    const message = await read(client, 'get_message', { messageId, messageFormat: 'FULL_CONTENT' });
    if (message.status !== 'complete') return message;
    const data = message.data;
    if (data.id !== messageId || !Array.isArray(data.labelIds) ||
        data.labelIds.some((label) => typeof label !== 'string')) throw failure('GMAIL_ENGAGEMENT_INVALID_RESPONSE');
    if (!data.labelIds.includes('INBOX') || !candidateSender(data.sender)) return { status: 'unsupported' };
    if (data.omittedContent) throw failure('GMAIL_ENGAGEMENT_INCOMPLETE_LINKS');
    const extracted = extractGmailLinks(data);
    if (extracted.diagnostics.truncated) throw failure('GMAIL_ENGAGEMENT_INCOMPLETE_LINKS');
    const link = extracted.links.find((candidate) => candidate.kind === kind && linkId(candidate.url) === id);
    if (!link) return { status: 'unsupported' };
    const response = await executeLink(link.url, { kind });
    if (!response || !Number.isInteger(response.statusCode) ||
        response.statusCode < 100 || response.statusCode > 599) return { status: 'unknown' };
    if (response.stoppedAtRedirect !== undefined) {
      if (response.stoppedAtRedirect !== true || response.redirectCount !== 0 || response.responseBytes !== 0 ||
          ![301, 302, 303, 307, 308].includes(response.statusCode)) return { status: 'unknown' };
      return { status: kind === 'click' ? 'http_redirect' : 'http_non_2xx' };
    }
    return { status: response.statusCode >= 200 && response.statusCode < 300 ? 'http_2xx' : 'http_non_2xx' };
  }

  return { listMessages, candidates, execute };
}

module.exports = { createGmailEngagementActions };
