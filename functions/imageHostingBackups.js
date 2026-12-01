'use strict';

const { createHash, randomUUID } = require('node:crypto');
const admin = require('firebase-admin');
const library = require('./imageHostingLibrary');
const drive = require('./imageHostingDrive');
const exportsService = require('./imageHostingExports');

const PAGE_SIZE = 100;
const WORKER_LEASE_MS = 11 * 60 * 1000;

function folderMarker(path) {
  return path.split('/').pop() === library.LIBRARY_FOLDER_MARKER;
}

function objectEntry(sandbox, relPath, md) {
  if (drive.pathOf(relPath) !== relPath) throw new Error('Invalid library object path.');
  if (!md.generation) throw new Error(`Missing object generation: ${sandbox}/${relPath}`);
  return {
    sandbox, relPath, size: Number(md.size) || 0, contentType: md.contentType || 'application/octet-stream',
    md5: md.md5Hash || null, crc32c: md.crc32c || null, generation: String(md.generation),
    metageneration: String(md.metageneration || ''), metadata: md.metadata || {},
    ...Object.fromEntries(['contentEncoding', 'contentDisposition', 'contentLanguage', 'cacheControl']
      .filter((key) => md[key] !== undefined).map((key) => [key, md[key]])),
  };
}

function verifyObject(item, md) {
  if (!md.generation || Number(md.size) !== item.size
    || (item.md5 && item.md5 !== md.md5Hash) || (item.crc32c && item.crc32c !== md.crc32c)) {
    throw new Error(`Copy verification failed: ${item.sandbox}/${item.relPath}`);
  }
}

function copyOptions(item, extra = {}) {
  return {
    contentType: item.contentType, metadata: item.metadata,
    ...Object.fromEntries(['contentEncoding', 'contentDisposition', 'contentLanguage', 'cacheControl']
      .filter((key) => item[key] !== undefined).map((key) => [key, item[key]])),
    ...extra,
  };
}

function services(deps = {}) {
  // Firestore triggers can initialize the SDK's named app without a default app.
  if (!deps.db && !admin.apps.some((app) => app.name === '[DEFAULT]')) admin.initializeApp();
  return {
    db: deps.db || admin.firestore(),
    active: deps.active || admin.storage().bucket(library.BUCKET_NAME),
    private: deps.private || exportsService.privateBucket(),
  };
}

function backupCollection(db, uid) {
  return db.collection('imageHostingDrive').doc(drive.validUid(uid)).collection('backups');
}

function backupId(value) {
  if (typeof value !== 'string' || !/^[a-f0-9-]{36}$/.test(value)) throw drive.error('Invalid backup ID.');
  return value;
}

function sandboxName(value) {
  if (typeof value !== 'string' || !value || library.sandboxPrefix(value) !== value || value === 'users') {
    throw drive.error('Invalid sandbox name.');
  }
  return value;
}

function prefix(uid, id) {
  return `users/${drive.validUid(uid)}/backups/${backupId(id)}/`;
}

async function* pages(bucket, options) {
  let pageToken;
  do {
    const [files, next, response] = await bucket.getFiles({ ...options, autoPaginate: false, maxResults: PAGE_SIZE, pageToken });
    yield { files, response: response || {} };
    pageToken = next?.pageToken;
  } while (pageToken);
}

async function sandboxesUsed(workspaceSlug, deps = {}) {
  const { active } = services(deps);
  const name = sandboxName(workspaceSlug);
  let fileCount = 0;
  for await (const page of pages(active, { prefix: `${library.libraryRoot(name)}/` })) {
    fileCount += page.files.filter((file) => !file.name.endsWith(`/${library.LIBRARY_FOLDER_MARKER}`)).length;
  }
  return { sandboxes: [{ name, fileCount }] };
}

function backupName(value) {
  if (value === undefined || value === null) return null;
  const name = String(value).trim();
  if (!name) return null;
  if (name.length > 100 || !/^[A-Za-z0-9][A-Za-z0-9 ._-]*$/.test(name)) {
    throw drive.error('Backup name must be 1-100 letters, numbers, spaces, dots, dashes or underscores.');
  }
  return name;
}

