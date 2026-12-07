'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { createGmailCredentialService, disconnectGmailCredential } = require('../gmailCredentials');

const owner = { uid: 'owner-1', email_verified: true, firebase: { sign_in_provider: 'google.com' } };
const identity = { sub: 'google-subject', email: 'demo@example.test', email_verified: true };

async function connect(service, refreshToken) {
  const { revision } = await service.beginConnection(owner);
  return service.connect(owner, { googleIdentity: identity, refreshToken, expectedRevision: revision });
}

function fixture(overrides = {}) {
  const records = new Map();
  const events = [];
  const key = crypto.randomBytes(32);
  const storage = {
    async read(id) { return records.get(id) || null; },
    async compareAndSwap(id, expected, next) {
      if ((records.get(id)?.revision || null) !== expected) return false;
      if (next === null) records.delete(id);
      else records.set(id, next);
      return true;
    },
  };
  const config = {
    storage, encryptionKey: key, ownerUid: owner.uid, expectedGoogleEmail: identity.email,
    onDiagnostic: (event) => events.push(event), ...overrides,
  };
  return { service: createGmailCredentialService(config), records, events, storage, key, config };
}

test('encrypted lifecycle and sanitized diagnostics', async () => {
  const { service, records, events } = fixture();
  assert.deepEqual(await service.status(owner), { status: 'disconnected' });
  assert.deepEqual(await connect(service, 'offline-secret'), { status: 'connected' });
  const [id, record] = [...records.entries()][0];
  assert.match(id, /^[a-f0-9]{64}$/);
  assert.doesNotMatch(JSON.stringify(record), /offline-secret|google-subject|owner-1|demo@example/);
  assert.deepEqual(await service.status(owner), { status: 'connected' });
  const credential = await service.getServerCredential(owner);
  assert.equal(credential.refreshToken, 'offline-secret');
  assert.equal(credential.googleSubject, identity.sub);
  assert.deepEqual(await service.markReconnectNeeded(owner, credential.revision), { status: 'reconnect_needed' });
  assert.deepEqual(await service.status(owner), { status: 'reconnect_needed' });
  await assert.rejects(service.getServerCredential(owner), { code: 'GMAIL_RECONNECT_NEEDED' });
  assert.doesNotMatch(JSON.stringify(events), /offline-secret|google-subject|owner-1|demo@example/);
  await connect(service, 'new-offline-secret');
  assert.equal((await service.getServerCredential(owner)).refreshToken, 'new-offline-secret');
  assert.deepEqual(await service.disconnect(owner), { status: 'disconnected' });
  assert.equal(records.size, 1);
  assert.doesNotMatch(JSON.stringify([...records.values()]), /new-offline-secret|google-subject/);
  await assert.rejects(service.getServerCredential(owner), { code: 'GMAIL_NOT_CONNECTED' });
});

test('disconnect prevents an in-flight initial connect from recreating credentials', async () => {
  const f = fixture();
  let release;
  let entered;
  const waiting = new Promise((resolve) => { release = resolve; });
  const reached = new Promise((resolve) => { entered = resolve; });
  let first = true;
  const storage = {
    ...f.storage,
    async compareAndSwap(...args) {
      if (first) {
        first = false;
        entered();
        await waiting;
      }
      return f.storage.compareAndSwap(...args);
    },
  };
  const service = createGmailCredentialService({ ...f.config, storage });
  const { revision } = await service.beginConnection(owner);
  const connection = service.connect(owner, { googleIdentity: identity, refreshToken: 'stale', expectedRevision: revision });
  await reached;
  await service.disconnect(owner);
  release();
  await assert.rejects(connection, { code: 'GMAIL_CREDENTIAL_CONFLICT' });
  assert.deepEqual(await service.status(owner), { status: 'disconnected' });
});

