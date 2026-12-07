'use strict';

const { createHash } = require('node:crypto');
const admin = require('firebase-admin');
const drive = require('./imageHostingDrive');
const library = require('./imageHostingLibrary');
const backups = require('./imageHostingBackups');
const uploads = require('./imageHostingUploads');
const operations = require('./imageHostingOperations');

function services(deps) {
  return { ...uploads.services(deps), active: deps.active || admin.storage().bucket(library.BUCKET_NAME) };
}

function filePath(value) {
  if (drive.pathOf(value) !== value || value.split('/').some((part) => part.startsWith('.'))) throw drive.error('Use an exact visible library-relative file path.');
  return value;
}

function key(context, path) { return `${library.libraryRoot(context.workspaceSlug)}/${filePath(path)}`; }
function url(context, path) { return `/cdn/${encodeURIComponent(context.workspaceSlug)}/${path.split('/').map(encodeURIComponent).join('/')}`; }
function version(md) { return md ? `${md.generation}:${md.metageneration}` : null; }
function sha(value) { return createHash('sha256').update(value).digest('hex'); }

async function metadata(context, path, deps) {
  try {
    const [md] = await deps.active.file(key(context, path)).getMetadata();
    if (!md.generation || !md.metageneration) throw drive.error('Storage did not return an object version.', 502);
    return md;
  } catch (error) {
    if (Number(error.code) === 404) return null;
    throw error;
  }
}

async function hashObject(file) {
  const hash = createHash('sha256');
  for await (const chunk of file.createReadStream()) hash.update(chunk);
  return hash.digest('hex');
}

async function requireFolder(context, path, deps) {
  const parent = drive.parentOf(path);
  if (!parent) return;
  const [files] = await deps.active.getFiles({ prefix: `${library.libraryRoot(context.workspaceSlug)}/${parent}/`, autoPaginate: false, maxResults: 1 });
  if (!files.length) throw drive.error(`Folder "${parent}" does not exist. Choose an existing folder from lab_image_library_list.`, 404);
}

