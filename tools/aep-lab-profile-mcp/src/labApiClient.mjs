/**
 * Thin HTTP client for AEP Orchestration Lab public /api/* endpoints.
 * Every call to a Lab origin carries the caller's principal auth (user MCP key or
 * validated IMS headers) via withPrincipalAuth so Lab Functions can apply sandbox grants.
 */

import { getRequestKeyId, getRequestMcpApiKey, getRequestPrincipalUid, getRequestImsAuthHeaders, getPrincipalAccess } from './requestContext.mjs';
import { buildGeneratorPostBody } from './framework/buildGeneratorPostBody.mjs';
import {
  getGenerationPrefsForPrincipal,
  reserveGenerationEmailForPrincipal,
  updateGenerationPrefsForPrincipal,
} from './generationPrefsStore.mjs';

const DEFAULT_ORIGIN = 'https://aep-orchestration-lab.web.app';

export function getLabApiOrigin() {
  return String(process.env.AEP_LAB_API_ORIGIN || DEFAULT_ORIGIN).replace(/\/$/, '');
}

export function getLabFunctionsOrigin() {
  return String(
    process.env.AEP_LAB_FUNCTIONS_ORIGIN
      || 'https://us-central1-aep-orchestration-lab.cloudfunctions.net',
  ).replace(/\/$/, '');
}

// Retried only for network failures (status 0) and these transient statuses.
const RETRYABLE_STATUSES = new Set([429, 502, 503, 504]);
// 3 retries, ~3.1s worst-case added latency — mirrors the commented
// backoff-ms arrays in functions/profileInfraFactory.js.
const DEFAULT_BACKOFF_MS = [400, 900, 1800];
const SAFE_METHODS = new Set(['GET', 'HEAD']);

function formatApiError(value) {
  if (typeof value === 'string') return value.trim();
  if (!value || typeof value !== 'object') return '';
  const message = String(value.message || value.detail || '').trim();
  const code = String(value.code || '').trim();
  const sqlState = String(value.sqlState || value.sqlstate || '').trim();
  if (!message && !code && !sqlState) return '';
  const diagnostic = [code && `code ${code}`, sqlState && `SQL state ${sqlState}`]
    .filter(Boolean)
    .join(', ');
  return [message, diagnostic ? `(${diagnostic})` : ''].filter(Boolean).join(' ');
}

function extractApiError(data, fallback) {
  const candidates = [
    data?.error,
    data?.detail,
    data?.message,
    data?.result?.error,
    data?.result?.result?.error,
  ];
  for (const candidate of candidates) {
    const message = formatApiError(candidate);
    if (message) return message;
  }
  return fallback;
}

async function attemptOnce(url, init, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch(url.toString(), { ...init, signal: controller.signal, redirect: 'manual' });
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      return {
        ok: false,
        status: response.status,
        url: url.toString(),
        error: 'Lab API returned an unexpected redirect; the request was not followed.',
        data: null,
        redirectBlocked: true,
      };
    }
    const contentType = response.headers.get('Content-Type') || '';
    let data;
    if (contentType.toLowerCase().includes('json')) {
      try {
        data = await response.json();
      } catch (err) {
        if (!(err instanceof SyntaxError)) throw err;
        return {
          ok: false,
          status: response.status,
          url: url.toString(),
          error: `Invalid JSON response (HTTP ${response.status}).`,
          data: null,
          responseBodyInvalid: true,
        };
      }
    } else {
      data = { raw: (await response.text()).slice(0, 50_000) };
    }

    if (!response.ok) {
      const detail = extractApiError(data, response.statusText || `HTTP ${response.status}`);
      return { ok: false, status: response.status, url: url.toString(), error: detail, data };
    }

    return { ok: true, status: response.status, url: url.toString(), data };
  } catch (err) {
    const msg = controller.signal.aborted ? `Lab API timeout after ${timeoutMs}ms` : String(err.message || err);
    return { ok: false, status: 0, url: url.toString(), error: msg, data: null };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * @param {string} path - e.g. /api/sandboxes
 * @param {object} [opts]
 * @param {string} [opts.method]
 * @param {Record<string, string | number | boolean | undefined | null>} [opts.query]
 * @param {unknown} [opts.body]
 * @param {number} [opts.timeoutMs]
 * @param {string} [opts.origin]
 * @param {boolean} [opts.idempotent] - allow retrying a non-GET/HEAD call (e.g. a read-only POST).
 * @param {number} [opts.retries] - set to 0 to force a single attempt regardless of method.
 * @param {number[]} [opts.retryBackoffMs] - override the default backoff schedule.
 * @param {boolean} [opts.principalAuth] - set to false to skip automatic principal auth on Lab origins.
 */
const LAB_AUTH_HEADER_NAMES = new Set(['x-aep-lab-mcp-key', 'authorization']);

function isLabOrigin(origin) {
  try {
    const target = new URL(origin).origin;
    return [getLabApiOrigin(), getLabFunctionsOrigin(), getBrandScraperCfOrigin()]
      .some((labOrigin) => new URL(labOrigin).origin === target);
  } catch {
    return false;
  }
}

/**
 * Single entry point for Lab Function caller identity: adds the current principal's
 * MCP key or validated IMS headers (via principalAuthHeaders) unless the caller
 * already supplied an explicit credential. Explicit caller headers always win.
 */
export function withPrincipalAuth(headers = {}) {
  const hasCredential = Object.keys(headers).some((name) => LAB_AUTH_HEADER_NAMES.has(name.toLowerCase()));
  return hasCredential ? headers : { ...principalAuthHeaders(), ...headers };
}

export async function labApiRequest(path, opts = {}) {
  const origin = String(opts.origin || getLabApiOrigin()).replace(/\/$/, '');
  const method = String(opts.method || 'GET').toUpperCase();
  const url = new URL(path.startsWith('/') ? path : `/${path}`, origin);
  if (url.origin !== new URL(origin).origin) {
    throw new TypeError('Lab API path must resolve to the configured origin.');
  }

  if (opts.query && typeof opts.query === 'object') {
    for (const [k, v] of Object.entries(opts.query)) {
      if (v == null || v === '') continue;
      url.searchParams.set(k, String(v));
    }
  }

  const timeoutMs = opts.timeoutMs ?? 120_000;

  const callerHeaders = opts.headers && typeof opts.headers === 'object' ? opts.headers : {};
  /** @type {RequestInit} */
  const init = {
    method,
    headers: {
      Accept: 'application/json',
      ...(opts.principalAuth !== false && isLabOrigin(origin) ? withPrincipalAuth(callerHeaders) : callerHeaders),
    },
  };

  if (opts.body !== undefined && opts.body !== null) {
    init.headers['Content-Type'] = 'application/json';
    init.body = JSON.stringify(opts.body);
  }

  // Only retry calls that are safe to repeat: GET/HEAD by default, or a
  // caller-declared idempotent POST. Mutating calls (creates/updates/deletes)
  // get exactly one attempt unless the caller explicitly opts in, so a
  // timeout never risks a double-mutation.
  const allowRetry = opts.retries !== 0 && (SAFE_METHODS.has(method) || opts.idempotent === true);
  const backoff = Array.isArray(opts.retryBackoffMs) ? opts.retryBackoffMs : DEFAULT_BACKOFF_MS;
  const maxAttempts = allowRetry ? backoff.length + 1 : 1;

  let result;
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    result = await attemptOnce(url, init, timeoutMs);
    const isLastAttempt = attempt === maxAttempts - 1;
    const isTransient = result.status === 0 || RETRYABLE_STATUSES.has(result.status);
    if (result.ok || isLastAttempt || !isTransient) break;
    console.warn(
      `[labApiClient] retrying ${method} ${url.pathname} after status ${result.status} `
        + `(attempt ${attempt + 1}/${maxAttempts}, waiting ${backoff[attempt]}ms): ${result.error}`,
    );
    await new Promise((resolve) => setTimeout(resolve, backoff[attempt]));
  }
  if (!result.ok && (result.status === 0 || result.status >= 500 || result.responseBodyInvalid || result.redirectBlocked)
    && !SAFE_METHODS.has(method) && opts.idempotent !== true) {
    result.writeOutcomeUnknown = true;
    result.error += ' The write outcome may be unknown; inspect the existing operation before retrying.';
  }
  return result;
}

export async function classifyBrandScrapeImages({ sandbox, scrape_id }) {
  return labApiRequest('/brandScraperClassify', {
    origin: getLabFunctionsOrigin(),
    method: 'POST',
    headers: principalAuthHeaders(),
    body: { sandbox, scrapeId: scrape_id },
    timeoutMs: 330_000,
  });
}

export async function listSandboxes() {
  return labApiRequest('/api/sandboxes');
}

/**
 * Trains the Gemini Brand Concierge override directly from an existing brand scrape
 * record (reuses its crawled page text + classified product images — no re-crawl,
 * no manual CSV upload). See functions/bcGeminiPrepService.js.
 * @param {object} params
 * @param {string} params.sandbox
 * @param {string} params.demo_prefix
 * @param {string} params.scrape_id
 */
export async function bcGeminiPrepTrain({ sandbox, demo_prefix, scrape_id }) {
  return labApiRequest('/api/bc-gemini-prep-train', {
    method: 'POST',
    body: { sandbox, demoPrefix: demo_prefix, scrapeId: scrape_id },
    timeoutMs: 60_000,
  });
}

/**
 * Builds a downloadable ZIP (websites.csv, products.csv, notes.txt) from a brand scrape
 * record for either the Gemini override's Train LLM drop or a direct upload into real
 * Adobe Brand Concierge's admin console. See functions/bcGeminiPrepService.js.
 * @param {object} params
 * @param {string} params.sandbox
 * @param {string} params.scrape_id
 * @param {string} [params.demo_prefix]
 */
export async function bcGeminiPrepExport({ sandbox, scrape_id, demo_prefix }) {
  return labApiRequest('/api/bc-gemini-prep-export', {
    method: 'POST',
    body: { sandbox, scrapeId: scrape_id, demoPrefix: demo_prefix },
    timeoutMs: 60_000,
  });
}