function requestBackupId(uid, requestId) {
  drive.validUid(uid);
  if (typeof requestId !== 'string' || !/^[A-Za-z0-9._:-]{8,120}$/.test(requestId)) {
    throw drive.error('idempotency_key must be 8-120 letters, numbers, dots, underscores, colons or dashes.');
  }
  const hash = createHash('sha256').update(JSON.stringify(['image-backup-v1', uid, requestId])).digest('hex');
  return `${hash.slice(0, 8)}-${hash.slice(8, 12)}-${hash.slice(12, 16)}-${hash.slice(16, 20)}-${hash.slice(20, 32)}`;
}

async function create(uid, sandboxes, deps = {}, options = {}) {
  if (!Array.isArray(sandboxes) || !sandboxes.length || sandboxes.length > 100) throw drive.error('sandboxes[] is required.');
  const selected = [...new Set(sandboxes.map(sandboxName))];
  const name = backupName(options.name);
  const { db } = services(deps);
  const id = options.requestId === undefined ? randomUUID() : requestBackupId(uid, options.requestId);
  const requestFingerprint = createHash('sha256').update(JSON.stringify({ sandboxes: [...selected].sort(), name })).digest('hex');
  const createdAt = new Date().toISOString();
  const record = {
    name, status: 'queued', phase: 'queued', sandboxes: selected, fileCount: 0, bytes: 0,
    progress: { done: 0, total: 0 }, totalBytes: 0, createdAt, updatedAt: createdAt,
    startedAt: null, copyStartedAt: null,
    completedAt: null, error: null,
  };
  try {
    if (options.requestId !== undefined) {
      const requestRef = db.collection('imageHostingDrive').doc(drive.validUid(uid)).collection('backupRequests').doc(id);
      return await db.runTransaction(async (tx) => {
        const request = await tx.get(requestRef);
        if (request.exists) {
          if (request.data().requestFingerprint !== requestFingerprint) {
            throw drive.error('This idempotency_key was already used for a different backup request.', 409);
          }
          return { backupId: id, idempotentReplay: true };
        }
        tx.create(backupCollection(db, uid).doc(id), record);
        tx.create(requestRef, { backupId: id, requestFingerprint, createdAt });
        return { backupId: id };
      });
    }
    await backupCollection(db, uid).doc(id).create(record);
  } catch (e) {
    if (options.requestId !== undefined) e.backupId = id;
    throw e;
  }
  return { backupId: id };
}

async function get(uid, id, deps = {}) {
  const { db } = services(deps);
  const snap = await backupCollection(db, uid).doc(backupId(id)).get();
  if (!snap.exists) throw drive.error('Backup not found.', 404);
  return { id: snap.id, ...snap.data() };
}

async function list(uid, deps = {}) {
  const { db } = services(deps);
  const snap = await backupCollection(db, uid).orderBy('createdAt', 'desc').get();
  const backups = snap.docs.map((doc) => ({ id: doc.id, ...doc.data() }));
  return { backups, totalBytes: backups.reduce((sum, item) => sum + (Number(item.bytes) || 0), 0) };
}

async function listPage(uid, { cursor, limit = 25 } = {}, deps = {}) {
  if (!Number.isInteger(limit) || limit < 1 || limit > PAGE_SIZE) throw drive.error('limit must be 1-100.');
  const { db } = services(deps);
  const collection = backupCollection(db, uid);
  let query = collection.orderBy('createdAt', 'desc');
  if (cursor) {
    const snapshot = await collection.doc(backupId(cursor)).get();
    if (!snapshot.exists) throw drive.error('Backup cursor no longer exists. Restart the listing.', 409);
    query = query.startAfter(snapshot);
  }
  const snapshot = await query.limit(limit + 1).get();
  return {
    backups: snapshot.docs.slice(0, limit).map((doc) => ({ id: doc.id, ...doc.data() })),
    nextCursor: snapshot.docs.length > limit ? snapshot.docs[limit - 1].id : null,
  };
}