test('OAuth callbacks started before disconnect cannot reconnect after disconnect or an ABA cycle', async () => {
  const { service } = fixture();
  const first = await service.beginConnection(owner);
  assert.equal(first.revision, null);
  await service.disconnect(owner);
  await assert.rejects(service.connect(owner, {
    googleIdentity: identity, refreshToken: 'stale', expectedRevision: first.revision,
  }), { code: 'GMAIL_CREDENTIAL_CONFLICT' });

  const disconnected = await service.beginConnection(owner);
  await connect(service, 'new');
  await service.disconnect(owner);
  await assert.rejects(service.connect(owner, {
    googleIdentity: identity, refreshToken: 'stale', expectedRevision: disconnected.revision,
  }), { code: 'GMAIL_CREDENTIAL_CONFLICT' });
  assert.deepEqual(await service.status(owner), { status: 'disconnected' });
  await connect(service, 'fresh');
  assert.equal((await service.getServerCredential(owner)).refreshToken, 'fresh');
  const connected = await service.beginConnection(owner);
  await service.disconnect(owner);
  await connect(service, 'replacement');
  await assert.rejects(service.connect(owner, {
    googleIdentity: identity, refreshToken: 'stale', expectedRevision: connected.revision,
  }), { code: 'GMAIL_CREDENTIAL_CONFLICT' });
  assert.equal((await service.getServerCredential(owner)).refreshToken, 'replacement');
});

test('overlapping OAuth attempts cannot overwrite the first completed connection', async () => {
  const { service } = fixture();
  const first = await service.beginConnection(owner);
  const second = await service.beginConnection(owner);
  await service.connect(owner, { googleIdentity: identity, refreshToken: 'first', expectedRevision: first.revision });
  await assert.rejects(service.connect(owner, {
    googleIdentity: identity, refreshToken: 'second', expectedRevision: second.revision,
  }), { code: 'GMAIL_CREDENTIAL_CONFLICT' });
  assert.equal((await service.getServerCredential(owner)).refreshToken, 'first');
});

test('connection callback requires a valid captured revision', async () => {
  const { service } = fixture();
  for (const expectedRevision of [undefined, '', 'not-a-revision', 0]) {
    await assert.rejects(service.connect(owner, { googleIdentity: identity, refreshToken: 'secret', expectedRevision }),
      { code: 'GMAIL_CREDENTIAL_REVISION_REQUIRED' });
  }
  assert.deepEqual(await service.status(owner), { status: 'disconnected' });
});

test('rejects unauthorized principals and unverified or wrong Google accounts', async () => {
  const { service, records } = fixture();
  for (const principal of [null, { ...owner, uid: 'other' }, { ...owner, email_verified: false },
    { ...owner, firebase: { sign_in_provider: 'anonymous' } }, { ...owner, firebase: {} }]) {
    await assert.rejects(service.status(principal), { code: 'GMAIL_OWNER_REQUIRED' });
    await assert.rejects(service.beginConnection(principal), { code: 'GMAIL_OWNER_REQUIRED' });
    await assert.rejects(service.connect(principal, { googleIdentity: identity, refreshToken: 'secret' }), { code: 'GMAIL_OWNER_REQUIRED' });
  }
  for (const input of [
    { googleIdentity: { ...identity, email: 'other@example.test' }, refreshToken: 'secret' },
    { googleIdentity: { ...identity, email_verified: false }, refreshToken: 'secret' },
    { googleIdentity: { ...identity, sub: '' }, refreshToken: 'secret' },
    { googleIdentity: identity, refreshToken: '' }, null,
  ]) {
    await assert.rejects(service.connect(owner, input), { code: 'GMAIL_IDENTITY_REQUIRED' });
  }
  assert.equal(records.size, 0);
});

