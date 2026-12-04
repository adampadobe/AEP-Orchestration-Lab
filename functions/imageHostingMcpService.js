'use strict';

const { createHash, randomUUID } = require('node:crypto');
const library = require('./imageHostingLibrary');
const backups = require('./imageHostingBackups');
const drive = require('./imageHostingDrive');
const operations = require('./imageHostingOperations');
const uploads = require('./imageHostingUploads');
const fileOperations = require('./imageHostingFileOperations');

const ACTIONS = new Set(['image-library-list', 'image-backup-create', 'image-backup-list', 'image-backup-status', 'image-backup-browse',
  'image-backup-restore', 'image-operation-status', 'image-upload', 'image-publish', 'image-replace', 'image-rename',
  'image-folder-create', 'image-publish-batch-preview', 'image-publish-batch-apply']);
const MAX_PUBLISH_BATCH = 20;

function assertContext(context) {
  drive.validUid(context.uid);
  if (!context.workspaceSlug || context.sandbox !== context.workspaceSlug
    || context.sandbox === 'users' || library.sandboxPrefix(context.sandbox) !== context.sandbox) {
    throw drive.error('Image Hosting requires your owned workspace sandbox.', 403);
  }
}

function pageSize(input) {
  const limit = input.limit === undefined ? 25 : input.limit;
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw drive.error('limit must be 1-100.');
  return limit;
}

function folderPath(value) {
  const folder = value === undefined ? '' : value;
  if (drive.pathOf(folder, true) !== folder || folder.split('/').includes(library.LIBRARY_FOLDER_MARKER)) {
    throw drive.error('Use an exact library-relative folder path, or omit it for the workspace root.');
  }
  return folder;
}

function cursorOffset(value, scope) {
  if (value === undefined) return 0;
  if (typeof value !== 'string' || value.length > 2048) throw drive.error('Invalid cursor.');
  let decoded;
  try { decoded = JSON.parse(Buffer.from(value, 'base64url').toString('utf8')); }
  catch { throw drive.error('Invalid cursor.'); }
  if (!decoded || decoded.scope !== scope || !Number.isSafeInteger(decoded.offset) || decoded.offset < 0) throw drive.error('Invalid cursor for this backup/folder.');
  return decoded.offset;
}

function summary(record, workspace, now = Date.now()) {
  const elapsed = (start) => start && Number.isFinite(Date.parse(start))
    ? Math.max(0, Math.floor((now - Date.parse(start)) / 1000)) : null;
  const terminal = record.status === 'complete' || record.status === 'failed';
  const end = terminal && record.completedAt ? Date.parse(record.completedAt) : now;
  const done = Number(record.progress?.done) || 0;
  const total = Number(record.progress?.total) || 0;
  const copySeconds = elapsed(record.copyStartedAt);
  const warnings = [];
  if (record.status === 'queued') warnings.push('Waiting for the backup worker; copying has not started. Queue duration is unknown.');
  if (record.status === 'running' && record.leaseUntil && record.leaseUntil < now) warnings.push('The worker lease expired; completion is not confirmed.');
  if (record.status === 'running' && elapsed(record.updatedAt) > 120) warnings.push('No worker update for over two minutes; the job may be delayed.');
  return {
    id: record.id, kind: 'image-library-backup', name: record.name || null,
    sandboxes: record.sandboxes, isOwnedWorkspaceSnapshot: Array.isArray(record.sandboxes)
      && record.sandboxes.length === 1 && record.sandboxes[0] === workspace,
    status: record.status, phase: record.phase || record.status,
    fileCount: Number(record.fileCount) || 0, bytes: Number(record.bytes) || 0,
    totalBytes: Number(record.totalBytes) || 0, progress: { done, total },
    createdAt: record.createdAt, startedAt: record.startedAt || null, updatedAt: record.updatedAt,
    completedAt: record.completedAt || null, snapshotVersion: record.snapshotVersion || null,
    elapsedSeconds: record.startedAt && Number.isFinite(Date.parse(record.startedAt)) && Number.isFinite(end)
      ? Math.max(0, Math.floor((end - Date.parse(record.startedAt)) / 1000)) : null,
    estimatedRemainingSeconds: !terminal && record.phase === 'copying' && done > 0 && total > done && copySeconds > 0
      ? Math.ceil(copySeconds * (total - done) / done) : null,
    error: record.error || null, warnings,
  };
}