async function process(uid, id, deps = {}) {
  const { db, active, private: bucket } = services(deps);
  const ref = backupCollection(db, uid).doc(backupId(id));
  const owner = randomUUID();
  const job = await db.runTransaction(async (tx) => {
    const snapshot = await tx.get(ref);
    if (!snapshot.exists) return null;
    const data = snapshot.data();
    if (data.status === 'complete' || data.status === 'failed') return null;
    if (data.status === 'running' && data.leaseUntil > Date.now()) throw new Error('Backup worker lease is held.');
    const now = new Date().toISOString();
    tx.update(ref, { status: 'running', phase: 'inventory', startedAt: data.startedAt || now,
      updatedAt: now, copyStartedAt: null, currentSandbox: null, scannedSandboxes: 0,
      fileCount: 0, bytes: 0, totalBytes: 0, progress: { done: 0, total: 0 },
      worker: owner, leaseUntil: Date.now() + WORKER_LEASE_MS });
    return data;
  });
  if (!job) return;
  const report = (fields) => ref.update({
    ...fields, updatedAt: new Date().toISOString(), leaseUntil: Date.now() + WORKER_LEASE_MS,
  });
  try {
    const objects = [];
    let totalBytes = 0;
    let totalFiles = 0;
    let scannedSandboxes = 0;
    for (const sandbox of job.sandboxes) {
      const root = `${library.libraryRoot(sandboxName(sandbox))}/`;
      await report({ currentSandbox: sandbox });
      for await (const page of pages(active, { prefix: root })) {
        for (const file of page.files) {
          const relPath = file.name.slice(root.length);
          if (!relPath) continue;
          const item = objectEntry(sandbox, relPath, file.metadata || {});
          objects.push(item);
          totalBytes += item.size;
          if (!folderMarker(relPath)) totalFiles += 1;
        }
        await report({ progress: { done: 0, total: totalFiles }, totalBytes });
      }
      await report({ scannedSandboxes: ++scannedSandboxes });
    }
    await report({ phase: 'copying', currentSandbox: null, copyStartedAt: new Date().toISOString(),
      progress: { done: 0, total: totalFiles }, totalBytes });
    let bytes = 0;
    let fileCount = 0;
    for (let offset = 0; offset < objects.length; offset += 4) {
      const group = objects.slice(offset, offset + 4);
      const results = await Promise.allSettled(group.map(async (item) => {
        const source = active.file(`${library.libraryRoot(item.sandbox)}/${item.relPath}`, { generation: item.generation });
        const target = bucket.file(`${prefix(uid, id)}${item.sandbox}/${item.relPath}`);
        await source.copy(target, copyOptions(item, { cacheControl: 'private, no-store' }));
        const [md] = await target.getMetadata();
        verifyObject(item, md);
        item.backupGeneration = String(md.generation);
      }));
      const failure = results.find((result) => result.status === 'rejected');
      if (failure) throw failure.reason;
      bytes += group.reduce((sum, item) => sum + item.size, 0);
      fileCount += group.filter((item) => !folderMarker(item.relPath)).length;
      await report({ fileCount, bytes, progress: { done: fileCount, total: totalFiles } });
    }
    await report({ phase: 'finalizing' });
    await bucket.file(`${prefix(uid, id)}manifest.json`).save(JSON.stringify({ version: 2, files: objects }), {
      contentType: 'application/json', resumable: false, metadata: { cacheControl: 'private, no-store' },
    });
    const completedAt = new Date().toISOString();
    await ref.update({ status: 'complete', phase: 'complete', snapshotVersion: 2, completedAt, updatedAt: completedAt, error: null,
      worker: admin.firestore.FieldValue.delete(), leaseUntil: admin.firestore.FieldValue.delete() });
  } catch (e) {
    console.error('[imageHostingBackups] backup failed:', e.message);
    const completedAt = new Date().toISOString();
    await ref.update({ status: 'failed', phase: 'failed', completedAt, updatedAt: completedAt, error: e.message,
      worker: admin.firestore.FieldValue.delete(), leaseUntil: admin.firestore.FieldValue.delete() });
  }
}

