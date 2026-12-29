'use strict';

const { createHash, randomUUID } = require('node:crypto');

const LEASE_MS = 10 * 60 * 1000;
const HISTORY_LIMIT = 30;
const BACKGROUND_BATCH_COUNTS = Object.freeze([1, 5, 10, 20, 50, 100]);
const BACKGROUND_BATCH_SIZE = 15;
const BACKGROUND_INTERVAL_MS = 5 * 60 * 1000;
const DEFAULT_CONFIG = Object.freeze({
  enabled: false, timezone: 'UTC', days: [0, 1, 2, 3, 4, 5, 6],
  startMinute: 0, endMinute: 1440, maxMessages: 10, queryWindowHours: 0, searchQuery: '',
  clickProbability: 0, unsubscribeProbability: 0, markAsRead: false, trashAfterEngagement: false,
  delayMs: 0, intervalMinutes: 15, scheduleMode: 'fixed',
});
const error = (code) => Object.assign(new Error(code), { code });
const hash = (value) => createHash('sha256').update(value).digest('hex');

function ownerKey(ownerId) {
  if (typeof ownerId !== 'string' || !ownerId || ownerId.length > 256) throw error('GMAIL_SCHEDULER_INVALID_OWNER');
  return hash(ownerId);
}

function validateGmailSchedulerConfig(input = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw error('GMAIL_SCHEDULER_INVALID_CONFIG');
  const keys = Object.keys(DEFAULT_CONFIG);
  if (Object.keys(input).some((key) => !keys.includes(key))) throw error('GMAIL_SCHEDULER_INVALID_CONFIG');
  const c = { ...DEFAULT_CONFIG, ...input };
  const integer = (n, min, max) => Number.isInteger(n) && n >= min && n <= max;
  if (typeof c.enabled !== 'boolean' || typeof c.markAsRead !== 'boolean' || typeof c.trashAfterEngagement !== 'boolean' ||
      !['fixed', 'automatic'].includes(c.scheduleMode) ||
      typeof c.timezone !== 'string' || c.timezone.length > 100 ||
      !Array.isArray(c.days) || !c.days.length || c.days.length > 7 ||
      c.days.some((day) => !integer(day, 0, 6)) || new Set(c.days).size !== c.days.length ||
      !integer(c.startMinute, 0, 1439) || !integer(c.endMinute, 1, 1440) || c.startMinute >= c.endMinute ||
      !integer(c.maxMessages, 1, 50) || !integer(c.queryWindowHours, 0, 720) ||
      typeof c.searchQuery !== 'string' || c.searchQuery.length > 1024 || /[\r\n]/.test(c.searchQuery) ||
      !integer(c.delayMs, 0, 30000) || !integer(c.intervalMinutes, 1, 1440) ||
      [c.clickProbability, c.unsubscribeProbability].some((n) => typeof n !== 'number' || !Number.isFinite(n) || n < 0 || n > 1)) {
    throw error('GMAIL_SCHEDULER_INVALID_CONFIG');
  }
  try { new Intl.DateTimeFormat('en-US', { timeZone: c.timezone }).format(0); }
  catch { throw error('GMAIL_SCHEDULER_INVALID_CONFIG'); }
  return { ...c, searchQuery: c.searchQuery.trim(), days: [...c.days] };
}

function inWindow(config, now) {
  if (config.scheduleMode === 'automatic') return true;
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: config.timezone, weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(now);
  const get = (type) => parts.find((part) => part.type === type)?.value;
  const day = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(get('weekday'));
  const minute = Number(get('hour')) * 60 + Number(get('minute'));
  return config.days.includes(day) && minute >= config.startMinute && minute < config.endMinute;
}