function visibleEntry(workspace, item) {
  return { ...item, path: `${workspace}/${item.relPath}`, parent: `${workspace}${drive.parentOf(item.relPath) ? `/${drive.parentOf(item.relPath)}` : ''}` };
}

function publishBatchConfirmation(context, batchId, items) {
  const digest = createHash('sha256')
    .update(JSON.stringify([context.uid, context.workspaceSlug, batchId,
      items.map(({ preview_id, preview_token }) => [preview_id, preview_token])]))
    .digest('hex');
  return `PUBLISH IMAGE BATCH ${digest.slice(0, 12).toUpperCase()}`;
}

function batchOperationKey(context, batchId, index) {
  return `image-batch:${createHash('sha256')
    .update(JSON.stringify([context.uid, context.workspaceSlug, batchId, index]))
    .digest('hex')}`;
}

function batchItems(input) {
  if (!Array.isArray(input.items) || input.items.length < 1 || input.items.length > MAX_PUBLISH_BATCH) {
    throw drive.error(`items must contain 1-${MAX_PUBLISH_BATCH} publish previews.`);
  }
  return input.items;
}

async function handle(context, input, deps = {}) {
  assertContext(context);
  if (!ACTIONS.has(input.action)) throw drive.error('Unknown Image Hosting action.');
  const backupService = deps.backups || backups;
  const libraryService = deps.library || library;
  const operationService = deps.operations || operations;
  const serviceDeps = deps.services || {};
  const { uid, workspaceSlug: workspace } = context;
  if (input.action === 'image-upload') return (deps.uploads || uploads).stage(context, input, serviceDeps);
  if (input.action === 'image-folder-create') {
    if (typeof input.folder !== 'string' || drive.pathOf(input.folder) !== input.folder
      || input.folder.split('/').includes(library.LIBRARY_FOLDER_MARKER)
      || input.folder.split('/').some((part) => !/^[a-z0-9][a-z0-9._-]{0,99}$/.test(part))) {
      throw drive.error('Use a lowercase library-relative folder path with letters, numbers, dots, underscores or hyphens.');
    }
    const requiredConfirmation = `CREATE IMAGE FOLDER ${input.folder} IN ${workspace}`;
    if (input.confirmed !== true) {
      if (input.confirmed !== undefined && input.confirmed !== false) throw drive.error('confirmed must be a boolean.');
      return { ok: true, status: 'preview', workspace, folder: input.folder, required_confirmation: requiredConfirmation,
        warning: 'Creates a public empty-folder marker. No files are created or changed.' };
    }
    if (input.confirmed_workspace !== workspace || input.confirmation !== requiredConfirmation) {
      throw drive.error('Folder confirmation did not match the reviewed path and owned workspace.', 409);
    }
    const created = await libraryService.createLibraryFolder(workspace, input.folder, serviceDeps);
    return { ok: true, workspace, ...created };
  }
  if (input.action === 'image-publish-batch-preview') {
    const items = batchItems(input);
    const fileOperationService = deps.fileOperations || fileOperations;
    const previews = [];
    const errors = [];
    for (let index = 0; index < items.length; index += 1) {
      try {
        const preview = await fileOperationService.preview(context, 'publish', items[index], serviceDeps);
        previews.push({
          preview_id: preview.previewId,
          preview_token: preview.previewToken,
          rel_path: preview.relPath,
          content_type: preview.contentType,
          resulting_cdn_url: preview.resultingCdnUrl,
          preview_url: preview.previewUrl,
          output: preview.output,
        });
      } catch (error) {
        errors.push({ index, stage_id: items[index]?.stage_id || null, error: String(error.message || error) });
      }
    }
    if (errors.length) {
      return { ok: false, status: previews.length ? 'partial' : 'failed', workspace, previews, errors,
        nextAction: 'Resolve the listed items and create a fresh batch preview. No files were published.' };
    }
    const batchId = randomUUID();
    return {
      ok: true,
      status: 'ready',
      workspace,
      batch_id: batchId,
      previews,
      required_confirmation: publishBatchConfirmation(context, batchId, previews),
      warning: 'Applying queues each create-only publication independently. Review every destination and confirm the exact batch; existing files are never overwritten.',
    };
  }
  if (input.action === 'image-publish-batch-apply') {
    const items = batchItems(input);
    if (typeof input.batch_id !== 'string' || !/^[a-f0-9-]{36}$/.test(input.batch_id)) throw drive.error('Invalid batch_id.');
    if (input.confirmed !== true || input.confirmed_workspace !== workspace) {
      throw drive.error('Confirm the exact preview and owned workspace.');
    }
    const required = publishBatchConfirmation(context, input.batch_id, items);
    if (input.confirmation !== required) throw drive.error('Batch confirmation did not match the reviewed previews.', 409);
    const results = [];
    for (let index = 0; index < items.length; index += 1) {
      const item = items[index];
      try {
        const operation = await operationService.submit(context, {
          preview_id: item.preview_id,
          preview_token: item.preview_token,
          confirmed: true,
          confirmed_workspace: workspace,
          idempotency_key: batchOperationKey(context, input.batch_id, index),
        }, { ...serviceDeps, expectedAction: 'publish' });
        results.push({ index, ok: true, operation });
      } catch (error) {
        results.push({ index, ok: false, operation_id: error.operationId || null,
          error: String(error.message || error) });
      }
    }
    const failed = results.filter((item) => !item.ok).length;
    return {
      ok: failed === 0,
      status: failed ? results.some((item) => item.ok) ? 'partial' : 'failed' : 'queued',
      workspace,
      batch_id: input.batch_id,
      results,
      nextAction: 'Inspect every returned operation with image-operation-status. If retrying submission after an uncertain response, reuse this exact batch_id and preview list.',
    };
  }
  if (['image-publish', 'image-replace', 'image-rename'].includes(input.action)) {
    return (deps.fileOperations || fileOperations).preview(context, input.action.slice('image-'.length), input, serviceDeps);
  }
  if (input.action === 'image-operation-status') {
    return { ok: true, operation: await operationService.status(context, input, serviceDeps) };
  }
  if (input.action === 'image-backup-restore') {
    if (input.confirmed === true) {
      return { ok: true, operation: await operationService.submit(context, input, { ...serviceDeps, expectedAction: 'restore' }),
        nextAction: 'Inspect image-operation-status by the original operation ID/key. Queued is not complete. Never replay an uncertain restore.' };
    }
    if (input.confirmed !== undefined && input.confirmed !== false) throw drive.error('confirmed must be a boolean.');
    let receipt;
    let preview;
    if (input.preview_id !== undefined) {
      receipt = await operationService.getPreview(context, input.preview_id, serviceDeps);
      if (receipt.action !== 'restore' || (input.backup_id !== undefined && input.backup_id !== receipt.backupId)) throw drive.error('Preview does not belong to this restore.');
      preview = await backupService.preview(uid, receipt.backupId, { mode: 'replace' }, { ...serviceDeps, workspaceSlug: workspace });
      if (preview.previewToken !== receipt.previewToken) throw drive.error('Active folder changed. Review a new preview.', 409);
    } else {
      if (input.cursor !== undefined) throw drive.error('A paginated restore preview requires its preview_id.');
      preview = await backupService.preview(uid, input.backup_id, { mode: 'replace' }, { ...serviceDeps, workspaceSlug: workspace });
      receipt = await operationService.savePreview(context, { action: 'restore', backupId: input.backup_id,
        previewToken: preview.previewToken, counts: preview.counts, snapshotVersion: preview.snapshotVersion }, serviceDeps);
    }
    const scope = JSON.stringify([workspace, receipt.previewId]);
    const offset = cursorOffset(input.cursor, scope);
    const end = offset + pageSize(input);
    return { ok: true, destructive: true, workspace, backupId: receipt.backupId,
      previewId: receipt.previewId, previewToken: receipt.previewToken, expiresAt: new Date(receipt.expiresAt).toISOString(),
      mode: 'replace', snapshotVersion: preview.snapshotVersion, counts: preview.counts, totalEntries: preview.items.length,
      items: preview.items.slice(offset, end),
      nextCursor: end < preview.items.length ? Buffer.from(JSON.stringify({ scope, offset: end })).toString('base64url') : null,
      warning: 'Replaces the entire owned published workspace, including deleting extras. A verified pre-restore recovery backup is saved first. Branding is not included.'
        + (preview.snapshotVersion < 2 ? ' This legacy backup did not record empty folders; restoring it cannot recreate them and may delete current empty folders.' : '') };
  }
  if (input.action === 'image-library-list') {
    const folder = folderPath(input.folder);
    if (input.cursor !== undefined && (typeof input.cursor !== 'string' || input.cursor.length > 4096)) throw drive.error('Invalid library cursor.');
    const page = await libraryService.listLibrary(workspace, { limit: pageSize(input), folder, cursor: input.cursor }, serviceDeps);
    if (folder && input.cursor === undefined && page.items.length === 0) throw drive.error('Published folder not found.', 404);
    const folders = new Set();
    const items = [];
    for (const item of page.items) {
      let parent = drive.parentOf(item.relPath);
      while (parent && (!folder || parent.startsWith(`${folder}/`))) {
        folders.add(parent);
        parent = drive.parentOf(parent);
      }
      if (!item.isFolderMarker) {
        items.push(visibleEntry(workspace, {
          kind: 'file', relPath: item.relPath, name: item.file, displayName: item.displayName,
          contentType: library.assetContentType(item.relPath, item.contentType), size: item.size,
          cdnUrl: `/cdn/${encodeURIComponent(workspace)}/${item.relPath.split('/').map(encodeURIComponent).join('/')}`,
          updatedAt: item.updatedAt,
        }));
      }
    }
    items.push(...[...folders].sort().map((relPath) => visibleEntry(workspace, { kind: 'folder', relPath })));
    return { ok: true, workspace, folder, root: workspace, items, nextCursor: page.nextCursor,
      listing: 'recursive', folderCoverage: 'Folders are discovered per page. Follow nextCursor for the complete tree.' };
  }
  if (input.action === 'image-backup-create') {
    if (input.confirmed !== true) throw drive.error('Confirm creation of a full workspace image backup with confirmed:true.');
    if (typeof input.name !== 'string' || !input.name.trim()) throw drive.error('A customer/backup name is required.');
    backupService.requestBackupId(uid, input.idempotency_key);
    const created = await backupService.create(uid, [workspace], serviceDeps, { name: input.name, requestId: input.idempotency_key });
    const record = await backupService.get(uid, created.backupId, serviceDeps);
    return { ok: true, workspace, backup: summary(record, workspace), idempotentReplay: created.idempotentReplay === true,
      nextAction: 'Read image-backup-status with this backup ID or original idempotency key. Do not start another backup after a timeout.' };
  }
  if (input.action === 'image-backup-list') {
    const page = await backupService.listPage(uid, { cursor: input.cursor, limit: pageSize(input) }, serviceDeps);
    return { ok: true, workspace, backups: page.backups.map((record) => summary(record, workspace)), nextCursor: page.nextCursor };
  }
  let id = input.backup_id;
  if (input.action === 'image-backup-status' && input.idempotency_key !== undefined) {
    const original = backupService.requestBackupId(uid, input.idempotency_key);
    if (id !== undefined && id !== original) throw drive.error('backup_id and idempotency_key identify different requests.');
    id = original;
  }
  const record = await backupService.get(uid, id, serviceDeps);
  if (input.action === 'image-backup-status') return { ok: true, workspace, backup: summary(record, workspace) };
  const folder = folderPath(input.folder);
  const scope = JSON.stringify([workspace, record.id, folder]);
  if (input.include_previews !== undefined && typeof input.include_previews !== 'boolean') throw drive.error('include_previews must be a boolean.');
  const page = await backupService.browse(uid, id, {
    workspaceSlug: workspace, folder, offset: cursorOffset(input.cursor, scope), limit: pageSize(input),
    includePreviews: input.include_previews === true,
  }, serviceDeps);
  return { ok: true, workspace, backupId: id, folder, root: workspace,
    snapshotVersion: page.snapshotVersion, totalEntries: page.totalEntries,
    emptyFolderCoverage: page.snapshotVersion >= 2 ? 'recorded' : 'Legacy backup: only folders recorded or inferred from saved paths are available.',
    items: page.items.map((item) => visibleEntry(workspace, item)),
    nextCursor: page.nextOffset === null ? null : Buffer.from(JSON.stringify({ scope, offset: page.nextOffset })).toString('base64url') };
}

module.exports = { handle, summary };