test('detects tampering, wrong key and copied owner records', async () => {
  const f = fixture();
  await connect(f.service, 'secret');
  const [id, record] = [...f.records.entries()][0];
  f.records.set(id, { ...record, ciphertext: (record.ciphertext[0] === 'A' ? 'B' : 'A') + record.ciphertext.slice(1) });
  await assert.rejects(f.service.status(owner), { code: 'GMAIL_CREDENTIAL_INTEGRITY' });
  f.records.set(id, record);
  const wrongKey = createGmailCredentialService({ ...f.config, encryptionKey: crypto.randomBytes(32), storage: {
    ...f.storage, read: async () => record,
  } });
  await assert.rejects(wrongKey.status(owner), { code: 'GMAIL_CREDENTIAL_INTEGRITY' });
  const otherOwner = { ...owner, uid: 'owner-2' };
  const other = createGmailCredentialService({ ...f.config, ownerUid: otherOwner.uid, storage: {
    ...f.storage, read: async () => record,
  } });
  await assert.rejects(other.status(otherOwner), { code: 'GMAIL_CREDENTIAL_INTEGRITY' });
});

test('stale failures cannot invalidate a newer connection or resurrect a disconnected one', async () => {
  const { service } = fixture();
  await connect(service, 'old');
  const old = await service.getServerCredential(owner);
  await connect(service, 'new');
  await assert.rejects(service.markReconnectNeeded(owner, old.revision), { code: 'GMAIL_CREDENTIAL_CONFLICT' });
  const current = await service.getServerCredential(owner);
  await service.disconnect(owner);
  await assert.rejects(service.markReconnectNeeded(owner, current.revision), { code: 'GMAIL_CREDENTIAL_CONFLICT' });
  assert.deepEqual(await service.status(owner), { status: 'disconnected' });
});

test('CAS conflict and storage failures do not expose underlying errors', async () => {
  const f = fixture();
  await connect(f.service, 'secret');
  const conflicting = createGmailCredentialService({ ...f.config, storage: {
    ...f.storage, compareAndSwap: async () => false,
  } });
  await assert.rejects(conflicting.disconnect(owner), { code: 'GMAIL_CREDENTIAL_CONFLICT' });
  assert.deepEqual(await f.service.status(owner), { status: 'connected' });
  const broken = createGmailCredentialService({ ...f.config, storage: {
    ...f.storage, read: async () => { throw Object.assign(new Error('secret'), { code: 'GMAIL_CREDENTIAL_INTEGRITY' }); },
  } });
  await assert.rejects(broken.status(owner), (error) =>
    error.code === 'GMAIL_CREDENTIAL_STORAGE' && !error.message.includes('secret'));
});

test('requires a 256-bit key and configured identity', () => {
  const f = fixture();
  for (const config of [
    { ...f.config, encryptionKey: Buffer.alloc(31) },
    { ...f.config, ownerUid: '' },
    { ...f.config, expectedGoogleEmail: '' },
    { ...f.config, storage: {} },
  ]) assert.throws(() => createGmailCredentialService(config), { code: 'GMAIL_CREDENTIAL_CONFIGURATION' });
});

test('bounded server-only disconnect confirms revocation and removes local token without leaking it', async () => {
  const { service, events } = fixture();
  await connect(service, 'offline-private');
  let requests = 0;
  const result = await disconnectGmailCredential({
    credentials: service, principal: owner, credentialTransitionHeld: true,
    fetchImpl: async (url, options) => {
      requests++;
      assert.equal(url, 'https://oauth2.googleapis.com/revoke');
      assert.equal(options.method, 'POST');
      assert.equal(options.redirect, 'error');
      assert.equal(options.body.get('token'), 'offline-private');
      assert.equal(options.headers['Content-Type'], 'application/x-www-form-urlencoded');
      assert.ok(options.signal instanceof AbortSignal);
      return new Response('ignored provider response', { status: 200 });
    },
  });
  assert.equal(requests, 1);
  assert.deepEqual(result, {
    localStatus: 'disconnected', remoteRevocation: 'revoked', remoteReason: 'confirmed', upstreamHttpStatus: 200,
  });
  assert.deepEqual(await service.status(owner), { status: 'disconnected' });
  assert.doesNotMatch(JSON.stringify({ result, events }), /offline-private|owner-1|google-subject/);
});

