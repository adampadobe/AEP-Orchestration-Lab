/**
 * Optional, adapter-driven demo actions. Enabling/opening only changes local UI.
 * Adapters own schema, selected-identity, visitor, permission and event safeguards.
 */
(function (global) {
  'use strict';
  var adapters = new Map(), receipts = new Map(), initialized = false;
  var toggle, trigger, panel, content, status, active = null, returnFocus = null;
  var toggleId = 'aepDemoActionsEnabledToggle', storageWarning = '';
  var contextEvents = ['aep-global-sandbox-change', 'aep-profile-drawer-loaded',
    'aep-demo-visitor-reset-start', 'aep-demo-visitor-invalidated', 'tui-profile-changed'];
  var $ = function (id) { return document.getElementById(id); };
  function node(tag, text, className) {
    var el = document.createElement(tag);
    if (text) el.textContent = text;
    if (className) el.className = className;
    return el;
  }
  function sandbox() {
    return global.AepGlobalSandbox && global.AepGlobalSandbox.getSandboxName
      ? String(global.AepGlobalSandbox.getSandboxName() || '').trim() : '';
  }
  function preferenceKey() { return 'aepDemoActionsEnabled:' + sandbox(); }
  function enabled() { return !!(toggle && toggle.checked && sandbox()); }
  function contextKey(adapter) {
    return JSON.stringify([sandbox(), adapter.getContextKey()]);
  }
  function hide() {
    if (panel && panel.matches(':popover-open')) panel.hidePopover();
  }
  function availability(action) {
    try {
      var value = typeof action.getAvailability === 'function' ? action.getAvailability() : { enabled: true };
      return value && value.enabled === true ? value :
        { enabled: false, reason: value && value.reason || 'This action is not ready.' };
    } catch (error) {
      return { enabled: false, reason: error.message || String(error) };
    }
  }
  function receiptKey(adapter, action) {
    return JSON.stringify([adapter.id, action.id, contextKey(adapter)]);
  }
  function restorePreference() {
    storageWarning = '';
    try { toggle.checked = !!sandbox() && global.localStorage.getItem(preferenceKey()) === '1'; }
    catch (error) {
      toggle.checked = false;
      storageWarning = 'Demo actions preference could not be read; actions remain off until explicitly enabled.';
    }
    refresh();
  }
  async function execute(adapter, action) {
    if (!enabled() || active || !availability(action).enabled) return;
    var key = receiptKey(adapter, action);
    if (action.once && receipts.has(key)) return;
    var operation = { context: contextKey(adapter), adapter: adapter, action: action, key: key };
    active = operation;
    if (action.once) receipts.set(key, 'Submission attempted. Do not replay an uncertain event.');
    status.textContent = 'Running ' + action.label + '…';
    refresh();
    try {
      var result = await action.run();
      if (result === false) throw new Error('Action did not complete. Inspect its diagnostics before retrying.');
      if (active !== operation || operation.context !== contextKey(adapter)) return;
      var message = result && typeof result.message === 'string' ? result.message :
        typeof action.getStatus === 'function' ? action.getStatus() :
          'Action finished. Downstream journey entry, qualification and delivery are not verified.';
      status.textContent = message;
      if (action.once) receipts.set(key, message);
    } catch (error) {
      if (operation.context === contextKey(adapter)) {
        status.textContent = (error.message || String(error)) +
          (action.once ? ' Submission may be uncertain; no automatic replay.' : ' No automatic retry.');
      }
    } finally {
      if (active === operation) active = null;
      refresh();
    }
  }
  function appendAction(adapter, action, mount) {
    var row = node('div', '', 'aep-demo-action');
    var button = node('button', action.label);
    button.type = 'button'; button.dataset.demoAction = action.id;
    var state = availability(action), receipt = action.once && receipts.get(receiptKey(adapter, action));
    button.disabled = !!active || !state.enabled || !!receipt;
    if (action.description) button.title = action.description;
    button.addEventListener('click', function () { void execute(adapter, action); });
    row.append(button);
    var detail = receipt || (!state.enabled && state.reason) || action.description;
    if (detail) row.append(node('small', detail));
    mount.append(row);
  }
  function refresh() {
    if (!initialized) return;
    toggle.disabled = !sandbox();
    trigger.hidden = !enabled();
    if (!enabled()) hide();
    var focused = content.querySelector(':focus');
    var focusedAction = focused && focused.dataset.demoAction;
    content.replaceChildren();
    adapters.forEach(function (adapter) {
      [adapter.legacyPanelId, adapter.legacyTriggerId].forEach(function (id) {
        var legacy = id && $(id);
        if (!legacy) return;
        if (legacy.matches(':popover-open')) legacy.hidePopover();
        legacy.hidden = true;
      });
      var section = node('section', '', 'aep-demo-actions-group');
      if (adapter.label) section.append(node('h3', adapter.label));
      adapter.actions.forEach(function (action) { appendAction(adapter, action, section); });
      if (adapter.location) {
        var location = adapter.location;
        section.append(node('h3', location.label || 'Location moment'));
        if (location.place) {
          section.append(node('p', [location.place.name, location.place.city].filter(Boolean).join(' · ')));
        }
        section.append(node('small', 'Simulated physical event. No device geolocation is requested.'));
        appendAction(adapter, location.action, section);
      }
      content.append(section);
    });
    if (!adapters.size) content.append(node('p',
      'No demo actions are configured for this experience. Enabling this panel does not create a journey or event integration.'));
    if (focusedAction) {
      Array.from(content.querySelectorAll('[data-demo-action]')).find(function (button) {
        return button.dataset.demoAction === focusedAction;
      })?.focus({ preventScroll: true });
    }
    if (storageWarning) status.textContent = storageWarning;
  }
  function register(adapter) {
    if (!adapter || typeof adapter.id !== 'string' || !adapter.id.trim() ||
        typeof adapter.getContextKey !== 'function' || !Array.isArray(adapter.actions)) {
      throw new TypeError('Demo actions require an id, getContextKey and actions array.');
    }
    var actions = adapter.actions.concat(adapter.location ? [adapter.location.action] : []);
    var ids = new Set();
    actions.forEach(function (action) {
      if (!action || typeof action.id !== 'string' || !action.id || ids.has(action.id) ||
          typeof action.label !== 'string' || !action.label.trim() || typeof action.run !== 'function') {
        throw new TypeError('Every demo action requires a unique id, label and explicit run function.');
      }
      ids.add(action.id);
    });
    adapters.set(adapter.id, adapter);
    refresh();
  }
  function init(options) {
    if (initialized) return api;
    options = options || {};
    toggleId = options.enabledToggleId || toggleId;
    toggle = $(toggleId);
    if (!toggle) throw new Error('The shared Demo actions enable checkbox is not mounted.');
    trigger = node('button', '', 'aep-demo-actions-trigger');
    trigger.id = 'aepDemoActionsTrigger'; trigger.type = 'button'; trigger.hidden = true;
    trigger.setAttribute('aria-label', 'Demo actions'); trigger.title = 'Demo actions';
    var icon = node('span', '', 'aep-demo-actions-trigger-icon');
    icon.dataset.spectrumIcon = 'RocketQuickActions'; icon.setAttribute('aria-hidden', 'true');
    trigger.append(icon);
    trigger.setAttribute('aria-controls', 'aepDemoActionsPanel');
    trigger.setAttribute('aria-haspopup', 'dialog'); trigger.setAttribute('aria-expanded', 'false');
    panel = node('section', '', 'aep-demo-actions-panel'); panel.id = 'aepDemoActionsPanel';
    panel.setAttribute('popover', 'auto'); panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-labelledby', 'aepDemoActionsTitle');
    var heading = node('div', '', 'aep-demo-actions-heading');
    var title = node('h2', 'Demo actions'); title.id = 'aepDemoActionsTitle';
    var close = node('button', '×'); close.type = 'button';
    close.setAttribute('aria-label', 'Close demo actions');
    close.addEventListener('click', hide); heading.append(title, close);
    content = node('div'); status = node('p');
    status.id = 'aepDemoActionsStatus'; status.setAttribute('role', 'status');
    status.setAttribute('aria-live', 'polite'); panel.append(heading, content, status);
    document.body.append(trigger, panel);
    trigger.addEventListener('click', function () {
      if (!enabled()) return;
      if (panel.matches(':popover-open')) { hide(); return; }
      returnFocus = document.activeElement;
      refresh(); panel.showPopover(); close.focus();
    });
    panel.addEventListener('toggle', function () {
      var open = panel.matches(':popover-open');
      trigger.setAttribute('aria-expanded', String(open));
      if (!open && returnFocus && returnFocus.isConnected && !trigger.hidden) returnFocus.focus();
    });
    toggle.addEventListener('change', function () {
      storageWarning = '';
      try { global.localStorage.setItem(preferenceKey(), toggle.checked ? '1' : '0'); }
      catch (error) { storageWarning = 'Preference was not saved; this choice applies only to the current page.'; }
      refresh();
    });
    contextEvents.forEach(function (name) {
      global.addEventListener(name, function () {
        status.textContent = '';
        if (name === 'aep-global-sandbox-change') restorePreference();
        else refresh();
      });
    });
    global.addEventListener('storage', function (event) {
      if (event.key === preferenceKey() || event.key === null) restorePreference();
    });
    initialized = true; restorePreference();
    return api;
  }
  var api = Object.freeze({ init: init, register: register, refresh: refresh, isEnabled: enabled });
  global.DemoActions = api;
})(typeof window !== 'undefined' ? window : globalThis);
