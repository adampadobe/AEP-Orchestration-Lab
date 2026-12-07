'use strict';

const { createHmac, hkdfSync } = require('node:crypto');
const { createGmailCredentialService, disconnectGmailCredential } = require('./gmailCredentials');
const { createGmailCredentialStore } = require('./gmailCredentialStore');
const { createGmailTokenProvider } = require('./gmailTokenProvider');
const { createGmailConnection } = require('./gmailConnection');
const { createGmailReviewStore } = require('./gmailReviewStore');
const { createGmailReviewService } = require('./gmailReview');
const { createGmailScheduler, createGmailSchedulerStore } = require('./gmailScheduler');
const { createGmailEngagementActions } = require('./gmailEngagementActions');
const { createGmailMcpClient } = require('./gmailMcpClient');
const { createGmailEngagementHandler } = require('./gmailEngagementRoutes');

const fail = (code) => Object.assign(new Error(code), { code });
const text = (value, limit) => typeof value === 'string' && value.trim() === value &&
  value.length > 0 && value.length <= limit;

// Server-only composition. No Firebase function or scheduler is registered here.
function createGmailEngagementRuntime({ db, auth, config, encryptionKey, fetchImpl = fetch, log = console } = {}) {
  if (!db || typeof db.collection !== 'function' || typeof db.runTransaction !== 'function' ||
      !auth || typeof auth.getUser !== 'function' || typeof auth.verifyIdToken !== 'function' ||
      !config || !text(config.ownerUid, 256) || !text(config.ownerEmail, 320) ||
      !text(config.expectedEmail, 320) || !text(config.clientId, 2048) ||
      !text(config.clientSecret, 8192) || !text(config.redirectUri, 2048) ||
      !Buffer.isBuffer(encryptionKey) || encryptionKey.length !== 32 ||
      typeof fetchImpl !== 'function' || !log || typeof log.info !== 'function' ||
      typeof log.error !== 'function') throw fail('CONFIGURATION_REQUIRED');
  let redirect;
  try { redirect = new URL(config.redirectUri); } catch { throw fail('CONFIGURATION_REQUIRED'); }
  if (redirect.protocol !== 'https:' || redirect.username || redirect.password ||
      redirect.pathname !== '/profile-viewer/gmail-engagement.html' || redirect.search || redirect.hash ||
      redirect.href !== config.redirectUri) throw fail('CONFIGURATION_REQUIRED');

  const c = Object.freeze({ ...config });
  const accountBindingKey = Buffer.from(hkdfSync('sha256', encryptionKey, Buffer.alloc(0),
    'gmail-review-account-binding-v1', 32));
  const accountBinding = (credential) => createHmac('sha256', accountBindingKey)
    .update(JSON.stringify([c.ownerUid, credential.googleSubject, credential.revision])).digest('base64url');
  const credentials = createGmailCredentialService({
    storage: createGmailCredentialStore(db, c.ownerUid), encryptionKey,
    ownerUid: c.ownerUid, expectedGoogleEmail: c.expectedEmail,
  });
  const reviewStore = createGmailReviewStore({ db, key: encryptionKey });
  const schedulerStore = createGmailSchedulerStore(db);

  async function verifiedOwner(ownerId) {
    if (ownerId !== c.ownerUid) throw fail('GMAIL_OWNER_REQUIRED');
    let user;
    try { user = await auth.getUser(c.ownerUid); } catch { throw fail('GMAIL_OWNER_REQUIRED'); }
    if (!user || user.uid !== c.ownerUid || user.disabled !== false || user.emailVerified !== true ||
        typeof user.email !== 'string' || user.email.trim().toLowerCase() !== c.ownerEmail.toLowerCase() ||
        !Array.isArray(user.providerData) ||
        !user.providerData.some((provider) => text(provider?.providerId, 100) && provider.providerId !== 'anonymous')) {
      throw fail('GMAIL_OWNER_REQUIRED');
    }
    return { uid: c.ownerUid, email: user.email, email_verified: true,
      firebase: { sign_in_provider: user.providerData.find((p) => text(p?.providerId, 100) && p.providerId !== 'anonymous').providerId } };
  }

  async function clientFor(ownerId, accountId) {
    const principal = await verifiedOwner(ownerId);
    const baseCredential = await credentials.getServerCredential(principal);
    if (accountId !== undefined && accountBinding(baseCredential) !== accountId) throw fail('GMAIL_REVIEW_EXPIRED');
    const subject = baseCredential.googleSubject;
    const revision = baseCredential.revision;
    return createGmailMcpClient({
      fetchImpl,
      getAccessToken: async () => {
        const currentPrincipal = await verifiedOwner(ownerId);
        let transitionId;
        let tokenRevision;
        const guardedCredentials = {
          async getServerCredential(p) {
            const credential = await credentials.getServerCredential(p);
            if (credential.googleSubject !== subject || credential.revision !== revision) throw fail('GMAIL_REVIEW_EXPIRED');
            tokenRevision = credential.revision;
            return credential;
          },
          async markReconnectNeeded(p, revision) {
            if (!transitionId) throw fail('GMAIL_SCHEDULER_CREDENTIAL_TRANSITION');
            const result = await credentials.markReconnectNeeded(p, revision, transitionId);
            const finished = await scheduler.finishCredentialTransition(ownerId, transitionId);
            if (finished?.status !== 'paused') throw fail('GMAIL_SCHEDULER_CREDENTIAL_TRANSITION');
            return result;
          },
        };
        const provider = createGmailTokenProvider({
          credentials: guardedCredentials, getConfig: () => c, fetchImpl,
          pauseScheduler: async () => {
            const transition = await scheduler.beginCredentialTransition(ownerId, 'invalid_grant', tokenRevision,
              credentials.invalidGrantReference(currentPrincipal));
            if (!transition?.transitionId) throw fail('GMAIL_SCHEDULER_CREDENTIAL_TRANSITION');
            transitionId = transition.transitionId;
          },
        });
        const token = await provider(currentPrincipal);
        const verified = await verifiedOwner(ownerId);
        const latest = await credentials.getServerCredential(verified);
        if (latest.googleSubject !== subject || latest.revision !== tokenRevision) {
          throw fail('GMAIL_CREDENTIAL_CONFLICT');
        }
        return token;
      },
    });
  }

  const actions = createGmailEngagementActions({
    createClient: (ownerId) => clientFor(ownerId),
    executeLink: async () => { throw fail('GMAIL_ENGAGEMENT_AUTOMATION_DISABLED'); },
  });
  const scheduler = createGmailScheduler({ store: schedulerStore, actions, logger: log });
  const routeScheduler = { ...scheduler,
    getConfig: async (ownerId) => ({
      ...await scheduler.getConfig(ownerId),
      automationAvailable: false,
    }),
    start: async () => { throw fail('GMAIL_ENGAGEMENT_AUTOMATION_DISABLED'); },
  };
  const connection = createGmailConnection({ getConfig: () => c, credentials, fetchImpl });
  // The HTTP adapter holds the durable scheduler transition around disconnect.
  const routeCredentials = { ...credentials, async getServerCredential(principal) {
    const credential = await credentials.getServerCredential(principal);
    return { reviewAccountBinding: accountBinding(credential) };
  }, async disconnect(principal, transitionId) {
    const result = await disconnectGmailCredential({
      credentials, principal, credentialTransitionHeld: true, transitionId, fetchImpl,
    });
    if (result.localStatus !== 'disconnected') throw fail('GMAIL_CREDENTIAL_STORAGE');
    if (result.remoteReason === 'accepted') throw fail('GMAIL_CREDENTIAL_REVOCATION_PENDING');
    if (result.remoteReason !== 'no_token') {
      throw fail('GMAIL_CREDENTIAL_REVOCATION_UNKNOWN');
    }
    return { status: 'disconnected', remoteRevocation: result.remoteRevocation };
  } };
  const review = Object.fromEntries(['startPage', 'requestTrash', 'respond'].map((method) => [method, async (input) => {
    const client = await clientFor(input?.ownerId, input?.accountId);
    return createGmailReviewService({ client, store: reviewStore })[method](input);
  }]));
  const handler = createGmailEngagementHandler({
    getConfig: () => c,
    verifyToken: async (token) => {
      const claims = await auth.verifyIdToken(token, true);
      await verifiedOwner(claims?.uid);
      return claims;
    },
    credentials: routeCredentials, connection, scheduler: routeScheduler, actions, review, log,
  });

  async function dispatch() {
    try {
      await verifiedOwner(c.ownerUid);
    } catch {
      // If this write fails, propagate the failure; never report a successful pause.
      await scheduler.invalidatePreview(c.ownerUid);
      throw fail('GMAIL_OWNER_REQUIRED');
    }
    // Arbitrary GET requests may purchase or otherwise mutate state. Do not run
    // the scheduler until a separate reviewed policy makes such actions safe.
    await scheduler.invalidatePreview(c.ownerUid);
    return { status: 'automation_disabled' };
  }

  return { handler, dispatch };
}

module.exports = { createGmailEngagementRuntime };
