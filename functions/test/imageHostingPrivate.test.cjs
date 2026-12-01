'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { createHash } = require('node:crypto');
const drive = require('../imageHostingDrive');
const backups = require('../imageHostingBackups');
const library = require('../imageHostingLibrary');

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
      orderBy: (field) => { config.order = typeof field === 'string' ? field : '__name__'; return query; },
      startAt: (value) => { config.start = value; return query; },
      endAt: (value) => { config.end = value; return query; },
      startAfter: (value) => { config.after = value; return query; },
      limit: (value) => { config.limit = value; return query; },
      async get() {
        let docs = [...data.keys()].filter((key) => key.startsWith(`${path}/`) && !key.slice(path.length + 1).includes('/')).map(snapshot);
        if (config.field) docs = docs.filter((item) => item.data()[config.field] === config.value);
        const key = (item) => config.order === '__name__' ? item.id : item.data()[config.order];
        if (config.order) docs.sort((a, b) => String(key(a)).localeCompare(String(key(b))));
        if (config.start !== undefined) docs = docs.filter((item) => key(item) >= config.start);
        if (config.end !== undefined) docs = docs.filter((item) => key(item) <= config.end);
        if (config.after !== undefined) docs = docs.filter((item) => key(item) > config.after);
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
      const tx = {
        get: (ref) => ref.get(),
        set: (ref, value, options) => { ref.set(value, options); },
        update: (ref, value) => { ref.update(value); },
      };
      return work(tx);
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
        const contents = Buffer.from(bytes);
        objects.set(path, { contents, metadata: { generation: String(++generation), metageneration: '1', size: String(contents.length),
          contentType: opts.contentType || 'application/octet-stream',
          cacheControl: opts.metadata?.cacheControl,
          contentEncoding: opts.metadata?.contentEncoding,
          contentDisposition: opts.metadata?.contentDisposition,
          contentLanguage: opts.metadata?.contentLanguage,
          md5Hash: createHash('md5').update(contents).digest('base64'),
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
      async download() { if (!objects.has(path)) throw new Error('Missing object'); return [objects.get(path).contents]; },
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
        objects.delete(path);
      },
      async getSignedUrl() { return [`https://private.example/${path}`]; },
    };
  }
  return {
    name, objects, file,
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
