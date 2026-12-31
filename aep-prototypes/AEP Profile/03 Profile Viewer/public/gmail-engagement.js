(function () {
  'use strict';

  function updateDiagnosticsShortcut() {
    var link = document.getElementById('gmail-diagnostics-link');
    var nav = window.AepLabNav;
    var record = nav && nav.findDestination('gmail-diagnostics.html');
    link.hidden = !(record && nav.isEligible(record));
  }
  window.addEventListener('aep-lab-nav-updated', updateDiagnosticsShortcut);
  updateDiagnosticsShortcut();

  var ids = ['gmail-connect', 'gmail-disconnect', 'gmail-refresh', 'gmail-reconcile-credential', 'gmail-preview', 'gmail-preview-next', 'gmail-engage-manual', 'gmail-engage-batch', 'gmail-simulate', 'gmail-start', 'gmail-pause', 'gmail-recover', 'gmail-review', 'gmail-review-next'];
  var el = {};
  ids.concat(['gmail-run-form', 'gmail-run-fields', 'gmail-run-manual', 'gmail-run-background', 'gmail-stop-background', 'gmail-background-status', 'gmail-auth-status', 'gmail-verify-email', 'gmail-signin', 'gmail-state', 'gmail-result', 'gmail-trace', 'gmail-config', 'gmail-config-fields', 'gmail-schedule-mode-status', 'gmail-preview-list', 'gmail-preview-count', 'gmail-preview-status', 'gmail-engagement-selection', 'gmail-engagement-availability', 'gmail-simulation-status', 'gmail-simulation-list', 'gmail-review-list', 'gmail-review-status', 'gmail-recovery-status', 'gmail-credential-recovery-help', 'gmail-approval', 'gmail-select-all', 'gmail-selection-status', 'gmail-trash-selected', 'gmail-batch-summary', 'gmail-batch-status', 'gmail-batch-results', 'gmail-batch-check', 'gmail-batch-resume', 'gmail-click-attempt', 'gmail-click-skip', 'gmail-unsubscribe-attempt', 'gmail-unsubscribe-skip', 'gmail-history-previous', 'gmail-history-today', 'gmail-history-next', 'gmail-history-status', 'gmail-history-month', 'gmail-history-timezone', 'gmail-history-overview', 'gmail-calendar', 'gmail-history-list', 'gmail-summary-status', 'gmail-summary-runs', 'gmail-summary-processed', 'gmail-summary-responses', 'gmail-summary-last']).forEach(function (id) { el[id] = document.getElementById(id); });
  var callback = window.gmailEngagementCallback;
  delete window.gmailEngagementCallback;
  var storageKey = 'aepGmailEngagementOAuth';
  var user = null, verificationUser = null, busy = false, available = false, connected = false, enabled = false, blocked = false, previewReady = false, credentialTransitionActive = false, automationAvailable = false, config = null;
  var reviewId = null, nextPageToken = null, approvalPending = false, authGeneration = 0;
  var mailboxNext = null, mailboxRevision = null, viewingMailboxPage = false, seenMailboxTokens = new Set();
  var reviewMessages = [], selectedMessages = new Set(), selectedEngagement = new Set(), batchMessages = [], requestMode = null;
  var batchReviewId = null, continuationId = null, batchUncertain = false, batchRecoverable = false;
  var batchResults = new Map(), consumedContinuations = new Set();
  var historyEntries = [], historyLoaded = false, historyMonth = null, historyIncomplete = false, historyError = '', historyRequestId = 0;
  var summaryRequestId = 0;
  var backgroundJob = null, backgroundSupported = false, backgroundRefreshId = 0;
  var dismissHistoryTooltip = null;
  function helpTipFromEvent(event) {
    return event.target && event.target.closest ? event.target.closest('.gmail-info-tip') : null;
  }
  function clearHelpTipDismissal(event) {
    var tip = helpTipFromEvent(event);
    if (tip) tip.removeAttribute('data-dismissed');
  }
  function releaseHelpTip(event) {
    var tip = helpTipFromEvent(event);
    if (!tip || (event.relatedTarget && tip.contains(event.relatedTarget))) return;
    if (!tip.matches(':hover') && !tip.contains(document.activeElement)) tip.removeAttribute('data-dismissed');
  }
  window.addEventListener('keydown', function (event) {
    if (event.key !== 'Escape') return;
    if (dismissHistoryTooltip) dismissHistoryTooltip();
    document.querySelectorAll('.gmail-info-tip[open]').forEach(function (tip) {
      tip.open = false;
      tip.setAttribute('data-dismissed', 'true');
    });
  });
  window.addEventListener('pointerdown', function (event) {
    var tip = helpTipFromEvent(event);
    if (tip) tip.removeAttribute('data-dismissed');
    document.querySelectorAll('.gmail-info-tip[open]').forEach(function (tip) {
      if (!tip.contains(event.target)) tip.open = false;
    });
  });
  document.querySelectorAll('.gmail-info-tip').forEach(function (tip) {
    tip.addEventListener('toggle', function () {
      if (tip.open) tip.removeAttribute('data-dismissed');
      else if (tip.matches(':hover') || tip.contains(document.activeElement)) tip.setAttribute('data-dismissed', 'true');
    });
  });
  window.addEventListener('pointerover', clearHelpTipDismissal);
  window.addEventListener('focusin', clearHelpTipDismissal);
  window.addEventListener('pointerout', releaseHelpTip);
  window.addEventListener('focusout', releaseHelpTip);
  var errors = {
    GMAIL_OWNER_REQUIRED: 'A verified, non-anonymous authorized Lab owner sign-in is required.',
    OWNER_REQUIRED: 'A verified, non-anonymous authorized Lab owner sign-in is required.',
    GMAIL_RECONNECT_NEEDED: 'Gmail needs to be reconnected. Automation must remain paused.',
    GMAIL_NOT_CONNECTED: 'Connect Gmail before continuing.',
    GMAIL_SEARCH_INVALID_QUERY: 'Gmail rejected the search query. Check the filter and try again.',
    GMAIL_SEARCH_ACCESS_DENIED: 'Gmail message search was denied. Check the connected account and Gmail API access.',
    GMAIL_SEARCH_HTTP_ERROR: 'Gmail message search failed. Try again after checking Gmail service access.',
    GMAIL_ENGAGEMENT_AUTOMATION_DISABLED: 'Automated link actions and scheduled engagement are disabled.',
    GMAIL_SCHEDULER_BATCH_ACTIVE: 'A background batch job is already running. Stop it before starting another.',
    GMAIL_CREDENTIAL_RECOVERY_UNAVAILABLE: 'Credential recovery is unavailable for this transition. Sent revocations, pending disconnects and legacy transitions cannot be safely reconciled, even if Google accepted the request. Check the refreshed status; do not clear any remaining lock manually or rely on a timeout or retry.',
    GMAIL_CREDENTIAL_REVOCATION_UNKNOWN: 'Google revocation was not confirmed. The credential transition remains locked; do not clear it manually or rely on a timeout or retry.',
    GMAIL_CREDENTIAL_REVOCATION_PENDING: 'Google accepted the revocation request, but full effect is not verified. Local credentials were removed and the transition remains locked. Do not clear it manually or rely on a timeout or retry.',
    GMAIL_REVIEW_DEADLINE: 'Inbox review took too long. Start a new review.',
    CONFIGURATION_REQUIRED: 'The Gmail engagement service is not configured.',
    INVALID_STATE: 'The sign-in session expired or did not match. Start again.',
  };

  function setControls() {
    var ready = !!user && available && !busy && !credentialTransitionActive;
    var batchActive = !!batchReviewId;
    var backgroundActive = !!backgroundJob && backgroundJob.status === 'running';
    el['gmail-signin'].hidden = !!user || !!verificationUser;
    el['gmail-verify-email'].disabled = !verificationUser || busy;
    el['gmail-refresh'].disabled = !user || busy;
    el['gmail-reconcile-credential'].hidden = !user || !available || !credentialTransitionActive;
    el['gmail-reconcile-credential'].disabled = !user || !available || busy || !credentialTransitionActive;
    el['gmail-credential-recovery-help'].hidden = el['gmail-reconcile-credential'].hidden;
    el['gmail-connect'].disabled = !ready || connected;
    el['gmail-disconnect'].disabled = true;
    el['gmail-config-fields'].disabled = !ready || !connected || enabled || blocked || batchActive;
    el['gmail-run-fields'].disabled = !user || !available || busy;
    el['gmail-run-manual'].disabled = !ready || !connected || !automationAvailable || !backgroundSupported ||
      blocked || approvalPending || batchActive;
    el['gmail-run-background'].disabled = !ready || !connected || !automationAvailable || !backgroundSupported ||
      blocked || backgroundActive || approvalPending || batchActive;
    el['gmail-stop-background'].disabled = !user || !available || busy || !backgroundSupported || !backgroundActive;
    el['gmail-preview'].disabled = !ready || !connected || enabled || approvalPending || batchActive;
    el['gmail-preview-next'].disabled = !ready || !connected || enabled || !mailboxNext || approvalPending || batchActive;
    el['gmail-preview'].title = el['gmail-preview-next'].title = enabled ? 'Pause automation to preview the mailbox.' : '';
    var canEngage = ready && automationAvailable && connected && !enabled && !blocked && previewReady && !viewingMailboxPage && !approvalPending && !batchActive;
    el['gmail-engagement-availability'].textContent = !available
      ? 'Link-action availability is unknown; controls are disabled.'
      : !automationAvailable
        ? 'Manual, batch and scheduled link actions are disabled on this server.'
        : enabled
          ? 'Automation is on. Run manual and Start background batch still work; pause automation to preview and hand-pick messages.'
          : 'Manual and batch link actions are available.';
    el['gmail-preview-list'].querySelectorAll('input').forEach(function (input) { input.disabled = !canEngage; });
    el['gmail-engagement-selection'].textContent = selectedEngagement.size + ' selected';
    el['gmail-engage-manual'].disabled = !canEngage || selectedEngagement.size !== 1;
    el['gmail-engage-batch'].disabled = !canEngage || !selectedEngagement.size;
    el['gmail-simulate'].disabled = !ready || !connected || enabled || blocked || approvalPending || batchActive;
    el['gmail-start'].disabled = !ready || !automationAvailable || !connected || enabled || blocked || !previewReady || viewingMailboxPage || !config || approvalPending || batchActive;
    el['gmail-pause'].disabled = !ready || !connected || !enabled;
    el['gmail-recover'].disabled = !ready || !blocked;
    el['gmail-review'].disabled = !ready || !connected || approvalPending || batchActive || backgroundActive;
    el['gmail-review-next'].disabled = !ready || !connected || !nextPageToken || approvalPending || backgroundActive;
    var canSelect = ready && connected && !!reviewId && !approvalPending && !batchActive && !backgroundActive;
    el['gmail-review-list'].querySelectorAll('input').forEach(function (input) { input.disabled = !canSelect; });
    el['gmail-select-all'].disabled = !canSelect || !reviewMessages.length;
    el['gmail-select-all'].checked = !!reviewMessages.length && selectedMessages.size === reviewMessages.length;
    el['gmail-select-all'].indeterminate = selectedMessages.size > 0 && selectedMessages.size < reviewMessages.length;
    el['gmail-selection-status'].textContent = selectedMessages.size + ' of ' + reviewMessages.length + ' selected on this page';
    el['gmail-trash-selected'].disabled = !canSelect || !selectedMessages.size;
    el['gmail-trash-selected'].textContent = selectedMessages.size ? 'Move ' + selectedMessages.size + ' to Trash' : 'Move selected to Trash';
    el['gmail-batch-check'].hidden = !batchActive;
    el['gmail-batch-check'].disabled = !ready || !batchActive;
    el['gmail-batch-resume'].hidden = !batchRecoverable;
    el['gmail-batch-resume'].disabled = !ready || !connected || !batchRecoverable || batchUncertain || approvalPending || !continuationId || backgroundActive;
    el['gmail-approval'].querySelectorAll('button').forEach(function (button) { button.disabled = !ready || backgroundActive; });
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
    } catch (_) { throw Object.assign(new Error('Gmail engagement could not be reached.'), { responseLost: true }); }
    if (generation !== authGeneration || current !== user) throw new Error('Lab sign-in changed. Refresh status.');
    var data;
    try { data = await response.json(); } catch (_) {
      throw Object.assign(new Error('Gmail engagement returned an invalid response (HTTP ' + response.status + ').'), { responseLost: response.status >= 500 });
    }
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
  function mailboxActionWarning() {
    var read = config && config.markAsRead === true
      ? 'Processed messages will be marked as read.' : 'Messages will not be marked as read.';
    var trash = config && config.trashAfterEngagement === true
      ? ' Eligible processed inbox messages will be moved to Gmail Trash; Gmail may later permanently delete them.'
      : ' Messages will not be moved to Trash automatically.';
    return read + trash;
  }
  function populateConfig(value) {
    var form = el['gmail-config'];
    var supportsScheduleMode = Object.prototype.hasOwnProperty.call(value, 'scheduleMode');
    var supportsSearch = Object.prototype.hasOwnProperty.call(value, 'searchQuery');
    var supportsMarkAsRead = Object.prototype.hasOwnProperty.call(value, 'markAsRead');
    var supportsTrash = Object.prototype.hasOwnProperty.call(value, 'trashAfterEngagement');
    form.elements.markAsRead.disabled = !supportsMarkAsRead;
    form.elements.markAsRead.checked = supportsMarkAsRead && value.markAsRead === true;
    document.getElementById('gmail-mark-read-help').textContent = supportsMarkAsRead
      ? 'After processing an eligible inbox message, remove its UNREAD label. Preview and samples never change mail. Off unless enabled and saved.'
      : 'Mark as read is unavailable on this server. Preview and samples never change mail.';
    form.elements.trashAfterEngagement.disabled = !supportsTrash;
    form.elements.trashAfterEngagement.checked = supportsTrash && value.trashAfterEngagement === true;
    document.getElementById('gmail-trash-after-help').textContent = supportsTrash
      ? 'After successful processing, move eligible inbox messages to Gmail Trash in manual, batch and scheduled runs. Gmail may later permanently delete messages in Trash. Preview and samples never change mail. Off unless enabled and saved.'
      : 'Moving processed messages to Trash is unavailable on this server.';
    form.elements.searchQuery.disabled = !supportsSearch;
    form.elements.searchQuery.value = supportsSearch ? value.searchQuery : '';
    form.elements.queryWindowHours.min = supportsSearch ? '0' : '1';
    document.getElementById('gmail-preview-help').textContent = supportsSearch
      ? 'Each page shows up to the saved message limit (50 maximum), using the saved Gmail search and lookback. Spam and Trash are excluded. Later pages are read-only; refresh the preview to select engagement messages. Link actions apply only to inbox messages. Preview does not mark mail as read or open links, images or HTML.'
      : 'This server only previews messages from @demoemea-ajo.dev.cjmadobe.com, not the complete mailbox. Preview does not mark mail as read or open links, images or HTML.';
    document.getElementById('gmail-search-help').textContent = supportsSearch
      ? 'Leave blank for all mail (excluding Spam and Trash). Gmail search narrows the preview and future automation; it does not authorize destinations.'
      : 'This server does not support mailbox search. Preview remains restricted to the demo sender.';
    form.elements.scheduleMode.value = value.scheduleMode || 'fixed';
    form.elements.scheduleMode.disabled = !supportsScheduleMode;
    el['gmail-schedule-mode-status'].textContent = supportsScheduleMode
      ? 'Schedule mode can be saved; link actions and scheduling may still be disabled.'
      : 'This server supports only a fixed schedule window. Automatic scheduling is unavailable.';
    ['timezone', 'maxMessages', 'queryWindowHours', 'delayMs', 'intervalMinutes'].forEach(function (name) { form.elements[name].value = value[name] == null ? '' : value[name]; });
    ['clickProbability', 'unsubscribeProbability'].forEach(function (name) { form.elements[name].value = typeof value[name] === 'number' ? value[name] * 100 : ''; });
    form.elements.start.value = timeFromMinutes(value.startMinute);
    form.elements.end.value = timeFromMinutes(value.endMinute);
    form.querySelectorAll('input[name="day"]').forEach(function (day) { day.checked = Array.isArray(value.days) && value.days.includes(Number(day.value)); });
    updateProbabilityGuide();
  }
  function updateProbabilityGuide() {
    ['click', 'unsubscribe'].forEach(function (kind) {
      var raw = el['gmail-config'].elements[kind + 'Probability'].value;
      var percentage = Number(raw), valid = String(raw).trim() !== '' && Number.isFinite(percentage) && percentage >= 0 && percentage <= 100;
      el['gmail-' + kind + '-attempt'].textContent = valid ? percentage + '%' : 'Enter 0–100%';
      el['gmail-' + kind + '-skip'].textContent = valid ? Number((100 - percentage).toFixed(10)) + '%' : 'Not available';
    });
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
    var scheduleMode = form.elements.scheduleMode.value;
    if (config && Object.prototype.hasOwnProperty.call(config, 'markAsRead')) {
      value.markAsRead = form.elements.markAsRead.checked;
    }
    if (config && Object.prototype.hasOwnProperty.call(config, 'trashAfterEngagement')) {
      value.trashAfterEngagement = form.elements.trashAfterEngagement.checked;
    }
    if (config && Object.prototype.hasOwnProperty.call(config, 'searchQuery')) {
      value.searchQuery = form.elements.searchQuery.value.trim();
      if (value.searchQuery.length > 1024 || /[\r\n]/.test(value.searchQuery)) throw new Error('Check the Gmail search filter.');
    }
    if (!config || !Object.prototype.hasOwnProperty.call(config, 'scheduleMode')) {
      if (scheduleMode !== 'fixed') throw new Error('Automatic scheduling is unavailable on this server.');
    } else {
      if (!['automatic', 'fixed'].includes(scheduleMode)) throw new Error('Choose a valid schedule mode.');
      value.scheduleMode = scheduleMode;
    }
    if (!value.timezone || !value.days.length || !Number.isInteger(value.startMinute) || !Number.isInteger(value.endMinute) || value.startMinute >= value.endMinute ||
        !Number.isInteger(value.maxMessages) || value.maxMessages < 1 || value.maxMessages > 50 ||
        !Number.isInteger(value.queryWindowHours) || value.queryWindowHours < (Object.hasOwn(value, 'searchQuery') ? 0 : 1) || value.queryWindowHours > 720 ||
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
  function zonedParts(date, zone) {
    var parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit',
    }).formatToParts(date);
    function part(name) { return Number(parts.find(function (item) { return item.type === name; }).value); }
    return { year: part('year'), month: part('month'), day: part('day') };
  }
  var historyLabels = { complete: 'Complete', completed: 'Completed', in_progress: 'In progress or interrupted', failed: 'Failed', stopped: 'Stopped', interrupted: 'Interrupted — outcome unknown',
    approval_required: 'Approval required', list_failed: 'Message list failed; no scheduler recovery is needed', incomplete: 'Partial message list processed', http_non_2xx: 'Link response not verified', http_redirect: 'Click sent; destination response not verified', policy_denied: 'Destination denied and skipped; remaining links continue',
    unknown: 'Outcome unknown', internal_error: 'Internal error' };
  function historyDetails(entry, zone) {
    var lines = [
      ({ sample: 'Sample only', scheduled: 'Scheduled attempt', manual: 'Manual attempt', batch: 'Batch attempt' }[entry.runType] || 'Attempt') + ' · ' + (historyLabels[entry.status] || 'Status unavailable'),
      new Intl.DateTimeFormat('en-GB', { timeZone: zone, dateStyle: 'medium', timeStyle: 'short' }).format(new Date(entry.timestamp)) + ' (' + zone + ')',
    ];
    var counts = entry.counts || {};
    if (Number.isSafeInteger(counts.examined)) lines.push(counts.examined + ' emails examined');
    if (entry.runType === 'sample' && Number.isSafeInteger(counts.clickSelected) && Number.isSafeInteger(counts.clickCandidates))
      lines.push(counts.clickSelected + '/' + counts.clickCandidates + ' click links selected');
    if (entry.runType === 'sample' && Number.isSafeInteger(counts.unsubscribeSelected) && Number.isSafeInteger(counts.unsubscribeCandidates))
      lines.push(counts.unsubscribeSelected + '/' + counts.unsubscribeCandidates + ' unsubscribe links selected');
    if (Number.isSafeInteger(counts.http_2xx)) lines.push(counts.http_2xx + ' link actions recorded');
    if (Number.isSafeInteger(counts.skipped)) lines.push(counts.skipped + ' skipped');
    return lines;
  }
  function historyDot(entry, zone, index, rightAlign) {
    var wrapper = document.createElement('span');
    wrapper.className = 'gmail-calendar-marker' + (rightAlign ? ' is-right' : '');
    var button = document.createElement('button');
    button.type = 'button';
    button.className = 'gmail-calendar-dot ' + (['complete', 'completed'].includes(entry.status) ? 'is-complete' :
      ['failed', 'http_non_2xx', 'list_failed', 'internal_error'].includes(entry.status) ? 'is-failed' : 'is-attention');
    var lines = historyDetails(entry, zone);
    button.setAttribute('aria-label', 'Show ' + lines[0] + ', ' + lines[1]);
    button.setAttribute('aria-expanded', 'false');
    var tip = document.createElement('span');
    tip.id = 'gmail-history-tip-' + index;
    tip.className = 'gmail-calendar-tooltip';
    tip.setAttribute('role', 'tooltip');
    tip.textContent = lines.join('\n');
    button.setAttribute('aria-controls', tip.id);
    var hovered = false, focused = false, pinned = false, dismissed = false;
    function dismiss() { pinned = false; dismissed = true; update(); }
    function update() {
      var shown = !dismissed && (hovered || focused || pinned);
      tip.hidden = !shown;
      button.setAttribute('aria-expanded', shown ? 'true' : 'false');
      if (shown) dismissHistoryTooltip = dismiss;
      else if (dismissHistoryTooltip === dismiss) dismissHistoryTooltip = null;
    }
    wrapper.addEventListener('mouseenter', function () { hovered = true; dismissed = false; update(); });
    wrapper.addEventListener('mouseleave', function () { hovered = false; if (!focused) { pinned = false; dismissed = false; } update(); });
    button.addEventListener('focus', function () { focused = true; dismissed = false; update(); });
    button.addEventListener('blur', function () { focused = false; pinned = false; if (!hovered) dismissed = false; update(); });
    button.addEventListener('click', function () { pinned = !pinned; dismissed = !pinned; update(); });
    tip.hidden = true;
    wrapper.appendChild(button); wrapper.appendChild(tip);
    return wrapper;
  }
  function renderHistory() {
    var calendar = el['gmail-calendar'], list = el['gmail-history-list'];
    dismissHistoryTooltip = null;
    calendar.replaceChildren(); list.replaceChildren();
    var zone = config ? config.timezone : Intl.DateTimeFormat().resolvedOptions().timeZone;
    try {
      if (!historyMonth) {
        var today = zonedParts(new Date(), zone);
        historyMonth = new Date(Date.UTC(today.year, today.month - 1, 1));
      }
      var year = historyMonth.getUTCFullYear(), month = historyMonth.getUTCMonth();
      el['gmail-history-month'].textContent = new Intl.DateTimeFormat('en-GB', {
        month: 'long', year: 'numeric', timeZone: 'UTC',
      }).format(historyMonth);
      el['gmail-history-timezone'].textContent = (config ? 'Time zone: ' : 'Browser time zone until status is loaded: ') + zone;
      var runs = (historyLoaded ? historyEntries : []).filter(function (entry) {
        return entry && entry.event === 'run' && ['scheduled', 'manual', 'batch', 'sample'].includes(entry.runType) &&
          typeof entry.timestamp === 'string' && Number.isFinite(Date.parse(entry.timestamp));
      }).map(function (entry) {
        return { entry: entry, date: zonedParts(new Date(entry.timestamp), zone) };
      });
      ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].forEach(function (name) {
        var weekday = document.createElement('div'); weekday.className = 'gmail-calendar-weekday';
        weekday.textContent = name; calendar.appendChild(weekday);
      });
      var first = new Date(Date.UTC(year, month, 1));
      var day = new Date(Date.UTC(year, month, 1 - first.getUTCDay()));
      var dotIndex = 0;
      for (var index = 0; index < 42; index++) {
        var date = new Date(day.getTime() + index * 86400000);
        var matching = date.getUTCMonth() !== month ? [] : runs.filter(function (run) {
          return run.date.year === date.getUTCFullYear() && run.date.month === date.getUTCMonth() + 1 &&
            run.date.day === date.getUTCDate();
        });
        var cell = document.createElement('div');
        cell.className = 'gmail-calendar-day' + (date.getUTCMonth() === month ? '' : ' is-outside');
        var label = document.createElement('span'); label.className = 'gmail-visually-hidden';
        label.textContent = new Intl.DateTimeFormat('en-GB', { dateStyle: 'full', timeZone: 'UTC' }).format(date);
        var number = document.createElement('span'); number.textContent = String(date.getUTCDate());
        number.setAttribute('aria-hidden', 'true');
        cell.appendChild(label); cell.appendChild(number);
        if (matching.length) {
          var markers = document.createElement('div'); markers.className = 'gmail-calendar-markers';
          matching.forEach(function (run) { markers.appendChild(historyDot(run.entry, zone, dotIndex++, index % 7 >= 4)); });
          cell.appendChild(markers);
        }
        calendar.appendChild(cell);
      }
      var monthRuns = runs.filter(function (run) { return run.date.year === year && run.date.month === month + 1; });
      monthRuns.sort(function (a, b) { return Date.parse(b.entry.timestamp) - Date.parse(a.entry.timestamp); });
      var scheduled = monthRuns.filter(function (run) { return run.entry.runType === 'scheduled'; });
      var manual = monthRuns.filter(function (run) { return run.entry.runType === 'manual'; });
      var batch = monthRuns.filter(function (run) { return run.entry.runType === 'batch'; });
      var samples = monthRuns.filter(function (run) { return run.entry.runType === 'sample'; });
      function total(records, key) {
        var sum = 0;
        for (var i = 0; i < records.length; i++) {
          var count = records[i].entry.counts && records[i].entry.counts[key];
          if (!Number.isSafeInteger(count) || count < 0 || !Number.isSafeInteger(sum + count)) return 'unavailable';
          sum += count;
        }
        return String(sum);
      }
      el['gmail-history-overview'].textContent = historyLoaded && !historyError
        ? (historyIncomplete ? 'Partial history — ' : '') + scheduled.length + ' scheduled, ' +
          manual.length + ' manual, ' + batch.length + ' batch attempts · ' +
          total(scheduled.concat(manual, batch), 'http_2xx') + ' link actions recorded · ' +
          samples.length + (samples.length === 1 ? ' hypothetical sample · ' : ' hypothetical samples · ') +
          total(samples, 'clickSelected') + ' hypothetical click selections · ' +
          total(samples, 'unsubscribeSelected') + ' hypothetical unsubscribe selections.'
        : 'Monthly counts are unavailable until history is loaded.';
      monthRuns.forEach(function (run) {
        var entry = run.entry, li = document.createElement('li');
        var details = document.createElement('details');
        var summary = document.createElement('summary');
        summary.textContent = historyDetails(entry, zone).join(' · ');
        details.appendChild(summary);
        if (entry.runType === 'sample') {
          var sampleNote = document.createElement('p');
          sampleNote.textContent = 'This was a hypothetical sample, not a processed email run.';
          details.appendChild(sampleNote);
        } else if (!Array.isArray(entry.messages)) {
          var oldNote = document.createElement('p');
          oldNote.textContent = 'Email details were not recorded for this attempt.';
          details.appendChild(oldNote);
        } else if (!entry.messages.length) {
          var emptyNote = document.createElement('p');
          emptyNote.textContent = 'No email details were recorded for this attempt.';
          details.appendChild(emptyNote);
        } else {
          var messages = document.createElement('ul');
          messages.className = 'gmail-history-messages';
          entry.messages.forEach(function (message) {
            var item = document.createElement('li');
            var title = document.createElement('strong');
            title.textContent = message.subject || '(No subject)';
            var sender = document.createElement('div');
            sender.textContent = (message.sender || 'Unknown sender') +
              (message.recipient ? ' · to ' + message.recipient : '');
            var outcome = document.createElement('div');
            outcome.className = 'gmail-history-outcome';
            outcome.textContent = message.status === 'completed'
              ? 'Processed · ' + message.click2xx + ' click actions recorded · ' + message.unsubscribe2xx +
                ' unsubscribe actions recorded · ' + message.skipped + ' skipped · ' + message.duplicate +
                ' previously recorded · ' + message.unsupported + ' unsupported'
              : message.status === 'unsupported' ? 'Unsupported email or link content skipped; later messages continued' : 'Processing incomplete or outcome unknown';
            if (message.trashStatus === 'trashed') outcome.textContent += ' · moved to Trash';
            if (message.trashStatus === 'previously_recorded') outcome.textContent += ' · Trash action previously recorded';
            item.appendChild(title); item.appendChild(sender); item.appendChild(outcome);
            messages.appendChild(item);
          });
          details.appendChild(messages);
        }
        li.appendChild(details); list.appendChild(li);
      });
      el['gmail-history-status'].textContent = historyError || (!historyLoaded
        ? 'Recorded activity is unavailable until history is loaded.'
        : monthRuns.length
        ? monthRuns.length + (monthRuns.length === 1 ? ' recorded attempt in this month.' : ' recorded attempts in this month.')
        : 'No recorded attempts in the available history for this month.') +
        (historyLoaded && historyIncomplete ? ' Results are incomplete: more than 500 records matched this period.' : '');
    } catch (_) {
      calendar.replaceChildren(); list.replaceChildren();
      el['gmail-history-month'].textContent = '';
      el['gmail-history-timezone'].textContent = '';
      el['gmail-history-overview'].textContent = 'Monthly counts are unavailable.';
      el['gmail-history-status'].textContent = 'History could not be displayed for the configured time zone.';
    }
  }
  async function loadHistory() {
    var id = ++historyRequestId;
    historyEntries = []; historyLoaded = false; historyIncomplete = false; historyError = '';
    renderHistory();
    if (!user || !available || !historyMonth) return;
    var year = historyMonth.getUTCFullYear(), month = historyMonth.getUTCMonth() + 1;
    el['gmail-history-status'].textContent = 'Loading recorded activity…';
    try {
      var data = await request('history', { year: year, month: month });
      if (id !== historyRequestId) return;
      if (!Array.isArray(data.entries) || typeof data.incomplete !== 'boolean') throw new Error('The history response was incomplete.');
      historyEntries = data.entries; historyLoaded = true; historyIncomplete = data.incomplete;
    } catch (error) {
      if (id !== historyRequestId) return;
      historyError = 'History could not be loaded. ' + error.message;
    }
    renderHistory();
  }
  function clearSummary(message) {
    summaryRequestId++;
    ['gmail-summary-runs', 'gmail-summary-processed', 'gmail-summary-responses', 'gmail-summary-last'].forEach(function (id) {
      el[id].textContent = '—';
    });
    el['gmail-summary-status'].textContent = message;
  }
  async function loadSummary() {
    clearSummary('Loading recorded activity…');
    var id = summaryRequestId;
    try {
      var data = await request('summary');
      if (id !== summaryRequestId) return;
      if (['runs', 'processed', 'http2xx'].some(function (key) { return !Number.isSafeInteger(data[key]) || data[key] < 0; }) ||
          ['incomplete', 'processedIncomplete', 'http2xxIncomplete'].some(function (key) { return typeof data[key] !== 'boolean'; }) ||
          !(data.last === null || (data.last && ['scheduled', 'manual', 'batch'].includes(data.last.runType) &&
            typeof data.last.status === 'string' && Object.hasOwn(historyLabels, data.last.status) &&
            typeof data.last.timestamp === 'string' && Number.isFinite(Date.parse(data.last.timestamp))))) {
        throw new Error('The activity summary was incomplete.');
      }
      el['gmail-summary-runs'].textContent = String(data.runs) + (data.incomplete ? '+' : '');
      el['gmail-summary-processed'].textContent = String(data.processed) + (data.incomplete || data.processedIncomplete ? '+' : '');
      el['gmail-summary-responses'].textContent = String(data.http2xx) + (data.incomplete || data.http2xxIncomplete ? '+' : '');
      el['gmail-summary-last'].textContent = data.last
        ? new Intl.DateTimeFormat('en-GB', { timeZone: config.timezone, dateStyle: 'medium', timeStyle: 'short' }).format(new Date(data.last.timestamp)) +
          ' (' + ({ scheduled: 'Scheduled', manual: 'Manual', batch: 'Batch' }[data.last.runType]) +
          ' · ' + historyLabels[data.last.status] + ')'
        : 'No recorded run';
      el['gmail-summary-status'].textContent = data.incomplete ? 'Showing partial recent history.' : 'Showing available recorded history.';
    } catch (error) {
      if (id !== summaryRequestId) return;
      clearSummary('Activity summary unavailable. ' + error.message);
    }
  }
  function status(data, refreshFields) {
    if (typeof data.connected !== 'boolean' || !data.config || typeof data.config.enabled !== 'boolean') throw new Error('Gmail engagement returned an incomplete status. Controls remain disabled.');
    if (!config || config.timezone !== data.config.timezone) historyMonth = null;
    connected = data.connected;
    config = data.config;
    enabled = data.config.enabled;
    blocked = data.blocked === true;
    previewReady = data.previewReady === true;
    credentialTransitionActive = data.credentialTransitionActive === true;
    if (!connected || credentialTransitionActive || !previewReady) clearPreview();
    if (!connected || credentialTransitionActive) clearSample();
    automationAvailable = data.automationAvailable === true;
    backgroundRefreshId++;
    backgroundSupported = Object.hasOwn(data, 'backgroundJob');
    renderBackgroundJob(data.backgroundJob);
    available = true;
    el['gmail-state'].textContent = (connected ? 'Gmail connected' : 'Gmail disconnected') + ' · Automation ' + (credentialTransitionActive ? 'locked during credential transition; operator reconciliation required if interrupted' : blocked ? 'blocked' : !automationAvailable ? 'disabled on this server' : enabled ? 'enabled' : 'paused');
    el['gmail-auth-status'].textContent = 'Verified Lab sign-in.';
    var eligible = data.recoveryEligibleAt;
    el['gmail-recovery-status'].textContent = blocked
      ? 'Google approval, a Gmail account or credential change, or a requested stop can pause work and require attention. Link/list errors and timed-out runs do not need scheduler recovery. Recovery cannot cancel an action already in flight.' +
        (typeof eligible === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/.test(eligible) ? ' Recovery eligible after: ' + eligible + '.' : '')
      : '';
    if (refreshFields !== false) {
      populateConfig(config);
      renderTrace(data.trace || data.history);
      loadHistory();
      loadSummary();
    }
  }
  function renderBackgroundJob(job) {
    if (job != null && (!job || !['running', 'completed', 'stopped', 'failed'].includes(job.status) ||
        !Number.isInteger(job.completedBatches) || !Number.isInteger(job.requestedBatches) ||
        !Number.isInteger(job.processedMessages) || !Number.isFinite(Date.parse(job.nextRunAt)))) {
      backgroundSupported = false; backgroundJob = null;
      el['gmail-background-status'].textContent = 'Background batch status is invalid. Refresh status before continuing.';
      return;
    }
    backgroundJob = job || null;
    if (!backgroundSupported) el['gmail-background-status'].textContent = 'Background batches are not available on this server.';
    else if (!job) el['gmail-background-status'].textContent = 'No background batch job has been started.';
    else {
      var label = { running: 'Running', completed: 'Completed', stopped: 'Stopped', failed: 'Stopped' }[job.status];
      var reasons = { approval_required: 'Google approval is required.', list_failed: 'The mailbox could not be read; no scheduler recovery is needed.',
        incomplete: 'A partial message list was processed.', credential_changed: 'Gmail credentials or account changed; attention is required.',
        owner_unavailable: 'Owner authorization could not be verified.', automation_disabled: 'Automation is unavailable.',
        interrupted: 'The previous run timed out or was interrupted; no scheduler recovery is needed.', unknown: 'An action outcome is unknown.',
        policy_denied: 'A destination was denied and skipped.', http_non_2xx: 'A link response was not verified; processing continued.',
        http_redirect: 'The click was sent; the destination response was not verified.', internal_error: 'The batch encountered an internal error; no scheduler recovery is needed.' };
      el['gmail-background-status'].textContent = label + ' · ' + job.completedBatches + ' of ' + job.requestedBatches +
        ' batches · ' + job.processedMessages + ' emails processed.' +
        (job.status === 'running' ? ' Next batch no earlier than ' + new Date(job.nextRunAt).toLocaleString() + '.' : '') +
        (job.reason === 'mailbox_exhausted' ? ' No more matching inbox messages were found.' : '') +
        (job.status === 'failed' ? ' ' + (reasons[job.reason] || 'The job could not continue.') +
          ' Check Gmail and run history before starting another job.' : '');
    }
  }
  function clearReviewRows() {
    selectedMessages.clear(); reviewMessages = []; nextPageToken = null;
    el['gmail-review-list'].replaceChildren();
  }
  function clearReview() {
    reviewId = null; approvalPending = false; requestMode = null; batchMessages = [];
    batchReviewId = null; continuationId = null; batchUncertain = false; batchRecoverable = false; batchResults.clear(); consumedContinuations.clear();
    clearReviewRows();
    el['gmail-approval'].replaceChildren(); el['gmail-approval'].hidden = true;
    el['gmail-review-status'].textContent = 'Load read messages to begin a fresh review.';
  }
  function clearBatchSummary() {
    el['gmail-batch-summary'].hidden = true; el['gmail-batch-results'].replaceChildren(); el['gmail-batch-status'].textContent = '';
  }
  function clearPreview() {
    selectedEngagement.clear();
    mailboxNext = null; mailboxRevision = null; viewingMailboxPage = false; seenMailboxTokens.clear();
    el['gmail-preview-list'].replaceChildren(); el['gmail-preview-count'].textContent = 'Not loaded';
    el['gmail-preview-status'].textContent = 'Refresh the preview to see messages. No mail has been changed.';
  }
  function clearSample() {
    el['gmail-simulation-list'].replaceChildren();
    el['gmail-simulation-status'].textContent = 'No sample run yet.';
  }
  function text(value, fallback, limit) {
    return typeof value === 'string' && value.trim() ? value.slice(0, limit || 1000) : fallback;
  }
  function renderMessages(target, messages, review) {
    target.replaceChildren();
    if (!Array.isArray(messages)) throw new Error('The server did not return a message list.');
    var seen = new Set();
    if (review) { clearReviewRows(); }
    messages.slice(0, 200).forEach(function (message) {
      if (!message || typeof message.id !== 'string' || !message.id || seen.has(message.id)) return;
      seen.add(message.id);
      var subject = text(message.subject, '(No subject)');
      var li = document.createElement('li'); li.className = 'gmail-message-row';
      if (!review) {
        var selectLabel = document.createElement('label'); selectLabel.className = 'gmail-select-label';
        var select = document.createElement('input'); select.type = 'checkbox'; select.value = message.id;
        var selectDescription = document.createElement('span'); selectDescription.className = 'gmail-visually-hidden';
        selectDescription.textContent = 'Select message for engagement: ' + subject;
        select.addEventListener('change', function () {
          if (busy || !previewReady || !automationAvailable || viewingMailboxPage) { select.checked = false; return; }
          if (select.checked) selectedEngagement.add(message.id); else selectedEngagement.delete(message.id);
          setControls();
        });
        selectLabel.appendChild(select); selectLabel.appendChild(selectDescription); li.appendChild(selectLabel);
      }
      if (review) {
        reviewMessages.push({ id: message.id, subject: subject });
        var label = document.createElement('label'); label.className = 'gmail-select-label';
        var checkbox = document.createElement('input'); checkbox.type = 'checkbox'; checkbox.name = 'gmail-message'; checkbox.value = message.id;
        var description = document.createElement('span'); description.className = 'gmail-visually-hidden'; description.textContent = 'Select read message: ' + subject;
        checkbox.addEventListener('change', function () {
          if (busy || approvalPending || !reviewId || !reviewMessages.some(function (item) { return item.id === message.id; })) { checkbox.checked = false; return; }
          if (checkbox.checked) selectedMessages.add(message.id); else selectedMessages.delete(message.id);
          setControls();
        });
        label.appendChild(checkbox); label.appendChild(description); li.appendChild(label);
      }
      var details = document.createElement('details'); details.className = 'gmail-message';
      var summary = document.createElement('summary');
      var sender = document.createElement('span'); sender.className = 'gmail-message-sender'; sender.textContent = text(message.sender || message.from, 'Unknown sender');
      var title = document.createElement('span'); title.className = 'gmail-message-subject'; title.textContent = subject;
      var date = document.createElement('span'); date.className = 'gmail-message-date'; date.textContent = text(message.date, review ? 'Read · reviewed' : 'Preview only', 128);
      summary.appendChild(sender); summary.appendChild(title); summary.appendChild(date);
      if (review) {
        var recipient = document.createElement('span'); recipient.className = 'gmail-message-recipient';
        var groups = [['To', message.toRecipients], ['Cc', message.ccRecipients], ['Bcc', message.bccRecipients]]
          .filter(function (group) { return Array.isArray(group[1]) && group[1].length; })
          .map(function (group) { return group[0] + ': ' + group[1].join(', '); });
        recipient.textContent = groups.length ? groups.join(' · ') : 'Recipients unavailable';
        summary.appendChild(recipient);
      }
      details.appendChild(summary);
      var excerpt = document.createElement('div'); excerpt.className = 'gmail-message-excerpt';
      var note = document.createElement('p'); note.className = 'gmail-message-note';
      note.textContent = review ? 'Server-verified as read for this review. Eligibility is checked again before Trash.' : 'Preview only. Opening this panel does not mark the message as read.';
      var snippet = document.createElement('p'); snippet.textContent = text(message.snippet, 'No preview text provided.', 4000);
      excerpt.appendChild(note); excerpt.appendChild(snippet); details.appendChild(excerpt); li.appendChild(details);
      target.appendChild(li);
    });
    return seen.size;
  }
  function showApproval(data) {
    approvalPending = true; clearReviewRows();
    continuationId = null; batchRecoverable = false;
    el['gmail-approval'].replaceChildren(); el['gmail-approval'].hidden = true;
    var requests = data.inputRequests;
    var requestEntry = requests && requests.approval_choice;
    var params = requestEntry && requestEntry.params;
    var schema = params && params.requestedSchema;
    var property = schema && schema.properties && schema.properties.approval_choice;
    if (typeof data.reviewId !== 'string' || typeof data.approvalId !== 'string' || (batchReviewId && data.reviewId !== batchReviewId) ||
        !requests || Object.keys(requests).length !== 1 || !requestEntry || requestEntry.method !== 'elicitation/create' || !params || params.mode !== 'form' ||
        typeof params.message !== 'string' || !property || !Array.isArray(property.enum) || !property.enum.length ||
        Object.keys(schema.properties).length !== 1 ||
        property.enum.some(function (value) { return typeof value !== 'string'; }) ||
        (property.enumNames && (!Array.isArray(property.enumNames) || property.enumNames.length !== property.enum.length || property.enumNames.some(function (value) { return typeof value !== 'string'; })))) {
      el['gmail-result'].textContent = 'An unsupported approval form was received. No answer was sent; stop and review the request.';
      el['gmail-review-status'].textContent = 'Approval cannot be answered safely here. No response was sent.';
      return;
    }
    reviewId = data.reviewId;
    el['gmail-review-status'].textContent = 'Approval required to continue.';
    el['gmail-result'].textContent = 'Review the approval request below.';
    var box = el['gmail-approval']; box.replaceChildren(); box.hidden = false;
    var question = document.createElement('p'); question.textContent = params.message; box.appendChild(question);
    if (batchMessages.length) {
      var batchNote = document.createElement('p'); batchNote.textContent = batchMessages.length + ' selected message' + (batchMessages.length === 1 ? '' : 's') + '.'; box.appendChild(batchNote);
      var batchDetails = document.createElement('details'), batchTitle = document.createElement('summary'), batchList = document.createElement('ul');
      batchTitle.textContent = 'Review the selected messages'; batchDetails.appendChild(batchTitle);
      batchMessages.forEach(function (message) { var item = document.createElement('li'); item.textContent = message.subject; batchList.appendChild(item); });
      batchDetails.appendChild(batchList); box.appendChild(batchDetails);
    }
    var title = document.createElement('p'); title.textContent = typeof property.title === 'string' ? property.title : 'Choose a response'; box.appendChild(title);
    function sendChoice(value) {
      run(async function () {
        try {
          await showResult(await request('respond_approval', { reviewId: data.reviewId, approvalId: data.approvalId, inputResponses: { approval_choice: { action: 'accept', content: { approval_choice: value } } } }));
          if (!approvalPending) {
            var target = el['gmail-batch-summary'].hidden ? el['gmail-result'] : el['gmail-batch-status'];
            target.tabIndex = -1; target.focus();
          }
        } catch (error) { if (batchReviewId) markBatchUncertain(); else clearReview(); throw new Error('Approval response outcome is unknown. Check Gmail or use the read-only batch status check; do not retry the approval. ' + error.message); }
      });
    }
    if (property.enum.length === 2 && property.enum.includes('ALLOW_ONCE') && property.enum.includes('DENY_ONCE')) {
      property.enum.forEach(function (value, index) {
        var choice = document.createElement('button'); choice.type = 'button'; choice.className = 'btn';
        choice.textContent = property.enumNames ? property.enumNames[index] : value === 'ALLOW_ONCE' ? 'Allow once' : "Don't allow";
        choice.addEventListener('click', function () { sendChoice(value); });
        box.appendChild(choice);
      });
      question.tabIndex = -1; question.focus();
      return;
    }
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
      sendChoice(selected);
    });
    box.appendChild(submit);
    var cancel = document.createElement('button'); cancel.type = 'button'; cancel.className = 'btn'; cancel.textContent = 'Cancel approval';
    cancel.addEventListener('click', function () {
      run(async function () { try { await showResult(await request('respond_approval', { reviewId: data.reviewId, approvalId: data.approvalId, inputResponses: { approval_choice: { action: 'cancel' } } })); } catch (error) { if (batchReviewId) markBatchUncertain(); else clearReview(); throw new Error('Approval cancellation outcome is unknown. Check Gmail or use the read-only batch status check; do not retry the cancellation. ' + error.message); } });
    });
    box.appendChild(cancel);
    question.tabIndex = -1; question.focus();
  }
  function showBatchResult(data, complete) {
    var requested = batchMessages.slice(), results = Array.isArray(data.results) ? data.results : [];
    var outcomes = {
      trashed: 'Moved to Trash', denied: 'Approval denied', cancelled: 'Approval cancelled',
      no_longer_eligible: 'No longer eligible; not moved', unknown: 'Outcome unknown; check Gmail', blocked: 'Blocked; not confirmed moved',
      pending: 'Awaiting sequential processing; not confirmed moved', not_processed: 'Not processed; batch confirmation cancelled or denied',
    };
    var grouped = new Map();
    results.forEach(function (result) {
      if (!result || typeof result.messageId !== 'string') return;
      var previous = grouped.get(result.messageId) || [];
      previous.push(result.status); grouped.set(result.messageId, previous);
    });
    grouped.forEach(function (statuses, id) { batchResults.set(id, statuses.length === 1 && Object.prototype.hasOwnProperty.call(outcomes, statuses[0]) ? statuses[0] : 'unknown'); });
    var unconfirmedCancellation = complete && !batchResults.size && (data.stopped === 'cancelled' || data.stopped === 'denied');
    var moved = 0, unknown = 0;
    el['gmail-batch-results'].replaceChildren();
    requested.forEach(function (message) {
      var outcome = batchResults.get(message.id) || (unconfirmedCancellation ? 'not_processed' : complete || batchUncertain ? 'unknown' : 'pending');
      if (outcome === 'trashed') moved++;
      if (outcome === 'unknown') unknown++;
      var li = document.createElement('li');
      var subject = document.createElement('strong'); subject.textContent = message.subject;
      var detail = document.createElement('span'); detail.className = 'gmail-batch-outcome'; detail.textContent = ' — ' + outcomes[outcome];
      li.appendChild(subject); li.appendChild(detail); el['gmail-batch-results'].appendChild(li);
    });
    var summary = moved + ' of ' + requested.length + ' messages confirmed moved to Trash.';
    if (data.stopped) summary += ' Batch stopped' + (Object.prototype.hasOwnProperty.call(outcomes, data.stopped) ? ': ' + outcomes[data.stopped].toLowerCase() : '; the server did not confirm why') + '.';
    if (unknown) summary += ' ' + unknown + ' outcome(s) unknown or not reported. Check Gmail; do not retry mutations or assume remaining messages were moved.';
    if (!requested.length) summary = 'No matching batch was confirmed in this page. Check Gmail before retrying.';
    summary += complete ? ' Load a fresh read-message review before another request.' : batchUncertain ? ' Processing stopped. Use the read-only status check; no mutation will be retried automatically.' : ' Processing the confirmed selection sequentially; any additional Gmail approval pauses the batch.';
    if (complete) clearReview();
    el['gmail-batch-status'].textContent = summary; el['gmail-result'].textContent = summary;
    el['gmail-batch-summary'].hidden = false;
  }
  function markBatchUncertain(data) {
    if (!batchReviewId) return;
    batchUncertain = true; batchRecoverable = false; continuationId = null; approvalPending = false;
    clearReviewRows(); el['gmail-approval'].replaceChildren(); el['gmail-approval'].hidden = true;
    showBatchResult(data || {}, false);
  }
  async function continueBatch() {
    if (!batchReviewId || !continuationId || batchUncertain || consumedContinuations.has(continuationId)) throw new Error('Batch continuation is not confirmed safe. Use the read-only status check.');
    var token = continuationId; consumedContinuations.add(token); continuationId = null; batchRecoverable = false;
    return request('continue_batch_trash', { reviewId: batchReviewId, continuationId: token });
  }
  async function showResult(data, statusOnly) {
    while (data.status === 'batch_continue') {
      if (!batchReviewId || data.reviewId !== batchReviewId || typeof data.continuationId !== 'string' || !data.continuationId ||
          !Number.isSafeInteger(data.remaining) || data.remaining < 1 || data.remaining > batchMessages.length || !Array.isArray(data.results) ||
          consumedContinuations.has(data.continuationId)) throw new Error('The server did not confirm a fresh batch continuation. No mutation was retried.');
      var previousCompleted = batchMessages.filter(function (message) { return batchResults.get(message.id) === 'trashed'; }).length;
      approvalPending = false; batchUncertain = false; continuationId = data.continuationId;
      el['gmail-approval'].replaceChildren(); el['gmail-approval'].hidden = true; clearReviewRows();
      showBatchResult(data, false);
      var completed = batchMessages.filter(function (message) { return batchResults.get(message.id) === 'trashed'; }).length;
      if (data.results.some(function (result) { return !result || result.status !== 'trashed'; }) || completed + data.remaining !== batchMessages.length || (!statusOnly && completed <= previousCompleted)) {
        markBatchUncertain(data); return;
      }
      if (statusOnly) { batchRecoverable = true; el['gmail-batch-status'].textContent += ' Status recovered; review the progress and choose Resume confirmed batch to continue.'; return; }
      data = await continueBatch();
    }
    if (data.status === 'approval_required') { showApproval(data); return; }
    approvalPending = false; el['gmail-approval'].replaceChildren(); el['gmail-approval'].hidden = true;
    if (data.status === 'batch_complete') { showBatchResult(data, true); return; }
    if (batchReviewId) { markBatchUncertain(data); return; }
    if (requestMode === 'preview' && data.status === 'complete') {
      requestMode = null;
      await refresh();
      var count = renderMessages(el['gmail-preview-list'], data.messages, false);
      el['gmail-preview-count'].textContent = count + ' message' + (count === 1 ? '' : 's');
      if (data.nextPageToken !== undefined) {
        if (typeof data.nextPageToken !== 'string' || !data.nextPageToken || data.nextPageToken.length > 4096 ||
            !Number.isSafeInteger(data.pageRevision) || data.pageRevision < 0) throw new Error('Mailbox pagination was not confirmed.');
        mailboxNext = data.nextPageToken; mailboxRevision = data.pageRevision;
      }
      el['gmail-preview-status'].textContent = count ? 'Text-only preview loaded. No mail was marked as read or moved to Trash.' : 'No messages in this preview. Nothing was changed.';
      if (!previewReady) throw new Error('Preview completed but the server did not confirm it is ready for starting.');
      el['gmail-result'].textContent = data.incomplete
        ? 'Preview loaded a partial list; runs process the emails that were returned.'
        : 'Preview completed; no engagement actions were executed.';
    } else if (data.status === 'complete' && Array.isArray(data.messages) && requestMode === 'review') {
      if (typeof data.reviewId !== 'string' || !data.reviewId) { clearReview(); throw new Error('The server did not confirm a read-message review. Load a fresh review.'); }
      renderMessages(el['gmail-review-list'], data.messages, true);
      reviewId = data.reviewId; nextPageToken = typeof data.nextPageToken === 'string' ? data.nextPageToken : null; requestMode = null;
      el['gmail-review-status'].textContent = (reviewMessages.length ? reviewMessages.length + ' read messages verified for this page. Review and select before requesting Trash.' : 'No eligible read messages on this page.') +
        (data.incomplete ? ' Results are incomplete; review subsequent pages. Selections do not carry between pages.' : '');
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
    historyRequestId++; historyEntries = []; historyLoaded = false; historyError = ''; renderHistory();
    clearSummary('Loading recorded activity…');
    clearReviewRows();
    if (!approvalPending) { reviewId = null; el['gmail-review-status'].textContent = 'Status refreshed. Load a fresh read-message review before selecting mail.'; }
    available = false; setControls();
    try { status(await request('status')); } catch (error) {
      backgroundRefreshId++; backgroundJob = null; backgroundSupported = false;
      el['gmail-background-status'].textContent = 'Background batch status is unavailable. Refresh status to check the job.';
      connected = false; enabled = false; blocked = false; previewReady = false; credentialTransitionActive = false; automationAvailable = false; config = null;
      historyRequestId++; historyEntries = []; historyLoaded = false; historyError = ''; renderHistory();
      clearSummary('Activity summary unavailable until status is refreshed.');
      if (batchReviewId) markBatchUncertain(); else clearReview();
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
  el['gmail-simulate'].addEventListener('click', function () {
    if (el['gmail-simulate'].disabled) return;
    run(async function () {
      function safeSampleLabel(value) {
        return typeof value === 'string' && value.length > 0 && value.length <= 120 &&
          value === value.trim() &&
          !/[\u0000-\u001f\u007f-\u009f\u200e\u200f\u202a-\u202e\u2066-\u2069]/.test(value) &&
          !/(?:https?:\/\/|www\.|mailto:)\S+|[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}|(?:^|[\s(])[A-Z0-9.-]+\.[A-Z]{2,}(?::\d+)?(?:[/?#][^\s)]*)?/i.test(value);
      }
      function validSampleMessage(message, keys) {
        if (!message || typeof message.subject !== 'string' || typeof message.sender !== 'string' ||
            !['inspected', 'unsupported'].includes(message.status) ||
            !keys.slice(2).every(function (key) { return Number.isSafeInteger(message[key]) && message[key] >= 0; }) ||
            message.clickSelected > message.clickCandidates || message.unsubscribeSelected > message.unsubscribeCandidates ||
            !Array.isArray(message.links) || message.links.length > 50) return false;
        var observed = { clickCandidates: 0, clickSelected: 0, unsubscribeCandidates: 0, unsubscribeSelected: 0 };
        for (var i = 0; i < message.links.length; i++) {
          var link = message.links[i];
          if (!link || !['click', 'unsubscribe'].includes(link.kind) || !safeSampleLabel(link.label) ||
              !['would_attempt', 'would_skip'].includes(link.decision)) return false;
          var prefix = link.kind === 'click' ? 'click' : 'unsubscribe';
          observed[prefix + 'Candidates']++;
          if (link.decision === 'would_attempt') observed[prefix + 'Selected']++;
        }
        return keys.slice(2).every(function (key) { return observed[key] === message[key]; }) &&
          (message.status !== 'unsupported' || message.links.length === 0);
      }
      var generation = authGeneration, current = user;
      el['gmail-simulation-list'].replaceChildren();
      el['gmail-simulation-status'].textContent = 'Inspecting links; no links are visited.';
      try {
        var data = await request('simulate_preview'), counts = data.counts;
        var keys = ['examined', 'unsupported', 'clickCandidates', 'clickSelected', 'unsubscribeCandidates', 'unsubscribeSelected'];
        if (!counts || !keys.every(function (key) { return Number.isSafeInteger(counts[key]) && counts[key] >= 0; }) ||
            counts.clickSelected > counts.clickCandidates || counts.unsubscribeSelected > counts.unsubscribeCandidates ||
            !['complete', 'incomplete', 'approval_required'].includes(data.status) ||
            !Array.isArray(data.messages) || data.messages.length > 10 ||
            !data.messages.every(function (message) { return validSampleMessage(message, keys); }))
          throw new Error('The sample response was invalid.');
        var prefix = data.status === 'complete' ? 'Sample complete.' : data.status === 'approval_required'
          ? 'Sample stopped: Google approval required; results are partial.' : 'Sample incomplete; results are partial.';
        el['gmail-simulation-status'].textContent = prefix + ' ' + counts.examined + ' emails inspected; ' +
          counts.clickSelected + ' of ' + counts.clickCandidates + ' click links and ' +
          counts.unsubscribeSelected + ' of ' + counts.unsubscribeCandidates + ' unsubscribe links would be attempted. ' +
          counts.unsupported + ' emails could not be inspected. No links were visited.';
        data.messages.forEach(function (message) {
          var row = document.createElement('li');
          var title = document.createElement('strong');
          title.textContent = text(message.subject, '(No subject)') + ' — ' + text(message.sender, '(Sender unavailable)');
          if (message.status === 'unsupported') {
            var unavailable = document.createElement('p');
            unavailable.textContent = 'Could not inspect this email.';
            row.appendChild(title); row.appendChild(unavailable);
          } else {
            var disclosure = document.createElement('details');
            disclosure.setAttribute('class', 'gmail-sample-email');
            var summary = document.createElement('summary');
            var outcome = document.createElement('span');
            outcome.setAttribute('class', 'gmail-sample-summary-count');
            outcome.textContent = message.clickSelected + ' of ' + message.clickCandidates + ' click links; ' +
              message.unsubscribeSelected + ' of ' + message.unsubscribeCandidates + ' unsubscribe links would be attempted';
            summary.appendChild(title); summary.appendChild(outcome);
            disclosure.appendChild(summary);

            var content = document.createElement('div');
            content.setAttribute('class', 'gmail-sample-content');
            var note = document.createElement('p');
            note.textContent = message.links.length ? 'Hypothetical only — no link was visited.' :
              'No eligible links were found. No link was visited.';
            content.appendChild(note);
            if (message.links.length) {
              var links = document.createElement('ul');
              links.setAttribute('class', 'gmail-sample-link-list');
              links.setAttribute('role', 'list');
              message.links.forEach(function (link) {
                var linkRow = document.createElement('li');
                var label = document.createElement('span');
                label.setAttribute('class', 'gmail-sample-link-label');
                label.textContent = link.label;
                var kind = document.createElement('span');
                kind.setAttribute('class', 'gmail-sample-link-kind');
                kind.textContent = link.kind === 'unsubscribe' ? 'Unsubscribe' : 'Click';
                var decision = document.createElement('span');
                decision.setAttribute('class', 'gmail-sample-link-decision');
                decision.textContent = link.decision === 'would_attempt' ? 'Would attempt' : 'Would skip';
                linkRow.appendChild(label); linkRow.appendChild(kind); linkRow.appendChild(decision);
                links.appendChild(linkRow);
              });
              content.appendChild(links);
            }
            disclosure.appendChild(content);
            row.appendChild(disclosure);
          }
          el['gmail-simulation-list'].appendChild(row);
        });
        await loadHistory();
      } catch (error) {
        if (generation !== authGeneration || current !== user) return;
        el['gmail-simulation-status'].textContent = 'Sample failed; no links were visited. ' + error.message;
        await loadHistory();
      }
    });
  });
  el['gmail-history-previous'].addEventListener('click', function () {
    if (!historyMonth) return;
    historyMonth = new Date(Date.UTC(historyMonth.getUTCFullYear(), historyMonth.getUTCMonth() - 1, 1)); loadHistory();
  });
  el['gmail-history-next'].addEventListener('click', function () {
    if (!historyMonth) return;
    historyMonth = new Date(Date.UTC(historyMonth.getUTCFullYear(), historyMonth.getUTCMonth() + 1, 1)); loadHistory();
  });
  el['gmail-history-today'].addEventListener('click', function () { historyMonth = null; loadHistory(); });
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
  el['gmail-config'].addEventListener('submit', function (event) { event.preventDefault(); run(async function () { previewReady = false; await request('configure', { config: readConfig() }); await refresh(); el['gmail-result'].textContent = 'Configuration saved. Complete a fresh preview before starting.'; }); });
  ['clickProbability', 'unsubscribeProbability'].forEach(function (name) { el['gmail-config'].elements[name].addEventListener('input', updateProbabilityGuide); });
  function engageSelected(action) {
    var messageIds = Array.from(selectedEngagement);
    if (!automationAvailable || !previewReady || viewingMailboxPage || !messageIds.length ||
        (action === 'engage_manual' && messageIds.length !== 1)) return;
    if (!window.confirm('Process ' + messageIds.length + ' selected message(s)? Public HTTPS links and redirects may cause real external actions and unsubscribes affect real subscriptions. ' + mailboxActionWarning())) return;
    run(async function () {
      previewReady = false; clearPreview();
      var result;
      try { result = await request(action, { messageIds: messageIds }); }
      catch (_) { throw new Error('The processing outcome is unclear. Link/list errors and timed-out runs do not need scheduler recovery; refresh status and history before deciding whether to run again.'); }
      await refresh();
      var counts = result.counts || {};
      el['gmail-result'].textContent = 'Processing status: ' + (historyLabels[result.status] || result.status) + '. Link actions recorded: ' +
        counts.http_2xx + '. A sent click does not verify its destination or an AJO click event; an unsubscribe request does not verify changed consent. Refresh the inbox preview before another selection.';
    });
  }
  el['gmail-engage-manual'].addEventListener('click', function () { engageSelected('engage_manual'); });
  el['gmail-engage-batch'].addEventListener('click', function () { engageSelected('engage_batch'); });
  function runSettings(includeCount) {
    var form = el['gmail-run-form'];
    if (!form.reportValidity()) throw new Error('Check the run settings.');
    var values = {
      queryWindowHours: Number(form.elements.lookbackDays.value) * 24,
      clickProbability: Number(form.elements.clickProbability.value) / 100,
      unsubscribeProbability: Number(form.elements.unsubscribeProbability.value) / 100,
      markAsRead: form.elements.markAsRead.checked,
      trashAfterEngagement: form.elements.trashAfterEngagement.checked,
    };
    if (includeCount) values.maxMessages = Number(form.elements.maxMessages.value);
    if (!Number.isInteger(values.queryWindowHours) || values.queryWindowHours < 0 || values.queryWindowHours > 720 ||
        [values.clickProbability, values.unsubscribeProbability].some(function (value) {
          return !Number.isFinite(value) || value < 0 || value > 1;
        }) || (includeCount && (!Number.isInteger(values.maxMessages) || values.maxMessages < 1 || values.maxMessages > 20))) {
      throw new Error('Check the run settings.');
    }
    return values;
  }
  function runWarning(settings) {
    return 'Lookback: ' + (settings.queryWindowHours ? settings.queryWindowHours / 24 + ' days' : 'all time') +
      '; click probability: ' + (settings.clickProbability * 100) + '%; unsubscribe probability: ' +
      (settings.unsubscribeProbability * 100) + '%. ' +
      (config && config.searchQuery ? 'The saved Gmail search filter applies. ' : 'The saved search is empty, so all inbox mail may match. ') +
      'Links and redirects can cause real actions; unsubscribes may stop real subscriptions. ' +
      (settings.markAsRead ? 'Processed messages will be marked as read. ' : 'Messages will not be marked as read. ') +
      (settings.trashAfterEngagement ? 'Eligible messages will be moved to Gmail Trash and may later be permanently deleted.'
        : 'Messages will not be moved to Trash automatically.');
  }
  async function waitForManualRun(startedAt) {
    el['gmail-result'].textContent = 'The manual run is still in progress on the server. Waiting for it to finish…';
    var started = new Date(startedAt);
    for (var attempt = 0; attempt < 60; attempt++) {
      await new Promise(function (resolve) { window.setTimeout(resolve, 10000); });
      var data;
      try { data = await request('history', { year: started.getUTCFullYear(), month: started.getUTCMonth() + 1 }); }
      catch (error) { if (error.responseLost) continue; throw error; }
      var done = (data.entries || []).find(function (entry) {
        return entry.runType === 'manual' && entry.status !== 'in_progress' && Date.parse(entry.timestamp) >= startedAt;
      });
      if (done) return { status: done.status, counts: Object.assign({ http_2xx: 0 }, done.counts) };
    }
    return null;
  }
  el['gmail-run-form'].addEventListener('submit', function (event) {
    event.preventDefault();
    if (el['gmail-run-manual'].disabled) return;
    var settings;
    try { settings = runSettings(true); }
    catch (error) { el['gmail-result'].textContent = error.message; return; }
    if (!window.confirm('Process up to ' + settings.maxMessages + ' matching inbox emails? ' + runWarning(settings))) return;
    run(async function () {
      var result, startedAt = Date.now();
      try { result = await request('run_manual', { settings: settings }); }
      catch (error) {
        // The Hosting rewrite drops replies after 60s while the server keeps running.
        if (error.responseLost && Date.now() - startedAt >= 45000) result = await waitForManualRun(startedAt);
        if (!result) throw new Error('The manual run outcome is unclear. Link/list errors and timed-out runs do not need scheduler recovery; refresh Gmail and history before deciding whether to run again.');
      }
      await refresh();
      el['gmail-result'].textContent = result.status === 'no_messages' ? 'No matching inbox emails were found.'
        : 'Manual run: ' + (historyLabels[result.status] || result.status) + '. Link actions recorded: ' +
          result.counts.http_2xx + '. A sent click does not verify its destination or an AJO click event; an unsubscribe request does not verify changed consent.';
    });
  });
  el['gmail-run-background'].addEventListener('click', function () {
    if (el['gmail-run-background'].disabled) return;
    var settings, batchCount;
    try {
      settings = runSettings(false);
      batchCount = Number(el['gmail-run-form'].elements.batchCount.value);
      if (![1, 5, 10, 20, 50, 100].includes(batchCount)) throw new Error('Choose a valid batch count.');
    } catch (error) { el['gmail-result'].textContent = error.message; return; }
    if (!window.confirm('Start ' + batchCount + ' background batch(es) of up to 15 emails, at least five minutes apart? ' +
        'They continue when this page closes. ' + runWarning(settings))) return;
    run(async function () {
      backgroundRefreshId++;
      try {
        var result = await request('start_background_batch', { settings: settings, batchCount: batchCount });
        if (result.status !== 'started') throw new Error('The server did not confirm the job.');
      } catch (_) {
        await refresh();
        throw new Error('The start outcome was not confirmed. No scheduler recovery is needed after a timeout; refresh background batch status before trying again.');
      }
      await refresh();
      el['gmail-result'].textContent = 'Background batch job started. The dispatcher will pick up the first batch.';
    });
  });
  el['gmail-stop-background'].addEventListener('click', function () {
    if (el['gmail-stop-background'].disabled) return;
    if (!window.confirm('Stop background batches? A request already in flight cannot be cancelled.')) return;
    run(async function () {
      backgroundRefreshId++;
      try {
        var result = await request('stop_background_batch');
        if (!['stopped', 'not_running'].includes(result.status)) throw new Error('The server did not confirm the stop.');
      } catch (_) {
        await refresh();
        throw new Error('The stop outcome was not confirmed. Check background batch status before retrying.');
      }
      await refresh();
      el['gmail-result'].textContent = 'Background batches stopped. An action already in flight may still complete.';
    });
  });
  if (typeof window.setInterval === 'function') window.setInterval(function () {
    if (!user || !available || busy || !backgroundJob || backgroundJob.status !== 'running') return;
    var stamp = ++backgroundRefreshId;
    request('status').then(function (data) {
      if (stamp !== backgroundRefreshId || busy) return;
      var previous = backgroundJob && backgroundJob.status;
      status(data, false);
      if (previous !== (backgroundJob && backgroundJob.status)) { loadHistory(); loadSummary(); }
      setControls();
    }).catch(function () {
      if (stamp !== backgroundRefreshId || busy) return;
      el['gmail-background-status'].textContent = 'Background status could not be refreshed. Use Refresh status to check the job.';
    });
  }, 30000);
  el['gmail-start'].addEventListener('click', function () {
    if (viewingMailboxPage) return;
    if (!window.confirm('Before starting, pause the older simulator on this mailbox. The simulator loads message images and may register opens. Links may cause real external actions, including purchases; unsubscribes affect real subscriptions. A sent click is counted without verifying its landing response. ' + mailboxActionWarning() + ' Start automation?')) return;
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
    clearReview(); clearBatchSummary(); clearPreview(); requestMode = 'preview'; previewReady = false;
    el['gmail-preview-status'].textContent = 'Loading a text-only inbox preview…';
    try {
      var data = await request('preview');
      if (data.status === 'approval_required') {
        if (typeof data.approvalId === 'string') showApproval(data);
        else { requestMode = null; el['gmail-result'].textContent = 'Google requires approval for an inbox read, but this preview cannot resume that approval yet. No approval was sent and the scheduler cannot start.'; }
        el['gmail-preview-status'].textContent = 'Preview not loaded: Google approval is required. No approval has been inferred.';
        return;
      }
      if (data.status !== 'complete') throw new Error('Preview did not complete.');
      await showResult(data);
    } catch (error) {
      requestMode = null; el['gmail-preview-status'].textContent = 'Preview unavailable. Check status and refresh the preview.';
      throw error;
    }
  }); });
  el['gmail-preview-next'].addEventListener('click', function () { run(async function () {
    if (!mailboxNext || mailboxRevision === null) throw new Error('Refresh the mailbox preview before browsing.');
    var token = mailboxNext;
    var data = await request('browse_mailbox', { pageToken: token, pageRevision: mailboxRevision });
    if (data.status === 'approval_required') throw new Error('Google requires approval for this mailbox page. No approval was sent.');
    if (data.status !== 'complete') throw new Error('Mailbox page did not complete.');
    if (data.nextPageToken !== undefined &&
        (typeof data.nextPageToken !== 'string' || !data.nextPageToken || data.nextPageToken.length > 4096 ||
         data.nextPageToken === token || seenMailboxTokens.has(data.nextPageToken) || data.pageRevision !== mailboxRevision)) {
      throw new Error('Mailbox pagination was not confirmed. Refresh the preview.');
    }
    seenMailboxTokens.add(token); mailboxNext = data.nextPageToken || null;
    selectedEngagement.clear(); viewingMailboxPage = true;
    var count = renderMessages(el['gmail-preview-list'], data.messages, false);
    el['gmail-preview-count'].textContent = count + ' message' + (count === 1 ? '' : 's');
    el['gmail-preview-status'].textContent = 'Read-only mailbox page. Refresh the preview to select engagement messages.' +
      (data.incomplete ? ' This page is incomplete.' : '');
    el['gmail-result'].textContent = 'Mailbox page loaded; no mail was changed.';
  }); });
  function loadReview(token) {
    if (busy || approvalPending || el['gmail-review'].disabled) return;
    clearReview(); clearBatchSummary(); requestMode = 'review';
    el['gmail-review-status'].textContent = 'Checking read messages with Gmail… Previous selections have been cleared.';
    run(async function () {
      try { await showResult(await request('list_review', token ? { pageToken: token } : {})); }
      catch (error) { clearReview(); throw error; }
    });
  }
  el['gmail-review'].addEventListener('click', function () { loadReview(); });
  el['gmail-review-next'].addEventListener('click', function () { if (nextPageToken && !el['gmail-review-next'].disabled) loadReview(nextPageToken); });
  el['gmail-select-all'].addEventListener('change', function () {
    if (el['gmail-select-all'].disabled) return;
    selectedMessages.clear();
    if (el['gmail-select-all'].checked) reviewMessages.forEach(function (message) { selectedMessages.add(message.id); });
    el['gmail-review-list'].querySelectorAll('input').forEach(function (input) { input.checked = selectedMessages.has(input.value); });
    setControls();
  });
  el['gmail-trash-selected'].addEventListener('click', function () {
    if (el['gmail-trash-selected'].disabled || busy || approvalPending || !reviewId) return;
    var messages = reviewMessages.filter(function (message) { return selectedMessages.has(message.id); });
    if (!messages.length) return;
    var currentReviewId = reviewId;
    batchMessages = messages; batchReviewId = currentReviewId; requestMode = 'batch'; selectedMessages.clear(); clearBatchSummary();
    batchUncertain = false; batchRecoverable = false; batchResults.clear(); consumedContinuations.clear();
    el['gmail-review-status'].textContent = 'Moving ' + messages.length + ' selected message' + (messages.length === 1 ? '' : 's') + ' to Trash…';
    run(async function () {
      try {
        var result = await request('request_batch_trash', { reviewId: currentReviewId, messageIds: messages.map(function (message) { return message.id; }), startImmediately: true });
        if (result.status !== 'approval_required' && result.status !== 'batch_complete' && result.status !== 'batch_continue') throw new Error('The server did not confirm batch progress.');
        await showResult(result);
      }
      catch (error) { markBatchUncertain(); throw new Error('Batch Trash outcome is unknown. Check Gmail or use the read-only batch status check; do not retry the mutation. ' + error.message); }
    });
  });
  el['gmail-batch-check'].addEventListener('click', function () {
    if (el['gmail-batch-check'].disabled || !batchReviewId) return;
    run(async function () {
      try { await showResult(await request('batch_trash_status', { reviewId: batchReviewId }), true); }
      catch (error) { markBatchUncertain(); throw new Error('Batch status is still unknown. No mutation was retried. ' + error.message); }
    });
  });
  el['gmail-batch-resume'].addEventListener('click', function () {
    if (el['gmail-batch-resume'].disabled || !batchRecoverable || batchUncertain) return;
    run(async function () {
      try { await showResult(await continueBatch()); }
      catch (error) { markBatchUncertain(); throw new Error('Batch continuation outcome is unknown. No mutation was retried. ' + error.message); }
    });
  });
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

  renderHistory();
  if (!window.firebase || !firebase.auth || !window.firebaseDatabaseConfig) {
    el['gmail-auth-status'].textContent = 'Lab sign-in is unavailable. Reload the page.'; setControls(); return;
  }
  if (!firebase.apps.length) firebase.initializeApp(window.firebaseDatabaseConfig);
  firebase.auth().onAuthStateChanged(function (current) {
    authGeneration += 1;
    user = current && !current.isAnonymous && current.emailVerified === true ? current : null;
    verificationUser = current && !current.isAnonymous && current.emailVerified !== true ? current : null;
    el['gmail-verify-email'].hidden = !verificationUser;
    backgroundRefreshId++; backgroundJob = null; backgroundSupported = false; renderBackgroundJob(null);
    historyRequestId++; historyError = ''; available = false; connected = false; enabled = false; blocked = false; previewReady = false; credentialTransitionActive = false; config = null; historyEntries = []; historyLoaded = false; historyMonth = null; renderHistory(); clearSummary('Sign in and refresh status to load activity.'); clearReview(); clearPreview(); clearSample(); clearBatchSummary(); el['gmail-recovery-status'].textContent = '';
    if (!user) {
      el['gmail-auth-status'].textContent = verificationUser
        ? 'Verify your Lab email before using this feature. Send a verification email, then follow its link.'
        : 'A verified, non-anonymous authorized Lab owner sign-in is required.';
      el['gmail-state'].textContent = 'Status unavailable. Controls are disabled.'; setControls(); return;
    }
    el['gmail-auth-status'].textContent = 'Verified Lab sign-in. Checking Gmail access…';
    run(async function () { if (callback) await finishCallback(); else await refresh(); });
  }, function () { authGeneration += 1; historyRequestId++; historyError = ''; user = null; verificationUser = null; el['gmail-verify-email'].hidden = true; available = false; historyEntries = []; historyLoaded = false; historyMonth = null; renderHistory(); clearSummary('Activity summary unavailable.'); clearReview(); clearPreview(); clearSample(); clearBatchSummary(); el['gmail-auth-status'].textContent = 'Could not check Lab sign-in.'; setControls(); });
})();
