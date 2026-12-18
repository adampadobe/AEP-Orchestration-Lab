'use strict';

const { createHash, randomUUID } = require('node:crypto');
const { resolveMcpAudiencePrincipal } = require('./audienceManagementRoutes');
const { UUID } = require('./ajoChannelConfigService');

const RACE = 'Another user or API can publish or change the campaign after the final check and before Adobe processes this write. This workflow cannot prevent that race.';
const EMPTY_PACKAGE = 'The code package has no configured surface or content modifications. Verifying this attachment does not mean the campaign is ready for approval or publication.';
const invalid = (message, status = 400) => Object.assign(new Error(message), { status });
const stable = (value) => {
  if (Array.isArray(value)) return value.map(stable);
  if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort().map((key) => [key, stable(value[key])]));
  return value;
};
const digest = (value) => createHash('sha256').update(JSON.stringify(stable(value))).digest('hex');

function uuid(value, label) {
  if (!UUID.test(String(value || ''))) throw invalid(`${label} must be a UUID.`);
  return value;
}

function requiredText(value, label, max = 200) {
  if (typeof value !== 'string' || !value.trim() || value.length > max || /[\u0000-\u001f\u007f]/.test(value)) {
    throw invalid(`${label} must be nonempty single-line text of at most ${max} characters.`);
  }
  return value.trim();
}

function makePayload(input) {
  if (input.kind === 'package') {
    return {
      packageId: randomUUID(), packageName: requiredText(input.name, 'Package name'), channel: 'code',
      enabled: true, channelContext: null,
      attributes: { inboundSchedule: { range: { startDateEnabled: false, endDateEnabled: false } },
        surface: { surfaceId: null, surfaceType: 'channelConfigurationId' } },
      messages: null,
    };
  }
  if (input.kind !== 'policy') throw invalid('Only package or policy previews are supported.');
  const schema = requiredText(input.schema_url, 'Schema URL', 1000);
  let url;
  try { url = new URL(schema); } catch { throw invalid('Schema URL must be an Adobe namespace schema URL.'); }
  if (url.protocol !== 'https:' || url.hostname !== 'ns.adobe.com' || url.port || url.username || url.password
      || url.search || url.hash || !/^\/[^/]+\/schemas\/[A-Za-z0-9._-]+$/.test(url.pathname)) {
    throw invalid('Schema URL must be an Adobe tenant namespace schema URL without credentials, query or fragment.');
  }
  const strategy = requiredText(input.selection_strategy_id, 'Selection strategy ID', 300);
  const fallback = requiredText(input.fallback_id, 'Fallback ID', 300);
  if (!strategy.startsWith('dps:selection-strategy:') || !fallback.startsWith('dps:')) {
    throw invalid('Selection strategy and fallback must be exact DPS identifiers.');
  }
  return {
    name: requiredText(input.name, 'Policy name'),
    itemSpec: { count: 1, schema: { url: schema }, fields: [] },
    rootDecisionNodeId: '1',
    decisionNodes: [{ id: '1', type: 'ITEM_SELECTION', itemSelectionStrategies: [
      { strategyType: 'SELECTION_STRATEGY', strategies: [{ id: strategy }] },
      { strategyType: 'FALLBACK', strategies: [{ id: fallback }] },
    ] }],
  };
}

function targetFrom(input) {
  const target = { campaign_id: uuid(input.campaign_id, 'Campaign ID'), version_id: uuid(input.version_id, 'Version ID') };
  if (input.kind === 'policy') {
    target.package_id = uuid(input.package_id, 'Package ID');
    target.message_id = uuid(input.message_id, 'Message ID');
  }
  return target;
}

async function snapshot(service, auth, kind, target) {
  const campaign = await service.get(auth, target.campaign_id);
  const version = await service.getVersion(auth, target.version_id);
  if (campaign?.campaignId !== target.campaign_id || campaign.versionId !== target.version_id || campaign.status !== 'DRAFT'
      || version?.campaignId !== target.campaign_id || version.versionId !== target.version_id
      || version.status !== 'DRAFT' || version.state !== 'DRAFT' || version.current !== true
      || version.sandboxName !== auth.sandbox || version.campaignClass !== 'regular'
      || version.campaignType !== 'Scheduled' || version.category !== 'Marketing' || !Array.isArray(version.packages)) {
    throw invalid('The exact current regular scheduled marketing campaign/version is not an unambiguous draft.', 409);
  }
  let policies = null;
  if (kind === 'policy') {
    const packages = version.packages.filter((item) => item.packageId === target.package_id);
    if (packages.length !== 1 || packages[0].channel !== 'code' || packages[0].status !== 'DRAFT'
        || !Array.isArray(packages[0].messages)
        || packages[0].messages.filter((message) => message.messageId === target.message_id).length !== 1) {
      throw invalid('The exact draft code package and message do not belong to this version.', 409);
    }
    policies = await service.listPolicies(auth, target);
    if (!Array.isArray(policies?.data) || policies.data.length !== 0 || policies._page?.totalCount !== 0) {
      throw invalid('The message policy collection must be readable and empty.', 409);
    }
  }
  return { campaign, version, policies };
}

