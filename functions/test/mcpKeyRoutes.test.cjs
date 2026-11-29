'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { registerMcpKeyRoutes } = require('../mcpKeyRoutes');
const mcpApiKeyStore = require('../mcpApiKeyStore');

function stubGuard(mode, grants = {}) {
  const calls = [];
  return {
    mode,
    calls,
    async checkPrincipalGrant(principal, sandbox, opts) {
      calls.push({ principal, sandbox, opts });
      if ((grants[principal.uid] || []).includes(sandbox)) return { ok: true, decision: 'granted' };
      if (mode === 'report') return { ok: true, decision: 'report_allow' };
      return { ok: false, status: 403, code: 'SANDBOX_GRANT_REQUIRED', message: `No grant for ${sandbox}.` };
    },
  };
}

function buildHandler({ guard, keys = [], granted } = {}) {
  const created = [];
  const rotated = [];
  const deps = {
    onRequest: (_opts, handler) => handler,
    CONSENT_STORE_FN_OPTS: {},
    setCors() {},
    labUserSandboxStore: {
      verifyIdTokenFromRequest: async () => 'uid-1',
      getWorkspaceProfile: async () => null,
    },
    labWorkspaceAuthService: {
      getLabAccessStatusFromIdTokenRequest: async () => ({ status: 'approved' }),
    },
    mcpApiKeyStore: {
      normalizeSandboxName: mcpApiKeyStore.normalizeSandboxName,
      pickKeyForSandbox: mcpApiKeyStore.pickKeyForSandbox,
      pickCurrentKey: mcpApiKeyStore.pickCurrentKey,
      workspaceSandboxCandidates: () => [],
      MAX_ACTIVE_KEYS_PER_SANDBOX: 3,
      listKeysForUser: async () => keys,
      createKey: async (input) => {
        created.push(input);
        return { key: 'secret', keyId: 'k1', sandbox: input.sandbox, allowedSandboxes: [input.sandbox] };
      },
      rotateKey: async (uid, keyId) => {
        rotated.push({ uid, keyId });
        return { key: 'secret2', keyId, sandbox: 'apalmer', allowedSandboxes: ['apalmer'] };
      },
    },
    ...(guard && { sandboxGrantGuard: guard }),
    ...(granted && { sandboxAccessService: { getGrantedSandboxes: async () => granted } }),
  };
  const handler = registerMcpKeyRoutes(deps).labMcpKeys;
  async function invoke(request) {
    const res = {
      statusCode: 0,
      body: null,
      status(code) { this.statusCode = code; return this; },
      json(body) { this.body = body; return this; },
      send(body) { this.body = body; return this; },
    };
    await handler({
      headers: {},
      get: () => 'Bearer id-token',
      query: {},
      body: {},
      path: '/api/lab/mcp-keys',
      ...request,
    }, res);
    return res;
  }
  return { invoke, created, rotated };
}

const createReq = (sandbox) => ({ method: 'POST', body: { sandbox } });
const rotateReq = { method: 'POST', body: { action: 'rotate', keyId: 'k1' } };

test('key creation requires a grant for the requested sandbox in enforce mode', async () => {
  const denied = buildHandler({ guard: stubGuard('enforce') });
  const res = await denied.invoke(createReq('apalmer'));
  assert.equal(res.statusCode, 403);
  assert.equal(res.body.code, 'SANDBOX_GRANT_REQUIRED');
  assert.equal(denied.created.length, 0);

  const guard = stubGuard('enforce', { 'uid-1': ['apalmer'] });
  const granted = buildHandler({ guard });
  assert.equal((await granted.invoke(createReq('apalmer'))).statusCode, 201);
  assert.deepEqual(guard.calls[0].opts, { fn: 'labMcpKeys', mutating: true });
  assert.equal(guard.calls[0].principal.authSource, 'id_token');

  const other = await granted.invoke(createReq('kirkham'));
  assert.equal(other.statusCode, 403);
  assert.equal(granted.created.length, 1);
});

test('rotation re-checks the stored key sandbox so a revoked grant blocks it', async () => {
  const keys = [{ keyId: 'k1', sandbox: 'apalmer', allowedSandboxes: ['apalmer'], revoked: false }];
  const revoked = buildHandler({ guard: stubGuard('enforce'), keys });
  const res = await revoked.invoke(rotateReq);
  assert.equal(res.statusCode, 403);
  assert.equal(res.body.code, 'SANDBOX_GRANT_REQUIRED');
  assert.equal(revoked.rotated.length, 0);

  const allowed = buildHandler({ guard: stubGuard('enforce', { 'uid-1': ['apalmer'] }), keys });
  assert.equal((await allowed.invoke(rotateReq)).statusCode, 200);
  assert.equal(allowed.rotated.length, 1);
});

test('report mode and an absent guard keep creation and rotation working', async () => {
  const keys = [{ keyId: 'k1', sandbox: 'apalmer', allowedSandboxes: ['apalmer'], revoked: false }];
  for (const guard of [stubGuard('report'), undefined]) {
    const app = buildHandler({ guard, keys });
    assert.equal((await app.invoke(createReq('apalmer'))).statusCode, 201);
    assert.equal((await app.invoke(rotateReq)).statusCode, 200);
  }
});

test('guard failures fail closed with SANDBOX_GRANT_UNAVAILABLE', async () => {
  const app = buildHandler({ guard: { checkPrincipalGrant: async () => { throw new Error('down'); } } });
  const res = await app.invoke(createReq('apalmer'));
  assert.equal(res.statusCode, 503);
  assert.equal(res.body.code, 'SANDBOX_GRANT_UNAVAILABLE');
});

test('GET returns grantedSandboxes only when the access service is wired', async () => {
  const withGrants = await buildHandler({ granted: ['apalmer'] }).invoke({ method: 'GET' });
  assert.equal(withGrants.statusCode, 200);
  assert.deepEqual(withGrants.body.grantedSandboxes, ['apalmer']);
  const without = await buildHandler().invoke({ method: 'GET' });
  assert.equal(without.statusCode, 200);
  assert.equal('grantedSandboxes' in without.body, false);
});
