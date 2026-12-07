import test from 'node:test';
import assert from 'node:assert/strict';
import * as z from 'zod';
import { registerImageHostingTools } from '../src/tools/imageHosting.mjs';
import { requestContext } from '../src/requestContext.mjs';
import { annotationsForTool } from '../src/toolAnnotations.mjs';

process.env.AEP_LAB_MCP_FIRESTORE = 'off';

function tools() {
  const registered = new Map();
  registerImageHostingTools({ registerTool(name, config, callback) { registered.set(name, { ...config, callback }); } });
  return registered;
}

test('Image Hosting schemas distinguish read-only folder/backup browsing from confirmed request-bound creation', () => {
  const registered = tools();
  for (const name of ['lab_image_library_list', 'lab_image_backup_list', 'lab_image_backup_status', 'lab_image_backup_browse', 'lab_image_operation_status']) {
    assert.ok(registered.has(name));
    assert.equal(annotationsForTool(name).readOnlyHint, true);
    assert.equal(annotationsForTool(name).destructiveHint, false);
  }
  const schema = z.object(registered.get('lab_image_backup_create').inputSchema);
  assert.equal(schema.safeParse({ sandbox: 'demo', name: 'Flydubai', confirmed: true, idempotency_key: 'backup-fixture-1' }).success, true);
  assert.equal(schema.safeParse({ sandbox: 'demo', name: 'Flydubai', idempotency_key: 'backup-fixture-1' }).success, false);
  assert.equal(schema.safeParse({ sandbox: 'demo', name: 'Flydubai', confirmed: false, idempotency_key: 'backup-fixture-1' }).success, false);
  assert.equal(annotationsForTool('lab_image_backup_create').idempotentHint, true);
  assert.equal(annotationsForTool('lab_image_backup_create').readOnlyHint, false);
  assert.equal(annotationsForTool('lab_image_backup_restore').destructiveHint, true);
  assert.equal(annotationsForTool('lab_image_backup_restore').readOnlyHint, false);
  assert.equal(annotationsForTool('lab_image_backup_restore').idempotentHint, true);
  for (const name of ['lab_image_replace', 'lab_image_rename']) {
    assert.equal(annotationsForTool(name).destructiveHint, true);
    assert.equal(annotationsForTool(name).readOnlyHint, false);
  }
  assert.equal(annotationsForTool('lab_image_publish').destructiveHint, false);
  const folderCreate = z.object(registered.get('lab_image_folder_create').inputSchema);
  assert.equal(folderCreate.safeParse({ sandbox: 'demo', folder: 'brand/logo' }).success, true);
  assert.equal(folderCreate.safeParse({ sandbox: 'demo', folder: '' }).success, false);
  assert.equal(annotationsForTool('lab_image_folder_create').readOnlyHint, false);
  const batchPreview = z.object(registered.get('lab_image_publish_batch_preview').inputSchema);
  const batchItem = { stage_id: '00000000-0000-4000-8000-000000000001' };
  assert.equal(batchPreview.safeParse({ sandbox: 'demo', items: [batchItem] }).success, true);
  assert.equal(batchPreview.safeParse({ sandbox: 'demo', items: [] }).success, false);
  assert.equal(batchPreview.safeParse({ sandbox: 'demo', items: new Array(21).fill(batchItem) }).success, false);
  const batchApply = z.object(registered.get('lab_image_publish_batch_apply').inputSchema);
  assert.equal(batchApply.safeParse({
    sandbox: 'demo', batch_id: '00000000-0000-4000-8000-000000000002',
    items: [{ preview_id: '00000000-0000-4000-8000-000000000003', preview_token: 'a'.repeat(64) }],
    confirmation: 'PUBLISH IMAGE BATCH ABCDEF012345', confirmed: true, confirmed_workspace: 'demo',
  }).success, true);
  assert.equal(annotationsForTool('lab_image_publish_batch_apply').idempotentHint, true);
  assert.equal(annotationsForTool('lab_image_publish_batch_apply').readOnlyHint, false);
  const upload = z.object(registered.get('lab_image_upload').inputSchema);
  assert.equal(upload.safeParse({ sandbox: 'demo', files: [{ name: 'deck.pdf', base64: 'ZGVjaw==', content_type: 'application/pdf' }], keep_filename: true }).success, true);
  assert.equal(upload.safeParse({ sandbox: 'demo', file_name: 'deck.pdf', size: 20 * 1024 * 1024, sha256: 'a'.repeat(64), keep_filename: true }).success, true);
  assert.equal(upload.safeParse({ sandbox: 'demo', file_name: 'deck.pdf', size: 33 * 1024 * 1024, sha256: 'a'.repeat(64) }).success, false);
});

test('Image Hosting forwards scoped credentials, paginated inputs and the original request key without mutation retries', async () => {
  const original = globalThis.fetch;
  const requests = [];
  let failing = false;
  globalThis.fetch = async (url, init) => {
    assert.ok(url.endsWith('/api/lab/demo-assets'));
    assert.equal(init.headers['X-AEP-Lab-Mcp-Key'] || init.headers['x-aep-lab-mcp-key'], 'fixture-key');
    const body = JSON.parse(init.body);
    requests.push(body);
    return new Response(JSON.stringify(failing ? { error: 'unavailable' } : { ok: true, nextCursor: 'next-page' }),
      { status: failing ? 503 : 200, headers: { 'Content-Type': 'application/json' } });
  };
  try {
    await requestContext.run({ mcpApiKey: 'fixture-key', principalAccess: { allowedSandboxes: ['demo'], allowedSet: new Set(['demo']) } }, async () => {
      const registered = tools();
      await registered.get('lab_image_library_list').callback({ sandbox: 'demo', folder: 'mobile', cursor: 'page-1', limit: 10 });
      await registered.get('lab_image_backup_browse').callback({ sandbox: 'demo', backup_id: 'backup', include_previews: true });
      await registered.get('lab_image_backup_status').callback({ sandbox: 'demo', idempotency_key: 'backup-fixture-1' });
      const denied = await registered.get('lab_image_backup_list').callback({ sandbox: 'foreign' });
      assert.equal(denied.isError, true);
      assert.equal(requests.length, 3);
      failing = true;
      const failed = await registered.get('lab_image_backup_create').callback({ sandbox: 'demo', name: 'Flydubai', confirmed: true, idempotency_key: 'backup-fixture-1' });
      assert.equal(failed.isError, true);
    });
    assert.deepEqual(requests.map((item) => item.action), ['image-library-list', 'image-backup-browse', 'image-backup-status', 'image-backup-create']);
    assert.deepEqual(requests[0], { sandbox: 'demo', action: 'image-library-list', folder: 'mobile', cursor: 'page-1', limit: 10 });
    assert.equal(requests[3].idempotency_key, 'backup-fixture-1');
  } finally { globalThis.fetch = original; }
});
