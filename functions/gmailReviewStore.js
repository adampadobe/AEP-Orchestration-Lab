'use strict';

const { createCipheriv, createDecipheriv, createHmac, randomBytes } = require('node:crypto');

const COLLECTION = 'labGmailReviewSessions';
const MAX_BYTES = 512 * 1024;
const fail = (code) => Object.assign(new Error('Gmail review session unavailable.'), { code });
const opaqueId = () => randomBytes(32).toString('base64url');

function validIdentity(value) {
  return typeof value === 'string' && value.length > 0 && value.length <= 256;
}

function validateIdentity({ reviewId, ownerId, accountId }) {
  if (!validIdentity(ownerId) || !validIdentity(accountId) ||
      typeof reviewId !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(reviewId)) {
    throw fail('GMAIL_REVIEW_INVALID_REQUEST');
  }
}

// A failed or interrupted consumer retains its lock until session expiry.
// No external call is made inside a retried Firestore transaction.
function createGmailReviewStore({ db, key, now = Date.now }) {
  if (!db || typeof db.collection !== 'function' || typeof db.runTransaction !== 'function' ||
      !Buffer.isBuffer(key) || key.length !== 32 || typeof now !== 'function') {
    throw new TypeError('Gmail review requires Firestore and a 32-byte server-only key.');
  }
  const secret = Buffer.from(key);
  const reference = (reviewId) => db.collection(COLLECTION).doc(reviewId);
  const hash = (kind, value) => createHmac('sha256', secret).update(`gmail-review:${kind}\0`).update(value).digest('hex');
  const transact = async (work) => {
    try {
      return await db.runTransaction(work);
    } catch (error) {
      const codes = ['GMAIL_REVIEW_INVALID_REQUEST', 'GMAIL_REVIEW_EXPIRED', 'GMAIL_REVIEW_BUSY',
        'GMAIL_REVIEW_INVALID_STATE', 'GMAIL_REVIEW_LIMIT_EXCEEDED'];
      throw fail(codes.includes(error?.code) ? error.code : 'GMAIL_REVIEW_STORE_FAILED');
    }
  };
  const binding = ({ reviewId, ownerId, accountId }, expiresAt) =>
    JSON.stringify([reviewId, hash('owner', ownerId), hash('subject', accountId), expiresAt]);

  function encrypt(identity, session) {
    const visit = (value) => {
      if (!value || typeof value !== 'object') return;
      for (const [key, nested] of Object.entries(value)) {
        if (/^(?:access_?token|refresh_?token|id_?token|client_?secret|authorization)$/i.test(key)) {
          throw fail('GMAIL_REVIEW_INVALID_STATE');
        }
        visit(nested);
      }
    };
    visit(session);
    const json = JSON.stringify(session);
    if (Buffer.byteLength(json) > MAX_BYTES) throw fail('GMAIL_REVIEW_LIMIT_EXCEEDED');
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', secret, iv);
    cipher.setAAD(Buffer.from(binding(identity, session.expiresAt)));
    const ciphertext = Buffer.concat([cipher.update(json, 'utf8'), cipher.final()]);
    return { iv: iv.toString('base64'), ciphertext: ciphertext.toString('base64'), tag: cipher.getAuthTag().toString('base64') };
  }
  function decrypt(identity, record) {
    try {
      const expiry = record.expiresAt instanceof Date ? record.expiresAt.getTime() : record.expiresAt.toMillis();
      const decipher = createDecipheriv('aes-256-gcm', secret, Buffer.from(record.iv, 'base64'));
      decipher.setAAD(Buffer.from(binding(identity, expiry)));
      decipher.setAuthTag(Buffer.from(record.tag, 'base64'));
      const session = JSON.parse(Buffer.concat([
        decipher.update(Buffer.from(record.ciphertext, 'base64')), decipher.final(),
      ]).toString('utf8'));
      if (session.id !== identity.reviewId || session.ownerId !== identity.ownerId ||
          session.accountId !== identity.accountId || session.expiresAt !== expiry) throw new Error('binding');
      return session;
    } catch {
      throw fail('GMAIL_REVIEW_INVALID_STATE');
    }
  }
  async function create(session) {
    const identity = { reviewId: session.id, ownerId: session.ownerId, accountId: session.accountId };
    validateIdentity(identity);
    if (!Number.isSafeInteger(session.expiresAt) || session.expiresAt <= now()) throw fail('GMAIL_REVIEW_EXPIRED');
    const record = {
      owner: hash('owner', identity.ownerId), subject: hash('subject', identity.accountId),
      expiresAt: new Date(session.expiresAt), lock: null, ...encrypt(identity, session),
    };
    await transact(async (tx) => {
      const ref = reference(identity.reviewId);
      if ((await tx.get(ref)).exists) throw fail('GMAIL_REVIEW_INVALID_REQUEST');
      tx.create(ref, record);
    });
  }
  async function run(identity, work) {
    validateIdentity(identity);
    if (typeof work !== 'function') throw fail('GMAIL_REVIEW_INVALID_REQUEST');
    const ref = reference(identity.reviewId);
    const lock = opaqueId();
    const session = await transact(async (tx) => {
      const snap = await tx.get(ref);
      const record = snap.data();
      if (!snap.exists || !record || record.owner !== hash('owner', identity.ownerId) ||
          record.subject !== hash('subject', identity.accountId)) throw fail('GMAIL_REVIEW_EXPIRED');
      const state = decrypt(identity, record);
      if (now() >= state.expiresAt) {
        tx.delete(ref);
        return null;
      }
      if (record.lock) throw fail('GMAIL_REVIEW_BUSY');
      tx.update(ref, { lock });
      return state;
    });
    if (!session) throw fail('GMAIL_REVIEW_EXPIRED');
    const original = structuredClone(session);
    let result;
    let error;
    try {
      result = await work(session);
    } catch (caught) {
      error = caught;
    }
    // Invalid input is rejected before the callback changes state or performs I/O.
    const retain = !error || ['GMAIL_REVIEW_INVALID_REQUEST', 'GMAIL_REVIEW_INVALID_RESPONSE'].includes(error.code);
    await transact(async (tx) => {
      const snapshot = await tx.get(ref);
      const record = snapshot.data();
      if (!snapshot.exists || !record || record.lock !== lock) throw fail('GMAIL_REVIEW_EXPIRED');
      if (!retain || session.destroyed || now() >= session.expiresAt) {
        tx.delete(ref);
        if (!error && !session.destroyed) error = fail('GMAIL_REVIEW_EXPIRED');
      } else {
        tx.update(ref, { lock: null, ...encrypt(identity, error ? original : session) });
      }
    });
    if (error) throw error;
    return result;
  }
  return { create, run };
}

