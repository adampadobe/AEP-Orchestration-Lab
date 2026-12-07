'use strict';

function createGmailCredentialStore(db) {
  if (!db || typeof db.collection !== 'function' || typeof db.runTransaction !== 'function') {
    throw new TypeError('A Firestore database is required for Gmail credential storage.');
  }

  function reference(id) {
    if (typeof id !== 'string' || !/^[a-f0-9]{64}$/.test(id)) {
      throw new TypeError('Invalid Gmail credential record identifier.');
    }
    return db.collection('labGmailCredentials').doc(id);
  }

  async function read(id) {
    const snapshot = await reference(id).get();
    return snapshot.exists ? snapshot.data() : null;
  }

  async function compareAndSwap(id, expectedRevision, record) {
    if ((expectedRevision !== null &&
         (typeof expectedRevision !== 'string' || !/^[A-Za-z0-9_-]{32}$/.test(expectedRevision))) ||
        !record || typeof record !== 'object' ||
        typeof record.revision !== 'string' || !/^[A-Za-z0-9_-]{32}$/.test(record.revision)) {
      throw new TypeError('Invalid Gmail credential update.');
    }
    const ref = reference(id);
    return db.runTransaction(async (tx) => {
      const snapshot = await tx.get(ref);
      const current = snapshot.exists ? snapshot.data() : null;
      if (snapshot.exists && (!current || typeof current.revision !== 'string')) {
        throw new Error('Invalid stored Gmail credential record.');
      }
      if ((snapshot.exists ? current.revision : null) !== expectedRevision) return false;
      tx.set(ref, record);
      return true;
    });
  }

  return { read, compareAndSwap };
}

module.exports = { createGmailCredentialStore };
