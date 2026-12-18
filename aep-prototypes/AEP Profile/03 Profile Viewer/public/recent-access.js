/** Local history retains stored entries; display always rechecks shared eligibility. */
(function (global) {
  'use strict';
  var STORAGE_KEY = 'aepProfileViewerRecentAccess_v1';
  var MAX_STORED = 12;
  var DISPLAY_LIMIT = 5;
  var recordRequested = false;
  var requestedTable = '';
  var lastRecorded = '';
  // These legacy tools are outside the sidebar, not a second destination registry.
  var LEGACY_PAGES = {
    'reporting.html': 'Reporting overview',
    'agentic-ai.html': 'Agentic AI architecture',
    'event-generator.html': 'Event generator',
    'call-center-demo.html': 'FNB - Call centre',
    'events-trigger.html': 'Events trigger',
    'firebase-hosting.html': 'Firebase images',
    'ajo-journey-events.html': 'AJO journey events',
    'search.html': 'Search profiles',
    'search-by-attribute.html': 'Search by attribute',
    'profile.html': 'Profile attributes',
    'oldmutual-wealth.html': 'Old Mutual Wealth',
  };
  var LEGACY_REDIRECTS = {
    'mobile-demo.html': 'fnb-demo.html',
    'mobile-demo-apalmer.html': 'fnb-demo.html',
  };

  function load() {
    try {
      var value = JSON.parse(global.localStorage.getItem(STORAGE_KEY) || '{}');
      return Array.isArray(value.items) ? value.items : [];
    } catch (error) { return []; }
  }

  function save(items) {
    try { global.localStorage.setItem(STORAGE_KEY, JSON.stringify({ items: items })); }
    catch (error) { console.warn('[recent-access] Local history could not be saved.', error); }
  }

  function resolve(href) {
    if (!global.AepLabNav) return null;
    var raw = String(href || '');
    var key = raw.replace(/^\/profile-viewer\//, '');
    var record = global.AepLabNav.findDestination(LEGACY_REDIRECTS[key] || raw);
    if (record) {
      if (!global.AepLabNav.isEligible(record)) return null;
      return { id: record.route, href: record.href, name: record.label, svg: record.ico || '', type: record.group };
    }
    if (LEGACY_PAGES[key]) {
      var profileAccess = global.AepLabNav.findDestination('index.html');
      if (!profileAccess || !global.AepLabNav.isEligible(profileAccess)) return null;
      return { id: key, href: key, name: LEGACY_PAGES[key], svg: '', type: 'Legacy tool' };
    }
    return null;
  }

  function recordCurrentPage() {
    recordRequested = true;
    var path = global.location.pathname + global.location.search + global.location.hash;
    var record = resolve(path);
    if (!record || /\/home(?:-new)?\.html$/.test(record.id) || lastRecorded === path) return;
    lastRecorded = path;
    var items = load().filter(function (item) { return item && item.id !== record.id && item.href !== record.href; });
    items.unshift({ id: record.id, name: record.name, href: record.href, lastAccess: new Date().toISOString() });
    save(items.slice(0, MAX_STORED));
  }

  function getRecentForDisplay() {
    return load().map(function (item) {
      var record = item && resolve(item.href || item.id);
      return record ? Object.assign({}, record, { lastAccess: item.lastAccess }) : null;
    }).filter(Boolean).slice(0, DISPLAY_LIMIT);
  }

  function renderHomeRecentTable(tbodyId) {
    requestedTable = tbodyId || 'homeRecentAccessBody';
    var tbody = global.document.getElementById(requestedTable);
    if (!tbody) return;
    var records = getRecentForDisplay();
    tbody.replaceChildren();
    if (!records.length) {
      var emptyRow = tbody.insertRow();
      var empty = emptyRow.insertCell();
      empty.colSpan = 4;
      empty.textContent = 'Your permitted recently accessed work will appear here.';
      return;
    }
    records.forEach(function (record) {
      var row = tbody.insertRow();
      var name = row.insertCell();
      var link = document.createElement('a');
      link.className = 'home-ajo-recent-link';
      link.href = record.href;
      link.textContent = record.name;
      name.appendChild(link);
      var type = row.insertCell();
      // Icons come only from the shared static NAV, never from stored history.
      if (record.svg) {
        var icon = document.createElement('span');
        icon.setAttribute('aria-hidden', 'true');
        icon.innerHTML = record.svg;
        type.appendChild(icon);
      }
      type.appendChild(document.createTextNode(record.type));
      row.insertCell().textContent = '-';
      var date = new Date(record.lastAccess);
      row.insertCell().textContent = Number.isNaN(date.getTime()) ? '-' : date.toLocaleString('en-GB');
    });
  }

  global.addEventListener('aep-lab-nav-updated', function () {
    if (recordRequested) recordCurrentPage();
    if (requestedTable) renderHomeRecentTable(requestedTable);
  });
  global.AEPRecentAccess = { recordCurrentPage: recordCurrentPage, renderHomeRecentTable: renderHomeRecentTable,
    getRecentForDisplay: getRecentForDisplay, _storageKey: STORAGE_KEY };
})(window);
