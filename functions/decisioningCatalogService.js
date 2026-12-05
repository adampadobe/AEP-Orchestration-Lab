/**
 * Allowlisted DPS catalog proxy for Decisioning MCP — offer-items, item-collections,
 * selection-strategies. Mirrors web/profile-viewer/decisioning-catalog.js extractors.
 */

const DPS_BASE = 'https://platform.adobe.io/data/core/dps';
const SCHEMA_REGISTRY = 'https://platform.adobe.io/data/foundation/schemaregistry';

const OFFER_SCHEMA_TITLE = 'Personalized Offer Items - Experience Decisioning';
const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 50;
const MAX_INTERNAL_CATALOG_PAGES = 100;
const CURSOR_QUERY_KEYS = new Set(['limit', 'start', 'orderby', 'property']);

/** @type {Record<string, { listPath: string, singlePrefix: string, requiresSchema: boolean }>} */
const ENTITY_TYPES = {
  'offer-items': {
    listPath: '/data/core/dps/offer-items',
    singlePrefix: '/data/core/dps/offer-items/',
    requiresSchema: true,
  },
  'item-collections': {
    listPath: '/data/core/dps/item-collections',
    singlePrefix: '/data/core/dps/item-collections/',
    requiresSchema: false,
  },
  'selection-strategies': {
    listPath: '/data/core/dps/selection-strategies',
    singlePrefix: '/data/core/dps/selection-strategies/',
    requiresSchema: false,
  },
  'offer-rules': {
    listPath: '/data/core/dps/offer-rules',
    singlePrefix: '/data/core/dps/offer-rules/',
    requiresSchema: false,
  },
  'ranking-formulas': {
    listPath: '/data/core/dps/ranking-formulas',
    singlePrefix: '/data/core/dps/ranking-formulas/',
    requiresSchema: false,
  },
  placements: {
    listPath: '/data/core/dps/placements',
    singlePrefix: '/data/core/dps/placements/',
    requiresSchema: false,
  },
  tags: {
    listPath: '/data/core/dps/tags',
    singlePrefix: '/data/core/dps/tags/',
    requiresSchema: false,
  },
};

/** Paths permitted for outbound platform calls (list + single + schema auto-detect). */
const ALLOWED_PATH_PREFIXES = [
  '/data/core/dps/offer-items',
  '/data/core/dps/item-collections',
  '/data/core/dps/selection-strategies',
  '/data/core/dps/offer-rules',
  '/data/core/dps/ranking-formulas',
  '/data/core/dps/placements',
  '/data/core/dps/tags',
  '/data/foundation/schemaregistry/tenant/schemas',
  '/data/foundation/schemaregistry/tenant/fieldgroups',
];

function clampLimit(raw) {
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 1) return DEFAULT_LIMIT;
  return Math.min(Math.floor(n), MAX_LIMIT);
}

function cursorParamsFromHref(href, entityType, config) {
  let url;
  try {
    url = new URL(String(href), `${DPS_BASE}/`);
  } catch {
    return { ok: false, error: 'DPS returned an invalid catalog next-page link.' };
  }

  const shortPath = `/${config.listPath.slice('/data/core/dps/'.length)}`;
  if (
    url.origin !== 'https://platform.adobe.io'
    || url.username
    || url.password
    || ![config.listPath, shortPath].includes(url.pathname)
    || url.hash
  ) {
    return { ok: false, error: `DPS returned an unsupported next-page link for ${entityType}.` };
  }

  const params = {};
  for (const [key, value] of url.searchParams) {
    if (!CURSOR_QUERY_KEYS.has(key)) {
      return { ok: false, error: `DPS returned an unsupported next-page parameter "${key}".` };
    }
    if (Object.hasOwn(params, key)) params[key].push(value);
    else params[key] = [value];
  }

  if (
    !Object.hasOwn(params, 'start')
    || params.start.length !== 1
    || !params.start[0]
    || !Object.hasOwn(params, 'limit')
    || params.limit.length !== 1
    || !Number.isInteger(Number(params.limit[0]))
    || Number(params.limit[0]) < 1
    || Number(params.limit[0]) > MAX_LIMIT
  ) {
    return { ok: false, error: 'DPS returned an incomplete catalog next-page link.' };
  }

  return { ok: true, params };
}