async function preview(context, action, input, dependencies = {}) {
  const deps = services(dependencies);
  if (!['publish', 'replace', 'rename'].includes(action)) throw drive.error('Unknown file operation.');
  if (input.confirmed === true) {
    if (['stage_id', 'rel_path', 'new_name', 'filename', 'folder', 'on_conflict'].some((field) => input[field] !== undefined)) {
      throw drive.error('Confirmation accepts only the reviewed preview receipt, token, workspace and request key; omit new destination/source options.');
    }
    return { ok: true, operation: await operations.submit(context, input, { ...deps, expectedAction: action }) };
  }
  if (input.confirmed !== undefined && input.confirmed !== false) throw drive.error('confirmed must be a boolean.');
  const plan = { action };
  let staged;
  if (action === 'rename') {
    plan.relPath = filePath(input.rel_path);
    const name = drive.fileName(input.new_name, plan.relPath);
    plan.newRelPath = [drive.parentOf(plan.relPath), name].filter(Boolean).join('/');
    if (plan.newRelPath === plan.relPath) throw drive.error('Choose a different filename.');
    const md = await metadata(context, plan.relPath, deps);
    if (!md) throw drive.error('Source file not found.', 404);
    if (await metadata(context, plan.newRelPath, deps)) throw drive.error('Rename destination already exists. Choose another filename.', 409);
    plan.targetVersion = version(md);
    plan.sourceSha256 = await hashObject(deps.active.file(key(context, plan.relPath), { generation: md.generation }));
    plan.contentType = library.assetContentType(plan.relPath, md.contentType);
  } else {
    staged = await uploads.readStage(context, input.stage_id, deps);
    plan.originalStageId = staged.stageId;
    if (action === 'publish') {
      let path = staged.suggestedPath;
      if (input.filename !== undefined) {
        if (typeof input.filename !== 'string' || /[\/\\]/.test(input.filename)) throw drive.error('filename must be a leaf, not a local path or folder.');
        const prepared = await library.prepareUpload({ overrideFile: input.filename, bytes: staged.bytes, contentType: staged.contentType, convertToPng: false });
        path = [drive.parentOf(path), `${prepared.baseName}.${prepared.ext}`].filter(Boolean).join('/');
      }
      if (input.folder !== undefined) {
        if (drive.pathOf(input.folder, true) !== input.folder) throw drive.error('Use an exact folder path or an empty string for the root.');
        path = [input.folder, path.split('/').pop()].filter(Boolean).join('/');
        await requireFolder(context, path, deps);
      }
      plan.relPath = filePath(path);
      if (input.on_conflict !== undefined && !['error', 'version'].includes(input.on_conflict)) throw drive.error('Publish supports error/version only. Use lab_image_replace for an existing path.');
      const autoVersion = !staged.keepFilename && !input.filename && !/^logo\//.test(staged.suggestedPath);
      if (await metadata(context, plan.relPath, deps)) {
        if (input.on_conflict !== 'version' && (!autoVersion || input.on_conflict === 'error')) throw drive.error(`Target exists: ${plan.relPath}. Preview on_conflict:"version", choose another filename, or use lab_image_replace.`, 409);
        const original = plan.relPath;
        const dot = original.lastIndexOf('.');
        const stem = dot > original.lastIndexOf('/') ? original.slice(0, dot) : original;
        const ext = dot > original.lastIndexOf('/') ? original.slice(dot) : '';
        let found = false;
        for (let n = autoVersion && input.on_conflict !== 'version' ? 2 : 1; n <= 500; n += 1) {
          const candidate = `${stem}-${n}${ext}`;
          if (!await metadata(context, candidate, deps)) { plan.relPath = candidate; found = true; break; }
        }
        if (!found) throw drive.error('Too many filename versions. Choose a new filename.', 409);
      }
      plan.targetVersion = null;
    } else {
      plan.relPath = filePath(input.rel_path);
      const md = await metadata(context, plan.relPath, deps);
      if (!md) throw drive.error('Replacement requires an existing exact file path.', 404);
      plan.targetVersion = version(md);
      const type = library.assetContentType(plan.relPath, md.contentType);
      let prepared;
      if (/^image\//i.test(type)) {
        if (!/^image\//i.test(staged.contentType)) throw drive.error('An image path requires an image attachment.');
        const ext = plan.relPath.split('.').pop().toLowerCase();
        const sameFormat = library.contentTypeFromExt(ext) === staged.contentType;
        if (staged.image?.pages > 1 && !sameFormat) throw drive.error('Replacement conversion would discard animation. Supply the original target format.');
        prepared = await library.prepareReplacement(plan.relPath, staged.bytes, staged.contentType);
      } else {
        if (staged.originalName.split('.').pop().toLowerCase() !== plan.relPath.split('.').pop().toLowerCase()
          || (type !== 'application/octet-stream' && type !== staged.contentType)) throw drive.error('Non-image replacement must keep the original file extension and content type.');
        prepared = { bytes: staged.bytes, contentType: type };
      }
      if (!prepared.bytes.equals(staged.bytes) || prepared.contentType !== staged.contentType) {
        const result = await uploads.stageBytes(context, plan.relPath.split('/').pop(), prepared.bytes, prepared.contentType, deps);
        staged = await uploads.readStage(context, result.stageId, deps);
      }
    }
    plan.stageId = staged.stageId;
    plan.outputSha256 = staged.sha256;
    plan.contentType = staged.contentType;
    plan.expiresAt = staged.expiresAt;
  }
  plan.previewToken = sha(JSON.stringify([context.uid, context.workspaceSlug, plan]));
  const receipt = await operations.savePreview(context, plan, deps);
  let previewUrl = null;
  if (staged) {
    const [signed] = await deps.private.file(staged.path, { generation: staged.generation }).getSignedUrl({
      action: 'read', version: 'v4', expires: receipt.expiresAt,
    });
    if (!signed) throw drive.error('Private preview signing failed.', 503);
    previewUrl = signed;
  }
  return { ok: true, destructive: action !== 'publish', action, workspace: context.workspaceSlug,
    previewId: receipt.previewId, previewToken: receipt.previewToken, expiresAt: new Date(receipt.expiresAt).toISOString(),
    relPath: plan.relPath, newRelPath: plan.newRelPath || null, contentType: plan.contentType,
    currentCdnUrl: action === 'publish' ? null : url(context, plan.relPath),
    resultingCdnUrl: url(context, plan.newRelPath || plan.relPath), previewUrl,
    output: staged ? { size: staged.size, sha256: staged.sha256, image: staged.image } : null,
    warning: action === 'rename' ? 'Physical rename changes the CDN URL. Existing demo references must be updated separately.'
      : action === 'replace' ? 'Replaces bytes at the same CDN path. A full workspace recovery backup is saved first; external consumers may cache old bytes.'
        : 'Create-only publication. Existing files and logo variants are never silently overwritten or deleted. Auto-derived folders may be created by the new file.' };
}

async function execute(context, record, control, dependencies = {}) {
  const deps = services(dependencies);
  if (typeof deps.verifyPublicFile !== 'function') throw drive.error('Public CDN verification is required before file operations can run.', 500);
  let md = await metadata(context, record.relPath, deps);
  if (version(md) !== record.targetVersion) throw drive.error('Target changed after preview. Review a new preview.', 409);
  let staged;
  if (record.action !== 'rename') {
    staged = await uploads.readStage(context, record.stageId, deps);
    if (staged.sha256 !== record.outputSha256 || staged.contentType !== record.contentType) throw drive.error('Staged output no longer matches the preview.', 409);
  } else if (await metadata(context, record.newRelPath, deps)) {
    throw drive.error('Rename destination changed or already exists.', 409);
  }
  if (record.action !== 'publish') {
    await control.checkpoint({ phase: 'saving-recovery' });
    const recoveryBackupId = await backups.captureCurrent(context.uid, context.workspaceSlug, record.action, deps);
    await control.checkpoint({ phase: 'recovery-ready', recoveryBackupId });
    md = await metadata(context, record.relPath, deps);
    if (version(md) !== record.targetVersion) throw drive.error('Target changed while saving recovery. Review a new preview.', 409);
  }
  async function verifyTarget(path, sha256, contentType) {
    const saved = await metadata(context, path, deps);
    if (!saved || library.assetContentType(path, saved.contentType) !== contentType
      || await hashObject(deps.active.file(key(context, path), { generation: saved.generation })) !== sha256) {
      throw drive.error('Published Storage bytes/type could not be verified.', 502);
    }
    await deps.verifyPublicFile(url(context, path), { sha256, contentType });
  }
  await control.checkpoint({ phase: record.action === 'rename' ? 'renaming' : 'publishing' });
  if (record.action === 'rename') {
    await library.renameLibraryObject(context.workspaceSlug, record.relPath, record.newRelPath, {
      onConflict: 'error', expectedGeneration: String(md.generation), expectedMetageneration: String(md.metageneration),
    }, { bucket: deps.active, beforeCopy: control.beforeActiveMutation, beforeDelete: control.beforeActiveMutation,
      afterCopy: (path) => verifyTarget(path, record.sourceSha256, record.contentType) });
    await deps.verifyPublicFile(url(context, record.relPath), null);
  } else {
    await control.beforeActiveMutation();
    await deps.active.file(key(context, record.relPath)).save(staged.bytes, {
      resumable: false, contentType: staged.contentType,
      preconditionOpts: { ifGenerationMatch: md?.generation || 0,
        ...(md ? { ifMetagenerationMatch: md.metageneration } : {}) },
      metadata: { cacheControl: 'public, max-age=0, must-revalidate', contentDisposition: /^image\//i.test(staged.contentType) ? 'inline' : md?.contentDisposition,
        metadata: { ...md?.metadata, displayName: md?.metadata?.displayName || record.relPath.split('/').pop(),
          sandbox: context.workspaceSlug, changeType: md ? 'updated' : 'new', changedAt: new Date().toISOString() } },
    });
    await control.checkpoint({ phase: 'verifying' });
    await verifyTarget(record.relPath, staged.sha256, staged.contentType);
  }
  return { relPath: record.newRelPath || record.relPath, cdnUrl: url(context, record.newRelPath || record.relPath),
    previousCdnUrl: record.action === 'rename' ? url(context, record.relPath) : null,
    contentType: record.contentType, publicDeliveryVerified: true };
}

module.exports = { preview, execute };
