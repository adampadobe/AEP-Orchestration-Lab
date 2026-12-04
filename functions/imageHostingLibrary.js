/**
 * Image hosting library — per-sandbox curated asset store.
 *
 * Layout:
 *   gs://<BUCKET>/<sandbox>/library/<folder?>/<file>
 *   gs://<BUCKET>/<sandbox>/library_backups/<brandSlug>/<folder?>/<file>
 *
 * Public URLs (rewritten via Firebase Hosting → imageHostingAsset):
 *   https://aep-orchestration-lab.web.app/cdn/<sandbox>/<folder?>/<file>
 *
 * Naming convention (applied automatically, user can override):
 *   classification 'logo'         → logo/logo.<ext>
 *   classification 'hero_banner'  → hero-banner.<ext>   (next: hero-banner-2.<ext>)
 *   everything else               → image-1.<ext>, image-2.<ext>, …
 *
 * SVG uploads are converted to PNG so the public URL can be embedded in
 * <img> tags by external consumers that don't render SVG reliably.
 */

'use strict';

const admin = require('firebase-admin');
const drive = require('./imageHostingDrive');

const BUCKET_NAME = process.env.BRAND_SCRAPER_BUCKET || 'aep-orchestration-lab-brand-scrapes';
const LIBRARY_PREFIX = 'library';
const BACKUPS_PREFIX = 'library_backups';
/**
 * Cloud Run gen2 (which Cloud Functions v2 runs on) caps a single HTTP
 * response at 32 MiB. Going over that returns an empty body with no
 * status text (HTTP/2), which surfaces in the UI as a bare
 * "Download failed:" — see Cloud Functions log line
 * "Response size was too large. Please consider reducing response size."
 *
 * For libraries whose assembled ZIP exceeds this conservative threshold
 * we upload the buffer to GCS under `<sandbox>/library_backups/` and
 * return a V4 signed URL instead of streaming the bytes through the
 * function. The browser then downloads directly from GCS, which has no
 * such cap. The bucket's ~3-day lifecycle reclaims the temporary file
 * automatically; the signed URL we hand the browser is valid for 15
 * minutes which is plenty for a download click + retry.
 */
const BACKUP_INLINE_MAX_BYTES = 20 * 1024 * 1024;
const BACKUP_SIGNED_URL_EXPIRY_MS = 15 * 60 * 1000;
/** Hidden JSON object so empty folders exist as a real GCS prefix. */
const LIBRARY_FOLDER_MARKER = '.aep-library-folder';
/**
 * Library objects keep stable paths across replace — `immutable` + long
 * max-age makes browsers/CDNs serve stale bytes after overwrite.
 * Revalidate every use; ETag from GCS still allows cheap 304s.
 */
const LIBRARY_CACHE_CONTROL = 'public, max-age=0, must-revalidate';

function getBucket() {
  if (!admin.apps.length) admin.initializeApp();
  return admin.storage().bucket(BUCKET_NAME);
}

function safeSlug(s, fallback) {
  const v = String(s || '').toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 120);
  return v || (fallback || 'item');
}

function sandboxPrefix(sandbox) {
  return safeSlug(sandbox, 'default');
}

function libraryRoot(sandbox) {
  return `${sandboxPrefix(sandbox)}/${LIBRARY_PREFIX}`;
}

function backupsRoot(sandbox) {
  return `${sandboxPrefix(sandbox)}/${BACKUPS_PREFIX}`;
}

function publicCdnUrl(sandbox, relPath) {
  // relPath excludes the leading '<sandbox>/library/'.
  return `/cdn/${sandboxPrefix(sandbox)}/${relPath}`;
}

function normalizeExistingReplacementRelPath(value) {
  const relPath = String(value || '').trim().replace(/^\/+/, '');
  const segments = relPath.split('/');
  if (
    !relPath
    || relPath.endsWith('/')
    || relPath.includes('\\')
    || segments.some(segment => !segment || segment === '.' || segment === '..')
    || segments[segments.length - 1] === LIBRARY_FOLDER_MARKER
  ) {
    throw new Error('replaceRelPath must identify an existing library file');
  }
  return relPath;
}

function extensionFromContentType(ct) {
  const clean = String(ct || '').split(';')[0].trim().toLowerCase();
  const map = {
    'image/jpeg': 'jpg',
    'image/jpg': 'jpg',
    'image/png': 'png',
    'image/gif': 'gif',
    'image/webp': 'webp',
    'image/svg+xml': 'svg',
    'image/avif': 'avif',
    'image/bmp': 'bmp',
    'image/x-icon': 'ico',
  };
  return map[clean] || (clean.startsWith('image/') ? clean.split('/')[1] : 'bin');
}

function contentTypeFromExt(ext) {
  const e = String(ext || '').toLowerCase().replace(/^\./, '');
  const map = {
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    png: 'image/png',
    gif: 'image/gif',
    webp: 'image/webp',
    svg: 'image/svg+xml',
    avif: 'image/avif',
    bmp: 'image/bmp',
    ico: 'image/x-icon',
  };
  return map[e] || 'application/octet-stream';
}

function assetContentType(relPath, storedContentType) {
  const contentType = String(storedContentType || '').trim();
  if (contentType && !/^(?:application|binary)\/octet-stream(?:\s*;|$)/i.test(contentType)) return contentType;
  const inferred = contentTypeFromExt(String(relPath || '').split('.').pop());
  // Only infer raster types; a filename alone must not enable an active SVG document.
  return inferred === 'image/svg+xml' ? 'application/octet-stream' : inferred;
}

function libraryCopyOptions(relPath, metadata) {
  const options = {
    preconditionOpts: { ifGenerationMatch: 0 },
    contentType: assetContentType(relPath, metadata.contentType),
    cacheControl: LIBRARY_CACHE_CONTROL,
    metadata: { ...metadata.metadata },
  };
  for (const field of ['contentEncoding', 'contentDisposition', 'contentLanguage']) {
    if (metadata[field]) options[field] = metadata[field];
  }
  return options;
}

/**
 * Convert arbitrary image bytes to PNG, capped at 1024px on the
 * longest edge to keep library files small. Sharp is loaded lazily to
 * avoid paying the cold-start cost when we don't need to transcode.
 */
async function toPng(bytes) {
  const sharp = require('sharp');
  return sharp(bytes)
    .resize({ width: 1024, height: 1024, fit: 'inside', withoutEnlargement: true })
    .png()
    .toBuffer();
}

/**
 * Pick a target file name + folder for a published image given its
 * classification, the sandbox's existing library state, and any
 * user-supplied overrides. Returns { folder, file, contentType, bytes }.
 */
