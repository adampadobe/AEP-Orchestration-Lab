'use strict';

const { randomBytes } = require('node:crypto');
const { listReadInboxPage, verifyReadInboxMessage } = require('./gmailReadInbox');

const TTL_MS = 10 * 60 * 1000;
const PAGE_DEADLINE_MS = 75 * 1000;

function failure(code, message) {
  return Object.assign(new Error(message), { code });
}

function createGmailReviewService({ client, store, now = Date.now, logger, ttlMs = TTL_MS,
  pageDeadlineMs = PAGE_DEADLINE_MS } = {}) {
  if (!client || typeof client.callTool !== 'function' || typeof now !== 'function' ||
      !store || typeof store.create !== 'function' || typeof store.run !== 'function' ||
      !Number.isInteger(ttlMs) || ttlMs < 1 || ttlMs > TTL_MS ||
      !Number.isInteger(pageDeadlineMs) || pageDeadlineMs < 1 || pageDeadlineMs > PAGE_DEADLINE_MS) {
    throw new TypeError('Invalid Gmail review dependencies.');
  }
  const id = () => randomBytes(32).toString('base64url');
  const diagnostic = (stage, outcome) => {
    try { if (typeof logger === 'function') logger({ component: 'gmail_review', stage, outcome }); } catch { /* diagnostics must not change behavior */ }
  };
  function principal(ownerId, accountId) {
    if (typeof ownerId !== 'string' || !ownerId || ownerId.length > 256 ||
        typeof accountId !== 'string' || !accountId || accountId.length > 256) {
      throw failure('GMAIL_REVIEW_INVALID_REQUEST', 'Invalid review identity.');
    }
  }
  function ensureFresh(s) {
    if (now() >= s.expiresAt) {
      throw failure('GMAIL_REVIEW_EXPIRED', 'Review is unavailable or expired.');
    }
  }
  function challenge(s, name, args, result, phase) {
    const entry = result?.inputRequests?.approval_choice;
    const choices = entry?.params?.requestedSchema?.properties?.approval_choice?.enum;
    if (typeof result?.requestState !== 'string' || !result.requestState ||
        entry?.method !== 'elicitation/create' || entry?.params?.mode !== 'form' ||
        !Array.isArray(choices) || !choices.length || choices.some((v) => typeof v !== 'string') ||
        Object.keys(result.inputRequests).length !== 1 ||
        (name === 'trash_message' && (choices.length !== 2 ||
          !choices.includes('ALLOW_ONCE') || !choices.includes('DENY_ONCE')))) {
      throw failure('GMAIL_REVIEW_INVALID_CHALLENGE', 'Gmail returned an unsupported approval request.');
    }
    s.pending = { name, args: structuredClone(args),
      result: structuredClone({ requestState: result.requestState, inputRequests: result.inputRequests }),
      phase, approvalId: id() };
    diagnostic(phase, 'approval_required');
    return { status: 'approval_required', reviewId: s.id, approvalId: s.pending.approvalId,
      tool: name, inputRequests: structuredClone(result.inputRequests) };
  }
  function validateAnswer(pending, inputResponses) {
    const response = inputResponses?.approval_choice;
    const choices = pending.result.inputRequests.approval_choice.params.requestedSchema.properties.approval_choice.enum;
    if (!inputResponses || Object.keys(inputResponses).length !== 1 || !response ||
        typeof response !== 'object' || Array.isArray(response)) {
      throw failure('GMAIL_REVIEW_INVALID_RESPONSE', 'Invalid approval response.');
    }
    if (response.action === 'cancel' || response.action === 'decline') {
      if (Object.keys(response).length !== 1) throw failure('GMAIL_REVIEW_INVALID_RESPONSE', 'Invalid approval response.');
      return false;
    }
    if (response.action !== 'accept' || Object.keys(response).length !== 2 ||
        !response.content || Object.keys(response.content).length !== 1 ||
        !choices.includes(response.content.approval_choice)) {
      throw failure('GMAIL_REVIEW_INVALID_RESPONSE', 'Invalid approval response.');
    }
    return response.content.approval_choice !== 'DENY_ONCE';
  }
  async function locked(s, work) {
    try {
      return await work();
    } catch (error) {
      s.destroyed = true;
      diagnostic('operation', 'failed');
      const safeCodes = new Set([
        'GMAIL_REVIEW_EXPIRED', 'GMAIL_REVIEW_CHANGED', 'GMAIL_REVIEW_INVALID_CHALLENGE',
        'GMAIL_READ_INVALID_REQUEST', 'GMAIL_READ_FAILED', 'GMAIL_READ_INVALID_RESPONSE',
        'GMAIL_READ_LIMIT_EXCEEDED', 'GMAIL_REVIEW_DEADLINE',
      ]);
      throw failure(safeCodes.has(error?.code) ? error.code : 'GMAIL_REVIEW_FAILED',
        'Gmail review could not be completed.');
    }
  }
  function cacheResult(name, result) {
    const data = result?.structuredContent;
    if (!data || typeof data !== 'object' || Array.isArray(data)) return result;
    let selected;
    if (name === 'search_threads') {
      selected = { threads: Array.isArray(data.threads) ? data.threads.map((t) => t && { id: t.id }) : data.threads,
        nextPageToken: data.nextPageToken, omittedContent: Boolean(data.omittedContent) };
    } else if (name === 'get_thread') {
      selected = { messages: Array.isArray(data.messages) ? data.messages.map((m) => m && { id: m.id, subject: m.subject }) : data.messages,
        messageCount: data.messageCount, omittedContent: Boolean(data.omittedContent) };
    } else {
      selected = { id: data.id, labelIds: data.labelIds, subject: data.subject, sender: data.sender, date: data.date };
    }
    return { resultType: result.resultType, isError: result.isError, structuredContent: selected };
  }
  async function page(s, continuation) {
    let position = 0;
    const deadline = Date.now() + pageDeadlineMs;
    const replay = {
      async callTool(name, args) {
        ensureFresh(s);
        const index = position++;
        if (index < s.cache.length) {
          const item = s.cache[index];
          if (item.name !== name || JSON.stringify(item.args) !== JSON.stringify(args)) {
            throw failure('GMAIL_REVIEW_CHANGED', 'Review state changed.');
          }
          return structuredClone(item.result);
        }
        const remaining = deadline - Date.now();
        if (remaining <= 0) throw failure('GMAIL_REVIEW_DEADLINE', 'Inbox review took too long.');
        let timer;
        const timeout = new Promise((resolve, reject) => {
          timer = setTimeout(() => reject(failure('GMAIL_REVIEW_DEADLINE', 'Inbox review took too long.')), remaining);
        });
        let next;
        try {
          let operation;
          if (continuation) {
            const { pending, inputResponses } = continuation;
            if (name !== pending.name || JSON.stringify(args) !== JSON.stringify(pending.args)) {
              throw failure('GMAIL_REVIEW_CHANGED', 'Review state changed.');
            }
            operation = client.callTool(name, args, { requestState: pending.result.requestState, inputResponses });
            continuation = null;
          } else {
            operation = client.callTool(name, args);
          }
          next = await Promise.race([operation, timeout]);
        } finally {
          clearTimeout(timer);
        }
        if (next?.resultType !== 'input_required') s.cache.push({ name, args: structuredClone(args), result: structuredClone(cacheResult(name, next)) });
        return next;
      },
    };
    const result = await listReadInboxPage(replay, s.pageToken);
    if (result.status === 'approval_required') {
      const { name, arguments: args, result: challengeResult } = result.approval;
      return challenge(s, name, args, challengeResult, 'page');
    }
    s.cache = [];
    s.allowed = result.messages.map((m) => m.id);
    s.phase = 'ready';
    diagnostic('page', result.incomplete ? 'incomplete' : 'complete');
    return { ...result, reviewId: s.id };
  }
  async function recheck(s, phase, continuation) {
    ensureFresh(s);
    const checkedClient = continuation ? {
      callTool: (name, args) => {
        const p = continuation.pending;
        if (name !== p.name || JSON.stringify(args) !== JSON.stringify(p.args)) {
          throw failure('GMAIL_REVIEW_CHANGED', 'Review state changed.');
        }
        return client.callTool(name, args, { requestState: p.result.requestState, inputResponses: continuation.inputResponses });
      },
    } : client;
    const result = await verifyReadInboxMessage(checkedClient, s.messageId);
    ensureFresh(s);
    if (result.status === 'approval_required') {
      const { name, arguments: args, result: c } = result.approval;
      return challenge(s, name, args, c, phase);
    }
    if (!result.eligible) {
      s.allowed = s.allowed.filter((id) => id !== s.messageId);
      s.phase = 'ready';
      s.trashContinuation = null;
      diagnostic('trash', 'no_longer_eligible');
      return { status: 'no_longer_eligible', reviewId: s.id };
    }
    return phase === 'before_trash' ? initiateTrash(s) : finishTrash(s);
  }
  async function initiateTrash(s) {
    ensureFresh(s);
    const args = { messageId: s.messageId };
    s.allowed = s.allowed.filter((id) => id !== s.messageId);
    let result;
    try {
      result = await client.callTool('trash_message', args);
    } catch {
      s.phase = 'ready';
      diagnostic('trash', 'unknown');
      return { status: 'unknown', reviewId: s.id };
    }
    if (result?.resultType === 'input_required') return challenge(s, 'trash_message', args, result, 'trash');
    s.phase = 'ready';
    const outcome = result?.resultType === 'complete' ? (result.isError ? 'blocked' : 'trashed') : 'unknown';
    diagnostic('trash', outcome);
    return { status: outcome, reviewId: s.id };
  }
  async function finishTrash(s) {
    ensureFresh(s);
    const { pending, inputResponses } = s.trashContinuation;
    s.trashContinuation = null;
    // Remove before sending: a timeout or crash cannot cause an automatic retry.
    s.allowed = s.allowed.filter((id) => id !== s.messageId);
    s.phase = 'ready';
    let result;
    try {
      result = await client.callTool(pending.name, pending.args, {
        requestState: pending.result.requestState, inputResponses,
      });
    } catch {
      diagnostic('trash', 'unknown');
      return { status: 'unknown', reviewId: s.id };
    }
    if (result?.resultType === 'input_required') return challenge(s, pending.name, pending.args, result, 'trash');
    if (result?.resultType !== 'complete') {
      diagnostic('trash', 'unknown');
      return { status: 'unknown', reviewId: s.id };
    }
    diagnostic('trash', result.isError ? 'blocked' : 'completed');
    return { status: result.isError ? 'blocked' : 'trashed', reviewId: s.id };
  }
  async function startPage({ ownerId, accountId, pageToken } = {}) {
    principal(ownerId, accountId);
    const s = { id: id(), ownerId, accountId, expiresAt: now() + ttlMs, pageToken, cache: [], phase: 'page' };
    await store.create(s);
    return store.run({ ownerId, accountId, reviewId: s.id }, (state) => locked(state, () => page(state)));
  }
  async function requestTrash({ ownerId, accountId, reviewId, messageId } = {}) {
    principal(ownerId, accountId);
    return store.run({ ownerId, accountId, reviewId }, (s) => {
      if (s.phase !== 'ready' || s.pending || typeof messageId !== 'string' || !s.allowed.includes(messageId)) {
        throw failure('GMAIL_REVIEW_INVALID_REQUEST', 'Message is not available for review.');
      }
      s.messageId = messageId;
      const approvalId = id();
      const inputRequests = { approval_choice: {
        method: 'elicitation/create',
        params: { mode: 'form',
          message: 'Move this individual message to Trash? Gmail may move it immediately or ask for an additional approval.',
          requestedSchema: { type: 'object', properties: { approval_choice: {
            title: 'Confirm this message', enum: ['ALLOW_ONCE', 'DENY_ONCE'],
            enumNames: ['Move to Trash', 'Do not move'],
          } } },
        },
      } };
      s.pending = { name: 'trash_message', args: { messageId }, phase: 'local_trash', approvalId,
        result: { inputRequests } };
      return { status: 'approval_required', reviewId: s.id, approvalId, tool: 'trash_message', inputRequests };
    });
  }
  async function respond({ ownerId, accountId, reviewId, approvalId, inputResponses } = {}) {
    principal(ownerId, accountId);
    return store.run({ ownerId, accountId, reviewId }, (s) => {
    const pending = s.pending;
    if (!pending || pending.approvalId !== approvalId) {
      throw failure('GMAIL_REVIEW_INVALID_REQUEST', 'Approval is unavailable.');
    }
    const approved = validateAnswer(pending, inputResponses);
    const response = structuredClone(inputResponses);
    s.pending = null;
    return locked(s, async () => {
      if (!approved) {
        if (pending.phase === 'local_trash') {
          s.phase = 'ready';
          diagnostic('trash', 'denied');
          return { status: 'denied', reviewId: s.id };
        }
        // Send the user's exact negative response to Google; never continue the review.
        try {
          await client.callTool(pending.name, pending.args, {
            requestState: pending.result.requestState, inputResponses: response,
          });
        } finally {
          s.destroyed = true;
          diagnostic(pending.phase, 'denied');
        }
        return { status: 'denied' };
      }
      const continuation = { pending, inputResponses: response };
      if (pending.phase === 'local_trash') return recheck(s, 'before_trash');
      if (pending.phase === 'page') return page(s, continuation);
      if (pending.phase === 'trash') {
        s.trashContinuation = continuation;
        return recheck(s, 'after_trash_approval');
      }
      return recheck(s, pending.phase, continuation);
    });
    });
  }
  return { startPage, requestTrash, respond };
}

module.exports = { createGmailReviewService };