function encodeCatalogCursor(entityType, href, config, schemaId) {
  const parsed = cursorParamsFromHref(href, entityType, config);
  if (!parsed.ok) return parsed;
  const cursor = Buffer.from(JSON.stringify({
    entityType, params: parsed.params, ...(schemaId ? { schemaId } : {}),
  })).toString('base64url');
  if (cursor.length > 4096) return { ok: false, error: 'DPS returned a catalog cursor exceeding the size limit.' };
  return {
    ok: true,
    cursor,
  };
}

function decodeCatalogCursor(cursor, entityType) {
  if (typeof cursor !== 'string' || cursor.length < 1 || cursor.length > 4096) {
    return { ok: false, error: 'cursor must be a non-empty catalog cursor no longer than 4096 characters.' };
  }

  let value;
  try {
    const bytes = Buffer.from(cursor, 'base64url');
    if (bytes.toString('base64url') !== cursor) return { ok: false, error: 'cursor is not a valid catalog cursor.' };
    value = JSON.parse(bytes.toString('utf8'));
  } catch {
    return { ok: false, error: 'cursor is not a valid catalog cursor.' };
  }
  if (!value || value.entityType !== entityType || !value.params || typeof value.params !== 'object' || Array.isArray(value.params)) {
    return { ok: false, error: 'cursor does not belong to this catalog entity type.' };
  }
  if (value.schemaId !== undefined && (
    entityType !== 'offer-items' || typeof value.schemaId !== 'string'
    || !value.schemaId || value.schemaId.trim() !== value.schemaId
    || /[\u0000-\u001f\u007f]/.test(value.schemaId)
  )) {
    return { ok: false, error: 'cursor contains an invalid catalog schema.' };
  }

  const params = {};
  for (const [key, rawValues] of Object.entries(value.params)) {
    if (!CURSOR_QUERY_KEYS.has(key) || !Array.isArray(rawValues) || rawValues.some((item) => typeof item !== 'string')) {
      return { ok: false, error: 'cursor contains unsupported catalog paging parameters.' };
    }
    params[key] = rawValues;
  }
  if (
    !Object.hasOwn(params, 'start')
    || params.start.length !== 1
    || !params.start[0]
    || !Object.hasOwn(params, 'limit')
    || params.limit.length !== 1
    || !Number.isInteger(Number(params.limit[0]))
    || Number(params.limit[0]) < 1
    || Number(params.limit[0]) > MAX_LIMIT
  ) {
    return { ok: false, error: 'cursor is missing required catalog paging parameters.' };
  }

  return { ok: true, params, schemaId: value.schemaId };
}

function isAllowedPath(path) {
  const p = String(path || '');
  return ALLOWED_PATH_PREFIXES.some((prefix) => p === prefix || p.startsWith(`${prefix}/`));
}

function extractItems(data) {
  const pr = data && data.platform_response ? data.platform_response : data;
  const source = pr || data;
  if (!source) return [];
  if (Array.isArray(source.results)) return source.results;
  if (Array.isArray(source._embedded && source._embedded.results)) return source._embedded.results;
  if (source._embedded && typeof source._embedded === 'object') {
    for (const key of Object.keys(source._embedded)) {
      const v = source._embedded[key];
      if (Array.isArray(v)) return v;
    }
  }
  if (Array.isArray(source)) return source;
  return [];
}

function itemName(item) {
  return item.name || (item._instance && item._instance.internalName) || item.id || '(unnamed)';
}

function getDecisionItem(it) {
  return (it._experience && it._experience.decisioning && it._experience.decisioning.decisionitem) || {};
}

