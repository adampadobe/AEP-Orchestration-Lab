import * as z from 'zod';
import { assertSandboxAllowed } from '../auth.mjs';
import { ajoCampaignAttachment } from '../labApiClient.mjs';
import { writeAuditLog } from '../auditLog.mjs';
import { getRequestKeyId } from '../requestContext.mjs';
import { fromLabApi, toolError } from './helpers.mjs';

const sandbox = z.string().min(1).describe('AEP sandbox matching the authenticated principal.');
const target = {
  sandbox, campaign_id: z.string().uuid(), version_id: z.string().uuid(),
  name: z.string().min(1).max(200),
};
async function invoke(name, action, params) {
  const check = assertSandboxAllowed(params.sandbox);
  if (!check.ok) return toolError(check.message, { allowedSandboxes: check.allowedSandboxes });
  const started = Date.now();
  const result = await ajoCampaignAttachment(action, { ...params, sandbox: check.sandbox });
  writeAuditLog({ keyId: getRequestKeyId(), tool: name, sandbox: check.sandbox,
    identifier: params.operation_id || params.campaign_id || null,
    result: result.ok && result.data?.ok !== false ? 'ok' : 'error', durationMs: Date.now() - started });
  return fromLabApi(result, { sandbox: check.sandbox });
}
const race = 'A concurrent publisher can change the campaign after the final check. No atomic draft-only guarantee exists. Show this risk and obtain separate explicit acknowledgement for each write.';

export function registerAjoCampaignAttachmentTools(server) {
  server.registerTool('lab_ajo_campaign_package_preview', {
    title: 'Preview a code package on a campaign draft',
    description: `Preview one empty code package without a surface or content modifications on an exact current regular scheduled marketing draft. This is not a ready campaign. No Adobe write. ${race}`,
    inputSchema: target, annotations: { readOnlyHint: true, destructiveHint: false },
  }, (params) => invoke('lab_ajo_campaign_package_preview', 'preview', { ...params, kind: 'package' }));
  server.registerTool('lab_ajo_campaign_policy_preview', {
    title: 'Preview a message decision policy on a campaign draft',
    description: `Preview one item-selection policy on an exact draft code package and message with no existing policies. ${race}`,
    inputSchema: { ...target, package_id: z.string().uuid(), message_id: z.string().uuid(),
      schema_url: z.string().min(1).max(1000), selection_strategy_id: z.string().min(1).max(300),
      fallback_id: z.string().min(1).max(300) },
    annotations: { readOnlyHint: true, destructiveHint: false },
  }, (params) => invoke('lab_ajo_campaign_policy_preview', 'preview', { ...params, kind: 'policy' }));
  server.registerTool('lab_ajo_campaign_attachment_apply', {
    title: 'Submit a confirmed campaign draft attachment',
    description: `Submit the exact preview only after explicit user confirmation and separate acknowledgement of the non-atomic race. ${race} Never retry; check original operation status.`,
    inputSchema: { sandbox, operation_id: z.string().uuid(), confirmation_phrase: z.string().min(1),
      confirmed: z.literal(true), non_atomic_write_acknowledged: z.literal(true) },
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false },
  }, (params) => invoke('lab_ajo_campaign_attachment_apply', 'apply', params));
  server.registerTool('lab_ajo_campaign_attachment_status', {
    title: 'Verify a campaign attachment operation',
    description: 'Read original scoped receipt, Adobe workflow and exact attachment readback. Verification is not campaign readiness; submitted is not completed. Do not retry an uncertain write.',
    inputSchema: { sandbox, operation_id: z.string().uuid() },
    annotations: { readOnlyHint: true, destructiveHint: false },
  }, (params) => invoke('lab_ajo_campaign_attachment_status', 'status', params));
}