/**
 * @param {object} params
 * @param {string} params.sandbox
 * @param {boolean} [params.refresh]
 */
export async function profileInfraStatusAll({ sandbox, refresh = false }) {
  return labApiRequest('/api/profile-infra/status-all', {
    query: {
      sandbox,
      ...(refresh ? { refresh: '1' } : {}),
    },
    timeoutMs: 180_000,
  });
}

/**
 * @param {object} params
 */
export async function generateProfile(params) {
  const body = {
    email: params.email,
    industry: params.industry,
    sandbox: params.sandbox,
  };
  if (params.attributes && typeof params.attributes === 'object') {
    body.attributes = params.attributes;
  }
  if (params.append_if_existing != null) {
    body.appendIfExisting = params.append_if_existing;
  }
  if (params.test_profile != null) {
    body.testProfile = params.test_profile;
  }
  if (params.issue_append_token === true) {
    body.issueAppendToken = true;
  }
  if (params.append_token) {
    body.appendToken = params.append_token;
  }
  return labApiRequest('/api/profile/generate', {
    method: 'POST',
    body,
    headers: params.correlation_id ? { 'x-aep-lab-correlation-id': params.correlation_id } : {},
    timeoutMs: 120_000,
  });
}

/**
 * @param {object} params
 */
export async function lookupProfile(params) {
  // Hosting caches an initial UPS 404 for ten minutes, hiding subsequent ingestion.
  return labApiRequest('/profileTableProxy', {
    origin: getLabFunctionsOrigin(),
    query: {
      sandbox: params.sandbox,
      namespace: params.namespace,
      identifier: params.identifier,
    },
    timeoutMs: params.timeoutMs ?? 120_000,
    retries: params.retries,
  });
}

export async function getAttributeOwnership() {
  return labApiRequest('/api/profile/attribute-ownership', {
    timeoutMs: 30_000,
  });
}

/**
 * @param {object} params
 * @param {string} params.industry
 * @param {object} params.body
 */
export async function updateProfile({ industry, body }) {
  const industryKey = String(industry || 'generic').trim().toLowerCase();
  return labApiRequest(`/api/profile/update`, {
    method: 'POST',
    query: { industry: industryKey },
    body,
    timeoutMs: 120_000,
  });
}

/**
 * @param {object} params
 */
export async function getProfileEvents(params) {
  return labApiRequest('/api/profile/events', {
    query: {
      sandbox: params.sandbox,
      namespace: params.namespace,
      identifier: params.identifier,
    },
    timeoutMs: 120_000,
  });
}

/**
 * @param {object} params
 */
export async function getProfileConsent(params) {
  return labApiRequest('/api/profile/consent', {
    query: {
      sandbox: params.sandbox,
      namespace: params.namespace,
      identifier: params.identifier,
    },
    timeoutMs: 120_000,
  });
}

/**
 * @param {object} params
 */
export async function getProfileAudiences(params) {
  return labApiRequest('/api/profile/audiences', {
    query: {
      sandbox: params.sandbox,
      namespace: params.namespace,
      identifier: params.identifier,
    },
    timeoutMs: 120_000,
  });
}

/**
 * GET /api/{industry}-profile-connection?sandbox=
 * @param {object} params
 * @param {string} params.path - e.g. /api/travel-profile-connection
 * @param {string} params.sandbox
 */
export async function getProfileConnection({ path, sandbox, timeoutMs = 60_000, retries }) {
  return labApiRequest(path, {
    query: { sandbox },
    timeoutMs,
    retries,
  });
}

/**
 * POST /api/{industry-route-prefix}-infra/step
 * @param {object} params
 * @param {string} params.routePrefix - e.g. travel-profile
 * @param {string} params.sandbox
 * @param {string} params.step
 */
export async function provisionProfileInfraStep({ routePrefix, sandbox, step }) {
  return labApiRequest(`/api/${routePrefix}-infra/step`, {
    method: 'POST',
    query: { sandbox },
    body: { step },
    timeoutMs: 300_000,
  });
}

/**
 * POST /api/{industry-route-prefix}-infra/enable-profile
 * @param {object} params
 * @param {string} params.routePrefix
 * @param {string} params.sandbox
 */
export async function enableProfileInfra({ routePrefix, sandbox }) {
  return labApiRequest(`/api/${routePrefix}-infra/enable-profile`, {
    method: 'POST',
    query: { sandbox },
    body: {},
    timeoutMs: 300_000,
  });
}

/**
 * GET /api/events/generator-targets?sandbox=
 * @param {object} params
 * @param {string} params.sandbox
 */
export async function listEventTargets({ sandbox }) {
  return labApiRequest('/api/events/generator-targets', {
    query: { sandbox },
    timeoutMs: 60_000,
  });
}

/**
 * POST body for setupEventInfra — exported for unit tests.
 * @param {object} params
 * @param {string} params.schemaTitle
 * @param {string} params.datasetName
 */
export function buildSetupEventInfraPostBody({ schemaTitle, datasetName }) {
  return {
    step: 'setupEventInfra',
    schemaTitle,
    datasetName,
  };
}

/**
 * POST /api/events/infra/step — setupEventInfra (schema + field groups + dataset).
 * @param {object} params
 * @param {string} params.sandbox
 * @param {string} params.schemaTitle
 * @param {string} params.datasetName
 */
export async function setupEventInfra({ sandbox, schemaTitle, datasetName, enableForProfile = false }) {
  return labApiRequest('/api/events/infra/step', {
    method: 'POST',
    query: { sandbox },
    body: {
      ...buildSetupEventInfraPostBody({ schemaTitle, datasetName }),
      ...(enableForProfile ? { enable_for_profile: true } : {}),
    },
    timeoutMs: 300_000,
  });
}

/**
 * POST /api/events/infra/step — enableForProfile (union + dataset Profile tags).
 * @param {object} params
 * @param {string} params.sandbox
 * @param {string} [params.schemaTitle]
 * @param {string} [params.schemaId]
 * @param {string} [params.datasetName]
 * @param {string} [params.datasetId]
 */
export async function enableEventProfileInfra({ sandbox, schemaTitle, schemaId, datasetName, datasetId }) {
  return labApiRequest('/api/events/infra/step', {
    method: 'POST',
    query: { sandbox },
    body: {
      step: 'enableForProfile',
      ...(schemaTitle ? { schemaTitle } : {}),
      ...(schemaId ? { schemaId } : {}),
      ...(datasetName ? { datasetName } : {}),
      ...(datasetId ? { datasetId } : {}),
    },
    timeoutMs: 300_000,
  });
}

/**
 * GET /api/events/config?sandbox=
 * @param {object} params
 * @param {string} params.sandbox
 */
export async function getEventConfig({ sandbox }) {
  return labApiRequest('/api/events/config', {
    query: { sandbox },
    timeoutMs: 60_000,
  });
}

/**
 * Runs a bounded, parameterized AEP Query Service aggregation for geo hotspots.
 * Firebase owns IMS credentials; the MCP only calls the purpose-built aggregate endpoint.
 */
export function getAudienceGeoHotspots(params) {
  const key = String(process.env.AEP_LAB_COMMERCE_INTERNAL_KEY || '').trim();
  return labApiRequest('/api/geo-hotspots', {
    method: 'POST',
    headers: {
      ...(key ? { 'X-AEP-Lab-Mcp-Key': key } : {}),
      'X-AEP-Lab-Principal-Id': getRequestKeyId(),
    },
    body: {
      sandbox: params.sandbox,
      center: params.center,
      radius_km: params.radius_km,
      window_hours: params.window_hours,
      interest: params.interest,
      cell_km: params.cell_km,
    },
    timeoutMs: 120_000,
    retries: 0,
  });
}

/**
 * POST /api/events/generator — Event Generator (mirrors Profile Viewer Event tool).
 * @param {object} params
 */
export async function sendProfileEvent(params) {
  const body = buildGeneratorPostBody(params);
  return labApiRequest('/api/events/generator', {
    method: 'POST',
    body,
    timeoutMs: 120_000,
  });
}

/**
 * POST /api/events/edge — direct Edge interact send (advanced).
 * @param {object} params
 */
export async function sendEdgeEvent(params) {
  /** @type {Record<string, unknown>} */
  const body = { datastreamId: params.datastream_id };
  if (params.raw_payload && typeof params.raw_payload === 'object') {
    body.rawPayload = params.raw_payload;
  } else {
    if (params.email) body.email = params.email;
    if (params.ecid) body.ecid = params.ecid;
    if (params.event_type) body.eventType = params.event_type;
    if (params.view_name) body.viewName = params.view_name;
    if (params.view_url) body.viewUrl = params.view_url;
    if (params.channel) body.channel = params.channel;
    if (params.orchestration_event_id) body.orchestrationEventID = params.orchestration_event_id;
    if (params.event_id) body.eventID = params.event_id;
    if (params.timestamp) body.timestamp = params.timestamp;
    if (params.public && typeof params.public === 'object') body.public = params.public;
  }
  return labApiRequest('/api/events/edge', {
    method: 'POST',
    body,
    timeoutMs: 120_000,
  });
}

/**
 * GET /api/decision-lab/config?sandbox=
 * @param {object} params
 * @param {string} params.sandbox
 */
export async function getDecisionLabConfig({ sandbox }) {
  return labApiRequest('/api/decision-lab/config', {
    query: { sandbox },
    timeoutMs: 60_000,
  });
}

/**
 * GET /api/catalog/config?sandbox=
 * @param {object} params
 * @param {string} params.sandbox
 */
export async function getCatalogConfig({ sandbox }) {
  return labApiRequest('/api/catalog/config', {
    query: { sandbox },
    timeoutMs: 60_000,
  });
}

/**
 * POST /api/decisioning/edge-evaluate
 * @param {object} params
 */
export async function decisioningEdgeEvaluate(params) {
  /** @type {Record<string, unknown>} */
  const body = { sandbox: params.sandbox };
  if (params.email) body.email = params.email;
  if (params.ecid) body.ecid = params.ecid;
  if (params.namespace) body.namespace = params.namespace;
  if (params.mode) body.mode = params.mode;
  if (params.datastream_id) body.datastreamId = params.datastream_id;
  if (params.target_page_url) body.targetPageUrl = params.target_page_url;
  if (params.view_url) body.viewUrl = params.view_url;
  if (params.view_name) body.viewName = params.view_name;
  if (Array.isArray(params.decision_scopes)) body.decisionScopes = params.decision_scopes;
  return labApiRequest('/api/decisioning/edge-evaluate', {
    method: 'POST',
    body,
    timeoutMs: 120_000,
  });
}