function registerAjoCampaignAttachmentRoutes(deps) {
  const { onRequest, profileFnOpts, setCors, getAdobeAccessToken, ADOBE_CLIENT_ID, ADOBE_IMS_ORG,
    mcpApiKeyStore, ajoCampaignDraftService: service, ajoCampaignAttachmentStore: store } = deps;
  const ajoCampaignAttachmentProxy = onRequest({ ...profileFnOpts, timeoutSeconds: 120 }, async (req, res) => {
    setCors(res, 'GET, POST, OPTIONS');
    res.set('Cache-Control', 'private, no-store');
    if (req.method === 'OPTIONS') return res.status(204).send('');
    if (!['GET', 'POST'].includes(req.method)) return res.status(405).json({ ok: false, error: 'Method not allowed.' });
    try {
      const principal = await (deps.resolvePrincipal || resolveMcpAudiencePrincipal)(req, mcpApiKeyStore, deps);
      if (!principal.ok) return res.status(principal.status).json(principal.body);
      const input = req.method === 'GET' ? (req.query || {}) : (req.body || {});
      const sandbox = String(input.sandbox || principal.sandbox).trim().toLowerCase();
      const orgId = ADOBE_IMS_ORG.value();
      if (sandbox !== String(principal.sandbox).toLowerCase()
          || (req.headers['x-gw-ims-org-id'] && req.headers['x-gw-ims-org-id'] !== orgId)) {
        return res.status(403).json({ ok: false, error: 'Principal sandbox or organisation mismatch.' });
      }
      const scope = { principalUid: principal.principalUid, orgId, sandbox };
      if (req.method === 'POST' && input.action === 'preview') {
        const payload = makePayload(input);
        const target = targetFrom(input);
        const auth = { token: await getAdobeAccessToken(), clientId: ADOBE_CLIENT_ID.value(), orgId, sandbox };
        const current = await snapshot(service, auth, input.kind, target);
        const phrase = `ATTACH ${input.kind.toUpperCase()} ${sandbox} ${target.campaign_id} ${target.version_id}`;
        const plan = { kind: input.kind, target, payload, fingerprint: digest(current) };
        const receipt = await store.createPreview({ ...scope, confirmationPhrase: phrase }, plan);
        return res.status(200).json({ ok: true, sandbox, campaign_name: current.campaign.name, target, payload,
          ...receipt, confirmation_phrase: phrase, warning: RACE,
          ...(input.kind === 'package' ? { readiness_warning: EMPTY_PACKAGE } : {}),
          instruction: 'Show the exact campaign, target, payload and race warning; require explicit confirmation and a separate race acknowledgement for this write.' });
      }
      if (req.method === 'POST' && input.action === 'apply') {
        uuid(input.operation_id, 'Operation ID');
        if (input.confirmed !== true || input.non_atomic_write_acknowledged !== true || typeof input.confirmation_phrase !== 'string') {
          throw invalid('Exact confirmation phrase, confirmed=true and non_atomic_write_acknowledged=true are required.');
        }
        const plan = await store.get(input.operation_id, scope);
        if (plan.state !== 'preview') throw invalid('Preview is already used or unavailable.', 409);
        const auth = { token: await getAdobeAccessToken(), clientId: ADOBE_CLIENT_ID.value(), orgId, sandbox };
        const current = await snapshot(service, auth, plan.payload.kind, plan.payload.target);
        if (digest(current) !== plan.payload.fingerprint) throw invalid('Campaign or policy state changed since preview; create a fresh preview.', 409);
        const claimed = await store.claim(input.operation_id, scope, input.confirmation_phrase);
        let submitted = false;
        let workflowId = null;
        try {
          const fresh = await snapshot(service, auth, claimed.payload.kind, claimed.payload.target);
          if (digest(fresh) !== claimed.payload.fingerprint) throw invalid('Campaign or policy state changed after receipt claim.', 409);
          submitted = true;
          const response = claimed.payload.kind === 'package'
            ? await service.createPackage(auth, claimed.payload.target, claimed.payload.payload)
            : await service.createPolicy(auth, claimed.payload.target, claimed.payload.payload);
          workflowId = UUID.test(String(response?.workflowId || '')) ? response.workflowId : null;
          if (!workflowId) throw new Error('Adobe response did not contain a valid workflow ID.');
          await store.update(input.operation_id, { state: 'submitted', workflowId });
          return res.status(202).json({ ok: true, state: 'submitted', operation_id: input.operation_id,
            workflow_id: workflowId, warning: RACE, instruction: 'Submission is not completion. Check the original operation status; never replay.' });
        } catch (error) {
          const state = submitted ? 'submission_uncertain' : 'blocked_before_submission';
          try { await store.update(input.operation_id, { state, workflowId, error: String(error.message || error) }); }
          catch (storeError) { console.error('[ajoCampaignAttachment] receipt update failed', { operationId: input.operation_id, message: String(storeError.message || storeError) }); }
          return res.status(submitted ? 502 : 409).json({ ok: false, state, operation_id: input.operation_id,
            workflow_id: workflowId, error: String(error.message || error),
            instruction: 'Do not replay this receipt. Reconcile with Adobe before any new preview.' });
        }
      }
      if (req.method === 'GET' && input.action === 'status') {
        uuid(input.operation_id, 'Operation ID');
        const record = await store.get(input.operation_id, scope);
        if (!['submitted', 'submission_uncertain'].includes(record.state) || !UUID.test(String(record.workflowId || ''))) {
          return res.status(200).json({ ok: true, operation_id: input.operation_id, state: record.state,
            workflow_id: record.workflowId || null, error: record.error || null,
            instruction: 'Do not replay a started or uncertain submission. Reconcile with Adobe.' });
        }
        const auth = { token: await getAdobeAccessToken(), clientId: ADOBE_CLIENT_ID.value(), orgId, sandbox };
        const workflow = await service.getWorkflow(auth, record.workflowId);
        if (workflow?.workflowId !== record.workflowId) throw new Error('Adobe returned a different workflow ID.');
        if (workflow.isCompleted === true && (workflow.state !== 'PROCESSED' || workflow.status !== 'COMPLETED')) {
          return res.status(200).json({ ok: false, operation_id: input.operation_id, state: 'workflow_failed',
            workflow_id: record.workflowId, workflow_state: workflow.state || null, workflow_status: workflow.status || null,
            instruction: 'The completed workflow did not report success. Reconcile with Adobe; do not retry the write.' });
        }
        if (workflow.isCompleted !== true || workflow.state !== 'PROCESSED' || workflow.status !== 'COMPLETED') {
          return res.status(200).json({ ok: true, operation_id: input.operation_id, state: 'unverified',
            workflow_id: record.workflowId, workflow_state: workflow.state || null, workflow_status: workflow.status || null,
            instruction: 'The workflow is not confirmed complete. Do not retry the write.' });
        }
        const { kind, target, payload } = record.payload;
        const campaign = await service.get(auth, target.campaign_id);
        const version = await service.getVersion(auth, target.version_id);
        if (campaign?.campaignId !== target.campaign_id || campaign.versionId !== target.version_id || campaign.status !== 'DRAFT'
            || version?.campaignId !== target.campaign_id || version.versionId !== target.version_id
            || version.status !== 'DRAFT' || version.state !== 'DRAFT' || version.current !== true
            || version.sandboxName !== sandbox || !Array.isArray(version.packages)) {
          throw invalid('Workflow completed but campaign/version is not the expected current draft; reconcile manually.', 409);
        }
        let result;
        if (kind === 'package') {
          const matches = version.packages.filter((item) => item.packageId === payload.packageId && item.channel === 'code'
            && item.status === 'DRAFT' && item.packageName === payload.packageName && item.enabled === true
            && item.attributes?.inboundSchedule?.range?.startDateEnabled === false
            && item.attributes?.inboundSchedule?.range?.endDateEnabled === false
            && item.attributes?.surface?.surfaceType === 'channelConfigurationId'
            && item.attributes?.surface?.surfaceId == null);
          if (matches.length !== 1 || !Array.isArray(matches[0].messages) || matches[0].messages.length !== 1
              || !UUID.test(String(matches[0].messages[0].messageId || ''))) {
            throw invalid('Workflow completed but package/message readback is incomplete or mismatched.', 409);
          }
          result = { package_id: payload.packageId, message_id: matches[0].messages[0].messageId };
        } else {
          const packs = version.packages.filter((item) => item.packageId === target.package_id && item.channel === 'code' && item.status === 'DRAFT');
          const messages = packs.length === 1 && Array.isArray(packs[0].messages)
            ? packs[0].messages.filter((item) => item.messageId === target.message_id) : [];
          const policies = await service.listPolicies(auth, target);
          const matches = Array.isArray(policies?.data) ? policies.data.filter(({ id, ...body }) =>
            UUID.test(String(id || '')) && digest(body) === digest(payload)) : [];
          if (messages.length !== 1 || policies?._page?.totalCount !== 1 || policies?.data?.length !== 1 || matches.length !== 1
              || !messages[0].messageAttributes?.decisionPolicies?.includes(matches[0].id)) {
            throw invalid('Workflow completed but policy readback or message attachment does not match.', 409);
          }
          result = { policy_id: matches[0].id };
        }
        return res.status(200).json({ ok: true, state: 'verified', operation_id: input.operation_id,
          workflow_id: record.workflowId, target, ...result, warning: RACE,
          ...(kind === 'package' ? { readiness_warning: EMPTY_PACKAGE } : {}) });
      }
      return res.status(400).json({ ok: false, error: 'Unsupported action or HTTP method.' });
    } catch (error) {
      console.error('[ajoCampaignAttachment] request failed', { message: String(error.message || error) });
      const status = Number(error.status);
      return res.status(status >= 400 && status <= 599 ? status : 500).json({ ok: false, error: String(error.message || error) });
    }
  });
  return { ajoCampaignAttachmentProxy };
}

module.exports = { makePayload, snapshot, registerAjoCampaignAttachmentRoutes };
