'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createAjoChannelConfigStore } = require('../ajoChannelConfigStore');

test('receipt is scope-bound, single-use and expires without deleting recovery evidence', async () => {
  let record;
  let time = 0;
  const ref = {
    create: async (value) => { record = value; },
    get: async () => ({ exists: !!record, data: () => record }),
    update: async (patch) => Object.assign(record, patch),
  };
  const db = {
    collection: () => ({ doc: () => ref }),
    runTransaction: async (fn) => fn({
      get: () => ref.get(),
      update: (_ref, patch) => Object.assign(record, patch),
    }),
  };
  const store = createAjoChannelConfigStore({ db: () => db, now: () => time, randomId: () => 'id' });
  const scope = { principalUid: 'uid', orgId: 'org', sandbox: 'apalmer' };
  await store.createPreview({ ...scope, confirmationPhrase: 'CONFIRM' }, { name: 'Web' });
  await assert.rejects(() => store.claim('id', { ...scope, principalUid: 'other' }, 'CONFIRM'), /missing, expired/);
  await assert.rejects(() => store.claim('id', scope, 'wrong'), /missing, expired/);
  await store.claim('id', scope, 'CONFIRM');
  await assert.rejects(() => store.claim('id', scope, 'CONFIRM'), /missing, expired/);
  time = 16 * 60 * 1000;
  assert.equal((await store.get('id', scope)).state, 'submission_started');
  await store.createPreview({ ...scope, confirmationPhrase: 'CONFIRM' }, { name: 'Web' });
  time += 16 * 60 * 1000;
  await assert.rejects(() => store.claim('id', scope, 'CONFIRM'), /missing, expired/);
  assert.equal((await store.get('id', scope)).state, 'preview');
  await assert.rejects(() => store.get('id', { ...scope, sandbox: 'other' }), /not found/);
});
