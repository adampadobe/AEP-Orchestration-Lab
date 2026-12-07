'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createGmailConnection } = require('../gmailConnection');
const { createGmailCredentialService } = require('../gmailCredentials');

const owner = { uid: 'owner', email_verified: true, firebase: { sign_in_provider: 'google.com' } };
const config = {
  clientId: 'client', clientSecret: 'secret', expectedEmail: 'demo@example.test',
  redirectUri: 'https://lab.example.test/profile-viewer/gmail-engagement.html',
};
const json = (value) => new Response(JSON.stringify(value), { headers: { 'content-type': 'application/json' } });

function fixture(options = {}) {
  const records = new Map();
  const storage = {
    read: async (id) => records.get(id) || null,
    compareAndSwap: async (id, revision, record) => {
      if ((records.get(id)?.revision || null) !== revision) return false;
      records.set(id, record);
      return true;
    },
  };
  const credentials = createGmailCredentialService({
    storage, encryptionKey: Buffer.alloc(32, 1), ownerUid: owner.uid, expectedGoogleEmail: config.expectedEmail,
  });
  const stages = [];
  const calls = [];
  const service = createGmailConnection({
    getConfig: () => config, credentials,
    now: options.now || (() => 1800000000000),
    onStage: (stage) => stages.push(stage),
    fetchImpl: async (url, init) => {
      calls.push({ url, init });
      if (url === 'https://oauth2.googleapis.com/token') {
        return json({
          access_token: 'access-secret', refresh_token: 'refresh-secret',
          scope: options.scope ?? 'openid email https://www.googleapis.com/auth/gmail.modify',
        });
      }
      return json({ email: options.wrong ? 'other@example.test' : config.expectedEmail, email_verified: true, sub: 'google-subject' });
    },
  });
  return { service, credentials, stages, calls, records };
}

test('connects only the verified account and never returns Google tokens', async () => {
  const f = fixture();
  const start = await f.service.start(owner);
  const url = new URL(start.authorizationUrl);
  assert.equal(url.searchParams.get('redirect_uri'), config.redirectUri);
  assert.match(url.searchParams.get('scope'), /gmail\.modify/);
  const result = await f.service.complete(owner, { ...start, code: 'authorization-code' });
  assert.deepEqual(result, { status: 'connected' });
  assert.deepEqual(f.stages, ['authorization_code_exchanged', 'google_account_verified', 'credential_saved']);
  assert.doesNotMatch(JSON.stringify({ result, records: [...f.records.values()], stages: f.stages }), /access-secret|refresh-secret|authorization-code/);
  assert.equal((await f.credentials.getServerCredential(owner)).refreshToken, 'refresh-secret');
});

test('rejects altered, expired or cross-owner state before exchanging a code', async () => {
  let time = 1800000000000;
  const f = fixture({ now: () => time });
  const start = await f.service.start(owner);
  await assert.rejects(f.service.complete(owner, { ...start, verifier: 'A'.repeat(43), code: 'code' }), { code: 'GMAIL_CONNECTION_STATE' });
  await assert.rejects(f.service.complete({ ...owner, uid: 'other' }, { ...start, code: 'code' }), { code: 'GMAIL_OWNER_REQUIRED' });
  time += 600001;
  await assert.rejects(f.service.complete(owner, { ...start, code: 'code' }), { code: 'GMAIL_CONNECTION_STATE' });
  assert.equal(f.calls.length, 0);
});

test('does not store tokens for wrong Google identity or missing modify scope', async () => {
  for (const options of [{ wrong: true }, { scope: 'openid email' }]) {
    const f = fixture(options);
    const start = await f.service.start(owner);
    await assert.rejects(f.service.complete(owner, { ...start, code: 'code' }), {
      code: options.wrong ? 'GMAIL_CONNECTION_WRONG_ACCOUNT' : 'GMAIL_CONNECTION_SCOPE',
    });
    assert.equal((await f.credentials.status(owner)).status, 'disconnected');
  }
});

test('a callback started before disconnect cannot restore the connection', async () => {
  const f = fixture();
  const start = await f.service.start(owner);
  await f.credentials.disconnect(owner);
  await assert.rejects(f.service.complete(owner, { ...start, code: 'code' }), { code: 'GMAIL_CREDENTIAL_CONFLICT' });
  assert.equal((await f.credentials.status(owner)).status, 'disconnected');
});
