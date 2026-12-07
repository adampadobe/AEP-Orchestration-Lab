(function () {
  'use strict';

  var ids = ['gmail-connect', 'gmail-disconnect', 'gmail-refresh', 'gmail-reconcile-credential', 'gmail-preview', 'gmail-start', 'gmail-pause', 'gmail-recover', 'gmail-review', 'gmail-review-next'];
  var el = {};
  ids.concat(['gmail-auth-status', 'gmail-verify-email', 'gmail-state', 'gmail-result', 'gmail-trace', 'gmail-config', 'gmail-config-fields', 'gmail-preview-list', 'gmail-review-list', 'gmail-review-status', 'gmail-recovery-status', 'gmail-credential-recovery-help', 'gmail-approval']).forEach(function (id) { el[id] = document.getElementById(id); });
  var callback = window.gmailEngagementCallback;
  delete window.gmailEngagementCallback;
  var storageKey = 'aepGmailEngagementOAuth';
  var user = null, verificationUser = null, busy = false, available = false, connected = false, enabled = false, blocked = false, previewReady = false, credentialTransitionActive = false, automationAvailable = false, config = null;
  var reviewId = null, nextPageToken = null, approvalPending = false, authGeneration = 0;
  var errors = {
    GMAIL_OWNER_REQUIRED: 'A verified, non-anonymous authorized Lab owner sign-in is required.',
    OWNER_REQUIRED: 'A verified, non-anonymous authorized Lab owner sign-in is required.',
    GMAIL_RECONNECT_NEEDED: 'Gmail needs to be reconnected. Automation must remain paused.',
    GMAIL_NOT_CONNECTED: 'Connect Gmail before continuing.',
    GMAIL_ENGAGEMENT_AUTOMATION_DISABLED: 'Automated link actions and scheduled engagement are disabled.',
    GMAIL_CREDENTIAL_RECOVERY_UNAVAILABLE: 'Credential recovery is unavailable for this transition. Sent revocations, pending disconnects and legacy transitions cannot be safely reconciled, even if Google accepted the request. Check the refreshed status; do not clear any remaining lock manually or rely on a timeout or retry.',
    GMAIL_CREDENTIAL_REVOCATION_UNKNOWN: 'Google revocation was not confirmed. The credential transition remains locked; do not clear it manually or rely on a timeout or retry.',
    GMAIL_CREDENTIAL_REVOCATION_PENDING: 'Google accepted the revocation request, but full effect is not verified. Local credentials were removed and the transition remains locked. Do not clear it manually or rely on a timeout or retry.',
    GMAIL_REVIEW_DEADLINE: 'Inbox review took too long. Start a new review.',
    CONFIGURATION_REQUIRED: 'The Gmail engagement service is not configured.',
    INVALID_STATE: 'The sign-in session expired or did not match. Start again.',
  };

  function setControls() {
    var ready = !!user && available && !busy && !credentialTransitionActive;
    el['gmail-verify-email'].disabled = !verificationUser || busy;
    el['gmail-refresh'].disabled = !user || busy;
    el['gmail-reconcile-credential'].hidden = !user || !available || !credentialTransitionActive;
    el['gmail-reconcile-credential'].disabled = !user || !available || busy || !credentialTransitionActive;
    el['gmail-credential-recovery-help'].hidden = el['gmail-reconcile-credential'].hidden;
    el['gmail-connect'].disabled = !ready || connected;
    el['gmail-disconnect'].disabled = !ready || !connected;
    el['gmail-config-fields'].disabled = !ready || !connected || enabled || blocked;
    el['gmail-preview'].disabled = !ready || !connected || approvalPending;
    el['gmail-start'].disabled = !ready || !automationAvailable || !connected || enabled || blocked || !previewReady || !config || approvalPending;
    el['gmail-pause'].disabled = !ready || !connected || !enabled;
    el['gmail-recover'].disabled = !ready || !blocked;
    el['gmail-review'].disabled = !ready || !connected || approvalPending;
    el['gmail-review-next'].disabled = !ready || !connected || !nextPageToken || approvalPending;
    el['gmail-review-list'].querySelectorAll('button').forEach(function (button) { button.disabled = !ready || !connected || approvalPending; });
    el['gmail-approval'].querySelectorAll('button').forEach(function (button) { button.disabled = !ready; });
  }

  async function request(action, payload) {
    if (!user) throw new Error('A verified owner sign-in is required.');
    var generation = authGeneration, current = user;
    var token;
    try { token = await current.getIdToken(); } catch (_) { throw new Error('Could not obtain Lab authentication.'); }
    if (generation !== authGeneration || current !== user) throw new Error('Lab sign-in changed. Refresh status.');
    var response;
    try {
      response = await fetch('/api/gmail-engagement', {
        method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
        body: JSON.stringify(Object.assign({ action: action }, payload || {})), cache: 'no-store',
      });
    } catch (_) { throw new Error('Gmail engagement could not be reached.'); }
    if (generation !== authGeneration || current !== user) throw new Error('Lab sign-in changed. Refresh status.');
    var data;
    try { data = await response.json(); } catch (_) { throw new Error('Gmail engagement returned an invalid response (HTTP ' + response.status + ').'); }
    if (generation !== authGeneration || current !== user) throw new Error('Lab sign-in changed. Refresh status.');
    if (!response.ok || !data || data.ok !== true) {
      var details = [];
      if (data && typeof data.code === 'string' && /^[A-Z0-9_]{1,80}$/.test(data.code)) details.push('Code: ' + data.code);
      if (data && typeof data.requestId === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(data.requestId)) details.push('Request ID: ' + data.requestId);
      throw new Error((errors[data && data.code] || 'Gmail engagement request failed (HTTP ' + response.status + ').') + (details.length ? ' ' + details.join(' · ') : ''));
    }
    return data;
  }

  function timeFromMinutes(value) {
    if (!Number.isInteger(value) || value < 0 || value > 1440) return '';
    if (value === 1440) return '00:00';
    return String(Math.floor(value / 60)).padStart(2, '0') + ':' + String(value % 60).padStart(2, '0');
  }
  function minutes(value) {
    var parts = value.split(':').map(Number);
    return parts.length === 2 ? parts[0] * 60 + parts[1] : NaN;
  }
  function populateConfig(value) {
    var form = el['gmail-config'];
    ['timezone', 'maxMessages', 'queryWindowHours', 'delayMs', 'intervalMinutes'].forEach(function (name) { form.elements[name].value = value[name] == null ? '' : value[name]; });
    ['clickProbability', 'unsubscribeProbability'].forEach(function (name) { form.elements[name].value = typeof value[name] === 'number' ? value[name] * 100 : ''; });
    form.elements.start.value = timeFromMinutes(value.startMinute);
    form.elements.end.value = timeFromMinutes(value.endMinute);
    form.querySelectorAll('input[name="day"]').forEach(function (day) { day.checked = Array.isArray(value.days) && value.days.includes(Number(day.value)); });
  }
  function readConfig() {
    var form = el['gmail-config'];
    var value = {
      enabled: false, timezone: form.elements.timezone.value.trim(),
      days: Array.from(form.querySelectorAll('input[name="day"]:checked')).map(function (day) { return Number(day.value); }),
      startMinute: minutes(form.elements.start.value), endMinute: form.elements.end.value === '00:00' ? 1440 : minutes(form.elements.end.value),
      maxMessages: Number(form.elements.maxMessages.value), queryWindowHours: Number(form.elements.queryWindowHours.value),
      clickProbability: Number(form.elements.clickProbability.value) / 100,
      unsubscribeProbability: Number(form.elements.unsubscribeProbability.value) / 100,
      delayMs: Number(form.elements.delayMs.value), intervalMinutes: Number(form.elements.intervalMinutes.value),
    };
    if (!value.timezone || !value.days.length || !Number.isInteger(value.startMinute) || !Number.isInteger(value.endMinute) || value.startMinute >= value.endMinute ||
        !Number.isInteger(value.maxMessages) || value.maxMessages < 1 || value.maxMessages > 50 ||
        !Number.isInteger(value.queryWindowHours) || value.queryWindowHours < 1 || value.queryWindowHours > 168 ||
        !Number.isFinite(value.clickProbability) || value.clickProbability < 0 || value.clickProbability > 1 ||
        !Number.isFinite(value.unsubscribeProbability) || value.unsubscribeProbability < 0 || value.unsubscribeProbability > 1 ||
        !Number.isInteger(value.delayMs) || value.delayMs < 0 || value.delayMs > 30000 ||
        !Number.isInteger(value.intervalMinutes) || value.intervalMinutes < 1 || value.intervalMinutes > 1440) throw new Error('Check the configuration, including days and a start time before the end time.');
    return value;
  }
  function renderTrace(items) {
    el['gmail-trace'].replaceChildren();
    if (!Array.isArray(items)) return;
    items.slice(0, 50).forEach(function (entry) {
      if (!entry || typeof entry !== 'object') return;
      var parts = [];
      ['event', 'status', 'outcome', 'code'].forEach(function (key) {
        if (typeof entry[key] === 'string' && /^[a-zA-Z0-9_-]{1,60}$/.test(entry[key])) parts.push(entry[key]);
      });
      ['count', 'processed', 'completed', 'failed'].forEach(function (key) {
        if (Number.isSafeInteger(entry[key]) && entry[key] >= 0) parts.push(key + ': ' + entry[key]);
      });
      if (typeof entry.timestamp === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/.test(entry.timestamp)) parts.push(entry.timestamp);
      if (parts.length) { var li = document.createElement('li'); li.textContent = parts.join(' · '); el['gmail-trace'].appendChild(li); }
    });
  }
  function status(data) {
    if (typeof data.connected !== 'boolean' || !data.config || typeof data.config.enabled !== 'boolean') throw new Error('Gmail engagement returned an incomplete status. Controls remain disabled.');
    connected = data.connected;
    config = data.config;
    enabled = data.config.enabled;
    blocked = data.blocked === true;
    previewReady = data.previewReady === true;
    credentialTransitionActive = data.credentialTransitionActive === true;
    automationAvailable = data.automationAvailable === true;
    available = true;
    el['gmail-state'].textContent = (connected ? 'Gmail connected' : 'Gmail disconnected') + ' · Automation ' + (credentialTransitionActive ? 'locked during credential transition; operator reconciliation required if interrupted' : blocked ? 'blocked' : enabled ? 'enabled' : automationAvailable ? 'paused' : 'disabled pending link-safety review');
    var eligible = data.recoveryEligibleAt;
    el['gmail-recovery-status'].textContent = blocked
      ? 'Review any unknown prior actions before recovery. Pausing or recovery cannot cancel an HTTP request already in flight.' +
        (typeof eligible === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/.test(eligible) ? ' Recovery eligible after: ' + eligible + '.' : '')
      : '';
    populateConfig(config);
    renderTrace(data.trace || data.history);
  }
  function clearReview() {
    reviewId = null; nextPageToken = null; approvalPending = false;
    el['gmail-review-list'].replaceChildren();
    el['gmail-approval'].replaceChildren(); el['gmail-approval'].hidden = true;
    el['gmail-review-status'].textContent = '';
  }
  function renderMessages(target, messages, review) {
    target.replaceChildren();
    if (!Array.isArray(messages)) throw new Error('The server did not return a message list.');
    messages.forEach(function (message) {
      if (!message || typeof message.id !== 'string') return;
      var li = document.createElement('li');
      var label = document.createElement('span');
      label.textContent = [message.subject || '(No subject)', message.sender || message.from || '', message.date || ''].filter(function (x) { return typeof x === 'string' && x; }).join(' · ');
      li.appendChild(label);
      if (review) {
        var button = document.createElement('button');
        button.type = 'button'; button.className = 'btn'; button.textContent = 'Request Trash';
        button.addEventListener('click', function () {
          if (!reviewId || approvalPending) return;
          run(async function () { try { showResult(await request('request_trash', { reviewId: reviewId, messageId: message.id })); } catch (error) { clearReview(); throw new Error('Trash request outcome is unknown. Check Gmail and reload the review before retrying. ' + error.message); } });
        });
        li.appendChild(button);
      }
      target.appendChild(li);
    });
  }
  function showApproval(data) {
    var requests = data.inputRequests;
    var requestEntry = requests && requests.approval_choice;
    var params = requestEntry && requestEntry.params;
    var schema = params && params.requestedSchema;
    var property = schema && schema.properties && schema.properties.approval_choice;
    if (typeof data.reviewId !== 'string' || typeof data.approvalId !== 'string' ||
        !requests || Object.keys(requests).length !== 1 || !requestEntry || requestEntry.method !== 'elicitation/create' || !params || params.mode !== 'form' ||
        typeof params.message !== 'string' || !property || !Array.isArray(property.enum) || !property.enum.length ||
        Object.keys(schema.properties).length !== 1 ||
        property.enum.some(function (value) { return typeof value !== 'string'; }) ||
        (property.enumNames && (!Array.isArray(property.enumNames) || property.enumNames.length !== property.enum.length || property.enumNames.some(function (value) { return typeof value !== 'string'; })))) {
      approvalPending = true;
      throw new Error('An unsupported approval form was received. No answer was sent; stop and review the request.');
    }
    approvalPending = true; reviewId = data.reviewId;
    var box = el['gmail-approval']; box.replaceChildren(); box.hidden = false;
    var question = document.createElement('p'); question.textContent = params.message; box.appendChild(question);
    var title = document.createElement('p'); title.textContent = typeof property.title === 'string' ? property.title : 'Choose a response'; box.appendChild(title);
    var selected = null;
    property.enum.forEach(function (value, index) {
      var label = document.createElement('label'), radio = document.createElement('input');
      radio.type = 'radio'; radio.name = 'gmail-approval-choice'; radio.value = value;
      radio.addEventListener('change', function () { selected = value; });
      label.appendChild(radio);
      var text = document.createElement('span'); text.textContent = property.enumNames ? property.enumNames[index] : value; label.appendChild(text); box.appendChild(label);
    });
    var submit = document.createElement('button'); submit.type = 'button'; submit.className = 'btn'; submit.textContent = 'Submit selected response';
    submit.addEventListener('click', function () {
      if (selected === null) { el['gmail-result'].textContent = 'Select a choice first.'; return; }
      run(async function () { try { showResult(await request('respond_approval', { reviewId: data.reviewId, approvalId: data.approvalId, inputResponses: { approval_choice: { action: 'accept', content: { approval_choice: selected } } } })); } catch (error) { clearReview(); throw new Error('Approval response outcome is unknown. Check Gmail and reload the review before retrying. ' + error.message); } });
    });
    box.appendChild(submit);
    var cancel = document.createElement('button'); cancel.type = 'button'; cancel.className = 'btn'; cancel.textContent = 'Cancel approval';
    cancel.addEventListener('click', function () {
      run(async function () { try { showResult(await request('respond_approval', { reviewId: data.reviewId, approvalId: data.approvalId, inputResponses: { approval_choice: { action: 'cancel' } } })); } catch (error) { clearReview(); throw new Error('Approval cancellation outcome is unknown. Check Gmail and reload the review before retrying. ' + error.message); } });
    });
    box.appendChild(cancel);
  }
  function showResult(data) {
    if (data.status === 'approval_required') { showApproval(data); return; }
    approvalPending = false; el['gmail-approval'].replaceChildren(); el['gmail-approval'].hidden = true;
    if (data.status === 'complete' && Array.isArray(data.messages)) {
      reviewId = data.reviewId || null; nextPageToken = data.nextPageToken || null;
      renderMessages(el['gmail-review-list'], data.messages, true);
      el['gmail-review-status'].textContent = data.incomplete ? 'Results are incomplete. Review subsequent pages.' : 'Review each message before requesting Trash.';
    } else {
      clearReview();
      var outcomes = { completed: 'Request completed.', trashed: 'Message moved to Trash.', denied: 'Approval was denied; no further messages were processed.', cancelled: 'Approval cancelled; no further messages were processed.', stale: 'The message is no longer eligible for Trash.', no_longer_eligible: 'The message is no longer eligible for Trash.', unknown: 'The outcome is unknown. Check Gmail before retrying.', blocked: 'The request was blocked.' };
      el['gmail-result'].textContent = outcomes[data.status] || 'The server did not confirm an outcome. Check status before retrying.';
    }
  }
  async function run(fn) {
    if (busy) return;
    busy = true; setControls();
    try { await fn(); } catch (error) { el['gmail-result'].textContent = error.message || 'The request failed.'; }
    finally { busy = false; setControls(); }
  }
  async function refresh() {
    available = false; setControls();
    try { status(await request('status')); } catch (error) {
      connected = false; enabled = false; blocked = false; previewReady = false; credentialTransitionActive = false; automationAvailable = false; config = null; clearReview();
      el['gmail-recovery-status'].textContent = '';
      el['gmail-state'].textContent = 'Status unavailable. Controls are disabled; the server state is unknown.';
      throw error;
    }
  }
  async function finishCallback() {
    if (!callback) return;
    var response = callback; callback = null;
    var raw = sessionStorage.getItem(storageKey); sessionStorage.removeItem(storageKey);
    if (response.error) throw new Error('Google sign-in was cancelled or denied.');
    var pending;
    try { pending = raw && JSON.parse(raw); } catch (_) { pending = null; }
    if (!pending || !response.code || !response.state || pending.state !== response.state) throw new Error(errors.INVALID_STATE);
    var generation = authGeneration, current = user;
    try {
      await request('finish_oauth', { code: response.code, state: response.state, verifier: pending.verifier });
    } catch (error) {
      if (generation !== authGeneration || current !== user) throw error;
      try { await refresh(); } catch (_) {
        throw new Error(error.message + ' Status refresh failed; the outcome is unknown and controls remain disabled.');
      }
      throw error;
    }
    await refresh();
    el['gmail-result'].textContent = 'Google authorization completed.';
  }

  el['gmail-refresh'].addEventListener('click', function () { run(refresh); });
  el['gmail-reconcile-credential'].addEventListener('click', function () {
    if (el['gmail-reconcile-credential'].disabled || el['gmail-reconcile-credential'].hidden) return;
    if (!window.confirm('Attempt to recover this credential transition? Pending connection attempts may be cancelled and Gmail may need reconnecting. Only safe outcomes can be reconciled. Automation will remain paused and a fresh preview will be required.')) return;
    run(async function () {
      var generation = authGeneration, current = user, recoveryError = null;
      try {
        var result = await request('reconcile_credential', { acknowledgeReconciliation: true });
        if (result.status !== 'reconciled' || result.enabled !== false) throw new Error('Credential recovery was not confirmed. Check status before continuing.');
      } catch (error) { recoveryError = error; }
      if (generation !== authGeneration || current !== user) throw new Error('Lab sign-in changed. Refresh status.');
      clearReview();
      try { await refresh(); } catch (_) {
        throw new Error((recoveryError ? recoveryError.message + ' ' : '') + 'Status refresh failed; the outcome is unknown and controls remain disabled.');
      }
      if (recoveryError) throw recoveryError;
      if (credentialTransitionActive || enabled || previewReady) {
        available = false;
        el['gmail-state'].textContent = 'Recovery status is inconsistent. Controls are disabled; refresh status before continuing.';
        throw new Error('Credential recovery did not confirm a paused state without a ready preview. Check status before continuing.');
      }
      el['gmail-result'].textContent = 'Credential transition recovered. Automation remains paused; a fresh preview is required.' +
        (connected ? '' : ' Reconnect Gmail before continuing.');
    });
  });
  el['gmail-connect'].addEventListener('click', function () { run(async function () {
    var data = await request('start_oauth');
    var url, redirect;
    try { url = new URL(data.authorizationUrl); redirect = new URL(url.searchParams.get('redirect_uri')); } catch (_) { throw new Error('The server returned an invalid Google authorization address.'); }
    var oauthState = url.searchParams.get('state');
    if (url.origin !== 'https://accounts.google.com' || url.pathname !== '/o/oauth2/v2/auth' || !oauthState || (data.state !== undefined && data.state !== oauthState) ||
        redirect.origin !== location.origin || redirect.pathname !== '/profile-viewer/gmail-engagement.html' || redirect.search || redirect.hash) throw new Error('The server returned an invalid Google authorization address.');
    sessionStorage.setItem(storageKey, JSON.stringify({ state: oauthState, verifier: data.verifier }));
    location.assign(url.href);
  }); });
  el['gmail-disconnect'].addEventListener('click', function () {
    if (!window.confirm('Disconnect Gmail and stop new automation? Google revocation can affect other grants made to this OAuth project. If a token is sent for revocation, the credential transition will remain locked with no supported recovery, even when Google accepts the request.')) return;
    run(async function () {
      var generation = authGeneration, current = user, result, disconnectError = null;
      try { result = await request('disconnect'); } catch (error) { disconnectError = error; }
      if (generation !== authGeneration || current !== user) throw new Error('Lab sign-in changed. Refresh status.');
      clearReview();
      try { await refresh(); } catch (_) {
        throw new Error((disconnectError ? disconnectError.message + ' ' : '') + 'Status refresh failed; the outcome is unknown and controls remain disabled.');
      }
      if (disconnectError) throw disconnectError;
      el['gmail-result'].textContent = 'Local credentials removed; no Google revocation was requested.';
    });
  });
  el['gmail-config'].addEventListener('submit', function (event) { event.preventDefault(); run(async function () { previewReady = false; await request('configure', { config: readConfig() }); await refresh(); el['gmail-result'].textContent = 'Configuration saved. Complete a fresh preview before starting.'; }); });
  el['gmail-start'].addEventListener('click', function () {
    if (!window.confirm('Start automation for all inbox senders? Links can cause real external actions and unsubscribes affect real subscriptions.')) return;
    run(async function () { previewReady = false; await request('start'); await refresh(); });
  });
  el['gmail-pause'].addEventListener('click', function () { run(async function () { await request('pause'); await refresh(); }); });
  el['gmail-recover'].addEventListener('click', function () {
    if (!window.confirm('I acknowledge that prior actions may have unknown outcomes. Recovery cannot cancel an HTTP request already in flight. Recover the blocked scheduler? Automation will remain paused and must be started explicitly.')) return;
    run(async function () {
      previewReady = false;
      await request('recover', { acknowledgeUnknownOutcomes: true });
      await refresh();
      if (blocked || enabled) throw new Error('Recovery did not confirm a paused, unblocked scheduler. Check status before continuing.');
      el['gmail-result'].textContent = 'Scheduler recovered and remains paused. Complete a fresh preview, then start explicitly when ready.';
    });
  });
  el['gmail-preview'].addEventListener('click', function () { run(async function () {
    previewReady = false;
    var data = await request('preview');
    if (data.status === 'approval_required') {
      if (typeof data.approvalId === 'string') showApproval(data);
      else el['gmail-result'].textContent = 'Google requires approval for an inbox read, but this preview cannot resume that approval yet. No approval was sent and the scheduler cannot start.';
      return;
    }
    if (data.status !== 'complete') throw new Error('Preview did not complete.');
    renderMessages(el['gmail-preview-list'], data.messages, false);
    await refresh();
    if (!previewReady) throw new Error('Preview completed but the server did not confirm it is ready for starting.');
    el['gmail-result'].textContent = 'Preview completed; no engagement actions were executed.';
  }); });
  function loadReview(token) { run(async function () { var data = await request('list_review', token ? { pageToken: token } : {}); showResult(data); }); }
  el['gmail-review'].addEventListener('click', function () { clearReview(); loadReview(); });
  el['gmail-review-next'].addEventListener('click', function () { if (nextPageToken) loadReview(nextPageToken); });
  el['gmail-verify-email'].addEventListener('click', function () {
    var current = verificationUser, generation = authGeneration;
    if (!current) return;
    run(async function () {
      try { await current.sendEmailVerification(); }
      catch (_) { throw new Error('Could not send the Lab verification email. Try again later.'); }
      if (generation !== authGeneration || current !== verificationUser) return;
      el['gmail-auth-status'].textContent = 'Verification email sent. Follow its link, then reload this page.';
    });
  });

  if (!window.firebase || !firebase.auth || !window.firebaseDatabaseConfig) {
    el['gmail-auth-status'].textContent = 'Lab sign-in is unavailable. Reload the page.'; setControls(); return;
  }
  if (!firebase.apps.length) firebase.initializeApp(window.firebaseDatabaseConfig);
  firebase.auth().onAuthStateChanged(function (current) {
    authGeneration += 1;
    user = current && !current.isAnonymous && current.emailVerified === true ? current : null;
    verificationUser = current && !current.isAnonymous && current.emailVerified !== true ? current : null;
    el['gmail-verify-email'].hidden = !verificationUser;
    available = false; connected = false; enabled = false; blocked = false; previewReady = false; credentialTransitionActive = false; config = null; clearReview(); el['gmail-recovery-status'].textContent = '';
    if (!user) {
      el['gmail-auth-status'].textContent = verificationUser
        ? 'Verify your Lab email before using this feature. Send a verification email, then follow its link.'
        : 'A verified, non-anonymous authorized Lab owner sign-in is required.';
      el['gmail-state'].textContent = 'Status unavailable. Controls are disabled.'; setControls(); return;
    }
    el['gmail-auth-status'].textContent = 'Verified Lab sign-in detected. Server authorization is still required.';
    run(async function () { if (callback) await finishCallback(); else await refresh(); });
  }, function () { authGeneration += 1; user = null; verificationUser = null; el['gmail-verify-email'].hidden = true; available = false; el['gmail-auth-status'].textContent = 'Could not check Lab sign-in.'; setControls(); });
})();
