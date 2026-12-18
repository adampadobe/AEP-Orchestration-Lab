import * as z from 'zod';
import { assertSandboxAllowed } from '../auth.mjs';
import { demoSetup } from '../labApiClient.mjs';
import { writeAuditLog } from '../auditLog.mjs';
import { getRequestKeyId } from '../requestContext.mjs';
import { fromLabApi, toolError } from './helpers.mjs';

const sandbox = z.string().min(1).describe('Exact sandbox authorized for the current principal.');
const instanceId = z.string().uuid().describe('Private instance ID. A public discovery reference is not authorization.');
const operationId = z.string().uuid().describe('Original durable setup operation ID; never replace it after uncertainty.');
const jsonObject = z.record(z.string(), z.unknown());
const presentation = z.object({
  contractVersion: z.literal(1).optional(),
  recipeId: z.enum(['loyalty.v1', 'decisioning.v1']),
  brand: z.object({ name: z.string().min(1).max(120), logoUrl: z.string().url().optional(), locale: z.string().optional() }).strict(),
  scenario: z.object({
    industry: z.enum(['generic', 'travel', 'fsi', 'retail', 'telecom', 'media', 'sports']),
    adapter: z.enum(['none', 'travel-airline.v1', 'travel-hospitality.v1']).optional(),
    currency: z.string().regex(/^[A-Z]{3}$/).optional(),
    products: z.array(z.object({ sku: z.string(), name: z.string(), price: z.number().nonnegative() }).strict()).max(30).optional(),
  }).strict(),
}).strict();

async function invoke(name, action, params) {
  const check = assertSandboxAllowed(params.sandbox);
  if (!check.ok) return toolError(check.message, { allowedSandboxes: check.allowedSandboxes });
  const started = Date.now();
  const result = await demoSetup(action, { ...params, sandbox: check.sandbox });
  writeAuditLog({ keyId: getRequestKeyId(), tool: name, sandbox: check.sandbox,
    identifier: params.operationId || params.instanceId || null,
    result: result.ok && result.data?.ok !== false ? 'ok' : 'error', durationMs: Date.now() - started });
  return fromLabApi(result, { sandbox: check.sandbox });
}

export function registerDemoSetupTools(server) {
  const register = (name, action, title, description, inputSchema, readOnly) => server.registerTool(name, {
    title, description, inputSchema,
    annotations: { readOnlyHint: readOnly, destructiveHint: !readOnly, idempotentHint: readOnly },
  }, (params) => invoke(name, action, params));
  register('lab_demo_recipe_list', 'recipes', 'Read reusable demo recipe contracts',
    'Read server-owned versioned loyalty.v1/decisioning.v1 recipes, supported setup adapters and explicit manual handoffs. Uses verified principal/workspace/sandbox; does not provision anything.',
    { sandbox }, true);
  register('lab_demo_instance_get', 'instance', 'Read a private demo instance',
    'Read private normalized presentation and resource bindings in the verified owner/org/sandbox/workspace scope. Never copy bindings or credentials into public generated HTML.',
    { sandbox, instanceId }, true);
  register('lab_demo_instance_save', 'save', 'Save scoped demo presentation and bindings',
    'Create an isolated private instance or save a new immutable revision. Does not create Adobe resources or change an existing customer workspace. Unknown fields reject; owner/org/workspace derive server-side. Confirm the colleague requested this configuration save.',
    { sandbox, instanceId: instanceId.optional(), expectedRevision: z.number().int().positive().optional(),
      presentation, bindings: jsonObject.describe('Strict backend-validated profile/event/tags/placements/decisioning/loyalty exact-ID groups; no raw credentials or caller identity fields.') }, false);
  register('lab_demo_readiness', 'readiness', 'Check demo setup without execution',
    'Read bounded exact-ID metadata and compatibility. Separates saved config, resources, browser SDK and runtime evidence with timestamps/coverage. Failed reads are never absence. Does not reserve email, create profiles, stream events, request permission, enroll, provision or evaluate Edge. Unknown browser/runtime evidence remains unknown.',
    { sandbox, instanceId }, true);
  register('lab_demo_setup_preview', 'preview', 'Review exact governed demo setup',
    'Persist one 15-minute principal/org/sandbox/revision-bound review; no Adobe writes. Supported adapters create channel/campaign drafts, tested code attachments or catalog entities only. Show every payload, target and race warning. Profile/event/Flow/datastream/Tags/Loyalty authoring gaps are manual/separately reviewed handoffs. Reuse intentId only for the identical request.',
    { sandbox, instanceId, expectedRevision: z.number().int().positive(), intentId: z.string().uuid(),
      steps: z.array(z.object({ id: z.string(), adapter: z.enum(['channel-draft', 'campaign-draft', 'campaign-package', 'campaign-policy', 'catalog-create']),
        params: jsonObject, dependsOn: z.array(z.string()).optional() }).strict()).min(1).max(8) }, false);
  register('lab_demo_setup_apply', 'apply', 'Apply explicitly confirmed demo setup',
    'Only after the human explicitly confirms the exact reviewed changes and any separate non-atomic race warning. Uses original operation/fingerprint/phrase, scope lock, serial writes and readback. Drafts are not published experiences. Never replay, retry, resume, delete or automatically roll back an uncertain write; read status instead.',
    { sandbox, operationId, fingerprint: z.string().regex(/^[a-f0-9]{64}$/),
      confirmationPhrase: z.string().min(1), confirmed: z.literal(true),
      nonAtomicWriteAcknowledged: z.literal(true).optional() }, false);
  register('lab_demo_setup_status', 'status', 'Recover demo setup read-only',
    'Read the original durable receipt and fresh adapter readback without replaying or resuming mutations. Changed revisions are stale. A reconciliation lock is not automatically released even after a later matching observation; manually reconcile before further changes.',
    { sandbox, operationId }, true);
}
