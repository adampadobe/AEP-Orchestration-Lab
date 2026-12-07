import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as z from 'zod';
import { registerAjoCampaignAttachmentTools } from '../src/tools/ajoCampaignAttachmentTools.mjs';
import { ajoCampaignAttachment } from '../src/labApiClient.mjs';
import { requestContext } from '../src/requestContext.mjs';

test('requires both explicit confirmation and non-atomic race acknowledgement', () => {
  const tools = new Map();
  registerAjoCampaignAttachmentTools({ registerTool(name, definition) { tools.set(name, definition); } });
  const schema = z.object(tools.get('lab_ajo_campaign_attachment_apply').inputSchema);
  const input = { sandbox: 'apalmer', operation_id: '11111111-2222-4333-8444-555555555555',
    confirmation_phrase: 'exact', confirmed: true, non_atomic_write_acknowledged: true };
  assert.equal(schema.safeParse(input).success, true);
  assert.equal(schema.safeParse({ ...input, confirmed: false }).success, false);
  assert.equal(schema.safeParse({ ...input, non_atomic_write_acknowledged: false }).success, false);
});

test('never retries an uncertain attachment submission', async () => {
  const original = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async (url, init) => {
    calls++;
    assert.equal(new URL(url).pathname, '/ajoCampaignAttachmentProxy');
    assert.equal(JSON.parse(init.body).action, 'apply');
    return new Response(JSON.stringify({ ok: false, state: 'submission_uncertain' }), { status: 503 });
  };
  try {
    await requestContext.run({ mcpApiKey: 'key' }, async () => {
      assert.equal((await ajoCampaignAttachment('apply', { sandbox: 'apalmer', operation_id: 'test' })).ok, false);
    });
    assert.equal(calls, 1);
  } finally { globalThis.fetch = original; }
});
