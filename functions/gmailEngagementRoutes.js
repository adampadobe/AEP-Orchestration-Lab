'use strict';

const { randomUUID } = require('node:crypto');
const { validateGmailSchedulerConfig } = require('./gmailScheduler');
const { MAX_BATCH_MESSAGES } = require('./gmailReview');
const { isSafeGmailLinkLabel } = require('./gmailLinkExtraction');

const CALLBACK_PATH = '/profile-viewer/gmail-engagement.html';
const FIELDS = Object.freeze({
  status: [], history: ['year', 'month'], summary: [], start_oauth: [], finish_oauth: ['code', 'state', 'verifier'],
  disconnect: [], configure: ['config'], preview: [], browse_mailbox: ['pageToken', 'pageRevision'], simulate_preview: [], start: [], pause: [],
  engage_manual: ['messageIds'], engage_batch: ['messageIds'],
  run_manual: ['settings'], start_background_batch: ['batchCount', 'settings'], stop_background_batch: [],
  reconcile_credential: ['acknowledgeReconciliation'],
  recover: ['acknowledgeUnknownOutcomes'], list_review: ['pageToken'],
  request_trash: ['reviewId', 'messageId'],
  request_batch_trash: ['reviewId', 'messageIds', 'startImmediately'],
  continue_batch_trash: ['reviewId', 'continuationId'],
  batch_trash_status: ['reviewId'],
  respond_approval: ['reviewId', 'approvalId', 'inputResponses'],
});
const ERROR_STATUS = Object.freeze({
  CONFIGURATION_REQUIRED: 503, GMAIL_OWNER_REQUIRED: 403,
  GMAIL_NOT_CONNECTED: 409, GMAIL_RECONNECT_NEEDED: 409,
  GMAIL_CONNECTION_CONFIG: 503, GMAIL_CONNECTION_CALLBACK: 400,
  GMAIL_CONNECTION_STATE: 400, GMAIL_CONNECTION_EXCHANGE: 502,
  GMAIL_CONNECTION_OFFLINE_TOKEN: 502, GMAIL_CONNECTION_SCOPE: 403,
  GMAIL_CONNECTION_IDENTITY: 502, GMAIL_CONNECTION_WRONG_ACCOUNT: 403,
  GMAIL_DISCONNECT_CONFIGURATION: 503, GMAIL_DISCONNECT_DISABLED: 409, GMAIL_ENGAGEMENT_AUTOMATION_DISABLED: 409,
  GMAIL_CREDENTIAL_CONFIGURATION: 503, GMAIL_CREDENTIAL_CONFLICT: 409,
  GMAIL_CREDENTIAL_INTEGRITY: 503, GMAIL_CREDENTIAL_STORAGE: 503,
  GMAIL_CREDENTIAL_RECOVERY_UNAVAILABLE: 409, GMAIL_CREDENTIAL_REVOCATION_UNKNOWN: 409,
  GMAIL_CREDENTIAL_REVOCATION_PENDING: 409,
  GMAIL_SCHEDULER_TRANSITION_UNRESOLVED: 409,
  GMAIL_SCHEDULER_INVALID_CONFIG: 400, GMAIL_SCHEDULER_START_REQUIRED: 409,
  GMAIL_SCHEDULER_INVALID_SELECTION: 400,
  GMAIL_SCHEDULER_INVALID_BATCH: 400, GMAIL_SCHEDULER_BATCH_ACTIVE: 409,
  GMAIL_SCHEDULER_PAUSE_REQUIRED: 409, GMAIL_SCHEDULER_PREVIEW_REQUIRED: 409,
  GMAIL_SCHEDULER_PREVIEW_STALE: 409, GMAIL_SCHEDULER_ATTENTION_REQUIRED: 409,
  GMAIL_SCHEDULER_START_UNAVAILABLE: 409, GMAIL_SCHEDULER_ACK_REQUIRED: 400,
  GMAIL_SCHEDULER_RECOVERY_UNAVAILABLE: 409,
  GMAIL_SCHEDULER_INVALID_HISTORY: 400,
  GMAIL_SCHEDULER_CREDENTIAL_TRANSITION: 409,
  GMAIL_REVIEW_INVALID_REQUEST: 400, GMAIL_REVIEW_INVALID_RESPONSE: 400,
  GMAIL_REVIEW_EXPIRED: 409, GMAIL_REVIEW_CHANGED: 409, GMAIL_REVIEW_BUSY: 409,
  GMAIL_REVIEW_INVALID_CHALLENGE: 502, GMAIL_REVIEW_FAILED: 502, GMAIL_REVIEW_DEADLINE: 504,
  GMAIL_READ_INVALID_REQUEST: 400, GMAIL_READ_FAILED: 502,
  GMAIL_READ_INVALID_RESPONSE: 502, GMAIL_READ_LIMIT_EXCEEDED: 502,
  GMAIL_ENGAGEMENT_READ_FAILED: 502, GMAIL_ENGAGEMENT_INVALID_RESPONSE: 502,
  GMAIL_ENGAGEMENT_INVALID_MESSAGE: 502, GMAIL_SEARCH_HTTP_ERROR: 502,
  GMAIL_SEARCH_INVALID_QUERY: 400, GMAIL_SEARCH_ACCESS_DENIED: 403,
});
const object = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const keys = (value, allowed) => object(value) && Object.keys(value).every((key) => allowed.includes(key));
const text = (value, max) => typeof value === 'string' && value.length > 0 && value.length <= max;
const id = (value) => text(value, 256) && /^[A-Za-z0-9_-]+$/.test(value);
const fail = (code) => { throw Object.assign(new Error(code), { code }); };
const invalidResult = () => fail('GMAIL_ENGAGEMENT_FAILED');

