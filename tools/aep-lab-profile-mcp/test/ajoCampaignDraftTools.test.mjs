import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as z from 'zod';
import { registerAjoCampaignDraftTools } from '../src/tools/ajoCampaignDraftTools.mjs';
import { ajoCampaignDraft } from '../src/labApiClient.mjs';
import { requestContext } from '../src/requestContext.mjs';
import { annotationsForTool } from '../src/toolAnnotations.mjs';

test('registers guarded campaign draft tools', () => {
  const tools = new Map();
  registerAjoCampaignDraftTools({ registerTool(name, definition) { tools.set(name, definition); } });
  assert.deepEqual([...tools.keys()], ['lab_ajo_campaign_draft_preview', 'lab_ajo_campaign_draft_apply', 'lab_ajo_campaign_draft_status', 'lab_ajo_campaign_validation']);
  const schema = z.object(tools.get('lab_ajo_campaign_draft_apply').inputSchema);
  const input = { sandbox: 'apalmer', operation_id: '11111111-2222-4333-8444-555555555555', confirmation_phrase: 'confirmed', confirmed: true };
  assert.equal(schema.safeParse(input).success, true);
  assert.equal(schema.safeParse({ ...input, confirmed: false }).success, false);
  assert.equal(annotationsForTool('lab_ajo_campaign_draft_apply').idempotentHint, false);
  assert.equal(annotationsForTool('lab_ajo_campaign_validation').readOnlyHint, true);
});

test('ambiguous apply is submitted only once', async () => {
  const original = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async (url, init) => {
    calls++;
    assert.equal(new URL(url).pathname, '/ajoCampaignDraftProxy');
    assert.equal(JSON.parse(init.body).action, 'apply');
    return new Response(JSON.stringify({ ok: false, state: 'submission_uncertain' }), { status: 503 });
  };
  try {
    await requestContext.run({ mcpApiKey: 'key' }, async () => {
      assert.equal((await ajoCampaignDraft('apply', { sandbox: 'apalmer', operation_id: 'test' })).ok, false);
    });
    assert.equal(calls, 1);
  } finally { globalThis.fetch = original; }
});
