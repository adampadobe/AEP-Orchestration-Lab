import test from 'node:test';
import assert from 'node:assert/strict';
import { z } from 'zod';
import { registerSnowflakeWorkspaceTools } from '../src/tools/snowflakeWorkspace.mjs';
import { registerFocusedSnowflakeTools, registerProfileTools } from '../src/tools/index.mjs';
import { requestContext } from '../src/requestContext.mjs';
import { listMcpContexts, recommendMcpContexts } from '../src/framework/mcpContextGuide.mjs';
import { auditDocument, writeAuditLog } from '../src/auditLog.mjs';

process.env.AEP_LAB_MCP_FIRESTORE = 'off';

const tools = new Map();
registerSnowflakeWorkspaceTools({
  registerTool(name, config, callback) { tools.set(name, { config, callback }); },
});
const access = {
  keyId: 'offline-workspace', mcpApiKey: 'offline-key',
  principalAccess: { source: 'firestore', allowedSandboxes: ['test'] },
};
function invoke(action, input = {}, context = access) {
  const tool = tools.get(`lab_snowflake_${action}`);
  return requestContext.run(context, () => tool.callback(z.object(tool.config.inputSchema).parse({ sandbox: 'test', ...input })));
}

test('focused and complete catalog expose every workspace tool without an approval tool', () => {
  for (const [register, id] of [[registerFocusedSnowflakeTools, 'aep-lab-snowflake'], [registerProfileTools, 'aep-lab-general']]) {
    const names = [];
    register({ registerTool(name) { names.push(name); } });
    assert.equal(names.length, listMcpContexts().find((item) => item.id === id).toolCount);
    assert.equal(names.length, new Set(names).size);
    for (const name of tools.keys()) assert.ok(names.includes(name), name);
    assert.ok(!names.includes('lab_snowflake_change_approve'));
    assert.ok(!names.includes('lab_snowflake_change_get'));
  }
  assert.equal(recommendMcpContexts('run a Snowflake SQL query').primary.id, 'aep-lab-snowflake');
  assert.equal(recommendMcpContexts('ask a Cortex Agent').primary.id, 'aep-lab-snowflake');
});

test('workspace schema rejects broad mutations, unsafe identifiers and missing predicates', () => {
  const schema = z.object(tools.get('lab_snowflake_change_preview').config.inputSchema);
  for (const operation of [
    { kind: 'drop_table', table: 'T' },
    { kind: 'update', table: 'T', values: { FLAG: true }, where: {} },
    { kind: 'delete', table: 'T', where: {} },
    { kind: 'grant', table: 'T', role: 'R', privileges: ['OWNERSHIP'] },
    { kind: 'insert', table: 'DB.SCHEMA.REL.T', values: { ID: 1 } },
    { kind: 'replace_fsi_dynamic_table', table: 'DB.PUBLIC.REL_FSI_ACCOUNT' },
    { kind: 'replace_fsi_dynamic_table', table: 'DB.REL.REL_FSI_OTHER' },
    { kind: 'replace_fsi_dynamic_table', table: 'REL_FSI_ACCOUNT' },
    { kind: 'insert', table: 'T', values: { 'ID); DROP TABLE X': 1 } },
  ]) {
    assert.equal(schema.safeParse({ sandbox: 'test', operation }).success, false);
  }
  assert.equal(schema.safeParse({
    sandbox: 'test', operation: { kind: 'replace_fsi_dynamic_table', table: 'DB.REL.REL_FSI_ACCOUNT' },
  }).success, true);
  assert.equal(schema.safeParse({
    sandbox: 'test', operation: { kind: 'insert', table: 'DB.REL.T', values: { ID: 1 } },
  }).success, true);
  assert.equal(z.object(tools.get('lab_snowflake_data_check').config.inputSchema).safeParse({
    sandbox: 'test', table: 'REL.T', check: 'row_count',
  }).success, true);
  assert.equal(schema.safeParse({
    sandbox: 'test', operation: { kind: 'update', table: 'T', values: { FLAG: false }, where: { ID: 0 } },
  }).success, true);
});