/**
 * GET /api/decisioning/treatment-name?id=
 * @param {object} params
 * @param {string} params.sandbox
 * @param {string} params.id
 */
export async function resolveDecisioningTreatmentName({ sandbox, id }) {
  return labApiRequest('/api/decisioning/treatment-name', {
    query: { sandbox, id },
    timeoutMs: 60_000,
  });
}

/**
 * POST /api/decisioning/explain
 * @param {object} params
 */
export async function explainDecisionResponse(params) {
  return labApiRequest('/api/decisioning/explain', {
    method: 'POST',
    body: {
      sandbox: params.sandbox,
      propositions: params.propositions,
      placements: params.placements,
      evaluateContext: params.evaluate_context,
      mode: params.mode,
      surfaces: params.surfaces,
      decisionScopes: params.decision_scopes,
      datastreamId: params.datastream_id,
      identityMap: params.identity_map,
    },
    timeoutMs: 120_000,
  });
}

/**
 * POST /api/decisioning/catalog/list
 * @param {object} params
 */
export async function decisioningCatalogList(params) {
  return labApiRequest('/api/decisioning/catalog/list', {
    method: 'POST',
    body: {
      sandbox: params.sandbox,
      entityType: params.entity_type,
      limit: params.limit,
      cursor: params.cursor,
      schemaId: params.schema_id,
      autoDetect: params.auto_detect,
    },
    timeoutMs: 120_000,
  });
}

/**
 * POST /api/decisioning/catalog/get
 * @param {object} params
 */
export async function decisioningCatalogGet(params) {
  return labApiRequest('/api/decisioning/catalog/get', {
    method: 'POST',
    body: {
      sandbox: params.sandbox,
      entityType: params.entity_type,
      id: params.id,
      schemaId: params.schema_id,
      autoDetect: params.auto_detect,
    },
    timeoutMs: 120_000,
  });
}

/**
 * GET /api/decisioning/catalog/schema?sandbox=
 * @param {object} params
 */
export async function decisioningCatalogSchema(params) {
  return labApiRequest('/api/decisioning/catalog/schema', {
    query: {
      sandbox: params.sandbox,
      auto_detect: params.auto_detect === false ? 'false' : undefined,
    },
    timeoutMs: 60_000,
  });
}

/**
 * POST /api/decisioning/catalog/assess
 * @param {object} params
 */
export async function decisioningCatalogAssess(params) {
  return labApiRequest('/api/decisioning/catalog/assess', {
    method: 'POST',
    body: {
      sandbox: params.sandbox,
      schemaId: params.schema_id,
      autoDetect: params.auto_detect,
    },
    timeoutMs: 120_000,
  });
}

/**
 * POST /api/decisioning/catalog/change-preview
 * @param {object} params
 */
export async function decisioningCatalogChangePreview(params) {
  return labApiRequest('/api/decisioning/catalog/change-preview', {
    method: 'POST',
    body: {
      entityType: params.entity_type,
      action: params.action,
      id: params.id,
      item: params.item,
      patches: params.patches,
    },
    timeoutMs: 60_000,
  });
}

/**
 * POST /api/decisioning/catalog/change-apply
 * @param {object} params
 */
export async function decisioningCatalogChangeApply(params) {
  return labApiRequest('/api/decisioning/catalog/change-apply', {
    method: 'POST',
    body: {
      sandbox: params.sandbox,
      entityType: params.entity_type,
      action: params.action,
      id: params.id,
      item: params.item,
      patches: params.patches,
      schemaId: params.schema_id,
      autoDetect: params.auto_detect,
      preflight_id: params.preflight_id,
      confirmation: params.confirmation,
    },
    timeoutMs: 120_000,
  });
}

/**
 * POST /api/decisioning/catalog/delete-audit
 * @param {object} params
 */
export async function decisioningCatalogDeleteAudit(params) {
  return labApiRequest('/api/decisioning/catalog/delete-audit', {
    method: 'POST',
    body: {
      sandbox: params.sandbox,
      entityType: params.entity_type,
      id: params.id,
      schemaId: params.schema_id,
      autoDetect: params.auto_detect,
    },
    timeoutMs: 120_000,
  });
}

/**
 * POST /api/decisioning/catalog/delete-apply
 * @param {object} params
 */
export async function decisioningCatalogDeleteApply(params) {
  return labApiRequest('/api/decisioning/catalog/delete-apply', {
    method: 'POST',
    body: {
      sandbox: params.sandbox,
      entityType: params.entity_type,
      id: params.id,
      expected_name: params.expected_name,
      schemaId: params.schema_id,
      autoDetect: params.auto_detect,
      preflight_id: params.preflight_id,
      confirmation: params.confirmation,
    },
    timeoutMs: 120_000,
  });
}

/**
 * POST /api/decisioning/schema/extend-preview
 * @param {object} params
 */
export async function decisioningSchemaExtendPreview(params) {
  return labApiRequest('/api/decisioning/schema/extend-preview', {
    method: 'POST',
    body: {
      sandbox: params.sandbox,
      schemaId: params.schema_id,
      fieldGroupId: params.field_group_id,
      fields: params.fields,
    },
    timeoutMs: 60_000,
  });
}

/**
 * POST /api/decisioning/schema/extend-apply
 * @param {object} params
 */
export async function decisioningSchemaExtendApply(params) {
  return labApiRequest('/api/decisioning/schema/extend-apply', {
    method: 'POST',
    body: {
      sandbox: params.sandbox,
      schemaId: params.schema_id,
      fieldGroupId: params.field_group_id,
      fields: params.fields,
      preview_hash: params.preview_hash,
      confirmed: params.confirmed,
    },
    timeoutMs: 60_000,
  });
}

/**
 * POST /api/decisioning/tags/bulk-preview
 * @param {object} params
 */
export async function decisioningTagBulkPreview(params) {
  return labApiRequest('/api/decisioning/tags/bulk-preview', {
    method: 'POST',
    body: {
      sandbox: params.sandbox,
      action: params.action,
      tags: params.tags,
      offerSelector: params.offer_selector,
      schemaId: params.schema_id,
      autoDetect: params.auto_detect,
    },
    timeoutMs: 120_000,
  });
}

/**
 * POST /api/decisioning/tags/bulk-apply — verifies the cached preview plan and returns it (no per-item write yet).
 * @param {object} params
 */
export async function decisioningTagBulkApply(params) {
  return labApiRequest('/api/decisioning/tags/bulk-apply', {
    method: 'POST',
    body: {
      sandbox: params.sandbox,
      preview_hash: params.preview_hash,
      confirmed: params.confirmed,
    },
    timeoutMs: 60_000,
  });
}

/**
 * POST /api/decisioning/tags/apply-one — single offer-item itemTags PATCH.
 * @param {object} params
 */
export async function decisioningTagApplyOne(params) {
  return labApiRequest('/api/decisioning/tags/apply-one', {
    method: 'POST',
    body: {
      sandbox: params.sandbox,
      action: params.action,
      tags: params.tags,
      offer_id: params.offer_id,
      schemaId: params.schema_id,
      autoDetect: params.auto_detect,
    },
    timeoutMs: 120_000,
  });
}

/** Read-only AEP audience inventory; requires a user key or validated IMS enrollment. */
export async function audienceList(params) {
  return labApiRequest('/api/audience-management', {
    query: {
      sandbox: params.sandbox,
      name: params.name,
      start: params.start,
      limit: params.limit,
      include_inactive: params.include_inactive === false ? 'false' : 'true',
    },
    headers: principalAuthHeaders(),
    timeoutMs: 120_000,
  });
}

/** Required read-only review immediately before an audience delete. */
export async function audienceAudit({ sandbox, audience_id }) {
  return labApiRequest('/api/audience-management', {
    query: { sandbox, audience_id },
    headers: principalAuthHeaders(),
    timeoutMs: 120_000,
  });
}

/** Delete one exact, explicitly confirmed audience. */
export async function audienceDelete({ sandbox, audience_id, expected_name, confirmed }) {
  return labApiRequest('/api/audience-management', {
    method: 'DELETE',
    headers: principalAuthHeaders(),
    body: { sandbox, audience_id, expected_name, confirmed },
    timeoutMs: 120_000,
  });
}

export async function platformAssetList({ sandbox, resource_type, name }) {
  return labApiRequest('/platformCleanupProxy', {
    origin: getLabFunctionsOrigin(),
    query: { sandbox, resource_type, name },
    headers: principalAuthHeaders(),
    retries: 0,
    timeoutMs: 330_000,
  });
}

export async function platformAssetAudit({ sandbox, resource_type, resource_id }) {
  return labApiRequest('/platformCleanupProxy', {
    origin: getLabFunctionsOrigin(),
    query: { sandbox, resource_type, resource_id },
    headers: principalAuthHeaders(),
    retries: 0,
    timeoutMs: 330_000,
  });
}

export async function platformAssetDelete(params) {
  return labApiRequest('/platformCleanupProxy', {
    origin: getLabFunctionsOrigin(),
    method: 'DELETE',
    headers: principalAuthHeaders(),
    body: params,
    retries: 0,
    timeoutMs: 330_000,
  });
}

async function platformCleanupBatchRequest(body) {
  return labApiRequest('/platformCleanupProxy', {
    origin: getLabFunctionsOrigin(),
    method: 'POST',
    headers: principalAuthHeaders(),
    body,
    retries: 0,
    timeoutMs: 330_000,
  });
}

export async function platformCleanupInventory({ sandbox, targets }) {
  return platformCleanupBatchRequest({ operation: 'inventory', sandbox, targets });
}

export async function platformCleanupPlan({ sandbox, targets }) {
  return platformCleanupBatchRequest({ operation: 'plan', sandbox, targets });
}