async function manifest(uid, id, deps = {}) {
  const { private: bucket } = services(deps);
  const record = await get(uid, id, deps);
  if (record.status !== 'complete') throw drive.error('Backup is not complete.', 409);
  const [data] = await bucket.file(`${prefix(uid, id)}manifest.json`).download();
  const parsed = JSON.parse(data.toString('utf8'));
  if (![1, 2].includes(parsed.version) || !Array.isArray(parsed.files)) throw new Error('Invalid backup manifest.');
  const paths = new Set();
  for (const item of parsed.files) {
    if (!item || sandboxName(item.sandbox) !== item.sandbox || drive.pathOf(item.relPath) !== item.relPath
      || !/^\d+$/.test(String(item.generation || '')) || !/^\d+$/.test(String(item.backupGeneration || ''))
      || !Number.isSafeInteger(item.size) || item.size < 0 || typeof item.contentType !== 'string'
      || !item.metadata || typeof item.metadata !== 'object' || Array.isArray(item.metadata)) {
      throw new Error('Invalid backup manifest entry.');
    }
    const key = `${item.sandbox}/${item.relPath}`;
    if (paths.has(key)) throw new Error('Duplicate backup manifest path.');
    paths.add(key);
  }
  return parsed.files;
}

async function files(uid, id, cursor, deps = {}) {
  const { private: bucket } = services(deps);
  const record = await get(uid, id, deps);
  const saved = await manifest(uid, id, deps);
  const all = saved.filter((item) => !folderMarker(item.relPath));
  if (cursor && !/^\d+$/.test(cursor)) throw drive.error('Invalid cursor.');
  const offset = cursor ? Number(cursor) : 0;
  if (!Number.isSafeInteger(offset) || offset > all.length) throw drive.error('Invalid cursor.');
  const root = prefix(uid, id);
  const items = await Promise.all(all.slice(offset, offset + PAGE_SIZE).map(async (item) => {
    const file = bucket.file(`${root}${item.sandbox}/${item.relPath}`, { generation: item.backupGeneration });
    const [previewUrl] = await file.getSignedUrl({ action: 'read', version: 'v4', expires: Date.now() + 15 * 60 * 1000 });
    return { sandbox: item.sandbox, relPath: item.relPath, size: item.size, contentType: item.contentType, previewUrl };
  }));
  const folders = new Set();
  if (offset === 0) {
    for (const sandbox of record.sandboxes) folders.add(sandboxName(sandbox));
    for (const item of saved) {
      const parts = `${item.sandbox}/${item.relPath}`.split('/');
      parts.pop();
      while (parts.length) {
        folders.add(parts.join('/'));
        parts.pop();
      }
    }
  }
  return { items, folders: [...folders].sort(), nextCursor: offset + PAGE_SIZE < all.length ? String(offset + PAGE_SIZE) : null };
}

async function browse(uid, id, { workspaceSlug, folder = '', offset = 0, limit = 25, includePreviews = false } = {}, deps = {}) {
  const record = await get(uid, id, deps);
  if (!Array.isArray(record.sandboxes) || record.sandboxes.length !== 1 || record.sandboxes[0] !== workspaceSlug) {
    throw drive.error('This backup is not a full snapshot of your owned workspace.', 403);
  }
  if (drive.pathOf(folder, true) !== folder) throw drive.error('Invalid folder.');
  if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isInteger(limit) || limit < 1 || limit > PAGE_SIZE) {
    throw drive.error('Invalid backup page.');
  }
  const saved = await manifest(uid, id, deps);
  const entries = new Map();
  for (const item of saved) {
    if (item.sandbox !== workspaceSlug) throw drive.error('Backup contains files outside your workspace.', 403);
    if (!folderMarker(item.relPath)) {
      entries.set(item.relPath, { kind: 'file', relPath: item.relPath, size: item.size, contentType: item.contentType,
        generation: item.backupGeneration });
    }
    let parent = drive.parentOf(item.relPath);
    while (parent) {
      entries.set(`${parent}/`, { kind: 'folder', relPath: parent });
      parent = drive.parentOf(parent);
    }
  }
  if (folder && !entries.has(`${folder}/`)) throw drive.error('Saved folder not found.', 404);
  const all = [...entries.values()].filter((item) => !folder || item.relPath.startsWith(`${folder}/`))
    .sort((a, b) => a.relPath.localeCompare(b.relPath) || a.kind.localeCompare(b.kind));
  if (offset > all.length) throw drive.error('Invalid backup cursor.');
  const items = await Promise.all(all.slice(offset, offset + limit).map(async (item) => {
    const { generation, ...entry } = item;
    if (includePreviews && item.kind === 'file') {
      const { private: bucket } = services(deps);
      const [previewUrl] = await bucket.file(`${prefix(uid, id)}${workspaceSlug}/${item.relPath}`, { generation })
        .getSignedUrl({ action: 'read', version: 'v4', expires: Date.now() + 15 * 60 * 1000 });
      return { ...entry, previewUrl };
    }
    return entry;
  }));
  return { items, totalEntries: all.length, nextOffset: offset + limit < all.length ? offset + limit : null,
    snapshotVersion: record.snapshotVersion || 1 };
}

