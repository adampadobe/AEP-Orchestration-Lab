'use strict';

const crypto = require('node:crypto');
const { createGmailMcpClient } = require('./gmailMcpClient');
const { readOAuthJson } = require('./gmailOAuthResponse');

const STATE_TTL_MS = 10 * 60 * 1000;
const CALLBACK_PATH = '/profile-viewer/gmail-diagnostics.html';
const READ_SCOPE = 'https://www.googleapis.com/auth/gmail.readonly';

function configError() {
  return Object.assign(new Error('Gmail diagnostics are not configured.'), { code: 'CONFIGURATION_REQUIRED', status: 503 });
}

function requestError(code, status, message) {
  return Object.assign(new Error(message), { code, status });
}

function validateConfig(config) {
  if (!config || !config.clientId || !config.clientSecret ||
      !config.ownerEmail || !config.expectedEmail || !config.redirectUri) throw configError();
  let url;
  try {
    url = new URL(config.redirectUri);
  } catch (error) {
    if (!(error instanceof TypeError)) throw error;
    throw configError();
  }
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash ||
      url.pathname !== CALLBACK_PATH || url.href !== config.redirectUri) throw configError();
  return config;
}

function signState(secret, uid, verifier, timestamp, nonce) {
  return crypto.createHmac('sha256', secret)
    .update(JSON.stringify(['gmail-diagnostics-v1', uid, verifier, timestamp, nonce]))
    .digest('base64url');
}