export async function platformCleanupApply({
  sandbox, plan_id, manifest_digest, expected_count, confirmed, usage_cleared, non_atomic_delete_acknowledged,
}) {
  return platformCleanupBatchRequest({
    operation: 'apply', sandbox, plan_id, manifest_digest, expected_count, confirmed, usage_cleared, non_atomic_delete_acknowledged,
  });
}

export async function platformCleanupVerify({ sandbox, plan_id }) {
  return platformCleanupBatchRequest({ operation: 'verify', sandbox, plan_id });
}

export async function platformFlowDisablePlan({ sandbox, flow_ids }) {
  return platformCleanupBatchRequest({
    operation: 'flow_disable_plan', sandbox,
    targets: flow_ids.map((resource_id) => ({ resource_type: 'flow', resource_id })),
  });
}

export async function platformFlowDisableApply({
  sandbox, plan_id, manifest_digest, expected_count, confirmed, usage_cleared, ingestion_pause_acknowledged,
}) {
  const result = await platformCleanupBatchRequest({
    operation: 'flow_disable_apply', sandbox, plan_id, manifest_digest, expected_count,
    confirmed, usage_cleared, ingestion_pause_acknowledged,
  });
  if (result.ok && (result.data?.ok !== true || result.data?.status !== 'succeeded')) {
    return {
      ...result, ok: false,
      error: 'Disable is not verified cleanup-ready. Inspect the execution and use cleanup verify without replaying.',
    };
  }
  return result;
}

/** Read-only AJO journey or campaign inventory; scoped by user key or IMS enrollment. */
export async function ajoAssetList({ sandbox, asset_type, name, start, limit }) {
  return labApiRequest('/api/ajo-cleanup', {
    query: { sandbox, asset_type, name, start, limit },
    headers: principalAuthHeaders(),
    timeoutMs: 120_000,
  });
}

/** Required exact-ID review before deleting one AJO journey or campaign. */
export async function ajoAssetAudit({ sandbox, asset_type, asset_id }) {
  return labApiRequest('/api/ajo-cleanup', {
    query: { sandbox, asset_type, asset_id },
    headers: principalAuthHeaders(),
    timeoutMs: 120_000,
  });
}

/** Delete one exact, explicitly confirmed and lifecycle-eligible AJO asset. */
export async function ajoAssetDelete({ sandbox, asset_type, asset_id, expected_name, expected_status, confirmed }) {
  return labApiRequest('/api/ajo-cleanup', {
    method: 'DELETE',
    headers: principalAuthHeaders(),
    body: { sandbox, asset_type, asset_id, expected_name, expected_status, confirmed },
    timeoutMs: 120_000,
  });
}

/** Scoped GET-only Loyalty reads; credentials remain on the backend. */
export function ajoLoyaltyRead(params) {
  return labApiRequest('/aepProxy/api/ajo-loyalty', {
    origin: getLabFunctionsOrigin(),
    query: params,
    headers: principalAuthHeaders(),
    retries: 0,
    timeoutMs: 120_000,
  });
}

/** Read the Orchestrated Campaign extension status for rel_ datasets. */
export async function ajoOcDatasetStatus({ sandbox, dataset_ids, name_prefix }) {
  return labApiRequest('/ajoOcDatasetProxy', {
    origin: getLabFunctionsOrigin(),
    query: { action: 'status', sandbox, dataset_ids: dataset_ids?.join(','), name_prefix },
    headers: principalAuthHeaders(),
    timeoutMs: 330_000,
  });
}

/** Run Adobe's read-only Orchestrated Campaign dataset eligibility validation. */
export async function ajoOcDatasetValidate({ sandbox, dataset_ids, name_prefix }) {
  return labApiRequest('/ajoOcDatasetProxy', {
    origin: getLabFunctionsOrigin(),
    query: { action: 'validate', sandbox, dataset_ids: dataset_ids?.join(','), name_prefix },
    headers: principalAuthHeaders(),
    timeoutMs: 330_000,
  });
}

/** Create a principal-scoped preview ticket; no Adobe mutation is performed. */
export async function ajoOcDatasetPreview(params) {
  return labApiRequest('/ajoOcDatasetProxy', {
    origin: getLabFunctionsOrigin(),
    method: 'POST',
    headers: principalAuthHeaders(),
    body: { ...params, action: 'preview' },
    retries: 0,
    timeoutMs: 330_000,
  });
}

/** Submit the single-use preview's datasets serially; never retry an ambiguous submission. */
export async function ajoOcDatasetApply(params) {
  return labApiRequest('/ajoOcDatasetProxy', {
    origin: getLabFunctionsOrigin(),
    method: 'POST',
    headers: principalAuthHeaders(),
    body: { ...params, action: 'apply' },
    retries: 0,
    timeoutMs: 330_000,
  });
}

/** Read stored Adobe enablement job status for this principal and sandbox. */
export async function ajoOcDatasetJobStatus({ sandbox, batch_job_id, job_ids }) {
  return labApiRequest('/ajoOcDatasetProxy', {
    origin: getLabFunctionsOrigin(),
    query: { action: 'job_status', sandbox, batch_job_id, job_ids: job_ids?.join(',') },
    headers: principalAuthHeaders(),
    timeoutMs: 330_000,
  });
}

/** Scoped AJO Web channel configuration reads and guarded draft creation. */
export async function ajoChannelConfig(action, params) {
  const isPost = action === 'preview' || action === 'apply';
  return labApiRequest('/ajoChannelConfigProxy', {
    origin: getLabFunctionsOrigin(),
    ...(isPost ? { method: 'POST', body: { ...params, action } } : { query: { ...params, action } }),
    headers: principalAuthHeaders(),
    retries: 0,
    timeoutMs: 150_000,
  });
}

export async function demoSetup(action, params) {
  const isPost = ['save', 'preview', 'apply'].includes(action);
  return labApiRequest('/demoSetupProxy', {
    origin: getLabFunctionsOrigin(),
    ...(isPost ? { method: 'POST', body: { ...params, action } } : { query: { ...params, action } }),
    headers: principalAuthHeaders(), retries: 0, timeoutMs: 150_000,
  });
}

export async function ajoCampaignDraft(action, params) {
  const isPost = action === 'preview' || action === 'apply';
  return labApiRequest('/ajoCampaignDraftProxy', {
    origin: getLabFunctionsOrigin(),
    ...(isPost ? { method: 'POST', body: { ...params, action } } : { query: { ...params, action } }),
    headers: principalAuthHeaders(), retries: 0, timeoutMs: 150_000,
  });
}

export async function ajoCampaignAttachment(action, params) {
  const isPost = action === 'preview' || action === 'apply';
  return labApiRequest('/ajoCampaignAttachmentProxy', {
    origin: getLabFunctionsOrigin(),
    ...(isPost ? { method: 'POST', body: { ...params, action } } : { query: { ...params, action } }),
    headers: principalAuthHeaders(), retries: 0, timeoutMs: 150_000,
  });
}

function generationPrefsAuthHeaders() {
  const ims = getRequestImsAuthHeaders();
  if (ims) return ims;
  const key = getRequestMcpApiKey();
  return key ? { 'X-AEP-Lab-Mcp-Key': key } : {};
}

function ingestionDiagnosticsRead(action, params) {
  return labApiRequest('/aepIngestionDiagnosticsProxy', {
    origin: getLabFunctionsOrigin(),
    query: { ...params, action },
    headers: principalAuthHeaders(),
    retries: 0,
    timeoutMs: 330_000,
  });
}

export function aepBatchDiagnose(params) {
  return ingestionDiagnosticsRead('batch_diagnose', params);
}

export function aepFlowRunStatus(params) {
  return ingestionDiagnosticsRead('flow_run_status', params);
}

export function profileSeedScheduleDiagnose(params) {
  return ingestionDiagnosticsRead('profile_seed_schedule_diagnose', params);
}

function profileSeedScheduleRecovery(action, params) {
  return labApiRequest('/aepIngestionDiagnosticsProxy', {
    origin: getLabFunctionsOrigin(),
    method: 'POST',
    body: { ...params, action },
    headers: principalAuthHeaders(),
    retries: 0,
    timeoutMs: 330_000,
  });
}

export function profileSeedScheduleSkipPreview(params) {
  return profileSeedScheduleRecovery('profile_seed_schedule_skip_preview', params);
}

export function profileSeedScheduleSkipApply(params) {
  return profileSeedScheduleRecovery('profile_seed_schedule_skip_apply', params);
}

export function principalAuthHeaders() {
  const ims = getRequestImsAuthHeaders();
  if (!ims) return generationPrefsAuthHeaders();
  // Workspace/Commerce tools have no sandbox argument; use an enrolled scope,
  // independently revalidated by Firebase. Explicit body/query scopes win.
  const sandbox = getPrincipalAccess()?.allowedSandboxes?.[0];
  return { ...ims, ...(sandbox ? { 'x-sandbox-name': sandbox } : {}) };
}

export function demoAuthHeaders() {
  return principalAuthHeaders();
}

const ADOBE_CAPABILITIES_API_BASE = '/api/adobe-capabilities';

export function adobeCapabilityCatalog({ sandbox } = {}) {
  return labApiRequest(ADOBE_CAPABILITIES_API_BASE, {
    query: { action: 'catalog', sandbox }, headers: principalAuthHeaders(), timeoutMs: 60_000,
  });
}

export function ajoSuppressionAddresses({ sandbox, type, limit } = {}) {
  return labApiRequest(ADOBE_CAPABILITIES_API_BASE, {
    query: { action: 'ajo_addresses', sandbox, type, limit }, headers: principalAuthHeaders(), timeoutMs: 60_000,
  });
}

export function genstudioExperienceList({ sandbox, limit, cursor, channel, language } = {}) {
  return labApiRequest(ADOBE_CAPABILITIES_API_BASE, {
    query: { action: 'genstudio_experiences', sandbox, limit, cursor, channel, language },
    headers: principalAuthHeaders(), timeoutMs: 60_000,
  });
}

const MEASUREMENT_QUALITY_API_BASE = '/api/measurement-quality';