function selectedFiles(all, filters = {}) {
  if (filters.sandboxes !== undefined && (!Array.isArray(filters.sandboxes) || filters.sandboxes.some((s) => sandboxName(s) !== s))) {
    throw drive.error('Invalid sandbox filter.');
  }
  if (filters.paths !== undefined && (!Array.isArray(filters.paths) || filters.paths.some((p) => typeof p !== 'string' || drive.pathOf(p) !== p))) {
    throw drive.error('Invalid path filter.');
  }
  const sandboxSet = filters.sandboxes === undefined ? null : new Set(filters.sandboxes);
  const pathSet = filters.paths === undefined ? null : new Set(filters.paths);
  return all.filter((item) => (!sandboxSet || sandboxSet.has(item.sandbox)) && (!pathSet || pathSet.has(`${item.sandbox}/${item.relPath}`)));
}

function scopedRestoreFiles(all, filters, workspaceSlug) {
  if (!workspaceSlug) throw drive.error('An owned lab workspace is required to restore the published library.', 403);
  const selected = selectedFiles(all, filters);
  if (selected.some((item) => item.sandbox !== workspaceSlug)
    || (filters.sandboxes || []).some((sandbox) => sandbox !== workspaceSlug)
    || (filters.paths || []).some((path) => !path.startsWith(`${workspaceSlug}/`))) {
    throw drive.error('Restore contains files outside your workspace sandbox. Select only your workspace files.', 403);
  }
  return selected;
}

function unchanged(item, current) {
  const wanted = item.metadata || {};
  const actual = current.metadata || {};
  const isContentMetadata = (key) => key !== 'changeType' && key !== 'changedAt';
  const keys = Object.keys(wanted).filter(isContentMetadata);
  return current.contentType === item.contentType
    && ((item.md5 && item.md5 === current.md5Hash) || (item.crc32c && item.crc32c === current.crc32c))
    && keys.length === Object.keys(actual).filter(isContentMetadata).length && keys.every((key) => wanted[key] === actual[key]);
}

function validateRestoreItem(item) {
  if (!folderMarker(item.relPath)) drive.imageType(item.relPath, library.assetContentType(item.relPath, item.contentType));
}

async function inventory(active, sandbox) {
  const root = `${library.libraryRoot(sandboxName(sandbox))}/`;
  const items = [];
  for await (const page of pages(active, { prefix: root })) {
    for (const file of page.files) {
      const relPath = file.name.slice(root.length);
      if (relPath) items.push(objectEntry(sandbox, relPath, file.metadata || {}));
    }
  }
  return items.sort((a, b) => a.relPath.localeCompare(b.relPath));
}

function digest(value) {
  const stable = (item) => {
    if (Array.isArray(item)) return item.map(stable);
    if (item && typeof item === 'object') {
      return Object.fromEntries(Object.keys(item).sort().map((key) => [key, stable(item[key])]));
    }
    return item;
  };
  return createHash('sha256').update(JSON.stringify(stable(value))).digest('hex');
}

function sameSnapshotObject(wanted, actual) {
  const properties = (item) => ({
    size: item.size, md5: item.md5, crc32c: item.crc32c,
    ...copyOptions(item, { cacheControl: 'public, max-age=0, must-revalidate' }),
  });
  return digest(properties(wanted)) === digest(properties(actual));
}

