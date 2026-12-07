'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const {
  resolveEnforcementMode,
  createSandboxGrantGuard,
  createGrantedOnRequest,
  hashUid,
} = require('../sandboxGrantGuard');

const UID = 'user-uid-123';
const EMAIL = 'someone@example.com';

function makeGuard(options = {}) {
  const lines = [];
  const calls = { hasGrant: 0, verify: 0, approved: 0, mcp: 0 };
  const grants = options.grants || { [UID]: ['apalmer'] };
  const guard = createSandboxGrantGuard({
    mode: options.mode || 'enforce',
    env: options.env || {},
    logger: { info: (line) => lines.push(line) },
    setCors: (res) => res.set('Access-Control-Allow-Origin', '*'),
    sandboxAccessService: {
      normalizeSandboxName: (v) => {
        const s = String(v || '').trim().toLowerCase();
        return /^[a-z0-9][a-z0-9_-]{0,47}$/.test(s) ? s : '';
      },
      hasGrant: async (uid, sandbox) => {
        calls.hasGrant += 1;
        if (options.grantThrows) throw new Error('firestore down');
        return (grants[uid] || []).includes(sandbox);
      },
    },
    verifyIdTokenFromRequest: async (req) => {
      calls.verify += 1;
      return (req.headers && req.headers.__decoded) || null;
    },
    isLabApproved: async () => {
      calls.approved += 1;
      return options.labApproved !== false;
    },
    resolveMcpPrincipal: async (req) => {
      calls.mcp += 1;
      return (req.headers && req.headers.__mcp) || null;
    },
    adminEmails: options.adminEmails || [],
  });
  return { guard, lines, calls };
}

function req({ method = 'GET', decoded, mcp, mcpKey } = {}) {
  const headers = {};
  if (decoded) headers.__decoded = decoded;
  if (mcp) headers.__mcp = mcp;
  if (mcpKey) headers['x-aep-lab-mcp-key'] = mcpKey;
  return { method, headers, query: {}, body: {} };
}

function res() {
  const out = { statusCode: 200, headers: {}, body: undefined };
  out.set = (k, v) => { out.headers[k.toLowerCase()] = v; return out; };
  out.get = (k) => out.headers[k.toLowerCase()];
  out.status = (code) => { out.statusCode = code; return out; };
  out.json = (b) => { out.body = b; return out; };
  out.send = (b) => { out.body = b; return out; };
  return out;
}

const user = (extra = {}) => ({ uid: UID, email: EMAIL, firebase: { sign_in_provider: 'google.com' }, ...extra });

describe('resolveEnforcementMode', () => {
  it('defaults to report and rejects invalid values', () => {
    assert.equal(resolveEnforcementMode({}), 'report');
    assert.equal(resolveEnforcementMode({ SANDBOX_GRANT_ENFORCEMENT: 'bogus' }), 'report');
    assert.equal(resolveEnforcementMode({ SANDBOX_GRANT_ENFORCEMENT: ' Enforce ' }), 'enforce');
    assert.equal(resolveEnforcementMode({ SANDBOX_GRANT_ENFORCEMENT: 'off' }), 'off');
  });
});