test('workspace tools reject ops principals and out-of-scope sandboxes without transport', async (t) => {
  t.mock.method(globalThis, 'fetch', () => { throw new Error('Must not call upstream'); });
  assert.equal((await invoke('capabilities', {}, {
    principalAccess: { source: 'env', allowedSandboxes: ['test'] },
  })).isError, true);
  assert.equal((await invoke('capabilities', { sandbox: 'other' })).isError, true);
  assert.equal((await invoke('agent_run', {
    agent: 'DB.SC.AGENT', message: 'Hello', request_id: 'a49dbe9d-9f4f-4f4f-9f4f-a49dbe9da49d', thread_id: 1,
  })).isError, true);
});

test('change previews include a direct Portal review link pinned to the preview and sandbox', async (t) => {
  const previewId = 'c19882d0-822e-4ab4-91d0-e2f23e9db4be';
  t.mock.method(globalThis, 'fetch', async () => Response.json({
    ok: true,
    result: { ok: true, preview_id: previewId, state: 'previewed' },
  }));
  const result = await invoke('change_preview', {
    operation: { kind: 'insert', table: 'T', values: { ID: 1 } },
  });
  const output = JSON.parse(result.content[0].text);
  assert.equal(output.review_url,
    `https://aep-orchestration-lab.web.app/profile-viewer/profile-generation-snowflake.html?preview_id=${previewId}&review_sandbox=test#sfWorkspaceApprovalHeading`);
});

test('transport preserves jobs and provider errors and never retries ambiguous submits', async (t) => {
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    calls.push({ url: new URL(url), body: JSON.parse(init.body), headers: init.headers });
    return Response.json({ ok: true, result: { ok: true, job_id: 'job-1', status: 'running' } });
  });
  const params = { sql: 'SELECT ? AS ID', bindings: [0], request_id: 'a49dbe9d-9f4f-4f4f-9f4f-a49dbe9da49d' };
  const result = await invoke('query_submit', params);
  assert.deepEqual(JSON.parse(result.content[0].text), { ok: true, job_id: 'job-1', status: 'running' });
  assert.equal(calls[0].url.pathname, '/snowflakeWorkspace');
  assert.deepEqual(calls[0].body, { ...params, sandbox: 'test', action: 'query_submit' });
  assert.equal(calls[0].headers['X-AEP-Lab-Mcp-Key'], 'offline-key');

  t.mock.method(globalThis, 'fetch', async () => {
    calls.push('failure');
    return Response.json({ ok: false, result: {
      ok: false, error: { code: 'OUTCOME_UNKNOWN', message: 'Reconcile job-1' }, job_id: 'job-1',
    } }, { status: 503 });
  });
  const failure = await invoke('query_submit', params);
  assert.equal(failure.isError, true);
  assert.equal(JSON.parse(failure.content[0].text).detail.error.code, 'OUTCOME_UNKNOWN');
  assert.equal(calls.filter((item) => item === 'failure').length, 1);
});

test('query failures record only bounded diagnostic codes and HTTP status', async (t) => {
  const logs = [];
  t.mock.method(console, 'log', value => logs.push(JSON.parse(value)));
  let response = { ok: false, result: { ok: false, error: {
    code: 'STALE_CONTEXT', message: 'sensitive SQL and values',
  } } };
  t.mock.method(globalThis, 'fetch', async () => Response.json(response, { status: 400 }));
  const failure = await invoke('query_status', { job_id: 'a'.repeat(64) });
  assert.equal(failure.isError, true);
  assert.equal(JSON.parse(failure.content[0].text).detail.error.code, 'STALE_CONTEXT');
  assert.equal(logs[0].errorCode, 'STALE_CONTEXT');
  assert.equal(logs[0].httpStatus, 400);
  assert.equal(auditDocument(logs[0]).errorCode, 'STALE_CONTEXT');
  assert.equal(auditDocument(logs[0]).httpStatus, 400);
  assert.doesNotMatch(JSON.stringify(logs[0]), /sensitive SQL|aaaaaa/);

  response = { ok: false, result: { ok: false, error: {
    code: 'SECRET_VALUE', message: 'sensitive SQL and values',
  } } };
  await invoke('query_results', { job_id: 'a'.repeat(64) });
  assert.equal(logs[1].errorCode, 'UNCLASSIFIED');
  assert.doesNotMatch(JSON.stringify(auditDocument(logs[1])), /SECRET_VALUE|sensitive SQL|aaaaaa/);

  t.mock.method(globalThis, 'fetch', async () => Response.json({
    ok: false, error: { code: 'WORKSPACE_REQUEST_FAILED', message: 'sensitive failure' },
  }, { status: 500 }));
  await invoke('query_status', { job_id: 'a'.repeat(64) });
  assert.equal(logs[2].errorCode, 'WORKSPACE_REQUEST_FAILED');
  assert.equal(logs[2].httpStatus, 500);
  assert.doesNotMatch(JSON.stringify(logs[2]), /sensitive/);

  t.mock.method(globalThis, 'fetch', async () => { throw new Error('sensitive network error'); });
  await invoke('query_results', { job_id: 'a'.repeat(64) });
  assert.equal(logs[3].errorCode, 'TRANSPORT_ERROR');
  assert.equal(logs[3].httpStatus, 0);
  assert.doesNotMatch(JSON.stringify(logs[3]), /sensitive/);

  t.mock.method(globalThis, 'fetch', async () => Response.json({ ok: true, result: { ok: true } }));
  await invoke('query_status', { job_id: 'a'.repeat(64) });
  assert.equal(logs[4].result, 'ok');
  assert.equal('errorCode' in logs[4], false);
  assert.equal('httpStatus' in auditDocument(logs[4]), false);
});

