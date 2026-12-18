'use strict';

const { createAjoChannelConfigService } = require('./ajoChannelConfigService');
const { createAjoCampaignDraftService } = require('./ajoCampaignDraftService');
const { createAjoLoyaltyService } = require('./ajoLoyaltyService');
const catalog = require('./decisioningCatalogService');
const tags = require('./tagsReactorService');

const evidence = (status, detail, coverage = 'exact-bound-resources') => ({ status, detail, coverage });
const failedRead = (error) => {
  const status = Number(error.platformStatus || error.status);
  return { ...evidence(status === 401 || status === 403 ? 'permission-denied' : status === 404 ? 'missing' : 'unknown',
    status === 404 ? 'The exact bound ID returned HTTP 404 in this scope.' : 'The bound resource could not be verified; do not infer absence.', 'incomplete'),
  platformStatus: status || null };
};
const mismatch = (detail) => evidence('misconfigured', detail);
const unknown = (detail) => evidence('unknown', detail, 'partial');
function entity(data, id) {
  const value = data?.id ? data : data?.data;
  if (!value || value.id !== id) throw new Error('Exact resource readback mismatch.');
  return value;
}
function schemaPath(schema, path) {
  let node = schema;
  for (const key of path.split('.')) {
    if (!node?.properties?.[key]) return null;
    node = node.properties[key];
  }
  return node?.type || null;
}
function profileEnabled(value) { return Array.isArray(value) && value.includes('enabled'); }