// Explicit test-only adapter; production must inject createGmailReviewStore.
function createMemoryGmailReviewStore({ now = Date.now } = {}) {
  const records = new Map();
  async function create(session) {
    const identity = { reviewId: session.id, ownerId: session.ownerId, accountId: session.accountId };
    validateIdentity(identity);
    if (records.has(session.id)) throw fail('GMAIL_REVIEW_INVALID_REQUEST');
    records.set(session.id, { state: structuredClone(session), locked: false });
    const timer = setTimeout(() => records.delete(session.id), Math.max(0, session.expiresAt - now()));
    timer.unref();
  }
  async function run(identity, work) {
    validateIdentity(identity);
    const record = records.get(identity.reviewId);
    if (!record || record.state.ownerId !== identity.ownerId || record.state.accountId !== identity.accountId ||
        now() >= record.state.expiresAt) throw fail('GMAIL_REVIEW_EXPIRED');
    if (record.locked) throw fail('GMAIL_REVIEW_BUSY');
    record.locked = true;
    const session = structuredClone(record.state);
    try {
      const result = await work(session);
      if (session.destroyed || now() >= session.expiresAt) {
        records.delete(identity.reviewId);
        if (!session.destroyed) throw fail('GMAIL_REVIEW_EXPIRED');
      } else {
        record.state = session;
        record.locked = false;
      }
      return result;
    } catch (error) {
      if (['GMAIL_REVIEW_INVALID_REQUEST', 'GMAIL_REVIEW_INVALID_RESPONSE'].includes(error.code)) record.locked = false;
      else records.delete(identity.reviewId);
      throw error;
    }
  }
  return { create, run };
}

module.exports = { createGmailReviewStore, createMemoryGmailReviewStore };