test('query diagnostics distinguish failed jobs, redirects, malformed responses and local request errors', async (t) => {
  const logs = [];
  t.mock.method(console, 'log', value => logs.push(JSON.parse(value)));
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async () => {
    calls++;
    return Response.json({ ok: false, result: { ok: false, state: 'failed',
      error: { code: 'QUERY_FAILED', message: 'private SQL and provider details' },
      job_id: 'private-job-id' } }, { status: 400 });
  });
  assert.equal((await invoke('query_status', { job_id: 'private-job-id' })).isError, true);
  assert.equal(logs[0].errorCode, 'QUERY_FAILED');
  assert.equal(logs[0].httpStatus, 400);

  t.mock.method(globalThis, 'fetch', async () => {
    calls++;
    return new Response(null, { status: 302, headers: { Location: 'https://example.test/secret' } });
  });
  await invoke('query_results', { job_id: 'private-job-id' });
  assert.equal(logs[1].errorCode, 'REDIRECT_BLOCKED');
  assert.equal(logs[1].httpStatus, 302);

  t.mock.method(globalThis, 'fetch', async () => {
    calls++;
    return new Response('{broken secret', { status: 200, headers: { 'Content-Type': 'application/json' } });
  });
  await invoke('query_status', { job_id: 'private-job-id' });
  assert.equal(logs[2].errorCode, 'INVALID_RESPONSE');
  assert.equal(logs[2].httpStatus, 200);

  t.mock.method(globalThis, 'fetch', async () => {
    calls++;
    return Response.json({ ok: true }, { status: 200 });
  });
  await invoke('query_status', { job_id: 'private-job-id' });
  assert.equal(logs[3].errorCode, 'UNCLASSIFIED');
  assert.equal(logs[3].httpStatus, 200);
  assert.equal(calls, 4);

  const previous = process.env.AEP_LAB_FUNCTIONS_ORIGIN;
  t.after(() => {
    if (previous === undefined) delete process.env.AEP_LAB_FUNCTIONS_ORIGIN;
    else process.env.AEP_LAB_FUNCTIONS_ORIGIN = previous;
  });
  process.env.AEP_LAB_FUNCTIONS_ORIGIN = 'not a URL';
  await assert.rejects(invoke('query_status', { job_id: 'private-job-id' }));
  assert.equal(logs[4].errorCode, 'LOCAL_REQUEST_ERROR');
  assert.equal('httpStatus' in logs[4], false);
  assert.equal(calls, 4);
  assert.doesNotMatch(JSON.stringify(logs), /private|secret|example\.test/);
  assert.doesNotMatch(JSON.stringify(logs.map(auditDocument)), /private|secret|example\.test/);
});