async function replacementPlan(uid, id, filters, deps) {
  if (filters.paths !== undefined || filters.sandboxes !== undefined) {
    throw drive.error('Whole-folder replacement cannot be combined with a file or sandbox selection.');
  }
  if (!deps.workspaceSlug) throw drive.error('An owned lab workspace is required to restore the published library.', 403);
  const record = await get(uid, id, deps);
  const sandbox = sandboxName(deps.workspaceSlug);
  if (record.sandboxes?.length !== 1 || record.sandboxes[0] !== sandbox) {
    throw drive.error('Whole-folder restore requires a backup of exactly your workspace.', 403);
  }
  const desired = scopedRestoreFiles(await manifest(uid, id, deps), {}, sandbox)
    .sort((a, b) => a.relPath.localeCompare(b.relPath));
  const current = await inventory(services(deps).active, sandbox);
  const existing = new Map(current.map((item) => [item.relPath, item]));
  const wanted = new Set(desired.map((item) => item.relPath));
  const items = desired.map((item) => ({
    sandbox, relPath: item.relPath, kind: folderMarker(item.relPath) ? 'folder' : 'file',
    action: !existing.has(item.relPath) ? 'add'
      : sameSnapshotObject(item, existing.get(item.relPath)) ? 'unchanged' : 'overwrite',
  }));
  items.push(...current.filter((item) => !wanted.has(item.relPath)).map((item) => ({
    sandbox, relPath: item.relPath, kind: folderMarker(item.relPath) ? 'folder' : 'file', action: 'delete',
  })));
  const counts = { add: 0, overwrite: 0, delete: 0, unchanged: 0 };
  for (const item of items) counts[item.action] += 1;
  const previewToken = digest({ uid, id, sandbox, desired, current });
  return { sandbox, desired, current, items, counts, previewToken, snapshotVersion: record.snapshotVersion || 1 };
}

async function preserveBeforeReplacement(uid, sourceId, plan, deps) {
  const { active, private: bucket, db } = services(deps);
  const id = randomUUID();
  const files = [];
  for (const item of plan.current) {
    const source = active.file(`${library.libraryRoot(plan.sandbox)}/${item.relPath}`, { generation: item.generation });
    const target = bucket.file(`${prefix(uid, id)}${plan.sandbox}/${item.relPath}`);
    await source.copy(target, copyOptions(item, { cacheControl: 'private, no-store', preconditionOpts: { ifGenerationMatch: 0 } }));
    const [md] = await target.getMetadata();
    verifyObject(item, md);
    files.push({ ...item, backupGeneration: String(md.generation) });
  }
  await bucket.file(`${prefix(uid, id)}manifest.json`).save(JSON.stringify({ version: 2, files }), {
    contentType: 'application/json', resumable: false, metadata: { cacheControl: 'private, no-store' },
  });
  const now = new Date().toISOString();
  const fileCount = files.filter((item) => !folderMarker(item.relPath)).length;
  const bytes = files.reduce((total, item) => total + item.size, 0);
  await backupCollection(db, uid).doc(id).create({
    name: deps.recoveryName || `Before restore ${new Date().toISOString()}`, sourceBackupId: sourceId,
    status: 'complete', phase: 'complete', snapshotVersion: 2, sandboxes: [plan.sandbox],
    fileCount, bytes, totalBytes: bytes, progress: { done: fileCount, total: fileCount },
    createdAt: now, startedAt: now, updatedAt: now, completedAt: now, error: null,
  });
  return id;
}

async function captureCurrent(uid, workspace, action, deps = {}) {
  const sandbox = sandboxName(workspace);
  return preserveBeforeReplacement(uid, null, { sandbox, current: await inventory(services(deps).active, sandbox) },
    { ...deps, recoveryName: `Before ${action} ${new Date().toISOString()}` });
}

