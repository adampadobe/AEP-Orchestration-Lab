import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as z from 'zod';
import { registerAjoChannelConfigTools } from '../src/tools/ajoChannelConfigTools.mjs';
import { ajoChannelConfig } from '../src/labApiClient.mjs';
import { requestContext } from '../src/requestContext.mjs';
import { annotationsForTool } from '../src/toolAnnotations.mjs';

test('registers general channel reads and guarded Web and verified web-platform draft tools', () => {
  const tools = new Map();
  registerAjoChannelConfigTools({ registerTool(name, definition) { tools.set(name, definition); } });
  assert.deepEqual([...tools.keys()], [
    'lab_ajo_channel_config_list', 'lab_ajo_channel_config_get',
    'lab_ajo_web_channel_list', 'lab_ajo_web_channel_preview',
    'lab_ajo_web_channel_apply', 'lab_ajo_web_channel_status',
    'lab_ajo_channel_config_preview', 'lab_ajo_channel_config_apply', 'lab_ajo_channel_config_status',
  ]);
  const listSchema = z.object(tools.get('lab_ajo_channel_config_list').inputSchema);
  assert.equal(listSchema.safeParse({ sandbox: 'apalmer' }).success, true);
  assert.equal(listSchema.safeParse({ sandbox: 'apalmer', channel: 'inbox' }).success, true);
  assert.equal(listSchema.safeParse({ sandbox: 'apalmer', channel: 'inbox==web' }).success, false);
  const getSchema = z.object(tools.get('lab_ajo_channel_config_get').inputSchema);
  assert.equal(getSchema.safeParse({ sandbox: 'apalmer', configuration_id: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee' }).success, true);
  assert.equal(getSchema.safeParse({ sandbox: 'apalmer', configuration_id: 'not-a-uuid' }).success, false);
  const schema = z.object(tools.get('lab_ajo_web_channel_apply').inputSchema);
  const input = { sandbox: 'apalmer', operation_id: '11111111-2222-4333-8444-555555555555',
    confirmation_phrase: 'confirmed', confirmed: true };
  assert.equal(schema.safeParse(input).success, true);
  assert.equal(schema.safeParse({ ...input, confirmed: false }).success, false);
  const draftPreviewSchema = z.object(tools.get('lab_ajo_channel_config_preview').inputSchema);
  const nonWebPreview = {
    sandbox: 'apalmer', channel: 'messagefeed', name: 'Cards', url: 'https://example.com',
    location: 'copilot-test-slot',
  };
  assert.equal(draftPreviewSchema.safeParse(nonWebPreview).success, true);
  assert.equal(draftPreviewSchema.safeParse({ ...nonWebPreview, channel: 'web' }).success, false);
  assert.equal(draftPreviewSchema.safeParse({ ...nonWebPreview, format: 'html' }).success, false);
  const draftApplySchema = z.object(tools.get('lab_ajo_channel_config_apply').inputSchema);
  assert.equal(draftApplySchema.safeParse({ ...input, channel: 'code' }).success, true);
  assert.equal(draftApplySchema.safeParse({ ...input, channel: 'inbox' }).success, false);
  assert.equal(annotationsForTool('lab_ajo_channel_config_list').readOnlyHint, true);
  assert.equal(annotationsForTool('lab_ajo_channel_config_get').readOnlyHint, true);
  assert.equal(annotationsForTool('lab_ajo_channel_config_get').destructiveHint, false);
  assert.equal(annotationsForTool('lab_ajo_web_channel_apply').idempotentHint, false);
  assert.equal(annotationsForTool('lab_ajo_web_channel_apply').destructiveHint, true);
  assert.equal(annotationsForTool('lab_ajo_channel_config_preview').readOnlyHint, true);
  assert.equal(annotationsForTool('lab_ajo_channel_config_apply').idempotentHint, false);
  assert.equal(annotationsForTool('lab_ajo_channel_config_apply').destructiveHint, true);
});

test('channel inventory and detail calls remain read-only GETs', async () => {
  const original = globalThis.fetch;
  const requests = [];
  globalThis.fetch = async (url, init) => {
    requests.push({ url: new URL(url), method: init.method });
    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  };
  try {
    await requestContext.run({ mcpApiKey: 'key' }, async () => {
      await ajoChannelConfig('list_all', { sandbox: 'apalmer', channel: 'inbox' });
      await ajoChannelConfig('get', {
        sandbox: 'apalmer', configuration_id: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
      });
    });
    assert.equal(requests.length, 2);
    assert.equal(requests[0].method, 'GET');
    assert.equal(requests[0].url.searchParams.get('action'), 'list_all');
    assert.equal(requests[0].url.searchParams.get('channel'), 'inbox');
    assert.equal(requests[1].method, 'GET');
    assert.equal(requests[1].url.searchParams.get('action'), 'get');
    assert.equal(requests[1].url.searchParams.get('configuration_id'), 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee');
  } finally { globalThis.fetch = original; }
});

test('registered inventory tools preserve Web-only compatibility and support all channels', async () => {
  const handlers = new Map();
  registerAjoChannelConfigTools({ registerTool(name, _definition, handler) { handlers.set(name, handler); } });
  const original = globalThis.fetch;
  const requests = [];
  globalThis.fetch = async (url) => {
    requests.push(new URL(url));
    return new Response(JSON.stringify({ ok: true, items: [] }), { status: 200 });
  };
  try {
    await requestContext.run({
      mcpApiKey: 'key', principalAccess: { allowedSandboxes: ['apalmer'] },
    }, async () => {
      await handlers.get('lab_ajo_web_channel_list')({ sandbox: 'apalmer' });
      await handlers.get('lab_ajo_channel_config_list')({ sandbox: 'apalmer' });
      await handlers.get('lab_ajo_channel_config_list')({ sandbox: 'apalmer', channel: 'inbox' });
    });
    assert.deepEqual(requests.map((url) => url.searchParams.get('action')), ['list', 'list_all', 'list_all']);
    assert.equal(requests[0].searchParams.has('channel'), false);
    assert.equal(requests[1].searchParams.has('channel'), false);
    assert.equal(requests[2].searchParams.get('channel'), 'inbox');
  } finally { globalThis.fetch = original; }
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

test('non-Web preview, apply and status preserve the exact channel and no-retry contract', async () => {
  const original = globalThis.fetch;
  const requests = [];
  globalThis.fetch = async (url, init) => {
    requests.push({ url: new URL(url), method: init.method, body: init.body ? JSON.parse(init.body) : null });
    return new Response(JSON.stringify({ ok: true, data: { ok: true, state: 'verified' } }), { status: 200 });
  };
  const params = {
    sandbox: 'apalmer', channel: 'code', operation_id: '11111111-2222-4333-8444-555555555555',
  };
  try {
    await requestContext.run({ mcpApiKey: 'key' }, async () => {
      await ajoChannelConfig('preview', {
        ...params, name: 'Code', url: 'https://example.com', location: 'copilot-test-slot', format: 'json',
      });
      await ajoChannelConfig('apply', {
        ...params, confirmation_phrase: 'CREATE CODE-BASED EXPERIENCE DRAFT apalmer Code', confirmed: true,
      });
      await ajoChannelConfig('status', params);
    });
    assert.equal(requests.length, 3);
    assert.deepEqual(requests.map(({ method }) => method), ['POST', 'POST', 'GET']);
    assert.equal(requests[0].body.action, 'preview');
    assert.equal(requests[0].body.channel, 'code');
    assert.equal(requests[0].body.format, 'json');
    assert.equal(requests[1].body.action, 'apply');
    assert.equal(requests[1].body.channel, 'code');
    assert.equal(requests[2].url.searchParams.get('action'), 'status');
    assert.equal(requests[2].url.searchParams.get('channel'), 'code');
  } finally { globalThis.fetch = original; }
});
