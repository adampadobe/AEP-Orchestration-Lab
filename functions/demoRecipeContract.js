'use strict';

const { createHash } = require('node:crypto');
const { UUID } = require('./ajoChannelConfigService');

const CONTRACT_VERSION = 1;
// Canonical streaming keys in profileGenerateService; labels such as hospitality are scenarios, not industries.
const INDUSTRIES = ['generic', 'travel', 'fsi', 'retail', 'telecom', 'media', 'sports'];
const STATUSES = ['ready', 'missing', 'misconfigured', 'permission-denied', 'unsupported', 'unknown', 'not-applicable'];
const RECIPE_REGISTRY = Object.freeze({
  'decisioning.v1': Object.freeze({
    id: 'decisioning.v1', version: 1, engine: 'decisioning',
    required: ['profile', 'event', 'tags', 'placements', 'decisioning'],
    optional: ['loyalty'], runtimeAcceptance: 'Explicit returned propositions and rendering acceptance, separately requested.',
  }),
  'loyalty.v1': Object.freeze({
    id: 'loyalty.v1', version: 1, engine: 'loyalty',
    required: ['profile', 'event', 'tags', 'placements', 'decisioning', 'loyalty'],
    optional: [], runtimeAcceptance: 'Explicit member/signup/purchase/card/offer acceptance, separately requested.',
  }),
});
const invalid = (message, status = 400) => Object.assign(new Error(message), { status });
function object(value, label) {
  if (!value || typeof value !== 'object' || Array.isArray(value)
      || ![Object.prototype, null].includes(Object.getPrototypeOf(value))) throw invalid(`${label} must be an object.`);
  return value;
}
function keys(value, allowed, label) {
  object(value, label);
  if (Object.keys(value).some((key) => !allowed.includes(key))) throw invalid(`${label} contains unsupported fields.`);
}
function text(value, label, max = 200) {
  if (typeof value !== 'string' || !value.trim() || value.length > max || /[\u0000-\u001f\u007f]/.test(value)) {
    throw invalid(`${label} must be nonempty text of at most ${max} characters.`);
  }
  return value.trim();
}
function identifier(value, label) {
  const result = text(value, label, 300);
  if (!/^[A-Za-z0-9][A-Za-z0-9._:@/-]*$/.test(result) || result.includes('..')) throw invalid(`${label} is not an exact resource identifier.`);
  return result;
}
function uuid(value, label) {
  if (typeof value !== 'string' || !UUID.test(value)) throw invalid(`${label} must be a UUID.`);
  return value;
}
function httpsUrl(value, label, page = false) {
  text(value, label, 2048);
  let url;
  try { url = new URL(value); } catch { throw invalid(`${label} must be an HTTPS URL.`); }
  if (url.protocol !== 'https:' || url.username || url.password || (page && (url.hash || url.search))) {
    throw invalid(`${label} must be HTTPS without credentials${page ? ', query or fragment' : ''}.`);
  }
  return url.href;
}
function list(value, label, validate, max = 12) {
  if (!Array.isArray(value) || value.length > max) throw invalid(`${label} must be an array of at most ${max} items.`);
  const result = value.map((item, index) => validate(item, `${label}[${index}]`));
  if (new Set(result.map((item) => JSON.stringify(item))).size !== result.length) throw invalid(`${label} contains duplicates.`);
  return result;
}
function stable(value) {
  if (Array.isArray(value)) return value.map(stable);
  if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort().map((key) => [key, stable(value[key])]));
  return value;
}
const digest = (value) => createHash('sha256').update(JSON.stringify(stable(value))).digest('hex');
function validatePresentation(input) {
  keys(input, ['contractVersion', 'recipeId', 'brand', 'scenario'], 'presentation');
  if (input.contractVersion !== undefined && input.contractVersion !== CONTRACT_VERSION) throw invalid('Unsupported contractVersion.');
  if (!Object.hasOwn(RECIPE_REGISTRY, input.recipeId)) throw invalid('recipeId must be loyalty.v1 or decisioning.v1.');
  keys(input.brand, ['name', 'logoUrl', 'locale'], 'brand');
  const brand = { name: text(input.brand.name, 'brand.name', 120) };
  if (input.brand.logoUrl !== undefined) brand.logoUrl = httpsUrl(input.brand.logoUrl, 'brand.logoUrl');
  if (input.brand.locale !== undefined) {
    try { brand.locale = Intl.getCanonicalLocales(text(input.brand.locale, 'brand.locale', 40))[0]; }
    catch { throw invalid('brand.locale must be a BCP-47 locale.'); }
  }
  keys(input.scenario, ['industry', 'adapter', 'currency', 'products'], 'scenario');
  if (!INDUSTRIES.includes(input.scenario.industry)) throw invalid('Unsupported scenario industry.');
  const adapter = input.scenario.adapter === undefined ? 'none' : input.scenario.adapter;
  if (!['none', 'travel-airline.v1', 'travel-hospitality.v1'].includes(adapter)
      || (adapter !== 'none' && input.scenario.industry !== 'travel')) throw invalid('Named travel adapters require the travel industry.');
  const scenario = { industry: input.scenario.industry, adapter };
  if (input.scenario.currency !== undefined) {
    if (!/^[A-Z]{3}$/.test(input.scenario.currency)) throw invalid('currency must be a three-letter uppercase code.');
    scenario.currency = input.scenario.currency;
  }
  if (input.scenario.products !== undefined) scenario.products = list(input.scenario.products, 'products', (item, label) => {
    keys(item, ['sku', 'name', 'price'], label);
    if (!Number.isFinite(item.price) || item.price < 0) throw invalid(`${label}.price must be nonnegative.`);
    return { sku: identifier(item.sku, `${label}.sku`), name: text(item.name, `${label}.name`), price: item.price };
  }, 30);
  return { contractVersion: CONTRACT_VERSION, recipeId: input.recipeId, brand, scenario };
}
function validateBindings(input = {}) {
  keys(input, ['profile', 'event', 'tags', 'placements', 'decisioning', 'loyalty'], 'bindings');
  const out = {};
  if (input.profile !== undefined) out.profile = list(input.profile, 'profile', (entry, label) => {
    keys(entry, ['industry', 'schemaId', 'datasetId', 'flowId', 'namespace', 'requiredPaths'], label);
    if (!INDUSTRIES.includes(entry.industry)) throw invalid(`${label}.industry is unsupported.`);
    const schemaId = httpsUrl(entry.schemaId, `${label}.schemaId`, true);
    if (new URL(schemaId).hostname !== 'ns.adobe.com') throw invalid('Profile schemaId must use ns.adobe.com.');
    return {
      industry: entry.industry, schemaId, datasetId: identifier(entry.datasetId, `${label}.datasetId`),
      flowId: uuid(entry.flowId, `${label}.flowId`), namespace: identifier(entry.namespace, `${label}.namespace`),
      requiredPaths: list(entry.requiredPaths || [], `${label}.requiredPaths`, (path) => {
        if (typeof path !== 'string' || !/^[A-Za-z_][A-Za-z0-9_]*(\.[A-Za-z_][A-Za-z0-9_]*)*$/.test(path) || path.length > 300) throw invalid('Invalid required XDM path.');
        return path;
      }, 50),
    };
  }, 2);
  if (input.event !== undefined) {
    keys(input.event, ['schemaId', 'datasetId', 'datastreamId'], 'event');
    const schemaId = httpsUrl(input.event.schemaId, 'event.schemaId', true);
    if (new URL(schemaId).hostname !== 'ns.adobe.com') throw invalid('Event schemaId must use ns.adobe.com.');
    out.event = { schemaId, datasetId: identifier(input.event.datasetId, 'event.datasetId'),
      datastreamId: uuid(input.event.datastreamId, 'event.datastreamId') };
  }
  if (input.tags !== undefined) {
    keys(input.tags, ['propertyId', 'environmentId', 'libraryUrl', 'datastreamId'], 'tags');
    out.tags = { propertyId: identifier(input.tags.propertyId, 'tags.propertyId'),
      environmentId: identifier(input.tags.environmentId, 'tags.environmentId'),
      libraryUrl: httpsUrl(input.tags.libraryUrl, 'tags.libraryUrl', true),
      datastreamId: uuid(input.tags.datastreamId, 'tags.datastreamId') };
    if (new URL(out.tags.libraryUrl).hostname !== 'assets.adobedtm.com') throw invalid('Tags libraryUrl must use assets.adobedtm.com.');
  }
  if (input.placements !== undefined) out.placements = list(input.placements, 'placements', (entry, label) => {
    keys(entry, ['id', 'pageUrl', 'mount', 'channel', 'channelId', 'location', 'format', 'campaignId', 'versionId', 'packageId', 'messageId', 'policyId'], label);
    const result = { id: identifier(entry.id, `${label}.id`), pageUrl: httpsUrl(entry.pageUrl, `${label}.pageUrl`, true),
      mount: text(entry.mount, `${label}.mount`, 120), channel: entry.channel };
    if (!/^#[A-Za-z][A-Za-z0-9_-]*$/.test(result.mount)) throw invalid('mount must be a single element ID selector.');
    if (!['web', 'code', 'messagefeed', 'inapp'].includes(entry.channel)) throw invalid('Unsupported placement channel.');
    for (const key of ['channelId', 'campaignId', 'versionId', 'packageId', 'messageId', 'policyId']) {
      if (entry[key] !== undefined) result[key] = uuid(entry[key], `${label}.${key}`);
    }
    if (entry.location !== undefined) {
      if (typeof entry.location !== 'string' || !/^[A-Za-z0-9\-._/=:;&!@#$()\[\]{}+]+$/.test(entry.location)) throw invalid('Invalid placement location.');
      result.location = entry.location;
    }
    if (entry.format !== undefined) {
      if (entry.format !== 'json') throw invalid('Only JSON code placements are supported.');
      result.format = entry.format;
    }
    if (entry.channel === 'code' && (entry.format !== 'json' || !entry.location)) throw invalid('Code placement requires json format and location.');
    if (entry.channel === 'messagefeed' && !entry.location) throw invalid('Content Cards placement requires location.');
    return result;
  });
  if (input.decisioning !== undefined) {
    keys(input.decisioning, ['schemaId', 'entities'], 'decisioning');
    out.decisioning = { schemaId: httpsUrl(input.decisioning.schemaId, 'decisioning.schemaId', true),
      entities: list(input.decisioning.entities, 'decisioning.entities', (entry, label) => {
        keys(entry, ['type', 'id'], label);
        if (!['offer-items', 'item-collections', 'selection-strategies', 'offer-rules', 'ranking-formulas', 'placements', 'tags'].includes(entry.type)) throw invalid('Unsupported catalog entity type.');
        const id = identifier(entry.id, `${label}.id`);
        if (!id.startsWith('dps:')) throw invalid('Catalog bindings require exact dps: identifiers, not names.');
        return { type: entry.type, id };
      }, 24) };
    if (new URL(out.decisioning.schemaId).hostname !== 'ns.adobe.com') throw invalid('Decisioning schemaId must use ns.adobe.com.');
  }
  if (input.loyalty !== undefined) {
    keys(input.loyalty, ['namespace', 'challengeIds', 'eventSchemaId', 'eventDatasetId'], 'loyalty');
    out.loyalty = { namespace: identifier(input.loyalty.namespace, 'loyalty.namespace'),
      challengeIds: list(input.loyalty.challengeIds, 'loyalty.challengeIds', (id) => {
        const value = identifier(id, 'challengeId');
        if (!/^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(value)) throw invalid('Invalid challengeId.');
        return value;
      }),
      eventSchemaId: identifier(input.loyalty.eventSchemaId, 'loyalty.eventSchemaId'),
      eventDatasetId: identifier(input.loyalty.eventDatasetId, 'loyalty.eventDatasetId') };
  }
  if (out.profile && new Set(out.profile.map((entry) => entry.industry)).size !== out.profile.length) throw invalid('Duplicate profile industry bindings.');
  if (out.placements && new Set(out.placements.map((entry) => entry.id)).size !== out.placements.length) throw invalid('Duplicate placement IDs.');
  return out;
}

module.exports = { CONTRACT_VERSION, RECIPE_REGISTRY, STATUSES, INDUSTRIES, validatePresentation, validateBindings,
  digest, invalid, keys, text, identifier, uuid };
