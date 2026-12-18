(function (global) {
  'use strict';
  const model = global.DecisioningDemoModel || global.TuiDecisioning, brand = model.brand || {};
  const prefix = brand.prefix || 'tuiDecisioning', $ = id => document.getElementById(id);
  const frame = $(brand.frameId || 'tui-visualiser'), profile = global.TuiDecisioningProfile;
  const viewName = brand.viewName || 'TUI Decisioning';
  const edited = new Set();
  const abandonedField = model.fields.find(field => field.key === 'abandoned');
  const abandonedPath = abandonedField ? profile.relative(abandonedField.path) : null;
  let loaded = null, version = 0, revision = 0, busy = false, pending = null, targets = [], tags;
  let appliedAbandoned, abandonmentEvent = null;
  const api = () => frame.contentWindow?.TuiDecisioningVisualiser;
  const context = () => ({ sandbox: global.AepGlobalSandbox.getSandboxName(),
    namespace: $(prefix + 'Ns').value.toLowerCase(), identifier: $('customerEmail').value.trim() });
  const same = (ctx, token) => {
    if (token !== version || JSON.stringify(ctx) !== JSON.stringify(context())) throw new Error('Identity or sandbox changed. Look up the current profile again.');
  };
  function message(text, error) {
    api()?.setBusy(busy);
    $('tuiLiveStatus').textContent = text; $('tuiLiveStatus').dataset.error = String(!!error);
    $('tuiApplyProfile').disabled = busy || !!pending || !edited.size;
    $('tuiRunDecision').disabled = busy;
  }
  function publish() { global.dispatchEvent(new CustomEvent('tui-profile-changed')); }
  function invalidate() {
    version++; revision++; loaded = null; pending = null; edited.clear();
    appliedAbandoned = undefined; abandonmentEvent = null;
    global.DemoProfileDrawer.clearDrawerVisitorState();
    api()?.setProfile(null); publish();
    if ($('cpDecisionMetadata')) $('cpDecisionMetadata').textContent = 'Context changed. No live decision for this identity.';
    message('Context changed. Look up the selected test profile.');
  }
  function isTest(data) { return data.rows.some(row => /^(xdm:)?testProfile$/.test(row.path) && profile.scalar(row) === true); }
  async function json(url, options) {
    const response = await fetch(url, { ...options, signal: AbortSignal.timeout(120000) });
    const data = await response.json();
    if (!response.ok || data.ok === false || data.error) throw new Error(typeof data.error === 'string' ? data.error : data.message || 'HTTP ' + response.status);
    return data;
  }
  async function table(ctx, token) {
    if (!ctx.sandbox || !ctx.identifier) throw new Error('Select a sandbox and enter a profile identifier.');
    if (brand.requiredSandbox && ctx.sandbox !== brand.requiredSandbox) throw new Error('This preview requires sandbox ' + brand.requiredSandbox + '.');
    const data = await json('/api/profile/table?' + new URLSearchParams(ctx)); same(ctx, token);
    if (data.found !== true || !Array.isArray(data.rows)) throw new Error('No profile found.');
    return data;
  }
  async function adopt(data, ctx, token) {
    same(ctx, token);
    const staged = api().getState();
    loaded = data;
    const values = profile.signals(data.rows, true);
    for (const key of edited) values[key] = staged[key];
    api().setProfile({ contextKey: JSON.stringify(ctx), state: values,
      firstName: data.rows.find(row => profile.relative(row.path) === 'person.name.firstName')?.value,
      email: data.profileEmail || ctx.identifier });
    const ok = await global.DemoProfileDrawer.loadProfileDataForDrawer(ctx.identifier, { updateMessage: false, sendApplicationLogin: false });
    same(ctx, token);
    if (!ok) throw new Error('Signals loaded, but profile drawer lookup failed. Retry lookup before editing.');
    publish();
  }
  async function lookup() {
    if (busy) return;
    const ctx = context(), token = version; busy = true; message('Looking up profile...');
    try {
      const data = await table(ctx, token); await adopt(data, ctx, token);
      message(isTest(data) ? 'Test profile loaded. Changes are staged until Apply; missing values remain Not set in the drawer.' : 'Profile loaded read-only. Apply and Run require a test profile.');
    } catch (error) {
      if (token === version) { loaded = null; api()?.setProfile(null); global.DemoProfileDrawer.clearDrawerVisitorState(); publish(); message(error.message, true); }
    } finally { busy = false; message($('tuiLiveStatus').textContent, $('tuiLiveStatus').dataset.error === 'true'); }
  }
  async function preflight(data, batch, ctx, token) {
    for (const group of batch.snapshots) {
      const config = data.industries[group.industry];
      const read = async () => {
        const auth = global.AepLabSandboxSync?.getAuthHeaders ? await global.AepLabSandboxSync.getAuthHeaders() : {};
        same(ctx, token);
        const query = new URLSearchParams({ sandbox: ctx.sandbox, schemaId: config.schemaId });
        const result = await json('/api/schema-viewer/registry?' + query, { method: 'GET', headers: auth, cache: 'no-store' });
        same(ctx, token);
        if (!result.schema) throw new Error('Cannot read ' + group.industry + ' write schema.');
        return result.schema;
      };
      const meta = await read();
      if (!/^\d+\.\d+$/.test(meta.version || '')) throw new Error('Missing current schema version.');
      const schema = await read();
      if (schema.version !== meta.version || !schema.properties) throw new Error('Current resolved schema unavailable.');
      for (const update of group.updates.filter(update => Object.hasOwn(batch.expected, update.path) || group.schemaPaths.includes(update.path))) {
        const leaf = profile.schemaLeaf(schema, config, update.path);
        const field = model.fields.find(field => profile.relative(field.path) === update.path);
        const type = typeof update.value;
        const types = Array.isArray(leaf?.type) ? leaf.type : [leaf?.type];
        if (!leaf || leaf.readOnly === true || !(types.includes(update.value === null ? 'null' : type) || types.includes('integer') && Number.isInteger(update.value)) ||
          field?.format && leaf.format !== field.format ||
          Array.isArray(leaf.enum) && !leaf.enum.includes(update.value) ||
          type === 'number' && (leaf.minimum !== undefined && update.value < leaf.minimum || leaf.maximum !== undefined && update.value > leaf.maximum)) {
          throw new Error('Write schema missing/incompatible field: ' + update.path + ' (' + group.industry + ', sandbox ' + ctx.sandbox +
            ', schema ' + config.schemaId + '). No profile changes sent; no automatic provisioning.');
        }
      }
    }
  }
  async function confirm(ctx, token) {
    const start = Date.now();
    while (pending && Date.now() - start < 120000) {
      same(ctx, token);
      message('Snapshots accepted. Waiting for profile readback... ' + Math.floor((Date.now() - start) / 1000) + 's');
      await new Promise(resolve => setTimeout(resolve, 1500)); same(ctx, token);
      const data = await table(ctx, token);
      if (!profile.differences(data.rows, pending).length) {
        const state = api().getState();
        for (const key of edited) {
          const field = model.fields.find(field => field.key === key);
          const path = profile.relative(field.path);
          if (Object.hasOwn(pending, path) && profile.valueForWrite(field, state[key]) === pending[path]) edited.delete(key);
        }
        pending = null; await adopt(data, ctx, token); return true;
      }
    }
    if (pending) throw new Error('AEP is still processing accepted changes. Run again to check readback; do not resend.');
    return true;
  }
  async function prepareAbandonment(data, batch, ctx, token) {
    if (!abandonedPath) return null;
    const path = abandonedPath;
    const previous = appliedAbandoned ?? profile.signals(data.rows).abandoned;
    if (batch.expected[path] !== true || previous === true) {
      console.info('[tui-abandoned-search] Skipped: no transition to abandoned search Yes.');
      return null;
    }
    const tenant = global.envBarConfig.decisioning.eventTenantNamespace;
    if (typeof tenant !== 'string' || !/^_[A-Za-z][A-Za-z0-9]*$/.test(tenant) ||
      ['_id', '_repo', '_experience', '_links'].includes(tenant)) throw new Error('Configure the reviewed event schema tenant before Apply.');
    if (!global.DemoTagsInjection?.ensureAlloyReady || !global.CdEdgeMounts?.buildIdentityMap) {
      throw new Error('Inject Tags with Web SDK before applying abandoned search.');
    }
    if (typeof global.DemoLabEdgeConfig?.edgeConfigOverrides !== 'function') {
      throw new Error('Lab datastream configuration is unavailable. Reload the page before Apply; no profile changes sent.');
    }
    const alloy = await global.DemoTagsInjection.ensureAlloyReady({ timeoutMs: 30000, storagePrefix: prefix });
    same(ctx, token);
    const identity = await alloy('getIdentity', { namespaces: ['ECID'] });
    same(ctx, token);
    const ecid = identity?.identity?.ECID;
    if (typeof ecid !== 'string' || !/^\d{10,}$/.test(ecid)) throw new Error('Active Web SDK browser ECID was not returned; no profile changes sent.');
    if (ctx.namespace === 'ecid' && ctx.identifier !== ecid) throw new Error('The selected ECID differs from the active Web SDK visitor. No profile changes sent.');
    return { alloy, attempted: false, payload: {
      ...global.DemoLabEdgeConfig.edgeConfigOverrides(),
      renderDecisions: false, personalization: { defaultPersonalizationEnabled: false },
      xdm: {
        eventType: 'abandoned.search',
        identityMap: global.CdEdgeMounts.buildIdentityMap({ ecid }, ctx.identifier, ctx.namespace),
        [tenant]: { identification: { core: { ecid, email: data.profileEmail } } },
        web: { webPageDetails: { URL: location.origin + location.pathname, name: viewName, viewName } },
      },
    } };
  }
  async function trackAbandonment(ctx, token) {
    if (!abandonmentEvent) return;
    if (abandonmentEvent.attempted) {
      console.info('[tui-abandoned-search] Skipped: this transition was already attempted; no automatic retry.');
      return;
    }
    same(ctx, token);
    const event = abandonmentEvent;
    // Reserve before sending: a failed response does not prove the event was not ingested.
    event.attempted = true;
    console.info('[tui-abandoned-search] Outbound payload', event.payload);
    try {
      const response = await event.alloy('sendEvent', event.payload);
      console.info('[tui-abandoned-search] Edge response', response);
      same(ctx, token);
    } catch (error) {
      console.error('[tui-abandoned-search] Tracking failed', error);
      throw new Error('Profile snapshots accepted, but abandoned.search tracking failed: ' + error.message + '. No automatic retry.');
    }
    await global.DemoProfileDrawer.refreshDrawerEventsForLoadedProfile();
    same(ctx, token);
  }
  async function apply() {
    if (busy || !edited.size) return;
    const ctx = context(), token = version; busy = true;
    let accepted = 0;
    try {
      if (global.LabDemoRecipe) global.DemoRecipeRuntime.assertContext();
      if (!ctx.sandbox) throw new Error('Select a sandbox before Apply.');
      if (pending) { await confirm(ctx, token); return; }
      message('Validating test profile and full writable snapshots...');
      const latest = await table(ctx, token);
      if (!isTest(latest)) throw new Error('Only AEP test profiles can be updated.');
      const batch = profile.snapshots(latest, api().getState(), [...edited]);
      if (global.LabDemoRecipe) global.DemoRecipeRuntime.assertProfileBindings(latest, batch.snapshots);
      await preflight(latest, batch, ctx, token);
      if (!latest.profileEmail?.includes('@')) throw new Error('Profile has no email identity for streaming.');
      const abandonment = await prepareAbandonment(latest, batch, ctx, token);
      for (const group of batch.snapshots) {
        same(ctx, token);
        const previousPending = pending;
        const expected = Object.fromEntries(group.updates.filter(row => Object.hasOwn(batch.expected, row.path)).map(row => [row.path, row.value]));
        // Reconcile interrupted responses by readback instead of resending.
        pending = { ...pending, ...expected };
        if (global.LabDemoRecipe) global.DemoRecipeRuntime.assertContext();
        const response = await global.postProfileUpdate({ sandbox: ctx.sandbox, industry: group.industry,
          email: latest.profileEmail, ecid: latest.ecid || undefined, updates: group.updates });
        same(ctx, token);
        if (!response.ok || response.data.ok === false) {
          if (!response.res || response.res.status < 500) pending = previousPending;
          throw new Error(global.formatProfileUpdateError(response.data));
        }
        accepted++;
        if (Object.hasOwn(expected, abandonedPath)) {
          appliedAbandoned = expected[abandonedPath];
          if (abandonment || appliedAbandoned === false) abandonmentEvent = abandonment;
        }
        for (const key of edited) {
          const field = model.fields.find(field => field.key === key);
          if (Object.hasOwn(expected, profile.relative(field.path))) edited.delete(key);
        }
      }
      await trackAbandonment(ctx, token);
      await confirm(ctx, token); message('Profile changes confirmed. Run requests the configured live policy.');
    } catch (error) {
      if (token === version) message((accepted ? accepted + ' dataflow(s) accepted; ' : '') +
        (pending ? 'Run checks pending readback; do not resend. ' : '') + error.message, true);
    } finally { busy = false; message($('tuiLiveStatus').textContent, $('tuiLiveStatus').dataset.error === 'true'); }
  }
  async function run(options = {}) {
    if (busy) {
      if (options.throwOnError) throw new Error('A profile operation is already in progress. Wait before running decisions.');
      return;
    }
    const ctx = context(), token = version, changedAt = revision; busy = true;
    let committed = false;
    message('Checking profile and consent before live decision...');
    const started = performance.now();
    let phaseStarted = started;
    const mark = phase => {
      const now = performance.now();
      console.info('[tui-decisioning-timing]', { phase, durationMs: Math.round(now - phaseStarted), totalMs: Math.round(now - started) });
      phaseStarted = now;
    };
    try {
      if (global.LabDemoRecipe) global.DemoRecipeRuntime.assertContext();
      if (!ctx.sandbox) throw new Error('Select a sandbox before Run.');
      if (pending) await confirm(ctx, token);
      if (edited.size) throw new Error('Apply staged changes before Run.');
      if (!loaded) throw new Error('Look up the current test profile before Run.');
      const runtime = global.DecisioningProfileRuntime;
      if (!runtime?.supportsManualDisplay || !runtime.supportsCapturedEventContext) throw new Error('Configure and inject Tags with the current decisioning runtime first.');
      if (!await runtime.runProfileLookup({ skipHydrate: true, throwOnError: true })) {
        throw new Error('Profile lookup did not complete. Check Decisioning is enabled in configuration and look up the current test profile.');
      }
      same(ctx, token);
      const data = runtime.getApi().getLastUpsClientData();
      if (data?.found !== true || !Array.isArray(data.rows)) throw new Error('No profile found.');
      const values = profile.signals(data.rows);
      if (!isTest(data)) throw new Error('Only test profiles can run this demo.');
      if (values.emailConsent !== 'y' || values.personalize !== 'y') {
        api().hold('Live content held: loaded email and personalisation consent must both be y.');
        throw new Error('Actual loaded consent must be y; defaults do not grant permission.');
      }
      mark('profile-readback');
      message('Evaluating the configured live policy. ' + (brand.catalogBoundary || 'Scenario simulation is not live catalog evidence.'));
      const result = await runtime.runContentDecision({ manualDisplay: true, useBrowserEcid: true,
        ...(global.envBarConfig.decisioning.surfaces ? { surfaces: global.envBarConfig.decisioning.surfaces } : {}),
        eventTenantNamespace: global.envBarConfig.decisioning.eventTenantNamespace }); same(ctx, token);
      mark('edge-decision');
      if (revision !== changedAt) throw new Error('Signals changed during Run. Apply and run again.');
      const matches = [];
      for (const proposition of result.propositions || []) {
        const heroSurface = global.envBarConfig.decisioning.heroSurface;
        if (!(heroSurface ? proposition.scope === heroSurface : /#hero-banner$/i.test(proposition.scope || '')) || !proposition.id || !proposition.scopeDetails ||
          !proposition.items?.length || proposition.items.some(item => /default-content-item$/.test(item.schema || ''))) continue;
        const scratch = document.implementation.createHTMLDocument('Decision');
        for (const id of ['TopRibbon', 'hero-banner', 'ContentCardContainer']) { const div = scratch.createElement('div'); div.id = id; scratch.body.append(div); }
        global.CdEdgeMounts.applyPropositionsManually([proposition], { root: scratch });
        const hero = scratch.getElementById('hero-banner'), image = hero.querySelector('img');
        const src = image?.getAttribute('src') || (!hero.children.length && hero.textContent.trim());
        if (!src) continue;
        const url = new URL(src, location.href);
        if (!['https:', 'http:'].includes(url.protocol)) throw new Error('Live image URL must use HTTP(S).');
        matches.push({ proposition, url: url.href, title: hero.querySelector('.cd-slot-title,h1,h2,h3')?.textContent || '',
          description: hero.querySelector('.cd-slot-desc,p')?.textContent || '' });
      }
      if (matches.length !== 1) throw new Error('Expected one hero image decision; got ' + matches.length + '. Previous preview retained.');
      if (typeof result.manualDisplay?.alloy !== 'function') throw new Error('Decision display attribution missing.');
      const identityMap = result.manualDisplay.identityMap;
      if (!identityMap || typeof identityMap !== 'object' || !Object.values(identityMap).some(identities =>
        Array.isArray(identities) && identities.some(identity => typeof identity?.id === 'string' && identity.id.trim()))) {
        throw new Error('Decision display attribution is missing the original request identity map.');
      }
      await api().prepareDecision(matches[0]); same(ctx, token);
      mark('image-ready');
      if (revision !== changedAt) throw new Error('Signals changed during image loading. No display event sent.');
      const p = matches[0].proposition;
      const displayUrl = new URL(result.personalizationPageUrl || location.origin + location.pathname);
      const previewChannel = new URLSearchParams(location.search).get('channel') || 'email';
      if (['email', 'mobile', 'web'].includes(previewChannel)) displayUrl.searchParams.set('channel', previewChannel);
      const displayPayload = { ...result.manualDisplay.edgeOptions,
        renderDecisions: false, personalization: { defaultPersonalizationEnabled: false },
        xdm: { eventType: 'decisioning.propositionDisplay', identityMap,
          ...result.manualDisplay.eventXdm,
          web: { webPageDetails: { URL: displayUrl.href,
            name: viewName, viewName } },
          _experience: { decisioning: { propositions: [{ id: p.id, scope: p.scope, scopeDetails: p.scopeDetails,
            items: p.items.map(item => ({ id: item.id, ...(item.name ? { name: item.name } : {}), ...(item.itemSelection ? { itemSelection: item.itemSelection } : {}) })) }],
            propositionEventType: { display: 1 } } } } };
      console.info('[tui-decisioning-display] Sending original decision attribution', displayPayload);
      api().commitDecision(matches[0]);
      committed = true;
      if ($('cpDecisionMetadata')) $('cpDecisionMetadata').textContent = JSON.stringify({
        receivedAt: new Date().toISOString(), sandbox: ctx.sandbox, source: 'Live AJO / Edge response',
        propositionId: p.id, scope: p.scope, scopeDetails: p.scopeDetails, items: p.items,
      }, null, 2);
      const displayResponse = await result.manualDisplay.alloy('sendEvent', displayPayload);
      mark('display-tracking');
      console.info('[tui-decisioning-display] Edge response', displayResponse);
      same(ctx, token);
      if (revision !== changedAt) throw new Error('Signals changed during display tracking. Apply and run again for the new signals.');
      await global.DemoProfileDrawer.refreshDrawerEventsForLoadedProfile();
      if (brand.requiredSandbox) await adopt(await table(ctx, token), ctx, token);
      same(ctx, token); message('Live hero displayed across all three views.');
      return result;
    } catch (error) {
      if (token === version) message((committed ? 'Live decision succeeded; follow-up failed: ' : '') + error.message + ' No automatic retry.', true);
      if (options.throwOnError) throw error;
    }
    finally { busy = false; message($('tuiLiveStatus').textContent, $('tuiLiveStatus').dataset.error === 'true'); }
  }
  global.TuiDecisioningDrawer = { getSignals: () => loaded ? profile.signals(loaded.rows) : null };
  function wire() {
    if (!api() || frame.contentDocument.documentElement.dataset.tuiWired) return;
    frame.contentDocument.documentElement.dataset.tuiWired = 'true';
    api().setEmbedded();
    frame.contentWindow.addEventListener('tui-signals-changed', event => {
      revision++;
      for (const key of event.detail.keys) edited.add(key);
      message('Signals staged. Apply validates full test-profile snapshots; live content is unchanged.');
    });
  }
  async function init() {
    const email = $('customerEmail'), getTarget = () => targets.find(target => target.id === $('generatorTarget').value) || null;
    if (brand.requiredSandbox) {
      const sandboxSelect = $('sandboxSelect');
      await global.AepGlobalSandbox.loadSandboxesIntoSelect(sandboxSelect);
      if (![...sandboxSelect.options].some(option => option.value === brand.requiredSandbox)) {
        throw new Error('Required sandbox ' + brand.requiredSandbox + ' is not available to this session.');
      }
      sandboxSelect.value = brand.requiredSandbox;
      sandboxSelect.disabled = true;
      sandboxSelect.title = 'This preview is restricted to ' + brand.requiredSandbox + '.';
    }
    global.AepIdentityPicker.init('customerEmail', prefix + 'Ns');
    global.attachEmailDatalist?.('customerEmail', 'recentEmails', prefix + 'Ns');
    tags = global.DemoTagsInjection.init({
      storagePrefix: prefix, identityEventType: brand.name ? prefix + '.identity.stitch' : 'tui.decisioning.identity.stitch',
      messageSetter: (text, type) => message(text, type === 'error'), infoEcidId: 'infoEcid',
      tagsCompanyId: prefix + 'TagsCompany', tagsPropertyInputId: prefix + 'TagsProperty', tagsPropertyListId: prefix + 'TagsPropertyList',
      tagsEnvironmentId: prefix + 'TagsEnvironment', injectButtonId: prefix + 'InjectSdkBtn', selectedScriptId: prefix + 'SelectedScript',
      configFieldsId: prefix + 'SdkConfigFields', configSummaryId: prefix + 'SdkConfigSummary',
      configSummaryTextId: prefix + 'SdkConfigSummaryText', changeConfigButtonId: prefix + 'ChangeSdkConfigBtn',
      getSelectedGeneratorTarget: getTarget, getEmail: () => email.value, iframeIds: [],
      hideTagsCompanyUi: true, webPush: { enabled: false }, brandConcierge: { enabled: false },
    });
    global.envBar.registerTagsInjection(tags);
    global.DemoProfileDrawer.init({ emailInputId: 'customerEmail', profileOpenClass: 'mod-demo-page--profile-open',
      viewName, eventTimeline: 'compact', emailGetter: () => email.value, messageSetter: (text, type) => message(text, type === 'error'),
      getSelectedGeneratorTarget: getTarget, fetchBrowserEcidOnInit: true });
    global.AepDemoGeneratorTargets.bindGeneratorTargetLifecycle(async () => {
      targets = await global.AepDemoGeneratorTargets.loadGeneratorTargetsIntoSelect($('generatorTarget'), {});
    });
    $('queryProfileBtn').addEventListener('click', () => void lookup());
    email.addEventListener('input', invalidate); $(prefix + 'Ns').addEventListener('change', invalidate);
    global.addEventListener('aep-global-sandbox-change', invalidate);
    global.addEventListener('aep-demo-recipe-invalidated', invalidate);
    $('tuiApplyProfile').addEventListener('click', () => void apply()); $('tuiRunDecision').addEventListener('click', () => void run());
    global.SiteCloneDecisioningBoot.setRunAction(() => run({ throwOnError: true }));
    frame.addEventListener('load', wire); wire();
    const anchor = document.querySelector('.mod-demo-top-anchor'), actions = document.querySelector('.tui-live-actions');
    function layout() {
      const toolbar = document.querySelector('.spectrum-env-status-bar');
      const hidden = anchor.classList.contains('lab-env-top-anchor--docked-hidden') || anchor.classList.contains('lab-env-top-anchor--presenter-strip-hidden');
      let top = hidden ? 0 : toolbar ? toolbar.getBoundingClientRect().bottom : 48;
      if (brand.name && !hidden) top = Math.max(top, anchor.querySelector('.mod-demo-id-banner').getBoundingClientRect().bottom);
      document.body.style.setProperty('--tui-toolbar-top', top + 'px');
      document.body.style.setProperty('--tui-content-top', (top + actions.getBoundingClientRect().height) + 'px');
    }
    const observer = new ResizeObserver(layout); observer.observe(anchor); observer.observe(actions);
    if (brand.name) observer.observe(anchor.querySelector('.mod-demo-id-banner'));
    new MutationObserver(layout).observe(anchor, { attributes: true, attributeFilter: ['class'] });
    layout(); message('Look up a test profile. Local ranking and live policy decisions are separate.');
    if (brand.requiredSandbox) {
      global.setInterval(async () => {
        if (busy || !loaded || pending || !document.hasFocus()) return;
        const ctx = context(), token = version; busy = true;
        try { await adopt(await table(ctx, token), ctx, token); }
        catch (error) { if (token === version) message('Automatic profile refresh failed: ' + error.message, true); }
        finally { busy = false; message($('tuiLiveStatus').textContent, $('tuiLiveStatus').dataset.error === 'true'); }
      }, 30000);
    }
  }
  global.envBar.ready().then(init).catch(error => message('Demo initialization failed: ' + error.message, true));
})(window);
