/**
 * Decision lab Edge — workflow: provision (schema/dataset), save config, load Launch URL from Firebase.
 * Placement fragments: dynamic rows → preview mounts (cd-edge-{key}).
 */
(function (global) {
  'use strict';

  /** Aligned with functions/decisionLabConfigStore.js sanitizePlacements (max 8). */
  var MAX_PLACEMENTS = 8;

  var DEFAULT_PLACEMENTS = [
    { key: 'topRibbon', fragment: 'TopRibbon', label: 'Top ribbon', type: 'exd' },
    { key: 'hero', fragment: 'hero-banner', label: 'Hero banner', type: 'exd' },
    { key: 'contentCard', fragment: 'ContentCardContainer', label: 'Content card', type: 'contentCard' },
  ];
  var PLACEMENT_TYPES = ['exd', 'contentCard'];
  function inferPlacementTypeFromFragment(fragment) {
    return /content\s*card|message\s*feed|cardcontainer/i.test(String(fragment || ''))
      ? 'contentCard'
      : 'exd';
  }

  function schedulePlacementSave() {
    if (placementSaveTimer) clearTimeout(placementSaveTimer);
    var scheduledSandbox = sandboxName();
    setMsg(el('cdLabPlacementSaveStatus'), 'Placement changes pending…', '');
    placementSaveTimer = setTimeout(async function () {
      placementSaveTimer = null;
      if (!scheduledSandbox) {
        setMsg(el('cdLabPlacementSaveStatus'), 'Select a sandbox to save placement changes.', 'err');
        return;
      }
      if (sandboxName() !== scheduledSandbox) {
        setMsg(el('cdLabPlacementSaveStatus'), 'Sandbox changed before saving; the previous sandbox was not updated.', 'err');
        return;
      }
      var validation = validatePlacementKeysForSave();
      if (!validation.ok) {
        setMsg(el('cdLabPlacementSaveStatus'), validation.msg, 'err');
        return;
      }
      try {
        setMsg(el('cdLabPlacementSaveStatus'), 'Saving placements…', '');
        var data = await saveConfigPatch({
          sandbox: scheduledSandbox,
          placements: getPlacementsFromForm(),
        });
        if (!data.ok) {
          setMsg(el('cdLabPlacementSaveStatus'), data.error || 'Placement save failed.', 'err');
          return;
        }
        if (sandboxName() === scheduledSandbox && !placementSaveTimer) {
          setMsg(el('cdLabPlacementSaveStatus'), 'Placements saved to Firebase for this sandbox.', 'ok');
        }
      } catch (e) {
        setMsg(el('cdLabPlacementSaveStatus'), String(e && e.message || e), 'err');
      }
    }, 700);
  }

  function renderLastLaunchPublish(record) {
    var status = el('cdLabPublishStatus');
    if (!status) return;
    var info = record && record.lastLaunchPublish;
    if (!info || typeof info !== 'object') {
      setMsg(status, '', '');
      return;
    }
    var when = info.publishedAt ? new Date(info.publishedAt).toLocaleString() : 'unknown time';
    setMsg(
      status,
      'Last successful publish: ' + (info.environmentName || 'Development') +
        ' · build ' + (info.buildStatus || 'succeeded') +
        (info.buildId ? ' (' + info.buildId + ')' : '') + ' · ' + when + '.',
      'ok'
    );
  }

  var placementRowSeq = 0;
  var configWriteQueue = Promise.resolve();
  var placementSaveTimer = null;

  function saveConfigPatch(patch) {
    var requestPatch = Object.assign({ sandbox: sandboxName() }, patch || {});
    var save = function () {
      return CdLabConfigApi.saveDecisionLabConfig(requestPatch);
    };
    var result = configWriteQueue.then(save, save);
    configWriteQueue = result.catch(function () {});
    return result;
  }

  function el(id) {
    return document.getElementById(id);
  }

  function setMsg(node, text, kind) {
    if (!node) return;
    node.textContent = text || '';
    node.className = 'status' + (kind === 'err' ? ' err' : kind === 'ok' ? ' ok' : '');
    node.hidden = !text;
  }

  function sandboxName() {
    return typeof AepGlobalSandbox !== 'undefined' && AepGlobalSandbox.getSandboxName
      ? String(AepGlobalSandbox.getSandboxName() || '').trim()
      : '';
  }

  function sandboxQs() {
    var n = sandboxName();
    return n ? '?sandbox=' + encodeURIComponent(n) : '';
  }

  async function labFetch(url, opts) {
    if (typeof CdLabConfigApi !== 'undefined' && CdLabConfigApi.labAuthFetch) {
      return CdLabConfigApi.labAuthFetch(url, opts || {});
    }
    return fetch(url, opts || {});
  }

  function sanitizeKey(raw) {
    return String(raw || '')
      .trim()
      .replace(/[^a-zA-Z0-9_-]/g, '');
  }

  /** Ensure unique sanitized keys (server + DOM id safety). */
  function dedupePlacementKeys(rows) {
    var seen = Object.create(null);
    return rows.map(function (r) {
      var base = sanitizeKey(r.key) || 'slot';
      var k = base;
      var n = 1;
      while (seen[k]) {
        k = base + '_' + n++;
      }
      seen[k] = true;
      return {
        key: k,
        fragment: String(r.fragment || '')
          .trim()
          .replace(/^#/, ''),
        label: String(r.label || r.key || '')
          .trim()
          .slice(0, 128),
        type: PLACEMENT_TYPES.indexOf(r.type) !== -1 ? r.type : inferPlacementTypeFromFragment(r.fragment),
      };
    });
  }

  function readRowsFromDom() {
    var list = el('cdLabPlacementsList');
    if (!list) return [];
    var rows = list.querySelectorAll('.cd-lab-placement-row');
    var out = [];
    for (var i = 0; i < rows.length; i++) {
      var row = rows[i];
      var keyIn = row.querySelector('.cd-lab-placement-key');
      var fragIn = row.querySelector('.cd-lab-placement-fragment');
      var labIn = row.querySelector('.cd-lab-placement-label');
      var typeIn = row.querySelector('.cd-lab-placement-type');
      var frag = fragIn ? fragIn.value : '';
      var type;
      if (typeIn && typeIn.type === 'checkbox') {
        type = typeIn.checked ? 'contentCard' : 'exd';
      } else if (typeIn && typeIn.value != null && String(typeIn.value)) {
        type = String(typeIn.value);
      } else {
        type = inferPlacementTypeFromFragment(frag);
      }
      if (PLACEMENT_TYPES.indexOf(type) === -1) type = 'exd';
      out.push({
        key: keyIn ? keyIn.value : '',
        fragment: frag,
        label: labIn ? labIn.value : '',
        type: type,
      });
    }
    return out;
  }

  function getPlacementsFromForm() {
    var raw = readRowsFromDom();
    var normalized = raw
      .map(function (r) {
        var frag = String(r.fragment || '').trim().replace(/^#/, '');
        var type = r.type;
        if (PLACEMENT_TYPES.indexOf(type) === -1) type = inferPlacementTypeFromFragment(frag);
        return {
          key: r.key,
          fragment: frag,
          label: String(r.label || '').trim(),
          type: type,
        };
      })
      .filter(function (r) {
        return r.fragment.length > 0;
      });
    if (!normalized.length) {
      normalized = DEFAULT_PLACEMENTS.slice();
    }
    return dedupePlacementKeys(normalized);
  }

  function validatePlacementKeysForSave() {
    var raw = readRowsFromDom();
    if (raw.some(function (r) { return !String(r.fragment || '').trim(); })) {
      return { ok: false, msg: 'Every placement needs a fragment. Remove a row instead of leaving its fragment blank.' };
    }
    var keys = raw.map(function (r) {
      return sanitizeKey(r.key) || 'slot';
    });
    var seen = Object.create(null);
    for (var i = 0; i < keys.length; i++) {
      if (seen[keys[i]]) {
        return { ok: false, msg: 'Duplicate placement key after sanitizing: ' + keys[i] + '. Edit keys so each is unique.' };
      }
      seen[keys[i]] = true;
    }
    return { ok: true };
  }

  function rebuildPreviewMounts() {
    var wrap = el('cdEdgeMounts');
    if (!wrap) return;
    var placements = getPlacementsFromForm();
    wrap.textContent = '';
    var i;
    for (i = 0; i < placements.length; i++) {
      var p = placements[i];
      var key = p.key;
      var fragment = p.fragment || '';
      var lab = p.label || key;
      var outer = document.createElement('div');
      outer.className = 'cd-edge-mount';
      var labEl = document.createElement('span');
      labEl.className = 'cd-edge-mount-label';
      labEl.id = 'cdMountLabel-' + key;
      labEl.textContent = lab + (fragment ? ' — #' + fragment : '');
      var body = document.createElement('div');
      body.id = 'cd-edge-' + key;
      body.className = 'cd-edge-mount-body';
      body.setAttribute('role', 'region');
      body.setAttribute('aria-label', lab);
      var lk = String(key).toLowerCase();
      if (lk === 'hero') {
        body.classList.add('cd-edge-mount-body--hero');
      }
      var isCardSlot =
        lk === 'contentcard' || /contentcard|content-card/i.test(fragment);
      if (!isCardSlot) {
        body.classList.add('cd-edge-prefer-html');
      }
      outer.appendChild(labEl);
      outer.appendChild(body);
      wrap.appendChild(outer);
    }
    try {
      global.dispatchEvent(new CustomEvent('cd-edge-placements-changed'));
    } catch (e) {}
  }

  function createPlacementRow(p) {
    p = p || { key: '', fragment: '', label: '', type: 'exd' };
    var row = document.createElement('div');
    row.className = 'cd-lab-placement-row';
    var uid = 'cdpl_' + ++placementRowSeq;

    function field(labelText, className, value, ph) {
      var wrap = document.createElement('div');
      var lab = document.createElement('label');
      lab.setAttribute('for', uid + '_' + className);
      lab.textContent = labelText;
      var input = document.createElement('input');
      input.type = 'text';
      input.id = uid + '_' + className;
      input.className = className;
      input.autocomplete = 'off';
      input.spellcheck = false;
      input.value = value != null ? value : '';
      if (ph) input.placeholder = ph;
      wrap.appendChild(lab);
      wrap.appendChild(input);
      return wrap;
    }

    row.appendChild(field('Key', 'cd-lab-placement-key', p.key, 'e.g. topRibbon'));
    row.appendChild(field('Fragment (hash)', 'cd-lab-placement-fragment', p.fragment, 'e.g. hero-banner'));
    row.appendChild(field('Label', 'cd-lab-placement-label', p.label, 'Preview title'));

    // Placement type — EXD (code-based) vs content card (AJO message feed).
    var typeWrap = document.createElement('div');
    typeWrap.className = 'cd-lab-placement-type-wrap';
    var typeLab = document.createElement('label');
    typeLab.setAttribute('for', uid + '_type');
    typeLab.textContent = 'Type';
    typeWrap.appendChild(typeLab);

    var typeSel = document.createElement('select');
    typeSel.id = uid + '_type';
    typeSel.className = 'cd-lab-placement-type';
    typeSel.title =
      'EXD = code-based experience (flat JSON). Content card = AJO message feed (buttons, dismiss, nested title/body).';
    var initialType = p.type;
    if (PLACEMENT_TYPES.indexOf(initialType) === -1) initialType = inferPlacementTypeFromFragment(p.fragment);
    var oExd = document.createElement('option');
    oExd.value = 'exd';
    oExd.textContent = 'EXD';
    var oCard = document.createElement('option');
    oCard.value = 'contentCard';
    oCard.textContent = 'Content card';
    typeSel.appendChild(oExd);
    typeSel.appendChild(oCard);
    typeSel.value = initialType === 'contentCard' ? 'contentCard' : 'exd';
    typeWrap.appendChild(typeSel);
    row.appendChild(typeWrap);

    var rm = document.createElement('button');
    rm.type = 'button';
    rm.className = 'secondary cd-lab-placement-row-remove';
    rm.setAttribute('aria-label', 'Remove placement');
    rm.textContent = 'Remove';
    row.appendChild(rm);

    return row;
  }

  function renderPlacementRows(arr) {
    var list = el('cdLabPlacementsList');
    if (!list) return;
    list.textContent = '';
    var source = arr && arr.length ? arr : DEFAULT_PLACEMENTS.slice();
    var i;
    for (i = 0; i < source.length; i++) {
      list.appendChild(
        createPlacementRow({
          key: source[i].key || '',
          fragment: source[i].fragment || '',
          label: source[i].label || '',
          type: source[i].type,
        })
      );
    }
    if (!list.querySelector('.cd-lab-placement-row')) {
      list.appendChild(createPlacementRow(DEFAULT_PLACEMENTS[0]));
    }
    updateRemoveButtonsEnabled();
  }

  function placementRowCount() {
    var list = el('cdLabPlacementsList');
    if (!list) return 0;
    return list.querySelectorAll('.cd-lab-placement-row').length;
  }

  function updateRemoveButtonsEnabled() {
    var list = el('cdLabPlacementsList');
    if (!list) return;
    var n = placementRowCount();
    var rows = list.querySelectorAll('.cd-lab-placement-row');
    for (var i = 0; i < rows.length; i++) {
      var btn = rows[i].querySelector('.cd-lab-placement-row-remove');
      if (btn) btn.disabled = n <= 1;
    }
    var addBtn = el('cdLabAddPlacementBtn');
    if (addBtn) {
      addBtn.disabled = n >= MAX_PLACEMENTS;
      addBtn.title =
        n >= MAX_PLACEMENTS
          ? 'Maximum ' + MAX_PLACEMENTS + ' placements (same limit as saved config).'
          : 'Add another preview region and surface fragment.';
    }
  }

  function onPlacementsListClick(ev) {
    var t = ev.target;
    if (!t || !t.closest) return;
    var rm = t.closest('.cd-lab-placement-row-remove');
    if (!rm || rm.disabled) return;
    var row = rm.closest('.cd-lab-placement-row');
    if (!row) return;
    if (placementRowCount() <= 1) return;
    row.remove();
    updateRemoveButtonsEnabled();
    applyPlacementsToMountsModule();
    schedulePlacementSave();
  }

  function onPlacementsListInput() {
    setMsg(el('cdLabPlacementKeyMsg'), '', '');
    applyPlacementsToMountsModule();
    schedulePlacementSave();
  }

  function wirePlacementList() {
    var list = el('cdLabPlacementsList');
    if (!list) return;
    list.addEventListener('click', onPlacementsListClick);
    list.addEventListener('input', onPlacementsListInput);
    list.addEventListener('change', onPlacementsListInput);
  }

  function addPlacementRow() {
    var list = el('cdLabPlacementsList');
    if (!list) return;
    if (placementRowCount() >= MAX_PLACEMENTS) return;
    var n = placementRowCount() + 1;
    var newFragment = 'placement-' + n;
    list.appendChild(
      createPlacementRow({
        key: 'slot' + n,
        fragment: newFragment,
        label: 'Placement ' + n,
        type: 'exd',
      })
    );
    updateRemoveButtonsEnabled();
    applyPlacementsToMountsModule();
    schedulePlacementSave();
    // Jump the Style dropdown to the surface we just created so the
    // user can start designing it immediately. This happens after
    // applyPlacementsToMountsModule so the option exists in the <select>.
    var sel = el('cdLabStyleSurface');
    if (sel) {
      sel.value = newFragment;
      try { loadStyleEditorForSelectedSurface(); } catch (_e) {}
    }
  }

  function applyPlacementsToMountsModule() {
    rebuildPreviewMounts();
    if (typeof CdEdgeMounts !== 'undefined' && CdEdgeMounts.setPlacements) {
      CdEdgeMounts.setPlacements(getPlacementsFromForm());
    }
    // Keep the Step 4 "Surface styling" dropdown in sync with the
    // placements list — any add / remove / edit appears there too so
    // the user can immediately start styling a new surface without
    // a manual refresh. Preserves current selection when still valid.
    try { populateStyleSurfaceDropdown(); } catch (_e) {}
    // Remounting drops inline preview styles — re-apply saved surface CSS.
    try { applySurfaceStylesToMounts(); } catch (_e2) {}
  }

  function toggleScopesRow() {
    var mode = el('cdLabEdgeMode') && el('cdLabEdgeMode').value;
    var row = el('cdLabScopesRow');
    if (row) row.style.display = mode === 'decisionScopes' ? 'block' : 'none';
  }

  /**
   * Normalise whatever the user pasted for the Launch embed.
   * Accepts full <script src="..."> tags, bare URLs, and URLs missing a
   * protocol. Returns an empty string if nothing usable is present.
   */
  function sanitiseLaunchScriptUrl(raw) {
    if (!raw) return '';
    var v = String(raw).trim();
    if (!v) return '';
    // <script ... src="..."></script> → just the src
    var m = /<script\b[^>]*\bsrc\s*=\s*["']([^"']+)["'][^>]*>/i.exec(v);
    if (m) v = m[1].trim();
    // Strip stray wrapping quotes
    v = v.replace(/^["']+|["']+$/g, '').trim();
    // Adobe CDN is HTTPS-only — upgrade if someone pastes http://
    if (/^http:\/\/assets\.adobedtm\.com/i.test(v)) v = v.replace(/^http:/i, 'https:');
    // Add https:// when user pasted just a domain/path
    if (v && !/^https?:\/\//i.test(v)) v = 'https://' + v;
    return v;
  }

  // Mark the config section as "already configured" — collapse the details
  // and show a green OK badge if the three fields that drive Launch injection
  // (datastream id, launch script, target URL) are all present.
  function updateConfigBadge() {
    var ds = el('edgeConfigId') && el('edgeConfigId').value.trim();
    var lu = el('cdLabLaunchUrl') && el('cdLabLaunchUrl').value.trim();
    var tu = el('cdLabTargetPageUrl') && el('cdLabTargetPageUrl').value.trim();
    var ok = !!(ds && lu && tu);
    var details = el('cdLabConfigDetails');
    var badge = el('cdLabConfigBadge');
    if (badge) badge.hidden = !ok;
    if (details) details.open = !ok;
    // Step 1 (DSN instructions) collapses once Step 2 is configured —
    // the DSN steps are only needed until the user has wired a
    // datastream + launch script + target URL.
    var dsnDetails = el('cdLabDsnDetails');
    if (dsnDetails) dsnDetails.open = !ok;
  }

  /** Per-sandbox draft datastream IDs (browser only) — key aligns with content-decision-live-edge-inline.js */
  var LS_EDGE_BY_SANDBOX = 'aep-edge-config-id-by-sandbox';

  function sandboxSlugForEdgeConfigStorage() {
    if (typeof AepGlobalSandbox !== 'undefined' && AepGlobalSandbox.getSandboxName) {
      var s = String(AepGlobalSandbox.getSandboxName() || '').trim().toLowerCase();
      return s ? s.replace(/[^a-z0-9._-]+/g, '_').slice(0, 120) : '';
    }
    return '';
  }

  function readEdgeConfigIdPerSandboxMap() {
    try {
      var raw = localStorage.getItem(LS_EDGE_BY_SANDBOX);
      if (!raw) return {};
      var o = JSON.parse(raw);
      return o && typeof o === 'object' && !Array.isArray(o) ? o : {};
    } catch (e) {
      return {};
    }
  }

  /** After Firestore load left datastream blank, restore this sandbox’s last typed draft (if any). */
  function restoreEdgeConfigIdFromLocalStorageIfEmpty() {
    var eid = el('edgeConfigId');
    if (!eid) return;
    if (eid.value.trim()) return;
    var slug = sandboxSlugForEdgeConfigStorage();
    if (!slug) return;
    var map = readEdgeConfigIdPerSandboxMap();
    var v = map[slug] && String(map[slug]).trim();
    if (v) eid.value = v;
  }

  function loadRecordIntoForm(rec) {
    if (!rec || typeof rec !== 'object') return;
    // Always set from record (clear when missing) so switching to a sandbox
    // with no Firestore doc does not leave another sandbox’s Launch/target
    // in the form — that hid the first-run onboarding wizard incorrectly.
    if (el('edgeConfigId')) {
      el('edgeConfigId').value = rec.datastreamId ? String(rec.datastreamId).trim() : '';
    }
    if (el('cdLabLaunchUrl')) {
      el('cdLabLaunchUrl').value = rec.launchScriptUrl ? sanitiseLaunchScriptUrl(rec.launchScriptUrl) : '';
    }
    if (el('cdLabTagsProperty')) {
      el('cdLabTagsProperty').value = rec.tagsPropertyRef ? String(rec.tagsPropertyRef).trim() : '';
    }
    if (el('cdLabTargetPageUrl')) {
      el('cdLabTargetPageUrl').value = rec.targetPageUrl ? String(rec.targetPageUrl).trim() : '';
    }
    if (rec.edgePersonalizationMode && el('cdLabEdgeMode')) {
      el('cdLabEdgeMode').value =
        rec.edgePersonalizationMode === 'decisionScopes' ? 'decisionScopes' : 'surfaces';
    }
    var pl = rec.placements;
    if (Array.isArray(pl) && pl.length) {
      renderPlacementRows(pl.slice(0, MAX_PLACEMENTS));
    } else {
      renderPlacementRows(DEFAULT_PLACEMENTS);
    }
    applyPlacementsToMountsModule();
    toggleScopesRow();

    // ----- surface styles (per sandbox + surface) -----
    currentSurfaceStyles = (rec.surfaceStyles && typeof rec.surfaceStyles === 'object' && !Array.isArray(rec.surfaceStyles))
      ? Object.assign({}, rec.surfaceStyles)
      : {};
    populateStyleSurfaceDropdown();
    loadStyleEditorForSelectedSurface();
    applySurfaceStylesToMounts();
    renderLastLaunchPublish(rec);
    updateConfigBadge();
  }

  // ===== Per-surface styling =====
  // Keyed by placement.fragment so a rename of placement.key doesn't lose
  // formatting. Value shape: one entry per field the style form exposes.
  var currentSurfaceStyles = {};

  var core = global.CdSurfaceStylesCore;
  var STYLE_DEFAULTS = core ? core.STYLE_DEFAULTS_LAB : {
    layoutMode: 'overlay',
    blockY: 'flex-end',
    titleH: 'center', titleV: 'flex-start',
    descH: 'center', descV: 'center',
    ctaH: 'center', ctaV: 'flex-end',
    titleColor: '#e6e9ef',
    descColor: '#c5c9d3',
    ctaBg: '#f0f2f6',
    ctaText: '#1a1d23',
    noImageBg: '',
    showTitle: true,
    showDesc: true,
    showCta: true,
    showImage: true,
    mountMinHeight: '',
  };
  var JUSTIFY_VALUES = core ? core.JUSTIFY_VALUES : { 'flex-start': 1, 'center': 1, 'flex-end': 1 };
  var LAYOUT_MODES = core ? core.LAYOUT_MODES : { overlay: 1, half: 1, below: 1 };

  function normaliseHex(v) {
    if (core && core.normaliseHex) return core.normaliseHex(v);
    if (!v) return '';
    var s = String(v).trim();
    if (s[0] !== '#') s = '#' + s;
    if (/^#[0-9a-fA-F]{3}$/.test(s)) return s.toLowerCase();
    if (/^#[0-9a-fA-F]{4}$/.test(s)) return s.toLowerCase();
    if (/^#[0-9a-fA-F]{6}$/.test(s)) return s.toLowerCase();
    if (/^#[0-9a-fA-F]{8}$/.test(s)) return s.toLowerCase();
    return '';
  }
  function pickJustify(v, fb) { return core && core.pickJustify ? core.pickJustify(v, fb) : (JUSTIFY_VALUES[v] ? v : fb); }
  function pickHex(v, fb) { return core && core.pickHex ? core.pickHex(v, fb) : (normaliseHex(v) || fb); }
  function pickLayout(v, fb) { return core && core.pickLayout ? core.pickLayout(v, fb) : (LAYOUT_MODES[v] ? v : fb); }

  function sanitizeMountMinHeight(raw) {
    if (core && core.sanitizeMountMinHeight) return core.sanitizeMountMinHeight(raw);
    var s = String(raw || '').trim();
    if (!s) return '';
    if (s.length > 40) s = s.slice(0, 40);
    if (!/^[0-9a-zA-Z%().,\s+-]+$/.test(s)) return '';
    return s;
  }

  function mountHeightPxFromCss(css) {
    if (core && core.mountHeightPxFromCss) return core.mountHeightPxFromCss(css);
    var m = String(css || '').trim().match(/^(\d+(?:\.\d+)?)px$/i);
    return m ? m[1] : '';
  }

  function syncMountHeightPxField(css) {
    var px = el('cdStyleMountMinHeightPx');
    if (!px) return;
    px.value = mountHeightPxFromCss(css);
  }

  // ----- Brand scrape palette (session tab — one load, shared by all colour rows) -----
  var CD_LAB_PALETTE_SESSION = 'cdLabEdgeBrandPaletteV1';
  var labBrandPaletteColours = [];
  /** Last colour row to receive a swatch click (updated on focusin). */
  var labSwatchTargetHexId = 'cdStyleTitleColorHex';
  var labSwatchTargetPickId = 'cdStyleTitleColorPick';

  function cdLabPaletteMsg(text, kind) {
    var n = el('cdLabBrandPaletteMsg');
    if (!n) return;
    n.textContent = text || '';
    n.hidden = !text;
    n.className = 'status' + (kind === 'err' ? ' err' : kind === 'ok' ? ' ok' : '');
  }

  function cdLabExtractColoursFromScrapeRecord(rec) {
    var assets = rec && rec.crawlSummary && rec.crawlSummary.assets;
    var arr =
      assets && Array.isArray(assets.colours) && assets.colours.length
        ? assets.colours
        : assets && Array.isArray(assets.colors) && assets.colors.length
          ? assets.colors
          : [];
    return arr
      .filter(function (c) {
        return c && (c.value != null || c.hex != null);
      })
      .map(function (c) {
        return { value: String(c.value != null ? c.value : c.hex).trim(), count: c.count != null ? c.count : 0 };
      });
  }

  function cdLabPersistPaletteSession() {
    try {
      if (!labBrandPaletteColours.length) {
        sessionStorage.removeItem(CD_LAB_PALETTE_SESSION);
        return;
      }
      sessionStorage.setItem(
        CD_LAB_PALETTE_SESSION,
        JSON.stringify({ colours: labBrandPaletteColours, savedAt: new Date().toISOString() })
      );
    } catch (_e) {}
  }

  function cdLabRestorePaletteSession() {
    labBrandPaletteColours = [];
    try {
      var raw = sessionStorage.getItem(CD_LAB_PALETTE_SESSION);
      if (!raw) return;
      var o = JSON.parse(raw);
      if (!o || !Array.isArray(o.colours)) return;
      o.colours.forEach(function (c) {
        var v = c && normaliseHex(c.value);
        if (v) labBrandPaletteColours.push({ value: v, count: c.count != null ? c.count : 0 });
      });
    } catch (_e2) {
      labBrandPaletteColours = [];
    }
  }

  function cdLabFillPaletteSelects() {
    var sels = document.querySelectorAll('select.cd-lab-palette-sel');
    var parts = ['<option value="">Palette…</option>'];
    labBrandPaletteColours.forEach(function (c) {
      var v = normaliseHex(c.value);
      if (!v) return;
      var lab = v + (c.count ? ' (' + c.count + '×)' : '');
      parts.push(
        '<option value="' +
          v.replace(/"/g, '&quot;') +
          '">' +
          lab.replace(/</g, '&lt;') +
          '</option>'
      );
    });
    var html = parts.join('');
    for (var i = 0; i < sels.length; i++) {
      var keep = normaliseHex(sels[i].value);
      sels[i].innerHTML = html;
      if (keep && Array.prototype.some.call(sels[i].options, function (op) { return op.value === keep; })) {
        sels[i].value = keep;
      }
    }
  }

  function cdLabRenderPaletteSwatches() {
    var host = el('cdLabBrandPaletteSwatches');
    if (!host) return;
    host.textContent = '';
    labBrandPaletteColours.slice(0, 28).forEach(function (c) {
      var v = normaliseHex(c.value);
      if (!v) return;
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'cd-lab-brand-swatch';
      btn.title = v + (c.count != null ? ' · ' + c.count + '×' : '');
      btn.style.background = v;
      var span = document.createElement('span');
      span.className = 'cd-lab-brand-swatch-code';
      span.textContent = v;
      btn.appendChild(span);
      btn.addEventListener('click', function () {
        var hexE = el(labSwatchTargetHexId);
        var pickE = el(labSwatchTargetPickId);
        if (hexE) hexE.value = v;
        if (pickE) pickE.value = v;
        styleFormOnChange();
        cdLabPaletteMsg('Applied ' + v + ' to the focused colour row.', 'ok');
      });
      host.appendChild(btn);
    });
  }

  function cdLabClearBrandPalette() {
    labBrandPaletteColours = [];
    try {
      sessionStorage.removeItem(CD_LAB_PALETTE_SESSION);
    } catch (_e) {}
    cdLabFillPaletteSelects();
    cdLabRenderPaletteSwatches();
    cdLabPaletteMsg('Palette cleared.', '');
  }

  async function cdLabRefreshBrandScrapeList() {
    cdLabPaletteMsg('Loading scrapes…', '');
    var sb = sandboxName();
    if (!sb) {
      cdLabPaletteMsg('Select a sandbox in the header first.', 'err');
      return;
    }
    try {
      var res = await labFetch('/api/brand-scraper/scrapes?sandbox=' + encodeURIComponent(sb));
      var data = await res.json();
      if (!res.ok) throw new Error((data && data.error) || 'HTTP ' + res.status);
      var items = Array.isArray(data.items) ? data.items : [];
      var sel = el('cdLabBrandScrapeSelect');
      if (sel) {
        var keep = sel.value;
        sel.innerHTML = '<option value="">Select a scrape…</option>';
        items.forEach(function (it) {
          var id = String(it.scrapeId || it.id || '').trim();
          if (!id) return;
          var o = document.createElement('option');
          o.value = id;
          o.textContent =
            (it.brandName ? String(it.brandName) + ' — ' : '') + id.slice(0, 14) + (id.length > 14 ? '…' : '');
          sel.appendChild(o);
        });
        if (
          keep &&
          Array.prototype.some.call(sel.options, function (op) {
            return op.value === keep;
          })
        ) {
          sel.value = keep;
        }
      }
      cdLabPaletteMsg('Found ' + items.length + ' scrape(s). Pick one, then Load palette.', 'ok');
    } catch (e) {
      cdLabPaletteMsg(String(e.message || e), 'err');
    }
  }

  async function cdLabLoadBrandScrapePaletteOnce() {
    var sb = sandboxName();
    var sel = el('cdLabBrandScrapeSelect');
    var id = sel && String(sel.value || '').trim();
    if (!sb || !id) {
      cdLabPaletteMsg('Select a sandbox and a scrape first.', 'err');
      return;
    }
    cdLabPaletteMsg('Loading scrape…', '');
    try {
      var res = await labFetch('/api/brand-scraper/scrapes/' + encodeURIComponent(id) + '?sandbox=' + encodeURIComponent(sb));
      var data = await res.json();
      if (!res.ok) throw new Error((data && data.error) || 'HTTP ' + res.status);
      var cols = cdLabExtractColoursFromScrapeRecord(data);
      labBrandPaletteColours = [];
      cols.forEach(function (c) {
        var v = normaliseHex(c.value);
        if (v) labBrandPaletteColours.push({ value: v, count: c.count != null ? c.count : 0 });
      });
      if (!labBrandPaletteColours.length) {
        cdLabFillPaletteSelects();
        cdLabRenderPaletteSwatches();
        cdLabPersistPaletteSession();
        cdLabPaletteMsg('No colours in this scrape yet.', 'err');
        return;
      }
      cdLabFillPaletteSelects();
      cdLabRenderPaletteSwatches();
      cdLabPersistPaletteSession();
      cdLabPaletteMsg(
        'Loaded ' + labBrandPaletteColours.length + ' colour(s). Use Palette menus, swatches (focused row), or Droppers.',
        'ok'
      );
    } catch (e2) {
      cdLabPaletteMsg(String(e2.message || e2), 'err');
    }
  }

  function cdLabRunEyedropper(hexId, pickId) {
    if (!global.EyeDropper) {
      setMsg(el('cdLabStyleMsg'), 'EyeDropper needs Chromium (Chrome or Edge).', 'err');
      return;
    }
    new global.EyeDropper()
      .open()
      .then(function (res) {
        var raw = res && res.sRGBHex;
        var v = normaliseHex(raw);
        if (!v) return;
        var hexE = el(hexId);
        var pickE = el(pickId);
        if (hexE) hexE.value = v;
        if (pickE) pickE.value = v;
        styleFormOnChange();
      })
      .catch(function () {
        /* cancelled */
      });
  }

  function wireCdLabBrandPaletteAndStyleEditorRoot() {
    var root = el('cdLabStyleEditorRoot');
    if (root) {
      root.addEventListener('focusin', function (ev) {
        var t = ev.target;
        if (!t) return;
        if (t.classList && t.classList.contains('cd-lab-palette-sel')) {
          labSwatchTargetHexId = t.getAttribute('data-hex-id') || labSwatchTargetHexId;
          labSwatchTargetPickId = t.getAttribute('data-pick-id') || labSwatchTargetPickId;
          return;
        }
        if (t.matches && t.matches('.cd-color-row input[type="text"], .cd-color-row input[type="color"]')) {
          var row = t.closest && t.closest('.cd-color-row');
          if (row) {
            var hexInput = row.querySelector('input[type="text"]');
            var pickInput = row.querySelector('input[type="color"]');
            if (hexInput && hexInput.id) labSwatchTargetHexId = hexInput.id;
            if (pickInput && pickInput.id) labSwatchTargetPickId = pickInput.id;
          }
        }
      });
      root.addEventListener('change', function (ev) {
        var t = ev.target;
        if (t && t.classList && t.classList.contains('cd-lab-palette-sel')) {
          var v = normaliseHex(t.value);
          var hexEl = el(t.getAttribute('data-hex-id'));
          var pickEl = el(t.getAttribute('data-pick-id'));
          if (v && hexEl) hexEl.value = v;
          if (v && pickEl) pickEl.value = v;
          t.value = '';
          if (v) {
            labSwatchTargetHexId = t.getAttribute('data-hex-id') || labSwatchTargetHexId;
            labSwatchTargetPickId = t.getAttribute('data-pick-id') || labSwatchTargetPickId;
          }
          styleFormOnChange();
        }
      });
      root.addEventListener('click', function (ev) {
        var btn = ev.target && ev.target.closest && ev.target.closest('.cd-lab-eyedropper-btn');
        if (!btn) return;
        cdLabRunEyedropper(btn.getAttribute('data-hex-id'), btn.getAttribute('data-pick-id'));
      });
    }
    if (el('cdLabBrandRefreshScrapesBtn')) el('cdLabBrandRefreshScrapesBtn').addEventListener('click', cdLabRefreshBrandScrapeList);
    if (el('cdLabBrandLoadPaletteBtn')) el('cdLabBrandLoadPaletteBtn').addEventListener('click', cdLabLoadBrandScrapePaletteOnce);
    if (el('cdLabBrandClearPaletteBtn')) el('cdLabBrandClearPaletteBtn').addEventListener('click', cdLabClearBrandPalette);
  }

  function readChk(id, defaultTrue) {
    var x = el(id);
    if (!x || x.type !== 'checkbox') return defaultTrue;
    return !!x.checked;
  }

  function readStyleEditorForm() {
    function g(id) { var x = el(id); return x ? x.value : ''; }
    return {
      layoutMode: pickLayout(g('cdStyleLayoutMode'), STYLE_DEFAULTS.layoutMode),
      blockY: pickJustify(g('cdStyleBlockY'), STYLE_DEFAULTS.blockY),
      titleH: pickJustify(g('cdStyleTitleH'), STYLE_DEFAULTS.titleH),
      titleV: pickJustify(g('cdStyleTitleV'), STYLE_DEFAULTS.titleV),
      descH: pickJustify(g('cdStyleDescH'), STYLE_DEFAULTS.descH),
      descV: pickJustify(g('cdStyleDescV'), STYLE_DEFAULTS.descV),
      ctaH: pickJustify(g('cdStyleCtaH'), STYLE_DEFAULTS.ctaH),
      ctaV: pickJustify(g('cdStyleCtaV'), STYLE_DEFAULTS.ctaV),
      titleColor: pickHex(g('cdStyleTitleColorHex'), STYLE_DEFAULTS.titleColor),
      descColor: pickHex(g('cdStyleDescColorHex'), STYLE_DEFAULTS.descColor),
      ctaBg: pickHex(g('cdStyleCtaBgHex'), STYLE_DEFAULTS.ctaBg),
      ctaText: pickHex(g('cdStyleCtaTextHex'), STYLE_DEFAULTS.ctaText),
      noImageBg: normaliseHex(g('cdStyleNoImageBgHex')) || '',
      showTitle: readChk('cdStyleShowTitle', true),
      showDesc: readChk('cdStyleShowDesc', true),
      showCta: readChk('cdStyleShowCta', true),
      showImage: readChk('cdStyleShowImage', true),
      mountMinHeight: sanitizeMountMinHeight(g('cdStyleMountMinHeight')) || '',
    };
  }

  function writeStyleEditorForm(st) {
    function set(id, val) { var x = el(id); if (x) x.value = val; }
    function setChk(id, on) {
      var x = el(id);
      if (x && x.type === 'checkbox') x.checked = on !== false;
    }
    set('cdStyleLayoutMode', st.layoutMode);
    set('cdStyleBlockY', st.blockY);
    set('cdStyleTitleH', st.titleH); set('cdStyleTitleV', st.titleV);
    set('cdStyleDescH', st.descH); set('cdStyleDescV', st.descV);
    set('cdStyleCtaH', st.ctaH); set('cdStyleCtaV', st.ctaV);
    set('cdStyleTitleColorHex', st.titleColor); set('cdStyleTitleColorPick', st.titleColor);
    set('cdStyleDescColorHex', st.descColor); set('cdStyleDescColorPick', st.descColor);
    set('cdStyleCtaBgHex', st.ctaBg); set('cdStyleCtaBgPick', st.ctaBg);
    set('cdStyleCtaTextHex', st.ctaText); set('cdStyleCtaTextPick', st.ctaText);
    var nib = st.noImageBg != null && String(st.noImageBg).trim() ? normaliseHex(st.noImageBg) : '';
    set('cdStyleNoImageBgHex', nib || '');
    if (el('cdStyleNoImageBgPick')) el('cdStyleNoImageBgPick').value = nib || '#2a2d34';
    setChk('cdStyleShowTitle', st.showTitle !== false);
    setChk('cdStyleShowDesc', st.showDesc !== false);
    setChk('cdStyleShowCta', st.showCta !== false);
    setChk('cdStyleShowImage', st.showImage !== false);
    var mh = st.mountMinHeight != null ? String(st.mountMinHeight) : '';
    set('cdStyleMountMinHeight', mh);
    syncMountHeightPxField(mh);
  }

  var VIS_CLASS = core ? core.VIS_CLASS : ['cd-edge-vis--no-title', 'cd-edge-vis--no-desc', 'cd-edge-vis--no-cta', 'cd-edge-vis--no-fig'];

  function mountUsesTopRibbonSurface(mount) {
    if (core && core.mountUsesTopRibbonSurface) {
      return core.mountUsesTopRibbonSurface(mount, { getPlacements: currentPlacementList });
    }
    return false;
  }

  function mountUsesHeroSurface(mount) {
    if (core && core.mountUsesHeroSurface) {
      return core.mountUsesHeroSurface(mount, { getPlacements: currentPlacementList });
    }
    return false;
  }

  function mountUsesFixedHeightSurface(mount) {
    if (core && core.mountUsesFixedHeightSurface) {
      return core.mountUsesFixedHeightSurface(mount, { getPlacements: currentPlacementList });
    }
    return mountUsesTopRibbonSurface(mount) || mountUsesHeroSurface(mount);
  }

  /** Apply one style entry's CSS custom properties + layout class to a mount. */
  function applyStyleToMount(mount, st) {
    if (!mount || !st) return;
    if (core && core.applyStyleToMount) {
      core.applyStyleToMount(mount, st, { mode: 'lab', defaults: STYLE_DEFAULTS, getPlacements: currentPlacementList });
      return;
    }
    var banner = mount.querySelector('.cd-banner');
    if (banner) {
      banner.classList.remove('cd-banner--overlay', 'cd-banner--half', 'cd-banner--below');
      banner.classList.add('cd-banner--' + (st.layoutMode || STYLE_DEFAULTS.layoutMode));
      banner.style.setProperty('--cd-title-color', st.titleColor);
      banner.style.setProperty('--cd-desc-color', st.descColor);
      banner.style.setProperty('--cd-cta-bg', st.ctaBg);
      banner.style.setProperty('--cd-cta-text', st.ctaText);
      var nib = st.noImageBg != null && String(st.noImageBg).trim() ? normaliseHex(st.noImageBg) : '';
      if (nib) {
        banner.style.setProperty('--cd-no-image-bg', nib);
        /* Lab CSS gives .cd-banner a dark default (#11131a). Empty-slot colour must paint the banner itself
           because many payloads render without a .cd-banner-figure--empty layer (only copy + optional img). */
        banner.style.setProperty('background-color', nib);
      } else {
        banner.style.removeProperty('--cd-no-image-bg');
        banner.style.removeProperty('background-color');
      }
    }
    var copy = mount.querySelector('.cd-banner-copy');
    if (copy) copy.style.setProperty('--cd-block-justify', st.blockY);
    var t = mount.querySelector('.cd-slot--title');
    if (t) { t.style.setProperty('--cd-slot-justify', st.titleH); t.style.setProperty('--cd-slot-align', st.titleV); }
    var d = mount.querySelector('.cd-slot--desc');
    if (d) { d.style.setProperty('--cd-slot-justify', st.descH); d.style.setProperty('--cd-slot-align', st.descV); }
    var c = mount.querySelector('.cd-slot--cta');
    if (c) { c.style.setProperty('--cd-slot-justify', st.ctaH); c.style.setProperty('--cd-slot-align', st.ctaV); }

    VIS_CLASS.forEach(function (cls) { mount.classList.remove(cls); });
    if (st.showTitle === false) mount.classList.add('cd-edge-vis--no-title');
    if (st.showDesc === false) mount.classList.add('cd-edge-vis--no-desc');
    if (st.showCta === false) mount.classList.add('cd-edge-vis--no-cta');
    if (st.showImage === false) mount.classList.add('cd-edge-vis--no-fig');
    var mh = sanitizeMountMinHeight(st.mountMinHeight);
    var fixedHeight = mountUsesFixedHeightSurface(mount) && !!mh;
    if (fixedHeight) {
      mount.classList.add('cd-edge-mount-body--ribbon-fixed');
      mount.style.minHeight = mh;
      mount.style.maxHeight = mh;
      mount.style.height = mh;
      mount.style.overflow = 'hidden';
    } else {
      mount.classList.remove('cd-edge-mount-body--ribbon-fixed');
      mount.style.maxHeight = '';
      mount.style.height = '';
      mount.style.overflow = '';
      mount.style.minHeight = mh || '';
    }
  }

  function populateStyleSurfaceDropdown() {
    var sel = el('cdLabStyleSurface');
    if (!sel) return;
    var prior = sel.value;
    var placements = currentPlacementList();
    var html = placements.map(function (p) {
      var label = (p.label || p.fragment || p.key || '').replace(/</g, '&lt;');
      var frag = String(p.fragment || '').replace(/"/g, '&quot;');
      var key = String(p.key || '').replace(/</g, '&lt;');
      var hasSaved = !!currentSurfaceStyles[p.fragment];
      return '<option value="' + frag + '">' + label + ' — #' + (p.fragment || '') + ' [' + key + ']' + (hasSaved ? ' · saved' : '') + '</option>';
    }).join('');
    sel.innerHTML = html;
    if (prior && placements.some(function (p) { return p.fragment === prior; })) sel.value = prior;
    else if (placements.length) sel.value = placements[0].fragment;
  }

  function loadStyleEditorForSelectedSurface() {
    var sel = el('cdLabStyleSurface');
    if (!sel) return;
    var frag = sel.value;
    var saved = currentSurfaceStyles[frag];
    var st = saved ? Object.assign({}, STYLE_DEFAULTS, saved) : Object.assign({}, STYLE_DEFAULTS);
    writeStyleEditorForm(st);
    var msg = el('cdLabStyleMsg');
    if (msg) setMsg(msg, saved ? 'Saved styles loaded for #' + frag + '.' : 'No saved styles for #' + frag + ' — using defaults.', '');
  }

  /** Find the DOM mount for a given surface fragment using the placements map. */
  function findMountForFragment(fragment) {
    var placements = currentPlacementList();
    var placement = placements.find(function (p) { return p.fragment === fragment; });
    if (!placement) return null;
    var prefix = '';
    try {
      if (typeof window.CdChannelPreview !== 'undefined' && typeof window.CdChannelPreview.getMountIdPrefix === 'function') {
        prefix = window.CdChannelPreview.getMountIdPrefix() || '';
      }
    } catch (e) {}
    return document.getElementById('cd-edge-' + prefix + placement.key);
  }

  /** Walk every saved surface style and apply its CSS vars to the matching mount. */
  function applySurfaceStylesToMounts() {
    Object.keys(currentSurfaceStyles).forEach(function (frag) {
      var st = currentSurfaceStyles[frag];
      if (!st) return;
      var mount = findMountForFragment(frag);
      if (mount) applyStyleToMount(mount, Object.assign({}, STYLE_DEFAULTS, st));
    });
  }

  // Debounce the save so dragging a color picker doesn't spray writes.
  var _styleSaveTimer = null;
  function scheduleStyleSave() {
    if (_styleSaveTimer) clearTimeout(_styleSaveTimer);
    _styleSaveTimer = setTimeout(async function () {
      _styleSaveTimer = null;
      try {
        var data = await saveConfigPatch({ surfaceStyles: currentSurfaceStyles });
        if (data.ok) setMsg(el('cdLabStyleMsg'), 'Saved to Firebase.', 'ok');
        else setMsg(el('cdLabStyleMsg'), data.error || 'Save failed.', 'err');
      } catch (e) {
        setMsg(el('cdLabStyleMsg'), String(e && e.message || e), 'err');
      }
    }, 600);
  }

  function styleFormOnChange() {
    var sel = el('cdLabStyleSurface');
    if (!sel) return;
    var frag = (sel.value || '').trim();
    if (!frag) return;
    var st = readStyleEditorForm();
    currentSurfaceStyles[frag] = Object.assign({ updatedAt: new Date().toISOString() }, st);
    var mount = findMountForFragment(frag);
    if (mount) applyStyleToMount(mount, st);
    scheduleStyleSave();
    populateStyleSurfaceDropdown();
    sel.value = frag;
  }

  async function styleResetHandler() {
    var sel = el('cdLabStyleSurface');
    if (!sel) return;
    var frag = (sel.value || '').trim();
    if (!frag) return;
    if (!global.confirm('Reset the saved styles for #' + frag + ' back to defaults?')) return;
    delete currentSurfaceStyles[frag];
    writeStyleEditorForm(STYLE_DEFAULTS);
    var mount = findMountForFragment(frag);
    if (mount) applyStyleToMount(mount, STYLE_DEFAULTS);
    try {
      var data = await saveConfigPatch({ surfaceStyles: currentSurfaceStyles });
      if (data.ok) setMsg(el('cdLabStyleMsg'), 'Reset for #' + frag + '.', 'ok');
      else setMsg(el('cdLabStyleMsg'), data.error || 'Save failed.', 'err');
    } catch (e) {
      setMsg(el('cdLabStyleMsg'), String(e && e.message || e), 'err');
    }
    populateStyleSurfaceDropdown();
    sel.value = frag;
  }

  function currentPlacementList() {
    var arr = getPlacementsFromForm();
    return Array.isArray(arr) && arr.length ? arr : DEFAULT_PLACEMENTS.slice();
  }

  /** Best-effort save schema/dataset names after successful infra steps (requires sign-in). */
  async function persistDecisionLabFields(patch) {
    if (typeof CdLabConfigApi === 'undefined' || !CdLabConfigApi.saveDecisionLabConfig) return;
    try {
      var data = await saveConfigPatch(patch);
      if (data.ok) {
        setMsg(el('cdLabSaveStatus'), 'Saved to your lab config for this sandbox.', 'ok');
      } else if (data.error && /Sign in|401/i.test(String(data.error))) {
        setMsg(
          el('cdLabSaveStatus'),
          'Sign in (anonymous is fine) under the profile menu to save names for next visit.',
          ''
        );
      }
    } catch (e) {
      /* ignore */
    }
  }

  async function fetchConfigFromFirebase() {
    if (placementSaveTimer) {
      clearTimeout(placementSaveTimer);
      placementSaveTimer = null;
    }
    setMsg(el('cdLabSaveStatus'), 'Loading configuration…', '');
    var data = await CdLabConfigApi.fetchDecisionLabConfig();
    if (!data.ok) {
      setMsg(el('cdLabSaveStatus'), data.error || 'Could not load config.', 'err');
      return null;
    }
    loadRecordIntoForm(data.record || {});
    restoreEdgeConfigIdFromLocalStorageIfEmpty();
    setMsg(
      el('cdLabPlacementSaveStatus'),
      data.record && Array.isArray(data.record.placements)
        ? 'Loaded the saved placement draft for this sandbox.'
        : 'Default placements shown; edits will save to Firebase for this sandbox.',
      ''
    );
    setMsg(
      el('cdLabSaveStatus'),
      data.record ? 'Loaded saved configuration (' + (data.storage || 'user') + ').' : 'No saved config yet — fill and save.',
      data.record ? 'ok' : ''
    );
    return data.record || null;
  }

  function renderLaunchPreview(data) {
    var box = el('cdLabLaunchPreview');
    if (!box) return;
    var esc = function (s) {
      return String(s == null ? '' : s)
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
    };
    var listHtml = function (arr, cls) {
      if (!arr || !arr.length) return '<em class="cd-lab-launch-preview__empty">(none)</em>';
      return '<ul class="cd-lab-launch-preview__list ' + cls + '">' +
        arr.map(function (s) { return '<li><code>' + esc(s) + '</code></li>'; }).join('') +
        '</ul>';
    };

    if (!data || data.ok !== true) {
      var err = (data && data.error) || 'Tags returned an invalid preview response.';
      var extra = '';
      if (data && Array.isArray(data.availableRules) && data.availableRules.length) {
        extra += '<p class="hint">Available rules on property: ' +
          data.availableRules.map(function (n) { return '<code>' + esc(n) + '</code>'; }).join(', ') +
          '</p>';
      }
      if (data && Array.isArray(data.matches) && data.matches.length) {
        extra += '<p class="hint">Ambiguous — possible matches:</p><ul>' +
          data.matches.map(function (m) { return '<li><code>' + esc(m.propertyId) + '</code> — ' + esc(m.name) + '</li>'; }).join('') +
          '</ul>';
      }
      box.innerHTML = '<div class="status err">' + esc(err) + '</div>' + extra;
      box.hidden = false;
      return;
    }

    var d = data.diff || {};
    var summary =
      '<strong>Preview</strong> — ' +
      'property ' + esc(data.propertyName || data.propertyId) +
      ' · rule <code>' + esc(data.ruleName) + '</code>' +
      ' · action <code>' + esc(data.actionName) + '</code>' +
      ' · target <code>' + esc(data.target && data.target.host) + esc(data.target && data.target.path) + '</code>';

    var diffCounts =
      '<p class="hint">' +
      'Surfaces: <strong>+' + (d.surfacesAdded || []).length + '</strong> added, ' +
      '<strong>−' + (d.surfacesRemoved || []).length + '</strong> removed, ' +
      (d.surfacesUnchanged || []).length + ' unchanged. ' +
      'Scopes: <strong>+' + (d.scopesAdded || []).length + '</strong> added, ' +
      '<strong>−' + (d.scopesRemoved || []).length + '</strong> removed.' +
      '</p>';

    box.innerHTML =
      '<p class="cd-lab-launch-preview__title">' + summary + '</p>' +
      diffCounts +
      '<details open><summary>Surfaces to add (' + (d.surfacesAdded || []).length + ')</summary>' + listHtml(d.surfacesAdded, 'add') + '</details>' +
      '<details><summary>Surfaces to remove (' + (d.surfacesRemoved || []).length + ')</summary>' + listHtml(d.surfacesRemoved, 'rm') + '</details>' +
      '<details><summary>Scopes to add (' + (d.scopesAdded || []).length + ')</summary>' + listHtml(d.scopesAdded, 'add') + '</details>' +
      '<details><summary>Scopes to remove (' + (d.scopesRemoved || []).length + ')</summary>' + listHtml(d.scopesRemoved, 'rm') + '</details>' +
      '<details><summary>Current Tags surfaces (' + (data.currentSurfaces || []).length + ')</summary>' + listHtml(data.currentSurfaces, '') + '</details>' +
      '<details><summary>After merge: proposed surfaces (' + (data.proposedSurfaces || []).length + ')</summary>' + listHtml(data.proposedSurfaces, '') + '</details>' +
      '<p class="hint"><em>Read-only refresh. Use “Import target surfaces from Tags” to merge this page’s current fragments into the Firebase draft; other target pages are left out.</em></p>';
    box.hidden = false;
  }

  function renderLaunchApplyResult(data) {
    var box = el('cdLabLaunchPreview');
    if (!box) return;
    var esc = function (s) {
      return String(s == null ? '' : s)
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
    };
    if (!data || data.ok !== true) {
      box.innerHTML = '<div class="status err">Apply failed: ' + esc((data && data.error) || 'unknown error') + '</div>';
      box.hidden = false;
      return;
    }
    if (data.noop) {
      box.innerHTML = '<div class="status ok">No change applied — surfaces and scopes already match the current placements.</div>';
      box.hidden = false;
      return;
    }
    var listHtml = function (arr) {
      if (!arr || !arr.length) return '<em class="cd-lab-launch-preview__empty">(none)</em>';
      return '<ul class="cd-lab-launch-preview__list">' +
        arr.map(function (s) { return '<li><code>' + esc(s) + '</code></li>'; }).join('') +
        '</ul>';
    };
    box.innerHTML =
      '<div class="status ok">Reactor updated — rule <code>' + esc(data.ruleName) + '</code>, action <code>' + esc(data.actionName) + '</code>.</div>' +
      '<p class="hint"><strong>' + ((data.afterSurfaces || []).length) + '</strong> surfaces · <strong>' + ((data.afterScopes || []).length) + '</strong> scopes now on the rule.</p>' +
      '<details><summary>After: surfaces</summary>' + listHtml(data.afterSurfaces) + '</details>' +
      '<details><summary>After: scopes</summary>' + listHtml(data.afterScopes) + '</details>' +
      (data.publishNote ? '<p class="hint"><em>' + esc(data.publishNote) + '</em></p>' : '');
    box.hidden = false;
  }

  // Bypass Firebase Hosting's 60s proxy timeout — the publish endpoint
  // polls Reactor builds which can take up to ~2 min.
  function aepLabCloudFunctionsOrigin() {
    try {
      if (window.__AEP_LAB_CLOUD_FUNCTIONS_ORIGIN__) {
        return String(window.__AEP_LAB_CLOUD_FUNCTIONS_ORIGIN__).replace(/\/+$/, '');
      }
    } catch (_e) {}
    var pid = 'aep-orchestration-lab';
    try {
      if (window.firebaseDatabaseConfig && window.firebaseDatabaseConfig.projectId) {
        pid = String(window.firebaseDatabaseConfig.projectId).trim() || pid;
      }
    } catch (_e2) {}
    return 'https://us-central1-' + pid + '.cloudfunctions.net';
  }
  function edgeLaunchRulePublishDirectUrl() {
    return aepLabCloudFunctionsOrigin() + '/edgeLaunchRulePublish';
  }

  function renderPublishResult(data) {
    var box = el('cdLabLaunchPreview');
    if (!box) return;
    var esc = function (s) {
      return String(s == null ? '' : s)
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
    };
    if (!data || data.ok !== true || !data.publish || data.publish.ok !== true) {
      var step = data && data.step ? ' (' + esc(data.step) + ')' : '';
      var extra = '';
      if (data && data.publish && data.publish.step) {
        extra = '<p class="hint">Publish step that failed: <code>' + esc(data.publish.step) + '</code></p>';
      }
      if (data && data.ok === true) {
        extra += '<p class="hint">The rule was applied, but the Development build did not complete successfully.</p>';
      }
      box.innerHTML = '<div class="status err">Apply &amp; publish failed' + step + ': ' + esc((data && data.error) || (data && data.publish && data.publish.error) || 'unknown error') + '</div>' + extra;
      box.hidden = false;
      return;
    }
    var pub = data.publish || {};
    var build = pub.build || {};
    var env = pub.environment || {};
    var library = pub.library || {};
    var elapsedS = pub.elapsedMs ? (pub.elapsedMs / 1000).toFixed(1) + 's' : '—';

    if (pub.skipped) {
      box.innerHTML = '<div class="status ok">No change — apply was a no-op so nothing to publish.</div>';
      box.hidden = false;
      return;
    }

    box.innerHTML =
      '<div class="status ok">Published to <strong>' + esc(env.name || 'Development') + '</strong> — build <code>' + esc(build.status) + '</code> in ' + elapsedS + '.</div>' +
      '<p class="hint">Library <code>' + esc(library.name || library.libraryId) + '</code> · build <code>' + esc(build.buildId) + '</code>. The Development embed script will now serve the updated surfaces/scopes.</p>' +
      '<p class="hint"><strong>' + ((data.afterSurfaces || []).length) + '</strong> surfaces · <strong>' + ((data.afterScopes || []).length) + '</strong> scopes are now live on the rule.</p>';
    box.hidden = false;
  }

  function launchDraftMatches(snapshot, operationSandbox) {
    return sandboxName() === operationSandbox &&
      (el('cdLabTagsProperty') && el('cdLabTagsProperty').value.trim()) === snapshot.propertyRef &&
      (el('cdLabTargetPageUrl') && el('cdLabTargetPageUrl').value.trim()) === snapshot.targetPageUrl &&
      (el('cdLabEdgeMode') && el('cdLabEdgeMode').value) === snapshot.edgePersonalizationMode &&
      JSON.stringify(getPlacementsFromForm()) === JSON.stringify(snapshot.placements);
  }

  async function applyAndPublishLaunchRule() {
    var operationSandbox = sandboxName();
    var propertyRef = el('cdLabTagsProperty') && el('cdLabTagsProperty').value.trim();
    var targetPageUrl = el('cdLabTargetPageUrl') && el('cdLabTargetPageUrl').value.trim();
    var placements = getPlacementsFromForm();
    var edgePersonalizationMode = el('cdLabEdgeMode') && el('cdLabEdgeMode').value;
    if (!propertyRef) { renderLaunchPreview({ ok: false, error: 'Enter a Tags property name or PR… ID first.' }); return; }
    if (!targetPageUrl) { renderLaunchPreview({ ok: false, error: 'Enter a target page URL first.' }); return; }
    var plCount = placements.length;
    var msg = 'Apply the current ' + plCount + ' placement' + (plCount === 1 ? '' : 's') +
      ' to the Page View rule and build/publish to the Development environment? This can take up to 2 minutes.';
    if (!global.confirm(msg)) return;

    var btn = el('cdLabPublishLaunchBtn');
    if (btn) { btn.disabled = true; btn.textContent = 'Publishing…'; }
    var saved = await saveConfigToFirebase({ preserveForm: true, skipPreview: true });
    if (!saved.ok) {
      renderPublishResult({ ok: false, error: 'Could not save the current draft to Firebase: ' + saved.error });
      if (btn) { btn.disabled = false; btn.textContent = 'Apply & publish to Dev'; }
      return;
    }
    if (!launchDraftMatches({ propertyRef: propertyRef, targetPageUrl: targetPageUrl,
      placements: placements, edgePersonalizationMode: edgePersonalizationMode }, operationSandbox)) {
      renderPublishResult({ ok: false, error: 'The sandbox or draft changed while saving. Review it and try again.' });
      if (btn) { btn.disabled = false; btn.textContent = 'Apply & publish to Dev'; }
      return;
    }
    var box = el('cdLabLaunchPreview');
    if (box) { box.hidden = false; box.innerHTML = '<div class="status">Starting apply + publish \u2014 this can take 30-120s while Launch builds the library.</div>'; }
    setMsg(el('cdLabPublishStatus'), 'Applying and publishing…', '');

    var body = {
      propertyRef: propertyRef,
      targetPageUrl: targetPageUrl,
      placements: placements,
      edgePersonalizationMode: edgePersonalizationMode,
    };

    try {
      var res = await fetch(edgeLaunchRulePublishDirectUrl(), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      var data = await readEdgeLabResponse(res, 'Apply and publish');
      renderPublishResult(data);
      if (data && data.ok && data.publish && data.publish.ok && data.publish.build &&
          String(data.publish.build.status || '').toLowerCase() === 'succeeded') {
        var pub = data.publish;
        var metadata = {
          propertyRef: propertyRef,
          propertyId: data.propertyId || '',
          targetPageUrl: targetPageUrl,
          environmentName: pub.environment && pub.environment.name || 'Development',
          libraryName: pub.library && pub.library.name || '',
          libraryId: pub.library && pub.library.libraryId || '',
          buildId: pub.build.buildId || '',
          buildStatus: pub.build.status,
          publishedAt: new Date().toISOString(),
          surfacesCount: (data.afterSurfaces || []).length,
          scopesCount: (data.afterScopes || []).length,
        };
        try {
          var savedPublish = await saveConfigPatch({
            sandbox: operationSandbox,
            lastLaunchPublish: metadata,
          });
          if (savedPublish.ok) {
            if (sandboxName() === operationSandbox) {
              renderLastLaunchPublish(savedPublish.record || { lastLaunchPublish: metadata });
            }
            setMsg(
              el('cdLabPublishStatus'),
              'Build succeeded and publish details were saved to Firebase for sandbox ' + operationSandbox + '.',
              'ok'
            );
          } else {
            setMsg(
              el('cdLabPublishStatus'),
              'Build succeeded, but Firebase could not save publish details: ' + (savedPublish.error || 'unknown error'),
              'err'
            );
          }
        } catch (saveError) {
          setMsg(
            el('cdLabPublishStatus'),
            'Build succeeded, but Firebase could not save publish details: ' + String(saveError && saveError.message || saveError),
            'err'
          );
        }
      } else {
        setMsg(el('cdLabPublishStatus'), '', '');
      }
    } catch (e) {
      renderPublishResult({ ok: false, error: String(e && e.message || e) });
      setMsg(el('cdLabPublishStatus'), '', '');
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = 'Apply & publish to Dev'; }
    }
  }

  async function applyLaunchRuleChange() {
    var operationSandbox = sandboxName();
    var propertyRef = el('cdLabTagsProperty') && el('cdLabTagsProperty').value.trim();
    var targetPageUrl = el('cdLabTargetPageUrl') && el('cdLabTargetPageUrl').value.trim();
    var placements = getPlacementsFromForm();
    var edgePersonalizationMode = el('cdLabEdgeMode') && el('cdLabEdgeMode').value;
    if (!propertyRef) { renderLaunchPreview({ ok: false, error: 'Enter a Tags property name or PR… ID first.' }); return; }
    if (!targetPageUrl) { renderLaunchPreview({ ok: false, error: 'Enter a target page URL first.' }); return; }
    var plCount = placements.length;
    var msg = 'Write the current ' + plCount + ' placement' + (plCount === 1 ? '' : 's') +
      ' to the Page View rule on "' + propertyRef + '"? Only surfaces matching the target host and path will change.';
    if (!global.confirm(msg)) return;

    var btn = el('cdLabApplyLaunchBtn');
    if (btn) { btn.disabled = true; btn.textContent = 'Writing to Reactor…'; }
    var saved = await saveConfigToFirebase({ preserveForm: true, skipPreview: true });
    if (!saved.ok) {
      renderLaunchApplyResult({ ok: false, error: 'Could not save the current draft to Firebase: ' + saved.error });
      if (btn) { btn.disabled = false; btn.textContent = 'Apply to Launch'; }
      return;
    }
    if (!launchDraftMatches({ propertyRef: propertyRef, targetPageUrl: targetPageUrl,
      placements: placements, edgePersonalizationMode: edgePersonalizationMode }, operationSandbox)) {
      renderLaunchApplyResult({ ok: false, error: 'The sandbox or draft changed while saving. Review it and try again.' });
      if (btn) { btn.disabled = false; btn.textContent = 'Apply to Launch'; }
      return;
    }

    var body = {
      propertyRef: propertyRef,
      targetPageUrl: targetPageUrl,
      placements: placements,
      edgePersonalizationMode: edgePersonalizationMode,
    };

    try {
      var res = await labFetch('/api/edge-decisioning/apply-launch-rule', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      var data = await readEdgeLabResponse(res, 'Apply to Launch');
      renderLaunchApplyResult(data);
    } catch (e) {
      renderLaunchApplyResult({ ok: false, error: String(e && e.message || e) });
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = 'Apply to Launch'; }
    }
  }

  async function previewLaunchRuleChange() {
    var propertyRef = el('cdLabTagsProperty') && el('cdLabTagsProperty').value.trim();
    var targetPageUrl = el('cdLabTargetPageUrl') && el('cdLabTargetPageUrl').value.trim();
    if (!propertyRef) { renderLaunchPreview({ ok: false, error: 'Enter a Tags property name or PR… ID first.' }); return; }
    if (!targetPageUrl) { renderLaunchPreview({ ok: false, error: 'Enter a target page URL first.' }); return; }

    var btn = el('cdLabPreviewLaunchBtn');
    if (btn) { btn.disabled = true; btn.textContent = 'Fetching rule…'; }

    var body = {
      propertyRef: propertyRef,
      targetPageUrl: targetPageUrl,
      placements: getPlacementsFromForm(),
      edgePersonalizationMode: el('cdLabEdgeMode') && el('cdLabEdgeMode').value,
    };

    try {
      var data = await readLaunchRulePreview(body);
      renderLaunchPreview(data);
    } catch (e) {
      renderLaunchPreview({ ok: false, error: String(e && e.message || e) });
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = 'Preview Launch rule'; }
    }
  }

  async function readLaunchRulePreview(body) {
    var res = await labFetch('/api/edge-decisioning/preview-launch-rule', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    return readEdgeLabResponse(res, 'Tags preview');
  }

  async function readEdgeLabResponse(res, operation) {
    var data;
    try {
      data = await res.json();
    } catch (e) {
      return { ok: false, error: operation + ' returned an unreadable response (HTTP ' + res.status + ').' };
    }
    if (!data || (data.ok !== true && data.ok !== false)) {
      return { ok: false, error: operation + ' returned an invalid response (HTTP ' + res.status + ').' };
    }
    if (!res.ok && data.ok) {
      return { ok: false, error: data.error || operation + ' failed (HTTP ' + res.status + ').' };
    }
    return data;
  }

  function placementKeyForFragment(fragment, usedKeys) {
    var base = sanitizeKey(fragment).slice(0, 64) || 'slot';
    var key = base;
    var suffix = 1;
    while (usedKeys[key]) {
      var ending = '_' + suffix++;
      key = base.slice(0, 64 - ending.length) + ending;
    }
    usedKeys[key] = true;
    return key;
  }

  async function importTargetSurfacesFromTags() {
    var propertyRef = el('cdLabTagsProperty') && el('cdLabTagsProperty').value.trim();
    var targetPageUrl = el('cdLabTargetPageUrl') && el('cdLabTargetPageUrl').value.trim();
    if (!propertyRef) { renderLaunchPreview({ ok: false, error: 'Enter a Tags property name or PR… ID first.' }); return; }
    if (!targetPageUrl) { renderLaunchPreview({ ok: false, error: 'Enter a target page URL first.' }); return; }

    var btn = el('cdLabImportTagsBtn');
    if (btn) { btn.disabled = true; btn.textContent = 'Reading Tags…'; }
    try {
      var data = await readLaunchRulePreview({
        propertyRef: propertyRef,
        targetPageUrl: targetPageUrl,
        placements: getPlacementsFromForm(),
        edgePersonalizationMode: el('cdLabEdgeMode') && el('cdLabEdgeMode').value,
      });
      renderLaunchPreview(data);
      if (!data || data.ok === false) return;
      var draftValidation = validatePlacementKeysForSave();
      if (!draftValidation.ok) {
        setMsg(el('cdLabPlacementSaveStatus'), draftValidation.msg, 'err');
        return;
      }

      var target = data.target || {};
      var base = target.host && target.path ? 'web://' + target.host + target.path + '#' : '';
      var fragments = Array.from(new Set((data.currentSurfaces || [])
        .filter(function (surface) { return base && String(surface).startsWith(base); })
        .map(function (surface) { return String(surface).slice(base.length).trim(); })
        .filter(Boolean)));
      var current = currentPlacementList();
      var knownFragments = Object.create(null);
      var usedKeys = Object.create(null);
      current.forEach(function (placement) {
        knownFragments[placement.fragment] = true;
        usedKeys[sanitizeKey(placement.key)] = true;
      });
      var additions = fragments.filter(function (fragment) { return !knownFragments[fragment]; });
      if (additions.some(function (fragment) { return fragment.length > 128; })) {
        setMsg(
          el('cdLabPlacementSaveStatus'),
          'Import stopped: a Tags fragment exceeds the 128-character limit. Nothing was changed.',
          'err'
        );
        return;
      }
      if (!additions.length) {
        setMsg(el('cdLabPlacementSaveStatus'), 'Tags is up to date; no new target-page surfaces to import.', 'ok');
        return;
      }
      if (current.length + additions.length > MAX_PLACEMENTS) {
        setMsg(
          el('cdLabPlacementSaveStatus'),
          'Import stopped: ' + additions.length + ' new Tags surfaces exceed the ' + MAX_PLACEMENTS +
            '-placement limit. Remove draft rows first; nothing was changed.',
          'err'
        );
        return;
      }
      if (!global.confirm(
        'Import ' + additions.length + ' new target-page surface' + (additions.length === 1 ? '' : 's') +
          ' from the current Tags rule? Existing draft placements will be kept.'
      )) return;

      var merged = current.concat(additions.map(function (fragment) {
        return {
          key: placementKeyForFragment(fragment, usedKeys),
          fragment: fragment,
          label: fragment,
          type: inferPlacementTypeFromFragment(fragment),
        };
      }));
      renderPlacementRows(merged);
      applyPlacementsToMountsModule();
      schedulePlacementSave();
      await previewLaunchRuleChange();
    } catch (e) {
      renderLaunchPreview({ ok: false, error: String(e && e.message || e) });
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = 'Import target surfaces from Tags'; }
    }
  }

  /** @returns {Promise<{ ok: boolean, error?: string }>} */
  async function saveConfigToFirebase(options) {
    options = options || {};
    if (placementSaveTimer) {
      clearTimeout(placementSaveTimer);
      placementSaveTimer = null;
    }
    var sb = sandboxName();
    if (!sb) {
      setMsg(el('cdLabSaveStatus'), 'Select a sandbox first.', 'err');
      return { ok: false, error: 'Select a sandbox first.' };
    }
    var keyCheck = validatePlacementKeysForSave();
    if (!keyCheck.ok) {
      setMsg(el('cdLabPlacementKeyMsg'), keyCheck.msg, 'err');
      return { ok: false, error: keyCheck.msg };
    }
    if (global.CdLabUi && typeof global.CdLabUi.isLabEdgeConfigured === 'function' && !global.CdLabUi.isLabEdgeConfigured()) {
      setMsg(
        el('cdLabSaveStatus'),
        'Enter Datastream ID, Launch script URL, and Target page URL before saving. Empty values are not written.',
        'err',
      );
      return { ok: false, error: 'Datastream, Launch URL, and Target URL are required before save.' };
    }
    setMsg(el('cdLabPlacementKeyMsg'), '', '');
    setMsg(el('cdLabSaveStatus'), 'Saving…', '');
    var body = {
      datastreamId: el('edgeConfigId') && el('edgeConfigId').value.trim(),
      launchScriptUrl: sanitiseLaunchScriptUrl(el('cdLabLaunchUrl') && el('cdLabLaunchUrl').value),
      tagsPropertyRef: el('cdLabTagsProperty') && el('cdLabTagsProperty').value.trim(),
      targetPageUrl: el('cdLabTargetPageUrl') && el('cdLabTargetPageUrl').value.trim(),
      edgePersonalizationMode: el('cdLabEdgeMode') && el('cdLabEdgeMode').value,
      placements: getPlacementsFromForm(),
      surfaceStyles: currentSurfaceStyles,
    };
    var data;
    try {
      data = await saveConfigPatch(body);
    } catch (e) {
      var error = String(e && e.message || e);
      setMsg(el('cdLabSaveStatus'), error, 'err');
      return { ok: false, error: error };
    }
    if (!data.ok) {
      setMsg(el('cdLabSaveStatus'), data.error || 'Save failed.', 'err');
      return { ok: false, error: data.error || 'Save failed.' };
    }
    if (!options.preserveForm) {
      loadRecordIntoForm(data.record || {});
      restoreEdgeConfigIdFromLocalStorageIfEmpty();
    }
    setMsg(el('cdLabSaveStatus'), 'Saved for sandbox ' + sb + '.', 'ok');
    if (!options.preserveForm) {
      setMsg(el('cdLabPlacementSaveStatus'), 'Placements saved to Firebase for this sandbox.', 'ok');
    }
    // If the sandbox has a Tags property + target URL configured, show the
    // diff against the Launch rule so the user sees what a subsequent write
    // would do. Silent no-op if either field is empty.
    var hasTags = el('cdLabTagsProperty') && el('cdLabTagsProperty').value.trim();
    var hasTarget = el('cdLabTargetPageUrl') && el('cdLabTargetPageUrl').value.trim();
    if (!options.skipPreview && hasTags && hasTarget) {
      previewLaunchRuleChange().catch(function () { /* already surfaced via renderLaunchPreview */ });
    }
    return { ok: true };
  }

  async function probeTagsApiStep() {
    if (!sandboxName()) {
      setMsg(el('cdLabTagsApiMsg'), 'Select a sandbox first.', 'err');
      return;
    }
    setMsg(el('cdLabTagsApiMsg'), 'Calling Reactor API…', '');
    try {
      var res = await labFetch('/api/events/infra/step' + sandboxQs(), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ step: 'probeTagsApi' }),
      });
      var data = await res.json().catch(function () {
        return {};
      });
      if (data.ok && data.authorized) {
        setMsg(
          el('cdLabTagsApiMsg'),
          (data.hint || 'Tags API OK.') + (data.companiesCount != null ? ' Companies visible: ' + data.companiesCount + '.' : ''),
          'ok'
        );
        return;
      }
      var msg = data.hint || data.detail || data.error || 'Tags API check failed.';
      setMsg(el('cdLabTagsApiMsg'), msg, 'err');
    } catch (e) {
      setMsg(el('cdLabTagsApiMsg'), e.message || 'Network error', 'err');
    }
  }

  function wireFormListeners() {
    wirePlacementList();
    if (el('cdLabEdgeMode')) el('cdLabEdgeMode').addEventListener('change', toggleScopesRow);
    if (el('cdLabAddPlacementBtn')) {
      el('cdLabAddPlacementBtn').addEventListener('click', function () {
        addPlacementRow();
      });
    }
  }

  function earlyInitPlacements() {
    var list = el('cdLabPlacementsList');
    if (!list || list.querySelector('.cd-lab-placement-row')) return;
    renderPlacementRows(DEFAULT_PLACEMENTS);
    applyPlacementsToMountsModule();
  }

  var __lastLaunchInjected = '';

  global.CdLabUi = {
    DEFAULT_PLACEMENTS: DEFAULT_PLACEMENTS,
    getPlacementsFromForm: getPlacementsFromForm,
    applyPlacementsToMountsModule: applyPlacementsToMountsModule,
    rebuildPreviewMounts: rebuildPreviewMounts,
    applySurfaceStylesToMounts: applySurfaceStylesToMounts,
    getLaunchScriptUrl: function () {
      return el('cdLabLaunchUrl') ? el('cdLabLaunchUrl').value.trim() : '';
    },
    getEdgePersonalizationMode: function () {
      return el('cdLabEdgeMode') ? el('cdLabEdgeMode').value : 'surfaces';
    },
    loadRecordIntoForm: loadRecordIntoForm,
    fetchConfigFromFirebase: fetchConfigFromFirebase,
    /** After auth — load Firebase config, wire buttons, first Launch inject */
    bootstrapAfterAuth: async function () {
      wireFormListeners();
      toggleScopesRow();
      if (!el('cdLabPlacementsList') || !el('cdLabPlacementsList').querySelector('.cd-lab-placement-row')) {
        renderPlacementRows(DEFAULT_PLACEMENTS);
      }
      applyPlacementsToMountsModule();

      if (el('cdLabProbeTagsBtn')) el('cdLabProbeTagsBtn').addEventListener('click', probeTagsApiStep);
      if (el('cdLabSaveConfigBtn')) el('cdLabSaveConfigBtn').addEventListener('click', saveConfigToFirebase);
      if (el('cdLabLoadConfigBtn')) el('cdLabLoadConfigBtn').addEventListener('click', fetchConfigFromFirebase);
      if (el('cdLabImportTagsBtn')) el('cdLabImportTagsBtn').addEventListener('click', importTargetSurfacesFromTags);

      // Per-surface styling editor wiring.
      if (el('cdLabStyleSurface')) {
        el('cdLabStyleSurface').addEventListener('change', loadStyleEditorForSelectedSurface);
        // Refresh dropdown contents on focus so placement edits (add / rename /
        // remove) reflect without a page reload.
        el('cdLabStyleSurface').addEventListener('focus', populateStyleSurfaceDropdown);
      }
      var styleSelectIds = [
        'cdStyleLayoutMode', 'cdStyleBlockY',
        'cdStyleTitleH', 'cdStyleTitleV',
        'cdStyleDescH', 'cdStyleDescV',
        'cdStyleCtaH', 'cdStyleCtaV',
      ];
      styleSelectIds.forEach(function (id) {
        if (el(id)) el(id).addEventListener('change', styleFormOnChange);
      });
      var colorPairs = [
        ['cdStyleTitleColorPick', 'cdStyleTitleColorHex'],
        ['cdStyleDescColorPick', 'cdStyleDescColorHex'],
        ['cdStyleCtaBgPick', 'cdStyleCtaBgHex'],
        ['cdStyleCtaTextPick', 'cdStyleCtaTextHex'],
        ['cdStyleNoImageBgPick', 'cdStyleNoImageBgHex'],
      ];
      colorPairs.forEach(function (pair) {
        var pick = el(pair[0]);
        var hex = el(pair[1]);
        if (pick) {
          pick.addEventListener('input', function () {
            if (hex) hex.value = pick.value;
            styleFormOnChange();
          });
        }
        if (hex) {
          hex.addEventListener('input', function () {
            var v = normaliseHex(hex.value);
            if (v && pick) pick.value = v;
            styleFormOnChange();
          });
        }
      });
      ['cdStyleShowTitle', 'cdStyleShowDesc', 'cdStyleShowImage', 'cdStyleShowCta'].forEach(function (id) {
        if (el(id)) el(id).addEventListener('change', styleFormOnChange);
      });
      if (el('cdStyleMountMinHeight')) {
        el('cdStyleMountMinHeight').addEventListener('input', function () {
          syncMountHeightPxField(el('cdStyleMountMinHeight').value);
          styleFormOnChange();
        });
        el('cdStyleMountMinHeight').addEventListener('change', function () {
          syncMountHeightPxField(el('cdStyleMountMinHeight').value);
          styleFormOnChange();
        });
      }
      var mountPx = el('cdStyleMountMinHeightPx');
      if (mountPx) {
        mountPx.addEventListener('input', function () {
          var cssEl = el('cdStyleMountMinHeight');
          if (!cssEl) return;
          var v = mountPx.value.trim();
          if (v === '') {
            cssEl.value = '';
          } else {
            var n = Number(v);
            if (!Number.isFinite(n) || n < 0) return;
            cssEl.value = String(Math.round(n)) + 'px';
          }
          styleFormOnChange();
        });
      }
      if (el('cdLabStyleResetBtn')) el('cdLabStyleResetBtn').addEventListener('click', styleResetHandler);
      populateStyleSurfaceDropdown();
      wireCdLabBrandPaletteAndStyleEditorRoot();
      cdLabRestorePaletteSession();
      cdLabFillPaletteSelects();
      cdLabRenderPaletteSwatches();
      cdLabRefreshBrandScrapeList().catch(function () {});

      // Auto-sanitise the Launch input so pasting the full <script> tag,
      // an http:// URL, or a bare domain still results in a clean https URL.
      var launchEl = el('cdLabLaunchUrl');
      if (launchEl) {
        var normaliseLaunchInput = function () {
          var before = launchEl.value;
          var after = sanitiseLaunchScriptUrl(before);
          if (before !== after) launchEl.value = after;
        };
        var maybeReinjectLaunch = function () {
          normaliseLaunchInput();
          var next = launchEl.value.trim();
          if (!next) return;
          if (next === __lastLaunchInjected) return;
          if (global.CdEdgeLab && typeof global.CdEdgeLab.reinjectLaunch === 'function') {
            global.CdEdgeLab.reinjectLaunch().catch(function () { /* surfaced in webSdkInitStatus */ });
          }
        };
        launchEl.addEventListener('blur', maybeReinjectLaunch);
        launchEl.addEventListener('paste', function () { setTimeout(normaliseLaunchInput, 0); });
        launchEl.addEventListener('change', maybeReinjectLaunch);
      }

      ['edgeConfigId', 'cdLabLaunchUrl', 'cdLabTargetPageUrl'].forEach(function (id) {
        if (el(id)) el(id).addEventListener('input', updateConfigBadge);
      });

      if (el('cdLabPreviewLaunchBtn')) {
        el('cdLabPreviewLaunchBtn').addEventListener('click', previewLaunchRuleChange);
      }
      if (el('cdLabApplyLaunchBtn')) {
        el('cdLabApplyLaunchBtn').addEventListener('click', applyLaunchRuleChange);
      }
      if (el('cdLabPublishLaunchBtn')) {
        el('cdLabPublishLaunchBtn').addEventListener('click', applyAndPublishLaunchRule);
      }

      await fetchConfigFromFirebase();
      __lastLaunchInjected = global.CdLabUi.getLaunchScriptUrl();
    },
    noteLaunchInjected: function (url) {
      __lastLaunchInjected = String(url || '').trim();
    },
    getLastInjectedLaunchUrl: function () {
      return __lastLaunchInjected;
    },
    /** Datastream + Launch URL + target page URL (same gate as the green “Configured” badge). */
    isLabEdgeConfigured: function () {
      var ds = el('edgeConfigId') && el('edgeConfigId').value.trim();
      var lu = el('cdLabLaunchUrl') && el('cdLabLaunchUrl').value.trim();
      var tu = el('cdLabTargetPageUrl') && el('cdLabTargetPageUrl').value.trim();
      return !!(ds && lu && tu);
    },
    saveLabConfigToFirebase: saveConfigToFirebase,
    refreshConfigBadge: updateConfigBadge,
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', earlyInitPlacements);
  } else {
    earlyInitPlacements();
  }
})(typeof window !== 'undefined' ? window : globalThis);
