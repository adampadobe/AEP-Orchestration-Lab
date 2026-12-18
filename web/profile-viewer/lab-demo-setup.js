(function () {
  'use strict';

  function mount(container, initialOptions) {
    if (typeof container === 'string') container = document.querySelector(container);
    if (!container) throw new Error('Demo setup requires an existing extension container.');
    var options = Object.assign({}, initialOptions);
    var epoch = 0, pending = false, dirty = false, instance = null, operation = null, controller = null, expiryTimer = null;
    var root = document.createElement('section');
    root.className = 'lab-demo-setup';
    root.setAttribute('aria-label', 'Demo setup');
    function element(tag, value) {
      var node = document.createElement(tag);
      if (value) node.textContent = value;
      return node;
    }
    function labelled(label, node, parent) {
      var wrapper = element('label', label);
      node.setAttribute('aria-label', label);
      wrapper.appendChild(node);
      (parent || root).appendChild(wrapper);
      return node;
    }
    function button(label, action, parent) {
      var node = element('button', label);
      node.type = 'button';
      node.addEventListener('click', function () { run(action); });
      (parent || root).appendChild(node);
      return node;
    }
    function advanced(label) {
      var details = element('details');
      details.appendChild(element('summary', label));
      root.appendChild(details);
      return details;
    }
    root.appendChild(element('h3', 'Demo setup'));
    root.appendChild(element('p', 'Check setup is metadata-only. Draft creation does not publish an experience. Profile, event, enrollment and decision execution require separate actions.'));
    var status = element('p', 'No checks or writes have run.');
    status.setAttribute('role', 'status');
    status.setAttribute('aria-live', 'polite');
    root.appendChild(status);
    var instanceInput = labelled('Scoped instance ID', element('input'));
    instanceInput.type = 'text';
    instanceInput.value = options.instanceId || '';
    var loadButton = button('Load scoped instance', async function () {
      var response = await request('instance', { instanceId: instanceInput.value.trim() });
      instance = response.instance;
      dirty = false;
      options.instanceId = instance.instanceId;
      presentation.value = JSON.stringify(instance.presentation, null, 2);
      bindings.value = JSON.stringify(instance.bindings, null, 2);
      operation = null;
      clearReport();
      status.textContent = 'Loaded revision ' + instance.revision + '. Saved configuration is not readiness.';
      if (options.onInstance) options.onInstance(instance);
    });
    var configuration = advanced('Advanced: presentation and private exact-ID bindings');
    var presentation = labelled('Presentation JSON (no resource IDs or credentials)', element('textarea'), configuration);
    presentation.rows = 7;
    presentation.spellcheck = false;
    presentation.value = options.presentation ? JSON.stringify(options.presentation, null, 2) : '';
    var bindings = labelled('Private exact-ID bindings JSON (use existing resources)', element('textarea'), configuration);
    bindings.rows = 9;
    bindings.spellcheck = false;
    bindings.value = '{}';
    var saveButton = button('Save scoped instance / use existing bindings', async function () {
      var params = { presentation: JSON.parse(presentation.value), bindings: JSON.parse(bindings.value) };
      if (instance) { params.instanceId = instance.instanceId; params.expectedRevision = instance.revision; }
      var response = await request('save', params);
      instance = response.instance;
      dirty = false;
      instanceInput.value = instance.instanceId;
      options.instanceId = instance.instanceId;
      presentation.value = JSON.stringify(instance.presentation, null, 2);
      bindings.value = JSON.stringify(instance.bindings, null, 2);
      operation = null;
      clearReport();
      status.textContent = 'Saved private revision ' + instance.revision + '; no Adobe resources were changed.';
      if (options.onInstance) options.onInstance(instance);
    }, configuration);
    var checkButton = button('Check setup (read-only)', async function () {
      requireInstance();
      var response = await request('readiness', { instanceId: instance.instanceId });
      clearReport();
      var report = response.report;
      if (report.revision !== instance.revision || report.bindingFingerprint !== instance.fingerprint) throw new Error('Readiness belongs to another revision. Load and recheck.');
      report.capabilities.forEach(function (item) {
        var row = element('li', item.name + ': ' + item.status + ' - ' + item.detail);
        row.appendChild(element('p', item.remediation));
        reportList.appendChild(row);
      });
      status.textContent = 'Observed ' + report.observedAt + '. Expires ' + report.expiresAt + '. Overall: ' + report.status + '. Browser/runtime evidence remains separate.';
      expiryTimer = setTimeout(function () {
        clearReport();
        status.textContent = 'Readiness is stale. Recheck setup before relying on its observations.';
      }, Math.max(0, Date.parse(report.expiresAt) - Date.now()));
    });
    var reportList = element('ul');
    root.appendChild(reportList);
    var guided = element('section');
    guided.className = 'lab-demo-setup-guided';
    guided.setAttribute('aria-label', 'Guided draft setup');
    root.appendChild(guided);
    guided.appendChild(element('h4', 'Prepare a reviewed draft'));
    var draftKind = labelled('Draft type', element('select'), guided);
    [['channel-draft', 'Channel configuration draft'], ['campaign-draft', 'Empty campaign draft']].forEach(function (item) {
      var option = element('option', item[1]);
      option.value = item[0];
      draftKind.appendChild(option);
    });
    var draftName = labelled('Draft name', element('input'), guided);
    draftName.type = 'text';
    var nameHint = element('p');
    guided.appendChild(nameHint);
    var channelFields = element('div');
    channelFields.className = 'lab-demo-setup-channel-fields';
    guided.appendChild(channelFields);
    var placement = labelled('Exact saved placement', element('select'), channelFields);
    var pageUrl = labelled('Saved channel page URL', element('input'), channelFields);
    var location = labelled('Saved channel location', element('input'), channelFields);
    var format = labelled('Saved channel format', element('input'), channelFields);
    [pageUrl, location, format].forEach(function (node) { node.type = 'text'; node.readOnly = true; });
    location.placeholder = 'Not applicable for this channel';
    format.placeholder = 'Not applicable for this channel';
    var draftNotice = element('p');
    guided.appendChild(draftNotice);
    var guidedButton = button('Review selected draft', async function () {
      requireInstance();
      var params = { name: draftName.value.trim() };
      if (!validDraftName()) throw new Error(nameHint.textContent);
      if (draftKind.value === 'channel-draft') {
        var boundPlacement = selectedPlacement();
        if (!boundPlacement) throw new Error('Save an exact unbound channel placement before reviewing its draft.');
        params.channel = boundPlacement.channel;
        params.url = boundPlacement.pageUrl;
        if (boundPlacement.location !== undefined) params.location = boundPlacement.location;
        if (boundPlacement.format !== undefined) params.format = boundPlacement.format;
      }
      var value = [{ id: 'guided-draft', adapter: draftKind.value, params: params }];
      steps.value = JSON.stringify(value, null, 2);
      await reviewSteps(value);
    }, guided);
    root.appendChild(element('p', 'Review only supported exact steps: channel-draft, campaign-draft, campaign-package, campaign-policy or catalog-create. Profile/event infrastructure and new Loyalty, Tags, datastream, Flow and content authoring remain separately reviewed handoffs. Newly created IDs must be explicitly rebound in a later revision; they are never guessed.'));
    var advancedSteps = advanced('Advanced: exact attachment / catalog steps');
    var steps = labelled('Exact setup steps JSON, in dependency order', element('textarea'), advancedSteps);
    steps.rows = 8;
    steps.spellcheck = false;
    steps.value = '[]';
    var previewButton = button('Review exact draft / catalog changes', async function () {
      await reviewSteps(JSON.parse(steps.value));
    }, advancedSteps);
    async function reviewSteps(value) {
      requireInstance();
      var response = await request('preview', { instanceId: instance.instanceId, expectedRevision: instance.revision,
        intentId: crypto.randomUUID(), steps: value });
      setOperation(response.operation);
      status.textContent = 'Review the complete payload and warnings. Nothing has been created in Adobe.';
    }
    var review = element('pre');
    review.tabIndex = 0;
    review.setAttribute('aria-label', 'Exact reviewed setup operation');
    root.appendChild(review);
    var confirmation = labelled('Type the exact confirmation phrase shown in the review', element('input'));
    confirmation.type = 'text';
    confirmation.autocomplete = 'off';
    var confirmed = labelled('I confirm these exact scoped changes', element('input'));
    confirmed.type = 'checkbox';
    var race = labelled('I separately acknowledge that another user/API may change or publish the campaign between its final read and write', element('input'));
    race.type = 'checkbox';
    var applyButton = button('Apply exactly reviewed changes', async function () {
      if (!operation || operation.state !== 'preview') throw new Error('Review a fresh exact operation first.');
      if (!confirmed.checked || confirmation.value !== operation.confirmationPhrase) throw new Error('The exact phrase and explicit confirmation are required.');
      var requiresRace = operation.steps.some(function (step) { return step.reviewed.nonAtomicAcknowledgementRequired; });
      if (requiresRace && !race.checked) throw new Error('A separate non-atomic race acknowledgement is required.');
      var payload = { operationId: operation.operationId, fingerprint: operation.fingerprint,
        confirmationPhrase: confirmation.value, confirmed: true, nonAtomicWriteAcknowledged: race.checked };
      // Retain the original receipt before sending; a network failure must not enable replay.
      operation.state = 'submission-started';
      review.textContent = JSON.stringify(operation, null, 2);
      var response = await request('apply', payload);
      setOperation(response.operation);
      clearReport();
      status.textContent = response.operation.state === 'verified'
        ? 'Reviewed resources verified. Bind returned IDs and recheck; drafts are not published experiences.'
        : 'Stopped or uncertain. Use read-only recovery for the original operation. Do not retry writes.';
    });
    var recoveryId = labelled('Original operation ID (also works after reloading or MCP/browser crossover)', element('input'));
    recoveryId.type = 'text';
    var recoverButton = button('Read original operation / recover read-only', async function () {
      var response = await request('status', { operationId: recoveryId.value.trim() });
      setOperation(response.operation);
      status.textContent = 'Read-only recovery: ' + response.operation.state + '. ' + response.operation.recovery;
    });
    root.appendChild(element('p', 'No automatic retry, resume, rollback, deletion or publication. Preserve the operation ID after an uncertain submission. Reconciliation locks require manual review.'));
    var controls = [loadButton, saveButton, checkButton, guidedButton, previewButton, applyButton, recoverButton,
      draftKind, draftName, placement, instanceInput, presentation, bindings, steps, confirmation, confirmed, race, recoveryId];
    function edited() {
      dirty = true;
      clearReport();
      if (operation?.state === 'preview') { operation = null; review.textContent = ''; }
      updateControls();
    }
    presentation.addEventListener('input', edited);
    bindings.addEventListener('input', edited);
    function changeDraft() {
      if (operation?.state === 'preview') { operation = null; review.textContent = ''; }
      confirmation.value = '';
      confirmed.checked = false;
      race.checked = false;
      updateControls();
    }
    steps.addEventListener('input', changeDraft);
    draftKind.addEventListener('change', changeDraft);
    draftName.addEventListener('input', changeDraft);
    placement.addEventListener('change', changeDraft);
    function eligiblePlacements() {
      return (instance?.bindings?.placements || []).filter(function (item) {
        if (item.channelId || typeof item.pageUrl !== 'string') return false;
        if (item.channel === 'web' || item.channel === 'inapp') return item.location === undefined && item.format === undefined;
        if (item.channel === 'messagefeed') return !!item.location && item.format === undefined;
        return item.channel === 'code' && !!item.location && item.format === 'json';
      });
    }
    function validDraftName() {
      var name = draftName.value.trim();
      return draftKind.value === 'channel-draft' ? /^[A-Za-z][A-Za-z0-9_.-]{1,99}$/.test(name)
        : name.length > 0 && name.length <= 200 && !/[\u0000-\u001f\u007f]/.test(name);
    }
    function selectedPlacement() {
      return eligiblePlacements().find(function (item) { return item.id === placement.value; });
    }
    function updateGuided() {
      var previous = placement.value;
      placement.replaceChildren();
      eligiblePlacements().forEach(function (item) {
        var option = element('option', item.id + ' - ' + item.channel + ' - ' + item.pageUrl);
        option.value = item.id;
        placement.appendChild(option);
      });
      if (Array.from(placement.options).some(function (option) { return option.value === previous; })) placement.value = previous;
      var selected = selectedPlacement();
      var channelDraft = draftKind.value === 'channel-draft';
      draftName.maxLength = channelDraft ? 100 : 200;
      nameHint.textContent = channelDraft
        ? 'Channel name: 2-100 characters, beginning with a letter; letters, numbers, underscores, dots or hyphens only.'
        : 'Campaign name: 1-200 single-line characters.';
      channelFields.hidden = !channelDraft;
      pageUrl.value = selected?.pageUrl || '';
      location.value = selected?.location || '';
      format.value = selected?.format || '';
      draftNotice.textContent = !instance ? 'Load or save an authenticated scoped instance first; no resources are discovered or created automatically.'
        : dirty ? 'Save or reload edited bindings before reviewing a draft.'
        : operation && !['preview', 'verified'].includes(operation.state) ? 'Preserve the original operation and recover read-only. Further draft review is blocked until manual reconciliation; no automatic unlock.'
        : channelDraft && !selected ? 'No applicable unbound saved placement is available. Use Advanced to bind the exact page, channel, location and format, then save. No IDs are guessed.'
        : channelDraft ? 'Page, channel, location and format come only from this saved placement. Review creates a draft, not a published experience.'
        : 'An empty regular scheduled Marketing ECID/all-profiles draft, with schedule disabled and no packages. Content and publication remain separate.';
    }
    function updateControls() {
      controls.forEach(function (control) { control.disabled = pending; });
      updateGuided();
      var uncertain = operation && !['preview', 'verified'].includes(operation.state);
      guidedButton.disabled = pending || dirty || !instance || !validDraftName()
        || (draftKind.value === 'channel-draft' && !selectedPlacement()) || uncertain;
      previewButton.disabled = pending || dirty || !instance || uncertain;
      applyButton.disabled = pending || dirty || !operation || operation.state !== 'preview' || Date.now() >= operation.expiresAt;
    }
    function clearReport() {
      if (expiryTimer) clearTimeout(expiryTimer);
      expiryTimer = null;
      reportList.replaceChildren();
    }
    function setOperation(value) {
      operation = value;
      review.textContent = JSON.stringify(value, null, 2);
      recoveryId.value = value.operationId;
      confirmation.value = '';
      confirmed.checked = false;
      race.checked = false;
      if (options.onOperation) options.onOperation(value);
    }
    function requireInstance() {
      if (!instance) throw new Error('Load or save an authenticated scoped instance first.');
      if (dirty) throw new Error('Save or reload edited bindings/presentation before checking or reviewing setup.');
    }
    function currentSandbox() { return typeof options.sandbox === 'function' ? options.sandbox() : options.sandbox; }
    async function request(action, params) {
      var ownEpoch = epoch;
      var sandbox = currentSandbox();
      if (!sandbox || typeof options.getAuthHeaders !== 'function') throw new Error('Signed-in Lab authentication and an explicit authorized sandbox are required.');
      var headers = await options.getAuthHeaders();
      if (ownEpoch !== epoch || sandbox !== currentSandbox()) throw new Error('Setup context changed; load the current scoped instance.');
      var isPost = ['save', 'preview', 'apply'].includes(action);
      var url = '/api/lab/demo-setup';
      if (!isPost) url += '?' + new URLSearchParams(Object.assign({}, params, { action: action, sandbox: sandbox }));
      controller = new AbortController();
      var response = await fetch(url, { method: isPost ? 'POST' : 'GET', credentials: 'same-origin',
        headers: Object.assign({}, headers, isPost ? { 'Content-Type': 'application/json' } : {}),
        body: isPost ? JSON.stringify(Object.assign({}, params, { action: action, sandbox: sandbox })) : undefined,
        signal: controller.signal, cache: 'no-store' });
      var result = await response.json();
      if (ownEpoch !== epoch || sandbox !== currentSandbox()) throw new Error('Discarded stale setup response after context change.');
      var currentHeaders = await options.getAuthHeaders();
      if (JSON.stringify(headers) !== JSON.stringify(currentHeaders)) throw new Error('Authentication changed. Discarded the previous response; reload in the current scope.');
      if (!response.ok || result.ok === false) {
        if (action === 'apply' && result.operation) setOperation(result.operation);
        throw new Error(result.error || 'Demo setup request failed; preserve the original operation ID.');
      }
      return result;
    }
    async function run(action) {
      if (pending) return;
      var ownEpoch = epoch;
      pending = true;
      updateControls();
      try { await action(); }
      catch (error) {
        if (ownEpoch === epoch) status.textContent = error.message + (operation && operation.state !== 'preview' ? ' Recover operation ' + operation.operationId + ' read-only; never replay.' : '');
      } finally {
        if (ownEpoch === epoch) { pending = false; updateControls(); }
      }
    }
    function invalidate() {
      epoch += 1;
      if (controller) controller.abort();
      controller = null;
      pending = false;
      dirty = false;
      instance = null;
      operation = null;
      bindings.value = '{}';
      review.textContent = '';
      confirmation.value = '';
      confirmed.checked = false;
      race.checked = false;
      clearReport();
      status.textContent = 'Context changed. Load or save the instance in the current authenticated scope; previous checks are invalid.';
      updateControls();
    }
    var unsubscribe = window.envBar && window.envBar.onChange ? window.envBar.onChange(invalidate) : null;
    var contextEvents = ['aep-global-sandbox-change', 'aep-access-scope-change', 'aep-access-forced-logout', 'aep-sandbox-grant-denied'];
    contextEvents.forEach(function (name) { window.addEventListener(name, invalidate); });
    var unsubscribeAuth = null;
    if (window.firebase?.apps?.length && typeof window.firebase.auth === 'function') {
      var auth = window.firebase.auth();
      var lastUid = auth.currentUser?.uid || null;
      unsubscribeAuth = auth.onAuthStateChanged(function (user) {
        var uid = user?.uid || null;
        if (uid !== lastUid) { lastUid = uid; invalidate(); }
      });
    }
    container.appendChild(root);
    updateControls();
    return {
      invalidate: invalidate,
      setContext: function (nextOptions) {
        invalidate();
        options = Object.assign({}, nextOptions);
        instanceInput.value = options.instanceId || '';
        presentation.value = options.presentation ? JSON.stringify(options.presentation, null, 2) : '';
      },
      destroy: function () {
        invalidate();
        if (unsubscribe) unsubscribe();
        if (unsubscribeAuth) unsubscribeAuth();
        contextEvents.forEach(function (name) { window.removeEventListener(name, invalidate); });
        root.remove();
      },
    };
  }
  window.LabDemoSetup = Object.freeze({ mount: mount });
}());
