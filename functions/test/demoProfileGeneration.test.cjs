'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { runInNewContext } = require('node:vm');
const { handleDemoGeneration } = require('../demoProfileGeneration');
const { resolveGenerationPrefsPrincipal } = require('../labGenerationPrefsAuth');

const ECID = '22345678901234567890123456789012345678';
const OLD = '12345678901234567890123456789012345678';
const ID = 'test-profile-intent-0001';
function memoryStore() {
  const records = new Map(), writes = [];
  let queue = Promise.resolve();
  const ref = path => ({
    path, collection: name => ({ doc: id => ref(`${path}/${name}/${id}`) }),
    async get() { return { exists: records.has(path), data: () => structuredClone(records.get(path)) }; },
    async set(value, options) {
      writes.push(path);
      records.set(path, options?.merge ? { ...records.get(path), ...structuredClone(value) } : structuredClone(value));
    },
  });
  const db = {
    collection: name => ({ doc: id => ref(`${name}/${id}`) }),
    runTransaction(work) {
      const result = queue.then(() => work({ get: r => r.get(), set: (r, v, opts) => r.set(v, opts) }));
      queue = result.catch(() => {});
      return result;
    },
  };
  const firestore = Object.assign(() => db, { FieldValue: { serverTimestamp: () => null } });
  const module = { exports: {} };
  runInNewContext(readFileSync(require.resolve('../labProfileGenerationPrefsStore'), 'utf8'), {
    module, Date, require: () => ({ apps: [true], firestore }),
  });
  return { store: module.exports, writes, records, db };
}
async function fixture() {
  const f = memoryStore();
  await f.store.updatePrefs('verified-user', 'apalmer', { baseEmail: 'demo+tag@example.com', counterN: 7 });
  const streams = [], recent = [];
  let deny = false, failIndustry = false;
  const context = {
    resolveSandboxForProfileBody: req => req.body?.sandbox || req.query?.sandbox,
    getAdobeAccessToken: async () => 'offline-token',
    demoPrefsStore: f.store,
    demoResolvePrincipal: async () => deny ? { ok: false, status: 401, body: { error: 'Sign in' } }
      : { ok: true, uid: 'verified-user', authSource: 'firebase' },
    demoProfileHelpers: {
      fetchUpsProfileEntities: async () => ({}), buildProfileTablePayload: () => ({ found: false }),
    },
    demoRecentStore: { appendItem: async (...args) => { recent.push(args); } },
    async demoGenerateStep(_req, _ctx, body, ecid, dryRun) {
      assert.equal(ecid, ECID);
      if (!dryRun) {
        streams.push(body);
        if (body.industry !== 'generic') {
          assert.equal(body.appendToken, 'signed-test-continuation');
          assert.equal(body.appendIfExisting, true);
          if (failIndustry) throw new Error('DCS timeout');
        }
      }
      return {
        ok: true, accepted: true, ecid, email: body.email,
        appendToken: 'signed-test-continuation', receipt: { stage: 'inlet-accepted' },
        binding: { schemaId: 'offline-' + body.industry, datasetId: 'dataset-' + body.industry },
        persistenceAttributes: { ...body.attributes, testProfile: true },
      };
    },
  };
  async function call(body = {}, method = 'POST', query = {}) {
    const res = { status(code) { this.statusCode = code; return this; }, json(value) { this.body = value; return this; } };
    await handleDemoGeneration({ method, headers: {}, query: { sandbox: 'apalmer', ...query },
      body: { sandbox: 'apalmer', target: 'aep', ...body } }, res, context);
    return res;
  }
  const reserve = (extra = {}) => call({ action: 'reserve', intentId: ID, industry: 'fsi', ecid: ECID,
    previousEcid: OLD, expectedBaseEmail: 'demo+tag@example.com', context: 'edge-test', ...extra });
  const commit = () => call({ action: 'commit', intentId: ID, ecid: ECID, context: 'edge-test' });
  return { ...f, context, call, reserve, commit, streams, recent,
    deny: () => { deny = true; }, failIndustry: () => { failIndustry = true; } };
}