function validateBody(body) {
  if (!object(body) || !Object.hasOwn(FIELDS, body.action) ||
      !keys(body, ['action', ...FIELDS[body.action]])) return false;
  switch (body.action) {
    case 'history':
      return Number.isInteger(body.year) && body.year >= 1970 && body.year <= 9998 &&
        Number.isInteger(body.month) && body.month >= 1 && body.month <= 12;
    case 'finish_oauth':
      return text(body.code, 4096) && text(body.state, 200) &&
        typeof body.verifier === 'string' && /^[A-Za-z0-9_-]{43}$/.test(body.verifier);
    case 'configure':
      return object(body.config) && body.config.enabled === false;
    case 'engage_manual':
    case 'engage_batch':
      return Array.isArray(body.messageIds) && body.messageIds.length > 0 &&
        body.messageIds.length <= 50 && (body.action !== 'engage_manual' || body.messageIds.length === 1) &&
        body.messageIds.every(id) && new Set(body.messageIds).size === body.messageIds.length;
    case 'run_manual':
    case 'start_background_batch': {
      const settings = body.settings;
      const fields = ['queryWindowHours', 'clickProbability', 'unsubscribeProbability', 'markAsRead', 'trashAfterEngagement'];
      if (body.action === 'run_manual') fields.push('maxMessages');
      if (!keys(settings, fields) || fields.some((field) => !Object.hasOwn(settings, field))) return false;
      if (!Number.isInteger(settings.queryWindowHours) || settings.queryWindowHours < 0 ||
          settings.queryWindowHours > 720 ||
          [settings.clickProbability, settings.unsubscribeProbability].some((value) =>
            typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 1) ||
          typeof settings.markAsRead !== 'boolean' || typeof settings.trashAfterEngagement !== 'boolean') return false;
      return body.action === 'run_manual'
        ? Number.isInteger(settings.maxMessages) && settings.maxMessages >= 1 && settings.maxMessages <= 20
        : [1, 5, 10, 20, 50, 100].includes(body.batchCount);
    }
    case 'recover':
      return body.acknowledgeUnknownOutcomes === true;
    case 'reconcile_credential':
      return body.acknowledgeReconciliation === true;
    case 'list_review':
      return body.pageToken === undefined || text(body.pageToken, 4096);
    case 'browse_mailbox':
      return text(body.pageToken, 4096) && Number.isSafeInteger(body.pageRevision) && body.pageRevision >= 0;
    case 'request_trash':
      return id(body.reviewId) && id(body.messageId);
    case 'request_batch_trash':
      return id(body.reviewId) && Array.isArray(body.messageIds) && body.messageIds.length > 0 &&
        body.messageIds.length <= MAX_BATCH_MESSAGES && body.messageIds.every(id) &&
        new Set(body.messageIds).size === body.messageIds.length &&
        (body.startImmediately === undefined || body.startImmediately === true);
    case 'continue_batch_trash':
      return id(body.reviewId) && id(body.continuationId);
    case 'batch_trash_status':
      return id(body.reviewId);
    case 'respond_approval': {
      if (!id(body.reviewId) || !id(body.approvalId) ||
          !keys(body.inputResponses, ['approval_choice'])) return false;
      const response = body.inputResponses.approval_choice;
      if (!object(response)) return false;
      if (['cancel', 'decline'].includes(response.action)) return keys(response, ['action']);
      return response.action === 'accept' && keys(response, ['action', 'content']) &&
        keys(response.content, ['approval_choice']) &&
        text(response.content.approval_choice, 256);
    }
    default: return true;
  }
}

function messages(value, max) {
  if (!Array.isArray(value) || value.length > max) invalidResult();
  return value.map((message) => {
    if (!object(message) || !id(message.id)) invalidResult();
    const result = { id: message.id };
    for (const key of ['subject', 'sender', 'date']) {
      if (message[key] !== undefined) {
        if (typeof message[key] !== 'string' || message[key].length > 2000) invalidResult();
        result[key] = message[key];
      }
    }
    for (const key of ['toRecipients', 'ccRecipients', 'bccRecipients']) {
      if (message[key] !== undefined) {
        if (!Array.isArray(message[key]) || message[key].length > 200 ||
            message[key].some((address) => typeof address !== 'string' || !address.trim() || address.length > 320)) invalidResult();
        result[key] = [...message[key]];
      }
    }
    return result;
  });
}

