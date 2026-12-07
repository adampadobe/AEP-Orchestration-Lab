import * as z from 'zod';
import { assertSandboxAllowed } from '../auth.mjs';
import { ajoCampaignDraft } from '../labApiClient.mjs';
import { writeAuditLog } from '../auditLog.mjs';
import { getRequestKeyId } from '../requestContext.mjs';
import { fromLabApi, toolError } from './helpers.mjs';

const sandbox = z.string().min(1).describe('AEP sandbox matching the authenticated principal.');
const operation_id = z.string().uuid().describe('Operation ID from the preview.');

async function invoke(name, action, params) {
  const check = assertSandboxAllowed(params.sandbox);
  if (!check.ok) return toolError(check.message, { allowedSandboxes: check.allowedSandboxes });
  const started = Date.now();
  const result = await ajoCampaignDraft(action, { ...params, sandbox: check.sandbox });
  writeAuditLog({ keyId: getRequestKeyId(), tool: name, sandbox: check.sandbox,
    identifier: params.operation_id || params.campaign_id || null, result: result.ok && result.data?.ok !== false ? 'ok' : 'error',
    durationMs: Date.now() - started });
  return fromLabApi(result, { sandbox: check.sandbox });
}

export function registerAjoCampaignDraftTools(server) {
  server.registerTool('lab_ajo_campaign_draft_preview', {
    title: 'Preview an empty scheduled marketing campaign draft',
    description: 'Preview one empty ECID scheduled marketing draft targeting all profiles, without content or activation. Show the exact payload and confirmation phrase. Creates a scoped 15-minute receipt, not an Adobe campaign.',
    inputSchema: { sandbox, name: z.string().min(1).max(200), description: z.string().min(1).max(1000).optional() },
    annotations: { readOnlyHint: true, destructiveHint: false },
  }, (params) => invoke('lab_ajo_campaign_draft_preview', 'preview', params));
  server.registerTool('lab_ajo_campaign_draft_apply', {
    title: 'Create a confirmed campaign draft',
    description: 'Create only the exact preview after explicit confirmation. Never activate or send. Do not retry an uncertain submission; inspect the original receipt and reconcile with Adobe.',
    inputSchema: { sandbox, operation_id, confirmation_phrase: z.string().min(1), confirmed: z.literal(true) },
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false },
  }, (params) => invoke('lab_ajo_campaign_draft_apply', 'apply', params));
  server.registerTool('lab_ajo_campaign_draft_status', {
    title: 'Read campaign draft operation',
    description: 'Read the original scoped receipt. When a created-unverified receipt has both IDs, re-read Adobe and compare the current empty draft without resubmitting. Started or unverified is not success; never replay.',
    inputSchema: { sandbox, operation_id },
    annotations: { readOnlyHint: true, destructiveHint: false },
  }, (params) => invoke('lab_ajo_campaign_draft_status', 'status', params));
  server.registerTool('lab_ajo_campaign_validation', {
    title: 'Inspect draft campaign validation',
    description: 'Read Adobe publish-validation findings for one exact draft campaign without publishing. Return Adobe findings and pagination metadata; HTTP success is not readiness or approval. Campaign state may change between reads.',
    inputSchema: { sandbox, campaign_id: z.string().uuid() },
    annotations: { readOnlyHint: true, destructiveHint: false },
  }, (params) => invoke('lab_ajo_campaign_validation', 'validation', params));
}