describe('sandboxGrantGuard.authorizeRequest (enforce)', () => {
  it('grants a lab-approved user holding a grant', async () => {
    const { guard } = makeGuard();
    const r = await guard.authorizeRequest(req({ decoded: user() }), { sandbox: 'APalmer', fn: 't' });
    assert.equal(r.ok, true);
    assert.equal(r.decision, 'granted');
  });

  it('returns 400 SANDBOX_INVALID for invalid sandbox', async () => {
    const { guard } = makeGuard();
    const r = await guard.authorizeRequest(req({ decoded: user() }), { sandbox: '../etc', fn: 't' });
    assert.deepEqual([r.ok, r.status, r.code], [false, 400, 'SANDBOX_INVALID']);
  });

  it('returns 401 AUTH_REQUIRED without a principal and for anonymous Firebase tokens', async () => {
    const { guard } = makeGuard();
    const none = await guard.authorizeRequest(req(), { sandbox: 'apalmer', fn: 't' });
    assert.deepEqual([none.status, none.code], [401, 'AUTH_REQUIRED']);
    const anon = await guard.authorizeRequest(
      req({ decoded: { uid: 'anon', firebase: { sign_in_provider: 'anonymous' } } }),
      { sandbox: 'apalmer', fn: 't' },
    );
    assert.deepEqual([anon.status, anon.code], [401, 'AUTH_REQUIRED']);
  });

  it('returns 403 LAB_APPROVAL_REQUIRED for unapproved Firebase users', async () => {
    const { guard } = makeGuard({ labApproved: false });
    const r = await guard.authorizeRequest(req({ decoded: user() }), { sandbox: 'apalmer', fn: 't' });
    assert.deepEqual([r.status, r.code], [403, 'LAB_APPROVAL_REQUIRED']);
  });

  it('returns 403 SANDBOX_SCOPE_MISMATCH for an MCP key scoped elsewhere', async () => {
    const { guard, calls } = makeGuard();
    const mcp = { uid: UID, email: EMAIL, keySandbox: 'other', authSource: 'mcp_key' };
    const r = await guard.authorizeRequest(req({ mcpKey: 'k', mcp }), { sandbox: 'apalmer', fn: 't' });
    assert.deepEqual([r.status, r.code], [403, 'SANDBOX_SCOPE_MISMATCH']);
    assert.equal(calls.verify, 0, 'MCP key header must not fall through to ID token');
    assert.equal(calls.approved, 0, 'MCP principals skip lab approval');
  });

  it('grants a matching MCP key principal with a grant', async () => {
    const { guard } = makeGuard();
    const mcp = { uid: UID, email: EMAIL, keySandbox: 'apalmer', authSource: 'mcp_key' };
    const r = await guard.authorizeRequest(req({ mcpKey: 'k', mcp }), { sandbox: 'apalmer', fn: 't' });
    assert.equal(r.decision, 'granted');
  });

  it('returns 403 SANDBOX_GRANT_REQUIRED without a grant', async () => {
    const { guard } = makeGuard();
    const r = await guard.authorizeRequest(req({ decoded: user() }), { sandbox: 'other', fn: 't' });
    assert.deepEqual([r.status, r.code], [403, 'SANDBOX_GRANT_REQUIRED']);
  });

  it('returns 503 SANDBOX_GRANT_UNAVAILABLE when the grant lookup throws', async () => {
    const { guard } = makeGuard({ grantThrows: true });
    const r = await guard.authorizeRequest(req({ decoded: user() }), { sandbox: 'apalmer', fn: 't' });
    assert.deepEqual([r.status, r.code], [503, 'SANDBOX_GRANT_UNAVAILABLE']);
  });

  it('exempts default and env-listed admins without a grant lookup', async () => {
    const { guard, calls } = makeGuard({ env: { LAB_SANDBOX_GRANT_ADMIN_EMAILS: 'Boss@Example.com, x@y.z' } });
    const a = await guard.authorizeRequest(req({ decoded: user({ email: 'APalmer@adobe.com' }) }), { sandbox: 'any', fn: 't' });
    const b = await guard.authorizeRequest(req({ decoded: user({ email: 'boss@example.com' }) }), { sandbox: 'any', fn: 't' });
    assert.equal(a.decision, 'admin');
    assert.equal(b.decision, 'admin');
    assert.equal(calls.hasGrant, 0);
  });

  it('enforce_mutating denies writes but only reports reads', async () => {
    const { guard } = makeGuard({ mode: 'enforce_mutating' });
    const stranger = { uid: 'stranger', authSource: 'mcp_key' };
    const read = await guard.checkPrincipalGrant(stranger, 'apalmer', { fn: 't', mutating: false });
    const write = await guard.checkPrincipalGrant(stranger, 'apalmer', { fn: 't', mutating: true });
    assert.equal(read.ok, true);
    assert.equal(read.decision, 'report_allow');
    assert.equal(write.ok, false);
    assert.equal(write.code, 'SANDBOX_GRANT_REQUIRED');
  });

  it('exempts env-listed admin uids for principals without an email', async () => {
    const { guard, calls } = makeGuard({ env: { LAB_SANDBOX_GRANT_ADMIN_UIDS: 'other, admin-uid-9' } });
    const a = await guard.checkPrincipalGrant({ uid: 'admin-uid-9', authSource: 'mcp_key' }, 'any', { fn: 't' });
    const b = await guard.checkPrincipalGrant({ uid: 'not-admin', authSource: 'mcp_key' }, 'any', { fn: 't' });
    assert.equal(a.decision, 'admin');
    assert.equal(b.ok, false);
    assert.equal(b.code, 'SANDBOX_GRANT_REQUIRED');
    assert.equal(calls.hasGrant, 1);
  });

  it('soft-allows allowAnonymous routes in enforce mode and logs the would-deny', async () => {
    const { guard, lines } = makeGuard();
    const r = await guard.authorizeRequest(req(), { sandbox: 'apalmer', fn: 'pub', allowAnonymous: true });
    assert.equal(r.ok, true);
    assert.equal(r.decision, 'report_allow');
    assert.equal(lines.length, 1);
    assert.equal(JSON.parse(lines[0]).code, 'AUTH_REQUIRED');
  });

  it('principalOnly skips sandbox validation and grant lookup', async () => {
    const { guard, calls } = makeGuard();
    const r = await guard.authorizeRequest(req({ decoded: user() }), { fn: 'edge', principalOnly: true });
    assert.equal(r.ok, true);
    assert.equal(calls.hasGrant, 0);
    const none = await guard.authorizeRequest(req(), { fn: 'edge', principalOnly: true });
    assert.equal(none.code, 'AUTH_REQUIRED');
  });
});

