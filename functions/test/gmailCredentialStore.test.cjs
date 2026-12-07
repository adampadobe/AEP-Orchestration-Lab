'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createGmailCredentialStore } = require('../gmailCredentialStore');

function fakeFirestore(records = new Map()) {
  let gate = { credentialTransition: { id: 'transition', type: 'connect', phase: 'pending' } };
  return {
    pending() { gate = { credentialTransition: { id: 'transition', type: 'connect', phase: 'pending' } }; },
    collection(name) {
      return { doc(id) { return { id, name, get: async () => snapshot({ id, name }) }; } };
    },
    runTransaction: async (run) => run({
      get: async (ref) => snapshot(ref),
      set: (ref, value) => {
        if (ref.name === 'labGmailSchedules') gate = value;
        else records.set(ref.id, value);
      },
    }),
  };
  function snapshot(ref) {
    if (ref.name === 'labGmailSchedules') return { exists: true, data: () => gate };
    return { exists: records.has(ref.id), data: () => records.get(ref.id) };
  }
}

test('stores encrypted records with revision-checked atomic updates', async () => {
  const db = fakeFirestore();
  const store = createGmailCredentialStore(db, 'owner');
  const id = 'a'.repeat(64);
  const transition = { id: 'transition', evidence: 'connected' };
  const first = { revision: 'A'.repeat(32), ciphertext: 'encrypted' };
  const next = { revision: 'B'.repeat(32), ciphertext: 'other' };
  assert.equal(await store.read(id), null);
  assert.equal(await store.compareAndSwap(id, null, first, transition), true);
  assert.deepEqual(await store.read(id), first);
  db.pending();
  assert.equal(await store.compareAndSwap(id, null, next, transition), false);
  assert.equal(await store.compareAndSwap(id, 'A'.repeat(32), next, transition), true);
  db.pending();
  assert.equal(await store.compareAndSwap(id, 'A'.repeat(32), first, transition), false);
  assert.deepEqual(await store.read(id), next);
});

test('rejects invalid document paths and revisions before reaching Firestore', async () => {
  const store = createGmailCredentialStore(fakeFirestore(), 'owner');
  await assert.rejects(store.read('../other'), TypeError);
  await assert.rejects(store.compareAndSwap('a'.repeat(64), 'bad', { revision: 'B'.repeat(32) }), TypeError);
});

test('does not overwrite a corrupt existing record as if it were absent', async () => {
  const id = 'a'.repeat(64);
  const store = createGmailCredentialStore(fakeFirestore(new Map([[id, null]])), 'owner');
  await assert.rejects(store.compareAndSwap(id, null, { revision: 'B'.repeat(32) }, { id: 'transition', evidence: 'connected' }));
});