function measurementQualityRead(action, query = {}) {
  return labApiRequest(MEASUREMENT_QUALITY_API_BASE, {
    query: { action, ...query },
    headers: principalAuthHeaders(),
    timeoutMs: 120_000,
  });
}

export function assuranceSessionList({ sandbox, limit } = {}) {
  return measurementQualityRead('assurance_sessions', { sandbox, limit });
}

export function assuranceEventInspect({ sandbox, session_uuid, page, limit } = {}) {
  return measurementQualityRead('assurance_events', { sandbox, session_uuid, page, limit });
}

export function launchPropertyAudit({ sandbox, property_id, limit } = {}) {
  return measurementQualityRead('launch_property_audit', { sandbox, property_id, limit });
}

export function launchEnvironmentList({ sandbox, property_id } = {}) {
  return measurementQualityRead('launch_environments', { sandbox, property_id });
}

export function statusIncidentCorrelate({ sandbox, from, to, product_ids, keywords, limit } = {}) {
  return measurementQualityRead('status_incidents', {
    sandbox,
    from,
    to,
    product_ids: Array.isArray(product_ids) ? product_ids.join(',') : undefined,
    keywords: Array.isArray(keywords) ? keywords.join(',') : undefined,
    limit,
  });
}

const COMMERCE_API_BASE = '/api/commerce-prep';

function commerceRead(action, query = {}) {
  return labApiRequest(COMMERCE_API_BASE, {
    query: { action, ...query },
    headers: commerceInternalAuthHeaders(),
    timeoutMs: 120_000,
  });
}

export function commerceAccessInfo({ store }) {
  return commerceRead('access', { store });
}

export function commerceCapabilities() {
  return commerceRead('capabilities');
}

export function commerceStoreConfigs({ store }) {
  return commerceRead('stores', { store });
}

export function commerceCatalogSummary({ store, category_depth }) {
  return commerceRead('catalog_summary', { store, categoryDepth: category_depth });
}

export function commerceProductSearch({ term, field, page, page_size, store }) {
  return commerceRead('product_search', { term, field, page, pageSize: page_size, store });
}

export function commerceProductGet({ sku, store }) {
  return commerceRead('product_get', { sku, store });
}

export function commerceCategoryTree({ depth, root_category_id, store }) {
  return commerceRead('categories', { depth, rootCategoryId: root_category_id, store });
}

export function commerceInventoryStatus({ sku, store }) {
  return commerceRead('inventory', { sku, store });
}

export function commerceProductAttributes({ page, page_size, store }) {
  return commerceRead('product_attributes', { page, pageSize: page_size, store });
}

export function commerceInventorySources({ page, page_size, store }) {
  return commerceRead('inventory_sources', { page, pageSize: page_size, store });
}

export function commerceProductMedia({ sku, store }) {
  return commerceRead('product_media', { sku, store });
}

export function commerceCategoryProducts({ category_id, store }) {
  return commerceRead('category_products', { categoryId: category_id, store });
}

function commercePost(action, body, { idempotent = false } = {}) {
  return labApiRequest(COMMERCE_API_BASE, {
    method: 'POST', query: { action }, body,
    headers: commerceInternalAuthHeaders(), timeoutMs: 120_000, idempotent,
  });
}

export function commerceGraphqlSchema({ store }) {
  return commercePost('graphql_schema', { store }, { idempotent: true });
}

export function commerceAdminChangePreview(params) {
  return commercePost('admin_change_preview', params, { idempotent: true });
}

export function commerceAdminChangeApply(params) {
  return commercePost('admin_change_apply', params);
}

export function commerceAdminDeleteAudit(params) {
  return commercePost('admin_delete_audit', params, { idempotent: true });
}

export function commerceAdminDeleteApply(params) {
  return commercePost('admin_delete_apply', params);
}

export function commerceGraphqlQuery({ query, variables, store }) {
  return labApiRequest(COMMERCE_API_BASE, {
    method: 'POST',
    query: { action: 'graphql' },
    body: { query, variables, store },
    headers: commerceInternalAuthHeaders(),
    timeoutMs: 120_000,
    idempotent: true,
  });
}

function commerceInternalAuthHeaders() {
  if (getRequestImsAuthHeaders()) return principalAuthHeaders();
  const userKey = getRequestMcpApiKey();
  const key = userKey || String(process.env.AEP_LAB_COMMERCE_INTERNAL_KEY || '').trim();
  return key ? {
    'X-AEP-Lab-Mcp-Key': key,
    'X-AEP-Lab-Principal-Id': getRequestKeyId(),
  } : {};
}

const COMMERCE_OPTIMIZER_API_BASE = '/api/commerce-optimizer-prep';

function commerceOptimizerInternalAuthHeaders() {
  if (getRequestImsAuthHeaders()) return principalAuthHeaders();
  const userKey = getRequestMcpApiKey();
  const key = userKey || String(process.env.AEP_LAB_COMMERCE_OPTIMIZER_INTERNAL_KEY || '').trim();
  return key ? {
    'X-AEP-Lab-Mcp-Key': key,
    'X-AEP-Lab-Principal-Id': getRequestKeyId(),
  } : {};
}

export function commerceOptimizerAccessInfo() {
  return labApiRequest(COMMERCE_OPTIMIZER_API_BASE, {
    query: { action: 'access' }, headers: commerceOptimizerInternalAuthHeaders(), timeoutMs: 120_000,
  });
}

export function commerceOptimizerCapabilities() {
  return labApiRequest(COMMERCE_OPTIMIZER_API_BASE, {
    query: { action: 'capabilities' }, headers: commerceOptimizerInternalAuthHeaders(), timeoutMs: 120_000,
  });
}

export function commerceOptimizerQuery(action, params = {}) {
  const mutating = action === 'ingestion_change_apply' || action === 'ingestion_delete_apply';
  return labApiRequest(COMMERCE_OPTIMIZER_API_BASE, {
    method: 'POST',
    query: { action },
    body: params,
    headers: commerceOptimizerInternalAuthHeaders(),
    timeoutMs: 120_000,
    idempotent: !mutating,
  });
}

const PDF_API_BASE = '/api/pdf-personalisation';

export async function pdfDraftList({ sandbox }) {
  return labApiRequest(`${PDF_API_BASE}/templates`, {
    query: { sandbox }, headers: generationPrefsAuthHeaders(), timeoutMs: 60_000,
  });
}

export async function pdfDraftGet({ sandbox, template_id }) {
  return labApiRequest(`${PDF_API_BASE}/templates/${encodeURIComponent(template_id)}`, {
    query: { sandbox }, headers: generationPrefsAuthHeaders(), timeoutMs: 60_000,
  });
}

export async function pdfDraftSave(params) {
  return labApiRequest(`${PDF_API_BASE}/templates`, {
    method: 'POST', headers: generationPrefsAuthHeaders(), timeoutMs: 60_000,
    body: {
      sandbox: params.sandbox,
      name: params.name,
      htmlTemplate: params.html_template,
      defaultData: params.default_data || {},
      sourceFileName: params.source_file_name,
    },
  });
}

export async function pdfExtractDocxData({ sandbox, source_file }) {
  return labApiRequest(`${PDF_API_BASE}/convert-data-document`, {
    method: 'POST', headers: generationPrefsAuthHeaders(), timeoutMs: 120_000,
    body: { sandbox, sourceDocument: source_file },
  });
}

export async function pdfHtmlPreview(params) {
  return labApiRequest(`${PDF_API_BASE}/preview`, {
    method: 'POST', headers: generationPrefsAuthHeaders(), timeoutMs: 60_000,
    body: {
      sandbox: params.sandbox,
      templateId: params.template_id,
      htmlTemplate: params.html_template,
      data: params.data || {},
      options: params.options || {},
    },
  });
}

export async function pdfGenerate(params) {
  return labApiRequest(`${PDF_API_BASE}/generate`, {
    method: 'POST', headers: generationPrefsAuthHeaders(), timeoutMs: 330_000,
    body: {
      sandbox: params.sandbox,
      conversionMode: params.conversion_mode,
      templateId: params.template_id,
      htmlTemplate: params.html_template,
      sourceDocument: params.source_file,
      data: params.data || {},
      options: params.options || {},
      documentName: params.document_name,
      idempotencyKey: params.idempotency_key,
    },
  });
}

export async function pdfJobList({ sandbox, limit }) {
  return labApiRequest(`${PDF_API_BASE}/jobs`, {
    query: { sandbox, limit }, headers: generationPrefsAuthHeaders(), timeoutMs: 60_000,
  });
}

export async function pdfJobStatus({ sandbox, job_id }) {
  return labApiRequest(`${PDF_API_BASE}/status/${encodeURIComponent(job_id)}`, {
    query: { sandbox }, headers: generationPrefsAuthHeaders(), timeoutMs: 60_000,
  });
}

export async function pdfServerTemplateList({ sandbox }) {
  return labApiRequest(`${PDF_API_BASE}/journey-action/template-library`, {
    query: { sandbox }, headers: generationPrefsAuthHeaders(), timeoutMs: 60_000,
  });
}

export async function pdfServerTemplateAnalyse({ sandbox, source_file }) {
  return labApiRequest(`${PDF_API_BASE}/journey-action/template-analysis`, {
    method: 'POST', headers: generationPrefsAuthHeaders(), timeoutMs: 120_000,
    body: { sandbox, sourceFile: source_file },
  });
}

export async function pdfServerTemplatePublish(params) {
  return labApiRequest(`${PDF_API_BASE}/journey-action/template-library`, {
    method: 'POST', headers: generationPrefsAuthHeaders(), timeoutMs: 330_000,
    body: {
      sandbox: params.sandbox,
      templateName: params.template_name,
      label: params.label,
      subject: params.subject,
      documentName: params.document_name,
      sourceFile: params.source_file,
      samplePayload: params.sample_payload || {},
      fieldMappings: params.field_mappings || [],
      expectedPageCount: params.expected_page_count,
      replace: params.replace === true,
    },
  });
}

export async function pdfServerTemplateArchive({ sandbox, template_name }) {
  return labApiRequest(`${PDF_API_BASE}/journey-action/template-library`, {
    method: 'DELETE', query: { sandbox, templateName: template_name },
    headers: generationPrefsAuthHeaders(), timeoutMs: 60_000,
  });
}

