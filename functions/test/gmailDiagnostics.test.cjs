'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createGmailDiagnosticsService } = require('../gmailDiagnostics');
const { createGmailDiagnosticsHandler } = require('../gmailDiagnosticsRoutes');

const config = {
  clientId: 'client-id',
  clientSecret: 'client-secret',
  ownerEmail: 'owner@example.test',
  expectedEmail: 'demo@example.test',
  redirectUri: 'https://lab.example.test/profile-viewer/gmail-diagnostics.html',
};
const owner = { uid: 'owner-uid', email: config.ownerEmail, email_verified: true, firebase: { sign_in_provider: 'google.com' } };
const json = (value, status = 200) => new Response(JSON.stringify(value), {
  status, headers: { 'content-type': 'application/json' },
});

function fixture(options = {}) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, init });
    if (url === 'https://oauth2.googleapis.com/token') {
      return json(init.body.get('grant_type') === 'authorization_code'
        ? { access_token: 'access-secret', refresh_token: 'refresh-secret' }
        : { access_token: 'refreshed-secret' });
    }
    if (url === 'https://openidconnect.googleapis.com/v1/userinfo') {
      return json({ email: options.wrongAccount ? 'wrong@example.test' : config.expectedEmail, email_verified: true });
    }
    assert.equal(url, 'https://gmailmcp.googleapis.com/mcp/v1');
    return json({
      jsonrpc: '2.0', id: 1,
      result: options.approval
        ? { resultType: 'input_required', requestState: 'private-state' }
        : { resultType: 'complete', structuredContent: { threads: [{ id: 'private-message' }] } },
    });
  };
  const service = createGmailDiagnosticsService({
    getConfig: () => options.config || config,
    fetchImpl,
    now: options.now || (() => 1800000000000),
  });
  return { service, calls };
}

test('performs an owner-bound read-only diagnostic without returning tokens or inbox data', async () => {
  const { service, calls } = fixture();
  const start = service.start(owner);
  const url = new URL(start.authorizationUrl);
  assert.equal(url.searchParams.get('redirect_uri'), config.redirectUri);
  assert.equal(url.searchParams.get('access_type'), 'offline');
  assert.equal(url.searchParams.get('state'), start.state);
  const output = await service.complete(owner, { ...start, code: 'authorization-code' });
  assert.deepEqual(output, {
    status: 'complete',
    stages: ['authorization_code_exchanged', 'offline_refresh_succeeded', 'google_account_verified', 'read_only_search_succeeded'],
  });
  assert.doesNotMatch(JSON.stringify(output), /secret|private|authorization-code/);
  const mcp = calls.at(-1);
  assert.equal(JSON.parse(mcp.init.body).params.name, 'search_threads');
  assert.equal(mcp.init.headers['Mcp-Method'], 'tools/call');
  assert.equal(calls.length, 4);
});

test('requires a verified owner and binds state, verifier and expiration to their uid', async () => {
  let time = 1800000000000;
  const { service, calls } = fixture({ now: () => time });
  const start = service.start(owner);
  assert.throws(() => service.start({ ...owner, email_verified: false }), { code: 'OWNER_REQUIRED' });
  assert.throws(() => service.start({ ...owner, firebase: { sign_in_provider: 'anonymous' } }), { code: 'OWNER_REQUIRED' });
  await assert.rejects(service.complete({ ...owner, uid: 'another-uid' }, { ...start, code: 'code' }), { code: 'INVALID_STATE' });
  await assert.rejects(service.complete(owner, { ...start, verifier: 'A'.repeat(43), code: 'code' }), { code: 'INVALID_STATE' });
  time += 600001;
  await assert.rejects(service.complete(owner, { ...start, code: 'code' }), { code: 'INVALID_STATE' });
  assert.equal(calls.length, 0);
});

test('never searches a different Google account and reports approval without exposing its payload', async () => {
  const wrong = fixture({ wrongAccount: true });
  await assert.rejects(wrong.service.complete(owner, { ...wrong.service.start(owner), code: 'code' }), { code: 'WRONG_GOOGLE_ACCOUNT' });
  assert.equal(wrong.calls.length, 3);
  const approval = fixture({ approval: true });
  const output = await approval.service.complete(owner, { ...approval.service.start(owner), code: 'code' });
  assert.equal(output.status, 'approval_required');
  assert.doesNotMatch(JSON.stringify(output), /private-state/);
  assert.equal(approval.calls.length, 4);
});