function approval(result) {
  const requests = result.inputRequests;
  const entry = requests?.approval_choice;
  const params = entry?.params;
  const schema = params?.requestedSchema;
  const property = schema?.properties?.approval_choice;
  if (!id(result.reviewId) || !id(result.approvalId) ||
      !keys(requests, ['approval_choice']) || entry?.method !== 'elicitation/create' ||
      params?.mode !== 'form' || !text(params.message, 2000) ||
      schema?.type !== 'object' || !keys(schema.properties, ['approval_choice']) ||
      (property?.type !== undefined && property.type !== 'string') || !Array.isArray(property?.enum) ||
      !property.enum.length || property.enum.length > 20 ||
      property.enum.some((choice) => !text(choice, 256)) ||
      (schema.required !== undefined && (!Array.isArray(schema.required) ||
        schema.required.length !== 1 || schema.required[0] !== 'approval_choice'))) invalidResult();
  const safeProperty = { type: 'string', enum: [...property.enum] };
  if (property.title !== undefined) {
    if (!text(property.title, 200)) invalidResult();
    safeProperty.title = property.title;
  }
  if (property.enumNames !== undefined) {
    if (!Array.isArray(property.enumNames) || property.enumNames.length !== property.enum.length ||
        property.enumNames.some((name) => !text(name, 200))) invalidResult();
    safeProperty.enumNames = [...property.enumNames];
  }
  return {
    status: 'approval_required', reviewId: result.reviewId, approvalId: result.approvalId,
    inputRequests: { approval_choice: { method: 'elicitation/create', params: {
      mode: 'form', message: params.message, requestedSchema: {
        type: 'object', properties: { approval_choice: safeProperty }, required: ['approval_choice'],
      },
    } } },
  };
}

function reviewResult(result) {
  if (!object(result)) invalidResult();
  if (result.status === 'approval_required') return approval(result);
  if (result.status === 'complete') {
    if (!id(result.reviewId) || typeof result.incomplete !== 'boolean') invalidResult();
    const safe = {
      status: 'complete', reviewId: result.reviewId, messages: messages(result.messages, 200),
      incomplete: result.incomplete,
    };
    if (result.nextPageToken) {
      if (!text(result.nextPageToken, 4096)) invalidResult();
      safe.nextPageToken = result.nextPageToken;
    }
    return safe;
  }
  if (result.status === 'batch_continue' || result.status === 'batch_complete') {
    const statuses = ['trashed', 'denied', 'cancelled', 'no_longer_eligible', 'unknown', 'blocked'];
    if (!Array.isArray(result.results) || result.results.length > MAX_BATCH_MESSAGES ||
        (result.stopped !== undefined && !statuses.slice(1).includes(result.stopped))) invalidResult();
    const seen = new Set();
    const results = result.results.map((item, index) => {
      if (!object(item) || !id(item.messageId) || seen.has(item.messageId) ||
          !statuses.includes(item.status) ||
          (index < result.results.length - 1 && item.status !== 'trashed')) invalidResult();
      seen.add(item.messageId);
      return { messageId: item.messageId, status: item.status };
    });
    if (result.status === 'batch_continue') {
      if (!id(result.reviewId) || !id(result.continuationId) || !results.length ||
          results.some((item) => item.status !== 'trashed') ||
          !Number.isInteger(result.remaining) || result.remaining < 1 ||
          result.remaining + results.length > MAX_BATCH_MESSAGES || result.stopped !== undefined) invalidResult();
      return { status: 'batch_continue', reviewId: result.reviewId, continuationId: result.continuationId,
        results, remaining: result.remaining };
    }
    if (!results.length) {
      if (!['denied', 'cancelled'].includes(result.stopped)) invalidResult();
      return { status: 'batch_complete', results, stopped: result.stopped };
    }
    const last = results[results.length - 1].status;
    if ((last === 'trashed' && result.stopped !== undefined) ||
        (last !== 'trashed' && result.stopped !== last)) invalidResult();
    return { status: 'batch_complete', results, ...(result.stopped ? { stopped: result.stopped } : {}) };
  }
  if (!['trashed', 'denied', 'cancelled', 'no_longer_eligible', 'unknown', 'blocked'].includes(result.status)) invalidResult();
  return { status: result.status };
}