describe('sandboxGrantGuard modes and logging', () => {
  it('report mode converts denials to report_allow with a structured log free of uid/email', async () => {
    const { guard, lines } = makeGuard({ mode: 'report' });
    const r = await guard.authorizeRequest(req({ decoded: user() }), { sandbox: 'other', fn: 'aepProxy', mutating: true });
    assert.deepEqual([r.ok, r.decision, r.code], [true, 'report_allow', 'SANDBOX_GRANT_REQUIRED']);
    assert.equal(lines.length, 1);
    const entry = JSON.parse(lines[0]);
    assert.deepEqual(
      { type: entry.type, fn: entry.fn, sandbox: entry.sandbox, authSource: entry.authSource, decision: entry.decision, code: entry.code, mode: entry.mode },
      { type: 'sandbox-grant-check', fn: 'aepProxy', sandbox: 'other', authSource: 'firebase', decision: 'report_allow', code: 'SANDBOX_GRANT_REQUIRED', mode: 'report' },
    );
    assert.equal(entry.uidHash, hashUid(UID));
    assert.ok(!lines[0].includes(UID));
    assert.ok(!lines[0].includes(EMAIL));
  });

  it('enforce mode logs denials as deny', async () => {
    const { guard, lines } = makeGuard();
    await guard.authorizeRequest(req({ decoded: user() }), { sandbox: 'other', fn: 't' });
    assert.equal(JSON.parse(lines[0]).decision, 'deny');
  });

  it('off mode performs no lookups', async () => {
    const { guard, calls, lines } = makeGuard({ mode: 'off' });
    const r = await guard.authorizeRequest(req({ decoded: user() }), { sandbox: 'other', fn: 't' });
    const p = await guard.checkPrincipalGrant({ uid: UID, authSource: 'firebase' }, 'other', { fn: 't' });
    assert.equal(r.decision, 'off');
    assert.equal(p.decision, 'off');
    assert.deepEqual(calls, { hasGrant: 0, verify: 0, approved: 0, mcp: 0 });
    assert.equal(lines.length, 0);
  });

  it('checkPrincipalGrant evaluates a pre-resolved principal', async () => {
    const { guard } = makeGuard();
    const ok = await guard.checkPrincipalGrant({ uid: UID, authSource: 'mcp_key', keySandbox: 'apalmer' }, 'apalmer', { fn: 't' });
    const no = await guard.checkPrincipalGrant(null, 'apalmer', { fn: 't' });
    assert.equal(ok.decision, 'granted');
    assert.equal(no.code, 'AUTH_REQUIRED');
  });
});

describe('withSandboxGrant / createGrantedOnRequest', () => {
  it('passes OPTIONS through untouched', async () => {
    const { guard, calls } = makeGuard();
    let args;
    const wrapped = guard.withSandboxGrant((...a) => { args = a; }, { fn: 't', resolveSandbox: () => 'apalmer' });
    await wrapped(req({ method: 'OPTIONS' }), res());
    assert.equal(args.length, 2);
    assert.equal(calls.verify, 0);
  });

  it('responds with JSON error + CORS on deny in enforce mode', async () => {
    const { guard } = makeGuard();
    let called = false;
    const wrapped = guard.withSandboxGrant(() => { called = true; }, { fn: 't', resolveSandbox: () => 'other' });
    const r = res();
    await wrapped(req({ decoded: user() }), r);
    assert.equal(called, false);
    assert.equal(r.statusCode, 403);
    assert.deepEqual(r.body, { error: r.body.error, code: 'SANDBOX_GRANT_REQUIRED' });
    assert.equal(r.headers['access-control-allow-origin'], '*');
  });

  it('passes ctx as the third handler argument when allowed', async () => {
    const { guard } = makeGuard();
    let ctx;
    const wrapped = guard.withSandboxGrant((_q, _s, c) => { ctx = c; }, { fn: 't', resolveSandbox: () => 'APALMER' });
    await wrapped(req({ decoded: user() }), res());
    assert.equal(ctx.sandbox, 'apalmer');
    assert.equal(ctx.decision, 'granted');
    assert.equal(ctx.principal.uid, UID);
  });

  it('registers the raw handler when no guard is supplied', () => {
    const handler = () => {};
    const onRequest = (opts, h) => ({ opts, h });
    const fn = createGrantedOnRequest(onRequest, undefined, {})('x', {})({ region: 'r' }, handler);
    assert.equal(fn.h, handler);
  });
});