async function prepareUpload(opts) {
  const {
    classification, srcName, contentType, bytes,
    overrideFolder, overrideFile,
    // When false, skip the sharp PNG transcode and keep bytes in the
    // source format. Defaults to true — the longstanding behaviour.
    convertToPng = true,
  } = opts;
  let ct = contentType || '';
  let ext = extensionFromContentType(ct) || 'bin';
  let body = bytes;

  if (convertToPng) {
    // Standardise every uploaded image to PNG for consumer consistency.
    // GIFs are the exception — re-encoding to PNG would flatten the
    // animation — so we keep them as-is. Anything else (JPG/JPEG, SVG,
    // WEBP, AVIF, BMP, ICO) is transcoded via sharp.
    if (ext !== 'gif' && ext !== 'bin') {
      try {
        body = await toPng(bytes);
        ct = 'image/png';
        ext = 'png';
      } catch (e) {
        throw new Error('PNG conversion failed: ' + String((e && e.message) || e));
      }
    }
  }
  // convertToPng=false: keep the bytes exactly as uploaded (preserves
  // JPG/WEBP/SVG originals for demos that need format fidelity).

  // Unknown/generic MIME types map to extension "bin"; when the user chose an
  // explicit filename (keep-filename uploads), preserve the leaf extension so
  // e.g. deck.pdf stays .pdf instead of .bin.
  if (overrideFile && ext === 'bin') {
    const leaf = String(overrideFile).replace(/\\/g, '/').split('/').pop() || '';
    const m = /\.([a-z0-9]{1,24})$/i.exec(leaf);
    if (m && m[1]) ext = m[1].toLowerCase();
  }

  const cat = (classification && classification.category) || '';

  let folder = '';
  let baseName = '';
  if (overrideFile) {
    // User provided an explicit name. Respect it but derive folder from slashes.
    const parts = String(overrideFile).replace(/^\/+|\/+$/g, '').split('/');
    baseName = safeSlug(parts.pop().replace(/\.[a-z0-9]+$/i, ''), 'image');
    folder = parts.map(p => safeSlug(p, '')).filter(Boolean).join('/');
    if (overrideFolder) folder = String(overrideFolder).split('/').map(p => safeSlug(p, '')).filter(Boolean).join('/');
  } else if (cat === 'logo') {
    folder = 'logo';
    baseName = 'logo';
  } else if (cat === 'hero_banner') {
    folder = '';
    baseName = 'hero-banner';
  } else if (cat === 'product') {
    folder = 'products';
    baseName = safeSlug(srcName || (classification && classification.subject) || 'product', 'product');
  } else {
    folder = '';
    baseName = 'image';
  }
  if (overrideFolder && !overrideFile) {
    folder = String(overrideFolder).split('/').map(p => safeSlug(p, '')).filter(Boolean).join('/');
  }

  return { folder, baseName, ext, contentType: ct || contentTypeFromExt(ext), bytes: body };
}

async function resolveTargetName(sandbox, opts) {
  const { classification, overrideFile, onConflict = 'version' } = opts;
  const { folder, baseName, ext, contentType: ct, bytes: body } = await prepareUpload(opts);
  const cat = (classification && classification.category) || '';
  const prefix = `${libraryRoot(sandbox)}/${folder ? folder + '/' : ''}`;
  const bucket = getBucket();

  // Logos always overwrite the single slot — there is exactly one
  // logo.<ext> per sandbox by design (the auto-classifier path), and
  // even keep-filename uploads of "logo.png" should overwrite (the
  // user's "logo.png is always logo.png online" expectation).
  if (cat === 'logo') {
    const key = `${prefix}${baseName}.${ext}`;
    await deleteSiblings(key, prefix + baseName);
    return { folder, file: `${baseName}.${ext}`, key, contentType: ct || contentTypeFromExt(ext), bytes: body };
  }

  // User-named uploads honour onConflict. The user explicitly typed
  // this filename (or it's the original from a "keep filename" drop),
  // so silent auto-suffixing breaks downstream URL lookups.
  if (overrideFile) {
    const desiredKey = `${prefix}${baseName}.${ext}`;
    const [exists] = await bucket.file(desiredKey).exists();
    if (!exists) {
      return { folder, file: `${baseName}.${ext}`, key: desiredKey, contentType: ct || contentTypeFromExt(ext), bytes: body };
    }
    if (onConflict === 'replace') {
      // Same path — caller will overwrite via putLibraryObject. The
      // URL stays stable, which is exactly what the user wants.
      return { folder, file: `${baseName}.${ext}`, key: desiredKey, contentType: ct || contentTypeFromExt(ext), bytes: body, conflictResolved: 'replace' };
    }
    if (onConflict === 'error') {
      const [siblings] = await bucket.getFiles({ prefix });
      const existingRelPaths = new Set(siblings.map((f) => f.name.slice(libraryRoot(sandbox).length + 1)));
      const desiredRelPath = (folder ? folder + '/' : '') + `${baseName}.${ext}`;
      const suggestion = suggestVersionedRelPath(desiredRelPath, existingRelPaths);
      const err = new Error(`target path already exists: ${desiredRelPath}`);
      err.name = 'TargetExistsError';
      err.code = 'TARGET_EXISTS';
      err.conflictingRelPath = desiredRelPath;
      err.suggestedVersionRelPath = suggestion;
      throw err;
    }
    // 'version' — fall through to the auto-suffix loop below.
  }

  // Auto-classifier uploads (no overrideFile) and explicit
  // onConflict:'version' uploads share the same -2, -3, … sweep. We
  // start at -2 for auto-classifier paths to preserve historical
  // filenames (logo, logo-2, logo-3, …); for explicit user-named
  // 'version' uploads we want -1, -2, … to match the rename UX.
  const startAt = overrideFile ? 1 : 2;
  const sweepCount = 50;
  for (let i = 0; i <= sweepCount; i++) {
    const c = i === 0 ? baseName : `${baseName}-${i + startAt - 1}`;
    const key = `${prefix}${c}.${ext}`;
    const [exists] = await bucket.file(key).exists();
    if (!exists) {
      const result = { folder, file: `${c}.${ext}`, key, contentType: ct || contentTypeFromExt(ext), bytes: body };
      if (overrideFile && c !== baseName) result.conflictResolved = 'version';
      return result;
    }
  }
  // Fallback: timestamp-suffix (50+ collisions is pathological).
  const ts = Date.now().toString(36);
  const key = `${prefix}${baseName}-${ts}.${ext}`;
  return { folder, file: `${baseName}-${ts}.${ext}`, key, contentType: ct || contentTypeFromExt(ext), bytes: body };
}

async function deleteSiblings(keepKey, prefixWithoutExt) {
  try {
    const [files] = await getBucket().getFiles({ prefix: prefixWithoutExt });
    await Promise.all(files.map(async (f) => {
      if (f.name === keepKey) return;
      // Only delete siblings whose name is exactly <prefixWithoutExt>.<ext>
      if (f.name.startsWith(prefixWithoutExt + '.')) {
        try { await f.delete({ ignoreNotFound: true }); }
        catch (_e) {}
      }
    }));
  } catch (_e) { /* best-effort */ }
}

/**
 * Upload bytes to the library at the resolved path, make public, and
 * return the record the UI needs.
 */
