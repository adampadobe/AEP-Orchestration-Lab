'use strict';

const { createHash, randomUUID } = require('node:crypto');
const admin = require('firebase-admin');
const drive = require('./imageHostingDrive');
const library = require('./imageHostingLibrary');
const exportsService = require('./imageHostingExports');

const TTL_MS = 15 * 60 * 1000;
const MAX_FILE_BYTES = 32 * 1024 * 1024;
const INLINE_BYTES = 1024 * 1024;
const MAX_ZIP_BYTES = 100 * 1024 * 1024;
const STAGING_PREFIX = 'image-hosting-staging/';
const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');

function services(deps = {}) {
  if (!deps.db && !admin.apps.some((app) => app.name === '[DEFAULT]')) admin.initializeApp();
  const bucket = deps.private || exportsService.privateBucket();
  if (bucket.name === (deps.active?.name || library.BUCKET_NAME)) throw drive.error('Uploads require a private staging bucket.', 500);
  return { ...deps, db: deps.db || admin.firestore(), private: bucket };
}

function collection(context, name, deps) {
  return deps.db.collection('imageHostingDrive').doc(drive.validUid(context.uid)).collection(name);
}

function leaf(value) {
  if (typeof value !== 'string' || !value || value.length > 240 || /[\/\\\x00-\x1f\x7f]/.test(value)) throw drive.error('Use the attachment filename, not a local path.');
  return value;
}

function options(input) {
  for (const name of ['keep_filename', 'convert_to_png']) {
    if (input[name] !== undefined && typeof input[name] !== 'boolean') throw drive.error(`${name} must be a boolean.`);
  }
  return { keepFilename: input.keep_filename === true, convertToPng: input.convert_to_png !== false };
}

function accepted(name, type, keepFilename) {
  return keepFilename || /^image\//.test(type) || /\.(png|jpe?g|gif|webp|svg|avif|bmp|ico|zip)$/i.test(name);
}

function mime(value) {
  if (value === undefined || value === '') return '';
  if (typeof value !== 'string' || value.length > 200 || /[^\x20-\x7e]/.test(value)
    || !/^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+(?:;|$)/i.test(value)) throw drive.error('Invalid content_type.');
  return value;
}