function safeSchedule(state) {
  if (!object(state) || !object(state.config) || typeof state.blocked !== 'boolean' || typeof state.previewReady !== 'boolean') invalidResult();
  const config = validateGmailSchedulerConfig(state.config);
  const safe = { config, blocked: state.blocked, previewReady: state.previewReady };
  if (state.backgroundJob != null) {
    const job = state.backgroundJob;
    if (!object(job) || !['running', 'completed', 'stopped', 'failed'].includes(job.status) ||
        ![1, 5, 10, 20, 50, 100].includes(job.requestedBatches) ||
        !Number.isInteger(job.completedBatches) || job.completedBatches < 0 || job.completedBatches > job.requestedBatches ||
        !Number.isInteger(job.processedMessages) || job.processedMessages < 0 || job.processedMessages > 1500 ||
        typeof job.nextRunAt !== 'string' || !Number.isFinite(Date.parse(job.nextRunAt))) invalidResult();
    safe.backgroundJob = { status: job.status, requestedBatches: job.requestedBatches,
      completedBatches: job.completedBatches, processedMessages: job.processedMessages, nextRunAt: job.nextRunAt };
    if (['mailbox_exhausted', 'user_stopped', 'credential_changed', 'owner_unavailable', 'automation_disabled',
      'interrupted', 'approval_required', 'list_failed',
      'incomplete', 'http_non_2xx', 'http_redirect', 'policy_denied', 'unknown', 'internal_error'].includes(job.reason)) {
      safe.backgroundJob.reason = job.reason;
    }
  } else safe.backgroundJob = null;
  if (typeof state.automationAvailable === 'boolean') safe.automationAvailable = state.automationAvailable;
  if (typeof state.credentialTransitionActive === 'boolean') safe.credentialTransitionActive = state.credentialTransitionActive;
  if (state.recoveryEligibleAt != null) {
    if (!text(state.recoveryEligibleAt, 30) || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/.test(state.recoveryEligibleAt)) invalidResult();
    safe.recoveryEligibleAt = state.recoveryEligibleAt;
  }
  // History is deliberately projected, never forwarded as a raw store snapshot.
  safe.trace = (Array.isArray(state.history) ? state.history : []).slice(-30).map((entry) => {
    const out = {};
    if (!object(entry)) return out;
    if (['paused', 'recovered', 'completed', 'started', 'configured', 'previewed', 'run'].includes(entry.event)) out.event = entry.event;
    if (entry.event === 'run' && ['scheduled', 'manual', 'batch'].includes(entry.runType)) out.runType = entry.runType;
    if (entry.event === 'run' && ['completed', 'stopped', 'interrupted', 'approval_required',
      'list_failed', 'incomplete', 'http_non_2xx', 'http_redirect', 'policy_denied', 'unknown', 'internal_error'].includes(entry.status)) out.status = entry.status;
    if (typeof entry.at === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/.test(entry.at)) out.timestamp = entry.at;
    for (const key of ['count', 'processed', 'completed', 'failed']) {
      if (Number.isSafeInteger(entry[key]) && entry[key] >= 0) out[key] = entry[key];
    }
    if (entry.event === 'run' && object(entry.counts)) {
      out.counts = {};
      for (const key of ['examined', 'http_2xx', 'unsupported', 'duplicate', 'skipped']) {
        if (Number.isSafeInteger(entry.counts[key]) && entry.counts[key] >= 0) out.counts[key] = entry.counts[key];
      }
    }
    return out;
  }).filter((entry) => Object.keys(entry).length);
  return safe;
}

