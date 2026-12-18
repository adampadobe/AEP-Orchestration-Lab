'use strict';

const { resolveMcpAudiencePrincipal } = require('./audienceManagementRoutes');
const { UUID } = require('./ajoChannelConfigService');

function buildDraft(input) {
  if (typeof input.name !== 'string' || !input.name.trim() || input.name.length > 200
      || /[\u0000-\u001f\u007f]/.test(input.name)
      || (input.description !== undefined && (typeof input.description !== 'string'
        || !input.description.trim() || input.description.length > 1000))) {
    throw Object.assign(new Error('A single-line name (1-200 characters) and optional nonempty description (up to 1000 characters) are required.'), { status: 400 });
  }
  return {
    name: input.name.trim(), description: input.description ?? 'Draft created by AEP Orchestration Lab.',
    identityNamespace: 'ECID', campaignClass: 'regular', campaignType: 'Scheduled',
    category: 'Marketing', audience: { audienceId: null, audienceType: 'all' },
    schedule: { startDateEnabled: false, endDateEnabled: false }, packages: [],
  };
}

function matchesDraft(current, payload, campaignId, versionId) {
  return current?.campaignId === campaignId && current.versionId === versionId && current.status === 'DRAFT'
    && current.name === payload.name && current.description === payload.description && current.campaignClass === 'regular'
    && current.campaignType === 'Scheduled' && current.category === 'Marketing'
    && current.identityNamespace === 'ECID' && current.audience?.audienceType === 'all'
    && current.schedule?.startDateEnabled === false && current.schedule?.endDateEnabled === false
    && Array.isArray(current.packages) && current.packages.length === 0;
}