function createGmailDiagnosticsService({ getConfig, fetchImpl = fetch, now = Date.now, randomBytes = crypto.randomBytes, onStage = () => {} }) {
  function verifyOwner(claims, config) {
    if (!claims || typeof claims.uid !== 'string' || !claims.uid ||
        claims.email_verified !== true || claims.firebase?.sign_in_provider === 'anonymous' ||
        typeof claims.email !== 'string' || claims.email.trim().toLowerCase() !== config.ownerEmail.trim().toLowerCase()) {
      throw requestError('OWNER_REQUIRED', 403, 'A verified, authorized lab account is required.');
    }
  }

  function start(claims) {
    const config = validateConfig(getConfig());
    verifyOwner(claims, config);
    const verifier = randomBytes(32).toString('base64url');
    const nonce = randomBytes(32).toString('base64url');
    const timestamp = String(now());
    const state = `${timestamp}.${nonce}.${signState(config.clientSecret, claims.uid, verifier, timestamp, nonce)}`;
    const auth = new URL('https://accounts.google.com/o/oauth2/v2/auth');
    for (const [key, value] of Object.entries({
      client_id: config.clientId,
      redirect_uri: config.redirectUri,
      response_type: 'code',
      scope: `openid email ${READ_SCOPE}`,
      state,
      code_challenge: crypto.createHash('sha256').update(verifier).digest('base64url'),
      code_challenge_method: 'S256',
      access_type: 'offline',
      prompt: 'consent',
      login_hint: config.expectedEmail,
    })) auth.searchParams.set(key, value);
    return { authorizationUrl: auth.toString(), state, verifier };
  }

  async function complete(claims, input) {
    const config = validateConfig(getConfig());
    verifyOwner(claims, config);
    if (!input || typeof input.code !== 'string' || input.code.length < 1 || input.code.length > 4096 ||
        typeof input.verifier !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(input.verifier) ||
        typeof input.state !== 'string' || input.state.length > 200) {
      throw requestError('INVALID_CALLBACK', 400, 'Invalid sign-in callback.');
    }
    const parts = input.state.split('.');
    if (parts.length !== 3 || !/^\d{13}$/.test(parts[0]) || !/^[A-Za-z0-9_-]{43}$/.test(parts[1]) ||
        !/^[A-Za-z0-9_-]{43}$/.test(parts[2])) {
      throw requestError('INVALID_STATE', 400, 'Sign-in state is invalid or expired.');
    }
    const age = now() - Number(parts[0]);
    const expected = signState(config.clientSecret, claims.uid, input.verifier, parts[0], parts[1]);
    if (age < 0 || age > STATE_TTL_MS ||
        !crypto.timingSafeEqual(Buffer.from(parts[2]), Buffer.from(expected))) {
      throw requestError('INVALID_STATE', 400, 'Sign-in state is invalid or expired.');
    }

    const stages = [];
    function recordStage(stage) {
      stages.push(stage);
      onStage(stage);
    }
    async function tokenRequest(params, failureCode) {
      let response;
      try {
        response = await fetchImpl('https://oauth2.googleapis.com/token', {
          method: 'POST',
          headers: { 'content-type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams(params),
          redirect: 'error',
          signal: AbortSignal.timeout(20000),
        });
      } catch {
        throw requestError(failureCode, 502, 'Google token request could not be completed.');
      }
      if (!response.ok) {
        throw Object.assign(requestError(failureCode, 502, 'Google token request failed.'), {
          upstreamHttpStatus: response.status,
        });
      }
      try {
        return await readOAuthJson(response);
      } catch {
        throw requestError(failureCode, 502, 'Google token response was invalid.');
      }
    }
    const tokens = await tokenRequest({
      code: input.code, client_id: config.clientId, client_secret: config.clientSecret,
      redirect_uri: config.redirectUri, grant_type: 'authorization_code', code_verifier: input.verifier,
    }, 'OAUTH_EXCHANGE_FAILED');
    if (typeof tokens.access_token !== 'string' || typeof tokens.refresh_token !== 'string') {
      throw requestError('OFFLINE_TOKEN_MISSING', 502, 'Google did not provide an offline refresh token.');
    }
    recordStage('authorization_code_exchanged');
    const refreshed = await tokenRequest({
      client_id: config.clientId, client_secret: config.clientSecret,
      refresh_token: tokens.refresh_token, grant_type: 'refresh_token',
    }, 'OAUTH_REFRESH_FAILED');
    if (typeof refreshed.access_token !== 'string') {
      throw requestError('OAUTH_REFRESH_FAILED', 502, 'Google did not provide a refreshed access token.');
    }
    recordStage('offline_refresh_succeeded');
    let response;
    try {
      response = await fetchImpl('https://openidconnect.googleapis.com/v1/userinfo', {
        headers: { Authorization: `Bearer ${refreshed.access_token}` },
        redirect: 'error', signal: AbortSignal.timeout(20000),
      });
    } catch {
      throw requestError('IDENTITY_CHECK_FAILED', 502, 'Google account verification failed.');
    }
    if (!response.ok) {
      throw Object.assign(requestError('IDENTITY_CHECK_FAILED', 502, 'Google account verification failed.'), {
        upstreamHttpStatus: response.status,
      });
    }
    let user;
    try {
      user = await readOAuthJson(response);
    } catch {
      throw requestError('IDENTITY_CHECK_FAILED', 502, 'Google account verification failed.');
    }
    if (user.email_verified !== true || typeof user.email !== 'string' ||
        user.email.trim().toLowerCase() !== config.expectedEmail.trim().toLowerCase()) {
      throw requestError('WRONG_GOOGLE_ACCOUNT', 403, 'The signed-in Google account is not the configured demo account.');
    }
    recordStage('google_account_verified');
    const client = createGmailMcpClient({ getAccessToken: async () => refreshed.access_token, fetchImpl });
    let result;
    try {
      result = await client.callTool('search_threads', {
        query: 'in:inbox', pageSize: 1, view: 'THREAD_VIEW_IDS_ONLY',
      });
    } catch (error) {
      const allowedCodes = new Set([
        'GMAIL_MCP_HTTP_ERROR', 'GMAIL_MCP_RPC_ERROR', 'GMAIL_MCP_AUTH_REQUIRED',
        'GMAIL_MCP_INVALID_RESPONSE', 'GMAIL_MCP_EMPTY_RESPONSE', 'GMAIL_MCP_RESPONSE_TOO_LARGE',
      ]);
      const diagnostic = {
        code: allowedCodes.has(error.code) ? error.code : 'GMAIL_MCP_FAILED',
        ...(Number.isInteger(error.status) ? { httpStatus: error.status } : {}),
        ...(Number.isInteger(error.rpcCode) ? { rpcCode: error.rpcCode } : {}),
        ...(Array.isArray(error.categories) ? { categories: error.categories } : {}),
      };
      return { status: 'failed', stages, diagnostic };
    }
    if (result.resultType === 'input_required') return { status: 'approval_required', stages };
    if (result.isError) return { status: 'failed', stages, diagnostic: { code: 'GMAIL_MCP_TOOL_ERROR' } };
    recordStage('read_only_search_succeeded');
    return { status: 'complete', stages };
  }

  return { start, complete };
}

module.exports = { createGmailDiagnosticsService };
