'use strict';

const { createGmailScheduler, createGmailImmediateRunner } = require('./gmailScheduler');

const fail = (code) => Object.assign(new Error(code), { code });

// The injected executor must enforce the destination and network policy.
function createGmailClickOnlyExecutor({ execute } = {}) {
  if (typeof execute !== 'function') throw fail('CONFIGURATION_REQUIRED');
  return (url, context) => {
    if (context?.kind !== 'click') throw fail('POLICY_DENIED');
    return execute(url, { redirectMode: 'stop' });
  };
}

// Destination authorization remains the responsibility of the injected executor.
function createGmailEngagementLinkExecutor({ execute } = {}) {
  if (typeof execute !== 'function') throw fail('CONFIGURATION_REQUIRED');
  return (url, context) => {
    if (!['click', 'unsubscribe', 'open'].includes(context?.kind)) throw fail('POLICY_DENIED');
    return execute(url, { kind: context.kind, redirectMode: 'follow' });
  };
}

// Unregistered composition: the caller must supply independently authorized actions.
function createGmailEngagementExecution({ ownerId, verifyOwner, getAccountBinding, store, actions,
  clock, random, sleep, logger } = {}) {
  if (typeof ownerId !== 'string' || !ownerId || ownerId.length > 256 ||
      typeof verifyOwner !== 'function' || typeof getAccountBinding !== 'function' ||
      !store || !actions || ['listMessages', 'candidates', 'execute'].some((key) => typeof actions[key] !== 'function')) {
    throw fail('CONFIGURATION_REQUIRED');
  }
  const options = { store, clock, random, sleep, logger };
  const scheduler = createGmailScheduler({ ...options, actions });
  const immediate = createGmailImmediateRunner({ ...options, actions });
  const routeScheduler = { ...scheduler };
  delete routeScheduler.run;

  async function dispatch() {
    let verified;
    try { verified = await verifyOwner(ownerId); }
    catch {
      await scheduler.invalidatePreview(ownerId);
      await scheduler.stopBackground(ownerId, 'owner_unavailable');
      throw fail('GMAIL_DISPATCH_OWNER_UNAVAILABLE');
    }
    if (verified !== true) {
      await scheduler.invalidatePreview(ownerId);
      await scheduler.stopBackground(ownerId, 'owner_unavailable');
      throw fail('GMAIL_OWNER_REQUIRED');
    }
    const state = await scheduler.getConfig(ownerId);
    const job = state.backgroundJob;
    if (!state.config.enabled && job?.status !== 'running') return { status: 'paused' };
    let accountId;
    try { accountId = await getAccountBinding(ownerId); }
    catch {
      await scheduler.invalidatePreview(ownerId);
      await scheduler.stopBackground(ownerId, 'credential_changed');
      throw fail('GMAIL_DISPATCH_ACCOUNT_UNAVAILABLE');
    }
    if (typeof accountId !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(accountId)) {
      await scheduler.invalidatePreview(ownerId);
      await scheduler.stopBackground(ownerId, 'credential_changed');
      throw fail('GMAIL_REVIEW_EXPIRED');
    }
    const boundActions = Object.fromEntries(['listMessages', 'candidates', 'open', 'execute', 'markAsRead', 'trashProcessed']
      .filter((name) => typeof actions[name] === 'function')
      .map((name) => [name, (input) => actions[name]({ ...input, accountId })]));
    const currentTime = clock ? clock().getTime() : Date.now();
    const jobDue = job?.status === 'running' && Date.parse(job.nextRunAt) <= currentTime;
    if (!jobDue && !state.config.enabled) return { status: 'backoff' };
    return createGmailScheduler({ ...options, actions: boundActions }).run(ownerId, jobDue ? accountId : undefined);
  }

  return { scheduler: routeScheduler, immediate, dispatch };
}

module.exports = { createGmailClickOnlyExecutor, createGmailEngagementLinkExecutor, createGmailEngagementExecution };