async function imageInfo(bytes, type) {
  if (!/^image\//i.test(type)) return null;
  // Sharp cannot decode BMP/ICO in all builds; their original-byte upload is
  // supported by the UI. PNG conversion still uses the shared Sharp pipeline.
  if (/^image\/bmp$/i.test(type) && bytes.length >= 26 && bytes.toString('ascii', 0, 2) === 'BM') {
    return { format: 'bmp', width: Math.abs(bytes.readInt32LE(18)), height: Math.abs(bytes.readInt32LE(22)), pages: 1 };
  }
  if (/^image\/x-icon$/i.test(type) && bytes.length >= 8 && bytes.readUInt32LE(0) === 65536 && bytes.readUInt16LE(4) > 0) {
    return { format: 'ico', width: bytes[6] || 256, height: bytes[7] || 256, pages: 1 };
  }
  const md = await require('sharp')(bytes, { animated: true }).metadata();
  return { format: md.format === 'heif' && md.compression === 'av1' ? 'avif' : md.format,
    width: md.width, height: md.pageHeight || md.height, pages: md.pages || 1, hasAlpha: md.hasAlpha };
}

async function saveStage(context, name, bytes, type, opts, deps) {
  const contentType = library.decodeBase64File(name, '', type).contentType;
  const source = await imageInfo(bytes, contentType);
  const isGif = contentType.split(';')[0].trim().toLowerCase() === 'image/gif';
  if (opts.convertToPng && source?.pages > 1 && !isGif) {
    throw drive.error('PNG conversion would discard animation. Upload again with convert_to_png:false to preserve every frame.');
  }
  const nativeType = source ? ({ jpeg: 'image/jpeg', svg: 'image/svg+xml', ico: 'image/x-icon' }[source.format] || `image/${source.format}`) : null;
  if (source && (!opts.convertToPng || isGif) && nativeType !== contentType.split(';')[0].trim().toLowerCase().replace(/^image\/jpg$/, 'image/jpeg')) {
    throw drive.error('Decoded image format does not match content_type. Supply its real MIME type; renaming bytes is not conversion.');
  }
  const prepared = await library.prepareUpload({
    srcName: name.replace(/\.[a-z0-9]+$/i, ''), bytes, contentType, convertToPng: opts.convertToPng,
    ...(opts.keepFilename ? { overrideFile: name } : { classification: library.classifyFromFilename(name) }),
  });
  if (prepared.bytes.length > MAX_FILE_BYTES) throw drive.error('Processed file exceeds 32 MiB.', 413);
  const stageId = randomUUID();
  const path = `${STAGING_PREFIX}${context.uid}/processed/${stageId}`;
  const file = deps.private.file(path);
  await file.save(prepared.bytes, { resumable: false, contentType: prepared.contentType,
    preconditionOpts: { ifGenerationMatch: 0 }, metadata: { cacheControl: 'private, no-store' } });
  const [md] = await file.getMetadata();
  if (!md.generation || Number(md.size) !== prepared.bytes.length) throw drive.error('Private upload verification failed.', 502);
  const [url] = await file.getSignedUrl({ action: 'read', version: 'v4', expires: Date.now() + TTL_MS });
  if (!url) throw drive.error('Unable to generate a private preview.', 503);
  const record = { stageId, workspaceSlug: context.workspaceSlug, path, generation: String(md.generation),
    sha256: digest(prepared.bytes), size: prepared.bytes.length, contentType: prepared.contentType,
    originalName: name, originalContentType: contentType, keepFilename: opts.keepFilename,
    suggestedPath: [prepared.folder, `${prepared.baseName}.${prepared.ext}`].filter(Boolean).join('/'),
    converted: !prepared.bytes.equals(bytes), image: await imageInfo(prepared.bytes, prepared.contentType),
    expiresAt: Date.now() + TTL_MS };
  await collection(context, 'imageStages', deps).doc(stageId).create(record);
  return { stageId, originalName: name, suggestedPath: record.suggestedPath, contentType: record.contentType,
    size: record.size, sha256: record.sha256, converted: record.converted, image: record.image,
    previewUrl: url, expiresAt: new Date(record.expiresAt).toISOString() };
}

async function expand(context, name, bytes, type, opts, deps) {
  if (!accepted(name, type, opts.keepFilename)) throw drive.error('Auto-rename accepts images and ZIPs only. Use keep_filename:true for other files.');
  if (!/\.zip$/i.test(name) && !/zip/.test(type)) return { items: [await saveStage(context, name, bytes, type, opts, deps)], errors: [], skipped: [] };
  const directory = await require('unzipper').Open.buffer(bytes);
  if (directory.files.length > 1000 || directory.files.some((entry) => String(entry.path || '').length > 700)) {
    throw drive.error('ZIP directory exceeds the 1,000-entry/700-character path safety limit. Split or simplify the archive.', 413);
  }
  const items = [];
  const errors = [];
  const skipped = [];
  let expanded = 0;
  let count = 0;
  for (const entry of directory.files) {
    const path = String(entry.path || '').replace(/\\/g, '/').replace(/^\/+/, '');
    const name = path.split('/').pop();
    if (entry.type !== 'File' || !name || path.includes('..') || name.startsWith('.') || !/\.(png|jpe?g|gif|webp|svg|avif|bmp|ico)$/i.test(name)) {
      skipped.push({ name: path, reason: 'ZIP imports only supported non-hidden image leaves, flattened to filenames.' });
      continue;
    }
    if (++count > 200) { errors.push({ name: path, error: 'ZIP exceeds 200 supported image entries; split the archive.' }); continue; }
    try {
      const chunks = [];
      let size = 0;
      if (expanded >= MAX_ZIP_BYTES || Number(entry.uncompressedSize) > MAX_FILE_BYTES) throw drive.error('ZIP expansion budget exceeded.', 413);
      for await (const chunk of entry.stream()) {
        size += chunk.length;
        expanded += chunk.length;
        if (size > MAX_FILE_BYTES || expanded > MAX_ZIP_BYTES) throw drive.error('ZIP expansion exceeds 32 MiB per file or 100 MiB total.', 413);
        chunks.push(chunk);
      }
      items.push(await saveStage(context, name, Buffer.concat(chunks), '', opts, deps));
    } catch (error) { errors.push({ name: path, error: String(error.message || error) }); }
  }
  if (!items.length && !errors.length) errors.push({ name, error: 'ZIP contains no supported image entries.' });
  return { items, errors, skipped };
}

function result(data) {
  return { ok: data.errors.length === 0, status: data.errors.length ? data.items.length ? 'partial' : 'failed' : 'ready', ...data };
}

async function stage(context, input, dependencies = {}) {
  const deps = services(dependencies);
  if (input.upload_id !== undefined) {
    if (['files', 'file_name', 'size', 'sha256', 'content_type', 'keep_filename', 'convert_to_png'].some((key) => input[key] !== undefined)) {
      throw drive.error('Finalize with upload_id only; upload options are bound to the original transfer.');
    }
    if (typeof input.upload_id !== 'string' || !/^[a-f0-9-]{36}$/.test(input.upload_id)) throw drive.error('Invalid upload_id.');
    const ref = collection(context, 'imageUploads', deps).doc(input.upload_id);
    let record;
    let cached;
    await deps.db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      if (!snap.exists || snap.data().workspaceSlug !== context.workspaceSlug) throw drive.error('Upload not found.', 404);
      record = snap.data();
      if (record.expiresAt <= Date.now()) throw drive.error('Upload expired. Start a new private transfer.', 409);
      if (record.result) { cached = record.result; return; }
      if (record.status !== 'uploading') throw drive.error('Upload is already processing. Inspect it again; do not transfer the file again automatically.', 409);
      tx.update(ref, { status: 'processing' });
    });
    if (cached) return cached;
    try {
      const file = deps.private.file(record.path);
      const [md] = await file.getMetadata();
      if (!md.generation || Number(md.size) !== record.size) throw drive.error('Transferred byte count does not match the upload receipt.');
      const [bytes] = await deps.private.file(record.path, { generation: md.generation }).download();
      if (bytes.length !== record.size || digest(bytes) !== record.sha256) throw drive.error('Transferred SHA-256 does not match the upload receipt.');
      const ready = result(await expand(context, record.name, bytes, record.contentType, record.options, deps));
      await ref.update({ status: ready.status, result: ready });
      return ready;
    } catch (error) {
      console.error('[imageHostingUploads] finalization failed:', error.message);
      const failed = result({ items: [], errors: [{ name: record.name, error: String(error.message || error) }], skipped: [] });
      await ref.update({ status: 'failed', result: failed });
      return failed;
    }
  }
  const opts = options(input);
  if (input.files !== undefined) {
    if (!Array.isArray(input.files) || input.files.length < 1 || input.files.length > 20) throw drive.error('Send 1-20 small attachments, or use one direct transfer per larger file.');
    const output = { items: [], errors: [], skipped: [] };
    for (const entry of input.files) {
      try {
        const name = leaf(entry?.name);
        if (typeof entry.base64 !== 'string' || entry.base64.length > 1.4 * INLINE_BYTES) throw drive.error('Inline transfer is limited to 1 MiB per file. Use a private direct transfer instead.', 413);
        const raw = entry.base64.replace(/^data:[^,]*,/, '');
        if (!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(raw)) throw drive.error('Invalid base64 attachment.');
        const decoded = library.decodeBase64File(name, entry.base64, mime(entry.content_type));
        if (decoded.bytes.length > INLINE_BYTES) throw drive.error('Inline attachment exceeds 1 MiB. Use a private direct transfer.', 413);
        const data = await expand(context, name, decoded.bytes, decoded.contentType, opts, deps);
        for (const key of ['items', 'errors', 'skipped']) output[key].push(...data[key]);
      } catch (error) { output.errors.push({ name: String(entry?.name || ''), error: String(error.message || error) }); }
    }
    return result(output);
  }
  const name = leaf(input.file_name);
  const contentType = mime(input.content_type);
  if (!accepted(name, contentType, opts.keepFilename)) throw drive.error('Auto-rename accepts images and ZIPs only. Use keep_filename:true for other files.');
  if (!Number.isSafeInteger(input.size) || input.size < 0 || input.size > MAX_FILE_BYTES
    || typeof input.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(input.sha256)) {
    throw drive.error('Supply exact size (0-32 MiB) and lowercase SHA-256 for a direct attachment transfer.');
  }
  const uploadId = randomUUID();
  const path = `${STAGING_PREFIX}${context.uid}/incoming/${uploadId}`;
  const expiresAt = Date.now() + TTL_MS;
  const [policy] = await deps.private.file(path).generateSignedPostPolicyV4({
    expires: expiresAt, fields: { 'Content-Type': 'application/octet-stream', 'Cache-Control': 'private, no-store' },
    conditions: [['content-length-range', input.size, input.size]],
  });
  if (!policy?.url || !policy.fields || Object.keys(policy.fields).length === 0) throw drive.error('Private upload signing failed.', 503);
  await collection(context, 'imageUploads', deps).doc(uploadId).create({
    workspaceSlug: context.workspaceSlug, name, contentType, options: opts, path, expiresAt,
    size: input.size, sha256: input.sha256, status: 'uploading',
  });
  return { ok: true, status: 'awaiting-transfer', uploadId, expiresAt: new Date(expiresAt).toISOString(),
    transfer: { method: 'POST', url: policy.url, fields: policy.fields, fileField: 'file', exactBytes: input.size },
    nextAction: 'Use an attachment-capable client to multipart POST these exact fields and the binary file (file field last). Then call image-upload with upload_id. No public asset exists yet. Do not send a local path to the remote MCP.' };
}