test('fails closed on missing configuration and non-HTTPS or unexpected callback paths', () => {
  for (const redirectUri of ['', 'http://lab.example.test/profile-viewer/gmail-diagnostics.html',
    'https://lab.example.test/other', 'https://lab.example.test/profile-viewer/gmail-diagnostics.html?x=1']) {
    const { service } = fixture({ config: { ...config, redirectUri } });
    assert.throws(() => service.start(owner), { code: 'CONFIGURATION_REQUIRED' });
  }
});

test('route enforces same origin, verified token and method before processing', async () => {
  const logs = [];
  const handler = createGmailDiagnosticsHandler({
    getConfig: () => config,
    verifyToken: async (token) => { if (token !== 'valid') throw new Error('private'); return owner; },
    log: { info: (...args) => logs.push(args), error: (...args) => logs.push(args) },
  });
  function response() {
    return {
      headers: {}, statusCode: 0,
      set(key, value) { this.headers[key] = value; return this; },
      status(value) { this.statusCode = value; return this; },
      json(value) { this.body = value; return this; },
    };
  }
  const req = { method: 'POST', headers: { origin: 'https://lab.example.test', authorization: 'Bearer valid' }, body: { action: 'start' } };
  let res = response();
  await handler({ ...req, headers: { ...req.headers, origin: 'https://attacker.example' } }, res);
  assert.equal(res.statusCode, 403);
  res = response();
  await handler({ ...req, headers: { ...req.headers, authorization: 'Bearer invalid' } }, res);
  assert.equal(res.statusCode, 401);
  res = response();
  await handler(req, res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.headers['Cache-Control'], 'no-store');
  assert.equal(res.body.ok, true);
  assert.doesNotMatch(JSON.stringify(logs), /client-secret|valid/);
  assert.equal(logs[0][1].code, 'ORIGIN_NOT_ALLOWED');
  assert.equal(logs[1][1].code, 'SIGN_IN_REQUIRED');
});

test('reports configuration failures with a trace without leaking secret errors', async () => {
  const logs = [];
  const handler = createGmailDiagnosticsHandler({
    getConfig: () => { throw new Error('sensitive-secret-value'); },
    verifyToken: async () => owner,
    log: { error: (...args) => logs.push(args) },
  });
  const res = {
    set() { return this; },
    status(value) { this.statusCode = value; return this; },
    json(value) { this.body = value; return this; },
  };
  await handler({ method: 'POST', headers: {}, body: {} }, res);
  assert.equal(res.statusCode, 503);
  assert.equal(res.body.code, 'CONFIGURATION_REQUIRED');
  assert.equal(logs[0][1].requestId, res.body.requestId);
  assert.doesNotMatch(JSON.stringify({ logs, body: res.body }), /sensitive-secret-value/);
});

test('returns completed stages and sanitized Google status on token refresh failure', async () => {
  const logs = [];
  const service = createGmailDiagnosticsService({ getConfig: () => config });
  const start = service.start(owner);
  const handler = createGmailDiagnosticsHandler({
    getConfig: () => config,
    verifyToken: async () => owner,
    fetchImpl: async (_url, init) => init.body.get('grant_type') === 'authorization_code'
      ? json({ access_token: 'access-secret', refresh_token: 'refresh-secret' })
      : json({ error: 'sensitive-google-response' }, 400),
    log: { info: (...args) => logs.push(args), error: (...args) => logs.push(args) },
  });
  const res = {
    set() { return this; },
    status(value) { this.statusCode = value; return this; },
    json(value) { this.body = value; return this; },
  };
  await handler({
    method: 'POST',
    headers: { origin: 'https://lab.example.test', authorization: 'Bearer valid' },
    body: { ...start, action: 'complete', code: 'authorization-code' },
  }, res);
  assert.equal(res.statusCode, 502);
  assert.equal(res.body.code, 'OAUTH_REFRESH_FAILED');
  assert.equal(res.body.upstreamHttpStatus, 400);
  assert.deepEqual(res.body.stages, ['authorization_code_exchanged']);
  assert.match(res.body.requestId, /^[0-9a-f-]{36}$/);
  assert.equal(logs.at(-1)[1].requestId, res.body.requestId);
  assert.doesNotMatch(JSON.stringify({ body: res.body, logs }), /secret|sensitive-google-response|authorization-code/);
});
