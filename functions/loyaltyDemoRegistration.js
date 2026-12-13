'use strict';

const schemaViewer = require('./schemaViewerService');
const connections = require('./genericProfileConnectionStore');
const flowLookup = require('./consentFlowLookup');
const streaming = require('./profileStreamingCore');
const profiles = require('./profileTableHelpers');
const { alignGenerationWithSchema } = require('./profileGenerationSchema');
const { isCanonicalEcid } = require('./ecidGenerator');
const { requestCorrelationId, logFunctionEvent } = require('./functionRequestLog');

const OPERATIONAL_SCHEMA = 'https://ns.adobe.com/demoemea/schemas/a951877632f590031b11072842a80e09818b31874d291cec';
const BASE = 'https://platform.adobe.io/data/foundation';
const consentPaths = [
  'collect', 'share', 'personalize.content', 'marketing.any', 'marketing.email',
  'marketing.sms', 'marketing.push', 'marketing.whatsApp', 'marketing.call',
  'marketing.fax', 'marketing.postalMail', 'marketing.commercialEmail',
];

function failure(message, status = 409) {
  return Object.assign(new Error(message), { status });
}

async function read(auth, path, accept = 'application/json') {
  const response = await fetch(BASE + path, {
    method: 'GET', redirect: 'error',
    signal: AbortSignal.any([AbortSignal.timeout(20000), ...(auth.signal ? [auth.signal] : [])]),
    headers: {
      Accept: accept, Authorization: `Bearer ${auth.token}`, 'x-api-key': auth.clientId,
      'x-gw-ims-org-id': auth.orgId, 'x-sandbox-name': auth.sandbox,
    },
  });
  const data = await response.json();
  if (!response.ok || !data || typeof data !== 'object') {
    throw failure(`Adobe configuration read failed (HTTP ${response.status}).`, 503);
  }
  return data;
}

async function list(auth, path, accept) {
  const items = [], seen = new Set();
  let next = path;
  while (next) {
    if (seen.has(next) || seen.size >= 100) throw failure('Adobe configuration pagination is incomplete.', 503);
    seen.add(next);
    const data = await read(auth, next, accept);
    const page = data.items || data.results;
    if (!Array.isArray(page)) throw failure('Adobe configuration list is unreadable.', 503);
    items.push(...page);
    const href = data._links?.next?.href;
    if (!href) { next = null; continue; }
    const url = new URL(href, BASE + next);
    const current = new URL(BASE + path);
    const relativeEndpoint = current.pathname.replace('/data/foundation/flowservice', '');
    if (url.origin !== current.origin || ![current.pathname, relativeEndpoint].includes(url.pathname) ||
        url.username || url.password || url.hash) {
      throw failure('Unexpected Adobe configuration continuation.', 503);
    }
    next = current.pathname.slice('/data/foundation'.length) + url.search;
  }
  return items;
}

async function verifyBinding(auth, binding, schema) {
  if (!schema['meta:immutableTags']?.includes('union')) throw failure('The existing schema is not Profile-enabled.');
  if (auth.sandbox === 'kirkham' && (binding.schemaId !== OPERATIONAL_SCHEMA ||
      schema.title !== 'Operational - Profile - Schema' || binding.xdmKey !== '_demoemea')) {
    throw failure('Kirkham registration requires the existing Operational - Profile - Schema.');
  }
  const catalog = await read(auth, '/catalog/dataSets/' + encodeURIComponent(binding.datasetId));
  const dataset = catalog[binding.datasetId];
  if (dataset?.schemaRef?.id !== binding.schemaId ||
      !dataset.tags?.unifiedProfile?.includes('enabled:true')) {
    throw failure('The existing dataset must reference this schema and be Profile-enabled.');
  }
  const descriptors = await list(auth, '/schemaregistry/tenant/descriptors?' + new URLSearchParams({
    limit: '100', property: `xdm:sourceSchema==${binding.schemaId}`,
  }), 'application/vnd.adobe.xdm+json');
  if (!descriptors.some(d => d['@type'] === 'xdm:descriptorIdentity' &&
      d['xdm:sourceSchema'] === binding.schemaId &&
      d['xdm:sourceProperty'] === `/${binding.xdmKey}/identification/core/email` &&
      d['xdm:namespace'] === 'Email' && d['xdm:isPrimary'] === true)) {
    throw failure('The existing schema primary identity must be tenant identification.core.email in Email.');
  }
  const flowData = await read(auth, '/flowservice/flows/' + encodeURIComponent(binding.flowId));
  const flow = flowData.items?.[0] || flowData;
  if (flow.state !== 'enabled' || !Array.isArray(flow.targetConnectionIds) || flow.targetConnectionIds.length !== 1) {
    throw failure('The existing HTTP ingestion flow must be enabled with one verified target.');
  }
  const targetData = await read(auth, '/flowservice/targetConnections/' + encodeURIComponent(flow.targetConnectionIds[0]));
  const target = targetData.items?.[0] || targetData;
  if ((target.params?.dataSetId || target.params?.datasetId) !== binding.datasetId) throw failure('The HTTP flow targets a different dataset.');
  const inlet = await flowLookup.lookupConsentHttpFlow(auth.sandbox, auth.token, auth.clientId, auth.orgId,
    { flowId: binding.flowId });
  if (!inlet.ok || inlet.sandbox !== auth.sandbox) throw failure(inlet.error || 'HTTP inlet could not be verified.');
  const url = new URL(inlet.url);
  if (url.origin !== 'https://dcs.adobedc.net' || !url.pathname.startsWith('/collection/') ||
      url.username || url.password || url.search || url.hash) throw failure('The HTTP inlet is not a supported Adobe DCS collection.');
  return { ...binding, url: url.href };
}

