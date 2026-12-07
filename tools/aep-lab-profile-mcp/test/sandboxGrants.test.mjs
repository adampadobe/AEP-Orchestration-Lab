import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';

process.env.AEP_LAB_MCP_API_KEY = 'server-held-test-key';
process.env.AEP_LAB_MCP_ALLOWED_SANDBOXES = 'apalmer,kirkham';
process.env.AEP_LAB_MCP_FIRESTORE = 'off';
process.env.AEP_LAB_API_ORIGIN = 'https://lab.example.test';
process.env.AEP_LAB_FUNCTIONS_ORIGIN = 'https://functions.example.test';

const {
  applySandboxGrantToAccess,
  clearSandboxGrantCache,
  filterSandboxesByGrant,
  grantDocId,
  resolveGrantedSandboxes,
} = await import('../src/sandboxGrants.mjs');
const { validateImsBearer } = await import('../src/auth.mjs');
const { requestContext } = await import('../src/requestContext.mjs');
const lab = await import('../src/labApiClient.mjs');

const sha = (value) => createHash('sha256').update(value, 'utf8').digest('hex');

function grantsDb(grantsByUid = {}, { fail = false } = {}) {
  const docs = Object.fromEntries(Object.entries(grantsByUid).map(([uid, grant]) => [sha(uid), grant]));
  const reads = [];
  return {
    reads,
    collection(name) {
      if (name !== 'sandboxAccessGrants') throw new Error(`unexpected collection ${name}`);
      return {
        doc(id) {
          reads.push(id);
          return {
            async get() {
              if (fail) throw new Error('firestore unavailable');
              const data = docs[id];
              return { exists: Boolean(data), data: () => data };
            },
          };
        },
      };
    },
  };
}

function captureLogger() {
  const lines = [];
  return { lines, log: (line) => lines.push(line), warn: (line) => lines.push(line) };
}

function withMode(t, mode, adminEmails) {
  const previous = {
    mode: process.env.AEP_LAB_MCP_GRANT_ENFORCEMENT,
    admins: process.env.AEP_LAB_MCP_GRANT_ADMIN_EMAILS,
  };
  if (mode === undefined) delete process.env.AEP_LAB_MCP_GRANT_ENFORCEMENT;
  else process.env.AEP_LAB_MCP_GRANT_ENFORCEMENT = mode;
  if (adminEmails === undefined) delete process.env.AEP_LAB_MCP_GRANT_ADMIN_EMAILS;
  else process.env.AEP_LAB_MCP_GRANT_ADMIN_EMAILS = adminEmails;
  clearSandboxGrantCache();
  t.after(() => {
    for (const [key, name] of [['mode', 'AEP_LAB_MCP_GRANT_ENFORCEMENT'], ['admins', 'AEP_LAB_MCP_GRANT_ADMIN_EMAILS']]) {
      if (previous[key] === undefined) delete process.env[name];
      else process.env[name] = previous[key];
    }
    clearSandboxGrantCache();
  });
}

const userAccess = () => ({
  keyId: 'userkey123456',
  allowedSandboxes: ['apalmer', 'kirkham'],
  allowedSet: new Set(['apalmer', 'kirkham']),
  principalLabel: null,
  source: 'firestore',
});

test('grant doc id is sha256 of the trimmed uid', async (t) => {
  withMode(t, 'enforce');
  assert.equal(grantDocId('  firebase-uid-1 \n'), sha('firebase-uid-1'));
  assert.equal(grantDocId('x'.repeat(200)), sha('x'.repeat(128)));
  const db = grantsDb({ 'firebase-uid-1': { uid: 'firebase-uid-1', sandbox: ' Kirkham ', status: 'active' } });
  const grant = await resolveGrantedSandboxes('  firebase-uid-1 ', { db });
  assert.deepEqual(db.reads, [sha('firebase-uid-1')]);
  assert.deepEqual(grant, { ok: true, sandbox: 'kirkham', status: 'active' });
});

test('off mode performs no grant reads and keeps scope', async (t) => {
  withMode(t, 'off');
  const db = grantsDb();
  const access = userAccess();
  const result = await applySandboxGrantToAccess(access, { uid: 'u-off', keyId: access.keyId, source: 'user', db });
  assert.equal(result, access);
  assert.equal(db.reads.length, 0);
});

test('report mode (default) logs mismatches without identities and keeps scope', async (t) => {
  withMode(t, undefined);
  const logger = captureLogger();
  const access = userAccess();
  const result = await applySandboxGrantToAccess(access, {
    uid: 'u-report', email: 'colleague@adobe.com', keyId: 'userkey123456', source: 'user', db: grantsDb(), logger,
  });
  assert.equal(result, access);
  assert.equal(logger.lines.length, 1);
  const entry = JSON.parse(logger.lines[0]);
  assert.deepEqual(entry, {
    type: 'aep-lab-mcp-grant-check', mode: 'report', result: 'no-grant', source: 'user', keyIdPrefix: 'userkey1',
  });
  assert.doesNotMatch(logger.lines[0], /u-report|colleague@adobe\.com|userkey123456/);
});

