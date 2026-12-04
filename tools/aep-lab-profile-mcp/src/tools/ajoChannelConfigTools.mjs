import * as z from 'zod';
import { assertSandboxAllowed } from '../auth.mjs';
import { ajoChannelConfig } from '../labApiClient.mjs';
import { writeAuditLog } from '../auditLog.mjs';
import { getRequestKeyId } from '../requestContext.mjs';
import { fromLabApi, toolError } from './helpers.mjs';

const sandbox = z.string().min(1).describe('AEP sandbox matching the authenticated key or IMS enrollment.');
const operationId = z.string().uuid().describe('Operation ID returned by the preview.');

async function invoke(name, action, params) {
  const check = assertSandboxAllowed(params.sandbox);
  if (!check.ok) return toolError(check.message, { allowedSandboxes: check.allowedSandboxes });
  const started = Date.now();
  const result = await ajoChannelConfig(action, { ...params, sandbox: check.sandbox });
  writeAuditLog({
    keyId: getRequestKeyId(), tool: name, sandbox: check.sandbox,
    identifier: params.operation_id || null,
    result: result.ok && result.data?.ok !== false ? 'ok' : 'error', durationMs: Date.now() - started,
  });
  return fromLabApi(result, { sandbox: check.sandbox });
}

export function registerAjoChannelConfigTools(server) {
  server.registerTool('lab_ajo_web_channel_list', {
    title: 'List Web channel configurations',
    description: 'Read Web configurations from the first inventory page (up to 25 items) in this sandbox. has_more indicates the inventory is incomplete. Does not list other channel types or retrieve later pages.',
    inputSchema: { sandbox },
    annotations: { readOnlyHint: true, destructiveHint: false },
  }, (params) => invoke('lab_ajo_web_channel_list', 'list', params));

  server.registerTool('lab_ajo_web_channel_preview', {
    title: 'Preview an AJO Web channel draft',
    description: 'Preview a Web channel configuration with a single HTTPS page URL. Creates a 15-minute, single-use scoped receipt but does not create an Adobe configuration. Show the exact sandbox, name, URL and confirmation phrase before asking the user to confirm.',
    inputSchema: {
      sandbox,
      name: z.string().regex(/^[A-Za-z][A-Za-z0-9_.-]{1,99}$/).describe('Configuration name; starts with a letter.'),
      url: z.string().min(1).max(2048).describe('Exact HTTPS page URL, without embedded credentials.'),
    },
    annotations: { readOnlyHint: true, destructiveHint: false },
  }, (params) => invoke('lab_ajo_web_channel_preview', 'preview', params));

  server.registerTool('lab_ajo_web_channel_apply', {
    title: 'Create a confirmed AJO Web channel draft',
    description: 'Creates one draft only after explicit user confirmation of the exact preview. Pass the original receipt and confirmation phrase. Never activate or publish. Never retry a submission: use status and reconcile with Adobe if the outcome is uncertain.',
    inputSchema: {
      sandbox, operation_id: operationId,
      confirmation_phrase: z.string().min(1).describe('Exact phrase from the preview, explicitly confirmed by the user.'),
      confirmed: z.literal(true).describe('True only after explicit user confirmation of this exact preview.'),
    },
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false },
  }, (params) => invoke('lab_ajo_web_channel_apply', 'apply', params));

  server.registerTool('lab_ajo_web_channel_status', {
    title: 'Read Web channel creation operation',
    description: 'Read the durable operation receipt in the same principal, organisation and sandbox. An uncertain or unverified submission is not success; reconcile with Adobe and never replay the write.',
    inputSchema: { sandbox, operation_id: operationId },
    annotations: { readOnlyHint: true, destructiveHint: false },
  }, (params) => invoke('lab_ajo_web_channel_status', 'status', params));
}
