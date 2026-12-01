'use strict';

const { createHash, randomUUID } = require('node:crypto');
const admin = require('firebase-admin');
const drive = require('./imageHostingDrive');
const backups = require('./imageHostingBackups');
const customer = require('./labDemoCustomerService');

const PREVIEW_TTL_MS = 15 * 60 * 1000;
const WORK_DEADLINE_MS = 8.5 * 60 * 1000;

function services(deps = {}) {
  if (!deps.db && !admin.apps.some((app) => app.name === '[DEFAULT]')) admin.initializeApp();
  return { ...deps, db: deps.db || admin.firestore() };
}

function records(db, uid, collection) {
  return db.collection('imageHostingDrive').doc(drive.validUid(uid)).collection(collection);
}

function operationId(uid, key) {
  drive.validUid(uid);
  if (typeof key !== 'string' || !/^[A-Za-z0-9._:-]{8,120}$/.test(key)) throw drive.error('idempotency_key must be 8-120 letters, numbers, dots, underscores, colons or hyphens.');
  return createHash('sha256').update(JSON.stringify(['image-operation-v1', uid, key])).digest('hex');
}

function id(value, pattern) {
  if (typeof value !== 'string' || !pattern.test(value)) throw drive.error('Invalid Image Hosting receipt ID.');
  return value;
}

async function read(context, collection, value, deps) {
  const ref = records(deps.db, context.uid, collection).doc(value);
  const snap = await ref.get();
  if (!snap.exists || snap.data().workspaceSlug !== context.workspaceSlug) throw drive.error('Image Hosting receipt not found.', 404);
  return { ref, record: snap.data() };
}

async function savePreview(context, plan, dependencies = {}) {
  const deps = services(dependencies);
  const previewId = randomUUID();
  const now = (deps.now || Date.now)();
  const record = { ...plan, uid: context.uid, workspaceSlug: context.workspaceSlug, previewId,
    createdAt: new Date(now).toISOString(), expiresAt: Math.min(now + PREVIEW_TTL_MS, plan.expiresAt || Infinity) };
  await records(deps.db, context.uid, 'imagePreviews').doc(previewId).create(record);
  return record;
}

async function getPreview(context, previewId, dependencies = {}) {
  const deps = services(dependencies);
  const { record } = await read(context, 'imagePreviews', id(previewId, /^[a-f0-9-]{36}$/), deps);
  if (record.expiresAt <= (deps.now || Date.now)()) throw drive.error('Preview expired. Review a new preview before confirming.', 409);
  return record;
}

function project(record, now = Date.now()) {
  const uncertain = record.status === 'running' && now >= record.deadlineAt;
  return {
    id: record.id, kind: record.action, workspace: record.workspaceSlug,
    status: uncertain ? 'uncertain' : record.status, phase: record.phase,
    backupId: record.backupId || null, recoveryBackupId: record.recoveryBackupId || null,
    createdAt: record.createdAt, startedAt: record.startedAt || null,
    updatedAt: record.updatedAt, completedAt: record.completedAt || null,
    writeLeaseExpiresAt: record.writeLeaseExpiresAt ? new Date(record.writeLeaseExpiresAt).toISOString() : null,
    restored: record.restored || 0, deleted: record.deleted || 0,
    completionVerified: record.status === 'complete',
    verificationScope: record.status === 'complete' ? 'At completedAt; later edits are not covered.' : null,
    result: record.result || null, error: record.error || null,
    warnings: [
      ...(record.status === 'uncertain' ? ['Active writes may be partial. The write lease is retained until writeLeaseExpiresAt; inspect the saved recovery backup before any new action.'] : []),
      ...(uncertain ? ['Worker deadline passed. Do not replay. Inspect the active library and the recovery backup; the write lease expires after the hard worker timeout.'] : []),
      ...(record.lockReleaseError ? [`Write lock cleanup failed: ${record.lockReleaseError}`] : []),
    ],
  };
}

async function status(context, input, dependencies = {}) {
  const deps = services(dependencies);
  let value = input.operation_id;
  if (input.idempotency_key !== undefined) {
    const original = operationId(context.uid, input.idempotency_key);
    if (value !== undefined && value !== original) throw drive.error('operation_id and idempotency_key identify different requests.');
    value = original;
  }
  const { record } = await read(context, 'imageOperations', id(value, /^[a-f0-9]{64}$/), deps);
  return project(record, (deps.now || Date.now)());
}

async function submit(context, input, dependencies = {}) {
  const deps = services(dependencies);
  if (input.confirmed !== true || input.confirmed_workspace !== context.workspaceSlug) throw drive.error('Confirm the exact preview and owned workspace.');
  const value = operationId(context.uid, input.idempotency_key);
  const previewId = id(input.preview_id, /^[a-f0-9-]{36}$/);
  const ref = records(deps.db, context.uid, 'imageOperations').doc(value);
  const previewRef = records(deps.db, context.uid, 'imagePreviews').doc(previewId);
  const now = (deps.now || Date.now)();
  try {
    await deps.db.runTransaction(async (tx) => {
      const existing = await tx.get(ref);
      if (existing.exists) {
        if (existing.data().previewId !== previewId || existing.data().workspaceSlug !== context.workspaceSlug
          || existing.data().action !== deps.expectedAction || existing.data().previewToken !== input.preview_token
          || (input.backup_id !== undefined && existing.data().backupId !== input.backup_id)) {
          throw drive.error('This idempotency key already belongs to a different Image Hosting request.', 409);
        }
        return;
      }
      const snap = await tx.get(previewRef);
      if (!snap.exists || snap.data().workspaceSlug !== context.workspaceSlug) throw drive.error('Preview not found.', 404);
      const preview = snap.data();
      if (preview.action !== deps.expectedAction || preview.previewToken !== input.preview_token) throw drive.error('Confirm the exact preview token for this action.');
      if (input.backup_id !== undefined && preview.backupId !== input.backup_id) throw drive.error('backup_id does not match the reviewed preview.');
      if (preview.expiresAt <= now || preview.operationId) throw drive.error('Preview expired or already used. Inspect its original operation or review a new preview.', 409);
      const record = { ...preview, id: value, status: 'queued', phase: 'queued', mutationStarted: false,
        createdAt: new Date(now).toISOString(), updatedAt: new Date(now).toISOString() };
      delete record.operationId;
      tx.create(ref, record);
      tx.update(previewRef, { operationId: value });
    });
  } catch (error) {
    error.operationId = value;
    throw error;
  }
  return status(context, { operation_id: value }, deps);
}

