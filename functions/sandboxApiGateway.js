'use strict';

/**
 * Single public BFF for sandbox Hosting: forwards /api/* to private Gen2 backends
 * using the hosting-invoker service account identity (ID token).
 */
const { GoogleAuth } = require('google-auth-library');
const { setCors: setCorsBase } = require('./httpCors');
const buildInfo = require('./buildInfo');

const GATEWAY_CORS_METHODS = 'GET, POST, PUT, PATCH, DELETE, OPTIONS';
function setCors(res) {
  setCorsBase(res, GATEWAY_CORS_METHODS);
}

const SCHEMA_VIEWER_DEMO_SUBPATH = 'demo/event-check';
const SCHEMA_VIEWER_DEMO_CACHE_CONTROL = 'private, no-store, max-age=0';

/**
 * Mirrors schemaViewerSubPath() in index.js exactly: a non-empty path suffix wins,
 * otherwise `subPath || path` (a non-empty subPath takes precedence; repeated keys
 * stringify like the backend). Only requests the backend would dispatch to the demo
 * check are classified, so other Schema Viewer routes keep the existing gateway behavior.
 */
function schemaViewerQuerySelector(req, raw) {
  const query = req.query && typeof req.query === 'object' ? req.query : {};
  const params = new URLSearchParams(raw.includes('?') ? raw.slice(raw.indexOf('?') + 1) : '');
  const read = (key) => {
    if (query[key] !== undefined) return query[key];
    const values = params.getAll(key);
    return values.length > 1 ? values : values[0];
  };
  return read('subPath') || read('path') || '';
}

function isSchemaViewerDemoRequest(req) {
  const raw = String(req.url || req.path || '');
  const pathPart = raw.split('?')[0];
  if (!/^\/api\/schema-viewer(?:\/|$)/.test(pathPart)) return false;
  let subPath = pathPart.replace(/^\/api\/schema-viewer\/?/, '').replace(/\/$/, '').replace(/^\/+/, '');
  if (!subPath) {
    subPath = String(schemaViewerQuerySelector(req, raw)).trim().replace(/^\/+/, '').replace(/\/$/, '');
  }
  return subPath === SCHEMA_VIEWER_DEMO_SUBPATH;
}

const HOP_BY_HOP = new Set([
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
  'host',
]);

/** @type {{ routes: Array<{ source: string, functionId: string, region: string }>, projectId: string, defaultRegion: string }} */
let routeTable = null;

function loadRouteTable() {
  if (routeTable) return routeTable;
  // eslint-disable-next-line global-require, import/no-dynamic-require
  routeTable = require('./sandboxApiGatewayRoutes.json');
  return routeTable;
}

function pathMatchesSource(requestPath, source) {
  const path = requestPath.split('?')[0];
  if (source.endsWith('/**')) {
    const prefix = source.slice(0, -3);
    return path === prefix || path.startsWith(`${prefix}/`);
  }
  if (source.includes('*')) {
    const re = new RegExp(
      `^${source
        .split('/')
        .map((seg) => {
          if (seg === '**') return '.*';
          if (seg === '*') return '[^/]+';
          return seg.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        })
        .join('/')}$`,
    );
    return re.test(path);
  }
  return path === source;
}

function resolveRoute(requestPath) {
  const table = loadRouteTable();
  for (const route of table.routes) {
    if (pathMatchesSource(requestPath, route.source)) {
      return route;
    }
  }
  return null;
}

function backendBaseUrl(projectId, region, functionId) {
  return `https://${region}-${projectId}.cloudfunctions.net/${functionId}`;
}

function pickForwardHeaders(incoming) {
  const out = {};
  for (const [key, value] of Object.entries(incoming || {})) {
    const lower = key.toLowerCase();
    if (HOP_BY_HOP.has(lower)) continue;
    if (lower.startsWith('x-cloud-trace-context')) continue;
    if (value == null) continue;
    const v = Array.isArray(value) ? value.join(', ') : String(value);
    if (!v) continue;
    out[key] = v;
  }
  return out;
}

function requestPathFromReq(req) {
  const raw = String(req.url || req.path || '/');
  try {
    const u = new URL(raw, 'https://gateway.local');
    return u.pathname || '/';
  } catch {
    return raw.split('?')[0] || '/';
  }
}

