'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { buildAudienceAudit, registerAudienceManagementRoutes } = require('../audienceManagementRoutes');

function responseRecorder() {
  return {
    statusCode: 0,
    body: null,
    status(code) { this.statusCode = code; return this; },
    json(value) { this.body = value; return this; },
    send(value) { this.body = value; return this; },
  };
}

function testDeps(service) {
  return {
    onRequest: (_opts, handler) => ({ __handler: handler }),
    profileFnOpts: {},
    setCors: () => {},
    getAdobeAccessToken: async () => 'token',
    ADOBE_CLIENT_ID: { value: () => 'client' },
    ADOBE_IMS_ORG: { value: () => 'org' },
    mcpApiKeyStore: {
      validateUserApiKey: async () => ({ ok: true, keyId: 'key-1', principalUid: 'uid-1', sandbox: 'apalmer' }),
    },
    ownerAuth: { getUserByEmail: async () => ({ uid: 'other-owner', disabled: false }) },
    audienceManagementService: service,
  };
}

describe('audience management route', () => {
  it('surfaces dependency risks and exact confirmation values', () => {
    const audit = buildAudienceAudit({
      id: 'aud-1', name: 'Delete me', originName: 'CUSTOM_UPLOAD', dependencies: ['base'], dependents: ['child'],
    }, 'apalmer');
    assert.equal(audit.review.deleteReviewReady, false);
    assert.equal(audit.confirmation.audience_id, 'aud-1');
    assert.equal(audit.confirmation.expected_name, 'Delete me');
    assert.ok(audit.review.warnings.some((warning) => warning.includes('source system')));
  });

  it('fails closed when confirmed name no longer matches', async () => {
    let deletes = 0;
    const routes = registerAudienceManagementRoutes(testDeps({
      getAudience: async () => ({
        id: 'aud-1', name: 'Current name', type: 'SegmentDefinition', originName: 'REAL_TIME_CUSTOMER_PROFILE', dependencies: [], dependents: [],
      }),
      deleteAudience: async () => { deletes += 1; },
    }));
    const req = {
      method: 'DELETE',
      headers: { 'x-aep-lab-mcp-key': 'secret' },
      query: {},
      body: { sandbox: 'apalmer', audience_id: 'aud-1', expected_name: 'Old name', confirmed: true },
    };
    const res = responseRecorder();
    await routes.audienceManagementProxy.__handler(req, res);
    assert.equal(res.statusCode, 409);
    assert.equal(deletes, 0);
  });

  it('rejects sandbox changes outside the key scope', async () => {
    const routes = registerAudienceManagementRoutes(testDeps({}));
    const req = {
      method: 'GET',
      headers: { 'x-aep-lab-mcp-key': 'secret' },
      query: { sandbox: 'other' },
      body: {},
    };
    const res = responseRecorder();
    await routes.audienceManagementProxy.__handler(req, res);
    assert.equal(res.statusCode, 403);
    assert.match(res.body.error, /scoped to sandbox/);
  });

  it('blocks deletion while dependent audiences remain', async () => {
    let deletes = 0;
    const routes = registerAudienceManagementRoutes(testDeps({
      getAudience: async () => ({
        id: 'aud-1', name: 'Parent', type: 'SegmentDefinition', originName: 'REAL_TIME_CUSTOMER_PROFILE', dependencies: [], dependents: ['child-1'],
      }),
      deleteAudience: async () => { deletes += 1; },
    }));
    const req = {
      method: 'DELETE',
      headers: { 'x-aep-lab-mcp-key': 'secret' },
      query: {},
      body: { sandbox: 'apalmer', audience_id: 'aud-1', expected_name: 'Parent', confirmed: true },
    };
    const res = responseRecorder();
    await routes.audienceManagementProxy.__handler(req, res);
    assert.equal(res.statusCode, 409);
    assert.deepEqual(res.body.dependents, ['child-1']);
    assert.equal(deletes, 0);
  });
  describe('sandbox grant guard', () => {
    function guard(mode, granted) {
      const calls = [];
      return {
        calls,
        async checkPrincipalGrant(principal, sandbox, opts) {
          calls.push({ principal, sandbox, opts });
          if (granted) return { ok: true, decision: 'granted' };
          if (mode === 'report') return { ok: true, decision: 'report_allow' };
          return { ok: false, status: 403, code: 'SANDBOX_GRANT_REQUIRED', message: 'No grant.' };
        },
      };
    }
    const listService = { listAudiences: async () => ({ audiences: [] }) };
    const getReq = () => ({ method: 'GET', headers: { 'x-aep-lab-mcp-key': 'secret' }, query: {}, body: {} });

    it('denies a key whose grant was revoked in enforce mode', async () => {
      const g = guard('enforce', false);
      const routes = registerAudienceManagementRoutes({ ...testDeps(listService), sandboxGrantGuard: g });
      const res = responseRecorder();
      await routes.audienceManagementProxy.__handler(getReq(), res);
      assert.equal(res.statusCode, 403);
      assert.equal(res.body.code, 'SANDBOX_GRANT_REQUIRED');
      assert.equal(g.calls[0].sandbox, 'apalmer');
      assert.deepEqual(g.calls[0].opts, { fn: 'mcpAudiencePrincipal', mutating: false });
      assert.equal(g.calls[0].principal.uid, 'uid-1');
      assert.equal(g.calls[0].principal.authSource, 'mcp_key');
    });

    it('allows in report mode and marks deletes as mutating', async () => {
      const g = guard('report', false);
      const routes = registerAudienceManagementRoutes({ ...testDeps(listService), sandboxGrantGuard: g });
      const res = responseRecorder();
      await routes.audienceManagementProxy.__handler(getReq(), res);
      assert.equal(res.statusCode, 200);
      const del = responseRecorder();
      await routes.audienceManagementProxy.__handler({ ...getReq(), method: 'DELETE', body: {} }, del);
      assert.equal(del.statusCode, 400);
      assert.equal(g.calls[1].opts.mutating, true);
    });

    it('keeps behavior unchanged without a guard', async () => {
      const routes = registerAudienceManagementRoutes(testDeps(listService));
      const res = responseRecorder();
      await routes.audienceManagementProxy.__handler(getReq(), res);
      assert.equal(res.statusCode, 200);
    });

    it('routes owner cross-sandbox reads through the guard', async () => {
      const g = guard('enforce', true);
      const routes = registerAudienceManagementRoutes({
        ...testDeps(listService),
        ownerAuth: { getUserByEmail: async () => ({ uid: 'uid-1', disabled: false }) },
        sandboxGrantGuard: g,
      });
      const res = responseRecorder();
      await routes.audienceManagementProxy.__handler({ ...getReq(), query: { sandbox: 'kirkham' } }, res);
      assert.equal(res.statusCode, 200);
      assert.deepEqual(g.calls.map((c) => c.sandbox), ['apalmer', 'kirkham']);
    });
  });
});