export async function inspectDemoConfig({ sandbox }) {
  return labApiRequest('/api/lab/demo-config', {
    query: { sandbox },
    headers: demoAuthHeaders(),
    timeoutMs: 30_000,
  });
}

export async function previewDemoConfig({ sandbox, changes, source, allow_no_changes }) {
  return labApiRequest('/api/lab/demo-config', {
    method: 'POST',
    headers: demoAuthHeaders(),
    body: {
      action: 'preview',
      sandbox,
      changes,
      source,
      ...(allow_no_changes === true ? { allow_no_changes: true } : {}),
    },
    timeoutMs: 30_000,
  });
}

export async function applyDemoConfig({ sandbox, preflight_id, confirmed, idempotency_key }) {
  return labApiRequest('/api/lab/demo-config', {
    method: 'POST',
    headers: demoAuthHeaders(),
    body: {
      action: 'apply',
      sandbox,
      preflight_id,
      confirmed,
      idempotency_key,
    },
    timeoutMs: 30_000,
  });
}

export async function previewDemoConfigRestore({ sandbox, revision_id }) {
  return labApiRequest('/api/lab/demo-config', {
    method: 'POST',
    headers: demoAuthHeaders(),
    body: {
      action: 'restore-preview',
      sandbox,
      revision_id,
    },
    timeoutMs: 30_000,
  });
}

export async function inspectDemoAssets({ sandbox }) {
  return labApiRequest('/api/lab/demo-assets', {
    query: { sandbox },
    headers: demoAuthHeaders(),
    timeoutMs: 60_000,
  });
}

export async function demoCustomerRequest({ sandbox, action, ...input }) {
  return labApiRequest('/api/lab/demo-assets', {
    method: 'POST',
    headers: demoAuthHeaders(),
    body: { sandbox, action, ...input },
    timeoutMs: 120_000,
  });
}

export async function imageHostingRequest({ sandbox, action, ...input }) {
  return labApiRequest('/api/lab/demo-assets', {
    method: 'POST',
    headers: demoAuthHeaders(),
    body: { sandbox, action, ...input },
    timeoutMs: 120_000,
    retries: 0,
  });
}

export async function previewDemoAssets({ sandbox, scrape_id, asset_pack, overrides }) {
  return labApiRequest('/api/lab/demo-assets', {
    method: 'POST',
    headers: demoAuthHeaders(),
    body: { action: 'preview', sandbox, scrape_id, asset_pack, overrides },
    timeoutMs: 120_000,
  });
}

export async function applyDemoAssets({ sandbox, preflight_id, confirmed, idempotency_key, backup_customer_name }) {
  return labApiRequest('/api/lab/demo-assets', {
    method: 'POST',
    headers: demoAuthHeaders(),
    body: { action: 'apply', sandbox, preflight_id, confirmed, idempotency_key, backup_customer_name },
    timeoutMs: 120_000,
  });
}

export async function previewDemoAssetsRestore({ sandbox, revision_id }) {
  return labApiRequest('/api/lab/demo-assets', {
    method: 'POST',
    headers: demoAuthHeaders(),
    body: { action: 'restore-preview', sandbox, revision_id },
    timeoutMs: 120_000,
  });
}

export async function applyDemoCustomerSwitch({ sandbox, asset_preflight_id, config_preflight_id, confirmed, idempotency_key }) {
  return labApiRequest('/api/lab/demo-assets', {
    method: 'POST',
    headers: demoAuthHeaders(),
    body: {
      action: 'switch-apply',
      sandbox,
      asset_preflight_id,
      config_preflight_id,
      confirmed,
      idempotency_key,
    },
    timeoutMs: 120_000,
  });
}

export function snowflakeAuthHeaders() {
  return principalAuthHeaders();
}

export const STATIC_EGRESS_IP = '34.58.81.28';

export async function getGenerationPrefs({ sandbox }) {
  const principalUid = getRequestPrincipalUid();
  if (principalUid) {
    return getGenerationPrefsForPrincipal(principalUid, sandbox);
  }
  return labApiRequest('/api/lab/generation-prefs', {
    query: { sandbox },
    headers: generationPrefsAuthHeaders(),
    timeoutMs: 30_000,
  });
}

/**
 * @param {object} params
 * @param {string} params.sandbox
 * @param {string} [params.baseEmail]
 * @param {string} [params.mobilePhone]
 * @param {number} [params.counterN]
 * @param {boolean} [params.resetCounter]
 * @param {boolean} [params.testProfile]
 */
export async function setGenerationPrefs(params) {
  const body = { sandbox: params.sandbox };
  if (params.baseEmail != null) body.baseEmail = params.baseEmail;
  if (params.mobilePhone != null) body.mobilePhone = params.mobilePhone;
  if (params.counterN != null) body.counterN = params.counterN;
  if (params.resetCounter != null) body.resetCounter = params.resetCounter;
  if (params.testProfile != null) body.testProfile = params.testProfile;
  const principalUid = getRequestPrincipalUid();
  if (principalUid) {
    return updateGenerationPrefsForPrincipal(principalUid, params.sandbox, body);
  }
  return labApiRequest('/api/lab/generation-prefs', {
    method: 'PUT',
    body,
    headers: generationPrefsAuthHeaders(),
    timeoutMs: 30_000,
  });
}

export async function reserveGenerationNextEmail({ sandbox }) {
  const principalUid = getRequestPrincipalUid();
  if (principalUid) {
    return reserveGenerationEmailForPrincipal(principalUid, sandbox);
  }
  return labApiRequest('/api/lab/generation-prefs/next-email', {
    method: 'POST',
    body: { sandbox },
    headers: generationPrefsAuthHeaders(),
    timeoutMs: 30_000,
  });
}

export async function liveActivityListTemplates({ sandbox }) {
  return labApiRequest('/api/ajo/live-activity/templates', {
    query: { sandbox },
    headers: principalAuthHeaders(),
    timeoutMs: 60_000,
  });
}

export async function liveActivityGetExecutionState({ sandbox }) {
  return labApiRequest('/api/ajo/live-activity/execution-state', {
    query: { sandbox },
    headers: principalAuthHeaders(),
    timeoutMs: 30_000,
  });
}

export async function liveActivitySaveExecutionState(params) {
  return labApiRequest('/api/ajo/live-activity/execution-state', {
    method: 'POST',
    headers: principalAuthHeaders(),
    body: {
      sandbox: params.sandbox,
      ...(params.campaign_id != null ? { campaignId: params.campaign_id } : {}),
      ...(params.live_activity_id != null ? { liveActivityId: params.live_activity_id } : {}),
    },
    timeoutMs: 30_000,
  });
}

export async function liveActivityUpsertTemplate(params) {
  return labApiRequest('/api/ajo/live-activity/templates', {
    method: 'POST',
    headers: principalAuthHeaders(),
    body: {
      sandbox: params.sandbox,
      templateId: params.template_id,
      customer: params.customer,
      name: params.name,
      description: params.description,
      template: params.template,
      variableDefinitions: params.variable_definitions,
      validateOnly: params.validate_only,
    },
    timeoutMs: 60_000,
  });
}

export async function liveActivityDeleteTemplate(params) {
  return labApiRequest('/api/ajo/live-activity/templates', {
    method: 'DELETE',
    headers: principalAuthHeaders(),
    body: {
      sandbox: params.sandbox,
      templateId: params.template_id,
    },
    timeoutMs: 60_000,
  });
}

export async function liveActivityPreflight(params) {
  return labApiRequest('/api/ajo/live-activity/preflight', {
    method: 'POST',
    headers: principalAuthHeaders(),
    body: {
      sandbox: params.sandbox,
      templateId: params.template_id,
      campaignId: params.campaign_id,
      ecid: params.ecid,
      liveActivityId: params.live_activity_id,
      event: params.event,
      variables: params.variables,
    },
    timeoutMs: 60_000,
  });
}

export async function liveActivitySend(params) {
  return labApiRequest('/api/ajo/live-activity', {
    method: 'POST',
    headers: principalAuthHeaders(),
    body: {
      sandbox: params.sandbox,
      preflightId: params.preflight_id,
      confirmed: params.confirmed,
      idempotencyKey: params.idempotency_key,
    },
    timeoutMs: 120_000,
  });
}

export async function liveActivityListRuns({ sandbox, limit }) {
  return labApiRequest('/api/ajo/live-activity/runs', {
    query: { sandbox, limit },
    headers: principalAuthHeaders(),
    timeoutMs: 60_000,
  });
}

export async function getRecentProfiles({ sandbox }) {
  return labApiRequest('/api/lab/recent-profiles', {
    query: { sandbox },
    headers: generationPrefsAuthHeaders(),
    timeoutMs: 30_000,
  });
}

/**
 * @param {object} body — sandbox, email, ecid, industry, source, attributes, snapshot, summaryLabel, …
 */
export async function appendRecentProfile(body, { correlationId } = {}) {
  return labApiRequest('/api/lab/recent-profiles', {
    method: 'POST',
    body,
    headers: {
      ...generationPrefsAuthHeaders(),
      ...(correlationId ? { 'x-aep-lab-correlation-id': correlationId } : {}),
    },
    timeoutMs: 30_000,
  });
}

/**
 * GET /api/snowflake/config?sandbox=
 * @param {object} params
 * @param {string} params.sandbox
 */
export async function getSnowflakeConfig({ sandbox }) {
  return labApiRequest('/snowflakeConfig', {
    origin: getLabFunctionsOrigin(),
    query: { sandbox },
    headers: snowflakeAuthHeaders(),
    timeoutMs: 60_000,
  });
}

/**
 * POST /api/snowflake/connection-test
 * @param {object} params
 * @param {string} params.sandbox
 */
export async function snowflakeConnectionTest({ sandbox }) {
  return labApiRequest('/snowflakeConnectionTest', {
    origin: getLabFunctionsOrigin(),
    method: 'POST',
    body: { sandbox },
    headers: snowflakeAuthHeaders(),
    timeoutMs: 120_000,
  });
}

/**
 * POST /api/snowflake/generate-industry-profiles when industry is supplied; otherwise legacy generate-base-profiles.
 * @param {object} params
 */