function queryStringFromReq(req) {
  const raw = String(req.url || '');
  const q = raw.includes('?') ? raw.slice(raw.indexOf('?')) : '';
  if (q) return q;
  const keys = Object.keys(req.query || {});
  if (!keys.length) return '';
  const params = new URLSearchParams();
  for (const k of keys) {
    const v = req.query[k];
    if (Array.isArray(v)) v.forEach((item) => params.append(k, String(item)));
    else if (v != null) params.set(k, String(v));
  }
  const s = params.toString();
  return s ? `?${s}` : '';
}

async function forwardToBackend(req, res, { noStore = false } = {}) {
  const table = loadRouteTable();
  const pathOnly = requestPathFromReq(req);
  const route = resolveRoute(pathOnly);
  if (!route) {
    res.status(404).json({
      ok: false,
      error: 'No sandbox API route',
      path: pathOnly,
    });
    return;
  }

  const projectId = table.projectId || process.env.GCLOUD_PROJECT || 'adbe-gcp0819';
  const region = route.region || table.defaultRegion || 'us-east4';
  const targetBase = backendBaseUrl(projectId, region, route.functionId);
  const qs = queryStringFromReq(req);
  const targetUrl = `${targetBase}${pathOnly}${qs}`;

  const auth = new GoogleAuth();
  const client = await auth.getIdTokenClient(targetBase);

  const headers = pickForwardHeaders(req.headers);
  const hasBody = !['GET', 'HEAD', 'OPTIONS'].includes(req.method);
  let body;
  if (hasBody) {
    if (Buffer.isBuffer(req.rawBody)) {
      body = req.rawBody;
    } else if (req.rawBody != null) {
      body = Buffer.from(String(req.rawBody));
    } else if (req.body != null && typeof req.body === 'object' && !Buffer.isBuffer(req.body)) {
      body = Buffer.from(JSON.stringify(req.body));
      if (!headers['content-type'] && !headers['Content-Type']) {
        headers['Content-Type'] = 'application/json';
      }
    } else if (req.body != null) {
      body = Buffer.from(String(req.body));
    }
  }

  const upstream = await client.request({
    url: targetUrl,
    method: req.method,
    headers,
    data: body,
    responseType: 'arraybuffer',
    validateStatus: () => true,
    maxContentLength: Infinity,
    maxBodyLength: Infinity,
  });

  const respHeaders = upstream.headers || {};
  for (const [key, value] of Object.entries(respHeaders)) {
    const lower = key.toLowerCase();
    if (HOP_BY_HOP.has(lower)) continue;
    if (lower === 'content-encoding') continue;
    if (value == null) continue;
    res.set(key, Array.isArray(value) ? value.join(', ') : String(value));
  }
  if (noStore) res.set('Cache-Control', SCHEMA_VIEWER_DEMO_CACHE_CONTROL);
  buildInfo.setBuildHeaders(res);

  const buf = Buffer.isBuffer(upstream.data)
    ? upstream.data
    : Buffer.from(upstream.data || '');
  res.status(upstream.status || 502);
  if (buf.length) res.send(buf);
  else res.end();
}

function createHandler() {
  return async (req, res) => {
    setCors(res);
    const demoRequest = isSchemaViewerDemoRequest(req);
    if (demoRequest) res.set('Cache-Control', SCHEMA_VIEWER_DEMO_CACHE_CONTROL);
    if (req.method === 'OPTIONS') {
      res.status(204).send('');
      return;
    }
    try {
      await forwardToBackend(req, res, { noStore: demoRequest });
    } catch (err) {
      console.error('[sandboxApiGateway]', String(err && err.message ? err.message : err));
      if (demoRequest) {
        res.set('Cache-Control', SCHEMA_VIEWER_DEMO_CACHE_CONTROL);
        res.status(502).json({ ok: false, error: 'Gateway upstream failed' });
        return;
      }
      res.status(502).json({
        ok: false,
        error: 'Gateway upstream failed',
        detail: String(err && err.message ? err.message : err).slice(0, 500),
      });
    }
  };
}

module.exports = {
  createHandler,
  resolveRoute,
  pathMatchesSource,
  backendBaseUrl,
  isSchemaViewerDemoRequest,
};
