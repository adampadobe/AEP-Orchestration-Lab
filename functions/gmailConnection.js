'use strict';

const crypto = require('node:crypto');
const { readOAuthJson } = require('./gmailOAuthResponse');

const CALLBACK_PATH = '/profile-viewer/gmail-engagement.html';
const STATE_TTL_MS = 10 * 60 * 1000;
const GMAIL_SCOPE = 'https://www.googleapis.com/auth/gmail.modify';
const SCOPES = `openid email ${GMAIL_SCOPE}`;

function failure(code, status = 400) {
  return Object.assign(new Error(code), { code, status });
}

function createGmailConnection({ getConfig, credentials, fetchImpl = fetch, now = Date.now, onStage = () => {} }) {
  function config() {
    const value = getConfig();
    if (!value || typeof value.clientId !== 'string' || !value.clientId ||
        typeof value.clientSecret !== 'string' || !value.clientSecret ||
        typeof value.expectedEmail !== 'string' || !value.expectedEmail ||
        typeof value.redirectUri !== 'string') throw failure('GMAIL_CONNECTION_CONFIG', 503);
    let uri;
    try { uri = new URL(value.redirectUri); } catch { throw failure('GMAIL_CONNECTION_CONFIG', 503); }
    if (uri.protocol !== 'https:' || uri.username || uri.password || uri.search || uri.hash ||
        uri.pathname !== CALLBACK_PATH || uri.href !== value.redirectUri) {
      throw failure('GMAIL_CONNECTION_CONFIG', 503);
    }
    return value;
  }

  function signature(secret, uid, verifier, timestamp, nonce, revision) {
    return crypto.createHmac('sha256', secret)
      .update(JSON.stringify(['gmail-connection-v1', uid, verifier, timestamp, nonce, revision]))
      .digest('base64url');
  }

  async function start(principal) {
    const c = config();
    const { revision } = await credentials.beginConnection(principal);
    const encodedRevision = revision === null ? 'none' : revision;
    const verifier = crypto.randomBytes(32).toString('base64url');
    const nonce = crypto.randomBytes(32).toString('base64url');
    const timestamp = String(now());
    const mac = signature(c.clientSecret, principal.uid, verifier, timestamp, nonce, encodedRevision);
    const state = [timestamp, nonce, encodedRevision, mac].join('.');
    const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
    for (const [key, value] of Object.entries({
      client_id: c.clientId, redirect_uri: c.redirectUri, response_type: 'code',
      scope: SCOPES, state, code_challenge_method: 'S256',
      code_challenge: crypto.createHash('sha256').update(verifier).digest('base64url'),
      access_type: 'offline', prompt: 'consent', login_hint: c.expectedEmail,
    })) url.searchParams.set(key, value);
    return { authorizationUrl: url.href, state, verifier };
  }

  async function complete(principal, input, transitionId) {
    const c = config();
    await credentials.beginConnection(principal);
    if (!input || typeof input.code !== 'string' || !input.code || input.code.length > 4096 ||
        typeof input.verifier !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(input.verifier) ||
        typeof input.state !== 'string' || input.state.length > 200) throw failure('GMAIL_CONNECTION_CALLBACK');
    const parts = input.state.split('.');
    if (parts.length !== 4 || !/^\d{13}$/.test(parts[0]) ||
        !/^[A-Za-z0-9_-]{43}$/.test(parts[1]) ||
        !(parts[2] === 'none' || /^[A-Za-z0-9_-]{32}$/.test(parts[2])) ||
        !/^[A-Za-z0-9_-]{43}$/.test(parts[3])) throw failure('GMAIL_CONNECTION_STATE');
    const age = now() - Number(parts[0]);
    const expected = signature(c.clientSecret, principal.uid, input.verifier, parts[0], parts[1], parts[2]);
    if (age < 0 || age > STATE_TTL_MS ||
        !crypto.timingSafeEqual(Buffer.from(parts[3]), Buffer.from(expected))) throw failure('GMAIL_CONNECTION_STATE');

    let response;
    try {
      response = await fetchImpl('https://oauth2.googleapis.com/token', {
        method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          code: input.code, client_id: c.clientId, client_secret: c.clientSecret,
          redirect_uri: c.redirectUri, grant_type: 'authorization_code', code_verifier: input.verifier,
        }),
        redirect: 'error', signal: AbortSignal.timeout(20000),
      });
    } catch { throw failure('GMAIL_CONNECTION_EXCHANGE', 502); }
    if (!response.ok) throw failure('GMAIL_CONNECTION_EXCHANGE', 502);
    let tokens;
    try { tokens = await readOAuthJson(response); } catch { throw failure('GMAIL_CONNECTION_EXCHANGE', 502); }
    if (!tokens || typeof tokens.access_token !== 'string' || !tokens.access_token ||
        typeof tokens.refresh_token !== 'string' || !tokens.refresh_token) {
      throw failure('GMAIL_CONNECTION_OFFLINE_TOKEN', 502);
    }
    if (typeof tokens.scope !== 'string' || !tokens.scope.split(/\s+/).includes(GMAIL_SCOPE)) {
      throw failure('GMAIL_CONNECTION_SCOPE', 403);
    }
    onStage('authorization_code_exchanged');
    try {
      response = await fetchImpl('https://openidconnect.googleapis.com/v1/userinfo', {
        headers: { Authorization: `Bearer ${tokens.access_token}` },
        redirect: 'error', signal: AbortSignal.timeout(20000),
      });
    } catch { throw failure('GMAIL_CONNECTION_IDENTITY', 502); }
    if (!response.ok) throw failure('GMAIL_CONNECTION_IDENTITY', 502);
    let identity;
    try { identity = await readOAuthJson(response); } catch { throw failure('GMAIL_CONNECTION_IDENTITY', 502); }
    if (!identity || identity.email_verified !== true || typeof identity.email !== 'string' ||
        identity.email.trim().toLowerCase() !== c.expectedEmail.trim().toLowerCase() ||
        typeof identity.sub !== 'string' || !identity.sub) throw failure('GMAIL_CONNECTION_WRONG_ACCOUNT', 403);
    onStage('google_account_verified');
    await credentials.connect(principal, {
      googleIdentity: identity, refreshToken: tokens.refresh_token,
      expectedRevision: parts[2] === 'none' ? null : parts[2], transitionId,
    });
    onStage('credential_saved');
    return { status: 'connected' };
  }

  return { start, complete };
}

module.exports = { createGmailConnection };
