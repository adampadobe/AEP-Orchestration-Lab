'use strict';

const { resolveMcpAudiencePrincipal } = require('./audienceManagementRoutes');
const { CHANNEL, UUID } = require('./ajoChannelConfigService');
const { isDeepStrictEqual } = require('node:util');

const DRAFT_CHANNELS = new Set(['web', 'inapp', 'messagefeed', 'code']);
const CHANNEL_LABELS = {
  web: 'WEB',
  inapp: 'IN-APP',
  messagefeed: 'CONTENT CARDS',
  code: 'CODE-BASED EXPERIENCE',
};
const LOCATION = /^[A-Za-z0-9\-._/=:;&!@#$()\[\]{}+]+$/;

function invalid(message) {
  return Object.assign(new Error(message), { status: 400 });
}

function validateName(name) {
  if (typeof name !== 'string' || !/^[A-Za-z][A-Za-z0-9_.-]{1,99}$/.test(name)) {
    throw invalid('Name must be 2-100 characters, begin with a letter, and contain only letters, numbers, underscores, dots or hyphens.');
  }
}

function validateUrl(value, strict = false) {
  if (typeof value !== 'string' || value.length > 2048) throw invalid('An HTTPS page URL is required.');
  let url;
  try { url = new URL(value); } catch { throw invalid('An HTTPS page URL is required.'); }
  if (url.protocol !== 'https:' || url.username || url.password) {
    throw invalid('The page URL must be HTTPS and must not contain credentials.');
  }
  if (strict && (url.search || url.hash)) {
    throw invalid('This channel URL must not contain query parameters or fragments.');
  }
  return value;
}

function validateLocation(value) {
  if (typeof value !== 'string' || !LOCATION.test(value)) {
    throw invalid('Location must contain only the documented AJO location characters.');
  }
}

function buildDraft(input) {
  validateName(input.name);
  const channel = input.channel === undefined ? 'web' : input.channel;
  if (!DRAFT_CHANNELS.has(channel)) throw invalid('Only Web, In-App, Content Cards, and Code-Based Experience drafts are supported.');
  const allowedFields = new Set(['action', 'sandbox', 'name', 'channel', 'url', 'location', 'format']);
  if (Object.keys(input).some((key) => !allowedFields.has(key))) {
    throw invalid('Only the documented draft fields are accepted.');
  }

  const url = validateUrl(input.url, channel !== 'web');
  if (channel === 'web') {
    if (input.location !== undefined || input.format !== undefined) {
      throw invalid('Web draft creation accepts only a page URL.');
    }
    return {
      name: input.name, channel, status: 'draft',
      channelConfiguration: { webPage: { type: 'url', url } },
    };
  }

  const webPlatform = { webPage: { type: 'url', url } };
  if (channel === 'inapp') {
    if (input.location !== undefined || input.format !== undefined) {
      throw invalid('In-App web drafts do not accept location or format.');
    }
    return {
      name: input.name, channel, status: 'draft',
      channelConfiguration: { platforms: { web: webPlatform } },
    };
  }

  validateLocation(input.location);
  webPlatform.location = input.location;
  if (channel === 'messagefeed') {
    if (input.format !== undefined) throw invalid('Content Cards drafts do not accept format.');
    return {
      name: input.name, channel, status: 'draft',
      channelConfiguration: { platforms: { web: webPlatform } },
    };
  }

  if (input.format !== 'json') throw invalid('Only the directly tested JSON Code-Based Experience format is supported.');
  return {
    name: input.name, channel, status: 'draft',
    channelConfiguration: { format: input.format, platforms: { web: webPlatform } },
  };
}

function confirmationPhrase(sandbox, name, channel = 'web') {
  return `CREATE ${CHANNEL_LABELS[channel]} DRAFT ${sandbox} ${name}`;
}

function matchesDraft(current, id, expected) {
  return current?.id === id && current.name === expected.name && current.channel === expected.channel
    && current.status === 'draft'
    && isDeepStrictEqual(current.channelConfiguration, expected.channelConfiguration);
}

function configurationShape(value, depth = 0) {
  if (depth >= 8) return 'nested';
  if (Array.isArray(value)) {
    return { type: 'array', item: value.length ? configurationShape(value[0], depth + 1) : null };
  }
  if (value && typeof value === 'object') {
    const entries = Object.entries(value)
      .filter(([key]) => !/(?:api.?key|secret|token|password|credential|authorization)/i.test(key))
      .sort(([left], [right]) => left.localeCompare(right))
      .slice(0, 100)
      .map(([key, child]) => [key, configurationShape(child, depth + 1)]);
    return Object.fromEntries(entries);
  }
  return typeof value;
}

function summarizeConfiguration(config) {
  return {
    id: config.id,
    name: config.name,
    channel: config.channel,
    status: config.status,
    created_at: config.createdAt || null,
    modified_at: config.modifiedAt || null,
    configuration_shape: configurationShape(config.channelConfiguration),
  };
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
      const principal = await (deps.resolvePrincipal || resolveMcpAudiencePrincipal)(req, mcpApiKeyStore, deps);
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
        const phrase = confirmationPhrase(sandbox, payload.name, payload.channel);
        const receipt = await store.createPreview({ ...scope, confirmationPhrase: phrase }, payload);
        return res.status(200).json({
          ok: true, sandbox, payload, ...receipt, confirmation_phrase: phrase,
          warning: `Creates a ${CHANNEL_LABELS[payload.channel]} draft only. It will not be published or activated. Review the exact name and configuration before confirming.`,
        });
      }
      if (req.method === 'GET' && action === 'status') {
        if (!UUID.test(String(input.operation_id || ''))) throw invalid('operation_id must be a UUID.');
        const operation = await store.get(input.operation_id, scope);
        const expectedChannel = input.channel === undefined ? 'web' : input.channel;
        if (!DRAFT_CHANNELS.has(expectedChannel) || operation.payload?.channel !== expectedChannel) {
          throw Object.assign(new Error('Operation channel does not match the requested status tool.'), { status: 409 });
        }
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
        const expectedChannel = input.channel === undefined ? 'web' : input.channel;
        if (!DRAFT_CHANNELS.has(expectedChannel)) throw invalid('The requested draft channel is not supported.');
        const preview = await store.get(input.operation_id, scope);
        if (preview.payload?.channel !== expectedChannel) {
          throw Object.assign(new Error('Operation channel does not match the requested apply tool.'), { status: 409 });
        }
        const auth = { token: await getAdobeAccessToken(), clientId: ADOBE_CLIENT_ID.value(), orgId, sandbox };
        const operation = await store.claim(input.operation_id, scope, input.confirmation_phrase);
        let created;
        try {
          created = await service.createDraft(auth, operation.payload);
          if (!created || !UUID.test(String(created.id || ''))) throw new Error('Adobe response did not contain a valid configuration ID.');
          await store.update(input.operation_id, { state: 'created_unverified', configurationId: created.id });
          const current = await service.get(auth, created.id);
          if (!matchesDraft(current, created.id, operation.payload)) {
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
      if (req.method === 'GET' && (action === 'list' || action === 'list_all')) {
        const channel = action === 'list' ? 'web'
          : input.channel == null || input.channel === '' ? undefined : String(input.channel);
        if (channel && !CHANNEL.test(channel)) throw invalid('channel must be a lowercase channel identifier.');
        const auth = { token: await getAdobeAccessToken(), clientId: ADOBE_CLIENT_ID.value(), orgId, sandbox };
        return res.status(200).json({ ok: true, sandbox, ...(await service.list(auth, channel)) });
      }
      if (req.method === 'GET' && action === 'get') {
        const id = String(input.configuration_id || '');
        if (!UUID.test(id)) throw invalid('configuration_id must be a UUID.');
        const auth = { token: await getAdobeAccessToken(), clientId: ADOBE_CLIENT_ID.value(), orgId, sandbox };
        const config = await service.get(auth, id);
        return res.status(200).json({ ok: true, sandbox, configuration: summarizeConfiguration(config) });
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

module.exports = { buildDraft, configurationShape, confirmationPhrase, matchesDraft, registerAjoChannelConfigRoutes, summarizeConfiguration };
