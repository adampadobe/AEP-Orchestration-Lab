'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { createHash } = require('node:crypto');
const drive = require('../imageHostingDrive');
const backups = require('../imageHostingBackups');
const library = require('../imageHostingLibrary');
const imageMcp = require('../imageHostingMcpService');
const imageOperations = require('../imageHostingOperations');
const imageUploads = require('../imageHostingUploads');

function fakeFirestore() {
  const data = new Map();
  const updates = [];
  function snapshot(path) {
    return { id: path.split('/').pop(), exists: data.has(path), data: () => data.get(path) };
  }
  function doc(path) {
    return {
      path, id: path.split('/').pop(),
      collection: (name) => collection(`${path}/${name}`),
      get: async () => snapshot(path),
      create: async (value) => {
        if (db.failCreate) throw new Error('injected entry failure');
        if (data.has(path)) throw new Error('Already exists');
        data.set(path, value);
      },
      set: async (value, options) => data.set(path, options?.merge ? { ...data.get(path), ...value } : value),
      update: async (value) => {
        if (!data.has(path)) throw new Error('Missing document');
        data.set(path, { ...data.get(path), ...value });
        updates.push({ path, ...value });
      },
      delete: async () => data.delete(path),
    };
  }
  function collection(path) {
    const config = {};
    const query = {
      doc: (id) => doc(`${path}/${id}`),
      where: (field, _op, value) => { config.field = field; config.value = value; return query; },
      orderBy: (field, direction) => { config.order = typeof field === 'string' ? field : '__name__'; config.direction = direction; return query; },
      startAt: (value) => { config.start = value; return query; },
      endAt: (value) => { config.end = value; return query; },
      startAfter: (value) => { config.after = value; return query; },
      limit: (value) => { config.limit = value; return query; },
      async get() {
        let docs = [...data.keys()].filter((key) => key.startsWith(`${path}/`) && !key.slice(path.length + 1).includes('/')).map(snapshot);
        if (config.field) docs = docs.filter((item) => item.data()[config.field] === config.value);
        const key = (item) => config.order === '__name__' ? item.id : item.data()[config.order];
        const compare = (a, b) => (String(key(a)).localeCompare(String(key(b))) || a.id.localeCompare(b.id)) * (config.direction === 'desc' ? -1 : 1);
        if (config.order) docs.sort(compare);
        if (config.start !== undefined) docs = docs.filter((item) => key(item) >= config.start);
        if (config.end !== undefined) docs = docs.filter((item) => key(item) <= config.end);
        if (config.after !== undefined) docs = docs.filter((item) => typeof config.after === 'object'
          ? compare(item, config.after) > 0 : key(item) > config.after);
        if (config.limit !== undefined) docs = docs.slice(0, config.limit);
        return { docs, size: docs.length };
      },
    };
    return query;
  }
  const db = {
    data,
    updates,
    failCreate: false,
    collection,
    async runTransaction(work) {
      const writes = [];
      const tx = {
        get: (ref) => ref.get(),
        create: (ref, value) => { writes.push(() => ref.create(value)); },
        set: (ref, value, options) => { writes.push(() => ref.set(value, options)); },
        update: (ref, value) => { writes.push(() => ref.update(value)); },
        delete: (ref) => { writes.push(() => ref.delete()); },
      };
      const result = await work(tx);
      for (const write of writes) await write();
      return result;
    },
    batch() {
      const work = [];
      return {
        create: (ref, value) => work.push(() => ref.create(value)),
        delete: (ref) => work.push(() => ref.delete()),
        async commit() { for (const action of work) await action(); },
      };
    },
  };
  return db;
}

let generation = 0;
function fakeBucket(name) {
  const objects = new Map();
  function file(path, options = {}) {
    return {
      name: path,
      get metadata() { return objects.get(path)?.metadata; },
      async save(bytes, opts = {}) {
        const previous = objects.get(path);
        const expected = opts.preconditionOpts?.ifGenerationMatch;
        if (expected !== undefined && String(expected) !== String(previous?.metadata.generation || 0)) throw Object.assign(new Error('Generation conflict'), { code: 412 });
        const expectedMetadata = opts.preconditionOpts?.ifMetagenerationMatch;
        if (expectedMetadata !== undefined && String(expectedMetadata) !== String(previous?.metadata.metageneration)) throw Object.assign(new Error('Metadata conflict'), { code: 412 });
        const contents = Buffer.from(bytes);
        objects.set(path, { contents, metadata: { generation: String(++generation), metageneration: '1', size: String(contents.length),
          contentType: opts.contentType || 'application/octet-stream',
          cacheControl: opts.metadata?.cacheControl,
          contentEncoding: opts.metadata?.contentEncoding,
          contentDisposition: opts.metadata?.contentDisposition,
          contentLanguage: opts.metadata?.contentLanguage,
          md5Hash: createHash('md5').update(contents).digest('base64'),
          timeCreated: new Date().toISOString(),
          metadata: opts.metadata?.metadata || opts.metadata || {} } });
      },
      async copy(destination, opts = {}) {
        const source = objects.get(path);
        if (!source || (options.generation && String(options.generation) !== source.metadata.generation)) throw new Error('Source missing');
        // GCS inherits editable metadata only when the rewrite body is empty.
        const metadata = Object.keys(opts).some(key => key !== 'preconditionOpts') ? opts : source.metadata;
        await destination.save(source.contents, { contentType: metadata.contentType,
          metadata: { cacheControl: metadata.cacheControl, contentEncoding: metadata.contentEncoding,
            contentDisposition: metadata.contentDisposition, contentLanguage: metadata.contentLanguage,
            metadata: metadata.metadata || {} },
          preconditionOpts: opts.preconditionOpts });
      },
      async exists() { return [objects.has(path)]; },
      async getMetadata() {
        const object = objects.get(path);
        if (!object || (options.generation && String(options.generation) !== object.metadata.generation)) {
          throw Object.assign(new Error('Missing object generation'), { code: 404 });
        }
        return [object.metadata];
      },
      async download() {
        if (!objects.has(path) || (options.generation && options.generation !== objects.get(path).metadata.generation)) throw new Error('Missing object generation');
        return [objects.get(path).contents];
      },
      createReadStream() {
        if (!objects.has(path) || (options.generation && options.generation !== objects.get(path).metadata.generation)) throw new Error('Missing object generation');
        return require('node:stream').Readable.from([objects.get(path).contents]);
      },
      async setMetadata(changes, opts = {}) {
        const metadata = objects.get(path).metadata;
        if ((opts.ifGenerationMatch !== undefined && opts.ifGenerationMatch !== metadata.generation)
          || (opts.ifMetagenerationMatch !== undefined && opts.ifMetagenerationMatch !== metadata.metageneration)) {
          throw Object.assign(new Error('Metadata conflict'), { code: 412 });
        }
        Object.assign(metadata, changes, { metageneration: String(Number(metadata.metageneration) + 1) });
      },
      async delete(opts = {}) {
        const expected = opts.ifGenerationMatch ?? options.preconditionOpts?.ifGenerationMatch;
        if (expected !== undefined && expected !== objects.get(path)?.metadata.generation) {
          throw Object.assign(new Error('Generation conflict'), { code: 412 });
        }
        if (opts.ifMetagenerationMatch !== undefined && opts.ifMetagenerationMatch !== objects.get(path)?.metadata.metageneration) {
          throw Object.assign(new Error('Metadata conflict'), { code: 412 });
        }
        objects.delete(path);
      },
      async getSignedUrl() { return [`https://private.example/${path}`]; },
      async generateSignedPostPolicyV4(opts) {
        policies.push(opts);
        return [{ url: 'https://private.example/upload', fields: { key: path, policy: 'fixture' } }];
      },
    };
  }
  const policies = [];
  return {
    name, objects, file, policies,
    async getFiles(opts = {}) {
      let names = [...objects.keys()].filter((key) => key.startsWith(opts.prefix || '')).sort();
      let prefixes = [];
      if (opts.delimiter) {
        prefixes = [...new Set(names.filter((key) => key.includes('/')).map((key) => key.slice(0, key.indexOf('/') + 1)))];
        names = names.filter((key) => !key.includes('/'));
      }
      const offset = Number(opts.pageToken || 0);
      const max = opts.maxResults || names.length;
      const page = names.slice(offset, offset + max).map((key) => file(key));
      const next = offset + max < names.length ? { pageToken: String(offset + max) } : null;
      return [page, next, { prefixes }];
    },
  };
}

function harness() {
  const db = fakeFirestore();
  const active = fakeBucket('public');
  const privateBucket = fakeBucket('private');
  return { db, active, private: privateBucket, bucket: privateBucket };
}

test('MCP stages UI-equivalent PNG conversion, native formats, animation and arbitrary files without publishing', async () => {
  const deps = harness();
  const context = { uid: 'alice', workspaceSlug: 'retail', sandbox: 'retail' };
  const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="800"><circle cx="800" cy="400" r="200" fill="red"/></svg>');
  const converted = await imageMcp.handle(context, { action: 'image-upload', keep_filename: true,
    files: [{ name: 'Customer Logo.svg', base64: svg.toString('base64'), content_type: 'image/svg+xml' }] }, { services: deps });
  assert.equal(converted.status, 'ready');
  assert.equal(converted.items[0].suggestedPath, 'customer-logo.png');
  const png = await imageUploads.readStage(context, converted.items[0].stageId, deps);
  const sharp = require('sharp');
  const md = await sharp(png.bytes).metadata();
  assert.equal(md.format, 'png');
  assert.equal(md.width, 1024);
  assert.equal(md.height, 512);
  assert.equal(md.hasAlpha, true);
  for (const [name, contentType, bytes] of [
    ['source.svg', 'image/svg+xml', svg],
    ['source.avif', 'image/avif', await sharp({ create: { width: 3, height: 2, channels: 4, background: 'red' } }).avif().toBuffer()],
    ['source.webp', 'image/webp', await sharp({ create: { width: 3, height: 2, channels: 4, background: 'red' } }).webp().toBuffer()],
    ['notes.pdf', 'application/pdf', Buffer.from('%PDF-1.7 fixture')],
    ['empty.txt', 'text/plain', Buffer.alloc(0)],
  ]) {
    const staged = await imageMcp.handle(context, { action: 'image-upload', keep_filename: true, convert_to_png: false,
      files: [{ name, base64: bytes.toString('base64'), content_type: contentType }] }, { services: deps });
    assert.equal(staged.status, 'ready', JSON.stringify(staged.errors));
    assert.deepEqual((await imageUploads.readStage(context, staged.items[0].stageId, deps)).bytes, bytes);
  }
  const pixels = Buffer.from([...Array(4).fill([255, 0, 0, 255]).flat(), ...Array(4).fill([0, 0, 255, 255]).flat()]);
  const animated = sharp(pixels, { raw: { width: 2, height: 4, channels: 4, pageHeight: 2 } });
  const gif = await animated.clone().gif().toBuffer();
  const webp = await animated.clone().webp().toBuffer();
  const gifs = await imageUploads.stage(context, { files: [{ name: 'animation.gif', base64: gif.toString('base64'), content_type: 'image/gif' }] }, deps);
  assert.equal(gifs.items[0].image.pages, 2);
  assert.deepEqual((await imageUploads.readStage(context, gifs.items[0].stageId, deps)).bytes, gif);
  const rejected = await imageUploads.stage(context, { files: [{ name: 'animation.webp', base64: webp.toString('base64'), content_type: 'image/webp' }] }, deps);
  assert.equal(rejected.status, 'failed');
  assert.match(rejected.errors[0].error, /discard animation/);
  const mixed = await imageUploads.stage(context, { files: [
    { name: 'notes.pdf', base64: 'eA==', content_type: 'application/pdf' },
    { name: 'animation.gif', base64: gif.toString('base64'), content_type: 'image/gif' },
  ] }, deps);
  assert.equal(mixed.status, 'partial');
  assert.equal(mixed.ok, false);
  assert.equal(mixed.items.length, 1);
  assert.equal(deps.active.objects.size, 0);
});

