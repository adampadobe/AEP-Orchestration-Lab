'use strict';

const crypto = require('node:crypto');
const SAFE_ERROR = Symbol('safe gmail credential error');

function failure(code, message) {
  return Object.assign(new Error(message), { code, [SAFE_ERROR]: true });
}

// Callers verify Firebase claims and bind verified Google userinfo and the start
// revision to the OAuth exchange using a single-use, owner-bound state.
// Storage must implement atomic read(id) and compareAndSwap(id, expectedRevision, record).
// Preserve token-free tombstones until no in-flight operations or callbacks can write.
// getServerCredential is for trusted server code only; never serialize its result to clients.
function createGmailCredentialService({ storage, encryptionKey, ownerUid, expectedGoogleEmail, onDiagnostic = () => {} }) {
  if (!storage || typeof storage.read !== 'function' || typeof storage.compareAndSwap !== 'function' ||
      !Buffer.isBuffer(encryptionKey) || encryptionKey.length !== 32 ||
      typeof ownerUid !== 'string' || !ownerUid.trim() || ownerUid.length > 256 ||
      typeof expectedGoogleEmail !== 'string' || !expectedGoogleEmail.trim() ||
      typeof onDiagnostic !== 'function') {
    throw failure('GMAIL_CREDENTIAL_CONFIGURATION', 'Gmail credential storage is not configured.');
  }
  const key = Buffer.from(encryptionKey);
  const storageKey = Buffer.from(crypto.hkdfSync('sha256', key, Buffer.alloc(0), 'gmail-credential-storage-id-v1', 32));
  const dataKey = Buffer.from(crypto.hkdfSync('sha256', key, Buffer.alloc(0), 'gmail-credential-encryption-v1', 32));
  const expectedEmail = expectedGoogleEmail.trim().toLowerCase();

  function authorize(principal) {
    if (!principal || principal.uid !== ownerUid || principal.email_verified !== true ||
        typeof principal.firebase?.sign_in_provider !== 'string' ||
        !principal.firebase.sign_in_provider || principal.firebase.sign_in_provider === 'anonymous') {
      throw failure('GMAIL_OWNER_REQUIRED', 'A verified, authorized lab account is required.');
    }
  }

  function idForOwner() {
    return crypto.createHmac('sha256', storageKey).update(ownerUid).digest('hex');
  }

  function seal(payload) {
    const revision = crypto.randomBytes(24).toString('base64url');
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', dataKey, iv);
    cipher.setAAD(Buffer.from(JSON.stringify(['gmail-credentials-v1', ownerUid, revision])));
    const ciphertext = Buffer.concat([cipher.update(JSON.stringify(payload), 'utf8'), cipher.final()]);
    return {
      version: 1, revision, iv: iv.toString('base64url'),
      ciphertext: ciphertext.toString('base64url'), tag: cipher.getAuthTag().toString('base64url'),
    };
  }

  function open(record) {
    try {
      if (!record || record.version !== 1 || typeof record.revision !== 'string' ||
          !/^[A-Za-z0-9_-]{32}$/.test(record.revision) ||
          typeof record.iv !== 'string' || !/^[A-Za-z0-9_-]{16}$/.test(record.iv) ||
          typeof record.tag !== 'string' || !/^[A-Za-z0-9_-]{22}$/.test(record.tag) ||
          typeof record.ciphertext !== 'string' || !/^[A-Za-z0-9_-]{1,16384}$/.test(record.ciphertext)) {
        throw new Error('Invalid envelope');
      }
      const decipher = crypto.createDecipheriv('aes-256-gcm', dataKey, Buffer.from(record.iv, 'base64url'));
      decipher.setAAD(Buffer.from(JSON.stringify(['gmail-credentials-v1', ownerUid, record.revision])));
      decipher.setAuthTag(Buffer.from(record.tag, 'base64url'));
      const payload = JSON.parse(Buffer.concat([
        decipher.update(Buffer.from(record.ciphertext, 'base64url')), decipher.final(),
      ]).toString('utf8'));
      if (!payload || !['connected', 'reconnect_needed', 'disconnected'].includes(payload.state) ||
          (payload.state === 'connected' && (typeof payload.refreshToken !== 'string' ||
            !payload.refreshToken || payload.refreshToken.length > 8192)) ||
          (payload.state !== 'connected' && payload.refreshToken !== undefined) ||
          (payload.state !== 'disconnected' && (typeof payload.googleSubject !== 'string' ||
            !payload.googleSubject || payload.googleSubject.length > 256)) ||
          (payload.state === 'disconnected' && payload.googleSubject !== undefined)) {
        throw new Error('Invalid payload');
      }
      return payload;
    } catch {
      throw failure('GMAIL_CREDENTIAL_INTEGRITY', 'Gmail credentials could not be verified.');
    }
  }

  async function read() {
    try {
      const record = await storage.read(idForOwner());
      if (record === null) return null;
      open(record);
      return record;
    } catch (error) {
      if (error?.[SAFE_ERROR]) throw error;
      throw failure('GMAIL_CREDENTIAL_STORAGE', 'Gmail credential storage failed.');
    }
  }

  async function replace(previous, next, transition) {
    let replaced;
    try {
      replaced = await storage.compareAndSwap(idForOwner(), previous ? previous.revision : null, next, transition);
    } catch {
      throw failure('GMAIL_CREDENTIAL_STORAGE', 'Gmail credential storage failed.');
    }
    if (replaced !== true) {
      if (replaced !== false) throw failure('GMAIL_CREDENTIAL_STORAGE', 'Gmail credential storage failed.');
      throw failure('GMAIL_CREDENTIAL_CONFLICT', 'Gmail credentials changed concurrently.');
    }
  }

  async function operation(name, principal, action) {
    let result;
    try {
      authorize(principal);
      result = await action();
    } catch (error) {
      const safe = error?.[SAFE_ERROR] ? error : failure('GMAIL_CREDENTIAL_FAILURE', 'Gmail credential operation failed.');
      try {
        onDiagnostic({ operation: name, outcome: 'failure', code: safe.code });
      } catch {
        throw failure('GMAIL_DIAGNOSTIC_FAILURE', 'Gmail diagnostic recording failed.');
      }
      throw safe;
    }
    try {
      onDiagnostic({ operation: name, outcome: 'success' });
    } catch {
      throw failure('GMAIL_DIAGNOSTIC_FAILURE', 'Gmail diagnostic recording failed after the operation.');
    }
    return result;
  }

  async function beginConnection(principal) {
    return operation('begin_connection', principal, async () => {
      const record = await read();
      return { revision: record ? record.revision : null };
    });
  }

  async function connect(principal, input) {
    return operation('connect', principal, async () => {
      const { googleIdentity, refreshToken, expectedRevision, transitionId } = input || {};
      if (!googleIdentity || googleIdentity.email_verified !== true ||
          typeof googleIdentity.email !== 'string' || googleIdentity.email.trim().toLowerCase() !== expectedEmail ||
          typeof googleIdentity.sub !== 'string' || !googleIdentity.sub.trim() || googleIdentity.sub.length > 256 ||
          typeof refreshToken !== 'string' || !refreshToken.trim() || refreshToken.length > 8192) {
        throw failure('GMAIL_IDENTITY_REQUIRED', 'A verified Google identity and offline authorization are required.');
      }
      if (expectedRevision !== null &&
          (typeof expectedRevision !== 'string' || !/^[A-Za-z0-9_-]{32}$/.test(expectedRevision))) {
        throw failure('GMAIL_CREDENTIAL_REVISION_REQUIRED', 'A connection-start revision is required.');
      }
      const previous = await read();
      if ((previous ? previous.revision : null) !== expectedRevision) {
        throw failure('GMAIL_CREDENTIAL_CONFLICT', 'Gmail credentials changed concurrently.');
      }
      await replace(previous, seal({ state: 'connected', googleSubject: googleIdentity.sub, refreshToken }),
        { id: transitionId, evidence: 'connected' });
      return { status: 'connected' };
    });
  }

  async function status(principal) {
    return operation('status', principal, async () => {
      const record = await read();
      return { status: record ? open(record).state : 'disconnected' };
    });
  }

  // Never expose this method or its return value to a client or to logs.
  async function getServerCredential(principal) {
    return operation('get_server_credential', principal, async () => {
      const record = await read();
      if (!record) throw failure('GMAIL_NOT_CONNECTED', 'Gmail is not connected.');
      const payload = open(record);
      if (payload.state === 'disconnected') throw failure('GMAIL_NOT_CONNECTED', 'Gmail is not connected.');
      if (payload.state !== 'connected') {
        throw failure('GMAIL_RECONNECT_NEEDED', 'Gmail must be reconnected.');
      }
      return { refreshToken: payload.refreshToken, googleSubject: payload.googleSubject, revision: record.revision };
    });
  }

  // Trusted server-only reference for a transaction that fences an invalid grant.
  function invalidGrantReference(principal) {
    authorize(principal);
    if (typeof storage.transactionReference !== 'function') {
      throw failure('GMAIL_CREDENTIAL_CONFIGURATION', 'Gmail credential storage is not configured.');
    }
    return storage.transactionReference(idForOwner());
  }

  async function markReconnectNeeded(principal, revision, transitionId) {
    return operation('mark_reconnect_needed', principal, async () => {
      if (typeof revision !== 'string' || !/^[A-Za-z0-9_-]{32}$/.test(revision)) {
        throw failure('GMAIL_CREDENTIAL_REVISION_REQUIRED', 'A credential revision is required.');
      }
      const record = await read();
      if (!record || record.revision !== revision) {
        throw failure('GMAIL_CREDENTIAL_CONFLICT', 'Gmail credentials changed concurrently.');
      }
      const payload = open(record);
      if (payload.state !== 'connected') {
        throw failure('GMAIL_CREDENTIAL_CONFLICT', 'Gmail credentials changed concurrently.');
      }
      await replace(record, seal({ googleSubject: payload.googleSubject, state: 'reconnect_needed' }),
        { id: transitionId, evidence: 'reconnect_needed' });
      return { status: 'reconnect_needed' };
    });
  }

  // Server-only snapshot; its token and revision must never enter client output.
  async function getDisconnectSnapshot(principal) {
    return operation('get_disconnect_snapshot', principal, async () => {
      const record = await read();
      const payload = record ? open(record) : null;
      return {
        revision: record ? record.revision : null,
        ...(payload?.state === 'connected' ? { refreshToken: payload.refreshToken } : {}),
      };
    });
  }

  async function disconnect(principal, options) {
    return operation('disconnect', principal, async () => {
      if (options !== undefined && (!options || !Object.hasOwn(options, 'expectedRevision') ||
          (options.expectedRevision !== null &&
            (typeof options.expectedRevision !== 'string' || !/^[A-Za-z0-9_-]{32}$/.test(options.expectedRevision))))) {
        throw failure('GMAIL_CREDENTIAL_REVISION_REQUIRED', 'A credential revision is required.');
      }
      const record = await read();
      if (options !== undefined && (record ? record.revision : null) !== options.expectedRevision) {
        throw failure('GMAIL_CREDENTIAL_CONFLICT', 'Gmail credentials changed concurrently.');
      }
      // Retain a token-free tombstone so an older connection cannot win an ABA race.
      await replace(record, seal({ state: 'disconnected' }),
        { id: options?.transitionId, evidence: options?.evidence });
      return { status: 'disconnected' };
    });
  }

  async function reconcile(principal) {
    return operation('reconcile', principal, async () => {
      const record = await read();
      if (typeof storage.reconcile !== 'function') {
        throw failure('GMAIL_CREDENTIAL_RECOVERY_UNAVAILABLE', 'Credential recovery is unavailable.');
      }
      const payload = record ? open(record) : { state: 'disconnected' };
      const pendingReplacement = {
        connect: seal(payload),
        ...(payload.state === 'connected'
          ? { reconnect: seal({ state: 'reconnect_needed', googleSubject: payload.googleSubject }) } : {}),
      };
      try { return await storage.reconcile(idForOwner(), record, record ? payload.state : null, pendingReplacement); }
      catch (error) {
        if (error?.code === 'GMAIL_CREDENTIAL_RECOVERY_UNAVAILABLE') {
          throw failure('GMAIL_CREDENTIAL_RECOVERY_UNAVAILABLE', 'Credential recovery is unavailable.');
        }
        throw failure('GMAIL_CREDENTIAL_STORAGE', 'Gmail credential storage failed.');
      }
    });
  }

  return { beginConnection, connect, status, getServerCredential, invalidGrantReference, getDisconnectSnapshot, markReconnectNeeded, disconnect, reconcile };
}

