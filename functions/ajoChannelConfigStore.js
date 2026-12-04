'use strict';

const admin = require('firebase-admin');
const { randomUUID } = require('node:crypto');

const TTL_MS = 15 * 60 * 1000;

function getDb() {
  if (!admin.apps.length) admin.initializeApp();
  return admin.firestore();
}

function createAjoChannelConfigStore({ db = getDb, now = Date.now, randomId = randomUUID, collection = 'ajoChannelConfigOperations' } = {}) {
  const ref = (id) => db().collection(collection).doc(id);
  const matches = (record, scope) => Object.entries(scope).every(([key, value]) => record[key] === value);

  async function createPreview(scope, payload) {
    const id = randomId();
    const expiresAtMs = now() + TTL_MS;
    await ref(id).create({
      ...scope, payload, state: 'preview', expiresAtMs,
      createdAt: admin.firestore.Timestamp.fromMillis(now()),
    });
    return { operation_id: id, expires_at: new Date(expiresAtMs).toISOString() };
  }

  async function get(id, scope) {
    const snap = await ref(id).get();
    const record = snap.exists ? snap.data() : null;
    if (!record || !matches(record, scope)) {
      throw Object.assign(new Error('Operation not found in this principal, organisation and sandbox scope.'), { status: 404 });
    }
    return record;
  }

  async function claim(id, scope, phrase) {
    const target = ref(id);
    return db().runTransaction(async (tx) => {
      const snap = await tx.get(target);
      const record = snap.exists ? snap.data() : null;
      if (!record || !matches(record, scope) || record.state !== 'preview'
          || !Number.isFinite(record.expiresAtMs) || record.expiresAtMs <= now()
          || record.confirmationPhrase !== phrase) {
        throw Object.assign(new Error('Preview is missing, expired, used, or does not match the confirmation.'), { status: 409 });
      }
      tx.update(target, { state: 'submission_started', startedAt: admin.firestore.Timestamp.fromMillis(now()) });
      return record;
    });
  }

  async function update(id, patch) {
    await ref(id).update({ ...patch, updatedAt: admin.firestore.Timestamp.fromMillis(now()) });
  }

  return { createPreview, get, claim, update };
}

module.exports = { createAjoChannelConfigStore, ...createAjoChannelConfigStore() };