async function putLibraryObject(sandbox, target, extraMetadata = {}) {
  const bucket = getBucket();
  const file = bucket.file(target.key);
  const [exists] = await file.exists();
  const previous = exists ? (await file.getMetadata())[0] : null;
  const changeType = exists ? 'updated' : 'new';
  const changedAt = new Date().toISOString();
  await file.save(target.bytes, {
    contentType: target.contentType,
    resumable: false,
    metadata: {
      cacheControl: LIBRARY_CACHE_CONTROL,
      metadata: { ...(previous?.metadata?.displayName ? { displayName: previous.metadata.displayName } : {}),
        ...extraMetadata, sandbox: sandboxPrefix(sandbox), changeType, changedAt },
    },
  });
  try { await file.makePublic(); } catch (_e) { /* uniform access — still accessible via cdn proxy */ }
  const [metadata] = await file.getMetadata().catch(() => [null]);
  return {
    sandbox: sandboxPrefix(sandbox),
    folder: target.folder,
    file: target.file,
    displayName: metadata?.metadata?.displayName || target.file,
    path: target.key,
    relPath: target.key.slice(libraryRoot(sandbox).length + 1),
    contentType: target.contentType,
    size: (metadata && Number(metadata.size)) || target.bytes.length,
    cdnUrl: publicCdnUrl(sandbox, target.key.slice(libraryRoot(sandbox).length + 1)),
    publicUrl: `https://storage.googleapis.com/${BUCKET_NAME}/${target.key.split('/').map(encodeURIComponent).join('/')}`,
    updatedAt: (metadata && metadata.updated) || new Date().toISOString(),
    changeType,
    changedAt,
  };
}

/** List every object under <sandbox>/library/ */
async function listLibrary(sandbox, page, deps = {}) {
  const root = libraryRoot(sandbox) + '/';
  const folder = page?.folder || '';
  if (drive.pathOf(folder, true) !== folder) throw drive.error('Invalid library folder.');
  const prefix = root + (folder ? `${folder}/` : '');
  const options = page
    ? { prefix, autoPaginate: false, maxResults: page.limit, ...(page.cursor ? { pageToken: page.cursor } : {}) }
    : { prefix };
  const [files, nextQuery] = await (deps.bucket || getBucket()).getFiles(options);
  const items = files.map((f) => {
    const rel = f.name.slice(root.length);
    const parts = rel.split('/');
    const file = parts.pop();
    const folder = parts.join('/');
    const md = f.metadata || {};
    const custom = md.metadata || {};
    const isFolderMarker = file === LIBRARY_FOLDER_MARKER;
    return {
      sandbox: sandboxPrefix(sandbox),
      folder,
      file,
      displayName: custom.displayName || file,
      path: f.name,
      relPath: rel,
      contentType: md.contentType,
      size: Number(md.size) || 0,
      cdnUrl: publicCdnUrl(sandbox, rel),
      publicUrl: `https://storage.googleapis.com/${BUCKET_NAME}/${f.name.split('/').map(encodeURIComponent).join('/')}`,
      updatedAt: md.updated || null,
      changeType: custom.changeType || null,
      changedAt: custom.changedAt || null,
      aiGenerated: custom.aiGenerated === 'true',
      aiModel: custom.aiModel || '',
      aiPrompt: custom.aiPrompt || '',
      isFolderMarker,
    };
  }).sort((a, b) => a.relPath.localeCompare(b.relPath));
  return page ? { items, nextCursor: nextQuery?.pageToken || null } : items;
}

async function* libraryExportEntries(sandbox) {
  const prefix = libraryRoot(sandbox) + '/';
  let pageToken;
  do {
    const [files, next] = await getBucket().getFiles({ prefix, autoPaginate: false, maxResults: 100, pageToken });
    for (const file of files) {
      const name = file.name.slice(prefix.length);
      if (name && name !== LIBRARY_FOLDER_MARKER && !name.endsWith(`/${LIBRARY_FOLDER_MARKER}`)) {
        yield { file, name };
      }
    }
    pageToken = next?.pageToken;
  } while (pageToken);
}

/**
 * Create an empty folder by writing a tiny marker object at
 * `<folderPath>/.aep-library-folder`. Each path segment is slug-sanitized.
 */
async function createLibraryFolder(sandbox, folderPathRaw, dependencies = {}) {
  const raw = String(folderPathRaw || '').trim().replace(/^\/+|\/+$/g, '');
  if (!raw || raw.indexOf('..') !== -1) throw new Error('invalid folder path');
  const parts = raw.split('/').map(p => safeSlug(p, '')).filter(Boolean);
  if (!parts.length) throw new Error('invalid folder path');
  const folder = parts.join('/');
  const relPath = `${folder}/${LIBRARY_FOLDER_MARKER}`;
  const key = `${libraryRoot(sandbox)}/${relPath}`;
  const bucket = dependencies.bucket || dependencies.active || getBucket();
  const [exists] = await bucket.file(key).exists();
  if (exists) throw new Error('folder already exists');
  const body = Buffer.from('{}');
  await bucket.file(key).save(body, {
    contentType: 'application/json',
    resumable: false,
    preconditionOpts: { ifGenerationMatch: 0 },
    metadata: {
      cacheControl: LIBRARY_CACHE_CONTROL,
      metadata: { sandbox: sandboxPrefix(sandbox), libraryFolderMarker: 'true' },
    },
  });
  try { await bucket.file(key).makePublic(); } catch (_e) {}
  return { folder, relPath };
}

/**
 * Write bytes to an exact library path, replacing an existing file if present
 * (and keeping its /cdn URL). If the incoming source
 * format doesn't match the target extension, sharp converts it so the
 * object on disk always matches its extension + Content-Type.
 */
async function prepareReplacement(relPath, bytes, sourceContentType) {
  const targetExt = (relPath.split('.').pop() || '').toLowerCase();
  const targetCt = contentTypeFromExt(targetExt);
  const sourceExt = (extensionFromContentType(sourceContentType) || '').toLowerCase();

  let body = bytes;
  const sharp = (() => { try { return require('sharp'); } catch (_e) { return null; } })();

  // Convert when the incoming bytes don't match the target extension.
  // Special-cases: don't try to re-encode GIF (animation would be
  // flattened) or SVG targets (raster→vector isn't a thing); reject
  // those mismatches outright.
  if (sourceExt && sourceExt !== targetExt) {
    if (targetExt === 'svg' || sourceExt === 'gif') {
      throw new Error('cannot convert ' + sourceExt + ' → ' + targetExt);
    }
    if (!sharp) throw new Error('image conversion library unavailable');
    const pipeline = sharp(body);
    if (targetExt === 'png') body = await pipeline.png().toBuffer();
    else if (targetExt === 'jpg' || targetExt === 'jpeg') body = await pipeline.jpeg({ quality: 90 }).toBuffer();
    else if (targetExt === 'webp') body = await pipeline.webp({ quality: 90 }).toBuffer();
    else if (targetExt === 'avif') body = await pipeline.avif({ quality: 60 }).toBuffer();
    else throw new Error('unsupported target extension: ' + targetExt);
  }

  return { bytes: body, contentType: targetCt, converted: sourceExt && sourceExt !== targetExt };
}

