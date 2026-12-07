'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createGmailCredentialStore } = require('../gmailCredentialStore');

function fakeFirestore(records = new Map()) {
  return {
    collection(name) {
      assert.equal(name, 'labGmailCredentials');
      return { doc(id) { return { id, get: async () => snapshot(id) }; } };
    },
    runTransaction: async (run) => run({
      get: async (ref) => snapshot(ref.id),
      set: (ref, value) => records.set(ref.id, value),
    }),
  };
  function snapshot(id) {
    return { exists: records.has(id), data: () => records.get(id) };
  }
}

test('stores encrypted records with revision-checked atomic updates', async () => {
  const store = createGmailCredentialStore(fakeFirestore());
  const id = 'a'.repeat(64);
  const first = { revision: 'A'.repeat(32), ciphertext: 'encrypted' };
  const next = { revision: 'B'.repeat(32), ciphertext: 'other' };
  assert.equal(await store.read(id), null);
  assert.equal(await store.compareAndSwap(id, null, first), true);
  assert.deepEqual(await store.read(id), first);
  assert.equal(await store.compareAndSwap(id, null, next), false);
  assert.equal(await store.compareAndSwap(id, 'A'.repeat(32), next), true);
  assert.equal(await store.compareAndSwap(id, 'A'.repeat(32), first), false);
  assert.deepEqual(await store.read(id), next);
});

test('rejects invalid document paths and revisions before reaching Firestore', async () => {
  const store = createGmailCredentialStore(fakeFirestore());
  await assert.rejects(store.read('../other'), TypeError);
  await assert.rejects(store.compareAndSwap('a'.repeat(64), 'bad', { revision: 'B'.repeat(32) }), TypeError);
});

test('does not overwrite a corrupt existing record as if it were absent', async () => {
  const id = 'a'.repeat(64);
  const store = createGmailCredentialStore(fakeFirestore(new Map([[id, null]])));
  await assert.rejects(store.compareAndSwap(id, null, { revision: 'B'.repeat(32) }));
});
