'use strict';

const crypto = require('node:crypto');
const admin = require('firebase-admin');

const GRANTS_COLLECTION = 'sandboxAccessGrants';
const REQUESTS_COLLECTION = 'sandboxAccessRequests';
const REQUEST_TTL_MS = 14 * 24 * 60 * 60 * 1000;
const NOTIFICATION_RETRY_MS = 5 * 60 * 1000;
const SANDBOX_PATTERN = /^[a-z0-9][a-z0-9_-]{0,47}$/;

function normalizeSandboxName(value) {
  const sandbox = String(value || '').trim().toLowerCase();
  return SANDBOX_PATTERN.test(sandbox) ? sandbox : '';
}

function requestDocumentId(uid, sandbox) {
  return crypto.createHash('sha256').update(`${uid}\0${sandbox}`, 'utf8').digest('hex');
}

function grantDocumentId(uid) {
  const userId = String(uid || '').trim().slice(0, 128);
  return crypto.createHash('sha256').update(userId, 'utf8').digest('hex');
}

function tokenHash(token) {
  return crypto.createHash('sha256').update(String(token || ''), 'utf8').digest('hex');
}

function constantTimeEqual(a, b) {
  const left = Buffer.from(String(a || ''), 'utf8');
  const right = Buffer.from(String(b || ''), 'utf8');
  return left.length === right.length && crypto.timingSafeEqual(left, right);
}

