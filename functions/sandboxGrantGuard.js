'use strict';

/**
 * Per-user sandbox grant authorization for Adobe-reaching Cloud Functions.
 *
 * Modes (SANDBOX_GRANT_ENFORCEMENT):
 *   off     — no principal or grant lookups; every request allowed.
 *   report  — (default) evaluate and log would-deny decisions, but always allow.
 *   enforce_mutating — enforce only on mutating requests; reads behave like report.
 *   enforce — deny with a JSON error unless the principal holds an active grant
 *             for the target sandbox (or is an admin).
 *
 * Log lines never contain uid, email, tokens or keys; a truncated sha256 of the
 * uid is emitted for correlation.
 */

const crypto = require('node:crypto');

const MODES = ['off', 'report', 'enforce_mutating', 'enforce'];
const DEFAULT_ADMIN_EMAILS = ['apalmer@adobe.com'];
const MCP_KEY_HEADER = 'x-aep-lab-mcp-key';
const SANDBOX_PATTERN = /^[a-z0-9][a-z0-9_-]{0,47}$/;

function resolveEnforcementMode(env = process.env) {
  const raw = String((env && env.SANDBOX_GRANT_ENFORCEMENT) || '').trim().toLowerCase();
  return MODES.includes(raw) ? raw : 'report';
}

function parseEmailList(value) {
  return String(value || '')
    .split(',')
    .map((entry) => entry.trim().toLowerCase())
    .filter(Boolean);
}

function hashUid(uid) {
  const value = String(uid || '').trim();
  return value ? crypto.createHash('sha256').update(value, 'utf8').digest('hex').slice(0, 12) : null;
}

function localNormalizeSandboxName(value) {
  const sandbox = String(value || '').trim().toLowerCase();
  return SANDBOX_PATTERN.test(sandbox) ? sandbox : '';
}

function deny(status, code, message) {
  return { ok: false, status, code, message };
}

function isAnonymousToken(decoded) {
  if (!decoded) return false;
  const provider = decoded.firebase && decoded.firebase.sign_in_provider;
  return provider === 'anonymous' || decoded.signInProvider === 'anonymous' || decoded.isAnonymous === true;
}

function hasHeader(req, name) {
  const headers = (req && req.headers) || {};
  return Boolean(String(headers[name] || '').trim());
}

function defaultSetCors(res) {
  require('./httpCors').setCors(res);
}

function corsAlreadySet(res) {
  try {
    if (typeof res.get === 'function' && res.get('Access-Control-Allow-Origin')) return true;
    if (typeof res.getHeader === 'function' && res.getHeader('Access-Control-Allow-Origin')) return true;
  } catch {
    return false;
  }
  return false;
}

/** Send a denied guard result as JSON, keeping CORS headers so browsers can read it. */
function respondSandboxGrantDenied(res, result, setCors = defaultSetCors) {
  if (!corsAlreadySet(res)) setCors(res);
  res.status(result.status).json({ error: result.message, code: result.code });
}

