(function () {
  'use strict';

  // Firebase Hosting rewrites cap proxied requests at 60s. The analyze + classify
  // + export endpoints run longer, so hit the Cloud Functions direct URLs
  // (cloudfunctions.net is stable regardless of revision hash).
  // List/get/delete are fast and still go via /api/*.
  // Base URL follows `window.firebaseDatabaseConfig.projectId` when set (see
  // firebase-database-config.js); optional `window.__AEP_LAB_CLOUD_FUNCTIONS_ORIGIN__` wins.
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
  function directCfAnalyzeUrl() { return aepLabCloudFunctionsOrigin() + '/brandScraperAnalyze'; }
  function directCfDemoBuildUrl() { return aepLabCloudFunctionsOrigin() + '/brandScraperAnalyze'; }
  function directCfClassifyUrl() { return aepLabCloudFunctionsOrigin() + '/brandScraperClassify'; }
  function directCfExportUrl() { return aepLabCloudFunctionsOrigin() + '/brandScraperExport'; }

  const form = document.getElementById('brandScraperForm');
  const urlInput = document.getElementById('brandScraperUrl');
  const customerNameInput = document.getElementById('brandScraperCustomerName');
  const btypeSel = document.getElementById('brandScraperBusinessType');
  const countrySel = document.getElementById('brandScraperCountry');
  const pagesInput = document.getElementById('brandScraperPages');
  const statusEl = document.getElementById('brandScraperStatus');
  const runBtn = document.getElementById('brandScraperRun');
  const resultsEl = document.getElementById('brandScraperResults');
  const historyListEl = document.getElementById('brandScraperHistoryList');
  const historyEmptyEl = document.getElementById('brandScraperHistoryEmpty');
  const historySandboxEl = document.getElementById('brandScraperHistorySandbox');
  const historyRefreshBtn = document.getElementById('brandScraperHistoryRefresh');
  const viewListBtn = document.getElementById('brandScraperViewList');
  const viewIndustryBtn = document.getElementById('brandScraperViewIndustry');
  const selectToggleBtn = document.getElementById('brandScraperHistorySelect');
  const selectBarEl = document.getElementById('brandScraperSelectBar');
  const selectCountEl = document.getElementById('brandScraperSelectCount');
  const selectAllBtn = document.getElementById('brandScraperSelectAll');
  const selectNoneBtn = document.getElementById('brandScraperSelectNone');
  const deleteSelectedBtn = document.getElementById('brandScraperDeleteSelected');
  if (!form || !urlInput || !statusEl || !resultsEl) return;

  const recipeReturn = new URLSearchParams(location.search).get('returnTo');
  if (recipeReturn && /^demo-recipe-create\.html(?:\?|$)/.test(recipeReturn)) {
    const target = new URL(recipeReturn, location.href);
    if (target.origin === location.origin && target.pathname === '/profile-viewer/demo-recipe-create.html') {
      const returnEl = document.getElementById('brandScraperRecipeReturn');
      returnEl.querySelector('a').href = target.href;
      returnEl.hidden = false;
    }
  }

  function getScope() {
    try {
      if (window.AepAccessScope && typeof window.AepAccessScope.getScope === 'function') {
        return window.AepAccessScope.getScope();
      }
    } catch (_e) {}
    try {
      var fallback = (window.AepGlobalSandbox && window.AepGlobalSandbox.getSandboxName()) || '';
      return {
        mode: 'sandbox',
        scopeType: 'sandbox',
        scopeId: String(fallback || '').trim(),
        sandbox: String(fallback || '').trim(),
        workspaceName: '',
      };
    } catch (_e2) {
      return { mode: 'sandbox', scopeType: 'sandbox', scopeId: '', sandbox: '', workspaceName: '' };
    }
  }

  function getScopeLabel(scope) {
    var s = scope || getScope();
    if (s.scopeType === 'workspace') {
      return (s.workspaceName || s.scopeId)
        ? ('Workspace: ' + (s.workspaceName || s.scopeId))
        : 'Workspace not selected';
    }
    return s.scopeId ? ('Sandbox: ' + s.scopeId) : 'No sandbox selected';
  }

  function getSandbox() {
    var scope = getScope();
    return scope.scopeType === 'sandbox' ? String(scope.scopeId || '').trim() : '';
  }

  /** Matches Global values → Demos sidebar lab owner handle (aepDemoNavOwnerHandle). */
  function getLabOwnerHandle() {
    try {
      if (window.AepNavInDev && typeof window.AepNavInDev.getDemoNavOwnerHandle === 'function') {
        return String(window.AepNavInDev.getDemoNavOwnerHandle() || '').trim().toLowerCase();
      }
    } catch (_e) {}
    try {
      if (localStorage.getItem('aepDemoNavOwnerHandle') === null) return 'apalmer';
      return String(localStorage.getItem('aepDemoNavOwnerHandle') || '').trim().toLowerCase();
    } catch (_e2) {
      return 'apalmer';
    }
  }

  function notifyBrandScraperDemoNavChanged() {
    try {
      window.dispatchEvent(new CustomEvent('aep-brand-scraper-demo-nav-changed'));
    } catch (_e) {}
  }

  const LS_PAGES = 'aepBrandScraperPages';
  const PAGES_MIN = 1;
  const PAGES_MAX = 25;
  function clampPages(n) {
    const v = Math.floor(Number(n));
    if (!v || v < PAGES_MIN) return PAGES_MIN;
    if (v > PAGES_MAX) return PAGES_MAX;
    return v;
  }
  if (pagesInput) {
    try {
      const stored = localStorage.getItem(LS_PAGES);
      if (stored) pagesInput.value = clampPages(stored);
    } catch (_e) {}
    pagesInput.addEventListener('change', () => {
      pagesInput.value = clampPages(pagesInput.value);
      try { localStorage.setItem(LS_PAGES, String(pagesInput.value)); } catch (_e) {}
    });
  }

  const LS_RUN_OPTIONS = 'aepBrandScraperRunOptions';
  const RUN_OPTION_KEYS = ['analysis', 'personas', 'campaigns', 'segments', 'stakeholders', 'tagAudit', 'llmDemoConfig', 'demoWebsite'];

  function loadRunOptions() {
    const defaults = { analysis: true, personas: false, campaigns: true, segments: false, stakeholders: false, tagAudit: true, llmDemoConfig: true, demoWebsite: false };
    try {
      const raw = localStorage.getItem(LS_RUN_OPTIONS);
      if (!raw) return defaults;
      const parsed = JSON.parse(raw);
      const out = { ...defaults };
      for (const k of RUN_OPTION_KEYS) if (typeof parsed[k] === 'boolean') out[k] = parsed[k];
      return out;
    } catch (_e) { return defaults; }
  }

  function saveRunOptions(opts) {
    try { localStorage.setItem(LS_RUN_OPTIONS, JSON.stringify(opts)); } catch (_e) {}
  }

  let runOptions = loadRunOptions();

  const optionsBtn = document.getElementById('brandScraperOptionsBtn');
  const optionsMenu = document.getElementById('brandScraperOptionsMenu');
  const optionsCountEl = document.getElementById('brandScraperOptionsCount');
  const crawlerJsCb = document.getElementById('brandScraperCrawlerJs');

  // ---------- Model config (per-sandbox LLM provider + Secret Manager keys) ----------
  const modelCollapsedEl = document.getElementById('brandScraperModelCollapsed');
  const modelExpandedEl = document.getElementById('brandScraperModelExpanded');
  const modelOverrideBtn = document.getElementById('brandScraperModelOverrideBtn');
  const modelCloseBtn = document.getElementById('brandScraperModelCloseBtn');
  const modelSelectEl = document.getElementById('brandScraperModelSelect');
  const modelStatusEl = document.getElementById('brandScraperModelStatus');
  const modelKeyRowEl = document.getElementById('brandScraperModelKeyRow');
  const modelKeyInputEl = document.getElementById('brandScraperModelKey');
  const modelSaveBtn = document.getElementById('brandScraperModelSave');
  const modelRemoveBtn = document.getElementById('brandScraperModelRemove');

  let modelConfigCache = null;
  let modelManualOverride = false; // session-only: user clicked Override

  function isAtRestDefault(cfg) {
    if (!cfg) return false;
    return cfg.preferredProvider === 'default' && !cfg.hasAnthropicKey && !cfg.hasOpenAIKey;
  }

  function renderModelConfig() {
    if (!modelSelectEl || !modelStatusEl) return;
    const cfg = modelConfigCache || {};
    const pref = cfg.preferredProvider || 'default';

    // Layout choice: collapsed when nothing custom is configured AND user
    // hasn't clicked Override this session. Otherwise show the full panel.
    const showCollapsed = isAtRestDefault(cfg) && !modelManualOverride;
    if (modelCollapsedEl) modelCollapsedEl.hidden = !showCollapsed;
    if (modelExpandedEl) modelExpandedEl.hidden = showCollapsed;
    if (showCollapsed) return; // nothing else to render

    modelSelectEl.value = pref;
    // Belt-and-braces: hide key row unconditionally when the DROPDOWN itself
    // is on 'default' right now — covers the sliver of time between user
    // changing the select and server PUT completing.
    const keyProviderSelected = (pref === 'anthropic' || pref === 'openai');
    const dropdownIsDefault = modelSelectEl.value === 'default';
    modelKeyRowEl.hidden = !keyProviderSelected || dropdownIsDefault;
    if (modelKeyInputEl) modelKeyInputEl.value = '';

    const hasKey = pref === 'anthropic' ? cfg.hasAnthropicKey : pref === 'openai' ? cfg.hasOpenAIKey : false;
    if (modelSaveBtn) modelSaveBtn.textContent = hasKey ? 'Replace key' : 'Save key';
    if (modelRemoveBtn) modelRemoveBtn.hidden = !hasKey;
    if (modelKeyInputEl) {
      modelKeyInputEl.placeholder = pref === 'openai' ? 'sk-...' : pref === 'anthropic' ? 'sk-ant-...' : '';
    }
    // Collapse button only makes sense when the user could go back to the
    // at-rest default state (nothing saved, default selected).
    if (modelCloseBtn) modelCloseBtn.hidden = !isAtRestDefault(cfg);

    let statusBits = [];
    if (pref === 'default') statusBits.push('Gemini (service account) — no key required');
    else if (pref === 'anthropic') statusBits.push(hasKey ? 'Anthropic key configured ✓' : 'Anthropic selected — paste a key below');
    else if (pref === 'openai') statusBits.push(hasKey ? 'OpenAI key configured ✓' : 'OpenAI selected — paste a key below');
    modelStatusEl.textContent = statusBits.join(' · ');
  }

  if (modelOverrideBtn) {
    modelOverrideBtn.addEventListener('click', () => {
      modelManualOverride = true;
      renderModelConfig();
    });
  }
  if (modelCloseBtn) {
    modelCloseBtn.addEventListener('click', () => {
      modelManualOverride = false;
      renderModelConfig();
    });
  }

  async function loadModelConfig() {
    if (!modelSelectEl) return;
    // Scope switch → reset manual override; user can click Override again if wanted.
    modelManualOverride = false;
    const scope = getScope();
    if (!scope.scopeId) {
      modelConfigCache = null;
      if (modelStatusEl) modelStatusEl.textContent = 'Select an access scope to configure model.';
      modelKeyRowEl.hidden = true;
      return;
    }
    try {
      const resp = await scopedFetch('/api/brand-scraper/model-config');
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) { modelStatusEl.textContent = 'Failed to load model config: ' + (data.error || resp.statusText); return; }
      modelConfigCache = data;
      renderModelConfig();
    } catch (e) {
      modelStatusEl.textContent = 'Network error loading model config: ' + (e && e.message || e);
    }
  }

  async function putModelConfig(body) {
    const scope = getScope();
    if (!scope.scopeId) { setStatus('Select an access scope first.', 'error'); return null; }
    const resp = await scopedFetch('/api/brand-scraper/model-config', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) throw new Error(data.error || resp.statusText);
    modelConfigCache = data;
    renderModelConfig();
    return data;
  }

  if (modelSelectEl) {
    modelSelectEl.addEventListener('change', async () => {
      const newPref = modelSelectEl.value;
      // Optimistic: apply locally so the key row hides/shows and the status
      // line updates before the server round-trip completes.
      if (modelConfigCache) {
        modelConfigCache = { ...modelConfigCache, preferredProvider: newPref };
        renderModelConfig();
      }
      try {
        await putModelConfig({ preferredProvider: newPref });
      } catch (e) {
        setStatus('Could not update model: ' + (e && e.message || e), 'error');
        // Server refused our change — resync from source of truth.
        loadModelConfig();
      }
    });
  }
  if (modelSaveBtn) {
    modelSaveBtn.addEventListener('click', async () => {
      const provider = modelSelectEl && modelSelectEl.value;
      const key = (modelKeyInputEl && modelKeyInputEl.value || '').trim();
      if (!provider || provider === 'default') return;
      if (!key) { setStatus('Paste an API key into the field before saving.', 'error'); return; }
      modelSaveBtn.disabled = true; modelSaveBtn.textContent = 'Saving…';
      try {
        const body = { preferredProvider: provider };
        body[provider + 'Key'] = key;
        await putModelConfig(body);
        setStatus('Key saved for this scope. Future analyses will use ' + provider + '.', 'info');
      } catch (e) {
        setStatus('Could not save key: ' + (e && e.message || e), 'error');
      } finally {
        modelSaveBtn.disabled = false;
      }
    });
  }
  if (modelRemoveBtn) {
    modelRemoveBtn.addEventListener('click', async () => {
      const provider = modelSelectEl && modelSelectEl.value;
      if (!provider || provider === 'default') return;
      if (!confirm('Remove the stored ' + provider + ' API key for this scope?')) return;
      modelRemoveBtn.disabled = true;
      try {
        const body = { preferredProvider: 'default' };
        body['clear' + provider[0].toUpperCase() + provider.slice(1) + 'Key'] = true;
        await putModelConfig(body);
        setStatus(provider + ' key removed. Falling back to default (Gemini).', 'info');
      } catch (e) {
        setStatus('Could not remove key: ' + (e && e.message || e), 'error');
      } finally {
        modelRemoveBtn.disabled = false;
      }
    });
  }

  const LS_CRAWLER = 'aepBrandScraperCrawler';
  const LS_UPLOAD_FALLBACK = 'aepBrandScraperUploadFallback';
  const LS_UPLOAD_ONLY = 'aepBrandScraperUploadOnly';
  /** Includes AI/run flags plus JS-rendered crawl and optional demo regenerate. */
  const RUN_OPTIONS_MENU_TOTAL = RUN_OPTION_KEYS.length + 2;

  const uploadFallbackCb = document.getElementById('brandScraperUploadFallback');
  const uploadOnlyCb = document.getElementById('brandScraperUploadOnly');
  const regenerateDemoCb = document.getElementById('brandScraperRegenerateDemo');
  const regenerateDemoRow = document.getElementById('brandScraperRegenerateDemoRow');
  const recipeSelect = document.getElementById('brandScraperRecipe');
  const requestedRecipe = new URLSearchParams(location.search).get('recipe');
  if (recipeSelect && ['loyalty.v1', 'decisioning.v1'].includes(requestedRecipe)) {
    recipeSelect.value = requestedRecipe;
    document.getElementById('brandScraperRecipePanel').open = true;
    runOptions.demoWebsite = true;
  }
  function recipeInput(customerName) {
    if (!recipeSelect?.value) return null;
    const value = id => document.getElementById(id).value.trim();
    const name = customerName || customerNameInput?.value.trim();
    if (!name) throw new Error('Enter a customer name for the recipe presentation.');
    const industry = value('brandScraperRecipeIndustry'), adapter = value('brandScraperRecipeAdapter');
    if (adapter !== 'none' && (industry !== 'travel' || recipeSelect.value !== 'decisioning.v1')) {
      throw new Error('Travel scenario adapters require the Decisioning recipe and an explicit Travel industry.');
    }
    const input = { presentation: { contractVersion: 1, recipeId: recipeSelect.value,
      brand: { name, locale: value('brandScraperRecipeLocale'),
        ...(value('brandScraperRecipeLogo') ? { logoUrl: value('brandScraperRecipeLogo') } : {}) },
      scenario: { industry, currency: value('brandScraperRecipeCurrency'),
        ...(recipeSelect.value === 'decisioning.v1' ? { adapter } : {}),
        ...(value('brandScraperRecipeProducts') ? { products: JSON.parse(value('brandScraperRecipeProducts')) } : {}) } } };
    const instanceId = value('brandScraperRecipeInstance'), revision = value('brandScraperRecipeRevision');
    if (instanceId || revision) {
      if (!instanceId || !/^[1-9]\d*$/.test(revision)) throw new Error('Provide both private instance ID and positive exact revision.');
      input.reference = { instanceId, revision: Number(revision) };
    }
    return input;
  }
  const offlineDropZone = document.getElementById('brandScraperOfflineDropZone');
  const offlineDropInput = document.getElementById('brandScraperOfflineDropInput');
  const offlineUploadMeta = document.getElementById('brandScraperOfflineUploadMeta');
  const offlineUploadName = document.getElementById('brandScraperOfflineUploadName');
  const offlineUploadSize = document.getElementById('brandScraperOfflineUploadSize');
  const offlineUploadClear = document.getElementById('brandScraperOfflineUploadClear');
  const offlineUploadReady = document.getElementById('brandScraperOfflineUploadReady');
  const offlinePanel = document.getElementById('brandScraperOfflinePanel');
  let pendingUploadFiles = [];
  let autoFilledUrl = false;
  let autoFilledCustomerName = false;

  const MAX_UPLOAD_BYTES = 30 * 1024 * 1024;
  const MAX_UPLOAD_FILES = 40;
  const SAVED_FROM_URL_RE = /<!--\s*saved from url=\(\d+\)(https?:\/\/[^\s>-]+)\s*-->/i;
  const AD_IFRAME_HTML_HEAD_RE = /2mdn\.net|sadbundle|doubleclick|Template_H5|Enabler_01/i;
  const SAVE_PAGE_FILES_DIR_RE = /_files\//i;
  const TITLE_SUFFIX_RE = /\s[-–—|:·]\s*(home|homepage|official site|welcome|main page|startseite)$/i;

  if (urlInput) {
    urlInput.addEventListener('input', function () { autoFilledUrl = false; });
  }
  if (customerNameInput) {
    customerNameInput.addEventListener('input', function () { autoFilledCustomerName = false; });
  }

  function readFileAsText(file) {
    return new Promise(function (resolve, reject) {
      const reader = new FileReader();
      reader.onload = function () { resolve(String(reader.result || '')); };
      reader.onerror = reject;
      reader.readAsText(file);
    });
  }

  function ensureFflate() {
    if (typeof fflate === 'undefined' || !fflate.unzipSync) {
      return Promise.reject(new Error('ZIP helper not loaded'));
    }
    return Promise.resolve(fflate);
  }

  function posixNormPath(p) {
    return String(p || '').replace(/\\/g, '/').replace(/^\/+/, '');
  }

  function htmlEntryHead(html) {
    return String(html || '').slice(0, 4096);
  }

  function findBrowserSavePageRoot(entries) {
    for (let i = 0; i < entries.length; i++) {
      const e = entries[i];
      const name = posixNormPath(e.name);
      if (!/\.html?$/i.test(name) || name.includes('/')) continue;
      const m = /^(.+)\.html?$/i.exec(name);
      if (!m) continue;
      const companionPrefix = m[1] + '_files/';
      const hasCompanion = entries.some(function (x) {
        const p = posixNormPath(x && x.name);
        return p && p.startsWith(companionPrefix);
      });
      if (hasCompanion) return e;
    }
    return null;
  }

  function scoreHtmlCandidate(entry, entries) {
    const name = posixNormPath(entry.name);
    let score = 0;
    const saveRoot = findBrowserSavePageRoot(entries);
    if (saveRoot && name === posixNormPath(saveRoot.name)) {
      score += 150;
      score += Math.min(String(entry.content || '').length / 5000, 40);
    }
    if (SAVE_PAGE_FILES_DIR_RE.test(name)) {
      if (/(^|\/)index\.html?$/i.test(name)) score -= 80;
      else score -= 35;
      if (saveRoot) score -= 25;
    }
    if (/(^|\/)index\.html?$/i.test(name)) score = Math.max(score, 100);
    else if (/(^|\/)default\.html?$/i.test(name)) score = Math.max(score, 90);
    else if (/(^|\/)home\.html?$/i.test(name)) score = Math.max(score, 85);
    else if (/(^|\/)main\.html?$/i.test(name)) score = Math.max(score, 80);
    if (AD_IFRAME_HTML_HEAD_RE.test(htmlEntryHead(entry.content))) score -= 100;
    if (!name.includes('/')) score += 15;
    score -= (name.split('/').length - 1) * 3;
    score -= Math.min(name.length, 80) * 0.01;
    return score;
  }

  function pickPrimaryHtmlEntry(entries) {
    const htmlEntries = entries.filter(function (e) {
      return e && e.name && /\.html?$/i.test(e.name) && String(e.content || '').trim();
    });
    if (!htmlEntries.length) return null;
    return htmlEntries.map(function (e) {
      return { entry: e, score: scoreHtmlCandidate(e, htmlEntries) };
    }).sort(function (a, b) { return b.score - a.score; })[0].entry;
  }

  function extractMetaContent(html, attrName, attrValue) {
    const re = new RegExp('<meta[^>]*' + attrName + '=["\']' + attrValue + '["\'][^>]*>', 'i');
    const tag = re.exec(html || '');
    if (!tag) return '';
    const content = /content=["']([^"']*)["']/i.exec(tag[0]);
    return content ? decodeHtmlEntities(content[1].trim()) : '';
  }

  function extractLinkHref(html, rel) {
    const tags = String(html || '').match(/<link[^>]*>/gi) || [];
    for (let i = 0; i < tags.length; i++) {
      const tag = tags[i];
      if (!new RegExp('rel=["\'][^"\']*\\b' + rel + '\\b', 'i').test(tag)) continue;
      const href = /href=["']([^"']+)["']/i.exec(tag);
      if (href) return href[1].trim();
    }
    return '';
  }

  function extractTitleFromHtml(html) {
    const m = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html || '');
    return m ? decodeHtmlEntities(m[1].replace(/\s+/g, ' ').trim()) : '';
  }

  function extractSavedPageUrl(html) {
    const m = SAVED_FROM_URL_RE.exec(String(html || '').slice(0, 2048));
    return m ? m[1].trim() : '';
  }

  function resolveAbsoluteUrl(href, baseUrl) {
    if (!href) return '';
    const trimmed = String(href).trim();
    if (!trimmed || /^data:/i.test(trimmed) || /^javascript:/i.test(trimmed)) return '';
    try { return new URL(trimmed, normaliseUrl(baseUrl || 'https://uploaded.local/')).toString(); } catch (_e) { return ''; }
  }

  function extractUrlFromHtml(html, fileName, baseUrl) {
    const canonical = extractLinkHref(html, 'canonical');
    const fromCanonical = resolveAbsoluteUrl(canonical, baseUrl);
    if (fromCanonical) return fromCanonical;
    const ogUrl = extractMetaContent(html, 'property', 'og:url');
    const fromOg = resolveAbsoluteUrl(ogUrl, baseUrl);
    if (fromOg) return fromOg;
    const baseHref = extractLinkHref(html, 'base') || (/<base\b[^>]*href=["']([^"']+)["']/i.exec(html || '') || [])[1];
    const fromBase = resolveAbsoluteUrl(baseHref, baseUrl);
    if (fromBase && !/uploaded\.local/i.test(fromBase)) return fromBase;
    const saved = extractSavedPageUrl(html);
    if (saved) return saved;
    return extractUrlFromFilename(fileName);
  }

  function extractUrlFromFilename(name) {
    const base = posixNormPath(name).split('/').pop().replace(/\.html?$/i, '');
    if (!base) return '';
    const domainOnly = base.split(/\s[-–—|]/)[0].trim();
    if (/^(?:www\.)?[a-z0-9][-a-z0-9]*(?:\.[a-z0-9][-a-z0-9]*)+$/i.test(domainOnly)) {
      return normaliseUrl(domainOnly);
    }
    const domainMatch = /^((?:www\.)?[a-z0-9][-a-z0-9]*(?:\.[a-z0-9][-a-z0-9]*)+)\s[-–—|]/i.exec(base);
    if (domainMatch) return normaliseUrl(domainMatch[1]);
    return '';
  }

  function prettifyDomainFromUrl(url) {
    try {
      const host = new URL(normaliseUrl(url)).hostname.replace(/^www\./, '');
      const parts = host.split('.');
      const part = parts.length > 2 ? parts[parts.length - 2] : parts[0];
      if (!part) return '';
      return part.charAt(0).toUpperCase() + part.slice(1);
    } catch (_e) {
      return '';
    }
  }

  function cleanTitleForBrandName(title) {
    let t = String(title || '').trim();
    if (!t) return '';
    t = t.replace(TITLE_SUFFIX_RE, '').trim();
    for (let i = 0; i < [' | ', ' - ', ' – ', ' — ', ' : ', ' · '].length; i++) {
      const sep = [' | ', ' - ', ' – ', ' — ', ' : ', ' · '][i];
      if (!t.includes(sep)) continue;
      const parts = t.split(sep).map(function (s) { return s.trim(); }).filter(Boolean);
      if (parts.length) return parts.reduce(function (a, b) { return a.length <= b.length ? a : b; });
    }
    return t;
  }

  function prettifyFilenameStem(name) {
    const stem = posixNormPath(name).split('/').pop().replace(/\.html?$/i, '');
    if (!stem) return '';
    const cleaned = stem.split(/\s[-–—|]/)[0].trim();
    if (/^(?:www\.)?[a-z0-9][-a-z0-9.]*$/i.test(cleaned)) return prettifyDomainFromUrl(normaliseUrl(cleaned));
    return cleaned.replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim();
  }

  function extractCustomerNameFromHtml(html, url, fileName) {
    const title = cleanTitleForBrandName(extractTitleFromHtml(html));
    if (title) return title;
    const ogSite = extractMetaContent(html, 'property', 'og:site_name');
    if (ogSite) return ogSite;
    const fromDomain = prettifyDomainFromUrl(url);
    if (fromDomain) return fromDomain;
    const fromFile = prettifyFilenameStem(fileName);
    if (fromFile) return fromFile;
    return fromDomain;
  }

  function formatUrlForInput(url) {
    const v = String(url || '').trim();
    if (!v) return '';
    return v.replace(/^https?:\/\//i, '').replace(/\/$/, '');
  }

  function applyDetectedUploadFields(detected) {
    if (!detected) return;
    if (detected.url && urlInput && (!urlInput.value.trim() || autoFilledUrl)) {
      urlInput.value = formatUrlForInput(detected.url);
      autoFilledUrl = true;
    }
    if (detected.customerName && customerNameInput && (!customerNameInput.value.trim() || autoFilledCustomerName)) {
      customerNameInput.value = detected.customerName;
      autoFilledCustomerName = true;
    }
  }

  function buildDetectionStatus(detected) {
    if (!detected) return '';
    const parts = [];
    if (detected.customerName) parts.push('brand: ' + detected.customerName);
    if (detected.url) parts.push('URL: ' + formatUrlForInput(detected.url));
    if (!parts.length) return '';
    return 'Detected ' + parts.join(', ') + ' — click Analyse.';
  }

  async function readZipHtmlEntries(file) {
    const zipLib = await ensureFflate();
    const buffer = await file.arrayBuffer();
    const entries = zipLib.unzipSync(new Uint8Array(buffer));
    const htmlEntries = [];
    Object.keys(entries).forEach(function (name) {
      if (!/\.html?$/i.test(name)) return;
      const norm = posixNormPath(name);
      if (!norm || norm.includes('..')) return;
      const bytes = entries[name];
      if (!bytes || !bytes.length) return;
      htmlEntries.push({
        name: norm,
        content: new TextDecoder('utf-8').decode(bytes),
      });
    });
    return htmlEntries;
  }

  async function detectBrandFromUploadFiles(files) {
    const htmlEntries = [];
    for (let i = 0; i < files.length; i++) {
      const f = files[i];
      if (/\.zip$/i.test(f.name)) {
        try {
          const zipEntries = await readZipHtmlEntries(f);
          htmlEntries.push.apply(htmlEntries, zipEntries);
        } catch (_zipErr) {
          /* fall through to filename heuristics */
        }
      } else if (/\.html?$/i.test(f.name)) {
        try {
          htmlEntries.push({ name: posixNormPath(f.name), content: await readFileAsText(f) });
        } catch (_readErr) { /* ignore */ }
      }
    }

    const primary = pickPrimaryHtmlEntry(htmlEntries);
    let url = '';
    let customerName = '';
    if (primary) {
      url = extractUrlFromHtml(primary.content, primary.name, extractSavedPageUrl(primary.content) || extractUrlFromFilename(primary.name));
      customerName = extractCustomerNameFromHtml(primary.content, url, primary.name);
    }

    if (!url) {
      for (let i = 0; i < files.length; i++) {
        url = extractUrlFromFilename(files[i].name);
        if (url) break;
      }
    }
    if (!customerName) {
      if (url) customerName = prettifyDomainFromUrl(url);
      if (!customerName) {
        for (let j = 0; j < files.length; j++) {
          customerName = prettifyFilenameStem(files[j].name);
          if (customerName) break;
        }
      }
    }

    if (!url && !customerName) return null;
    return { url: url || '', customerName: customerName || '' };
  }

  function isAcceptedUploadFile(file) {
    return /\.(html?|zip)$/i.test(String((file && file.name) || ''));
  }

  function formatUploadFileSize(bytes) {
    const n = Number(bytes) || 0;
    if (n < 1024) return n + ' B';
    if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KB';
    return (n / (1024 * 1024)).toFixed(1) + ' MB';
  }

  function updateOfflineUploadUI() {
    if (!offlineUploadMeta) return;
    if (!pendingUploadFiles.length) {
      offlineUploadMeta.hidden = true;
      if (offlineUploadReady) offlineUploadReady.hidden = true;
      return;
    }
    offlineUploadMeta.hidden = false;
    const names = pendingUploadFiles.map(function (f) { return f.name; });
    if (offlineUploadName) {
      offlineUploadName.textContent = pendingUploadFiles.length === 1
        ? names[0]
        : pendingUploadFiles.length + ' files: ' + names.slice(0, 3).join(', ') + (names.length > 3 ? '…' : '');
    }
    if (offlineUploadSize) {
      const total = pendingUploadFiles.reduce(function (sum, f) { return sum + (f.size || 0); }, 0);
      offlineUploadSize.textContent = formatUploadFileSize(total);
    }
    if (offlineUploadReady) {
      offlineUploadReady.hidden = false;
      offlineUploadReady.innerHTML = uploadOnlyCb && uploadOnlyCb.checked
        ? 'Ready — <strong>Uploaded HTML only</strong> will skip the live crawl. Click <strong>Analyse</strong>.'
        : 'Ready — the <strong>live crawl runs first</strong>; this upload replaces blocked pages. Click <strong>Analyse</strong>.';
    }
  }

  function clearPendingUploadFiles() {
    pendingUploadFiles = [];
    if (offlineDropInput) offlineDropInput.value = '';
    updateOfflineUploadUI();
  }

  function persistUploadMode() {
    const uploadOnly = !!(uploadOnlyCb && uploadOnlyCb.checked);
    try {
      localStorage.setItem(LS_UPLOAD_ONLY, uploadOnly ? '1' : '0');
      localStorage.setItem(LS_UPLOAD_FALLBACK, uploadOnly ? '0' : '1');
    } catch (_e) {}
  }

  function syncUploadModeUI() {
    const uploadOnly = !!(uploadOnlyCb && uploadOnlyCb.checked);
    if (uploadFallbackCb) uploadFallbackCb.checked = !uploadOnly;
    if (urlInput) {
      urlInput.required = !uploadOnly;
      urlInput.setAttribute('aria-required', uploadOnly ? 'false' : 'true');
    }
    updateOfflineUploadUI();
  }

  function acceptUploadFiles(fileList, opts) {
    opts = opts || {};
    const files = Array.from(fileList || []).filter(isAcceptedUploadFile);
    if (!files.length) {
      setStatus('No supported files — use .html, .htm, or .zip.', 'error');
      return false;
    }
    if (files.length > MAX_UPLOAD_FILES) {
      setStatus('Too many files — maximum ' + MAX_UPLOAD_FILES + '.', 'error');
      return false;
    }
    for (let i = 0; i < files.length; i++) {
      if (files[i].size > MAX_UPLOAD_BYTES) {
        setStatus(files[i].name + ' exceeds the 30 MB limit.', 'error');
        return false;
      }
    }
    pendingUploadFiles = files;

    if (opts.fromOfflinePanel) {
      focusOfflinePanel();
      const hasUrl = !!(urlInput && normaliseUrl(urlInput.value));
      if (!hasUrl) {
        if (uploadOnlyCb) {
          uploadOnlyCb.checked = true;
        }
      } else if (!(uploadOnlyCb && uploadOnlyCb.checked) && uploadFallbackCb) {
        uploadFallbackCb.checked = true;
      }
      persistUploadMode();
      syncUploadModeUI();
      applyRunOptionsToUI();
      detectBrandFromUploadFiles(files).then(function (detected) {
        applyDetectedUploadFields(detected);
        const msg = buildDetectionStatus(detected);
        setStatus(msg || 'Upload ready — click Analyse.', 'info');
      }).catch(function () {
        setStatus('Upload ready — click Analyse.', 'info');
      });
    }
    updateOfflineUploadUI();
    return true;
  }

  try {
    if (uploadFallbackCb) uploadFallbackCb.checked = localStorage.getItem(LS_UPLOAD_FALLBACK) !== '0';
    if (uploadOnlyCb) uploadOnlyCb.checked = localStorage.getItem(LS_UPLOAD_ONLY) === '1';
  } catch (_e) {}
  if (uploadFallbackCb) {
    uploadFallbackCb.addEventListener('change', function () {
      if (uploadFallbackCb.checked && uploadOnlyCb) uploadOnlyCb.checked = false;
      persistUploadMode();
      syncUploadModeUI();
      applyRunOptionsToUI();
    });
  }
  if (uploadOnlyCb) {
    uploadOnlyCb.addEventListener('change', function () {
      if (uploadOnlyCb.checked && uploadFallbackCb) uploadFallbackCb.checked = false;
      persistUploadMode();
      syncUploadModeUI();
      applyRunOptionsToUI();
    });
  }
  syncUploadModeUI();

  function readFileAsBase64(file) {
    return new Promise(function (resolve, reject) {
      const reader = new FileReader();
      reader.onload = function () { resolve(String(reader.result || '')); };
      reader.onerror = reject;
      reader.readAsDataURL(file);
    });
  }

  async function buildUploadedHtmlPayload() {
    if (!pendingUploadFiles.length) return null;
    const files = [];
    let zipBase64 = null;
    for (const f of pendingUploadFiles) {
      if (/\.zip$/i.test(f.name)) {
        zipBase64 = await readFileAsBase64(f);
      } else if (/\.html?$/i.test(f.name)) {
        files.push({ name: f.name, contentBase64: await readFileAsBase64(f) });
      }
    }
    return {
      files: files,
      zipBase64: zipBase64,
      useAsFallback: !!(uploadFallbackCb && uploadFallbackCb.checked),
      uploadOnly: !!(uploadOnlyCb && uploadOnlyCb.checked),
    };
  }

  if (offlineUploadClear) {
    offlineUploadClear.addEventListener('click', function (evt) {
      evt.stopPropagation();
      clearPendingUploadFiles();
      setStatus('Upload cleared.', 'info');
    });
  }

  if (offlineDropZone && offlineDropInput) {
    offlineDropZone.addEventListener('click', function () { offlineDropInput.click(); });
    offlineDropZone.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); offlineDropInput.click(); }
    });
    offlineDropInput.addEventListener('change', function () {
      if (offlineDropInput.files && offlineDropInput.files.length) {
        acceptUploadFiles(offlineDropInput.files, { fromOfflinePanel: true });
        offlineDropInput.value = '';
      }
    });
    ['dragenter', 'dragover'].forEach(function (evt) {
      offlineDropZone.addEventListener(evt, function (e) {
        e.preventDefault();
        e.stopPropagation();
        offlineDropZone.classList.add('is-dragover');
      });
    });
    ['dragleave', 'drop'].forEach(function (evt) {
      offlineDropZone.addEventListener(evt, function (e) {
        e.preventDefault();
        e.stopPropagation();
        offlineDropZone.classList.remove('is-dragover');
      });
    });
    offlineDropZone.addEventListener('drop', function (e) {
      if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files.length) {
        acceptUploadFiles(e.dataTransfer.files, { fromOfflinePanel: true });
      }
    });
  }

  if (offlinePanel) {
    function panelHasFileDrag(e) {
      const types = e.dataTransfer && e.dataTransfer.types;
      if (!types) return false;
      return Array.from(types).indexOf('Files') !== -1;
    }

    ['dragenter', 'dragover'].forEach(function (evt) {
      offlinePanel.addEventListener(evt, function (e) {
        if (!panelHasFileDrag(e)) return;
        e.preventDefault();
        e.stopPropagation();
        offlinePanel.classList.add('is-dragover');
        if (!offlinePanel.open) offlinePanel.open = true;
      });
    });
    ['dragleave', 'drop'].forEach(function (evt) {
      offlinePanel.addEventListener(evt, function (e) {
        offlinePanel.classList.remove('is-dragover');
      });
    });
    offlinePanel.addEventListener('drop', function (e) {
      if (offlinePanel.open && offlineDropZone && offlineDropZone.contains(e.target)) return;
      if (!e.dataTransfer || !e.dataTransfer.files || !e.dataTransfer.files.length) return;
      e.preventDefault();
      e.stopPropagation();
      if (!offlinePanel.open) offlinePanel.open = true;
      acceptUploadFiles(e.dataTransfer.files, { fromOfflinePanel: true });
    });
  }

  const downloadBriefBtn = document.getElementById('brandScraperDownloadBrief');
  const downloadChecklistBtn = document.getElementById('brandScraperDownloadChecklist');

  function expandOfflinePanel() {
    if (offlinePanel && offlinePanel.tagName === 'DETAILS') {
      offlinePanel.open = true;
    }
  }

  function focusOfflinePanel() {
    expandOfflinePanel();
    if (offlinePanel) {
      offlinePanel.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  }

  function collectBriefOpts() {
    return {
      url: urlInput && urlInput.value,
      customerName: customerNameInput && customerNameInput.value,
      businessType: btypeSel && btypeSel.value,
      country: countrySel && countrySel.value,
      pages: pagesInput && pagesInput.value,
      includeAnalysis: !!runOptions.analysis,
      includePersonas: !!runOptions.personas,
      includeCampaigns: !!runOptions.campaigns,
      includeSegments: !!runOptions.segments,
      includeStakeholders: !!runOptions.stakeholders,
      includeTagAudit: !!runOptions.tagAudit,
      includeLlmDemoConfig: !!runOptions.llmDemoConfig,
      includeDemoWebsite: !!runOptions.demoWebsite,
    };
  }

  function downloadBrief(kind) {
    var brief = window.AepBrandScraperBrief;
    if (!brief) {
      setStatus('Brief generator failed to load — refresh the page.', 'error');
      return;
    }
    var opts = collectBriefOpts();
    var content = kind === 'checklist'
      ? brief.generateAssetChecklist(opts)
      : brief.generateScrapeBrief(opts);
    var filename = kind === 'checklist'
      ? brief.checklistFilename(opts)
      : brief.briefFilename(opts);
    brief.downloadMarkdown(filename, content);
    setStatus(
      kind === 'checklist'
        ? 'Asset checklist downloaded — collect pages and assets, zip, then drop below.'
        : 'Scrape brief downloaded — run the LLM prompt in an external tool, zip the result, then drop below.',
      'info'
    );
    focusOfflinePanel();
  }

  if (downloadBriefBtn) {
    downloadBriefBtn.addEventListener('click', function () { downloadBrief('brief'); });
  }
  if (downloadChecklistBtn) {
    downloadChecklistBtn.addEventListener('click', function () { downloadBrief('checklist'); });
  }

  try {
    const stored = localStorage.getItem(LS_CRAWLER);
    if (crawlerJsCb && stored === 'js') crawlerJsCb.checked = true;
  } catch (_e) {}
  if (crawlerJsCb) {
    crawlerJsCb.addEventListener('change', () => {
      try { localStorage.setItem(LS_CRAWLER, crawlerJsCb.checked ? 'js' : 'fetch'); } catch (_e) {}
      applyRunOptionsToUI();
    });
  }

  function syncRegenerateDemoOption() {
    const demoCb = optionsMenu && optionsMenu.querySelector('input[data-run-option="demoWebsite"]');
    const show = !!(demoCb && demoCb.checked);
    if (regenerateDemoRow) regenerateDemoRow.hidden = !show;
    if (!show && regenerateDemoCb) regenerateDemoCb.checked = false;
  }

  function applyRunOptionsToUI() {
    if (!optionsMenu) return;
    const checks = optionsMenu.querySelectorAll('input[data-run-option]');
    let on = 0;
    checks.forEach(cb => {
      const key = cb.getAttribute('data-run-option');
      cb.checked = !!runOptions[key];
      if (runOptions[key]) on++;
    });
    if (crawlerJsCb && crawlerJsCb.checked) on++;
    if (regenerateDemoCb && regenerateDemoCb.checked) on++;
    syncRegenerateDemoOption();
    if (optionsCountEl) optionsCountEl.textContent = on + '/' + RUN_OPTIONS_MENU_TOTAL;
    if (optionsBtn) optionsBtn.classList.toggle('is-reduced', on < RUN_OPTIONS_MENU_TOTAL);
  }

  if (regenerateDemoCb) {
    regenerateDemoCb.addEventListener('change', () => applyRunOptionsToUI());
  }

  if (optionsMenu) {
    optionsMenu.addEventListener('change', (evt) => {
      const cb = evt.target.closest('input[data-run-option]');
      if (!cb) return;
      const key = cb.getAttribute('data-run-option');
      runOptions[key] = cb.checked;
      saveRunOptions(runOptions);
      applyRunOptionsToUI();
    });
  }
  if (optionsBtn) {
    optionsBtn.addEventListener('click', (evt) => {
      evt.stopPropagation();
      const open = !optionsMenu.hidden;
      optionsMenu.hidden = open;
      optionsBtn.setAttribute('aria-expanded', open ? 'false' : 'true');
    });
  }
  document.addEventListener('click', (evt) => {
    if (!optionsMenu || optionsMenu.hidden) return;
    if (optionsMenu.contains(evt.target) || (optionsBtn && optionsBtn.contains(evt.target))) return;
    optionsMenu.hidden = true;
    if (optionsBtn) optionsBtn.setAttribute('aria-expanded', 'false');
  });

  applyRunOptionsToUI();

  const LS_COUNTRY_PREFIX = 'aepBrandScraperCountry_';
  function countryKey(scope) {
    var s = scope || getScope();
    var id = s && s.scopeId ? s.scopeId : 'default';
    var kind = s && s.scopeType ? s.scopeType : 'sandbox';
    return LS_COUNTRY_PREFIX + kind + '_' + id;
  }

  function applyStoredCountry() {
    if (!countrySel) return;
    const scope = getScope();
    let stored = null;
    try { stored = localStorage.getItem(countryKey(scope)); } catch (_e) { /* ignore */ }
    if (!stored) return;
    // Only set if the option actually exists in the dropdown.
    const has = Array.from(countrySel.options).some(o => o.value === stored);
    if (has) countrySel.value = stored;
  }

  if (countrySel) {
    countrySel.addEventListener('change', () => {
      const scope = getScope();
      if (!scope.scopeId) return;
      try { localStorage.setItem(countryKey(scope), countrySel.value); } catch (_e) { /* ignore */ }
    });
  }

  function withScopeQuery(path, extraParams) {
    const scope = getScope();
    const parts = [];
    if (scope.scopeType === 'workspace') {
      if (scope.scopeId) {
        parts.push('scopeType=workspace');
        parts.push('scopeId=' + encodeURIComponent(scope.scopeId));
      }
    } else if (scope.scopeId) {
      parts.push('sandbox=' + encodeURIComponent(scope.scopeId));
    }
    if (extraParams && typeof extraParams === 'object') {
      Object.keys(extraParams).forEach(function (k) {
        const v = extraParams[k];
        if (v == null || v === '') return;
        parts.push(encodeURIComponent(k) + '=' + encodeURIComponent(String(v)));
      });
    }
    if (!parts.length) return path;
    return path + (path.indexOf('?') >= 0 ? '&' : '?') + parts.join('&');
  }

  async function getScopeAuthHeaders() {
    var scope = getScope();
    if (scope.scopeType !== 'workspace') return {};
    try {
      if (window.AepLabSandboxSync && typeof window.AepLabSandboxSync.getAuthHeaders === 'function') {
        return await window.AepLabSandboxSync.getAuthHeaders();
      }
    } catch (_e) {}
    return {};
  }

  async function scopedFetch(path, opts) {
    var init = Object.assign({}, opts || {});
    var headers = Object.assign({}, (init && init.headers) || {});
    var authHeaders = await getScopeAuthHeaders();
    init.headers = Object.assign(headers, authHeaders || {});
    return fetch(withScopeQuery(path), init);
  }

  // ---------- Progress bar (client-side elapsed-time estimate) ----------
  const progressEl = document.getElementById('brandScraperProgress');
  const progressFillEl = document.getElementById('brandScraperProgressFill');
  const progressPhaseEl = document.getElementById('brandScraperProgressPhase');
  const progressElapsedEl = document.getElementById('brandScraperProgressElapsed');
  const progressEtaEl = document.getElementById('brandScraperProgressEta');
  const dockRootEl = document.getElementById('brandScraperProgressDock');
  const dockCardEl = document.getElementById('brandScraperProgressDockCard');
  const dockFillEl = document.getElementById('brandScraperProgressDockFill');
  const dockPhaseEl = document.getElementById('brandScraperProgressDockPhase');
  const dockElapsedEl = document.getElementById('brandScraperProgressDockElapsed');
  const dockEtaEl = document.getElementById('brandScraperProgressDockEta');

  let progressHandle = null;
  /** When true, bottom dock mirrors Analyse progress; classify/export keep in-card only. */
  let progressBottomDockEnabled = false;
  /** Total wall clock — warn before server stale job cleanup (45m), but well above normal crawl+LLM. */
  const RUN_STALE_WARN_MS = 12 * 60 * 1000;
  /** If index `updatedAt` stalls this long while crawl still running, worker likely died. */
  const RUN_STALE_NO_SERVER_UPDATE_MS = 4 * 60 * 1000;
  /** Reassure during long fetch/JS crawl before first checkpoint. */
  const RUN_LONG_CRAWL_HINT_MS = 3 * 60 * 1000;
  /** Demo / upload build can run several minutes; warn if index stops advancing. */
  const RUN_DEMO_SLOW_MS = 3 * 60 * 1000;
  const RUN_DEMO_STUCK_MS = 8 * 60 * 1000;
  /** Cloud Function analyse timeout is 60m — no heartbeat past this means the worker is gone. */
  const RUN_WORKER_DEAD_MS = 62 * 60 * 1000;

  function scrapeRunAgeMs(row) {
    const started = effectiveRunStartedMs(row);
    return started != null ? Math.max(0, Date.now() - started) : null;
  }

  function scrapeLastServerUpdateMs(row) {
    const updated = parseTimestampMs(row && row.updatedAt);
    return updated != null ? Math.max(0, Date.now() - updated) : null;
  }

  function staleThresholdMsForRow(row) {
    const phase = String((row && row.buildPhase) || '');
    if (phase === 'demo') return RUN_DEMO_STUCK_MS;
    if (phase === 'persist' || phase === 'competitor') return 6 * 60 * 1000;
    if (row && row.scrapeStatus === 'running') return RUN_STALE_NO_SERVER_UPDATE_MS;
    return 5 * 60 * 1000;
  }

  function cardActivityState(row, activeRow) {
    if (!activeRow || !row) return { kind: 'idle' };
    const noUpdateMs = scrapeLastServerUpdateMs(row);
    const runAgeMs = scrapeRunAgeMs(row);
    const thresholdMs = staleThresholdMsForRow(row);
    const phase = String(row.buildPhase || row.scrapeStatus || 'running');
    if (noUpdateMs != null && noUpdateMs >= RUN_WORKER_DEAD_MS) {
      return {
        kind: 'stuck',
        noUpdateMs,
        runAgeMs,
        label: 'Likely stuck',
        message: 'No server activity for ' + fmtDuration(noUpdateMs) + ' during “' + phase + '”. The worker probably timed out or crashed (60 minute Cloud Function limit). Use <strong>Cancel</strong>, then re-run — or wait for automatic cleanup.',
      };
    }
    if (noUpdateMs != null && noUpdateMs >= thresholdMs) {
      return {
        kind: 'slow',
        noUpdateMs,
        runAgeMs,
        label: 'May be stuck',
        message: 'No server updates for ' + fmtDuration(noUpdateMs) + ' at step “' + phase + '”. Large save-page ZIP demos can take 5–10 minutes; if nothing changes soon, use <strong>Cancel</strong> and retry.',
      };
    }
    if (runAgeMs != null && runAgeMs >= RUN_STALE_WARN_MS) {
      return {
        kind: 'slow',
        noUpdateMs,
        runAgeMs,
        label: 'Long run',
        message: 'This run has been active for ' + fmtDuration(runAgeMs) + '. The card refreshes every few seconds — watch “last server update” below.',
      };
    }
    return {
      kind: 'live',
      noUpdateMs,
      runAgeMs,
      label: 'Live',
      message: '',
    };
  }

  function runPillLabel(row, activeRow, runState) {
    const phase = String((row && row.buildPhase) || '');
    if (phase === 'cancelled' || runState === 'failed') {
      return { text: 'Cancelled', title: (row && row.scrapeError) || 'Run cancelled' };
    }
    if (runState === 'running') return { text: 'Running…', title: 'Crawler in progress' };
    if (runState === 'crawl_complete') return { text: 'Analyzing…', title: 'Crawl saved; LLM analysis in progress' };
    if (activeRow && phase === 'demo') return { text: 'Building demo…', title: row.buildPhaseDetail || 'Building Profile Viewer site clone' };
    if (activeRow && phase === 'competitor') return { text: 'Competitor analysis…', title: row.buildPhaseDetail || 'Competitor analysis' };
    if (activeRow && phase === 'persist') return { text: 'Saving…', title: row.buildPhaseDetail || 'Saving final scrape record' };
    if (activeRow && runState === 'complete') return { text: 'Finalising…', title: 'Saving merged results' };
    return null;
  }

  function parseTimestampMs(v) {
    if (!v) return null;
    if (typeof v === 'number' && Number.isFinite(v)) return v;
    if (typeof v === 'string') {
      const d = Date.parse(v);
      return Number.isFinite(d) ? d : null;
    }
    if (typeof v === 'object') {
      if (typeof v.toMillis === 'function') return v.toMillis();
      if (typeof v.toDate === 'function') {
        const dt = v.toDate();
        return Number.isFinite(dt && dt.getTime && dt.getTime()) ? dt.getTime() : null;
      }
      // Firestore / protobuf timestamp object shapes
      const rawSec = (v._seconds != null ? v._seconds : (v.seconds != null ? v.seconds : v.sec));
      const rawNsec = (v._nanoseconds != null ? v._nanoseconds : (v.nanoseconds != null ? v.nanoseconds : v.nanos));
      const sec = Number(typeof rawSec === 'object' && rawSec && rawSec.low != null ? rawSec.low : rawSec);
      const nsec = Number(typeof rawNsec === 'object' && rawNsec && rawNsec.low != null ? rawNsec.low : rawNsec);
      if (Number.isFinite(sec)) return sec * 1000 + (Number.isFinite(nsec) ? Math.floor(nsec / 1e6) : 0);
      // Some SDK payloads serialize as {_date: "..."} or {iso: "..."} wrappers.
      if (typeof v._date === 'string') {
        const d = Date.parse(v._date);
        if (Number.isFinite(d)) return d;
      }
      if (typeof v.iso === 'string') {
        const d = Date.parse(v.iso);
        if (Number.isFinite(d)) return d;
      }
    }
    return null;
  }

  /** Prefer runStartedAt; demo build uses buildPhaseStartedAt after analysis checkpoint. */
  function effectiveRunStartedMs(row) {
    if (!row || typeof row !== 'object') return null;
    const phase = String(row.buildPhase || '');
    if (phase === 'demo' || phase === 'prep') {
      const demoStarted = parseTimestampMs(row.demoBuildStartedAt)
        || parseTimestampMs(row.buildPhaseStartedAt);
      if (demoStarted != null) return demoStarted;
    }
    const runStarted = parseTimestampMs(row.runStartedAt);
    const updated = parseTimestampMs(row.updatedAt);
    const created = parseTimestampMs(row.createdAt);
    const st = String(row.scrapeStatus || '');
    if (st === 'running' || st === 'crawl_complete') {
      if (runStarted == null && updated != null) return updated;
      if (runStarted != null && updated != null && updated > runStarted + 120000) return updated;
    }
    return runStarted ?? created;
  }

  function rowIndicatesActiveScrape(row) {
    if (!row || typeof row !== 'object') return false;
    const st = row.scrapeStatus;
    const phase = row.buildPhase != null ? String(row.buildPhase) : '';
    if (phase === 'cancelled') return false;
    if (st === 'failed') return false;
    if (st === 'running' || st === 'crawl_complete') return true;
    if (row.demoGenerationStatus === 'queued') return true;
    if (st === 'complete') {
      if (row.analysisPending === true) return true;
      if (row.buildPhase && row.buildPhase !== 'complete') return true;
    }
    return false;
  }

  function cardProgressPercent(row) {
    if (!row || typeof row !== 'object') return 0;
    const st = String(row.scrapeStatus || '');
    const phase = String(row.buildPhase || '');
    if (st === 'failed') return 100;
    if (!rowIndicatesActiveScrape(row)) return 100;
    if (st === 'running' && !phase) return 12;
    if (phase === 'crawl') return 32;
    if (phase === 'brand') return 52;
    if (phase === 'audiences') return 68;
    if (phase === 'segments') return 78;
    if (phase === 'prep') return 82;
    if (phase === 'competitor') return 86;
    if (phase === 'demo') return 92;
    if (phase === 'persist') return 97;
    if (st === 'crawl_complete') return 94;
    return 96;
  }

  function cardProgressLabel(row) {
    if (!row || typeof row !== 'object') return '';
    const st = String(row.scrapeStatus || '');
    const phase = String(row.buildPhase || '');
    const detail = row.buildPhaseDetail ? String(row.buildPhaseDetail) : '';
    if (st === 'failed') return 'Failed';
    if (!rowIndicatesActiveScrape(row)) return 'Complete';
    if (st === 'running' && !phase) return 'Crawling pages';
    if (phase === 'crawl') return 'Building brand guidelines';
    if (phase === 'brand') return 'Generating audiences';
    if (phase === 'audiences') return detail || 'Generating audiences';
    if (phase === 'segments') return detail || 'Finishing analysis prep';
    if (phase === 'prep') return detail || 'Analysis complete — starting demo build';
    if (phase === 'competitor') return detail || 'Competitor analysis';
    if (phase === 'demo') return detail || 'Building demo website';
    if (phase === 'persist') return detail || 'Saving scrape';
    if (st === 'crawl_complete') return 'Finalizing';
    return 'Running';
  }

  function detailIndicatesInProgress(data) {
    if (!data || typeof data !== 'object') return false;
    const st = data.scrapeStatus;
    if (st === 'running' || st === 'crawl_complete') return true;
    if (st === 'complete') {
      if (data.analysisPending === true) return true;
      if (data.buildPhase && data.buildPhase !== 'complete') return true;
    }
    return false;
  }

  /** Full GET payload is safe to treat as finished for progress + “Done” UI. */
  function isFullDetailReadyForDone(d) {
    if (!d || d.scrapeStatus !== 'complete') return false;
    if (d.analysisPending === true) return false;
    if (d.buildPhase && d.buildPhase !== 'complete') return false;
    const crawl = d.crawl || d.crawlSummary;
    if (!crawl || typeof crawl.pagesScraped !== 'number') return false;
    return true;
  }

  function setBottomDockVisible(visible) {
    if (!dockRootEl) return;
    dockRootEl.hidden = !visible;
    dockRootEl.setAttribute('aria-busy', visible ? 'true' : 'false');
    try {
      document.body.classList.toggle('brand-scraper-dock-on', !!visible);
    } catch (_e) { /* ignore */ }
  }

  function setProgressPhaseBoth(text) {
    if (progressPhaseEl) progressPhaseEl.textContent = text;
    if (progressBottomDockEnabled && dockPhaseEl) dockPhaseEl.textContent = text;
  }

  function applyProgressWidthsPct(pctStr) {
    if (progressFillEl) progressFillEl.style.width = pctStr;
    if (progressBottomDockEnabled && dockFillEl) dockFillEl.style.width = pctStr;
  }

  function applyProgressElapsedEta(elapsedStr, etaStr) {
    if (progressElapsedEl) progressElapsedEl.textContent = elapsedStr;
    if (progressEtaEl) progressEtaEl.textContent = etaStr;
    if (progressBottomDockEnabled && dockElapsedEl) dockElapsedEl.textContent = elapsedStr;
    if (progressBottomDockEnabled && dockEtaEl) dockEtaEl.textContent = etaStr;
  }

  function fmtSeconds(ms) {
    const s = Math.max(0, Math.round(ms / 1000));
    if (s < 60) return s + 's';
    return Math.floor(s / 60) + 'm ' + (s % 60) + 's';
  }

  function estimateAnalyzeDurationMs(opts) {
    // Server runs phases sequentially: brand → audiences → segments → (competitor if demo) → demo → persist.
    let crawl = opts.crawler === 'js' ? 18 : 6;
    const inc = opts.include || {};
    if (inc.tagAudit !== false && opts.crawler === 'js') crawl += 3;
    const brandWall = inc.analysis !== false ? 35 : 0;
    const trio = [inc.personas, inc.campaigns, inc.stakeholders].filter(Boolean).length;
    const trioWall = trio === 0 ? 0 : 32 + (trio - 1) * 2;
    const segmentsWall = inc.segments ? 28 : 8;
    const industryWall = inc.analysis !== false ? 4 : 0;
    const competitorWall = inc.llmDemoConfig !== false ? 90 : 0;
    const demoWall = inc.demoWebsite ? (opts.hasUpload ? 300 : 120) : 0;
    const orderWall = inc.demoWebsite && inc.llmDemoConfig !== false
      ? competitorWall + demoWall
      : demoWall + competitorWall;
    return (crawl + brandWall + trioWall + segmentsWall + industryWall + orderWall) * 1000;
  }

  function startProgress(totalMs, phases, startOpts) {
    startOpts = startOpts || {};
    if (progressHandle) { clearInterval(progressHandle); progressHandle = null; }
    progressBottomDockEnabled = !!startOpts.bottomDock;
    if (progressBottomDockEnabled) {
      setBottomDockVisible(true);
      if (dockCardEl) dockCardEl.classList.remove('is-done');
    } else {
      setBottomDockVisible(false);
    }
    if (!progressEl) return;
    progressEl.hidden = false;
    progressEl.classList.remove('is-done');
    applyProgressWidthsPct('0%');
    applyProgressElapsedEta('0s', fmtSeconds(totalMs));

    const started = Date.now();
    const rotationMs = Math.max(2500, Math.floor(totalMs / (phases.length || 1)));
    setProgressPhaseBoth(phases[0] || 'Working…');

    progressHandle = setInterval(() => {
      const elapsed = Date.now() - started;
      // Smooth asymptotic curve — linear to 80%, then slows to avoid hitting 100% early.
      const linearFrac = Math.min(0.8, elapsed / totalMs * 0.85);
      const remaining = 1 - linearFrac;
      const overrun = Math.max(0, elapsed - totalMs * 0.85);
      const slow = remaining * (1 - Math.exp(-overrun / (totalMs || 1)));
      const pct = Math.min(0.95, linearFrac + slow) * 100;
      applyProgressWidthsPct(pct.toFixed(1) + '%');
      applyProgressElapsedEta(fmtSeconds(elapsed), fmtSeconds(totalMs));
      const phaseIdx = Math.min(phases.length - 1, Math.floor(elapsed / rotationMs));
      if (phases[phaseIdx]) setProgressPhaseBoth(phases[phaseIdx]);
    }, 250);
  }

  function stopProgress({ success } = {}) {
    if (progressHandle) { clearInterval(progressHandle); progressHandle = null; }
    if (!progressEl) return;
    if (success) {
      applyProgressWidthsPct('100%');
      progressEl.classList.add('is-done');
      if (progressBottomDockEnabled && dockCardEl) dockCardEl.classList.add('is-done');
      setProgressPhaseBoth('Done');
      setTimeout(() => {
        progressEl.hidden = true;
        if (progressBottomDockEnabled) setBottomDockVisible(false);
        progressBottomDockEnabled = false;
      }, 900);
    } else {
      progressEl.hidden = true;
      if (progressBottomDockEnabled) setBottomDockVisible(false);
      progressBottomDockEnabled = false;
    }
  }

  /**
   * After Firestore index says complete, wait until GET returns a fully merged record
   * before showing terminal “Done” (avoids race where list is ahead of GCS hydrate).
   */
  function finishAnalyzeWithDetail(scrapeId, scopeLabel, onDone) {
    const sid = String(scrapeId || '').trim();
    const label = String(scopeLabel || '').trim();
    let attempt = 0;
    const maxAttempts = 14;
    analyzeAwaitingDetailHydrate = true;

    function done(ok) {
      analyzeAwaitingDetailHydrate = false;
      if (onDone) onDone(ok);
    }

    function runFetch() {
      scopedFetch('/api/brand-scraper/scrapes/' + encodeURIComponent(sid))
        .then(function (r) { return r.json().then(function (j) { return { r: r, j: j }; }); })
        .then(function (o) {
          if (!o.r.ok) {
            setStatus('Could not load finished scrape: ' + (o.j.error || o.r.statusText), 'error');
            stopProgress();
            done(false);
            return;
          }
          if (isFullDetailReadyForDone(o.j)) {
            renderResults(Object.assign({}, o.j, { crawl: o.j.crawlSummary }));
            setStatus('Done — crawled ' + (o.j.crawlSummary && o.j.crawlSummary.pagesScraped) + ' pages. Saved in ' + (label || 'selected scope') + '.', 'info');
            stopProgress({ success: true });
            loadHistory();
            if (o.j.demoWebsite && (o.j.demoWebsite.path || o.j.demoWebsite.profileViewerDemoHref)) {
              notifyBrandScraperDemoNavChanged();
            }
            done(true);
            return;
          }
          attempt += 1;
          if (attempt < maxAttempts) {
            setProgressPhaseBoth('Finalising…');
            setTimeout(runFetch, 1100);
          } else {
            renderResults(Object.assign({}, o.j, { crawl: o.j.crawlSummary }));
            setStatus('Scrape finished; the server is still merging some fields. Refresh the history list if sections look incomplete.', 'info');
            stopProgress({ success: true });
            loadHistory();
            done(true);
          }
        })
        .catch(function (e) {
          setStatus('Network error loading result: ' + (e && e.message || e), 'error');
          stopProgress();
          done(false);
        });
    }

    setProgressPhaseBoth('Finalising…');
    runFetch();
  }

  // Retry on Cloud Run cold-start 401/403 and transient 5xx. Short backoff
  // because 403-on-cold-start usually clears within 1-3 seconds.
  function isTransientStatus(s) {
    return s === 401 || s === 403 || s === 408 || s === 425 || s === 429 || (s >= 500 && s < 600);
  }
  async function fetchWithRetry(url, options, { retries = 2, backoffMs = 1500, onRetry } = {}) {
    let lastErr;
    for (let attempt = 0; attempt <= retries; attempt++) {
      try {
        const resp = await fetch(url, options);
        if (isTransientStatus(resp.status) && attempt < retries) {
          if (onRetry) onRetry(attempt + 1, resp.status);
          await new Promise(r => setTimeout(r, backoffMs * (attempt + 1)));
          continue;
        }
        return resp;
      } catch (e) {
        lastErr = e;
        if (attempt < retries) {
          if (onRetry) onRetry(attempt + 1, 'network');
          await new Promise(r => setTimeout(r, backoffMs * (attempt + 1)));
          continue;
        }
        throw e;
      }
    }
    if (lastErr) throw lastErr;
  }

  function setStatus(message, kind) {
    if (!message) {
      statusEl.hidden = true;
      statusEl.textContent = '';
      statusEl.removeAttribute('data-kind');
      return;
    }
    statusEl.hidden = false;
    statusEl.textContent = message;
    if (kind) statusEl.setAttribute('data-kind', kind);
    else statusEl.removeAttribute('data-kind');
  }

  function normaliseUrl(raw) {
    const v = (raw || '').trim();
    if (!v) return '';
    return /^https?:\/\//i.test(v) ? v : 'https://' + v;
  }

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function decodeHtmlEntities(s) {
    return String(s || '')
      .replace(/&amp;/g, '&')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'");
  }

  function displayCustomerName(data) {
    if (data && data.customerName) return decodeHtmlEntities(String(data.customerName).trim());
    const bn = decodeHtmlEntities(String((data && data.brandName) || '').trim());
    if (bn && bn.length <= 48 && !/[|]/.test(bn)) return bn;
    try {
      const host = new URL(data.baseUrl || data.url).hostname.replace(/^www\./, '');
      const parts = host.split('.');
      const part = parts.length > 2 ? parts[parts.length - 2] : parts[0];
      if (!part) return bn;
      return part.charAt(0).toUpperCase() + part.slice(1);
    } catch (_e) {
      return bn;
    }
  }

  function resolveCustomerLogo(data) {
    if (!data) return null;
    if (data.customerLogo) return data.customerLogo;
    var crawl = data.crawl || data.crawlSummary;
    var assets = crawl && crawl.assets;
    return (assets && assets.customerLogo) || null;
  }

  function customerLogoSrc(data) {
    if (!data) return '';
    var logo = resolveCustomerLogo(data);
    if (logo && (logo.thumbnailUrl || logo.url)) {
      return logo.thumbnailUrl || logo.url;
    }
    if (data.customerLogoUrl) return data.customerLogoUrl;
    return '';
  }

  function renderCustomerLogoHtml(data, className) {
    var src = customerLogoSrc(data);
    if (!src) return '';
    return '<img class="' + esc(className || 'brand-scraper-customer-logo') + '" src="' + esc(src) + '" alt="" loading="lazy" referrerpolicy="no-referrer" />';
  }

  function tagAuditVendorTags(v) {
    if (!v || typeof v !== 'object') return [];
    return Object.keys(v).filter(function (k) { return v[k]; }).sort();
  }

  function renderTagAuditPageDetails(ta) {
    if (!ta) {
      return '<div class="brand-scraper-tag-page-details"><p class="brand-scraper-result-muted">No tag audit for this page.</p></div>';
    }
    var blocks = [];
    if (ta.depthNote) {
      blocks.push('<p class="brand-scraper-result-muted"><strong>Coverage</strong> · ' + esc(ta.depthNote) + '</p>');
    }
    var vtags = tagAuditVendorTags(ta.vendors);
    if (vtags.length) {
      blocks.push('<p class="brand-scraper-result-muted"><strong>Vendors</strong></p><p class="brand-scraper-tag-chips">' +
        vtags.map(function (t) { return '<span class="brand-scraper-chip brand-scraper-chip--tag">' + esc(t) + '</span>'; }).join(' ') + '</p>');
    }
    var arch = ta.architecture;
    if (arch && ((arch.gtmContainerIds && arch.gtmContainerIds.length) || (arch.adobeLaunchScriptHints && arch.adobeLaunchScriptHints.length))) {
      var archBits = [];
      if (arch.gtmContainerIds && arch.gtmContainerIds.length) {
        archBits.push('GTM ' + arch.gtmContainerIds.map(function (id) { return esc(id); }).join(', '));
      }
      if (arch.adobeLaunchScriptHints && arch.adobeLaunchScriptHints.length) {
        archBits.push('Launch hints: ' + arch.adobeLaunchScriptHints.map(function (h) { return esc(h); }).join('; '));
      }
      blocks.push('<p class="brand-scraper-result-muted"><strong>Architecture</strong> · ' + archBits.join(' · ') + '</p>');
    }
    if (ta.dataLayer && (ta.dataLayer.present || ta.dataLayer.length != null)) {
      var dlMeta = 'length ' + esc(String(ta.dataLayer.length != null ? ta.dataLayer.length : '—'));
      if (ta.dataLayer.pushCount != null) dlMeta += ' · pushes ' + esc(String(ta.dataLayer.pushCount));
      blocks.push('<p class="brand-scraper-result-muted"><strong>Data layer</strong> · ' + dlMeta + '</p>');
      if (ta.dataLayer.recentEntries && ta.dataLayer.recentEntries.length) {
        blocks.push('<pre class="brand-scraper-tag-pre">' + esc(JSON.stringify(ta.dataLayer.recentEntries)) + '</pre>');
      }
    }
    if (ta.adobeSatellite && ta.adobeSatellite.present) {
      blocks.push('<p class="brand-scraper-result-muted"><strong>Adobe _satellite</strong> · ' + esc(ta.adobeSatellite.buildInfo || '—') + '</p>');
    }
    if (ta.alloy && ta.alloy.detected) {
      blocks.push('<p class="brand-scraper-result-muted"><strong>Adobe Alloy</strong> · ' + esc(ta.alloy.version || '') + '</p>');
    }
    if (ta.navigationTiming) {
      blocks.push('<p class="brand-scraper-result-muted"><strong>Navigation timing</strong> (ms)</p><pre class="brand-scraper-tag-pre">' +
        esc(JSON.stringify(ta.navigationTiming)) + '</pre>');
    }
    if (ta.networkBeaconSummary && typeof ta.networkBeaconSummary === 'object') {
      var bs = ta.networkBeaconSummary;
      var topIds = Object.keys(bs.countsByVendorId || {}).sort(function (a, b) {
        return (bs.countsByVendorId[b] || 0) - (bs.countsByVendorId[a] || 0);
      }).slice(0, 14);
      var fb = bs.firstAnalyticsCollectorHit;
      var countsLine = topIds.map(function (id) { return '<code>' + esc(id) + '</code> × ' + esc(String(bs.countsByVendorId[id])); }).join(', ');
      var netMeta = 'Failed tag-related HTTP: ' + esc(String(bs.failedBeaconRequests || 0));
      if (fb && fb.vendorId) {
        netMeta += ' · first strict collector <code>' + esc(fb.vendorId) + '</code> at seq ' + esc(String(fb.sequenceIndex != null ? fb.sequenceIndex : '—'));
      }
      blocks.push('<p class="brand-scraper-result-muted"><strong>Network (aggregates)</strong> · ' + netMeta + '</p>');
      if (countsLine) blocks.push('<p class="brand-scraper-result-muted">' + countsLine + '</p>');
    }
    if (ta.consentOrderHint && ta.consentOrderHint.state) {
      var st = ta.consentOrderHint.state;
      var cls = st === 'analytics_before_cmp' ? 'brand-scraper-result-warn' : 'brand-scraper-result-muted';
      blocks.push('<p class="' + cls + '"><strong>Consent order (heuristic)</strong> · <code>' + esc(st) + '</code> — ' + esc(ta.consentOrderHint.note || '') + '</p>');
    }
    if (ta.duplicateCollectors && ta.duplicateCollectors.length) {
      blocks.push('<p class="brand-scraper-result-warn"><strong>Possible duplicate collectors</strong></p><ul class="brand-scraper-tag-list">' +
        ta.duplicateCollectors.map(function (d) {
          return '<li><code>' + esc(d.key) + '</code> × ' + esc(String(d.count)) + '</li>';
        }).join('') + '</ul>');
    }
    if (ta.slowThirdPartyScripts && ta.slowThirdPartyScripts.length) {
      blocks.push('<p class="brand-scraper-result-muted"><strong>Slow third-party scripts</strong></p><ul class="brand-scraper-tag-list">' +
        ta.slowThirdPartyScripts.map(function (s) {
          return '<li>' + esc(String(s.durationMs)) + ' ms · <code>' + esc(s.url) + '</code></li>';
        }).join('') + '</ul>');
    }
    if (ta.networkSample && ta.networkSample.length) {
      var nr = ta.networkSample.map(function (r) {
        return '<tr><td class="brand-scraper-num">' + esc(String(r.sequenceIndex != null ? r.sequenceIndex : '')) + '</td>' +
          '<td class="brand-scraper-num">' + esc(String(r.status)) + '</td>' +
          '<td><code>' + esc(r.resourceType || '') + '</code></td>' +
          '<td><code>' + esc(r.vendorId || '—') + '</code></td>' +
          '<td class="brand-scraper-tag-url"><code>' + esc(r.url) + '</code></td></tr>';
      }).join('');
      blocks.push('<p class="brand-scraper-result-muted"><strong>Network sample</strong> (capture order)</p>' +
        '<table class="brand-scraper-table brand-scraper-table--compact"><thead><tr><th>#</th><th>HTTP</th><th>Type</th><th>Vendor</th><th>URL</th></tr></thead><tbody>' +
        nr + '</tbody></table>');
    }
    if (ta.consoleErrors && ta.consoleErrors.length) {
      blocks.push('<p class="brand-scraper-result-warn"><strong>Console errors</strong></p><ul class="brand-scraper-tag-list">' +
        ta.consoleErrors.map(function (e) {
          return '<li><code>' + esc(e.text || '') + '</code></li>';
        }).join('') + '</ul>');
    }
    return '<div class="brand-scraper-tag-page-details">' + blocks.join('') + '</div>';
  }

  function fmtDate(iso) {
    if (!iso) return '';
    const ms = parseTimestampMs(iso);
    if (ms == null) return '';
    const d = new Date(ms);
    if (isNaN(d)) return '';
    return d.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  }

  function fmtDuration(ms) {
    const s = Math.max(0, Math.round((Number(ms) || 0) / 1000));
    if (s < 60) return s + 's';
    const mins = Math.floor(s / 60);
    const rem = s % 60;
    if (mins < 60) return mins + 'm' + (rem ? ' ' + rem + 's' : '');
    const hrs = Math.floor(mins / 60);
    const m = mins % 60;
    return hrs + 'h' + (m ? ' ' + m + 'm' : '');
  }

  function renderList(items, fmt) {
    if (!Array.isArray(items) || !items.length) return '<p class="brand-scraper-result-muted">Not provided.</p>';
    return '<ul class="brand-scraper-result-list">' + items.map(fmt).join('') + '</ul>';
  }

  function renderAnalysis(a, opts) {
    opts = opts || {};
    if (!a) return '';
    if (a.skipped) {
      return '<p class="brand-scraper-result-muted">LLM analysis skipped: ' + esc(a.reason || 'no key') + '.</p>';
    }
    if (a.error) {
      return '<p class="brand-scraper-result-muted">LLM returned invalid JSON: ' + esc(a.error) + '</p>'
        + (a.raw ? '<pre class="brand-scraper-pre">' + esc(a.raw) + '</pre>' : '');
    }
    const blocks = [];
    if (a.about && !opts.omitAbout) {
      blocks.push('<section class="brand-scraper-result-block"><h4>About</h4><p>' + esc(a.about) + '</p></section>');
    }
    if (Array.isArray(a.tone_of_voice)) blocks.push('<section class="brand-scraper-result-block"><h4>Tone of voice</h4>' + renderList(a.tone_of_voice, it => '<li><strong>' + esc(it.rule) + '</strong>' + (it.example ? ' — <em>' + esc(it.example) + '</em>' : '') + '</li>') + '</section>');
    if (Array.isArray(a.brand_values)) blocks.push('<section class="brand-scraper-result-block"><h4>Brand values</h4>' + renderList(a.brand_values, it => '<li><strong>' + esc(it.value) + '</strong> — ' + esc(it.description) + '</li>') + '</section>');
    if (Array.isArray(a.editorial_guidelines)) blocks.push('<section class="brand-scraper-result-block"><h4>Editorial guidelines</h4>' + renderList(a.editorial_guidelines, it => '<li><strong>' + esc(it.rule) + '</strong>' + (it.example ? ' — <em>' + esc(it.example) + '</em>' : '') + '</li>') + '</section>');
    if (Array.isArray(a.image_guidelines)) blocks.push('<section class="brand-scraper-result-block"><h4>Image guidelines</h4>' + renderList(a.image_guidelines, it => '<li>' + esc(it.rule) + (it.example ? ' — <em>' + esc(it.example) + '</em>' : '') + '</li>') + '</section>');
    if (Array.isArray(a.channel_guidelines) && a.channel_guidelines.length) {
      blocks.push('<section class="brand-scraper-result-block"><h4>Channel samples</h4>' +
        '<div class="brand-scraper-channel-grid">' + a.channel_guidelines.map(ch => (
          '<article class="brand-scraper-channel">' +
            '<header>' + esc(ch.channel || 'Channel') + '</header>' +
            (ch.subject_line ? '<div><span>Subject:</span> ' + esc(ch.subject_line) + '</div>' : '') +
            (ch.preheader ? '<div><span>Preheader:</span> ' + esc(ch.preheader) + '</div>' : '') +
            (ch.headline ? '<div><span>Headline:</span> ' + esc(ch.headline) + '</div>' : '') +
            (ch.body ? '<p>' + esc(ch.body) + '</p>' : '') +
            (ch.cta ? '<div class="brand-scraper-channel-cta">' + esc(ch.cta) + '</div>' : '') +
          '</article>'
        )).join('') + '</div></section>');
    }
    if (!blocks.length && opts.omitAbout && a.about) {
      return '<p class="brand-scraper-result-muted">Structured tone, values, and channel samples were not returned separately; the overview is in <strong>Summary</strong> above.</p>';
    }
    return blocks.join('');
  }

  function renderStakeholders(s) {
    if (!s) return '';
    if (s.skipped) return '<p class="brand-scraper-result-muted">Stakeholders skipped: ' + esc(s.reason || 'no key') + '.</p>';
    if (s.error) return '<p class="brand-scraper-result-muted">Stakeholder extraction failed: ' + esc(s.error) + '</p>';
    const list = Array.isArray(s.people) ? s.people : [];
    if (!list.length) return '<section class="brand-scraper-result-block"><h4>Business stakeholders</h4><p class="brand-scraper-result-muted">No named stakeholders found on the crawled pages. Try increasing Pages to scrape to capture an About / Team page.</p></section>';

    const levelOrder = ['Founder', 'C-suite', 'Board', 'VP', 'Director', 'Manager', 'IC', 'Unknown'];
    const groups = {};
    for (const p of list) {
      const key = levelOrder.includes(p.level) ? p.level : 'Unknown';
      (groups[key] = groups[key] || []).push(p);
    }

    const renderPersonCard = (p) => {
      const initials = (p.name || '').split(/\s+/).map(s => s[0] || '').join('').slice(0, 2).toUpperCase() || '?';
      return (
        '<article class="brand-scraper-stakeholder">' +
          '<div class="brand-scraper-stakeholder-avatar">' +
            (p.image_src
              ? '<img src="' + esc(p.image_src) + '" alt="' + esc(p.name || '') + '" loading="lazy" referrerpolicy="no-referrer" />'
              : '<span>' + esc(initials) + '</span>') +
          '</div>' +
          '<div class="brand-scraper-stakeholder-body">' +
            '<h5>' + esc(p.name || 'Unknown') + '</h5>' +
            (p.role ? '<p class="brand-scraper-stakeholder-role">' + esc(p.role) + '</p>' : '') +
            (p.department ? '<p class="brand-scraper-result-muted">' + esc(p.department) + '</p>' : '') +
            (p.bio ? '<p class="brand-scraper-stakeholder-bio">' + esc(p.bio) + '</p>' : '') +
            '<div class="brand-scraper-stakeholder-links">' +
              (p.linkedin ? '<a href="' + esc(p.linkedin) + '" target="_blank" rel="noopener">LinkedIn</a>' : '') +
              (p.source_url ? '<a href="' + esc(p.source_url) + '" target="_blank" rel="noopener">Source</a>' : '') +
            '</div>' +
          '</div>' +
        '</article>'
      );
    };

    const sections = [];
    for (const level of levelOrder) {
      const arr = groups[level];
      if (!arr || !arr.length) continue;
      sections.push(
        '<div class="brand-scraper-org-level">' +
          '<h5 class="brand-scraper-org-level-head">' + esc(level) + ' <span class="brand-scraper-asset-hint">' + arr.length + ' ' + (arr.length === 1 ? 'person' : 'people') + '</span></h5>' +
          '<div class="brand-scraper-org-row">' + arr.map(renderPersonCard).join('') + '</div>' +
        '</div>'
      );
    }

    return '<section class="brand-scraper-result-block">' +
      '<h4>Business stakeholders <span class="brand-scraper-asset-hint">' + list.length + ' identified · ' + esc(s.provider || '') + '</span></h4>' +
      '<div class="brand-scraper-org-chart">' + sections.join('') + '</div>' +
    '</section>';
  }

  function renderSegments(s) {
    if (!s) return '';
    if (s.skipped) return '<p class="brand-scraper-result-muted">Segments skipped: ' + esc(s.reason || 'no key') + '.</p>';
    if (s.error) return '<p class="brand-scraper-result-muted">Segment generation failed: ' + esc(s.error) + '</p>';
    const list = Array.isArray(s.segments) ? s.segments : [];
    if (!list.length) return '';
    const groups = { edge: [], streaming: [], batch: [], other: [] };
    for (const seg of list) {
      const key = (seg.evaluation_type || '').toLowerCase();
      (groups[key] || groups.other).push(seg);
    }
    const renderCard = (seg) => {
      const criteria = Array.isArray(seg.criteria) ? seg.criteria : [];
      const campaigns = Array.isArray(seg.suggested_campaigns) ? seg.suggested_campaigns : [];
      const useCases = Array.isArray(seg.use_cases) ? seg.use_cases : [];
      const personas = Array.isArray(seg.qualified_personas) ? seg.qualified_personas : [];
      const evalType = (seg.evaluation_type || '').toLowerCase();
      return (
        '<details class="brand-scraper-segment brand-scraper-collapsible" data-eval="' + esc(evalType) + '">' +
          '<summary>' +
            '<span class="brand-scraper-segment-eval brand-scraper-segment-eval--' + esc(evalType || 'other') + '">' + esc(evalType || 'segment') + '</span>' +
            '<span class="brand-scraper-segment-summary">' +
              '<strong>' + esc(seg.name || 'Untitled segment') + '</strong>' +
              (seg.description ? '<span class="brand-scraper-result-muted brand-scraper-collapsible-oneline">' + esc(seg.description) + '</span>' : '') +
            '</span>' +
            (seg.estimated_size ? '<span class="brand-scraper-segment-size">' + esc(seg.estimated_size) + '</span>' : '') +
            '<span class="brand-scraper-collapsible-chevron" aria-hidden="true">›</span>' +
          '</summary>' +
          '<div class="brand-scraper-collapsible-body">' +
            (seg.description ? '<p>' + esc(seg.description) + '</p>' : '') +
            (criteria.length ? '<div class="brand-scraper-segment-block"><h6>Criteria</h6><ul>' +
              criteria.map(c => '<li><code>' + esc(c) + '</code></li>').join('') + '</ul></div>' : '') +
            (useCases.length ? '<div class="brand-scraper-segment-block"><h6>Use cases</h6><ul>' +
              useCases.map(u => '<li>' + esc(u) + '</li>').join('') + '</ul></div>' : '') +
            (campaigns.length ? '<div class="brand-scraper-persona-block"><h6>Suggested campaigns</h6><div class="brand-scraper-persona-chips">' +
              campaigns.map(c => '<span class="brand-scraper-chip">' + esc(c) + '</span>').join('') + '</div></div>' : '') +
            (personas.length ? '<div class="brand-scraper-persona-block"><h6>Qualified personas</h6><div class="brand-scraper-persona-chips">' +
              personas.map(p => '<span class="brand-scraper-chip brand-scraper-chip--segment">' + esc(p) + '</span>').join('') + '</div></div>' : '') +
          '</div>' +
        '</details>'
      );
    };

    const sections = [];
    const groupMeta = [
      ['edge', 'Edge evaluation', 'Instant, same-page personalisation. No profile-store lookup.'],
      ['streaming', 'Streaming evaluation', 'Near real-time within minutes. Event-driven triggers.'],
      ['batch', 'Batch evaluation', 'Refreshed every 24h. Historical patterns, LTV.'],
      ['other', 'Other', ''],
    ];
    for (const [key, label, hint] of groupMeta) {
      const segs = groups[key];
      if (!segs || !segs.length) continue;
      sections.push(
        '<div class="brand-scraper-segment-section">' +
          '<h5>' + esc(label) + ' <span class="brand-scraper-asset-hint">' + segs.length + (hint ? ' · ' + esc(hint) : '') + '</span></h5>' +
          '<div class="brand-scraper-segment-grid">' + segs.map(renderCard).join('') + '</div>' +
        '</div>'
      );
    }

    return '<section class="brand-scraper-result-block" data-collapsible-group="segments">' +
      '<div class="brand-scraper-result-block-head">' +
        '<h4>Audience segments <span class="brand-scraper-asset-hint">' + list.length + ' Real-Time CDP-style segments · ' + esc(s.provider || '') + '</span></h4>' +
        '<div class="brand-scraper-result-block-actions">' +
          '<button type="button" class="dashboard-btn-outline" data-collapse-toggle="open">Expand all</button>' +
          '<button type="button" class="dashboard-btn-outline" data-collapse-toggle="close">Collapse all</button>' +
        '</div>' +
      '</div>' +
      sections.join('') +
    '</section>';
  }

  function renderCampaigns(c) {
    if (!c) return '';
    if (c.skipped) return '<p class="brand-scraper-result-muted">Campaigns skipped: ' + esc(c.reason || 'no key') + '.</p>';
    if (c.error) return '<p class="brand-scraper-result-muted">Campaign generation failed: ' + esc(c.error) + '</p>';
    const list = Array.isArray(c.campaigns) ? c.campaigns : [];
    if (!list.length) return '';
    const detected = list.filter(x => !x.is_recommendation);
    const recommended = list.filter(x => x.is_recommendation);

    const renderCard = (cp) => {
      const headlines = Array.isArray(cp.headlines) ? cp.headlines : [];
      const segments = Array.isArray(cp.target_segments) ? cp.target_segments : [];
      const sources = Array.isArray(cp.source_urls) ? cp.source_urls : [];
      return (
        '<details class="brand-scraper-campaign brand-scraper-collapsible">' +
          '<summary>' +
            '<span class="brand-scraper-campaign-summary">' +
              '<span class="brand-scraper-campaign-type">' + esc(cp.type || 'Campaign') + '</span>' +
              '<strong>' + esc(cp.name || 'Untitled') + '</strong>' +
              (cp.summary ? '<span class="brand-scraper-result-muted brand-scraper-collapsible-oneline">' + esc(cp.summary) + '</span>' : '') +
            '</span>' +
            (cp.channel ? '<span class="brand-scraper-chip">' + esc(cp.channel) + '</span>' : '') +
            '<span class="brand-scraper-collapsible-chevron" aria-hidden="true">›</span>' +
          '</summary>' +
          '<div class="brand-scraper-collapsible-body">' +
            (cp.summary ? '<p>' + esc(cp.summary) + '</p>' : '') +
            (headlines.length ? '<div class="brand-scraper-campaign-block"><h6>Headlines</h6><ul>' +
              headlines.map(h => '<li>' + esc(h) + '</li>').join('') + '</ul></div>' : '') +
            (cp.cta ? '<div class="brand-scraper-campaign-cta">' + esc(cp.cta) + '</div>' : '') +
            '<div class="brand-scraper-campaign-meta">' +
              (cp.time_context ? '<span class="brand-scraper-chip">' + esc(cp.time_context) + '</span>' : '') +
              (cp.season ? '<span class="brand-scraper-chip">' + esc(cp.season) + '</span>' : '') +
            '</div>' +
            (segments.length ? '<div class="brand-scraper-persona-block"><h6>Target segments</h6><div class="brand-scraper-persona-chips">' +
              segments.map(s => '<span class="brand-scraper-chip brand-scraper-chip--segment">' + esc(s) + '</span>').join('') +
              '</div></div>' : '') +
            (sources.length ? '<div class="brand-scraper-campaign-block"><h6>Evidence</h6><ul>' +
              sources.map(u => '<li><a href="' + esc(u) + '" target="_blank" rel="noopener">' + esc(u) + '</a></li>').join('') + '</ul></div>' : '') +
          '</div>' +
        '</details>'
      );
    };

    const sections = [];
    if (detected.length) {
      sections.push(
        '<div class="brand-scraper-campaign-section">' +
          '<h5>Detected on-site <span class="brand-scraper-asset-hint">' + detected.length + ' campaign' + (detected.length === 1 ? '' : 's') + '</span></h5>' +
          '<div class="brand-scraper-campaign-grid">' + detected.map(renderCard).join('') + '</div>' +
        '</div>'
      );
    }
    if (recommended.length) {
      sections.push(
        '<div class="brand-scraper-campaign-section">' +
          '<h5>Recommended for demo <span class="brand-scraper-asset-hint">' + recommended.length + ' suggestion' + (recommended.length === 1 ? '' : 's') + '</span></h5>' +
          '<div class="brand-scraper-campaign-grid">' + recommended.map(renderCard).join('') + '</div>' +
        '</div>'
      );
    }

    return '<section class="brand-scraper-result-block" data-collapsible-group="campaigns">' +
      '<div class="brand-scraper-result-block-head">' +
        '<h4>Campaigns <span class="brand-scraper-asset-hint">' + list.length + ' total · ' + esc(c.provider || '') + '</span></h4>' +
        '<div class="brand-scraper-result-block-actions">' +
          '<button type="button" class="dashboard-btn-outline" data-collapse-toggle="open">Expand all</button>' +
          '<button type="button" class="dashboard-btn-outline" data-collapse-toggle="close">Collapse all</button>' +
        '</div>' +
      '</div>' +
      sections.join('') +
    '</section>';
  }

  function renderPersonas(p) {
    if (!p) return '';
    if (p.skipped) return '<p class="brand-scraper-result-muted">Personas skipped: ' + esc(p.reason || 'no key') + '.</p>';
    if (p.error) return '<p class="brand-scraper-result-muted">Persona generation failed: ' + esc(p.error) + '</p>';
    const list = Array.isArray(p.personas) ? p.personas : [];
    if (!list.length) return '';
    const cards = list.map((persona, idx) => {
      const initials = (persona.name || '').split(/\s+/).map(s => s[0] || '').join('').slice(0, 2).toUpperCase() || '—';
      const channels = Array.isArray(persona.preferred_channels) ? persona.preferred_channels : [];
      const goals = Array.isArray(persona.goals) ? persona.goals : [];
      const pains = Array.isArray(persona.pain_points) ? persona.pain_points : [];
      const behaviours = Array.isArray(persona.behaviors) ? persona.behaviors : [];
      const segments = Array.isArray(persona.suggested_segments) ? persona.suggested_segments : [];
      const metaLine = [persona.occupation, persona.age, persona.location].filter(Boolean).join(' · ');
      return (
        '<details class="brand-scraper-persona brand-scraper-collapsible">' +
          '<summary>' +
            '<span class="brand-scraper-persona-avatar">' + esc(initials) + '</span>' +
            '<span class="brand-scraper-persona-summary">' +
              '<strong>' + esc(persona.name || 'Persona ' + (idx + 1)) + '</strong>' +
              (metaLine ? '<span class="brand-scraper-result-muted">' + esc(metaLine) + '</span>' : '') +
            '</span>' +
            '<span class="brand-scraper-collapsible-chevron" aria-hidden="true">›</span>' +
          '</summary>' +
          '<div class="brand-scraper-collapsible-body">' +
            (persona.income_range ? '<p class="brand-scraper-result-muted">' + esc(persona.income_range) + '</p>' : '') +
            (persona.bio ? '<p class="brand-scraper-persona-bio">' + esc(persona.bio) + '</p>' : '') +
            (persona.brand_affinity ? '<p class="brand-scraper-persona-affinity"><strong>Brand affinity:</strong> ' + esc(persona.brand_affinity) + '</p>' : '') +
            (goals.length ? '<div class="brand-scraper-persona-block"><h6>Goals</h6><ul>' + goals.map(g => '<li>' + esc(g) + '</li>').join('') + '</ul></div>' : '') +
            (pains.length ? '<div class="brand-scraper-persona-block"><h6>Pain points</h6><ul>' + pains.map(g => '<li>' + esc(g) + '</li>').join('') + '</ul></div>' : '') +
            (behaviours.length ? '<div class="brand-scraper-persona-block"><h6>Behaviours</h6><ul>' + behaviours.map(g => '<li>' + esc(g) + '</li>').join('') + '</ul></div>' : '') +
            (channels.length ? '<div class="brand-scraper-persona-chips">' + channels.map(c => '<span class="brand-scraper-chip">' + esc(c) + '</span>').join('') + '</div>' : '') +
            (segments.length ? '<div class="brand-scraper-persona-block"><h6>Likely segments</h6><div class="brand-scraper-persona-chips">' + segments.map(s => '<span class="brand-scraper-chip brand-scraper-chip--segment">' + esc(s) + '</span>').join('') + '</div></div>' : '') +
          '</div>' +
        '</details>'
      );
    }).join('');

    return '<section class="brand-scraper-result-block" data-collapsible-group="personas">' +
      '<div class="brand-scraper-result-block-head">' +
        '<h4>Customer personas <span class="brand-scraper-asset-hint">' + list.length + ' generated · ' + esc(p.provider || '') + '</span></h4>' +
        '<div class="brand-scraper-result-block-actions">' +
          '<button type="button" class="dashboard-btn-outline" data-collapse-toggle="open">Expand all</button>' +
          '<button type="button" class="dashboard-btn-outline" data-collapse-toggle="close">Collapse all</button>' +
        '</div>' +
      '</div>' +
      '<div class="brand-scraper-persona-grid">' + cards + '</div>' +
    '</section>';
  }

  function renderAssets(a) {
    if (!a) return '';
    const blocks = [];

    if (a.customerLogo && (a.customerLogo.url || a.customerLogo.thumbnailUrl)) {
      const logo = a.customerLogo;
      const src = logo.url || logo.thumbnailUrl;
      blocks.push(
        '<div class="brand-scraper-asset-row brand-scraper-asset-row--logo">' +
          '<h5>Customer logo <span class="brand-scraper-asset-hint">Wikipedia · ' + esc(logo.wikipediaTitle || logo.query || '') + '</span></h5>' +
          '<div class="brand-scraper-customer-logo-wrap">' +
            '<img class="brand-scraper-customer-logo brand-scraper-customer-logo--asset" src="' + esc(src) + '" alt="" loading="lazy" referrerpolicy="no-referrer" />' +
            (logo.wikipediaUrl ? '<p class="brand-scraper-result-muted"><a href="' + esc(logo.wikipediaUrl) + '" target="_blank" rel="noopener noreferrer">View on Wikipedia</a></p>' : '') +
          '</div>' +
        '</div>'
      );
    }

    if (Array.isArray(a.favicons) && a.favicons.length) {
      blocks.push(
        '<div class="brand-scraper-asset-row">' +
          '<h5>Favicons</h5>' +
          '<div class="brand-scraper-favicons">' +
          a.favicons.map(f =>
            '<a href="' + esc(f.href) + '" target="_blank" rel="noopener" title="' + esc(f.rel) + (f.sizes ? ' ' + esc(f.sizes) : '') + '">' +
              '<img src="' + esc(f.href) + '" alt="" loading="lazy" referrerpolicy="no-referrer" />' +
            '</a>'
          ).join('') +
          '</div>' +
        '</div>'
      );
    }

    if (Array.isArray(a.ogImages) && a.ogImages.length) {
      blocks.push(
        '<div class="brand-scraper-asset-row">' +
          '<h5>Open Graph / social preview</h5>' +
          '<div class="brand-scraper-og-grid">' +
          a.ogImages.slice(0, 8).map(url =>
            '<a href="' + esc(url) + '" target="_blank" rel="noopener">' +
              '<img src="' + esc(url) + '" alt="" loading="lazy" referrerpolicy="no-referrer" />' +
            '</a>'
          ).join('') +
          '</div>' +
        '</div>'
      );
    }

    if (Array.isArray(a.colours) && a.colours.length) {
      blocks.push(
        '<div class="brand-scraper-asset-row">' +
          '<h5>Colour palette <span class="brand-scraper-asset-hint">ranked by frequency</span></h5>' +
          '<div class="brand-scraper-swatches">' +
          a.colours.map(c =>
            '<div class="brand-scraper-swatch" title="' + esc(c.value) + ' · ' + c.count + 'x">' +
              '<span class="brand-scraper-swatch-chip" style="background:' + esc(c.value) + '"></span>' +
              '<code>' + esc(c.value) + '</code>' +
            '</div>'
          ).join('') +
          '</div>' +
        '</div>'
      );
    }

    if (Array.isArray(a.fonts) && a.fonts.length) {
      blocks.push(
        '<div class="brand-scraper-asset-row">' +
          '<h5>Fonts <span class="brand-scraper-asset-hint">from <code>font-family</code> declarations</span></h5>' +
          '<div class="brand-scraper-fonts">' +
          a.fonts.map(f =>
            '<span class="brand-scraper-font-chip" style="font-family:' + esc(f.value) + ',sans-serif" title="' + f.count + 'x">' +
              esc(f.value) +
            '</span>'
          ).join('') +
          '</div>' +
        '</div>'
      );
    }

    if (Array.isArray(a.imagesV2) && a.imagesV2.length) {
      const ok = a.imagesV2.filter(v => !v.error && v.signedUrl);
      const errored = a.imagesV2.filter(v => v.error);
      blocks.push(
        '<div class="brand-scraper-asset-row">' +
          '<h5>Classified images <span class="brand-scraper-asset-hint">' + ok.length + ' stored in GCS · links expire ' + fmtDate(a.imagesV2SignedUrlExpiresAt || ok[0] && ok[0].signedUrlExpiresAt) + (errored.length ? ' · ' + errored.length + ' failed' : '') + '</span></h5>' +
          '<div class="brand-scraper-imagev2-grid">' +
          ok.map(img => (
            '<figure class="brand-scraper-imagev2">' +
              '<a href="' + esc(img.signedUrl) + '" target="_blank" rel="noopener">' +
                '<img src="' + esc(img.signedUrl) + '" alt="' + esc(img.alt || (img.classification && img.classification.subject) || "") + '" loading="lazy" />' +
              '</a>' +
              '<figcaption>' +
                (img.classification && img.classification.category ? '<span class="brand-scraper-chip brand-scraper-chip--cat brand-scraper-chip--cat-' + esc(img.classification.category) + '">' + esc(img.classification.category) + '</span>' : '') +
                (img.classification && img.classification.subject ? '<span class="brand-scraper-imagev2-caption">' + esc(img.classification.subject) + '</span>' : '') +
              '</figcaption>' +
            '</figure>'
          )).join('') +
          '</div>' +
        '</div>'
      );
    }

    if (Array.isArray(a.images) && a.images.length && !(Array.isArray(a.imagesV2) && a.imagesV2.length)) {
      blocks.push(
        '<div class="brand-scraper-asset-row">' +
          '<h5>Image URLs <span class="brand-scraper-asset-hint">first ' + a.images.length + ' discovered — click <strong>Classify images</strong> to download and categorise</span></h5>' +
          '<div class="brand-scraper-image-grid">' +
          a.images.slice(0, 48).map(img =>
            '<a href="' + esc(img.src) + '" target="_blank" rel="noopener" title="' + esc(img.alt || img.src) + '">' +
              '<img src="' + esc(img.src) + '" alt="' + esc(img.alt || '') + '" loading="lazy" referrerpolicy="no-referrer" />' +
            '</a>'
          ).join('') +
          '</div>' +
        '</div>'
      );
    }

    if (!blocks.length) return '';
    return '<section class="brand-scraper-result-block">' +
      '<h4>Assets</h4>' +
      blocks.join('') +
    '</section>';
  }

  function renderTagAuditSummary(s) {
    if (!s) return '';
    const opps = Array.isArray(s.opportunities) ? s.opportunities : [];
    const tags = Array.isArray(s.vendorTags) ? s.vendorTags : [];
    const hasRollups = (s.pagesWithDuplicateCollectors | 0) > 0 || (s.pagesWithFailedBeacons | 0) > 0 || (s.pagesWithAnalyticsBeforeCmp | 0) > 0;
    const hasCov = s.vendorCoverage && typeof s.vendorCoverage === 'object' && Object.keys(s.vendorCoverage).length;
    if (!tags.length && !opps.length && !s.pagesWithConsoleErrors && !hasRollups && !hasCov) return '';
    const chips = tags.map(function (t) {
      return '<span class="brand-scraper-chip brand-scraper-chip--tag">' + esc(t) + '</span>';
    }).join(' ');
    const mix = s.engineMix || {};
    const mixLine = (mix.playwright || mix.fetch)
      ? ('<p class="brand-scraper-result-muted">Audit depth: ' +
        (mix.playwright ? mix.playwright + ' page(s) JS-rendered' : '') +
        (mix.playwright && mix.fetch ? '; ' : '') +
        (mix.fetch ? mix.fetch + ' page(s) HTML-only' : '') +
        '.</p>')
      : '';
    const rollupParts = [];
    if ((s.pagesWithDuplicateCollectors | 0) > 0) {
      rollupParts.push('Possible duplicate collectors on ' + s.pagesWithDuplicateCollectors + ' page(s)');
    }
    if ((s.pagesWithFailedBeacons | 0) > 0) {
      rollupParts.push('Tag-related HTTP failures on ' + s.pagesWithFailedBeacons + ' page(s)');
    }
    if ((s.pagesWithAnalyticsBeforeCmp | 0) > 0) {
      rollupParts.push('"Analytics before CMP" request order on ' + s.pagesWithAnalyticsBeforeCmp + ' page(s) (heuristic)');
    }
    const rollupHtml = rollupParts.length
      ? '<p class="brand-scraper-result-muted"><strong>Roll-ups</strong></p><ul class="brand-scraper-tag-list">' +
        rollupParts.map(function (x) { return '<li>' + esc(x) + '</li>'; }).join('') + '</ul>'
      : '';
    const covRows = tags.map(function (t) {
      const c = (s.vendorCoverage && s.vendorCoverage[t]) || { pages: 0, pct: 0 };
      return '<tr><td><code>' + esc(t) + '</code></td><td class="brand-scraper-num">' + esc(String(c.pages)) + ' / ' + esc(String(s.pagesAudited || 0)) + '</td><td class="brand-scraper-num">' + esc(String(c.pct)) + '%</td></tr>';
    }).join('');
    const covHtml = hasCov
      ? '<details class="brand-scraper-tag-opps"><summary>Vendor coverage by audited page</summary>' +
        '<table class="brand-scraper-table brand-scraper-table--compact"><thead><tr><th>Vendor</th><th>Pages</th><th>%</th></tr></thead><tbody>' +
        covRows + '</tbody></table></details>'
      : '';
    return '<section class="brand-scraper-result-block brand-scraper-tag-audit">' +
      '<h4>Tag &amp; analytics snapshot</h4>' +
      '<p class="brand-scraper-result-muted">Directional signals from the crawl sample — not a certified compliance audit. Prefer <strong>JS-rendered crawl</strong> for network timings, duplicate collectors, and console errors.</p>' +
      '<p class="brand-scraper-result-muted">We report <strong>inventory</strong>, a <strong>sample of network requests</strong>, <strong>console errors</strong>, <strong>duplicate-collector heuristics</strong>, and <strong>rough CMP vs collector order</strong>. Enterprise tools add scripted journeys, payload rules, and attestations — we do not.</p>' +
      mixLine +
      (tags.length ? '<p class="brand-scraper-result-muted"><strong>Detected (crawl-wide)</strong></p><p class="brand-scraper-tag-chips">' + chips + '</p>' : '') +
      (s.pagesWithConsoleErrors ? '<p class="brand-scraper-result-warn">Browser console errors on ' + s.pagesWithConsoleErrors + ' page(s) while loading.</p>' : '') +
      rollupHtml +
      covHtml +
      (opps.length ? (
        '<details class="brand-scraper-tag-opps">' +
          '<summary>Conversation starters (' + opps.length + ')</summary>' +
          '<ul>' + opps.map(function (o) { return '<li>' + esc(o) + '</li>'; }).join('') + '</ul>' +
        '</details>'
      ) : '') +
    '</section>';
  }

  /** Shared fields for Summary + Conversation starters blocks (brand overview vs demo talking points). */
  function buildExecutiveSummaryModel(data, crawl) {
    const analysis = (data.analysis && !data.analysis.skipped && !data.analysis.error) ? data.analysis : null;
    const about = analysis && analysis.about ? String(analysis.about).trim() : '';
    const tagSummary = crawl && crawl.tagAuditSummary ? crawl.tagAuditSummary : null;
    const vendors = tagSummary && Array.isArray(tagSummary.vendorTags) ? tagSummary.vendorTags.slice(0, 8) : [];
    const opportunities = tagSummary && Array.isArray(tagSummary.opportunities) ? tagSummary.opportunities.slice(0, 3) : [];
    const campaigns = (data.campaigns && !data.campaigns.error && !data.campaigns.skipped && Array.isArray(data.campaigns.campaigns))
      ? data.campaigns.campaigns
      : [];
    const detectedCampaigns = campaigns.filter(function (cp) { return !cp.is_recommendation; }).slice(0, 2);
    const segments = (data.segments && !data.segments.error && !data.segments.skipped && Array.isArray(data.segments.segments))
      ? data.segments.segments
      : [];
    const stakeholders = (data.stakeholders && !data.stakeholders.error && !data.stakeholders.skipped && Array.isArray(data.stakeholders.people))
      ? data.stakeholders.people
      : [];
    const starters = [];
    if (data.industry) starters.push('Primary industry signal: ' + data.industry + '.');
    if (vendors.length) starters.push('Detected martech vendors on sampled pages: ' + vendors.slice(0, 4).join(', ') + '.');
    if (opportunities.length) starters.push(opportunities[0]);
    if (detectedCampaigns.length) {
      const names = detectedCampaigns.map(function (cp) { return cp.name || 'campaign'; }).filter(Boolean);
      if (names.length) starters.push('Current on-site campaign evidence: ' + names.join('; ') + '.');
    }
    if (segments.length) starters.push('Demo-ready audience ideas: ' + segments.length + ' segment(s) inferred from website behavior and messaging.');
    if (stakeholders.length) starters.push('Named stakeholders identified on the site: ' + stakeholders.length + '.');

    const coverage = tagSummary && tagSummary.vendorCoverage ? tagSummary.vendorCoverage : null;
    const topCoverage = coverage
      ? Object.entries(coverage)
        .sort(function (a, b) { return (b[1] && b[1].pct ? b[1].pct : 0) - (a[1] && a[1].pct ? a[1].pct : 0); })
        .slice(0, 3)
      : [];
    const hasTech = !!(vendors.length || topCoverage.length || (crawl && crawl.engine));
    const showSummaryBand = !!(about || starters.length || hasTech);
    return {
      about,
      starters,
      hasTech,
      vendors,
      topCoverage,
      crawl,
      showSummaryBand,
    };
  }

  function renderSummarySection(data, crawl) {
    const m = buildExecutiveSummaryModel(data, crawl);
    if (!m.showSummaryBand || (!m.about && !m.hasTech)) return '';
    return (
      '<section class="brand-scraper-result-block brand-scraper-summary-block">' +
        '<h4>Summary</h4>' +
        (m.about ? '<p class="brand-scraper-summary-intro">' + esc(m.about) + '</p>' : '') +
        (m.hasTech
          ? (
            '<div class="brand-scraper-tech-profile">' +
              '<h5>Technology profile (crawl sample)</h5>' +
              (m.vendors.length ? '<p class="brand-scraper-tech-profile-line"><strong>Detected vendors:</strong> ' + m.vendors.map(function (v) { return '<code>' + esc(v) + '</code>'; }).join(' ') + '</p>' : '') +
              (m.topCoverage.length ? '<p class="brand-scraper-tech-profile-line"><strong>Coverage:</strong> ' + m.topCoverage.map(function (entry) {
                return entry[0] + ' on ' + (((entry[1] && entry[1].pct) || 0)) + '% of audited pages';
              }).join('; ') + '.</p>' : '') +
              (m.crawl && m.crawl.engine ? '<p class="brand-scraper-result-muted">Crawler mode: <code>' + esc(m.crawl.engine) + '</code>. Pair this with BuiltWith for deeper technology confidence.</p>' : '') +
            '</div>'
          )
          : '') +
      '</section>'
    );
  }

  function renderConversationStartersSection(data, crawl) {
    const m = buildExecutiveSummaryModel(data, crawl);
    if (!m.showSummaryBand) return '';
    return (
      '<section class="brand-scraper-result-block brand-scraper-summary-block">' +
        '<h4>Conversation starters</h4>' +
        (m.starters.length
          ? '<ul class="brand-scraper-result-list">' + m.starters.map(function (line) { return '<li>' + esc(line) + '</li>'; }).join('') + '</ul>'
          : '<p class="brand-scraper-result-muted">No concise starter points were generated from this crawl.</p>') +
      '</section>'
    );
  }

  function renderCrawl(c) {
    if (!c || !Array.isArray(c.pages)) return '';
    const failureSummary = c.failureSummary || null;
    const failureParts = failureSummary && failureSummary.byReason
      ? Object.entries(failureSummary.byReason).map(([k, v]) => k + ' × ' + v).join(', ')
      : '';
    /** Same scrape-level signal as the "Tag and analytics (on-site)" tile (`renderResults` / `renderTileSection`). */
    const tagAnalyticsForScrape = !!(c.tagAuditSummary);
    const rows = c.pages.map(function (p) {
      const ta = p.tagAudit;
      const mode = ta && ta.mode ? ta.mode : '—';
      const errs = ta && ta.consoleErrors ? ta.consoleErrors.length : 0;
      const errCell = errs ? ('<span class="brand-scraper-result-warn">' + errs + '</span>') : '0';
      const dupN = ta && ta.duplicateCollectors ? ta.duplicateCollectors.length : 0;
      const failN = ta && ta.networkBeaconSummary ? (ta.networkBeaconSummary.failedBeaconRequests || 0) : 0;
      const hint = ta && ta.consentOrderHint ? ta.consentOrderHint.state : '';
      const tagCellExtra = (dupN ? ' · dup ' + dupN : '') + (failN ? ' · HTTP ' + failN : '') + (hint === 'analytics_before_cmp' ? ' · consent?' : '');
      let urlLabel = p.url || '';
      try {
        const u = new URL(p.url);
        urlLabel = u.hostname + u.pathname + (u.search || '');
      } catch (_e) { /* keep full */ }
      const detailRow = tagAnalyticsForScrape
        ? (
          '<tr class="brand-scraper-crawl-detail"><td colspan="6">' +
            '<details class="brand-scraper-tag-page-wrap">' +
              '<summary>Tag / network detail for this URL</summary>' +
              renderTagAuditPageDetails(ta) +
            '</details>' +
          '</td></tr>'
        )
        : '';
      return (
        '<tr>' +
          '<td class="brand-scraper-crawl-url"><a href="' + esc(p.url) + '" target="_blank" rel="noopener" title="' + esc(p.url) + '">' + esc(urlLabel) + '</a></td>' +
          '<td class="brand-scraper-crawl-title">' + esc(p.title || '—') + '</td>' +
          '<td class="brand-scraper-num brand-scraper-crawl-num">' + esc(p.status) + '</td>' +
          '<td class="brand-scraper-num brand-scraper-crawl-num">' + esc((p.textLength || 0).toLocaleString()) + '</td>' +
          '<td class="brand-scraper-crawl-tag"><code>' + esc(mode) + '</code>' + (tagCellExtra ? '<span class="brand-scraper-result-muted">' + esc(tagCellExtra) + '</span>' : '') + '</td>' +
          '<td class="brand-scraper-num brand-scraper-crawl-num">' + errCell + '</td>' +
        '</tr>' +
        detailRow
      );
    }).join('');
    return '<section class="brand-scraper-result-block brand-scraper-crawl-block">' +
      '<h4>Crawl summary</h4>' +
      '<p class="brand-scraper-result-muted">' + (c.pagesScraped || 0) + ' pages scraped, ' + (c.totalDiscovered || 0) + ' URLs discovered.</p>' +
      (failureParts ? '<p class="brand-scraper-result-muted"><strong>Failures observed:</strong> ' + esc(failureParts) + '.</p>' : '') +
      '<div class="brand-scraper-crawl-table-wrap">' +
      '<table class="brand-scraper-table brand-scraper-table--crawl"><thead><tr><th>URL</th><th>Title</th><th>Status</th><th>Chars</th><th>Tag audit</th><th>JS errors</th></tr></thead><tbody>' + rows + '</tbody></table>' +
      '</div>' +
    '</section>';
  }

  let currentScrapeData = null;

  function renderFailTraceSection(data) {
    const steps = Array.isArray(data.runSteps) ? data.runSteps : [];
    const failed = data.scrapeStatus === 'failed';
    if (!failed && !steps.length) return '';
    if (!steps.length) {
      return (
        '<section class="brand-scraper-run-trace">' +
          '<h4>Run trace</h4>' +
          '<p class="brand-scraper-result-muted">' + esc(data.scrapeError || 'Run failed') + '</p>' +
        '</section>'
      );
    }
    const rows = steps.map(function (s) {
      const st = s.status || 'failed';
      const pill = st === 'ok' ? 'ok' : (st === 'skipped' ? 'skip' : 'fail');
      const cls = st === 'ok' ? 'brand-scraper-step--ok' : (st === 'skipped' ? 'brand-scraper-step--skipped' : 'brand-scraper-step--fail');
      return (
        '<li class="brand-scraper-run-step ' + cls + '">' +
          '<span class="brand-scraper-run-step-pill">' + esc(pill) + '</span>' +
          '<span class="brand-scraper-run-step-label">' + esc(s.label || s.id || '') + '</span>' +
          (s.detail ? '<p class="brand-scraper-run-step-detail">' + esc(s.detail) + '</p>' : '') +
        '</li>'
      );
    }).join('');
    return (
      '<section class="brand-scraper-run-trace">' +
        '<h4>Run trace</h4>' +
        '<ol class="brand-scraper-run-step-list">' + rows + '</ol>' +
        (data.scrapeError ? '<p class="brand-scraper-result-muted"><strong>Summary:</strong> ' + esc(data.scrapeError) + '</p>' : '') +
      '</section>'
    );
  }

  /** Wrap a results block so in-flight scrapes show per-tile progress (ready vs filling). */
  function renderTileSection(title, innerHtml, filled, pending) {
    const hasBody = !!(innerHtml && String(innerHtml).trim());
    if (!hasBody && !pending) return '';
    const mod = filled ? 'ready' : (pending ? 'pending' : 'muted');
    const badge = pending
      ? '<span class="brand-scraper-tile-badge">Filling\u2026</span>'
      : (filled ? '<span class="brand-scraper-tile-badge brand-scraper-tile-badge--ok">Ready</span>' : '');
    const body = hasBody ? innerHtml : '<p class="brand-scraper-result-muted">Running in this session \u2014 use <strong>View</strong> on the history card to refresh.</p>';
    return (
      '<section class="brand-scraper-tile brand-scraper-tile--' + mod + '">' +
        '<header class="brand-scraper-tile-head"><h4 class="brand-scraper-tile-title">' + esc(title) + '</h4>' + badge + '</header>' +
        '<div class="brand-scraper-tile-body">' + body + '</div>' +
      '</section>'
    );
  }

  function renderSourceBadges(data) {
    const badges = Array.isArray(data.sourceBadges) ? data.sourceBadges : [];
    if (!badges.length) return '';
    return '<div class="brand-scraper-source-badges" aria-label="Content sources">' +
      badges.map(function (b) {
        const cls = b === 'Blocked' ? 'blocked' : (b === 'Partial' ? 'partial' : (b === 'Uploaded HTML' ? 'upload' : (b === 'AI inferred' ? 'inferred' : 'live')));
        return '<span class="brand-scraper-source-badge brand-scraper-source-badge--' + cls + '">' + esc(b) + '</span>';
      }).join('') +
    '</div>';
  }

  function renderScrapeConfidence(data) {
    const conf = data.scrapeConfidence;
    if (!conf || !conf.level) return '';
    const reasons = Array.isArray(conf.reasons) ? conf.reasons : [];
    return (
      '<section class="brand-scraper-confidence brand-scraper-confidence--' + esc(conf.level) + '">' +
        '<h4>Scrape confidence: <span class="brand-scraper-confidence-level">' + esc(conf.level) + '</span></h4>' +
        (reasons.length ? '<ul class="brand-scraper-confidence-reasons">' +
          reasons.map(function (r) { return '<li>' + esc(r) + '</li>'; }).join('') +
        '</ul>' : '') +
      '</section>'
    );
  }

  function renderWarningsBlock(data) {
    const warnings = Array.isArray(data.warnings) ? data.warnings : [];
    const blocked = Array.isArray(data.blockedPages) ? data.blockedPages : [];
    if (!warnings.length && !blocked.length) return '';
    let inner = '';
    if (blocked.length) {
      inner += '<details class="brand-scraper-history-fail-details" open>' +
        '<summary class="brand-scraper-history-fail-summary">Blocked pages</summary>' +
        '<p class="brand-scraper-result-muted brand-scraper-offline-cta">Live crawl was blocked. Use <strong>Scrape blocked? Offline fallback</strong> above to download a brief, build a save-page ZIP in an external tool, drop it in the upload box, and re-run with <strong>Uploaded HTML only</strong>.</p>' +
        '<ol class="brand-scraper-run-step-list">' +
        blocked.map(function (b) {
          return '<li class="brand-scraper-run-step brand-scraper-step--fail">' +
            '<span class="brand-scraper-run-step-pill">BLOCK</span>' +
            '<span class="brand-scraper-run-step-label">' + esc(b.url || '') + '</span>' +
            '<p class="brand-scraper-run-step-detail">HTTP ' + esc(String(b.status || '')) + ' · ' + esc(b.reason || '') +
              (b.fallbackUsed ? ' · fallback used' : '') + '</p></li>';
        }).join('') +
        '</ol></details>';
    }
    if (warnings.length) {
      inner += '<p class="brand-scraper-warning-banner" role="status">' + esc(warnings.join(' ')) + '</p>';
    }
    return '<section class="brand-scraper-warnings-block">' + inner + '</section>';
  }

  function scrapeHasDemo(it) {
    if (!it) return false;
    if (it.profileViewerDemoHref || it.demoWebsitePath) return true;
    const st = it.demoGenerationStatus;
    return !!st && st !== 'not_requested';
  }

  function renderDemoWebsiteSection(data) {
    const demo = data.demoWebsite;
    const status = data.demoGenerationStatus || (demo && demo.status) || 'not_requested';
    if (!demo || status === 'not_requested') return '';
    const pill = status === 'created' || status === 'regenerated' ? 'ok'
      : (status === 'reused' || status === 'skipped_existing' ? 'skip' : (status === 'failed' ? 'fail' : 'ok'));
    const label = status === 'reused' ? 'REUSED' : (status === 'created' ? 'CREATED' : (status === 'regenerated' ? 'REGEN' : (status === 'partial' ? 'PARTIAL' : (status === 'failed' ? 'FAIL' : status.toUpperCase()))));
    const notes = Array.isArray(demo.notes) ? demo.notes : [];
    const files = Array.isArray(demo.generatedFiles) ? demo.generatedFiles : [];
    const openUrl = demo.publicUrl || (demo.path ? (demo.path.replace(/\/$/, '') + '/index.html') : '');
    return (
      '<details class="brand-scraper-history-fail-details brand-scraper-demo-details" open>' +
        '<summary class="brand-scraper-history-fail-summary">Demo website generation</summary>' +
        '<div class="brand-scraper-run-step brand-scraper-step--' + (pill === 'fail' ? 'fail' : (pill === 'skip' ? 'skipped' : 'ok')) + '">' +
          '<span class="brand-scraper-run-step-pill">' + esc(label) + '</span>' +
          '<span class="brand-scraper-run-step-label">Generate demo site</span>' +
          '<p class="brand-scraper-run-step-detail">' +
            (demo.path ? 'Path: <code>' + esc(demo.path) + '</code>. ' : '') +
            esc(notes[0] || ('Status: ' + status)) +
          '</p>' +
          (demo.error ? '<p class="brand-scraper-run-step-detail brand-scraper-demo-error">' + esc(demo.error) + '</p>' : '') +
          (openUrl ? '<p class="brand-scraper-run-step-detail"><a href="' + esc(openUrl) + '" target="_blank" rel="noopener noreferrer">Open demo website</a></p>' : '') +
          (files.length ? '<p class="brand-scraper-result-muted">Files: ' + esc(files.join(', ')) + '</p>' : '') +
          (demo.requiredModules && demo.requiredModules.profileEnvironmentPanel
            ? '<p class="brand-scraper-result-muted">Profile environment panel and profile viewer module included.</p>' : '') +
        '</div>' +
        (notes.length > 1 ? '<p class="brand-scraper-result-muted">' + esc(notes.slice(1).join(' ')) + '</p>' : '') +
        (scrapeHasDemo({ demoGenerationStatus: status }) && data.scrapeId
          ? '<button type="button" class="dashboard-btn-outline" data-action="regen-demo" data-scrape-id="' + esc(data.scrapeId) + '">Regenerate demo website</button>'
          : '') +
      '</details>'
    );
  }

  function renderCompetitorAnalysisSection(data) {
    const cfg = data.llmDemoConfig;
    if (!cfg || typeof cfg !== 'object') return '';
    if (cfg.skipped) {
      return '<section class="brand-scraper-result-block brand-scraper-competitor-block">' +
        '<h4>Competitor analysis</h4>' +
        '<p class="brand-scraper-result-muted">' + esc(cfg.reason || 'Competitor analysis skipped.') + '</p></section>';
    }
    const comps = Array.isArray(cfg.competitors) ? cfg.competitors.slice(0, 6) : [];
    const paths = Array.isArray(cfg.samplePaths) ? cfg.samplePaths.slice(0, 6) : [];
    const prompts = Array.isArray(cfg.samplePrompts) ? cfg.samplePrompts.slice(0, 3) : [];
    return (
      '<section class="brand-scraper-result-block brand-scraper-competitor-block">' +
        '<h4>Competitor analysis</h4>' +
        '<p class="brand-scraper-result-muted">Direct competitors, sample site paths, and consumer comparison prompts — inferred from this scrape and saved with the result.</p>' +
        (cfg.partial ? '<p class="brand-scraper-result-muted"><strong>Partial mode:</strong> ' + esc(cfg.competitorRationale || 'Grounded in partial crawl or uploaded HTML.') + '</p>' : '') +
        (comps.length ? '<p class="brand-scraper-result-muted"><strong>Competitors:</strong> ' + esc(comps.join(', ')) + '</p>' : '') +
        (paths.length ? '<p class="brand-scraper-result-muted"><strong>Sample paths:</strong> ' + esc(paths.join(', ')) + (cfg.samplePaths && cfg.samplePaths.length > 6 ? '…' : '') + '</p>' : '') +
        (prompts.length ? '<details class="brand-scraper-tag-opps"><summary>Sample comparison prompts (' + (cfg.samplePrompts ? cfg.samplePrompts.length : 0) + ')</summary><ul>' +
          prompts.map(function (p) { return '<li>' + esc(p) + '</li>'; }).join('') +
          (cfg.samplePrompts && cfg.samplePrompts.length > 3 ? '<li class="brand-scraper-result-muted">…and ' + (cfg.samplePrompts.length - 3) + ' more</li>' : '') +
        '</ul></details>' : '') +
      '</section>'
    );
  }

  function renderResults(data) {
    currentScrapeData = data;
    resultsEl.hidden = false;
    const crawl = data.crawl || data.crawlSummary;
    const inProgress = detailIndicatesInProgress(data);
    const buildPhase = data.buildPhase || '';
    const lastExport = data.lastExport || null;
    const versions = Array.isArray(data.availableVersions) ? data.availableVersions : [];
    const hist = data.viewingVersion != null && data.viewingVersion !== '';
    const versionBar = versions.length
      ? (
        '<div class="brand-scraper-version-bar">' +
          '<label class="brand-scraper-version-label">Snapshot ' +
            '<select id="brandScraperVersionSelect" class="brand-scraper-select brand-scraper-version-select" aria-label="Scrape snapshot version">' +
              '<option value=""' + (!hist ? ' selected' : '') + '>Latest (current)</option>' +
              versions.map(function (v) {
                const lab = 'v' + v.version + (v.savedAt ? ' · ' + fmtDate(v.savedAt) : '');
                const sel = Number(data.viewingVersion) === Number(v.version) ? ' selected' : '';
                return '<option value="' + esc(String(v.version)) + '"' + sel + '>' + esc(lab) + '</option>';
              }).join('') +
            '</select>' +
          '</label>' +
          (hist
            ? '<p class="brand-scraper-result-muted brand-scraper-version-hint">Viewing archived snapshot v' + esc(String(data.viewingVersion)) + '. Classify and export use the latest saved run — pick “Latest” first.</p>'
            : '') +
        '</div>'
      )
      : '';
    resultsEl.innerHTML = (
      '<header class="brand-scraper-result-header">' +
        '<div class="brand-scraper-result-header-main">' +
          '<div class="brand-scraper-result-title-row">' +
            renderCustomerLogoHtml(data, 'brand-scraper-customer-logo brand-scraper-customer-logo--header') +
            '<div class="brand-scraper-result-title-text">' +
              '<h3>' + esc(displayCustomerName(data) || 'Results') + '</h3>' +
              (data.industry ? '<p class="brand-scraper-result-industry">' + esc(data.industry) + '</p>' : '') +
            '</div>' +
          '</div>' +
          '<p class="brand-scraper-result-muted">' + esc(data.baseUrl || data.url || '') + ' · ' +
            esc((data.businessType || '').toUpperCase()) + (data.country ? ' · ' + esc(data.country) : '') +
            (data.elapsedMs ? ' · ' + (data.elapsedMs / 1000).toFixed(1) + 's' : '') +
            (crawl && crawl.engine ? ' · crawler: <code>' + esc(crawl.engine) + '</code>' : '') +
            (data.sandbox ? ' · sandbox: <code>' + esc(data.sandbox) + '</code>' : '') +
          '</p>' +
          versionBar +
        '</div>' +
        '<div class="brand-scraper-result-actions">' +
          (data.scrapeId && !hist ? '<button type="button" class="dashboard-btn-outline" data-action="classify-assets">Classify images</button>' : '') +
          (data.scrapeId && !hist ? '<button type="button" class="dashboard-btn-outline" data-action="export-deck">Export deck (PPTX)</button>' : '') +
          (data.scrapeId && !hist ? '<button type="button" class="dashboard-btn-primary" data-action="export-kit">Export kit (ZIP)</button>' : '') +
        '</div>' +
      '</header>' +
      renderFailTraceSection(data) +
      renderWarningsBlock(data) +
      renderSourceBadges(data) +
      renderScrapeConfidence(data) +
      renderDemoWebsiteSection(data) +
      (lastExport && lastExport.signedUrl ? (
        '<div class="brand-scraper-export-link">' +
          '<span>Latest export ready:</span> ' +
          '<a href="' + esc(lastExport.signedUrl) + '" target="_blank" rel="noopener" download>Download ZIP</a>' +
          ' <span class="brand-scraper-result-muted">(link expires ' + fmtDate(lastExport.signedUrlExpiresAt) + ')</span>' +
        '</div>'
      ) : '') +
      (data.analysisError ? '<p class="brand-scraper-result-muted">Analysis error: ' + esc(data.analysisError) + '</p>' : '') +
      (inProgress && buildPhase
        ? '<p class="brand-scraper-result-muted brand-scraper-build-hint">Building in phases \u2014 ' + esc(
          buildPhase === 'crawl' ? 'crawl saved; starting brand core.' :
            buildPhase === 'brand' ? 'brand guidelines saved; running audiences.' :
              buildPhase === 'audiences' ? 'audiences saved; running segments & industry.' :
                buildPhase === 'segments' ? 'segments saved; competitor analysis and demo build may follow.' :
                buildPhase === 'prep' ? (data.buildPhaseDetail || 'analysis complete — starting demo build session.') :
                  buildPhase === 'competitor' ? (data.buildPhaseDetail || 'running competitor analysis before demo build.') :
                    buildPhase === 'demo' ? (data.buildPhaseDetail || 'demo build session — using saved upload files.') :
                      buildPhase === 'persist' ? (data.buildPhaseDetail || 'saving final scrape record.') :
                        'saving\u2026',
        ) + ' Click <strong>View</strong> on the card anytime for the latest partial result.</p>'
        : '') +
      renderSummarySection(data, crawl) +
      renderCompetitorAnalysisSection(data) +
      renderConversationStartersSection(data, crawl) +
      (function () {
        const guidelinesTile = renderTileSection(
          'Brand guidelines',
          renderAnalysis(data.analysis, { omitAbout: true }),
          !!(data.analysis && !data.analysis.skipped && !data.analysis.error && data.analysis.about),
          inProgress && buildPhase === 'crawl',
        );
        if (!guidelinesTile) return '';
        return '<div class="brand-scraper-guidelines-container" aria-label="Brand guidelines">' + guidelinesTile + '</div>';
      })() +
      renderTileSection(
        'Tag and analytics (on-site)',
        (function () {
          const ta = crawl && crawl.tagAuditSummary;
          const inner = renderTagAuditSummary(ta);
          if (inner) return inner;
          if (ta) return '<p class="brand-scraper-result-muted">Crawl sample recorded; no vendor roll-up matched the usual patterns on these pages.</p>';
          return '';
        })(),
        !!(crawl && crawl.tagAuditSummary),
        inProgress && (!buildPhase || buildPhase === 'crawl') && !(crawl && crawl.tagAuditSummary),
      ) +
      renderTileSection('Brand assets (from crawl)', renderAssets(crawl && crawl.assets), !!(crawl && crawl.assets), false) +
      renderTileSection(
        'Campaigns (detected on-site)',
        renderCampaigns(data.campaigns),
        !!(data.campaigns && !data.campaigns.skipped && !data.campaigns.error && Array.isArray(data.campaigns.campaigns) && data.campaigns.campaigns.length),
        inProgress && buildPhase === 'brand',
      ) +
      renderTileSection(
        'Customer personas',
        renderPersonas(data.personas),
        !!(data.personas && !data.personas.skipped && !data.personas.error && Array.isArray(data.personas.personas) && data.personas.personas.length),
        inProgress && buildPhase === 'brand',
      ) +
      renderTileSection(
        'Audience segments',
        renderSegments(data.segments),
        !!(data.segments && !data.segments.skipped && !data.segments.error && Array.isArray(data.segments.segments) && data.segments.segments.length),
        inProgress && (buildPhase === 'audiences' || buildPhase === 'segments'),
      ) +
      renderTileSection(
        'Business stakeholders',
        renderStakeholders(data.stakeholders),
        !!(data.stakeholders && !data.stakeholders.skipped && !data.stakeholders.error && Array.isArray(data.stakeholders.people) && data.stakeholders.people.length),
        inProgress && buildPhase === 'brand',
      ) +
      renderCrawl(crawl)
    );
    resultsEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  let viewMode = 'list';      // 'list' | 'industry'
  let selectMode = false;
  const selected = new Set();

  function cardHtml(it) {
    const isChecked = selected.has(it.scrapeId);
    const runState = it.scrapeStatus || '';
    const activeRow = rowIndicatesActiveScrape(it);
    const pill = runPillLabel(it, activeRow, runState);
    const runPill = pill
      ? '<span class="brand-scraper-run-pill' +
          (runState === 'failed' ? ' brand-scraper-run-pill--fail' : (activeRow && runState === 'complete' ? ' brand-scraper-run-pill--stage' : (runState === 'crawl_complete' ? ' brand-scraper-run-pill--stage' : ''))) +
          '" title="' + esc(pill.title) + '">' + esc(pill.text) + '</span>'
      : '';
    const runSteps = Array.isArray(it.runSteps) ? it.runSteps : [];
    const failDetails = runState === 'failed'
      ? (
        '<details class="brand-scraper-history-fail-details">' +
          '<summary class="brand-scraper-history-fail-summary">What failed</summary>' +
          (runSteps.length
            ? '<ol class="brand-scraper-run-step-list">' + runSteps.map(function (s) {
              const st = s.status || 'failed';
              const pill = st === 'ok' ? 'ok' : (st === 'skipped' ? 'skip' : 'fail');
              const cls = st === 'ok' ? 'brand-scraper-step--ok' : (st === 'skipped' ? 'brand-scraper-step--skipped' : 'brand-scraper-step--fail');
              return (
                '<li class="brand-scraper-run-step ' + cls + '">' +
                  '<span class="brand-scraper-run-step-pill">' + esc(pill) + '</span>' +
                  '<span class="brand-scraper-run-step-label">' + esc(s.label || s.id || '') + '</span>' +
                  (s.detail ? '<p class="brand-scraper-run-step-detail">' + esc(s.detail) + '</p>' : '') +
                '</li>'
              );
            }).join('') + '</ol>'
            : '') +
          (it.scrapeError ? '<p class="brand-scraper-result-muted brand-scraper-history-fail-summary-text">' + esc(it.scrapeError) + '</p>' : '') +
        '</details>'
      )
      : '';
    const runStartedMs = effectiveRunStartedMs(it);
    const runAgeMs = runStartedMs != null ? Math.max(0, Date.now() - runStartedMs) : null;
    const noServerUpdateMs = scrapeLastServerUpdateMs(it);
    const activity = cardActivityState(it, activeRow);
    const longCrawlHint = activeRow && runAgeMs != null && runAgeMs >= RUN_LONG_CRAWL_HINT_MS &&
      runState === 'running' && !(it.buildPhase);
    const longDemoHint = activeRow && String(it.buildPhase || '') === 'demo' &&
      runAgeMs != null && runAgeMs >= RUN_DEMO_SLOW_MS && activity.kind === 'live';
    const runAgeMeta = (activeRow && runAgeMs != null) ? (' · running ' + fmtDuration(runAgeMs)) : '';
    const lastUpdateMeta = (activeRow && noServerUpdateMs != null)
      ? (' · last server update ' + fmtDuration(noServerUpdateMs) + ' ago')
      : '';
    const hbMeta = (activeRow && it.crawlHeartbeatDetail) ? (' · ' + esc(String(it.crawlHeartbeatDetail))) : '';
    const viewDisabled = runState === 'running';
    const canReAnalyse = !activeRow && runState !== 'running' && (it.pagesScraped > 0 || runState === 'complete' || runState === 'crawl_complete');
    const canReScrape = !activeRow && runState !== 'running';
    const canRegenDemo = !activeRow && runState !== 'running' && scrapeHasDemo(it);
    const progressPct = cardProgressPercent(it);
    const progressLabel = cardProgressLabel(it);
    const activityBadge = activeRow
      ? ('<span class="brand-scraper-activity brand-scraper-activity--' + esc(activity.kind) + '">' + esc(activity.label) + '</span>')
      : '';
    return (
      '<article class="brand-scraper-history-card' + (selectMode ? ' is-selectable' : '') + (isChecked ? ' is-selected' : '') + '" data-scrape-id="' + esc(it.scrapeId) + '">' +
        (selectMode ? (
          '<label class="brand-scraper-history-check">' +
            '<input type="checkbox" data-action="toggle-select"' + (isChecked ? ' checked' : '') + ' aria-label="Select ' + esc(it.brandName || it.scrapeId) + '" />' +
          '</label>'
        ) : '') +
        '<div class="brand-scraper-history-card-main">' +
          '<div class="brand-scraper-history-card-title-row">' +
            renderCustomerLogoHtml(it, 'brand-scraper-customer-logo brand-scraper-customer-logo--card') +
            '<div class="brand-scraper-history-card-title-text">' +
              '<h4>' + esc(displayCustomerName(it) || it.baseUrl || it.url) + runPill + '</h4>' +
              (it.industry ? '<p class="brand-scraper-history-industry">' + esc(it.industry) + '</p>' : '') +
            '</div>' +
          '</div>' +
          '<p class="brand-scraper-result-muted">' + esc(it.baseUrl || it.url || '') + '</p>' +
          '<p class="brand-scraper-result-muted">' +
            fmtDate(it.updatedAt || it.createdAt) +
            ((runState === 'running' || runState === 'crawl_complete' || activeRow) && it.crawlEngine ? ' · engine ' + esc(it.crawlEngine) : '') +
            (typeof it.pagesScraped === 'number' ? ' · ' + it.pagesScraped + ' pages' : '') +
            (it.analysisPresent ? ' · analysed' : (it.analysisError ? ' · error' : ' · no analysis')) +
            (it.personasPresent ? ' · personas' : '') +
            (it.campaignsPresent ? ' · campaigns' : '') +
            (it.segmentsPresent ? ' · segments' : '') +
            (it.stakeholdersPresent ? ' · stakeholders' : '') +
            (it.llmDemoConfigPresent ? ' · competitor analysis' : '') +
            (it.demoGenerationStatus && it.demoGenerationStatus !== 'not_requested'
              ? ' · demo ' + esc(it.demoGenerationStatus) : '') +
            (it.analysisPending ? ' · analysis pending' : '') +
            (it.buildPhase && it.buildPhase !== 'complete' ? ' · phase: ' + esc(it.buildPhase) : '') +
            runAgeMeta +
            lastUpdateMeta +
            hbMeta +
            (it.archiveVersionCount ? ' · ' + it.archiveVersionCount + ' snapshot' + (it.archiveVersionCount === 1 ? '' : 's') : '') +
          '</p>' +
          (activeRow ? (
            '<div class="brand-scraper-history-progress" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="' + progressPct + '">' +
              '<div class="brand-scraper-history-progress-track">' +
                '<div class="brand-scraper-history-progress-fill' + (activity.kind === 'stuck' ? ' is-stalled' : '') + '" style="width:' + progressPct + '%"></div>' +
              '</div>' +
              '<div class="brand-scraper-history-progress-meta">' +
                activityBadge +
                '<span>' + esc(progressLabel) + (runAgeMs != null ? ' · ' + esc(fmtDuration(runAgeMs)) + ' total' : '') +
                  (noServerUpdateMs != null ? ' · updated ' + esc(fmtDuration(noServerUpdateMs)) + ' ago' : '') +
                '</span>' +
              '</div>' +
            '</div>'
          ) : '') +
          ((activeRow && longCrawlHint && activity.kind === 'live')
            ? '<p class="brand-scraper-result-muted">Large sites or JS-rendered pages can take several minutes before the first save. While the crawl is alive, <strong>last server update</strong> should advance about every 20–30s.</p>'
            : '') +
          ((activeRow && longDemoHint)
            ? '<p class="brand-scraper-result-muted">Demo build from a save-page ZIP can take 5–10 minutes (asset fetch + GCS upload). <strong>Last server update</strong> should advance every ~20s while the worker is alive.</p>'
            : '') +
          ((activeRow && activity.message)
            ? '<p class="brand-scraper-result-warn">' + activity.message + '</p>'
            : '') +
          failDetails +
        '</div>' +
        '<div class="brand-scraper-history-card-actions">' +
          '<button type="button" class="dashboard-btn-outline" data-action="view"' + (viewDisabled ? ' disabled' : '') + '>View</button>' +
          (activeRow ? '<button type="button" class="dashboard-btn-outline" data-action="cancel">Cancel</button>' : '') +
          (canReAnalyse ? '<button type="button" class="dashboard-btn-outline" data-action="re-analyse" title="Re-run AI analysis on saved crawl data (no re-crawl)">Re-analyse</button>' : '') +
          (canRegenDemo ? '<button type="button" class="dashboard-btn-outline" data-action="regen-demo" title="Rebuild Profile Viewer demo from saved scrape/upload (overwrites existing)">Regenerate demo</button>' : '') +
          ((activeRow || runState === 'failed' || canReScrape) ? '<button type="button" class="dashboard-btn-outline" data-action="re-scrape" title="Crawl the site again and merge results">Re-scrape</button>' : '') +
          '<button type="button" class="dashboard-btn-outline" data-action="delete">Delete</button>' +
        '</div>' +
      '</article>'
    );
  }

  function renderHistory(items) {
    const scope = getScope();
    if (historySandboxEl) historySandboxEl.textContent = getScopeLabel(scope);

    // Drop stale selections if their rows are gone.
    const presentIds = new Set((items || []).map(i => i.scrapeId));
    Array.from(selected).forEach(id => { if (!presentIds.has(id)) selected.delete(id); });
    updateSelectBar();

    if (!Array.isArray(items) || !items.length) {
      historyListEl.hidden = true;
      historyListEl.innerHTML = '';
      historyEmptyEl.hidden = false;
      historyEmptyEl.textContent = scope.scopeId
        ? 'No scrapes yet for this scope. Run one above to populate the list.'
        : 'Select a sandbox or workspace to see saved scrapes.';
      return;
    }
    historyEmptyEl.hidden = true;
    historyListEl.hidden = false;

    if (viewMode === 'industry') {
      const groups = new Map();
      for (const it of items) {
        const key = (it.industry || 'Uncategorised');
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(it);
      }
      const keys = Array.from(groups.keys()).sort((a, b) => {
        if (a === 'Uncategorised') return 1;
        if (b === 'Uncategorised') return -1;
        return a.localeCompare(b);
      });
      historyListEl.innerHTML = keys.map(key => {
        const rows = groups.get(key);
        return (
          '<div class="brand-scraper-history-group">' +
            '<h4 class="brand-scraper-history-group-head">' +
              esc(key) +
              ' <span class="brand-scraper-asset-hint">' + rows.length + ' scrape' + (rows.length === 1 ? '' : 's') + '</span>' +
            '</h4>' +
            '<div class="brand-scraper-history-group-grid">' + rows.map(cardHtml).join('') + '</div>' +
          '</div>'
        );
      }).join('');
    } else {
      historyListEl.innerHTML = items.map(cardHtml).join('');
    }
  }

  function updateSelectBar() {
    if (!selectBarEl) return;
    selectBarEl.hidden = !selectMode;
    if (selectCountEl) selectCountEl.textContent = selected.size + ' selected';
    if (deleteSelectedBtn) deleteSelectedBtn.disabled = selected.size === 0;
    if (selectToggleBtn) {
      selectToggleBtn.textContent = selectMode ? 'Cancel' : 'Select';
      selectToggleBtn.classList.toggle('is-active', selectMode);
    }
  }

  let historyItemsCache = [];
  let scrapePollTimer = null;
  /** When set, analyze returned 202 — keep polling until terminal (submit finally skips stop poll). */
  let pendingAsyncScrapeId = null;
  /** Sync 200 returned before GET payload was fully merged — blocks submit `finally` from re-enabling the button early. */
  let analyzeAwaitingDetailHydrate = false;
  /** Blocks a second form submit while uploaded HTML/ZIP files are still being prepared. */
  let analyzeSubmitInFlight = false;

  function focusScrapeCard(scrapeId, opts) {
    opts = opts || {};
    const allowFallbackActive = !!opts.allowFallbackActive;
    if (!historyListEl) return false;
    let target = scrapeId
      ? historyListEl.querySelector('[data-scrape-id="' + scrapeId.replace(/"/g, '\\"') + '"]')
      : null;
    if (!target && allowFallbackActive) {
      const cards = Array.from(historyListEl.querySelectorAll('[data-scrape-id]'));
      target = cards.find(function (el) {
        const id = el.getAttribute('data-scrape-id');
        const row = historyItemsCache.find(function (x) { return x.scrapeId === id; });
        return rowIndicatesActiveScrape(row);
      }) || null;
    }
    if (!target) return false;
    target.scrollIntoView({ behavior: 'smooth', block: 'center' });
    target.classList.add('is-selected');
    setTimeout(function () { target.classList.remove('is-selected'); }, 1500);
    return true;
  }

  async function fetchScrapeDetail(scrapeId) {
    if (!scrapeId) return null;
    try {
      const resp = await scopedFetch('/api/brand-scraper/scrapes/' + encodeURIComponent(scrapeId));
      if (!resp.ok) return null;
      const data = await resp.json().catch(() => null);
      return data && typeof data === 'object' ? data : null;
    } catch (_e) {
      return null;
    }
  }

  function stopScrapePoll() {
    if (scrapePollTimer) {
      clearTimeout(scrapePollTimer);
      scrapePollTimer = null;
    }
  }

  function pollDelayMs(tick) {
    if (tick < 15) return 2500;
    if (tick < 45) return 3500;
    return 5000;
  }

  /**
   * While list row still indicates work (running, crawl_complete, or index “complete”
   * before final merge), refresh history until terminal.
   * opts.onTerminal(row, st, timedOut)
   * opts.progressPhases — optional; syncs progress bar label with Firestore status during async runs.
   */
  function findFirstActiveScrapeRow() {
    return historyItemsCache.find(rowIndicatesActiveScrape) || null;
  }

  /** After refresh or when returning to the page, keep watching in-flight scrapes. */
  function maybeResumeActiveScrapePoll() {
    if (scrapePollTimer || pendingAsyncScrapeId) return;
    const active = findFirstActiveScrapeRow();
    if (!active || !active.scrapeId) return;
    if (!progressBottomDockEnabled) {
      progressBottomDockEnabled = true;
      setBottomDockVisible(true);
      if (progressEl) progressEl.hidden = true;
      applyProgressWidthsPct(cardProgressPercent(active) + '%');
      setProgressPhaseBoth(cardProgressLabel(active));
    }
    startScrapePoll(active.scrapeId, {
      onTerminal: function (row, st, timedOut) {
        pendingAsyncScrapeId = null;
        if (st === 'complete' && row && !timedOut) {
          stopProgress({ success: true });
        } else {
          stopProgress();
        }
        loadHistory();
      },
    });
  }

  function startScrapePoll(expectedId, opts) {
    opts = opts || {};
    if (!expectedId) return;
    stopScrapePoll();
    let ticks = 0;
    let lastBuildPhase = '';
    const maxTicks = 200;
    const onTerminal = opts.onTerminal;
    const onPartial = opts.onPartial;
    const progressPhases = opts.progressPhases;

    async function scheduleNext() {
      ticks += 1;
      await loadHistory({ quiet: true });
      let row = historyItemsCache.find(function (x) { return x.scrapeId === expectedId; }) || null;
      if (!row) {
        // Row can be briefly absent from list reads; probe detail endpoint before giving up.
        const detail = await fetchScrapeDetail(expectedId);
        if (detail && typeof detail === 'object') {
          row = detail;
          if (ticks <= 3 || ticks % 5 === 0) {
            renderResults(Object.assign({}, detail, { crawl: detail.crawlSummary }));
          }
        } else if (ticks <= 3 || ticks % 4 === 0) {
          // Keep viewport anchored on history cards while we wait for row visibility.
          focusScrapeCard(expectedId, { allowFallbackActive: true });
        }
      }
      const st = row && row.scrapeStatus;
      const bp = row && row.buildPhase ? String(row.buildPhase) : '';
      if (row && rowIndicatesActiveScrape(row)) {
        applyProgressWidthsPct(cardProgressPercent(row) + '%');
        setProgressPhaseBoth(cardProgressLabel(row));
      } else if (progressPhases) {
        if (st === 'running' && !bp) {
          const base = progressPhases[0] || 'Crawling pages…';
          const hb = row && row.crawlHeartbeatDetail ? (' ' + String(row.crawlHeartbeatDetail)) : '';
          setProgressPhaseBoth(base + hb);
        } else if (bp === 'crawl') {
          setProgressPhaseBoth('Crawl saved — generating brand core…');
        } else if (bp === 'brand') {
          setProgressPhaseBoth('Brand core saved — personas & campaigns…');
        } else if (bp === 'audiences') {
          setProgressPhaseBoth('Audiences saved — segments & industry…');
        } else if (bp === 'segments') {
          setProgressPhaseBoth('Segments saved — preparing demo & exports…');
        } else if (bp === 'demo') {
          setProgressPhaseBoth((row && row.buildPhaseDetail) || 'Building demo website from upload…');
        } else if (bp === 'competitor') {
          setProgressPhaseBoth((row && row.buildPhaseDetail) || 'Competitor analysis…');
        } else if (bp === 'persist') {
          setProgressPhaseBoth((row && row.buildPhaseDetail) || 'Saving final scrape record…');
        } else if (st === 'crawl_complete') {
          setProgressPhaseBoth(progressPhases[Math.min(2, progressPhases.length - 1)] || 'Finishing…');
        }
      }
      const stillActive = rowIndicatesActiveScrape(row);
      if (onPartial && row && stillActive && bp && bp !== lastBuildPhase && bp !== 'complete') {
        lastBuildPhase = bp;
        onPartial(row, bp);
      }
      if (stillActive && ticks < maxTicks) {
        scrapePollTimer = setTimeout(scheduleNext, pollDelayMs(ticks));
        return;
      }
      // If row is still missing, keep polling until timeout (don't fail early on transient list gaps).
      if (!row && ticks < maxTicks) {
        scrapePollTimer = setTimeout(scheduleNext, pollDelayMs(ticks));
        return;
      }
      scrapePollTimer = null;
      if (onTerminal) onTerminal(row, st, ticks >= maxTicks);
    }
    scrapePollTimer = setTimeout(scheduleNext, 900);
  }

  async function loadHistory(opts) {
    opts = opts || {};
    const quiet = !!opts.quiet;
    const scope = getScope();
    if (historySandboxEl) historySandboxEl.textContent = getScopeLabel(scope);
    if (!scope.scopeId) { historyItemsCache = []; renderHistory([]); return; }
    if (!quiet) {
      historyEmptyEl.hidden = false;
      historyEmptyEl.textContent = 'Loading…';
      historyListEl.hidden = true;
    }
    try {
      const resp = await scopedFetch('/api/brand-scraper/scrapes');
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) {
        if (!quiet) historyEmptyEl.textContent = 'Failed to load scrapes: ' + (data.error || resp.statusText);
        historyItemsCache = [];
        return;
      }
      historyItemsCache = Array.isArray(data.items) ? data.items : [];
      renderHistory(historyItemsCache);
      if (!quiet) maybeResumeActiveScrapePoll();
    } catch (e) {
      if (!quiet) historyEmptyEl.textContent = 'Network error: ' + (e && e.message || e);
      historyItemsCache = [];
    }
  }

  function urlKey(u) {
    if (!u) return '';
    try { return new URL(u).toString().replace(/\/$/, '').toLowerCase(); }
    catch (_e) { return String(u).trim().toLowerCase().replace(/\/$/, ''); }
  }

  function findExistingScrape(targetUrl) {
    const key = urlKey(targetUrl);
    if (!key) return null;
    return historyItemsCache.find(it =>
      !rowIndicatesActiveScrape(it) &&
      (urlKey(it.baseUrl) === key || urlKey(it.url) === key)) || null;
  }

  async function viewScrape(scrapeId, optVersion) {
    try {
      const extra = {};
      if (optVersion != null && String(optVersion).trim() !== '' && String(optVersion).toLowerCase() !== 'latest') {
        extra.version = String(optVersion).trim();
      }
      const resp = await scopedFetch('/api/brand-scraper/scrapes/' + encodeURIComponent(scrapeId) + (extra && extra.version ? ('?version=' + encodeURIComponent(String(extra.version))) : ''));
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) { setStatus('Could not load scrape: ' + (data.error || resp.statusText), 'error'); return; }
      if (data.scrapeStatus === 'running') {
        setStatus('This scrape is still running. Watch the history list for a Running badge, or refresh in a moment.', 'info');
        loadHistory();
        startScrapePoll(scrapeId, {});
        return;
      }
      if (data.scrapeStatus === 'crawl_complete') {
        setStatus('Crawl and tag data are saved; brand analysis is still running. You can review the crawl below — refresh the list shortly for full results.', 'info');
        startScrapePoll(scrapeId, {});
      }
      if (data.scrapeStatus === 'failed') {
        setStatus('Last run failed: ' + (data.scrapeError || 'Unknown error') + '. Expand “What failed” on the card for each step, or see the trace below.', 'error');
        renderResults({
          ...data,
          crawl: data.crawlSummary,
          scrapeStatus: 'failed',
        });
        return;
      }
      renderResults({
        ...data,
        crawl: data.crawlSummary,
      });
      if (customerNameInput) customerNameInput.value = data.customerName || '';
      if (urlInput && (data.url || data.baseUrl)) urlInput.value = data.url || data.baseUrl;
      if (data.scrapeStatus !== 'crawl_complete') {
        setStatus('Loaded scrape from ' + fmtDate(data.updatedAt || data.createdAt) + '.', 'info');
      }
    } catch (e) {
      setStatus('Network error: ' + (e && e.message || e), 'error');
    }
  }

  async function deleteScrape(scrapeId) {
    if (!confirm('Delete this scrape? This cannot be undone.')) return;
    try {
      const resp = await scopedFetch('/api/brand-scraper/scrapes/' + encodeURIComponent(scrapeId), { method: 'DELETE' });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) { setStatus('Delete failed: ' + (data.error || resp.statusText), 'error'); return; }
      await loadHistory();
    } catch (e) {
      setStatus('Network error: ' + (e && e.message || e), 'error');
    }
  }

  async function cancelScrape(scrapeId, opts) {
    opts = opts || {};
    const quiet = !!opts.quiet;
    try {
      const resp = await scopedFetch('/api/brand-scraper/scrapes/' + encodeURIComponent(scrapeId) + '/cancel', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason: 'Cancelled by user from history card' }),
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok && resp.status !== 409) {
        if (!quiet) setStatus('Cancel failed: ' + (data.error || resp.statusText), 'error');
        return false;
      }
      if (!quiet) setStatus('Cancelled scrape run. You can retry now.', 'info');
      await loadHistory();
      return true;
    } catch (e) {
      if (!quiet) setStatus('Network error cancelling scrape: ' + (e && e.message || e), 'error');
      return false;
    }
  }

  async function regenerateDemoScrape(scrapeId) {
    const row = historyItemsCache.find(function (x) { return x.scrapeId === scrapeId; }) || null;
    if (row && rowIndicatesActiveScrape(row)) {
      setStatus('Wait for the current run to finish or cancel it first.', 'error');
      return;
    }
    if (!confirm('Regenerate the demo website?\n\nThis rebuilds the Profile Viewer site clone (logo, nav, env bar) and overwrites the existing demo folder. No new crawl or AI analysis runs.')) return;
    try {
      const detailResp = await scopedFetch('/api/brand-scraper/scrapes/' + encodeURIComponent(scrapeId));
      const detail = await detailResp.json().catch(() => ({}));
      if (!detailResp.ok) {
        setStatus('Regenerate demo failed: could not load scrape details (' + (detail.error || detailResp.statusText) + ').', 'error');
        return;
      }
      setStatus('Regenerating demo website…', 'info');
      const retryResp = await scopedFetch(withScopeQuery(directCfDemoBuildUrl()), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode: 'demo_build',
          existingScrapeId: scrapeId,
          regenerateDemoWebsite: true,
          overwriteDemoWebsite: true,
          customerName: detail.customerName || detail.brandName || '',
          recipe: recipeInput(detail.customerName || detail.brandName),
          sandbox: detail.sandbox || (getScope().scopeType === 'sandbox' ? getScope().scopeId : ''),
          labOwnerHandle: getLabOwnerHandle(),
        }),
      });
      const data = await retryResp.json().catch(() => ({}));
      const sid = data.scrapeId || retryResp.headers.get('x-brand-scrape-id') || scrapeId;
      if (!retryResp.ok && retryResp.status !== 202) {
        setStatus('Regenerate demo failed: ' + (data.error || retryResp.statusText), 'error');
        return;
      }
      setStatus('Demo regeneration started. Watching progress…', 'info');
      await loadHistory();
      if (sid) {
        startScrapePoll(String(sid), {});
        if (currentScrapeData && currentScrapeData.scrapeId === sid) {
          finishAnalyzeWithDetail(sid, getScopeLabel(getScope()), function () {});
        }
      }
    } catch (e) {
      setStatus('Network error regenerating demo: ' + (e && e.message || e), 'error');
    }
  }

  async function reAnalyseScrape(scrapeId) {
    const row = historyItemsCache.find(function (x) { return x.scrapeId === scrapeId; }) || null;
    if (row && rowIndicatesActiveScrape(row)) {
      setStatus('Wait for the current run to finish or cancel it first.', 'error');
      return;
    }
    if (!confirm('Re-analyse this scrape using saved crawl data?\n\nNo new crawl — only the AI steps selected in Options will run again (brand guidelines, personas, competitor analysis, etc.).')) return;
    try {
      const detailResp = await scopedFetch('/api/brand-scraper/scrapes/' + encodeURIComponent(scrapeId));
      const detail = await detailResp.json().catch(() => ({}));
      if (!detailResp.ok) {
        setStatus('Re-analyse failed: could not load scrape details (' + (detail.error || detailResp.statusText) + ').', 'error');
        return;
      }
      const include = (function () {
        if (detail && typeof detail.includeSummary === 'string' && detail.includeSummary.trim()) {
          try {
            const parsed = JSON.parse(detail.includeSummary);
            if (parsed && typeof parsed === 'object') return parsed;
          } catch (_e) {}
        }
        return { ...runOptions };
      })();
      const retryResp = await scopedFetch(directCfAnalyzeUrl(), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          url: detail.url || detail.baseUrl,
          businessType: detail.businessType || (btypeSel && btypeSel.value) || 'b2c',
          country: detail.country || (countrySel && countrySel.value) || '',
          include: include,
          analysisOnly: true,
          existingScrapeId: scrapeId,
          labOwnerHandle: getLabOwnerHandle(),
        }),
      });
      const data = await retryResp.json().catch(() => ({}));
      const sid = data.scrapeId || retryResp.headers.get('x-brand-scrape-id') || scrapeId;
      if (!retryResp.ok && retryResp.status !== 202) {
        setStatus('Re-analyse failed: ' + (data.error || retryResp.statusText), 'error');
        return;
      }
      setStatus('Re-analyse started (using saved crawl). Watching progress…', 'info');
      await loadHistory();
      if (sid) startScrapePoll(String(sid), {});
    } catch (e) {
      setStatus('Network error re-analysing scrape: ' + (e && e.message || e), 'error');
    }
  }

  async function reScrapeScrape(scrapeId) {
    const row = historyItemsCache.find(function (x) { return x.scrapeId === scrapeId; }) || null;
    if (row && rowIndicatesActiveScrape(row)) {
      const okCancel = await cancelScrape(scrapeId, { quiet: true });
      if (!okCancel) return;
    }
    try {
      const detailResp = await scopedFetch('/api/brand-scraper/scrapes/' + encodeURIComponent(scrapeId));
      const detail = await detailResp.json().catch(() => ({}));
      if (!detailResp.ok) {
        setStatus('Re-scrape failed: could not load scrape details (' + (detail.error || detailResp.statusText) + ').', 'error');
        return;
      }
      const include = (function () {
        if (detail && typeof detail.includeSummary === 'string' && detail.includeSummary.trim()) {
          try {
            const parsed = JSON.parse(detail.includeSummary);
            if (parsed && typeof parsed === 'object') return parsed;
          } catch (_e) {}
        }
        return { ...runOptions };
      })();
      const retryResp = await scopedFetch(directCfAnalyzeUrl(), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          url: detail.url || detail.baseUrl,
          businessType: detail.businessType || (btypeSel && btypeSel.value) || 'b2c',
          country: detail.country || (countrySel && countrySel.value) || '',
          maxPages: pagesInput ? clampPages(pagesInput.value) : 3,
          crawler: detail.crawlEngine || ((crawlerJsCb && crawlerJsCb.checked) ? 'js' : 'fetch'),
          include: include,
          mode: 'append',
          existingScrapeId: scrapeId,
        }),
      });
      const data = await retryResp.json().catch(() => ({}));
      const sid = data.scrapeId || retryResp.headers.get('x-brand-scrape-id');
      if (!retryResp.ok && retryResp.status !== 202) {
        setStatus('Re-scrape failed: ' + (data.error || retryResp.statusText), 'error');
        return;
      }
      setStatus('Re-scrape started in background. Watching progress…', 'info');
      await loadHistory();
      if (sid) {
        startScrapePoll(String(sid), {});
      }
    } catch (e) {
      setStatus('Network error re-scraping: ' + (e && e.message || e), 'error');
    }
  }

  async function extendRetentionForScrapeId(scrapeId) {
    const scope = getScope();
    if (!scope.scopeId || !scrapeId) { setStatus('Select a sandbox or workspace first.', 'error'); return; }
    let cardBtn = null;
    if (historyListEl) {
      const card = Array.from(historyListEl.querySelectorAll('[data-scrape-id]')).find(function (el) {
        return el.getAttribute('data-scrape-id') === scrapeId;
      });
      cardBtn = card && card.querySelector('[data-action="extend-from-card"]');
    }
    const panelBtn = resultsEl && resultsEl.querySelector('[data-action="extend-retention"]');
    const btns = [cardBtn, panelBtn].filter(Boolean);
    btns.forEach(b => { b.disabled = true; });
    try {
      const resp = await scopedFetch('/api/brand-scraper/scrapes/' + encodeURIComponent(scrapeId) + '/extend', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ days: 14 }),
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) { setStatus('Extend failed: ' + (data.error || resp.statusText), 'error'); return; }
      setStatus('Text payload retention extended to ' + fmtDate(data.payloadRetentionExpiresAt) + '.', 'info');
      if (currentScrapeData && currentScrapeData.scrapeId === scrapeId) {
        currentScrapeData.payloadRetentionExpiresAt = data.payloadRetentionExpiresAt;
        renderResults(currentScrapeData);
      }
      await loadHistory();
    } catch (e) {
      setStatus('Network error: ' + (e && e.message || e), 'error');
    } finally {
      btns.forEach(b => { b.disabled = false; });
    }
  }

  if (historyListEl) {
    historyListEl.addEventListener('click', (evt) => {
      // Clicks on the checkbox wrapper should not also trigger view/delete.
      const check = evt.target.closest('input[data-action="toggle-select"]');
      if (check) {
        const card = check.closest('[data-scrape-id]');
        const id = card && card.getAttribute('data-scrape-id');
        if (!id) return;
        if (check.checked) selected.add(id); else selected.delete(id);
        card.classList.toggle('is-selected', check.checked);
        updateSelectBar();
        return;
      }
      const btn = evt.target.closest('button[data-action]');
      if (!btn) return;
      const card = btn.closest('[data-scrape-id]');
      const id = card && card.getAttribute('data-scrape-id');
      if (!id) return;
      if (btn.dataset.action === 'view') viewScrape(id);
      else if (btn.dataset.action === 'cancel') cancelScrape(id);
      else if (btn.dataset.action === 're-analyse') reAnalyseScrape(id);
      else if (btn.dataset.action === 'regen-demo') regenerateDemoScrape(id);
      else if (btn.dataset.action === 're-scrape') reScrapeScrape(id);
      else if (btn.dataset.action === 'delete') deleteScrape(id);
      else if (btn.dataset.action === 'extend-from-card') extendRetentionForScrapeId(id);
    });
  }

  if (selectToggleBtn) {
    selectToggleBtn.addEventListener('click', () => {
      selectMode = !selectMode;
      if (!selectMode) selected.clear();
      renderHistory(historyItemsCache);
    });
  }
  if (selectAllBtn) {
    selectAllBtn.addEventListener('click', () => {
      historyItemsCache.forEach(it => selected.add(it.scrapeId));
      renderHistory(historyItemsCache);
    });
  }
  if (selectNoneBtn) {
    selectNoneBtn.addEventListener('click', () => {
      selected.clear();
      renderHistory(historyItemsCache);
    });
  }
  if (deleteSelectedBtn) {
    deleteSelectedBtn.addEventListener('click', async () => {
      if (!selected.size) return;
      if (!confirm('Delete ' + selected.size + ' scrape' + (selected.size === 1 ? '' : 's') + '? This cannot be undone.')) return;
      deleteSelectedBtn.disabled = true;
      deleteSelectedBtn.textContent = 'Deleting…';
      const ids = Array.from(selected);
      let ok = 0;
      let fail = 0;
      for (const id of ids) {
        try {
          const resp = await scopedFetch('/api/brand-scraper/scrapes/' + encodeURIComponent(id), { method: 'DELETE' });
          if (resp.ok) ok++; else fail++;
        } catch (_e) { fail++; }
      }
      selected.clear();
      selectMode = false;
      setStatus('Deleted ' + ok + ' scrape' + (ok === 1 ? '' : 's') + (fail ? ' (' + fail + ' failed)' : '') + '.', fail ? 'error' : 'info');
      deleteSelectedBtn.textContent = 'Delete selected';
      deleteSelectedBtn.disabled = false;
      await loadHistory();
    });
  }

  function setViewMode(mode) {
    viewMode = mode === 'industry' ? 'industry' : 'list';
    if (viewListBtn) viewListBtn.classList.toggle('is-active', viewMode === 'list');
    if (viewIndustryBtn) viewIndustryBtn.classList.toggle('is-active', viewMode === 'industry');
    renderHistory(historyItemsCache);
  }
  if (viewListBtn) viewListBtn.addEventListener('click', () => setViewMode('list'));
  if (viewIndustryBtn) viewIndustryBtn.addEventListener('click', () => setViewMode('industry'));

  async function runClassify() {
    if (!currentScrapeData || !currentScrapeData.scrapeId) return;
    if (currentScrapeData.viewingVersion != null && currentScrapeData.viewingVersion !== '') {
      setStatus('Switch to “Latest (current)” in the snapshot menu to classify images on the saved run.', 'info');
      return;
    }
    const scope = getScope();
    if (!scope.scopeId) { setStatus('Select a sandbox or workspace first.', 'error'); return; }
    const btn = resultsEl.querySelector('[data-action="classify-assets"]');
    if (btn) { btn.disabled = true; btn.textContent = 'Classifying…'; }
    setStatus('Downloading images to GCS and classifying with Gemini vision \u2026', 'info');
    startProgress(30000, ['Downloading images', 'Classifying with Gemini vision', 'Generating signed URLs', 'Updating scrape']);
    try {
      const url = withScopeQuery(directCfClassifyUrl());
      const authHeaders = await getScopeAuthHeaders();
      const resp = await fetchWithRetry(url, {
        method: 'POST',
        headers: Object.assign({ 'Content-Type': 'application/json' }, authHeaders || {}),
        body: JSON.stringify({
          sandbox: scope.scopeType === 'sandbox' ? scope.scopeId : '',
          scopeType: scope.scopeType,
          scopeId: scope.scopeId,
          scrapeId: currentScrapeData.scrapeId,
        }),
      }, {
        retries: 2,
        onRetry: (n, status) => setStatus('Warming classifier (retry ' + n + ' of 2, ' + status + ') \u2026', 'info'),
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) { setStatus('Classify failed: ' + (data.error || resp.statusText), 'error'); stopProgress(); return; }
      stopProgress({ success: true });
      setStatus('Classified ' + data.classified + '/' + data.total + ' images in ' + ((data.elapsedMs || 0) / 1000).toFixed(1) + 's. Signed URLs expire ' + fmtDate(data.signedUrlExpiresAt) + '.', 'info');
      // Merge into currentScrapeData and re-render
      const crawl = currentScrapeData.crawl || currentScrapeData.crawlSummary || {};
      const assets = crawl.assets || {};
      assets.imagesV2 = data.images || [];
      assets.imagesV2SignedUrlExpiresAt = data.signedUrlExpiresAt;
      crawl.assets = assets;
      if (currentScrapeData.crawl) currentScrapeData.crawl = crawl;
      else currentScrapeData.crawlSummary = crawl;
      renderResults(currentScrapeData);
    } catch (e) {
      setStatus('Network error: ' + (e && e.message || e), 'error');
      stopProgress();
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = 'Classify images'; }
    }
  }

  async function runSlideDeckExport() {
    if (!currentScrapeData || !currentScrapeData.scrapeId) return;
    if (currentScrapeData.viewingVersion != null && currentScrapeData.viewingVersion !== '') {
      setStatus('Switch to “Latest (current)” in the snapshot menu to export the saved run.', 'info');
      return;
    }
    const scope = getScope();
    if (!scope.scopeId) { setStatus('Select a sandbox or workspace first.', 'error'); return; }
    const btn = resultsEl.querySelector('[data-action="export-deck"]');
    if (btn) { btn.disabled = true; btn.textContent = 'Building deck…'; }
    setStatus('Building slide deck (refreshes competitor analysis when needed, embeds logos and site imagery) \u2026', 'info');
    startProgress(6000, ['Loading scrape', 'Refreshing competitor analysis', 'Fetching brand imagery', 'Rendering slides', 'Packaging PPTX']);
    try {
      const url = withScopeQuery(directCfExportUrl());
      const authHeaders = await getScopeAuthHeaders();
      const resp = await fetchWithRetry(url, {
        method: 'POST',
        headers: Object.assign({ 'Content-Type': 'application/json' }, authHeaders || {}),
        body: JSON.stringify({
          sandbox: scope.scopeType === 'sandbox' ? scope.scopeId : '',
          scopeType: scope.scopeType,
          scopeId: scope.scopeId,
          scrapeId: currentScrapeData.scrapeId,
          format: 'pptx',
        }),
      }, {
        retries: 2,
        onRetry: (n, status) => setStatus('Warming slide deck export (retry ' + n + ' of 2, ' + status + ') \u2026', 'info'),
      });
      if (!resp.ok) {
        const data = await resp.json().catch(function () { return {}; });
        setStatus('Slide deck export failed: ' + (data.error || resp.statusText), 'error');
        stopProgress();
        return;
      }
      stopProgress({ success: true });
      setStatus('Slide deck ready — download should start automatically.', 'info');
      const blob = await resp.blob();
      const slug = String(currentScrapeData.brandName || 'brand-scrape').replace(/[^a-zA-Z0-9_-]+/g, '_').slice(0, 60);
      const dlUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = dlUrl;
      a.download = slug + '-brand-scrape-deck.pptx';
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(function () { URL.revokeObjectURL(dlUrl); }, 60000);
    } catch (e) {
      setStatus('Network error: ' + (e && e.message || e), 'error');
      stopProgress();
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = 'Export deck (PPTX)'; }
    }
  }

  async function runExport() {
    if (!currentScrapeData || !currentScrapeData.scrapeId) return;
    if (currentScrapeData.viewingVersion != null && currentScrapeData.viewingVersion !== '') {
      setStatus('Switch to “Latest (current)” in the snapshot menu to export the saved run.', 'info');
      return;
    }
    const scope = getScope();
    if (!scope.scopeId) { setStatus('Select a sandbox or workspace first.', 'error'); return; }
    const btn = resultsEl.querySelector('[data-action="export-kit"]');
    if (btn) { btn.disabled = true; btn.textContent = 'Building ZIP…'; }
    setStatus('Building export kit ZIP (brand guidelines + personas + campaigns + segments + images) \u2026', 'info');
    startProgress(8000, ['Serialising scrape', 'Packaging images', 'Uploading ZIP to GCS', 'Generating signed URL']);
    try {
      const url = withScopeQuery(directCfExportUrl());
      const authHeaders = await getScopeAuthHeaders();
      const resp = await fetchWithRetry(url, {
        method: 'POST',
        headers: Object.assign({ 'Content-Type': 'application/json' }, authHeaders || {}),
        body: JSON.stringify({
          sandbox: scope.scopeType === 'sandbox' ? scope.scopeId : '',
          scopeType: scope.scopeType,
          scopeId: scope.scopeId,
          scrapeId: currentScrapeData.scrapeId,
        }),
      }, {
        retries: 2,
        onRetry: (n, status) => setStatus('Warming export kit (retry ' + n + ' of 2, ' + status + ') \u2026', 'info'),
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) { setStatus('Export failed: ' + (data.error || resp.statusText), 'error'); stopProgress(); return; }
      stopProgress({ success: true });
      setStatus('Export ready in ' + ((data.elapsedMs || 0) / 1000).toFixed(1) + 's. Signed URL expires ' + fmtDate(data.signedUrlExpiresAt) + '.', 'info');
      currentScrapeData.lastExport = {
        storagePath: data.storagePath,
        signedUrl: data.signedUrl,
        signedUrlExpiresAt: data.signedUrlExpiresAt,
        createdAt: new Date().toISOString(),
      };
      renderResults(currentScrapeData);
      // Auto-trigger download
      const a = document.createElement('a');
      a.href = data.signedUrl;
      a.target = '_blank';
      a.rel = 'noopener';
      a.download = '';
      document.body.appendChild(a);
      a.click();
      a.remove();
    } catch (e) {
      setStatus('Network error: ' + (e && e.message || e), 'error');
      stopProgress();
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = 'Export kit (ZIP)'; }
    }
  }

  resultsEl.addEventListener('click', (evt) => {
    const toggleBtn = evt.target.closest('button[data-collapse-toggle]');
    if (toggleBtn) {
      const section = toggleBtn.closest('[data-collapsible-group]');
      if (!section) return;
      const shouldOpen = toggleBtn.dataset.collapseToggle === 'open';
      section.querySelectorAll('details.brand-scraper-collapsible').forEach(d => {
        if (shouldOpen) d.setAttribute('open', '');
        else d.removeAttribute('open');
      });
      return;
    }
    const btn = evt.target.closest('button[data-action]');
    if (!btn) return;
    if (btn.dataset.action === 'classify-assets') runClassify();
    else if (btn.dataset.action === 'export-deck') runSlideDeckExport();
    else if (btn.dataset.action === 'export-kit') runExport();
    else if (btn.dataset.action === 'extend-retention' && currentScrapeData && currentScrapeData.scrapeId) {
      extendRetentionForScrapeId(currentScrapeData.scrapeId);
    } else if (btn.dataset.action === 'regen-demo') {
      const scrapeId = btn.getAttribute('data-scrape-id') || (currentScrapeData && currentScrapeData.scrapeId);
      if (scrapeId) regenerateDemoScrape(scrapeId);
    }
  });

  resultsEl.addEventListener('change', (evt) => {
    const sel = evt.target && evt.target.id === 'brandScraperVersionSelect' ? evt.target : null;
    if (!sel || !currentScrapeData || !currentScrapeData.scrapeId) return;
    viewScrape(currentScrapeData.scrapeId, sel.value);
  });

  if (historyRefreshBtn) historyRefreshBtn.addEventListener('click', loadHistory);

  window.addEventListener('aep-global-sandbox-change', () => {
    resultsEl.hidden = true;
    resultsEl.innerHTML = '';
    setStatus('');
    applyStoredCountry();
    loadHistory();
    loadModelConfig();
  });
  window.addEventListener('aep-access-scope-change', () => {
    resultsEl.hidden = true;
    resultsEl.innerHTML = '';
    setStatus('');
    applyStoredCountry();
    loadHistory();
    loadModelConfig();
  });

  form.addEventListener('submit', async function (evt) {
    evt.preventDefault();
    if (analyzeSubmitInFlight || pendingAsyncScrapeId) return;
    const uploadOnly = !!(uploadOnlyCb && uploadOnlyCb.checked);
    let url = normaliseUrl(urlInput.value);
    if (!uploadOnly) {
      if (!url) { setStatus('Enter a brand URL to continue.', 'error'); urlInput.focus(); return; }
      try { new URL(url); } catch (_e) {
        setStatus('That URL doesn\u2019t look valid. Try something like nike.com.', 'error');
        urlInput.focus(); return;
      }
    } else if (!url) {
      url = 'https://uploaded-brand.local/';
    }

    const scope = getScope();
    if (!scope.scopeId) {
      setStatus('Select a sandbox or workspace before running a scrape.', 'error');
      return;
    }

    // Ask about append if this URL has already been scraped in this scope.
    const existing = findExistingScrape(url);
    let mode = 'new';
    let existingScrapeId = '';
    if (existing) {
      const when = fmtDate(existing.updatedAt || existing.createdAt);
      const append = confirm(
        'You already have a scrape for "' + (existing.brandName || existing.baseUrl || url) + '" from ' + when + '.\n\n' +
        'OK → append this run to the existing scrape (merge pages, assets, colours, fonts; grow personas list). Prior good data is kept when the new run is weaker, and a snapshot is saved so you can compare versions in View.\n' +
        'Cancel → create a new, separate scrape.'
      );
      if (append) {
        mode = 'append';
        existingScrapeId = existing.scrapeId;
      }
    }

    if (uploadOnlyCb && uploadOnlyCb.checked && !pendingUploadFiles.length) {
      setStatus('Uploaded HTML only is enabled — select one or more .html or .zip files.', 'error');
      return;
    }

    analyzeSubmitInFlight = true;
    if (runBtn) runBtn.disabled = true;
    let uploadedHtml;
    try {
      uploadedHtml = await buildUploadedHtmlPayload();
    } catch (e) {
      analyzeSubmitInFlight = false;
      if (runBtn) runBtn.disabled = false;
      setStatus('Could not prepare uploaded files: ' + (e && e.message || e), 'error');
      return;
    }
    const modeLabel = mode === 'append' ? 'appending to existing scrape' : 'running new scrape';
    setStatus((uploadOnly ? 'Processing upload for ' : 'Crawling ') + url + ' for ' + getScopeLabel(scope).toLowerCase() + ' (' + modeLabel + ') \u2026', 'info');
    resultsEl.hidden = true;

    const estMs = estimateAnalyzeDurationMs({
      crawler: (crawlerJsCb && crawlerJsCb.checked) ? 'js' : 'fetch',
      include: runOptions,
      hasUpload: pendingUploadFiles.length > 0,
    });
    const phases = [
      'Crawling (light sample)',
      (crawlerJsCb && crawlerJsCb.checked) ? 'Rendering JS (Playwright)' : 'Extracting page content',
      runOptions.analysis ? 'Brand core (about, tone, imagery, channels)' : null,
      runOptions.campaigns || runOptions.personas || runOptions.stakeholders ? 'Audiences (campaigns, personas, stakeholders)' : null,
      runOptions.segments ? 'Audience segments' : (runOptions.analysis ? 'Industry classification' : null),
      runOptions.demoWebsite ? 'Demo website (upload → site clone)' : null,
      runOptions.llmDemoConfig ? 'Competitor analysis' : null,
      'Saving',
    ].filter(Boolean);
    startProgress(estMs, phases, { bottomDock: true });

    try {
      pendingAsyncScrapeId = null;
      const analyzeUrl = withScopeQuery(directCfAnalyzeUrl());
      const authHeaders = await getScopeAuthHeaders();
      const resp = await fetchWithRetry(analyzeUrl, {
        method: 'POST',
        headers: Object.assign({ 'Content-Type': 'application/json' }, authHeaders || {}),
        body: JSON.stringify({
          url: url,
          sandbox: scope.scopeType === 'sandbox' ? scope.scopeId : '',
          scopeType: scope.scopeType,
          scopeId: scope.scopeId,
          mode: mode,
          existingScrapeId: existingScrapeId,
          businessType: btypeSel && btypeSel.value,
          country: countrySel && countrySel.value,
          maxPages: pagesInput ? clampPages(pagesInput.value) : 3,
          crawler: (crawlerJsCb && crawlerJsCb.checked) ? 'js' : 'fetch',
          include: { ...runOptions },
          useUploadedHtmlFallback: !!(uploadFallbackCb && uploadFallbackCb.checked),
          uploadOnly: !!(uploadOnlyCb && uploadOnlyCb.checked),
          uploadedHtml: uploadedHtml,
          customerName: (customerNameInput && customerNameInput.value.trim()) || '',
          recipe: recipeInput(),
          regenerateDemoWebsite: !!(runOptions.demoWebsite && regenerateDemoCb && regenerateDemoCb.checked),
          overwriteDemoWebsite: !!(runOptions.demoWebsite && regenerateDemoCb && regenerateDemoCb.checked),
          labOwnerHandle: getLabOwnerHandle(),
        }),
      }, {
        retries: 2,
        onRetry: (n, status) => setStatus('Warming Cloud Run (retry ' + n + ' of 2, previous response ' + status + ') \u2026 this is normal after idle periods.', 'info'),
      });
      const data = await resp.json().catch(() => ({}));
      const headerScrapeId = resp.headers.get('x-brand-scrape-id') || data.scrapeId;

      if (resp.status === 202) {
        pendingAsyncScrapeId = String(data.scrapeId || headerScrapeId || '');
        if (!pendingAsyncScrapeId) {
          setStatus('Server returned 202 but no scrape id. Try again.', 'error');
          stopProgress();
          return;
        }
        setStatus(
          data.alreadyQueued
            ? 'This scrape is already queued or running. The history list will update when it finishes.'
            : 'Scrape accepted — crawl and analysis are running in the background. Watch the history row for status.',
          'info',
        );
        loadHistory().then(function () {
          focusScrapeCard(pendingAsyncScrapeId, { allowFallbackActive: true });
        });
        startScrapePoll(pendingAsyncScrapeId, {
          progressPhases: phases,
          onPartial: function (row) {
            const sid = row && row.scrapeId;
            if (!sid) return;
            scopedFetch('/api/brand-scraper/scrapes/' + encodeURIComponent(sid))
              .then(function (r) { return r.json().then(function (j) { return { r: r, j: j }; }); })
              .then(function (o) {
                if (!o.r.ok) return;
                renderResults(Object.assign({}, o.j, { crawl: o.j.crawlSummary }));
              })
              .catch(function () { /* ignore */ });
          },
          onTerminal: function (row, st, timedOut) {
            if (!row && !timedOut) {
              loadHistory({ quiet: true }).then(function () {
                focusScrapeCard(pendingAsyncScrapeId, { allowFallbackActive: true });
              });
              setStatus('Syncing scrape card… auto-scrolling to recent scrapes so you can watch progress.', 'info');
              return;
            }
            if (timedOut || !row) {
              pendingAsyncScrapeId = null;
              if (runBtn) runBtn.disabled = false;
              setStatus('Stopped watching this scrape after the timeout window. Auto-refresh the history list and retry if it still looks stuck.', 'info');
              stopProgress();
              return;
            }
            if (st === 'failed') {
              pendingAsyncScrapeId = null;
              if (runBtn) runBtn.disabled = false;
              setStatus('Scrape failed: ' + (row.scrapeError || 'Unknown error'), 'error');
              stopProgress();
              loadHistory();
              return;
            }
            if (st !== 'complete') {
              pendingAsyncScrapeId = null;
              if (runBtn) runBtn.disabled = false;
              stopProgress();
              loadHistory();
              return;
            }
            const sid = row.scrapeId;
            finishAnalyzeWithDetail(sid, getScopeLabel(scope), function () {
              pendingAsyncScrapeId = null;
              if (runBtn) runBtn.disabled = false;
            });
          },
        });
        return;
      }

      if (headerScrapeId) {
        loadHistory();
        startScrapePoll(headerScrapeId, {});
      }
      if (!resp.ok) {
        let msg = 'Analysis failed: ' + (data.error || resp.statusText);
        if (data.details && data.details.byReason) {
          msg += '\n\nFailure breakdown: ' + Object.entries(data.details.byReason).map(([k,v]) => k + ' × ' + v).join(', ') + '.';
        }
        if (data.partial && data.partial.crawl) {
          setStatus(msg + '\n\nShowing partial scrape diagnostics below.', 'error');
          stopProgress();
          renderResults(data.partial);
          return;
        }
        setStatus(msg, 'error');
        stopProgress();
        return;
      }
      const actionVerb = data.appended ? 'Appended to existing scrape' : 'Saved as new scrape';
      const sid = data.scrapeId || headerScrapeId;
      if (!isFullDetailReadyForDone(data) && sid) {
        setProgressPhaseBoth('Finalising…');
        finishAnalyzeWithDetail(sid, getScopeLabel(scope), function () {
          if (runBtn) runBtn.disabled = false;
        });
      } else {
        setStatus('Done \u2014 crawled ' + (data.crawl && data.crawl.pagesScraped) + ' pages in ' +
          (data.elapsedMs ? (data.elapsedMs / 1000).toFixed(1) + 's' : '') + '. ' + actionVerb + ' in ' + getScopeLabel(scope) + '.', 'info');
        stopProgress({ success: true });
        renderResults(data);
        loadHistory();
      }
    } catch (e) {
      setStatus('Network error: ' + (e && e.message || e), 'error');
      stopProgress();
    } finally {
      analyzeSubmitInFlight = false;
      if (!pendingAsyncScrapeId) stopScrapePoll();
      if (!pendingAsyncScrapeId && !analyzeAwaitingDetailHydrate && runBtn) runBtn.disabled = false;
    }
  });

  // Capability → function-URL map for the traffic-light health checks.
  const HEALTHCHECK_URLS = {
    get analyze() { return directCfAnalyzeUrl(); },
    get classify() { return directCfClassifyUrl(); },
    get export() { return directCfExportUrl(); },
  };

  async function pingFunction(url) {
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 6000);
      const resp = await fetch(url, {
        method: 'OPTIONS',
        signal: ctrl.signal,
        headers: { 'Access-Control-Request-Method': 'POST' },
      });
      clearTimeout(timer);
      // Cloud Functions v2 returns 204 for OPTIONS preflight when CORS is set.
      return resp.ok || resp.status === 204;
    } catch (_e) {
      return false;
    }
  }

  function applyLight(key, isOk) {
    const cards = document.querySelectorAll('.brand-scraper-card[data-healthcheck="' + key + '"]');
    cards.forEach(card => {
      const light = card.querySelector('.brand-scraper-card-light');
      if (!light) return;
      light.classList.remove('is-checking');
      light.classList.toggle('is-ok', !!isOk);
      light.classList.toggle('is-fail', !isOk);
      light.title = isOk ? 'Function healthy — CORS preflight OK' : 'Function did not respond — check deployment';
    });
  }

  async function runHealthChecks() {
    const keys = Object.keys(HEALTHCHECK_URLS);
    await Promise.all(keys.map(async k => {
      const ok = await pingFunction(HEALTHCHECK_URLS[k]);
      applyLight(k, ok);
    }));
  }

  // Hide wrappers whose <img> fails to load (403, hotlink-blocked, DNS, expired signed URL).
  // Image <error> events don't bubble, so use capture-phase listener.
  function hideBrokenImageWrapper(img) {
    const wrapper = img.closest('figure, a');
    if (wrapper) {
      wrapper.style.display = 'none';
      wrapper.setAttribute('data-broken', 'true');
    } else {
      img.style.display = 'none';
    }
  }
  function attachBrokenImgHandler(root) {
    if (!root) return;
    root.addEventListener('error', (evt) => {
      const t = evt.target;
      if (t && t.tagName === 'IMG') hideBrokenImageWrapper(t);
    }, true);
  }
  attachBrokenImgHandler(resultsEl);
  attachBrokenImgHandler(historyListEl);

  // Initial load — wait a tick so the sidebar/sandbox sync can settle.
  setTimeout(() => { applyStoredCountry(); loadHistory(); runHealthChecks(); loadModelConfig(); }, 300);
})();
