/**
 * Month-aware product release summary for home-new.html.
 * Reads GET /api/release-notes/summary on load and every 30 min; bundled catalog is an
 * explicitly labelled archive used only when the API fails.
 */
(function attachHomeReleaseSummary(global) {
  'use strict';

  var API_PATH = '/api/release-notes/summary';
  var COMPACT_LIMIT = 8;
  var LIVE_PERIOD_ID = '__live__';
  var AUTO_REFRESH_MS = 30 * 60 * 1000;

  function getCatalog() {
    return global.HomeReleaseCatalog || null;
  }

  function getProductOrder() {
    var cat = getCatalog();
    return (state.data && state.data.productOrder) || (cat && cat.productOrder) || [];
  }

  function getPeriodEntry(periodId) {
    var cat = getCatalog();
    if (!cat || !cat.periods) return null;
    return cat.periods[periodId] || null;
  }

  function buildSampleFromCatalog(periodId) {
    var entry = getPeriodEntry(periodId);
    if (!entry) return null;
    return {
      period: entry.period,
      fetchedAt: entry.fetchedAt,
      sourceUrl: entry.sourceUrl,
      periodId: entry.id,
      products: entry.products,
      source: 'archive',
    };
  }

  var state = {
    activeProduct: 'cdp',
    activePeriodId: LIVE_PERIOD_ID,
    data: null,
    live: null,
    lastFetchAt: 0,
    loading: false,
    error: '',
  };

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function badgeClass(badge) {
    var map = {
      GA: 'positive',
      Beta: 'notice',
      LA: 'info',
      New: 'info',
      Soon: 'notice',
      Fix: 'neutral',
      Infra: 'neutral',
    };
    return 'home-release-status-badge--' + (map[badge] || 'info');
  }

  function formatFetched(iso) {
    try {
      return new Date(iso).toLocaleString('en-GB', {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        timeZone: 'UTC',
        timeZoneName: 'short',
      });
    } catch (_e) {
      return '—';
    }
  }

  function totalItems(product) {
    return (product.sections || []).reduce(function (n, sec) {
      return n + (sec.items ? sec.items.length : 0);
    }, 0);
  }

  function currentMonth() {
    return new Date().toISOString().slice(0, 7);
  }

  function monthLabel(id) {
    return new Date(id + '-01T00:00:00Z').toLocaleString('en-GB', {
      month: 'long', year: 'numeric', timeZone: 'UTC',
    });
  }

  function selectedMonth() {
    return state.activePeriodId === LIVE_PERIOD_ID ? currentMonth() : state.activePeriodId;
  }

  function safeLink(url) {
    try {
      var parsed = new URL(url);
      return parsed.protocol === 'https:' && !parsed.username && !parsed.password ? parsed.href : '';
    } catch (_e) {
      return '';
    }
  }

  function sourceLink(url, label) {
    var href = safeLink(url);
    return href ? '<a class="home-release-source-link" href="' + esc(href) +
      '" target="_blank" rel="noopener">' + esc(label) + '</a>' : '';
  }

  function getProduct(id) {
    var product = state.data && state.data.products && state.data.products[id];
    if (!product || !product.releases) return product;
    var month = selectedMonth();
    var releases = product.releases.filter(function (entry) {
      return entry.periodId <= month && entry.sections.length;
    });
    var periodId = releases.length ? releases[0].periodId : null;
    var sections = [];
    releases.filter(function (entry) { return entry.periodId === periodId; }).forEach(function (entry) {
      entry.sections.forEach(function (section) {
        sections.push({
          title: section.title,
          items: section.items.map(function (item) {
            return Object.assign({}, item, {
              availableOn: item.availableOn || entry.releaseDate,
              sourceUrl: entry.sourceUrl,
            });
          }),
        });
      });
    });
    return Object.assign({}, product, {
      periodId: periodId,
      period: periodId ? monthLabel(periodId) : '',
      sections: sections,
      highlights: sections.reduce(function (items, section) { return items.concat(section.items); }, []),
    });
  }

  function productNote(product) {
    if (!product.releases) return 'Archived snapshot · ' + state.data.period;
    var note = product.periodId === selectedMonth()
      ? 'Release notes: ' + product.period + '. Availability varies; upcoming changes are labelled.'
      : product.periodId
        ? 'No ' + monthLabel(selectedMonth()) + ' updates found in the checked source. Latest known: ' + product.period + '.'
        : 'No verified release notes available for ' + monthLabel(selectedMonth()) + '.';
    if (product.status === 'stale') note += ' Source refresh failed; showing last-known-good data.';
    if (product.status === 'unavailable') note += ' Source unavailable; the count is unknown.';
    if (product.lastSuccessAt) note += ' Last successful check: ' + formatFetched(product.lastSuccessAt) + '.';
    return note;
  }

  function isUpcoming(item) {
    return item.badge === 'Soon' || Boolean(item.availableOn && item.availableOn > new Date().toISOString().slice(0, 10));
  }

  function card(item) {
    var upcoming = isUpcoming(item);
    var badge = upcoming ? 'Soon' : item.badge;
    return '<article class="home-release-sp-card">' +
      '<div class="home-release-sp-card__head"><h4 class="home-release-sp-card__title">' +
      esc(item.title) + '</h4>' +
      (badge ? '<span class="home-release-status-badge ' + badgeClass(badge) + '">' +
        esc(upcoming ? 'Upcoming' : badge) + '</span>' : '') + '</div>' +
      '<p class="home-release-sp-card__body">' + esc(item.body) + '</p>' +
      (item.availableOn ? '<span class="home-release-item-date">' +
        (upcoming ? 'Expected availability: ' : 'Availability date: ') + esc(item.availableOn) + '</span>' : '') +
      sourceLink(item.sourceUrl, 'Official release notes') + '</article>';
  }

  function setText(id, text) {
    var el = document.getElementById(id);
    if (el) el.textContent = text;
  }

  function renderPeriodSelect() {
    var selectEl = document.getElementById('homeReleasePeriodSelect');
    var cat = getCatalog();
    if (!selectEl) return;

    if (!selectEl.getAttribute('data-bound')) {
      selectEl.setAttribute('data-bound', '1');
      selectEl.addEventListener('change', function () {
        if (selectEl.value === LIVE_PERIOD_ID || /^\d{4}-\d{2}$/.test(selectEl.value)) {
          if (state.live) applyData(state.live, selectEl.value);
          return;
        }
        var bundled = buildSampleFromCatalog(selectEl.value);
        if (bundled) applyData(bundled, selectEl.value);
      });
    }

    function option(value, label) {
      return (
        '<option value="' +
        esc(value) +
        '"' +
        (value === state.activePeriodId ? ' selected' : '') +
        '>' +
        esc(label) +
        '</option>'
      );
    }

    var options = [];
    if (state.live && state.live.schemaVersion === 3) {
      options.push(option(LIVE_PERIOD_ID, monthLabel(currentMonth()) + ' (current month)'));
      var months = new Set();
      for (var offset = 1; offset <= 5; offset++) {
        var date = new Date(currentMonth() + '-01T00:00:00Z');
        date.setUTCMonth(date.getUTCMonth() - offset);
        months.add(date.toISOString().slice(0, 7));
      }
      Object.keys(state.live.products).forEach(function (id) {
        state.live.products[id].releases.forEach(function (entry) {
          if (entry.periodId < currentMonth()) months.add(entry.periodId);
        });
      });
      Array.from(months).sort().reverse().forEach(function (id) {
        options.push(option(id, monthLabel(id)));
      });
    }
    ((cat && cat.periodOrder) || []).forEach(function (id) {
      var entry = cat.periods[id];
      if (!entry) return;
      options.push(option(id, (entry.period || entry.label) + ' (archived)'));
    });
    selectEl.innerHTML = options.join('');
  }

  function sourceLabel(data) {
    if (!data) return '';
    if (data.source === 'archive' || data.source === 'fallback') return 'Archived snapshot';
    return 'Checked';
  }

  function renderTabs() {
    var tabsEl = document.getElementById('homeReleaseTabs');
    if (!tabsEl || !state.data) return;
    var order = getProductOrder();
    tabsEl.innerHTML = order
      .map(function (id) {
        var p = getProduct(id);
        if (!p) return '';
        var count = p.status === 'unavailable' || (p.releases && !p.periodId) ? '?' : totalItems(p);
        var selected = id === state.activeProduct;
        return (
          '<button type="button" class="home-release-sp-tab" role="tab" aria-selected="' +
          (selected ? 'true' : 'false') +
          '" data-product="' +
          esc(id) +
          '" title="' + esc(p.name + (p.status === 'stale' ? ' — source refresh failed' : '')) + '">' +
          esc(p.shortName) +
          '<span class="home-release-sp-tab-count">' +
          count +
          '</span></button>'
        );
      })
      .join('');

    tabsEl.querySelectorAll('.home-release-sp-tab').forEach(function (btn) {
      btn.addEventListener('click', function () {
        state.activeProduct = btn.getAttribute('data-product');
        renderTabs();
        renderCompact();
        var drawer = document.getElementById('homeReleaseDrawer');
        if (drawer && drawer.classList.contains('home-release-drawer--open')) renderDrawer();
      });
    });
  }

  function renderCompact() {
    var gridEl = document.getElementById('homeReleaseGrid');
    var footEl = document.getElementById('homeReleaseFootNote');
    if (!gridEl || !state.data) return;
    var p = getProduct(state.activeProduct);
    if (!p) return;

    var items = (p.highlights || []).slice(0, COMPACT_LIMIT);
    setText('homeReleaseProductMeta', productNote(p));
    var productMeta = document.getElementById('homeReleaseProductMeta');
    if (productMeta) productMeta.insertAdjacentHTML('beforeend', ' ' + sourceLink(p.releaseNotesUrl, 'View source'));
    gridEl.innerHTML = items.length ? items.map(card).join('')
      : '<p class="home-release-state">No verified highlights to display. ' +
        sourceLink(p.releaseNotesUrl, 'Check official release notes') + '</p>';

    var total = (p.highlights || []).length;
    if (footEl) {
      footEl.textContent = p.status === 'unavailable' ? 'Count unavailable · ' + p.name :
        'Showing ' +
        items.length +
        ' of ' +
        total +
        ' highlights · ' + p.name + (p.period ? ' · ' + p.period : '');
    }
  }

  function renderDrawer() {
    var p = getProduct(state.activeProduct);
    if (!p) return;
    var drawerTitle = document.getElementById('homeReleaseDrawerTitle');
    var sectionsEl = document.getElementById('homeReleaseDrawerSections');
    if (drawerTitle) {
      drawerTitle.innerHTML =
        esc(p.name) +
        ' — <span class="home-release-drawer__title-accent">' +
        esc(p.period || state.data.period || '') +
        '</span>';
    }
    setText('homeReleaseDrawerDesc', productNote(p));
    var desc = document.getElementById('homeReleaseDrawerDesc');
    if (desc) desc.insertAdjacentHTML('beforeend', ' ' + sourceLink(p.releaseNotesUrl, 'View source'));
    if (!sectionsEl) return;
    sectionsEl.innerHTML = (p.sections || [])
      .map(function (sec) {
        return (
          '<section class="home-release-section">' +
          '<h3 class="home-release-section__title">' +
          esc(sec.title) +
          '</h3>' +
          '<div class="home-release-card-grid">' +
          sec.items
            .map(card)
            .join('') +
          '</div></section>'
        );
      })
      .join('') || '<p class="home-release-state">No verified highlights to display.</p>';
  }

  function openDrawer() {
    renderDrawer();
    var drawer = document.getElementById('homeReleaseDrawer');
    var backdrop = document.getElementById('homeReleaseBackdrop');
    if (drawer) {
      drawer.classList.add('home-release-drawer--open');
      drawer.setAttribute('aria-hidden', 'false');
    }
    if (backdrop) backdrop.hidden = false;
    document.body.style.overflow = 'hidden';
  }

  function closeDrawer() {
    var drawer = document.getElementById('homeReleaseDrawer');
    var backdrop = document.getElementById('homeReleaseBackdrop');
    if (drawer) {
      drawer.classList.remove('home-release-drawer--open');
      drawer.setAttribute('aria-hidden', 'true');
    }
    if (backdrop) backdrop.hidden = true;
    document.body.style.overflow = '';
  }

  function showLoading() {
    var body = document.getElementById('homeReleasePanelBody');
    if (body) {
      body.innerHTML =
        '<div class="home-release-state" role="status">' +
        '<div class="home-release-state__ring" aria-hidden="true"></div>' +
        'Fetching latest from Experience League…</div>';
    }
  }

  function showError(msg) {
    var alertEl = document.getElementById('homeReleaseAlert');
    if (alertEl) {
      alertEl.hidden = false;
      alertEl.innerHTML = '<strong>Could not refresh release notes</strong>' + esc(msg);
    }
  }

  function hideError() {
    var alertEl = document.getElementById('homeReleaseAlert');
    if (alertEl) {
      alertEl.hidden = true;
      alertEl.innerHTML = '';
    }
  }

  function restoreBodyShell() {
    var body = document.getElementById('homeReleasePanelBody');
    if (!body) return;
    body.innerHTML =
      '<p class="home-release-product-meta" id="homeReleaseProductMeta"></p>' +
      '<div class="home-release-card-grid" id="homeReleaseGrid" aria-live="polite"></div>';
  }

  function renderMeta() {
    if (!state.data) return;
    var periodEl = document.getElementById('homeReleasePeriod');
    if (periodEl) periodEl.textContent = state.data.schemaVersion === 3 ? monthLabel(selectedMonth()) : state.data.period || '—';
    var tsEl = document.getElementById('homeReleaseTimestamp');
    if (tsEl) {
      var label = sourceLabel(state.data);
      tsEl.textContent = state.data.fetchedAt
        ? label + ' · ' + formatFetched(state.data.fetchedAt)
        : label;
      tsEl.setAttribute('data-source', state.data.source || '');
    }
    var meta = state.data.meta;
    var health = document.getElementById('homeReleaseHealth');
    if (health) {
      var failed = meta ? Object.keys(meta.sources).filter(function (id) { return meta.sources[id].status === 'failed'; }) : [];
      var warning = !meta || !meta.lastScheduledAt || meta.overdue || meta.lastRunStatus !== 'success';
      health.setAttribute('data-health', warning ? 'warning' : 'current');
      health.textContent = !meta ? 'Archived snapshot — not current release data.'
        : (meta.overdue ? 'Refresh overdue. ' : '') +
          (meta.lastRunStatus === 'failed' ? 'Refresh failed. ' : failed.length ? 'Some sources failed: ' + failed.join(', ') + '. ' : '') +
          'Daily background refresh. ' +
          (meta.lastScheduledAt ? 'Last background run: ' + formatFetched(meta.lastScheduledAt) + '. ' : 'Background run not yet recorded. ') +
          (meta.lastSuccessAt ? 'Last full success: ' + formatFetched(meta.lastSuccessAt) + '. ' : 'No fully successful check recorded. ') +
          (meta.nextRefreshAt ? 'Next expected: ' + formatFetched(meta.nextRefreshAt) + '.' : '');
    }
    setText('homeReleaseCoverage', state.data.schemaVersion === 3
      ? getProductOrder().length + ' product areas · Official release notes · AJO grouped by capability'
      : 'Historical bundled product coverage');
    renderPeriodSelect();
  }

  function renderAll() {
    hideError();
    restoreBodyShell();
    renderMeta();
    renderTabs();
    renderCompact();
    var drawer = document.getElementById('homeReleaseDrawer');
    if (drawer && drawer.classList.contains('home-release-drawer--open')) renderDrawer();
    if (state.error) showError(state.error);
  }

  function applyData(data, periodKey) {
    state.data = data;
    state.activePeriodId = periodKey || LIVE_PERIOD_ID;
    var order = getProductOrder();
    if (order.indexOf(state.activeProduct) === -1 || !data.products[state.activeProduct]) state.activeProduct = order[0] || 'cdp';
    renderAll();
  }

  function defaultBundledData() {
    var cat = getCatalog();
    var periodId = (cat && cat.defaultPeriodId) || state.activePeriodId;
    return buildSampleFromCatalog(periodId);
  }

  function fetchSummary(forceRefresh, background) {
    if (state.loading) return;
    state.loading = true;
    state.lastFetchAt = Date.now();
    if (!background) hideError();
    var btn = document.getElementById('homeReleaseRefresh');
    if (btn) {
      btn.disabled = true;
      btn.classList.add('is-loading');
    }
    if (!background) showLoading();

    var url = API_PATH + (forceRefresh ? '?refresh=1' : '');
    fetch(url, { credentials: 'same-origin' })
      .then(function (res) {
        if (!res.ok) throw new Error('HTTP ' + res.status);
        return res.json();
      })
      .then(function (payload) {
        if (!payload || !payload.products || payload.schemaVersion !== 3) throw new Error('Release service update required');
        state.error = '';
        state.live = payload;
        if (!background) {
          applyData(payload, state.activePeriodId === LIVE_PERIOD_ID || /^\d{4}-\d{2}$/.test(state.activePeriodId)
            ? state.activePeriodId : LIVE_PERIOD_ID);
        } else if (state.data && state.data.schemaVersion === 3) {
          applyData(payload, state.activePeriodId);
        } else {
          renderPeriodSelect();
        }
      })
      .catch(function (err) {
        state.error = ' (' + ((err && err.message) || 'request failed') + ') — ' +
          (state.data ? 'retaining previously displayed data.' : 'showing an archived snapshot.');
        if (state.data) {
          renderAll();
          return;
        }
        var bundled = defaultBundledData();
        if (bundled) applyData(bundled, (getCatalog() || {}).defaultPeriodId);
        showError(state.error);
      })
      .finally(function () {
        state.loading = false;
        if (btn) {
          btn.disabled = false;
          btn.classList.remove('is-loading');
        }
      });
  }

  function init() {
    var root = document.getElementById('homeReleasePanel');
    if (!root || root.getAttribute('data-home-release-init') === '1') return;
    root.setAttribute('data-home-release-init', '1');

    fetchSummary(false);

    // Keep the panel current without a manual refresh: re-poll the cached endpoint.
    global.setInterval(function () {
      if (document.visibilityState === 'visible') fetchSummary(false, true);
    }, AUTO_REFRESH_MS);
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'visible' && Date.now() - state.lastFetchAt > AUTO_REFRESH_MS) {
        fetchSummary(false, true);
      }
    });

    var refreshBtn = document.getElementById('homeReleaseRefresh');
    if (refreshBtn) {
      refreshBtn.addEventListener('click', function () {
        fetchSummary(true);
      });
    }

    ['homeReleaseExpand', 'homeReleaseExpandFoot'].forEach(function (id) {
      var el = document.getElementById(id);
      if (el) el.addEventListener('click', openDrawer);
    });

    var closeBtn = document.getElementById('homeReleaseDrawerClose');
    if (closeBtn) closeBtn.addEventListener('click', closeDrawer);

    var backdrop = document.getElementById('homeReleaseBackdrop');
    if (backdrop) backdrop.addEventListener('click', closeDrawer);

    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') closeDrawer();
    });

    initReleaseCollapse();
  }

  function initReleaseCollapse() {
    var panel = document.getElementById('homeReleasePanel');
    var btn = document.getElementById('homeReleaseCollapseBtn');
    if (!panel || !btn || btn.getAttribute('data-bound') === '1') return;
    btn.setAttribute('data-bound', '1');

    var storageKey = 'aepHomeReleaseCollapsed';
    var collapsed = false;
    try {
      collapsed = localStorage.getItem(storageKey) === '1';
    } catch (_e) {}

    function apply(collapsedState) {
      panel.classList.toggle('home-release-panel--collapsed', collapsedState);
      btn.setAttribute('aria-expanded', collapsedState ? 'false' : 'true');
      btn.title = collapsedState ? 'Expand release highlights' : 'Collapse release highlights';
    }

    apply(collapsed);

    btn.addEventListener('click', function () {
      collapsed = !collapsed;
      apply(collapsed);
      try {
        localStorage.setItem(storageKey, collapsed ? '1' : '0');
      } catch (_e) {}
    });
  }

  function boot() {
    if (document.getElementById('homeReleasePanel')) {
      init();
      return;
    }
    global.addEventListener('aep-deferred-dashboard-mounted', init, { once: true });
  }

  global.HomeReleaseSummary = { init: init, fetchSummary: fetchSummary, boot: boot };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})(window);