async function readStage(context, stageId, dependencies = {}) {
  const deps = services(dependencies);
  if (typeof stageId !== 'string' || !/^[a-f0-9-]{36}$/.test(stageId)) throw drive.error('Invalid stage_id.');
  const snap = await collection(context, 'imageStages', deps).doc(stageId).get();
  if (!snap.exists || snap.data().workspaceSlug !== context.workspaceSlug) throw drive.error('Staged attachment not found.', 404);
  const record = snap.data();
  if (record.expiresAt <= Date.now()) throw drive.error('Staged attachment expired. Transfer it again before previewing.', 409);
  const [bytes] = await deps.private.file(record.path, { generation: record.generation }).download();
  if (bytes.length !== record.size || digest(bytes) !== record.sha256) throw drive.error('Staged attachment changed or failed verification.', 409);
  return { ...record, bytes };
}

async function stageBytes(context, name, bytes, contentType, dependencies = {}) {
  return saveStage(context, leaf(name), bytes, contentType, { keepFilename: true, convertToPng: false }, services(dependencies));
}

async function cleanTemporaryObjects(dependencies = {}) {
  const deps = services(dependencies);
  let deleted = 0;
  let pageToken;
  do {
    const [files, next] = await deps.private.getFiles({ prefix: STAGING_PREFIX, autoPaginate: false, maxResults: 100, pageToken });
    for (const file of files) {
      const [md] = await file.getMetadata();
      if (Date.parse(md.timeCreated || '') < Date.now() - 24 * 60 * 60 * 1000) {
        await file.delete({ ifGenerationMatch: md.generation });
        deleted += 1;
      }
    }
    pageToken = next?.pageToken;
  } while (pageToken);
  return { deleted };
}

module.exports = { stage, readStage, stageBytes, imageInfo, cleanTemporaryObjects, services };