async function resolveBinding(auth) {
  let binding;
  if (auth.sandbox === 'kirkham') {
    const { datasets } = await schemaViewer.fetchCatalogDatasetsList(auth.token, auth.clientId, auth.orgId, auth.sandbox);
    const matches = datasets.filter(d => d.schemaId === OPERATIONAL_SCHEMA);
    if (matches.length !== 1) throw failure('Operational Profile dataset is missing or ambiguous; no infrastructure was created.');
    const flows = await list(auth, '/flowservice/flows?limit=100');
    const candidates = [];
    for (const flow of flows.filter(f => f.state === 'enabled' && f.targetConnectionIds?.length === 1)) {
      const data = await read(auth, '/flowservice/targetConnections/' + encodeURIComponent(flow.targetConnectionIds[0]));
      const target = data.items?.[0] || data;
      if ((target.params?.dataSetId || target.params?.datasetId) === matches[0].id) candidates.push(flow);
    }
    if (candidates.length !== 1) throw failure('Operational Profile ingestion flow is missing or ambiguous; no profile was sent.');
    binding = { schemaId: OPERATIONAL_SCHEMA, datasetId: matches[0].id, flowId: candidates[0].id, xdmKey: '_demoemea' };
  } else {
    binding = (await connections.get(auth.sandbox))?.streaming;
    if (!binding?.schemaId || !binding.datasetId || !binding.flowId || !/^_[a-zA-Z0-9_]+$/.test(binding.xdmKey)) {
      throw failure('Save the reviewed existing Profile HTTP connection for this sandbox before registration.');
    }
  }
  const schema = await schemaViewer.fetchSchemaById(auth.token, auth.clientId, auth.orgId, auth.sandbox, binding.schemaId);
  return { binding: await verifyBinding(auth, binding, schema), schema };
}

function registrationAttributes(body, xdmKey) {
  return {
    'person.name.firstName': body.firstName.trim(),
    'person.name.lastName': body.lastName.trim(),
    [`${xdmKey}.identification.core.crmId`]: body.customerId.trim(),
    [`${xdmKey}.identification.core.loyaltyId`]: body.loyaltyId.trim(),
    [`${xdmKey}.scoring.core.propensityScore`]: body.propensity,
    [`${xdmKey}.loyaltyDetails.points`]: body.points,
    ...Object.fromEntries(consentPaths.map(path => [`consents.${path}.val`, 'y'])),
    testProfile: true,
  };
}

