'use strict';

const { isDeepStrictEqual } = require('node:util');
const { registerAjoChannelConfigRoutes, buildDraft: channelPayload } = require('./ajoChannelConfigRoutes');
const { registerAjoCampaignDraftRoutes, buildDraft: campaignPayload, matchesDraft: matchesCampaignDraft } = require('./ajoCampaignDraftRoutes');
const { registerAjoCampaignAttachmentRoutes } = require('./ajoCampaignAttachmentRoutes');
const catalogWrite = require('./decisioningCatalogWriteService');
const catalogRead = require('./decisioningCatalogService');
const { invalid, keys } = require('./demoRecipeContract');

const ADAPTERS = Object.freeze(['channel-draft', 'campaign-draft', 'campaign-package', 'campaign-policy', 'catalog-create']);
function safePayload(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw invalid('Setup params must be an object.');
  if (JSON.stringify(value).length > 16000) throw invalid('Setup payload exceeds 16,000 characters.');
  function walk(node, depth) {
    if (depth > 15) throw invalid('Setup payload is too deeply nested.');
    if (Array.isArray(node)) node.forEach((child) => walk(child, depth + 1));
    else if (node && typeof node === 'object') {
      for (const [key, child] of Object.entries(node)) {
        if (/(?:secret|password|credential|authorization|access.?token|api.?key|__proto__|constructor|prototype)/i.test(key)) throw invalid('Credential-like or unsafe fields are not accepted in setup payloads.');
        walk(child, depth + 1);
      }
    }
  }
  walk(value, 0);
}
function validateStep(step, instance) {
  keys(step, ['id', 'adapter', 'params', 'dependsOn'], 'step');
  if (!/^[a-z][a-z0-9-]{0,59}$/.test(step.id)) throw invalid('Step ID must be a short kebab-case identifier.');
  if (!ADAPTERS.includes(step.adapter)) throw invalid('Unsupported setup adapter. Use the documented manual handoff; no unreviewed adapter is run.');
  safePayload(step.params);
  const placements = instance.bindings.placements || [];
  if (step.adapter === 'channel-draft') {
    keys(step.params, ['name', 'channel', 'url', 'location', 'format'], 'channel params');
    channelPayload(step.params);
    if (!placements.some((p) => p.channel === step.params.channel && p.pageUrl === step.params.url
        && p.location === step.params.location && p.format === step.params.format && !p.channelId)) {
      throw invalid('Draft channel must match an unbound instance placement exactly.', 409);
    }
  } else if (step.adapter === 'campaign-draft') {
    keys(step.params, ['name', 'description'], 'campaign params');
    campaignPayload(step.params);
  } else if (step.adapter === 'catalog-create') {
    keys(step.params, ['entityType', 'item', 'schemaId'], 'catalog params');
    if (!instance.bindings.decisioning || step.params.schemaId !== instance.bindings.decisioning.schemaId) throw invalid('Catalog schema must match this instance binding.', 409);
    catalogWrite.changePreview({ ...step.params, action: 'create' });
  } else {
    const policy = step.adapter === 'campaign-policy';
    keys(step.params, policy
      ? ['campaign_id', 'version_id', 'package_id', 'message_id', 'name', 'schema_url', 'selection_strategy_id', 'fallback_id']
      : ['campaign_id', 'version_id', 'name'], 'attachment params');
    const target = placements.find((p) => p.campaignId === step.params.campaign_id && p.versionId === step.params.version_id
      && p.channel === 'code' && (!policy || (p.packageId === step.params.package_id && p.messageId === step.params.message_id)));
    if (!target) throw invalid('Attachment target must match an exact bound code campaign/version/package/message.', 409);
    if (policy) {
      const decisioning = instance.bindings.decisioning;
      if (!decisioning || decisioning.schemaId !== step.params.schema_url
          || !decisioning.entities.some((e) => e.type === 'selection-strategies' && e.id === step.params.selection_strategy_id)
          || !decisioning.entities.some((e) => e.type === 'offer-items' && e.id === step.params.fallback_id)) {
        throw invalid('Policy schema, strategy and fallback must use exact instance catalog bindings.', 409);
      }
    }
  }
  return { id: step.id, adapter: step.adapter, params: step.params, dependsOn: step.dependsOn || [] };
}
function validateSteps(steps, instance) {
  if (!Array.isArray(steps) || steps.length < 1 || steps.length > 8) throw invalid('Review between 1 and 8 exact setup steps.');
  const seen = new Set();
  return steps.map((step) => {
    const result = validateStep(step, instance);
    if (seen.has(result.id) || !Array.isArray(result.dependsOn)
        || result.dependsOn.some((id) => !seen.has(id)) || new Set(result.dependsOn).size !== result.dependsOn.length) {
      throw invalid('Step IDs must be unique and dependencies must name earlier reviewed steps.');
    }
    seen.add(result.id);
    return result;
  });
}
function subset(expected, current) {
  if (!expected || typeof expected !== 'object') return isDeepStrictEqual(expected, current);
  if (Array.isArray(expected)) return Array.isArray(current) && expected.length === current.length && expected.every((value, i) => subset(value, current[i]));
  return current && typeof current === 'object' && Object.entries(expected).every(([key, value]) => Object.hasOwn(current, key) && subset(value, current[key]));
}
function createDemoSetupAdapters({ deps, principal, scope, auth, request }) {
  // Reuse the same handlers/policies/stores as the existing governed HTTP tools,
  // after the outer route has verified Firebase/MCP/IMS, grant and workspace ownership.
  const routeDeps = { ...deps, onRequest: (_options, handler) => handler,
    resolvePrincipal: async () => ({ ...principal, ok: true, principalUid: scope.principalUid, sandbox: scope.sandbox }) };
  const channel = registerAjoChannelConfigRoutes(routeDeps).ajoChannelConfigProxy;
  const campaign = registerAjoCampaignDraftRoutes(routeDeps).ajoCampaignDraftProxy;
  const attachment = registerAjoCampaignAttachmentRoutes(routeDeps).ajoCampaignAttachmentProxy;
  async function invoke(handler, action, params) {
    let status = 200, body;
    const res = {
      set() { return this; }, status(value) { status = value; return this; },
      json(value) { body = value; return this; }, send(value) { body = value; return this; },
    };
    const isGet = action === 'status';
    const input = { ...params, sandbox: scope.sandbox, action };
    await handler({ ...request, headers: request.headers, method: isGet ? 'GET' : 'POST',
      body: isGet ? {} : input, query: isGet ? input : {} }, res);
    if (status >= 400 || body?.ok === false) throw Object.assign(new Error('Established setup adapter could not verify the operation. Inspect its original receipt.'), { status, adapterState: body?.state || 'unknown' });
    if (!body || typeof body !== 'object') throw new Error('Setup adapter returned an invalid response.');
    return body;
  }
  const handlerFor = (adapter) => adapter === 'channel-draft' ? channel : adapter === 'campaign-draft' ? campaign : attachment;
  const catalogParams = (step) => ({ ...step.params, action: 'create', sandbox: scope.sandbox,
    accessToken: auth.token, clientId: auth.clientId, orgId: auth.orgId, autoDetect: false });
  async function preview(step) {
    if (step.adapter === 'catalog-create') {
      const result = catalogWrite.changePreview(catalogParams(step));
      return { preflightId: result.preflight_id, phrase: result.required_confirmation, payload: result.proposed,
        warning: 'Creates one live catalog entity. No existing item is updated. Compound payloads still need separately authorized live acceptance.' };
    }
    const result = await invoke(handlerFor(step.adapter), 'preview', { ...step.params,
      ...(['campaign-package', 'campaign-policy'].includes(step.adapter) ? { kind: step.adapter === 'campaign-package' ? 'package' : 'policy' } : {}) });
    return { operationId: result.operation_id, phrase: result.confirmation_phrase, payload: result.payload,
      warning: [result.warning, result.readiness_warning].filter(Boolean).join(' '),
      nonAtomicAcknowledgementRequired: ['campaign-package', 'campaign-policy'].includes(step.adapter) };
  }
  async function apply(step, reviewed, nonAtomicAcknowledged) {
    if (step.adapter === 'catalog-create') {
      const result = await catalogWrite.changeApply({ ...catalogParams(step), preflight_id: reviewed.preflightId, confirmation: reviewed.phrase });
      if (!result.ok || !result.id) throw new Error('Catalog submission was not verified. Do not retry creation.');
      // The exact resulting ID is saved before readback by the coordinator via onSubmitted.
      return { state: 'submitted', resourceId: result.id, entityType: step.params.entityType };
    }
    const result = await invoke(handlerFor(step.adapter), 'apply', {
      operation_id: reviewed.operationId, confirmation_phrase: reviewed.phrase, confirmed: true,
      ...(step.adapter === 'channel-draft' ? { channel: step.params.channel } : {}),
      ...(reviewed.nonAtomicAcknowledgementRequired ? { non_atomic_write_acknowledged: nonAtomicAcknowledged } : {}),
    });
    return { state: result.state, operationId: reviewed.operationId,
      resourceId: result.configuration_id || result.campaign_id || null,
      versionId: result.version_id || null, workflowId: result.workflow_id || null };
  }
  async function readback(step, reviewed, submitted) {
    if (step.adapter === 'catalog-create') {
      if (!submitted?.resourceId) return { state: 'unknown', detail: 'No confirmed resulting catalog ID. Reconcile manually, never recreate.' };
      const result = await catalogRead.getCatalogEntity({ ...catalogParams(step), entityType: step.params.entityType, id: submitted.resourceId });
      if (!result.ok || result.item?.id !== submitted.resourceId || !subset(reviewed.payload, result.raw)) {
        return { state: 'unverified', resourceId: submitted.resourceId, detail: 'Exact catalog ID/payload readback is incomplete or changed.' };
      }
      return { state: 'verified', resourceId: submitted.resourceId };
    }
    const result = await invoke(handlerFor(step.adapter), 'status', { operation_id: reviewed.operationId,
      ...(step.adapter === 'channel-draft' ? { channel: step.params.channel } : {}) });
    if (step.adapter === 'channel-draft' && result.state === 'verified') {
      const current = await deps.ajoChannelConfigService.get(auth, result.configuration_id);
      const { matchesDraft } = require('./ajoChannelConfigRoutes');
      if (!matchesDraft(current, result.configuration_id, reviewed.payload)) return { state: 'unverified', operationId: reviewed.operationId };
    }
    if (step.adapter === 'campaign-draft' && result.state === 'verified') {
      const current = await deps.ajoCampaignDraftService.get(auth, result.campaign_id);
      if (!matchesCampaignDraft(current, reviewed.payload, result.campaign_id, result.version_id)) return { state: 'unverified', operationId: reviewed.operationId };
    }
    return { state: result.state, operationId: reviewed.operationId,
      resourceId: result.configuration_id || result.campaign_id || null,
      versionId: result.version_id || null, packageId: result.package_id || null,
      messageId: result.message_id || null, policyId: result.policy_id || null,
      detail: 'Draft/attachment verification is not a published experience or readiness acceptance.' };
  }
  return { preview, apply, readback };
}

module.exports = { createDemoSetupAdapters, validateSteps, ADAPTERS, subset };
