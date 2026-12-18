'use strict';

const { randomUUID } = require('node:crypto');
const { getAdminFirestore } = require('./adminFirestore');
const { digest, invalid, uuid, validatePresentation, validateBindings } = require('./demoRecipeContract');

const TTL_MS = 15 * 60 * 1000;
const scopeKey = (scope) => digest(scope);
const lockKey = (scope) => digest({ orgId: scope.orgId, sandbox: scope.sandbox });
const sameScope = (record, scope) => record && record.scopeKey === scopeKey(scope);

function createDemoSetupStore({ db = getAdminFirestore, now = Date.now, randomId = randomUUID } = {}) {
  const instanceRef = (id) => db().collection('labDemoInstances').doc(uuid(id, 'instanceId'));
  const revisionRef = (id, revision) => instanceRef(id).collection('revisions').doc(String(revision));
  const operationRef = (id) => db().collection('labDemoSetupOperations').doc(uuid(id, 'operationId'));
  const lockRef = (scope) => db().collection('labDemoSetupLocks').doc(lockKey(scope));
  const requireInstance = (snap, scope) => {
    const record = snap.exists ? snap.data() : null;
    if (!sameScope(record, scope)) throw invalid('Instance not found in the authenticated scope.', 404);
    return record;
  };
  async function get(scope, id) { return requireInstance(await instanceRef(id).get(), scope); }
  async function save(scope, { instanceId, expectedRevision, presentation, bindings }) {
    const id = instanceId ? uuid(instanceId, 'instanceId') : randomId();
    const normalized = { presentation: validatePresentation(presentation), bindings: validateBindings(bindings) };
    return db().runTransaction(async (tx) => {
      const currentSnap = await tx.get(instanceRef(id));
      const lockSnap = await tx.get(lockRef(scope));
      if (lockSnap.exists && lockSnap.data().state === 'held') throw invalid('Setup scope is locked; recover its operation read-only first.', 409);
      const current = currentSnap.exists ? requireInstance(currentSnap, scope) : null;
      if ((current && expectedRevision !== current.revision) || (!current && expectedRevision !== undefined)) {
        throw invalid('Instance revision changed or does not exist. Reload before saving.', 409);
      }
      if (instanceId && !current) throw invalid('Instance not found in this scope.', 404);
      const revision = current ? current.revision + 1 : 1;
      const record = { instanceId: id, revision, ...normalized, scopeKey: scopeKey(scope),
        fingerprint: digest({ scope, revision, ...normalized }), updatedAt: new Date(now()).toISOString() };
      tx.set(instanceRef(id), record);
      tx.create(revisionRef(id, revision), record);
      return record;
    });
  }
  async function getIntent(scope, intentId, requestFingerprint) {
    uuid(intentId, 'intentId');
    const target = db().collection('labDemoSetupIntents').doc(digest({ scope, intentId }));
    const snap = await target.get();
    if (!snap.exists) return null;
    const record = snap.data();
    if (record.requestFingerprint !== requestFingerprint) throw invalid('intentId was already used for a different request.', 409);
    return operation(scope, record.operationId);
  }
  async function preview(scope, instance, steps, intentId, requestFingerprint) {
    uuid(intentId, 'intentId');
    // The intent is stable across browser/MCP and cannot be repurposed for another payload.
    const id = digest({ scope, intentId });
    const target = db().collection('labDemoSetupIntents').doc(id);
    return db().runTransaction(async (tx) => {
      const old = await tx.get(target);
      const current = requireInstance(await tx.get(instanceRef(instance.instanceId)), scope);
      if (current.fingerprint !== instance.fingerprint) throw invalid('Instance changed during preview.', 409);
      if (old.exists) {
        const record = old.data();
        if (record.requestFingerprint !== requestFingerprint) throw invalid('intentId was already used for a different request.', 409);
        const operation = await tx.get(operationRef(record.operationId));
        if (!operation.exists) throw invalid('The original intent receipt is unavailable; reconcile manually.', 409);
        return operation.data();
      }
      const operationId = randomId();
      const expiresAt = now() + TTL_MS;
      const fingerprint = digest({ scope, instance: instance.fingerprint, steps });
      const record = { operationId, intentId, scopeKey: scopeKey(scope), instanceId: instance.instanceId,
        revision: instance.revision, instanceFingerprint: instance.fingerprint, fingerprint, steps,
        state: 'preview', expiresAt, observedAt: new Date(now()).toISOString(),
        confirmationPhrase: `APPLY DEMO SETUP ${scope.sandbox} ${operationId} ${fingerprint.slice(0, 12)}`, results: [] };
      tx.create(operationRef(operationId), record);
      tx.create(target, { operationId, requestFingerprint });
      return record;
    });
  }
  async function operation(scope, operationId) {
    const snap = await operationRef(operationId).get();
    const record = snap.exists ? snap.data() : null;
    if (!sameScope(record, scope)) throw invalid('Operation not found in this scope.', 404);
    return record;
  }
  async function claim(scope, operationId, fingerprint, phrase) {
    return db().runTransaction(async (tx) => {
      const ref = operationRef(operationId);
      const snap = await tx.get(ref);
      const record = snap.exists ? snap.data() : null;
      if (!sameScope(record, scope)) throw invalid('Operation not found in this scope.', 404);
      const current = requireInstance(await tx.get(instanceRef(record.instanceId)), scope);
      const lock = await tx.get(lockRef(scope));
      if (record.state !== 'preview' || record.expiresAt <= now() || record.fingerprint !== fingerprint
          || record.confirmationPhrase !== phrase || current.fingerprint !== record.instanceFingerprint) {
        throw invalid('Preview is used, expired, changed or no longer matches the instance.', 409);
      }
      if (lock.exists && lock.data().state === 'held') throw invalid('Another setup operation holds this organisation/sandbox lock.', 409);
      // No automatic lease expiry: an abandoned process may have submitted an upstream write.
      tx.set(lockRef(scope), { state: 'held', operationId, scopeKey: scopeKey(scope) });
      tx.update(ref, { state: 'applying', startedAt: new Date(now()).toISOString() });
      return { ...record, state: 'applying' };
    });
  }
  async function recordStep(scope, operationId, index, state, result) {
    return db().runTransaction(async (tx) => {
      const ref = operationRef(operationId);
      const snap = await tx.get(ref);
      const record = snap.exists ? snap.data() : null;
      if (!sameScope(record, scope) || record.state !== 'applying') throw invalid('Operation is not applying in this scope.', 409);
      const results = [...record.results];
      results[index] = { stepId: record.steps[index].id, state, ...result, observedAt: new Date(now()).toISOString() };
      tx.update(ref, { results });
    });
  }
  async function finish(scope, operationId, state) {
    return db().runTransaction(async (tx) => {
      const ref = operationRef(operationId);
      const snap = await tx.get(ref);
      const record = snap.exists ? snap.data() : null;
      const lock = await tx.get(lockRef(scope));
      if (!sameScope(record, scope) || record.state !== 'applying'
          || !lock.exists || lock.data().operationId !== operationId) throw invalid('Setup lock changed; reconcile read-only.', 409);
      tx.update(ref, { state, finishedAt: new Date(now()).toISOString() });
      // Uncertainty deliberately retains the lock and blocks new intents and instance edits.
      if (state === 'verified') tx.update(lockRef(scope), { state: 'released' });
    });
  }
  return { get, save, getIntent, preview, operation, claim, recordStep, finish };
}

module.exports = { createDemoSetupStore, TTL_MS, scopeKey };
