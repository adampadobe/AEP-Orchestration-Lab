'use strict';

const { readOAuthJson } = require('./gmailOAuthResponse');

function failure(code, status = 502) {
  return Object.assign(new Error(code), { code, status });
}

function createGmailTokenProvider({ credentials, getConfig, pauseScheduler, fetchImpl = fetch, onStage = () => {} }) {
  if (!credentials || typeof credentials.getServerCredential !== 'function' ||
      typeof credentials.markReconnectNeeded !== 'function' || typeof getConfig !== 'function' ||
      typeof pauseScheduler !== 'function') throw new TypeError('Invalid Gmail token provider dependencies.');

  // The returned token is for trusted server-side MCP calls only.
  return async function getAccessToken(principal) {
    const config = getConfig();
    if (!config || typeof config.clientId !== 'string' || !config.clientId ||
        typeof config.clientSecret !== 'string' || !config.clientSecret) {
      throw failure('GMAIL_REFRESH_CONFIG', 503);
    }
    const credential = await credentials.getServerCredential(principal);
    let response;
    try {
      response = await fetchImpl('https://oauth2.googleapis.com/token', {
        method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          client_id: config.clientId, client_secret: config.clientSecret,
          refresh_token: credential.refreshToken, grant_type: 'refresh_token',
        }),
        redirect: 'error', signal: AbortSignal.timeout(20000),
      });
    } catch { throw failure('GMAIL_REFRESH_FAILED'); }
    let data;
    try { data = await readOAuthJson(response); } catch { throw failure('GMAIL_REFRESH_FAILED'); }
    if (!response.ok) {
      if (data && data.error === 'invalid_grant') {
        await pauseScheduler(principal);
        await credentials.markReconnectNeeded(principal, credential.revision);
        onStage('reconnect_required');
        throw failure('GMAIL_RECONNECT_NEEDED', 409);
      }
      throw failure('GMAIL_REFRESH_FAILED');
    }
    if (!data || typeof data.access_token !== 'string' || !data.access_token) {
      throw failure('GMAIL_REFRESH_FAILED');
    }
    onStage('refresh_succeeded');
    return data.access_token;
  };
}

module.exports = { createGmailTokenProvider };