function dateStatusLabel(startIso, endIso) {
  const now = new Date();
  if (endIso) {
    const end = new Date(endIso);
    if (end < now) return 'Expired';
  }
  if (startIso) {
    const start = new Date(startIso);
    if (start > now) return 'Scheduled';
  }
  return 'Active';
}

function getTagNames(di) {
  const details = di.itemTagDetails;
  if (Array.isArray(details) && details.length) {
    return details.map((t) => t.name || t.tagName || t.id || '').filter(Boolean);
  }
  return [];
}

function normalizeOfferItem(item) {
  const di = getDecisionItem(item);
  const cal = di.itemCalendarConstraints || {};
  const startDate = cal.startDate || null;
  const endDate = cal.endDate || null;
  return {
    id: item.id || null,
    name: di.itemName || itemName(item),
    description: item.description || (item._instance && item._instance['repo:name']) || '',
    itemCatalogId: di.itemCatalogID || null,
    priority: di.itemPriority != null ? di.itemPriority : null,
    startDate,
    endDate,
    lifecycleStatus: dateStatusLabel(startDate || '', endDate || ''),
    tags: getTagNames(di),
    schemaId: item.schema || null,
  };
}

function normalizeItemCollection(item) {
  const constraints = Array.isArray(item.constraints) ? item.constraints : [];
  return {
    id: item.id || null,
    name: item.name || '(unnamed)',
    description: item.description || '',
    constraintCount: constraints.length,
    hasRules: constraints.length > 0,
    version: item.etag != null ? item.etag : null,
    created: item.created || null,
    modified: item.modified || null,
  };
}

function normalizeSelectionStrategy(item) {
  const rank = item.rank && typeof item.rank === 'object' ? item.rank : {};
  const order = rank.order && typeof rank.order === 'object' ? rank.order : {};
  const pc = item.profileConstraint && typeof item.profileConstraint === 'object' ? item.profileConstraint : null;
  return {
    id: item.id || null,
    name: item.name || '(unnamed)',
    priority: rank.priority != null ? rank.priority : null,
    rankingType: order.orderEvaluationType || null,
    rankingFunctionId: order.function || null,
    profileConstraintType: pc ? pc.profileConstraintType || 'none' : 'none',
    collectionName: (item.optionSelection && item.optionSelection.filterName) || null,
    collectionId: (item.optionSelection && item.optionSelection.filter) || null,
    version: item.etag != null ? item.etag : null,
    created: item.created || null,
    modified: item.modified || null,
  };
}

function normalizeOfferRule(item) {
  return {
    id: item.id || null,
    name: item.name || '(unnamed)',
    description: item.description || '',
    type: item.type || null,
    condition: item.condition || null,
    version: item.etag != null ? item.etag : null,
    created: item.created || null,
    modified: item.modified || null,
  };
}

function normalizeRankingFormula(item) {
  return {
    id: item.id || null,
    name: item.name || '(unnamed)',
    description: item.description || '',
    returnType: item.returnType || null,
    formulaEntityType: item.formulaEntityType || null,
    expression: item.expression || null,
    version: item.etag != null ? item.etag : null,
    created: item.created || null,
    modified: item.modified || null,
  };
}

function normalizePlacement(item) {
  return {
    id: item.id || item.instanceId || null,
    name: item.name || '(unnamed)',
    description: item.description || '',
    componentType: item.componentType || null,
    channel: item.channel || null,
    itemCount: item.itemCount != null ? item.itemCount : null,
    allowDuplicatePlacements: Boolean(item.allowDuplicatePlacements),
    version: item.etag != null ? item.etag : null,
    created: item.created || null,
    modified: item.modified || null,
  };
}

function normalizeTag(item) {
  return {
    id: item.id || null,
    name: item.name || '(unnamed)',
    version: item.etag != null ? item.etag : null,
    created: item.created || null,
    modified: item.modified || null,
  };
}