async function replace(uid, id, filters, deps) {
  const { active, private: bucket } = services(deps);
  if (typeof deps.acquireSandboxLock !== 'function') throw new Error('Sandbox write lock is required.');
  if (filters.confirmedWorkspace !== deps.workspaceSlug || !/^[a-f0-9]{64}$/.test(filters.previewToken || '')) {
    throw drive.error('Confirm the workspace and review a fresh whole-folder restore preview.');
  }
  const release = await deps.acquireSandboxLock(sandboxName(deps.workspaceSlug));
  let recoveryBackupId;
  try {
    await deps.onProgress?.({ phase: 'validating' });
    const plan = await replacementPlan(uid, id, filters, deps);
    if (plan.previewToken !== filters.previewToken) throw drive.error('The active folder or backup changed. Review a new restore preview.', 409);
    for (const item of plan.desired) {
      const [md] = await bucket.file(`${prefix(uid, id)}${plan.sandbox}/${item.relPath}`, { generation: item.backupGeneration }).getMetadata();
      verifyObject(item, md);
    }
    if (!plan.counts.add && !plan.counts.overwrite && !plan.counts.delete) {
      return { restored: 0, skipped: plan.counts.unchanged, deleted: 0, mode: 'replace' };
    }
    await deps.onProgress?.({ phase: 'saving-recovery' });
    recoveryBackupId = await preserveBeforeReplacement(uid, id, plan, deps);
    await deps.onProgress?.({ phase: 'recovery-ready', recoveryBackupId });
    const fresh = await replacementPlan(uid, id, filters, deps);
    if (fresh.previewToken !== plan.previewToken) throw drive.error('The active folder changed while saving the recovery backup. Review a new preview.', 409);
    const existing = new Map(plan.current.map((item) => [item.relPath, item]));
    let restored = 0;
    for (const item of plan.desired) {
      const current = existing.get(item.relPath);
      if (current && sameSnapshotObject(item, current)) continue;
      await deps.beforeActiveMutation?.();
      await deps.onProgress?.({ phase: 'copying', restored, deleted: 0 });
      const target = active.file(`${library.libraryRoot(plan.sandbox)}/${item.relPath}`);
      await bucket.file(`${prefix(uid, id)}${plan.sandbox}/${item.relPath}`, { generation: item.backupGeneration })
        .copy(target, copyOptions(item, {
          cacheControl: 'public, max-age=0, must-revalidate',
          preconditionOpts: { ifGenerationMatch: current?.generation || 0 },
        }));
      const [md] = await target.getMetadata();
      verifyObject(item, md);
      if (!sameSnapshotObject(item, objectEntry(plan.sandbox, item.relPath, md))) throw new Error('Restored object metadata verification failed.');
      restored += 1;
    }
    let deleted = 0;
    for (const item of plan.items.filter((item) => item.action === 'delete')) {
      const current = existing.get(item.relPath);
      await deps.beforeActiveMutation?.();
      await deps.onProgress?.({ phase: 'deleting', restored, deleted });
      await active.file(`${library.libraryRoot(plan.sandbox)}/${item.relPath}`, {
        preconditionOpts: { ifGenerationMatch: current.generation },
      }).delete();
      deleted += 1;
    }
    await deps.onProgress?.({ phase: 'verifying', restored, deleted });
    const final = await inventory(active, plan.sandbox);
    if (final.length !== plan.desired.length || final.some((item, index) =>
      item.relPath !== plan.desired[index].relPath || !sameSnapshotObject(plan.desired[index], item))) {
      throw new Error('Active folder does not match the backup after restore.');
    }
    return { restored, skipped: plan.counts.unchanged, deleted, mode: 'replace', recoveryBackupId };
  } catch (error) {
    console.error('[imageHostingBackups] whole-folder restore failed:', error.message);
    if (recoveryBackupId) {
      throw Object.assign(drive.error(`${error.message} Recovery backup ${recoveryBackupId} is saved in Backups. Inspect the active folder before retrying.`, error.status || 500), { recoveryBackupId });
    }
    throw error;
  } finally {
    await release();
  }
}

async function preview(uid, id, filters, deps = {}) {
  if (filters.mode === 'replace') {
    const { items, counts, previewToken, sandbox, snapshotVersion } = await replacementPlan(uid, id, filters, deps);
    return { items, counts, previewToken, workspace: sandbox, snapshotVersion, mode: 'replace' };
  }
  if (filters.mode !== undefined && filters.mode !== 'selected') throw drive.error('Invalid restore mode.');
  const { active } = services(deps);
  const all = scopedRestoreFiles(await manifest(uid, id, deps), filters, deps.workspaceSlug);
  const counts = { add: 0, overwrite: 0, unchanged: 0 };
  const items = [];
  for (const item of all) {
    sandboxName(item.sandbox);
    if (drive.pathOf(item.relPath) !== item.relPath) throw new Error('Invalid backup object path.');
    validateRestoreItem(item);
    let action = 'add';
    const file = active.file(`${library.libraryRoot(item.sandbox)}/${item.relPath}`);
    const [exists] = await file.exists();
    if (exists) {
      const [md] = await file.getMetadata();
      action = unchanged(item, md) ? 'unchanged' : 'overwrite';
    }
    counts[action] += 1;
    items.push({ sandbox: item.sandbox, relPath: item.relPath, action });
  }
  return { items, counts };
}

