import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as z from 'zod';
import { registerAjoChannelConfigTools } from '../src/tools/ajoChannelConfigTools.mjs';
import { ajoChannelConfig } from '../src/labApiClient.mjs';
import { requestContext } from '../src/requestContext.mjs';
import { annotationsForTool } from '../src/toolAnnotations.mjs';

test('registers guarded Web-only tools with explicit confirmation', () => {
  const tools = new Map();
  registerAjoChannelConfigTools({ registerTool(name, definition) { tools.set(name, definition); } });
  assert.deepEqual([...tools.keys()], ['lab_ajo_web_channel_list', 'lab_ajo_web_channel_preview', 'lab_ajo_web_channel_apply', 'lab_ajo_web_channel_status']);
  const schema = z.object(tools.get('lab_ajo_web_channel_apply').inputSchema);
  const input = { sandbox: 'apalmer', operation_id: '11111111-2222-4333-8444-555555555555',
    confirmation_phrase: 'confirmed', confirmed: true };
  assert.equal(schema.safeParse(input).success, true);
  assert.equal(schema.safeParse({ ...input, confirmed: false }).success, false);
  assert.equal(annotationsForTool('lab_ajo_web_channel_apply').idempotentHint, false);
  assert.equal(annotationsForTool('lab_ajo_web_channel_apply').destructiveHint, true);
});

test('apply makes only one request after an ambiguous failure', async () => {
  const original = globalThis.fetch;
  let count = 0;
  globalThis.fetch = async (url, init) => {
    count++;
    assert.equal(new URL(url).pathname, '/ajoChannelConfigProxy');
    assert.equal(JSON.parse(init.body).action, 'apply');
    return new Response(JSON.stringify({ ok: false, state: 'submission_uncertain' }), { status: 503 });
  };
  try {
    await requestContext.run({ mcpApiKey: 'key' }, async () => {
      const result = await ajoChannelConfig('apply', { sandbox: 'apalmer', operation_id: 'test' });
      assert.equal(result.ok, false);
    });
    assert.equal(count, 1);
  } finally { globalThis.fetch = original; }
});
