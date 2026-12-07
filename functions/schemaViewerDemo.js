'use strict';

const HM_PATHS = Object.freeze([
  'web.webPageDetails.name', 'web.webPageDetails.URL', 'web.webPageDetails.viewName',
  '_demoemea.identification.core.ecid', '_demoemea.identification.core.email',
  '_demoemea.public.generic.ctaLabel', '_demoemea.public.generic.linkUrl',
  '_demoemea.public.retail.productName', '_demoemea.public.retail.sku',
  '_demoemea.public.retail.productCategory', '_demoemea.public.retail.orderValue',
  '_demoemea.public.retail.cartId', '_demoemea.message.currencyCode',
  '_demoemea.message.productListItems.SKU', '_demoemea.message.productListItems.name',
  '_demoemea.message.productListItems.quantity', '_demoemea.message.productListItems.priceTotal',
]);
const USES = new Set(['hm', 'loyalty-challenge', 'loyalty-display']);
const QUERY_KEYS = new Set(['sandbox', 'use', 'datastreamId', 'schemaId']);
const ROUTING_KEYS = new Set(['subPath', 'path']);
const SANDBOX_PATTERN = /^[a-z0-9][a-z0-9_-]{0,47}$/;

function validIdentifier(value, maxLength) {
  return typeof value === 'string' && value.length > 0 &&
    value.length <= maxLength && value === value.trim() && !/[\x00-\x1f\x7f]/.test(value);
}

function readBindings(raw) {
  if (!raw) return [];
  if (typeof raw !== 'string' || raw.length > 65536) throw new Error('Invalid demo bindings');
  const bindings = JSON.parse(raw);
  if (!Array.isArray(bindings) || bindings.length > 100 || bindings.some((entry) =>
    !entry || typeof entry !== 'object' || Array.isArray(entry) ||
    Object.keys(entry).length !== QUERY_KEYS.size ||
    Object.keys(entry).some((key) => !QUERY_KEYS.has(key)) ||
    typeof entry.sandbox !== 'string' || !SANDBOX_PATTERN.test(entry.sandbox) || !USES.has(entry.use) ||
    !validIdentifier(entry.datastreamId, 256) || !validIdentifier(entry.schemaId, 512))) {
    throw new Error('Invalid demo bindings');
  }
  return bindings;
}

function properties(node) {
  if (!node || typeof node !== 'object') return {};
  const merged = { ...(node.properties || {}) };
  for (const part of node.allOf || []) {
    for (const [key, value] of Object.entries(properties(part))) {
      merged[key] = merged[key] ? { allOf: [merged[key], value] } : value;
    }
  }
  return merged;
}

function schemaNode(schema, path) {
  let node = schema;
  for (const key of path.split('.')) {
    if (node?.items) node = node.items;
    node = properties(node)[key];
    if (!node) return null;
  }
  return node;
}

function leafTypes(node) {
  return [...(Array.isArray(node?.type) ? node.type : node?.type ? [node.type] : []),
    ...(node?.allOf || []).flatMap(leafTypes)];
}

function hmMissingPaths(schema) {
  return HM_PATHS.filter((path) => {
    const node = schemaNode(schema, path);
    if (!node) return true;
    const numeric = /(?:quantity|priceTotal|orderValue)$/.test(path);
    const expected = numeric ? /quantity$/.test(path) ? ['integer', 'number'] : ['number'] : ['string'];
    return !leafTypes(node).some((type) => expected.includes(type));
  });
}

function hasLoyaltyFields(schema, use) {
  const fields = use === 'loyalty-challenge'
    ? schema?.properties?._experience?.properties?.ajo?.properties?.loyalty?.properties?.challenge?.properties
    : schema?.properties?._experience?.properties?.decisioning?.properties?.propositions?.items?.properties?.items?.items?.properties;
  const objectField = use === 'loyalty-challenge' ? fields?.metadata : fields?.characteristics;
  return Boolean(fields?.id?.type === 'string' && fields?.name?.type === 'string' &&
    objectField?.type === 'object' && objectField.additionalProperties?.type === 'string');
}

async function handleEventCheck(req, res, deps) {
  res.set('Cache-Control', 'private, no-store, max-age=0');
  if (req.method !== 'GET') return res.status(405).json({ ok: false, error: 'Method not allowed.' });
  const query = req.query || {};
  if (Object.keys(query).some((key) => !QUERY_KEYS.has(key) && !ROUTING_KEYS.has(key)) ||
      [...ROUTING_KEYS].some((key) => query[key] !== undefined && query[key] !== 'demo/event-check') ||
      typeof query.sandbox !== 'string' || !SANDBOX_PATTERN.test(query.sandbox) ||
      typeof query.use !== 'string' || !USES.has(query.use) ||
      !validIdentifier(query.datastreamId, 256) || !validIdentifier(query.schemaId, 512)) {
    return res.status(400).json({ ok: false, error: 'Invalid demo schema check.' });
  }

  let bindings;
  try {
    bindings = readBindings(deps.getDemoBindings());
  } catch {
    console.warn('[schemaViewerDemo] invalid demo bindings');
    return res.status(503).json({ ok: false, error: 'Demo schema configuration is temporarily unavailable.' });
  }
  if (!bindings.some((entry) => [...QUERY_KEYS].every((key) => entry[key] === query[key]))) {
    return res.status(403).json({
      ok: false, code: 'DEMO_BINDING_NOT_ENABLED', error: 'Demo schema check is not enabled for this target.',
    });
  }

  let config;
  try {
    const uid = await deps.verifyIdTokenFromRequest(req);
    config = await deps.getEffectiveEventConfig(query.sandbox, uid);
  } catch {
    console.warn('[schemaViewerDemo] event configuration unavailable');
    return res.status(503).json({ ok: false, error: 'Event configuration is temporarily unavailable.' });
  }
  if (!config || config.sandbox !== query.sandbox ||
      config.datastreamId !== query.datastreamId || config.schemaId !== query.schemaId) {
    return res.status(409).json({ ok: false, error: 'Event configuration changed. Review the current datastream and schema.' });
  }

  try {
    const token = await deps.getAdobeAccessToken();
    const schema = await deps.fetchSchemaById(token, deps.clientId(), deps.orgId(), query.sandbox, config.schemaId);
    const hasProperties = schema?.properties && typeof schema.properties === 'object' && !Array.isArray(schema.properties);
    if (!schema || typeof schema !== 'object' || Array.isArray(schema) ||
        (!hasProperties && !Array.isArray(schema.allOf))) {
      throw new Error('Invalid schema response');
    }
    if (query.use === 'hm') {
      return res.status(200).json({ ok: true, supported: hmMissingPaths(schema).length === 0 });
    }
    return res.status(200).json({ ok: true, supported: hasLoyaltyFields(schema, query.use) });
  } catch {
    console.warn('[schemaViewerDemo] schema check unavailable');
    return res.status(502).json({ ok: false, error: 'Demo schema verification is temporarily unavailable.' });
  }
}

module.exports = { HM_PATHS, handleEventCheck };