function createGmailSchedulerStore(db, { random = Math.random } = {}) {
  if (typeof random !== 'function') throw error('GMAIL_SCHEDULER_INVALID_RANDOM');
  const root = (ownerId) => db.collection('labGmailSchedules').doc(ownerKey(ownerId));
  const nowMs = (now) => {
    const time = now instanceof Date ? now.getTime() : NaN;
    if (!Number.isFinite(time)) throw error('GMAIL_SCHEDULER_INVALID_TIME');
    return time;
  };
  const history = (state, event) => [...(Array.isArray(state.history) ? state.history : []), event].slice(-HISTORY_LIMIT);
  const runType = (lease) => lease?.runType || 'scheduled';
  const recordRun = (tx, ref, lease, status, now, counts) => {
    const id = typeof lease?.id === 'string' && /^[0-9a-f-]{36}$/.test(lease.id) ? lease.id : randomUUID();
    const record = { at: now.toISOString(), event: 'run', runType: runType(lease), status };
    if (counts) {
      record.counts = {};
      for (const key of ['examined', 'http_2xx', 'unsupported', 'duplicate', 'skipped']) {
        if (Number.isSafeInteger(counts[key]) && counts[key] >= 0) record.counts[key] = counts[key];
      }
    }
    tx.set(ref.collection('runs').doc(id), record, { merge: true });
  };
  const historyText = (value, limit) => typeof value === 'string'
    ? value.replace(/(?:https?:\/\/|www\.)[^\s<>"']+/gi, '[link omitted]').slice(0, limit) : '';
  async function recordMessage(ownerId, lease, index, message, detail, now) {
    nowMs(now);
    return db.runTransaction(async (tx) => {
      const ref = root(ownerId);
      const runRef = ref.collection('runs').doc(lease.id);
      const [snapshot, run] = await Promise.all([tx.get(ref), tx.get(runRef)]);
      const state = ensure(snapshot.data() || {});
      if (!state.lease || state.lease.id !== lease.id) throw error('GMAIL_SCHEDULER_LEASE_LOST');
      if (lease.backgroundJobId && (state.blocked || state.credentialTransition ||
          state.lease.expiresAt <= now.getTime() || state.backgroundJob?.id !== lease.backgroundJobId ||
          state.backgroundJob.status !== 'running')) return { status: 'stopped' };
      const existing = run.data() || {};
      const messages = Array.isArray(existing.messages) ? [...existing.messages] : [];
      if (!Number.isInteger(index) || index < 0 || index >= 50 || index > messages.length) {
        throw error('GMAIL_SCHEDULER_INVALID_MESSAGE_HISTORY');
      }
      messages[index] = {
        subject: historyText(message.subject, 200),
        sender: historyText(message.sender, 300),
        ...detail,
      };
      tx.set(runRef, { at: now.toISOString(), event: 'run', runType: runType(lease),
        status: 'in_progress', messages,
        processedCount: messages.filter((item) => item.status === 'completed').length }, { merge: true });
    });
  }
  const ensure = (state) => {
    const revision = state.revision === undefined ? 0 : state.revision;
    const nextRunAt = state.nextRunAt === undefined ? 0 : state.nextRunAt;
    const recoverAfter = state.recoverAfter === undefined ? null : state.recoverAfter;
    const previewRevision = state.previewRevision === undefined ? null : state.previewRevision;
    const credentialTransition = state.credentialTransition === undefined ? null : state.credentialTransition;
    const job = state.backgroundJob === undefined ? null : state.backgroundJob;
    if (!Number.isSafeInteger(revision) || revision < 0 ||
        !Number.isFinite(nextRunAt) || nextRunAt < 0 ||
        (recoverAfter !== null && (!Number.isFinite(recoverAfter) || recoverAfter < 0)) ||
        (previewRevision !== null && (!Number.isSafeInteger(previewRevision) || previewRevision < 0)) ||
        (credentialTransition !== null &&
          (typeof credentialTransition !== 'object' || Array.isArray(credentialTransition) ||
           typeof credentialTransition.id !== 'string' ||
           !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(credentialTransition.id))) ||
        (state.blocked !== undefined && typeof state.blocked !== 'boolean') ||
        (state.automationActivated !== undefined && typeof state.automationActivated !== 'boolean') ||
        (state.lease != null && (typeof state.lease !== 'object' || Array.isArray(state.lease) ||
          (state.lease.runType !== undefined && !['scheduled', 'manual', 'batch'].includes(state.lease.runType)))) ||
        (state.history !== undefined && !Array.isArray(state.history)) ||
        (job !== null && (!job || typeof job !== 'object' || Array.isArray(job) ||
          typeof job.id !== 'string' || !/^[0-9a-f-]{36}$/.test(job.id) ||
          typeof job.accountId !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(job.accountId) ||
          !['running', 'completed', 'stopped', 'failed'].includes(job.status) ||
          !BACKGROUND_BATCH_COUNTS.includes(job.requestedBatches) ||
          !Number.isInteger(job.completedBatches) || job.completedBatches < 0 ||
          job.completedBatches > job.requestedBatches ||
          !Number.isInteger(job.processedMessages) || job.processedMessages < 0 || job.processedMessages > 1500 ||
          !Number.isFinite(job.nextRunAt) || job.nextRunAt < 0 ||
          !Array.isArray(job.seenHashes) || job.seenHashes.length > 1500 ||
          job.processedMessages !== job.seenHashes.length ||
          (job.status === 'running' && job.completedBatches >= job.requestedBatches) ||
          job.seenHashes.some((value) => typeof value !== 'string' || !/^[0-9a-f]{64}$/.test(value)) ||
          new Set(job.seenHashes).size !== job.seenHashes.length))) throw error('GMAIL_SCHEDULER_INVALID_STATE');
    if (job !== null) {
      const jobConfig = validateGmailSchedulerConfig(job.config);
      if (jobConfig.enabled || jobConfig.maxMessages !== BACKGROUND_BATCH_SIZE) throw error('GMAIL_SCHEDULER_INVALID_STATE');
    }
    return {
      config: validateGmailSchedulerConfig(state.config === undefined ? { scheduleMode: 'automatic' } : state.config),
      revision, previewRevision, credentialTransition, blocked: state.blocked === true,
      automationActivated: state.automationActivated === true,
      lease: state.lease || null, nextRunAt, recoverAfter,
      backgroundJob: job,
      history: state.history ? state.history.slice(-HISTORY_LIMIT) : [],
    };
  };
  const block = (state, reason, now, counts) => ({
    ...state, config: { ...state.config, enabled: false }, blocked: true, lease: null, previewRevision: null,
    recoverAfter: Number.isFinite(state.lease?.expiresAt) ? state.lease.expiresAt : null,
    backgroundJob: state.backgroundJob?.status === 'running'
      ? { ...state.backgroundJob, status: 'failed', reason } : state.backgroundJob,
    history: history(state, { at: now.toISOString(), event: 'run', runType: runType(state.lease), status: reason,
      ...(counts ? { counts } : {}) }),
  });
  async function getConfig(ownerId) {
    const snapshot = await root(ownerId).get();
    const state = ensure(snapshot.data() || {});
    return { config: state.config, blocked: state.blocked, history: state.history,
      backgroundJob: state.backgroundJob ? {
        status: state.backgroundJob.status, requestedBatches: state.backgroundJob.requestedBatches,
        completedBatches: state.backgroundJob.completedBatches, processedMessages: state.backgroundJob.processedMessages,
        nextRunAt: new Date(state.backgroundJob.nextRunAt).toISOString(),
        ...(state.backgroundJob.reason ? { reason: state.backgroundJob.reason } : {}),
      } : null,
      credentialTransitionActive: state.credentialTransition !== null,
      previewReady: state.previewRevision === state.revision && !state.config.enabled &&
        !state.blocked && !state.credentialTransition,
      recoveryEligibleAt: state.recoverAfter === null ? null : new Date(state.recoverAfter).toISOString() };
  }
  async function saveConfig(ownerId, config) {
    const validated = validateGmailSchedulerConfig(config);
    if (validated.enabled) throw error('GMAIL_SCHEDULER_START_REQUIRED');
    return db.runTransaction(async (tx) => {
      const ref = root(ownerId);
      const state = ensure((await tx.get(ref)).data() || {});
      tx.set(ref, { ...state, config: validated, revision: state.revision + 1, previewRevision: null,
        automationActivated: false });
      return validated;
    });
  }
  async function beginPreview(ownerId) {
    const state = ensure((await root(ownerId).get()).data() || {});
    if (state.credentialTransition) throw error('GMAIL_SCHEDULER_CREDENTIAL_TRANSITION');
    if (state.config.enabled) throw error('GMAIL_SCHEDULER_PAUSE_REQUIRED');
    return { config: state.config, revision: state.revision };
  }
  // The trusted preview adapter calls this only after a complete, successful preview.
  async function markPreview(ownerId, revision) {
    if (!Number.isSafeInteger(revision) || revision < 0) throw error('GMAIL_SCHEDULER_INVALID_PREVIEW');
    return db.runTransaction(async (tx) => {
      const ref = root(ownerId);
      const state = ensure((await tx.get(ref)).data() || {});
      if (state.credentialTransition) throw error('GMAIL_SCHEDULER_CREDENTIAL_TRANSITION');
      if (state.config.enabled || state.revision !== revision) throw error('GMAIL_SCHEDULER_PREVIEW_STALE');
      tx.set(ref, { ...state, previewRevision: revision });
      return { status: 'preview_ready' };
    });
  }
  async function invalidatePreview(ownerId) {
    return db.runTransaction(async (tx) => {
      const ref = root(ownerId);
      const state = ensure((await tx.get(ref)).data() || {});
      tx.set(ref, { ...state, config: { ...state.config, enabled: false },
        revision: state.revision + 1, previewRevision: null, automationActivated: false });
      return { status: 'paused' };
    });
  }
  async function start(ownerId) {
    return db.runTransaction(async (tx) => {
      const ref = root(ownerId);
      const state = ensure((await tx.get(ref)).data() || {});
      if (state.blocked) throw error('GMAIL_SCHEDULER_ATTENTION_REQUIRED');
      if (state.credentialTransition) throw error('GMAIL_SCHEDULER_CREDENTIAL_TRANSITION');
      if (state.lease || state.config.enabled) throw error('GMAIL_SCHEDULER_START_UNAVAILABLE');
      if (state.previewRevision !== state.revision) throw error('GMAIL_SCHEDULER_PREVIEW_REQUIRED');
      tx.set(ref, { ...state, config: { ...state.config, enabled: true },
        revision: state.revision + 1, previewRevision: null, automationActivated: true });
      return { status: 'started' };
    });
  }
  async function beginCredentialTransition(ownerId, type, credentialRevision, credentialRef) {
    if (!['connect', 'disconnect', 'invalid_grant'].includes(type)) throw error('GMAIL_SCHEDULER_INVALID_TRANSITION');
    if (type === 'invalid_grant' && (typeof credentialRevision !== 'string' ||
        !/^[A-Za-z0-9_-]{32}$/.test(credentialRevision) ||
        !credentialRef || typeof credentialRef.get !== 'function')) throw error('GMAIL_SCHEDULER_INVALID_TRANSITION');
    const id = randomUUID();
    return db.runTransaction(async (tx) => {
      const ref = root(ownerId);
      const state = ensure((await tx.get(ref)).data() || {});
      if (state.credentialTransition) throw error('GMAIL_SCHEDULER_CREDENTIAL_TRANSITION');
      if (type === 'invalid_grant') {
        const credential = await tx.get(credentialRef);
        if (!credential.exists || credential.data()?.revision !== credentialRevision) {
          throw error('GMAIL_CREDENTIAL_CONFLICT');
        }
      }
      tx.set(ref, {
        ...state, config: { ...state.config, enabled: false }, revision: state.revision + 1,
        backgroundJob: state.backgroundJob?.status === 'running'
          ? { ...state.backgroundJob, status: 'failed', reason: 'credential_changed' } : state.backgroundJob,
        previewRevision: null, credentialTransition: { id, type, phase: 'pending',
          ...(type === 'invalid_grant' ? { credentialRevision } : {}) },
      });
      return { transitionId: id };
    });
  }
  async function finishCredentialTransition(ownerId, transitionId) {
    if (typeof transitionId !== 'string') throw error('GMAIL_SCHEDULER_TRANSITION_MISMATCH');
    return db.runTransaction(async (tx) => {
      const ref = root(ownerId);
      const state = ensure((await tx.get(ref)).data() || {});
      if (!state.credentialTransition || state.credentialTransition.id !== transitionId) {
        throw error('GMAIL_SCHEDULER_TRANSITION_MISMATCH');
      }
      const t = state.credentialTransition;
      if (t.phase !== 'committed' || typeof t.credentialRevision !== 'string' ||
          !/^[A-Za-z0-9_-]{32}$/.test(t.credentialRevision) ||
          !((t.type === 'connect' && t.evidence === 'connected') ||
            (t.type === 'invalid_grant' && t.evidence === 'reconnect_needed') ||
            (t.type === 'disconnect' && t.evidence === 'no_token'))) {
        throw error('GMAIL_SCHEDULER_TRANSITION_UNRESOLVED');
      }
      tx.set(ref, {
        ...state, config: { ...state.config, enabled: false }, revision: state.revision + 1,
        previewRevision: null, credentialTransition: null,
      });
      return { status: 'paused' };
    });
  }
  async function startBackground(ownerId, accountId, input, batchCount, now) {
    const time = nowMs(now);
    if (typeof accountId !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(accountId) ||
        !BACKGROUND_BATCH_COUNTS.includes(batchCount)) throw error('GMAIL_SCHEDULER_INVALID_BATCH');
    const config = validateGmailSchedulerConfig(input);
    if (config.enabled || config.maxMessages !== BACKGROUND_BATCH_SIZE) throw error('GMAIL_SCHEDULER_INVALID_BATCH');
    return db.runTransaction(async (tx) => {
      const ref = root(ownerId);
      const state = ensure((await tx.get(ref)).data() || {});
      if (state.blocked) throw error('GMAIL_SCHEDULER_ATTENTION_REQUIRED');
      if (state.credentialTransition) throw error('GMAIL_SCHEDULER_CREDENTIAL_TRANSITION');
      if (state.backgroundJob?.status === 'running') throw error('GMAIL_SCHEDULER_BATCH_ACTIVE');
      tx.set(ref, { ...state, backgroundJob: {
        id: randomUUID(), accountId, status: 'running', config, requestedBatches: batchCount,
        completedBatches: 0, processedMessages: 0, nextRunAt: time, seenHashes: [],
      } });
      return { status: 'started' };
    });
  }
  async function stopBackground(ownerId, reason = 'user_stopped') {
    if (!['user_stopped', 'owner_unavailable', 'credential_changed', 'automation_disabled'].includes(reason)) {
      throw error('GMAIL_SCHEDULER_INVALID_BATCH');
    }
    return db.runTransaction(async (tx) => {
      const ref = root(ownerId);
      const state = ensure((await tx.get(ref)).data() || {});
      if (state.backgroundJob?.status !== 'running') return { status: 'not_running' };
      tx.set(ref, { ...state, backgroundJob: { ...state.backgroundJob,
        status: reason === 'user_stopped' ? 'stopped' : 'failed', reason } });
      return { status: 'stopped' };
    });
  }
  async function claimRun(ownerId, now, type, options = {}) {
    const time = nowMs(now);
    return db.runTransaction(async (tx) => {
      const ref = root(ownerId);
      const state = ensure((await tx.get(ref)).data() || {});
      if (state.lease) {
        if (!Number.isFinite(state.lease.expiresAt) || state.lease.expiresAt <= time) {
          tx.set(ref, block(state, 'interrupted', now));
          recordRun(tx, ref, state.lease, 'interrupted', now);
          return { status: 'attention_required' };
        }
        return { status: 'busy' };
      }
      if (state.blocked) return { status: 'attention_required' };
      if (state.credentialTransition) return { status: 'credential_transition' };
      if (type === 'background') {
        const job = state.backgroundJob;
        if (!job || job.status !== 'running') return { status: 'not_running' };
        if (job.accountId !== options.accountId) {
          tx.set(ref, { ...state, blocked: true, recoverAfter: time, revision: state.revision + 1,
            config: { ...state.config, enabled: false }, previewRevision: null,
            backgroundJob: { ...job, status: 'failed', reason: 'credential_changed' } });
          return { status: 'attention_required' };
        }
        if (job.nextRunAt > time) return { status: 'backoff' };
      } else if (type === 'scheduled') {
        if (!state.config.enabled) return { status: 'paused' };
        if (!state.automationActivated) {
          tx.set(ref, { ...state, config: { ...state.config, enabled: false },
            revision: state.revision + 1, previewRevision: null });
          return { status: 'paused' };
        }
        if (!inWindow(state.config, now)) return { status: 'outside_window' };
        if (state.nextRunAt > time) return { status: 'backoff' };
      } else {
        if (state.config.enabled) return { status: 'pause_required' };
        if (state.previewRevision !== state.revision) return { status: 'preview_required' };
        if (options.revision !== undefined && options.revision !== state.revision) return { status: 'preview_required' };
      }
      let delayMinutes = state.config.intervalMinutes;
      if (type === 'scheduled' && state.config.scheduleMode === 'automatic') {
        const sample = random();
        if (typeof sample !== 'number' || !Number.isFinite(sample) || sample < 0 || sample >= 1) {
          throw error('GMAIL_SCHEDULER_INVALID_RANDOM');
        }
        delayMinutes += Math.floor(sample * Math.min(delayMinutes, 1441 - delayMinutes));
      }
      const lease = { id: randomUUID(), revision: state.revision, expiresAt: time + LEASE_MS,
        runType: type === 'background' ? 'batch' : type,
        ...(type === 'background' ? { backgroundJobId: state.backgroundJob.id } : {}) };
      tx.set(ref, { ...state, lease, nextRunAt: type === 'scheduled' ? time + delayMinutes * 60_000 : state.nextRunAt });
      return { status: 'claimed', lease, config: type === 'background' ? state.backgroundJob.config : state.config,
        ...(type === 'background' ? { seenHashes: state.backgroundJob.seenHashes } : {}) };
    });
  }
  const claim = (ownerId, now) => claimRun(ownerId, now, 'scheduled');
  const claimBackground = (ownerId, accountId, now) => claimRun(ownerId, now, 'background', { accountId });
  // Internal ledger primitive: callers must independently authorize the owner, selection and destinations.
  const claimImmediate = (ownerId, type, now, revision) => {
    if (!['manual', 'batch'].includes(type)) throw error('GMAIL_SCHEDULER_INVALID_RUN_TYPE');
    return claimRun(ownerId, now, type, { revision });
  };
  async function reserve(ownerId, lease, messageId, kind, now, id, probability = 1, random = Math.random) {
    const time = nowMs(now);
    if (typeof messageId !== 'string' || !messageId || messageId.length > 256 ||
        !['click', 'unsubscribe', 'mark_read', 'trash'].includes(kind) ||
        (id !== undefined && (typeof id !== 'string' || !/^[0-9a-f]{64}$/.test(id))) ||
        typeof probability !== 'number' || !Number.isFinite(probability) || probability < 0 || probability > 1 ||
        typeof random !== 'function') throw error('GMAIL_SCHEDULER_INVALID_ACTION');
    return db.runTransaction(async (tx) => {
      const ref = root(ownerId);
      const legacyRef = ref.collection('actions').doc(hash(JSON.stringify([messageId, kind])));
      const actionRef = id !== undefined
        ? ref.collection('actions').doc(hash(JSON.stringify([messageId, kind, id]))) : legacyRef;
      const [snapshot, action, legacy] = await Promise.all([
        tx.get(ref), tx.get(actionRef), actionRef === legacyRef ? Promise.resolve(null) : tx.get(legacyRef),
      ]);
      const state = ensure(snapshot.data() || {});
      if (!state.lease || state.lease.id !== lease.id || state.lease.expiresAt <= time ||
          state.blocked || state.credentialTransition || state.lease.revision !== lease.revision ||
          (lease.backgroundJobId
            ? !state.backgroundJob || state.backgroundJob.id !== lease.backgroundJobId ||
              state.backgroundJob.status !== 'running'
            : state.revision !== lease.revision || (runType(state.lease) === 'scheduled'
            ? !state.config.enabled || !inWindow(state.config, now)
            : state.config.enabled || state.previewRevision !== state.revision))) {
        return { status: 'stopped' };
      }
      if (action.exists || legacy?.exists) {
        return { status: 'duplicate', previousStatus: (action.exists ? action : legacy).data().status };
      }
      const sample = random();
      if (typeof sample !== 'number' || !Number.isFinite(sample) || sample < 0 || sample >= 1) {
        throw error('GMAIL_SCHEDULER_INVALID_RANDOM');
      }
      const selected = sample < probability;
      tx.set(actionRef, { status: selected ? 'pending' : 'skipped', kind, at: now.toISOString() });
      return { status: selected ? 'reserved' : 'skipped' };
    });
  }
  async function finishAction(ownerId, lease, messageId, kind, outcome, now, id, counts) {
    nowMs(now);
    if (id !== undefined && (typeof id !== 'string' || !/^[0-9a-f]{64}$/.test(id))) {
      throw error('GMAIL_SCHEDULER_INVALID_ACTION');
    }
    return db.runTransaction(async (tx) => {
      const ref = root(ownerId);
      const actionRef = ref.collection('actions').doc(hash(JSON.stringify(
        id !== undefined ? [messageId, kind, id] : [messageId, kind])));
      const [snapshot, action] = await Promise.all([tx.get(ref), tx.get(actionRef)]);
      const state = ensure(snapshot.data() || {});
      if (!state.lease || state.lease.id !== lease.id || !action.exists || action.data().status !== 'pending') {
        throw error('GMAIL_SCHEDULER_LEASE_LOST');
      }
      const safe = ['http_2xx', 'unsupported'].includes(outcome);
      tx.set(actionRef, { status: outcome, kind, at: now.toISOString() });
      if (!safe) {
        tx.set(ref, block(state, outcome, now, counts));
        recordRun(tx, ref, state.lease, outcome, now, counts);
      }
    });
  }
  async function end(ownerId, lease, reason, now, counts, completedIds) {
    nowMs(now);
    if (completedIds !== undefined && (!Array.isArray(completedIds) ||
        completedIds.length > BACKGROUND_BATCH_SIZE ||
        completedIds.some((id) => typeof id !== 'string' || !/^[A-Za-z0-9_-]{1,256}$/.test(id)) ||
        new Set(completedIds).size !== completedIds.length)) throw error('GMAIL_SCHEDULER_INVALID_MESSAGES');
    return db.runTransaction(async (tx) => {
      const ref = root(ownerId);
      const state = ensure((await tx.get(ref)).data() || {});
      if (!state.lease || state.lease.id !== lease.id) return;
      if (reason !== 'completed' && reason !== 'stopped') {
        tx.set(ref, block(state, reason, now, counts));
      } else {
        let job = state.backgroundJob;
        if (lease.backgroundJobId && job?.id === lease.backgroundJobId && job.status === 'running') {
          if (reason !== 'completed' || !completedIds) {
            job = { ...job, status: 'failed', reason: 'interrupted' };
          } else {
            const hashes = completedIds.map(hash);
            if (hashes.some((value) => job.seenHashes.includes(value))) throw error('GMAIL_SCHEDULER_INVALID_MESSAGES');
            const completedBatches = job.completedBatches + 1;
            job = { ...job, completedBatches, processedMessages: job.processedMessages + completedIds.length,
              seenHashes: [...job.seenHashes, ...hashes], nextRunAt: now.getTime() + BACKGROUND_INTERVAL_MS,
              status: !completedIds.length || completedBatches >= job.requestedBatches ? 'completed' : 'running',
              ...(!completedIds.length ? { reason: 'mailbox_exhausted' } : {}) };
          }
        }
        tx.set(ref, { ...state, backgroundJob: job, lease: null, history: history(state, {
          at: now.toISOString(), event: 'run', runType: runType(state.lease), status: reason,
          ...(counts ? { counts } : {}),
        }) });
      }
      recordRun(tx, ref, state.lease, reason, now, counts);
    });
  }
  async function getHistory(ownerId, year, month) {
    if (!Number.isInteger(year) || year < 1970 || year > 9998 ||
        !Number.isInteger(month) || month < 1 || month > 12) throw error('GMAIL_SCHEDULER_INVALID_HISTORY');
    const start = new Date(Date.UTC(year, month - 1, 1) - 2 * 86400000).toISOString();
    const end = new Date(Date.UTC(year, month, 1) + 2 * 86400000).toISOString();
    const snapshot = await root(ownerId).collection('runs').where('at', '>=', start)
      .where('at', '<', end).orderBy('at', 'desc').limit(501).get();
    return { entries: snapshot.docs.slice(0, 500).map((doc) => doc.data()), incomplete: snapshot.docs.length > 500 };
  }
  async function getSummary(ownerId) {
    const snapshot = await root(ownerId).collection('runs').orderBy('at', 'desc')
      .select('at', 'event', 'runType', 'status', 'counts', 'processedCount').limit(501).get();
    const result = { runs: 0, processed: 0, http2xx: 0, processedIncomplete: false,
      http2xxIncomplete: false, incomplete: snapshot.docs.length > 500, last: null };
    for (const doc of snapshot.docs.slice(0, 500)) {
      const entry = doc.data();
      if (entry?.runType === 'sample') continue;
      if (!entry || entry.event !== 'run' || !['scheduled', 'manual', 'batch'].includes(entry.runType) ||
          typeof entry.at !== 'string' || !Number.isFinite(Date.parse(entry.at)) ||
          typeof entry.status !== 'string') throw error('GMAIL_SCHEDULER_INVALID_HISTORY');
      result.runs++;
      if (!result.last) result.last = { timestamp: entry.at, runType: entry.runType, status: entry.status };
      if (entry.processedCount !== undefined) {
        if (!Number.isSafeInteger(entry.processedCount) || entry.processedCount < 0 || entry.processedCount > 50) {
          throw error('GMAIL_SCHEDULER_INVALID_HISTORY');
        }
        result.processed += entry.processedCount;
      } else if (entry.counts?.examined !== 0) result.processedIncomplete = true;
      if (entry.counts?.http_2xx !== undefined) {
        if (!Number.isSafeInteger(entry.counts.http_2xx) || entry.counts.http_2xx < 0) {
          throw error('GMAIL_SCHEDULER_INVALID_HISTORY');
        }
        if (!Number.isSafeInteger(result.http2xx + entry.counts.http_2xx)) throw error('GMAIL_SCHEDULER_INVALID_HISTORY');
        result.http2xx += entry.counts.http_2xx;
      } else result.http2xxIncomplete = true;
    }
    return result;
  }
  async function recordSample(ownerId, status, counts, now) {
    nowMs(now);
    const fields = ['examined', 'unsupported', 'clickCandidates', 'clickSelected', 'unsubscribeCandidates', 'unsubscribeSelected'];
    if (!['complete', 'incomplete', 'approval_required', 'failed'].includes(status) || !counts ||
        Object.keys(counts).length !== fields.length ||
        fields.some((key) => !Number.isSafeInteger(counts[key]) || counts[key] < 0 || counts[key] > 500) ||
        counts.clickSelected > counts.clickCandidates || counts.unsubscribeSelected > counts.unsubscribeCandidates) {
      throw error('GMAIL_SCHEDULER_INVALID_SAMPLE');
    }
    const ref = root(ownerId).collection('runs').doc(randomUUID());
    await db.runTransaction(async (tx) => {
      tx.set(ref, { at: now.toISOString(), event: 'run', runType: 'sample', status, counts: { ...counts } });
    });
  }
  // Pausing prevents new reservations but cannot cancel a request already in flight.
  async function recover(ownerId, acknowledgement, now) {
    const time = nowMs(now);
    if (!acknowledgement || acknowledgement.acknowledgeUnknownOutcomes !== true ||
        Object.keys(acknowledgement).length !== 1) throw error('GMAIL_SCHEDULER_ACK_REQUIRED');
    return db.runTransaction(async (tx) => {
      const ref = root(ownerId);
      const state = ensure((await tx.get(ref)).data() || {});
      if (!state.blocked || state.lease || state.recoverAfter === null || time < state.recoverAfter) {
        throw error('GMAIL_SCHEDULER_RECOVERY_UNAVAILABLE');
      }
      tx.set(ref, {
        ...state, blocked: false, recoverAfter: null, revision: state.revision + 1, previewRevision: null,
        config: { ...state.config, enabled: false },
        history: history(state, { at: now.toISOString(), event: 'recovered' }),
      });
      return { status: 'recovered', enabled: false };
    });
  }
  return { getConfig, saveConfig, beginPreview, markPreview, invalidatePreview, start,
    beginCredentialTransition, finishCredentialTransition, startBackground, stopBackground, claim, claimBackground,
    claimImmediate, reserve, finishAction, end, recover, getHistory, getSummary, recordSample, recordMessage };
}

async function markProcessedRead({ store, actions, binding, lease, messageId, clock, counts, requireConfirmed = false }) {
  const { ownerId } = binding;
  const reservation = await store.reserve(ownerId, lease, messageId, 'mark_read', clock());
  if (reservation.status === 'duplicate') {
    return requireConfirmed && reservation.previousStatus !== 'http_2xx' ? 'unsupported' : 'complete';
  }
  if (reservation.status !== 'reserved') return 'stopped';
  let outcome;
  try {
    const result = await actions.markAsRead({ ...binding, messageId });
    outcome = result?.status === 'complete' ? 'http_2xx'
      : ['approval_required', 'unsupported'].includes(result?.status) ? result.status : 'unknown';
  } catch { outcome = 'unknown'; }
  await store.finishAction(ownerId, lease, messageId, 'mark_read', outcome, clock(), undefined, counts);
  return outcome === 'http_2xx' ? 'complete' : outcome;
}

async function trashProcessedMessage({ store, actions, binding, lease, messageId, clock, counts }) {
  const { ownerId } = binding;
  const reservation = await store.reserve(ownerId, lease, messageId, 'trash', clock());
  if (reservation.status === 'duplicate') {
    if (reservation.previousStatus === 'http_2xx') return 'previously_recorded';
    if (reservation.previousStatus === 'unsupported') return 'unsupported';
    await store.end(ownerId, lease, 'unknown', clock(), counts);
    return 'unknown';
  }
  if (reservation.status !== 'reserved') return 'stopped';
  let outcome;
  try {
    const result = await actions.trashProcessed({ ...binding, messageId });
    outcome = result?.status === 'complete' ? 'http_2xx'
      : ['approval_required', 'unsupported'].includes(result?.status) ? result.status : 'unknown';
  } catch { outcome = 'unknown'; }
  await store.finishAction(ownerId, lease, messageId, 'trash', outcome, clock(), undefined, counts);
  return outcome === 'http_2xx' ? 'trashed' : outcome;
}

function createGmailScheduler({ store, actions, clock = () => new Date(), random = Math.random,
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)), logger = console }) {
  const log = (event, status, counts) => {
    try { logger.info?.({ component: 'gmail_scheduler', event, status, ...(counts ? { counts } : {}) }); } catch { /* Diagnostics cannot affect safety. */ }
  };
  async function run(ownerId, backgroundAccountId) {
    ownerKey(ownerId);
    let lease;
    const counts = { examined: 0, http_2xx: 0, unsupported: 0, duplicate: 0, skipped: 0 };
    try {
      const background = backgroundAccountId !== undefined;
      const claim = background ? await store.claimBackground(ownerId, backgroundAccountId, clock())
        : await store.claim(ownerId, clock());
      if (claim.status !== 'claimed') {
        log('run', claim.status);
        return { status: claim.status, counts };
      }
      lease = claim.lease;
      const config = validateGmailSchedulerConfig(claim.config);
      let list;
      try {
        list = await actions.listMessages({ ownerId, queryWindowHours: config.queryWindowHours, maxMessages: config.maxMessages,
          searchQuery: config.searchQuery,
          ...(background ? { excludeMessageHashes: claim.seenHashes, inboxOnly: true } : {}) });
      } catch {
        await store.end(ownerId, lease, 'list_failed', clock(), counts);
        log('run', 'list_failed', counts);
        return { status: 'list_failed', counts };
      }
      if (list?.status !== 'complete') {
        const status = list?.status === 'approval_required' ? 'approval_required' : 'list_failed';
        await store.end(ownerId, lease, status, clock(), counts);
        log('run', status, counts);
        return { status, counts };
      }
      if (typeof list.incomplete !== 'boolean') throw error('GMAIL_SCHEDULER_INVALID_MESSAGES');
      if (list.incomplete) {
        await store.end(ownerId, lease, 'incomplete', clock(), counts);
        log('run', 'incomplete', counts);
        return { status: 'incomplete', counts };
      }
      if (!Array.isArray(list.messages) || list.messages.length > config.maxMessages ||
          list.messages.some((m) => !m || typeof m.id !== 'string' || !m.id || m.id.length > 256)) {
        throw error('GMAIL_SCHEDULER_INVALID_MESSAGES');
      }
      if (background && (list.messages.some((message) =>
        !/^[A-Za-z0-9_-]{1,256}$/.test(message.id) || claim.seenHashes.includes(hash(message.id))) ||
        new Set(list.messages.map((message) => message.id)).size !== list.messages.length)) {
        throw error('GMAIL_SCHEDULER_INVALID_MESSAGES');
      }
      const seen = new Set();
      for (const message of list.messages) {
        if (seen.has(message.id)) continue;
        seen.add(message.id);
        counts.examined++;
        const index = counts.examined - 1;
        const detail = { status: 'in_progress', click2xx: 0, unsubscribe2xx: 0, skipped: 0, duplicate: 0, unsupported: 0 };
        let safeToTrash = true;
        const recorded = await store.recordMessage(ownerId, lease, index, message, detail, clock());
        if (recorded?.status === 'stopped') {
          await store.end(ownerId, lease, 'stopped', clock(), counts);
          return { status: 'stopped', counts };
        }
        const candidates = await actions.candidates({ ownerId, messageId: message.id });
        if (candidates?.status === 'unsupported') {
          counts.unsupported++;
          await store.recordMessage(ownerId, lease, index, message, { ...detail, status: 'unsupported' }, clock());
          if (background) {
            await store.end(ownerId, lease, 'incomplete', clock(), counts);
            return { status: 'incomplete', counts };
          }
          continue;
        }
        if (candidates?.status !== 'complete') {
          const status = candidates?.status === 'approval_required' ? 'approval_required' : 'list_failed';
          await store.end(ownerId, lease, status, clock(), counts);
          return { status, counts };
        }
        if (!Array.isArray(candidates.links) || candidates.links.length > 50 ||
            candidates.links.some((link) => !link || !['click', 'unsubscribe'].includes(link.kind) ||
              typeof link.id !== 'string' || !/^[0-9a-f]{64}$/.test(link.id)) ||
            new Set(candidates.links.map((link) => link.id)).size !== candidates.links.length) {
          throw error('GMAIL_SCHEDULER_INVALID_LINKS');
        }
        for (const { kind, id } of candidates.links) {
          const probability = kind === 'click' ? config.clickProbability : config.unsubscribeProbability;
          const reservation = await store.reserve(ownerId, lease, message.id, kind, clock(), id, probability, random);
          if (reservation.status === 'duplicate') {
            if (!['http_2xx', 'skipped'].includes(reservation.previousStatus)) {
              safeToTrash = false;
              if (background) {
                await store.end(ownerId, lease, 'unknown', clock(), counts);
                return { status: 'unknown', counts };
              }
            }
            counts.duplicate++; detail.duplicate++; continue;
          }
          if (reservation.status === 'skipped') { counts.skipped++; detail.skipped++; continue; }
          if (reservation.status !== 'reserved') {
            await store.end(ownerId, lease, 'stopped', clock(), counts);
            log('run', 'stopped', counts);
            return { status: 'stopped', counts };
          }
          let outcome;
          try {
            const result = await actions.execute({ ownerId, messageId: message.id, kind, id });
            outcome = ['http_2xx', 'http_redirect', 'unsupported', 'approval_required', 'http_non_2xx', 'unknown'].includes(result?.status)
              ? result.status : 'unknown';
          } catch (error) { outcome = error?.code === 'POLICY_DENIED' ? 'policy_denied' : 'unknown'; }
          await store.finishAction(ownerId, lease, message.id, kind, outcome, clock(), id, counts);
          if (outcome !== 'http_2xx' && outcome !== 'unsupported') {
            log('run', outcome, counts);
            return { status: outcome, counts };
          }
          counts[outcome]++;
          if (outcome === 'http_2xx') detail[kind === 'click' ? 'click2xx' : 'unsubscribe2xx']++;
          else {
            detail.unsupported++; safeToTrash = false;
            if (background) {
              await store.recordMessage(ownerId, lease, index, message, { ...detail, status: 'unsupported' }, clock());
              await store.end(ownerId, lease, 'incomplete', clock(), counts);
              return { status: 'incomplete', counts };
            }
          }
          if (config.delayMs) await sleep(config.delayMs);
        }
        if (config.markAsRead) {
          const outcome = await markProcessedRead({ store, actions, binding: { ownerId }, lease,
            messageId: message.id, clock, counts, requireConfirmed: config.trashAfterEngagement });
          if (outcome === 'stopped') {
            await store.end(ownerId, lease, 'stopped', clock(), counts);
            return { status: 'stopped', counts };
          }
          if (outcome === 'unsupported') {
            counts.unsupported++;
            await store.recordMessage(ownerId, lease, index, message, { ...detail, status: 'unsupported' }, clock());
            if (background) {
              await store.end(ownerId, lease, 'incomplete', clock(), counts);
              return { status: 'incomplete', counts };
            }
            continue;
          }
          if (outcome !== 'complete') return { status: outcome, counts };
        }
        if (config.trashAfterEngagement) {
          if (!safeToTrash) {
            await store.recordMessage(ownerId, lease, index, message, { ...detail, status: 'unsupported' }, clock());
            if (background) {
              await store.end(ownerId, lease, 'incomplete', clock(), counts);
              return { status: 'incomplete', counts };
            }
            continue;
          }
          const outcome = await trashProcessedMessage({ store, actions, binding: { ownerId }, lease,
            messageId: message.id, clock, counts });
          if (outcome === 'stopped') {
            await store.end(ownerId, lease, 'stopped', clock(), counts);
            return { status: 'stopped', counts };
          }
          if (outcome === 'unsupported') {
            counts.unsupported++;
            await store.recordMessage(ownerId, lease, index, message, { ...detail, status: 'unsupported' }, clock());
            if (background) {
              await store.end(ownerId, lease, 'incomplete', clock(), counts);
              return { status: 'incomplete', counts };
            }
            continue;
          }
          if (!['trashed', 'previously_recorded'].includes(outcome)) return { status: outcome, counts };
          detail.trashStatus = outcome;
        }
        const completedRecord = await store.recordMessage(ownerId, lease, index, message, { ...detail, status: 'completed' }, clock());
        if (completedRecord?.status === 'stopped') {
          await store.end(ownerId, lease, 'stopped', clock(), counts);
          return { status: 'stopped', counts };
        }
      }
      await store.end(ownerId, lease, 'completed', clock(), counts,
        background ? list.messages.map((message) => message.id) : undefined);
      log('run', 'completed', counts);
      return { status: 'completed', counts };
    } catch {
      if (lease) {
        try { await store.end(ownerId, lease, 'internal_error', clock(), counts); } catch { /* Lease remains to fail closed. */ }
      }
      log('run', 'internal_error', counts);
      return { status: 'internal_error', counts };
    }
  }
  return {
    getConfig: (ownerId) => store.getConfig(ownerId),
    getHistory: (ownerId, year, month) => store.getHistory(ownerId, year, month),
    getSummary: (ownerId) => store.getSummary(ownerId),
    recordSample: (ownerId, status, counts) => store.recordSample(ownerId, status, counts, clock()),
    saveConfig: (ownerId, config) => store.saveConfig(ownerId, config),
    beginPreview: (ownerId) => store.beginPreview(ownerId),
    markPreview: (ownerId, revision) => store.markPreview(ownerId, revision),
    invalidatePreview: (ownerId) => store.invalidatePreview(ownerId),
    start: (ownerId) => store.start(ownerId),
    startBackground: (ownerId, accountId, config, batchCount) =>
      store.startBackground(ownerId, accountId, config, batchCount, clock()),
    stopBackground: (ownerId, reason) => store.stopBackground(ownerId, reason),
    beginCredentialTransition: (ownerId, type, credentialRevision, credentialRef) =>
      store.beginCredentialTransition(ownerId, type, credentialRevision, credentialRef),
    finishCredentialTransition: (ownerId, transitionId) => store.finishCredentialTransition(ownerId, transitionId),
    recover: (ownerId, acknowledgement) => store.recover(ownerId, acknowledgement, clock()),
    run,
  };
}