function safeHistory(result) {
  const statuses = ['complete', 'completed', 'in_progress', 'failed', 'stopped', 'interrupted', 'approval_required', 'list_failed',
    'incomplete', 'http_non_2xx', 'http_redirect', 'policy_denied', 'unknown', 'internal_error'];
  if (!object(result) || !Array.isArray(result.entries) || result.entries.length > 500 ||
      typeof result.incomplete !== 'boolean') invalidResult();
  return {
    entries: result.entries.map((entry) => {
      if (!object(entry) || entry.event !== 'run' || !['scheduled', 'manual', 'batch', 'sample'].includes(entry.runType) ||
          !statuses.includes(entry.status) || typeof entry.at !== 'string' ||
          !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/.test(entry.at) ||
          !Number.isFinite(Date.parse(entry.at))) invalidResult();
      const out = { event: 'run', runType: entry.runType, status: entry.status, timestamp: entry.at };
      if (entry.messages !== undefined) {
        if (entry.runType === 'sample' || !Array.isArray(entry.messages) || entry.messages.length > 50) invalidResult();
        out.messages = entry.messages.map((message) => {
          if (!object(message) || !['in_progress', 'completed', 'unsupported'].includes(message.status) ||
              typeof message.subject !== 'string' || message.subject.length > 200 ||
              typeof message.sender !== 'string' || message.sender.length > 300) invalidResult();
          const item = { subject: message.subject.replace(/(?:https?:\/\/|www\.)[^\s<>"']+/gi, '[link omitted]'),
            sender: message.sender.replace(/(?:https?:\/\/|www\.)[^\s<>"']+/gi, '[link omitted]'),
            status: message.status };
          for (const key of ['click2xx', 'unsubscribe2xx', 'skipped', 'duplicate', 'unsupported']) {
            if (!Number.isSafeInteger(message[key]) || message[key] < 0 || message[key] > 50) invalidResult();
            item[key] = message[key];
          }
          if (message.trashStatus !== undefined) {
            if (!['trashed', 'previously_recorded'].includes(message.trashStatus)) invalidResult();
            item.trashStatus = message.trashStatus;
          }
          return item;
        });
      }
      if (entry.counts !== undefined) {
        if (!object(entry.counts)) invalidResult();
        out.counts = {};
        for (const key of ['examined', 'http_2xx', 'unsupported', 'duplicate', 'skipped',
          'clickCandidates', 'clickSelected', 'unsubscribeCandidates', 'unsubscribeSelected']) {
          if (entry.counts[key] !== undefined) {
            if (!Number.isSafeInteger(entry.counts[key]) || entry.counts[key] < 0) invalidResult();
            out.counts[key] = entry.counts[key];
          }
        }
      }
      return out;
    }),
    incomplete: result.incomplete,
  };
}

function safeSummary(value) {
  if (!object(value) || ['runs', 'processed', 'http2xx'].some((key) =>
    !Number.isSafeInteger(value[key]) || value[key] < 0) ||
      ['processedIncomplete', 'http2xxIncomplete', 'incomplete'].some((key) => typeof value[key] !== 'boolean')) invalidResult();
  const out = { runs: value.runs, processed: value.processed, http2xx: value.http2xx,
    processedIncomplete: value.processedIncomplete, http2xxIncomplete: value.http2xxIncomplete, incomplete: value.incomplete,
    last: null };
  if (value.last !== null) {
    if (!object(value.last) || !['scheduled', 'manual', 'batch'].includes(value.last.runType) ||
        typeof value.last.timestamp !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/.test(value.last.timestamp) ||
        !Number.isFinite(Date.parse(value.last.timestamp)) ||
        !['in_progress', 'completed', 'stopped', 'interrupted', 'approval_required', 'list_failed', 'incomplete',
          'http_non_2xx', 'http_redirect', 'policy_denied', 'unknown', 'internal_error'].includes(value.last.status)) invalidResult();
    out.last = { timestamp: value.last.timestamp, runType: value.last.runType, status: value.last.status };
  }
  return out;
}

/**
 * HTTP-only adapter; does not register a function or dispatch scheduled work.
 * verifyToken must verify revocation with Firebase Admin. getConfig supplies
 * ownerUid, ownerEmail and the exact HTTPS engagement callback redirectUri.
 * Inject the credential, connection, scheduler, actions and owner/account-bound
 * review services. credentials.getServerCredential must return reviewAccountBinding:
 * an opaque, server-keyed identifier bound to owner, Google subject AND credential
 * revision. The review adapter must independently recheck that binding before
 * external calls. A raw subject or a client-supplied identifier is insufficient.
 * Scheduler transition operations must be durable and atomic
 * with its preview/start checks; an in-memory mutex is insufficient.
 * A failed credential transition intentionally stays gated. Integration must
 * securely retain/recover the transition ID, never log or return it to clients.
 */
function createGmailEngagementHandler({ getConfig, verifyToken, credentials, connection, scheduler, actions, immediate, review, log = console, random = Math.random } = {}) {
  async function call(service, name, ...args) {
    if (typeof service?.[name] !== 'function') fail('CONFIGURATION_REQUIRED');
    return service[name](...args);
  }
  return async (req, res) => {
    const requestId = randomUUID();
    res.set('Cache-Control', 'no-store');
    res.set('Referrer-Policy', 'no-referrer');
    res.set('X-Content-Type-Options', 'nosniff');
    const diagnostic = (level, fields) => {
      try { log[level]('[gmail-engagement]', { requestId, ...fields }); }
      catch { /* Logging must not turn a sanitized reply into an unhandled error. */ }
    };
    const reject = (status, code) => {
      diagnostic('error', { code, status });
      return res.status(status).json({ ok: false, code, requestId });
    };
    if (req.method !== 'POST') {
      res.set('Allow', 'POST');
      return reject(405, 'METHOD_NOT_ALLOWED');
    }
    let config, redirect;
    try {
      config = await getConfig();
      redirect = new URL(config.redirectUri);
      if (!text(config.ownerUid, 256) || !config.ownerUid.trim() ||
          !text(config.ownerEmail, 320) || !config.ownerEmail.trim() ||
          redirect.protocol !== 'https:' || redirect.username || redirect.password ||
          redirect.pathname !== CALLBACK_PATH || redirect.search || redirect.hash ||
          redirect.href !== config.redirectUri) throw new Error('Invalid configuration');
    } catch { return reject(503, 'CONFIGURATION_REQUIRED'); }
    if (req.headers?.origin !== redirect.origin) return reject(403, 'ORIGIN_NOT_ALLOWED');
    const authorization = req.headers?.authorization;
    const bearer = text(authorization, 8192) ? /^Bearer\s+(\S+)$/i.exec(authorization) : null;
    if (!bearer) return reject(401, 'SIGN_IN_REQUIRED');
    let claims;
    try { claims = await verifyToken(bearer[1], true); }
    catch { return reject(401, 'SIGN_IN_REQUIRED'); }
    if (!claims || claims.uid !== config.ownerUid || claims.email_verified !== true ||
        typeof claims.email !== 'string' || claims.email.trim().toLowerCase() !== config.ownerEmail.trim().toLowerCase() ||
        !text(claims.firebase?.sign_in_provider, 100) || claims.firebase.sign_in_provider === 'anonymous') {
      return reject(403, 'GMAIL_OWNER_REQUIRED');
    }
    if (!/^application\/json(?:\s*;|$)/i.test(req.headers?.['content-type'] || '')) return reject(415, 'INVALID_CONTENT_TYPE');
    if (!validateBody(req.body)) return reject(400, 'INVALID_REQUEST');
    const body = req.body;
    const ownerId = claims.uid;
    const principal = {
      uid: ownerId, email: claims.email, email_verified: true,
      firebase: { sign_in_provider: claims.firebase.sign_in_provider },
    };
    const account = async () => {
      const credential = await call(credentials, 'getServerCredential', principal);
      if (typeof credential?.reviewAccountBinding !== 'string' ||
          !/^[A-Za-z0-9_-]{43}$/.test(credential.reviewAccountBinding)) invalidResult();
      return { ownerId, accountId: credential.reviewAccountBinding };
    };
    const transition = async (type, work) => {
      const begun = await call(scheduler, 'beginCredentialTransition', ownerId, type);
      if (!id(begun?.transitionId)) invalidResult();
      const result = await work(begun.transitionId);
      if ((await call(scheduler, 'finishCredentialTransition', ownerId, begun.transitionId))?.status !== 'paused') invalidResult();
      return result;
    };
    const invalidate = async () => {
      if ((await call(scheduler, 'invalidatePreview', ownerId))?.status !== 'paused') invalidResult();
    };
    try {
      let result;
      switch (body.action) {
        case 'status': {
          const credential = await call(credentials, 'status', principal);
          if (!['connected', 'disconnected', 'reconnect_needed'].includes(credential?.status)) invalidResult();
          result = { connected: credential.status === 'connected',
            ...safeSchedule(await call(scheduler, 'getConfig', ownerId)) };
          break;
        }
        case 'history':
          result = safeHistory(await call(scheduler, 'getHistory', ownerId, body.year, body.month));
          break;
        case 'summary':
          result = safeSummary(await call(scheduler, 'getSummary', ownerId));
          break;
        case 'start_oauth': {
            await invalidate();
            const before = await call(scheduler, 'beginPreview', ownerId);
            const started = await call(connection, 'start', principal);
            let url;
            try { url = new URL(started.authorizationUrl); } catch { invalidResult(); }
            const oauthKeys = ['client_id', 'redirect_uri', 'response_type', 'scope', 'state',
              'code_challenge_method', 'code_challenge', 'access_type', 'prompt', 'login_hint'];
            if (url.origin !== 'https://accounts.google.com' || url.pathname !== '/o/oauth2/v2/auth' ||
                url.username || url.password || url.hash || url.href.length > 4096 ||
                [...url.searchParams.keys()].some((key) => !oauthKeys.includes(key) || url.searchParams.getAll(key).length !== 1) ||
                url.searchParams.get('redirect_uri') !== config.redirectUri ||
                !text(started.state, 200) || url.searchParams.get('state') !== started.state ||
                typeof started.verifier !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(started.verifier)) invalidResult();
            const after = await call(scheduler, 'beginPreview', ownerId);
            if (before.revision !== after.revision) fail('GMAIL_SCHEDULER_PREVIEW_STALE');
            result = { authorizationUrl: url.href, state: started.state, verifier: started.verifier };
          break;
        }
        case 'finish_oauth':
          result = await transition('connect', async (transitionId) => {
            const completed = await call(connection, 'complete', principal, {
              code: body.code, state: body.state, verifier: body.verifier,
            }, transitionId);
            if (completed?.status !== 'connected') invalidResult();
            return { status: 'connected' };
          });
          break;
        case 'disconnect':
          fail('GMAIL_DISCONNECT_DISABLED');
        case 'reconcile_credential': {
          const recovered = await call(credentials, 'reconcile', principal);
          if (recovered?.status !== 'reconciled' || recovered.enabled !== false) invalidResult();
          result = { status: 'reconciled', enabled: false };
          break;
        }
        case 'configure': {
          await account();
          const saved = await call(scheduler, 'saveConfig', ownerId, validateGmailSchedulerConfig(body.config));
          if (!object(saved) || validateGmailSchedulerConfig(saved).enabled !== false) invalidResult();
          result = { status: 'configured' };
          break;
        }
        case 'preview': {
          const binding = await account();
          // Clear an earlier preview before reading, including when this attempt fails.
          const state = await call(scheduler, 'getConfig', ownerId);
          if (state?.config?.enabled !== false) fail('GMAIL_SCHEDULER_PAUSE_REQUIRED');
          await invalidate();
          const snapshot = await call(scheduler, 'beginPreview', ownerId);
          if (!object(snapshot?.config) || !Number.isSafeInteger(snapshot.revision) ||
              snapshot.revision < 0 || snapshot.config.enabled !== false) invalidResult();
          const previewConfig = validateGmailSchedulerConfig(snapshot.config);
          const preview = await call(actions, 'listMessages', {
            ...binding, queryWindowHours: previewConfig.queryWindowHours, maxMessages: previewConfig.maxMessages,
            searchQuery: previewConfig.searchQuery,
          });
          if (preview?.status === 'approval_required') {
            result = { status: 'approval_required', previewReady: false };
          } else {
            if (preview?.status !== 'complete' || typeof preview.incomplete !== 'boolean') invalidResult();
            result = { status: 'complete', messages: messages(preview.messages, previewConfig.maxMessages),
              incomplete: preview.incomplete, previewReady: false };
            if (preview.nextPageToken !== undefined) {
              if (!text(preview.nextPageToken, 4096)) invalidResult();
              result.nextPageToken = preview.nextPageToken;
              result.pageRevision = snapshot.revision;
            }
            if (!preview.incomplete) {
              if ((await call(scheduler, 'markPreview', ownerId, snapshot.revision))?.status !== 'preview_ready') invalidResult();
              result.previewReady = true;
            }
          }
          break;
        }
        case 'browse_mailbox': {
          const binding = await account();
          const snapshot = await call(scheduler, 'beginPreview', ownerId);
          if (!object(snapshot?.config) || !Number.isSafeInteger(snapshot.revision) || snapshot.revision < 0) invalidResult();
          if (snapshot.revision !== body.pageRevision) fail('GMAIL_SCHEDULER_PREVIEW_STALE');
          const config = validateGmailSchedulerConfig(snapshot.config);
          const page = await call(actions, 'listMessages', { ...binding, queryWindowHours: config.queryWindowHours,
            maxMessages: config.maxMessages, searchQuery: config.searchQuery, pageToken: body.pageToken });
          const current = await call(scheduler, 'beginPreview', ownerId);
          if (!Number.isSafeInteger(current?.revision) || current.revision !== snapshot.revision) {
            fail('GMAIL_SCHEDULER_PREVIEW_STALE');
          }
          if (page?.status === 'approval_required') result = { status: 'approval_required' };
          else {
            if (page?.status !== 'complete' || typeof page.incomplete !== 'boolean') invalidResult();
            result = { status: 'complete', messages: messages(page.messages, config.maxMessages), incomplete: page.incomplete };
            if (page.nextPageToken !== undefined) {
              if (!text(page.nextPageToken, 4096) || page.nextPageToken === body.pageToken) invalidResult();
              result.nextPageToken = page.nextPageToken;
              result.pageRevision = snapshot.revision;
            }
          }
          break;
        }
        case 'simulate_preview': {
          const binding = await account();
          const snapshot = await call(scheduler, 'beginPreview', ownerId);
          if (!object(snapshot?.config) || !Number.isSafeInteger(snapshot.revision) || snapshot.revision < 0) invalidResult();
          const settings = validateGmailSchedulerConfig(snapshot?.config);
          if (settings.enabled) fail('GMAIL_SCHEDULER_PAUSE_REQUIRED');
          const limit = Math.min(settings.maxMessages, 10);
          const counts = { examined: 0, unsupported: 0, clickCandidates: 0, clickSelected: 0,
            unsubscribeCandidates: 0, unsubscribeSelected: 0 };
          const sampleMessages = [];
          let state = 'complete', failure = null;
          try {
            const listing = await call(actions, 'listMessages', {
              ...binding, queryWindowHours: settings.queryWindowHours, maxMessages: limit, searchQuery: settings.searchQuery,
            });
            if (listing?.status === 'approval_required') state = 'approval_required';
            else {
              if (listing?.status !== 'complete' || typeof listing.incomplete !== 'boolean') invalidResult();
              const items = messages(listing.messages, limit);
              if (listing.incomplete) state = 'incomplete';
              for (const item of items) {
                const candidates = await call(actions, 'candidates', { ...binding, messageId: item.id });
                if (candidates?.status === 'approval_required') { state = 'approval_required'; break; }
                const detail = { subject: item.subject || '', sender: item.sender || '', status: 'inspected',
                  clickCandidates: 0, clickSelected: 0, unsubscribeCandidates: 0, unsubscribeSelected: 0, links: [] };
                if (candidates?.status === 'unsupported') {
                  counts.unsupported++; state = 'incomplete'; detail.status = 'unsupported'; sampleMessages.push(detail); continue;
                }
                if (candidates?.status !== 'complete' || !Array.isArray(candidates.links) ||
                    candidates.links.length > 50 || candidates.links.some((link) =>
                      !object(link) || !['click', 'unsubscribe'].includes(link.kind) ||
                      typeof link.id !== 'string' || !/^[0-9a-f]{64}$/.test(link.id) ||
                      !isSafeGmailLinkLabel(link.label)) ||
                    new Set(candidates.links.map((link) => link.id)).size !== candidates.links.length) invalidResult();
                counts.examined++;
                for (const link of candidates.links) {
                  const sample = random();
                  if (!Number.isFinite(sample) || sample < 0 || sample >= 1) invalidResult();
                  const prefix = link.kind === 'click' ? 'click' : 'unsubscribe';
                  counts[prefix + 'Candidates']++;
                  detail[prefix + 'Candidates']++;
                  const wouldAttempt = sample < settings[prefix + 'Probability'];
                  detail.links.push({ kind: link.kind, label: link.label,
                    decision: wouldAttempt ? 'would_attempt' : 'would_skip' });
                  if (wouldAttempt) {
                    counts[prefix + 'Selected']++;
                    detail[prefix + 'Selected']++;
                  }
                }
                sampleMessages.push(detail);
              }
            }
          } catch (error) {
            state = 'failed'; failure = error;
          }
          await call(scheduler, 'recordSample', ownerId, state, counts);
          if (failure) throw failure;
          result = { status: state, counts, messages: sampleMessages, limit };
          break;
        }
        case 'start':
          await account();
          if ((await call(scheduler, 'start', ownerId))?.status !== 'started') invalidResult();
          result = { status: 'started' };
          break;
        case 'start_background_batch': {
          const binding = await account();
          const state = await call(scheduler, 'getConfig', ownerId);
          if (state?.automationAvailable === false) fail('GMAIL_ENGAGEMENT_AUTOMATION_DISABLED');
          const jobConfig = validateGmailSchedulerConfig({
            ...state.config, ...body.settings, enabled: false, maxMessages: 15, delayMs: 0,
          });
          const started = await call(scheduler, 'startBackground', ownerId, binding.accountId, jobConfig, body.batchCount);
          if (started?.status !== 'started') invalidResult();
          result = { status: 'started' };
          break;
        }
        case 'stop_background_batch': {
          const stopped = await call(scheduler, 'stopBackground', ownerId);
          if (!['stopped', 'not_running'].includes(stopped?.status)) invalidResult();
          result = { status: stopped.status };
          break;
        }
        case 'run_manual': {
          const binding = await account();
          const state = await call(scheduler, 'getConfig', ownerId);
          if (state?.automationAvailable === false) fail('GMAIL_ENGAGEMENT_AUTOMATION_DISABLED');
          const snapshot = await call(scheduler, 'beginPreview', ownerId);
          const settings = validateGmailSchedulerConfig({ ...snapshot.config, ...body.settings, enabled: false });
          const list = await call(actions, 'listMessages', { ...binding, queryWindowHours: settings.queryWindowHours,
            maxMessages: settings.maxMessages, searchQuery: settings.searchQuery, inboxOnly: true });
          if (list?.status === 'approval_required') {
            result = { status: 'approval_required', counts: { examined: 0, http_2xx: 0, unsupported: 0, duplicate: 0, skipped: 0 } };
            break;
          }
          if (list?.status !== 'complete' || typeof list.incomplete !== 'boolean') invalidResult();
          if (list.incomplete) {
            result = { status: 'incomplete', counts: { examined: 0, http_2xx: 0, unsupported: 0, duplicate: 0, skipped: 0 } };
            break;
          }
          const ids = messages(list.messages, settings.maxMessages).map((message) => message.id);
          if (!ids.length) {
            result = { status: 'no_messages', counts: { examined: 0, http_2xx: 0, unsupported: 0, duplicate: 0, skipped: 0 } };
            break;
          }
          const outcome = await call(immediate, 'run', { ...binding, runType: 'manual', messageIds: ids,
            settings: { ...body.settings, delayMs: 0 }, expectedRevision: snapshot.revision });
          if (!object(outcome) || !['completed', 'stopped', 'selection_changed', 'preview_required', 'pause_required',
            'busy', 'attention_required', 'credential_transition', 'approval_required', 'list_failed', 'incomplete',
            'http_non_2xx', 'http_redirect', 'policy_denied', 'unknown', 'internal_error'].includes(outcome.status) ||
            !object(outcome.counts)) invalidResult();
          const counts = {};
          for (const key of ['examined', 'http_2xx', 'unsupported', 'duplicate', 'skipped']) {
            if (!Number.isSafeInteger(outcome.counts[key]) || outcome.counts[key] < 0) invalidResult();
            counts[key] = outcome.counts[key];
          }
          result = { status: outcome.status, counts };
          break;
        }
        case 'engage_manual':
        case 'engage_batch': {
          const outcome = await call(immediate, 'run', {
            ...await account(), runType: body.action === 'engage_manual' ? 'manual' : 'batch',
            messageIds: [...body.messageIds],
          });
          if (!object(outcome) || !['completed', 'stopped', 'selection_changed', 'preview_required', 'pause_required',
            'busy', 'attention_required', 'credential_transition', 'approval_required', 'list_failed', 'incomplete',
            'http_non_2xx', 'http_redirect', 'policy_denied', 'unknown', 'internal_error'].includes(outcome.status) || !object(outcome.counts)) invalidResult();
          const counts = {};
          for (const key of ['examined', 'http_2xx', 'unsupported', 'duplicate', 'skipped']) {
            if (!Number.isSafeInteger(outcome.counts[key]) || outcome.counts[key] < 0) invalidResult();
            counts[key] = outcome.counts[key];
          }
          result = { status: outcome.status, counts };
          break;
        }
        case 'pause':
          await invalidate();
          result = { status: 'paused' };
          break;
        case 'recover': {
          const recovered = await call(scheduler, 'recover', ownerId, { acknowledgeUnknownOutcomes: true });
          if (recovered?.status !== 'recovered' || recovered.enabled !== false) invalidResult();
          result = { status: 'recovered', enabled: false };
          break;
        }
        case 'list_review':
          result = reviewResult(await call(review, 'startPage', {
            ...await account(), ...(body.pageToken !== undefined ? { pageToken: body.pageToken } : {}),
          }));
          break;
        case 'request_trash':
          result = reviewResult(await call(review, 'requestTrash', {
            ...await account(), reviewId: body.reviewId, messageId: body.messageId,
          }));
          break;
        case 'request_batch_trash':
          result = reviewResult(await call(review, 'requestBatchTrash', {
            ...await account(), reviewId: body.reviewId, messageIds: [...body.messageIds],
            ...(body.startImmediately === true ? { startImmediately: true } : {}),
          }));
          break;
        case 'continue_batch_trash':
          result = reviewResult(await call(review, 'continueBatchTrash', {
            ...await account(), reviewId: body.reviewId, continuationId: body.continuationId,
          }));
          break;
        case 'batch_trash_status':
          result = reviewResult(await call(review, 'batchTrashStatus', {
            ...await account(), reviewId: body.reviewId,
          }));
          break;
        case 'respond_approval':
          result = reviewResult(await call(review, 'respond', {
            ...await account(), reviewId: body.reviewId, approvalId: body.approvalId,
            inputResponses: structuredClone(body.inputResponses),
          }));
          break;
      }
      diagnostic('info', { action: body.action, status: 200 });
      return res.status(200).json({ ok: true, ...result, requestId });
    } catch (error) {
      const code = Object.hasOwn(ERROR_STATUS, error?.code) ? error.code : 'GMAIL_ENGAGEMENT_FAILED';
      return reject(ERROR_STATUS[code] || 500, code);
    }
  };
}

module.exports = { createGmailEngagementHandler };