function createDemoReadinessInspectors({ auth, fetchImpl = fetch, channel = createAjoChannelConfigService(),
  campaign = createAjoCampaignDraftService(), loyalty = createAjoLoyaltyService(), catalogService = catalog, tagsService = tags }) {
  const deadline = AbortSignal.timeout(45_000);
  let reads = 0;
  const headers = { Authorization: `Bearer ${auth.token}`, 'x-api-key': auth.clientId, 'x-gw-ims-org-id': auth.orgId,
    'x-sandbox-name': auth.sandbox, Accept: 'application/json' };
  const cache = new Map();
  async function read(path, accept = 'application/json') {
    const key = `${path}:${accept}`;
    if (!cache.has(key)) cache.set(key, (async () => {
      deadline.throwIfAborted();
      if (++reads > 60) throw new Error('Exact-read budget exceeded.');
      const response = await fetchImpl(`https://platform.adobe.io${path}`, {
        method: 'GET', headers: { ...headers, Accept: accept }, redirect: 'error',
        signal: AbortSignal.any([deadline, AbortSignal.timeout(10_000)]),
      });
      if (!response.ok) throw Object.assign(new Error('Adobe metadata read failed.'), { platformStatus: response.status });
      const reader = response.body.getReader();
      const chunks = [];
      let bytes = 0;
      try {
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          bytes += value.byteLength;
          if (bytes > 2 * 1024 * 1024) throw new Error('Metadata response exceeded the size bound.');
          chunks.push(Buffer.from(value));
        }
      } finally { await reader.cancel(); }
      return JSON.parse(Buffer.concat(chunks).toString('utf8'));
    })());
    return cache.get(key);
  }
  async function datasetAndSchema(binding) {
    const data = await read(`/data/foundation/catalog/dataSets/${encodeURIComponent(binding.datasetId)}`);
    const dataset = data?.[binding.datasetId];
    if (!dataset || typeof dataset !== 'object') return unknown('Catalog response did not contain the exact dataset.');
    if (dataset.schemaRef?.id !== binding.schemaId || !profileEnabled(dataset.tags?.unifiedProfile)) {
      return mismatch('Dataset schema relationship or Profile enablement does not match the binding.');
    }
    const schema = await read(`/data/foundation/schemaregistry/tenant/schemas/${encodeURIComponent(binding.schemaId)}`, 'application/vnd.adobe.xed-full+json;version=1');
    if (schema?.$id !== binding.schemaId) return unknown('The resolved schema identity was not verified.');
    if (!Array.isArray(schema['meta:immutableTags']) || !schema['meta:immutableTags'].includes('union')) {
      // Schema tags vary; union membership must not be inferred from a dataset flag.
      return unknown('Dataset linkage verified; schema union enablement and resolved required fields still need verification.');
    }
    if (!schema['meta:tenantNamespace'] || typeof schema['meta:tenantNamespace'] !== 'string') return unknown('Schema tenant namespace was not independently resolved.');
    const paths = ['testProfile', 'identityMap', ...(binding.requiredPaths || [])];
    if (paths.some((path) => !schemaPath(schema, path))) return unknown('Expanded schema does not expose every required field/type. References or union membership need review.');
    if (schemaPath(schema, 'testProfile') !== 'boolean' || schemaPath(schema, 'identityMap') !== 'object') return mismatch('Schema testProfile or identityMap has an incompatible type.');
    return evidence('ready', 'Exact dataset/schema/Profile metadata and declared field paths verified; stored data and identity stitching are untested.');
  }
  async function inspectProfile(bindings, { instance }) {
    const industries = new Set(bindings.map((item) => item.industry));
    const industry = instance.presentation.scenario.industry;
    if (!industries.has('generic') || !industries.has(industry)) return mismatch('Both generic and selected industry profile dependencies must be bound.');
    for (const binding of bindings) {
      const schema = await datasetAndSchema(binding);
      if (schema.status !== 'ready') return schema;
      const flow = entity(await read(`/data/foundation/flowservice/flows/${binding.flowId}`), binding.flowId);
      if (flow.state !== 'enabled' || flow.targetConnectionIds?.length !== 1 || flow.sourceConnectionIds?.length !== 1) {
        return mismatch('The exact flow is not an enabled single-source/single-target flow.');
      }
      const targetId = flow.targetConnectionIds[0], sourceId = flow.sourceConnectionIds[0];
      if (!/^[a-f0-9-]{36}$/i.test(targetId) || !/^[a-f0-9-]{36}$/i.test(sourceId)) return unknown('Flow connection identifiers are unrecognized.');
      const target = entity(await read(`/data/foundation/flowservice/targetConnections/${targetId}`), targetId);
      const source = entity(await read(`/data/foundation/flowservice/sourceConnections/${sourceId}`), sourceId);
      if ((target.params?.dataSetId || target.params?.datasetId) !== binding.datasetId
          || source.data?.schema?.id !== binding.schemaId) return mismatch('Flow source schema or target dataset is incompatible.');
    }
    return unknown('Flow/schema/dataset relationships verified. Namespace primary identity, mapping transforms and complete required field types need independent inspection.');
  }
  async function inspectPlacements(bindings) {
    for (const binding of bindings) {
      if (!binding.channelId) return evidence('missing', 'Placement has no exact channel configuration ID.');
      const current = await channel.get(auth, binding.channelId);
      if (current?.id !== binding.channelId || current.channel !== binding.channel) return mismatch('Channel ID/type does not match the placement.');
      const config = current.channelConfiguration;
      const platform = binding.channel === 'web' ? config : config?.platforms?.web;
      if (platform?.webPage?.type !== 'url' || platform.webPage.url !== binding.pageUrl
          || (['code', 'messagefeed'].includes(binding.channel) && platform.location !== binding.location)
          || (binding.channel === 'code' && config.format !== binding.format)) return mismatch('Channel page URL, platform, location or format differs from the exact placement.');
      if (!['active', 'published'].includes(String(current.status).toLowerCase())) return mismatch('Bound channel is not published/active; a draft is not delivery-ready.');
      if (!binding.campaignId || !binding.versionId || !binding.packageId || !binding.messageId) {
        return unknown('Exact channel compatibility verified; campaign/version/package/message linkage is not fully bound.');
      }
      const c = await campaign.get(auth, binding.campaignId);
      const v = await campaign.getVersion(auth, binding.versionId);
      if (c?.campaignId !== binding.campaignId || c.versionId !== binding.versionId || v?.versionId !== binding.versionId
          || v.campaignId !== binding.campaignId || v.sandboxName !== auth.sandbox) return mismatch('Campaign/version/sandbox linkage differs from the binding.');
      const packages = v.packages?.filter((item) => item.packageId === binding.packageId);
      const p = packages?.length === 1 ? packages[0] : null;
      const messages = p?.messages?.filter((item) => item.messageId === binding.messageId);
      if (!p || p.channel !== binding.channel || p.attributes?.surface?.surfaceId !== binding.channelId
          || messages?.length !== 1 || (binding.policyId && !messages[0].messageAttributes?.decisionPolicies?.includes(binding.policyId))) {
        return mismatch('Exact package surface, message or policy relationship does not match.');
      }
      if (c.status === 'DRAFT' || v.status === 'DRAFT') return mismatch('Campaign is a draft; complete content and publication review in AJO.');
    }
    return unknown('Bound channel/campaign links inspected; content shape, active dates, publication lifecycle and policy-to-catalog relationships remain unverified.');
  }
  async function inspectCatalog(binding) {
    if (!binding.entities.length) return evidence('missing', 'No exact catalog entity IDs are bound.');
    const found = new Map();
    for (const entry of binding.entities) {
      const result = await catalogService.getCatalogEntity({ sandbox: auth.sandbox, accessToken: auth.token,
        clientId: auth.clientId, orgId: auth.orgId, entityType: entry.type, id: entry.id, schemaId: binding.schemaId, autoDetect: false });
      if (!result.ok) throw Object.assign(new Error('Catalog read failed.'), { platformStatus: result.status });
      if (result.item?.id !== entry.id) return unknown('Catalog read did not return the exact requested ID.');
      found.set(entry.id, result.item);
    }
    for (const entry of binding.entities.filter((item) => item.type === 'selection-strategies')) {
      const strategy = found.get(entry.id);
      if (!strategy.collectionId || !found.has(strategy.collectionId)) return mismatch('Selection strategy collection is not among the inspected exact bindings.');
      if (strategy.rankingFunctionId && !found.has(strategy.rankingFunctionId)) return mismatch('Strategy ranking formula is not among the inspected exact bindings.');
    }
    return unknown('Exact catalog existence and declared strategy dependencies inspected. Offer content, eligibility, date ranges, collection filter coverage and campaign policy relationships need review.');
  }
  async function inspectLoyalty(binding) {
    const result = await loyalty.read(headers, { action: 'config', sandbox: auth.sandbox });
    if (result.data.namespace !== binding.namespace || result.data.eventSchemaId !== binding.eventSchemaId
        || result.data.eventDatasetId !== binding.eventDatasetId) return mismatch('Loyalty namespace/schema/dataset does not match the binding.');
    if (!binding.challengeIds.length) return evidence('missing', 'No exact Loyalty challenges are bound.');
    for (const id of binding.challengeIds) await loyalty.read(headers, { action: 'challenge_get', sandbox: auth.sandbox, challenge_id: id });
    return unknown('Loyalty configuration and exact challenge reads succeeded; challenge task/event/currency/SKU and active dates are not certified. No member state or signup was requested.');
  }
  async function inspectTags(binding) {
    const result = await tagsService.getEnvironment(auth.token, auth.clientId, auth.orgId, binding.environmentId, { includeLibrary: true });
    if (!result.ok) throw Object.assign(new Error('Tags environment read failed.'), { platformStatus: result.httpStatus });
    if (result.environment?.environmentId !== binding.environmentId) return unknown('Tags exact environment response is unrecognized.');
    if (result.environment.propertyId !== binding.propertyId) return mismatch('Tags environment belongs to a different property.');
    if (result.environment.scriptUrl !== binding.libraryUrl || result.environment.archive) return mismatch('Tags script URL or archive state differs from the binding.');
    return unknown('Exact Tags environment/property checked; published library URL, Web SDK datastream settings and automatic rules still require browser/library inspection.');
  }
  async function inspect(name, binding, context) {
    try {
      if (name === 'profile') return await inspectProfile(binding, context);
      if (name === 'placements') return await inspectPlacements(binding);
      if (name === 'decisioning') return await inspectCatalog(binding);
      if (name === 'loyalty') return await inspectLoyalty(binding);
      if (name === 'tags') return await inspectTags(binding);
      if (name === 'event') {
        const result = await datasetAndSchema(binding);
        if (result.status !== 'ready') return result;
        return unknown('Exact event dataset/schema checked; saved datastream ID does not verify its AEP/sandbox mapping. Datastream read adapter acceptance is required.');
      }
      return evidence('unsupported', 'No reviewed read adapter is available.');
    } catch (error) { return failedRead(error); }
  }
  return { inspect };
}

module.exports = { createDemoReadinessInspectors, failedRead, schemaPath };
