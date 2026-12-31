'use strict';

const { createHash } = require('node:crypto');
const { extractGmailLinks } = require('./gmailLinkExtraction');

const PAGE_SIZE = 50;
const MAX_PAGES = 10;
const MAX_EXAMINED = 200;
const linkId = (url) => createHash('sha256').update(url).digest('hex');

function failure(code) {
  return Object.assign(new Error(code), { code });
}

const hostOf = (url) => { try { return new URL(url).hostname; } catch { return 'invalid'; } };

function createGmailEngagementActions({ createClient, executeLink, clock = () => new Date(), log }) {
  if (typeof createClient !== 'function' || typeof executeLink !== 'function' || typeof clock !== 'function') {
    throw new TypeError('Invalid Gmail engagement action dependencies.');
  }

  // Hostnames and status codes only: full URLs carry recipient tracking tokens.
  const trace = (event, details) => { try { log?.info?.('[gmail-engagement-link]', { event, ...details }); } catch { /* optional */ } };

  const errorDetails = (error) => ({
    code: typeof error?.code === 'string' ? error.code : 'UNKNOWN',
    ...Object.fromEntries(['status', 'googleStatus', 'rpcCode', 'categories']
      .filter((key) => error?.[key] !== undefined).map((key) => [key, error[key]])),
  });
  // Once the MCP server fails for a normal message, stop calling it for the rest of this client's work.
  const mcpUnavailable = new WeakSet();

  async function readContent(client, messageId) {
    const message = await readMessage(client, messageId, 'FULL_CONTENT');
    if (message.status !== 'complete' || typeof client.getRawBodies !== 'function') return message;
    try {
      const raw = await client.getRawBodies(messageId);
      if (!raw.htmlBody && !message.rest) return message;
      return { ...message, data: { ...message.data, ...raw } };
    } catch (error) {
      trace('raw_body_unavailable', errorDetails(error));
      if (message.rest) throw error;
      return message;
    }
  }

  async function read(client, name, args) {
    const result = await client.callTool(name, args);
    if (result?.resultType === 'input_required') return { status: 'approval_required' };
    if (result?.isError) throw Object.assign(failure('GMAIL_ENGAGEMENT_READ_FAILED'), { providerToolError: true });
    if (!result || result.resultType !== 'complete' || result.isError ||
        !result.structuredContent || typeof result.structuredContent !== 'object' ||
        Array.isArray(result.structuredContent)) throw failure('GMAIL_ENGAGEMENT_READ_FAILED');
    return { status: 'complete', data: result.structuredContent };
  }

  const usable = (data, messageId, requireDate) => data.id === messageId && Array.isArray(data.labelIds) &&
    data.labelIds.every((label) => typeof label === 'string') &&
    (!requireDate || (typeof data.date === 'string' && Number.isFinite(Date.parse(data.date))));

  // Gmail REST is the fallback when the MCP server cannot read a message.
  async function readViaRest(client, messageId, mcpError) {
    let data;
    try { data = await client.getMessageMetadata(messageId); } catch (error) {
      if (error?.status === 404) return { status: 'unsupported', gone: true };
      throw error;
    }
    if (data.labelIds.includes('DRAFT')) return { status: 'draft', data };
    if (!mcpUnavailable.has(client)) {
      mcpUnavailable.add(client);
      trace('mcp_read_fallback', errorDetails(mcpError));
    }
    return { status: 'complete', data, rest: true };
  }

  async function readMessage(client, messageId, messageFormat, { requireDate = false } = {}) {
    const hasRest = typeof client.getMessageMetadata === 'function';
    if (mcpUnavailable.has(client)) return readViaRest(client, messageId);
    try {
      const result = await read(client, 'get_message', { messageId, messageFormat });
      if (hasRest && result.status === 'complete' && !usable(result.data, messageId, requireDate)) {
        throw failure('GMAIL_ENGAGEMENT_INVALID_RESPONSE');
      }
      return result;
    } catch (error) {
      if (error?.code === 'GMAIL_REVIEW_EXPIRED') throw error;
      if (hasRest) return readViaRest(client, messageId, error);
      const couldBeDraft = error?.providerToolError ||
        (error?.code === 'GMAIL_MCP_HTTP_ERROR' && error.status === 400 && error.googleStatus === 'INVALID_ARGUMENT') ||
        (error?.code === 'GMAIL_MCP_RPC_ERROR' && error.rpcCode === -32602);
      if (!couldBeDraft) throw error;
      const draft = await client.getDraftMetadata(messageId);
      if (!draft) throw error;
      return { status: 'draft', data: draft };
    }
  }

  function eligible(message, cutoff, upperBound) {
    if (!message || typeof message.id !== 'string' || !message.id || message.id.length > 256 ||
        !Array.isArray(message.labelIds) || message.labelIds.some((label) => typeof label !== 'string')) {
      throw failure('GMAIL_ENGAGEMENT_INVALID_MESSAGE');
    }
    const time = typeof message.date === 'string' ? Date.parse(message.date) : NaN;
    if (!Number.isFinite(time)) throw failure('GMAIL_ENGAGEMENT_INVALID_MESSAGE');
    return !message.labelIds.includes('SPAM') && !message.labelIds.includes('TRASH') &&
      time >= cutoff && time <= upperBound;
  }

  async function listMessages({ ownerId, accountId, queryWindowHours, maxMessages, searchQuery = '', pageToken: initialPageToken,
    excludeMessageHashes, inboxOnly = false }) {
    if (typeof ownerId !== 'string' || !ownerId ||
        !Number.isInteger(queryWindowHours) || queryWindowHours < 0 || queryWindowHours > 720 ||
        !Number.isInteger(maxMessages) || maxMessages < 1 || maxMessages > 50 ||
        typeof searchQuery !== 'string' || searchQuery.length > 1024 || /[\r\n]/.test(searchQuery) ||
        typeof inboxOnly !== 'boolean' ||
        (excludeMessageHashes !== undefined && (!Array.isArray(excludeMessageHashes) ||
          excludeMessageHashes.length > 1500 || excludeMessageHashes.some((value) =>
            typeof value !== 'string' || !/^[0-9a-f]{64}$/.test(value)))) ||
        (initialPageToken !== undefined && (typeof initialPageToken !== 'string' || !initialPageToken || initialPageToken.length > 4096))) {
      throw failure('GMAIL_ENGAGEMENT_INVALID_REQUEST');
    }
    const current = clock().getTime();
    if (!Number.isFinite(current)) throw failure('GMAIL_ENGAGEMENT_INVALID_TIME');
    const cutoff = queryWindowHours === 0 ? -Infinity : current - queryWindowHours * 3600000;
    const client = await createClient(ownerId, accountId);
    const messages = [];
    const seenMessages = new Set();
    const excluded = new Set(excludeMessageHashes || []);
    const seenPages = new Set(initialPageToken ? [initialPageToken] : []);
    let examined = 0;
    let pageToken = initialPageToken;
    let incomplete = false;
    const maxPages = excludeMessageHashes === undefined ? MAX_PAGES : 25;
    for (let page = 0; page < maxPages && messages.length < maxMessages; page++) {
      const args = {
        query: searchQuery.trim(), pageSize: excludeMessageHashes === undefined
          ? Math.min(PAGE_SIZE, maxMessages - messages.length, MAX_EXAMINED - examined) : 100,
        ...(inboxOnly ? { inboxOnly: true } : {}),
        ...(pageToken ? { pageToken } : {}),
      };
      const result = await client.searchMessages(args);
      if (!result || typeof result !== 'object' || Array.isArray(result)) throw failure('GMAIL_ENGAGEMENT_INVALID_RESPONSE');
      const { messages: ids = [], nextPageToken } = result;
      if (!Array.isArray(ids) || ids.length > args.pageSize ||
          (nextPageToken !== undefined && (typeof nextPageToken !== 'string' || !nextPageToken || nextPageToken.length > 4096))) {
        throw failure('GMAIL_ENGAGEMENT_INVALID_RESPONSE');
      }
      for (const item of ids) {
        if (!item || typeof item.id !== 'string' || !item.id || item.id.length > 256) {
          throw failure('GMAIL_ENGAGEMENT_INVALID_RESPONSE');
        }
        if (seenMessages.has(item.id)) continue;
        seenMessages.add(item.id);
        if (excluded.has(linkId(item.id))) continue;
        if (++examined > MAX_EXAMINED) return { status: 'complete', messages, incomplete: true };
        const individual = await readMessage(client, item.id, 'MINIMAL', { requireDate: true });
        // Deleted between the search and the read.
        if (individual.gone) continue;
        if (!['complete', 'draft'].includes(individual.status)) return individual;
        if (individual.data.id !== item.id) throw failure('GMAIL_ENGAGEMENT_INVALID_RESPONSE');
        const metadata = individual.data;
        if (metadata.omittedContent) incomplete = true;
        if (eligible(metadata, cutoff, current) && (!inboxOnly || metadata.labelIds.includes('INBOX'))) {
          messages.push({
            id: metadata.id,
            subject: typeof metadata.subject === 'string' ? metadata.subject : '',
            sender: typeof metadata.sender === 'string' ? metadata.sender : '',
            date: metadata.date,
            ...(typeof metadata.toRecipients?.[0] === 'string' ? { recipient: metadata.toRecipients[0] } : {}),
          });
          if (messages.length === maxMessages) {
            if (nextPageToken && seenPages.has(nextPageToken)) throw failure('GMAIL_ENGAGEMENT_INVALID_RESPONSE');
            return { status: 'complete', messages, incomplete, ...(nextPageToken ? { nextPageToken } : {}) };
          }
        }
      }
      if (!nextPageToken) return { status: 'complete', messages, incomplete };
      if (seenPages.has(nextPageToken)) throw failure('GMAIL_ENGAGEMENT_INVALID_RESPONSE');
      seenPages.add(nextPageToken);
      pageToken = nextPageToken;
      if (examined >= MAX_EXAMINED) return { status: 'complete', messages, incomplete: true, nextPageToken };
    }
    return { status: 'complete', messages, incomplete: true, ...(pageToken ? { nextPageToken: pageToken } : {}) };
  }

  // Loading the images is what registers an email open, including the tracking pixel.
  async function open({ ownerId, accountId, messageId }) {
    if (typeof ownerId !== 'string' || !ownerId || typeof messageId !== 'string' ||
        !messageId || messageId.length > 256) {
      throw failure('GMAIL_ENGAGEMENT_INVALID_REQUEST');
    }
    const client = await createClient(ownerId, accountId);
    const message = await readContent(client, messageId);
    if (message.status === 'draft') return { status: 'unsupported' };
    if (message.status !== 'complete') return message;
    const data = message.data;
    if (data.id !== messageId || !Array.isArray(data.labelIds) || !data.labelIds.includes('INBOX') ||
        data.labelIds.includes('SPAM') || data.labelIds.includes('TRASH')) return { status: 'unsupported' };
    const { images, links, diagnostics } = extractGmailLinks(data, { includeImages: true });
    const results = await Promise.allSettled(images.map(async (url) => executeLink(url, { kind: 'open' })));
    trace('open', {
      images: images.map((url, index) => `${hostOf(url)}:${results[index].value?.statusCode ??
        results[index].reason?.code ?? 'failed'}`),
      linkHosts: [...new Set(links.map((link) => hostOf(link.url)))],
      invalidLinks: diagnostics.invalidLinks,
      truncated: diagnostics.truncated,
    });
    return { status: 'complete', images: images.length };
  }

  async function candidates({ ownerId, accountId, messageId }) {
    if (typeof ownerId !== 'string' || !ownerId || typeof messageId !== 'string' ||
        !messageId || messageId.length > 256) {
      throw failure('GMAIL_ENGAGEMENT_INVALID_REQUEST');
    }
    const client = await createClient(ownerId, accountId);
    const message = await readContent(client, messageId);
    if (message.status === 'draft') return { status: 'unsupported' };
    if (message.status !== 'complete') return message;
    const data = message.data;
    if (data.id !== messageId || !Array.isArray(data.labelIds) ||
        data.labelIds.some((label) => typeof label !== 'string')) throw failure('GMAIL_ENGAGEMENT_INVALID_RESPONSE');
    if (!data.labelIds.includes('INBOX') || data.labelIds.includes('SPAM') ||
        data.labelIds.includes('TRASH')) return { status: 'unsupported' };
    const extracted = extractGmailLinks(data, { includeLabels: true });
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
    const message = await readContent(client, messageId);
    if (message.status === 'draft') return { status: 'unsupported' };
    if (message.status !== 'complete') return message;
    const data = message.data;
    if (data.id !== messageId || !Array.isArray(data.labelIds) ||
        data.labelIds.some((label) => typeof label !== 'string')) throw failure('GMAIL_ENGAGEMENT_INVALID_RESPONSE');
    if (!data.labelIds.includes('INBOX') || data.labelIds.includes('SPAM') ||
        data.labelIds.includes('TRASH')) return { status: 'unsupported' };
    const extracted = extractGmailLinks(data);
    const link = extracted.links.find((candidate) => candidate.kind === kind && linkId(candidate.url) === id);
    if (!link) return { status: 'unsupported' };
    const response = await executeLink(link.url, { kind });
    trace(kind, { host: hostOf(link.url), statusCode: response?.statusCode, redirects: response?.redirectCount });
    if (!response || !Number.isInteger(response.statusCode) ||
        response.statusCode < 100 || response.statusCode > 599) return { status: 'unknown' };
    if (response.stoppedAtRedirect !== undefined) {
      if (response.stoppedAtRedirect !== true || response.redirectCount !== 0 || response.responseBytes !== 0 ||
          ![301, 302, 303, 307, 308].includes(response.statusCode)) return { status: 'unknown' };
      return { status: kind === 'click' ? 'http_redirect' : 'http_non_2xx' };
    }
    return { status: response.statusCode >= 200 && response.statusCode < 300 ? 'http_2xx' : 'http_non_2xx' };
  }

  async function markAsRead({ ownerId, accountId, messageId }) {
    if (typeof ownerId !== 'string' || !ownerId || typeof messageId !== 'string' ||
        !messageId || messageId.length > 256) throw failure('GMAIL_ENGAGEMENT_INVALID_REQUEST');
    const client = await createClient(ownerId, accountId);
    const message = await readMessage(client, messageId, 'MINIMAL');
    if (message.status === 'draft') return { status: 'unsupported' };
    if (message.status !== 'complete') return message;
    const data = message.data;
    if (data.id !== messageId || !Array.isArray(data.labelIds) ||
        data.labelIds.some((label) => typeof label !== 'string')) throw failure('GMAIL_ENGAGEMENT_INVALID_RESPONSE');
    if (!data.labelIds.includes('INBOX') || data.labelIds.includes('SPAM') || data.labelIds.includes('TRASH')) {
      return { status: 'unsupported' };
    }
    if (!data.labelIds.includes('UNREAD')) return { status: 'complete' };
    if (message.rest && typeof client.markRead === 'function') return client.markRead(messageId);
    let result;
    try {
      result = await client.callTool('update_message_labels', { messageId, removeLabelIds: ['UNREAD'] });
    } catch (error) {
      if (error?.code === 'GMAIL_REVIEW_EXPIRED' || typeof client.markRead !== 'function') throw error;
      trace('mcp_mark_read_fallback', errorDetails(error));
      return client.markRead(messageId);
    }
    if (result?.isError && typeof client.markRead === 'function') {
      trace('mcp_mark_read_fallback', { code: 'MCP_TOOL_ERROR' });
      return client.markRead(messageId);
    }
    if (result?.resultType === 'input_required') return { status: 'approval_required' };
    const updated = result?.structuredContent;
    const confirmed = result?.resultType === 'complete' &&
      (result.isError === undefined || result.isError === false) &&
      updated && typeof updated === 'object' && !Array.isArray(updated) &&
      updated.messageId === messageId && Array.isArray(updated.labelIds) &&
      updated.labelIds.every((label) => typeof label === 'string' && label.length > 0) &&
      !updated.labelIds.includes('UNREAD');
    return { status: confirmed ? 'complete' : 'unknown' };
  }

  async function trashProcessed({ ownerId, accountId, messageId }) {
    if (typeof ownerId !== 'string' || !ownerId || typeof messageId !== 'string' ||
        !/^[A-Za-z0-9_-]{1,256}$/.test(messageId)) throw failure('GMAIL_ENGAGEMENT_INVALID_REQUEST');
    const client = await createClient(ownerId, accountId);
    const message = await readMessage(client, messageId, 'MINIMAL');
    if (message.status === 'draft') return { status: 'unsupported' };
    if (message.status !== 'complete') return message;
    const data = message.data;
    if (data.id !== messageId || !Array.isArray(data.labelIds) ||
        data.labelIds.some((label) => typeof label !== 'string')) throw failure('GMAIL_ENGAGEMENT_INVALID_RESPONSE');
    if (!data.labelIds.includes('INBOX') || data.labelIds.includes('SPAM') || data.labelIds.includes('TRASH')) {
      return { status: 'unsupported' };
    }
    return client.trashMessage(messageId);
  }

  return { listMessages, candidates, open, execute, markAsRead, trashProcessed };
}

module.exports = { createGmailEngagementActions };
