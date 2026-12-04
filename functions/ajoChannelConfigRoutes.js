'use strict';

const { resolveMcpAudiencePrincipal } = require('./audienceManagementRoutes');
const { UUID } = require('./ajoChannelConfigService');

function invalid(message) {
  return Object.assign(new Error(message), { status: 400 });
}

function buildDraft(input) {
  if (typeof input.name !== 'string' || !/^[A-Za-z][A-Za-z0-9_.-]{1,99}$/.test(input.name)) {
    throw invalid('Name must be 2-100 characters, begin with a letter, and contain only letters, numbers, underscores, dots or hyphens.');
  }
  if (typeof input.url !== 'string' || input.url.length > 2048) throw invalid('An HTTPS page URL is required.');
  let url;
  try { url = new URL(input.url); } catch { throw invalid('An HTTPS page URL is required.'); }
  if (url.protocol !== 'https:' || url.username || url.password) throw invalid('The page URL must be HTTPS and must not contain credentials.');
  return {
    name: input.name, channel: 'web', status: 'draft',
    channelConfiguration: { webPage: { type: 'url', url: input.url } },
  };
}

function confirmationPhrase(sandbox, name) {
  return `CREATE WEB DRAFT ${sandbox} ${name}`;
}

function registerAjoChannelConfigRoutes(deps) {
  const { onRequest, profileFnOpts, setCors, getAdobeAccessToken, ADOBE_CLIENT_ID, ADOBE_IMS_ORG,
    mcpApiKeyStore, ajoChannelConfigService: service, ajoChannelConfigStore: store } = deps;
  const ajoChannelConfigProxy = onRequest({ ...profileFnOpts, timeoutSeconds: 120 }, async (req, res) => {
    setCors(res, 'GET, POST, OPTIONS');
    res.set('Cache-Control', 'private, no-store');
    if (req.method === 'OPTIONS') return res.status(204).send('');
    if (!['GET', 'POST'].includes(req.method)) return res.status(405).json({ ok: false, error: 'Method not allowed.' });
    try {
      const principal = await resolveMcpAudiencePrincipal(req, mcpApiKeyStore, deps);
      if (!principal.ok) return res.status(principal.status).json(principal.body);
      const input = req.method === 'GET' ? (req.query || {}) : (req.body || {});
      const sandbox = String(input.sandbox || principal.sandbox).trim().toLowerCase();
      if (sandbox !== String(principal.sandbox).toLowerCase()) {
        return res.status(403).json({ ok: false, error: 'Sandbox does not match the authenticated principal scope.' });
      }
      const orgId = ADOBE_IMS_ORG.value();
      if (req.headers['x-gw-ims-org-id'] && req.headers['x-gw-ims-org-id'] !== orgId) {
        return res.status(403).json({ ok: false, error: 'Adobe organisation does not match the configured organisation.' });
      }
      const scope = { principalUid: principal.principalUid, orgId, sandbox };
      const action = String(input.action || '');
      if (req.method === 'POST' && action === 'preview') {
        const payload = buildDraft(input);
        const phrase = confirmationPhrase(sandbox, payload.name);
        const receipt = await store.createPreview({ ...scope, confirmationPhrase: phrase }, payload);
        return res.status(200).json({
          ok: true, sandbox, payload, ...receipt, confirmation_phrase: phrase,
          warning: 'Creates a draft only. It will not be published or activated. Review the exact name and URL before confirming.',
        });
      }
      if (req.method === 'GET' && action === 'status') {
        if (!UUID.test(String(input.operation_id || ''))) throw invalid('operation_id must be a UUID.');
        const operation = await store.get(input.operation_id, scope);
        return res.status(200).json({
          ok: true, sandbox, operation_id: input.operation_id, state: operation.state,
          payload: operation.payload, configuration_id: operation.configurationId || null,
          error: operation.error || null,
          instruction: 'Never automatically retry a started or uncertain submission. Reconcile with Adobe before a new preview.',
        });
      }
      if (req.method === 'POST' && action === 'apply') {
        if (!UUID.test(String(input.operation_id || '')) || input.confirmed !== true
            || typeof input.confirmation_phrase !== 'string') {
          throw invalid('operation_id, exact confirmation_phrase and confirmed=true are required.');
        }
        const auth = { token: await getAdobeAccessToken(), clientId: ADOBE_CLIENT_ID.value(), orgId, sandbox };
        const operation = await store.claim(input.operation_id, scope, input.confirmation_phrase);
        let created;
        try {
          created = await service.createDraft(auth, operation.payload);
          if (!created || !UUID.test(String(created.id || ''))) throw new Error('Adobe response did not contain a valid configuration ID.');
          await store.update(input.operation_id, { state: 'created_unverified', configurationId: created.id });
          const current = await service.get(auth, created.id);
          if (current.id !== created.id || current.name !== operation.payload.name || current.channel !== 'web'
              || current.status !== 'draft'
              || current.channelConfiguration?.webPage?.type !== 'url'
              || current.channelConfiguration?.webPage?.url !== operation.payload.channelConfiguration.webPage.url) {
            throw new Error('Adobe readback does not match the requested draft.');
          }
          await store.update(input.operation_id, { state: 'verified', configurationId: created.id });
          return res.status(200).json({ ok: true, sandbox, operation_id: input.operation_id, configuration_id: created.id, state: 'verified', configuration: current });
        } catch (error) {
          const createdId = UUID.test(String(created?.id || '')) ? created.id : null;
          const state = createdId ? 'created_unverified' : 'submission_uncertain';
          try {
            await store.update(input.operation_id, { state, ...(createdId ? { configurationId: createdId } : {}), error: String(error.message || error) });
          } catch (storeError) {
            console.error('[ajoChannelConfig] operation recording failed', { operationId: input.operation_id, message: String(storeError.message || storeError) });
          }
          return res.status(502).json({
            ok: false, sandbox, operation_id: input.operation_id, configuration_id: createdId, state,
            error: String(error.message || error), platformStatus: error.platformStatus || null,
            instruction: 'Do not retry creation. Inspect this operation and reconcile the Adobe configuration first.',
          });
        }
      }
      if (req.method === 'GET' && action === 'list') {
        const auth = { token: await getAdobeAccessToken(), clientId: ADOBE_CLIENT_ID.value(), orgId, sandbox };
        return res.status(200).json({ ok: true, sandbox, ...(await service.list(auth)) });
      }
      throw invalid('Unsupported action or HTTP method.');
    } catch (error) {
      console.error('[ajoChannelConfig] request failed', { message: String(error.message || error) });
      const status = Number(error.status);
      return res.status(status >= 400 && status <= 599 ? status : 500).json({ ok: false, error: String(error.message || error) });
    }
  });
  return { ajoChannelConfigProxy };
}

module.exports = { buildDraft, confirmationPhrase, registerAjoChannelConfigRoutes };