async function processOperation(uid, value, dependencies = {}) {
  const deps = services(dependencies);
  const ref = records(deps.db, uid, 'imageOperations').doc(id(value, /^[a-f0-9]{64}$/));
  const now = () => (deps.now || Date.now)();
  let record;
  await deps.db.runTransaction(async (tx) => {
    record = undefined;
    const snap = await tx.get(ref);
    if (!snap.exists || snap.data().status !== 'queued') return;
    record = { ...snap.data(), status: 'running', phase: 'validating',
      startedAt: new Date(now()).toISOString(), updatedAt: new Date(now()).toISOString(), deadlineAt: now() + WORK_DEADLINE_MS };
    tx.update(ref, record);
  });
  if (!record) return;
  const context = { uid, workspaceSlug: record.workspaceSlug, sandbox: record.workspaceSlug };
  let lock;
  let mutationStarted = false;
  async function checkpoint(changes) {
    if (now() >= record.deadlineAt) throw drive.error('Image operation deadline reached. Inspect status and recovery backup; do not replay.', 409);
    const update = { ...changes, updatedAt: new Date(now()).toISOString() };
    await ref.update(update);
    Object.assign(record, update);
  }
  async function beforeActiveMutation() {
    await lock.assertHeld();
    await checkpoint({ mutationStarted: true });
    mutationStarted = true;
  }
  try {
    if (record.uid !== uid || record.expiresAt <= now()) throw drive.error('Queued image request expired or has invalid ownership.', 409);
    if (typeof deps.verifyWorkspace !== 'function' || await deps.verifyWorkspace(uid) !== context.workspaceSlug) {
      throw drive.error('The colleague no longer owns this workspace.', 403);
    }
    lock = await (deps.acquireWrite || customer.acquireImageWrite)(context, value, { firestore: deps.db, now: deps.now });
    await checkpoint({ writeLeaseExpiresAt: lock.expiresAt });
    let result;
    if (record.action === 'restore') {
      result = await (deps.backups || backups).restore(uid, record.backupId, {
        mode: 'replace', confirmedWorkspace: context.workspaceSlug, previewToken: record.previewToken,
      }, { ...deps, workspaceSlug: context.workspaceSlug,
        // The outer worker owns release; the shared core still verifies ownership.
        acquireSandboxLock: async () => { await lock.assertHeld(); return async () => {}; },
        onProgress: checkpoint, beforeActiveMutation });
    } else if (['publish', 'replace', 'rename'].includes(record.action)) {
      result = await require('./imageHostingFileOperations').execute(context, record, { checkpoint, beforeActiveMutation }, deps);
    } else {
      throw drive.error('Unknown image operation.', 400);
    }
    await checkpoint({ status: 'complete', phase: 'complete', result, completedAt: new Date(now()).toISOString(),
      ...(result.recoveryBackupId ? { recoveryBackupId: result.recoveryBackupId } : {}) });
  } catch (error) {
    console.error('[imageHostingOperations]', value, error.message);
    await ref.update({ status: mutationStarted ? 'uncertain' : 'failed', phase: mutationStarted ? 'needs-inspection' : 'failed',
      error: String(error.message || error), updatedAt: new Date(now()).toISOString(), completedAt: new Date(now()).toISOString(),
      ...(error.recoveryBackupId ? { recoveryBackupId: error.recoveryBackupId } : {}) });
  } finally {
    if (lock && (!mutationStarted || record.status === 'complete')) {
      try { await lock.release(); }
      catch (error) {
        console.error('[imageHostingOperations] write lock cleanup failed:', error.message);
        await ref.update({ lockReleaseError: String(error.message || error) });
      }
    }
  }
}

async function verifyPublicFile(path, expected, { origin, fetch: fetchImpl = fetch }) {
  const response = await fetchImpl(new URL(path, origin), {
    headers: { 'Cache-Control': 'no-cache' }, redirect: 'error', signal: AbortSignal.timeout(15_000),
  });
  if (!expected) {
    if (response.status !== 404) throw drive.error('Old CDN path still resolves; inspect both rename paths.', 502);
    return;
  }
  const contentType = String(response.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
  if (!response.ok || contentType !== expected.contentType.split(';')[0].trim().toLowerCase()
    || (/^image\//.test(contentType) && !/^inline(?:;|$)/i.test(response.headers.get('content-disposition') || ''))
    || !/must-revalidate/i.test(response.headers.get('cache-control') || '')
    || createHash('sha256').update(Buffer.from(await response.arrayBuffer())).digest('hex') !== expected.sha256) {
    throw drive.error('Public CDN bytes/type/inline/cache verification failed. Inspect operation status; do not replay.', 502);
  }
}

module.exports = { savePreview, getPreview, submit, status, project, operationId, process: processOperation, verifyPublicFile };
