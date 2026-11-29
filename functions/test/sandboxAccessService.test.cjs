'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const {
  createSandboxAccessService,
  GRANTS_COLLECTION,
  REQUESTS_COLLECTION,
} = require('../sandboxAccessService');

const DELETE_VALUE = Symbol('delete');

function createFirestoreHarness() {
  const collections = new Map();
  const fieldValue = {
    serverTimestamp: () => new Date(),
    delete: () => DELETE_VALUE,
  };

  function getCollection(name) {
    if (!collections.has(name)) collections.set(name, new Map());
    return collections.get(name);
  }

  function snapshotFor(ref) {
    const data = getCollection(ref.collectionName).get(ref.id);
    return {
      exists: !!data,
      data: () => data && { ...data },
    };
  }

  function applySet(ref, values, options) {
    const collection = getCollection(ref.collectionName);
    const current = options && options.merge ? { ...(collection.get(ref.id) || {}) } : {};
    for (const [key, value] of Object.entries(values)) {
      if (value === DELETE_VALUE) delete current[key];
      else current[key] = value;
    }
    collection.set(ref.id, current);
  }

  const firestore = {
    collection(name) {
      return {
        doc(id) {
          const ref = {
            collectionName: name,
            id,
            get: async () => snapshotFor(ref),
            set: async (values, options) => applySet(ref, values, options),
          };
          return ref;
        },
        where(field, operator, value) {
          assert.equal(operator, '==');
          return {
            get: async () => ({
              docs: [...getCollection(name).entries()]
                .filter(([, data]) => data[field] === value)
                .map(([id, data]) => ({ id, data: () => ({ ...data }) })),
            }),
          };
        },
      };
    },
    async runTransaction(callback) {
      const writes = [];
      const transaction = {
        get: async (ref) => snapshotFor(ref),
        set: (ref, values, options) => writes.push({ ref, values, options }),
      };
      const result = await callback(transaction);
      writes.forEach(({ ref, values, options }) => applySet(ref, values, options));
      return result;
    },
  };

  return { firestore, fieldValue, collections };
}

function createService(options = {}) {
  const harness = createFirestoreHarness();
  let now = options.now || Date.now();
  let tokenCounter = 0;
  const service = createSandboxAccessService({
    firestore: harness.firestore,
    fieldValue: harness.fieldValue,
    now: () => now,
    generateToken: () => `a${String(++tokenCounter).padStart(63, '0')}`,
  });
  return {
    ...harness,
    service,
    advance: (milliseconds) => { now += milliseconds; },
  };
}

describe('sandboxAccessService', () => {
  it('creates a scoped request without storing the approval token and deduplicates pending requests', async () => {
    const { service, collections } = createService();
    const request = await service.requestGrant({
      uid: 'user-1',
      email: 'person@adobe.com',
      sandbox: 'Demo-Sandbox',
    });

    assert.equal(request.status, 'created');
    assert.equal(request.sandbox, 'demo-sandbox');
    const stored = collections.get(REQUESTS_COLLECTION).get(request.requestId);
    assert.equal(stored.token, undefined);
    assert.match(stored.tokenHash, /^[a-f0-9]{64}$/);
    assert.equal((await service.requestGrant({
      uid: 'user-1',
      email: 'person@adobe.com',
      sandbox: 'demo-sandbox',
    })).status, 'pending');
    assert.deepEqual(await service.getGrantedSandboxes('user-1'), []);
  });

  it('hashes Firebase UIDs before using them as Firestore document IDs', async () => {
    const { service, collections } = createService();
    const uid = 'external/provider:user';
    const request = await service.requestGrant({
      uid,
      email: 'person@adobe.com',
      sandbox: 'dev',
    });

    await service.approveRequest({ requestId: request.requestId, token: request.token });
    const grantId = collections.get(GRANTS_COLLECTION).keys().next().value;
    assert.match(grantId, /^[a-f0-9]{64}$/);
    assert.equal(await service.hasGrant(uid, 'dev'), true);
  });

  it('approves only the request token and grants exactly the requested sandbox', async () => {
    const { service, collections } = createService();
    const request = await service.requestGrant({
      uid: 'user-2',
      email: 'person@adobe.com',
      sandbox: 'retail',
    });
    await service.markNotificationSent(request.requestId, request.token);

    await assert.rejects(
      service.getApprovalRequest({ requestId: request.requestId, token: 'b'.repeat(64) }),
      { status: 403 },
    );
    const approvalDetails = await service.getApprovalRequest({
      requestId: request.requestId,
      token: request.token,
    });
    assert.equal(approvalDetails.email, 'person@adobe.com');

    assert.deepEqual(
      await service.approveRequest({ requestId: request.requestId, token: request.token }),
      { status: 'approved', sandbox: 'retail' },
    );
    assert.equal(await service.hasGrant('user-2', 'retail'), true);
    assert.equal(await service.hasGrant('user-2', 'other'), false);
    assert.deepEqual(await service.getGrantedSandboxes('user-2'), ['retail']);
    assert.equal(collections.get(GRANTS_COLLECTION).size, 1);
    await assert.rejects(
      service.approveRequest({ requestId: request.requestId, token: request.token }),
      { status: 409 },
    );
  });

  it('persists expiry and allows a failed notification to be retried with a fresh token', async () => {
    const { service, advance, collections } = createService();
    const request = await service.requestGrant({
      uid: 'user-3',
      email: 'person@adobe.com',
      sandbox: 'dev',
    });
    await service.markNotificationFailed(request.requestId, request.token);
    const retried = await service.requestGrant({
      uid: 'user-3',
      email: 'person@adobe.com',
      sandbox: 'dev',
    });
    assert.equal(retried.status, 'created');
    assert.notEqual(retried.token, request.token);

    advance(15 * 24 * 60 * 60 * 1000);
    await assert.rejects(
      service.approveRequest({ requestId: retried.requestId, token: retried.token }),
      { status: 410 },
    );
    assert.equal(collections.get(REQUESTS_COLLECTION).get(retried.requestId).status, 'expired');
  });

  it('limits each user to one pending request and one active sandbox grant', async () => {
    const { service } = createService();
    const first = await service.requestGrant({
      uid: 'user-5',
      email: 'person@adobe.com',
      sandbox: 'dev',
    });
    assert.equal((await service.requestGrant({
      uid: 'user-5',
      email: 'person@adobe.com',
      sandbox: 'prod',
    })).status, 'other_request_pending');

    await service.approveRequest({ requestId: first.requestId, token: first.token });
    assert.equal((await service.requestGrant({
      uid: 'user-5',
      email: 'person@adobe.com',
      sandbox: 'prod',
    })).status, 'other_grant_active');
  });

  it('revokes an active grant and rejects malformed sandbox names', async () => {
    const { service } = createService();
    const request = await service.requestGrant({
      uid: 'user-4',
      email: 'person@adobe.com',
      sandbox: 'dev',
    });
    await service.approveRequest({ requestId: request.requestId, token: request.token });
    assert.deepEqual(
      await service.revokeGrant({ uid: 'user-4', sandbox: 'dev', revokedBy: 'admin@adobe.com' }),
      { status: 'revoked', sandbox: 'dev' },
    );
    assert.equal(await service.hasGrant('user-4', 'dev'), false);
    assert.deepEqual(await service.getGrantedSandboxes('user-4'), []);
    assert.deepEqual(
      await service.revokeGrant({ uid: 'user-4', sandbox: 'other', revokedBy: 'admin@adobe.com' }),
      { status: 'not_found', sandbox: 'other' },
    );
    await assert.rejects(service.hasGrant('user-4', '../dev'), { status: 400 });
  });
});