async function replaceLibraryObject(sandbox, relPath, bytes, sourceContentType, deps = {}) {
  if (!relPath || relPath.indexOf('..') !== -1) throw new Error('bad path');
  const key = libraryRoot(sandbox) + '/' + relPath.replace(/^\/+/, '');
  const bucket = deps.bucket || getBucket();
  const prepared = await prepareReplacement(relPath, bytes, sourceContentType);
  const { bytes: body, contentType: targetCt } = prepared;
  const file = bucket.file(key);
  const [exists] = await file.exists();
  const previous = exists ? (await file.getMetadata())[0] : null;
  const changeType = exists ? 'updated' : 'new';
  const changedAt = new Date().toISOString();
  await file.save(body, {
    contentType: targetCt,
    resumable: false,
    metadata: {
      cacheControl: LIBRARY_CACHE_CONTROL,
      metadata: { ...(previous?.metadata?.displayName ? { displayName: previous.metadata.displayName } : {}),
        sandbox: sandboxPrefix(sandbox), changeType, changedAt },
    },
  });
  try { await file.makePublic(); } catch (_e) {}
  const [md] = await file.getMetadata().catch(() => [null]);
  return {
    sandbox: sandboxPrefix(sandbox),
    path: key,
    relPath,
    displayName: md?.metadata?.displayName || relPath.split('/').pop(),
    contentType: targetCt,
    size: (md && Number(md.size)) || body.length,
    cdnUrl: publicCdnUrl(sandbox, relPath),
    publicUrl: `https://storage.googleapis.com/${BUCKET_NAME}/${key.split('/').map(encodeURIComponent).join('/')}`,
    updatedAt: (md && md.updated) || new Date().toISOString(),
    changeType,
    changedAt,
    converted: prepared.converted,
  };
}

async function deleteLibraryObject(sandbox, relPath) {
  const prefix = libraryRoot(sandbox) + '/';
  if (!relPath || relPath.indexOf('..') !== -1) throw new Error('bad path');
  const key = prefix + relPath;
  await getBucket().file(key).delete({ ignoreNotFound: true });
  return { deleted: key };
}

/**
 * Given a desired relative library path that already collides with an
 * existing object, walk -1, -2, -3, … until we find a free slot and
 * return that suggestion. Pure function — does not mutate GCS.
 *
 * Suffix starts at -1 (not -2 like chooseLibraryTarget) because the
 * user explicitly typed `<name>` and is choosing between "replace
 * <name>" and "save as <name>-1" — going straight from <name> to
 * <name>-2 would feel odd to a human ("where did -1 go?"). The legacy
 * auto-classifier path keeps starting at -2 to avoid breaking existing
 * upload behaviour when the desired name was DERIVED rather than
 * USER-PROVIDED.
 */
function suggestVersionedRelPath(desiredRelPath, existingRelPathSet) {
  const m = /^(.*?)(\.[A-Za-z0-9]{1,12})?$/.exec(desiredRelPath || '');
  const stem = (m && m[1]) || desiredRelPath || '';
  const ext  = (m && m[2]) || '';
  for (let n = 1; n <= 500; n++) {
    const candidate = `${stem}-${n}${ext}`;
    if (!existingRelPathSet.has(candidate)) return candidate;
  }
  // Pathological: 500+ versions already exist. Fall back to a
  // millisecond-suffix so we still produce a unique name.
  return `${stem}-${Date.now().toString(36)}${ext}`;
}

/**
 * Rename / move a single library object. `opts.onConflict` controls
 * what happens when `newRelPath` is already taken:
 *
 *   'error'   (default) → throw a TargetExistsError so the caller can
 *                         prompt the user. The handler in index.js
 *                         maps this to HTTP 409 with the conflicting
 *                         path AND a `suggestedVersionRelPath` so the
 *                         UI can populate a "Save as <name>-1" option.
 *   'replace' → delete the existing target then perform the rename.
 *               The result includes `conflictResolved: 'replace'` so
 *               the UI can confirm what happened.
 *   'version' → auto-pick the next free `<name>-N.<ext>` suffix and
 *               rename to that. Result includes
 *               `conflictResolved: 'version'` and the actual
 *               `newRelPath` chosen (which may differ from what the
 *               caller requested).
 */
async function renameLibraryObject(sandbox, relPath, newRelPath, opts, deps = {}) {
  const prefix = libraryRoot(sandbox) + '/';
  const r1 = String(relPath || '').trim().replace(/^\/+/, '');
  let   r2 = String(newRelPath || '').trim().replace(/^\/+/, '');
  if (!r1 || !r2 || r1.indexOf('..') !== -1 || r2.indexOf('..') !== -1) {
    throw new Error('bad path');
  }
  drive.pathOf(r1);
  drive.pathOf(r2);
  if (r1 === r2) {
    return { src: prefix + r1, dst: prefix + r2, relPath: r1, newRelPath: r2, noop: true };
  }
  const onConflict = (opts && opts.onConflict) || 'error';
  const bucket = deps.bucket || getBucket();
  const src = prefix + r1;
  const [srcExists] = await bucket.file(src).exists();
  if (!srcExists) throw drive.error('source not found', 404);
  const [sourceMetadata] = await bucket.file(src).getMetadata();
  if (!sourceMetadata.generation) throw new Error('Missing source object generation.');
  if ((opts?.expectedGeneration && String(sourceMetadata.generation) !== opts.expectedGeneration)
    || (opts?.expectedMetageneration && String(sourceMetadata.metageneration) !== opts.expectedMetageneration)) {
    throw drive.error('Source changed. Review a new rename preview.', 409);
  }

  let conflictResolved;
  let dst = prefix + r2;
  const [dstExists] = await bucket.file(dst).exists();
  if (dstExists) {
    if (onConflict === 'error') {
      // Build a suggested versioned name so the UI can offer "Save as
      // <name>-1.<ext>" without a second round-trip.
      const [siblings] = await bucket.getFiles({ prefix });
      const existingRelPaths = new Set(siblings.map((f) => f.name.slice(prefix.length)));
      const suggestion = suggestVersionedRelPath(r2, existingRelPaths);
      const err = new Error(`target path already exists: ${r2}`);
      err.name = 'TargetExistsError';
      err.code = 'TARGET_EXISTS';
      err.conflictingRelPath = r2;
      err.suggestedVersionRelPath = suggestion;
      throw err;
    }
    if (onConflict === 'replace') {
      await bucket.file(dst).delete({ ignoreNotFound: true });
      conflictResolved = 'replace';
    } else if (onConflict === 'version') {
      const [siblings] = await bucket.getFiles({ prefix });
      const existingRelPaths = new Set(siblings.map((f) => f.name.slice(prefix.length)));
      r2 = suggestVersionedRelPath(r2, existingRelPaths);
      dst = prefix + r2;
      conflictResolved = 'version';
    } else {
      throw new Error(`unknown onConflict mode: ${onConflict}`);
    }
  }

  const copyOptions = libraryCopyOptions(r1, sourceMetadata);
  const newName = r2.split('/').pop();
  if (newName !== r1.split('/').pop()) {
    copyOptions.metadata.displayName = newName;
  }
  try {
    await deps.beforeCopy?.();
    await bucket.file(src, { generation: sourceMetadata.generation }).copy(bucket.file(dst), copyOptions);
  } catch (e) {
    if (Number(e.code) === 412) throw drive.error(`Destination changed or already exists: ${r2}`, 409);
    throw e;
  }
  if (deps.afterCopy) await deps.afterCopy(r2);
  else { try { await bucket.file(dst).makePublic(); } catch (_e) {} }
  try {
    await deps.beforeDelete?.();
    await bucket.file(src).delete({ ifGenerationMatch: sourceMetadata.generation,
      ...(opts?.expectedMetageneration ? { ifMetagenerationMatch: opts.expectedMetageneration } : {}) });
  } catch (e) {
    throw new Error(`Copy exists at ${r2}, but source deletion could not be confirmed. Inspect both paths before retrying: ${e.message}`);
  }
  const result = { src, dst, relPath: r1, newRelPath: r2 };
  if (conflictResolved) result.conflictResolved = conflictResolved;
  return result;
}