test('report mode allows on Firestore failure', async (t) => {
  withMode(t, 'report');
  const logger = captureLogger();
  const outcome = await filterSandboxesByGrant(['apalmer'], {
    uid: 'u-report-fail', source: 'user', keyId: 'k', db: grantsDb({}, { fail: true }), logger,
  });
  assert.deepEqual(outcome.sandboxes, ['apalmer']);
  assert.equal(outcome.result, 'lookup-failed');
});

test('enforce mode narrows scope to the active grant and denies missing or revoked grants', async (t) => {
  withMode(t, 'enforce');
  const db = grantsDb({
    'u-granted': { sandbox: 'kirkham', status: 'active' },
    'u-revoked': { sandbox: 'apalmer', status: 'revoked' },
  });
  const logger = captureLogger();
  const narrowed = await applySandboxGrantToAccess(userAccess(), { uid: 'u-granted', source: 'user', keyId: 'k', db, logger });
  assert.deepEqual(narrowed.allowedSandboxes, ['kirkham']);
  assert.deepEqual([...narrowed.allowedSet], ['kirkham']);

  for (const uid of ['u-revoked', 'u-missing', '']) {
    const denied = await applySandboxGrantToAccess(userAccess(), { uid, source: 'user', keyId: 'k', db, logger });
    assert.deepEqual(denied.allowedSandboxes, [], uid);
  }
});

test('enforce mode fails closed when Firestore is unavailable', async (t) => {
  withMode(t, 'enforce');
  for (const db of [grantsDb({}, { fail: true }), null]) {
    const outcome = await filterSandboxesByGrant(['apalmer'], {
      uid: 'u-enforce-fail', source: 'user', keyId: 'k', db, logger: captureLogger(),
    });
    assert.deepEqual(outcome.sandboxes, []);
    assert.equal(outcome.lookupFailed, true);
  }
});

test('ops env key and admin emails are exempt even in enforce mode', async (t) => {
  withMode(t, 'enforce', 'ops-admin@adobe.com');
  const db = grantsDb();
  const ops = await filterSandboxesByGrant(['apalmer', 'kirkham'], { source: 'env', keyId: 'ops', db });
  assert.deepEqual(ops.sandboxes, ['apalmer', 'kirkham']);
  for (const email of ['apalmer@adobe.com', 'OPS-Admin@adobe.com']) {
    const admin = await filterSandboxesByGrant(['apalmer', 'kirkham'], { uid: 'u-admin', email, source: 'user', db });
    assert.deepEqual(admin.sandboxes, ['apalmer', 'kirkham']);
  }
  assert.equal(db.reads.length, 0);
});

function imsDb(enrollments, grantsByUid, { failGrants = false } = {}) {
  const grants = grantsDb(grantsByUid, { fail: failGrants });
  return {
    collection(name) {
      if (name === 'sandboxAccessGrants') return grants.collection(name);
      assert.equal(name, 'mcpApiKeys');
      return {
        where() {
          return {
            async get() {
              return { docs: enrollments.map((entry, index) => ({ id: `enrollment-${index}`, data: () => entry })) };
            },
          };
        },
      };
    },
  };
}

function imsRequest(token) {
  return {
    headers: {
      authorization: `Bearer ${token}`,
      'x-gw-ims-org-id': '1234567890@AdobeOrg',
      'x-gw-ims-email': 'colleague@adobe.com',
    },
  };
}

const colleagueUserInfo = async () => ({
  ok: true,
  status: 200,
  async json() {
    return { sub: 'ims-colleague', email_verified: true, email: 'colleague@adobe.com' };
  },
});

test('IMS enrollments without an active grant are filtered in enforce mode', async (t) => {
  withMode(t, 'enforce');
  const enrollments = [
    { principalUid: 'u-ims-a', principalEmail: 'colleague@adobe.com', sandbox: 'apalmer', revoked: false },
    { principalUid: 'u-ims-b', principalEmail: 'colleague@adobe.com', sandbox: 'kirkham', revoked: false },
  ];
  const ok = await validateImsBearer(imsRequest('grant-filter-token'), {
    fetchImpl: colleagueUserInfo,
    db: imsDb(enrollments, { 'u-ims-b': { sandbox: 'kirkham', status: 'active' } }),
    logger: captureLogger(),
  });
  assert.equal(ok.ok, true);
  assert.deepEqual(ok.principalAccess.allowedSandboxes, ['kirkham']);
  assert.equal(ok.principalUid, 'u-ims-b');

  clearSandboxGrantCache();
  const denied = await validateImsBearer(imsRequest('grant-none-token'), {
    fetchImpl: colleagueUserInfo, db: imsDb(enrollments, {}), logger: captureLogger(),
  });
  assert.equal(denied.ok, false);
  assert.equal(denied.status, 403);
  assert.equal(denied.enrollmentReason, 'no-active-grant');

  clearSandboxGrantCache();
  const unavailable = await validateImsBearer(imsRequest('grant-fail-token'), {
    fetchImpl: colleagueUserInfo, db: imsDb(enrollments, {}, { failGrants: true }), logger: captureLogger(),
  });
  assert.equal(unavailable.ok, false);
  assert.equal(unavailable.status, 503);
  assert.equal(unavailable.enrollmentReason, 'grant-lookup-failed');
});