test('MCP direct attachment transfers bind exact private bytes and finalize once without treating a local path as upload', async () => {
  const deps = harness();
  const context = { uid: 'alice', workspaceSlug: 'retail', sandbox: 'retail' };
  const bytes = Buffer.alloc(1024 * 1024 + 50, 42);
  const input = { file_name: 'deck.pdf', content_type: 'application/pdf', keep_filename: true,
    size: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') };
  const started = await imageUploads.stage(context, input, deps);
  assert.equal(started.status, 'awaiting-transfer');
  assert.deepEqual(deps.private.policies[0].conditions, [['content-length-range', bytes.length, bytes.length]]);
  assert.equal(deps.private.objects.size, 0);
  await deps.private.file(started.transfer.fields.key).save(bytes, { contentType: 'application/octet-stream' });
  const ready = await imageUploads.stage(context, { upload_id: started.uploadId }, deps);
  assert.equal(ready.status, 'ready');
  assert.equal(ready.items[0].contentType, 'application/pdf');
  const count = deps.private.objects.size;
  assert.deepEqual(await imageUploads.stage(context, { upload_id: started.uploadId }, deps), ready);
  assert.equal(deps.private.objects.size, count);
  await assert.rejects(imageUploads.stage({ ...context, uid: 'bob' }, { upload_id: started.uploadId }, deps), { status: 404 });
  await assert.rejects(imageUploads.stage(context, { ...input, file_name: '/Users/alice/deck.pdf' }, deps), { status: 400 });
  const bad = await imageUploads.stage(context, { ...input, sha256: 'a'.repeat(64) }, deps);
  await deps.private.file(bad.transfer.fields.key).save(bytes);
  const failed = await imageUploads.stage(context, { upload_id: bad.uploadId }, deps);
  assert.equal(failed.status, 'failed');
  assert.match(failed.errors[0].error, /SHA-256/);
  assert.equal(deps.active.objects.size, 0);
});

test('MCP ZIP staging keeps UI flattening/skip rules and reports per-file results', async () => {
  const deps = harness();
  const context = { uid: 'alice', workspaceSlug: 'retail', sandbox: 'retail' };
  const bytes = await require('sharp')({ create: { width: 2, height: 2, channels: 4, background: 'red' } }).png().toBuffer();
  const archive = require('archiver')('zip');
  const chunks = [];
  archive.on('data', (chunk) => chunks.push(chunk));
  const ended = new Promise((resolve, reject) => { archive.on('end', resolve); archive.on('error', reject); });
  archive.append(bytes, { name: 'nested/hero.png' });
  archive.append(bytes, { name: '.hidden.png' });
  archive.append('text', { name: 'nested/notes.pdf' });
  archive.append('bad image', { name: 'nested/bad.png' });
  await archive.finalize(); await ended;
  const data = await imageUploads.stage(context, { keep_filename: true,
    files: [{ name: 'assets.zip', base64: Buffer.concat(chunks).toString('base64') }] }, deps);
  assert.equal(data.status, 'partial');
  assert.equal(data.items[0].suggestedPath, 'hero.png');
  assert.equal(data.errors.length, 1);
  assert.equal(data.skipped.length, 2);
  assert.equal(deps.active.objects.size, 0);
});

test('MCP file publication, stable replacement and physical rename are confirmed, verified and recoverable', async () => {
  const deps = harness();
  const context = { uid: 'alice', workspaceSlug: 'retail', sandbox: 'retail' };
  const bytes = await require('sharp')({ create: { width: 2, height: 2, channels: 4, background: 'red' } }).png().toBuffer();
  const upload = await imageUploads.stage(context, { files: [{ name: 'customer-logo.png', base64: bytes.toString('base64'), content_type: 'image/png' }] }, deps);
  await deps.active.file('retail/library/unrelated.pdf').save('untouched', { contentType: 'application/pdf' });
  const publicReads = [];
  async function apply(preview, request) {
    const queued = await imageMcp.handle(context, { action: 'image-' + preview.action, preview_id: preview.previewId,
      preview_token: preview.previewToken, confirmed: true, confirmed_workspace: 'retail', idempotency_key: request }, { services: deps });
    await imageOperations.process('alice', queued.operation.id, { ...deps, verifyWorkspace: async () => 'retail',
      async verifyPublicFile(path, expected) {
        publicReads.push(path);
        const parsed = library.parseCdnPath(path);
        const object = deps.active.objects.get(`${parsed.sandbox}/library/${parsed.relPath}`);
        if (!expected) { assert.equal(object, undefined); return; }
        assert.ok(object);
        assert.equal(createHash('sha256').update(object.contents).digest('hex'), expected.sha256);
        assert.equal(library.assetContentType(parsed.relPath, object.metadata.contentType), expected.contentType);
      } });
    return imageOperations.status(context, { operation_id: queued.operation.id }, deps);
  }
  const preview = await imageMcp.handle(context, { action: 'image-publish', stage_id: upload.items[0].stageId }, { services: deps });
  assert.equal(preview.resultingCdnUrl, '/cdn/retail/logo/logo.png');
  assert.equal(deps.active.objects.size, 1);
  const published = await apply(preview, 'publish-customer');
  assert.equal(published.status, 'complete');
  assert.equal(published.result.publicDeliveryVerified, true);
  await assert.rejects(imageMcp.handle(context, { action: 'image-publish', stage_id: upload.items[0].stageId }, { services: deps }), { status: 409 });
  const replacement = await imageMcp.handle(context, { action: 'image-replace', stage_id: upload.items[0].stageId, rel_path: 'logo/logo.png' }, { services: deps });
  assert.equal(replacement.currentCdnUrl, replacement.resultingCdnUrl);
  const replaced = await apply(replacement, 'replace-customer');
  assert.equal(replaced.status, 'complete');
  assert.ok(replaced.recoveryBackupId);
  const rename = await imageMcp.handle(context, { action: 'image-rename', rel_path: 'logo/logo.png', new_name: 'Customer Logo.png' }, { services: deps });
  assert.equal(rename.resultingCdnUrl, '/cdn/retail/logo/Customer%20Logo.png');
  const renamed = await apply(rename, 'rename-customer');
  assert.equal(renamed.status, 'complete');
  assert.ok(renamed.recoveryBackupId);
  assert.ok(!deps.active.objects.has('retail/library/logo/logo.png'));
  assert.deepEqual(deps.active.objects.get('retail/library/logo/Customer Logo.png').contents, bytes);
  assert.equal(deps.active.objects.get('retail/library/unrelated.pdf').contents.toString(), 'untouched');
  assert.ok(publicReads.includes('/cdn/retail/logo/logo.png'));
  const recovery = await backups.files('alice', renamed.recoveryBackupId, null, deps);
  assert.equal(recovery.items.length, 2, 'file operation recovery is a full workspace snapshot, never a misleading subset');
});

test('stale targets/stages fail before publication, and uncertain rename keeps the source, recovery and lease without replay', async () => {
  for (const failure of ['target', 'stage', 'expired', 'delivery']) {
    const deps = harness();
    const context = { uid: 'alice', workspaceSlug: 'retail', sandbox: 'retail' };
    const bytes = await require('sharp')({ create: { width: 2, height: 2, channels: 4, background: 'blue' } }).png().toBuffer();
    await deps.active.file('retail/library/original.png').save(bytes, { contentType: 'image/png' });
    const upload = await imageUploads.stage(context, { files: [{ name: 'new.png', base64: bytes.toString('base64'), content_type: 'image/png' }] }, deps);
    const action = failure === 'delivery' ? 'rename' : 'replace';
    const preview = await imageMcp.handle(context, { action: `image-${action}`, rel_path: 'original.png',
      ...(action === 'rename' ? { new_name: 'renamed.png' } : { stage_id: upload.items[0].stageId }) }, { services: deps });
    if (failure === 'target') await deps.active.file('retail/library/original.png').setMetadata({ metadata: { displayName: 'changed concurrently' } });
    const stage = deps.db.data.get(`imageHostingDrive/alice/imageStages/${upload.items[0].stageId}`);
    if (failure === 'stage') await deps.private.file(stage.path).save(bytes, { contentType: 'image/png' });
    if (failure === 'expired') stage.expiresAt = 1;
    const queued = await imageMcp.handle(context, { action: `image-${action}`, preview_id: preview.previewId, preview_token: preview.previewToken,
      confirmed: true, confirmed_workspace: 'retail', idempotency_key: 'file-failure-' + failure }, { services: deps });
    let deliveryCalls = 0;
    const workerDeps = { ...deps, verifyWorkspace: async () => 'retail',
      verifyPublicFile: async () => { deliveryCalls += 1; throw new Error('injected public delivery failure'); } };
    await imageOperations.process('alice', queued.operation.id, workerDeps);
    const status = await imageOperations.status(context, { operation_id: queued.operation.id }, deps);
    assert.equal(status.status, failure === 'delivery' ? 'uncertain' : 'failed');
    assert.equal(status.completionVerified, false);
    assert.ok(deps.active.objects.has('retail/library/original.png'));
    if (failure === 'delivery') {
      assert.ok(deps.active.objects.has('retail/library/renamed.png'));
      assert.ok(status.recoveryBackupId);
      assert.ok(status.writeLeaseExpiresAt);
      assert.ok([...deps.db.data.values()].some((record) => String(record.owner).startsWith('image:')), 'uncertain in-flight work keeps its lease');
    } else assert.equal((await backups.list('alice', deps)).backups.length, 0);
    await imageOperations.process('alice', queued.operation.id, workerDeps);
    assert.equal(deliveryCalls, failure === 'delivery' ? 1 : 0);
  }
});

test('metadata races during replacement or rename preserve the concurrent edit', async () => {
  for (const action of ['replace', 'rename']) {
    const deps = harness();
    const context = { uid: 'alice', workspaceSlug: 'retail', sandbox: 'retail' };
    const bytes = await require('sharp')({ create: { width: 2, height: 2, channels: 4, background: 'blue' } }).png().toBuffer();
    await deps.active.file('retail/library/original.png').save(bytes, { contentType: 'image/png' });
    const upload = await imageUploads.stage(context, { files: [{ name: 'new.png', base64: bytes.toString('base64'), content_type: 'image/png' }] }, deps);
    const preview = await imageMcp.handle(context, { action: `image-${action}`, rel_path: 'original.png',
      ...(action === 'rename' ? { new_name: 'renamed.png' } : { stage_id: upload.items[0].stageId }) }, { services: deps });
    const queued = await imageMcp.handle(context, { action: `image-${action}`, preview_id: preview.previewId, preview_token: preview.previewToken,
      confirmed: true, confirmed_workspace: 'retail', idempotency_key: 'metadata-race-' + action }, { services: deps });
    const originalFile = deps.active.file;
    if (action === 'replace') {
      deps.active.file = (path, opts) => {
        const file = originalFile(path, opts);
        const save = file.save;
        file.save = async (data, options) => {
          if (path === 'retail/library/original.png' && options?.preconditionOpts) {
            await originalFile(path).setMetadata({ metadata: { displayName: 'concurrent' } });
          }
          return save(data, options);
        };
        return file;
      };
    }
    await imageOperations.process('alice', queued.operation.id, { ...deps, verifyWorkspace: async () => 'retail',
      verifyPublicFile: async () => {
        if (action === 'rename') await originalFile('retail/library/original.png').setMetadata({ metadata: { displayName: 'concurrent' } });
      } });
    const status = await imageOperations.status(context, { operation_id: queued.operation.id }, deps);
    assert.equal(status.status, 'uncertain');
    assert.ok(status.recoveryBackupId);
    assert.equal(deps.active.objects.get('retail/library/original.png').metadata.metadata.displayName, 'concurrent');
    if (action === 'rename') assert.ok(deps.active.objects.has('retail/library/renamed.png'));
  }
});

test('folder creation is previewed, workspace-bound, and create-only', async () => {
  const context = { uid: 'alice', workspaceSlug: 'retail', sandbox: 'retail' };
  const calls = [];
  const deps = { library: { async createLibraryFolder(...args) { calls.push(args); return { folder: args[1] }; } } };
  const preview = await imageMcp.handle(context, { action: 'image-folder-create', folder: 'brands/acme' }, deps);
  assert.equal(preview.status, 'preview');
  assert.equal(preview.required_confirmation, 'CREATE IMAGE FOLDER brands/acme IN retail');
  assert.equal(calls.length, 0);

  await assert.rejects(imageMcp.handle(context, {
    action: 'image-folder-create', folder: 'brands/acme', confirmed: true,
    confirmed_workspace: 'other', confirmation: preview.required_confirmation,
  }, deps), { status: 409 });
  await assert.rejects(imageMcp.handle(context, {
    action: 'image-folder-create', folder: 'brands/acme', confirmed: true,
    confirmed_workspace: 'retail', confirmation: 'CREATE IMAGE FOLDER brands/acme IN other',
  }, deps), { status: 409 });
  await assert.rejects(imageMcp.handle(context, { action: 'image-folder-create', folder: 'Brands/Acme' }, deps), { status: 400 });
  await assert.rejects(imageMcp.handle(context, { action: 'image-folder-create', folder: 'brands/.aep-library-folder' }, deps), { status: 400 });

  const created = await imageMcp.handle(context, {
    action: 'image-folder-create', folder: 'brands/acme', confirmed: true,
    confirmed_workspace: 'retail', confirmation: preview.required_confirmation,
  }, deps);
  assert.deepEqual(created, { ok: true, workspace: 'retail', folder: 'brands/acme' });
  assert.equal(calls.length, 1);
});

test('folder marker creation uses a generation precondition to reject concurrent creates', async () => {
  let saveOptions;
  const bucket = {
    file() {
      return {
        async exists() { return [false]; },
        async save(_bytes, options) {
          saveOptions = options;
          throw Object.assign(new Error('Generation conflict'), { code: 412 });
        },
      };
    },
  };
  await assert.rejects(library.createLibraryFolder('retail', 'brands/acme', { bucket }), { code: 412 });
  assert.deepEqual(saveOptions.preconditionOpts, { ifGenerationMatch: 0 });
});

test('batch publication previews all items before issuing confirmation and rejects partial previews', async () => {
  const context = { uid: 'alice', workspaceSlug: 'retail', sandbox: 'retail' };
  const previewCalls = [];
  const fileOperations = {
    async preview(_context, action, item) {
      previewCalls.push({ action, item });
      if (item.stage_id === 'stage-fails') throw new Error('stage expired');
      return {
        previewId: `preview-${item.stage_id}`,
        previewToken: 'a'.repeat(64),
        relPath: item.stage_id,
        contentType: 'image/png',
        resultingCdnUrl: `/cdn/retail/${item.stage_id}`,
      };
    },
  };
  const failed = await imageMcp.handle(context, {
    action: 'image-publish-batch-preview',
    items: [{ stage_id: 'stage-ok' }, { stage_id: 'stage-fails' }],
  }, { fileOperations });
  assert.equal(failed.ok, false);
  assert.equal(failed.status, 'partial');
  assert.equal(failed.batch_id, undefined);
  assert.match(failed.nextAction, /No files were published/);
  assert.deepEqual(previewCalls.map((call) => call.action), ['publish', 'publish']);
});

test('batch publication apply uses per-item idempotency keys and returns partial submission outcomes', async () => {
  const context = { uid: 'alice', workspaceSlug: 'retail', sandbox: 'retail' };
  const submissions = [];
  const operationService = {
    async submit(_context, request, options) {
      submissions.push({ request, options });
      if (request.preview_id === 'preview-stage-fails') throw new Error('operation rejected');
      return { id: `operation-${request.preview_id}`, status: 'queued' };
    },
  };
  const fileOperations = {
    async preview(_context, _action, item) {
      return {
        previewId: `preview-${item.stage_id}`,
        previewToken: item.stage_id === 'stage-ok' ? 'a'.repeat(64) : 'b'.repeat(64),
        relPath: `${item.stage_id}.png`,
        contentType: 'image/png',
        resultingCdnUrl: `/cdn/retail/${item.stage_id}.png`,
      };
    },
  };
  const preview = await imageMcp.handle(context, {
    action: 'image-publish-batch-preview',
    items: [{ stage_id: 'stage-ok' }, { stage_id: 'stage-fails' }],
  }, { fileOperations });
  const input = {
    action: 'image-publish-batch-apply',
    batch_id: preview.batch_id,
    items: preview.previews.map(({ preview_id, preview_token }) => ({ preview_id, preview_token })),
    confirmed: true,
    confirmed_workspace: 'retail',
    confirmation: preview.required_confirmation,
  };
  const first = await imageMcp.handle(context, input, { operations: operationService });
  const second = await imageMcp.handle(context, input, { operations: operationService });
  assert.equal(first.status, 'partial');
  assert.equal(first.results[0].ok, true);
  assert.equal(first.results[1].ok, false);
  assert.equal(second.status, 'partial');
  assert.equal(first.results[0].operation.id, second.results[0].operation.id);
  assert.equal(submissions.every(({ options }) => options.expectedAction === 'publish'), true);
  assert.equal(submissions[0].request.idempotency_key, submissions[2].request.idempotency_key);
  assert.equal(submissions[1].request.idempotency_key, submissions[3].request.idempotency_key);
  assert.notEqual(submissions[0].request.idempotency_key, submissions[1].request.idempotency_key);
});

test('temporary upload cleanup removes only expired private staging, not saved backups or active files', async () => {
  const deps = harness();
  await deps.private.file('image-hosting-staging/alice/processed/old').save('old');
  await deps.private.file('image-hosting-staging/alice/processed/new').save('new');
  await deps.private.file('users/alice/backups/keep/manifest.json').save('saved');
  deps.private.objects.get('image-hosting-staging/alice/processed/old').metadata.timeCreated = new Date(Date.now() - 25 * 60 * 60 * 1000).toISOString();
  assert.deepEqual(await imageUploads.cleanTemporaryObjects(deps), { deleted: 1 });
  assert.ok(deps.private.objects.has('users/alice/backups/keep/manifest.json'));
  assert.ok(deps.private.objects.has('image-hosting-staging/alice/processed/new'));
});

test('public CDN verification rejects wrong MIME, download disposition, caching and bytes; decoding is exact', async () => {
  const bytes = Buffer.from('image bytes');
  const expected = { sha256: createHash('sha256').update(bytes).digest('hex'), contentType: 'image/png' };
  const headers = { 'content-type': 'image/png', 'content-disposition': 'inline', 'cache-control': 'public, max-age=0, must-revalidate' };
  await imageOperations.verifyPublicFile('/cdn/retail/a.png', expected, { origin: 'https://lab.example', fetch: async () => new Response(bytes, { headers }) });
  for (const [name, value] of [['content-type', 'application/octet-stream'], ['content-disposition', 'attachment'], ['cache-control', 'immutable']]) {
    await assert.rejects(imageOperations.verifyPublicFile('/cdn/retail/a.png', expected, { origin: 'https://lab.example',
      fetch: async () => new Response(bytes, { headers: { ...headers, [name]: value } }) }), { status: 502 });
  }
  await assert.rejects(imageOperations.verifyPublicFile('/cdn/retail/a.png', expected, { origin: 'https://lab.example',
    fetch: async () => new Response('stale bytes', { headers }) }), { status: 502 });
  assert.deepEqual(library.parseCdnPath('/cdn/retail/Customer%20Logo%2520.png'), { sandbox: 'retail', relPath: 'Customer Logo%20.png' });
  for (const path of ['/cdn/retail/../other.png', '/cdn/retail/a%2Fb.png', '/cdn/retail/%zz', '/cdn/retail/.aep-library-folder']) {
    assert.throws(() => library.parseCdnPath(path), { status: 400 });
  }
});

test('MCP full restore previews, queues once, restores all file types and exposes its verified recovery snapshot', async () => {
  const deps = harness();
  const context = { uid: 'alice', workspaceSlug: 'retail', sandbox: 'retail' };
  await deps.active.file('retail/library/a.png').save('original image', { contentType: 'image/png' });
  await deps.active.file('retail/library/decks/a.pdf').save('original deck', { contentType: 'application/pdf', metadata: { contentDisposition: 'attachment' } });
  await deps.active.file('retail/library/empty/.aep-library-folder').save('{}', { contentType: 'application/json' });
  const { backupId } = await backups.create('alice', ['retail'], deps);
  await backups.process('alice', backupId, deps);
  await deps.active.file('retail/library/a.png').save('new image', { contentType: 'image/png' });
  await deps.active.file('retail/library/decks/a.pdf').delete();
  await deps.active.file('retail/library/extra.txt').save('extra', { contentType: 'text/plain' });
  const preview = await imageMcp.handle(context, { action: 'image-backup-restore', backup_id: backupId, limit: 1 }, { services: deps });
  assert.deepEqual(preview.counts, { add: 1, overwrite: 1, delete: 1, unchanged: 1 });
  assert.equal(preview.items.length, 1);
  assert.ok(preview.nextCursor);
  const page = await imageMcp.handle(context, { action: 'image-backup-restore', preview_id: preview.previewId, cursor: preview.nextCursor, limit: 1 }, { services: deps });
  assert.notDeepEqual(page.items, preview.items);
  const input = { action: 'image-backup-restore', preview_id: preview.previewId, preview_token: preview.previewToken,
    confirmed: true, confirmed_workspace: 'retail', idempotency_key: 'restore-fixture-1' };
  await assert.rejects(imageMcp.handle(context, { ...input, confirmed_workspace: 'other' }, { services: deps }), { status: 400 });
  await assert.rejects(imageMcp.handle(context, { ...input, preview_token: 'a'.repeat(64) }, { services: deps }), { status: 400 });
  const queued = await imageMcp.handle(context, input, { services: deps });
  assert.equal(queued.operation.status, 'queued');
  assert.equal(queued.operation.completionVerified, false);
  assert.equal((await imageMcp.handle(context, input, { services: deps })).operation.id, queued.operation.id);
  await assert.rejects(imageMcp.handle(context, { ...input, idempotency_key: 'restore-fixture-2' }, { services: deps }), { status: 409 });
  assert.equal(deps.active.objects.get('retail/library/a.png').contents.toString(), 'new image');
  await imageOperations.process('alice', queued.operation.id, { ...deps, verifyWorkspace: async () => 'retail' });
  const result = await imageMcp.handle(context, { action: 'image-operation-status', idempotency_key: input.idempotency_key }, { services: deps });
  assert.equal(result.operation.status, 'complete');
  assert.equal(result.operation.completionVerified, true);
  assert.ok(result.operation.recoveryBackupId);
  assert.equal(deps.active.objects.get('retail/library/decks/a.pdf').contents.toString(), 'original deck');
  assert.equal(deps.active.objects.get('retail/library/decks/a.pdf').metadata.contentDisposition, 'attachment');
  assert.ok(!deps.active.objects.has('retail/library/extra.txt'));
  const recovery = await backups.files('alice', result.operation.recoveryBackupId, null, deps);
  assert.ok(recovery.items.some((item) => item.relPath === 'extra.txt'));
  await assert.rejects(imageMcp.handle({ ...context, uid: 'bob' }, { action: 'image-operation-status', operation_id: queued.operation.id }, { services: deps }), { status: 404 });
  const count = deps.private.objects.size;
  await imageOperations.process('alice', queued.operation.id, { ...deps, verifyWorkspace: async () => 'retail' });
  assert.equal(deps.private.objects.size, count, 'duplicate trigger does not replay a completed operation');
});

test('MCP restore rejects stale/expired previews, rechecks ownership, and never replays an uncertain worker', async () => {
  for (const reason of ['stale', 'ownership', 'partial', 'expired']) {
    const deps = harness();
    const context = { uid: 'alice', workspaceSlug: 'retail', sandbox: 'retail' };
    const { backupId } = await backups.create('alice', ['retail'], deps);
    await backups.process('alice', backupId, deps);
    await deps.active.file('retail/library/extra.png').save('extra', { contentType: 'image/png' });
    const preview = await imageMcp.handle(context, { action: 'image-backup-restore', backup_id: backupId }, { services: deps });
    const input = { action: 'image-backup-restore', preview_id: preview.previewId, preview_token: preview.previewToken,
      confirmed: true, confirmed_workspace: 'retail', idempotency_key: 'restore-' + reason };
    if (reason === 'expired') {
      const path = `imageHostingDrive/alice/imagePreviews/${preview.previewId}`;
      deps.db.data.get(path).expiresAt = 1;
      await assert.rejects(imageMcp.handle(context, input, { services: deps }), { status: 409 });
      continue;
    }
    const queued = await imageMcp.handle(context, input, { services: deps });
    if (reason === 'stale') await deps.active.file('retail/library/concurrent.png').save('concurrent', { contentType: 'image/png' });
    let runs = 0;
    const workerDeps = { ...deps, verifyWorkspace: async () => reason === 'ownership' ? 'other' : 'retail' };
    if (reason === 'partial') workerDeps.backups = {
      async restore(_uid, _id, _filters, options) {
        runs += 1;
        await options.onProgress({ phase: 'recovery-ready', recoveryBackupId: backupId });
        await options.beforeActiveMutation();
        throw new Error('injected uncertain storage response');
      },
    };
    await imageOperations.process('alice', queued.operation.id, workerDeps);
    const result = await imageOperations.status(context, { operation_id: queued.operation.id }, deps);
    assert.equal(result.status, reason === 'partial' ? 'uncertain' : 'failed');
    assert.equal(result.completionVerified, false);
    if (reason === 'partial') assert.equal(result.recoveryBackupId, backupId);
    await imageOperations.process('alice', queued.operation.id, workerDeps);
    assert.equal(runs, reason === 'partial' ? 1 : 0);
    assert.ok(deps.active.objects.has('retail/library/extra.png'));
  }
});

test('MCP operation receipt survives a committed submission with a lost response and reports stale running work without mutation', async () => {
  const deps = harness();
  const context = { uid: 'alice', workspaceSlug: 'retail', sandbox: 'retail' };
  const preview = await imageOperations.savePreview(context, { action: 'restore', backupId: 'fixture', previewToken: 'a'.repeat(64) }, deps);
  const transaction = deps.db.runTransaction;
  deps.db.runTransaction = async (work) => { await transaction(work); throw new Error('lost submission response'); };
  const input = { preview_id: preview.previewId, preview_token: preview.previewToken,
    confirmed: true, confirmed_workspace: 'retail', idempotency_key: 'lost-operation' };
  let operationId;
  await assert.rejects(imageOperations.submit(context, input, { ...deps, expectedAction: 'restore' }), (error) => {
    operationId = error.operationId;
    return /^[a-f0-9]{64}$/.test(operationId);
  });
  assert.equal((await imageOperations.status(context, { idempotency_key: input.idempotency_key }, deps)).id, operationId);
  deps.db.runTransaction = transaction;
  const record = deps.db.data.get(`imageHostingDrive/alice/imageOperations/${operationId}`);
  record.status = 'running';
  record.deadlineAt = 1;
  let ran = false;
  await imageOperations.process('alice', operationId, { ...deps, verifyWorkspace: async () => { ran = true; return 'retail'; } });
  assert.equal(ran, false);
  assert.equal((await imageOperations.status(context, { operation_id: operationId }, deps)).status, 'uncertain');
});

test('a retried Firestore worker claim never runs after another worker has claimed the operation', async () => {
  const deps = harness();
  const context = { uid: 'alice', workspaceSlug: 'retail', sandbox: 'retail' };
  const preview = await imageOperations.savePreview(context, { action: 'restore', backupId: 'fixture', previewToken: 'a'.repeat(64) }, deps);
  const input = { preview_id: preview.previewId, preview_token: preview.previewToken,
    confirmed: true, confirmed_workspace: 'retail', idempotency_key: 'racing-worker' };
  const operation = await imageOperations.submit(context, input, { ...deps, expectedAction: 'restore' });
  const path = `imageHostingDrive/alice/imageOperations/${operation.id}`;
  const transaction = deps.db.runTransaction;
  deps.db.runTransaction = async (work) => {
    const ref = deps.db.collection('imageHostingDrive').doc('alice').collection('imageOperations').doc(operation.id);
    await work({ get: () => ref.get(), update: () => {} });
    deps.db.data.set(path, { ...deps.db.data.get(path), status: 'running' });
    return transaction(work);
  };
  let ran = false;
  await imageOperations.process('alice', operation.id, { ...deps, verifyWorkspace: async () => { ran = true; return 'retail'; } });
  assert.equal(ran, false);
});

test('MCP queues one full-workspace UI backup and recovers its request without replaying the worker', async () => {
  const deps = harness();
  const context = { uid: 'alice', workspaceSlug: 'retail', sandbox: 'retail' };
  await deps.active.file('retail/library/logo/card.png').save('original', { contentType: 'image/png' });
  const input = { action: 'image-backup-create', name: 'Flydubai', confirmed: true, idempotency_key: 'fixture-backup-1' };
  const created = await imageMcp.handle(context, input, { services: deps });
  assert.equal(created.backup.status, 'queued');
  assert.equal(created.backup.startedAt, null);
  assert.equal(created.backup.estimatedRemainingSeconds, null);
  assert.equal(created.backup.isOwnedWorkspaceSnapshot, true);
  assert.equal(deps.private.objects.size, 0);
  const replay = await imageMcp.handle(context, input, { services: deps });
  assert.equal(replay.backup.id, created.backup.id);
  assert.equal(replay.idempotentReplay, true);
  assert.equal((await backups.list('alice', deps)).backups.length, 1);
  await assert.rejects(imageMcp.handle(context, { ...input, name: 'Different' }, { services: deps }), { status: 409 });
  await assert.rejects(imageMcp.handle(context, { ...input, confirmed: false }, { services: deps }), { status: 400 });
  await backups.process('alice', created.backup.id, deps);
  const recovered = await imageMcp.handle(context, {
    action: 'image-backup-status', idempotency_key: input.idempotency_key,
  }, { services: deps });
  assert.equal(recovered.backup.status, 'complete');
  assert.equal(recovered.backup.fileCount, 1);
  assert.equal(recovered.backup.name, 'Flydubai');
  assert.equal((await backups.files('alice', created.backup.id, null, deps)).items[0].relPath, 'logo/card.png');
  assert.deepEqual(deps.active.objects.get('retail/library/logo/card.png').contents, Buffer.from('original'));
  deps.db.data.delete(`imageHostingDrive/alice/backups/${created.backup.id}`);
  await assert.rejects(imageMcp.handle(context, input, { services: deps }), { status: 404 });
  assert.equal((await backups.list('alice', deps)).backups.length, 0, 'deleted request is not recreated');
});

test('MCP library inventory discovers nested and empty folders across pages without exposing markers or other roots', async () => {
  const deps = harness();
  const context = { uid: 'alice', workspaceSlug: 'retail', sandbox: 'retail' };
  for (const [path, contentType] of [
    ['retail/library/empty/.aep-library-folder', 'application/json'],
    ['retail/library/mobile/deep/card.png', 'image/png'],
    ['retail/library/mobile/other file.png', 'application/octet-stream'],
    ['retail/library/readme.pdf', 'application/pdf'],
    ['other/library/private.png', 'image/png'],
    ['retail/library_backups/old.png', 'image/png'],
  ]) await deps.active.file(path).save('bytes', { contentType });
  const serviceDeps = { ...deps, bucket: deps.active };
  const all = [];
  let cursor;
  do {
    const page = await imageMcp.handle(context, { action: 'image-library-list', limit: 1, ...(cursor ? { cursor } : {}) }, { services: serviceDeps });
    all.push(...page.items);
    cursor = page.nextCursor;
  } while (cursor);
  assert.ok(all.some((item) => item.kind === 'folder' && item.path === 'retail/empty'));
  assert.ok(all.some((item) => item.kind === 'folder' && item.path === 'retail/mobile/deep'));
  const files = all.filter((item) => item.kind === 'file');
  assert.equal(files.length, 3);
  assert.ok(files.every((item) => item.path.startsWith('retail/') && !item.relPath.includes('.aep-library-folder')));
  const spaced = files.find((item) => item.relPath === 'mobile/other file.png');
  assert.equal(spaced.cdnUrl, '/cdn/retail/mobile/other%20file.png');
  assert.equal(spaced.contentType, 'image/png');
  const subtree = await imageMcp.handle(context, { action: 'image-library-list', folder: 'mobile' }, { services: serviceDeps });
  assert.deepEqual(subtree.items.filter((item) => item.kind === 'file').map((item) => item.relPath),
    ['mobile/deep/card.png', 'mobile/other file.png']);
  for (const folder of ['../other', '/mobile', 'mobile/', '.aep-library-folder']) {
    await assert.rejects(imageMcp.handle(context, { action: 'image-library-list', folder }, { services: serviceDeps }), { status: 400 });
  }
  await assert.rejects(imageMcp.handle(context, { action: 'image-library-list', folder: 'missing' }, { services: serviceDeps }), { status: 404 });
});

test('UI-created backups are visible through paginated MCP inventory and saved directory browsing', async () => {
  const deps = harness();
  const context = { uid: 'alice', workspaceSlug: 'retail', sandbox: 'retail' };
  await deps.active.file('retail/library/empty/.aep-library-folder').save('{}');
  await deps.active.file('retail/library/mobile/deep/card.png').save('saved', { contentType: 'image/png' });
  const first = await backups.create('alice', ['retail'], deps, { name: 'Customer' });
  await backups.process('alice', first.backupId, deps);
  const second = await backups.create('alice', ['retail'], deps, { name: 'Customer' });
  const listing = await imageMcp.handle(context, { action: 'image-backup-list', limit: 1 }, { services: deps });
  assert.equal(listing.backups.length, 1);
  assert.ok(listing.nextCursor);
  const next = await imageMcp.handle(context, { action: 'image-backup-list', limit: 1, cursor: listing.nextCursor }, { services: deps });
  assert.equal(next.nextCursor, null);
  assert.deepEqual(new Set([...listing.backups, ...next.backups].map((item) => item.id)), new Set([first.backupId, second.backupId]));
  assert.equal(listing.backups[0].name, next.backups[0].name, 'names do not collapse different snapshots');
  await deps.active.file('retail/library/not-in-backup.png').save('live', { contentType: 'image/png' });
  const items = [];
  let cursor;
  do {
    const page = await imageMcp.handle(context, {
      action: 'image-backup-browse', backup_id: first.backupId, limit: 1, include_previews: true, ...(cursor ? { cursor } : {}),
    }, { services: deps });
    items.push(...page.items);
    cursor = page.nextCursor;
    if (cursor) {
      await assert.rejects(imageMcp.handle(context, {
        action: 'image-backup-browse', backup_id: first.backupId, folder: 'mobile', cursor,
      }, { services: deps }), { status: 400 });
    }
  } while (cursor);
  assert.deepEqual(items.map((item) => [item.kind, item.relPath]), [
    ['folder', 'empty'], ['folder', 'mobile'], ['folder', 'mobile/deep'], ['file', 'mobile/deep/card.png'],
  ]);
  assert.ok(items[3].previewUrl.includes(`/backups/${first.backupId}/retail/mobile/deep/card.png`));
  assert.equal(items[3].cdnUrl, undefined, 'private saved content is not a public CDN asset');
  const empty = await imageMcp.handle(context, { action: 'image-backup-browse', backup_id: first.backupId, folder: 'empty' }, { services: deps });
  assert.deepEqual(empty.items, []);
  await assert.rejects(imageMcp.handle(context, { action: 'image-backup-browse', backup_id: second.backupId }, { services: deps }), { status: 409 });
  await assert.rejects(imageMcp.handle({ ...context, uid: 'bob' }, { action: 'image-backup-browse', backup_id: first.backupId }, { services: deps }), { status: 404 });
  await assert.rejects(imageMcp.handle({ ...context, sandbox: 'other' }, { action: 'image-backup-list' }, { services: deps }), { status: 403 });
  for (const cursor of ['garbage', Buffer.from('null').toString('base64url')]) {
    await assert.rejects(imageMcp.handle(context, { action: 'image-backup-browse', backup_id: first.backupId, cursor }, { services: deps }), { status: 400 });
  }
});

test('MCP backup status distinguishes a measured estimate, expired worker lease and terminal failure', () => {
  const start = Date.parse('2026-01-01T00:00:00Z');
  const record = { id: 'fixture', status: 'running', phase: 'copying', sandboxes: ['retail'],
    startedAt: new Date(start).toISOString(), copyStartedAt: new Date(start).toISOString(),
    updatedAt: new Date(start).toISOString(), progress: { done: 2, total: 10 }, leaseUntil: start + 1000 };
  const running = imageMcp.summary(record, 'retail', start + 200_000);
  assert.equal(running.estimatedRemainingSeconds, 800);
  assert.equal(running.elapsedSeconds, 200);
  assert.equal(running.warnings.length, 2);
  const failed = imageMcp.summary({ ...record, status: 'failed', completedAt: new Date(start + 300_000).toISOString(), error: 'copy failed' }, 'retail', start + 500_000);
  assert.equal(failed.elapsedSeconds, 300);
  assert.equal(failed.estimatedRemainingSeconds, null);
  assert.equal(failed.error, 'copy failed');
});

test('MCP backup creation recovers an ambiguous committed submission using its original request key', async () => {
  const deps = harness();
  const context = { uid: 'alice', workspaceSlug: 'retail', sandbox: 'retail' };
  const transact = deps.db.runTransaction;
  deps.db.runTransaction = async (work) => {
    await transact(work);
    throw new Error('Connection lost after commit');
  };
  const input = { action: 'image-backup-create', name: 'Customer', confirmed: true, idempotency_key: 'ambiguous-request' };
  let originalId;
  await assert.rejects(imageMcp.handle(context, input, { services: deps }), (error) => {
    originalId = error.backupId;
    return /Connection lost/.test(error.message) && Boolean(originalId);
  });
  deps.db.runTransaction = transact;
  const status = await imageMcp.handle(context, { action: 'image-backup-status', idempotency_key: input.idempotency_key }, { services: deps });
  assert.equal(status.backup.id, originalId);
  assert.equal(status.backup.status, 'queued');
  assert.equal((await backups.list('alice', deps)).backups.length, 1);
});

test('saved browsing rejects foreign snapshots/manifests and labels legacy folder coverage', async () => {
  const deps = harness();
  const context = { uid: 'alice', workspaceSlug: 'retail', sandbox: 'retail' };
  const foreign = await backups.create('alice', ['other'], deps);
  await backups.process('alice', foreign.backupId, deps);
  await assert.rejects(imageMcp.handle(context, { action: 'image-backup-browse', backup_id: foreign.backupId }, { services: deps }), { status: 403 });
  await deps.active.file('retail/library/nested/image.png').save('image', { contentType: 'image/png' });
  const own = await backups.create('alice', ['retail'], deps);
  await backups.process('alice', own.backupId, deps);
  const path = `users/alice/backups/${own.backupId}/manifest.json`;
  const saved = JSON.parse((await deps.private.file(path).download())[0]);
  saved.version = 1;
  deps.db.data.get(`imageHostingDrive/alice/backups/${own.backupId}`).snapshotVersion = 1;
  await deps.private.file(path).save(JSON.stringify(saved));
  const legacy = await imageMcp.handle(context, { action: 'image-backup-browse', backup_id: own.backupId }, { services: deps });
  assert.match(legacy.emptyFolderCoverage, /Legacy/);
  assert.ok(legacy.items.some((item) => item.kind === 'folder' && item.relPath === 'nested'));
  const restore = await imageMcp.handle(context, { action: 'image-backup-restore', backup_id: own.backupId }, { services: deps });
  assert.equal(restore.snapshotVersion, 1);
  assert.match(restore.warning, /legacy backup did not record empty folders/i);
  saved.files[0].sandbox = 'other';
  await deps.private.file(path).save(JSON.stringify(saved));
  await assert.rejects(imageMcp.handle(context, { action: 'image-backup-browse', backup_id: own.backupId }, { services: deps }), { status: 403 });
});

async function replacement(deps, id) {
  const options = { ...deps, workspaceSlug: 'retail', acquireSandboxLock: async () => async () => {} };
  const preview = await backups.preview('alice', id, { mode: 'replace' }, options);
  return { options, preview, request: {
    mode: 'replace', confirmedWorkspace: 'retail', previewToken: preview.previewToken,
  } };
}

test('drive supports private folders, conflicts, moves and deletion without crossing users', async () => {
  const deps = harness();
  await drive.folder('alice', 'Photos', deps);
  const source = [{ name: 'Beach Photo.JPG', base64: Buffer.from('one').toString('base64'), contentType: 'image/jpeg' }];
  const first = await drive.upload('alice', 'Photos', source, {}, deps);
  assert.equal(first.uploaded[0].path, 'Photos/beach-photo.jpg');
  const conflict = await drive.upload('alice', 'Photos', source, {}, deps);
  assert.equal(conflict.errors[0].status, 409);
  const replacement = await drive.upload('alice', 'Photos', [
    { ...source[0], base64: Buffer.from('new').toString('base64') },
  ], { onConflict: 'replace' }, deps);
  assert.equal(replacement.uploaded.length, 1);
  assert.equal((await deps.private.file('users/alice/drive/Photos/beach-photo.jpg').download())[0].toString(), 'new');
  const version = await drive.upload('alice', 'Photos', source, { onConflict: 'version' }, deps);
  assert.equal(version.uploaded[0].name, 'beach-photo-1.jpg');
  const other = await drive.list('bob', '', null, deps);
  assert.deepEqual(other.items, []);
  await drive.move('alice', 'Photos', 'Archive', deps);
  const listed = await drive.list('alice', 'Archive', null, deps);
  assert.equal(listed.items.length, 2);
  assert.ok(listed.items.every((item) => item.previewUrl.includes('users/alice/drive/Archive/')));
  assert.equal(deps.private.objects.has('users/alice/drive/Photos/beach-photo.jpg'), false);
  await drive.remove('alice', ['Archive'], deps);
  assert.equal(deps.private.objects.size, 0);
});

test('drive converts images to PNG only when requested', async () => {
  const deps = harness();
  const image = await require('sharp')({ create: { width: 1, height: 1, channels: 3, background: '#ffffff' } }).jpeg().toBuffer();
  const result = await drive.upload('alice', '', [
    { name: 'Image.jpg', base64: image.toString('base64'), contentType: 'image/jpeg' },
  ], { convertToPng: true }, deps);
  assert.equal(result.uploaded[0].name, 'image.png');
  const bytes = (await deps.private.file('users/alice/drive/image.png').download())[0];
  assert.equal((await require('sharp')(bytes).metadata()).format, 'png');
});

test('drive duplicates a file in its own folder without overwriting or crossing users', async () => {
  const deps = harness();
  const bytes = Buffer.from('GIF89a-animation-bytes');
  await drive.folder('alice', 'Photos', deps);
  await drive.upload('alice', 'Photos', [{ name: 'animated.gif', contentType: 'image/gif', base64: bytes.toString('base64') }], {}, deps);
  const copy = await drive.duplicate('alice', 'Photos/animated.gif', 'Holiday copy.gif', deps);
  assert.equal(copy.path, 'Photos/Holiday copy.gif');
  assert.equal((await drive.list('alice', 'Photos', null, deps)).items.length, 2);
  const original = deps.private.objects.get('users/alice/drive/Photos/animated.gif');
  assert.deepEqual(deps.private.objects.get('users/alice/drive/Photos/Holiday copy.gif').contents, bytes);
  assert.deepEqual(original.contents, bytes);
  await assert.rejects(drive.duplicate('alice', 'Photos/animated.gif', 'Holiday copy.gif', deps), { status: 409 });
  await assert.rejects(drive.duplicate('bob', 'Photos/animated.gif', 'copy.gif', deps), { status: 404 });
  await assert.rejects(drive.duplicate('alice', 'Photos', 'copy', deps), /Only files/);
  await assert.rejects(drive.duplicate('alice', 'Photos/missing.gif', 'copy.gif', deps), { status: 404 });
  await assert.rejects(drive.duplicate('alice', 'Photos/animated.gif', '../escape.gif', deps), { status: 400 });
  await assert.rejects(drive.duplicate('alice', 'Photos/animated.gif', 'copy.png', deps), /extension/);
});

test('published display names preserve paths and survive relisting and in-place replacement', async () => {
  const deps = harness();
  const options = { bucket: deps.active };
  await deps.active.file('retail/library/nested/logo.png').save('original', { contentType: 'image/png', metadata: { aiGenerated: 'true' } });
  await deps.active.file('retail/library/legacy.png').save('legacy', { contentType: 'image/png' });
  const before = deps.active.objects.get('retail/library/nested/logo.png');
  const generation = before.metadata.generation;
  assert.deepEqual(await library.renameLibraryDisplayName('retail', 'nested/logo.png', 'Customer logo.png', options),
    { relPath: 'nested/logo.png', displayName: 'Customer logo.png', cdnUrl: '/cdn/retail/nested/logo.png' });
  assert.equal(before.metadata.generation, generation);
  assert.deepEqual(before.contents, Buffer.from('original'));
  let items = await library.listLibrary('retail', null, options);
  assert.equal(items.find(item => item.relPath === 'nested/logo.png').displayName, 'Customer logo.png');
  assert.equal(items.find(item => item.relPath === 'legacy.png').displayName, 'legacy.png');
  assert.equal(before.metadata.metadata.aiGenerated, 'true');
  await library.replaceLibraryObject('retail', 'nested/logo.png', Buffer.from('replacement'), 'image/png', options);
  items = await library.listLibrary('retail', null, options);
  assert.equal(items.find(item => item.relPath === 'nested/logo.png').displayName, 'Customer logo.png');
  assert.equal(items.find(item => item.relPath === 'nested/logo.png').cdnUrl, '/cdn/retail/nested/logo.png');
  for (const name of ['../escape.png', 'bad\\name.png', 'bad\nname.png', '.aep-library-folder', 'wrong.gif', '']) {
    await assert.rejects(library.renameLibraryDisplayName('retail', 'nested/logo.png', name, options), { status: 400 });
  }
  await assert.rejects(library.renameLibraryDisplayName('retail', 'missing.png', 'name.png', options), { status: 404 });
  await assert.rejects(library.renameLibraryDisplayName('retail', '.aep-library-folder', 'folder', options), { status: 400 });
});

test('published duplicates are independent byte-preserving copies with distinct URLs and conflict protection', async () => {
  const deps = harness();
  const options = { bucket: deps.active };
  const bytes = Buffer.from('GIF89a-animation-bytes');
  await deps.active.file('retail/library/nested/original.gif').save(bytes, { contentType: 'image/gif', metadata: { displayName: 'Display.gif' } });
  const result = await library.duplicateLibraryObject('retail', 'nested/original.gif', 'copy.gif', options);
  assert.equal(result.cdnUrl, '/cdn/retail/nested/copy.gif');
  assert.deepEqual(deps.active.objects.get('retail/library/nested/copy.gif').contents, bytes);
  assert.equal(deps.active.objects.get('retail/library/nested/copy.gif').metadata.contentType, 'image/gif');
  assert.equal(deps.active.objects.get('retail/library/nested/copy.gif').metadata.metadata.changeType, 'new');
  await deps.active.file('retail/library/nested/original.gif').save('new source', { contentType: 'image/gif' });
  await assert.rejects(library.duplicateLibraryObject('retail', 'nested/original.gif', 'copy.gif', options), { status: 409 });
  assert.deepEqual(deps.active.objects.get('retail/library/nested/copy.gif').contents, bytes);
  await assert.rejects(library.duplicateLibraryObject('retail', '../other/file.gif', 'copy.gif', options), { status: 400 });
  await assert.rejects(library.duplicateLibraryObject('retail', 'nested/missing.gif', 'copy.gif', options), { status: 404 });
  assert.equal([...deps.active.objects.keys()].length, 2);
});

test('metadata races and incomplete private copies fail explicitly without deleting the source', async () => {
  const deps = harness();
  await deps.active.file('retail/library/logo.png').save('source', { contentType: 'image/png' });
  const file = deps.active.file;
  deps.active.file = (path, opts) => {
    const ref = file(path, opts);
    ref.setMetadata = async () => { throw Object.assign(new Error('stale version'), { code: 412 }); };
    return ref;
  };
  await assert.rejects(library.renameLibraryDisplayName('retail', 'logo.png', 'name.png', { bucket: deps.active }), { status: 409 });
  await drive.upload('alice', '', [{ name: 'logo.png', contentType: 'image/png', base64: Buffer.from('source').toString('base64') }], {}, deps);
  deps.db.failCreate = true;
  await assert.rejects(drive.duplicate('alice', 'logo.png', 'copy.png', deps), /could not be confirmed.*Inspect before retrying/);
  assert.deepEqual(deps.private.objects.get('users/alice/drive/logo.png').contents, Buffer.from('source'));
});

test('published filename renames update CDN paths and replace old display names without changing bytes', async () => {
  for (const displayName of [undefined, 'Previous display.png', 'loyalty-1.png']) {
    const deps = harness();
    const options = { bucket: deps.active };
    await deps.active.file('retail/library/loyalty/image-4.png').save('original image', {
      contentType: 'image/png', metadata: { aiGenerated: 'true', ...(displayName ? { displayName } : {}) },
    });
    const renamed = await library.renameLibraryObject('retail', 'loyalty/image-4.png', 'loyalty/loyalty-1.png', { onConflict: 'error' }, options);
    assert.equal(renamed.newRelPath, 'loyalty/loyalty-1.png');
    assert.equal(deps.active.objects.has('retail/library/loyalty/image-4.png'), false);
    const [item] = await library.listLibrary('retail', null, options);
    assert.equal(item.cdnUrl, '/cdn/retail/loyalty/loyalty-1.png');
    assert.equal(item.displayName, 'loyalty-1.png');
    const renamedObject = deps.active.objects.get('retail/library/loyalty/loyalty-1.png');
    assert.deepEqual(renamedObject.contents, Buffer.from('original image'));
    assert.equal(renamedObject.metadata.contentType, 'image/png');
    assert.equal(renamedObject.metadata.metadata.aiGenerated, 'true');
  }
});

test('published folder moves change the CDN path and never overwrite a conflicting destination', async () => {
  const deps = harness();
  const options = { bucket: deps.active };
  await deps.active.file('retail/library/logo.png').save('source', { contentType: 'image/png', metadata: { displayName: 'Customer logo.png' } });
  const moved = await library.renameLibraryObject('retail', 'logo.png', 'campaign/logo.png', { onConflict: 'error' }, options);
  assert.equal(moved.newRelPath, 'campaign/logo.png');
  assert.equal(deps.active.objects.has('retail/library/logo.png'), false);
  const items = await library.listLibrary('retail', null, options);
  assert.equal(items[0].cdnUrl, '/cdn/retail/campaign/logo.png');
  assert.equal(items[0].displayName, 'Customer logo.png');
  assert.deepEqual(deps.active.objects.get('retail/library/campaign/logo.png').contents, Buffer.from('source'));
  await deps.active.file('retail/library/logo.png').save('other source', { contentType: 'image/png' });
  await assert.rejects(library.renameLibraryObject('retail', 'logo.png', 'campaign/logo.png', { onConflict: 'error' }, options), { code: 'TARGET_EXISTS' });
  assert.deepEqual(deps.active.objects.get('retail/library/logo.png').contents, Buffer.from('other source'));
  assert.deepEqual(deps.active.objects.get('retail/library/campaign/logo.png').contents, Buffer.from('source'));
});

test('published copies recover generic image types and preserve encoding and custom metadata', async () => {
  const deps = harness();
  const options = { bucket: deps.active };
  await deps.active.file('retail/library/legacy.png').save('image bytes', {
    metadata: { contentEncoding: 'gzip', contentDisposition: 'inline', contentLanguage: 'en',
      metadata: { aiGenerated: 'true', displayName: 'Legacy.png' } },
  });
  await library.renameLibraryObject('retail', 'legacy.png', 'renamed.png', { onConflict: 'error' }, options);
  await library.duplicateLibraryObject('retail', 'renamed.png', 'copy.png', options);
  for (const path of ['renamed.png', 'copy.png']) {
    const stored = deps.active.objects.get('retail/library/' + path);
    assert.deepEqual(stored.contents, Buffer.from('image bytes'));
    assert.equal(stored.metadata.contentType, 'image/png');
    assert.equal(stored.metadata.contentEncoding, 'gzip');
    assert.equal(stored.metadata.contentDisposition, 'inline');
    assert.equal(stored.metadata.contentLanguage, 'en');
    assert.equal(stored.metadata.cacheControl, 'public, max-age=0, must-revalidate');
    assert.equal(stored.metadata.metadata.aiGenerated, 'true');
    assert.equal(stored.metadata.metadata.displayName, path);
  }
});

test('published folder move refuses a destination created after its existence check', async () => {
  const deps = harness();
  await deps.active.file('retail/library/logo.png').save('source', { contentType: 'image/png' });
  const file = deps.active.file;
  deps.active.file = (path, opts) => {
    const ref = file(path, opts);
    if (path === 'retail/library/campaign/logo.png') {
      ref.exists = async () => {
        await file(path).save('concurrent writer', { contentType: 'image/png' });
        return [false];
      };
    }
    return ref;
  };
  await assert.rejects(library.renameLibraryObject('retail', 'logo.png', 'campaign/logo.png', {}, { bucket: deps.active }), { status: 409 });
  assert.deepEqual(deps.active.objects.get('retail/library/logo.png').contents, Buffer.from('source'));
  assert.deepEqual(deps.active.objects.get('retail/library/campaign/logo.png').contents, Buffer.from('concurrent writer'));
});

test('published move never deletes a source changed after copying', async () => {
  const deps = harness();
  await deps.active.file('retail/library/logo.png').save('original', { contentType: 'image/png' });
  const file = deps.active.file;
  deps.active.file = (path, opts) => {
    const ref = file(path, opts);
    if (path === 'retail/library/logo.png' && opts?.generation) {
      const copy = ref.copy;
      ref.copy = async (...args) => {
        await copy(...args);
        await file(path).save('concurrent writer', { contentType: 'image/png' });
      };
    }
    return ref;
  };
  await assert.rejects(library.renameLibraryObject('retail', 'logo.png', 'campaign/logo.png', {}, { bucket: deps.active }), /source deletion could not be confirmed.*Inspect both paths/);
  assert.deepEqual(deps.active.objects.get('retail/library/logo.png').contents, Buffer.from('concurrent writer'));
  assert.deepEqual(deps.active.objects.get('retail/library/campaign/logo.png').contents, Buffer.from('original'));
});

test('backup captures selected public library files and restores safely with snapshots', async () => {
  const deps = harness();
  await deps.active.file('retail/library/logo.png').save('original', { contentType: 'image/png', metadata: { aiGenerated: 'true', displayName: 'Customer logo.png' } });
  await deps.active.file('other/library/banner.jpg').save('banner', { contentType: 'image/jpeg' });
  await deps.active.file('retail/library/.aep-library-folder').save('{}');
  await deps.active.file('scrape-cache-images/retail/scrape/image.png').save('excluded');
  await assert.rejects(backups.create('alice', ['retail'], deps, { name: '../escape' }), { status: 400 });
  const { backupId } = await backups.create('alice', ['retail'], deps, { name: ' customer-images-flydubai ' });
  await backups.process('alice', backupId, deps);
  const record = await backups.get('alice', backupId, deps);
  assert.equal(record.name, 'customer-images-flydubai');
  assert.equal(record.status, 'complete');
  assert.deepEqual(record.progress, { done: 1, total: 1 });
  assert.equal(record.fileCount, 1);
  assert.equal(deps.private.objects.has(`users/alice/backups/${backupId}/retail/logo.png`), true);
  assert.equal([...deps.private.objects.keys()].some((key) => key.includes('scrape-cache-images')), false);
  await assert.rejects(backups.get('bob', backupId, deps), { status: 404 });
  const listing = await backups.files('alice', backupId, null, deps);
  assert.equal(listing.items[0].relPath, 'logo.png');
  await deps.active.file('retail/library/logo.png').save('changed', { contentType: 'image/png' });
  await deps.active.file('retail/library/unrelated.png').save('untouched', { contentType: 'image/png' });
  const preview = await backups.preview('alice', backupId, { paths: ['retail/logo.png'] }, { ...deps, workspaceSlug: 'retail' });
  assert.deepEqual(preview.counts, { add: 0, overwrite: 1, unchanged: 0 });
  let locks = 0;
  const options = { ...deps, workspaceSlug: 'retail', acquireSandboxLock: async () => { locks += 1; return async () => { locks -= 1; }; } };
  assert.deepEqual(await backups.restore('alice', backupId, { paths: ['retail/logo.png'] }, options), { restored: 1, skipped: 0 });
  assert.equal(locks, 0);
  assert.equal((await deps.active.file('retail/library/logo.png').download())[0].toString(), 'original');
  assert.equal((await deps.active.file('retail/library/logo.png').getMetadata())[0].metadata.aiGenerated, 'true');
  assert.equal((await deps.active.file('retail/library/logo.png').getMetadata())[0].metadata.displayName, 'Customer logo.png');
  assert.equal((await deps.active.file('retail/library/logo.png').getMetadata())[0].metadata.changeType, 'updated');
  assert.equal((await deps.active.file('retail/library/unrelated.png').download())[0].toString(), 'untouched');
  assert.ok([...deps.active.objects.keys()].some((key) => key.startsWith('retail/library_backups/restore-')));
  assert.deepEqual(await backups.restore('alice', backupId, {}, options), { restored: 0, skipped: 2 });
  await backups.remove('alice', backupId, deps);
  assert.equal(deps.private.objects.size, 0);
});

test('whole-folder restore recreates nested images and empty folders, deletes extras, and saves a recoverable prior state', async () => {
  const deps = harness();
  const paths = ['root.png', 'logo/brand.png', 'loyalty/cards/member.png', 'mobile/app.png'];
  for (const path of paths) {
    await deps.active.file(`retail/library/${path}`).save(path, { contentType: 'image/png' });
  }
  await deps.active.file('retail/library/empty/nested/.aep-library-folder').save('{}', { contentType: 'application/json' });
  const { backupId } = await backups.create('alice', ['retail'], deps);
  await backups.process('alice', backupId, deps);
  for (const path of paths) await deps.active.file(`retail/library/${path}`).delete();
  await deps.active.file('retail/library/empty/nested/.aep-library-folder').delete();
  await deps.active.file('retail/library/newer.png').save('keep', { contentType: 'image/png' });
  await deps.active.file('retail/library/new-empty/.aep-library-folder').save('{}', { contentType: 'application/json' });
  await deps.active.file('other/library/untouched.png').save('other', { contentType: 'image/png' });
  await deps.active.file('scrape-cache-images/retail/untouched.png').save('scrape', { contentType: 'image/png' });
  const { options, preview, request } = await replacement(deps, backupId);
  assert.deepEqual(preview.counts, { add: 5, overwrite: 0, delete: 2, unchanged: 0 });
  assert.equal(preview.snapshotVersion, 2);
  assert.equal(preview.items.find(item => item.relPath === 'empty/nested/.aep-library-folder').kind, 'folder');

  const result = await backups.restore('alice', backupId, request, options);
  assert.equal(result.restored, 5);
  assert.equal(result.deleted, 2);
  assert.equal(result.mode, 'replace');
  const activePaths = [...deps.active.objects.keys()].filter(path => path.startsWith('retail/library/'));
  assert.deepEqual(activePaths.sort(), [...paths, 'empty/nested/.aep-library-folder'].map(path => `retail/library/${path}`).sort());

  for (const path of paths) {
    assert.equal((await deps.active.file(`retail/library/${path}`).download())[0].toString(), path);
  }
  assert.equal((await deps.active.file('retail/library/empty/nested/.aep-library-folder').download())[0].toString(), '{}');
  assert.equal((await deps.active.file('other/library/untouched.png').download())[0].toString(), 'other');
  assert.equal((await deps.active.file('scrape-cache-images/retail/untouched.png').download())[0].toString(), 'scrape');
  const recovery = await backups.get('alice', result.recoveryBackupId, deps);
  assert.equal(recovery.status, 'complete');
  const before = await replacement(deps, result.recoveryBackupId);
  await backups.restore('alice', result.recoveryBackupId, before.request, before.options);
  assert.equal((await deps.active.file('retail/library/newer.png').download())[0].toString(), 'keep');
  assert.ok(deps.active.objects.has('retail/library/new-empty/.aep-library-folder'));
  assert.ok(!deps.active.objects.has('retail/library/root.png'));
});

test('whole-folder restore preserves bytes and HTTP metadata when overwriting a changed image', async () => {
  const deps = harness();
  await deps.active.file('retail/library/logo.png').save('original', { contentType: 'image/png', metadata: {
    contentDisposition: 'inline', contentLanguage: 'en', metadata: { displayName: 'Original logo', aiGenerated: 'true' },
  } });
  const { backupId } = await backups.create('alice', ['retail'], deps);
  await backups.process('alice', backupId, deps);
  await deps.active.file('retail/library/logo.png').save('changed', { contentType: 'image/png' });
  const { preview, request, options } = await replacement(deps, backupId);
  assert.equal(preview.counts.overwrite, 1);
  const result = await backups.restore('alice', backupId, request, options);
  assert.equal(result.restored, 1);
  const [md] = await deps.active.file('retail/library/logo.png').getMetadata();
  assert.equal(md.contentDisposition, 'inline');
  assert.equal(md.contentLanguage, 'en');
  assert.equal(md.contentType, 'image/png');
  assert.deepEqual(md.metadata, { displayName: 'Original logo', aiGenerated: 'true' });
  const repeated = await replacement(deps, backupId);
  assert.deepEqual(await backups.restore('alice', backupId, repeated.request, repeated.options),
    { restored: 0, skipped: 1, deleted: 0, mode: 'replace' });
});

test('empty whole-folder backups restore an empty active library after explicit confirmation', async () => {
  const deps = harness();
  const { backupId } = await backups.create('alice', ['retail'], deps);
  await backups.process('alice', backupId, deps);
  const listing = await backups.files('alice', backupId, null, deps);
  assert.deepEqual(listing, { items: [], folders: ['retail'], nextCursor: null });
  await deps.active.file('retail/library/extra.png').save('extra', { contentType: 'image/png' });
  const { preview, request, options } = await replacement(deps, backupId);
  assert.deepEqual(preview.counts, { add: 0, overwrite: 0, delete: 1, unchanged: 0 });
  await assert.rejects(backups.restore('alice', backupId, { ...request, confirmedWorkspace: 'other' }, options), { status: 400 });
  assert.ok(deps.active.objects.has('retail/library/extra.png'));
  const result = await backups.restore('alice', backupId, request, options);
  assert.equal(result.deleted, 1);
  assert.ok(!deps.active.objects.has('retail/library/extra.png'));
  assert.equal((await backups.get('alice', result.recoveryBackupId, deps)).fileCount, 1);
});

test('whole-folder restore rejects stale previews and mixed selections before touching active data', async () => {
  const deps = harness();
  await deps.active.file('retail/library/logo.png').save('original', { contentType: 'image/png' });
  const { backupId } = await backups.create('alice', ['retail'], deps);
  await backups.process('alice', backupId, deps);
  const { request, options } = await replacement(deps, backupId);
  await deps.active.file('retail/library/new.png').save('concurrent writer', { contentType: 'image/png' });
  await assert.rejects(backups.restore('alice', backupId, request, options), { status: 409 });
  await assert.rejects(backups.preview('alice', backupId, { mode: 'replace', paths: ['retail/logo.png'] }, options), { status: 400 });
  await assert.rejects(backups.restore('alice', backupId, { mode: 'replace' }, options), { status: 400 });
  assert.equal((await deps.active.file('retail/library/new.png').download())[0].toString(), 'concurrent writer');
  assert.equal((await backups.list('alice', deps)).backups.length, 1, 'stale preview creates no recovery or active writes');
});

test('whole-folder restore stops before any mutation if recovery snapshot or backup source verification fails', async () => {
  for (const failure of ['snapshot', 'source']) {
    const deps = harness();
    await deps.active.file('retail/library/logo.png').save('original', { contentType: 'image/png' });
    const { backupId } = await backups.create('alice', ['retail'], deps);
    await backups.process('alice', backupId, deps);
    await deps.active.file('retail/library/extra.png').save('extra', { contentType: 'image/png' });
    const { request, options } = await replacement(deps, backupId);
    if (failure === 'snapshot') {
      const file = deps.active.file;
      deps.active.file = (path, opts) => {
        const ref = file(path, opts);
        if (opts?.generation) ref.copy = async () => { throw new Error('injected recovery failure'); };
        return ref;
      };
    } else {
      await deps.private.file(`users/alice/backups/${backupId}/retail/logo.png`).delete();
    }
    await assert.rejects(backups.restore('alice', backupId, request, options), /injected recovery failure|Missing object generation/);
    assert.equal((await deps.active.file('retail/library/extra.png').download())[0].toString(), 'extra');
    assert.equal((await deps.active.file('retail/library/logo.png').download())[0].toString(), 'original');
  }
});

test('failed replacement copying never prunes extra files and reports the saved recovery backup', async () => {
  const deps = harness();
  await deps.active.file('retail/library/logo.png').save('original', { contentType: 'image/png' });
  const { backupId } = await backups.create('alice', ['retail'], deps);
  await backups.process('alice', backupId, deps);
  await deps.active.file('retail/library/logo.png').save('current', { contentType: 'image/png' });
  await deps.active.file('retail/library/extra.png').save('extra', { contentType: 'image/png' });
  const { request, options } = await replacement(deps, backupId);
  const file = deps.private.file;
  deps.private.file = (path, opts) => {
    const ref = file(path, opts);
    if (path === `users/alice/backups/${backupId}/retail/logo.png` && opts?.generation) {
      ref.copy = async () => { throw new Error('injected restore failure'); };
    }
    return ref;
  };
  await assert.rejects(backups.restore('alice', backupId, request, options), /injected restore failure.*Recovery backup/);
  assert.equal((await deps.active.file('retail/library/logo.png').download())[0].toString(), 'current');
  assert.ok(deps.active.objects.has('retail/library/extra.png'));
  assert.equal((await backups.list('alice', deps)).backups.length, 2);
});

test('selected-image restore remains non-destructive and legacy backups can replace only their recorded paths', async () => {
  const deps = harness();
  await deps.active.file('retail/library/logo.png').save('original', { contentType: 'image/png' });
  const { backupId } = await backups.create('alice', ['retail'], deps);
  await backups.process('alice', backupId, deps);
  const manifestFile = deps.private.file(`users/alice/backups/${backupId}/manifest.json`);
  const manifest = JSON.parse((await manifestFile.download())[0]);
  manifest.version = 1;
  await manifestFile.save(JSON.stringify(manifest), { contentType: 'application/json' });
  delete deps.db.data.get(`imageHostingDrive/alice/backups/${backupId}`).snapshotVersion;
  await deps.active.file('retail/library/logo.png').save('current', { contentType: 'image/png' });
  await deps.active.file('retail/library/extra.png').save('extra', { contentType: 'image/png' });
  const { options } = await replacement(deps, backupId);
  await backups.restore('alice', backupId, { mode: 'selected', paths: ['retail/logo.png'] }, options);
  assert.ok(deps.active.objects.has('retail/library/extra.png'));
  const legacy = await replacement(deps, backupId);
  assert.equal(legacy.preview.snapshotVersion, 1);
  await backups.restore('alice', backupId, legacy.request, options);
  assert.ok(!deps.active.objects.has('retail/library/extra.png'));
});

test('whole-folder restore detects an edit during recovery snapshotting before overwriting or pruning', async () => {
  const deps = harness();
  await deps.active.file('retail/library/logo.png').save('original', { contentType: 'image/png' });
  const { backupId } = await backups.create('alice', ['retail'], deps);
  await backups.process('alice', backupId, deps);
  await deps.active.file('retail/library/logo.png').save('current', { contentType: 'image/png' });
  await deps.active.file('retail/library/extra.png').save('extra', { contentType: 'image/png' });
  const { request, options } = await replacement(deps, backupId);
  const file = deps.active.file;
  deps.active.file = (path, opts) => {
    const ref = file(path, opts);
    if (path === 'retail/library/logo.png' && opts?.generation) {
      const copy = ref.copy;
      ref.copy = async (...args) => {
        await copy(...args);
        await file(path).save('concurrent writer', { contentType: 'image/png' });
      };
    }
    return ref;
  };
  await assert.rejects(backups.restore('alice', backupId, request, options), /changed while saving.*Recovery backup/);
  assert.equal((await deps.active.file('retail/library/logo.png').download())[0].toString(), 'concurrent writer');
  assert.ok(deps.active.objects.has('retail/library/extra.png'));
});

test('whole-folder restore never deletes an extra file changed after the confirmed inventory', async () => {
  const deps = harness();
  await deps.active.file('retail/library/logo.png').save('original', { contentType: 'image/png' });
  const { backupId } = await backups.create('alice', ['retail'], deps);
  await backups.process('alice', backupId, deps);
  await deps.active.file('retail/library/logo.png').save('current', { contentType: 'image/png' });
  await deps.active.file('retail/library/extra.png').save('extra', { contentType: 'image/png' });
  const { request, options } = await replacement(deps, backupId);
  const file = deps.private.file;
  deps.private.file = (path, opts) => {
    const ref = file(path, opts);
    if (path === `users/alice/backups/${backupId}/retail/logo.png` && opts?.generation) {
      const copy = ref.copy;
      ref.copy = async (...args) => {
        await copy(...args);
        await deps.active.file('retail/library/extra.png').save('concurrent writer', { contentType: 'image/png' });
      };
    }
    return ref;
  };
  await assert.rejects(backups.restore('alice', backupId, request, options), /Generation conflict.*Recovery backup/);
  assert.equal((await deps.active.file('retail/library/extra.png').download())[0].toString(), 'concurrent writer');
});

test('backup worker starts when the Functions SDK has initialized only a named Firebase app', async (t) => {
  const admin = require('firebase-admin');
  const namedApp = admin.initializeApp({ projectId: 'backup-test' }, '__FIREBASE_FUNCTIONS__');
  t.after(async () => {
    const defaultApp = admin.apps.find((app) => app.name === '[DEFAULT]');
    if (defaultApp) await defaultApp.delete();
    await namedApp.delete();
  });
  const deps = harness();
  await deps.active.file('retail/library/logo.png').save('image', { contentType: 'image/png' });
  const { backupId } = await backups.create('alice', ['retail'], deps);
  const firestore = Object.assign(() => {
    admin.app();
    return deps.db;
  }, { FieldValue: admin.firestore.FieldValue });
  t.mock.getter(admin, 'firestore', () => firestore);
  t.mock.getter(admin, 'storage', () => () => {
    admin.app();
    return { bucket: (name) => name === library.BUCKET_NAME ? deps.active : deps.private };
  });

  await backups.process('alice', backupId);

  const record = await backups.get('alice', backupId, deps);
  assert.equal(record.status, 'complete');
  assert.deepEqual(record.progress, { done: 1, total: 1 });
  assert.ok(deps.private.objects.has(`users/alice/backups/${backupId}/manifest.json`));
});

test('backup reports scanning, verified-copy progress and finalization with worker timestamps', async () => {
  const deps = harness();
  for (let i = 0; i < 6; i++) {
    await deps.active.file(`retail/library/${i}.png`).save('image', { contentType: 'image/png' });
  }
  const { backupId } = await backups.create('alice', ['retail'], deps);
  const queued = await backups.get('alice', backupId, deps);
  assert.equal(queued.phase, 'queued');
  assert.equal(queued.updatedAt, queued.createdAt);
  assert.equal(queued.startedAt, null);
  await backups.process('alice', backupId, deps);
  const updates = deps.db.updates.filter(update => update.path.endsWith('/' + backupId));
  assert.ok(updates.some(update => update.phase === 'inventory' && update.startedAt && update.updatedAt));
  assert.ok(updates.some(update => update.currentSandbox === 'retail'));
  assert.ok(updates.some(update => update.progress?.total === 6 && update.progress.done === 0 && update.totalBytes === 30));
  assert.ok(updates.some(update => update.phase === 'copying' && update.copyStartedAt));
  const partial = updates.find(update => update.progress?.done === 4);
  assert.deepEqual(partial.progress, { done: 4, total: 6 });
  assert.equal(partial.bytes, 20);
  assert.ok(Date.parse(partial.updatedAt) > 0);
  assert.ok(partial.leaseUntil > Date.parse(partial.updatedAt));
  assert.ok(updates.findIndex(update => update.phase === 'finalizing') > updates.findIndex(update => update.progress?.done === 6));
  const complete = await backups.get('alice', backupId, deps);
  assert.equal(complete.phase, 'complete');
  assert.equal(complete.scannedSandboxes, 1);
  assert.equal(complete.bytes, complete.totalBytes);
  assert.equal(complete.updatedAt, complete.completedAt);
  assert.ok(deps.private.objects.has(`users/alice/backups/${backupId}/manifest.json`));
});

test('empty libraries finalize a valid empty backup rather than staying at zero progress', async () => {
  const deps = harness();
  const { backupId } = await backups.create('alice', ['retail'], deps);
  await backups.process('alice', backupId, deps);
  const record = await backups.get('alice', backupId, deps);
  assert.equal(record.status, 'complete');
  assert.equal(record.phase, 'complete');
  assert.deepEqual(record.progress, { done: 0, total: 0 });
  assert.equal(record.totalBytes, 0);
  assert.equal(record.scannedSandboxes, 1);
  const manifest = JSON.parse((await deps.private.file(`users/alice/backups/${backupId}/manifest.json`).download())[0]);
  assert.deepEqual(manifest.files, []);
});

test('rejects unsafe paths, unsupported restore formats, and unowned backups', async () => {
  for (const path of ['../secret', 'a/../secret', 'a\\secret']) assert.throws(() => drive.pathOf(path), /Invalid path/);
  assert.throws(() => drive.imageType('payload.html', 'text/html'), /Unsupported/);
  assert.throws(() => backups.selectedFiles([], { paths: ['../secret'] }), /Invalid path/);
  const deps = harness();
  const { backupId } = await backups.create('alice', ['retail'], deps);
  await assert.rejects(backups.remove('alice', backupId, deps), { status: 409 });
  await assert.rejects(backups.get('bob', backupId, deps), { status: 404 });
});

test('backup copy failure is recorded and never reported as complete', async () => {
  const deps = harness();
  await deps.active.file('retail/library/a.png').save('a', { contentType: 'image/png' });
  const original = deps.active.file;
  deps.active.file = (path, opts) => {
    const ref = original(path, opts);
    if (path === 'retail/library/a.png' && opts?.generation) ref.copy = async () => { throw new Error('injected copy failure'); };
    return ref;
  };
  const { backupId } = await backups.create('alice', ['retail'], deps);
  await backups.process('alice', backupId, deps);
  const record = await backups.get('alice', backupId, deps);
  assert.equal(record.status, 'failed');
  assert.equal(record.phase, 'failed');
  assert.equal(record.updatedAt, record.completedAt);
  assert.match(record.error, /injected copy failure/);
  assert.equal(deps.active.objects.has('retail/library/a.png'), true);
  await assert.rejects(backups.preview('alice', backupId, {}, deps), { status: 409 });
});

test('backup files paginate without exposing other users and sandbox discovery counts only library images', async () => {
  const deps = harness();
  for (let i = 0; i < 105; i += 1) {
    await deps.active.file(`retail/library/${i === 104 ? 'later/deep/' : ''}${String(i).padStart(3, '0')}.png`).save('x', { contentType: 'image/png' });
  }
  await deps.active.file('retail/library/.aep-library-folder').save('{}');
  await deps.active.file('retail/library/empty/nested/.aep-library-folder').save('{}');
  await deps.active.file('scrape-cache-images/retail/scrape/not-library.png').save('x');
  assert.deepEqual((await backups.sandboxesUsed('retail', deps)).sandboxes, [{ name: 'retail', fileCount: 105 }]);
  assert.deepEqual((await backups.sandboxesUsed('other', deps)).sandboxes, [{ name: 'other', fileCount: 0 }]);
  const { backupId } = await backups.create('alice', ['retail'], deps);
  await backups.process('alice', backupId, deps);
  const first = await backups.files('alice', backupId, null, deps);
  const second = await backups.files('alice', backupId, first.nextCursor, deps);
  assert.ok(first.nextCursor);
  assert.equal(second.nextCursor, null);
  assert.equal(first.items.length + second.items.length, 105);
  assert.ok(first.items.every((item) => item.previewUrl.includes('users/alice/')));
  assert.deepEqual(first.folders, ['retail', 'retail/empty', 'retail/empty/nested', 'retail/later', 'retail/later/deep'],
    'the first page includes empty folders and ancestors of images on later pages');
  assert.deepEqual(second.folders, [], 'folder inventory is sent once, not repeated for each image page');
  assert.ok([...first.items, ...second.items].every(item => !item.relPath.includes('.aep-library-folder')),
    'internal folder markers are not exposed as downloadable image files');
  await assert.rejects(backups.files('bob', backupId, null, deps), { status: 404 });
});

test('restore rejects non-image extensions before overwriting live files', async () => {
  const deps = harness();
  await deps.active.file('retail/library/a.html').save('backup', { contentType: 'text/html' });
  const { backupId } = await backups.create('alice', ['retail'], deps);
  await backups.process('alice', backupId, deps);
  await deps.active.file('retail/library/a.html').save('current', { contentType: 'text/html' });
  await assert.rejects(backups.restore('alice', backupId, {}, {
    ...deps, workspaceSlug: 'retail', acquireSandboxLock: async () => async () => {},
  }), /Unsupported/);
  assert.equal((await deps.active.file('retail/library/a.html').download())[0].toString(), 'current');
});

test('restore never overwrites an existing object when its snapshot fails', async () => {
  const deps = harness();
  await deps.active.file('retail/library/a.png').save('backup', { contentType: 'image/png' });
  const { backupId } = await backups.create('alice', ['retail'], deps);
  await backups.process('alice', backupId, deps);
  await deps.active.file('retail/library/a.png').save('current', { contentType: 'image/png' });
  const original = deps.active.file;
  deps.active.file = (path, opts) => {
    const ref = original(path, opts);
    if (path === 'retail/library/a.png' && opts?.generation) ref.copy = async () => { throw new Error('snapshot failed'); };
    return ref;
  };
  let released = false;
  await assert.rejects(backups.restore('alice', backupId, {}, {
    ...deps, workspaceSlug: 'retail', acquireSandboxLock: async () => async () => { released = true; },
  }), /snapshot failed/);
  assert.equal(released, true);
  assert.equal((await deps.active.file('retail/library/a.png').download())[0].toString(), 'current');
});

test('legacy multi-sandbox backups cannot preview or restore other workspace files', async () => {
  const deps = harness();
  await deps.active.file('retail/library/a.png').save('retail', { contentType: 'image/png' });
  await deps.active.file('other/library/b.png').save('other', { contentType: 'image/png' });
  const { backupId } = await backups.create('alice', ['retail', 'other'], deps);
  await backups.process('alice', backupId, deps);
  const scoped = { ...deps, workspaceSlug: 'retail', acquireSandboxLock: async () => async () => {} };
  await assert.rejects(backups.preview('alice', backupId, {}, scoped), { status: 403 });
  await assert.rejects(backups.restore('alice', backupId, {}, scoped), { status: 403 });
  await assert.rejects(backups.preview('alice', backupId, { paths: ['other/b.png'] }, scoped), { status: 403 });
  assert.equal((await backups.preview('alice', backupId, { paths: ['retail/a.png'] }, scoped)).items.length, 1);
});