async function librarySource(sandbox, rawPath, deps) {
  const path = drive.pathOf(rawPath);
  if (path !== rawPath || path.split('/').pop() === LIBRARY_FOLDER_MARKER) {
    throw drive.error('Select a library file using its exact relative path.');
  }
  const bucket = deps.bucket || getBucket();
  const key = `${libraryRoot(sandbox)}/${path}`;
  let metadata;
  try {
    [metadata] = await bucket.file(key).getMetadata();
  } catch (e) {
    if (Number(e.code) === 404) throw drive.error('File not found.', 404);
    throw e;
  }
  if (!metadata.generation || !metadata.metageneration) throw new Error('Missing source object version.');
  return { path, key, bucket, metadata };
}

async function renameLibraryDisplayName(sandbox, relPath, newName, deps = {}) {
  const name = drive.fileName(newName, relPath);
  const { path, key, bucket, metadata } = await librarySource(sandbox, relPath, deps);
  try {
    await bucket.file(key).setMetadata({ metadata: { ...metadata.metadata, displayName: name } }, {
      ifGenerationMatch: metadata.generation, ifMetagenerationMatch: metadata.metageneration,
    });
  } catch (e) {
    if (Number(e.code) === 412) throw drive.error('File changed. Refresh before renaming.', 409);
    throw e;
  }
  return { relPath: path, displayName: name, cdnUrl: publicCdnUrl(sandbox, path) };
}

async function duplicateLibraryObject(sandbox, relPath, newName, deps = {}) {
  const name = drive.fileName(newName, relPath);
  const { path, key, bucket, metadata } = await librarySource(sandbox, relPath, deps);
  const parts = path.split('/');
  parts.pop();
  const target = drive.pathOf([...parts, name].join('/'));
  const changedAt = new Date().toISOString();
  const copyOptions = libraryCopyOptions(path, metadata);
  Object.assign(copyOptions.metadata, { displayName: name, changeType: 'new', changedAt });
  try {
    await bucket.file(key, { generation: metadata.generation }).copy(bucket.file(`${libraryRoot(sandbox)}/${target}`), copyOptions);
  } catch (e) {
    if (Number(e.code) === 412) throw drive.error(`Destination changed or already exists: ${target}`, 409);
    throw e;
  }
  return { relPath: target, displayName: name, cdnUrl: publicCdnUrl(sandbox, target) };
}

/**
 * Publish one classified image from a scrape into the library.
 * Fetches bytes from the existing scrape path (in the same bucket) and
 * re-uploads under the curated name. No re-download from the customer.
 */
/**
 * Publish an image into the library. Source precedence:
 *   1. Raw bytes provided by the client (browser already fetched the
 *      image successfully — most reliable path when the origin blocks
 *      server-side requests).
 *   2. A scrape storage path in the same bucket (classified image).
 *   3. A direct URL — last-resort server fetch with a realistic UA.
 */
/**
 * Generate an AI-made substitute image when the real bytes are
 * unreachable (Cloudflare-protected CDNs etc.). Uses Vertex AI's
 * Gemini 2.5 Flash Image model to synthesise a plausible
 * brand-context image from the scrape's classification + metadata.
 *
 * Returns raw bytes ready for upload. The caller is responsible for
 * marking the stored object as `aiGenerated` so the UI can label it.
 */
async function aiGenerateReplacement(opts) {
  const { classification, brandName, subject, sourceUrl, alt } = opts || {};
  const { GoogleGenAI } = require('@google/genai');
  const project = process.env.GCLOUD_PROJECT || process.env.GCP_PROJECT || 'aep-orchestration-lab';
  const location = process.env.VERTEX_LOCATION || 'us-central1';
  const modelName = process.env.VERTEX_GEMINI_IMAGE_MODEL || 'gemini-2.5-flash-image';

  const vertex = new GoogleGenAI({ vertexai: true, project, location });

  const cat = (classification && classification.category) || '';
  const brand = String(brandName || '').trim();
  const descBits = [subject, alt].filter(Boolean).join(' — ');
  const siteHost = (function () {
    try { return new URL(sourceUrl).hostname; } catch (_e) { return ''; }
  })();

  let prompt;
  if (cat === 'logo') {
    prompt = `Create a clean, professional logo mark` +
      (brand ? ` suitable for the brand "${brand}"` : '') +
      `. ${descBits}. Flat, high-contrast, centred on a transparent or white background, no extra text, suitable for use at small sizes.`;
  } else if (cat === 'hero_banner') {
    prompt = `Create a wide marketing hero banner` +
      (brand ? ` for ${brand}` : '') +
      `. ${descBits}. Professional photography style, clean composition, brand-appropriate colours.`;
  } else if (cat === 'product') {
    prompt = `Create a clean product photo. ${descBits || 'A product from this brand.'} White background, soft studio lighting, centred subject.`;
  } else if (cat === 'portrait') {
    prompt = `Create a professional business portrait headshot. ${descBits}. Neutral background, friendly expression.`;
  } else {
    prompt = `Create a brand-appropriate image` +
      (brand ? ` for ${brand}` : '') +
      `. ${descBits || cat || 'Marketing imagery.'}. Professional quality.`;
  }
  if (siteHost && brand && !prompt.includes(siteHost)) {
    prompt += ` (Source reference: ${siteHost}.)`;
  }

  const resp = await vertex.models.generateContent({
    model: modelName,
    contents: [{ role: 'user', parts: [{ text: prompt }] }],
    // Flash Image returns both IMAGE and TEXT parts; we only use the image.
    config: { temperature: 0.3, responseModalities: ['IMAGE', 'TEXT'] },
  });
  const cand = resp && resp.candidates && resp.candidates[0];
  if (!cand) throw new Error('Gemini image: no candidate returned');
  const parts = (cand.content && cand.content.parts) || [];
  const imagePart = parts.find(p => p && p.inlineData && p.inlineData.data);
  if (!imagePart) {
    const finish = cand.finishReason || 'unknown';
    const text = parts.map(p => p.text || '').join('').slice(0, 200);
    throw new Error('Gemini image: no image in response (finish=' + finish + (text ? ', text="' + text + '"' : '') + ')');
  }
  return {
    bytes: Buffer.from(imagePart.inlineData.data, 'base64'),
    contentType: imagePart.inlineData.mimeType || 'image/png',
    prompt,
  };
}

/**
 * Upload an AI-generated image into the library using the existing
 * naming pipeline, adding `aiGenerated: true` + the source prompt to
 * the object's custom metadata so the UI can render an "AI" badge.
 */