export async function snowflakeGenerateBaseProfiles({ sandbox, industry, count, table, batch_size, start_index, use_generation_prefs, event_time_mode }) {
  if (industry && (table || start_index != null || use_generation_prefs === false)) {
    throw new Error('Industry CRM generation uses its governed table and shared generation preferences; legacy overrides cannot be combined with industry.');
  }
  if (event_time_mode !== undefined && !industry) {
    throw new Error('event_time_mode requires an explicit industry, not the legacy base generator');
  }
  if (event_time_mode !== undefined && !['historical', 'recent'].includes(event_time_mode)) {
    throw new Error('event_time_mode must be historical or recent');
  }
  const blocked = event_time_mode === 'recent' ? await checkRecentEventMode({ sandbox, industry, event_time_mode }) : null;
  if (blocked) return blocked;
  // Hosting rewrites stop waiting after 60s, even when the seed later commits.
  return labApiRequest(industry ? '/snowflakeGenerateIndustryProfiles' : '/snowflakeGenerateBaseProfiles', {
    origin: getLabFunctionsOrigin(),
    method: 'POST',
    body: {
      sandbox,
      ...(industry ? { industry } : {}),
      ...(event_time_mode !== undefined ? { eventTimeMode: event_time_mode } : {}),
      ...(count != null ? { count } : {}),
      ...(table ? { table } : {}),
      ...(batch_size != null ? { batchSize: batch_size } : {}),
      ...(start_index != null ? { startIndex: start_index } : {}),
      ...(use_generation_prefs === false ? { use_generation_prefs: false } : {}),
    },
    headers: snowflakeAuthHeaders(),
    timeoutMs: 330_000,
  });
}

/**
 * POST /api/snowflake/insert-profile-from-aep — dual-load mirror row
 * @param {object} params
 */
export async function snowflakeInsertProfileFromAep({
  sandbox,
  email,
  ecid,
  attributes,
  industry,
  table,
  mode,
  correlation_id,
}) {
  return labApiRequest('/snowflakeInsertProfileFromAep', {
    origin: getLabFunctionsOrigin(),
    method: 'POST',
    body: {
      sandbox,
      email,
      ecid,
      ...(industry ? { industry } : {}),
      ...(attributes ? { attributes } : {}),
      ...(table ? { table } : {}),
      ...(mode ? { mode } : {}),
    },
    headers: {
      ...snowflakeAuthHeaders(),
      ...(correlation_id ? { 'x-aep-lab-correlation-id': correlation_id } : {}),
    },
    timeoutMs: 150_000,
  });
}

/**
 * POST /api/snowflake/agentic/query-profiles
 * @param {object} params
 */
export async function snowflakeQueryProfiles({ sandbox, industry, filter_type, time_period, limit, email, ecid }) {
  return labApiRequest('/snowflakeAgenticQueryProfiles', {
    origin: getLabFunctionsOrigin(),
    method: 'POST',
    body: {
      sandbox,
      ...(industry ? { industry } : {}),
      ...(filter_type ? { filterType: filter_type } : {}),
      ...(time_period ? { timePeriod: time_period } : {}),
      ...(limit != null ? { limit } : {}),
      ...(email ? { email } : {}),
      ...(ecid ? { ecid } : {}),
    },
    headers: snowflakeAuthHeaders(),
    timeoutMs: 120_000,
  });
}

/**
 * GET/POST /api/snowflake/industry-catalog
 * @param {object} params
 */
export async function snowflakeIndustryCatalog({ sandbox, industry, check_tables }) {
  return labApiRequest('/snowflakeIndustryCatalog', {
    origin: getLabFunctionsOrigin(),
    method: 'POST',
    body: {
      sandbox,
      ...(industry ? { industry } : {}),
      ...(check_tables === false ? { checkTables: false } : {}),
    },
    headers: snowflakeAuthHeaders(),
    timeoutMs: 120_000,
  });
}

/**
 * POST /api/snowflake/agentic/table-structure
 * @param {object} params
 */
export async function snowflakeTableStructure({ sandbox, phase, include_ddl }) {
  return labApiRequest('/snowflakeAgenticTableStructure', {
    origin: getLabFunctionsOrigin(),
    method: 'POST',
    body: { sandbox, phase, ...(include_ddl === true ? { include_ddl: true } : {}) },
    headers: snowflakeAuthHeaders(),
    timeoutMs: 120_000,
  });
}

/**
 * POST /api/snowflake/industry-validate-proposal
 * @param {object} params
 */
export async function snowflakeValidateProposal({
  sandbox,
  industry,
  phases,
  event_types,
  count,
  recipe_id,
  proposed_tables,
}) {
  return labApiRequest('/snowflakeIndustryValidateProposal', {
    origin: getLabFunctionsOrigin(),
    method: 'POST',
    body: {
      sandbox,
      ...(industry ? { industry } : {}),
      ...(phases ? { phases } : {}),
      ...(event_types ? { eventTypes: event_types } : {}),
      ...(count != null ? { count } : {}),
      ...(recipe_id ? { recipe_id } : {}),
      ...(proposed_tables ? { proposed_tables } : {}),
    },
    headers: snowflakeAuthHeaders(),
    timeoutMs: 60_000,
  });
}

/**
 * POST /api/snowflake/agentic/generate-full
 * @param {object} params
 */
export async function snowflakeGenerateFull({ sandbox, count }) {
  return labApiRequest('/snowflakeAgenticGenerateFull', {
    origin: getLabFunctionsOrigin(),
    method: 'POST',
    body: { sandbox, count },
    headers: snowflakeAuthHeaders(),
    timeoutMs: 540_000,
  });
}

/**
 * POST /api/snowflake/agentic/enrich-profiles
 * @param {object} params
 */
export async function checkRecentEventMode({ sandbox, industry, event_time_mode }) {
  if (event_time_mode !== undefined && !['historical', 'recent'].includes(event_time_mode)) {
    throw new Error('event_time_mode must be historical or recent');
  }
  if (event_time_mode !== 'recent') return null;
  const catalog = await snowflakeIndustryCatalog({ sandbox, industry: industry || 'travel', check_tables: false });
  if (!catalog.ok || !catalog.data?.result?.eventTimeModes?.includes('recent')) {
    return {
      ...catalog,
      ok: false,
      error: catalog.error || 'The deployed generator does not advertise recent-event support. No generation/enrichment request was sent.',
    };
  }
  return null;
}

export async function snowflakeEnrichProfiles({ sandbox, industry, profiles, event_types, event_time_mode }) {
  if (event_time_mode !== undefined && !['historical', 'recent'].includes(event_time_mode)) {
    throw new Error('event_time_mode must be historical or recent');
  }
  const blocked = event_time_mode === 'recent' ? await checkRecentEventMode({ sandbox, industry, event_time_mode }) : null;
  if (blocked) return blocked;
  return labApiRequest('/snowflakeAgenticEnrichProfiles', {
    origin: getLabFunctionsOrigin(),
    method: 'POST',
    body: {
      sandbox,
      ...(industry ? { industry } : {}),
      profiles,
      eventTypes: event_types,
      ...(event_time_mode !== undefined ? { eventTimeMode: event_time_mode } : {}),
    },
    headers: snowflakeAuthHeaders(),
    timeoutMs: 540_000,
  });
}

/**
 * POST /api/snowflake/agentic/profile-bundle — allowlisted non-travel readback.
 */
export async function snowflakeProfileBundle({
  sandbox,
  industry,
  email,
  ecid,
  crm_id,
  event_limit,
  event_offset,
  table_key,
}) {
  return labApiRequest('/snowflakeAgenticProfileBundle', {
    origin: getLabFunctionsOrigin(),
    method: 'POST',
    body: {
      sandbox,
      industry,
      ...(email ? { email } : {}),
      ...(ecid ? { ecid } : {}),
      ...(crm_id ? { crmId: crm_id } : {}),
      ...(event_limit != null ? { eventLimit: event_limit } : {}),
      ...(event_offset !== undefined ? { eventOffset: event_offset } : {}),
      ...(table_key !== undefined ? { tableKey: table_key } : {}),
    },
    headers: snowflakeAuthHeaders(),
    timeoutMs: 120_000,
  });
}

/**
 * POST /api/snowflake/provision — governed allowlisted table recipes
 * @param {{ sandbox: string, industry?: string, recipe_id: string, dry_run?: boolean, approval_id?: string, confirmed?: boolean, preview_fingerprint?: string }} params
 */
export async function snowflakeProvision({ sandbox, industry, recipe_id, dry_run, approval_id, confirmed, preview_fingerprint }) {
  return labApiRequest('/snowflakeProvision', {
    origin: getLabFunctionsOrigin(),
    method: 'POST',
    body: {
      sandbox,
      industry,
      recipe_id,
      dry_run,
      approval_id,
      confirmed,
      preview_fingerprint,
    },
    headers: snowflakeAuthHeaders(),
    timeoutMs: 120_000,
  });
}

export async function snowflakeWorkspaceRequest(body) {
  return labApiRequest('/snowflakeWorkspace', {
    origin: getLabFunctionsOrigin(),
    method: 'POST',
    body,
    headers: snowflakeAuthHeaders(),
    timeoutMs: 120_000,
    retries: 0,
  });
}

/**
 * Brand Scraper analyze runs up to 540s — bypass Firebase Hosting 60s cap via direct Cloud Function URL
 * (same pattern as web/profile-viewer/brand-scraper.js).
 */
export function getBrandScraperCfOrigin() {
  const fromEnv = String(process.env.AEP_LAB_BRAND_SCRAPER_CF_ORIGIN || '').trim();
  if (fromEnv) return fromEnv.replace(/\/$/, '');
  const project = String(process.env.GOOGLE_CLOUD_PROJECT || 'aep-orchestration-lab').trim();
  return `https://us-central1-${project}.cloudfunctions.net`;
}

/**
 * POST body for brandScraperAnalyze — exported for unit tests.
 * @param {object} params
 */