function createSandboxGrantGuard({
  sandboxAccessService,
  verifyIdTokenFromRequest,
  isLabApproved,
  resolveMcpPrincipal,
  adminEmails = [],
  adminUids = [],
  mode,
  logger = console,
  env = process.env,
  setCors = defaultSetCors,
} = {}) {
  const effectiveMode = MODES.includes(mode) ? mode : resolveEnforcementMode(env);
  const admins = new Set([
    ...DEFAULT_ADMIN_EMAILS,
    ...parseEmailList(env && env.LAB_SANDBOX_GRANT_ADMIN_EMAILS),
    ...(Array.isArray(adminEmails) ? adminEmails : parseEmailList(adminEmails)).map((e) => String(e || '').trim().toLowerCase()),
  ].filter(Boolean));
  // Some principals (Portal ID-token, generation-prefs) carry no email, so admins can also be listed by uid.
  const adminUidSet = new Set([
    ...String((env && env.LAB_SANDBOX_GRANT_ADMIN_UIDS) || '').split(','),
    ...(Array.isArray(adminUids) ? adminUids : String(adminUids || '').split(',')),
  ].map((u) => String(u || '').trim()).filter(Boolean));

  function normalizeSandbox(value) {
    const fn = sandboxAccessService && sandboxAccessService.normalizeSandboxName;
    return typeof fn === 'function' ? fn(value) : localNormalizeSandboxName(value);
  }

  function log(entry) {
    const line = JSON.stringify({ type: 'sandbox-grant-check', ...entry, mode: effectiveMode });
    const write = (logger && (logger.info || logger.log)) || console.log;
    try {
      write.call(logger, line);
    } catch {
      // Logging must never break the request path.
    }
  }

  function finalize(result, { fn, sandbox, principal, mutating, allowAnonymous }) {
    if (result.ok) return result;
    const softAllow = effectiveMode === 'report' || allowAnonymous
      || (effectiveMode === 'enforce_mutating' && !mutating);
    log({
      fn: fn || null,
      sandbox: sandbox || null,
      authSource: (principal && principal.authSource) || null,
      decision: softAllow ? 'report_allow' : 'deny',
      code: result.code,
      mutating: Boolean(mutating),
      uidHash: principal ? hashUid(principal.uid) : null,
    });
    if (softAllow) return { ok: true, decision: 'report_allow', principal: principal || null, code: result.code };
    return result;
  }

  async function evaluate(principal, sandbox, { principalOnly = false } = {}) {
    if (!principal || !principal.uid || principal.anonymous) {
      return deny(401, 'AUTH_REQUIRED', 'Sign in to the lab (or use an MCP key) to access this sandbox.');
    }
    const authSource = principal.authSource || 'firebase';
    if (authSource === 'firebase' && principal.labApproved !== true) {
      let approved;
      try {
        approved = await isLabApproved(principal.uid);
      } catch {
        return deny(503, 'SANDBOX_GRANT_UNAVAILABLE', 'Sandbox access check is temporarily unavailable.');
      }
      if (!approved) return deny(403, 'LAB_APPROVAL_REQUIRED', 'Lab account approval is required.');
    }
    if (principalOnly) return { ok: true, decision: 'granted', principal };
    if ((authSource === 'mcp_key' || authSource === 'ims') && principal.keySandbox) {
      if (normalizeSandbox(principal.keySandbox) !== sandbox) {
        return deny(403, 'SANDBOX_SCOPE_MISMATCH', 'This MCP key is scoped to a different sandbox.');
      }
    }
    const email = String(principal.email || '').trim().toLowerCase();
    if (email && admins.has(email) && principal.emailVerified !== false) {
      return { ok: true, decision: 'admin', principal };
    }
    if (adminUidSet.has(String(principal.uid).trim())) {
      return { ok: true, decision: 'admin', principal };
    }
    let granted;
    try {
      granted = await sandboxAccessService.hasGrant(principal.uid, sandbox);
    } catch {
      return deny(503, 'SANDBOX_GRANT_UNAVAILABLE', 'Sandbox access check is temporarily unavailable.');
    }
    if (!granted) {
      return deny(403, 'SANDBOX_GRANT_REQUIRED', `Request access to sandbox "${sandbox}" before using it.`);
    }
    return { ok: true, decision: 'granted', principal };
  }

  async function resolvePrincipal(req) {
    if (hasHeader(req, MCP_KEY_HEADER)) {
      return resolveMcpPrincipal ? resolveMcpPrincipal(req) : null;
    }
    const decoded = verifyIdTokenFromRequest ? await verifyIdTokenFromRequest(req) : null;
    if (decoded && decoded.uid) {
      if (isAnonymousToken(decoded)) return { anonymous: true, authSource: 'firebase' };
      return {
        uid: String(decoded.uid).trim().slice(0, 128),
        email: decoded.email ? String(decoded.email).trim().toLowerCase() : null,
        emailVerified: decoded.email_verified === false ? false : undefined,
        authSource: 'firebase',
      };
    }
    return resolveMcpPrincipal ? resolveMcpPrincipal(req) : null;
  }

  async function checkPrincipalGrant(principal, sandbox, { fn, mutating = false, allowAnonymous = false } = {}) {
    if (effectiveMode === 'off') return { ok: true, decision: 'off', principal: principal || null };
    const name = normalizeSandbox(sandbox);
    const context = { fn, sandbox: name || null, principal, mutating, allowAnonymous };
    if (!name) return finalize(deny(400, 'SANDBOX_INVALID', 'A valid sandbox name is required.'), context);
    let result;
    try {
      result = await evaluate(principal, name);
    } catch {
      result = deny(503, 'SANDBOX_GRANT_UNAVAILABLE', 'Sandbox access check is temporarily unavailable.');
    }
    return finalize(result, context);
  }

  async function authorizeRequest(req, {
    sandbox, fn, mutating = false, allowAnonymous = false, principalOnly = false,
  } = {}) {
    if (effectiveMode === 'off' || (req && req.method === 'OPTIONS')) {
      return { ok: true, decision: 'off', principal: null };
    }
    const name = sandbox ? normalizeSandbox(sandbox) : '';
    if (!name && !principalOnly) {
      return finalize(deny(400, 'SANDBOX_INVALID', 'A valid sandbox name is required.'), {
        fn, sandbox: null, principal: null, mutating, allowAnonymous,
      });
    }
    let principal = null;
    try {
      principal = await resolvePrincipal(req);
    } catch {
      principal = null;
    }
    const validPrincipal = principal && principal.uid && !principal.anonymous ? principal : null;
    const context = { fn, sandbox: name || null, principal: validPrincipal, mutating, allowAnonymous };
    let result;
    try {
      result = await evaluate(principal, name, { principalOnly });
    } catch {
      result = deny(503, 'SANDBOX_GRANT_UNAVAILABLE', 'Sandbox access check is temporarily unavailable.');
    }
    return finalize(result, context);
  }

  /**
   * Extension beyond the shared contract: `principalOnly: true` (for sandbox-less routes) only
   * requires a signed-in, lab-approved principal; no sandbox validation or grant lookup.
   */
  function withSandboxGrant(handler, {
    fn, resolveSandbox, mutating = false, allowAnonymous = false, principalOnly = false,
  } = {}) {
    return async (req, res) => {
      if (req.method === 'OPTIONS') return handler(req, res);
      let sandbox = '';
      try {
        sandbox = resolveSandbox ? await resolveSandbox(req) : '';
      } catch {
        sandbox = '';
      }
      if (effectiveMode === 'off') {
        return handler(req, res, { principal: null, sandbox: normalizeSandbox(sandbox) || null, decision: 'off' });
      }
      const result = await authorizeRequest(req, {
        sandbox,
        fn,
        mutating: typeof mutating === 'function' ? Boolean(mutating(req)) : Boolean(mutating),
        allowAnonymous: typeof allowAnonymous === 'function' ? Boolean(allowAnonymous(req)) : Boolean(allowAnonymous),
        principalOnly: Boolean(principalOnly),
      });
      if (!result.ok) {
        respondSandboxGrantDenied(res, result, setCors);
        return undefined;
      }
      return handler(req, res, {
        principal: result.principal || null,
        sandbox: normalizeSandbox(sandbox) || null,
        decision: result.decision,
      });
    };
  }

  return {
    mode: effectiveMode,
    checkPrincipalGrant,
    authorizeRequest,
    withSandboxGrant,
  };
}

/**
 * Build `(fn, grantOpts) => (fnOpts, handler) => onRequest(...)` so route modules can
 * guard a handler with a one-line change. When no guard is supplied the handler is
 * registered unchanged.
 */
function createGrantedOnRequest(onRequest, guard, defaults = {}) {
  return (fn, grantOpts = {}) => (fnOpts, handler) => onRequest(
    fnOpts,
    guard ? guard.withSandboxGrant(handler, { fn, ...defaults, ...grantOpts }) : handler,
  );
}

module.exports = {
  MODES,
  DEFAULT_ADMIN_EMAILS,
  resolveEnforcementMode,
  createSandboxGrantGuard,
  createGrantedOnRequest,
  respondSandboxGrantDenied,
  hashUid,
};