test('remote rejection, request failure and timeout still remove the local token without retry', async () => {
  for (const mode of ['http', 'network', 'timeout']) {
    const { service } = fixture();
    await connect(service, 'private');
    let requests = 0;
    const result = await disconnectGmailCredential({
      credentials: service, principal: owner, credentialTransitionHeld: true, timeoutMs: 10,
      fetchImpl: async () => {
        requests++;
        if (mode === 'network') throw new Error('private provider error');
        if (mode === 'timeout') return new Promise(() => {});
        return new Response('private provider error', { status: 400 });
      },
    });
    assert.equal(requests, 1);
    assert.equal(result.remoteRevocation, 'not_confirmed');
    assert.equal(result.localStatus, 'disconnected');
    assert.equal(result.remoteReason, { http: 'http_rejected', network: 'request_failed', timeout: 'timeout' }[mode]);
    assert.doesNotMatch(JSON.stringify(result), /private/);
    assert.deepEqual(await service.status(owner), { status: 'disconnected' });
  }
});

test('disconnect helper never deletes a concurrent replacement credential', async () => {
  const { service } = fixture();
  await connect(service, 'old');
  const result = await disconnectGmailCredential({
    credentials: service, principal: owner, credentialTransitionHeld: true,
    fetchImpl: async () => {
      await connect(service, 'replacement');
      return new Response('', { status: 200 });
    },
  });
  assert.equal(result.localStatus, 'conflict');
  assert.equal(result.remoteRevocation, 'revoked');
  assert.equal((await service.getServerCredential(owner)).refreshToken, 'replacement');
});

test('revocation response after disconnect/reconnect ABA cannot delete the new credential', async () => {
  const { service } = fixture();
  await connect(service, 'old');
  const result = await disconnectGmailCredential({
    credentials: service, principal: owner, credentialTransitionHeld: true,
    fetchImpl: async () => {
      await service.disconnect(owner);
      await connect(service, 'new');
      return new Response('', { status: 400 });
    },
  });
  assert.equal(result.localStatus, 'conflict');
  assert.equal(result.remoteRevocation, 'not_confirmed');
  assert.equal((await service.getServerCredential(owner)).refreshToken, 'new');
});

test('disconnected or reconnect-needed credentials require no revocation request', async () => {
  const { service } = fixture();
  for (const state of ['disconnected', 'reconnect_needed']) {
    if (state === 'reconnect_needed') {
      await connect(service, 'invalid');
      const credential = await service.getServerCredential(owner);
      await service.markReconnectNeeded(owner, credential.revision);
    }
    const result = await disconnectGmailCredential({
      credentials: service, principal: owner, credentialTransitionHeld: true,
      fetchImpl: async () => { assert.fail('No token should be sent'); },
    });
    assert.deepEqual(result, { localStatus: 'disconnected', remoteRevocation: 'not_confirmed', remoteReason: 'no_token' });
    assert.deepEqual(await service.status(owner), { status: 'disconnected' });
  }
});

test('disconnect fails closed without gate, on unauthorized identity, and reports local deletion failure', async () => {
  const f = fixture();
  await connect(f.service, 'private');
  const args = { credentials: f.service, principal: owner, fetchImpl: async () => new Response('', { status: 200 }) };
  await assert.rejects(disconnectGmailCredential(args), { code: 'GMAIL_DISCONNECT_CONFIGURATION' });
  await assert.rejects(disconnectGmailCredential({ ...args, credentialTransitionHeld: true, principal: { ...owner, uid: 'other' } }),
    { code: 'GMAIL_OWNER_REQUIRED' });
  const service = createGmailCredentialService({ ...f.config, storage: {
    ...f.storage, compareAndSwap: async () => { throw new Error('private'); },
  } });
  const result = await disconnectGmailCredential({ ...args, credentials: service, credentialTransitionHeld: true });
  assert.equal(result.localStatus, 'not_confirmed');
  assert.equal(result.remoteRevocation, 'revoked');
  assert.doesNotMatch(JSON.stringify(result), /private/);
  assert.equal((await f.service.getServerCredential(owner)).refreshToken, 'private');
});