async function publishAiImage(sandbox, opts) {
  const generated = await aiGenerateReplacement(opts);
  const target = await resolveTargetName(sandbox, {
    classification: opts.classification || {},
    srcName: (opts.classification && opts.classification.subject) || opts.alt || '',
    contentType: generated.contentType,
    bytes: generated.bytes,
    overrideFolder: opts.overrideFolder,
    overrideFile: opts.overrideFile,
  });
  const published = await putLibraryObject(sandbox, target, {
    aiGenerated: 'true',
    aiModel: process.env.VERTEX_GEMINI_IMAGE_MODEL || 'gemini-2.5-flash-image',
    aiPrompt: String(generated.prompt || '').slice(0, 2000),
  });
  return {
    ...published,
    aiGenerated: true,
    aiPrompt: generated.prompt,
  };
}

async function publishScrapeImage(sandbox, opts) {
  const { scrapeStoragePath, imageUrl, clientBytes, clientContentType,
    classification, srcName, overrideFolder, overrideFile,
    replaceRelPath, confirmed } = opts;
  let exactReplacementPath = '';
  if (replaceRelPath) {
    if (confirmed !== true) throw new Error('confirmed:true is required to replace a library file');
    exactReplacementPath = normalizeExistingReplacementRelPath(replaceRelPath);
    const exactTarget = getBucket().file(`${libraryRoot(sandbox)}/${exactReplacementPath}`);
    const [targetExists] = await exactTarget.exists();
    if (!targetExists) throw new Error(`replacement target not found: ${exactReplacementPath}`);
  }
  let buf;
  let contentType = '';
  if (clientBytes && clientBytes.length) {
    buf = clientBytes;
    contentType = clientContentType || '';
  } else if (scrapeStoragePath) {
    const bucket = getBucket();
    const src = bucket.file(scrapeStoragePath);
    const [exists] = await src.exists();
    if (!exists) throw new Error('scrape object missing at ' + scrapeStoragePath);
    [buf] = await src.download();
    const [md] = await src.getMetadata().catch(() => [null]);
    contentType = (md && md.contentType) || '';
  } else if (imageUrl) {
    const resp = await fetch(imageUrl, {
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122 Safari/537.36',
        Accept: 'image/*,*/*;q=0.5',
        Referer: new URL(imageUrl).origin,
      },
      redirect: 'follow',
    });
    if (!resp.ok) throw new Error('origin ' + resp.status + ' on ' + imageUrl);
    buf = Buffer.from(await resp.arrayBuffer());
    contentType = resp.headers.get('content-type') || '';
  } else {
    throw new Error('no bytes, scrapeStoragePath, or imageUrl provided');
  }
  if (exactReplacementPath) {
    return replaceLibraryObject(sandbox, exactReplacementPath, buf, contentType);
  }
  const target = await resolveTargetName(sandbox, {
    classification,
    srcName,
    contentType,
    bytes: buf,
    overrideFolder,
    overrideFile,
  });
  return putLibraryObject(sandbox, target);
}

/**
 * Resolve a `/cdn/<sandbox>/<relPath>` request to a file reference.
 * Used by the public asset proxy.
 */
function resolveAsset(sandbox, relPath) {
  const key = libraryRoot(sandbox) + '/' + relPath.replace(/^\/+/, '');
  return { bucket: getBucket(), file: getBucket().file(key), key };
}

