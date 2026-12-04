'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const ADMIN_PATH = require.resolve('firebase-admin');
const STORE_PATH = require.resolve('../decisioningTagBulkPreviewStore');

function storeFixture() {
  const originalAdmin = require.cache[ADMIN_PATH];
  const originalStore = require.cache[STORE_PATH];
  const records = new Map();
  const db = {
    collection(name) {
      return {
        doc(id) {
          return {
            set: async (data) => records.set(`${name}/${id}`, data),
          };
        },
      };
    },
  };
  const admin = {
    apps: [{ name: 'test' }],
    initializeApp() {
      throw new Error('initializeApp should not be called by the fixture');
    },
    firestore: Object.assign(() => db, {
      FieldValue: { serverTimestamp: () => 'server-timestamp' },
    }),
  };

  require.cache[ADMIN_PATH] = {
    id: ADMIN_PATH,
    filename: ADMIN_PATH,
    loaded: true,
    exports: admin,
  };
  delete require.cache[STORE_PATH];
  const store = require(STORE_PATH);

  return {
    store,
    records,
    cleanup() {
      delete require.cache[STORE_PATH];
      if (originalStore) require.cache[STORE_PATH] = originalStore;
      if (originalAdmin) require.cache[ADMIN_PATH] = originalAdmin;
      else delete require.cache[ADMIN_PATH];
    },
  };
}

test('stores an omitted schema id as null for an auto-detected preview', async () => {
  const fixture = storeFixture();
  try {
    await fixture.store.savePreview('preview-hash', {
      sandbox: 'apalmer',
      action: 'attach',
      schemaId: undefined,
      autoDetect: true,
      offerIds: ['offer-1'],
      resolvedTags: [{ id: 'tag-1', name: 'SecurFinancial' }],
    });

    const saved = fixture.records.get('decisioningTagBulkPreview/preview-hash');
    assert.ok(saved);
    assert.equal(saved.schemaId, null);
    assert.equal(saved.preview_hash, 'preview-hash');
  } finally {
    fixture.cleanup();
  }
});
