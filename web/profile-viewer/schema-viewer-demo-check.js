/**
 * Client for the narrow GET /api/schema-viewer/demo/event-check preflight.
 *
 * Fixed-field event demos (H&M, Loyalty) call this before the generic registry read. A bound
 * target answers with only `supported`, so no schema document is downloaded. Only the endpoint's
 * explicit DEMO_BINDING_NOT_ENABLED answer permits the legacy registry read; every other response,
 * including a code-less 403 or a 404, is an error so callers fail closed. Deploy Functions before
 * Hosting so the route exists before pages depend on it.
 */
(function (global) {
  'use strict';
  var PATH = '/api/schema-viewer/demo/event-check';
  var USES = ['hm', 'loyalty-challenge', 'loyalty-display'];
  var UNBOUND_CODE = 'DEMO_BINDING_NOT_ENABLED';

  function url(params) {
    var p = params || {};
    if (USES.indexOf(p.use) === -1) throw new Error('Unsupported demo schema check.');
    ['sandbox', 'datastreamId', 'schemaId'].forEach(function (key) {
      if (typeof p[key] !== 'string' || !p[key]) throw new Error('Demo schema check needs ' + key + '.');
    });
    return PATH + '?' + new URLSearchParams({
      sandbox: p.sandbox, use: p.use, datastreamId: p.datastreamId, schemaId: p.schemaId,
    });
  }

  /** @returns {{ result: 'supported'|'unsupported'|'unbound' } | { result: 'error', error: string }} */
  function interpret(status, body) {
    var data = body && typeof body === 'object' ? body : {};
    if (status === 200 && data.ok === true && typeof data.supported === 'boolean') {
      return { result: data.supported ? 'supported' : 'unsupported' };
    }
    if (status === 403 && data.ok === false && data.code === UNBOUND_CODE) {
      return { result: 'unbound' };
    }
    return { result: 'error', error: typeof data.error === 'string' && data.error
      ? data.error : 'Demo schema verification failed (HTTP ' + status + ').' };
  }

  /** `fetcher(url)` must return a fetch Response; network errors propagate to the caller. */
  async function run(fetcher, params) {
    var response = await fetcher(url(params));
    var body = null;
    try { body = await response.json(); } catch (_) { body = null; }
    var outcome = interpret(response.status, body);
    if (outcome.result === 'error') throw new Error(outcome.error);
    return outcome.result;
  }

  var api = Object.freeze({ PATH: PATH, USES: USES, UNBOUND_CODE: UNBOUND_CODE, url: url, interpret: interpret, run: run });
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else global.SchemaViewerDemoCheck = api;
})(typeof window !== 'undefined' ? window : globalThis);
