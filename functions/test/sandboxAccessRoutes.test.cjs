'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { registerLabRoutes } = require('../labRoutes');

function createRouteHarness(options = {}) {
  const calls = [];
  const secrets = { value: () => 'configured-secret' };
  const sandboxAccessService = {
    normalizeSandboxName: (value) => /^[a-z0-9][a-z0-9_-]{0,47}$/.test(String(value || '').trim().toLowerCase())
      ? String(value).trim().toLowerCase()
      : '',
    getGrantedSandboxes: async () => [],
    listRequests: async () => [],
    requestGrant: async (request) => {
      calls.push({ type: 'requestGrant', request });
      return { status: 'created', requestId: 'a'.repeat(64), token: 'b'.repeat(64), sandbox: request.sandbox };
    },
    markNotificationSent: async (...args) => calls.push({ type: 'notificationSent', args }),
    markNotificationFailed: async (...args) => calls.push({ type: 'notificationFailed', args }),
    getApprovalRequest: async () => ({
      requestId: 'a'.repeat(64),
      uid: 'user-1',
      email: 'person@adobe.com',
      sandbox: 'demo',
    }),
    approveRequest: async (input) => {
      calls.push({ type: 'approveRequest', input });
      return { status: 'approved', sandbox: 'demo' };
    },
  };
  const labWorkspaceAuthService = {
    getLabAccessStatusFromIdTokenRequest: async () => ({ ok: true, status: options.approved === false ? 'pending' : 'approved' }),
    resolveBaseUrl: () => 'https://aep-orchestration-lab.web.app',
    sendSandboxGrantNotification: async (input) => {
      calls.push({ type: 'notification', input });
      return { sent: true };
    },
  };
  const deps = {
    onRequest: (...args) => args[args.length - 1],
    profileFnOpts: {},
    CONSENT_STORE_FN_OPTS: { environmentVariables: {} },
    PROFILE_FN_SECRETS: [],
    setCors: () => {},
    resolveSandboxFromQuery: () => '',
    labHostingOriginForFunctionConfig: () => 'https://aep-orchestration-lab.web.app',
    EASTER_EGG_MAILGUN_API_KEY: secrets,
    EASTER_EGG_MAILGUN_DOMAIN: secrets,
    envBarConfigStore: {},
    labUserSandboxStore: {
      verifyIdTokenClaimsFromRequest: async (req) => req.headers.authorization === 'Bearer valid-token'
        ? { uid: 'user-1', email: 'person@adobe.com' }
        : null,
    },
    envBarPreferencesStore: {},
    labRtdbProvisionService: {},
    labWorkspaceAuthService,
    sandboxAccessService,
    getAdobeAccessToken: async () => 'adobe-token',
    ADOBE_CLIENT_ID: secrets,
    ADOBE_IMS_ORG: secrets,
    sandboxesList: { listActiveSandboxes: async () => [{ name: 'demo' }, { name: 'prod' }] },
    labProfileGenerationPrefsStore: {},
    labProfileRecentGeneratedStore: {},
    labGenerationPrefsAuth: {},
    labMcpFirstRunService: {},
    labDemoConfigService: {},
    labDemoAssetService: {},
    brandScrapeStore: {},
    imageHostingLibrary: {},
    mcpApiKeyStore: {},
    labDemoCustomerService: {},
  };
  return { routes: registerLabRoutes(deps), calls };
}

function createRequest(method, { token = 'valid-token', body = {}, query = {} } = {}) {
  return {
    method,
    headers: token ? { authorization: `Bearer ${token}` } : {},
    body,
    query,
    get: (name) => name.toLowerCase() === 'authorization' && token ? `Bearer ${token}` : '',
  };
}

function createResponse() {
  return {
    statusCode: 200,
    headers: {},
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
    send(body) { this.body = body; return this; },
    set(name, value) { this.headers[name] = value; return this; },
  };
}

describe('sandbox access routes', () => {
  it('requires an approved Adobe user before inventory or grant actions', async () => {
    const { routes, calls } = createRouteHarness();
    const response = createResponse();
    await routes.labSandboxAccess(createRequest('GET', { token: '' }), response);
    assert.equal(response.statusCode, 401);
    assert.equal(calls.length, 0);

    const unapproved = createRouteHarness({ approved: false });
    const denied = createResponse();
    await unapproved.routes.labSandboxAccess(createRequest('GET'), denied);
    assert.equal(denied.statusCode, 403);
    assert.equal(unapproved.calls.length, 0);
  });

  it('accepts only active sandboxes and sends a one-time approval link without granting access', async () => {
    const { routes, calls } = createRouteHarness();
    const rejected = createResponse();
    await routes.labSandboxAccess(createRequest('POST', { body: { sandbox: 'unknown' } }), rejected);
    assert.equal(rejected.statusCode, 403);
    assert.equal(calls.length, 0);

    const response = createResponse();
    await routes.labSandboxAccess(createRequest('POST', { body: { sandbox: 'DEMO' } }), response);
    assert.equal(response.statusCode, 202);
    assert.deepEqual(response.body, { ok: true, status: 'pending', sandbox: 'demo' });
    const notification = calls.find((call) => call.type === 'notification');
    assert.ok(notification.input.approvalLink.startsWith('https://aep-orchestration-lab.web.app/api/lab/sandbox-access/approve?'));
    assert.match(notification.input.approvalLink, /requestId=[a-f0-9]{64}/);
    assert.match(notification.input.approvalLink, /token=b{64}/);
    assert.ok(calls.some((call) => call.type === 'notificationSent'));
    assert.equal(calls.some((call) => call.type === 'approveRequest'), false);
  });

  it('renders a confirmation on GET and only grants on the explicit POST', async () => {
    const { routes, calls } = createRouteHarness();
    const getResponse = createResponse();
    await routes.labSandboxAccessApprove(createRequest('GET', {
      query: { requestId: 'a'.repeat(64), token: 'b'.repeat(64) },
    }), getResponse);
    assert.equal(getResponse.statusCode, 200);
    assert.match(getResponse.body, /Review sandbox access request/);
    assert.match(getResponse.body, /name="token"/);
    assert.equal(calls.some((call) => call.type === 'approveRequest'), false);

    const postResponse = createResponse();
    await routes.labSandboxAccessApprove(createRequest('POST', {
      token: '',
      body: { requestId: 'a'.repeat(64), token: 'b'.repeat(64) },
    }), postResponse);
    assert.equal(postResponse.statusCode, 200);
    assert.match(postResponse.body, /Approval successful/);
    assert.equal(calls.filter((call) => call.type === 'approveRequest').length, 1);
  });
});