test('workspace failures retain their known classifications without inferring an HTTP cause', async (t) => {
  const logs = [];
  t.mock.method(console, 'log', value => logs.push(JSON.parse(value)));
  let code;
  t.mock.method(globalThis, 'fetch', async () => Response.json({
    ok: false, result: { ok: false, error: { code, message: 'private provider detail' } },
  }, { status: 400 }));
  for (code of ['NOT_FOUND', 'PERMISSION_DENIED', 'PROVIDER_TIMEOUT', 'RECONCILIATION_REQUIRED', 'AUDIT_UNAVAILABLE']) {
    await invoke('query_status', { job_id: 'private-job-id' });
  }
  assert.deepEqual(logs.map(log => log.errorCode), [
    'NOT_FOUND', 'PERMISSION_DENIED', 'PROVIDER_TIMEOUT', 'RECONCILIATION_REQUIRED', 'AUDIT_UNAVAILABLE',
  ]);
  assert.ok(logs.every(log => log.httpStatus === 400));
  assert.doesNotMatch(JSON.stringify(logs), /private/);

  t.mock.method(globalThis, 'fetch', async () => Response.json({
    ok: false, error: 'private authentication detail',
  }, { status: 401 }));
  await invoke('query_results', { job_id: 'private-job-id' });
  assert.equal(logs.at(-1).errorCode, 'UNCLASSIFIED');
  assert.equal(logs.at(-1).httpStatus, 401);
  assert.doesNotMatch(JSON.stringify(logs.at(-1)), /private/);
});

test('audit persistence writes the projection and reports failures without exposing provider details', async (t) => {
  const logs = [], warnings = [], saved = [];
  t.mock.method(console, 'log', value => logs.push(JSON.parse(value)));
  t.mock.method(console, 'warn', value => warnings.push(JSON.parse(value)));
  const entry = {
    tool: 'lab_snowflake_query_status', sandbox: 'test', result: 'error',
    errorCode: 'AUDIT_UNAVAILABLE', httpStatus: 400,
  };
  await writeAuditLog(entry, { getDb: async () => ({
    collection(name) {
      assert.equal(name, 'mcpProfileAuditLog');
      return { async add(doc) { saved.push(doc); } };
    },
  }) });
  assert.deepEqual(saved, [auditDocument(logs[0])]);
  assert.equal(saved[0].errorCode, 'AUDIT_UNAVAILABLE');
  assert.equal(saved[0].httpStatus, 400);
  assert.deepEqual(warnings, []);

  await writeAuditLog(entry, { getDb: async () => null });
  assert.equal(saved.length, 1);
  assert.deepEqual(warnings, []);

  await writeAuditLog(entry, { getDb: async () => ({
    collection() { return { async add() { throw new Error('private SQL, job ID and secret'); } }; },
  }) });
  assert.equal(saved.length, 1);
  assert.deepEqual(warnings, [{
    type: 'aep-lab-profile-mcp-audit-persistence', result: 'error', reason: 'write_failed',
  }]);
  await writeAuditLog(entry, { getDb: async () => { throw new Error('private credential'); } });
  assert.deepEqual(warnings[1], warnings[0]);
  assert.doesNotMatch(JSON.stringify({ logs, warnings, saved }), /private|secret/);
});

test('IMS uses the existing verified passthrough transport and preserves result pagination', async (t) => {
  t.mock.method(globalThis, 'fetch', async (_url, init) => {
    assert.equal(init.headers.Authorization, 'Bearer offline-ims');
    assert.equal(init.headers['x-gw-ims-org-id'], 'offline-org');
    return Response.json({ ok: true, result: {
      ok: true, rows: [{ ID: 1 }], nextOffset: 1, truncated: true,
    } });
  });
  const result = await invoke('query_results', { job_id: 'job-1', limit: 1 }, {
    ...access, mcpApiKey: undefined, authSource: 'ims',
    imsAuthHeaders: { Authorization: 'Bearer offline-ims', 'x-gw-ims-org-id': 'offline-org' },
  });
  assert.equal(result.isError, undefined);
  assert.equal(JSON.parse(result.content[0].text).nextOffset, 1);
});

test('Cortex and change tools publish conservative non-read-only annotations', () => {
  for (const action of ['agent_run', 'change_apply', 'query_cancel']) {
    const annotations = tools.get(`lab_snowflake_${action}`).config.annotations;
    assert.equal(annotations.readOnlyHint, false);
    assert.equal(annotations.destructiveHint, true);
    assert.equal(annotations.idempotentHint, false);
  }
  assert.equal(tools.get('lab_snowflake_query_submit').config.annotations.readOnlyHint, false);
});