test('IMS enrollments keep their scope in report mode', async (t) => {
  withMode(t, 'report');
  const result = await validateImsBearer(imsRequest('grant-report-token'), {
    fetchImpl: colleagueUserInfo,
    db: imsDb([{ principalUid: 'u-ims-r', sandbox: 'apalmer', revoked: false }], {}),
    logger: captureLogger(),
  });
  assert.equal(result.ok, true);
  assert.deepEqual(result.principalAccess.allowedSandboxes, ['apalmer']);
});

test('lab API calls to previously unauthenticated routes carry principal auth', async (t) => {
  const observed = [];
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    observed.push({ url: new URL(url), headers: init.headers });
    return Response.json({ ok: true });
  });
  const access = { allowedSandboxes: ['apalmer'], allowedSet: new Set(['apalmer']) };
  const calls = () => Promise.all([
    lab.listSandboxes(),
    lab.updateProfile({ industry: 'retail', body: { sandbox: 'apalmer' } }),
    lab.decisioningCatalogList({ sandbox: 'apalmer', entity_type: 'offer-items' }),
    lab.resolveDecisioningTreatmentName({ sandbox: 'apalmer', id: 'x' }),
  ]);

  await requestContext.run({ keyId: 'user-key-id', mcpApiKey: 'user-portal-key', principalAccess: access }, calls);
  assert.equal(observed.length, 4);
  for (const { url, headers } of observed) {
    assert.equal(headers['X-AEP-Lab-Mcp-Key'], 'user-portal-key', url.pathname);
    assert.equal(headers.Authorization, undefined);
  }

  observed.length = 0;
  const imsAuthHeaders = {
    Authorization: 'Bearer ims-token', 'x-gw-ims-org-id': 'org@AdobeOrg', 'x-gw-ims-email': 'colleague@adobe.com',
  };
  await requestContext.run({
    keyId: 'ims-abc', mcpApiKey: 'server-held-test-key', imsAuthHeaders, principalAccess: access,
  }, calls);
  assert.equal(observed.length, 4);
  for (const { url, headers } of observed) {
    assert.equal(headers.Authorization, 'Bearer ims-token', url.pathname);
    assert.equal(headers['X-AEP-Lab-Mcp-Key'], undefined, 'ops key must not replace IMS identity');
  }
});

test('decisioning catalog list forwards its continuation cursor to the Lab API', async (t) => {
  let requestBody;
  t.mock.method(globalThis, 'fetch', async (_url, init) => {
    requestBody = JSON.parse(init.body);
    return Response.json({ ok: true, hasMore: false, nextCursor: null });
  });
  const access = { allowedSandboxes: ['apalmer'], allowedSet: new Set(['apalmer']) };
  await requestContext.run({
    keyId: 'user-key-id',
    mcpApiKey: 'user-portal-key',
    principalAccess: access,
  }, () => lab.decisioningCatalogList({
    sandbox: 'apalmer',
    entity_type: 'offer-items',
    limit: 50,
    cursor: 'opaque-next-page',
  }));
  assert.equal(requestBody.cursor, 'opaque-next-page');
  assert.equal(requestBody.entityType, 'offer-items');
});

test('principal auth is not added to third-party origins or over explicit credentials', async (t) => {
  const observed = [];
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    observed.push({ url: new URL(url), headers: init.headers });
    return Response.json({ ok: true });
  });
  await requestContext.run({ keyId: 'k', mcpApiKey: 'user-portal-key' }, async () => {
    await lab.labApiRequest('/data', { origin: 'https://api.thirdparty.example' });
    await lab.labApiRequest('/api/geo-hotspots', {
      method: 'POST', headers: { 'X-AEP-Lab-Mcp-Key': 'bridge-key' }, body: {},
    });
  });
  assert.equal(observed[0].headers['X-AEP-Lab-Mcp-Key'], undefined);
  assert.equal(observed[1].headers['X-AEP-Lab-Mcp-Key'], 'bridge-key');
});