test('opening/previewing is read-only; one atomic intent shares the Portal/MCP counter across industries', async () => {
  const f = await fixture(), before = f.writes.length;
  for (let i = 0; i < 3; i++) assert.equal((await f.call({}, 'GET')).statusCode, 200);
  assert.equal(f.writes.length, before);
  // Execute the actual MCP store against the same transactional fixture without
  // requiring its separately deployed package dependencies in Functions CI.
  const mcpModule = { exports: {} };
  const mcpSource = readFileSync(require.resolve('../../tools/aep-lab-profile-mcp/src/generationPrefsStore.mjs'), 'utf8')
    .replace(/^import .*;\n/gm, '').replace(/^export /gm, '');
  runInNewContext(mcpSource + '\nmodule.exports = { reserveGenerationEmailForPrincipal };', {
    module: mcpModule, Date, FieldValue: { serverTimestamp: () => null }, getFirestoreDb: () => f.db,
  });
  const { reserveGenerationEmailForPrincipal } = mcpModule.exports;
  const [reservation, portal, mcp] = await Promise.all([
    f.reserve(), f.store.reserveNextEmail('verified-user', 'apalmer'),
    reserveGenerationEmailForPrincipal('verified-user', 'apalmer', { db: f.db }),
  ]);
  assert.equal(reservation.statusCode, 200, JSON.stringify(reservation.body));
  assert.equal(mcp.ok, true, JSON.stringify(mcp));
  assert.deepEqual([reservation.body.intent.counterN, portal.counterN, mcp.data.counterN].sort(), [7, 8, 9]);
  assert.equal((await f.store.getPrefs('verified-user', 'apalmer')).counterN, 10);
  assert.equal((await f.reserve()).statusCode, 409);
  assert.equal((await f.store.getPrefs('verified-user', 'apalmer')).counterN, 10);
  const recovery = await f.call({}, 'GET', { intentId: ID });
  assert.equal(recovery.body.intent.scaledEmail, reservation.body.intent.scaledEmail);
  assert.equal(f.streams.length, 0, 'Lost reservation response can be read but never automatically commits');
});

test('Generic + industry preserve the same email, real browser ECID, ownership, unchecked loyalty and signed continuation', async () => {
  const f = await fixture();
  const reserved = await f.reserve({ firstName: 'Custom', loyalty: false, principalUid: 'attacker' });
  assert.equal(reserved.statusCode, 200, JSON.stringify(reserved.body));
  assert.equal(reserved.body.intent.uid, 'verified-user');
  assert.equal(reserved.body.intent.streams[0].attributes['person.name.firstName'], 'Custom');
  assert.ok(!Object.keys(reserved.body.intent.streams[0].attributes).some(key => /loyaltyId|loyaltyDetails/.test(key)));
  assert.ok(Object.keys(reserved.body.intent.streams[1].attributes).some(key => /^industryFsi\./.test(key)));
  const committed = await f.commit();
  assert.equal(committed.statusCode, 200, JSON.stringify(committed.body));
  assert.equal(committed.body.intent.state, 'accepted');
  assert.equal(f.streams.length, 2);
  assert.ok(f.streams.every(stream => stream.email === reserved.body.intent.scaledEmail));
  assert.ok(f.streams[0].issueAppendToken);
  assert.equal(f.recent.length, 1);
  assert.equal((await f.commit()).statusCode, 409);
  assert.equal(f.streams.length, 2);
});

test('concurrent commits atomically claim one intent and stream each industry only once', async () => {
  const f = await fixture();
  await f.reserve();
  const results = await Promise.all([f.commit(), f.commit()]);
  assert.deepEqual(results.map(result => result.statusCode).sort(), [200, 409]);
  assert.equal(f.streams.length, 2);
  assert.equal((await f.store.getPrefs('verified-user', 'apalmer')).counterN, 8);
});

test('partial completion and lost DCS response are durable read-only recovery, never a new reservation or stream', async () => {
  const f = await fixture();
  await f.reserve();
  f.failIndustry();
  const failed = await f.commit();
  assert.equal(failed.statusCode, 503);
  const recovery = await f.call({}, 'GET', { intentId: ID });
  assert.equal(recovery.body.intent.state, 'unconfirmed');
  assert.equal(recovery.body.intent.completed.length, 1);
  assert.equal(recovery.body.intent.ecid, ECID);
  assert.ok(Object.keys(recovery.body.intent.persistenceAttributes).length);
  assert.equal((await f.commit()).statusCode, 409);
  assert.equal(f.streams.length, 2);
  assert.equal((await f.store.getPrefs('verified-user', 'apalmer')).counterN, 8);
});

