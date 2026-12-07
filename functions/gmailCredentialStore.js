'use strict';

const { createHash } = require('node:crypto');

function createGmailCredentialStore(db, ownerId) {
  if (!db || typeof db.collection !== 'function' || typeof db.runTransaction !== 'function' ||
      typeof ownerId !== 'string' || !ownerId || ownerId.length > 256) {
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

  const schedule = () => db.collection('labGmailSchedules')
    .doc(createHash('sha256').update(ownerId).digest('hex'));

  async function compareAndSwap(id, expectedRevision, record, transition) {
    if ((expectedRevision !== null &&
         (typeof expectedRevision !== 'string' || !/^[A-Za-z0-9_-]{32}$/.test(expectedRevision))) ||
        !record || typeof record !== 'object' ||
        typeof record.revision !== 'string' || !/^[A-Za-z0-9_-]{32}$/.test(record.revision)) {
      throw new TypeError('Invalid Gmail credential update.');
    }
    const ref = reference(id);
    return db.runTransaction(async (tx) => {
      const snapshot = await tx.get(ref);
      if (!transition || typeof transition.id !== 'string') throw new Error('Credential transition required.');
      const scheduleSnapshot = await tx.get(schedule());
      const gate = scheduleSnapshot.data()?.credentialTransition;
      const evidence = {
        connect: ['connected'], invalid_grant: ['reconnect_needed'],
        disconnect: ['revoked', 'no_token', 'revocation_unknown'],
      };
      if (!gate || gate.id !== transition.id || gate.phase !== 'pending' ||
          !evidence[gate.type]?.includes(transition.evidence) ||
          (gate.type === 'invalid_grant' && gate.credentialRevision !== expectedRevision)) {
        throw new Error('Credential transition lost.');
      }
      const current = snapshot.exists ? snapshot.data() : null;
      if (snapshot.exists && (!current || typeof current.revision !== 'string')) {
        throw new Error('Invalid stored Gmail credential record.');
      }
      if ((snapshot.exists ? current.revision : null) !== expectedRevision) return false;
      tx.set(ref, record);
      const state = scheduleSnapshot.data();
      tx.set(schedule(), { ...state, credentialTransition: {
        ...state.credentialTransition, phase: 'committed',
        evidence: transition.evidence, credentialRevision: record.revision,
      } });
      return true;
    });
  }

  async function reconcile(id, verifiedRecord, credentialState, pendingReplacement) {
    const ref = reference(id);
    return db.runTransaction(async (tx) => {
      const [credential, scheduleSnapshot] = await Promise.all([tx.get(ref), tx.get(schedule())]);
      const state = scheduleSnapshot.data();
      const gate = state?.credentialTransition;
      const currentMatches = verifiedRecord
        ? credential.exists && JSON.stringify(credential.data()) === JSON.stringify(verifiedRecord)
        : !credential.exists;
      const committed = gate?.phase === 'committed' && verifiedRecord &&
        ((gate.type === 'connect' && gate.evidence === 'connected' && credentialState === 'connected') ||
         (gate.type === 'invalid_grant' && gate.evidence === 'reconnect_needed' && credentialState === 'reconnect_needed') ||
         (gate.type === 'disconnect' && ['revoked', 'no_token'].includes(gate.evidence) && credentialState === 'disconnected')) &&
        gate.credentialRevision === verifiedRecord.revision;
      const pending = gate?.phase === 'pending' && pendingReplacement &&
        ((gate.type === 'connect') ||
         (gate.type === 'invalid_grant' && verifiedRecord && credentialState === 'connected' &&
          gate.credentialRevision === verifiedRecord.revision));
      if ((!committed && !pending) || !currentMatches || typeof gate.id !== 'string' ||
          !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(gate.id) ||
          !Number.isSafeInteger(state.revision) || state.revision < 0 ||
          !state.config || typeof state.config !== 'object' || Array.isArray(state.config)) {
        throw Object.assign(new Error('Recovery unavailable.'), { code: 'GMAIL_CREDENTIAL_RECOVERY_UNAVAILABLE' });
      }
      if (pending) {
        const replacement = gate.type === 'invalid_grant' ? pendingReplacement.reconnect : pendingReplacement.connect;
        if (!replacement || typeof replacement.revision !== 'string' ||
            !/^[A-Za-z0-9_-]{32}$/.test(replacement.revision) ||
            replacement.revision === verifiedRecord?.revision) {
          throw Object.assign(new Error('Recovery unavailable.'), { code: 'GMAIL_CREDENTIAL_RECOVERY_UNAVAILABLE' });
        }
        tx.set(ref, replacement);
      }
      tx.set(schedule(), { ...state, config: { ...state.config, enabled: false },
        revision: state.revision + 1, previewRevision: null, credentialTransition: null });
      return { status: 'reconciled', enabled: false };
    });
  }

  return { read, compareAndSwap, reconcile, transactionReference: reference };
}

module.exports = { createGmailCredentialStore };