// Caller must hold the scheduler credential-transition gate throughout this call
// and reconciliation. A failed local deletion must not release that gate.
// credentialTransitionHeld is a trusted-caller assertion, not gate verification.
// Local cleanup is attempted once even if remote revocation is not confirmed.
// Google revocation can invalidate other OAuth grants in the same project:
// https://developers.google.com/identity/protocols/oauth2/web-server#tokenrevoke
async function disconnectGmailCredential({
  credentials, principal, credentialTransitionHeld, transitionId, fetchImpl = fetch, timeoutMs = 10000,
}) {
  if (credentialTransitionHeld !== true || !credentials ||
      typeof credentials.getDisconnectSnapshot !== 'function' || typeof credentials.disconnect !== 'function' ||
      typeof fetchImpl !== 'function' || !Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 10000) {
    throw failure('GMAIL_DISCONNECT_CONFIGURATION', 'A held credential transition and bounded revocation request are required.');
  }
  const snapshot = await credentials.getDisconnectSnapshot(principal);
  let remoteRevocation = 'not_confirmed';
  let remoteReason = 'no_token';
  let upstreamHttpStatus;
  if (snapshot.refreshToken) {
    const controller = new AbortController();
    let timer;
    try {
      const request = (async () => {
        const response = await fetchImpl('https://oauth2.googleapis.com/revoke', {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({ token: snapshot.refreshToken }),
          redirect: 'error',
          signal: controller.signal,
        });
        const status = response.status;
        if (response.body) await response.body.cancel();
        return status;
      })();
      const expired = new Promise((resolve) => {
        timer = setTimeout(() => { controller.abort(); resolve(null); }, timeoutMs);
      });
      const status = await Promise.race([request, expired]);
      if (Number.isInteger(status) && status >= 100 && status <= 599) upstreamHttpStatus = status;
      remoteRevocation = status === 200 ? 'accepted' : 'not_confirmed';
      remoteReason = status === 200 ? 'accepted' : status === null ? 'timeout' : 'http_rejected';
    } catch {
      remoteReason = 'request_failed';
    } finally {
      clearTimeout(timer);
    }
  }
  let localStatus;
  try {
    const evidence = remoteReason === 'accepted' ? 'revocation_accepted' :
      remoteReason === 'no_token' ? 'no_token' : 'revocation_unknown';
    await credentials.disconnect(principal, { expectedRevision: snapshot.revision, transitionId, evidence });
    localStatus = 'disconnected';
  } catch (error) {
    localStatus = error?.[SAFE_ERROR] && error.code === 'GMAIL_CREDENTIAL_CONFLICT' ? 'conflict' : 'not_confirmed';
  }
  return {
    localStatus, remoteRevocation, remoteReason,
    ...(upstreamHttpStatus !== undefined ? { upstreamHttpStatus } : {}),
  };
}

module.exports = { createGmailCredentialService, disconnectGmailCredential };