function normalizeEntity(entityType, item) {
  switch (entityType) {
    case 'offer-items':
      return normalizeOfferItem(item);
    case 'item-collections':
      return normalizeItemCollection(item);
    case 'selection-strategies':
      return normalizeSelectionStrategy(item);
    case 'offer-rules':
      return normalizeOfferRule(item);
    case 'ranking-formulas':
      return normalizeRankingFormula(item);
    case 'placements':
      return normalizePlacement(item);
    case 'tags':
      return normalizeTag(item);
    default:
      return { id: item.id || null, raw: item };
  }
}

/**
 * @param {object} opts
 * @param {string} opts.method
 * @param {string} opts.path
 * @param {Record<string, unknown>} [opts.params]
 * @param {Record<string, string>} [opts.extraHeaders]
 * @param {string} opts.sandbox
 * @param {string} opts.accessToken
 * @param {string} opts.clientId
 * @param {string} opts.orgId
 */
async function platformFetch(opts) {
  const path = String(opts.path || '');
  if (!isAllowedPath(path)) {
    return { ok: false, status: 400, error: `Path not allowlisted for decisioning catalog: ${path}` };
  }

  const qs = new URLSearchParams();
  if (opts.params && typeof opts.params === 'object') {
    for (const [k, v] of Object.entries(opts.params)) {
      if (v == null) continue;
      if (Array.isArray(v)) v.forEach((item) => qs.append(k, String(item)));
      else qs.append(k, String(v));
    }
  }

  let url;
  if (path.startsWith('http')) {
    url = path;
  } else if (path.startsWith('/data/core/dps/')) {
    url = `${DPS_BASE}${path.replace(/^\/data\/core\/dps/, '')}`;
  } else if (path.startsWith('/data/foundation/schemaregistry/')) {
    url = `${SCHEMA_REGISTRY}${path.replace(/^\/data\/foundation\/schemaregistry/, '')}`;
  } else {
    url = `https://platform.adobe.io${path.startsWith('/') ? path : `/${path}`}`;
  }

  const q = qs.toString();
  if (q) url += (url.includes('?') ? '&' : '?') + q;

  /** @type {Record<string, string>} */
  const headers = {
    Accept: 'application/json',
    Authorization: `Bearer ${opts.accessToken}`,
    'x-api-key': opts.clientId,
    'x-gw-ims-org-id': opts.orgId,
    'x-sandbox-name': opts.sandbox,
  };
  if (opts.extraHeaders && typeof opts.extraHeaders === 'object') {
    for (const [k, v] of Object.entries(opts.extraHeaders)) {
      if (v != null && String(v).trim()) headers[k] = String(v).trim();
    }
  }

  const hasBody = opts.body !== undefined;
  if (hasBody && !headers['Content-Type']) headers['Content-Type'] = 'application/json';

  const res = await fetch(url, {
    method: opts.method || 'GET',
    headers,
    ...(hasBody ? { body: JSON.stringify(opts.body) } : {}),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    return {
      ok: false,
      status: res.status,
      error: data.title || data.detail || data.message || `Platform HTTP ${res.status}`,
      platform: data,
    };
  }
  return { ok: true, status: res.status, data };
}

async function autoDetectSchemaId(opts) {
  const result = await platformFetch({
    ...opts,
    method: 'GET',
    path: '/data/foundation/schemaregistry/tenant/schemas',
    params: {
      limit: 100,
      orderby: 'title',
      property: `title==${OFFER_SCHEMA_TITLE}`,
    },
    extraHeaders: { Accept: 'application/vnd.adobe.xed-id+json' },
  });
  if (!result.ok) return { ok: false, error: result.error, schemaId: null };

  const schemas = extractItems(result.data);
  for (const s of schemas) {
    if (s.title === OFFER_SCHEMA_TITLE) {
      const schemaId = s['$id'] || s['meta:altId'] || '';
      if (schemaId) return { ok: true, schemaId, source: 'auto-detect' };
    }
  }
  return { ok: false, error: `Schema "${OFFER_SCHEMA_TITLE}" not found`, schemaId: null };
}

/**
 * Resolve offer-items x-schema-id from Firestore config or auto-detect.
 * @param {object} opts
 * @param {Function} opts.getCatalogConfig — catalogConfigStore.getCatalogConfig
 */
async function resolveCatalogSchema(opts) {
  const override = opts.schemaId != null ? String(opts.schemaId).trim() : '';
  if (override) {
    return { ok: true, schemaId: override, source: 'override' };
  }

  let record = null;
  if (typeof opts.getCatalogConfig === 'function') {
    try {
      record = await opts.getCatalogConfig(opts.sandbox);
    } catch {
      record = null;
    }
  }
  const fromStore = record && record.schemaId ? String(record.schemaId).trim() : '';
  if (fromStore) {
    return { ok: true, schemaId: fromStore, source: 'firestore', record };
  }

  if (opts.autoDetect === false) {
    return {
      ok: false,
      error: 'x-schema-id required for offer-items — set schema via GET/POST /api/catalog/config or pass schema_id',
      schemaId: null,
    };
  }

  const detected = await autoDetectSchemaId(opts);
  if (detected.ok && detected.schemaId) {
    return { ok: true, schemaId: detected.schemaId, source: 'auto-detect' };
  }
  return {
    ok: false,
    error: detected.error || 'Could not resolve offer-items schema id',
    schemaId: null,
  };
}

function resolveEntityType(raw) {
  const key = String(raw || '').trim();
  if (!key || !ENTITY_TYPES[key]) {
    return { ok: false, error: `entity_type must be one of: ${Object.keys(ENTITY_TYPES).join(', ')}` };
  }
  return { ok: true, entityType: key, config: ENTITY_TYPES[key] };
}

async function listCatalogEntities(opts) {
  const resolved = resolveEntityType(opts.entityType);
  if (!resolved.ok) return resolved;

  let limit = clampLimit(opts.limit);
  let params = { limit };
  let cursorSchemaId;
  if (opts.cursor != null) {
    const cursor = decodeCatalogCursor(opts.cursor, resolved.entityType);
    if (!cursor.ok) return { ...cursor, status: 400 };
    cursorSchemaId = cursor.schemaId;
    if (resolved.config.requiresSchema) {
      const requestedSchemaId = opts.schemaId != null ? String(opts.schemaId).trim() : '';
      if (!cursorSchemaId && !requestedSchemaId) {
        return { ok: false, status: 400, error: 'Legacy offer cursor requires an explicit schemaId; restart the scan if it is unknown.' };
      }
      if (cursorSchemaId && requestedSchemaId && cursorSchemaId !== requestedSchemaId) {
        return { ok: false, status: 400, error: 'schemaId does not match the catalog cursor.' };
      }
    }
    params = cursor.params;
    limit = Number(params.limit[0]);
  } else if (opts.params && typeof opts.params === 'object') {
    params = { ...params, ...opts.params };
  }

  /** @type {Record<string, string>} */
  const extraHeaders = {};
  let schemaMeta = null;

  if (resolved.config.requiresSchema) {
    const schema = await resolveCatalogSchema({
      sandbox: opts.sandbox,
      accessToken: opts.accessToken,
      clientId: opts.clientId,
      orgId: opts.orgId,
      schemaId: cursorSchemaId || opts.schemaId,
      autoDetect: opts.autoDetect,
      getCatalogConfig: opts.getCatalogConfig,
    });
    if (!schema.ok || !schema.schemaId) {
      return { ok: false, error: schema.error || 'Missing x-schema-id for offer-items' };
    }
    extraHeaders['x-schema-id'] = schema.schemaId;
    schemaMeta = { schemaId: schema.schemaId, source: schema.source };
  }

  const fetchResult = await platformFetch({
    sandbox: opts.sandbox,
    accessToken: opts.accessToken,
    clientId: opts.clientId,
    orgId: opts.orgId,
    method: 'GET',
    path: resolved.config.listPath,
    params,
    extraHeaders,
  });

  if (!fetchResult.ok) {
    return {
      ok: false,
      error: fetchResult.error,
      entityType: resolved.entityType,
      status: fetchResult.status,
      platform: fetchResult.platform,
    };
  }

  const source = fetchResult.data && fetchResult.data.platform_response
    ? fetchResult.data.platform_response
    : fetchResult.data;
  const embedded = source && source._embedded;
  if (!Array.isArray(source) && !Array.isArray(source && source.results)
      && !(embedded && typeof embedded === 'object' && Object.values(embedded).some(Array.isArray))) {
    return { ok: false, status: 502, entityType: resolved.entityType, error: 'DPS returned an invalid catalog page.' };
  }
  const rawItems = extractItems(fetchResult.data);
  const items = rawItems.map((item) => normalizeEntity(resolved.entityType, item));
  const nextLink = source && source._links && source._links.next;
  if (nextLink != null && (typeof nextLink.href !== 'string' || !nextLink.href)) {
    return { ok: false, status: 502, entityType: resolved.entityType, error: 'DPS returned an invalid catalog next-page link.' };
  }
  const nextHref = nextLink && nextLink.href;
  let nextCursor = null;
  if (nextHref != null) {
    const encoded = encodeCatalogCursor(resolved.entityType, nextHref, resolved.config, schemaMeta && schemaMeta.schemaId);
    if (!encoded.ok) return { ...encoded, status: 502, entityType: resolved.entityType };
    nextCursor = encoded.cursor;
  }
  const total = source && source.total != null ? Number(source.total) : NaN;

  return {
    ok: true,
    entityType: resolved.entityType,
    count: items.length,
    limit,
    ...(Number.isFinite(total) ? { total } : {}),
    hasMore: nextCursor !== null,
    nextCursor,
    schema: schemaMeta,
    items,
    ...(opts.includeRaw === true ? { rawItems } : {}),
  };
}

async function listAllCatalogEntities(opts) {
  const items = [];
  const seenCursors = new Set();
  let cursor = opts.cursor;
  let lastResult = null;
  let schemaId = opts.schemaId;
  let firstSchema = null;

  for (let page = 0; page < MAX_INTERNAL_CATALOG_PAGES; page += 1) {
    const result = await listCatalogEntities({ ...opts, schemaId, limit: MAX_LIMIT, cursor });
    if (!result.ok) return result;
    if (result.schema && !firstSchema) {
      firstSchema = result.schema;
      schemaId = result.schema.schemaId;
    }
    lastResult = result;
    items.push(...result.items);
    if (!result.nextCursor) return { ...result, schema: firstSchema, count: items.length, items };
    if (seenCursors.has(result.nextCursor)) {
      return { ok: false, status: 502, error: 'DPS repeated a catalog page cursor; the complete catalog could not be read.' };
    }
    seenCursors.add(result.nextCursor);
    cursor = result.nextCursor;
  }

  return {
    ok: false,
    status: 502,
    error: `Catalog scan exceeded ${MAX_INTERNAL_CATALOG_PAGES} pages; refusing to return a partial result.`,
    ...(lastResult ? { entityType: lastResult.entityType } : {}),
  };
}

async function getCatalogEntity(opts) {
  const resolved = resolveEntityType(opts.entityType);
  if (!resolved.ok) return resolved;

  const id = String(opts.id || '').trim();
  if (!id) return { ok: false, error: 'id is required' };

  /** @type {Record<string, string>} */
  const extraHeaders = {};
  let schemaMeta = null;

  if (resolved.config.requiresSchema) {
    const schema = await resolveCatalogSchema({
      sandbox: opts.sandbox,
      accessToken: opts.accessToken,
      clientId: opts.clientId,
      orgId: opts.orgId,
      schemaId: opts.schemaId,
      autoDetect: opts.autoDetect,
      getCatalogConfig: opts.getCatalogConfig,
    });
    if (!schema.ok || !schema.schemaId) {
      return { ok: false, error: schema.error || 'Missing x-schema-id for offer-items' };
    }
    extraHeaders['x-schema-id'] = schema.schemaId;
    schemaMeta = { schemaId: schema.schemaId, source: schema.source };
  }

  const path = `${resolved.config.singlePrefix}${encodeURIComponent(id)}`;
  const fetchResult = await platformFetch({
    sandbox: opts.sandbox,
    accessToken: opts.accessToken,
    clientId: opts.clientId,
    orgId: opts.orgId,
    method: 'GET',
    path,
    extraHeaders,
  });

  if (!fetchResult.ok) {
    return {
      ok: false,
      error: fetchResult.error,
      entityType: resolved.entityType,
      id,
      status: fetchResult.status,
      platform: fetchResult.platform,
    };
  }

  const raw = fetchResult.data;
  const item = normalizeEntity(resolved.entityType, raw);

  return {
    ok: true,
    entityType: resolved.entityType,
    id,
    schema: schemaMeta,
    item,
    raw,
  };
}

/**
 * Resolve a caller-supplied id-or-name to a real DPS id. Tries `idOrName` as a
 * literal id first; falls back to an exact case-insensitive name match against
 * the paginated catalog on either 404 (not found) or 400
 * (confirmed live: DPS rejects an id-shaped path segment containing spaces —
 * e.g. a display name — with 400, not 404, so a plain-name lookup would
 * otherwise never reach the fallback). Any other error from the direct lookup
 * (403, 500, etc.) is returned as-is — a name fallback must never mask a real
 * permissions/server error as "not found".
 * @param {object} opts — same shape as getCatalogEntity, plus opts.idOrName
 */
async function resolveEntityIdOrName(opts) {
  const idOrName = String(opts.idOrName || '').trim();
  if (!idOrName) return { ok: false, status: 400, error: 'id is required' };

  const direct = await getCatalogEntity({ ...opts, id: idOrName });
  if (direct.ok) {
    return {
      ok: true,
      id: direct.item.id || idOrName,
      name: direct.item.name,
      resolvedFrom: 'id',
      item: direct.item,
      raw: direct.raw,
      schema: direct.schema,
    };
  }
  if (direct.status !== 404 && direct.status !== 400) return direct;

  const listResult = await listAllCatalogEntities({ ...opts, limit: MAX_LIMIT });
  if (!listResult.ok) return listResult;

  const needle = idOrName.toLowerCase();
  const matches = listResult.items.filter((item) => String(item.name || '').toLowerCase() === needle);
  if (matches.length === 0) {
    return {
      ok: false,
      status: 404,
      error: `No ${opts.entityType} found with id or exact name "${idOrName}" in the catalog.`,
    };
  }
  if (matches.length > 1) {
    return {
      ok: false,
      status: 409,
      error: `Name "${idOrName}" matches ${matches.length} ${opts.entityType} — specify the exact id.`,
      matches: matches.map((m) => ({ id: m.id, name: m.name })),
    };
  }

  const byId = await getCatalogEntity({ ...opts, id: matches[0].id });
  if (!byId.ok) return byId;
  return {
    ok: true,
    id: matches[0].id,
    name: matches[0].name,
    resolvedFrom: 'name',
    item: byId.item,
    raw: byId.raw,
    schema: byId.schema,
  };
}

module.exports = {
  OFFER_SCHEMA_TITLE,
  DEFAULT_LIMIT,
  MAX_LIMIT,
  MAX_INTERNAL_CATALOG_PAGES,
  ENTITY_TYPES,
  ALLOWED_PATH_PREFIXES,
  clampLimit,
  isAllowedPath,
  extractItems,
  normalizeOfferItem,
  normalizeItemCollection,
  normalizeSelectionStrategy,
  normalizeOfferRule,
  normalizeRankingFormula,
  normalizePlacement,
  normalizeTag,
  normalizeEntity,
  resolveCatalogSchema,
  autoDetectSchemaId,
  resolveEntityIdOrName,
  listCatalogEntities,
  listAllCatalogEntities,
  getCatalogEntity,
  platformFetch,
};
