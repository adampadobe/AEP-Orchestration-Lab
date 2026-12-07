'use strict';

const { randomUUID } = require('node:crypto');
const { createGmailDiagnosticsService } = require('./gmailDiagnostics');

const SERVICE_ERROR_CODES = new Set([
  'CONFIGURATION_REQUIRED', 'OWNER_REQUIRED', 'INVALID_CALLBACK', 'INVALID_STATE',
  'OAUTH_EXCHANGE_FAILED', 'OFFLINE_TOKEN_MISSING', 'OAUTH_REFRESH_FAILED',
  'IDENTITY_CHECK_FAILED', 'WRONG_GOOGLE_ACCOUNT',
]);

function createGmailDiagnosticsHandler({ getConfig, verifyToken, fetchImpl, log = console }) {
  return async (req, res) => {
    res.set('Cache-Control', 'no-store');
    res.set('Referrer-Policy', 'no-referrer');
    const requestId = randomUUID();
    function reject(status, code) {
      log.error('[gmail-diagnostics]', { requestId, code, status });
      return res.status(status).json({ ok: false, code, requestId });
    }
    if (req.method !== 'POST') {
      res.set('Allow', 'POST');
      return reject(405, 'METHOD_NOT_ALLOWED');
    }
    let config;
    try {
      config = getConfig();
    } catch {
      return reject(503, 'CONFIGURATION_REQUIRED');
    }
    let origin;
    try {
      origin = new URL(config.redirectUri).origin;
    } catch (error) {
      if (!(error instanceof TypeError)) throw error;
      return reject(503, 'CONFIGURATION_REQUIRED');
    }
    if (req.headers.origin !== origin) return reject(403, 'ORIGIN_NOT_ALLOWED');
    const bearer = /^Bearer\s+(\S+)$/i.exec(req.headers.authorization || '');
    if (!bearer) return reject(401, 'SIGN_IN_REQUIRED');
    let claims;
    try {
      claims = await verifyToken(bearer[1]);
    } catch {
      return reject(401, 'SIGN_IN_REQUIRED');
    }
    const body = req.body;
    if (!body || typeof body !== 'object' || Array.isArray(body) ||
        !['start', 'complete'].includes(body.action)) {
      return reject(400, 'INVALID_REQUEST');
    }
    const stages = [];
    const service = createGmailDiagnosticsService({
      getConfig, fetchImpl,
      onStage: (stage) => {
        stages.push(stage);
        log.info('[gmail-diagnostics]', { requestId, stage });
      },
    });
    try {
      const result = body.action === 'start'
        ? service.start(claims)
        : await service.complete(claims, body);
      if (body.action === 'complete') {
        log.info('[gmail-diagnostics]', { requestId, status: result.status, diagnostic: result.diagnostic });
      }
      return res.status(200).json({ ok: true, ...result, requestId });
    } catch (error) {
      const known = SERVICE_ERROR_CODES.has(error.code);
      const code = known ? error.code : 'DIAGNOSTICS_FAILED';
      const status = known && Number.isInteger(error.status) && error.status >= 400 && error.status < 600
        ? error.status : 500;
      const upstreamHttpStatus = Number.isInteger(error.upstreamHttpStatus) &&
        error.upstreamHttpStatus >= 100 && error.upstreamHttpStatus <= 599
        ? error.upstreamHttpStatus : undefined;
      log.error('[gmail-diagnostics]', { requestId, action: body.action, code, status, upstreamHttpStatus });
      return res.status(status).json({ ok: false, code, stages, requestId, ...(upstreamHttpStatus ? { upstreamHttpStatus } : {}) });
    }
  };
}

module.exports = { createGmailDiagnosticsHandler };
