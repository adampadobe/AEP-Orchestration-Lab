(function () {
  'use strict';
  const byId = id => document.getElementById(id);
  const form = byId('recipeCreateForm'), recipe = byId('brandScraperRecipe');
  const scrapeSelect = byId('recipeScrape'), imageSelect = byId('recipeImage');
  const build = byId('recipeBuild'), useImages = byId('recipeUseImages');
  const confirmReplace = byId('recipeConfirmReplace');
  const mobileMenu = byId('recipeMobileMenu'), sidebar = byId('recipeSidebar');
  const mobile = matchMedia('(max-width: 768px)');
  function menu(open) {
    open = mobile.matches && open;
    document.body.classList.toggle('recipe-mobile-menu-open', open);
    mobileMenu.setAttribute('aria-expanded', String(open));
    mobileMenu.textContent = open ? 'Close menu' : 'Open menu';
    sidebar.inert = mobile.matches && !open;
    if (mobile.matches && !open) sidebar.setAttribute('aria-hidden', 'true');
    else sidebar.removeAttribute('aria-hidden');
  }
  mobileMenu.addEventListener('click', () => menu(mobileMenu.getAttribute('aria-expanded') !== 'true'));
  mobile.addEventListener('change', () => menu(false));
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && mobileMenu.getAttribute('aria-expanded') === 'true') {
      menu(false);
      mobileMenu.focus();
    }
  });
  document.addEventListener('click', event => {
    if (mobileMenu.getAttribute('aria-expanded') !== 'true' || mobileMenu.contains(event.target)) return;
    if (!sidebar.contains(event.target) || event.target.closest('a')) menu(false);
  });
  menu(false);
  const supported = ['loyalty.v1', 'decisioning.v1'];
  const query = new URLSearchParams(location.search);
  let epoch = 0, source = null, images = [], imageWorkspace = '', busy = false, uncertain = false;
  const value = id => byId(id).value.trim();
  const scope = () => window.AepAccessScope.getScope();
  const scopeKey = s => s.scopeType + ':' + s.scopeId;
  const user = () => window.firebase?.apps.length ? window.firebase.auth().currentUser : null;
  const context = () => ({ epoch, scope: scope(), uid: user()?.uid });
  function current(ctx) {
    return epoch === ctx.epoch && scopeKey(scope()) === scopeKey(ctx.scope) && user()?.uid === ctx.uid;
  }
  function assertCurrent(ctx) {
    if (!current(ctx)) throw new Error('Account or scope changed. Reload the sources before building.');
  }
  function status(id, message, error = false) {
    byId(id).textContent = message;
    byId(id).classList.toggle('is-error', error);
  }
  function option(select, label, id = '') {
    const item = document.createElement('option');
    item.value = id;
    item.textContent = label;
    select.appendChild(item);
  }
  function resetSelect(select, label) {
    select.replaceChildren();
    option(select, label);
  }
  function scopedUrl(path, s) {
    if (!s.scopeId) throw new Error('Select an authorized sandbox or workspace first.');
    const url = new URL(path, location.origin);
    if (s.scopeType === 'workspace') {
      url.searchParams.set('scopeType', 'workspace');
      url.searchParams.set('scopeId', s.scopeId);
    } else url.searchParams.set('sandbox', s.scopeId);
    return url.href;
  }
  async function request(url, ctx, body) {
    const headers = await window.AepLabSandboxSync.getAuthHeaders();
    assertCurrent(ctx);
    if (!user() || user().isAnonymous || !headers.Authorization) {
      throw new Error('Sign in to the Lab to read authorized sources and build a preview.');
    }
    let response;
    try {
      response = await fetch(url, { method: body ? 'POST' : 'GET',
        headers: { ...headers, ...(body ? { 'Content-Type': 'application/json' } : {}) },
        ...(body ? { body: JSON.stringify(body) } : {}) });
    } catch (error) {
      if (body) error.uncertain = true;
      throw error;
    }
    assertCurrent(ctx);
    let result;
    try { result = await response.json(); }
    catch {
      throw Object.assign(new Error('Unreadable server response (HTTP ' + response.status + ').'),
        { uncertain: !!body });
    }
    if (!response.ok || result?.ok === false) {
      throw Object.assign(new Error(result?.error || 'Request failed (HTTP ' + response.status + ').'),
        { uncertain: !!body && response.status >= 500 });
    }
    return result;
  }
  function checkedSource(record, ctx, id) {
    if (!record || record.scrapeId !== id || record.scrapeStatus !== 'complete' ||
        record.scopeType !== ctx.scope.scopeType || record.scopeId !== ctx.scope.scopeId) {
      throw new Error('Choose a completed scrape in the current authorized scope. Refresh the list.');
    }
    return record;
  }
  function framing() {
    const label = recipe.value === 'loyalty.v1' ? 'Create a Loyalty demo'
      : recipe.value === 'decisioning.v1' ? 'Create a Decisioning demo' : 'Create from recipe';
    byId('recipeCreateHeading').textContent = label;
    document.title = label + ' - AEP Orchestration Lab';
    if (supported.includes(recipe.value)) query.set('recipe', recipe.value);
    else query.delete('recipe');
    history.replaceState(null, '', location.pathname + (query.size ? '?' + query.toString() : ''));
    // The ordinary scraper remains its own workflow; returnTo never selects a recipe there.
    byId('recipeNewScrape').href = 'brand-scraper.html?returnTo=' +
      encodeURIComponent('demo-recipe-create.html?' + query.toString());
    byId('recipeScope').textContent = 'Current source scope: ' + scopeKey(scope());
  }
  function clearSource() {
    source = null;
    confirmReplace.checked = false;
    byId('recipeWebsite').value = '';
  }
  function invalidate(message) {
    epoch++;
    clearSource();
    images = [];
    imageWorkspace = '';
    resetSelect(scrapeSelect, 'Reload completed scrapes');
    resetSelect(imageSelect, 'Reload your images');
    byId('recipePreviewLinks').hidden = true;
    status('recipeSourceStatus', message);
    status('recipeImageStatus', 'Reload Image Hosting for the current account.');
    framing();
    // An in-flight build may have committed even after the browser context changes.
    if (busy) {
      uncertain = true;
      status('recipeBuildStatus', 'Context changed during a build. Inspect its original scrape history; do not resubmit.', true);
    }
    build.disabled = uncertain;
  }
  async function loadScrapes() {
    const ctx = context(), button = byId('recipeLoadScrapes');
    clearSource();
    resetSelect(scrapeSelect, 'Choose a completed scrape');
    button.disabled = true;
    status('recipeSourceStatus', 'Loading completed scrapes...');
    try {
      const result = await request(scopedUrl('/api/brand-scraper/scrapes', ctx.scope), ctx);
      if (!Array.isArray(result.items) || result.scopeType !== ctx.scope.scopeType || result.scopeId !== ctx.scope.scopeId) {
        throw new Error('The server did not return a scrape list for this scope.');
      }
      const completed = result.items.filter(item => item.scrapeStatus === 'complete');
      completed.forEach(item => {
        checkedSource(item, ctx, item.scrapeId);
        if (typeof item.scrapeId !== 'string' || !item.scrapeId) throw new Error('Invalid scrape identifier in list.');
        option(scrapeSelect, (item.customerName || item.brandName || item.scrapeId) + ' - ' +
          (item.url || item.baseUrl || 'uploaded source'), item.scrapeId);
      });
      status('recipeSourceStatus', completed.length ? 'Choose a completed scrape to load its saved brand context.'
        : 'No completed scrapes in this scope. Scrape a new brand, then return and refresh.');
    } catch (error) {
      if (current(ctx)) {
        resetSelect(scrapeSelect, 'Could not load scrapes');
        status('recipeSourceStatus', error.message, true);
      }
    } finally { button.disabled = false; }
  }
  async function selectScrape() {
    const ctx = context(), id = scrapeSelect.value;
    clearSource();
    if (!id) return;
    status('recipeSourceStatus', 'Loading saved brand context...');
    try {
      const record = checkedSource(await request(scopedUrl('/api/brand-scraper/scrapes/' +
        encodeURIComponent(id), ctx.scope), ctx), ctx, id);
      if (scrapeSelect.value !== id) return;
      source = record;
      byId('brandScraperCustomerName').value = record.customerName || record.brandName || '';
      byId('recipeWebsite').value = record.url || record.baseUrl || 'Uploaded HTML source';
      status('recipeSourceStatus', 'Completed scrape loaded. Review the customer name and recipe settings.');
    } catch (error) {
      if (current(ctx) && scrapeSelect.value === id) status('recipeSourceStatus', error.message, true);
    }
  }
  function imageUrl(item) {
    if (typeof item.cdnUrl !== 'string' || !item.cdnUrl) throw new Error('Image metadata is missing its published CDN URL.');
    const url = new URL(item.cdnUrl, location.origin);
    if (url.protocol !== 'https:' || url.username || url.password) throw new Error('Published logo must use HTTPS without credentials.');
    return url.href;
  }
  async function loadImages() {
    const ctx = context(), button = byId('recipeLoadImages'), previous = imageSelect.value;
    images = [];
    imageWorkspace = '';
    resetSelect(imageSelect, 'Choose an existing image');
    button.disabled = true;
    status('recipeImageStatus', 'Loading your owned Image Hosting workspace...');
    try {
      const owned = await request('/api/image-hosting/sandboxes-used', ctx);
      if (!Array.isArray(owned.sandboxes)) throw new Error('The server did not return owned Image Hosting workspaces.');
      if (!owned.sandboxes.length) throw new Error(owned.reason || 'An owned Image Hosting workspace is required.');
      if (owned.sandboxes.length !== 1 || !owned.sandboxes[0].name) throw new Error('Image Hosting did not resolve one owned workspace.');
      const workspace = owned.sandboxes[0].name;
      let cursor = '', items = [];
      const seen = new Set();
      do {
        const url = new URL('/api/image-hosting/library', location.origin);
        url.searchParams.set('sandbox', workspace);
        url.searchParams.set('limit', '100');
        if (cursor) url.searchParams.set('cursor', cursor);
        const page = await request(url.href, ctx);
        if (!Array.isArray(page.items)) throw new Error('The server did not return an image list.');
        items.push(...page.items);
        cursor = page.nextCursor || '';
        if (typeof cursor !== 'string' || (cursor && seen.has(cursor))) throw new Error('Invalid or repeated image pagination cursor. Reload your images.');
        seen.add(cursor);
      } while (cursor);
      items = items.filter(item => !item.isFolderMarker && /^image\//.test(item.contentType || ''));
      items.forEach(item => {
        if (item.sandbox !== workspace || !item.relPath) throw new Error('Image metadata does not match the owned workspace.');
        imageUrl(item);
      });
      images = items;
      imageWorkspace = workspace;
      items.forEach(item => option(imageSelect, item.relPath, item.relPath));
      if (items.some(item => item.relPath === previous)) imageSelect.value = previous;
      status('recipeImageStatus', items.length ? 'Published images from your owned workspace: ' + workspace + '. Choose a reviewed logo.'
        : 'No published images in your owned workspace. Open Image Hosting to manage your files separately.');
    } catch (error) {
      if (current(ctx)) {
        resetSelect(imageSelect, 'Could not load images');
        status('recipeImageStatus', error.message, true);
      }
    } finally { button.disabled = false; }
  }
  function recipeInput() {
    if (!supported.includes(recipe.value)) throw new Error('Choose Loyalty or Decisioning to build a recipe preview.');
    const name = value('brandScraperCustomerName');
    if (!name) throw new Error('Enter a customer name for the recipe presentation.');
    const industry = value('brandScraperRecipeIndustry'), adapter = value('brandScraperRecipeAdapter');
    if (adapter !== 'none' && (industry !== 'travel' || recipe.value !== 'decisioning.v1')) {
      throw new Error('Travel scenario adapters require the Decisioning recipe and an explicit Travel industry.');
    }
    const currency = value('brandScraperRecipeCurrency'), locale = value('brandScraperRecipeLocale');
    if (!/^[A-Z]{3}$/.test(currency)) throw new Error('Purchase currency must be a three-letter uppercase code.');
    try { if (!locale || !Intl.getCanonicalLocales(locale).length) throw new Error(); }
    catch { throw new Error('Enter a valid BCP-47 locale, such as en-GB.'); }
    let logoUrl = value('brandScraperRecipeLogo');
    if (useImages.checked) {
      const selected = images.find(item => item.relPath === imageSelect.value && item.sandbox === imageWorkspace);
      if (!selected) throw new Error('Use my Image Hosting is enabled. Load and choose an existing published logo.');
      logoUrl = imageUrl(selected);
    }
    if (logoUrl) {
      const url = new URL(logoUrl);
      if (url.protocol !== 'https:' || url.username || url.password) throw new Error('Approved logo must use HTTPS without credentials.');
    }
    let products;
    if (value('brandScraperRecipeProducts')) {
      try { products = JSON.parse(value('brandScraperRecipeProducts')); }
      catch { throw new Error('Reviewed products must be valid JSON.'); }
      if (!Array.isArray(products) || products.length > 30 || products.some(item =>
        !item || typeof item.sku !== 'string' || !item.sku.trim() || typeof item.name !== 'string' ||
        !item.name.trim() || !Number.isFinite(item.price) || item.price < 0 ||
        Object.keys(item).some(key => !['sku', 'name', 'price'].includes(key)))) {
        throw new Error('Reviewed products must be an array of up to 30 sku/name/nonnegative price objects.');
      }
    }
    const input = { presentation: { contractVersion: 1, recipeId: recipe.value,
      brand: { name, locale, ...(logoUrl ? { logoUrl } : {}) },
      scenario: { industry, currency, ...(recipe.value === 'decisioning.v1' ? { adapter } : {}),
        ...(products ? { products } : {}) } } };
    const instanceId = value('brandScraperRecipeInstance'), revision = value('brandScraperRecipeRevision');
    if (instanceId || revision) {
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(instanceId) ||
          !/^[1-9]\d*$/.test(revision) || !Number.isSafeInteger(Number(revision))) {
        throw new Error('Provide both a private instance UUID and a positive exact revision.');
      }
      input.reference = { instanceId, revision: Number(revision) };
    }
    return input;
  }
  function previewLinks(demo) {
    const links = [];
    for (const [label, raw] of [['Open web preview', demo.profileViewerDemoHref || demo.path],
      ['Open mobile preview', demo.profileViewerMobileDemoHref || demo.mobilePath]]) {
      if (!raw) throw Object.assign(new Error('Build returned no paired preview URL. Inspect the original scrape history.'), { uncertain: true });
      const url = new URL(raw, location.origin + '/profile-viewer/');
      if (url.origin !== location.origin || !url.pathname.startsWith('/profile-viewer/') ||
          !url.pathname.endsWith('.html') || url.search || url.hash) {
        throw Object.assign(new Error('Build returned an unexpected preview URL. Inspect history.'), { uncertain: true });
      }
      const link = document.createElement('a');
      link.href = url.href;
      link.textContent = label;
      links.push(link);
    }
    byId('recipePreviewLinks').replaceChildren(...links);
    byId('recipePreviewLinks').hidden = false;
  }
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (busy || uncertain) return;
    const ctx = context();
    let input;
    try {
      if (!source || source.scrapeId !== scrapeSelect.value) throw new Error('Load and choose a completed brand scrape first.');
      checkedSource(source, ctx, scrapeSelect.value);
      input = recipeInput();
      if (!confirmReplace.checked) throw new Error('Confirm that this build may replace the existing paired preview entrypoints before continuing.');
    } catch (error) { status('recipeBuildStatus', error.message, true); return; }
    busy = true;
    build.disabled = true;
    form.querySelectorAll('fieldset').forEach(field => { field.disabled = true; });
    byId('recipePreviewLinks').hidden = true;
    status('recipeBuildStatus', 'Checking the saved source before building...');
    let submitted = false;
    try {
      const id = source.scrapeId;
      checkedSource(await request(scopedUrl('/api/brand-scraper/scrapes/' + encodeURIComponent(id), ctx.scope), ctx), ctx, id);
      if (scrapeSelect.value !== id) throw new Error('Brand source changed. Review it before building.');
      const project = window.firebaseDatabaseConfig?.projectId;
      const origin = window.__AEP_LAB_CLOUD_FUNCTIONS_ORIGIN__ ||
        (project ? 'https://us-central1-' + project + '.cloudfunctions.net' : '');
      if (!origin) throw new Error('The Lab Cloud Functions project is not configured.');
      status('recipeBuildStatus', 'Building branded preview from saved analysis. This may take several minutes; do not resubmit.');
      submitted = true;
      const result = await request(scopedUrl(origin.replace(/\/+$/, '') + '/brandScraperAnalyze', ctx.scope), ctx,
        { mode: 'demo_build', existingScrapeId: id, sync: true, async: false,
          regenerateDemoWebsite: true, overwriteDemoWebsite: true,
          customerName: input.presentation.brand.name, recipe: input,
          sandbox: ctx.scope.scopeType === 'sandbox' ? ctx.scope.scopeId : '',
          scopeType: ctx.scope.scopeType, scopeId: ctx.scope.scopeId,
          labOwnerHandle: window.AepNavInDev?.getDemoNavOwnerHandle?.() || '' });
      if (result.scrapeId !== id || !result.demoWebsite ||
          !['created', 'regenerated', 'reused'].includes(result.demoWebsite.demoGenerationStatus || result.demoWebsite.status)) {
        throw Object.assign(new Error(result.demoWebsite?.error || 'Build did not confirm a branded preview. Inspect its original scrape history.'), { uncertain: true });
      }
      previewLinks(result.demoWebsite);
      status('recipeBuildStatus', 'Branded preview built. Open it below; use Demo setup in its environment panel for reviewed live bindings.');
    } catch (error) {
      if (submitted && (!current(ctx) || error.uncertain)) uncertain = true;
      if (current(ctx)) status('recipeBuildStatus', error.message +
        (uncertain ? ' Inspect the original scrape history before any new build; this request will not be retried.' : ''), true);
    } finally {
      busy = false;
      form.querySelectorAll('fieldset').forEach(field => { field.disabled = false; });
      build.disabled = uncertain;
    }
  });
  recipe.addEventListener('change', () => { byId('recipePreviewLinks').hidden = true; framing(); });
  function clearConfirmation(event) {
    if (event.target !== confirmReplace) confirmReplace.checked = false;
  }
  form.addEventListener('input', clearConfirmation);
  form.addEventListener('change', clearConfirmation);
  scrapeSelect.addEventListener('change', selectScrape);
  byId('recipeLoadScrapes').addEventListener('click', loadScrapes);
  byId('recipeLoadImages').addEventListener('click', loadImages);
  useImages.addEventListener('change', () => { byId('recipeImagePanel').hidden = !useImages.checked; });
  ['aep-global-sandbox-change', 'aep-access-scope-change', 'aep-access-forced-logout',
    'aep-sandbox-grant-denied'].forEach(name => window.addEventListener(name, () => invalidate('Account or scope changed. Reload completed scrapes.')));
  let lastUid = user()?.uid || '';
  if (window.firebase?.apps.length) window.firebase.auth().onAuthStateChanged(next => {
    const uid = next?.uid || '';
    if (uid !== lastUid) { lastUid = uid; invalidate('Lab account changed. Reload authorized sources.'); }
  });
  const requested = query.get('recipe');
  if (query.has('recipe') && !supported.includes(requested)) {
    byId('recipeUnsupported').hidden = false;
    byId('recipeUnsupported').textContent = 'Unsupported recipe: ' + requested + '. Return to Demo recipes to choose a supported recipe.';
    form.hidden = true;
  } else {
    if (requested) recipe.value = requested;
    framing();
  }
})();