function registerAjoCampaignDraftRoutes(deps) {
  const { onRequest, profileFnOpts, setCors, getAdobeAccessToken, ADOBE_CLIENT_ID, ADOBE_IMS_ORG,
    mcpApiKeyStore, ajoCampaignDraftService: service, ajoCampaignDraftStore: store } = deps;
  const ajoCampaignDraftProxy = onRequest({ ...profileFnOpts, timeoutSeconds: 120 }, async (req, res) => {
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
        const payload = buildDraft(input);
        const phrase = `CREATE CAMPAIGN DRAFT ${sandbox} ${payload.name}`;
        const receipt = await store.createPreview({ ...scope, confirmationPhrase: phrase }, payload);
        return res.status(200).json({ ok: true, sandbox, payload, ...receipt, confirmation_phrase: phrase,
          warning: 'Creates an empty scheduled marketing draft for all profiles with ECID. It does not publish or send. Configure and review audience and content before any activation.' });
      }
      if (req.method === 'GET' && input.action === 'validation') {
        if (!UUID.test(String(input.campaign_id || ''))) throw Object.assign(new Error('campaign_id must be a UUID.'), { status: 400 });
        const auth = { token: await getAdobeAccessToken(), clientId: ADOBE_CLIENT_ID.value(), orgId, sandbox };
        const current = await service.get(auth, input.campaign_id);
        if (current?.campaignId !== input.campaign_id || current.status !== 'DRAFT'
            || !UUID.test(String(current.versionId || ''))) {
          throw Object.assign(new Error('The exact campaign is not a readable draft with a valid current version.'), { status: 409 });
        }
        const validation = await service.getPublishValidation(auth, input.campaign_id);
        if (!validation || !Array.isArray(validation.data)) throw new Error('Adobe returned an unrecognized validation response.');
        return res.status(200).json({ ok: true, sandbox, campaign_id: input.campaign_id,
          observed_version_id: current.versionId, validation,
          instruction: 'This is one Adobe validation response, not approval or proof of readiness. Review all errors and warnings and any pagination metadata; the campaign can change between reads.' });
      }
      if (req.method === 'GET' && input.action === 'status') {
        if (!UUID.test(String(input.operation_id || ''))) throw Object.assign(new Error('operation_id must be a UUID.'), { status: 400 });
        const record = await store.get(input.operation_id, scope);
        const result = { ok: true, sandbox, operation_id: input.operation_id, state: record.state,
          campaign_id: record.campaignId || null, version_id: record.versionId || null, error: record.error || null,
          instruction: 'Never retry a started or uncertain submission. Reconcile with Adobe before a new preview.' };
        if (record.state === 'created_unverified' && UUID.test(String(record.campaignId || ''))
            && UUID.test(String(record.versionId || ''))) {
          try {
            const auth = { token: await getAdobeAccessToken(), clientId: ADOBE_CLIENT_ID.value(), orgId, sandbox };
            const current = await service.get(auth, record.campaignId);
            if (matchesDraft(current, record.payload, record.campaignId, record.versionId)) {
              result.state = 'verified';
              result.readback = 'current_empty_draft_matches';
              result.instruction = 'The current empty draft matches the original request; this does not establish campaign readiness. Never replay the original submission.';
            } else {
              result.readback = 'mismatched';
              result.instruction = 'The current campaign does not match the original empty draft. Reconcile manually; do not replay.';
            }
          } catch (error) {
            console.error('[ajoCampaignDraft] status readback failed', { operationId: input.operation_id, message: String(error.message || error) });
            result.readback = 'unavailable';
            result.readback_error = String(error.message || error);
          }
        }
        return res.status(200).json(result);
      }
      if (req.method === 'POST' && input.action === 'apply') {
        if (!UUID.test(String(input.operation_id || '')) || input.confirmed !== true || typeof input.confirmation_phrase !== 'string') {
          throw Object.assign(new Error('operation_id, exact confirmation_phrase and confirmed=true are required.'), { status: 400 });
        }
        const auth = { token: await getAdobeAccessToken(), clientId: ADOBE_CLIENT_ID.value(), orgId, sandbox };
        const record = await store.claim(input.operation_id, scope, input.confirmation_phrase);
        let campaignId = null, versionId = null;
        try {
          const created = await service.create(auth, record.payload);
          campaignId = UUID.test(String(created?.campaignId || '')) ? created.campaignId : null;
          versionId = UUID.test(String(created?.versionId || '')) ? created.versionId : null;
          if (!campaignId || !versionId) throw new Error('Adobe response did not contain valid campaign and version IDs.');
          await store.update(input.operation_id, { state: 'created_unverified', campaignId, versionId });
          const current = await service.get(auth, campaignId);
          if (!matchesDraft(current, record.payload, campaignId, versionId)) {
            throw new Error('Adobe readback does not match the requested empty draft.');
          }
          await store.update(input.operation_id, { state: 'verified', campaignId, versionId });
          return res.status(200).json({ ok: true, sandbox, operation_id: input.operation_id,
            state: 'verified', campaign_id: campaignId, version_id: versionId });
        } catch (error) {
          const state = campaignId ? 'created_unverified' : 'submission_uncertain';
          try { await store.update(input.operation_id, { state, campaignId, versionId, error: String(error.message || error) }); }
          catch (storeError) { console.error('[ajoCampaignDraft] receipt update failed', { operationId: input.operation_id, message: String(storeError.message || storeError) }); }
          return res.status(502).json({ ok: false, sandbox, operation_id: input.operation_id, state,
            campaign_id: campaignId, version_id: versionId, error: String(error.message || error),
            platformStatus: error.platformStatus || null,
            instruction: 'Do not retry creation. Inspect the receipt and reconcile with Adobe.' });
        }
      }
      return res.status(400).json({ ok: false, error: 'Unsupported action or HTTP method.' });
    } catch (error) {
      console.error('[ajoCampaignDraft] request failed', { message: String(error.message || error) });
      const status = Number(error.status);
      return res.status(status >= 400 && status <= 599 ? status : 500).json({ ok: false, error: String(error.message || error) });
    }
  });
  return { ajoCampaignDraftProxy };
}

module.exports = { buildDraft, matchesDraft, registerAjoCampaignDraftRoutes };
