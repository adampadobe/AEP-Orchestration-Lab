'use strict';

const { digest, invalid, uuid } = require('./demoRecipeContract');
const { validateSteps } = require('./demoSetupAdapters');

function createDemoSetupCoordinator({ store, adapters, readiness, now = Date.now }) {
  async function preview(scope, input) {
    const instance = await store.get(scope, uuid(input.instanceId, 'instanceId'));
    if (input.expectedRevision !== instance.revision) throw invalid('Instance revision changed; reload before preview.', 409);
    const requests = validateSteps(input.steps, instance);
    const requestFingerprint = digest({ instanceId: instance.instanceId, revision: instance.revision, steps: requests });
    const old = await store.getIntent(scope, input.intentId, requestFingerprint);
    if (old) return old;
    const steps = [];
    for (const step of requests) steps.push({ ...step, reviewed: await adapters.preview(step) });
    return store.preview(scope, instance, steps, input.intentId, requestFingerprint);
  }
  async function apply(scope, input) {
    const original = await store.operation(scope, input.operationId);
    if (input.confirmed !== true || (original.steps.some((step) => step.reviewed.nonAtomicAcknowledgementRequired)
        && input.nonAtomicWriteAcknowledged !== true)) throw invalid('Explicit exact confirmation and any required separate non-atomic race acknowledgement are mandatory.');
    const operation = await store.claim(scope, input.operationId, input.fingerprint, input.confirmationPhrase);
    const deadline = Math.min(operation.expiresAt, now() + 75_000);
    let report;
    try {
      for (let index = 0; index < operation.steps.length; index += 1) {
        if (now() >= deadline) throw new Error('Execution window expired. Do not continue or replay this operation.');
        const step = operation.steps[index];
        await store.recordStep(scope, operation.operationId, index, 'submission-started', {});
        const submitted = await adapters.apply(step, step.reviewed, input.nonAtomicWriteAcknowledged === true);
        await store.recordStep(scope, operation.operationId, index, 'submitted', { submitted });
        const verified = await adapters.readback(step, step.reviewed, submitted);
        await store.recordStep(scope, operation.operationId, index, verified.state === 'verified' ? 'verified' : 'unverified', { submitted, readback: verified });
        if (verified.state !== 'verified') throw new Error('Readback is not verified. Dependent writes were stopped; recover the original operation read-only.');
      }
      const current = await store.get(scope, operation.instanceId);
      if (current.fingerprint !== operation.instanceFingerprint) throw new Error('Instance context changed while applying. Reconcile this operation.');
      report = await readiness.check(scope, current);
      await store.finish(scope, operation.operationId, 'verified');
    } catch (error) {
      console.error('[demoSetup] apply stopped', { operationId: operation.operationId, code: 'SETUP_RECONCILIATION_REQUIRED' });
      try { await store.finish(scope, operation.operationId, 'reconciliation-required'); }
      catch { console.error('[demoSetup] durable completion unavailable', { operationId: operation.operationId }); }
      return { ...await store.operation(scope, operation.operationId),
        warning: 'Execution stopped. The original intent cannot be replayed. Read-only recovery and manual reconciliation are required; the scope remains locked.' };
    }
    return { ...await store.operation(scope, operation.operationId), readiness: report,
      warning: 'Only reviewed resources were created. Bind the exact returned IDs in a new revision and review content/publication separately.' };
  }
  async function status(scope, operationId) {
    const operation = await store.operation(scope, uuid(operationId, 'operationId'));
    const current = await store.get(scope, operation.instanceId);
    const stale = current.fingerprint !== operation.instanceFingerprint;
    const observations = [];
    if (!stale && operation.state !== 'preview') {
      for (let index = 0; index < operation.steps.length; index += 1) {
        const result = operation.results[index];
        if (!result) break;
        const step = operation.steps[index];
        try { observations.push({ stepId: step.id, ...await adapters.readback(step, step.reviewed, result.submitted) }); }
        catch { observations.push({ stepId: step.id, state: 'unknown', detail: 'Read-only adapter recovery could not verify this write.' }); }
      }
    }
    return { ...operation, stale, observations,
      recovery: 'Read-only observations only. This never retries, resumes, deletes, unlocks or changes an operation. Uncertain writes require manual reconciliation.' };
  }
  return { preview, apply, status };
}

module.exports = { createDemoSetupCoordinator };
