(function (root) {
  'use strict';
  const config = root.LabDemoRecipe;
  const loyalty = config.presentation.recipeId === 'loyalty.v1';
  let epoch = 0, active = null, started = false, reloadPending = false, setupHandle = null, revisionInvalidated = false;
  const regenerationMessage = 'Recipe instance changed. Regenerate this preview from the exact saved instance and revision before further live actions.';
  const stable = value => JSON.stringify(value && typeof value === 'object'
    ? Array.isArray(value) ? value.map(item => JSON.parse(stable(item))) :
      Object.fromEntries(Object.keys(value).sort().map(key => [key, JSON.parse(stable(value[key]))])) : value);
  const sandbox = () => root.AepGlobalSandbox.getSandboxName();
  const authUser = () => root.firebase?.auth().currentUser;
  function status(message) {
    const node = document.getElementById(loyalty ? 'loyaltyStatus' : 'tuiLiveStatus');
    if (node) node.textContent = message;
    const setupStatus = document.getElementById('labDemoRecipeStatus');
    if (setupStatus) setupStatus.textContent = message;
  }
  function script(src) {
    return new Promise((resolve, reject) => {
      const element = document.createElement('script');
      element.src = new URL(src, document.baseURI).href;
      element.onload = resolve;
      element.onerror = () => reject(new Error('Could not load ' + src));
      document.body.append(element);
    });
  }
  function invalidate({ reload = true, message = 'Context changed. Reloading the isolated preview; previous setup and profile state are invalid.' } = {}) {
    epoch++; active = null;
    setupHandle?.invalidate();
    root.DemoProfileDrawer?.clearDrawerVisitorState();
    root.dispatchEvent(new CustomEvent('aep-demo-recipe-invalidated'));
    status(message);
    if (reload && started && !reloadPending) {
      reloadPending = true;
      root.location.reload();
    }
  }
  function check(token, uid, selectedSandbox) {
    if (token !== epoch || authUser()?.uid !== uid || sandbox() !== selectedSandbox) {
      throw new Error('Authentication or sandbox changed. Previous recipe setup is invalid.');
    }
  }
  async function get(url, headers) {
    const response = await fetch(url, { headers, cache: 'no-store', signal: AbortSignal.timeout(30000) });
    const body = await response.json();
    if (!response.ok || body.ok === false || body.error) {
      throw new Error(typeof body.error === 'string' ? body.error : body.message || 'Setup read failed: HTTP ' + response.status);
    }
    return body;
  }
  root.DemoRecipeRuntime = Object.freeze({
    assertContext({ browser = true, challengeId } = {}) {
      if (!active || active.uid !== authUser()?.uid || active.sandbox !== sandbox()) {
        throw new Error('Resolve the exact authorised recipe instance before using live APIs.');
      }
      if (challengeId && !active.bindings.loyalty?.challengeIds.includes(challengeId)) {
        throw new Error('This challenge is not bound to the reviewed recipe instance.');
      }
      if (loyalty && document.getElementById('loyaltySurface') &&
          (document.getElementById('loyaltySurface').value !== root.LoyaltyDemoConfig.contentCardSurface ||
           document.getElementById('loyaltyTenant').value !== root.envBarConfig.decisioning.eventTenantNamespace)) {
        throw new Error('Recipe surface or tenant differs from the reviewed private binding.');
      }
      if (!browser) return;
      const scripts = [...document.scripts].filter(element => element.src.startsWith('https://assets.adobedtm.com/'));
      if (!scripts.length || scripts.some(element => element.src !== active.bindings.tags.libraryUrl)) {
        throw new Error('Load only the Tags library approved for this recipe instance.');
      }
      if (root.DemoLabEdgeConfig?.readDatastreamId() !== active.bindings.event.datastreamId) {
        throw new Error('The active event datastream differs from this recipe binding. No request sent.');
      }
    },
    assertProfileBindings(data, groups) {
      this.assertContext({ browser: false });
      for (const group of groups) {
        const binding = active.bindings.profile.find(item => item.industry === group.industry);
        const current = data.industries?.[group.industry];
        if (!binding || current?.schemaId !== binding.schemaId ||
            current.datasetId !== binding.datasetId || current.dataflowId !== binding.flowId) {
          throw new Error('The profile write is not bound to its exact reviewed schema, dataset and dataflow: ' + group.industry);
        }
      }
    },
    assertLoyaltyNamespace(namespace) {
      this.assertContext({ browser: false });
      if (namespace !== active.bindings.loyalty?.namespace) throw new Error('Adobe Loyalty namespace differs from the reviewed recipe binding.');
    },
  });
  async function boot(user) {
    const token = ++epoch, uid = user?.uid, selectedSandbox = sandbox();
    if (revisionInvalidated) { status(regenerationMessage); return; }
    if (!uid) { status('Branded preview only. Sign in to resolve private demo setup.'); return; }
    if (!config.instanceId) {
      status('Branded preview only. Save reviewed bindings in Demo setup, then regenerate with the returned instance ID and revision.');
      return;
    }
    if (!selectedSandbox) { status('Select an authorised sandbox to resolve the recipe instance.'); return; }
    try {
      const headers = await root.AepLabSandboxSync.getAuthHeaders();
      check(token, uid, selectedSandbox);
      const query = new URLSearchParams({ action: 'instance', instanceId: config.instanceId, sandbox: selectedSandbox });
      const { instance } = await get('/api/lab/demo-setup?' + query, headers);
      check(token, uid, selectedSandbox);
      if (!instance || instance.instanceId !== config.instanceId || instance.revision !== config.revision ||
          stable(instance.presentation) !== stable(config.presentation)) {
        throw new Error('Recipe instance revision or presentation does not match this immutable preview. Regenerate from the reviewed instance.');
      }
      const bindings = instance.bindings;
      if (!bindings?.tags || !bindings.event || !bindings.profile?.length || !bindings.decisioning?.entities?.length) {
        throw new Error('Profile, event, Tags and exact Decisioning bindings are required. Complete Demo setup; no live engine was started.');
      }
      const pageUrl = new URL(config.pagePath, location.origin).href;
      const placements = (bindings.placements || []).filter(placement => placement.pageUrl === pageUrl);
      const surface = mount => {
        const matches = placements.filter(placement => placement.mount === mount);
        if (matches.length !== 1) throw new Error('Bind exactly one supported placement for ' + config.pagePath + mount + '.');
        const page = new URL(matches[0].pageUrl);
        return 'web://' + page.host + page.pathname + mount;
      };
      const decisioning = root.envBarConfig.decisioning;
      decisioning.getTargetPageUrl = () => pageUrl;
      if (loyalty) {
        if (!bindings.loyalty) throw new Error('This recipe requires explicit Loyalty bindings.');
        root.LoyaltyDemoConfig.contentCardSurface = surface('#ContentCardContainerLoyalty');
        decisioning.featuredOffersSurface = surface('#featured-offers');
        decisioning.surfaces = [root.LoyaltyDemoConfig.contentCardSurface, decisioning.featuredOffersSurface];
      } else {
        decisioning.heroSurface = surface('#hero-banner');
        decisioning.surfaces = [decisioning.heroSurface];
      }
      const schema = await get('/api/schema-viewer/registry?' + new URLSearchParams({
        sandbox: selectedSandbox, schemaId: bindings.event.schemaId,
      }), headers);
      check(token, uid, selectedSandbox);
      const tenant = schema.schema?.['meta:tenantNamespace'];
      if (typeof tenant !== 'string' || !/^_?[A-Za-z][A-Za-z0-9]*$/.test(tenant)) {
        throw new Error('The reviewed event schema did not declare one tenant namespace. Resolve its schema metadata before running.');
      }
      decisioning.eventTenantNamespace = '_' + tenant.replace(/^_/, '');
      active = { uid, sandbox: selectedSandbox, bindings };
      root.SiteCloneDecisioningBoot.boot(root.envBarConfig, { force: true });
      if (started) return;
      started = true;
      if (loyalty) {
        document.getElementById('loyaltyMobilePreview').hidden = false;
        document.getElementById('loyaltyWebPreview').hidden = true;
        document.querySelectorAll('[data-loyalty-preview]').forEach(button => { button.disabled = false; });
      }
      await script(loyalty ? 'lloyds-loyalty-demo.js?v=canonical-demo-recipes-v1' : 'tui-decisioning-demo.js?v=canonical-demo-recipes-v1');
      check(token, uid, selectedSandbox);
      status('Private bindings resolved. Browser and downstream runtime acceptance remain separate.');
      if (loyalty && config.channel === 'web') {
        document.querySelector('[data-loyalty-preview="web"]')?.click();
      }
    } catch (error) {
      if (token === epoch) { active = null; status('Branded preview only. ' + error.message); }
      console.error('[Demo recipe setup]', error);
    }
  }
  root.envBar.ready().then(async () => {
    root.SiteCloneDecisioningBoot.setRunAction(() => {
      throw new Error('Resolve the authorised recipe bindings before running a live decision.');
    });
    const extension = document.getElementById('aepDemoExtensions');
    if (extension) {
      const mount = document.createElement('section');
      mount.id = 'labDemoRecipeSetup';
      const setupStatus = document.createElement('p');
      setupStatus.id = 'labDemoRecipeStatus';
      setupStatus.setAttribute('role', 'status');
      setupStatus.setAttribute('aria-live', 'polite');
      mount.append(setupStatus);
      extension.append(mount);
      await script('lab-demo-setup.js?v=recipe-v1');
      setupHandle = root.LabDemoSetup.mount(mount, { instanceId: config.instanceId, sandbox,
        presentation: config.presentation,
        getAuthHeaders: () => root.AepLabSandboxSync.getAuthHeaders(),
        onInstance: instance => {
          if (!instance || instance.instanceId !== config.instanceId || instance.revision !== config.revision ||
              stable(instance.presentation) !== stable(config.presentation)) {
            revisionInvalidated = true;
            invalidate({ reload: false, message: regenerationMessage });
          }
        } });
    }
    root.addEventListener('aep-global-sandbox-change', () => {
      invalidate();
      if (!started && !reloadPending) void boot(authUser());
    });
    ['aep-access-scope-change', 'aep-access-forced-logout', 'aep-sandbox-grant-denied']
      .forEach(event => root.addEventListener(event, invalidate));
    root.firebase.auth().onAuthStateChanged(user => {
      if (active && user?.uid !== active.uid) invalidate();
      if (!started && !reloadPending) void boot(user);
    });
  }).catch(error => { status('Recipe initialization failed: ' + error.message); console.error('[Demo recipe setup]', error); });
})(window);
