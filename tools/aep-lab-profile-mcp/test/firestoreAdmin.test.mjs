import test from 'node:test';
import assert from 'node:assert/strict';

test('Firestore initialization failure is visible without logging provider details', async (t) => {
  const previous = process.env.AEP_LAB_MCP_FIRESTORE;
  delete process.env.AEP_LAB_MCP_FIRESTORE;
  t.after(() => {
    if (previous === undefined) delete process.env.AEP_LAB_MCP_FIRESTORE;
    else process.env.AEP_LAB_MCP_FIRESTORE = previous;
  });

  let attempts = 0, shouldFail = true;
  const db = {};
  t.mock.module('firebase-admin/app', { namedExports: {
    getApps() { attempts++; return []; },
    initializeApp() {
      if (shouldFail) throw new Error('private SQL, provider message, job ID and credential');
    },
  } });
  t.mock.module('firebase-admin/firestore', { namedExports: {
    getFirestore() { return db; },
  } });
  const warnings = [];
  t.mock.method(console, 'warn', (...args) => warnings.push(args));
  t.mock.method(console, 'log', () => {});
  const { getFirestoreDb, isFirestoreEnabled } = await import('../src/firestoreAdmin.mjs');
  assert.equal(await getFirestoreDb(), null);
  assert.equal(await getFirestoreDb(), null);
  assert.equal(isFirestoreEnabled(), false);
  assert.equal(attempts, 1);
  assert.deepEqual(warnings, [
    ['[aep-lab-profile-mcp] Firestore unavailable: initialization failed.'],
  ]);
  assert.doesNotMatch(JSON.stringify(warnings), /private|SQL|provider message|job ID|credential/);

  shouldFail = false;
  const success = await import('../src/firestoreAdmin.mjs?success');
  assert.equal(await success.getFirestoreDb(), db);
  assert.equal(await success.getFirestoreDb(), db);
  assert.equal(success.isFirestoreEnabled(), true);
  assert.equal(attempts, 2);
  assert.equal(warnings.length, 1);
});
