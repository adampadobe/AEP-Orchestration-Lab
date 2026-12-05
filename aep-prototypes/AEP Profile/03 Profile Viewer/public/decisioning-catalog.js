/**
 * Decisioning catalog — browse DPS offer items, item collections, and selection strategies.
 * Uses the catalog proxy for paginated DPS inventories and the global sandbox.
 */
(function () {
  'use strict';

  var LOG_PREFIX = '[decisioning-catalog]';
  function dcLog() {
    var args = Array.prototype.slice.call(arguments);
    args.unshift(LOG_PREFIX);
    console.log.apply(console, args);
  }

  async function aepCall(payload) {
    dcLog('UPS proxy →', payload.method || 'POST', payload.path || '', payload.params || {});
    var result = await window.AepProxyClient.aepCall(payload);
    if (result.networkError) {
      dcLog('UPS proxy ✗ network', result.data.detail);
    } else {
      dcLog('UPS proxy ← HTTP', result.status, result.httpOk ? 'ok' : 'error');
    }
    return { httpOk: result.httpOk, data: result.data };
  }

  (function initCatalogExplorer() {
    var CATALOG_TYPES = ['offer-items', 'item-collections', 'selection-strategies'];

    var activeCatalog = 'offer-items';
    var lastCatalogRaw = null;
    var catalogRequestId = 0;
    var schemaRequestId = 0;
    var schemaEditedByUser = false;
    var schemaSaveQueues = {};

    /* ── Sandbox selector init ── */
    var catalogSandboxSelect = document.getElementById('sandboxSelect');
    if (typeof window.AepGlobalSandbox !== 'undefined' && catalogSandboxSelect) {
      window.AepGlobalSandbox.loadSandboxesIntoSelect(catalogSandboxSelect);
      window.AepGlobalSandbox.onSandboxSelectChange(catalogSandboxSelect);
      window.AepGlobalSandbox.attachStorageSync(catalogSandboxSelect);
    }

    var tabs = document.querySelectorAll('.cd-catalog-tab');
    var schemaDetails = document.getElementById('catalogSchemaDetails');
    var schemaBadge = document.getElementById('catalogSchemaBadge');
    var schemaInput = document.getElementById('catalogSchemaId');
    var btnSchemaSave = document.getElementById('btnSchemaSave');
    var btnFetch = document.getElementById('btnCatalogFetch');
    var statusEl = document.getElementById('catalogStatus');
    var countEl = document.getElementById('catalogCount');
    var resultsEl = document.getElementById('catalogResults');

    function collapseSchema() {
      if (schemaDetails) schemaDetails.removeAttribute('open');
      if (schemaBadge) schemaBadge.hidden = false;
    }
    function expandSchema() {
      if (schemaDetails) schemaDetails.setAttribute('open', '');
      if (schemaBadge) schemaBadge.hidden = true;
    }

    function getCatalogSandbox() {
      if (catalogSandboxSelect && catalogSandboxSelect.value) return catalogSandboxSelect.value;
      try {
        return localStorage.getItem('aepGlobalSandboxName') || localStorage.getItem('aep-sandbox') || '';
      } catch (e) { return ''; }
    }

    async function catalogAuthFetch(url, opts) {
      opts = opts || {};
      var extra = {};
      if (typeof AepLabSandboxSync !== 'undefined' && AepLabSandboxSync.getAuthHeaders) {
        extra = await AepLabSandboxSync.getAuthHeaders();
      }
      return fetch(url, Object.assign({}, opts, { headers: Object.assign({}, extra, opts.headers || {}) }));
    }

    async function readCatalog(entityType, sandbox, schemaId, includeRaw) {
      var items = [];
      var pages = [];
      var cursor = null;
      var seen = new Set();
      for (var page = 0; page < 100; page++) {
        var body = { sandbox: sandbox, entityType: entityType, limit: 50, includeRaw: includeRaw };
        if (schemaId) body.schemaId = schemaId;
        if (cursor) body.cursor = cursor;
        var res = await catalogAuthFetch('/api/decisioning/catalog/list', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        });
        if (page === 0 && res.status === 404 && window.location &&
            ['localhost', '127.0.0.1', '[::1]'].indexOf(window.location.hostname) !== -1) {
          var capability = await catalogAuthFetch('/api/local-proxy/capabilities');
          if (capability.ok) {
            var local = await capability.json();
            if (local.ok === true && local.decisioningCatalogViaAep === true) {
              return readLocalCatalog(entityType, sandbox, schemaId);
            }
          }
          throw new Error('Catalog endpoint is unavailable on this local server.');
        }
        var data = await res.json();
        if (!res.ok || !data.ok) throw new Error(data.error || 'Catalog request failed (HTTP ' + res.status + ').');
        if (entityType === 'offer-items') {
          var pageSchema = data.schema && data.schema.schemaId;
          if (typeof pageSchema !== 'string' || !pageSchema.trim() || (schemaId && pageSchema !== schemaId)) {
            throw new Error('Catalog returned a missing or inconsistent offer schema.');
          }
          schemaId = pageSchema;
        }
        var rows = includeRaw ? data.rawItems : data.items;
        if (!Array.isArray(rows) || typeof data.hasMore !== 'boolean' ||
            (data.hasMore ? typeof data.nextCursor !== 'string' || !data.nextCursor : data.nextCursor != null)) {
          throw new Error('Catalog returned an invalid paging response.');
        }
        items.push.apply(items, rows);
        pages.push(data);
        if (!data.hasMore) return { items: items, pages: pages };
        if (seen.has(data.nextCursor)) throw new Error('Catalog repeated a page cursor; inventory is incomplete.');
        seen.add(data.nextCursor);
        cursor = data.nextCursor;
      }
      throw new Error('Catalog exceeded 100 pages; inventory is incomplete.');
    }

    async function readLocalCatalog(entityType, sandbox, schemaId) {
      var path = '/data/core/dps/' + entityType;
      if (entityType === 'offer-items' && !schemaId) {
        schemaId = await autoDetectSchemaId(sandbox);
        if (!schemaId) throw new Error('Could not resolve offer schema for the local catalog.');
      }
      var items = [];
      var pages = [];
      var params = { limit: 50 };
      var seen = new Set();
      for (var page = 0; page < 100; page++) {
        var headers = { 'x-sandbox-name': sandbox };
        if (schemaId) headers['x-schema-id'] = schemaId;
        var result = await aepCall({ method: 'GET', path: path, params: params, platform_headers: headers });
        if (!result.httpOk) throw new Error(result.data.error || 'Local catalog request failed.');
        var data = result.data.platform_response || result.data;
        var rows = Array.isArray(data) ? data : data.results;
        if (!Array.isArray(rows) && data._embedded && typeof data._embedded === 'object') {
          rows = Object.values(data._embedded).find(Array.isArray);
        }
        if (!Array.isArray(rows)) throw new Error('Catalog returned an invalid page.');
        items.push.apply(items, rows);
        pages.push(data);
        var next = data._links && data._links.next;
        if (next == null) return { items: items, pages: pages };
        if (!next || typeof next.href !== 'string' || !next.href) throw new Error('Catalog returned an invalid next-page link.');
        var url;
        try { url = new URL(next.href, 'https://platform.adobe.io/data/core/dps/'); }
        catch (e) { throw new Error('Catalog returned an invalid next-page link.'); }
        if (url.origin !== 'https://platform.adobe.io' || url.username || url.password || url.hash ||
            [path, '/' + entityType].indexOf(url.pathname) === -1) {
          throw new Error('Catalog returned an unsupported next-page link.');
        }
        var nextParams = {};
        url.searchParams.forEach(function (value, key) {
          if (['limit', 'start', 'orderby', 'property'].indexOf(key) === -1) {
            throw new Error('Catalog returned unsupported next-page parameters.');
          }
          if (Object.prototype.hasOwnProperty.call(nextParams, key)) {
            nextParams[key] = [].concat(nextParams[key], value);
          } else {
            nextParams[key] = value;
          }
        });
        var limit = Number(nextParams.limit);
        if (typeof nextParams.start !== 'string' || !nextParams.start ||
            typeof nextParams.limit !== 'string' || !Number.isInteger(limit) || limit < 1 || limit > 50) {
          throw new Error('Catalog returned an incomplete next-page link.');
        }
        var cursor = url.searchParams.toString();
        if (seen.has(cursor)) throw new Error('Catalog repeated a page cursor; inventory is incomplete.');
        seen.add(cursor);
        params = nextParams;
      }
      throw new Error('Catalog exceeded 100 pages; inventory is incomplete.');
    }

    function catalogAepCall(payload) {
      var sandbox = getCatalogSandbox();
      if (sandbox) {
        var ph = payload.platform_headers || {};
        ph['x-sandbox-name'] = sandbox;
        payload.platform_headers = ph;
      }
      return aepCall(payload);
    }

    var OFFER_SCHEMA_TITLE = 'Personalized Offer Items - Experience Decisioning';

    async function autoDetectSchemaId(sandbox) {
      dcLog('Auto-detecting offer items schema in sandbox:', sandbox);
      try {
        var result = await aepCall({
          method: 'GET',
          path: '/data/foundation/schemaregistry/tenant/schemas',
          params: { limit: 100, orderby: 'title', property: 'title==' + OFFER_SCHEMA_TITLE },
          platform_headers: { accept: 'application/vnd.adobe.xed-id+json', 'x-sandbox-name': sandbox },
        });
        if (!result.httpOk) {
          dcLog('Schema search failed:', result.data);
          return null;
        }
        var pr = result.data.platform_response || result.data;
        var schemas = pr.results || [];
        if (!schemas.length && pr.length) schemas = pr;
        for (var i = 0; i < schemas.length; i++) {
          var s = schemas[i];
          if (s.title === OFFER_SCHEMA_TITLE) {
            var schemaId = s['$id'] || s['meta:altId'] || '';
            dcLog('Schema auto-detected:', schemaId);
            return schemaId;
          }
        }
        dcLog('Schema "' + OFFER_SCHEMA_TITLE + '" not found in this sandbox');
        return null;
      } catch (e) {
        dcLog('Schema auto-detect error:', e);
        return null;
      }
    }

    async function loadSchemaConfig() {
      var requestId = ++schemaRequestId;
      var sandbox = getCatalogSandbox();
      // Never let the previous sandbox's schema be used or saved for this one.
      schemaInput.value = '';
      schemaEditedByUser = false;
      if (!sandbox) return;
      // Automatic config must not overwrite or save a value the user has typed.
      function isCurrent() {
        return requestId === schemaRequestId && sandbox === getCatalogSandbox() && !schemaEditedByUser;
      }
      if (window.__aepLabSyncReady) {
        try {
          await window.__aepLabSyncReady;
        } catch (e) {}
      }
      if (!isCurrent()) return;
      try {
        var res = await catalogAuthFetch('/api/catalog/config?sandbox=' + encodeURIComponent(sandbox));
        var data = await res.json().catch(function () { return {}; });
        if (!isCurrent()) return;
        if (data.ok && data.record && data.record.schemaId) {
          schemaInput.value = data.record.schemaId;
          collapseSchema();
          return;
        }
      } catch (e) {
        if (!isCurrent()) return;
        dcLog('Catalog config load error:', e);
      }

      var detected = await autoDetectSchemaId(sandbox);
      if (!isCurrent()) return;
      if (detected) {
        schemaInput.value = detected;
        await saveSchemaToFirebase(sandbox, detected, isCurrent);
        if (isCurrent()) collapseSchema();
      } else {
        expandSchema();
      }
    }

    // The config route is last-write-wins, so saves for a sandbox are sent one at a
    // time. Each waits for the previous response, and an automatic save is skipped
    // if it is no longer wanted when its turn arrives.
    function saveSchemaToFirebase(sandbox, val, stillWanted) {
      sandbox = sandbox || getCatalogSandbox();
      val = val == null ? schemaInput.value.trim() : val;
      if (!sandbox) return Promise.resolve();
      var previous = schemaSaveQueues[sandbox] || Promise.resolve();
      var current = previous.then(async function () {
        if (stillWanted && !stillWanted()) return;
        try {
          var response = await catalogAuthFetch('/api/catalog/config', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ sandbox: sandbox, schemaId: val }),
          });
          if (!response.ok) throw new Error('Catalog config save failed (HTTP ' + response.status + ').');
          if (val && sandbox === getCatalogSandbox()) collapseSchema();
          dcLog('Schema ID saved to Firebase:', val);
        } catch (e) {
          dcLog('Schema save error:', e);
          if (!stillWanted && sandbox === getCatalogSandbox()) {
            statusEl.textContent = 'Schema could not be saved: ' + e.message;
            statusEl.className = 'status err';
          }
        }
      });
      schemaSaveQueues[sandbox] = current;
      return current;
    }

    if (schemaInput) {
      schemaInput.addEventListener('input', function () { schemaEditedByUser = true; });
    }

    if (btnSchemaSave) {
      btnSchemaSave.addEventListener('click', function () { saveSchemaToFirebase(); });
    }

    loadSchemaConfig();

    if (catalogSandboxSelect) {
      catalogSandboxSelect.addEventListener('change', function () {
        catalogRequestId++;
        tagNameMap = {};
        rankingFunctionMap = {};
        segmentNameMap = {};
        resultsEl.innerHTML = '';
        countEl.textContent = '';
        statusEl.textContent = '';
        loadSchemaConfig();
      });
    }
    window.addEventListener('aep-global-sandbox-change', function () {
      catalogRequestId++;
      tagNameMap = {};
      rankingFunctionMap = {};
      segmentNameMap = {};
      resultsEl.innerHTML = '';
      countEl.textContent = '';
      statusEl.textContent = '';
      loadSchemaConfig();
    });

    function updateSchemaVisibility() {
      if (schemaDetails) schemaDetails.style.display = activeCatalog === 'offer-items' ? '' : 'none';
    }
    updateSchemaVisibility();

    tabs.forEach(function (tab) {
      tab.addEventListener('click', function () {
        catalogRequestId++;
        tabs.forEach(function (t) { t.setAttribute('aria-selected', 'false'); });
        tab.setAttribute('aria-selected', 'true');
        activeCatalog = tab.getAttribute('data-catalog');
        statusEl.textContent = '';
        updateSchemaVisibility();
      });
    });

    function escHtml(s) {
      var d = document.createElement('div');
      d.textContent = s;
      return d.innerHTML;
    }

    function itemName(item) {
      return item.name || (item._instance && item._instance.internalName) || item.id || '(unnamed)';
    }

    function itemDescription(item) {
      return item.description || (item._instance && item._instance['repo:name']) || '';
    }

    function getDecisionItem(it) {
      return (it._experience && it._experience.decisioning && it._experience.decisioning.decisionitem) || {};
    }

    function getOfferStatus(it) {
      var oi = it._experience && it._experience.decisioning && it._experience.decisioning.offeritem;
      return (oi && oi.lifecycleStatus) || it.status || '';
    }

    function formatDate(iso) {
      if (!iso) return '—';
      try { var d = new Date(iso); return d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }); } catch (e) { return iso; }
    }

    function dateStatusClass(startIso, endIso) {
      var now = new Date();
      if (endIso) {
        var end = new Date(endIso);
        if (end < now) return 'cd-offer-expired';
      }
      if (startIso) {
        var start = new Date(startIso);
        if (start > now) return 'cd-offer-scheduled';
      }
      return 'cd-offer-active';
    }

    function dateStatusLabel(startIso, endIso) {
      var now = new Date();
      if (endIso) {
        var end = new Date(endIso);
        if (end < now) return 'Expired';
      }
      if (startIso) {
        var start = new Date(startIso);
        if (start > now) return 'Scheduled';
      }
      return 'Active';
    }

    function getTagNames(di) {
      var details = di.itemTagDetails;
      if (Array.isArray(details) && details.length) {
        return details.map(function (t) { return t.name || t.id || ''; }).filter(Boolean);
      }
      return [];
    }

    var offerSortCol = 'name';
    var offerSortAsc = true;
    var lastOfferItems = [];

    function offerSortVal(it, col) {
      var di = getDecisionItem(it);
      var cal = di.itemCalendarConstraints || {};
      switch (col) {
        case 'name':     return (di.itemName || itemName(it)).toLowerCase();
        case 'priority': return di.itemPriority != null ? di.itemPriority : -1;
        case 'start':    return cal.startDate || '';
        case 'end':      return cal.endDate || '';
        case 'status':   return dateStatusLabel(cal.startDate || '', cal.endDate || '');
        case 'tags':     return getTagNames(di).join(',').toLowerCase();
        default:         return '';
      }
    }

    function sortOfferItems(items, col, asc) {
      return items.slice().sort(function (a, b) {
        var va = offerSortVal(a, col);
        var vb = offerSortVal(b, col);
        var cmp = 0;
        if (typeof va === 'number' && typeof vb === 'number') {
          cmp = va - vb;
        } else {
          cmp = String(va).localeCompare(String(vb));
        }
        return asc ? cmp : -cmp;
      });
    }

    function buildOfferTableHtml(items) {
      var cols = [
        { key: 'name', label: 'Name' },
        { key: 'priority', label: 'Priority' },
        { key: 'start', label: 'Start date' },
        { key: 'end', label: 'End date' },
        { key: 'status', label: 'Status' },
        { key: 'tags', label: 'Tags' },
      ];
      var html = '<table class="cd-catalog-table"><thead><tr>';
      for (var c = 0; c < cols.length; c++) {
        html += '<th class="cd-sortable-th" data-sort-type="offer" data-sort-col="' + cols[c].key + '">' +
          escHtml(cols[c].label) + sortArrowFor(cols[c].key, offerSortCol, offerSortAsc) + '</th>';
      }
      html += '</tr></thead><tbody>';
      var sorted = sortOfferItems(items, offerSortCol, offerSortAsc);
      for (var i = 0; i < sorted.length; i++) {
        var it = sorted[i];
        var di = getDecisionItem(it);
        var name = di.itemName || itemName(it);
        var priority = di.itemPriority != null ? di.itemPriority : '—';
        var cal = di.itemCalendarConstraints || {};
        var startDate = cal.startDate || '';
        var endDate = cal.endDate || '';
        var cls = dateStatusClass(startDate, endDate);
        var label = dateStatusLabel(startDate, endDate);
        var tags = getTagNames(di);
        var tagsHtml = tags.length
          ? tags.map(function (t) { return '<span class="cd-offer-tag">' + escHtml(t) + '</span>'; }).join(' ')
          : '<span style="color:var(--muted)">—</span>';
        html += '<tr>' +
          '<td class="cd-offer-name">' + escHtml(name) + '</td>' +
          '<td class="cd-offer-priority">' + escHtml(String(priority)) + '</td>' +
          '<td>' + escHtml(formatDate(startDate)) + '</td>' +
          '<td class="' + cls + '">' + escHtml(formatDate(endDate)) + '</td>' +
          '<td class="cd-offer-status ' + cls + '">' + escHtml(label) + '</td>' +
          '<td>' + tagsHtml + '</td>' +
          '</tr>';
      }
      html += '</tbody></table>';
      return html;
    }

    /* ── Item Collections table ── */

    var collSortCol = 'name';
    var collSortAsc = true;
    var lastCollItems = [];
    var tagNameMap = {};

    async function resolveTagNames(sandbox) {
      var result = await readCatalog('tags', sandbox, '', false);
      var names = {};
      result.items.forEach(function (tag) {
        if (tag.id && tag.name && tag.name !== '(unnamed)') names[tag.id] = tag.name;
      });
      return names;
    }

    var COLL_COLS = [
      { key: 'name', label: 'Name' },
      { key: 'description', label: 'Description' },
      { key: 'rule', label: 'Collection rules' },
      { key: 'version', label: 'Ver.' },
      { key: 'created', label: 'Created' },
      { key: 'modified', label: 'Modified' },
    ];

    var OPERATOR_LABELS = {
      'in': 'Contains',
      'equals': 'Equals',
      'notEquals': 'Not equals',
      'greaterThan': 'Greater than',
      'greaterThanOrEquals': 'Greater than or equals',
      'lessThan': 'Less than',
      'lessThanOrEquals': 'Less than or equals',
      'contains': 'Contains',
      'startsWith': 'Starts with',
      'endsWith': 'Ends with',
      'and': 'All of',
      'or': 'Any of',
    };

    function parseCollectionRule(constraint) {
      if (!constraint || !constraint.uiModel) return null;
      try {
        var model = JSON.parse(constraint.uiModel);
        return formatUiModel(model);
      } catch (e) {
        return null;
      }
    }

    function formatUiModel(model) {
      if (!model || !model.operator) return null;
      var op = model.operator;
      if (op === 'and' || op === 'or') {
        var children = Array.isArray(model.value) ? model.value : [];
        var parts = children.map(function (child) { return formatUiModel(child); }).filter(Boolean);
        return parts.length ? parts.join(op === 'and' ? ' AND ' : ' OR ') : null;
      }
      var val = model.value || {};
      var fieldTitle = (val.meta && val.meta.left && val.meta.left.title) || '';
      var fieldType = (val.meta && val.meta.left && val.meta.left.type) || '';
      var leftPath = val.left || '';
      var isTagField = fieldType === 'tag' || leftPath.indexOf('itemTags') !== -1;
      if (!fieldTitle && isTagField) fieldTitle = 'Tags';
      var opLabel = OPERATOR_LABELS[op] || op;
      var right = val.right;
      var rightText = '';
      if (Array.isArray(right)) {
        var resolved = right.map(function (v) {
          var s = String(v);
          return (isTagField && tagNameMap[s]) ? tagNameMap[s] : s;
        });
        rightText = resolved.join(', ');
      } else if (right != null) {
        var s = String(right);
        rightText = (isTagField && tagNameMap[s]) ? tagNameMap[s] : s;
      }
      return (fieldTitle || 'Field') + ' ' + opLabel.toLowerCase() + ' ' + rightText;
    }

    function formatCollectionRules(constraints) {
      if (!Array.isArray(constraints) || !constraints.length) {
        return '<span style="color:var(--muted)">No rules</span>';
      }
      var parts = constraints.map(function (c) {
        var parsed = parseCollectionRule(c);
        if (parsed) {
          return '<span class="cd-offer-tag" style="background:var(--dash-blue,#1473e6);color:#fff;border:none">Rule</span> ' + escHtml(parsed);
        }
        return '<span style="color:var(--muted)">Custom filter</span>';
      });
      return parts.join('<br>');
    }

    function collectionRuleSortText(constraints) {
      if (!Array.isArray(constraints) || !constraints.length) return '';
      return constraints.map(function (c) {
        return parseCollectionRule(c) || '';
      }).join(' ').toLowerCase();
    }

    function collSortVal(it, col) {
      switch (col) {
        case 'name':        return (it.name || '').toLowerCase();
        case 'description': return (it.description || '').toLowerCase();
        case 'rule':         return collectionRuleSortText(it.constraints);
        case 'version':     return it.etag || 0;
        case 'created':     return it.created || '';
        case 'modified':    return it.modified || '';
        default:            return '';
      }
    }

    function buildCollTableHtml(items) {
      var html = '<table class="cd-catalog-table"><thead><tr>';
      for (var c = 0; c < COLL_COLS.length; c++) {
        html += '<th class="cd-sortable-th" data-sort-type="coll" data-sort-col="' + COLL_COLS[c].key + '">' +
          escHtml(COLL_COLS[c].label) + sortArrowFor(COLL_COLS[c].key, collSortCol, collSortAsc) + '</th>';
      }
      html += '</tr></thead><tbody>';
      var sorted = genericSort(items, collSortVal, collSortCol, collSortAsc);
      for (var i = 0; i < sorted.length; i++) {
        var it = sorted[i];
        var version = it.etag || 1;
        html += '<tr>' +
          '<td class="cd-offer-name">' + escHtml(it.name || '(unnamed)') + '</td>' +
          '<td>' + escHtml(it.description || '—') + '</td>' +
          '<td>' + formatCollectionRules(it.constraints) + '</td>' +
          '<td class="cd-offer-priority">' + version + '</td>' +
          '<td>' + escHtml(formatDate(it.created)) + '</td>' +
          '<td>' + escHtml(formatDate(it.modified)) + '</td>' +
          '</tr>';
      }
      html += '</tbody></table>';
      return html;
    }

    /* ── Selection Strategies table ── */

    var stratSortCol = 'name';
    var stratSortAsc = true;
    var lastStratItems = [];

    var STRAT_COLS = [
      { key: 'name', label: 'Name' },
      { key: 'priority', label: 'Priority' },
      { key: 'ranking', label: 'Ranking method' },
      { key: 'constraint', label: 'Profile constraint' },
      { key: 'collection', label: 'Item collection' },
      { key: 'version', label: 'Ver.' },
      { key: 'created', label: 'Created' },
      { key: 'modified', label: 'Modified' },
    ];

    var RANK_LABELS = {
      'static': 'Offer priority',
      'scoringFunction': 'Formula',
      'rankingStrategy': 'AI model',
    };

    var rankingFunctionMap = {};
    var segmentNameMap = {};

    async function loadRankingFunctions(sandbox) {
      var result = await readCatalog('ranking-formulas', sandbox, '', false);
      var functions = {};
      result.items.forEach(function (fn) {
        if (fn.id) functions[fn.id] = fn;
      });
      return functions;
    }

    async function resolveSegmentNames(strategies) {
      var ids = {};
      var names = Object.assign({}, segmentNameMap);
      strategies.forEach(function (s) {
        var pc = s.profileConstraint;
        if (pc && (pc.profileConstraintType === 'allSegments' || pc.profileConstraintType === 'anySegments')) {
          (pc.segmentIdentities || []).forEach(function (seg) {
            if (seg.id && !names[seg.id]) ids[seg.id] = true;
          });
        }
      });
      var uniqueIds = Object.keys(ids);
      if (!uniqueIds.length) return names;
      dcLog('Resolving', uniqueIds.length, 'segment name(s)…');
      await Promise.all(uniqueIds.map(async function (id) {
        try {
          var result = await catalogAepCall({ method: 'GET', path: '/data/core/ups/segment/definitions/' + id });
          if (result.httpOk) {
            var pr = result.data.platform_response || result.data;
            if (pr.name) names[id] = pr.name;
          }
        } catch (e) { /* skip */ }
      }));
      dcLog('Segment names resolved:', Object.keys(names).length);
      return names;
    }

    function formatRanking(rank) {
      if (!rank || !rank.order) return '—';
      var type = rank.order.orderEvaluationType || '';
      var label = RANK_LABELS[type] || type;
      var fnId = rank.order.function || '';
      var badgeColor = type === 'static' ? 'var(--muted)' : 'var(--dash-blue,#1473e6)';
      var html = '<span class="cd-offer-tag" style="background:' + badgeColor + ';color:#fff;border:none">' + escHtml(label) + '</span>';
      if (fnId) {
        var fnObj = rankingFunctionMap[fnId];
        if (fnObj && fnObj.name) {
          html += ' ' + escHtml(fnObj.name);
        } else {
          html += ' <code style="font-size:0.65rem;color:var(--muted)">' + escHtml(fnId) + '</code>';
        }
      }
      return html;
    }

    function formatProfileConstraint(pc) {
      if (!pc) return '—';
      var type = pc.profileConstraintType || 'none';
      if (type === 'none') return '<span style="color:var(--muted)">All visitors</span>';
      if (type === 'eligibilityRule') {
        var name = pc.eligibilityRuleName || '';
        var id = pc.eligibilityRule || '';
        var parts = '<span class="cd-offer-tag" style="background:var(--dash-blue,#1473e6);color:#fff;border:none">Decision rule</span> ';
        parts += name ? escHtml(name) : '<code style="font-size:0.7rem">' + escHtml(id) + '</code>';
        return parts;
      }
      if (type === 'allSegments' || type === 'anySegments') {
        var label = 'Audiences';
        var segs = pc.segmentIdentities || [];
        var parts = '<span class="cd-offer-tag" style="background:#e68619;color:#fff;border:none">' + escHtml(label) + '</span> ';
        if (segs.length) {
          parts += segs.map(function (s) {
            var resolved = segmentNameMap[s.id];
            return resolved
              ? escHtml(resolved)
              : '<code style="font-size:0.7rem">' + escHtml(s.id || '') + '</code>';
          }).join(', ');
        }
        return parts;
      }
      return escHtml(type);
    }

    function constraintSortText(pc) {
      if (!pc) return '';
      var type = pc.profileConstraintType || 'none';
      if (type === 'eligibilityRule') return (pc.eligibilityRuleName || pc.eligibilityRule || '').toLowerCase();
      if (type === 'allSegments' || type === 'anySegments') {
        var segs = pc.segmentIdentities || [];
        var names = segs.map(function (s) { return (segmentNameMap[s.id] || s.id || '').toLowerCase(); });
        return type + ' ' + names.join(' ');
      }
      return type;
    }

    function stratSortVal(it, col) {
      switch (col) {
        case 'name':        return (it.name || '').toLowerCase();
        case 'priority':    return (it.rank && it.rank.priority != null) ? it.rank.priority : 0;
        case 'ranking': {
          var rtype = (it.rank && it.rank.order && it.rank.order.orderEvaluationType) || '';
          var rfn = (it.rank && it.rank.order && it.rank.order.function) || '';
          var robj = rankingFunctionMap[rfn];
          return rtype + ' ' + ((robj && robj.name) || rfn);
        }
        case 'constraint':  return constraintSortText(it.profileConstraint);
        case 'collection':  return (it.optionSelection && it.optionSelection.filterName) || '';
        case 'version':     return it.etag || 0;
        case 'created':     return it.created || '';
        case 'modified':    return it.modified || '';
        default:            return '';
      }
    }

    function buildStratTableHtml(items) {
      var html = '<table class="cd-catalog-table"><thead><tr>';
      for (var c = 0; c < STRAT_COLS.length; c++) {
        html += '<th class="cd-sortable-th" data-sort-type="strat" data-sort-col="' + STRAT_COLS[c].key + '">' +
          escHtml(STRAT_COLS[c].label) + sortArrowFor(STRAT_COLS[c].key, stratSortCol, stratSortAsc) + '</th>';
      }
      html += '</tr></thead><tbody>';
      var sorted = genericSort(items, stratSortVal, stratSortCol, stratSortAsc);
      for (var i = 0; i < sorted.length; i++) {
        var it = sorted[i];
        var priority = (it.rank && it.rank.priority != null) ? it.rank.priority : '—';
        var collection = (it.optionSelection && it.optionSelection.filterName) || '—';
        var version = it.etag || 1;
        html += '<tr>' +
          '<td class="cd-offer-name">' + escHtml(it.name || '(unnamed)') + '</td>' +
          '<td class="cd-offer-priority">' + escHtml(String(priority)) + '</td>' +
          '<td>' + formatRanking(it.rank) + '</td>' +
          '<td>' + formatProfileConstraint(it.profileConstraint) + '</td>' +
          '<td>' + escHtml(collection) + '</td>' +
          '<td class="cd-offer-priority">' + version + '</td>' +
          '<td>' + escHtml(formatDate(it.created)) + '</td>' +
          '<td>' + escHtml(formatDate(it.modified)) + '</td>' +
          '</tr>';
      }
      html += '</tbody></table>';
      return html;
    }

    /* ── Shared sort helpers ── */

    function sortArrowFor(col, activeCol, asc) {
      if (col !== activeCol) return ' <span class="cd-sort-arrow cd-sort-none">⇅</span>';
      return asc ? ' <span class="cd-sort-arrow">▲</span>' : ' <span class="cd-sort-arrow">▼</span>';
    }

    function genericSort(items, valFn, col, asc) {
      return items.slice().sort(function (a, b) {
        var va = valFn(a, col);
        var vb = valFn(b, col);
        var cmp = (typeof va === 'number' && typeof vb === 'number') ? va - vb : String(va).localeCompare(String(vb));
        return asc ? cmp : -cmp;
      });
    }

    function attachCatalogSortListeners(catalogKey) {
      resultsEl.querySelectorAll('.cd-sortable-th').forEach(function (th) {
        th.addEventListener('click', function () {
          var col = th.getAttribute('data-sort-col');
          var type = th.getAttribute('data-sort-type');

          if (type === 'offer') {
            if (offerSortCol === col) offerSortAsc = !offerSortAsc;
            else { offerSortCol = col; offerSortAsc = true; }
          } else if (type === 'coll') {
            if (collSortCol === col) collSortAsc = !collSortAsc;
            else { collSortCol = col; collSortAsc = true; }
          } else if (type === 'strat') {
            if (stratSortCol === col) stratSortAsc = !stratSortAsc;
            else { stratSortCol = col; stratSortAsc = true; }
          }
          rerenderCatalogTable(catalogKey);
        });
      });
    }

    function rerenderCatalogTable(catalogKey) {
      var tableHtml;
      if (catalogKey === 'offer-items') tableHtml = buildOfferTableHtml(lastOfferItems);
      else if (catalogKey === 'item-collections') tableHtml = buildCollTableHtml(lastCollItems);
      else if (catalogKey === 'selection-strategies') tableHtml = buildStratTableHtml(lastStratItems);
      else return;
      var rawPre = resultsEl.querySelector('#catalogRawPre');
      var rawState = rawPre && !rawPre.hidden;
      resultsEl.innerHTML = tableHtml +
        '<button type="button" class="cd-catalog-raw-toggle" id="catalogRawToggle">' + (rawState ? 'Hide raw JSON' : 'Show raw JSON') + '</button>' +
        '<pre id="catalogRawPre"' + (rawState ? '' : ' hidden') + '>' + escHtml(JSON.stringify(lastCatalogRaw, null, 2)) + '</pre>';
      attachCatalogSortListeners(catalogKey);
      document.getElementById('catalogRawToggle').addEventListener('click', function () {
        var pre = document.getElementById('catalogRawPre');
        var showing = !pre.hidden;
        pre.hidden = showing;
        this.textContent = showing ? 'Show raw JSON' : 'Hide raw JSON';
      });
    }

    function renderCards(items, catalogKey) {
      if (!items.length) {
        resultsEl.innerHTML = '<div class="cd-catalog-empty">No ' + escHtml(catalogKey.replace(/-/g, ' ')) + ' found in this sandbox.</div>';
        return;
      }

      var html;
      if (catalogKey === 'offer-items') {
        lastOfferItems = items;
        html = buildOfferTableHtml(items);
      } else if (catalogKey === 'item-collections') {
        lastCollItems = items;
        html = buildCollTableHtml(items);
      } else if (catalogKey === 'selection-strategies') {
        lastStratItems = items;
        html = buildStratTableHtml(items);
      }

      html += '<button type="button" class="cd-catalog-raw-toggle" id="catalogRawToggle">Show raw JSON</button>';
      html += '<pre id="catalogRawPre" hidden>' + escHtml(JSON.stringify(lastCatalogRaw, null, 2)) + '</pre>';
      resultsEl.innerHTML = html;
      attachCatalogSortListeners(catalogKey);
      document.getElementById('catalogRawToggle').addEventListener('click', function () {
        var pre = document.getElementById('catalogRawPre');
        var showing = !pre.hidden;
        pre.hidden = showing;
        this.textContent = showing ? 'Show raw JSON' : 'Hide raw JSON';
      });
    }

    if (btnFetch) {
      btnFetch.addEventListener('click', async function () {
        var catalogKey = activeCatalog;
        var sandbox = getCatalogSandbox();
        var requestId = ++catalogRequestId;
        if (CATALOG_TYPES.indexOf(catalogKey) === -1) return;
        statusEl.textContent = 'Loading…';
        statusEl.className = 'status';
        countEl.textContent = '';
        resultsEl.innerHTML = '';
        lastCatalogRaw = null;

        try {
          var result = await readCatalog(catalogKey, sandbox, catalogKey === 'offer-items' ? schemaInput.value.trim() : '', true);
          if (requestId !== catalogRequestId || sandbox !== getCatalogSandbox()) return;
          var items = result.items;
          if (catalogKey === 'selection-strategies') {
            var ranking = await loadRankingFunctions(sandbox);
            if (requestId !== catalogRequestId || sandbox !== getCatalogSandbox()) return;
            var segments = await resolveSegmentNames(items);
            if (requestId !== catalogRequestId || sandbox !== getCatalogSandbox()) return;
            rankingFunctionMap = ranking;
            segmentNameMap = segments;
          }
          if (catalogKey === 'item-collections') {
            statusEl.textContent = 'Resolving tag names…';
            var names = await resolveTagNames(sandbox);
            if (requestId !== catalogRequestId || sandbox !== getCatalogSandbox()) return;
            tagNameMap = names;
          }
          if (requestId !== catalogRequestId || sandbox !== getCatalogSandbox()) return;
          lastCatalogRaw = result.pages;
          countEl.textContent = items.length + ' item' + (items.length !== 1 ? 's' : '');
          statusEl.textContent = 'Loaded.';
          statusEl.className = 'status ok';
          renderCards(items, catalogKey);
        } catch (e) {
          if (requestId !== catalogRequestId || sandbox !== getCatalogSandbox()) return;
          dcLog('Catalog ✗', e);
          statusEl.textContent = 'Catalog could not be fully loaded: ' + e.message;
          statusEl.className = 'status err';
        }
      });
    }
  })();

  dcLog('initialized');
})();
