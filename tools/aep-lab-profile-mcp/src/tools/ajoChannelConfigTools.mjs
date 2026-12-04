import * as z from 'zod';
import { assertSandboxAllowed } from '../auth.mjs';
import { ajoChannelConfig } from '../labApiClient.mjs';
import { writeAuditLog } from '../auditLog.mjs';
import { getRequestKeyId } from '../requestContext.mjs';
import { fromLabApi, toolError } from './helpers.mjs';

const sandbox = z.string().min(1).describe('AEP sandbox matching the authenticated key or IMS enrollment.');
const operationId = z.string().uuid().describe('Operation ID returned by the preview.');
const channelId = z.string().regex(/^[a-z][a-z0-9_-]{0,63}$/)
  .describe('Exact lowercase Adobe channel identifier, such as web, inapp, or inbox.');
const draftChannel = z.enum(['inapp', 'messagefeed', 'code'])
  .describe('Supported non-Web channel draft type. Only web-platform configurations are supported.');
const configurationId = z.string().uuid().describe('Adobe channel configuration UUID.');

async function invoke(name, action, params) {
  const check = assertSandboxAllowed(params.sandbox);
  if (!check.ok) return toolError(check.message, { allowedSandboxes: check.allowedSandboxes });
  const started = Date.now();
  const result = await ajoChannelConfig(action, { ...params, sandbox: check.sandbox });
  writeAuditLog({
    keyId: getRequestKeyId(), tool: name, sandbox: check.sandbox,
    identifier: params.operation_id || params.configuration_id || null,
    result: result.ok && result.data?.ok !== false ? 'ok' : 'error', durationMs: Date.now() - started,
  });
  return fromLabApi(result, { sandbox: check.sandbox });
}

export function registerAjoChannelConfigTools(server) {
  server.registerTool('lab_ajo_channel_config_list', {
    title: 'List AJO channel configurations',
    description: 'Read channel configurations from the first inventory page (up to 100 items) in this sandbox. Optionally filter by an exact lowercase channel identifier. Returns only ID, name, channel, and status; has_more indicates the inventory is incomplete.',
    inputSchema: { sandbox, channel: channelId.optional() },
    annotations: { readOnlyHint: true, destructiveHint: false },
  }, (params) => invoke('lab_ajo_channel_config_list', 'list_all', params));

  server.registerTool('lab_ajo_channel_config_get', {
    title: 'Inspect an AJO channel configuration',
    description: 'Read one configuration by UUID in this sandbox. Returns basic metadata and a bounded field/type shape; configuration values, authors, publication metadata, and credential-like fields are omitted.',
    inputSchema: { sandbox, configuration_id: configurationId },
    annotations: { readOnlyHint: true, destructiveHint: false },
  }, (params) => invoke('lab_ajo_channel_config_get', 'get', params));

  server.registerTool('lab_ajo_web_channel_list', {
    title: 'List Web channel configurations',
    description: 'Read Web configurations from the first inventory page (up to 100 items) in this sandbox. has_more indicates the inventory is incomplete. Use lab_ajo_channel_config_list for other channel types.',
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

  server.registerTool('lab_ajo_channel_config_preview', {
    title: 'Preview an AJO channel configuration draft',
    description: 'Preview a web-platform In-App, Content Cards, or Code-Based Experience draft using the directly tested Adobe payload shape. In-App requires an HTTPS URL; Content Cards also requires location; Code-Based Experience requires location and the directly tested json format. Creates a 15-minute, single-use scoped receipt only. Mobile and other-platform variants are unsupported.',
    inputSchema: {
      sandbox,
      channel: draftChannel,
      name: z.string().regex(/^[A-Za-z][A-Za-z0-9_.-]{1,99}$/).describe('Configuration name; starts with a letter.'),
      url: z.string().min(1).max(2048).describe('HTTPS page URL without credentials, query parameters, or fragments.'),
      location: z.string().regex(/^[A-Za-z0-9\-._/=:;&!@#$()\[\]{}+]+$/)
        .optional().describe('Required by Content Cards and Code-Based Experience; must match Adobe location syntax.'),
      format: z.literal('json').optional()
        .describe('Required by Code-Based Experience; only the directly tested JSON format is supported.'),
    },
    annotations: { readOnlyHint: true, destructiveHint: false },
  }, (params) => invoke('lab_ajo_channel_config_preview', 'preview', params));

  server.registerTool('lab_ajo_channel_config_apply', {
    title: 'Create a confirmed AJO channel configuration draft',
    description: 'Creates one In-App, Content Cards, or Code-Based Experience draft only after explicit user confirmation of the exact preview. Pass the original receipt and phrase. Never activate or publish. Never retry a submission; reconcile an uncertain result with status and Adobe.',
    inputSchema: {
      sandbox, channel: draftChannel, operation_id: operationId,
      confirmation_phrase: z.string().min(1).describe('Exact phrase from the preview, explicitly confirmed by the user.'),
      confirmed: z.literal(true).describe('True only after explicit user confirmation of this exact preview.'),
    },
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false },
  }, (params) => invoke('lab_ajo_channel_config_apply', 'apply', params));

  server.registerTool('lab_ajo_channel_config_status', {
    title: 'Read AJO channel draft creation status',
    description: 'Read the durable operation receipt for an In-App, Content Cards, or Code-Based Experience draft in the same principal, organisation and sandbox. An uncertain submission is not success; reconcile with Adobe and never replay the write.',
    inputSchema: { sandbox, channel: draftChannel, operation_id: operationId },
    annotations: { readOnlyHint: true, destructiveHint: false },
  }, (params) => invoke('lab_ajo_channel_config_status', 'status', params));
}