async function restore(uid, id, filters, deps = {}) {
  if (filters.mode === 'replace') return replace(uid, id, filters, deps);
  if (filters.mode !== undefined && filters.mode !== 'selected') throw drive.error('Invalid restore mode.');
  const { active, private: bucket } = services(deps);
  if (typeof deps.acquireSandboxLock !== 'function') throw new Error('Sandbox write lock is required.');
  const selected = scopedRestoreFiles(await manifest(uid, id, deps), filters, deps.workspaceSlug);
  const bySandbox = new Map();
  for (const item of selected) {
    sandboxName(item.sandbox);
    if (drive.pathOf(item.relPath) !== item.relPath) throw new Error('Invalid backup object path.');
    validateRestoreItem(item);
    if (!bySandbox.has(item.sandbox)) bySandbox.set(item.sandbox, []);
    bySandbox.get(item.sandbox).push(item);
  }
  let restored = 0;
  let skipped = 0;
  for (const [sandbox, items] of bySandbox) {
    const release = await deps.acquireSandboxLock(sandbox);
    try {
      for (const item of items) {
        const target = active.file(`${library.libraryRoot(sandbox)}/${item.relPath}`);
        const [exists] = await target.exists();
        let generation = 0;
        if (exists) {
          const [current] = await target.getMetadata();
          if (unchanged(item, current)) {
            skipped += 1;
            continue;
          }
          generation = current.generation;
          if (!generation) throw new Error('Missing target generation.');
          const snapshot = active.file(`${library.backupsRoot(sandbox)}/restore-${id}-${randomUUID()}/${item.relPath}`);
          await active.file(target.name, { generation }).copy(snapshot, { preconditionOpts: { ifGenerationMatch: 0 } });
        }
        const source = bucket.file(`${prefix(uid, id)}${sandbox}/${item.relPath}`, { generation: item.backupGeneration });
        await source.copy(target, {
          contentType: item.contentType,
          metadata: { ...(item.metadata || {}), changeType: exists ? 'updated' : 'new', changedAt: new Date().toISOString() },
          cacheControl: 'public, max-age=0, must-revalidate',
          preconditionOpts: { ifGenerationMatch: generation },
        });
        restored += 1;
      }
    } finally {
      await release();
    }
  }
  return { restored, skipped };
}

async function download(uid, id, deps = {}) {
  const { private: bucket } = services(deps);
  const record = await get(uid, id, deps);
  const all = await manifest(uid, id, deps);
  async function* entries() {
    for (const item of all) {
      yield { name: `${sandboxName(item.sandbox)}/${drive.pathOf(item.relPath)}`,
        file: bucket.file(`${prefix(uid, id)}${item.sandbox}/${item.relPath}`, { generation: item.backupGeneration }) };
    }
  }
  return exportsService.streamExport(uid, entries(), `${record.name || `backup-${id}`}.zip`, { bucket });
}

async function remove(uid, id, deps = {}) {
  const { db, private: bucket } = services(deps);
  const record = await get(uid, id, deps);
  if (record.status === 'queued' || record.status === 'running') throw drive.error('Backup is in progress.', 409);
  for await (const page of pages(bucket, { prefix: prefix(uid, id) })) {
    for (const file of page.files) await file.delete({ ignoreNotFound: true });
  }
  await backupCollection(db, uid).doc(backupId(id)).delete();
  return { deleted: id };
}

module.exports = { create, process, get, list, listPage, files, browse, preview, restore, download, remove,
  sandboxesUsed, selectedFiles, sandboxName, pages, requestBackupId, captureCurrent };