function parseCdnPath(value) {
  let parts;
  try { parts = String(value).replace(/^\/cdn\//, '').split('/').map(decodeURIComponent); }
  catch { throw drive.error('Invalid CDN path encoding.'); }
  if (parts.length < 2 || parts.some((part) => !part || part.includes('/') || part.includes('\\') || part === LIBRARY_FOLDER_MARKER)) throw drive.error('Invalid CDN path.');
  const sandbox = parts.shift();
  const relPath = parts.join('/');
  if (sandboxPrefix(sandbox) !== sandbox || sandbox === 'users' || drive.pathOf(relPath) !== relPath) throw drive.error('Invalid CDN path.');
  return { sandbox, relPath };
}

/**
 * Guess a target folder + base-name from an incoming filename using
 * simple keyword heuristics. Matches the UX promise: drop a file called
 * `flynas-logo.svg` → land at logo/logo.png; drop `hero-banner-1.jpg`
 * → land at hero-banner.jpg.
 */
function classifyFromFilename(name) {
  const base = String(name || '').toLowerCase().replace(/\.[a-z0-9]+$/i, '');
  if (/(^|[^a-z])(logo)([^a-z]|$)/.test(base)) return { category: 'logo' };
  if (/(hero|banner)/.test(base)) return { category: 'hero_banner' };
  if (/(product)/.test(base)) return { category: 'product' };
  return {};
}

/**
 * Decode a single uploaded file → bytes + content type. Supports data
 * URLs and raw base64.
 */
function decodeBase64File(name, base64, contentType) {
  const b = String(base64 || '');
  const commaIx = b.indexOf(',');
  const body = (b.startsWith('data:') && commaIx !== -1) ? b.slice(commaIx + 1) : b;
  const bytes = Buffer.from(body, 'base64');
  let ct = String(contentType || '');
  if (!ct && b.startsWith('data:')) {
    const m = /^data:([^;]+)[;,]/.exec(b);
    if (m) ct = m[1];
  }
  if (!ct || ct === 'application/octet-stream') {
    const ext = (name.split('.').pop() || '').toLowerCase();
    ct = contentTypeFromExt(ext);
  }
  return { bytes, contentType: ct };
}

/**
 * Upload a single in-memory image into the library with auto-naming.
 * Shared code path for loose images and ZIP entries.
 */
async function uploadSingleFile(sandbox, fileName, bytes, contentType, opts) {
  const keepFilename = !!(opts && opts.keepFilename);
  const convertToPng = opts && opts.convertToPng !== undefined ? !!opts.convertToPng : true;
  // Honoured only for keep-filename uploads (auto-classifier path
  // ignores it — see resolveTargetName for the rationale).
  const onConflict = (opts && opts.onConflict) || (keepFilename ? 'error' : 'version');

  // In "keep filename" mode we bypass the classification heuristic and
  // use the incoming filename as-is (sanitised) for the target path.
  const tgtOpts = keepFilename
    ? {
        srcName: fileName.replace(/\.[a-z0-9]+$/i, ''),
        contentType,
        bytes,
        overrideFile: fileName,
        convertToPng,
        onConflict,
      }
    : {
        classification: classifyFromFilename(fileName),
        srcName: fileName.replace(/\.[a-z0-9]+$/i, ''),
        contentType,
        bytes,
        convertToPng,
      };
  const target = await resolveTargetName(sandbox, tgtOpts);
  const published = await putLibraryObject(sandbox, target);
  if (target.conflictResolved) published.conflictResolved = target.conflictResolved;
  return published;
}

/**
 * Batch upload. Each entry is either a raw image or a ZIP.
 *   entries: [{ name, base64, contentType }]
 *   opts: { replace }
 * Returns { uploaded: [publishedObj, …], errors: [{ name, error }, …] }.
 */
async function batchUpload(sandbox, entries, opts) {
  const uploaded = [];
  const errors = [];
  const conflicts = [];
  const passOpts = {
    keepFilename: !!(opts && opts.keepFilename),
    convertToPng: opts && opts.convertToPng !== undefined ? !!opts.convertToPng : true,
    // Forward the per-batch onConflict choice if the caller specified
    // one (image-hosting page passes 'error' to get the prompt UX,
    // 'replace' / 'version' on retry after the user clicks). When
    // unset, uploadSingleFile defaults to 'error' for keep-filename
    // and 'version' for auto-classifier.
    onConflict: opts && opts.onConflict,
  };
  if (opts && opts.replace) {
    const bucket = getBucket();
    const prefix = libraryRoot(sandbox) + '/';
    const [existing] = await bucket.getFiles({ prefix });
    await Promise.all(existing.map((f) => f.delete({ ignoreNotFound: true }).catch(() => {})));
  }
  for (const entry of entries || []) {
    try {
      const name = String(entry.name || 'file').trim();
      const isZip = /\.zip$/i.test(name) || /zip/.test(String(entry.contentType || ''));
      const { bytes, contentType } = decodeBase64File(name, entry.base64, entry.contentType);
      if (isZip) {
        const unzipper = require('unzipper');
        const directory = await unzipper.Open.buffer(bytes);
        for (const zEntry of directory.files) {
          if (zEntry.type !== 'File') continue;
          const zName = String(zEntry.path || '').replace(/\\/g, '/').replace(/^\/+/, '');
          if (!zName || zName.indexOf('..') !== -1) continue;
          const base = zName.split('/').pop();
          if (!base || base.startsWith('.')) continue;
          const ext = (base.split('.').pop() || '').toLowerCase();
          if (!/^(png|jpe?g|gif|webp|svg|avif|bmp|ico)$/.test(ext)) continue;
          try {
            const buf = await zEntry.buffer();
            const published = await uploadSingleFile(sandbox, base, buf, contentTypeFromExt(ext), passOpts);
            uploaded.push(published);
          } catch (e) {
            if (e && e.code === 'TARGET_EXISTS') {
              conflicts.push({
                name: zName,
                conflictingRelPath: e.conflictingRelPath,
                suggestedVersionRelPath: e.suggestedVersionRelPath,
              });
            } else {
              errors.push({ name: zName, error: String((e && e.message) || e) });
            }
          }
        }
      } else {
        try {
          const published = await uploadSingleFile(sandbox, name, bytes, contentType, passOpts);
          uploaded.push(published);
        } catch (e) {
          if (e && e.code === 'TARGET_EXISTS') {
            conflicts.push({
              name,
              conflictingRelPath: e.conflictingRelPath,
              suggestedVersionRelPath: e.suggestedVersionRelPath,
            });
          } else {
            throw e;
          }
        }
      }
    } catch (e) {
      errors.push({ name: entry && entry.name, error: String((e && e.message) || e) });
    }
  }
  return { uploaded, errors, conflicts };
}

/**
 * Build an in-memory ZIP buffer of the current library. Flattens the
 * <sandbox>/library/ prefix so the ZIP contents are identical to what a
 * user would upload back to replace the folder.
 *
 * Why an in-memory buffer instead of streaming directly into `res`:
 *   - Firebase Hosting in front of Cloud Functions strips Content-Length
 *     when archiver streams chunks live, falls back to chunked transfer
 *     encoding, and can re-encode/buffer the response. That truncates the
 *     ZIP's trailing central directory and produces files that look like
 *     ZIPs (PK header bytes are present) but won't open in macOS Archive
 *     Utility ("Error 2" / "Error 22") or strict tools like `unzip`.
 *   - Streaming `f.createReadStream()` from GCS into archiver means a
 *     transient GCS read error after bytes have started flowing leaves
 *     the central directory out of sync with the local file headers.
 *
 * Resolving every file's bytes via `bucket.file(...).download()` before
 * appending lets us catch per-file failures, skip the bad ones, and emit
 * a fully self-consistent archive. We then send it with the correct
 * Content-Length and `no-transform` so downstream caches don't touch it.
 *
 * Returns: { buffer, entries, skipped }
 */
async function buildLibraryZipBuffer(sandbox) {
  const prefix = libraryRoot(sandbox) + '/';
  const bucket = getBucket();
  const [files] = await bucket.getFiles({ prefix });
  const archiver = require('archiver');
  const { Writable } = require('stream');

  const archive = archiver('zip', { zlib: { level: 6 } });
  const chunks = [];
  const sink = new Writable({
    write(chunk, _enc, cb) { chunks.push(chunk); cb(); },
  });
  const sinkDone = new Promise((resolve, reject) => {
    sink.once('finish', resolve);
    sink.once('error', reject);
    archive.once('error', reject);
  });
  archive.pipe(sink);

  let entries = 0;
  const skipped = [];
  for (const f of files) {
    const rel = f.name.slice(prefix.length);
    if (!rel) continue;
    if (rel === LIBRARY_FOLDER_MARKER || rel.endsWith(`/${LIBRARY_FOLDER_MARKER}`)) continue;
    try {
      const [buf] = await f.download();
      archive.append(buf, { name: rel });
      entries += 1;
    } catch (e) {
      // Skip the bad file — recording it in a README in the ZIP gives the
      // user a way to spot drift between the listing and the actual bytes
      // (e.g. an object aged out between list and download).
      skipped.push({ name: rel, error: String((e && e.message) || e) });
    }
  }

  if (skipped.length) {
    const lines = [
      'The following library files could not be downloaded for this backup',
      '(likely aged out of the bucket between listing and download). The',
      'remaining files are included intact and will round-trip via Restore',
      'from ZIP.',
      '',
      ...skipped.map((s) => `- ${s.name}: ${s.error}`),
      '',
    ].join('\r\n');
    archive.append(Buffer.from(lines, 'utf8'), { name: 'README-skipped-files.txt' });
  }

  // macOS Archive Utility rejects some zero-entry ZIPs; also helps users
  // who download before uploading any images.
  if (entries === 0 && !skipped.length) {
    const note =
      'This library had no image files to export (only folder placeholders).\r\n' +
      'Upload PNG/JPEG/WebP images in Image hosting, then download the ZIP again.\r\n';
    archive.append(Buffer.from(note, 'utf8'), { name: 'README-empty-library.txt' });
  }

  await archive.finalize();
  await sinkDone;
  return { buffer: Buffer.concat(chunks), entries, skipped };
}

/**
 * Upload an already-built ZIP buffer to GCS under the library_backups/
 * prefix and return a short-lived V4 signed URL the browser can hit
 * directly. Used by the GET /library/download handler when the assembled
 * ZIP would otherwise exceed Cloud Run gen2's 32 MiB response cap (see
 * BACKUP_INLINE_MAX_BYTES above).
 *
 * The object metadata is set so the GCS download has the same UX as the
 * inline path: `Content-Type: application/zip`, attachment disposition
 * with the customer-friendly filename, and `no-transform` so any CDN
 * between GCS and the browser leaves the bytes alone.
 *
 * `responseDisposition` / `responseType` on the signed URL guarantee the
 * browser saves the file as `logo_<safe>.zip` regardless of the
 * timestamp-prefixed object name.
 *
 * Returns: { storagePath, downloadUrl, expiresAt }
 */
async function uploadBackupZipAndSign(sandbox, buffer, fileName) {
  const bucket = getBucket();
  const safeName = String(fileName || 'library.zip').replace(/[^A-Za-z0-9._-]+/g, '-');
  const storagePath = `${backupsRoot(sandbox)}/${Date.now()}-${safeName}`;
  const file = bucket.file(storagePath);
  await file.save(buffer, {
    contentType: 'application/zip',
    resumable: false,
    metadata: {
      contentType: 'application/zip',
      contentDisposition: `attachment; filename="${safeName}"`,
      cacheControl: 'private, no-store, max-age=0, no-transform',
    },
  });
  const [downloadUrl] = await file.getSignedUrl({
    action: 'read',
    version: 'v4',
    expires: Date.now() + BACKUP_SIGNED_URL_EXPIRY_MS,
    responseDisposition: `attachment; filename="${safeName}"`,
    responseType: 'application/zip',
  });
  return {
    storagePath,
    downloadUrl,
    expiresAt: new Date(Date.now() + BACKUP_SIGNED_URL_EXPIRY_MS).toISOString(),
  };
}

/**
 * Restore the files from a ZIP. With replace enabled, stale files are
 * removed only after every incoming file has been written successfully.
 */
async function restoreLibraryFromZip(sandbox, zipBytes, opts) {
  const unzipper = require('unzipper');
  const bucket = getBucket();
  const prefix = libraryRoot(sandbox) + '/';
  let directory;
  try {
    directory = await unzipper.Open.buffer(zipBytes);
  } catch (e) {
    // Wrap parser errors so the caller can tell ZIP-corruption apart
    // from GCS upload errors. Common shape: "FILE_ENDED", "invalid
    // signature", "ENOENT" etc.
    const wrapped = new Error('ZIP parse failed: ' + String((e && e.message) || e) + ' (zipBytes=' + zipBytes.length + ')');
    wrapped.name = 'ZipParseError';
    wrapped.cause = e;
    throw wrapped;
  }

  // Skip README markers we add to backups so a roundtrip backup→restore
  // does not pollute the library with diagnostic files. README-empty-library.txt
  // is added by buildLibraryZipBuffer when there are zero real images
  // (so the user's "Library was empty" backup round-trips harmlessly,
  // triggering EmptyZipError below rather than wiping the live library).
  const SKIPPED_NAMES = new Set(['README-skipped-files.txt', 'README-empty-library.txt']);

  // Enumerate eligible entries first so we can refuse to delete the
  // existing library when the ZIP is empty / contains zero real images.
  // Without this guard a roundtrip backup→restore of a fresh sandbox
  // would silently wipe whatever images you've added since.
  const eligible = [];
  for (const entry of directory.files) {
    if (entry.type !== 'File') continue;
    const name = String(entry.path || '').replace(/\\/g, '/').replace(/^\/+/, '');
    if (!name) continue;
    if (name.indexOf('..') !== -1) continue;
    // macOS Archive Utility / Finder add __MACOSX/ resource-fork dirs
    // and per-folder .DS_Store files when re-zipping. Both are noise
    // that would land in the library as unviewable junk.
    if (name.startsWith('__MACOSX/') || name === '__MACOSX') continue;
    const baseName = name.split('/').pop() || '';
    if (baseName === '.DS_Store') continue;
    if (baseName.startsWith('._')) continue; // AppleDouble metadata
    if (SKIPPED_NAMES.has(baseName)) continue;
    if (!/\.(png|jpe?g|gif|webp|svg|avif|bmp|ico)$/i.test(baseName)) continue;
    eligible.push({ entry, name });
  }
  if (eligible.length === 0) {
    const msg = 'ZIP contains zero restorable image files (parsed ' + directory.files.length + ' entries, all of which were folders, paths with .., or the README). Refusing to wipe the existing library.';
    const err = new Error(msg);
    err.name = 'EmptyZipError';
    throw err;
  }

  const [existing] = await bucket.getFiles({ prefix });
  const existingKeys = new Set(existing.map((file) => file.name));

  const out = [];
  const failures = [];
  for (const { entry, name } of eligible) {
    try {
      const buf = await entry.buffer();
      const ext = (name.split('.').pop() || '').toLowerCase();
      const contentType = contentTypeFromExt(ext);
      const key = prefix + name;
      const file = bucket.file(key);
      await file.save(buf, {
        contentType,
        resumable: false,
        metadata: {
          cacheControl: LIBRARY_CACHE_CONTROL,
          metadata: {
            sandbox: sandboxPrefix(sandbox),
            changeType: existingKeys.has(key) ? 'updated' : 'new',
            changedAt: new Date().toISOString(),
          },
        },
      });
      try { await file.makePublic(); } catch (_e) { /* best-effort */ }
      existingKeys.add(key);
      out.push({ relPath: name, size: buf.length });
    } catch (e) {
      failures.push({ relPath: name, error: String((e && e.message) || e) });
      console.error('[imageHostingLibrary.restore] entry failed', name, String((e && e.message) || e));
    }
  }

  if (failures.length > 0) {
    const err = new Error(`ZIP restore incomplete: ${failures.length} entries failed, ${out.length} restored. Library may be partially changed — first error: ${failures[0].error}`);
    err.name = out.length ? 'PartialRestoreError' : 'AllEntriesFailedError';
    err.failures = failures;
    throw err;
  }

  if (opts && opts.replace) {
    const restoredPaths = new Set(eligible.map(({ name }) => prefix + name));
    const stale = existing.filter((file) => !restoredPaths.has(file.name));
    const results = await Promise.allSettled(stale.map((file) => file.delete({ ignoreNotFound: true })));
    const failed = results.filter((result) => result.status === 'rejected');
    if (failed.length) {
      const error = new Error(`ZIP restore incomplete: ${failed.length} of ${stale.length} stale files could not be deleted. Library may be partially changed; inspect before retrying.`);
      error.name = 'PartialRestoreError';
      throw error;
    }
  }

  return out;
}

module.exports = {
  BUCKET_NAME,
  LIBRARY_FOLDER_MARKER,
  BACKUP_INLINE_MAX_BYTES,
  listLibrary,
  libraryExportEntries,
  createLibraryFolder,
  publishScrapeImage,
  deleteLibraryObject,
  renameLibraryObject,
  renameLibraryDisplayName,
  duplicateLibraryObject,
  suggestVersionedRelPath,
  resolveAsset,
  parseCdnPath,
  assetContentType,
  libraryRoot,
  backupsRoot,
  sandboxPrefix,
  buildLibraryZipBuffer,
  uploadBackupZipAndSign,
  restoreLibraryFromZip,
  batchUpload,
  classifyFromFilename,
  replaceLibraryObject,
  normalizeExistingReplacementRelPath,
  prepareUpload,
  prepareReplacement,
  decodeBase64File,
  contentTypeFromExt,
  libraryCopyOptions,
  aiGenerateReplacement,
  publishAiImage,
};
