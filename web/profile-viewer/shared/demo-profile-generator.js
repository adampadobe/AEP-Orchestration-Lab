(function (global) {
  'use strict';
  const API = '/api/profile/generate';
  const $ = id => document.getElementById(id);
  let options = {}, dialog, pending, preview, running = false, epoch = 0, hooks = {}, loadingRecord, restoredKey;
  const sandbox = () => global.AepGlobalSandbox?.getSandboxName() || '';
  const user = () => global.firebase?.auth?.().currentUser;
  const uid = () => user() && !user().isAnonymous ? user().uid : '';
  const storageKey = () => 'aep-demo-profile-intent-v1:' + uid() + ':' + sandbox();
  const edgeContext = () => JSON.stringify({
    sandbox: sandbox(), uid: uid(),
    edge: global.DemoLabEdgeConfig?.edgeConfigOverrides?.() || null,
    script: global.AepLabTagsInjectSession?.readScript?.(options.prefix, sandbox())
      || global.AepLabTagsInjectSession?.readLocalScript?.(options.prefix, sandbox()) || '',
  });
  const save = () => {
    sessionStorage.setItem(storageKey(), JSON.stringify(pending));
    if (sessionStorage.getItem(storageKey()) !== JSON.stringify(pending)) throw new Error('Recovery receipt could not be saved. No further submission will be attempted.');
  };
  function status(message, error = false) {
    $('aepDemoGenerationStatus').textContent = message;
    $('aepDemoGenerationStatus').setAttribute('role', error ? 'alert' : 'status');
    $('aepDemoGenerationSubmit').disabled = running || !!pending && pending.phase !== 'ready';
    $('aepDemoGenerationRecover').hidden = !pending;
    $('aepDemoGenerationRecover').disabled = running;
    $('aepDemoGenerationDetails').textContent = pending
      ? JSON.stringify({ intentId: pending.intentId, sandbox: pending.sandbox,
        email: pending.email || pending.scaledEmail, ecid: pending.ecid, state: pending.phase }, null, 2) : '';
  }
  function requireContext(record, token) {
    if (epoch !== token || record !== pending || record.uid !== uid() ||
        record.sandbox !== sandbox() || record.context !== edgeContext()) {
      throw new Error('Account, sandbox or Edge configuration changed. Saved operation is lookup-only.');
    }
  }
  async function request(url, init = {}) {
    if (!uid()) throw new Error('Sign in to the Lab to create profiles with your shared account counter.');
    const identity = uid(), selected = sandbox();
    const headers = await global.AepLabSandboxSync?.getAuthHeaders?.();
    if (!headers || !Object.keys(headers).some(key => key.toLowerCase() === 'authorization')) {
      throw new Error('Lab authentication is unavailable. No browser-local counter will be used.');
    }
    if (uid() !== identity || sandbox() !== selected || init.expectedContext && init.expectedContext !== edgeContext()) {
      throw new Error('Account, sandbox or Edge configuration changed before submission. Receipt retained.');
    }
    const response = await fetch(url, { ...init,
      headers: { ...headers, 'Content-Type': 'application/json', ...init.headers },
      signal: AbortSignal.timeout(init.timeoutMs || 90000), cache: 'no-store' });
    const result = await response.json();
    if (uid() !== identity || sandbox() !== selected || init.expectedContext && init.expectedContext !== edgeContext()) {
      throw new Error('Account, sandbox or Edge configuration changed. Response discarded; use read-only recovery.');
    }
    if (!response.ok || result.error) throw new Error(result.error || 'Lab API HTTP ' + response.status);
    return result;
  }
  const read = intentId => request(API + '?' + new URLSearchParams({
    registrationMode: 'shared-demo', sandbox: sandbox(), ...(intentId ? { intentId } : {}),
  }));
  const post = body => request(API, { method: 'POST', expectedContext: body.context, body: JSON.stringify({
    registrationMode: 'shared-demo', target: 'aep', sandbox: sandbox(), ...body,
  }) });
  function acceptIntent(record, intent) {
    if (!intent || intent.uid !== record.uid || intent.sandbox !== record.sandbox ||
        intent.intentId !== record.intentId || intent.ecid !== record.ecid ||
        intent.context !== record.context || !intent.scaledEmail) {
      throw new Error('Creation receipt does not match the verified account, sandbox, identity and intent. Read-only recovery required.');
    }
    Object.assign(record, intent, { email: intent.scaledEmail, phase: intent.state });
  }
  function restore() {
    epoch++;
    running = false;
    preview = null;
    restoredKey = storageKey();
    pending = JSON.parse(sessionStorage.getItem(restoredKey) || 'null');
    const legacy = JSON.parse(sessionStorage.getItem('lloyds-demo-registration-v1:' + sandbox()) || 'null');
    if (!pending && legacy && legacy.phase !== 'ready') {
      pending = { ...legacy, uid: uid(), legacy: true, context: edgeContext() };
    }
    if (pending) status('Saved creation retained. Recovery only reads Profile; nothing will be recreated.');
    else status('Choose an industry. Loyalty adds standard profile attributes only; it does not enroll anyone.');
  }
  async function refresh() {
    if (global.AepProfileGenPrefsSync?.flushPendingSave) {
      const saved = await global.AepProfileGenPrefsSync.flushPendingSave(sandbox());
      if (saved?.ok === false) throw new Error(saved.error || 'Shared preference save failed. No allocation is allowed.');
    }
    const result = await read();
    preview = result.prefs;
    if (preview.uid !== uid() || preview.sandbox !== sandbox()) throw new Error('Shared preferences belong to a different account or sandbox.');
    $('aepDemoGenerationBaseEmail').value = preview.baseEmail;
    $('aepDemoGenerationPreview').textContent = (preview.nextScaledEmail || 'Set your shared base email first') +
      ' · next counter ' + preview.counterN + ' (UTC, shared across industries, Portal and MCP)';
    $('aepDemoGenerationSubmit').disabled = running || !!pending && pending.phase !== 'ready';
  }
  async function identity() {
    if (!global.AepDemoVisitorReset || global.AepDemoVisitorReset.isBlocked()) {
      throw new Error('Visitor isolation is unavailable or blocked. Use New visitor recovery.');
    }
    const sdk = await global.DemoTagsInjection?.ensureAlloyReady({
      timeoutMs: 15000, storagePrefix: options.prefix,
    });
    if (typeof sdk !== 'function') throw new Error('Configure and inject the Web SDK before creation.');
    let timer;
    try {
      const result = await Promise.race([
        sdk('getIdentity', { namespaces: ['ECID'] }),
        new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('Web SDK identity timed out.')), 15000); }),
      ]);
      if (!/^\d{38}$/.test(result?.identity?.ECID || '')) throw new Error('A real Web SDK ECID is required.');
      return result.identity.ECID;
    } finally { clearTimeout(timer); }
  }
  function scalar(row) {
    if (row.valueType === 'boolean') {
      if (![true, false, 'true', 'false'].includes(row.value)) throw new Error('Invalid stored boolean: ' + row.path);
      return row.value === true || row.value === 'true';
    }
    if (row.valueType === 'number') {
      if (row.value === '' || !Number.isFinite(Number(row.value))) throw new Error('Invalid stored number: ' + row.path);
      return Number(row.value);
    }
    return row.valueType === 'null' ? null : row.value;
  }
  function flatten(value, path, output) {
    if (value && typeof value === 'object') {
      if (!Object.keys(value).length) output[path] = value;
      else Object.entries(value).forEach(([key, child]) => flatten(child, path ? path + '.' + key : key, output));
    } else output[path] = value;
  }
  function verify(data, record) {
    if (data.sandbox !== record.sandbox) throw new Error('Profile lookup returned an unverified sandbox.');
    if (!data.found || !Array.isArray(data.rows)) return false;
    const rows = new Map(data.rows.map(row => [row.path, scalar(row)]));
    const email = record.email || record.scaledEmail;
    for (const [field, expected] of [['email', email], ['ecid', record.ecid]]) {
      const values = data.rows.filter(row => new RegExp(
        '(?:identification\\.core\\.' + field + '|identityMap\\.' + (field === 'email' ? 'Email' : 'ECID') + '\\.\\d+\\.id)$', 'i',
      ).test(row.path)).map(scalar);
      if (!values.length) return false;
      if (values.some(value => value !== expected)) throw new Error('Stored Profile contains a different identity. Auto-load stopped.');
    }
    const expected = {};
    flatten(record.persistenceAttributes || {}, '', expected);
    if (!Object.keys(expected).length) return false;
    if (!Object.entries(expected).every(([path, value]) => {
      const actual = rows.get(path);
      return value && typeof value === 'object' ? JSON.stringify(actual) === JSON.stringify(value) : actual === value;
    })) return false;
    return ['testProfile', 'xdm:testProfile'].some(path => rows.get(path) === true);
  }
  function legacyExpected(record) {
    const tenant = record.xdmKey || '_demoemea';
    return {
      'person.name.firstName': record.firstName, 'person.name.lastName': record.lastName,
      [`${tenant}.identification.core.crmId`]: record.customerId,
      [`${tenant}.identification.core.loyaltyId`]: record.loyaltyId,
      [`${tenant}.scoring.core.propensityScore`]: record.propensity,
      [`${tenant}.loyaltyDetails.points`]: record.points,
      ...Object.fromEntries(['collect', 'share', 'personalize.content', 'marketing.any', 'marketing.email',
        'marketing.sms', 'marketing.push', 'marketing.whatsApp', 'marketing.call', 'marketing.fax',
        'marketing.postalMail', 'marketing.commercialEmail'].map(path => ['consents.' + path + '.val', 'y'])),
      ...record.persistenceAttributes,
    };
  }
  async function recover() {
    if (running || !pending) return;
    const record = pending, token = epoch;
    running = true;
    status('Checking saved operation and actual stored writable fields by Email and ECID. No writes or retries.');
    try {
      requireContext(record, token);
      if (!record.legacy) {
        const { intent } = await read(record.intentId);
        requireContext(record, token);
        acceptIntent(record, intent);
        save();
      } else record.persistenceAttributes = legacyExpected(record);
      if (!record.ecid || !record.email || !record.persistenceAttributes) throw new Error(
        'Identity or expected fields are unavailable. Keep this receipt for manual reconciliation; no regeneration is allowed.');
      let profile;
      for (const namespace of ['email', 'ecid']) {
        profile = await request('/api/profile/table?' + new URLSearchParams({
          sandbox: record.sandbox, namespace, identifier: namespace === 'email' ? record.email : record.ecid, safeSnapshot: '1',
        }));
        requireContext(record, token);
        if (!verify(profile, record)) throw new Error('Profile is still processing or writable fields differ. Retry lookup only; no profile will be recreated.');
      }
      if (await identity() !== record.ecid) throw new Error('Stored profile is verified, but the live browser visitor changed. Auto-load stopped.');
      requireContext(record, token);
      if (hooks.loadProfile) {
        loadingRecord = record;
        let loaded;
        try { loaded = await hooks.loadProfile(record, profile); }
        finally { loadingRecord = null; }
        requireContext(record, token);
        if (!loaded || !verify(loaded, record)) throw new Error('The Load profile action did not verify this identity. Retry lookup only.');
      }
      else {
        const namespace = $('profileLookupNamespace') || $('identityNamespace') || document.querySelector('#aepDemoProfileSection select[aria-label="Identity namespace"]');
        if (namespace) { namespace.value = 'email'; namespace.dispatchEvent(new Event('change', { bubbles: true })); }
        const input = $('customerEmail');
        if (input) { input.value = record.email; input.dispatchEvent(new Event('change', { bubbles: true })); }
        $('queryProfileBtn')?.click();
      }
      requireContext(record, token);
      record.phase = 'ready';
      save();
      status('Profile ready: ' + record.email + '. Stored fields verified by Email and ECID. Loyalty enrollment and journey entry were not requested.');
      global.dispatchEvent(new CustomEvent('aep-demo-profile-generated', { detail: { email: record.email,
        ecid: record.ecid, sandbox: record.sandbox, industry: record.industry } }));
    } catch (error) { if (pending === record && epoch === token) status(error.message, true); }
    finally { if (epoch === token) { running = false; status($('aepDemoGenerationStatus').textContent); } }
  }
  async function afterReset() {
    if (running || pending?.phase !== 'isolating' || global.AepDemoVisitorReset?.getState().status !== 'complete') return;
    const record = pending, token = epoch;
    running = true;
    try {
      requireContext(record, token);
      record.ecid = await identity();
      requireContext(record, token);
      if (record.ecid === record.previousEcid) throw new Error('The previous visitor ECID was returned. Creation stopped.');
      record.phase = 'reserving'; save();
      status('Fresh ECID verified. Reserving one shared email for this creation intent…');
      const result = await post({ action: 'reserve', ...record });
      requireContext(record, token);
      acceptIntent(record, result.intent);
      if (record.phase !== 'reserved') throw new Error('Reservation is not a new unsubmitted intent. Use read-only recovery.');
      save();
      record.phase = 'submitting'; save();
      status('Submitting Generic and industry streams once with the same Email and fresh ECID…');
      const response = await post({ action: 'commit', intentId: record.intentId, ecid: record.ecid, context: record.context });
      requireContext(record, token);
      acceptIntent(record, response.intent);
      save();
    } catch (error) {
      if (epoch === token) status(error.message + ' Receipt retained. Use Recover / retry lookup; never automatically replay creation.', true);
      return;
    } finally { if (epoch === token) { running = false; $('aepDemoGenerationRecover').disabled = false; } }
    await recover();
  }
  async function submit(event) {
    event.preventDefault();
    if (running || pending && pending.phase !== 'ready') return;
    running = true;
    try {
      if (!preview?.nextScaledEmail) throw new Error('Refresh or save shared preferences first.');
      if ($('aepDemoGenerationBaseEmail').value.trim() !== preview.baseEmail) throw new Error('Save the changed shared email settings first.');
      const selectedContext = edgeContext(), selectedUid = uid(), selectedSandbox = sandbox();
      if (global.AepProfileGenPrefsSync?.flushPendingSave) {
        const saved = await global.AepProfileGenPrefsSync.flushPendingSave(selectedSandbox);
        if (saved?.ok === false) throw new Error(saved.error || 'Shared preference save failed.');
      }
      const previousEcid = await identity();
      if (!selectedUid || selectedContext !== edgeContext()) throw new Error('Account or environment changed.');
      pending = { uid: selectedUid, sandbox: selectedSandbox, context: selectedContext,
        intentId: crypto.randomUUID(), previousEcid, phase: 'isolating',
        industry: $('aepDemoGenerationIndustry').value, loyalty: $('aepDemoGenerationLoyalty').checked,
        firstName: $('aepDemoGenerationFirstName').value.trim(), lastName: $('aepDemoGenerationLastName').value.trim(),
        expectedBaseEmail: preview.baseEmail };
      save();
      status('Creation intent saved. Resetting the Web SDK visitor before allocation or streaming…');
      await global.AepDemoVisitorReset.reset({ confirmed: true });
    } catch (error) { status(error.message, true); }
    finally { running = false; $('aepDemoGenerationSubmit').disabled = !!pending && pending.phase !== 'ready'; }
  }
  function init(config = {}) {
    options = { ...options, ...config };
    const container = typeof options.actionContainer === 'string' ? $(options.actionContainer) : options.actionContainer || $('aepDemoProfileActions');
    if (!container) return;
    if (!$('aepDemoCreateProfileBtn')) {
      const button = document.createElement('button');
      button.id = 'aepDemoCreateProfileBtn'; button.type = 'button';
      button.className = 'btn-lookup spectrum-btn spectrum-btn--secondary'; button.textContent = 'Create profile';
      button.addEventListener('click', () => void open());
      container.append(button);
    }
    if (dialog) return;
    dialog = document.createElement('dialog');
    dialog.id = 'aepDemoGenerationDialog'; dialog.className = 'aep-demo-generator';
    dialog.setAttribute('aria-labelledby', 'aepDemoGenerationTitle');
    dialog.innerHTML = '<form id="aepDemoGenerationForm">' +
      '<h2 id="aepDemoGenerationTitle">Create test profile</h2>' +
      '<p><a href="/profile-viewer/" target="_blank" rel="noopener">Sign in to the Lab</a>. Uses your shared account and sandbox counter. Destination: AEP.</p>' +
      '<label>Industry<select id="aepDemoGenerationIndustry">' +
      ['generic', 'travel', 'fsi', 'telecom', 'retail', 'media', 'sports'].map(key => '<option value="' + key + '">' + key + '</option>').join('') +
      '</select></label><div class="aep-demo-generator-names"><label>First name (optional)<input id="aepDemoGenerationFirstName" maxlength="100"></label>' +
      '<label>Last name (optional)<input id="aepDemoGenerationLastName" maxlength="100"></label></div>' +
      '<label class="aep-demo-generator-check"><input id="aepDemoGenerationLoyalty" type="checkbox">Loyalty attributes (not AJO enrollment)</label>' +
      '<label>Shared base email<input id="aepDemoGenerationBaseEmail" type="email" autocomplete="email"></label>' +
      '<button type="button" id="aepDemoGenerationSave">Save shared email</button> ' +
      '<button type="button" id="aepDemoGenerationRefresh">Refresh preview</button>' +
      '<p id="aepDemoGenerationPreview"></p><p id="aepDemoGenerationStatus" aria-live="polite"></p>' +
      '<pre id="aepDemoGenerationDetails"></pre><div class="aep-demo-generator-actions">' +
      '<button type="submit" id="aepDemoGenerationSubmit">Create profile</button>' +
      '<button type="button" id="aepDemoGenerationRecover" hidden>Recover / retry lookup</button>' +
      '<button type="button" id="aepDemoGenerationClose">Close</button></div></form>';
    document.body.append(dialog);
    $('aepDemoGenerationForm').addEventListener('submit', event => void submit(event));
    $('aepDemoGenerationClose').addEventListener('click', () => dialog.close());
    dialog.addEventListener('close', () => global.DemoActions?.restoreProfilePanel?.());
    $('aepDemoGenerationRecover').addEventListener('click', () => void recover());
    $('aepDemoGenerationRefresh').addEventListener('click', () => void refresh().catch(error => status(error.message, true)));
    $('aepDemoGenerationSave').addEventListener('click', async () => {
      try {
        if (running || pending && pending.phase !== 'ready') throw new Error('Resolve the pending creation before changing settings.');
        await request('/api/lab/generation-prefs', { method: 'PUT', body: JSON.stringify({
          sandbox: sandbox(), baseEmail: $('aepDemoGenerationBaseEmail').value.trim(),
        }) });
        await refresh();
      } catch (error) { status(error.message, true); }
    });
    global.addEventListener('aep-demo-visitor-reset-complete', () => void afterReset());
    global.addEventListener('aep-demo-visitor-invalidated', () => { epoch++; running = false; status('Visitor changed in another tab. Receipt retained; lookup only.', true); });
    global.addEventListener('aep-global-sandbox-change', () => { dialog.close(); try { restore(); } catch (error) { status(error.message, true); } });
    global.addEventListener('pagehide', () => { epoch++; });
    global.firebase?.auth?.().onAuthStateChanged?.(() => {
      dialog.close(); try { restore(); void afterReset(); } catch (error) { status(error.message, true); }
    });
    try { restore(); void afterReset(); } catch (error) { status(error.message, true); }
  }
  async function open() {
    if (!dialog) init(options);
    if (!dialog) return;
    dialog.showModal();
    try {
      if (restoredKey !== storageKey()) { restore(); void afterReset(); }
      await refresh();
    } catch (error) { status(error.message, true); }
  }
  global.DemoProfileGenerator = { init, open, verify, recover,
    verifyActive(data) {
      if (loadingRecord && !verify(data, loadingRecord)) throw new Error('Stored generation fields changed during Load profile. Auto-load stopped.');
    },
    registerHooks(value) { hooks = value || {}; } };
})(window);