test('binding or writable-schema drift after reservation blocks before submission without consuming another counter', async () => {
  for (const drift of ['binding', 'projection']) {
    const f = await fixture();
    await f.reserve();
    const generate = f.context.demoGenerateStep;
    f.context.demoGenerateStep = async (...args) => {
      const result = await generate(...args);
      if (drift === 'binding') result.binding.datasetId = 'changed-dataset';
      else result.persistenceAttributes.testProfile = false;
      return result;
    };
    const result = await f.commit();
    assert.equal(result.statusCode, 409);
    assert.equal(f.streams.length, 0);
    assert.equal((await f.store.getPrefs('verified-user', 'apalmer')).counterN, 8);
    assert.equal((await f.store.getDemoIntent('verified-user', 'apalmer', ID)).state, 'reserved');
  }
});

test('invalid industry, stale settings, auth denial, unchanged ECID and missing AEP destination reserve nothing', async () => {
  const f = await fixture();
  for (const extra of [{ industry: 'unknown' }, { expectedBaseEmail: 'changed@example.com' },
    { ecid: OLD }, { target: 'snowflake' }]) {
    assert.ok((await f.reserve(extra)).statusCode >= 400);
  }
  f.deny();
  assert.equal((await f.reserve()).statusCode, 401);
  assert.equal((await f.store.getPrefs('verified-user', 'apalmer')).counterN, 7);
});

test('checked Loyalty uses the canonical standard attribute builder without enrollment', async () => {
  const f = await fixture();
  const result = await f.reserve({ industry: 'generic', loyalty: true });
  assert.equal(result.statusCode, 200, JSON.stringify(result.body));
  assert.equal(result.body.intent.streams.length, 1);
  assert.ok(Object.keys(result.body.intent.streams[0].attributes).some(key => /loyaltyId/.test(key)));
  assert.equal(f.streams.length, 0);
});

test('all seven existing industries plan their existing owned paths; unavailable schemas fail before reservation', async () => {
  for (const industry of ['generic', 'travel', 'fsi', 'telecom', 'retail', 'media', 'sports']) {
    const f = await fixture();
    const result = await f.reserve({ industry });
    assert.equal(result.statusCode, 200, industry + ': ' + JSON.stringify(result.body));
    const streams = result.body.intent.streams;
    assert.equal(streams.length, industry === 'generic' ? 1 : 2);
    assert.equal(streams[0].industry, 'generic');
    assert.ok(Object.keys(streams[0].attributes).length);
    if (industry !== 'generic') {
      assert.equal(streams[1].industry, industry);
      assert.ok(Object.keys(streams[1].attributes).length);
    }
    assert.equal(f.streams.length, 0, 'Preparation does not stream to any industry');
  }
  const f = await fixture();
  f.context.demoGenerateStep = async () => { throw new Error('Configured schema unavailable'); };
  assert.equal((await f.reserve()).statusCode, 503);
  assert.equal((await f.store.getPrefs('verified-user', 'apalmer')).counterN, 7);
});

test('allocation is isolated by verified account and sandbox, with no intent leakage', async () => {
  const f = await fixture();
  await f.reserve();
  assert.equal(await f.store.getDemoIntent('other-user', 'apalmer', ID), null);
  assert.equal(await f.store.getDemoIntent('verified-user', 'other-sandbox', ID), null);
  for (const [user, sandbox] of [['other-user', 'apalmer'], ['verified-user', 'other-sandbox']]) {
    await f.store.updatePrefs(user, sandbox, { baseEmail: 'demo@example.com' });
    assert.equal((await f.store.reserveNextEmail(user, sandbox)).counterN, 1);
  }
  assert.equal((await f.store.getPrefs('verified-user', 'apalmer')).counterN, 8);
});

test('shared browser mode rejects anonymous ID tokens even when a caller supplies principalUid', async () => {
  const result = await resolveGenerationPrefsPrincipal({ headers: {}, body: { principalUid: 'someone-else' } }, {
    requireSignedIn: true,
    labUserSandboxStore: { verifyIdTokenClaimsFromRequest: async () => ({ uid: 'anonymous', isAnonymous: true }) },
  });
  assert.equal(result.status, 401);
});