function createGmailImmediateRunner({ store, actions, clock = () => new Date(), random = Math.random,
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)) }) {
  async function run({ ownerId, accountId, runType, messageIds, settings, expectedRevision }) {
    ownerKey(ownerId);
    if (typeof accountId !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(accountId) ||
        !['manual', 'batch'].includes(runType) || !Array.isArray(messageIds) ||
        messageIds.length < 1 || messageIds.length > 50 ||
        (runType === 'manual' && (settings ? messageIds.length > 20 : messageIds.length !== 1)) ||
        messageIds.some((id) => typeof id !== 'string' || !/^[A-Za-z0-9_-]{1,256}$/.test(id)) ||
        new Set(messageIds).size !== messageIds.length) throw error('GMAIL_SCHEDULER_INVALID_SELECTION');
    messageIds = [...messageIds];
    let lease;
    const counts = { examined: 0, http_2xx: 0, unsupported: 0, duplicate: 0, skipped: 0 };
    const binding = { ownerId, accountId };
    async function stop(status) {
      await store.end(ownerId, lease, status === 'selection_changed' ? 'stopped' : status, clock(), counts);
      return { status, counts };
    }
    try {
      const claim = await store.claimImmediate(ownerId, runType, clock(), expectedRevision);
      if (claim.status !== 'claimed') return { status: claim.status, counts };
      lease = claim.lease;
      const config = validateGmailSchedulerConfig(settings ? { ...claim.config, ...settings, enabled: false } : claim.config);
      if (messageIds.length > config.maxMessages) return await stop('selection_changed');
      let list;
      try {
        list = await actions.listMessages({ ...binding, queryWindowHours: config.queryWindowHours, maxMessages: config.maxMessages,
          searchQuery: config.searchQuery, ...(settings ? { inboxOnly: true } : {}) });
      } catch {
        return await stop('list_failed');
      }
      if (list?.status !== 'complete') return await stop(list?.status === 'approval_required' ? 'approval_required' : 'list_failed');
      if (typeof list.incomplete !== 'boolean') throw error('GMAIL_SCHEDULER_INVALID_MESSAGES');
      if (list.incomplete) return await stop('incomplete');
      if (!Array.isArray(list.messages) || list.messages.length > config.maxMessages ||
          list.messages.some((m) => !m || typeof m.id !== 'string' || !/^[A-Za-z0-9_-]{1,256}$/.test(m.id)) ||
          new Set(list.messages.map((m) => m.id)).size !== list.messages.length) throw error('GMAIL_SCHEDULER_INVALID_MESSAGES');
      const available = new Map(list.messages.map((message) => [message.id, message]));
      if (messageIds.some((id) => !available.has(id))) return await stop('selection_changed');
      for (const messageId of messageIds) {
        counts.examined++;
        const index = counts.examined - 1;
        const message = available.get(messageId);
        const detail = { status: 'in_progress', click2xx: 0, unsubscribe2xx: 0, skipped: 0, duplicate: 0, unsupported: 0 };
        let safeToTrash = true;
        await store.recordMessage(ownerId, lease, index, message, detail, clock());
        const candidates = await actions.candidates({ ...binding, messageId });
        if (candidates?.status !== 'complete') {
          if (candidates?.status === 'unsupported') {
            counts.unsupported++;
            await store.recordMessage(ownerId, lease, index, message, { ...detail, status: 'unsupported' }, clock());
          }
          return await stop(candidates?.status === 'approval_required' ? 'approval_required' :
            candidates?.status === 'unsupported' ? 'incomplete' : 'list_failed');
        }
        if (!Array.isArray(candidates.links) || candidates.links.length > 50 ||
            candidates.links.some((link) => !link || !['click', 'unsubscribe'].includes(link.kind) ||
              typeof link.id !== 'string' || !/^[0-9a-f]{64}$/.test(link.id)) ||
            new Set(candidates.links.map((link) => link.id)).size !== candidates.links.length) {
          throw error('GMAIL_SCHEDULER_INVALID_LINKS');
        }
        for (const { kind, id } of candidates.links) {
          const probability = kind === 'click' ? config.clickProbability : config.unsubscribeProbability;
          const reservation = await store.reserve(ownerId, lease, messageId, kind, clock(), id, probability, random);
          if (reservation.status === 'duplicate') {
            if (!['http_2xx', 'skipped'].includes(reservation.previousStatus)) safeToTrash = false;
            counts.duplicate++; detail.duplicate++; continue;
          }
          if (reservation.status === 'skipped') { counts.skipped++; detail.skipped++; continue; }
          if (reservation.status !== 'reserved') return await stop('stopped');
          let outcome;
          try {
            const result = await actions.execute({ ...binding, messageId, kind, id });
            outcome = ['http_2xx', 'http_redirect', 'unsupported', 'approval_required', 'http_non_2xx', 'unknown'].includes(result?.status)
              ? result.status : 'unknown';
          } catch (error) { outcome = error?.code === 'POLICY_DENIED' ? 'policy_denied' : 'unknown'; }
          await store.finishAction(ownerId, lease, messageId, kind, outcome, clock(), id, counts);
          if (outcome !== 'http_2xx') {
            if (outcome === 'unsupported') {
              counts.unsupported++; detail.unsupported++;
              await store.recordMessage(ownerId, lease, index, message, { ...detail, status: 'unsupported' }, clock());
              return await stop('incomplete');
            }
            return { status: outcome, counts };
          }
          counts.http_2xx++;
          detail[kind === 'click' ? 'click2xx' : 'unsubscribe2xx']++;
          if (config.delayMs) await sleep(config.delayMs);
        }
        if (config.markAsRead) {
          const outcome = await markProcessedRead({ store, actions, binding, lease, messageId, clock, counts,
            requireConfirmed: config.trashAfterEngagement });
          if (outcome === 'stopped') return await stop('stopped');
          if (outcome === 'unsupported') {
            counts.unsupported++;
            await store.recordMessage(ownerId, lease, index, message, { ...detail, status: 'unsupported' }, clock());
            return await stop('incomplete');
          }
          if (outcome !== 'complete') return { status: outcome, counts };
        }
        if (config.trashAfterEngagement) {
          if (!safeToTrash) {
            await store.recordMessage(ownerId, lease, index, message, { ...detail, status: 'unsupported' }, clock());
            return await stop('incomplete');
          }
          const outcome = await trashProcessedMessage({ store, actions, binding, lease, messageId, clock, counts });
          if (outcome === 'stopped') return await stop('stopped');
          if (outcome === 'unsupported') {
            counts.unsupported++;
            await store.recordMessage(ownerId, lease, index, message, { ...detail, status: 'unsupported' }, clock());
            return await stop('incomplete');
          }
          if (!['trashed', 'previously_recorded'].includes(outcome)) return { status: outcome, counts };
          detail.trashStatus = outcome;
        }
        await store.recordMessage(ownerId, lease, index, message, { ...detail, status: 'completed' }, clock());
      }
      return await stop('completed');
    } catch {
      if (lease) {
        try { await store.end(ownerId, lease, 'internal_error', clock(), counts); } catch { /* Lease remains to fail closed. */ }
      }
      return { status: 'internal_error', counts };
    }
  }
  return { run };
}

module.exports = { createGmailScheduler, createGmailSchedulerStore, createGmailImmediateRunner,
  validateGmailSchedulerConfig, DEFAULT_CONFIG, LEASE_MS };