export function buildBrandScrapeAnalyzePostBody(params) {
  /** @type {Record<string, unknown>} */
  const body = {
    url: params.url,
    sandbox: params.sandbox,
    scopeType: 'sandbox',
    scopeId: params.sandbox,
    mode: params.mode || 'new',
    businessType: params.business_type || 'b2c',
    country: params.country || '',
    maxPages: params.max_pages ?? 3,
    crawler: params.crawler || 'fetch',
    include: params.include || {
      analysis: true,
      personas: false,
      campaigns: true,
      segments: false,
      stakeholders: false,
      tagAudit: true,
      llmDemoConfig: true,
    },
  };

  if (params.existing_scrape_id) body.existingScrapeId = params.existing_scrape_id;
  if (params.force_new === true) {
    body.forceNew = true;
    body.preferExisting = false;
  } else if (params.prefer_existing === false) {
    body.preferExisting = false;
  } else if (params.prefer_existing !== false) {
    body.preferExisting = true;
  }
  if (params.require_personas === false) body.requirePersonas = false;
  if (params.require_complete === false) body.requireComplete = false;
  if (params.regenerate_demo_website === true) body.regenerateDemoWebsite = true;
  if (params.overwrite_demo_website === true) body.overwriteDemoWebsite = true;
  if (params.customer_name) body.customerName = params.customer_name;
  if (params.sync === true) {
    body.sync = true;
    body.async = false;
  }

  if (params.upload_only === true) {
    body.uploadOnly = true;
    body.crawlMode = 'upload_only';
  }
  if (params.use_as_fallback === true) {
    body.useUploadFallback = true;
  }

  const uploadedHtml = params.uploadedHtml || params.uploaded_html || null;
  if (uploadedHtml && typeof uploadedHtml === 'object') {
    body.uploadedHtml = uploadedHtml;
  }

  if (params.fallback_url) body.fallbackUrl = params.fallback_url;

  return body;
}

/**
 * POST body for demo-build (regenerate site clone) — exported for unit tests.
 * @param {object} params
 */
export function buildBrandScrapeDemoBuildPostBody(params) {
  const scrapeId = String(params.scrape_id || params.scrapeId || '').trim();
  const regenerate =
    params.regenerate === true
    || params.regenerate_demo_website === true;
  const overwrite =
    params.overwrite === true
    || params.overwrite_demo_website === true
    || regenerate;
  return {
    mode: 'demo_build',
    existingScrapeId: scrapeId,
    sandbox: params.sandbox,
    regenerateDemoWebsite: regenerate,
    overwriteDemoWebsite: overwrite,
    ...(params.customer_name ? { customerName: params.customer_name } : {}),
    ...(params.recipe ? { recipe: params.recipe } : {}),
  };
}

/**
 * POST …/brandScraperAnalyze — async by default (202 + scrapeId). Same Firestore/GCS store as Portal.
 * @param {object} params
 */
export async function brandScrapeAnalyze(params) {
  const origin = getBrandScraperCfOrigin();
  const url = new URL('/brandScraperAnalyze', origin);
  url.searchParams.set('sandbox', params.sandbox);

  const body = buildBrandScrapeAnalyzePostBody(params);

  const timeoutMs = params.sync === true ? 540_000 : 120_000;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  let response;
  try {
    response = await fetch(url.toString(), {
      method: 'POST',
      headers: withPrincipalAuth({ Accept: 'application/json', 'Content-Type': 'application/json' }),
      body: JSON.stringify(body),
      signal: controller.signal,
    });
  } catch (err) {
    clearTimeout(timer);
    const msg = err && err.name === 'AbortError' ? `Brand scrape analyze timeout after ${timeoutMs}ms` : String(err.message || err);
    return { ok: false, status: 0, url: url.toString(), error: msg, data: null };
  }
  clearTimeout(timer);

  const contentType = response.headers.get('Content-Type') || '';
  let data;
  if (contentType.toLowerCase().includes('json')) {
    try {
      data = await response.json();
    } catch {
      data = { raw: await response.text() };
    }
  } else {
    data = { raw: (await response.text()).slice(0, 50_000) };
  }

  const scrapeId = response.headers.get('x-brand-scrape-id') || (data && data.scrapeId) || null;

  if (!response.ok && response.status !== 202) {
    const detail =
      (data && typeof data === 'object' && (data.error || data.detail || data.message)) ||
      response.statusText ||
      `HTTP ${response.status}`;
    return { ok: false, status: response.status, url: url.toString(), error: String(detail), data, scrapeId };
  }

  return {
    ok: true,
    status: response.status,
    url: url.toString(),
    data,
    scrapeId,
    asyncAccepted: response.status === 202,
  };
}

/**
 * GET /api/brand-scraper/scrapes?sandbox=
 * @param {object} params
 * @param {string} params.sandbox
 */
export async function listBrandScrapes({ sandbox }) {
  return labApiRequest('/api/brand-scraper/scrapes', {
    query: { sandbox },
    timeoutMs: 60_000,
  });
}

/**
 * GET /api/brand-scraper/scrapes/{scrapeId}?sandbox=
 * @param {object} params
 * @param {string} params.sandbox
 * @param {string} params.scrapeId
 * @param {string} [params.version]
 */
export async function getBrandScrape({ sandbox, scrapeId, version }) {
  const path = `/api/brand-scraper/scrapes/${encodeURIComponent(scrapeId)}`;
  return labApiRequest(path, {
    query: {
      sandbox,
      ...(version ? { version } : {}),
    },
    timeoutMs: 120_000,
  });
}

/**
 * POST /api/brand-scraper/scrapes/{scrapeId}/cancel?sandbox=
 * @param {object} params
 * @param {string} params.sandbox
 * @param {string} params.scrapeId
 * @param {string} [params.reason]
 */
export async function cancelBrandScrape({ sandbox, scrapeId, reason }) {
  const path = `/api/brand-scraper/scrapes/${encodeURIComponent(scrapeId)}/cancel`;
  return labApiRequest(path, {
    method: 'POST',
    query: { sandbox },
    body: reason ? { reason } : {},
    timeoutMs: 30_000,
  });
}

/**
 * POST …/brandScraperAnalyze with mode demo_build — regenerate Profile Viewer site clone (Portal parity).
 * @param {object} params
 * @param {string} params.sandbox
 * @param {string} params.scrape_id
 * @param {boolean} [params.regenerate]
 * @param {boolean} [params.overwrite]
 * @param {string} [params.customer_name]
 */
export async function brandScrapeDemoBuild(params) {
  const origin = getBrandScraperCfOrigin();
  const url = new URL('/brandScraperAnalyze', origin);
  url.searchParams.set('sandbox', params.sandbox);

  const body = buildBrandScrapeDemoBuildPostBody(params);
  const timeoutMs = 120_000;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  let response;
  try {
    response = await fetch(url.toString(), {
      method: 'POST',
      headers: withPrincipalAuth({ Accept: 'application/json', 'Content-Type': 'application/json' }),
      body: JSON.stringify(body),
      signal: controller.signal,
    });
  } catch (err) {
    clearTimeout(timer);
    const msg =
      err && err.name === 'AbortError'
        ? `Brand scrape demo-build timeout after ${timeoutMs}ms`
        : String(err.message || err);
    return { ok: false, status: 0, url: url.toString(), error: msg, data: null };
  }
  clearTimeout(timer);

  const contentType = response.headers.get('Content-Type') || '';
  let data;
  if (contentType.toLowerCase().includes('json')) {
    try {
      data = await response.json();
    } catch {
      data = { raw: await response.text() };
    }
  } else {
    data = { raw: (await response.text()).slice(0, 50_000) };
  }

  const scrapeId =
    response.headers.get('x-brand-scrape-id')
    || (data && data.scrapeId)
    || body.existingScrapeId
    || null;

  if (!response.ok && response.status !== 202) {
    const detail =
      (data && typeof data === 'object' && (data.error || data.detail || data.message))
      || response.statusText
      || `HTTP ${response.status}`;
    return { ok: false, status: response.status, url: url.toString(), error: String(detail), data, scrapeId };
  }

  return {
    ok: true,
    status: response.status,
    url: url.toString(),
    data,
    scrapeId,
    asyncAccepted: response.status === 202,
  };
}

/**
 * Direct Cloud Function origin (bypasses Hosting 60s cap for long Vertex calls).
 */
export function getLabCloudFunctionsOrigin() {
  return getBrandScraperCfOrigin();
}

/**
 * GET /api/client-journey-v2/import/profile — CJv2 form prefill from scrape.
 * @param {object} params
 */
export async function clientJourneyV2ImportProfile({ sandbox, scrapeId }) {
  return labApiRequest('/api/client-journey-v2/import/profile', {
    query: { sandbox, scrapeId },
    timeoutMs: 60_000,
  });
}

/**
 * POST …/clientJourneyV2Generate — 60–180s typical; direct CF URL.
 * @param {object} body — client, brandColor, journeyType, personaName, tier, …
 */
export async function clientJourneyV2Generate(body) {
  const origin = getLabCloudFunctionsOrigin();
  const url = `${origin}/clientJourneyV2Generate`;
  const timeoutMs = 540_000;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  let response;
  try {
    response = await fetch(url, {
      method: 'POST',
      headers: withPrincipalAuth({ Accept: 'application/json', 'Content-Type': 'application/json' }),
      body: JSON.stringify(body),
      signal: controller.signal,
    });
  } catch (err) {
    clearTimeout(timer);
    const msg =
      err && err.name === 'AbortError'
        ? `Client Journey v2 generate timeout after ${timeoutMs}ms`
        : String(err.message || err);
    return { ok: false, status: 0, url, error: msg, data: null };
  }
  clearTimeout(timer);

  const contentType = response.headers.get('Content-Type') || '';
  let data;
  if (contentType.toLowerCase().includes('json')) {
    try {
      data = await response.json();
    } catch {
      data = { raw: await response.text() };
    }
  } else {
    data = { raw: (await response.text()).slice(0, 50_000) };
  }

  if (!response.ok) {
    const detail =
      (data && typeof data === 'object' && (data.error || data.detail || data.message)) ||
      response.statusText ||
      `HTTP ${response.status}`;
    return { ok: false, status: response.status, url, error: String(detail), data };
  }

  return { ok: true, status: response.status, url, data };
}