function timestampMillis(value) {
  if (value && typeof value.toMillis === 'function') return value.toMillis();
  if (value instanceof Date) return value.getTime();
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function createSandboxAccessService({
  firestore,
  fieldValue,
  now = () => Date.now(),
  generateToken = () => crypto.randomBytes(32).toString('hex'),
}) {
  if (!firestore || !fieldValue) throw new Error('Firestore and FieldValue are required.');

  function grantRef(uid) {
    return firestore.collection(GRANTS_COLLECTION).doc(grantDocumentId(uid));
  }

  function requestRef(uid, sandbox) {
    return firestore.collection(REQUESTS_COLLECTION).doc(requestDocumentId(uid, sandbox));
  }

  function validateIdentity(uid, sandbox) {
    const userId = String(uid || '').trim().slice(0, 128);
    const name = normalizeSandboxName(sandbox);
    if (!userId) throw Object.assign(new Error('uid is required'), { status: 400 });
    if (!name) throw Object.assign(new Error('A valid sandbox name is required.'), { status: 400 });
    return { uid: userId, sandbox: name };
  }

  async function getGrantedSandboxes(uid) {
    const userId = String(uid || '').trim().slice(0, 128);
    if (!userId) return [];
    const snapshot = await grantRef(userId).get();
    const grant = snapshot.exists ? snapshot.data() || {} : {};
    return grant.uid === userId && grant.status === 'active' && normalizeSandboxName(grant.sandbox)
      ? [normalizeSandboxName(grant.sandbox)]
      : [];
  }

  async function hasGrant(uid, sandbox) {
    const identity = validateIdentity(uid, sandbox);
    const snapshot = await grantRef(identity.uid).get();
    const grant = snapshot.exists ? snapshot.data() || {} : {};
    return grant.uid === identity.uid
      && grant.sandbox === identity.sandbox
      && grant.status === 'active';
  }

  async function getRequestStatus(uid, sandbox) {
    const identity = validateIdentity(uid, sandbox);
    const snapshot = await requestRef(identity.uid, identity.sandbox).get();
    if (!snapshot.exists) return null;
    const request = snapshot.data() || {};
    if (request.status === 'pending' && request.notificationStatus === 'failed') {
      return { sandbox: identity.sandbox, status: 'notification_failed', requestedAt: request.requestedAt || null };
    }
    if (request.status === 'pending' && timestampMillis(request.expiresAt) <= now()) {
      return { sandbox: identity.sandbox, status: 'expired' };
    }
    return {
      sandbox: identity.sandbox,
      status: String(request.status || 'unknown'),
      requestedAt: request.requestedAt || null,
    };
  }

  async function listRequests(uid) {
    const userId = String(uid || '').trim().slice(0, 128);
    if (!userId) return [];
    const snapshot = await firestore.collection(REQUESTS_COLLECTION)
      .where('uid', '==', userId)
      .get();
    return snapshot.docs
      .map((doc) => {
        const request = doc.data() || {};
        let status = String(request.status || 'unknown');
        if (status === 'pending' && request.notificationStatus === 'failed') status = 'notification_failed';
        if (status === 'pending' && timestampMillis(request.expiresAt) <= now()) status = 'expired';
        return {
          sandbox: normalizeSandboxName(request.sandbox),
          status,
          requestedAt: request.requestedAt || null,
        };
      })
      .filter((request) => request.sandbox)
      .sort((a, b) => a.sandbox.localeCompare(b.sandbox));
  }

  async function requestGrant({ uid, email, sandbox }) {
    const identity = validateIdentity(uid, sandbox);
    const userEmail = String(email || '').trim().toLowerCase().slice(0, 160);
    const grant = grantRef(identity.uid);
    const request = requestRef(identity.uid, identity.sandbox);
    const token = generateToken();
    const id = request.id;
    const expiresAt = new Date(now() + REQUEST_TTL_MS);
    let result;

    await firestore.runTransaction(async (transaction) => {
      const grantSnapshot = await transaction.get(grant);
      const requestSnapshot = await transaction.get(request);
      const currentGrant = grantSnapshot.exists ? grantSnapshot.data() || {} : {};
      if (currentGrant.uid === identity.uid
        && currentGrant.status === 'active') {
        result = currentGrant.sandbox === identity.sandbox
          ? { status: 'granted', sandbox: identity.sandbox }
          : { status: 'other_grant_active', sandbox: normalizeSandboxName(currentGrant.sandbox) };
        return;
      }

      const pendingRequestId = String(currentGrant.pendingRequestId || '');
      if (pendingRequestId && pendingRequestId !== id) {
        const pendingRef = firestore.collection(REQUESTS_COLLECTION).doc(pendingRequestId);
        const pendingSnapshot = await transaction.get(pendingRef);
        const pendingRequest = pendingSnapshot.exists ? pendingSnapshot.data() || {} : {};
        if (pendingRequest.status === 'pending'
          && pendingRequest.notificationStatus !== 'failed'
          && timestampMillis(pendingRequest.expiresAt) > now()) {
          result = {
            status: 'other_request_pending',
            sandbox: normalizeSandboxName(pendingRequest.sandbox),
          };
          return;
        }
      }

      const currentRequest = requestSnapshot.exists ? requestSnapshot.data() || {} : {};
      const requestAgeMs = now() - timestampMillis(currentRequest.createdAt);
      if (currentRequest.status === 'pending'
        && timestampMillis(currentRequest.expiresAt) > now()
        && currentRequest.notificationStatus === 'sent') {
        result = { status: 'pending', sandbox: identity.sandbox };
        return;
      }
      if (currentRequest.status === 'pending'
        && timestampMillis(currentRequest.expiresAt) > now()
        && currentRequest.notificationStatus === 'sending'
        && requestAgeMs >= 0
        && requestAgeMs < NOTIFICATION_RETRY_MS) {
        result = { status: 'pending', sandbox: identity.sandbox };
        return;
      }

      transaction.set(grant, {
        uid: identity.uid,
        pendingRequestId: id,
        pendingSandbox: identity.sandbox,
      }, { merge: true });
      transaction.set(request, {
        requestId: id,
        uid: identity.uid,
        email: userEmail,
        sandbox: identity.sandbox,
        status: 'pending',
        notificationStatus: 'sending',
        requestedAt: fieldValue.serverTimestamp(),
        createdAt: new Date(now()),
        expiresAt,
        tokenHash: tokenHash(token),
      });
      result = { status: 'created', requestId: id, token, sandbox: identity.sandbox };
    });

    return result;
  }

  async function markNotificationSent(requestId, token) {
    const id = String(requestId || '').trim();
    if (!id) return;
    const ref = firestore.collection(REQUESTS_COLLECTION).doc(id);
    await firestore.runTransaction(async (transaction) => {
      const snapshot = await transaction.get(ref);
      if (!snapshot.exists) return;
      const data = snapshot.data() || {};
      if (data.status !== 'pending' || !constantTimeEqual(data.tokenHash, tokenHash(token))) return;
      transaction.set(ref, {
        notificationStatus: 'sent',
        notificationSentAt: fieldValue.serverTimestamp(),
      }, { merge: true });
    });
  }

  async function markNotificationFailed(requestId, token) {
    const id = String(requestId || '').trim();
    if (!id) return;
    const ref = firestore.collection(REQUESTS_COLLECTION).doc(id);
    await firestore.runTransaction(async (transaction) => {
      const snapshot = await transaction.get(ref);
      if (!snapshot.exists) return;
      const data = snapshot.data() || {};
      if (data.status !== 'pending' || !constantTimeEqual(data.tokenHash, tokenHash(token))) return;
      transaction.set(ref, {
        notificationStatus: 'failed',
        updatedAt: fieldValue.serverTimestamp(),
      }, { merge: true });
    });
  }

  async function getApprovalRequest({ requestId, token }) {
    const id = String(requestId || '').trim();
    const providedToken = String(token || '').trim();
    if (!/^[a-f0-9]{64}$/i.test(id) || !/^[a-f0-9]{64}$/i.test(providedToken)) {
      throw Object.assign(new Error('A valid request link is required.'), { status: 400 });
    }
    const snapshot = await firestore.collection(REQUESTS_COLLECTION).doc(id).get();
    if (!snapshot.exists) {
      throw Object.assign(new Error('Sandbox access request not found.'), { status: 404 });
    }
    const data = snapshot.data() || {};
    if (data.status !== 'pending') {
      throw Object.assign(new Error('Sandbox access request is no longer pending.'), { status: 409 });
    }
    if (timestampMillis(data.expiresAt) <= now()) {
      throw Object.assign(new Error('Sandbox access request expired.'), { status: 410 });
    }
    if (!constantTimeEqual(data.tokenHash, tokenHash(providedToken))) {
      throw Object.assign(new Error('Invalid sandbox access approval link.'), { status: 403 });
    }
    const identity = validateIdentity(data.uid, data.sandbox);
    return {
      requestId: id,
      uid: identity.uid,
      email: String(data.email || '').trim().toLowerCase().slice(0, 160),
      sandbox: identity.sandbox,
      expiresAt: data.expiresAt,
    };
  }

  async function approveRequest({ requestId, token }) {
    const id = String(requestId || '').trim();
    const providedToken = String(token || '').trim();
    if (!/^[a-f0-9]{64}$/i.test(id) || !/^[a-f0-9]{64}$/i.test(providedToken)) {
      throw Object.assign(new Error('A valid request link is required.'), { status: 400 });
    }
    const request = firestore.collection(REQUESTS_COLLECTION).doc(id);
    let approvedSandbox = '';
    let resultStatus = '';
    let approvalError = null;

    await firestore.runTransaction(async (transaction) => {
      const requestSnapshot = await transaction.get(request);
      if (!requestSnapshot.exists) {
        approvalError = Object.assign(new Error('Sandbox access request not found.'), { status: 404 });
        return;
      }
      const data = requestSnapshot.data() || {};
      if (data.status !== 'pending') {
        approvalError = Object.assign(new Error('Sandbox access request is no longer pending.'), { status: 409 });
        return;
      }
      const identity = validateIdentity(data.uid, data.sandbox);
      const grant = grantRef(identity.uid);
      const grantSnapshot = await transaction.get(grant);
      const currentGrant = grantSnapshot.exists ? grantSnapshot.data() || {} : {};
      if (timestampMillis(data.expiresAt) <= now()) {
        transaction.set(request, {
          status: 'expired',
          tokenHash: fieldValue.delete(),
          expiresAt: fieldValue.delete(),
          updatedAt: fieldValue.serverTimestamp(),
        }, { merge: true });
        if (currentGrant.pendingRequestId === id) {
          transaction.set(grant, {
            pendingRequestId: fieldValue.delete(),
            pendingSandbox: fieldValue.delete(),
          }, { merge: true });
        }
        approvalError = Object.assign(new Error('Sandbox access request expired. Ask the user to request access again.'), { status: 410 });
        return;
      }
      if (!constantTimeEqual(data.tokenHash, tokenHash(providedToken))) {
        approvalError = Object.assign(new Error('Invalid sandbox access approval link.'), { status: 403 });
        return;
      }

      if (currentGrant.uid === identity.uid
        && currentGrant.status === 'active'
        && currentGrant.sandbox !== identity.sandbox) {
        approvalError = Object.assign(
          new Error(`This user already has an active grant for sandbox "${normalizeSandboxName(currentGrant.sandbox)}". Revoke it before granting another sandbox.`),
          { status: 409 },
        );
        return;
      }
      if (currentGrant.pendingRequestId && currentGrant.pendingRequestId !== id) {
        approvalError = Object.assign(new Error('A newer sandbox access request is pending. This approval link can no longer be used.'), { status: 409 });
        return;
      }
      transaction.set(grant, {
        uid: identity.uid,
        email: String(data.email || '').trim().toLowerCase().slice(0, 160),
        sandbox: identity.sandbox,
        status: 'active',
        grantedAt: fieldValue.serverTimestamp(),
        grantRequestId: id,
        grantSource: 'admin_email_approval',
        pendingRequestId: fieldValue.delete(),
        pendingSandbox: fieldValue.delete(),
      }, { merge: true });
      transaction.set(request, {
        status: 'approved',
        approvedAt: fieldValue.serverTimestamp(),
        tokenHash: fieldValue.delete(),
        expiresAt: fieldValue.delete(),
      }, { merge: true });
      approvedSandbox = identity.sandbox;
      resultStatus = 'approved';
    });

    if (approvalError) throw approvalError;
    return { status: resultStatus, sandbox: approvedSandbox };
  }

  async function revokeGrant({ uid, sandbox, revokedBy }) {
    const identity = validateIdentity(uid, sandbox);
    const ref = grantRef(identity.uid);
    const snapshot = await ref.get();
    const grant = snapshot.exists ? snapshot.data() || {} : {};
    if (grant.uid !== identity.uid
      || grant.sandbox !== identity.sandbox
      || grant.status !== 'active') {
      return { status: 'not_found', sandbox: identity.sandbox };
    }
    await ref.set({
      status: 'revoked',
      revokedAt: fieldValue.serverTimestamp(),
      revokedBy: String(revokedBy || '').trim().slice(0, 160) || 'operator',
    }, { merge: true });
    return { status: 'revoked', sandbox: identity.sandbox };
  }

  return {
    getGrantedSandboxes,
    hasGrant,
    getRequestStatus,
    listRequests,
    requestGrant,
    markNotificationSent,
    markNotificationFailed,
    getApprovalRequest,
    approveRequest,
    revokeGrant,
  };
}

let defaultService;
function getDefaultService() {
  if (!defaultService) {
    if (!admin.apps.length) admin.initializeApp();
    defaultService = createSandboxAccessService({
      firestore: admin.firestore(),
      fieldValue: admin.firestore.FieldValue,
    });
  }
  return defaultService;
}

module.exports = {
  GRANTS_COLLECTION,
  REQUESTS_COLLECTION,
  normalizeSandboxName,
  requestDocumentId,
  createSandboxAccessService,
  getGrantedSandboxes: (...args) => getDefaultService().getGrantedSandboxes(...args),
  hasGrant: (...args) => getDefaultService().hasGrant(...args),
  getRequestStatus: (...args) => getDefaultService().getRequestStatus(...args),
  listRequests: (...args) => getDefaultService().listRequests(...args),
  requestGrant: (...args) => getDefaultService().requestGrant(...args),
  markNotificationSent: (...args) => getDefaultService().markNotificationSent(...args),
  markNotificationFailed: (...args) => getDefaultService().markNotificationFailed(...args),
  getApprovalRequest: (...args) => getDefaultService().getApprovalRequest(...args),
  approveRequest: (...args) => getDefaultService().approveRequest(...args),
  revokeGrant: (...args) => getDefaultService().revokeGrant(...args),
};
