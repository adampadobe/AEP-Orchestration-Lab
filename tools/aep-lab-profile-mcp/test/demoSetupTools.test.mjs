import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import * as z from 'zod';

const calls = [];
mock.module('../src/auth.mjs', { namedExports: {
  assertSandboxAllowed: (sandbox) => sandbox === 'allowed'
    ? { ok: true, sandbox } : { ok: false, message: 'Sandbox denied.', allowedSandboxes: ['allowed'] },
} });
mock.module('../src/labApiClient.mjs', { namedExports: {
  demoSetup: async (action, params) => { calls.push({ action, params }); return { ok: true, data: { ok: true, action } }; },
} });
mock.module('../src/auditLog.mjs', { namedExports: { writeAuditLog() {} } });
mock.module('../src/requestContext.mjs', { namedExports: { getRequestKeyId: () => 'fixture-key-id' } });
const { registerDemoSetupTools } = await import('../src/tools/demoSetupTools.mjs');
const tools = new Map();
registerDemoSetupTools({ registerTool: (name, definition, handler) => tools.set(name, { definition, handler }) });
const id = 'a121d2db-5a7c-4017-844e-333333333333';

test('MCP setup is a thin seven-action surface and rejects unauthorized scope before the backend', async () => {
  assert.equal(tools.size, 7);
  calls.length = 0;
  const tool = tools.get('lab_demo_readiness');
  const denied = await tool.handler({ sandbox: 'denied', instanceId: id });
  assert.equal(denied.isError, true);
  assert.equal(calls.length, 0);
  await tool.handler({ sandbox: 'allowed', instanceId: id });
  assert.deepEqual(calls, [{ action: 'readiness', params: { sandbox: 'allowed', instanceId: id } }]);
  assert.equal(tool.definition.annotations.readOnlyHint, true);
  assert.equal(tools.get('lab_demo_setup_apply').definition.annotations.readOnlyHint, false);
  assert.equal(tools.get('lab_demo_setup_apply').definition.annotations.idempotentHint, false);
});

test('MCP apply schema requires human exact confirmation and preserves the original operation', async () => {
  const tool = tools.get('lab_demo_setup_apply');
  const schema = z.object(tool.definition.inputSchema).strict();
  const params = { sandbox: 'allowed', operationId: id, fingerprint: 'a'.repeat(64), confirmationPhrase: 'EXACT REVIEW', confirmed: true };
  assert.equal(schema.safeParse({ ...params, confirmed: false }).success, false);
  assert.equal(schema.safeParse({ ...params, principalUid: 'spoofed' }).success, false);
  assert.equal(schema.safeParse(params).success, true);
  calls.length = 0;
  await tool.handler(params);
  assert.deepEqual(calls, [{ action: 'apply', params }], 'One call, no local retry or secondary mutation');
});
