(function (global) {
  'use strict';
  const $ = id => document.getElementById(id);
  let hooks, pending, controller, timer, running = false, loading = false, generation = 0;
  const sandbox = () => global.AepGlobalSandbox.getSandboxName();
  const key = () => 'lloyds-demo-registration-v1:' + sandbox();
  const scalar = row => global.TuiDecisioningProfile.scalar(row);
  const conventionKey = () => 'lloyds-demo-email-convention-v1:' + sandbox();
  const save = () => sessionStorage.setItem(key(), JSON.stringify(pending));
  const active = (record, token) => token === generation && pending === record && sandbox() === record.sandbox;
  const details = record => ['Email: ' + record.email, 'Customer ID: ' + record.customerId,
    'Loyalty ID: ' + record.loyaltyId, 'ECID: ' + (record.ecid || 'Not verified'),
    'Sandbox: ' + record.sandbox].join('\n');

  function status(text, error = false) {
    $('loyaltyRegistrationStatus').textContent = text;
    $('loyaltyRegistrationFormStatus').textContent = error ? text : '';
    $('loyaltyRegistrationStatus').dataset.error = String(error);
    $('loyaltyRegistrationStatus').setAttribute('role', error ? 'alert' : 'status');
    $('loyaltyRegistrationRecovery').hidden = !pending || pending.phase === 'ready' ||
      !['waiting', 'submitting', 'unconfirmed', 'processing', 'resetting'].includes(pending.phase);
    $('loyaltyRegistrationWait').disabled = running || !pending?.ecid;
    $('loyaltyRegistrationRetry').disabled = running || !pending?.ecid;
    $('loyaltyRegistrationSubmit').disabled = running || !!pending && pending.phase !== 'ready';
    $('loyaltyCreateProfile').disabled = running;
    $('loyaltyRegistrationDetails').textContent = pending ? details(pending) : '';
  }

  function stop() {
    generation++;
    clearTimeout(timer);
    controller?.abort();
    controller = null; running = false; loading = false;
  }

  async function request(url, options = {}) {
    const headers = ['kirkham', 'apalmer'].includes(sandbox()) ? {} : await global.AepLabSandboxSync.getAuthHeaders();
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(options.timeoutMs || 15000)]);
    const response = await fetch(url, { ...options, headers: { ...headers, ...options.headers },
      signal, cache: 'no-store' });
    const data = await response.json();
    if (!response.ok || data.error) throw Object.assign(new Error(data.error || 'Lab API HTTP ' + response.status),
      { status: response.status, data });
    return data;
  }

  function expectations(record, tenant = record.xdmKey || '_demoemea') {
    return {
      'person.name.firstName': record.firstName, 'person.name.lastName': record.lastName,
      [`${tenant}.identification.core.email`]: record.email,
      [`${tenant}.identification.core.ecid`]: record.ecid,
      [`${tenant}.identification.core.crmId`]: record.customerId,
      [`${tenant}.identification.core.loyaltyId`]: record.loyaltyId,
      [`${tenant}.scoring.core.propensityScore`]: record.propensity,
      [`${tenant}.loyaltyDetails.points`]: record.points,
      ...Object.fromEntries(['collect', 'share', 'personalize.content', 'marketing.any', 'marketing.email',
        'marketing.sms', 'marketing.push', 'marketing.whatsApp', 'marketing.call', 'marketing.fax',
        'marketing.postalMail', 'marketing.commercialEmail'].map(path => [`consents.${path}.val`, 'y'])),
    };
  }

  function verify(data, record) {
    if (data.sandbox !== record.sandbox) throw new Error('Profile Lookup returned a different or unverified sandbox.');
    if (data.found !== true || !Array.isArray(data.rows)) return false;
    const rows = new Map(data.rows.map(row => [row.path, scalar(row)]));
    const expected = { ...expectations(record), ...record.persistenceAttributes };
    const ecids = data.rows.filter(row => /(?:identification\.core\.ecid|identityMap\.ECID\.\d+\.id)$/i.test(row.path))
      .map(scalar);
    const emails = data.rows.filter(row => /(?:identification\.core\.email|identityMap\.Email\.\d+\.id)$/i.test(row.path))
      .map(scalar);
    if (ecids.some(ecid => ecid !== record.ecid) || emails.some(email => email !== record.email)) {
      throw new Error('Profile contains another customer identity. Isolation could not be verified; auto-load stopped.');
    }
    if (!Object.entries(expected).every(([path, value]) => rows.get(path) === value)) return false;
    if (!['testProfile', 'xdm:testProfile'].some(path => rows.get(path) === true)) return false;
    return true;
  }

  async function sdkIdentity(record, token) {
    if (global.AepDemoVisitorReset.isBlocked()) throw new Error('Visitor isolation is not verified. Use the New visitor recovery banner.');
    const sdk = await global.DemoTagsInjection.ensureAlloyReady({ timeoutMs: 15000, storagePrefix: 'lloydsLoyalty' });
    const result = await boundedIdentity(sdk);
    if (!active(record, token)) throw new Error('Sandbox or registration changed. Previous result discarded.');
    const ecid = result?.identity?.ECID;
    if (!/^\d{38}$/.test(ecid || '') || record.ecid && record.ecid !== ecid || ecid === record.previousEcid) {
      throw new Error('Fresh Adobe ECID could not be verified. No customer association will be sent.');
    }
    if (record.edgeSnapshot !== JSON.stringify(global.DemoLabEdgeConfig.edgeConfigOverrides())) {
      throw new Error('Datastream configuration changed. Restore the registration context before continuing.');
    }
    return ecid;
  }

  async function ready(data, record, token) {
    await sdkIdentity(record, token);
    loading = true;
    try {
      const profile = await hooks.loadProfile(record, data);
      if (!active(record, token)) return;
      if (!profile || !verify(profile, record)) throw new Error('The existing Load profile action did not verify this registration. Retry lookup.');
      record.phase = 'ready'; save();
      status('Profile ready. ' + record.email + ' / ' + record.customerId + ' / ' + record.loyaltyId);
      $('loyaltyRegistrationReadiness').textContent = 'Profile: ready. Loyalty: not yet verified. Journey: not verified.';
    } finally { loading = false; }
  }

  async function cycle(immediateOnly = false) {
    if (running || !pending?.ecid) return;
    const record = pending, token = generation;
    running = true; controller = new AbortController();
    const deadline = Date.now() + (immediateOnly ? 15000 : 90000);
    record.phase = 'waiting'; save();
    status(record.accepted ? 'AEP ingestion acknowledged. Waiting for Profile availability…' :
      'Ingestion outcome unconfirmed. Checking stored Profile only; registration will not be resent.');
    try {
      while (active(record, token) && Date.now() < deadline) {
        try {
          const data = await request('/api/profile/table?' + new URLSearchParams({
            sandbox: record.sandbox, namespace: 'email', identifier: record.email, safeSnapshot: '1',
          }), { timeoutMs: Math.max(1, Math.min(15000, deadline - Date.now())) });
          if (!active(record, token)) return;
          if (verify(data, record)) { await ready(data, record, token); return; }
        } catch (error) {
          if (!active(record, token)) return;
          if (![408, 429, 500, 502, 503, 504].includes(error.status) &&
              !(error instanceof TypeError) && !['TimeoutError'].includes(error.name)) throw error;
          status('Profile lookup temporarily unavailable: ' + error.message + '. No profile will be recreated.');
        }
        if (immediateOnly) break;
        const remaining = deadline - Date.now();
        if (remaining <= 0) break;
        await new Promise(resolve => {
          const signal = controller.signal;
          const finish = () => { signal.removeEventListener('abort', finish); resolve(); };
          timer = setTimeout(finish, Math.min(3000, remaining));
          signal.addEventListener('abort', finish, { once: true });
        });
      }
      if (active(record, token)) {
        record.phase = 'processing'; save();
        status('Profile still processing. Registration is preserved; Keep waiting or Retry lookup. No profile will be recreated.');
      }
    } catch (error) {
      if (active(record, token)) { record.phase = 'processing'; save(); status(error.message, true); }
    } finally {
      if (active(record, token)) { running = false; status($('loyaltyRegistrationStatus').textContent,
        $('loyaltyRegistrationStatus').dataset.error === 'true'); }
    }
  }

  async function submitAfterReset() {
    if (running || pending?.phase !== 'resetting' || global.AepDemoVisitorReset.getState().status !== 'complete') return;
    const record = pending, token = generation;
    running = true; controller = new AbortController();
    try {
      record.ecid = await sdkIdentity(record, token);
      record.phase = 'submitting'; save();
      status('Fresh ECID verified. Submitting the AEP test profile once…');
      let response;
      try {
        response = await request('/api/profile/generate', {
          timeoutMs: 90000,
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ...record, registrationMode: 'loyalty-demo', consentAll: true }),
        });
        if (!active(record, token)) return;
        if (response.accepted !== true || response.sandbox !== record.sandbox || response.email !== record.email ||
            response.ecid !== record.ecid || response.receipt?.stage !== 'inlet-accepted' ||
            !response.persistenceAttributes) throw new Error('Ingestion acknowledgement was not verifiable; use lookup only.');
        record.accepted = true; record.persistenceAttributes = response.persistenceAttributes;
        record.xdmKey = response.xdmKey; record.receipt = response.receipt;
      } catch (error) {
        if (!active(record, token)) return;
        record.phase = 'unconfirmed'; record.error = error.message;
        if (error.data?.persistenceAttributes) {
          record.persistenceAttributes = error.data.persistenceAttributes; record.xdmKey = error.data.xdmKey;
        }
        if (error.data?.submitted === false) {
          save(); status('Registration blocked before ingestion: ' + error.message + '. Details preserved; no automatic retry.', true);
          return;
        }
      }
      record.phase = 'waiting'; save();
    } catch (error) {
      if (active(record, token)) { save(); status(error.message, true); }
      return;
    } finally {
      if (active(record, token)) {
        running = false;
        status($('loyaltyRegistrationStatus').textContent, $('loyaltyRegistrationStatus').dataset.error === 'true');
      }
    }
    if (active(record, token)) await cycle();
  }

  function boundedIdentity(sdk) {
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('Adobe getIdentity timed out; no identity association was sent.')), 15000);
      Promise.resolve(sdk('getIdentity', { namespaces: ['ECID'] })).then(
        value => { clearTimeout(timeout); resolve(value); },
        error => { clearTimeout(timeout); reject(error); });
    });
  }

  function identifiers() {
    const date = new Date(), stamp = String(date.getDate()).padStart(2, '0') +
      String(date.getMonth() + 1).padStart(2, '0') + date.getFullYear();
    const config = global.LloydsDemoRegistrationConfig?.sandboxes?.[sandbox()] || {};
    const saved = JSON.parse(localStorage.getItem(conventionKey()) || 'null');
    const prefix = sandbox() === 'kirkham' ? 'kirkham' : saved?.prefix || config.emailPrefix || sandbox();
    const domain = sandbox() === 'kirkham' ? 'adobetest.com' : saved?.domain || config.emailDomain || 'adobetest.com';
    const counterKey = conventionKey() + ':' + stamp;
    const count = Number(localStorage.getItem(counterKey) || '0') + 1;
    localStorage.setItem(counterKey, String(count));
    const suffix = String(count).padStart(2, '0');
    $('loyaltyRegistrationEmailPrefix').value = prefix;
    $('loyaltyRegistrationEmailDomain').value = domain;
    $('loyaltyRegistrationEmailPrefix').disabled = $('loyaltyRegistrationEmailDomain').disabled = sandbox() === 'kirkham';
    $('loyaltyRegistrationEmail').value = `${prefix}+${stamp}-${suffix}@${domain}`;
    $('loyaltyRegistrationCustomerId').value = 'CUSTOMER-' + crypto.randomUUID();
    $('loyaltyRegistrationLoyaltyId').value = 'LOYALTY-' + crypto.randomUUID();
  }

  function restore() {
    stop();
    $('loyaltyRegistrationReadiness').textContent = 'Profile: not verified for this selection. Loyalty: not verified. Journey: not verified.';
    pending = JSON.parse(sessionStorage.getItem(key()) || 'null');
    if (!pending) { status('Create a genuine AEP test profile.'); return; }
    if (pending.phase === 'ready') {
      status('Profile ready. ' + pending.email + '. Use Retry lookup to reload this saved registration.');
      $('loyaltyRegistrationRecovery').hidden = false;
      return;
    }
    status(pending.phase === 'resetting' ?
      (global.AepDemoVisitorReset.getState().status === 'error' ?
        'Visitor isolation failed. Registration preserved; no profile sent. Use the New visitor recovery banner.' :
        'Registration preserved. Waiting for verified New visitor identity.') :
      'Profile still processing. Registration preserved; lookup only, never automatic recreation.');
    if (pending.phase === 'resetting') void submitAfterReset();
    else if (pending.ecid) void cycle();
  }

  function init(options) {
    hooks = options;
    $('queryProfileBtn').after($('loyaltyCreateProfile'));
    $('aepDemoProfileSection').querySelector('.spectrum-env-card__body').append($('loyaltyRegistrationPanel'));
    $('loyaltyCreateProfile').addEventListener('click', () => {
      try {
        if (!pending || pending.phase === 'ready') identifiers();
        $('loyaltyRegistrationForm').hidden = !!pending && pending.phase !== 'ready';
        $('loyaltyRegistrationDialog').showModal();
      } catch (error) { status('Registration storage unavailable: ' + error.message, true); }
    });
    $('loyaltyRegistrationClose').addEventListener('click', () => $('loyaltyRegistrationDialog').close());
    $('loyaltyRegistrationForm').addEventListener('submit', async event => {
      event.preventDefault();
      if (running || pending && pending.phase !== 'ready') return;
      running = true; controller = new AbortController();
      status('Checking guarded registration capability…');
      try {
        const selectedSandbox = sandbox();
        const capability = await request('/api/profile/generate?' + new URLSearchParams({
          registrationMode: 'loyalty-demo', sandbox: selectedSandbox,
        }));
        if (capability.supported !== true || capability.registrationMode !== 'loyalty-demo' ||
            capability.sandbox !== selectedSandbox) {
          throw new Error('The guarded registration API is not available for this sandbox. No profile created.');
        }
        const sdk = await global.DemoTagsInjection.ensureAlloyReady({ timeoutMs: 15000, storagePrefix: 'lloydsLoyalty' });
        const identity = await boundedIdentity(sdk);
        if (selectedSandbox !== sandbox()) throw new Error('Sandbox changed during registration.');
        if (!/^\d{38}$/.test(identity?.identity?.ECID || '')) throw new Error('No live previous ECID; no profile created.');
        pending = {
          sandbox: selectedSandbox, phase: 'resetting', previousEcid: identity.identity.ECID,
          edgeSnapshot: JSON.stringify(global.DemoLabEdgeConfig.edgeConfigOverrides()),
          firstName: $('loyaltyRegistrationFirstName').value.trim(), lastName: $('loyaltyRegistrationLastName').value.trim(),
          email: $('loyaltyRegistrationEmail').value.trim(), customerId: $('loyaltyRegistrationCustomerId').value.trim(),
          loyaltyId: $('loyaltyRegistrationLoyaltyId').value.trim(), propensity: Number($('loyaltyRegistrationPropensity').value),
          points: Number($('loyaltyRegistrationPoints').value), accepted: false,
        };
        save();
        $('loyaltyRegistrationReadiness').textContent = 'Profile: waiting. Loyalty: not verified. Journey: not verified.';
        $('loyaltyRegistrationDialog').close();
        status('Registration saved. Resetting Adobe visitor before customer association…');
        await global.AepDemoVisitorReset.reset({ confirmed: true });
      } catch (error) { status(error.message, true); }
      finally {
        running = false;
        status($('loyaltyRegistrationStatus').textContent, $('loyaltyRegistrationStatus').dataset.error === 'true');
      }
    });
    $('loyaltyRegistrationEmailConvention').addEventListener('click', () => {
      try {
        const prefix = $('loyaltyRegistrationEmailPrefix').value.trim();
        const domain = $('loyaltyRegistrationEmailDomain').value.trim();
        if (!/^[a-zA-Z0-9._-]+$/.test(prefix) || !/^[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/.test(domain)) {
          throw new Error('Provide a valid test email prefix and domain.');
        }
        localStorage.setItem(conventionKey(), JSON.stringify({ prefix, domain })); identifiers();
      } catch (error) { status(error.message, true); }
    });
    $('loyaltyRegistrationWait').addEventListener('click', () => void cycle());
    $('loyaltyRegistrationRetry').addEventListener('click', () => void cycle(true));
    $('loyaltyRegistrationCopy').addEventListener('click', async () => {
      try { await navigator.clipboard.writeText(details(pending)); status('Registration details copied.'); }
      catch (error) { status('Copy failed: ' + error.message + '. Select the displayed details instead.', true); }
    });
    global.addEventListener('aep-demo-visitor-reset-complete', () => void submitAfterReset());
    global.addEventListener('aep-demo-visitor-reset-state', event => {
      if (pending?.phase === 'resetting' && event.detail.status === 'error') {
        status('Visitor isolation failed. Registration preserved; no profile sent. Use the New visitor recovery banner.', true);
      }
    });
    global.addEventListener('aep-demo-visitor-invalidated', () => { stop(); status('Another tab changed the visitor. Restore and verify isolation before resuming.', true); });
    global.addEventListener('aep-demo-visitor-reset-start', () => {
      if (pending?.phase !== 'resetting') { stop(); status('Visitor changed. Saved registration will not be recreated.', true); }
    });
    global.addEventListener('aep-global-sandbox-change', () => {
      $('loyaltyRegistrationDialog').close(); restore();
    });
    global.addEventListener('pagehide', stop);
    $('customerEmail').addEventListener('change', () => {
      if (!loading && pending && $('customerEmail').value.trim() !== pending.email) {
        $('loyaltyRegistrationReadiness').textContent = 'Selected profile changed. Loyalty and Journey readiness not verified for this selection.';
      }
    });
    try { restore(); }
    catch (error) { status('Registration cannot resume: ' + error.message, true); }
  }

  global.LloydsDemoRegistration = {
    init, verify,
    verifyActive(data) {
      if (loading && !verify(data, pending)) throw new Error('Registration attributes changed during Load profile; auto-load stopped.');
    },
    loyaltyReady() {
      if (pending?.phase === 'ready') $('loyaltyRegistrationReadiness').textContent =
        'Profile: ready. Loyalty: state verified. Journey: not verified (state and content delivery do not prove journey entry).';
    },
    loyaltyUnverified() {
      if (pending?.phase === 'ready') $('loyaltyRegistrationReadiness').textContent =
        'Profile: ready. Loyalty: refresh unverified; previous state may be stale. Journey: not verified.';
    },
  };
})(window);