async function handleRegistration(req, res, ctx) {
  const correlationId = requestCorrelationId(req);
  const sandbox = ctx.resolveSandboxForProfileBody(req);
  let submitted = false;
  let persistenceAttributes, xdmKey;
  try {
    const body = req.body;
    if (!sandbox || !isCanonicalEcid(body.ecid) || !isCanonicalEcid(body.previousEcid) || body.ecid === body.previousEcid) {
      throw failure('A verified fresh Web SDK ECID, different from the previous visitor, is required.', 400);
    }
    for (const key of ['firstName', 'lastName', 'email', 'customerId', 'loyaltyId']) {
      if (typeof body[key] !== 'string' || !body[key].trim() || body[key].length > 254) {
        throw failure(`Registration ${key} is required and must be at most 254 characters.`, 400);
      }
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(body.email) || body.consentAll !== true ||
        !Number.isFinite(body.propensity) || body.propensity < 0 || body.propensity > 100 ||
        !Number.isSafeInteger(body.points) || body.points < 0) {
      throw failure('Provide a valid email, propensity (0–100), non-negative integer points and consent to all channels.', 400);
    }
    const preparationSignal = AbortSignal.timeout(60000);
    const auth = { sandbox, token: await ctx.getAdobeAccessToken(), clientId: ctx.clientId, orgId: ctx.orgId,
      signal: preparationSignal };
    const existing = await profiles.fetchUpsProfileEntities(body.email, sandbox, auth.token, auth.clientId, auth.orgId,
      'email', { strictRead: true });
    if (profiles.buildProfileTablePayload(body.email, existing).found) {
      throw failure('This email already has an AEP profile. Registration stopped; use Load profile instead.');
    }
    const { binding, schema } = await resolveBinding(auth);
    const attributes = registrationAttributes(body, binding.xdmKey);
    const tenant = { identification: { core: { email: body.email, ecid: body.ecid } } }, roots = {};
    streaming.assignProfileStreamingAttributes(tenant, roots, attributes);
    const built = streaming.buildProfileStreamPayload(tenant, body.email, body.ecid, binding.xdmKey, auth.orgId,
      'Lloyds demo registration', roots, { useEnvelope: true, datasetId: binding.datasetId, schemaId: binding.schemaId });
    const aligned = alignGenerationWithSchema(built.payload.body.xdmEntity, attributes, schema, binding.xdmKey);
    if (!aligned.ok) throw failure('Registration fields are unsupported by the existing schema: ' + aligned.invalidPaths.join(', '), 422);
    const entity = aligned.entity;
    if (entity.identityMap?.Email?.[0]?.id !== body.email || entity.identityMap?.ECID?.[0]?.id !== body.ecid) {
      throw failure('Registration identity mapping was not preserved.', 422);
    }
    built.payload.body.xdmEntity = entity;
    persistenceAttributes = { ...aligned.persistenceAttributes,
      [`${binding.xdmKey}.identification.core.email`]: body.email,
      [`${binding.xdmKey}.identification.core.ecid`]: body.ecid };
    xdmKey = binding.xdmKey;
    preparationSignal.throwIfAborted();
    submitted = true;
    const response = await fetch(binding.url, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(25000),
      headers: streaming.buildProfileDcsStreamingHeaders(auth.token, sandbox, binding.flowId, auth.clientId),
      body: JSON.stringify(built.payload),
    });
    const raw = await response.text();
    const parsed = streaming.parseStreamingCollectionResponse(response.status, raw);
    if (!response.ok || parsed.streamErrors.length) {
      throw failure('AEP ingestion was not acknowledged: ' + (parsed.streamErrors.join(' ') || `HTTP ${response.status}`), 502);
    }
    // An empty/malformed successful response is not an ingestion acknowledgement.
    const receipt = JSON.parse(raw);
    if (!receipt.inletId || !(receipt.xactionId || receipt.transactionId || receipt.requestId)) {
      throw failure('AEP returned no identifiable ingestion acknowledgement. Outcome is unknown; use lookup only.', 502);
    }
    logFunctionEvent('INFO', 'loyalty.registration.accepted', { correlationId, sandbox, upsVerified: false });
    res.status(200).json({
      ok: true, accepted: true, sandbox, email: body.email, ecid: body.ecid,
      customerId: body.customerId, loyaltyId: body.loyaltyId, correlationId,
      receipt: { stage: 'inlet-accepted', retrySafe: false, inletId: receipt.inletId,
        transactionId: receipt.xactionId || receipt.transactionId || receipt.requestId },
      persistenceAttributes,
      xdmKey: binding.xdmKey, schemaId: binding.schemaId,
    });
  } catch (error) {
    logFunctionEvent('ERROR', 'loyalty.registration.failed', { correlationId, sandbox, submitted,
      errorCode: submitted ? 'REGISTRATION_OUTCOME_UNCONFIRMED' : 'REGISTRATION_BLOCKED' });
    res.status(error.status || 503).json({ ok: false, error: error.message, sandbox, correlationId,
      submitted, retrySafe: false, ...(submitted ? { persistenceAttributes, xdmKey } : {}) });
  }
}

module.exports = { handleRegistration, resolveBinding, registrationAttributes, OPERATIONAL_SCHEMA };
