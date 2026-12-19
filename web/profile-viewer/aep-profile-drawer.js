/**
 * Canonical shared drawer and structured logging for lab env bar and Tags inject.
 * Always on for internal demos; set window.__AEP_LAB_DEBUG__ = false to silence.
 */
(function attachAepLabConsole(global) {
  'use strict';

  if (global.AepLabConsole) return;

  function isSilenced() {
    return global.__AEP_LAB_DEBUG__ === false;
  }

  function resolveDemoPrefix(extra) {
    if (extra && extra.demoPrefix) return String(extra.demoPrefix).trim();
    try {
      if (global.envBarConfig && global.envBarConfig.prefix) {
        return String(global.envBarConfig.prefix).trim();
      }
      if (global.envBarConfig && global.envBarConfig.storagePrefix) {
        return String(global.envBarConfig.storagePrefix).trim();
      }
      var mount = document.querySelector('[data-demo-env-strip-mount]');
      if (mount) {
        var fromMount = mount.getAttribute('data-demo-env-strip-prefix');
        if (fromMount) return String(fromMount).trim();
      }
    } catch (_e) {
      /* noop */
    }
    return '';
  }

  function resolveSandbox() {
    try {
      if (global.AepGlobalSandbox && typeof global.AepGlobalSandbox.getSandboxName === 'function') {
        return String(global.AepGlobalSandbox.getSandboxName() || '').trim();
      }
    } catch (_e2) {
      /* noop */
    }
    return '';
  }

  function buildContext(extra) {
    var ctx = {
      page: global.location && global.location.pathname ? global.location.pathname : '',
      inIframe: global.window !== global.top,
      demoPrefix: resolveDemoPrefix(extra),
    };
    var sandbox = resolveSandbox();
    if (sandbox) ctx.sandbox = sandbox;
    if (extra && typeof extra === 'object') {
      Object.keys(extra).forEach(function (key) {
        if (extra[key] !== undefined) ctx[key] = extra[key];
      });
    }
    return ctx;
  }

  function emit(level, channel, message, detail) {
    if (isSilenced()) return;
    var prefix = '[aep-lab:' + String(channel || 'lab') + ']';
    var payload = buildContext(detail && typeof detail === 'object' ? detail : {});
    var fn =
      level === 'error'
        ? global.console.error
        : level === 'warn'
          ? global.console.warn
          : global.console.info;
    if (typeof fn !== 'function') return;
    if (detail !== undefined && detail !== null && typeof detail !== 'object') {
      fn.call(global.console, prefix, message, payload, detail);
      return;
    }
    fn.call(global.console, prefix, message, payload);
  }

  global.AepLabConsole = {
    isEnabled: function () {
      return !isSilenced();
    },
    context: buildContext,
    info: function (channel, message, detail) {
      emit('info', channel, message, detail);
    },
    warn: function (channel, message, detail) {
      emit('warn', channel, message, detail);
    },
    error: function (channel, message, detail) {
      emit('error', channel, message, detail);
    },
  };
})(typeof window !== 'undefined' ? window : globalThis);

/**
 * Shared bottom AEP profile drawer: consent data, identity graph, audiences, events, engagement metrics.
 * Expects element ids profileDrawer*, identityGraph*, profileHoverZone.
 * Include aep-profile-drawer.css and email-engagement-metrics.js before this script.
 * Optional: identity-picker.js + aep-global-sandbox.js for namespace + sandbox query params.
 * Events column: first run replaces the "LAST 5 EVENTS" heading with LAST EVENTS + a count badge; badge opens a persona journey modal (horizontal LTR timeline + step-through).
 * Audiences column: heading row + count badge open an Audiences modal (current vs exited membership from the same payload as the list).
 * Identity graph column: heading row + count badge open an Identity graph modal (large graph + approximate timeline slider from experience events).
 */
(function (global) {
  'use strict';

  if (global.DemoProfileDrawer && global.DemoProfileDrawer === global.AepProfileDrawer) return;

  /** @type {Record<string, unknown>} */
  let _config = {};

  var LAB_LOG = 'profile-drawer';

  function labLog(level, message, detail) {
    if (!global.AepLabConsole) return;
    if (level === 'warn') global.AepLabConsole.warn(LAB_LOG, message, detail);
    else if (level === 'error') global.AepLabConsole.error(LAB_LOG, message, detail);
    else global.AepLabConsole.info(LAB_LOG, message, detail);
  }

  let profileHoverZone;
  let profileDrawer;
  let profileDrawerAvatar;
  let profileDrawerName;
  let profileDrawerGender;
  let profileDrawerAge;
  let profileDrawerEmail;
  let profileDrawerPhone;
  let profileDrawerCity;
  let profileDrawerLtv;
  let profileDrawerDesktopId;
  let profileDrawerPropensityScore;
  let profileDrawerChurnScore;
  let profileDrawerNpsScore;
  let profileDrawerLoyalty;
  let profileDrawerAudiences;
  let profileDrawerMessageSentValue;
  let profileDrawerMessageSentUnit;
  let profileDrawerMessageSentRangeHint;
  let profileDrawerPushSendsRow;
  let profileDrawerPushSentValue;
  let profileDrawerPushSentUnit;
  let profileDrawerEvents;
  let profileDrawerConsentEmail;
  let profileDrawerConsentSms;
  let profileDrawerConsentPush;
  let profileDrawerEmailCopyBtn;
  let profileDrawerEcidCopyBtn;
  let infoEcid;
  let identityGraphSvg;
  let identityGraphZoomIn;
  let identityGraphZoomOut;

  /** Clickable count badge (top-right of events column) — opens persona journey modal */
  let profileDrawerEventsStoryBadge;
  /** Audiences heading row: count badge — opens audiences modal */
  let profileDrawerAudiencesModalBadge;
  /** @type {HTMLButtonElement | null} */
  let profileDrawerAudiencesHeadingOpenBtn;
  /** @type {HTMLElement | null} */
  let eventsStoryModalBackdrop;
  /** @type {HTMLElement | null} */
  let eventsStoryModalPanel;
  /** @type {HTMLElement | null} */
  let eventsStoryModalTrack;
  /** @type {HTMLElement | null} */
  let eventsStoryModalClose;
  /** @type {HTMLElement | null} */
  let eventsStoryModalSummary;
  /** @type {HTMLElement | null} */
  let eventsStoryModalControlsWrap;
  /** @type {HTMLElement | null} */
  let eventsStoryModalStepMeta;
  let eventsStoryModalOpen = false;
  /** @type {HTMLElement | null} */
  let eventsStoryModalLastFocus;
  let eventsStoryModalKeydownBound = false;
  /** @type {HTMLElement | null} */
  let audiencesModalBackdrop;
  /** @type {HTMLElement | null} */
  let audiencesModalPanel;
  /** @type {HTMLElement | null} */
  let audiencesModalClose;
  /** @type {HTMLElement | null} */
  let audiencesModalSummary;
  /** @type {HTMLElement | null} */
  let audiencesModalBody;
  let audiencesModalOpen = false;
  /** @type {HTMLElement | null} */
  let audiencesModalLastFocus;
  /** Identity graph modal (large graph + approximate timeline slider) */
  let identityGraphModalBackdrop = null;
  /** @type {HTMLElement | null} */
  let identityGraphModalPanel = null;
  /** @type {HTMLButtonElement | null} */
  let identityGraphModalClose = null;
  /** @type {HTMLElement | null} */
  let identityGraphModalSummary = null;
  /** @type {HTMLElement | null} */
  let identityGraphModalGraphWrap = null;
  /** @type {SVGSVGElement | null} */
  let identityGraphModalSvg = null;
  /** @type {HTMLInputElement | null} */
  let identityGraphModalSlider = null;
  /** @type {HTMLElement | null} */
  let identityGraphModalTimeLabel = null;
  /** @type {HTMLElement | null} */
  let identityGraphModalReadout = null;
  /** @type {HTMLElement | null} */
  let identityGraphModalDiff = null;
  let identityGraphModalOpen = false;
  /** @type {HTMLElement | null} */
  let identityGraphModalLastFocus = null;
  /** @type {HTMLButtonElement | null} */
  let profileDrawerIdentityGraphModalBadge = null;
  /** @type {HTMLButtonElement | null} */
  let profileDrawerIdentityGraphHeadingOpenBtn = null;
  /** Cached timeline for the open modal scrubber */
  let identityGraphModalTimelineModel = null;
  let identityGraphModalLastSliderMs = null;
  let identityGraphModalLegendPrevMs = null;
  let journeyControlsBound = false;
  let profileDrawerThemeUiBound = false;

  /** @type {Array<{ instantMs: number | null, events: Record<string, unknown>[] }>} */
  let journeyModalGroups = [];
  /** Cumulative step: rows with index <= step are visible (0 = first instant only). */
  let journeyModalStep = 0;

  /** Max events in the journey modal (same fetch as drawer, deeper slice). */
  const DRAWER_EVENTS_STORY_MAX = 48;

  function getSandboxParam() {
    if (typeof global.AepGlobalSandbox !== 'undefined' && typeof global.AepGlobalSandbox.getSandboxParam === 'function') {
      return global.AepGlobalSandbox.getSandboxParam();
    }
    return '';
  }

  function resolveSandboxName() {
    try {
      if (typeof global.AepGlobalSandbox !== 'undefined' && typeof global.AepGlobalSandbox.getSandboxName === 'function') {
        return String(global.AepGlobalSandbox.getSandboxName() || '').trim();
      }
    } catch (_e) {
      /* noop */
    }
    return '';
  }

  function getNamespaceForDrawer(valueHint) {
    // If a value is supplied, infer the namespace from its shape — this avoids
    // sending an email-shaped string with namespace=ecid (and vice versa),
    // which the UPS API rejects with "Invalid ECID.". The dropdown is only
    // a default fallback for ambiguous values.
    const v = String(valueHint == null ? '' : valueHint).trim();
    if (v) {
      if (v.indexOf('@') !== -1) return 'email';
      if (/^\d{10,}$/.test(v)) return 'ecid';
    }
    const id = _config.emailInputId || 'customerEmail';
    if (typeof global.AepIdentityPicker !== 'undefined' && typeof global.AepIdentityPicker.getNamespace === 'function') {
      return global.AepIdentityPicker.getNamespace(id);
    }
    return 'email';
  }

  function getDrawerNamespaceSelection() {
    return typeof global.AepIdentityPicker?.getNamespace === 'function'
      ? global.AepIdentityPicker.getNamespace(_config.emailInputId || 'customerEmail') : null;
  }

  function resolveLookupNamespace(identifier, options) {
    const explicit = options && options.namespace;
    return explicit != null && String(explicit).trim()
      ? String(explicit).trim().toLowerCase() : getNamespaceForDrawer(identifier);
  }

  function cacheDomRefs() {
    profileHoverZone = document.getElementById('profileHoverZone');
    profileDrawer = document.getElementById('profileDrawer');
    profileDrawerAvatar = document.getElementById('profileDrawerAvatar');
    profileDrawerName = document.getElementById('profileDrawerName');
    profileDrawerGender = document.getElementById('profileDrawerGender');
    profileDrawerAge = document.getElementById('profileDrawerAge');
    profileDrawerEmail = document.getElementById('profileDrawerEmail');
    profileDrawerPhone = document.getElementById('profileDrawerPhone');
    profileDrawerCity = document.getElementById('profileDrawerCity');
    profileDrawerLtv = document.getElementById('profileDrawerLtv');
    profileDrawerDesktopId = document.getElementById('profileDrawerDesktopId');
    profileDrawerPropensityScore = document.getElementById('profileDrawerPropensityScore');
    profileDrawerChurnScore = document.getElementById('profileDrawerChurnScore');
    profileDrawerNpsScore = document.getElementById('profileDrawerNpsScore');
    profileDrawerLoyalty = document.getElementById('profileDrawerLoyalty');
    profileDrawerAudiences = document.getElementById('profileDrawerAudiences');
    profileDrawerMessageSentValue = document.getElementById('profileDrawerMessageSentValue');
    profileDrawerMessageSentUnit = document.getElementById('profileDrawerMessageSentUnit');
    profileDrawerMessageSentRangeHint = document.getElementById('profileDrawerMessageSentRangeHint');
    profileDrawerPushSendsRow = document.getElementById('profileDrawerPushSendsRow');
    profileDrawerPushSentValue = document.getElementById('profileDrawerPushSentValue');
    profileDrawerPushSentUnit = document.getElementById('profileDrawerPushSentUnit');
    profileDrawerEvents = document.getElementById('profileDrawerEvents');
    profileDrawerConsentEmail = document.getElementById('profileDrawerConsentEmail');
    profileDrawerConsentSms = document.getElementById('profileDrawerConsentSms');
    profileDrawerConsentPush = document.getElementById('profileDrawerConsentPush');
    profileDrawerEmailCopyBtn = document.getElementById('profileDrawerEmailCopy');
    profileDrawerEcidCopyBtn = document.getElementById('profileDrawerEcidCopy');
    infoEcid = document.getElementById('infoEcid');
    identityGraphSvg = document.getElementById('identityGraphSvg');
    identityGraphZoomIn = document.getElementById('identityGraphZoomIn');
    identityGraphZoomOut = document.getElementById('identityGraphZoomOut');
    labLog('info', 'DOM refs cached', {
      hasHoverZone: !!profileHoverZone,
      hasDrawer: !!profileDrawer,
      hasInfoEcid: !!infoEcid,
    });
  }

const SVG_NS = 'http://www.w3.org/2000/svg';
const XHTML_NS = 'http://www.w3.org/1999/xhtml';

/** @type {number} */
let identityGraphScale = 1;

/** Keys seen on last graph render — used to animate newly linked identities */
let lastIdentityGraphKeys = new Set();
/** Profile email for the last identity snapshot (reset keys when email changes) */
let lastIdentityGraphEmail = '';

/** Default headshots when gender is unknown or not provided by AEP */
const AVATAR_DEFAULT =
  'https://images.unsplash.com/photo-1494790108377-be9c29b29330?auto=format&fit=crop&w=320&q=80';
/** Firebase-hosted dock assets (filenames match former public/images). */
const AEP_PROFILE_IMAGES_BASE = 'https://contenthosting.web.app/AEPProfile/';
/** Used when profile gender resolves to female */
const AVATAR_FEMALE = AEP_PROFILE_IMAGES_BASE + 'avatar-female.png';
/** Used when profile gender resolves to male */
const AVATAR_MALE = AEP_PROFILE_IMAGES_BASE + 'avatar-male.png';

function aepProfileImageCssUrl(filename) {
  return `url('${AEP_PROFILE_IMAGES_BASE}${filename}')`;
}

/** @type {Record<string, unknown> | null} */
let lastLookedUpProfile = null;
let profileContextVersion = 0;
let profileRequestContext = null;
let loadedProfileContext = null;
const drawerRefreshErrors = new Map();

function isCurrentDrawerContext(version) {
  if (version === profileContextVersion &&
      (!profileRequestContext || (profileRequestContext.sandbox === getSandboxParam() &&
        profileRequestContext.namespaceSelection === getDrawerNamespaceSelection())) &&
      !isVisitorResetBlocked()) return true;
  labLog('info', 'discarding drawer response for a superseded identity or environment', {});
  return false;
}

function setDrawerRefreshError(section, error) {
  if (error) drawerRefreshErrors.set(section, String(error.message || error));
  else drawerRefreshErrors.delete(section);
  const drawer = document.getElementById('profileDrawer');
  if (!drawer) return;
  let status = document.getElementById('profileDrawerStatus');
  if (!status) {
    status = document.createElement('p');
    status.id = 'profileDrawerStatus';
    status.className = 'aep-profile-drawer-status';
    status.setAttribute('role', 'status');
    status.setAttribute('aria-live', 'polite');
    (drawer.querySelector('.aep-profile-drawer-inner') || drawer).prepend(status);
  }
  status.hidden = drawerRefreshErrors.size === 0;
  status.textContent = Array.from(drawerRefreshErrors, ([name, message]) =>
    `${name} refresh failed: ${message}. ${lastLookedUpProfile ? 'Last successful data is retained where available.' : 'Data is unavailable.'}`).join(' ');
}

/** Last identifier (email or ECID) used to load the drawer — used by the refresh button */
let _lastLoadedIdentifier = null;

/** Stable identity for event polling — set on profile load; not overwritten by ad-hoc ECID refreshes */
let _lastEventsPollIdentifier = null;
let _lastEventsPollNamespace = null;

/** Common cadence; explicit realtime demos retain the faster activity cadence. */
let _eventsPollInterval = null;
let eventsRefreshInFlight = null;
let eventsResumeBound = false;
const EVENTS_POLL_MS = 5000;
/** Audience reads cost one UPS lookup plus one name lookup per audience, so poll less often than events. */
const AUDIENCES_POLL_MS = 30000;
let audiencesRefreshInFlight = null;
let audiencesLastRefreshAt = 0;

function startEventsPoll() {
  stopEventsPoll();
  if (document.hidden || !lastLookedUpProfile || !isCurrentDrawerContext(profileContextVersion)) return;
  _eventsPollInterval = setInterval(function () {
    if (document.hidden || !isCurrentDrawerContext(profileContextVersion)) { stopEventsPoll(); return; }
    const id = _lastEventsPollIdentifier || _lastLoadedIdentifier || '';
    if (!id) return;
    const ns =
      _lastEventsPollNamespace != null && String(_lastEventsPollNamespace).trim()
        ? String(_lastEventsPollNamespace).trim().toLowerCase()
        : getNamespaceForDrawer(id);
    void refreshDrawerEventsForIdentity(id, ns);
    if (Date.now() - audiencesLastRefreshAt >= (_config.realtimeEvents ? 5000 : AUDIENCES_POLL_MS)) {
      void refreshDrawerAudiencesForIdentity(id, ns);
    }
  }, _config.realtimeEvents ? 1000 : EVENTS_POLL_MS);
}

function stopEventsPoll() {
  if (_eventsPollInterval) { clearInterval(_eventsPollInterval); _eventsPollInterval = null; }
}

function setDrawerValue(el, value, fallback) {
  if (!el) return;
  const shown = value == null || value === '' ? fallback : String(value);
  el.textContent = shown;
}

const DRAWER_COPY_PLACEHOLDERS = new Set(['', '—', '-', 'Unknown', 'No profile loaded', 'Not loaded', 'Not set']);
const DRAWER_COPY_ICON_SVG =
  '<svg class="aep-profile-drawer-copy-icon" width="14" height="14" viewBox="0 0 16 16" aria-hidden="true" focusable="false"><path fill="currentColor" d="M5 2a1 1 0 0 0-1 1v1H3a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2v-1h1a1 1 0 0 0 1-1V3a1 1 0 0 0-1-1H5zm0 2h6v8H5V4zm-2 2h1v6a2 2 0 0 0 2 2h6v1H3V6z"/></svg>';
const drawerCopyBindings = new WeakMap();
const DRAWER_IDENTIFIER_FIELDS = [
  ['profileDrawerEmail', 'profileDrawerEmailCopy', 'email'],
  ['profileDrawerPhone', 'profileDrawerPhoneCopy', 'phone number'],
  ['profileDrawerLoyaltyId', 'profileDrawerLoyaltyIdCopy', 'Loyalty ID'],
  ['profileDrawerDesktopId', 'profileDrawerEcidCopy', 'ECID'],
];

function isDrawerCopyableValue(raw) {
  const t = String(raw == null ? '' : raw).trim();
  if (!t) return false;
  return !DRAWER_COPY_PLACEHOLDERS.has(t);
}

function createProfileDrawerCopyButton(id, ariaLabel, title) {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'aep-profile-drawer-copy-btn';
  btn.id = id;
  btn.hidden = true;
  btn.setAttribute('aria-label', ariaLabel);
  btn.title = title;
  btn.innerHTML = DRAWER_COPY_ICON_SVG;
  return btn;
}

function wrapDrawerValueWithCopyButton(valueEl, btnId, ariaLabel, title) {
  if (!valueEl || document.getElementById(btnId)) return;
  const parent = valueEl.parentElement;
  if (parent && parent.classList.contains('aep-profile-drawer-copyable-value-wrap')) return;

  const wrap = document.createElement('span');
  wrap.className = 'aep-profile-drawer-copyable-value-wrap';
  const host = valueEl.parentElement;
  if (!host) return;
  host.insertBefore(wrap, valueEl);
  wrap.appendChild(valueEl);
  wrap.appendChild(createProfileDrawerCopyButton(btnId, ariaLabel, title));

  if (host.tagName === 'P' && !host.classList.contains('aep-profile-drawer-copyable-row')) {
    host.classList.add('aep-profile-drawer-copyable-row');
  }
  const identityRow = valueEl.closest('.aep-profile-drawer-identity-row');
  if (identityRow && btnId === 'profileDrawerEcidCopy') {
    identityRow.classList.add('aep-profile-drawer-identity-row--ecid');
  }
}

function ensureProfileDrawerCopyButtons() {
  if (!document.getElementById('profileDrawerLoyaltyId')) {
    const contactRow = document.getElementById('profileDrawerPhone')?.closest('p') ||
      document.getElementById('profileDrawerEmail')?.closest('p');
    if (contactRow) {
      const row = document.createElement('p');
      const label = document.createElement('strong');
      label.textContent = 'Loyalty ID: ';
      const value = document.createElement('span');
      value.id = 'profileDrawerLoyaltyId';
      value.textContent = '—';
      row.append(label, value);
      contactRow.after(row);
    }
  }
  for (const [valueId, buttonId, label] of DRAWER_IDENTIFIER_FIELDS) {
    wrapDrawerValueWithCopyButton(document.getElementById(valueId), buttonId,
      `Copy ${label} to clipboard`, `Copy ${label}`);
  }
  profileDrawerEmailCopyBtn = document.getElementById('profileDrawerEmailCopy');
  profileDrawerEcidCopyBtn = document.getElementById('profileDrawerEcidCopy');
}

function syncDrawerCopyButton(btn, valueEl) {
  if (!btn || !valueEl) return;
  const copyable = isDrawerCopyableValue(valueEl.textContent);
  btn.hidden = !copyable;
  btn.disabled = !copyable;
}

function syncProfileDrawerCopyButtons() {
  ensureProfileDrawerCopyButtons();
  bindProfileDrawerCopyButtonsOnce();
  for (const [valueId, buttonId] of DRAWER_IDENTIFIER_FIELDS) {
    syncDrawerCopyButton(document.getElementById(buttonId), document.getElementById(valueId));
  }
  ensureProfileDrawerEcidResetButton();
}

function showDrawerCopyFeedback(btn, defaultAriaLabel, copied, value) {
  if (!btn || (drawerCopyBindings.has(btn) && drawerCopyBindings.get(btn).textContent.trim() !== value)) return;
  btn.classList.toggle('is-copied', copied);
  btn.setAttribute('aria-label', copied ? 'Copied to clipboard' : 'Copy unavailable');
  btn.title = copied ? 'Copied!' : 'Copy unavailable — select and copy the value manually';
  let status = document.querySelector('.tui-copy-feedback') || document.getElementById('profileDrawerCopyStatus');
  if (!status && profileDrawer) {
    status = document.createElement('span');
    status.id = 'profileDrawerCopyStatus';
    status.className = 'aep-profile-drawer-copy-status';
    status.setAttribute('role', 'status');
    profileDrawer.appendChild(status);
  }
  if (status) status.textContent = copied ? 'Copied to clipboard' : btn.title;
  window.setTimeout(function () {
    btn.classList.remove('is-copied');
    btn.setAttribute('aria-label', defaultAriaLabel);
    btn.title = defaultAriaLabel.replace(' to clipboard', '');
  }, 1500);
}

function copyDrawerTextToClipboard(text, btn, defaultAriaLabel) {
  const value = String(text || '').trim();
  if (!isDrawerCopyableValue(value)) return Promise.resolve(false);

  function onSuccess() {
    showDrawerCopyFeedback(btn, defaultAriaLabel, true, value);
    return true;
  }

  if (navigator.clipboard && navigator.clipboard.writeText) {
    return navigator.clipboard.writeText(value).then(onSuccess).catch(function () {
      return fallbackCopyDrawerText(value, btn, defaultAriaLabel);
    });
  }
  return Promise.resolve(fallbackCopyDrawerText(value, btn, defaultAriaLabel));
}

function fallbackCopyDrawerText(text, btn, defaultAriaLabel) {
  const activeElement = document.activeElement;
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.setAttribute('readonly', '');
  ta.style.position = 'fixed';
  ta.style.left = '-9999px';
  document.body.appendChild(ta);
  ta.select();
  let copied = false;
  try {
    copied = document.execCommand('copy') === true;
  } catch (error) {
    labLog('warn', 'Clipboard copy unavailable', { error: error.message });
  } finally {
    document.body.removeChild(ta);
    if (activeElement?.isConnected) activeElement.focus({ preventScroll: true });
  }
  showDrawerCopyFeedback(btn, defaultAriaLabel, copied, text);
  return copied;
}

function attachIdentifierCopy(valueEl, buttonId, label) {
  if (!valueEl) return;
  wrapDrawerValueWithCopyButton(valueEl, buttonId, `Copy ${label} to clipboard`, `Copy ${label}`);
  const btn = document.getElementById(buttonId);
  if (!btn) return;
  syncDrawerCopyButton(btn, valueEl);
  if (!drawerCopyBindings.has(btn)) {
    drawerCopyBindings.set(btn, valueEl);
    btn.addEventListener('click', function () {
      void copyDrawerTextToClipboard(drawerCopyBindings.get(btn).textContent, btn, `Copy ${label} to clipboard`);
    });
  } else {
    drawerCopyBindings.set(btn, valueEl);
  }
  return btn;
}

function bindProfileDrawerCopyButtonsOnce() {
  ensureProfileDrawerCopyButtons();
  cacheDomRefs();
  ensureProfileDrawerEcidResetButton();
  for (const [valueId, buttonId, label] of DRAWER_IDENTIFIER_FIELDS) {
    attachIdentifierCopy(document.getElementById(valueId), buttonId, label);
  }
}

let profileDrawerEcidResetBound = false;
let drawerVisitorRevision = 0;

function isVisitorResetBlocked() {
  return !!(global.AepDemoVisitorReset && global.AepDemoVisitorReset.isBlocked());
}

function resolveProfileDrawerEcidRow() {
  const byClass = document.querySelector('.aep-profile-drawer-identity-row--ecid');
  if (byClass) return byClass;
  const ecidEl = document.getElementById('profileDrawerDesktopId');
  if (!ecidEl) return null;
  const row = ecidEl.closest('.aep-profile-drawer-identity-row');
  if (row) row.classList.add('aep-profile-drawer-identity-row--ecid');
  return row;
}

function ensureProfileDrawerEcidResetButton() {
  const existingWrap = document.getElementById('profileDrawerEcidResetWrap');
  const existingBtn = document.getElementById('profileDrawerResetEcid');
  if (!global.AepDemoVisitorReset) {
    if (existingWrap) existingWrap.hidden = true;
    return;
  }

  const ecidRow = resolveProfileDrawerEcidRow();
  if (!ecidRow || !ecidRow.parentElement) return;

  let wrap = existingWrap;
  let btn = existingBtn;
  if (!wrap || !btn) {
    wrap = document.createElement('div');
    wrap.className = 'aep-profile-drawer-identity-reset-wrap';
    wrap.id = 'profileDrawerEcidResetWrap';

    btn = document.createElement('button');
    btn.type = 'button';
    btn.id = 'profileDrawerResetEcid';
    btn.className = 'aep-profile-drawer-reset-ecid-btn';
    btn.textContent = 'New anonymous visitor';
    btn.setAttribute(
      'aria-label',
      'Reset ECID — clear tracking cookies and start as a new anonymous visitor',
    );
    btn.title = 'Clear Adobe tracking cookies and mint a fresh ECID for this demo tab';

    wrap.appendChild(btn);
    ecidRow.parentElement.insertBefore(wrap, ecidRow.nextSibling);
  } else if (wrap.parentElement !== ecidRow.parentElement || wrap.previousElementSibling !== ecidRow) {
    ecidRow.parentElement.insertBefore(wrap, ecidRow.nextSibling);
  }

  wrap.hidden = false;

  if (!profileDrawerEcidResetBound) {
    profileDrawerEcidResetBound = true;
    btn.addEventListener('click', function () {
      void handleProfileDrawerEcidResetClick(btn);
    });
  }
}

function ensureProfileDrawerShellReady() {
  cacheDomRefs();
  bindProfileDrawerCopyButtonsOnce();
  ensureProfileDrawerEcidResetButton();
  initAepProfileDrawerHover();
}

async function handleProfileDrawerEcidResetClick(btn) {
  if (!btn || btn.disabled) return;
  btn.disabled = true;
  btn.classList.add('is-busy');
  const priorLabel = btn.textContent;
  btn.textContent = 'Resetting…';
  try {
    if (!global.AepDemoVisitorReset) throw new Error('Visitor reset is not loaded on this page.');
    await global.AepDemoVisitorReset.reset();
  } catch (error) {
    labLog('error', 'visitor reset failed', { message: error.message });
    const status = document.getElementById('aepLabVisitorResetStatus');
    if (status) {
      status.hidden = false;
      const text = status.querySelector('span');
      if (text) text.textContent = error.message;
    }
    else if (typeof _config.messageSetter === 'function') _config.messageSetter(error.message, 'error');
  } finally {
    btn.disabled = false;
    btn.classList.remove('is-busy');
    btn.textContent = priorLabel || 'New anonymous visitor';
  }
}

function clearDrawerVisitorState() {
  profileContextVersion++;
  profileRequestContext = null;
  loadedProfileContext = null;
  drawerRefreshErrors.clear();
  setDrawerRefreshError('Profile', null);
  ++drawerVisitorRevision;
  stopEventsPoll();
  closeProfileDrawerEventsStoryModal();
  closeIdentityGraphModal();
  closeAudiencesModal();
  lastLookedUpProfile = null;
  _lastLoadedIdentifier = null;
  _lastEventsPollIdentifier = null;
  _lastEventsPollNamespace = null;
  lastIdentityGraphKeys = new Set();
  lastIdentityGraphEmail = '';
  cacheDomRefs();
  if (infoEcid) infoEcid.textContent = '—';
  updateProfileDrawer(null);
  syncProfileDrawerCopyButtons();
}

/**
 * Ensures `#profileDrawerNpsScore` lives in its own identity row immediately after the churn row
 * (ECID → propensity → churn → NPS → …). Creates the row if the span is missing.
 */
function ensureProfileDrawerNpsRowAfterChurn() {
  const churnEl = document.getElementById('profileDrawerChurnScore');
  const churnRow = churnEl && churnEl.closest('.aep-profile-drawer-identity-row');
  let npsEl = document.getElementById('profileDrawerNpsScore');
  if (!churnRow || !churnRow.parentNode) return;

  if (!npsEl) {
    const row = document.createElement('div');
    row.className = 'aep-profile-drawer-identity-row';
    row.setAttribute('data-aep-drawer-nps-row', '1');
    const strong = document.createElement('strong');
    strong.setAttribute('title', '_demoemea.scoring.npsScore (fallback: scoring.npsScore)');
    strong.textContent = 'NPS score';
    const span = document.createElement('span');
    span.id = 'profileDrawerNpsScore';
    span.textContent = '—';
    row.appendChild(strong);
    row.appendChild(span);
    churnRow.parentNode.insertBefore(row, churnRow.nextSibling);
    profileDrawerNpsScore = span;
    return;
  }

  const npsRow = npsEl.closest('.aep-profile-drawer-identity-row');
  if (!npsRow || !npsRow.parentNode) return;
  if (churnRow.nextSibling !== npsRow) {
    churnRow.parentNode.insertBefore(npsRow, churnRow.nextSibling);
  }
}

/** @param {unknown} raw @returns {number | null} */
function normalizeDrawerNpsScore(raw) {
  if (raw == null || raw === '') return null;
  const n = typeof raw === 'number' ? raw : Number(raw);
  if (!Number.isFinite(n)) return null;
  return Math.round(Math.min(10, Math.max(0, n)));
}

/** Human-readable line for drawer debug — raw value from /api/profile/consent `gender`. */
function formatDrawerGenderDisplay(g) {
  if (g === undefined || g === null) return '—';
  if (g === '') return '(empty)';
  if (typeof g === 'string') return g.trim() || '(empty)';
  if (typeof g === 'number' && Number.isFinite(g)) return String(g);
  if (typeof g === 'object' && !Array.isArray(g)) {
    try {
      return JSON.stringify(g);
    } catch {
      return String(g);
    }
  }
  return String(g);
}

/** Unwrap API gender: string, enum object, or @id URI (avoids "[object Object]" and missed male). */
function coalesceGenderForAvatar(g) {
  if (g == null || g === '') return '';
  if (typeof g === 'string') return g.trim();
  if (typeof g === 'number' && Number.isFinite(g)) return String(g);
  if (typeof g === 'object' && !Array.isArray(g)) {
    const id = g['@id'];
    if (id != null && typeof id === 'string') return id;
    for (const k of ['code', 'value', 'name', 'gender', 'type', 'key']) {
      const inner = g[k];
      if (inner != null && typeof inner === 'string') return inner.trim();
    }
  }
  return '';
}

/**
 * Customer profile photo under CUSTOMER PROFILE — driven by person.gender from /api/profile/consent (`gender`).
 * Male → avatar-male.png; female → avatar-female.png; unknown → optional avatarUrl then default.
 */
function avatarSrcForProfile(source) {
  const raw = coalesceGenderForAvatar(source && source.gender);
  const g = raw.toLowerCase();
  if (g === 'female' || g === 'f' || g === 'woman' || g === 'w') return AVATAR_FEMALE;
  if (g === 'male' || g === 'm' || g === 'man') return AVATAR_MALE;
  if (g.includes('female') || g.includes('woman')) return AVATAR_FEMALE;
  if (g.includes('male') && !g.includes('female')) return AVATAR_MALE;
  if (source && source.avatarUrl) return String(source.avatarUrl);
  return AVATAR_DEFAULT;
}

/** consents.marketing.{email|sms|push}.val → GET /api/profile/consent `channels` (in|out|not_provided) */
function marketingChannelOptIn(source, key) {
  const channels = source && source.channels;
  if (channels && typeof channels === 'object' && channels[key] != null) {
    return String(channels[key]).toLowerCase() === 'in';
  }
  const m = source && source.marketingConsent;
  if (m === 'Y' || m === 'y') return true;
  if (m === 'N' || m === 'n') return false;
  return false;
}

function updateMarketingConsentCheckboxes(source) {
  const set = (el, on) => {
    if (el) el.checked = !!on;
  };
  if (!source) {
    set(profileDrawerConsentEmail, false);
    set(profileDrawerConsentSms, false);
    set(profileDrawerConsentPush, false);
    return;
  }
  set(profileDrawerConsentEmail, marketingChannelOptIn(source, 'email'));
  set(profileDrawerConsentSms, marketingChannelOptIn(source, 'sms'));
  set(profileDrawerConsentPush, marketingChannelOptIn(source, 'push'));
}

/** @param {Record<string, unknown>} [opts] */
function resolveEngagementMetricsHoursBack(opts) {
  const o = opts || {};
  const direct = Number(o.engagementMetricsHoursBack);
  if (Number.isFinite(direct) && direct > 0) return direct;
  if (typeof _config.getEngagementMetricsHoursBack === 'function') {
    try {
      const n = Number(_config.getEngagementMetricsHoursBack());
      if (Number.isFinite(n) && n > 0) return n;
    } catch {
      /* ignore */
    }
  }
  const cfg = Number(_config.engagementMetricsHoursBack);
  if (Number.isFinite(cfg) && cfg > 0) return cfg;
  return 24;
}

/** @param {number} hours */
function formatEngagementMetricsRangeHint(hours) {
  const h = Number(hours);
  if (!Number.isFinite(h) || h <= 0) return '(last 24 hours)';
  if (h === 24) return '(last 24 hours)';
  if (h === 168) return '(last 7 days)';
  if (h === 720) return '(last 30 days)';
  if (h === 2160) return '(last 90 days)';
  if (h === 4320) return '(last 180 days)';
  if (h === 8760) return '(last 365 days)';
  if (h < 48) return `(last ${Math.round(h)} hours)`;
  const days = Math.round(h / 24);
  return `(last ${days} days)`;
}

function updateProfileDrawer(profile) {
  cacheDomRefs();
  ensureProfileDrawerNpsRowAfterChurn();
  ensureProfileDrawerCopyButtons();
  const source = profile || null;
  const first = source && source.firstName ? String(source.firstName).trim() : '';
  const last = source && source.lastName ? String(source.lastName).trim() : '';
  const fullName = `${first} ${last}`.trim() || 'No profile loaded';
  setDrawerValue(profileDrawerName, fullName, 'No profile loaded');
  if (profileDrawerGender) {
    profileDrawerGender.textContent = source ? formatDrawerGenderDisplay(source.gender) : '—';
  }
  setDrawerValue(profileDrawerAge, source ? source.age : null, '—');
  setDrawerValue(profileDrawerEmail, source ? source.email : null, '');
  setDrawerValue(profileDrawerPhone, source ? source.phone : null, 'Unknown');
  setDrawerValue(document.getElementById('profileDrawerLoyaltyId'), source ? source.loyaltyId : null, '—');
  setDrawerValue(profileDrawerCity, source ? source.city : null, '—');
  setDrawerValue(profileDrawerLtv, source ? source.customerLifetimeValue : null, '');
  setDrawerValue(profileDrawerDesktopId, source ? source.ecid : null, '—');
  setDrawerValue(profileDrawerPropensityScore, source ? source.propensityScore : null, '—');
  setDrawerValue(profileDrawerChurnScore, source ? source.churnPrediction : null, '—');
  const npsNorm = source ? normalizeDrawerNpsScore(source.npsScore) : null;
  const npsRow = profileDrawerNpsScore ? profileDrawerNpsScore.closest('.aep-profile-drawer-identity-row') : null;
  if (npsRow) {
    npsRow.hidden = npsNorm == null;
  }
  if (profileDrawerNpsScore) {
    if (npsNorm == null) profileDrawerNpsScore.textContent = '—';
    else profileDrawerNpsScore.textContent = String(npsNorm);
  }
  setDrawerValue(profileDrawerLoyalty, source ? source.loyaltyStatus : null, 'Unknown');
  if (profileDrawerMessageSentValue) {
    if (!source || source.emailSendsLast24h === undefined) {
      profileDrawerMessageSentValue.textContent = '—';
      if (profileDrawerMessageSentUnit) profileDrawerMessageSentUnit.textContent = '';
    } else {
      const n = Number(source.emailSendsLast24h);
      if (Number.isFinite(n)) {
        profileDrawerMessageSentValue.textContent = n.toLocaleString();
        if (profileDrawerMessageSentUnit) {
          profileDrawerMessageSentUnit.textContent = n === 1 ? 'email' : 'emails';
        }
      } else {
        profileDrawerMessageSentValue.textContent = '—';
        if (profileDrawerMessageSentUnit) profileDrawerMessageSentUnit.textContent = '';
      }
    }
  }
  if (profileDrawerPushSendsRow && profileDrawerPushSentValue) {
    if (!source || source.pushSendsLast24h === undefined) {
      profileDrawerPushSendsRow.hidden = true;
      profileDrawerPushSentValue.textContent = '';
      if (profileDrawerPushSentUnit) profileDrawerPushSentUnit.textContent = '';
    } else {
      const pn = Number(source.pushSendsLast24h);
      if (Number.isFinite(pn) && pn > 0) {
        profileDrawerPushSendsRow.hidden = false;
        profileDrawerPushSentValue.textContent = pn.toLocaleString();
        if (profileDrawerPushSentUnit) {
          profileDrawerPushSentUnit.textContent = pn === 1 ? 'push message' : 'push messages';
        }
      } else {
        profileDrawerPushSendsRow.hidden = true;
        profileDrawerPushSentValue.textContent = '';
        if (profileDrawerPushSentUnit) profileDrawerPushSentUnit.textContent = '';
      }
    }
  }
  if (profileDrawerMessageSentRangeHint) {
    const h =
      source && source.engagementMetricsHoursBack != null ? Number(source.engagementMetricsHoursBack) : null;
    profileDrawerMessageSentRangeHint.textContent =
      h != null && Number.isFinite(h) && h > 0 ? formatEngagementMetricsRangeHint(h) : '(last 24 hours)';
  }
  if (profileDrawerAvatar) {
    profileDrawerAvatar.src = avatarSrcForProfile(source);
  }
  updateMarketingConsentCheckboxes(source);
  renderAudienceList(source ? source.audiences : null);
  renderEventTimeline(source ? source.events : null);
  ensureProfileDrawerIdentityGraphHeadingRow();
  renderIdentityGraph(source);
  updateProfileDrawerIdentityGraphModalBadgeCount();
  syncProfileDrawerCopyButtons();
  global.dispatchEvent(new CustomEvent(source ? 'aep-profile-drawer-updated' : 'aep-profile-drawer-cleared'));
}

const IDENTITY_GRAPH_PALETTE = [
  ['#8b5cf6', 'rgba(139, 92, 246, 0.22)'],
  ['#ca8a04', 'rgba(202, 138, 4, 0.22)'],
  ['#db2777', 'rgba(219, 39, 119, 0.2)'],
  ['#0d9488', 'rgba(13, 148, 136, 0.22)'],
  ['#ea580c', 'rgba(234, 88, 12, 0.2)'],
  ['#3b82f6', 'rgba(59, 130, 246, 0.22)'],
];

function identityGraphLabel(ns) {
  const s = String(ns || '');
  const u = s.toUpperCase();
  if (u.includes('ECID')) return 'ECID';
  if (u.includes('EMAIL')) return 'Email';
  if (u.includes('PHONE') || u.includes('SMS')) return 'Phone';
  if (u.includes('CRM')) return 'CRM';
  if (u.includes('LOYAL')) return 'Loyalty';
  if (u.includes('GAID') || u.includes('IDFA')) return 'Device';
  return s.length > 11 ? `${s.slice(0, 9)}…` : s || 'ID';
}

function identityListHasEcidDigits(list, digits) {
  if (!digits || String(digits).length < 10) return false;
  return list.some((x) => {
    if (!/ecid/i.test(String(x.namespace || ''))) return false;
    return String(x.value || '').replace(/\D/g, '') === digits;
  });
}

/**
 * @param {string} [appendSessionEcid] When set (e.g. browser anonymous ECID on email lookup), adds a second ECID node if not already present so the graph shows stitching targets.
 */
function mergeIdentitiesFromConsent(data, ecidVal, canonicalEmail, appendSessionEcid) {
  const list = Array.isArray(data.identities) ? data.identities.slice() : [];
  function hasMatch(re) {
    return list.some((x) => re.test(String(x.namespace || '')));
  }
  function pushEcidIfNew(raw) {
    const ecidStr = raw && String(raw).length >= 10 ? String(raw).trim() : '';
    const dig = ecidStr.replace(/\D/g, '');
    if (!ecidStr || dig.length < 10) return;
    if (identityListHasEcidDigits(list, dig)) return;
    list.push({ namespace: 'ECID', value: ecidStr });
  }
  pushEcidIfNew(ecidVal);
  pushEcidIfNew(appendSessionEcid);
  const em = String(canonicalEmail || '').trim();
  if (em && !hasMatch(/email/i)) list.push({ namespace: 'Email', value: em });
  return list.slice(0, 40);
}

/**
 * Stable key for diffing graph nodes across API refreshes (namespace casing / ECID formatting).
 */
function identityStableKey(entry) {
  const nsRaw = String(entry.namespace || '').trim();
  const vRaw = String(entry.value || '').trim();
  const nsU = nsRaw.toUpperCase();
  let nsNorm = nsU;
  if (nsU.includes('ECID')) nsNorm = 'ECID';
  else if (nsU.includes('EMAIL')) nsNorm = 'EMAIL';
  else if (nsU.includes('PHONE') || nsU.includes('SMS')) nsNorm = 'PHONE';
  else if (nsU.includes('CRM')) nsNorm = 'CRM';
  else if (nsU.includes('LOYAL')) nsNorm = 'LOYALTY';
  let vNorm = vRaw;
  if (nsNorm === 'ECID') vNorm = vRaw.replace(/\D/g, '') || vRaw;
  else if (nsNorm === 'EMAIL') vNorm = vRaw.toLowerCase();
  return `${nsNorm}:${vNorm.slice(0, 160)}`;
}

/** Only identities that exist on the profile (non-empty value), deduped by stable key. */
function realIdentitiesForGraph(identities) {
  if (!Array.isArray(identities)) return [];
  const seen = new Set();
  const out = [];
  for (const x of identities) {
    if (!x || x.placeholder || !String(x.value || '').trim()) continue;
    const k = identityStableKey(x);
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(x);
    if (out.length >= 16) break;
  }
  return out;
}

/** Polar positions: dual ring when many nodes */
function layoutIdentityGraphPositions(n, cx, cy) {
  if (n === 0) return [];
  const singleRing = n <= 10;
  const R1 = 92;
  const R2 = 124;
  if (singleRing) {
    const R = n <= 4 ? 88 : n <= 7 ? 102 : 114;
    return Array.from({ length: n }, (_, i) => {
      const a = -Math.PI / 2 + (2 * Math.PI * i) / n;
      return { x: cx + R * Math.cos(a), y: cy + R * Math.sin(a), i, ring: 0 };
    });
  }
  const nInner = Math.ceil(n / 2);
  const nOuter = n - nInner;
  const pos = [];
  for (let i = 0; i < nInner; i += 1) {
    const a = -Math.PI / 2 + (2 * Math.PI * i) / nInner;
    pos.push({ x: cx + R1 * Math.cos(a), y: cy + R1 * Math.sin(a), i: pos.length, ring: 0 });
  }
  for (let j = 0; j < nOuter; j += 1) {
    const a = -Math.PI / 2 + Math.PI / nOuter + (2 * Math.PI * j) / nOuter;
    pos.push({ x: cx + R2 * Math.cos(a), y: cy + R2 * Math.sin(a), i: pos.length, ring: 1 });
  }
  return pos;
}

function setIdentityGraphZoom(k) {
  identityGraphScale = Math.min(1.5, Math.max(0.55, k));
  const g = identityGraphSvg && identityGraphSvg.querySelector('[data-identity-scene]');
  if (g) g.setAttribute('transform', `translate(160,160) scale(${identityGraphScale}) translate(-160,-160)`);
}

/**
 * @param {SVGSVGElement | null} svg
 * @param {Record<string, unknown> | null} source
 * @param {{
 *   hubCx?: number,
 *   hubCy?: number,
 *   sceneScale?: number,
 *   querySelectorRoot?: Element | null,
 *   staticRender?: boolean,
 *   updateDrawerPrevKeys?: boolean,
 * }} [opts]
 */
function renderIdentityGraphForTarget(svg, source, opts) {
  const o = opts || {};
  const hubCx = o.hubCx != null ? Number(o.hubCx) : 160;
  const hubCy = o.hubCy != null ? Number(o.hubCy) : 160;
  const sceneScale = o.sceneScale != null && Number.isFinite(Number(o.sceneScale)) ? Number(o.sceneScale) : identityGraphScale;
  const root = o.querySelectorRoot || svg;
  const staticRender = !!o.staticRender;
  const updateDrawerPrevKeys = o.updateDrawerPrevKeys !== false && !staticRender;

  if (!svg) return;

  if (!source) {
    while (svg.firstChild) svg.removeChild(svg.firstChild);
    if (updateDrawerPrevKeys) {
      lastIdentityGraphKeys = new Set();
      lastIdentityGraphEmail = '';
    }
    return;
  }

  if (updateDrawerPrevKeys && svg === identityGraphSvg) {
    const emailNow = String(source.email || '').trim().toLowerCase();
    if (emailNow && emailNow !== lastIdentityGraphEmail) {
      lastIdentityGraphKeys = new Set();
      lastIdentityGraphEmail = emailNow;
    }
  }

  while (svg.firstChild) svg.removeChild(svg.firstChild);

  const rawIdentities = Array.isArray(source.identities) ? source.identities : [];
  const identities = realIdentitiesForGraph(rawIdentities);
  const avatarSrc = avatarSrcForProfile(source || null);

  const scene = document.createElementNS(SVG_NS, 'g');
  scene.setAttribute('data-identity-scene', '1');
  scene.setAttribute(
    'transform',
    `translate(${hubCx},${hubCy}) scale(${sceneScale}) translate(${-hubCx},${-hubCy})`,
  );
  svg.appendChild(scene);

  const n = identities.length;
  const positions = layoutIdentityGraphPositions(n, hubCx, hubCy);

  const currentKeys = new Set(identities.map((e) => identityStableKey(e)));
  const prevKeys = staticRender ? currentKeys : lastIdentityGraphKeys;
  const anyNewIdentity =
    !staticRender && prevKeys.size > 0 && identities.some((e) => !prevKeys.has(identityStableKey(e)));

  const edges = document.createElementNS(SVG_NS, 'g');
  edges.setAttribute('class', 'ig-edges');

  if (n > 1 && n <= 14) {
    for (let i = 0; i < n; i += 1) {
      for (let j = i + 1; j < n; j += 1) {
        const line = document.createElementNS(SVG_NS, 'line');
        line.setAttribute('x1', String(positions[i].x));
        line.setAttribute('y1', String(positions[i].y));
        line.setAttribute('x2', String(positions[j].x));
        line.setAttribute('y2', String(positions[j].y));
        line.setAttribute('stroke', 'rgba(255,255,255,0.1)');
        line.setAttribute('stroke-width', '1');
        const ijNew =
          prevKeys.size > 0 &&
          (!prevKeys.has(identityStableKey(identities[i])) || !prevKeys.has(identityStableKey(identities[j])));
        if (ijNew) line.setAttribute('class', 'aep-ig-edge-new');
        edges.appendChild(line);
      }
    }
  }

  for (let idx = 0; idx < n; idx += 1) {
    const p = positions[idx];
    const [stroke, fill] = IDENTITY_GRAPH_PALETTE[idx % IDENTITY_GRAPH_PALETTE.length];
    const key = identityStableKey(identities[idx]);
    const isNew = prevKeys.size > 0 && !prevKeys.has(key);
    const line = document.createElementNS(SVG_NS, 'line');
    line.setAttribute('x1', String(hubCx));
    line.setAttribute('y1', String(hubCy));
    line.setAttribute('x2', String(p.x));
    line.setAttribute('y2', String(p.y));
    line.setAttribute('stroke', stroke);
    line.setAttribute('stroke-opacity', '0.5');
    line.setAttribute('stroke-width', '1.5');
    if (isNew) line.setAttribute('class', 'aep-ig-edge-new');
    edges.appendChild(line);
  }
  scene.appendChild(edges);

  const outerG = document.createElementNS(SVG_NS, 'g');
  for (let idx = 0; idx < n; idx += 1) {
    const p = positions[idx];
    const [stroke, fill] = IDENTITY_GRAPH_PALETTE[idx % IDENTITY_GRAPH_PALETTE.length];
    const entry = identities[idx];
    const label = identityGraphLabel(entry.namespace);
    const val = String(entry.value || '');
    const shortVal = val.length > 16 ? `${val.slice(0, 14)}…` : val;
    const key = identityStableKey(entry);
    const isNew = prevKeys.size > 0 && !prevKeys.has(key);

    const gOuter = document.createElementNS(SVG_NS, 'g');
    gOuter.setAttribute('transform', `translate(${p.x}, ${p.y})`);

    const gScale = document.createElementNS(SVG_NS, 'g');
    gScale.setAttribute('class', 'aep-ig-node-scale');
    if (isNew) gScale.classList.add('aep-ig-node-new');

    const rect = document.createElementNS(SVG_NS, 'rect');
    rect.setAttribute('class', isNew ? 'aep-ig-node-rect aep-ig-node-rect--new' : 'aep-ig-node-rect');
    rect.setAttribute('x', '-42');
    rect.setAttribute('y', '-19');
    rect.setAttribute('width', '84');
    rect.setAttribute('height', '38');
    rect.setAttribute('rx', '19');
    rect.setAttribute('fill', fill);
    rect.setAttribute('stroke', stroke);
    rect.setAttribute('stroke-width', '1.5');
    const t1 = document.createElementNS(SVG_NS, 'text');
    t1.setAttribute('text-anchor', 'middle');
    t1.setAttribute('y', '-1');
    t1.setAttribute('fill', '#f8fafc');
    t1.setAttribute('font-size', '10');
    t1.setAttribute('font-weight', '700');
    t1.textContent = label;
    const t2 = document.createElementNS(SVG_NS, 'text');
    t2.setAttribute('text-anchor', 'middle');
    t2.setAttribute('y', '12');
    t2.setAttribute('fill', 'rgba(248,250,252,0.78)');
    t2.setAttribute('font-size', '8');
    t2.textContent = shortVal;
    gScale.appendChild(rect);
    gScale.appendChild(t1);
    gScale.appendChild(t2);
    const title = document.createElementNS(SVG_NS, 'title');
    title.textContent = `${entry.namespace}: ${val}`;
    gScale.appendChild(title);
    gOuter.appendChild(gScale);
    outerG.appendChild(gOuter);
  }
  scene.appendChild(outerG);

  const hub = document.createElementNS(SVG_NS, 'g');
  hub.setAttribute('transform', `translate(${hubCx}, ${hubCy})`);

  const hubScale = document.createElementNS(SVG_NS, 'g');
  hubScale.setAttribute('class', 'aep-ig-hub-scale');

  const fo = document.createElementNS(SVG_NS, 'foreignObject');
  fo.setAttribute('x', '-40');
  fo.setAttribute('y', '-48');
  fo.setAttribute('width', '80');
  fo.setAttribute('height', '80');
  const wrap = document.createElementNS(XHTML_NS, 'div');
  wrap.setAttribute('xmlns', XHTML_NS);
  wrap.className = 'aep-ig-avatar-wrap';
  const img = document.createElementNS(XHTML_NS, 'img');
  img.setAttribute('src', avatarSrc);
  img.setAttribute('alt', '');
  wrap.appendChild(img);
  fo.appendChild(wrap);
  hubScale.appendChild(fo);

  hub.appendChild(hubScale);
  scene.appendChild(hub);

  if (n === 0) {
    const hint = document.createElementNS(SVG_NS, 'text');
    hint.setAttribute('x', String(hubCx));
    hint.setAttribute('y', String(hubCy + 72));
    hint.setAttribute('text-anchor', 'middle');
    hint.setAttribute('fill', 'rgba(255,255,255,0.45)');
    hint.setAttribute('font-size', '11');
    hint.textContent = 'Linked identifiers appear as you capture email, ECID, phone, …';
    scene.appendChild(hint);
  }

  if (n > 0 && updateDrawerPrevKeys) {
    lastIdentityGraphKeys = new Set(currentKeys);
  }

  if (!staticRender && n > 0) {
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        if (!root) return;
        root.querySelectorAll('.aep-ig-node-new').forEach((el, i) => {
          el.style.transitionDelay = `${Math.min(i, 14) * 0.05}s`;
          el.classList.add('aep-ig-node-in');
        });
        root.querySelectorAll('.aep-ig-edge-new').forEach((el, i) => {
          el.style.transitionDelay = `${0.04 + Math.min(i, 20) * 0.025}s`;
          el.classList.add('aep-ig-edge-in');
        });
        const hubEls = root.querySelectorAll('.aep-ig-hub-scale');
        if (prevKeys.size === 0 && n > 0) {
          hubEls.forEach((el) => el.classList.add('aep-ig-hub-in'));
        } else if (anyNewIdentity) {
          hubEls.forEach((el) => el.classList.add('aep-ig-hub-linked-new'));
        }
      });
    });
  }
}

function renderIdentityGraph(source) {
  if (!identityGraphSvg) return;
  renderIdentityGraphForTarget(identityGraphSvg, source, {
    staticRender: false,
    updateDrawerPrevKeys: true,
    hubCx: 160,
    hubCy: 160,
    sceneScale: identityGraphScale,
    querySelectorRoot: identityGraphSvg,
  });
}

function getProfileDrawerAudiencesHeadingRow() {
  if (!profileDrawerAudiences) return null;
  const prev = profileDrawerAudiences.previousElementSibling;
  return prev && prev.classList && prev.classList.contains('aep-profile-drawer-audiences-heading-row') ? prev : null;
}

function ensureProfileDrawerAudiencesHeadingRow() {
  if (!profileDrawerAudiences) return;
  const existing = getProfileDrawerAudiencesHeadingRow();
  if (existing) {
    if (!profileDrawerAudiencesModalBadge) {
      const b = existing.querySelector('.aep-profile-drawer-audiences-modal-badge');
      if (b) profileDrawerAudiencesModalBadge = b;
    }
    if (!profileDrawerAudiencesHeadingOpenBtn) {
      const t = existing.querySelector('.aep-profile-drawer-audiences-heading-open');
      if (t) profileDrawerAudiencesHeadingOpenBtn = t;
    }
    return;
  }
  const prev = profileDrawerAudiences.previousElementSibling;
  if (!prev || prev.tagName !== 'H2' || !prev.classList.contains('aep-profile-drawer-panel-heading')) return;

  const row = document.createElement('div');
  row.className = 'aep-profile-drawer-audiences-heading-row';

  const titleBtn = document.createElement('button');
  titleBtn.type = 'button';
  titleBtn.className =
    'aep-profile-drawer-panel-heading aep-profile-drawer-audiences-heading-open';
  if (prev.id) titleBtn.id = prev.id;
  titleBtn.setAttribute('aria-haspopup', 'dialog');
  titleBtn.setAttribute('aria-controls', 'aepProfileDrawerAudiencesDialog');
  titleBtn.title = 'Open full audiences list — current and exited (from last profile payload)';
  titleBtn.textContent = 'AUDIENCES';

  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'aep-profile-drawer-audiences-modal-badge';
  btn.id = 'profileDrawerAudiencesModalOpen';
  btn.setAttribute('aria-haspopup', 'dialog');
  btn.setAttribute('aria-controls', 'aepProfileDrawerAudiencesDialog');
  btn.setAttribute('aria-expanded', 'false');
  btn.title = 'Open full audiences list — current and exited (from last profile payload)';
  btn.textContent = '0';

  row.appendChild(titleBtn);
  row.appendChild(btn);
  prev.replaceWith(row);
  profileDrawerAudiencesModalBadge = btn;
  profileDrawerAudiencesHeadingOpenBtn = titleBtn;

  function openFromAudiencesHeading(e) {
    e.preventDefault();
    e.stopPropagation();
    openAudiencesModal();
  }
  titleBtn.addEventListener('click', openFromAudiencesHeading);
  btn.addEventListener('click', openFromAudiencesHeading);
}

function audienceSlicesFromPayload(audiences) {
  const current = audiences && Array.isArray(audiences.realized) ? audiences.realized : [];
  const exited = audiences && Array.isArray(audiences.exited) ? audiences.exited : [];
  return { current, exited };
}

function updateProfileDrawerAudiencesModalBadgeCount() {
  ensureProfileDrawerAudiencesHeadingRow();
  if (!profileDrawerAudiencesModalBadge) return;
  const aud = lastLookedUpProfile && lastLookedUpProfile.audiences;
  const { current, exited } = audienceSlicesFromPayload(aud);
  const n = current.length + exited.length;
  profileDrawerAudiencesModalBadge.textContent = String(n);
}

function ensureAudiencesModalDom() {
  ensureProfileDrawerThemeToggle();
  if (audiencesModalBackdrop && audiencesModalPanel) return;

  const backdrop = document.createElement('div');
  backdrop.id = 'aepProfileDrawerAudiencesBackdrop';
  backdrop.className = 'aep-profile-drawer-audiences-modal-backdrop';
  backdrop.hidden = true;
  backdrop.setAttribute('aria-hidden', 'true');

  const panel = document.createElement('div');
  panel.id = 'aepProfileDrawerAudiencesDialog';
  panel.className = 'aep-profile-drawer-audiences-modal-dialog';
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-modal', 'true');
  panel.setAttribute('aria-labelledby', 'aepProfileDrawerAudiencesTitle');
  panel.tabIndex = -1;

  const head = document.createElement('div');
  head.className = 'aep-profile-drawer-audiences-modal-head';
  const ttl = document.createElement('h2');
  ttl.id = 'aepProfileDrawerAudiencesTitle';
  ttl.className = 'aep-profile-drawer-audiences-modal-title';
  ttl.textContent = 'Audiences';
  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'aep-profile-drawer-audiences-modal-close';
  closeBtn.setAttribute('aria-label', 'Close audiences');
  closeBtn.textContent = '\u00d7';
  head.appendChild(ttl);
  head.appendChild(closeBtn);

  const summary = document.createElement('div');
  summary.className = 'aep-profile-drawer-audiences-modal-summary';
  summary.id = 'aepProfileDrawerAudiencesSummary';
  summary.setAttribute('aria-live', 'polite');

  const body = document.createElement('div');
  body.className = 'aep-profile-drawer-audiences-modal-body';
  body.setAttribute('role', 'region');
  body.setAttribute('aria-label', 'Audience membership lists');
  body.tabIndex = 0;

  panel.appendChild(head);
  panel.appendChild(summary);
  panel.appendChild(body);
  backdrop.appendChild(panel);
  document.body.appendChild(backdrop);

  audiencesModalBackdrop = backdrop;
  audiencesModalPanel = panel;
  audiencesModalClose = closeBtn;
  audiencesModalSummary = summary;
  audiencesModalBody = body;

  function onBackdropDown(e) {
    if (e.target === backdrop) closeAudiencesModal();
  }
  backdrop.addEventListener('mousedown', onBackdropDown);
  closeBtn.addEventListener('click', function () {
    closeAudiencesModal();
  });

  panel.addEventListener('keydown', function (e) {
    if (!audiencesModalOpen || e.key !== 'Tab') return;
    const list = [audiencesModalClose, audiencesModalBody].filter(function (el) {
      return el && !(el.disabled === true);
    });
    if (list.length < 2) return;
    const first = list[0];
    const last = list[list.length - 1];
    if (e.shiftKey) {
      if (document.activeElement === first) {
        e.preventDefault();
        last.focus();
      }
    } else if (document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  });
}

function renderAudiencesModalContent() {
  ensureAudiencesModalDom();
  if (!audiencesModalBody || !audiencesModalSummary) return;
  audiencesModalBody.innerHTML = '';

  if (!lastLookedUpProfile) {
    audiencesModalSummary.textContent = '';
    const p = document.createElement('p');
    p.className = 'aep-profile-drawer-audiences-modal-empty';
    p.textContent = 'No profile loaded yet. Look up a profile to see audience membership from the lab payload.';
    audiencesModalBody.appendChild(p);
    return;
  }

  appendPersonaSummaryDom(audiencesModalSummary);

  const aud = lastLookedUpProfile && lastLookedUpProfile.audiences;
  const { current, exited } = audienceSlicesFromPayload(aud);

  /** One column: section heading + scrollable list body (used inside two-column grid). */
  function appendAudiencesColumn(parent, titleText, list, opts) {
    const exitedSection = opts && opts.exitedSection;
    const col = document.createElement('div');
    col.className = 'aep-profile-drawer-audiences-modal-column';

    const wrap = document.createElement('section');
    wrap.className = 'aep-profile-drawer-audiences-modal-section';

    const h3 = document.createElement('h3');
    h3.className = 'aep-profile-drawer-audiences-modal-section-title';
    h3.id = exitedSection
      ? 'aepProfileDrawerAudiencesExitedHeading'
      : 'aepProfileDrawerAudiencesCurrentHeading';
    h3.textContent = titleText;
    wrap.setAttribute('aria-labelledby', h3.id);
    wrap.appendChild(h3);

    const columnBody = document.createElement('div');
    columnBody.className = 'aep-profile-drawer-audiences-modal-column-body';

    if (!list.length) {
      const empty = document.createElement('p');
      empty.className = 'aep-profile-drawer-audiences-modal-empty';
      empty.textContent = exitedSection
        ? 'No exited audience history in this payload.'
        : 'No current audience memberships in this payload.';
      columnBody.appendChild(empty);
    } else {
      const ul = document.createElement('ul');
      ul.className = 'aep-profile-drawer-audiences-modal-list';
      list.forEach((row) => {
        const li = document.createElement('li');
        li.className = exitedSection ? 'aep-profile-drawer-audiences-modal-li aep-profile-drawer-audiences-modal-li--exited' : 'aep-profile-drawer-audiences-modal-li';
        const name = row && row.name ? String(row.name) : 'Unnamed audience';
        const strong = document.createElement('strong');
        strong.className = 'aep-profile-drawer-audiences-modal-li-name';
        strong.textContent = name;
        li.appendChild(strong);
        const timeEl = document.createElement('span');
        timeEl.className = 'aep-profile-drawer-audiences-modal-li-meta';
        timeEl.textContent = formatEventTimelineDate(row && row.lastQualificationTime);
        li.appendChild(timeEl);
        ul.appendChild(li);
      });
      columnBody.appendChild(ul);
    }

    wrap.appendChild(columnBody);
    col.appendChild(wrap);
    parent.appendChild(col);
  }

  const columns = document.createElement('div');
  columns.className = 'aep-profile-drawer-audiences-modal-columns';
  audiencesModalBody.appendChild(columns);

  appendAudiencesColumn(columns, 'Current audiences', current, { exitedSection: false });
  appendAudiencesColumn(columns, 'Exited audiences', exited, { exitedSection: true });
}

function openAudiencesModal() {
  ensureAudiencesModalDom();
  if (!audiencesModalBackdrop || !audiencesModalPanel) return;
  closeProfileDrawerEventsStoryModal();
  closeIdentityGraphModal();

  audiencesModalLastFocus = /** @type {HTMLElement} */ (document.activeElement);
  renderAudiencesModalContent();

  audiencesModalBackdrop.hidden = false;
  audiencesModalBackdrop.setAttribute('aria-hidden', 'false');
  audiencesModalOpen = true;
  document.body.classList.add('aep-profile-drawer-audiences-modal-open');
  if (profileDrawerAudiencesModalBadge) profileDrawerAudiencesModalBadge.setAttribute('aria-expanded', 'true');

  window.setTimeout(function () {
    if (audiencesModalClose) audiencesModalClose.focus();
  }, 0);
}

function closeAudiencesModal() {
  if (!audiencesModalBackdrop) return;
  audiencesModalBackdrop.hidden = true;
  audiencesModalBackdrop.setAttribute('aria-hidden', 'true');
  audiencesModalOpen = false;
  document.body.classList.remove('aep-profile-drawer-audiences-modal-open');
  if (profileDrawerAudiencesModalBadge) profileDrawerAudiencesModalBadge.setAttribute('aria-expanded', 'false');
  const ret = audiencesModalLastFocus;
  audiencesModalLastFocus = null;
  if (ret && typeof ret.focus === 'function') {
    try {
      ret.focus();
    } catch {
      /* noop */
    }
  }
}

function getProfileDrawerIdentityGraphHeadEl() {
  if (!identityGraphSvg) return null;
  const col =
    identityGraphSvg.closest('.aep-profile-drawer-col--graph') ||
    identityGraphSvg.closest('[aria-label="Identity graph"]') ||
    identityGraphSvg.closest('.aep-profile-drawer-col');
  return col ? col.querySelector('.aep-profile-drawer-graph-head') : null;
}

function getProfileDrawerIdentityGraphHeadingRow() {
  const head = getProfileDrawerIdentityGraphHeadEl();
  return head && head.classList.contains('aep-profile-drawer-identity-graph-heading-row') ? head : null;
}

function updateProfileDrawerIdentityGraphModalBadgeCount() {
  ensureProfileDrawerIdentityGraphHeadingRow();
  if (!profileDrawerIdentityGraphModalBadge) return;
  const ids = lastLookedUpProfile && Array.isArray(lastLookedUpProfile.identities) ? lastLookedUpProfile.identities : [];
  const n = realIdentitiesForGraph(ids).length;
  profileDrawerIdentityGraphModalBadge.textContent = String(n);
}

function ensureProfileDrawerIdentityGraphHeadingRow() {
  if (!identityGraphSvg) return;
  if (getProfileDrawerIdentityGraphHeadingRow()) {
    const row = /** @type {HTMLElement} */ (getProfileDrawerIdentityGraphHeadingRow());
    if (!profileDrawerIdentityGraphModalBadge) {
      const b = row.querySelector('.aep-profile-drawer-identity-graph-modal-badge');
      if (b) profileDrawerIdentityGraphModalBadge = /** @type {HTMLButtonElement} */ (b);
    }
    if (!profileDrawerIdentityGraphHeadingOpenBtn) {
      const t = row.querySelector('.aep-profile-drawer-identity-graph-heading-open');
      if (t) profileDrawerIdentityGraphHeadingOpenBtn = /** @type {HTMLButtonElement} */ (t);
    }
    return;
  }
  const head = getProfileDrawerIdentityGraphHeadEl();
  if (!head) return;
  const h2 = head.querySelector('h2.aep-profile-drawer-panel-heading');
  const zoomWrap = head.querySelector('.aep-profile-drawer-graph-zoom');
  if (!h2 || !zoomWrap) return;

  head.classList.add('aep-profile-drawer-identity-graph-heading-row');

  const titleBtn = document.createElement('button');
  titleBtn.type = 'button';
  titleBtn.className =
    'aep-profile-drawer-panel-heading aep-profile-drawer-identity-graph-heading-open';
  if (h2.id) titleBtn.id = h2.id;
  titleBtn.setAttribute('aria-haspopup', 'dialog');
  titleBtn.setAttribute('aria-controls', 'aepProfileDrawerIdentityGraphDialog');
  titleBtn.title = 'Open identity graph — linked identifiers over time (approximate from experience events)';
  titleBtn.textContent = (h2.textContent || 'IDENTITY GRAPH').trim() || 'IDENTITY GRAPH';

  const badge = document.createElement('button');
  badge.type = 'button';
  badge.className =
    'aep-profile-drawer-identity-graph-modal-badge aep-profile-drawer-events-story-badge';
  badge.id = 'profileDrawerIdentityGraphModalOpen';
  badge.setAttribute('aria-haspopup', 'dialog');
  badge.setAttribute('aria-controls', 'aepProfileDrawerIdentityGraphDialog');
  badge.setAttribute('aria-expanded', 'false');
  badge.title = 'Open expanded identity graph';
  badge.textContent = '0';

  const actions = document.createElement('div');
  actions.className = 'aep-profile-drawer-identity-graph-head-actions';
  actions.appendChild(badge);
  actions.appendChild(zoomWrap);

  h2.replaceWith(titleBtn);
  head.appendChild(actions);

  profileDrawerIdentityGraphHeadingOpenBtn = titleBtn;
  profileDrawerIdentityGraphModalBadge = badge;

  function openFromIdentityHeading(e) {
    e.preventDefault();
    e.stopPropagation();
    openIdentityGraphModal();
  }
  titleBtn.addEventListener('click', openFromIdentityHeading);
  badge.addEventListener('click', openFromIdentityHeading);

  updateProfileDrawerIdentityGraphModalBadgeCount();
}

function ensureIdentityGraphModalDom() {
  ensureProfileDrawerThemeToggle();
  if (identityGraphModalBackdrop && identityGraphModalPanel) return;

  const backdrop = document.createElement('div');
  backdrop.id = 'aepProfileDrawerIdentityGraphBackdrop';
  backdrop.className = 'aep-profile-drawer-identity-graph-modal-backdrop';
  backdrop.hidden = true;
  backdrop.setAttribute('aria-hidden', 'true');

  const panel = document.createElement('div');
  panel.id = 'aepProfileDrawerIdentityGraphDialog';
  panel.className = 'aep-profile-drawer-identity-graph-modal-dialog';
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-modal', 'true');
  panel.setAttribute('aria-labelledby', 'aepProfileDrawerIdentityGraphTitle');
  panel.tabIndex = -1;

  const head = document.createElement('div');
  head.className = 'aep-profile-drawer-identity-graph-modal-head';
  const ttl = document.createElement('h2');
  ttl.id = 'aepProfileDrawerIdentityGraphTitle';
  ttl.className = 'aep-profile-drawer-identity-graph-modal-title';
  ttl.textContent = 'Identity graph';
  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'aep-profile-drawer-identity-graph-modal-close';
  closeBtn.setAttribute('aria-label', 'Close identity graph');
  closeBtn.textContent = '\u00d7';
  head.appendChild(ttl);
  head.appendChild(closeBtn);

  const summary = document.createElement('div');
  summary.className = 'aep-profile-drawer-identity-graph-modal-summary';
  summary.id = 'aepProfileDrawerIdentityGraphSummary';
  summary.setAttribute('aria-live', 'polite');

  const graphWrap = document.createElement('div');
  graphWrap.className = 'aep-profile-drawer-identity-graph-modal-graph-wrap';
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('class', 'aep-profile-drawer-graph-svg aep-profile-drawer-identity-graph-modal-svg');
  svg.id = 'identityGraphModalSvg';
  svg.setAttribute('viewBox', '0 0 320 320');
  svg.setAttribute('preserveAspectRatio', 'xMidYMid meet');
  svg.setAttribute('aria-hidden', 'true');
  graphWrap.appendChild(svg);

  const controls = document.createElement('div');
  controls.className = 'aep-profile-drawer-identity-graph-modal-controls';

  const sliderLabel = document.createElement('label');
  sliderLabel.className = 'aep-profile-drawer-identity-graph-modal-slider-label';
  sliderLabel.setAttribute('for', 'aepIdentityGraphModalSlider');
  sliderLabel.textContent = 'How identities built';

  const sliderRow = document.createElement('div');
  sliderRow.className = 'aep-profile-drawer-identity-graph-modal-slider-row';
  const slider = document.createElement('input');
  slider.type = 'range';
  slider.id = 'aepIdentityGraphModalSlider';
  slider.className = 'aep-profile-drawer-identity-graph-modal-slider';
  slider.setAttribute('aria-label', 'Scrub time to show linked identifiers as of that moment');
  sliderRow.appendChild(slider);

  const timeLabel = document.createElement('div');
  timeLabel.className = 'aep-profile-drawer-identity-graph-modal-time-label';
  timeLabel.setAttribute('aria-live', 'polite');

  const readout = document.createElement('p');
  readout.className = 'aep-profile-drawer-identity-graph-modal-readout';
  readout.setAttribute('aria-live', 'polite');

  const diff = document.createElement('p');
  diff.className = 'aep-profile-drawer-identity-graph-modal-diff';
  diff.setAttribute('aria-live', 'polite');

  controls.appendChild(sliderLabel);
  controls.appendChild(sliderRow);
  controls.appendChild(timeLabel);
  controls.appendChild(readout);
  controls.appendChild(diff);

  panel.appendChild(head);
  panel.appendChild(summary);
  panel.appendChild(graphWrap);
  panel.appendChild(controls);
  backdrop.appendChild(panel);
  document.body.appendChild(backdrop);

  identityGraphModalBackdrop = backdrop;
  identityGraphModalPanel = panel;
  identityGraphModalClose = closeBtn;
  identityGraphModalSummary = summary;
  identityGraphModalGraphWrap = graphWrap;
  identityGraphModalSvg = svg;
  identityGraphModalSlider = slider;
  identityGraphModalTimeLabel = timeLabel;
  identityGraphModalReadout = readout;
  identityGraphModalDiff = diff;

  function onBackdropDown(e) {
    if (e.target === backdrop) closeIdentityGraphModal();
  }
  backdrop.addEventListener('mousedown', onBackdropDown);
  closeBtn.addEventListener('click', function () {
    closeIdentityGraphModal();
  });

  slider.addEventListener('input', function () {
    const v = parseInt(String(slider.value), 10);
    renderIdentityGraphModalAt(v);
  });

  panel.addEventListener('keydown', function (e) {
    if (!identityGraphModalOpen || e.key !== 'Tab') return;
    const focusables = [identityGraphModalClose, identityGraphModalSlider].filter(function (el) {
      return el && !(el.disabled === true);
    });
    if (focusables.length < 2) return;
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    if (e.shiftKey) {
      if (document.activeElement === first) {
        e.preventDefault();
        last.focus();
      }
    } else if (document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  });
}

function renderIdentityGraphModalAt(ms) {
  if (!identityGraphModalSvg || !lastLookedUpProfile || !identityGraphModalTimelineModel) return;
  const m = identityGraphModalTimelineModel;
  const t = Math.min(m.timelineMaxMs, Math.max(m.timelineMinMs, Number(ms) || 0));
  const prevT = identityGraphModalLegendPrevMs;

  const vis = identityGraphVisibleIdentitiesAtMs(m, t);
  const subset = { ...lastLookedUpProfile, identities: vis };
  renderIdentityGraphForTarget(identityGraphModalSvg, subset, {
    staticRender: true,
    updateDrawerPrevKeys: false,
    hubCx: 160,
    hubCy: 160,
    sceneScale: 1,
    querySelectorRoot: identityGraphModalSvg,
  });

  if (identityGraphModalTimeLabel) {
    identityGraphModalTimeLabel.textContent = `As of ${formatIdentityGraphModalAsOf(t)}`;
  }
  if (identityGraphModalReadout) {
    identityGraphModalReadout.textContent =
      vis.length === 0
        ? 'No linked identifiers visible at this moment (try moving the slider toward the present).'
        : `Visible identifiers: ${vis
            .map((e) => {
              const lab = identityGraphLabel(e.namespace);
              const v0 = String(e.value || '');
              const short = v0.length > 36 ? `${v0.slice(0, 34)}…` : v0;
              return `${lab} ${short}`;
            })
            .join(' · ')}.`;
  }
  if (identityGraphModalDiff) {
    if (prevT != null && Math.abs(prevT - t) > 0.5) {
      const prevVis = identityGraphVisibleIdentitiesAtMs(m, prevT);
      const prevK = new Set(prevVis.map((e) => identityStableKey(e)));
      const curK = new Set(vis.map((e) => identityStableKey(e)));
      const added = vis.filter((e) => !prevK.has(identityStableKey(e)));
      const removed = prevVis.filter((e) => !curK.has(identityStableKey(e)));
      const parts = [];
      if (added.length) {
        parts.push(`Added vs previous: ${added.map((e) => identityGraphLabel(e.namespace)).join(', ')}.`);
      }
      if (removed.length) {
        parts.push(`Hidden vs previous: ${removed.map((e) => identityGraphLabel(e.namespace)).join(', ')}.`);
      }
      identityGraphModalDiff.textContent =
        parts.join(' ') || 'Same visible identifiers as the previous slider position.';
    } else {
      identityGraphModalDiff.textContent = '';
    }
  }

  identityGraphModalLegendPrevMs = t;
  identityGraphModalLastSliderMs = t;
}

function openIdentityGraphModal() {
  ensureIdentityGraphModalDom();
  if (!identityGraphModalBackdrop || !identityGraphModalPanel) return;
  closeProfileDrawerEventsStoryModal();
  closeAudiencesModal();

  identityGraphModalLastFocus = /** @type {HTMLElement} */ (document.activeElement);
  identityGraphModalLegendPrevMs = null;

  const evList =
    lastLookedUpProfile &&
    Array.isArray(lastLookedUpProfile.eventsStory) &&
    lastLookedUpProfile.eventsStory.length > 0
      ? lastLookedUpProfile.eventsStory
      : lastLookedUpProfile && Array.isArray(lastLookedUpProfile.events)
        ? lastLookedUpProfile.events
        : [];
  identityGraphModalTimelineModel = buildIdentityTimelineModel(lastLookedUpProfile, evList);

  appendPersonaSummaryDom(identityGraphModalSummary);

  const span = identityGraphModalTimelineModel.timelineMaxMs - identityGraphModalTimelineModel.timelineMinMs;
  const step = Math.max(1, Math.round(span / 800));
  if (identityGraphModalSlider) {
    identityGraphModalSlider.min = String(Math.round(identityGraphModalTimelineModel.timelineMinMs));
    identityGraphModalSlider.max = String(Math.round(identityGraphModalTimelineModel.timelineMaxMs));
    identityGraphModalSlider.step = String(step);
    identityGraphModalSlider.value = String(Math.round(identityGraphModalTimelineModel.timelineMaxMs));
  }

  renderIdentityGraphModalAt(identityGraphModalTimelineModel.timelineMaxMs);

  identityGraphModalBackdrop.hidden = false;
  identityGraphModalBackdrop.setAttribute('aria-hidden', 'false');
  identityGraphModalOpen = true;
  document.body.classList.add('aep-profile-drawer-identity-graph-modal-open');
  if (profileDrawerIdentityGraphModalBadge) {
    profileDrawerIdentityGraphModalBadge.setAttribute('aria-expanded', 'true');
  }

  window.setTimeout(function () {
    if (identityGraphModalClose) identityGraphModalClose.focus();
  }, 0);
}

function closeIdentityGraphModal() {
  if (!identityGraphModalBackdrop) return;
  identityGraphModalBackdrop.hidden = true;
  identityGraphModalBackdrop.setAttribute('aria-hidden', 'true');
  identityGraphModalOpen = false;
  identityGraphModalTimelineModel = null;
  identityGraphModalLegendPrevMs = null;
  identityGraphModalLastSliderMs = null;
  document.body.classList.remove('aep-profile-drawer-identity-graph-modal-open');
  if (profileDrawerIdentityGraphModalBadge) {
    profileDrawerIdentityGraphModalBadge.setAttribute('aria-expanded', 'false');
  }
  const ret = identityGraphModalLastFocus;
  identityGraphModalLastFocus = null;
  if (ret && typeof ret.focus === 'function') {
    try {
      ret.focus();
    } catch {
      /* noop */
    }
  }
}

function renderAudienceList(audiences) {
  if (!profileDrawerAudiences) return;
  ensureProfileDrawerAudiencesHeadingRow();
  profileDrawerAudiences.innerHTML = '';
  const { current, exited } = audienceSlicesFromPayload(audiences);

  updateProfileDrawerAudiencesModalBadgeCount();

  if (current.length === 0 && exited.length === 0) {
    const li = document.createElement('li');
    li.textContent = 'No audience membership found';
    profileDrawerAudiences.appendChild(li);
    return;
  }

  current.slice(0, 4).forEach((row) => {
    const li = document.createElement('li');
    li.textContent = row && row.name ? String(row.name) : 'Unnamed audience';
    profileDrawerAudiences.appendChild(li);
  });

  exited.slice(0, 2).forEach((row) => {
    const li = document.createElement('li');
    li.className = 'aep-profile-drawer-audience-exited';
    const label = row && row.name ? String(row.name) : 'Unnamed audience';
    li.textContent = `${label} (exited)`;
    profileDrawerAudiences.appendChild(li);
  });
}

async function fetchAudienceMembership(email, namespaceOverride) {
  if (!email) return null;
  const ns =
    namespaceOverride != null && String(namespaceOverride).trim()
      ? String(namespaceOverride).trim().toLowerCase()
      : getNamespaceForDrawer(email);
  const res = await fetch(
      '/api/profile/audiences?identifier=' +
        encodeURIComponent(email) +
        '&namespace=' +
        encodeURIComponent(ns) +
        getSandboxParam(),
      { cache: 'no-store' },
    );
  if (!res.ok) throw new Error('Audience lookup failed (HTTP ' + res.status + ')');
  const data = await res.json();
  if (!data || (!Array.isArray(data.realized) && !Array.isArray(data.exited))) {
    throw new Error('Audience lookup returned an invalid membership list');
  }
  return data;
}

function audienceMembershipSignature(audiences) {
  const { current, exited } = audienceSlicesFromPayload(audiences);
  const ids = rows => rows.map(row => [row && row.segmentId, row && row.name, row && row.lastQualificationTime].join('~'));
  return JSON.stringify([ids(current), ids(exited)]);
}

/** Refresh audience membership for the loaded identity; failures retain the last successful list. */
function refreshDrawerAudiencesForIdentity(identifier, namespaceOverride) {
  const id = String(identifier || '').trim();
  if (!id || !isCurrentDrawerContext(profileContextVersion)) return Promise.resolve(false);
  const ns = namespaceOverride ? String(namespaceOverride).trim().toLowerCase() : getNamespaceForDrawer(id);
  if (!canRefreshDrawerIdentity(id, ns)) return Promise.resolve(false);
  const key = [profileContextVersion, id, ns, getSandboxParam()].join('|');
  if (audiencesRefreshInFlight && audiencesRefreshInFlight.key === key) return audiencesRefreshInFlight.promise;
  audiencesLastRefreshAt = Date.now();
  const version = profileContextVersion;
  const operation = { key, promise: null };
  operation.promise = fetchAudienceMembership(id, ns)
    .then(audiences => {
      if (!isCurrentDrawerContext(version)) return;
      setDrawerRefreshError('Audiences', null);
      const previous = lastLookedUpProfile && lastLookedUpProfile.audiences;
      if (audienceMembershipSignature(previous) === audienceMembershipSignature(audiences)) return;
      patchLastProfileOrUpdate({ audiences });
      if (audiencesModalOpen) renderAudiencesModalContent();
    })
    .catch(error => {
      if (!isCurrentDrawerContext(version)) return false;
      setDrawerRefreshError('Audiences', error);
      labLog('warn', 'audience refresh failed; retaining last successful membership', { message: error.message });
      return false;
    })
    .finally(() => { if (audiencesRefreshInFlight === operation) audiencesRefreshInFlight = null; });
  audiencesRefreshInFlight = operation;
  return operation.promise;
}

function normalizeEventName(name) {
  const raw = String(name || '').trim();
  if (!raw) return 'Experience Event';
  if (!raw.includes('.') && !raw.includes('_')) return raw;
  return raw
    .replace(/[._]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

/** Lowercase path with underscores as dots (matches `aepProfileDrawerMessageChannelKind`). */
function aepDrawerNormalizeEventRowPath(path) {
  return String(path || '')
    .toLowerCase()
    .replace(/_/g, '.');
}

/** Head blob from eventType + eventName for coarse XDM matching. */
function aepDrawerEventHeadTypeBlob(ev) {
  const a = String((ev && ev.eventType) || '').trim();
  const b = String((ev && ev.eventName) || '').trim();
  return `${a} ${b}`.toLowerCase().replace(/\s+/g, '');
}

/** True when this is an Adobe Experience Event web page view (XDM event type / name variants). */
function isAdobeWebPageViewExperienceEvent(ev) {
  const blob = aepDrawerEventHeadTypeBlob(ev);
  if (!blob) return false;
  if (blob.includes('webpagedetails') && blob.includes('pageview')) return true;
  return /web\.webpagedetails\.pageviews/i.test(
    `${String((ev && ev.eventType) || '').trim()} ${String((ev && ev.eventName) || '').trim()}`,
  );
}

/** True for Brand Concierge `web.interaction` experience events. */
function isWebInteractionExperienceEvent(ev) {
  const blob = aepDrawerEventHeadTypeBlob(ev);
  return blob.includes('web.interaction') || blob.includes('webinteraction');
}

/**
 * User / Assistant label from `conversation` prompt/response (legacy brandConcierge fallback).
 * @param {unknown[] | undefined} rows
 * @returns {'User'|'Assistant'|'System'|''}
 */
function deriveConversationActorLabelFromRows(rows) {
  if (!Array.isArray(rows)) return '';
  let hasConversation = false;
  let hasTurnId = false;
  let hasResponse = false;
  let hasPrompt = false;
  for (const r of rows) {
    const p = aepDrawerNormalizeEventRowPath(r.path);
    if (!p.includes('conversation')) continue;
    hasConversation = true;
    if (p.includes('turnid')) hasTurnId = true;
    if (p.includes('.response')) hasResponse = true;
    if (p.includes('.prompt')) hasPrompt = true;
  }
  if (!hasConversation) return '';
  if (hasResponse) return 'Assistant';
  if (hasPrompt) return 'User';
  if (!hasTurnId) return 'System';
  return '';
}

/** @deprecated Legacy `_demoemea.brandConcierge` events only. */
function deriveBrandConciergeActorLabelFromRows(rows) {
  if (!Array.isArray(rows)) return '';
  let interactionType = '';
  for (const r of rows) {
    const p = aepDrawerNormalizeEventRowPath(r.path);
    if (!p.includes('brandconcierge')) continue;
    if (p.endsWith('.actortype')) {
      const actor = String(r.value || '').trim().toLowerCase();
      if (actor === 'user') return 'User';
      if (actor === 'assistant') return 'Assistant';
      if (actor === 'system') return 'System';
    }
    if (p.endsWith('.interactiontype')) {
      interactionType = String(r.value || '').trim().toLowerCase();
    }
  }
  if (
    interactionType === 'usermessage' ||
    interactionType === 'recommendationclicked' ||
    interactionType === 'meetingbooked'
  ) {
    return 'User';
  }
  if (interactionType === 'assistantresponse' || interactionType === 'recommendationpresented') {
    return 'Assistant';
  }
  if (interactionType === 'conversationstart') return 'System';
  return '';
}

function deriveWebInteractionActorLabelFromRows(rows) {
  return deriveConversationActorLabelFromRows(rows) || deriveBrandConciergeActorLabelFromRows(rows);
}

function aepDrawerTrimEventTitleSnippet(s, maxLen) {
  const t = String(s || '').trim();
  if (!t) return '';
  const m = typeof maxLen === 'number' && maxLen > 8 ? maxLen : 96;
  return t.length <= m ? t : `${t.slice(0, m - 1)}\u2026`;
}

/**
 * First non-empty page label from flattened event rows (name / pageName / URL).
 * @param {unknown[] | undefined} rows
 */
function deriveWebPageviewTitleSnippetFromRows(rows) {
  if (!Array.isArray(rows)) return '';
  /** @type {{ rank: number, value: string }[]} */
  const found = [];
  for (const r of rows) {
    if (!r || typeof r !== 'object') continue;
    const p = aepDrawerNormalizeEventRowPath(r.path);
    if (!p.includes('webpagedetails')) continue;
    const v = String(r.value == null ? '' : r.value).trim();
    if (!v) continue;
    if (p.endsWith('.name') || p.endsWith('.pagename')) {
      found.push({ rank: 0, value: v });
    } else if (p.includes('pagename')) {
      found.push({ rank: 1, value: v });
    } else if (p.endsWith('.url') || p.endsWith('.uri')) {
      found.push({ rank: 2, value: v });
    }
  }
  found.sort((a, b) => a.rank - b.rank || 0);
  const pick = found[0];
  if (!pick) return '';
  let out = pick.value;
  if (pick.rank >= 2 && /^https?:\/\//i.test(out)) {
    try {
      const u = new URL(out);
      const path = u.pathname && u.pathname !== '/' ? u.pathname : '';
      out = `${u.hostname || ''}${path}` || out;
    } catch {
      /* keep full URL string */
    }
  }
  return aepDrawerTrimEventTitleSnippet(out, 88);
}

/** Fallback page titles when only a slug is stored on the event. */
const ARMCOM_PAGE_ID_LABELS = {
  home: 'Home',
  'cloud-ai-hub': 'Cloud AI Hub',
  'data-center-ai': 'Data Center AI',
  developer: 'Developer Portal',
  subscribe: 'Subscribe',
  'agi-cpu-brief': 'AGI CPU Technical Brief',
  newsroom: 'Newsroom',
  'blog-future-computing': 'The Future of Computing',
  'neoverse-n2': 'Arm Neoverse N2',
  'email-nurture': 'Marketo Email Nurture',
  'account-engagement': 'Account Engagement',
};

function isArmcomExperienceEvent(ev) {
  const blob = aepDrawerEventHeadTypeBlob(ev);
  if (blob.includes('armcom')) return true;
  const rows = ev && ev.rows;
  if (!Array.isArray(rows)) return false;
  for (const r of rows) {
    const p = aepDrawerNormalizeEventRowPath(r.path);
    if (p.includes('b2bcontent') || (p.includes('public') && (p.endsWith('.siteid') || p.endsWith('.pagename')))) {
      const v = String(r.value || '').trim().toLowerCase();
      if (v.includes('arm.com') || v === 'cloud-ai' || v === 'developer') return true;
    }
  }
  return false;
}

function deriveArmcomRowValueFromRows(rows, suffixes) {
  if (!Array.isArray(rows)) return '';
  const want = Array.isArray(suffixes) ? suffixes : [suffixes];
  /** @type {{ rank: number, value: string }[]} */
  const found = [];
  for (const r of rows) {
    if (!r || typeof r !== 'object') continue;
    const p = aepDrawerNormalizeEventRowPath(r.path);
    const v = String(r.value == null ? '' : r.value).trim();
    if (!v) continue;
    for (let i = 0; i < want.length; i++) {
      const suf = want[i];
      if (p.endsWith(suf) || p.includes(suf)) {
        found.push({ rank: i, value: v });
        break;
      }
    }
  }
  found.sort((a, b) => a.rank - b.rank || 0);
  return found[0] ? found[0].value : '';
}

function deriveArmcomSiteIdFromRows(rows) {
  return deriveArmcomRowValueFromRows(rows, ['.siteid', '.site_id']);
}

function deriveArmcomDisplayLabelFromRows(rows) {
  return deriveArmcomRowValueFromRows(rows, ['.displaylabel', '.display_label']);
}

function deriveArmcomPageTitleFromRows(rows) {
  const display = deriveArmcomDisplayLabelFromRows(rows);
  if (display && display.includes('\u2014')) {
    const parts = display.split('\u2014');
    const tail = parts.slice(1).join('\u2014').trim();
    if (tail) return tail;
  }
  const pageTitle = deriveArmcomRowValueFromRows(rows, ['.pagetitle', '.page_title']);
  if (pageTitle) return pageTitle;
  const label = deriveArmcomRowValueFromRows(rows, ['.label']);
  if (label) return label;
  const pageName = deriveArmcomRowValueFromRows(rows, ['.pagename', '.page_name']);
  if (pageName && ARMCOM_PAGE_ID_LABELS[pageName]) return ARMCOM_PAGE_ID_LABELS[pageName];
  const webName = deriveWebPageviewTitleSnippetFromRows(rows);
  if (webName && !/aep profile viewer|arm \(demo\)/i.test(webName)) return webName;
  if (pageName) return pageName.replace(/-/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
  return '';
}

function formatArmcomSitePageTitle(siteId, pageTitle) {
  const site = String(siteId || 'arm.com').trim() || 'arm.com';
  const page = aepDrawerTrimEventTitleSnippet(String(pageTitle || 'Page').trim() || 'Page', 72);
  return `${site} \u2014 ${page}`;
}

function armcomEventActionLabel(eventTypeRaw) {
  const et = String(eventTypeRaw || '').toLowerCase();
  if (et.includes('page.view')) return 'Page view';
  if (et.includes('content.clicked')) return 'Click';
  if (et.includes('content.interest')) return 'Interest';
  if (et.includes('product.view')) return 'Product view';
  if (et.includes('lead.capture')) return 'Lead capture';
  if (et.includes('email.clicked')) return 'Email click';
  if (et.includes('email.open')) return 'Email open';
  if (et.includes('paidsocial')) return 'Paid social';
  if (et.includes('identity.stitch')) return 'Identity stitch';
  return 'Interaction';
}

function formatArmcomExperienceEventTitle(ev) {
  const rows = ev && ev.rows;
  const display = deriveArmcomDisplayLabelFromRows(rows);
  if (display) return aepDrawerTrimEventTitleSnippet(display, 96);
  const siteId = deriveArmcomSiteIdFromRows(rows) || 'arm.com';
  const pageTitle = deriveArmcomPageTitleFromRows(rows);
  if (pageTitle) return formatArmcomSitePageTitle(siteId, pageTitle);
  const et = String((ev && ev.eventType) || (ev && ev.eventName) || '').trim();
  if (et.startsWith('armcom.')) {
    return formatArmcomSitePageTitle(siteId, armcomEventActionLabel(et));
  }
  return normalizeEventName(et);
}

/** Generic Web SDK / lab shell pageviews that duplicate armcom.page.view in the same session. */
function isArmcomShellNoiseWebPageview(ev) {
  if (!isAdobeWebPageViewExperienceEvent(ev)) return false;
  // Arm journey rows on a pageview are the canonical event — not disposable shell noise.
  if (isArmcomExperienceEvent(ev)) return false;
  const snippet = deriveWebPageviewTitleSnippetFromRows(ev && ev.rows);
  const blob = `${snippet} ${journeyInferenceBlob(ev)}`.toLowerCase();
  return (
    /aep profile viewer|arm \(demo\)|armcom-demo|profile-viewer\/armcom|aep lab demo|arm demo/i.test(blob) ||
    (!blob.includes('demos/armcom') && !blob.includes('arm.com') && /profile-viewer/.test(blob))
  );
}

/** Drop redundant shell Web Pageview rows when a richer armcom event exists nearby. */
function dedupeArmcomShellNoiseFromDrawerEvents(events) {
  if (!Array.isArray(events) || events.length < 2) return events;
  const hasArmcom = events.some(isArmcomExperienceEvent);
  if (!hasArmcom) return events;
  const windowMs = 120000;
  const filtered = events.filter((ev) => {
    if (!isArmcomShellNoiseWebPageview(ev)) return true;
    const ts = eventTimestampMsForDrawer(ev);
    // Keep shell rows when timestamp is missing — cannot safely pair with a nearby armcom twin.
    if (ts == null) return true;
    return !events.some((other) => {
      if (other === ev || !isArmcomExperienceEvent(other)) return false;
      // Only dedupe against non-shell armcom events (e.g. armcom.page.view), not each other.
      if (isArmcomShellNoiseWebPageview(other)) return false;
      const ots = eventTimestampMsForDrawer(other);
      if (ots == null) return false;
      return Math.abs(ots - ts) <= windowMs;
    });
  });
  if (filtered.length === 0 && events.length > 0) {
    const canonical = events.filter((ev) => isArmcomExperienceEvent(ev) && !isArmcomShellNoiseWebPageview(ev));
    if (canonical.length) return canonical;
    const anyArmcom = events.filter(isArmcomExperienceEvent);
    if (anyArmcom.length) return anyArmcom;
    return events.slice(0, 5);
  }
  return filtered;
}

function filterDrawerEventsForTimeline(events) {
  const raw = Array.isArray(events) ? events : [];
  const filtered = dedupeArmcomShellNoiseFromDrawerEvents(filterRecentApplicationLoginForDrawer(raw));
  // Never return an empty timeline when the API returned events — dedupe is display-only.
  if (filtered.length === 0 && raw.length > 0) return raw;
  return filtered;
}

/** Visible drawer events — filter raw API list once for panel + journey seed (load/poll paths). */
function visibleDrawerEventsForPanel(events, maxCount) {
  const cap = typeof maxCount === 'number' && Number.isFinite(maxCount) ? Math.max(0, maxCount) : 5;
  return filterDrawerEventsForTimeline(Array.isArray(events) ? events : []).slice(0, cap);
}

/**
 * Human-readable primary label for an experience event (drawer list + journey cards).
 * Web page views: `Web Pageview — <page name>` with en dash; otherwise {@link normalizeEventName}.
 * @param {Record<string, unknown> | null | undefined} ev
 */
function drawerEventTitleFallback(ev) {
  const et = String((ev && ev.eventType) || (ev && ev.eventName) || '').trim();
  if (et.startsWith('armcom.')) {
    return formatArmcomSitePageTitle('arm.com', armcomEventActionLabel(et));
  }
  if (isAdobeWebPageViewExperienceEvent(ev)) return 'Web Pageview';
  if (et) return normalizeEventName(et);
  return 'Experience Event';
}

function formatExperienceEventDisplayTitle(ev) {
  try {
    const eventType = String(ev?.eventType || ev?.eventName || '').trim().toLowerCase();
    const kind = drawerAttribution()?.kind?.(ev);
    if (kind) {
      const card = drawerAttribution()?.contentCard?.(ev);
      if (kind === 'send') return 'Proposition delivery';
      if (kind === 'display') return card ? 'Content Card viewed' : 'Proposition viewed';
      if (kind === 'interact' && (card || !ev.eventName ||
          String(ev.eventName).trim().toLowerCase() === eventType)) {
        return card ? 'Content Card clicked' : 'Proposition clicked';
      }
      if (kind === 'dismiss') return card ? 'Content Card dismissed' : 'Proposition dismissed';
    }
    if (eventType === 'pushtracking.applicationopened') return 'Web Push Received & Opened';
    if (eventType === 'message.feedback' && aepProfileDrawerMessageChannelKind(ev) === 'web-push') {
      return 'Web Push Delivery Feedback';
    }
    if (isArmcomExperienceEvent(ev)) {
      const armcomTitle = formatArmcomExperienceEventTitle(ev);
      if (armcomTitle && String(armcomTitle).trim()) return armcomTitle;
      return drawerEventTitleFallback(ev);
    }
    if (isAdobeWebPageViewExperienceEvent(ev)) {
      const snippet = deriveWebPageviewTitleSnippetFromRows(ev && ev.rows);
      if (snippet) {
        return `Web Pageview \u2014 ${snippet}`;
      }
      return 'Web Pageview';
    }
    const base = normalizeEventName((ev && ev.eventName) || (ev && ev.eventType));
    if (isWebInteractionExperienceEvent(ev)) {
      const actor = deriveWebInteractionActorLabelFromRows(ev && ev.rows);
      if (actor === 'User' || actor === 'Assistant') {
        return `${base} - ${actor}`;
      }
    }
    if (base && String(base).trim()) return base;
    return drawerEventTitleFallback(ev);
  } catch (err) {
    if (typeof console !== 'undefined' && typeof console.warn === 'function') {
      console.warn('[aep-profile-drawer] formatExperienceEventDisplayTitle failed', err);
    }
    return drawerEventTitleFallback(ev);
  }
}

function formatEventTimelineDate(value) {
  const ts = typeof value === 'number' ? value : Number(value);
  const d = Number.isFinite(ts) ? new Date(ts) : new Date(value);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('en-GB', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
}

/** Inline SVG snippets for timeline thumbs (hospitality / hotel journey lab). */
const AEP_EVENT_THUMB_SVG = {
  mailCheck:
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="24" height="24" aria-hidden="true"><path d="M22 13V6a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2v12c0 1.1.9 2 2 2h9" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/><path d="m22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/><path d="m16 19 2 2 4-4" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  hotelSearch:
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="24" height="24" aria-hidden="true"><circle cx="11" cy="11" r="8" fill="none" stroke="currentColor" stroke-width="2"/><path d="m21 21-4.35-4.35" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
  hotelAvailability:
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="24" height="24" aria-hidden="true"><rect x="3" y="4" width="18" height="18" rx="2" ry="2" fill="none" stroke="currentColor" stroke-width="2"/><path d="M16 2v4M8 2v4M3 10h18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><circle cx="8" cy="15" r="1" fill="currentColor"/><circle cx="12" cy="15" r="1" fill="currentColor"/><circle cx="16" cy="15" r="1" fill="currentColor"/></svg>',
  hotelRoom:
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="24" height="24" aria-hidden="true"><path d="M3 7v11M3 7a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v11M3 15h18M7 7V5a2 2 0 0 1 2-2h6a2 2 0 0 1 2 2v2" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  hotelCheckout:
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="24" height="24" aria-hidden="true"><circle cx="9" cy="21" r="1" fill="currentColor"/><circle cx="20" cy="21" r="1" fill="currentColor"/><path d="M1 1h4l2.68 13.39a2 2 0 0 0 2 1.61h9.72a2 2 0 0 0 2-1.61L23 6H6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  hotelPayment:
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="24" height="24" aria-hidden="true"><rect x="2" y="5" width="20" height="14" rx="2" fill="none" stroke="currentColor" stroke-width="2"/><path d="M2 10h20" fill="none" stroke="currentColor" stroke-width="2"/></svg>',
  hotelComplete:
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="24" height="24" aria-hidden="true"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><path d="M22 4 12 14.01l-3-3" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  hotelAbandon:
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="24" height="24" aria-hidden="true"><circle cx="12" cy="12" r="10" fill="none" stroke="currentColor" stroke-width="2"/><path d="m15 9-6 6M9 9l6 6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
  hotelGeneric:
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="24" height="24" aria-hidden="true"><path d="M3 21h18M6 21V7l6-4 6 4v14M9 21v-4h6v4" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  /** Neutral default when no lab-specific artwork matches */
  experienceGeneric:
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="24" height="24" aria-hidden="true"><path d="M4 19V5M4 19h16M4 19l4-6 4 3 4-8 4 5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  insuranceForm:
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="24" height="24" aria-hidden="true"><path d="M9 5H7a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-2" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/><rect x="9" y="3" width="6" height="4" rx="1" fill="none" stroke="currentColor" stroke-width="2"/><path d="M9 12h6M9 16h4" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
  insurancePolicy:
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="24" height="24" aria-hidden="true"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/><path d="M14 2v6h6M16 13H8M16 17H8M10 9H8" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
  insuranceDashboard:
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="24" height="24" aria-hidden="true"><rect x="3" y="3" width="7" height="9" rx="1" fill="none" stroke="currentColor" stroke-width="2"/><rect x="14" y="3" width="7" height="5" rx="1" fill="none" stroke="currentColor" stroke-width="2"/><rect x="14" y="12" width="7" height="9" rx="1" fill="none" stroke="currentColor" stroke-width="2"/><rect x="3" y="16" width="7" height="5" rx="1" fill="none" stroke="currentColor" stroke-width="2"/></svg>',
  insuranceBank:
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="24" height="24" aria-hidden="true"><path d="M3 21h18M5 21V10.5M19 21V10.5M12 3 3 10h18L12 3zM9 14h2M13 14h2" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  insuranceShield:
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="24" height="24" aria-hidden="true"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  insuranceMerge:
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="24" height="24" aria-hidden="true"><circle cx="7" cy="7" r="3" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="17" cy="7" r="3" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="12" cy="17" r="3" fill="none" stroke="currentColor" stroke-width="2"/><path d="M9 9l1.5 1.5M15 9l-1.5 1.5M12 13v2" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
  insuranceOnboarding:
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="24" height="24" aria-hidden="true"><path d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/><path d="M4 22v-7" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
  commerceCart:
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="24" height="24" aria-hidden="true"><circle cx="9" cy="21" r="1" fill="currentColor"/><circle cx="20" cy="21" r="1" fill="currentColor"/><path d="M1 1h4l2.68 13.39a2 2 0 0 0 2 1.61h9.72a2 2 0 0 0 2-1.61L23 6H6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
};

function hotelEventThumbFromBlob(blob) {
  const b = blob.toLowerCase();
  if (b.includes('room') && (b.includes('select') || b.includes('choose') || b.includes('picker'))) {
    return { variant: 'hotel-room', svg: AEP_EVENT_THUMB_SVG.hotelRoom };
  }
  if (b.includes('availability') || b.includes('rateslider') || b.includes('rate-plan')) {
    return { variant: 'hotel-availability', svg: AEP_EVENT_THUMB_SVG.hotelAvailability };
  }
  if (b.includes('search')) {
    return { variant: 'hotel-search', svg: AEP_EVENT_THUMB_SVG.hotelSearch };
  }
  if (b.includes('abandon') || b.includes('dropoff')) {
    return { variant: 'hotel-abandon', svg: AEP_EVENT_THUMB_SVG.hotelAbandon };
  }
  if (b.includes('complete') || b.includes('confirmation') || b.includes('confirmed') || b.includes('booking.success')) {
    return { variant: 'hotel-complete', svg: AEP_EVENT_THUMB_SVG.hotelComplete };
  }
  if (b.includes('payment') || b.includes('pay.') || b.includes('.pay')) {
    return { variant: 'hotel-payment', svg: AEP_EVENT_THUMB_SVG.hotelPayment };
  }
  if (b.includes('checkout') || b.includes('booking.start') || b.includes('basket') || b.includes('cart')) {
    return { variant: 'hotel-checkout', svg: AEP_EVENT_THUMB_SVG.hotelCheckout };
  }
  return { variant: 'hotel-generic', svg: AEP_EVENT_THUMB_SVG.hotelGeneric };
}

/** Insurance / FS protection lab — brand-agnostic `insurance.*` event types + related blobs */
function insuranceEventThumbFromBlob(blob) {
  const b = blob.toLowerCase();
  if (b.includes('onboarding') || b.includes('skiptoquote')) {
    return { variant: 'insurance-onboarding', svg: AEP_EVENT_THUMB_SVG.insuranceOnboarding };
  }
  if (b.includes('policyinfo') || b.includes('step4complete') || b.includes('policyinfo.upload')) {
    return { variant: 'insurance-policy', svg: AEP_EVENT_THUMB_SVG.insurancePolicy };
  }
  if (b.includes('dashboard')) {
    return { variant: 'insurance-dashboard', svg: AEP_EVENT_THUMB_SVG.insuranceDashboard };
  }
  if (b.includes('banksubscribtion') || b.includes('banksubscription')) {
    return { variant: 'insurance-bank', svg: AEP_EVENT_THUMB_SVG.insuranceBank };
  }
  if (b.includes('protectionconsolidation') || b.includes('gadgetcover')) {
    return { variant: 'insurance-merge', svg: AEP_EVENT_THUMB_SVG.insuranceMerge };
  }
  if (b.includes('protectionaddon') || b.includes('homerebuild') || b.includes('homeflood')) {
    return { variant: 'insurance-shield', svg: AEP_EVENT_THUMB_SVG.insuranceShield };
  }
  if (b.includes('completedsignup') || b.includes('step5complete') || b.includes('step1complete') || b.includes('step2complete') || b.includes('step3complete')) {
    return { variant: 'insurance-milestone', svg: AEP_EVENT_THUMB_SVG.hotelComplete };
  }
  if (b.includes('quoteform') || b.includes('showhow')) {
    return { variant: 'insurance-quote', svg: AEP_EVENT_THUMB_SVG.insuranceForm };
  }
  return { variant: 'insurance-generic', svg: AEP_EVENT_THUMB_SVG.insuranceShield };
}

/**
 * @param {{ eventType?: string, eventName?: string } | null | undefined} ev
 * @returns {{ url?: string, variant?: string, svg?: string }}
 */
function eventThumbForEvent(ev) {
  const eventType = String((ev && ev.eventType) || '').trim();
  const eventName = String((ev && ev.eventName) || '').trim();
  const primary = eventType || eventName;
  const key = primary.toLowerCase().replace(/\s+/g, '');
  const blob = `${eventType} ${eventName}`.toLowerCase();

  if (blob.includes('decisioning')) {
    return {
      variant: 'decisioning',
      svg: '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="m12 3 2.2 6.8L21 12l-6.8 2.2L12 21l-2.2-6.8L3 12l6.8-2.2L12 3z" stroke="currentColor" stroke-width="1.5"/></svg>',
    };
  }

  if (key === 'abandoned.search' || key === 'abandonedsearch') {
    return { variant: 'search-abandon', svg: AEP_EVENT_THUMB_SVG.hotelAbandon };
  }

  if (blob.includes('hotel') || key.includes('hotel')) {
    return hotelEventThumbFromBlob(blob);
  }

  if (blob.includes('insurance') || key.startsWith('insurance')) {
    return insuranceEventThumbFromBlob(blob);
  }

  if (key.includes('message.feedback') || key === 'messagefeedback') {
    return { url: aepProfileImageCssUrl('message-feedback-icon.png'), variant: 'message-feedback' };
  }
  if (key.includes('message.tracking') || key === 'messagetracking') {
    return { variant: 'message-tracking', svg: AEP_EVENT_THUMB_SVG.mailCheck };
  }
  if (
    key === 'application.launch' ||
    key === 'applicationlaunch' ||
    key.includes('application.launch')
  ) {
    return { url: aepProfileImageCssUrl('application-launch-icon.png'), variant: 'application-launch' };
  }
  if (key.includes('login')) {
    return { url: aepProfileImageCssUrl('event-login-icon.png'), variant: 'event-login' };
  }
  const typePrefix = primary.trim().toLowerCase();
  const keyLoose = primary.toLowerCase();
  if ((ev && isArmcomExperienceEvent(ev)) || keyLoose.includes('armcom')) {
    return { url: aepProfileImageCssUrl('event-web-icon.png'), variant: 'event-web' };
  }
  if (typePrefix.startsWith('web')) {
    return { url: aepProfileImageCssUrl('event-web-icon.png'), variant: 'event-web' };
  }
  if (typePrefix.startsWith('mobile')) {
    return { url: aepProfileImageCssUrl('event-mobile-icon.png'), variant: 'event-mobile' };
  }
  if (keyLoose.includes('navigator.global')) {
    return { url: aepProfileImageCssUrl('event-web-icon.png'), variant: 'event-web' };
  }
  if (keyLoose.includes('webinar')) {
    return { url: aepProfileImageCssUrl('event-login-icon.png'), variant: 'event-login' };
  }
  if (keyLoose.includes('donation')) {
    return { url: "url('https://www.cancerresearchuk.org/_next/image?url=https%3A%2F%2Fdownloads.ctfassets.net%2Fu7vsjnoopqo5%2FrvcPK0YbxqEl9Gt41Azzq%2Fac926460962e2c75c0a0038ca8bfa45c%2F230613_CR_Trampoline187.jpg&w=256&q=65')" };
  }
  if (keyLoose.includes('register')) {
    return { url: "url('https://images.ctfassets.net/u7vsjnoopqo5/6uvR1AnyLivuw4FgIvCIcw/d633484906952732a873c2d355d7aaff/Cervical_Cancer_HPV_Vaccine_2_RGB_400px.png?w=200&q=75')" };
  }
  if (keyLoose.includes('abandon')) {
    return { url: "url('https://images.ctfassets.net/u7vsjnoopqo5/3vMd1m9QJUdgZ1jMpzgmoU/657e350658a59d5f37a8a8a6ab3e47e1/Icon_microscope_navy.png?w=200&q=75')" };
  }
  if (keyLoose.includes('commerce') || keyLoose.includes('productlist') || keyLoose.includes('cart')) {
    return { variant: 'commerce-cart', svg: AEP_EVENT_THUMB_SVG.commerceCart };
  }
  if (keyLoose.includes('transaction') && !keyLoose.includes('subscription')) {
    return { variant: 'commerce-cart', svg: AEP_EVENT_THUMB_SVG.commerceCart };
  }
  return { variant: 'experience-generic', svg: AEP_EVENT_THUMB_SVG.experienceGeneric };
}

/**
 * message.feedback / message.tracking: infer channel from AJO rows (email namespace, push namespace, FCM/APNS).
 * @returns {'email'|'push'|'web-push'|null}
 */
function aepProfileDrawerMessageChannelKind(ev) {
  const name = String((ev && ev.eventType) || (ev && ev.eventName) || '')
    .toLowerCase()
    .replace(/\s+/g, '');
  const isMsg =
    name.includes('message.feedback') ||
    name === 'messagefeedback' ||
    name.includes('message.tracking') ||
    name === 'messagetracking';
  if (!isMsg) return null;

  const rows = ev.rows || [];
  for (const r of rows) {
    const p = (r.path || '').toLowerCase().replace(/_/g, '.');
    if (!p.includes('pushchannelcontext')) continue;
    if (p.endsWith('.platform') || p.endsWith('_platform')) {
      const v = String(r.value || '').trim().toLowerCase();
      if (v === 'web') return 'web-push';
      if (v === 'fcm' || v === 'apns') return 'push';
    }
  }
  for (const r of rows) {
    const p = (r.path || '').toLowerCase().replace(/_/g, '.');
    if (!p.includes('channelcontext')) continue;
    if (!(p.endsWith('.namespace') || p.endsWith('_namespace'))) continue;
    const val = String(r.value || '').trim().toLowerCase();
    if (val === 'push') return 'push';
    if (val === 'email') return 'email';
  }
  return null;
}

/** Human-readable channel for journey modal (aligned with drawer sub-line logic). */
function formatDrawerEventChannelDisplay(ev) {
  const rows = Array.isArray(ev && ev.rows) ? ev.rows : [];
  const isDecisionRequest = _config.viewName && ((ev && ev.eventName) === _config.viewName ||
    rows.some(row => /^(?:xdm\.)?web\.webPageDetails\.(name|viewName)$/.test(row.path || '') && row.value === _config.viewName));
  if (isDecisionRequest) {
    const channelRow = rows.find(row => /^(?:xdm\.)?(?:_[^.]+\.)?interactionDetails\.core\.channel$/.test(row.path || ''));
    const channel = String((channelRow && channelRow.value) || (ev && ev.channel) || '').toLowerCase();
    if (channel === 'email') return 'Email';
    if (channel === 'web') return 'Web';
  }
  const msgKind = aepProfileDrawerMessageChannelKind(ev);
  if (msgKind === 'web-push' || String(ev?.eventType || ev?.eventName || '').toLowerCase().startsWith('pushtracking.')) return 'Web Push';
  if (msgKind === 'email') return 'Email';
  if (msgKind === 'push') return 'Push';
  if (isArmcomExperienceEvent(ev)) {
    const siteId = deriveArmcomSiteIdFromRows(ev && ev.rows);
    const et = String((ev && ev.eventType) || (ev && ev.eventName) || '').trim();
    const action = armcomEventActionLabel(et);
    if (et.toLowerCase().includes('paidsocial')) return 'LinkedIn · Paid social';
    if (siteId && siteId.includes('developer')) return `${siteId} · Developer site`;
    if (siteId) return `${siteId} · ${action}`;
    return action;
  }
  const typeRaw = String((ev && ev.eventType) || (ev && ev.eventName) || '').trim().toLowerCase();
  if (typeRaw.startsWith('mobile')) return 'Mobile app';
  if (typeRaw.startsWith('insurance')) return 'Insurance';
  if (typeRaw.startsWith('web')) return 'Web';
  return 'Web';
}

/** Lowercase blob of event head + flattened row paths/values for touchpoint inference. */
function journeyInferenceBlob(ev) {
  const e = ev && typeof ev === 'object' ? ev : {};
  const rows = Array.isArray(e.rows) ? e.rows : [];
  const fromRows = rows.map((r) => `${r.path || ''} ${r.value || ''}`).join(' ').toLowerCase();
  const head = `${e.eventType || ''} ${e.eventName || ''}`.toLowerCase();
  return `${head} ${fromRows}`;
}

/** Cross-channel touchpoint label for the persona journey modal (richer than drawer sub-line). */
function formatJourneyTouchpoint(ev) {
  const msgKind = aepProfileDrawerMessageChannelKind(ev);
  if (msgKind === 'web-push') return 'Web Push notification';
  if (msgKind === 'email') return 'Marketing email';
  if (msgKind === 'push') return 'Push notification';
  const blob = journeyInferenceBlob(ev);
  if (
    /call[\s_-]?cent(er|re)|contact[\s_-]?cent(er|re)|callcent|screen[\s_-]?pop|hotdesk|agentdesktop|voice[\s_-]?call|ivr|telephony|genesys|twilio|niceincontact/.test(
      blob,
    )
  ) {
    return 'Contact centre';
  }
  if (/crm|salesforce|service[\s_-]?cloud|case\.|ticketing|zendesk|servicenow/.test(blob)) {
    return 'CRM / service';
  }
  if (/kiosk|pos|in[\s_-]?store|branch\.|retail[\s_-]?store/.test(blob)) {
    return 'In-store / kiosk';
  }
  const typeRaw = String((ev && ev.eventType) || (ev && ev.eventName) || '').trim().toLowerCase();
  if (typeRaw.startsWith('mobile')) return 'Mobile app';
  if (typeRaw.startsWith('application')) return 'Application';
  if (typeRaw.startsWith('insurance')) return 'Insurance journey';
  if (typeRaw.startsWith('web')) return 'Web experience';
  if (blob.includes('server') || blob.includes('batch') || blob.includes('datafeed')) return 'Server / batch';
  return 'Digital touchpoint';
}

/**
 * @param {HTMLDivElement} thumb
 * @param {Record<string, unknown>} ev
 * @param {string} [thumbRootClass] optional extra root class (e.g. story card sizing)
 */
function fillDrawerEventThumbElement(thumb, ev, thumbRootClass) {
  thumb.className = thumbRootClass || 'aep-profile-drawer-event-thumb';
  const thumbSpec = eventThumbForEvent(ev);
  if (thumbSpec.svg) {
    thumb.classList.add('aep-profile-drawer-event-thumb--svg-inline');
    if (thumbSpec.variant) {
      thumb.classList.add(`aep-profile-drawer-event-thumb--${thumbSpec.variant}`);
    }
    thumb.innerHTML = thumbSpec.svg;
    thumb.style.backgroundImage = 'none';
  } else {
    thumb.style.backgroundImage = thumbSpec.url || 'none';
  }
  if (thumbSpec.variant === 'message-feedback') {
    thumb.classList.add('aep-profile-drawer-event-thumb--message-feedback');
  }
  if (thumbSpec.variant === 'message-tracking') {
    thumb.classList.add('aep-profile-drawer-event-thumb--message-tracking');
  }
  if (thumbSpec.variant === 'event-web') {
    thumb.classList.add('aep-profile-drawer-event-thumb--event-web');
  }
  if (thumbSpec.variant === 'event-mobile') {
    thumb.classList.add('aep-profile-drawer-event-thumb--event-mobile');
  }
  if (thumbSpec.variant === 'application-launch') {
    thumb.classList.add('aep-profile-drawer-event-thumb--application-launch');
  }
  if (thumbSpec.variant === 'event-login') {
    thumb.classList.add('aep-profile-drawer-event-thumb--event-login');
  }
}

function getProfileDrawerEventsHeadingRow() {
  if (!profileDrawerEvents) return null;
  const prev = profileDrawerEvents.previousElementSibling;
  return prev && prev.classList && prev.classList.contains('aep-profile-drawer-events-heading-row') ? prev : null;
}

  const PROFILE_DRAWER_THEME_SLOT = 'data-aep-profile-drawer-theme-slot';

  function syncProfileDrawerThemeToggleVisuals() {
    const mode =
      global.AepTheme && typeof global.AepTheme.getMode === 'function'
        ? global.AepTheme.getMode()
        : document.documentElement.getAttribute('data-aep-theme') === 'dark'
          ? 'dark'
          : 'light';
    const dark = mode === 'dark';
    document.querySelectorAll('.aep-profile-drawer-theme-toggle').forEach(function (btn) {
      btn.setAttribute('aria-pressed', dark ? 'true' : 'false');
      btn.setAttribute('aria-label', dark ? 'Switch to light mode' : 'Switch to dark mode');
      const ico = btn.querySelector('.aep-profile-drawer-theme-toggle-ico');
      if (ico) {
        ico.textContent = dark ? '\u2600' : '\u25D1';
      }
    });
  }

  /** Mirrors `aep-theme.js` when `AepTheme` is not on the page (demo-only scripts). */
  function toggleProfileDrawerThemeWithoutGlobal() {
    const LS = 'aepTheme';
    let mode = 'light';
    try {
      mode = global.localStorage.getItem(LS) === 'dark' ? 'dark' : 'light';
    } catch {
      /* ignore */
    }
    const next = mode === 'dark' ? 'light' : 'dark';
    try {
      global.localStorage.setItem(LS, next);
      global.localStorage.setItem('aep-decisioning-theme', next);
    } catch {
      /* ignore */
    }
    const root = document.documentElement;
    if (next === 'dark') root.setAttribute('data-aep-theme', 'dark');
    else root.removeAttribute('data-aep-theme');
    try {
      global.dispatchEvent(new CustomEvent('aep-theme-change', { detail: { mode: next } }));
    } catch {
      /* ignore */
    }
    syncProfileDrawerThemeToggleVisuals();
  }

  function onProfileDrawerThemeToggleClick(e) {
    e.preventDefault();
    if (global.AepTheme && typeof global.AepTheme.toggle === 'function') {
      global.AepTheme.toggle();
      return;
    }
    toggleProfileDrawerThemeWithoutGlobal();
  }

  function bindProfileDrawerThemeUiOnce() {
    if (profileDrawerThemeUiBound) return;
    profileDrawerThemeUiBound = true;
    global.addEventListener('aep-theme-change', function () {
      syncProfileDrawerThemeToggleVisuals();
    });
    global.addEventListener('storage', function (ev) {
      if (ev.key === 'aepTheme') syncProfileDrawerThemeToggleVisuals();
    });
  }

  /** Idempotent: tiny theme control on the drawer chrome (see `aep-profile-drawer-theme-slot` CSS). */
  function ensureProfileDrawerThemeToggle() {
    cacheDomRefs();
    const drawer = profileDrawer;
    if (!drawer || drawer.querySelector(`[${PROFILE_DRAWER_THEME_SLOT}="1"]`)) return;

    bindProfileDrawerThemeUiOnce();

    const wrap = document.createElement('div');
    wrap.className = 'aep-profile-drawer-theme-slot';
    wrap.setAttribute(PROFILE_DRAWER_THEME_SLOT, '1');

    // Refresh button
    const refreshBtn = document.createElement('button');
    refreshBtn.type = 'button';
    refreshBtn.className = 'aep-profile-drawer-refresh-btn';
    refreshBtn.setAttribute('aria-label', 'Refresh profile');
    refreshBtn.title = 'Refresh profile';
    const refreshIco = document.createElement('span');
    refreshIco.className = 'aep-profile-drawer-refresh-ico';
    refreshIco.setAttribute('aria-hidden', 'true');
    refreshIco.textContent = '↻';
    refreshBtn.appendChild(refreshIco);
    refreshBtn.addEventListener('click', function () {
      const fromInput = typeof _config.emailGetter === 'function'
        ? _config.emailGetter()
        : (() => { const el = document.getElementById(_config.emailInputId || 'customerEmail'); return el ? el.value : ''; })();
      const profileEcid = lastLookedUpProfile && lastLookedUpProfile.ecid ? String(lastLookedUpProfile.ecid) : '';
      const id = String(_lastLoadedIdentifier || fromInput || profileEcid || '').trim();
      if (!id) return;
      refreshBtn.classList.add('aep-profile-drawer-refresh-btn--spinning');
      const spinTimeout = setTimeout(function () {
        refreshBtn.classList.remove('aep-profile-drawer-refresh-btn--spinning');
      }, 800);
      refreshBtn.addEventListener('animationend', function onEnd() {
        clearTimeout(spinTimeout);
        refreshBtn.classList.remove('aep-profile-drawer-refresh-btn--spinning');
        refreshBtn.removeEventListener('animationend', onEnd);
      });
      void loadProfileDataForDrawer(id, { updateMessage: false, sendApplicationLogin: false,
        namespace: id === _lastLoadedIdentifier ? _lastEventsPollNamespace : undefined });
    });

    // Theme toggle button
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'aep-profile-drawer-theme-toggle';
    const ico = document.createElement('span');
    ico.className = 'aep-profile-drawer-theme-toggle-ico';
    ico.setAttribute('aria-hidden', 'true');
    btn.appendChild(ico);
    btn.addEventListener('click', onProfileDrawerThemeToggleClick);

    wrap.appendChild(refreshBtn);
    wrap.appendChild(btn);
    drawer.appendChild(wrap);
    syncProfileDrawerThemeToggleVisuals();
  }

function ensureProfileDrawerEventsHeadingRow() {
  if (!profileDrawerEvents) return;
  const existing = getProfileDrawerEventsHeadingRow();
  if (existing) {
    if (!profileDrawerEventsStoryBadge) {
      const btn = existing.querySelector('.aep-profile-drawer-events-story-badge');
      if (btn) profileDrawerEventsStoryBadge = btn;
    }
    return;
  }
  const prev = profileDrawerEvents.previousElementSibling;
  if (!prev || prev.tagName !== 'H2' || !prev.classList.contains('aep-profile-drawer-panel-heading')) return;

  const row = document.createElement('div');
  row.className = 'aep-profile-drawer-events-heading-row';
  const title = document.createElement('h2');
  title.className = 'aep-profile-drawer-panel-heading aep-profile-drawer-events-heading-title';
  if (prev.id) title.id = prev.id;
  title.textContent = 'LAST EVENTS';

  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'aep-profile-drawer-events-story-badge';
  btn.id = 'profileDrawerEventsStoryOpen';
  btn.setAttribute('aria-haspopup', 'dialog');
  btn.setAttribute('aria-controls', 'aepProfileDrawerEventsStoryDialog');
  btn.setAttribute('aria-expanded', 'false');
  btn.title = 'Open persona journey — horizontal timeline (left to right)';
  btn.textContent = '0';

  row.appendChild(title);
  row.appendChild(btn);
  prev.replaceWith(row);
  profileDrawerEventsStoryBadge = btn;

  btn.addEventListener('click', function (e) {
    e.preventDefault();
    e.stopPropagation();
    if (btn.disabled) return;
    openProfileDrawerEventsStoryModal();
  });
}

function updateProfileDrawerEventsStoryBadgeCount(displayedCount) {
  ensureProfileDrawerEventsHeadingRow();
  if (!profileDrawerEventsStoryBadge) return;
  const n = typeof displayedCount === 'number' && Number.isFinite(displayedCount) ? Math.max(0, displayedCount) : 0;
  profileDrawerEventsStoryBadge.textContent = String(n);
  const hasStory =
    lastLookedUpProfile &&
    ((Array.isArray(lastLookedUpProfile.eventsStory) && lastLookedUpProfile.eventsStory.length > 0) ||
      (Array.isArray(lastLookedUpProfile.events) && lastLookedUpProfile.events.length > 0));
  profileDrawerEventsStoryBadge.disabled = !hasStory && n === 0;
  profileDrawerEventsStoryBadge.setAttribute('aria-disabled', !hasStory && n === 0 ? 'true' : 'false');
}

function migratePersonaJourneyModalChromeIfNeeded() {
  if (!eventsStoryModalPanel || !eventsStoryModalTrack) return;
  if (eventsStoryModalPanel.querySelector('.aep-profile-drawer-journey-controls')) return;
  const trackEl = eventsStoryModalTrack;
  const summary = document.createElement('div');
  summary.className = 'aep-profile-drawer-journey-summary';
  summary.id = 'aepProfileDrawerJourneySummary';
  summary.setAttribute('aria-live', 'polite');

  const nav = document.createElement('nav');
  nav.className = 'aep-profile-drawer-journey-controls';
  nav.setAttribute('aria-label', 'Journey playback');

  const prevBtn = document.createElement('button');
  prevBtn.type = 'button';
  prevBtn.className = 'aep-profile-drawer-journey-btn';
  prevBtn.setAttribute('data-journey-action', 'prev');
  prevBtn.textContent = 'Previous moment';

  const meta = document.createElement('span');
  meta.className = 'aep-profile-drawer-journey-meta';
  meta.id = 'aepProfileDrawerJourneyStepMeta';
  meta.setAttribute('role', 'status');

  const nextBtn = document.createElement('button');
  nextBtn.type = 'button';
  nextBtn.className = 'aep-profile-drawer-journey-btn';
  nextBtn.setAttribute('data-journey-action', 'next');
  nextBtn.textContent = 'Next moment';

  const allBtn = document.createElement('button');
  allBtn.type = 'button';
  allBtn.className = 'aep-profile-drawer-journey-btn aep-profile-drawer-journey-btn--ghost';
  allBtn.setAttribute('data-journey-action', 'showall');
  allBtn.textContent = 'Show full journey';

  nav.appendChild(prevBtn);
  nav.appendChild(meta);
  nav.appendChild(nextBtn);
  nav.appendChild(allBtn);

  eventsStoryModalPanel.insertBefore(summary, trackEl);
  eventsStoryModalPanel.insertBefore(nav, trackEl);
  eventsStoryModalSummary = summary;
  eventsStoryModalControlsWrap = nav;
  eventsStoryModalStepMeta = meta;
  ensureProfileDrawerJourneyFilterRow();
}

function bindJourneyControlsOnce() {
  if (journeyControlsBound || !eventsStoryModalControlsWrap) return;
  journeyControlsBound = true;
  eventsStoryModalControlsWrap.addEventListener('click', function (e) {
    const btn = e.target && e.target.closest && e.target.closest('[data-journey-action]');
    if (!btn) return;
    const action = btn.getAttribute('data-journey-action');
    const maxIdx = Math.max(0, journeyModalGroups.length - 1);
    if (action === 'prev') journeyModalStep = Math.max(0, journeyModalStep - 1);
    else if (action === 'next') journeyModalStep = Math.min(maxIdx, journeyModalStep + 1);
    else if (action === 'showall') journeyModalStep = maxIdx;
    applyJourneyStepVisibility();
  });
}

function ensureProfileDrawerEventsStoryModal() {
  ensureProfileDrawerThemeToggle();
  if (eventsStoryModalBackdrop && eventsStoryModalPanel) {
    migratePersonaJourneyModalChromeIfNeeded();
    ensureProfileDrawerJourneyFilterRow();
    bindJourneyControlsOnce();
    return;
  }

  const backdrop = document.createElement('div');
  backdrop.id = 'aepProfileDrawerEventsStoryBackdrop';
  backdrop.className = 'aep-profile-drawer-events-story-backdrop';
  backdrop.hidden = true;
  backdrop.setAttribute('aria-hidden', 'true');

  const panel = document.createElement('div');
  panel.id = 'aepProfileDrawerEventsStoryDialog';
  panel.className = 'aep-profile-drawer-events-story-dialog';
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-modal', 'true');
  panel.setAttribute('aria-labelledby', 'aepProfileDrawerEventsStoryTitle');
  panel.tabIndex = -1;

  const head = document.createElement('div');
  head.className = 'aep-profile-drawer-events-story-head';
  const ttl = document.createElement('h2');
  ttl.id = 'aepProfileDrawerEventsStoryTitle';
  ttl.className = 'aep-profile-drawer-events-story-title';
  ttl.textContent = 'Persona journey';
  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'aep-profile-drawer-events-story-close';
  closeBtn.setAttribute('aria-label', 'Close journey');
  closeBtn.textContent = '\u00d7';
  head.appendChild(ttl);
  head.appendChild(closeBtn);

  const summary = document.createElement('div');
  summary.className = 'aep-profile-drawer-journey-summary';
  summary.id = 'aepProfileDrawerJourneySummary';
  summary.setAttribute('aria-live', 'polite');

  const nav = document.createElement('nav');
  nav.className = 'aep-profile-drawer-journey-controls';
  nav.setAttribute('aria-label', 'Journey playback');

  const prevBtn = document.createElement('button');
  prevBtn.type = 'button';
  prevBtn.className = 'aep-profile-drawer-journey-btn';
  prevBtn.setAttribute('data-journey-action', 'prev');
  prevBtn.textContent = 'Previous moment';

  const meta = document.createElement('span');
  meta.className = 'aep-profile-drawer-journey-meta';
  meta.id = 'aepProfileDrawerJourneyStepMeta';
  meta.setAttribute('role', 'status');

  const nextBtn = document.createElement('button');
  nextBtn.type = 'button';
  nextBtn.className = 'aep-profile-drawer-journey-btn';
  nextBtn.setAttribute('data-journey-action', 'next');
  nextBtn.textContent = 'Next moment';

  const allBtn = document.createElement('button');
  allBtn.type = 'button';
  allBtn.className = 'aep-profile-drawer-journey-btn aep-profile-drawer-journey-btn--ghost';
  allBtn.setAttribute('data-journey-action', 'showall');
  allBtn.textContent = 'Show full journey';

  nav.appendChild(prevBtn);
  nav.appendChild(meta);
  nav.appendChild(nextBtn);
  nav.appendChild(allBtn);

  const track = document.createElement('div');
  track.className = 'aep-profile-drawer-events-story-track';
  track.setAttribute('role', 'region');
  track.setAttribute('aria-label', 'Experience timeline left to right');
  track.tabIndex = 0;

  panel.appendChild(head);
  panel.appendChild(summary);
  panel.appendChild(nav);
  panel.appendChild(track);
  backdrop.appendChild(panel);
  document.body.appendChild(backdrop);

  eventsStoryModalBackdrop = backdrop;
  eventsStoryModalPanel = panel;
  eventsStoryModalTrack = track;
  eventsStoryModalClose = closeBtn;
  eventsStoryModalSummary = summary;
  eventsStoryModalControlsWrap = nav;
  eventsStoryModalStepMeta = meta;

  ensureProfileDrawerJourneyFilterRow();

  function onBackdropDown(e) {
    if (e.target === backdrop) closeProfileDrawerEventsStoryModal();
  }
  backdrop.addEventListener('mousedown', onBackdropDown);
  closeBtn.addEventListener('click', function () {
    closeProfileDrawerEventsStoryModal();
  });

  bindJourneyControlsOnce();
}

function sortEventsChronologicalAsc(events) {
  const arr = Array.isArray(events) ? events.slice() : [];
  arr.sort((a, b) => {
    const at = eventTimestampMsForDrawer(a);
    const bt = eventTimestampMsForDrawer(b);
    const aNull = at == null || !Number.isFinite(at);
    const bNull = bt == null || !Number.isFinite(bt);
    if (aNull && bNull) return 0;
    if (aNull) return 1;
    if (bNull) return -1;
    return at - bt;
  });
  return arr;
}

/** One row per clock instant; same millisecond → one instant with multiple parallel events. */
function groupJourneyInstantsByTimestampMs(sortedAsc) {
  const groups = [];
  for (const ev of sortedAsc) {
    const ms = eventTimestampMsForDrawer(ev);
    const prev = groups[groups.length - 1];
    if (ms != null && Number.isFinite(ms) && prev && prev.instantMs === ms) {
      prev.events.push(ev);
    } else {
      groups.push({ instantMs: ms != null && Number.isFinite(ms) ? ms : null, events: [ev] });
    }
  }
  return groups;
}

/** `datetime-local` string → epoch ms in local timezone (invalid → null). */
function parseDatetimeLocalToMs(value) {
  if (value == null) return null;
  const s = String(value).trim();
  if (!s) return null;
  const ms = new Date(s).getTime();
  return Number.isFinite(ms) ? ms : null;
}

function formatDatetimeLocalFromDate(d) {
  const pad = (n) => String(n).padStart(2, '0');
  return (
    `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}` +
    `T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
  );
}

function getProfileDrawerJourneyFilterWrap() {
  return eventsStoryModalPanel ? eventsStoryModalPanel.querySelector('.aep-profile-drawer-journey-filter') : null;
}

/**
 * When `active`, `startMs` is finite; `endMs` may be null (no upper bound).
 * Filtering requires a parseable start (per UX); "All" clears both inputs → inactive.
 */
function getJourneyStoryWindowBoundsFromUi() {
  const wrap = getProfileDrawerJourneyFilterWrap();
  if (!wrap) return { active: false, startMs: null, endMs: null };
  const startEl = wrap.querySelector('[data-journey-window-field="from"]');
  const untilEl = wrap.querySelector('[data-journey-window-field="until"]');
  const startRaw = startEl && startEl.value != null ? String(startEl.value).trim() : '';
  const untilRaw = untilEl && untilEl.value != null ? String(untilEl.value).trim() : '';
  const startMs = startRaw ? parseDatetimeLocalToMs(startRaw) : null;
  const endParsed = untilRaw ? parseDatetimeLocalToMs(untilRaw) : null;
  const active = startMs != null && Number.isFinite(startMs);
  const endMs =
    active && endParsed != null && Number.isFinite(endParsed) ? endParsed : active ? null : null;
  return {
    active,
    startMs: active ? startMs : null,
    endMs,
  };
}

/** Keep events whose timestamp lies in [startMs, endMs]; `endMs` null → no upper bound. Excludes non-finite timestamps. */
function filterEventsByJourneyWindow(orderedAsc, startMs, endMs) {
  if (startMs == null || !Number.isFinite(startMs)) return orderedAsc;
  const hasEnd = endMs != null && Number.isFinite(endMs);
  return orderedAsc.filter((ev) => {
    const ts = eventTimestampMsForDrawer(ev);
    if (ts == null || !Number.isFinite(ts)) return false;
    if (ts < startMs) return false;
    if (hasEnd && ts > endMs) return false;
    return true;
  });
}

function applyJourneyStoryWindowPreset(preset) {
  const wrap = getProfileDrawerJourneyFilterWrap();
  if (!wrap) return;
  const startEl = wrap.querySelector('[data-journey-window-field="from"]');
  const untilEl = wrap.querySelector('[data-journey-window-field="until"]');
  if (!startEl || !untilEl) return;
  const nowMs = Date.now();
  const now = new Date(nowMs);
  if (preset === 'all') {
    startEl.value = '';
    untilEl.value = '';
    return;
  }
  if (preset === 'today') {
    const sod = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0);
    const eod = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999);
    startEl.value = formatDatetimeLocalFromDate(sod);
    untilEl.value = formatDatetimeLocalFromDate(eod);
    return;
  }
  if (preset === 'last-hour') {
    startEl.value = formatDatetimeLocalFromDate(new Date(nowMs - 60 * 60 * 1000));
    untilEl.value = formatDatetimeLocalFromDate(new Date(nowMs));
    return;
  }
  if (preset === 'next-hour') {
    startEl.value = formatDatetimeLocalFromDate(new Date(nowMs));
    untilEl.value = formatDatetimeLocalFromDate(new Date(nowMs + 60 * 60 * 1000));
  }
}

function bindJourneyFilterUiOnce() {
  const wrap = getProfileDrawerJourneyFilterWrap();
  if (!wrap || wrap.getAttribute('data-journey-filter-bound') === '1') return;
  wrap.setAttribute('data-journey-filter-bound', '1');
  wrap.addEventListener('click', function (e) {
    const chip = e.target && e.target.closest && e.target.closest('[data-journey-window-preset]');
    if (chip) {
      const preset = chip.getAttribute('data-journey-window-preset') || 'all';
      applyJourneyStoryWindowPreset(preset);
      renderProfileDrawerEventsStoryModalContent();
      return;
    }
    const applyBtn = e.target && e.target.closest && e.target.closest('[data-journey-window-action="apply"]');
    if (applyBtn) {
      e.preventDefault();
      renderProfileDrawerEventsStoryModalContent();
    }
  });
}

/** Idempotent: compact story window row between journey playback controls and the horizontal strip. */
function ensureProfileDrawerJourneyFilterRow() {
  if (!eventsStoryModalPanel || !eventsStoryModalTrack) return;
  if (getProfileDrawerJourneyFilterWrap()) {
    bindJourneyFilterUiOnce();
    return;
  }

  const wrap = document.createElement('div');
  wrap.className = 'aep-profile-drawer-journey-filter';
  wrap.setAttribute('role', 'group');
  wrap.setAttribute('aria-label', 'Story time window');

  const row = document.createElement('div');
  row.className = 'aep-profile-drawer-journey-filter-row';

  const lab = document.createElement('span');
  lab.className = 'aep-profile-drawer-journey-filter-label';
  lab.textContent = 'Story from';

  const startIn = document.createElement('input');
  startIn.type = 'datetime-local';
  startIn.className = 'aep-profile-drawer-journey-filter-input';
  startIn.setAttribute('data-journey-window-field', 'from');
  startIn.setAttribute('aria-label', 'Story window start');

  const sep = document.createElement('span');
  sep.className = 'aep-profile-drawer-journey-filter-sep';
  sep.textContent = 'until';

  const untilIn = document.createElement('input');
  untilIn.type = 'datetime-local';
  untilIn.className = 'aep-profile-drawer-journey-filter-input';
  untilIn.setAttribute('data-journey-window-field', 'until');
  untilIn.setAttribute('aria-label', 'Story window end (optional; empty means no upper bound)');

  const applyBtn = document.createElement('button');
  applyBtn.type = 'button';
  applyBtn.className = 'aep-profile-drawer-journey-filter-apply';
  applyBtn.setAttribute('data-journey-window-action', 'apply');
  applyBtn.textContent = 'Apply';

  row.appendChild(lab);
  row.appendChild(startIn);
  row.appendChild(sep);
  row.appendChild(untilIn);
  row.appendChild(applyBtn);

  const presets = document.createElement('div');
  presets.className = 'aep-profile-drawer-journey-filter-presets';

  function addChip(preset, label, title) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'aep-profile-drawer-journey-filter-chip';
    b.setAttribute('data-journey-window-preset', preset);
    b.textContent = label;
    b.title = title;
    presets.appendChild(b);
  }

  addChip(
    'all',
    'All',
    'Show the full event chronology (no time window). Clears start and end fields.',
  );
  addChip(
    'today',
    'Today',
    'Local calendar day: from local midnight through end of day (23:59:59.999 inclusive).',
  );
  addChip(
    'last-hour',
    'Last hour',
    'Rolling window: events from one hour ago through now (inclusive on both ends).',
  );
  addChip(
    'next-hour',
    'Next hour',
    'Rolling window: events from now through one hour ahead (inclusive on both ends).',
  );

  wrap.appendChild(row);
  wrap.appendChild(presets);

  eventsStoryModalPanel.insertBefore(wrap, eventsStoryModalTrack);
  bindJourneyFilterUiOnce();
}

function appendPersonaSummaryDom(el) {
  if (!el) return;
  el.textContent = '';
  const p = lastLookedUpProfile;
  if (!p) {
    el.textContent = 'Load a profile to anchor this journey to the attributes shown in the drawer.';
    return;
  }
  const first = p.firstName != null ? String(p.firstName).trim() : '';
  const last = p.lastName != null ? String(p.lastName).trim() : '';
  const name = `${first} ${last}`.trim() || 'Person';
  const strong = document.createElement('strong');
  strong.className = 'aep-profile-drawer-journey-persona-name';
  strong.textContent = name;
  el.appendChild(strong);
  const email = p.email != null ? String(p.email).trim() : '';
  if (email) {
    const sep = document.createElement('span');
    sep.className = 'aep-profile-drawer-journey-persona-sep';
    sep.setAttribute('aria-hidden', 'true');
    sep.textContent = ' · ';
    el.appendChild(sep);
    const em = document.createElement('span');
    em.className = 'aep-profile-drawer-journey-persona-email';
    em.textContent = email;
    el.appendChild(em);
  }
  const ecidRaw = p.ecid != null ? String(p.ecid).replace(/\D/g, '') : '';
  if (ecidRaw.length >= 10) {
    const sep2 = document.createElement('span');
    sep2.className = 'aep-profile-drawer-journey-persona-sep';
    sep2.setAttribute('aria-hidden', 'true');
    sep2.textContent = ' · ';
    el.appendChild(sep2);
    const ec = document.createElement('span');
    ec.className =
      'aep-profile-drawer-journey-persona-ecid aep-profile-drawer-journey-persona-ecid--full';
    ec.textContent = `ECID ${ecidRaw}`;
    el.appendChild(ec);
  }
}

function uniqueJourneyTouchpoints(events) {
  const arr = Array.isArray(events) ? events : [];
  const set = new Set();
  arr.forEach((ev) => set.add(formatJourneyTouchpoint(ev)));
  return Array.from(set);
}

function applyJourneyStepVisibility() {
  if (!eventsStoryModalTrack) return;
  const strip = eventsStoryModalTrack.querySelector('.aep-profile-drawer-journey-strip');
  const rows = strip ? strip.querySelectorAll('.aep-profile-drawer-journey-instant') : [];
  rows.forEach((row) => {
    const i = parseInt(row.getAttribute('data-journey-instant') || '-1', 10);
    const show = Number.isFinite(i) && i <= journeyModalStep;
    row.classList.toggle('aep-profile-drawer-journey-instant--off', !show);
    row.setAttribute('aria-hidden', show ? 'false' : 'true');
  });
  if (strip) {
    strip.querySelectorAll('.aep-profile-drawer-journey-connector').forEach((el) => {
      const beforeIdx = parseInt(el.getAttribute('data-journey-connector-before') || '-1', 10);
      const show = Number.isFinite(beforeIdx) && beforeIdx >= 1 && beforeIdx <= journeyModalStep;
      el.classList.toggle('aep-profile-drawer-journey-connector--off', !show);
      el.setAttribute('aria-hidden', show ? 'false' : 'true');
    });
  }
  const hint = eventsStoryModalTrack.querySelector('.aep-profile-drawer-journey-touchpoints-hint');
  if (hint) {
    const showHint =
      journeyModalGroups.length > 0 && journeyModalStep >= Math.max(0, journeyModalGroups.length - 1);
    hint.classList.toggle('aep-profile-drawer-journey-touchpoints-hint--off', !showHint);
  }
  const maxIdx = Math.max(0, journeyModalGroups.length - 1);
  const root = eventsStoryModalControlsWrap;
  if (root) {
    const prev = root.querySelector('[data-journey-action="prev"]');
    const next = root.querySelector('[data-journey-action="next"]');
    const all = root.querySelector('[data-journey-action="showall"]');
    if (prev) prev.disabled = journeyModalStep <= 0;
    if (next) next.disabled = journeyModalStep >= maxIdx;
    if (all) {
      all.hidden = journeyModalGroups.length <= 1;
      all.disabled = journeyModalStep >= maxIdx;
    }
  }
  if (eventsStoryModalStepMeta) {
    const total = journeyModalGroups.length || 0;
    eventsStoryModalStepMeta.textContent =
      total === 0
        ? ''
        : `Moment ${journeyModalStep + 1} of ${total} · timeline grows left to right (cumulative)`;
  }
  const active = strip && strip.querySelector(`[data-journey-instant="${journeyModalStep}"]`);
  if (active && typeof active.scrollIntoView === 'function') {
    try {
      active.scrollIntoView({ block: 'nearest', inline: 'end', behavior: 'smooth' });
    } catch {
      active.scrollIntoView(true);
    }
  }
}

function renderProfileDrawerEventsStoryModalContent() {
  ensureProfileDrawerEventsStoryModal();
  ensureProfileDrawerJourneyFilterRow();
  if (!eventsStoryModalTrack || !eventsStoryModalSummary) return;
  appendPersonaSummaryDom(eventsStoryModalSummary);

  const src =
    lastLookedUpProfile && Array.isArray(lastLookedUpProfile.eventsStory) && lastLookedUpProfile.eventsStory.length
      ? lastLookedUpProfile.eventsStory
      : lastLookedUpProfile && Array.isArray(lastLookedUpProfile.events)
        ? lastLookedUpProfile.events
        : [];
  const ordered = sortEventsChronologicalAsc(src);
  const win = getJourneyStoryWindowBoundsFromUi();
  const storyEvents = win.active ? filterEventsByJourneyWindow(ordered, win.startMs, win.endMs) : ordered;

  if (typeof journeyModalRenderer === 'function') {
    setDrawerRefreshError('Journey', null);
    try {
      if (journeyModalRenderer({
        panel: eventsStoryModalPanel, track: eventsStoryModalTrack, summary: eventsStoryModalSummary,
        events: storyEvents, allEvents: ordered, windowActive: !!win.active,
        profile: lastLookedUpProfile, helpers: journeyRendererHelpers,
      }) === true) {
        journeyModalGroups = [];
        journeyModalStep = 0;
        if (eventsStoryModalControlsWrap) eventsStoryModalControlsWrap.hidden = true;
        if (eventsStoryModalStepMeta) eventsStoryModalStepMeta.textContent = '';
        return;
      }
    } catch (err) {
      labLog('error', 'journey renderer failed', { message: err.message });
      setDrawerRefreshError('Journey', err);
      eventsStoryModalTrack.replaceChildren();
      const error = document.createElement('p');
      error.textContent = 'Journey presentation is unavailable. Close and reopen to retry.';
      eventsStoryModalTrack.appendChild(error);
      if (eventsStoryModalControlsWrap) eventsStoryModalControlsWrap.hidden = true;
      return;
    }
  }

  eventsStoryModalTrack.innerHTML = '';
  if (!ordered.length) {
    const empty = document.createElement('p');
    empty.className = 'aep-profile-drawer-events-story-empty';
    empty.textContent = 'No experience events loaded yet. Look up a profile to see the journey.';
    eventsStoryModalTrack.appendChild(empty);
    if (eventsStoryModalControlsWrap) eventsStoryModalControlsWrap.hidden = true;
    journeyModalGroups = [];
    journeyModalStep = 0;
    if (eventsStoryModalStepMeta) eventsStoryModalStepMeta.textContent = '';
    return;
  }
  if (!storyEvents.length) {
    const empty = document.createElement('p');
    empty.className = 'aep-profile-drawer-events-story-empty';
    empty.textContent = 'No events in this window. Adjust the story range or choose All.';
    eventsStoryModalTrack.appendChild(empty);
    if (eventsStoryModalControlsWrap) eventsStoryModalControlsWrap.hidden = true;
    journeyModalGroups = [];
    journeyModalStep = 0;
    if (eventsStoryModalStepMeta) eventsStoryModalStepMeta.textContent = '';
    return;
  }
  if (eventsStoryModalControlsWrap) eventsStoryModalControlsWrap.hidden = false;

  journeyModalGroups = groupJourneyInstantsByTimestampMs(storyEvents);
  journeyModalStep = 0;

  const strip = document.createElement('div');
  strip.className = 'aep-profile-drawer-journey-strip';
  strip.setAttribute('role', 'list');

  journeyModalGroups.forEach((g, idx) => {
    if (idx > 0) {
      const conn = document.createElement('span');
      conn.className = 'aep-profile-drawer-journey-connector';
      conn.setAttribute('data-journey-connector-before', String(idx));
      conn.setAttribute('aria-hidden', 'true');
      conn.textContent = '\u2192';
      strip.appendChild(conn);
    }

    const col = document.createElement('section');
    col.className = 'aep-profile-drawer-journey-instant';
    col.setAttribute('data-journey-instant', String(idx));
    col.setAttribute('role', 'listitem');

    const timeBlock = document.createElement('header');
    timeBlock.className = 'aep-profile-drawer-journey-time';
    const timeP = document.createElement('p');
    timeP.className = 'aep-profile-drawer-journey-time-label';
    timeP.textContent = g.instantMs == null ? '—' : formatEventTimelineDate(g.instantMs);
    const cnt = document.createElement('p');
    cnt.className = 'aep-profile-drawer-journey-time-meta';
    cnt.textContent = g.events.length > 1 ? `${g.events.length} parallel` : 'Single event';
    timeBlock.appendChild(timeP);
    timeBlock.appendChild(cnt);

    const cardsWrap = document.createElement('div');
    cardsWrap.className = 'aep-profile-drawer-journey-cards';
    g.events.forEach((ev) => {
      const card = document.createElement('article');
      card.className = 'aep-profile-drawer-journey-card';
      const thumb = document.createElement('div');
      fillDrawerEventThumbElement(
        thumb,
        ev,
        'aep-profile-drawer-event-thumb aep-profile-drawer-journey-card-thumb',
      );
      const body = document.createElement('div');
      body.className = 'aep-profile-drawer-journey-card-body';
      const tp = document.createElement('span');
      tp.className = 'aep-profile-drawer-journey-touchpoint';
      tp.textContent = formatJourneyTouchpoint(ev);
      const h3 = document.createElement('h3');
      h3.className = 'aep-profile-drawer-journey-card-title';
      h3.textContent = formatExperienceEventDisplayTitle(ev);
      body.appendChild(tp);
      body.appendChild(h3);
      card.appendChild(thumb);
      card.appendChild(body);
      cardsWrap.appendChild(card);
    });

    const spine = document.createElement('div');
    spine.className = 'aep-profile-drawer-journey-spine-node';
    const dot = document.createElement('span');
    dot.className = 'aep-profile-drawer-journey-dot';
    spine.appendChild(dot);

    col.appendChild(timeBlock);
    col.appendChild(cardsWrap);
    col.appendChild(spine);
    strip.appendChild(col);
  });

  eventsStoryModalTrack.appendChild(strip);

  const touches = uniqueJourneyTouchpoints(storyEvents);
  const hint = document.createElement('p');
  hint.className = 'aep-profile-drawer-journey-touchpoints-hint';
  hint.textContent = touches.length ? `Touchpoints in this journey: ${touches.join(', ')}.` : '';
  eventsStoryModalTrack.appendChild(hint);

  applyJourneyStepVisibility();
}

function openProfileDrawerEventsStoryModal() {
  ensureProfileDrawerEventsStoryModal();
  if (!eventsStoryModalBackdrop || !eventsStoryModalPanel || !profileDrawerEventsStoryBadge) return;
  closeAudiencesModal();
  closeIdentityGraphModal();

  eventsStoryModalLastFocus = /** @type {HTMLElement} */ (document.activeElement);
  renderProfileDrawerEventsStoryModalContent();

  eventsStoryModalBackdrop.hidden = false;
  eventsStoryModalBackdrop.setAttribute('aria-hidden', 'false');
  eventsStoryModalOpen = true;
  profileDrawerEventsStoryBadge.setAttribute('aria-expanded', 'true');
  document.body.classList.add('aep-profile-drawer-events-story-open');

  window.setTimeout(function () {
    if (eventsStoryModalPanel) eventsStoryModalPanel.focus();
  }, 0);
}

function closeProfileDrawerEventsStoryModal() {
  if (!eventsStoryModalBackdrop || !profileDrawerEventsStoryBadge) return;
  eventsStoryModalBackdrop.hidden = true;
  eventsStoryModalBackdrop.setAttribute('aria-hidden', 'true');
  eventsStoryModalOpen = false;
  profileDrawerEventsStoryBadge.setAttribute('aria-expanded', 'false');
  document.body.classList.remove('aep-profile-drawer-events-story-open');
  const ret = eventsStoryModalLastFocus;
  eventsStoryModalLastFocus = null;
  if (ret && typeof ret.focus === 'function') {
    try {
      ret.focus();
    } catch {
      /* noop */
    }
  }
}

function onProfileDrawerEventsStoryKeydown(e) {
  if (identityGraphModalOpen) {
    if (e.key === 'Escape') {
      e.preventDefault();
      closeIdentityGraphModal();
    }
    return;
  }
  if (audiencesModalOpen) {
    if (e.key === 'Escape') {
      e.preventDefault();
      closeAudiencesModal();
    }
    return;
  }
  if (!eventsStoryModalOpen) return;
  const tag = e.target && e.target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
  if (e.key === 'Escape') {
    e.preventDefault();
    closeProfileDrawerEventsStoryModal();
    return;
  }
  const maxIdx = Math.max(0, journeyModalGroups.length - 1);
  if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
    if (journeyModalStep >= maxIdx) return;
    e.preventDefault();
    journeyModalStep = Math.min(maxIdx, journeyModalStep + 1);
    applyJourneyStepVisibility();
  } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
    if (journeyModalStep <= 0) return;
    e.preventDefault();
    journeyModalStep = Math.max(0, journeyModalStep - 1);
    applyJourneyStepVisibility();
  } else if (e.key === 'End') {
    e.preventDefault();
    journeyModalStep = maxIdx;
    applyJourneyStepVisibility();
  } else if (e.key === 'Home') {
    e.preventDefault();
    journeyModalStep = 0;
    applyJourneyStepVisibility();
  }
}

function decisioningDisplayCardFields(ev) {
  const sandbox = getSandboxParam();
  return (drawerAttribution()?.items(ev) || []).flatMap(item => {
    const offer = item.offer || tuiDecisionNames.get(sandbox + '|offer-items|' + item.offerId)?.name;
    const strategy = item.strategy || tuiDecisionNames.get(sandbox + '|selection-strategies|' + item.strategyId)?.name;
    return [...(offer ? [['Offer', offer]] : []), ...(strategy ? [['Strategy', strategy]] : [])];
  });
}

function drawerAttribution() {
  return _config.eventAttribution || global.AepProfileDrawerAttribution || global.TuiDecisioningAttribution;
}

function appendDrawerEventTimelineItem(ev) {
  const item = document.createElement('article');
  item.className = 'aep-profile-drawer-event-item';

  const thumb = document.createElement('div');
  fillDrawerEventThumbElement(thumb, ev);

  const textWrap = document.createElement('div');
  const timeEl = document.createElement('span');
  timeEl.className = 'aep-profile-drawer-event-time';
  timeEl.textContent = formatEventTimelineDate(ev && ev.timestamp);

  const titleEl = document.createElement('strong');
  titleEl.className = 'aep-profile-drawer-event-title';
  const titleText = formatExperienceEventDisplayTitle(ev);
  titleEl.textContent = titleText && String(titleText).trim() ? titleText : drawerEventTitleFallback(ev);
  const contentCard = drawerAttribution()?.contentCard?.(ev);

  const subEl = document.createElement('span');
  subEl.className = 'aep-profile-drawer-event-sub';
  const armcomSite = deriveArmcomSiteIdFromRows(ev && ev.rows);
  if (armcomSite) {
    subEl.classList.add('aep-profile-drawer-event-sub--armcom');
    if (armcomSite.includes('developer')) {
      subEl.classList.add('aep-profile-drawer-event-sub--armcom-developer');
    } else {
      subEl.classList.add('aep-profile-drawer-event-sub--armcom-main');
    }
  }
  const subText = contentCard ? 'Content Card' : formatDrawerEventChannelDisplay(ev);
  subEl.textContent = subText && String(subText).trim() ? subText : 'Digital touchpoint';

  textWrap.appendChild(timeEl);
  textWrap.appendChild(titleEl);
  decisioningDisplayCardFields(ev).forEach(([label, value]) => {
    const detailEl = document.createElement('span');
    detailEl.className = 'aep-profile-drawer-event-decision-detail';
    detailEl.textContent = `${label}: ${value}`;
    textWrap.appendChild(detailEl);
  });
  appendLoyaltyEventContext(textWrap, ev);
  if (contentCard || String((ev && ev.eventType) || (ev && ev.eventName) || '').trim().toLowerCase() !== 'decisioning.propositiondisplay') {
    textWrap.appendChild(subEl);
  }
  item.appendChild(thumb);
  item.appendChild(textWrap);
  profileDrawerEvents.appendChild(item);
}

function renderEventTimeline(events) {
  if (!profileDrawerEvents) return;
  ensureProfileDrawerEventsHeadingRow();
  if (_config.eventTimeline === 'compact' && document.body.classList.contains('decisioning-profile-hero')) {
    renderCompactEventTimeline(events);
    return;
  }
  profileDrawerEvents.innerHTML = '';
  // Profile `events` are already filtered in load/poll — do not re-run dedupe here (double-filter can zero the list while count badge was set from stored length).
  const list = Array.isArray(events) ? events.slice(0, 5) : [];
  if (!list.length) {
    updateProfileDrawerEventsStoryBadgeCount(0);
    const p = document.createElement('p');
    p.textContent = 'No events found for this profile';
    profileDrawerEvents.appendChild(p);
    return;
  }

  renderClassicEventItems(list);
}

const tuiCampaignNames = new Map();
const tuiDecisionNames = new Map();

function resolveTuiDecisionName(entityType, id, sandbox) {
  const key = sandbox + '|' + entityType + '|' + id;
  let entry = tuiDecisionNames.get(key);
  if (!entry || entry.expires < Date.now()) {
    entry = { expires: Date.now() + 60000 };
    entry.promise = fetch('/api/decisioning/catalog/get?entity_type=' + encodeURIComponent(entityType) +
      '&id=' + encodeURIComponent(id) + sandbox)
      .then(async response => {
        if (!response.ok) throw new Error('Decision name lookup failed (HTTP ' + response.status + ')');
        const data = await response.json();
        if (!data.ok || data.id !== id || !data.item?.name || data.item.name === '(unnamed)' || data.item.name === id) {
          throw new Error('Decision name unavailable for ' + id);
        }
        entry.name = String(data.item.name);
        return entry.name;
      })
      .catch(error => {
        labLog('warn', 'TUI decision attribution lookup failed', { message: error.message });
        return null;
      });
    tuiDecisionNames.set(key, entry);
  }
  return entry.promise;
}

function appendTuiDecisionItems(text, title, ev) {
  const items = drawerAttribution()?.items(ev) || [];
  const append = value => {
    const line = document.createElement('span');
    line.className = 'aep-profile-drawer-event-decision-detail';
    line.textContent = value;
    text.appendChild(line);
    return line;
  };
  const updateTitle = () => {
    title.textContent = items.length ? items.map(item => item.offer || (item.offerId ? 'Resolving offer name' : 'Offer name unavailable')).join(' / ')
      : 'Decision displayed / offer not returned on event';
    title.title = items.map(item => [item.offer, item.offerId].filter(Boolean).join('\n')).join('\n');
  };
  updateTitle();
  const strategies = new Map();
  for (const item of items) {
    if (item.strategy || item.strategyId) strategies.set(item.strategyId || item.strategy, item);
  }
  if (!strategies.size) append('Strategy: not returned on event');
  const sandbox = getSandboxParam();
  for (const item of items) {
    if (!item.offer && item.offerId) {
      resolveTuiDecisionName('offer-items', item.offerId, sandbox).then(name => {
        if (!title.isConnected || sandbox !== getSandboxParam()) return;
        item.offer = name || 'Offer name unavailable';
        updateTitle();
      });
    }
  }
  for (const item of strategies.values()) {
    const strategy = append(item.strategy ? 'Won via ' + item.strategy : 'Resolving strategy name');
    strategy.title = [item.strategy, item.strategyId].filter(Boolean).join('\n');
    if (!item.strategy && item.strategyId) {
      resolveTuiDecisionName('selection-strategies', item.strategyId, sandbox).then(name => {
        if (!strategy.isConnected || sandbox !== getSandboxParam()) return;
        strategy.textContent = name ? 'Won via ' + name : 'Strategy name unavailable';
        strategy.title = [name, item.strategyId].filter(Boolean).join('\n');
      });
    }
  }
}

function appendTuiAttribution(text, ev) {
  const attribution = drawerAttribution();
  if (!attribution) return;
  const append = value => {
    const line = document.createElement('span');
    line.className = 'aep-profile-drawer-event-decision-detail';
    line.textContent = value;
    text.appendChild(line);
    return line;
  };
  const details = attribution.details(ev);
  if (!details.some(detail => detail.campaignName || detail.campaignId)) append('Campaign: attribution unavailable');
  const deliveries = new Set();
  const campaigns = new Map();
  for (const detail of details) {
    if (detail.delivery && !deliveries.has(detail.delivery)) {
      append('Delivery: ' + detail.delivery);
      deliveries.add(detail.delivery);
    }
    if (!detail.campaignId && !detail.campaignName) continue;
    const key = detail.campaignId || 'name:' + detail.campaignName;
    if (!campaigns.has(key) || detail.campaignName) campaigns.set(key, detail);
  }
  for (const detail of campaigns.values()) {
    if (detail.campaignName) {
      append('Campaign: ' + detail.campaignName);
    } else if (detail.campaignId) {
      const line = append('Campaign: resolving… (' + detail.campaignId + ')');
      const sandbox = getSandboxParam();
      const key = sandbox + '|' + detail.campaignId;
      let entry = tuiCampaignNames.get(key);
      if (!entry || entry.expires < Date.now()) {
        entry = { expires: Date.now() + 60000 };
        entry.promise = fetch('/api/campaign-name?id=' + encodeURIComponent(detail.campaignId) + sandbox)
          .then(async response => {
            if (!response.ok) throw new Error('Campaign lookup failed (HTTP ' + response.status + ')');
            const data = await response.json();
            if (!data.name) throw new Error('Campaign name unavailable for ' + detail.campaignId);
            return String(data.name);
          })
          .catch(error => {
            labLog('warn', 'TUI campaign attribution lookup failed', { message: error.message });
            return null;
          });
        tuiCampaignNames.set(key, entry);
      }
      entry.promise.then(name => {
        if (line.isConnected && sandbox === getSandboxParam()) {
          line.textContent = name ? 'Campaign: ' + name : 'Campaign: name unavailable (' + detail.campaignId + ')';
        }
      });
    }
  }
  const preview = attribution.preview(ev);
  if (preview) append('Preview: ' + preview);
}

function appendLoyaltyEventContext(text, ev) {
  const challenge = drawerAttribution()?.loyalty?.(ev);
  if (!challenge) return;
  const append = value => {
    const line = document.createElement('span');
    line.className = 'aep-profile-drawer-event-decision-detail';
    line.textContent = value;
    text.appendChild(line);
    return line;
  };
  append('Loyalty challenge: ' + (challenge.name || challenge.id)).title = challenge.id;
  const metadata = challenge.metadata;
  if (metadata.taskId) append('Task: ' + (metadata.taskName || metadata.taskId)).title = metadata.taskId;
  if (metadata.cardTitle) append('Content Card: ' + metadata.cardTitle);
  if (metadata.consequenceId) append('Consequence: ' + metadata.consequenceId);
  if (metadata.interactId) append('Action: ' + metadata.interactId);
  if (metadata.signupOutcome) append('Signup API: ' + metadata.signupOutcome);
  if (metadata.contextType === 'spendDemoPurchase') append('Demo purchase context; qualification not confirmed by this event.');
  const rows = Array.isArray(ev.rows) ? ev.rows : [];
  for (const field of ['id', 'items.0.id', 'scopeDetails.activity.id', 'scopeDetails.activity.name']) {
    const row = rows.find(row => new RegExp('^(?:xdm\\.)?_experience\\.decisioning\\.propositions?\\.0\\.' +
      field.replace(/\./g, '\\.') + '$').test(row.path || ''));
    if (row?.value) append(({ id: 'Proposition', 'items.0.id': 'Item',
      'scopeDetails.activity.id': 'Adobe activity ID', 'scopeDetails.activity.name': 'Adobe activity' })[field] + ': ' + row.value);
  }
}
function renderCompactEventTimeline(events) {
  const heading = getProfileDrawerEventsHeadingRow();
  heading.querySelector('h2').textContent = 'Last Events';
  const story = lastLookedUpProfile && lastLookedUpProfile.eventsStory;
  const all = Array.isArray(story) && story.length ? story : Array.isArray(events) ? events : [];
  const list = all.slice(0, 5);
  profileDrawerEvents.replaceChildren();
  for (const [index, ev] of list.entries()) {
    appendDrawerEventTimelineItem(ev);
    const card = profileDrawerEvents.lastElementChild;
    const decisionKind = drawerAttribution()?.kind?.(ev);
    const isDisplay = decisionKind === 'display' ||
      String(ev.eventType || ev.eventName || '').toLowerCase() === 'decisioning.propositiondisplay';
    if (isDisplay) card.classList.add('aep-event-decision');
    if (index === 0) card.classList.add('aep-event-latest');
    const text = card.lastElementChild;
    const time = text.querySelector('.aep-profile-drawer-event-time');
    const fullDate = time.textContent;
    time.title = fullDate;
    time.textContent = fullDate.includes(', ') ? fullDate.split(', ')[1] : fullDate;
    const title = text.querySelector('.aep-profile-drawer-event-title');
    title.title = title.textContent;
    text.querySelectorAll('.aep-profile-drawer-event-decision-detail').forEach(node => node.remove());
    const contentCard = drawerAttribution()?.contentCard?.(ev);
    if (isDisplay && !contentCard || ['send', 'interact'].includes(decisionKind) &&
        drawerAttribution()?.items(ev).some(item => item.wrapperItemId || String(item.offerId).startsWith('dps:'))) {
      appendTuiDecisionItems(text, title, ev);
      appendTuiAttribution(text, ev);
    }
    appendLoyaltyEventContext(text, ev);
    const sub = text.querySelector('.aep-profile-drawer-event-sub') || document.createElement('span');
    sub.className = 'aep-profile-drawer-event-sub';
    const eventType = ({ display: 'PropositionDisplay', send: 'PropositionDelivery (send)',
      interact: 'PropositionInteract', dismiss: 'PropositionDismiss' })[decisionKind] ||
      (isDisplay ? 'PropositionDisplay' : String(ev.eventType || ev.eventName || 'Experience event'));
    sub.textContent = (contentCard ? 'Content Card' : formatDrawerEventChannelDisplay(ev)) +
      ' · ' + eventType + ' · ' + fullDate.split(', ')[0];
    sub.title = sub.textContent;
    text.appendChild(sub);
  }
  if (!list.length) {
    const empty = document.createElement('p');
    empty.textContent = 'No events found for this profile';
    profileDrawerEvents.appendChild(empty);
  }
  updateProfileDrawerEventsStoryBadgeCount(list.length);
}

function renderClassicEventItems(list) {
  let renderedCount = 0;
  list.forEach((ev) => {
    if (!ev || typeof ev !== 'object') return;
    try {
      appendDrawerEventTimelineItem(ev);
      renderedCount += 1;
    } catch (err) {
      if (typeof console !== 'undefined' && typeof console.warn === 'function') {
        console.warn('[aep-profile-drawer] LAST EVENTS row render failed; showing fallback label', err, ev);
      }
      try {
        appendDrawerEventTimelineItem({
          eventType: String((ev && ev.eventType) || (ev && ev.eventName) || 'Experience Event'),
          eventName: ev && ev.eventName,
          timestamp: ev && ev.timestamp,
          rows: ev && ev.rows,
        });
        renderedCount += 1;
      } catch (fallbackErr) {
        if (typeof console !== 'undefined' && typeof console.error === 'function') {
          console.error('[aep-profile-drawer] LAST EVENTS fallback row failed', fallbackErr, ev);
        }
      }
    }
  });

  if (renderedCount === 0 && list.length > 0) {
    if (typeof console !== 'undefined' && typeof console.warn === 'function') {
      console.warn('[aep-profile-drawer] LAST EVENTS had items but rendered zero rows', list);
    }
    list.forEach((ev) => {
      if (!ev || typeof ev !== 'object') return;
      appendDrawerEventTimelineItem({
        eventType: String((ev && ev.eventType) || (ev && ev.eventName) || 'Page view'),
        eventName: ev && ev.eventName,
        timestamp: ev && ev.timestamp,
        rows: ev && ev.rows,
      });
      renderedCount += 1;
    });
  }

  updateProfileDrawerEventsStoryBadgeCount(renderedCount);
  if (renderedCount === 0) {
    const p = document.createElement('p');
    p.textContent = 'No events found for this profile';
    profileDrawerEvents.appendChild(p);
  }
}

/** Hide application.login in the drawer timeline when it fired within this window (e.g. same session sign-in). */
const DRAWER_HIDE_APPLICATION_LOGIN_MS = 5 * 60 * 1000;

let _lastApplicationLoginSentAt = 0;
let _lastApplicationLoginSentKey = '';

function eventTimestampMsForDrawer(ev) {
  if (!ev || ev.timestamp == null) return null;
  const t = typeof ev.timestamp === 'number' ? ev.timestamp : parseInt(ev.timestamp, 10);
  return Number.isFinite(t) ? t : null;
}

function profileLastModifiedMs(profile) {
  const p = profile || null;
  const v = p && p.lastModifiedAt;
  if (v == null || v === '') return null;
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  const d = new Date(v);
  const ms = d.getTime();
  return Number.isNaN(ms) ? null : ms;
}

/**
 * Flattened experience-event rows + channel heuristics → possible identity fragments (no UPS link timestamps).
 * @param {Record<string, unknown>} ev
 * @param {string} profileEmailLower
 * @returns {Array<{ namespace: string, value: string }>}
 */
function extractIdentityHintsFromExperienceEvent(ev, profileEmailLower) {
  const hints = [];
  const rows = Array.isArray(ev && ev.rows) ? ev.rows : [];
  const em = String(profileEmailLower || '').trim().toLowerCase();

  for (const r of rows) {
    const p = String(r.path || '').toLowerCase();
    const val = String(r.value || '').trim();
    if (!val) continue;
    if (p.includes('identitymap')) {
      const m = p.match(/identitymap\.([^.]+)/);
      if (m && /\.(id|xid)$/i.test(p)) {
        hints.push({ namespace: m[1], value: val });
      }
    }
    if (p.includes('ecid') && /\d/.test(val)) {
      const dig = val.replace(/\D/g, '');
      if (dig.length >= 10) hints.push({ namespace: 'ECID', value: dig });
    }
    if ((p.includes('email') || p.includes('mail')) && val.includes('@') && val.length < 320) {
      hints.push({ namespace: 'Email', value: val });
    }
    if (
      (p.includes('phone') || p.includes('mobile') || p.includes('sms')) &&
      /^\+?[\d\s().-]{8,32}$/.test(val)
    ) {
      hints.push({ namespace: 'Phone', value: val });
    }
  }

  const msgKind = aepProfileDrawerMessageChannelKind(ev);
  if (msgKind === 'email' && em) {
    hints.push({ namespace: 'Email', value: em });
  }
  if (msgKind === 'push') {
    for (const r of rows) {
      const p = String(r.path || '').toLowerCase();
      if (!p.includes('push') && !p.includes('token')) continue;
      const val = String(r.value || '').trim();
      if (val.length >= 8 && val.length < 400) {
        hints.push({ namespace: 'Push', value: val });
        break;
      }
    }
  }

  const typeRaw = String((ev && ev.eventType) || (ev && ev.eventName) || '')
    .trim()
    .toLowerCase();
  if (typeRaw.startsWith('web') || typeRaw.includes('web.')) {
    for (const r of rows) {
      const p = String(r.path || '').toLowerCase();
      if (!p.includes('ecid')) continue;
      const val = String(r.value || '').trim();
      const dig = val.replace(/\D/g, '');
      if (dig.length >= 10) hints.push({ namespace: 'ECID', value: dig });
    }
  }

  const dedup = new Map();
  for (const h of hints) {
    const k = identityStableKey(h);
    if (!dedup.has(k)) dedup.set(k, h);
  }
  return Array.from(dedup.values());
}

/**
 * Build slider bounds + first-seen ms per stable identity key (inferred from events; consent-only ids at timeline end).
 * @param {Record<string, unknown> | null} profile
 * @param {unknown[] | null} events
 */
function buildIdentityTimelineModel(profile, events) {
  const now = Date.now();
  const profileIdentities = realIdentitiesForGraph(
    profile && Array.isArray(profile.identities) ? profile.identities : [],
  );
  const emailLo =
    profile && profile.email != null ? String(profile.email).trim().toLowerCase() : '';

  const story = Array.isArray(events) ? events.slice() : [];
  story.sort((a, b) => (eventTimestampMsForDrawer(a) || 0) - (eventTimestampMsForDrawer(b) || 0));

  /** @type {Map<string, { firstSeenMs: number, synthetic: boolean }>} */
  const firstSeen = new Map();

  function recordAt(entry, ts) {
    if (!entry || ts == null || !Number.isFinite(ts)) return;
    const list = realIdentitiesForGraph([entry]);
    if (!list.length) return;
    const ent = list[0];
    const k = identityStableKey(ent);
    const prev = firstSeen.get(k);
    if (!prev || ts < prev.firstSeenMs) {
      firstSeen.set(k, { firstSeenMs: ts, synthetic: false });
    }
  }

  for (const ev of story) {
    const ts = eventTimestampMsForDrawer(ev);
    if (ts == null) continue;
    for (const h of extractIdentityHintsFromExperienceEvent(ev, emailLo)) {
      recordAt(h, ts);
    }
  }

  const eventTimes = story.map((e) => eventTimestampMsForDrawer(e)).filter((t) => t != null && Number.isFinite(t));
  const lastEvTs = eventTimes.length ? Math.max.apply(null, eventTimes) : null;
  const lm = profileLastModifiedMs(profile);
  let timelineMaxMs = Math.max(now, lastEvTs || 0, lm || 0);
  if (!Number.isFinite(timelineMaxMs) || timelineMaxMs <= 0) timelineMaxMs = now;

  for (const ent of profileIdentities) {
    const k = identityStableKey(ent);
    if (!firstSeen.has(k)) {
      firstSeen.set(k, { firstSeenMs: timelineMaxMs, synthetic: true });
    }
  }

  let timelineMinMs = timelineMaxMs;
  for (const ev of story) {
    const ts = eventTimestampMsForDrawer(ev);
    if (ts != null && ts < timelineMinMs) timelineMinMs = ts;
  }
  for (const rec of firstSeen.values()) {
    if (rec.firstSeenMs < timelineMinMs) timelineMinMs = rec.firstSeenMs;
  }
  if (!Number.isFinite(timelineMinMs) || timelineMinMs >= timelineMaxMs) {
    timelineMinMs = timelineMaxMs - 86400000;
  }

  const byKey = new Map();
  for (const ent of profileIdentities) {
    const k = identityStableKey(ent);
    byKey.set(k, { entry: ent, ...(firstSeen.get(k) || { firstSeenMs: timelineMaxMs, synthetic: true }) });
  }

  return {
    timelineMinMs,
    timelineMaxMs,
    byKey,
    profileIdentities,
    hasEventSignal: story.length > 0,
  };
}

function identityGraphVisibleIdentitiesAtMs(model, ms) {
  if (!model || !model.byKey || !Array.isArray(model.profileIdentities)) return [];
  const t = Number(ms);
  if (!Number.isFinite(t)) return [];
  const out = [];
  for (const ent of model.profileIdentities) {
    const k = identityStableKey(ent);
    const rec = model.byKey.get(k);
    const fs = rec && rec.firstSeenMs != null ? rec.firstSeenMs : model.timelineMaxMs;
    if (fs <= t) out.push(ent);
  }
  return out;
}

function formatIdentityGraphModalAsOf(ms) {
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('en-GB', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
}

function isDrawerApplicationLoginEvent(ev) {
  const raw = String((ev && ev.eventType) || (ev && ev.eventName) || '')
    .toLowerCase()
    .replace(/\s+/g, '');
  return raw === 'application.login' || raw.includes('application.login');
}

/** Remove application.login events from the last 5 minutes before picking the top 5 for the panel. */
function filterRecentApplicationLoginForDrawer(events) {
  if (!Array.isArray(events) || !events.length) return events;
  const now = Date.now();
  return events.filter((ev) => {
    if (!isDrawerApplicationLoginEvent(ev)) return true;
    const ts = eventTimestampMsForDrawer(ev);
    if (ts == null) return true;
    const ageMs = now - ts;
    if (ageMs < 0) return true;
    return ageMs > DRAWER_HIDE_APPLICATION_LOGIN_MS;
  });
}

/** Full event list for metrics + timeline (same API as Profile Viewer Events tab). */
async function fetchProfileEventsList(email, namespaceOverride) {
  if (!email) return [];
  const ns =
    namespaceOverride != null && String(namespaceOverride).trim()
      ? String(namespaceOverride).trim().toLowerCase()
      : getNamespaceForDrawer(email);
  try {
    const res = await fetch(
      '/api/profile/events?identifier=' +
        encodeURIComponent(email) +
        '&namespace=' +
        encodeURIComponent(ns) +
        getSandboxParam() +
        (_config.realtimeEvents ? '&realtime=true' : ''),
      { cache: 'no-store' },
    );
    if (!res.ok) throw new Error('Events lookup failed (HTTP ' + res.status + ')');
    const data = await res.json();
    if (!Array.isArray(data.events)) throw new Error('Events lookup returned an invalid event list');
    const events = data.events;
    events.sort((a, b) => {
      const at = a && a.timestamp != null ? Number(a.timestamp) : 0;
      const bt = b && b.timestamp != null ? Number(b.timestamp) : 0;
      return bt - at;
    });
    return events;
  } catch (error) {
    labLog('error', 'events lookup failed', { message: error.message, namespace: ns });
    throw error;
  }
}

function augmentGeneratorRequestBody(body) {
  const b = body && typeof body === 'object' ? body : {};
  if (typeof global.AepDemoGeneratorTargets !== 'undefined' && global.AepDemoGeneratorTargets.augmentGeneratorPostBody) {
    return global.AepDemoGeneratorTargets.augmentGeneratorPostBody(b);
  }
  if (!b.sandbox && typeof global.AepGlobalSandbox !== 'undefined' && typeof global.AepGlobalSandbox.getSandboxName === 'function') {
    const s = String(global.AepGlobalSandbox.getSandboxName() || '').trim();
    if (s) b.sandbox = s;
  }
  return b;
}

function sendApplicationLoginExperienceEvent(email, getSelectedGeneratorTarget) {
  const emailTrim = String(email || '').trim();
  const ecidEl = document.getElementById('infoEcid');
  const ecidText = ecidEl ? String(ecidEl.textContent || '').trim() : '';
  const ecid =
    ecidText && ecidText !== '—' && ecidText !== '-' && /^\d+$/.test(ecidText) && ecidText.length >= 10 ? ecidText : null;
  const dedupeKey = emailTrim.toLowerCase() + '|' + (ecid || '');
  const now = Date.now();
  if (
    dedupeKey &&
    dedupeKey === _lastApplicationLoginSentKey &&
    now - _lastApplicationLoginSentAt < DRAWER_HIDE_APPLICATION_LOGIN_MS
  ) {
    return Promise.resolve(null);
  }
  const target = typeof getSelectedGeneratorTarget === 'function' ? getSelectedGeneratorTarget() : null;
  const body = {
    targetId: target ? target.id : undefined,
    email: emailTrim,
    eventType: 'application.login',
    viewName: _config.viewName || 'Demo',
    viewUrl: typeof window !== 'undefined' ? window.location.href.split('?')[0] : '',
    channel: 'Web',
  };
  if (ecid) body.ecid = ecid;
  const postBody = augmentGeneratorRequestBody(body);
  return fetch('/api/events/generator', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(postBody),
  }).then((res) => {
    return res
      .json()
      .catch(() => ({}))
      .then((data) => {
        if (!res.ok) throw new Error(data.error || data.message || 'Request failed.');
        _lastApplicationLoginSentKey = dedupeKey;
        _lastApplicationLoginSentAt = Date.now();
        return data;
      });
  });
}

let profileLookupInFlight = null;

function loadProfileDataForDrawer(email, options) {
  const opts = options || {};
  const identifier = String(email || '').trim();
  if (!identifier || isVisitorResetBlocked()) return loadProfileDataForDrawerInner(email, opts);
  const key = JSON.stringify([identifier, resolveLookupNamespace(identifier, opts), getDrawerNamespaceSelection(),
    getSandboxParam(), drawerVisitorRevision]);
  if (profileLookupInFlight && profileLookupInFlight.key === key &&
      profileLookupInFlight.version === profileContextVersion) {
    labLog('info', 'joining pending profile lookup', { namespace: getNamespaceForDrawer(identifier) });
    profileLookupInFlight.callers.push(opts);
    return profileLookupInFlight.promise;
  }
  const operation = { key, callers: [opts], version: null, promise: null };
  const promise = loadProfileDataForDrawerInner(email, {
    ...opts,
    onUserMessage: (text, type) => {
      const notified = new Set();
      for (const caller of operation.callers) {
        const notify = typeof caller.onUserMessage === 'function' ? caller.onUserMessage
          : caller.updateMessage && typeof _config.messageSetter === 'function' ? _config.messageSetter : null;
        if (notify && !notified.has(notify)) { notified.add(notify); notify(text, type); }
      }
    },
  });
  operation.version = profileContextVersion;
  operation.promise = promise.finally(() => {
    if (profileLookupInFlight === operation) profileLookupInFlight = null;
  });
  profileLookupInFlight = operation;
  return operation.promise;
}

/**
 * Load consent + audiences + events and refresh the bottom drawer (and ECID hint).
 * @param {string} email
 * @param {{
 *   onUserMessage?: (text: string, type?: string) => void,
 *   addEmailOnSuccess?: boolean,
 *   updateMessage?: boolean,
 *   namespace?: string,
 * }} [options]
 * @returns {Promise<boolean>} Resolves true after a successful consent response (demo pages).
 */
async function loadProfileDataForDrawerInner(email, options) {
  const opts = options || {};
  if (isVisitorResetBlocked()) {
    const message = 'Visitor identity is being reset or has changed. Reload or finish reset before profile lookup.';
    labLog('warn', message, {});
    if (typeof opts.onUserMessage === 'function') opts.onUserMessage(message, 'error');
    else if (typeof _config.messageSetter === 'function') _config.messageSetter(message, 'error');
    return false;
  }
  const visitorRevision = drawerVisitorRevision;
  const emailTrim = String(email || '').trim();
  if (!emailTrim) {
    labLog('warn', 'profile lookup skipped — empty identifier', {});
    return false;
  }

  const ns = resolveLookupNamespace(emailTrim, opts);
  const sandbox = getSandboxParam();
  const sameProfile = profileRequestContext && profileRequestContext.identifier === emailTrim &&
    profileRequestContext.namespace === ns && profileRequestContext.sandbox === sandbox;
  const version = ++profileContextVersion;
  profileRequestContext = { identifier: emailTrim, namespace: ns, sandbox,
    namespaceSelection: getDrawerNamespaceSelection() };
  loadedProfileContext = null;
  stopEventsPoll();
  if (!sameProfile) {
    closeProfileDrawerEventsStoryModal();
    closeIdentityGraphModal();
    closeAudiencesModal();
    lastLookedUpProfile = null;
    drawerRefreshErrors.clear();
    cacheDomRefs();
    updateProfileDrawer(null);
  }
  setDrawerRefreshError('Profile', null);
  labLog('info', 'profile lookup start', { namespace: ns, identifierLength: emailTrim.length });

  _lastLoadedIdentifier = emailTrim;

  const messageFn =
    typeof opts.onUserMessage === 'function'
      ? opts.onUserMessage
      : opts.updateMessage && typeof _config.messageSetter === 'function'
        ? _config.messageSetter
        : null;
  const notifyUser =
    messageFn && global.AepLabDebug && typeof global.AepLabDebug.wrapMessageSetter === 'function'
      ? global.AepLabDebug.wrapMessageSetter(messageFn)
      : messageFn;

  _lastEventsPollIdentifier = emailTrim;
  _lastEventsPollNamespace = ns;
  try {
    const res = await fetch(
      '/api/profile/consent?identifier=' +
        encodeURIComponent(emailTrim) +
        '&namespace=' +
        encodeURIComponent(ns) +
        sandbox,
      { cache: 'no-store' },
    );
    const data = await res.json();
    if (!isCurrentDrawerContext(version)) return false;
    if (visitorRevision !== drawerVisitorRevision || isVisitorResetBlocked()) return false;
    if (!res.ok) {
      global.DemoActions?.profileError?.(data.message || data.error || 'Profile request failed (HTTP ' + res.status + ')');
      setDrawerRefreshError('Profile', data.message || data.error || 'Profile request failed (HTTP ' + res.status + ')');
      if (notifyUser) {
        let errMsg = String(data.message || data.error || 'Profile request failed.');
        const raw = String(errMsg || '');
        if (ns === 'ecid' && /entity not found|profile not found|not found/i.test(raw)) {
          errMsg =
            'No Unified Profile for this ECID yet (normal for a brand-new browser ID). Send at least one experience event to this sandbox, wait for ingestion, then try again — or look up by email.';
        }
        notifyUser(errMsg, 'error');
      }
      labLog('error', 'profile lookup failed', {
        namespace: ns,
        status: res.status,
        message: String(data.message || data.error || 'Profile request failed.'),
      });
      if (sameProfile && lastLookedUpProfile) startEventsPoll();
      return false;
    }
    if (data.found && (opts.addEmailOnSuccess || opts.updateMessage)) {
      if (typeof addRecentIdentifier === 'function') addRecentIdentifier(emailTrim, ns);
      else if (typeof addEmail === 'function') addEmail(emailTrim);
      if (typeof addEmail === 'function' && data.email) {
        const resolvedEmail = String(data.email).trim();
        if (resolvedEmail) addEmail(resolvedEmail);
      }
    }

    const ecidVal =
      data.ecid == null ? '' : Array.isArray(data.ecid) ? (data.ecid[0] != null ? String(data.ecid[0]) : '') : String(data.ecid);
    const incomingEcid = ecidVal && ecidVal.length >= 10 ? ecidVal : '';
    const digitsOnly = (s) => String(s || '').replace(/\D/g, '');
    const prevHintForSession = infoEcid ? String(infoEcid.textContent || '').trim() : '';
    const sessionEcidValid =
      prevHintForSession &&
      prevHintForSession !== '—' &&
      prevHintForSession !== '-' &&
      /^\d+$/.test(prevHintForSession) &&
      prevHintForSession.length >= 10;
    const sessionEcid = sessionEcidValid ? prevHintForSession : '';
    const lookupIsEcidNs = ns === 'ecid' && digitsOnly(emailTrim).length >= 10;
    const lookupByEmail = ns === 'email';

    if (infoEcid) {
      const prevHint = prevHintForSession;
      const sameBrowserEcid =
        lookupIsEcidNs && digitsOnly(emailTrim) === digitsOnly(prevHint) && prevHint !== '—' && prevHint !== '-';
      if (incomingEcid) {
        if (lookupByEmail && sessionEcidValid && digitsOnly(incomingEcid) !== digitsOnly(prevHint)) {
          infoEcid.textContent = prevHint;
        } else {
          infoEcid.textContent = incomingEcid;
        }
      } else if (sameBrowserEcid && !data.found) {
        infoEcid.textContent = prevHint;
      } else if (!incomingEcid && !data.found && sessionEcidValid) {
        infoEcid.textContent = prevHint;
      } else if (lookupByEmail && data.found && sessionEcidValid) {
        infoEcid.textContent = prevHint;
      } else if (!incomingEcid) {
        infoEcid.textContent = '—';
      }
    }

    audiencesLastRefreshAt = Date.now();
    const [audienceResult, eventsResult] = await Promise.allSettled([
      fetchAudienceMembership(emailTrim, ns),
      fetchProfileEventsList(emailTrim, ns),
    ]);
    if (!isCurrentDrawerContext(version)) return false;
    if (visitorRevision !== drawerVisitorRevision || isVisitorResetBlocked()) return false;
    const previousActivity = lastLookedUpProfile || {};
    const audiences = audienceResult.status === 'fulfilled' ? audienceResult.value : previousActivity.audiences;
    const eventsAll = eventsResult.status === 'fulfilled' ? eventsResult.value : null;
    const events = eventsAll ? visibleDrawerEventsForPanel(eventsAll, 5) : previousActivity.events;
    const eventsStory = eventsAll
      ? filterDrawerEventsForTimeline(eventsAll).slice(0, DRAWER_EVENTS_STORY_MAX) : previousActivity.eventsStory;
    setDrawerRefreshError('Audiences', audienceResult.status === 'rejected' ? audienceResult.reason : null);
    setDrawerRefreshError('Events', eventsResult.status === 'rejected' ? eventsResult.reason : null);
    const engagementH = resolveEngagementMetricsHoursBack(opts);
    let emailSendsLast24h;
    let pushSendsLast24h;
    if (typeof window.EmailEngagementMetrics !== 'undefined') {
      if (window.EmailEngagementMetrics.getEmailSendsLastHours) {
        emailSendsLast24h = eventsAll ? window.EmailEngagementMetrics.getEmailSendsLastHours(eventsAll, engagementH)
          : previousActivity.emailSendsLast24h;
      } else {
        emailSendsLast24h = undefined;
      }
      if (window.EmailEngagementMetrics.getPushSendsLastHours) {
        pushSendsLast24h = eventsAll ? window.EmailEngagementMetrics.getPushSendsLastHours(eventsAll, engagementH)
          : previousActivity.pushSendsLast24h;
      } else {
        pushSendsLast24h = undefined;
      }
    } else {
      emailSendsLast24h = undefined;
      pushSendsLast24h = undefined;
    }

    const profileEmailForGraph =
      data.email != null && String(data.email).trim() ? String(data.email).trim() : '';
    const prev = sameProfile ? lastLookedUpProfile || {} : {};
    const ecidMerged =
      incomingEcid ||
      (ecidVal && String(ecidVal).length >= 10 ? String(ecidVal) : '') ||
      (!data.found && lookupByEmail && sessionEcid ? sessionEcid : '') ||
      (prev.ecid != null && String(prev.ecid).length >= 10 ? String(prev.ecid) : '') ||
      null;
    const ecidForGraph = ecidMerged || '';
    const appendSessionEcid =
      lookupByEmail && sessionEcid && (!incomingEcid || digitsOnly(sessionEcid) !== digitsOnly(incomingEcid))
        ? sessionEcid
        : '';
    const identities = mergeIdentitiesFromConsent(data, ecidForGraph, profileEmailForGraph, appendSessionEcid);

    lastLookedUpProfile = {
      ...prev,
      firstName: data.firstName || null,
      lastName: data.lastName || null,
      gender: data.gender != null && data.gender !== '' ? data.gender : null,
      age: data.age != null && data.age !== '' ? data.age : null,
      city: data.city != null && data.city !== '' ? data.city : null,
      addressLine: data.addressLine != null && data.addressLine !== '' ? data.addressLine : null,
      postcode: data.postcode != null && data.postcode !== '' ? data.postcode : null,
      mediaAccountType: data.mediaAccountType != null && data.mediaAccountType !== '' ? data.mediaAccountType : null,
      mediaContractStatus:
        data.mediaContractStatus != null && data.mediaContractStatus !== '' ? data.mediaContractStatus : null,
      propensityScore: data.propensityScore != null && data.propensityScore !== '' ? data.propensityScore : null,
      churnPrediction: data.churnPrediction != null && data.churnPrediction !== '' ? data.churnPrediction : null,
      npsScore: normalizeDrawerNpsScore(data.npsScore),
      loyaltyStatus: data.loyaltyStatus != null && data.loyaltyStatus !== '' ? data.loyaltyStatus : null,
      loyaltyId: data.loyaltyId != null && data.loyaltyId !== '' ? data.loyaltyId : null,
      email: data.email != null && data.email !== '' ? data.email : null,
      phone: data.phone != null && data.phone !== '' ? data.phone : null,
      customerLifetimeValue:
        data.customerLifetimeValue != null && data.customerLifetimeValue !== ''
          ? data.customerLifetimeValue
          : null,
      ecid: ecidMerged,
      marketingConsent: data.marketingConsent || null,
      channels: data.channels && typeof data.channels === 'object' ? { ...data.channels } : null,
      preferredMarketingChannel: data.preferredMarketingChannel || null,
      dataCollection: data.dataCollection || null,
      lastModifiedAt: data.lastModifiedAt || null,
      identities,
      audiences,
      events,
      eventsStory,
      emailSendsLast24h,
      pushSendsLast24h,
      engagementMetricsHoursBack: engagementH,
    };

    loadedProfileContext = data.found ? {
      version, identifier: emailTrim, namespace: ns, sandbox: resolveSandboxName(),
      email: data.email != null && String(data.email).trim() ? String(data.email).trim() : null,
      ecid: incomingEcid || (lookupIsEcidNs ? emailTrim : null),
      testProfile: data.testProfile === true ? true : data.testProfile === false ? false : null,
    } : null;
    if (!data.found) global.DemoActions?.profileError?.('No profile found. Retry lookup only; no profile was created.');
    if (audienceResult.status === 'rejected' || eventsResult.status === 'rejected') {
      global.DemoActions?.profileError?.('Profile secondary data could not be refreshed. Inspect the drawer diagnostics.');
    }
    updateProfileDrawer(lastLookedUpProfile);
    startEventsPoll();

    try {
      global.dispatchEvent(
        new CustomEvent('aep-profile-drawer-loaded', {
          detail: { identifier: emailTrim, namespace: ns, found: !!data.found },
        }),
      );
    } catch (_drawerEvtErr) {
      /* noop */
    }

    if (data.found && typeof _config.getSelectedGeneratorTarget === 'function' && opts.sendApplicationLogin !== false) {
      sendApplicationLoginExperienceEvent(emailTrim, _config.getSelectedGeneratorTarget).catch(() => {});
    }

    if (notifyUser && audienceResult.status === 'fulfilled' && eventsResult.status === 'fulfilled') {
      notifyUser(
        data.found
          ? 'Profile found. ECID will be sent with the event if valid.'
          : ns === 'ecid'
            ? 'No profile entity for this ECID yet. After events ingest (~1–2 min), try again or use email namespace.'
            : 'No profile found; event can still be sent (no ECID).',
        data.found ? 'success' : '',
      );
    }
    labLog('info', 'profile lookup complete', {
      namespace: ns,
      found: !!data.found,
      audienceCount: Array.isArray(audiences) ? audiences.length : 0,
      eventCount: Array.isArray(events) ? events.length : 0,
    });
    return true;
  } catch (err) {
    if (!isCurrentDrawerContext(version)) return false;
    global.DemoActions?.profileError?.(err.message || 'Profile lookup failed.');
    setDrawerRefreshError('Profile', err);
    if (notifyUser) notifyUser(err.message || 'Network error', 'error');
    labLog('error', 'profile lookup failed — network or parse error', {
      namespace: ns,
      message: err && err.message ? err.message : String(err),
    });
    if (sameProfile && lastLookedUpProfile) startEventsPoll();
    return false;
  }
}

function patchLastProfileOrUpdate(partial) {
  const p = partial && typeof partial === 'object' ? partial : {};
  if (lastLookedUpProfile) {
    Object.assign(lastLookedUpProfile, p);
    updateProfileDrawer(lastLookedUpProfile);
  } else {
    lastLookedUpProfile = { ...p };
    updateProfileDrawer(lastLookedUpProfile);
  }
}

/**
 * Refresh LAST 5 EVENTS using a specific identity (e.g. ECID) without running full consent lookup.
 * @param {string} identifier
 * @param {string} [namespaceOverride] - e.g. 'ecid'
 */
function refreshDrawerEventsForIdentity(identifier, namespaceOverride) {
  const id = String(identifier || '').trim();
  const ns = namespaceOverride ? String(namespaceOverride).trim().toLowerCase() : getNamespaceForDrawer(id);
  if (!id || !isCurrentDrawerContext(profileContextVersion) || !canRefreshDrawerIdentity(id, ns)) {
    return Promise.resolve(false);
  }
  const version = profileContextVersion;
  const key = [version, id, ns, getSandboxParam()].join('|');
  if (eventsRefreshInFlight && eventsRefreshInFlight.key === key) return eventsRefreshInFlight.promise;
  const operation = { key, promise: null };
  operation.promise = updateDrawerEventsForIdentity(id, ns)
    .catch(error => {
      if (!isCurrentDrawerContext(version)) return false;
      setDrawerRefreshError('Events', error);
      labLog('error', 'events refresh failed; retaining last successful activity', { message: error.message });
      return false;
    })
    .finally(() => { if (eventsRefreshInFlight === operation) eventsRefreshInFlight = null; });
  eventsRefreshInFlight = operation;
  return operation.promise;
}

function canRefreshDrawerIdentity(identifier, namespace) {
  if (!profileRequestContext) return true;
  if (identifier === profileRequestContext.identifier && namespace === profileRequestContext.namespace) return true;
  const profile = lastLookedUpProfile;
  return !!profile && ((namespace === 'ecid' && identifier === String(profile.ecid || '')) ||
    (namespace === 'email' && identifier === String(profile.email || '')));
}

async function updateDrawerEventsForIdentity(identifier, namespaceOverride) {
  if (isVisitorResetBlocked()) return;
  const visitorRevision = drawerVisitorRevision;
  const id = String(identifier || '').trim();
  if (!id) return;
  cacheDomRefs();
  const version = profileContextVersion;
  const ns =
    namespaceOverride != null && String(namespaceOverride).trim()
      ? String(namespaceOverride).trim().toLowerCase()
      : getNamespaceForDrawer(id);
  let eventsAll = await fetchProfileEventsList(id, ns);
  if (!isCurrentDrawerContext(version)) return;
  if (visitorRevision !== drawerVisitorRevision || isVisitorResetBlocked()) return;
  if (
    !eventsAll.length &&
    lastLookedUpProfile &&
    Array.isArray(lastLookedUpProfile.events) &&
    lastLookedUpProfile.events.length > 0
  ) {
    const altId =
      ns === 'ecid' && _lastEventsPollIdentifier && _lastEventsPollNamespace === 'email'
        ? _lastEventsPollIdentifier
        : ns === 'email' && lastLookedUpProfile.ecid
          ? String(lastLookedUpProfile.ecid)
          : '';
    const altNs = altId && altId.indexOf('@') !== -1 ? 'email' : altId ? 'ecid' : '';
    if (altId && altNs && (altId !== id || altNs !== ns)) {
      const retry = await fetchProfileEventsList(altId, altNs);
      if (!isCurrentDrawerContext(version)) return;
      if (visitorRevision !== drawerVisitorRevision || isVisitorResetBlocked()) return;
      if (retry.length) eventsAll = retry;
    }
  }
  const eventsForTimeline = filterDrawerEventsForTimeline(eventsAll);
  const events = visibleDrawerEventsForPanel(eventsAll, 5);
  const eventsStory = eventsForTimeline.slice(0, DRAWER_EVENTS_STORY_MAX);
  setDrawerRefreshError('Events', null);
  const engagementH = resolveEngagementMetricsHoursBack(lastLookedUpProfile);
  const metrics = window.EmailEngagementMetrics;
  patchLastProfileOrUpdate({
    events, eventsStory,
    emailSendsLast24h: metrics && metrics.getEmailSendsLastHours
      ? metrics.getEmailSendsLastHours(eventsAll, engagementH) : undefined,
    pushSendsLast24h: metrics && metrics.getPushSendsLastHours
      ? metrics.getPushSendsLastHours(eventsAll, engagementH) : undefined,
    engagementMetricsHoursBack: engagementH,
  });
  return true;
}

/** Re-fetch events using the same identity as the last profile load (avoids ECID/email poll drift). */
async function refreshDrawerEventsForLoadedProfile() {
  const id = _lastEventsPollIdentifier || _lastLoadedIdentifier || '';
  if (!id) return;
  const ns =
    _lastEventsPollNamespace != null && String(_lastEventsPollNamespace).trim()
      ? String(_lastEventsPollNamespace).trim().toLowerCase()
      : getNamespaceForDrawer(id);
  return refreshDrawerEventsForIdentity(id, ns);
}

function normaliseBrowserEcidDigits(value) {
  const digits = String(value || '').replace(/\D/g, '');
  return digits.length >= 10 ? digits : '';
}

/** Parse ECID from identity map object (Web SDK getIdentity or kndctr cookie JSON). */
function extractEcidFromIdentityMap(id) {
  if (!id || typeof id !== 'object') return '';
  const raw = id.ECID != null ? id.ECID : id.ecid;
  if (typeof raw === 'string') return normaliseBrowserEcidDigits(raw);
  if (raw && typeof raw === 'object') {
    const inner = raw.id != null ? String(raw.id) : '';
    return normaliseBrowserEcidDigits(inner);
  }
  if (Array.isArray(raw)) {
    for (let i = 0; i < raw.length; i++) {
      const item = raw[i];
      if (item && item.id != null) {
        const n = normaliseBrowserEcidDigits(item.id);
        if (n) return n;
      }
      if (typeof item === 'string') {
        const n = normaliseBrowserEcidDigits(item);
        if (n) return n;
      }
    }
  }
  return '';
}

/** Parse ECID from Web SDK `getIdentity` result (shape varies by SDK version). */
function extractEcidFromAlloyGetIdentityResult(result) {
  if (!result || typeof result !== 'object') return '';
  if (result.identity) return extractEcidFromIdentityMap(result.identity);
  return extractEcidFromIdentityMap(result);
}

function resolveDrawerSandboxKey() {
  try {
    if (global.AepLabEnvBarPrefs && typeof global.AepLabEnvBarPrefs.sandboxKey === 'function') {
      return global.AepLabEnvBarPrefs.sandboxKey(resolveSandboxName());
    }
  } catch (_e) {
    /* noop */
  }
  const v = String(resolveSandboxName() || '').trim().toLowerCase();
  return v ? v.replace(/[^a-z0-9_-]/g, '_') : '__default__';
}

/** Last lab-resolved ECID for this sandbox (unified prefs + legacy per-demo maps). */
function readCachedLabEcid() {
  const sk = resolveDrawerSandboxKey();
  try {
    if (global.AepLabEnvBarPrefs && typeof global.AepLabEnvBarPrefs.getDoc === 'function') {
      const doc = global.AepLabEnvBarPrefs.getDoc();
      const entry = doc && doc.tagsBySandbox && doc.tagsBySandbox[sk];
      const fromUnified = normaliseBrowserEcidDigits(entry && entry.ecid);
      if (fromUnified) return fromUnified;
    }
    if (global.AepLabEnvBarPrefs && typeof global.AepLabEnvBarPrefs.readMap === 'function' && global.localStorage) {
      for (let i = 0; i < global.localStorage.length; i++) {
        const key = global.localStorage.key(i);
        if (!key || key.indexOf('LastResolvedEcidBySandbox') === -1) continue;
        const map = global.AepLabEnvBarPrefs.readMap(key);
        const hit = normaliseBrowserEcidDigits(map[sk]);
        if (hit) return hit;
      }
    }
  } catch (_e2) {
    /* noop */
  }
  return '';
}

function persistResolvedLabEcid(ecid) {
  const digits = normaliseBrowserEcidDigits(ecid);
  if (!digits) return;
  const sk = resolveDrawerSandboxKey();
  let prefix = '';
  try {
    if (global.envBarConfig) {
      prefix = String(global.envBarConfig.storagePrefix || global.envBarConfig.prefix || '').trim();
    }
  } catch (_e) {
    /* noop */
  }
  const legacyKey = (prefix || 'demoTagsInjection') + 'LastResolvedEcidBySandbox';
  try {
    if (global.AepLabEnvBarPrefs && typeof global.AepLabEnvBarPrefs.readMap === 'function') {
      const map = global.AepLabEnvBarPrefs.readMap(legacyKey);
      map[sk] = digits;
      global.AepLabEnvBarPrefs.writeMap(legacyKey, map);
    }
  } catch (_e2) {
    /* noop */
  }
}

/** Best-effort ECID from Adobe Web SDK cookies (kndctr identity) or Visitor Service (AMCV MCMID). */
function readEcidFromAdobeIdentityCookies() {
  if (typeof document === 'undefined') return '';
  try {
    const parts = document.cookie.split(';');
    for (let i = 0; i < parts.length; i++) {
      const seg = parts[i].trim();
      const eq = seg.indexOf('=');
      if (eq === -1) continue;
      const name = seg.slice(0, eq).trim();
      const rawVal = decodeURIComponent(seg.slice(eq + 1));

      if (/^AMCV_/i.test(name)) {
        const m = rawVal.match(/MCMID(?:%7C|\|)(\d{10,})/i);
        if (m && m[1]) {
          const fromAmcv = normaliseBrowserEcidDigits(m[1]);
          if (fromAmcv) return fromAmcv;
        }
      }

      if (/^kndctr_.*_AdobeOrg_identity$/i.test(name)) {
        let payload = rawVal;
        try {
          payload = atob(rawVal.replace(/-/g, '+').replace(/_/g, '/'));
        } catch (_b) {
          /* keep raw */
        }
        try {
          const parsed = JSON.parse(payload);
          const fromJson = extractEcidFromAlloyGetIdentityResult(parsed);
          if (fromJson) return fromJson;
        } catch (_j) {
          const m = payload.match(/\d{20,}/);
          if (m) {
            const fromRegex = normaliseBrowserEcidDigits(m[0]);
            if (fromRegex) return fromRegex;
          }
        }
      }
    }
  } catch (_e3) {
    /* noop */
  }
  return '';
}

async function pollEcidFromAlloy(alloyFn, maxAttempts, delayMs) {
  const attempts = maxAttempts != null ? maxAttempts : 7;
  const wait = delayMs != null ? delayMs : 500;
  for (let i = 0; i < attempts; i++) {
    if (i > 0) {
      await new Promise((resolve) => {
        global.setTimeout(resolve, wait);
      });
    }
    let result = null;
    try {
      result = await alloyFn('getIdentity', { namespaces: ['ECID'] });
    } catch {
      try {
        result = await alloyFn('getIdentity');
      } catch {
        result = null;
      }
    }
    const ecid = extractEcidFromAlloyGetIdentityResult(result);
    if (ecid) return ecid;
  }
  return '';
}

let _browserEcidRefreshPromise = null;

function whenAlloyGlobalReady(timeoutMs) {
  const max = timeoutMs || 25000;
  const start = Date.now();
  return new Promise((resolve, reject) => {
    function tick() {
      if (typeof global.alloy === 'function') {
        resolve(global.alloy);
        return;
      }
      if (Date.now() - start > max) {
        reject(new Error('Alloy not available'));
        return;
      }
      global.setTimeout(tick, 50);
    }
    tick();
  });
}

/**
 * Mirror browser ECID hint or digits in env strip (#infoEcid, toolbar) and drawer identity row.
 * @param {string} text
 */
function setBrowserEcidHint(text) {
  const hint = String(text || '').trim() || '—';
  cacheDomRefs();
  const stripNode = document.getElementById('infoEcid');
  const toolbarNode = document.getElementById('aepSpectrumToolbarEcid');
  if (stripNode) stripNode.textContent = hint;
  else if (infoEcid) infoEcid.textContent = hint;
  if (toolbarNode) {
    toolbarNode.textContent = hint;
    toolbarNode.title = hint === '—' ? 'Browser ECID' : hint;
    toolbarNode.classList.toggle('lab-env-url-truncate', hint.length > 18);
  }
}

/**
 * Mirror browser ECID in env strip (#infoEcid) and drawer identity row (#profileDrawerDesktopId).
 * @param {string} ecid
 */
function setBrowserEcidDisplay(ecid) {
  const digits = String(ecid || '').replace(/\D/g, '');
  if (digits.length < 10) return;
  cacheDomRefs();
  const stripNode = document.getElementById('infoEcid');
  if (stripNode) stripNode.textContent = digits;
  else if (infoEcid) infoEcid.textContent = digits;
  const toolbarNode = document.getElementById('aepSpectrumToolbarEcid');
  if (toolbarNode) {
    toolbarNode.textContent = digits.length > 16 ? digits.slice(0, 8) + '…' + digits.slice(-4) : digits;
    toolbarNode.title = digits;
    toolbarNode.classList.add('lab-env-url-truncate');
  }
  if (_lastLoadedIdentifier && profileContextVersion > 0) return;
  const drawerNode = document.getElementById('profileDrawerDesktopId');
  if (drawerNode) {
    const cur = String(drawerNode.textContent || '').trim();
    if (!cur || cur === '—' || cur === '-') drawerNode.textContent = digits;
  } else if (profileDrawerDesktopId) {
    const cur = String(profileDrawerDesktopId.textContent || '').trim();
    if (!cur || cur === '—' || cur === '-') profileDrawerDesktopId.textContent = digits;
  }
}

/**
 * When Launch + Web SDK assign a browser ECID before any profile lookup, mirror it in the strip
 * and drawer (IDENTITY + graph) so demos work immediately.
 */
async function applyBrowserEcidFromAlloyIfNeeded() {
  cacheDomRefs();
  const stripNode = document.getElementById('infoEcid') || infoEcid;
  const cur = stripNode ? String(stripNode.textContent || '').trim() : '';
  if (cur && cur !== '—' && cur !== '-' && /^\d+$/.test(cur) && cur.length >= 10) return;
  await refreshBrowserEcidFromAlloy();
}

function applyBrowserEcidResolved(ecid, options) {
  const digits = normaliseBrowserEcidDigits(ecid);
  if (!digits) return false;
  persistResolvedLabEcid(digits);
  setBrowserEcidDisplay(digits);
  if (_lastLoadedIdentifier && profileContextVersion > 0) return true;
  const patch = {
    ecid: digits,
    identities: [{ namespace: 'ECID', value: digits }],
  };
  if (options.skipEvents) {
    patch.events = [];
    patch.eventsStory = [];
    patch.audiences = { realized: [], exited: [] };
  }
  patchLastProfileOrUpdate(patch);
  _lastLoadedIdentifier = digits;
  _lastEventsPollIdentifier = digits;
  _lastEventsPollNamespace = 'ecid';
  if (!options.skipEvents) {
    void refreshDrawerEventsForIdentity(digits, 'ecid');
    startEventsPoll();
  } else {
    stopEventsPoll();
  }
  if (typeof _config.afterBrowserEcidApplied === 'function') {
    try {
      const out = _config.afterBrowserEcidApplied(digits);
      if (out && typeof out.then === 'function') void out.then(() => {}).catch(() => {});
    } catch {
      /* noop */
    }
  }
  return true;
}

/**
 * Force-refresh browser ECID in the strip + drawer (used after Arm demo visitor reset).
 * Order: explicit opts → lab localStorage cache → Adobe identity cookies → alloy getIdentity poll.
 * @param {{ ecid?: string|null, skipEvents?: boolean, skipConnectingHint?: boolean, force?: boolean }} [opts]
 */
async function refreshBrowserEcidFromAlloyInner(opts) {
  if (isVisitorResetBlocked()) return;
  const visitorRevision = drawerVisitorRevision;
  const options = opts && typeof opts === 'object' ? opts : {};
  cacheDomRefs();

  let ecid = normaliseBrowserEcidDigits(options.ecid);
  let provisional = false;

  if (!ecid) ecid = readCachedLabEcid();
  if (!ecid) ecid = readEcidFromAdobeIdentityCookies();
  if (ecid) provisional = true;

  if (!ecid && !options.skipConnectingHint) {
    setBrowserEcidHint('Connecting ECID…');
  } else if (provisional) {
    setBrowserEcidDisplay(ecid);
  }

  let alloyFn = null;
  if (!options.ecid) {
    try {
      alloyFn = await whenAlloyGlobalReady(provisional ? 12000 : 25000);
    } catch {
      alloyFn = null;
    }
    if (alloyFn) {
      const fromAlloy = await pollEcidFromAlloy(alloyFn, provisional ? 5 : 7, 500);
      if (fromAlloy) ecid = fromAlloy;
    }
  }

  if (!ecid || ecid.length < 10) {
    if (!options.skipConnectingHint) setBrowserEcidHint('ECID unavailable');
    return;
  }

  if (visitorRevision !== drawerVisitorRevision || isVisitorResetBlocked()) return;
  applyBrowserEcidResolved(ecid, options);
}

async function refreshBrowserEcidFromAlloy(opts) {
  const options = opts && typeof opts === 'object' ? opts : {};
  if (_browserEcidRefreshPromise && !options.force) {
    return _browserEcidRefreshPromise;
  }
  _browserEcidRefreshPromise = refreshBrowserEcidFromAlloyInner(options).finally(function () {
    _browserEcidRefreshPromise = null;
  });
  return _browserEcidRefreshPromise;
}

let profileDrawerHoverBound = false;

function initAepProfileDrawerHover() {
  if (profileDrawerHoverBound) return;
  cacheDomRefs();
  const body = document.body;
  const hover = profileHoverZone;
  const drawer = profileDrawer;
  if (!hover || !drawer) {
    labLog('warn', 'hover init skipped — drawer DOM missing', {
      hasHoverZone: !!hover,
      hasDrawer: !!drawer,
    });
    return;
  }

  const openClass = _config.profileOpenClass || 'aep-profile-drawer-open';

  function drawerGetEmail() {
    if (typeof _config.emailGetter === 'function') return _config.emailGetter() || '';
    const id = _config.emailInputId || 'customerEmail';
    const el = document.getElementById(id);
    return (el && el.value) || '';
  }

  let closeTimer = null;
  let drawerOpenState = false;

  function clearCloseTimer() {
    if (closeTimer) {
      window.clearTimeout(closeTimer);
      closeTimer = null;
    }
  }

  function setDrawerOpen(open) {
    const next = !!open;
    body.classList.toggle(openClass, next);
    if (next && !drawerOpenState) {
      labLog('info', 'drawer opened', {});
      const email = String(drawerGetEmail() || '').trim();
      if (email) {
        if (email === _lastLoadedIdentifier && lastLookedUpProfile) {
          void refreshDrawerEventsForLoadedProfile();
          void refreshDrawerAudiencesForIdentity(email, _lastEventsPollNamespace);
          startEventsPoll();
        } else {
          void loadProfileDataForDrawer(email, { updateMessage: false, sendApplicationLogin: false,
            namespace: email === _lastLoadedIdentifier ? _lastEventsPollNamespace : undefined });
        }
      }
    }
    if (!next) stopEventsPoll();
    drawerOpenState = next;
  }

  function scheduleClose() {
    clearCloseTimer();
    closeTimer = window.setTimeout(function () {
      setDrawerOpen(false);
      closeTimer = null;
    }, 260);
  }

  hover.addEventListener('mouseenter', function () {
    clearCloseTimer();
    setDrawerOpen(true);
  });
  hover.addEventListener('mouseleave', scheduleClose);
  drawer.addEventListener('mouseenter', function () {
    clearCloseTimer();
    setDrawerOpen(true);
  });
  drawer.addEventListener('mouseleave', scheduleClose);

  updateProfileDrawer(null);
  setDrawerOpen(false);
  profileDrawerHoverBound = true;
}

function init(config) {
  _config = config || {};
  labLog('info', 'init start', {
    emailInputId: _config.emailInputId || 'customerEmail',
    fetchBrowserEcidOnInit: !!_config.fetchBrowserEcidOnInit,
  });
  cacheDomRefs();
  if (!profileDrawer || !profileHoverZone) {
    labLog('warn', 'init incomplete — profile drawer mount nodes missing', {
      hasDrawer: !!profileDrawer,
      hasHoverZone: !!profileHoverZone,
    });
  }
  ensureProfileDrawerThemeToggle();
  ensureProfileDrawerIdentityGraphHeadingRow();
  ensureProfileDrawerShellReady();
  window.addEventListener('beforeunload', stopEventsPoll, { once: true });
  if (!eventsResumeBound) {
    eventsResumeBound = true;
    const resume = () => {
      if (document.hidden) { stopEventsPoll(); return; }
      if (!_lastLoadedIdentifier || !lastLookedUpProfile || !isCurrentDrawerContext(profileContextVersion)) return;
      void refreshDrawerEventsForLoadedProfile();
      const id = _lastEventsPollIdentifier || _lastLoadedIdentifier;
      const ns = _lastEventsPollNamespace ? String(_lastEventsPollNamespace).trim().toLowerCase() : getNamespaceForDrawer(id);
      void refreshDrawerAudiencesForIdentity(id, ns);
      if (document.body.classList.contains(_config.profileOpenClass || 'aep-profile-drawer-open')) startEventsPoll();
    };
    window.addEventListener('focus', resume);
    document.addEventListener('visibilitychange', resume);
  }

  if (!eventsStoryModalKeydownBound) {
    eventsStoryModalKeydownBound = true;
    document.addEventListener('keydown', onProfileDrawerEventsStoryKeydown);
  }

  if (identityGraphZoomIn) {
    identityGraphZoomIn.addEventListener('click', () => setIdentityGraphZoom(identityGraphScale + 0.12));
  }
  if (identityGraphZoomOut) {
    identityGraphZoomOut.addEventListener('click', () => setIdentityGraphZoom(identityGraphScale - 0.12));
  }

  if (_config.fetchBrowserEcidOnInit) {
    const run = () => {
      void applyBrowserEcidFromAlloyIfNeeded();
    };
    if (typeof window !== 'undefined') {
      if (document.readyState === 'complete') {
        window.setTimeout(run, 400);
      } else {
        window.addEventListener('load', () => window.setTimeout(run, 400), { once: true });
      }
    }
  }
  labLog('info', 'init complete', {
    hasDrawer: !!profileDrawer,
    hasHoverZone: !!profileHoverZone,
  });
}

async function openDrawerAndLoad(email) {
  const openClass = (_config && _config.profileOpenClass) || 'aep-profile-drawer-open';
  document.body.classList.add(openClass);
  if (email) await loadProfileDataForDrawer(email, { updateMessage: false });
}

let journeyModalRenderer = null;
const journeyRendererHelpers = {
  title: formatExperienceEventDisplayTitle,
  fallbackTitle: drawerEventTitleFallback,
  thumb: eventThumbForEvent,
  channel: formatDrawerEventChannelDisplay,
  messageChannelKind: aepProfileDrawerMessageChannelKind,
  decisionFields: decisioningDisplayCardFields,
  timestampMs: eventTimestampMsForDrawer,
  formatDate: formatEventTimelineDate,
  isWebPageview: isAdobeWebPageViewExperienceEvent,
};

const api = {
  init,
  attachIdentifierCopy,
  loadProfileDataForDrawer,
  openDrawerAndLoad,
  updateProfileDrawer,
  getLastLookedUpProfile: () => lastLookedUpProfile,
  getLastProfile: () => lastLookedUpProfile,
  getPresentationConfig: () => _config.presentation || {},
  getCurrentProfileContext() {
    if (!loadedProfileContext || !isCurrentDrawerContext(loadedProfileContext.version)) return null;
    const { version, ...context } = loadedProfileContext;
    return { ...context };
  },
  setJourneyModalRenderer(fn) {
    journeyModalRenderer = typeof fn === 'function' ? fn : null;
  },
  closeJourneyModal: () => closeProfileDrawerEventsStoryModal(),
  patchLastProfileOrUpdate,
  refreshDrawerEventsForIdentity,
  refreshDrawerEventsForLoadedProfile,
  refreshDrawerAudiencesForIdentity,
  clearDrawerVisitorState,
  refreshBrowserEcidFromAlloy,
  ensureProfileDrawerShellReady,
  initHover: initAepProfileDrawerHover,
};

global.AepProfileDrawer = api;
global.DemoProfileDrawer = api;
global.addEventListener('aep-demo-visitor-reset-ready', ensureProfileDrawerEcidResetButton);
global.addEventListener('aep-demo-visitor-reset-start', clearDrawerVisitorState);
global.addEventListener('aep-demo-visitor-invalidated', clearDrawerVisitorState);
global.addEventListener('aep-global-sandbox-change', clearDrawerVisitorState);

global.addEventListener('pageshow', function (ev) {
  if (!ev || !ev.persisted) return;
  labLog('warn', 'bfcache restore — re-caching drawer DOM and hover wiring', {});
  ensureProfileDrawerShellReady();
});

global.addEventListener('aep-demo-tags-injected', function () {
  void applyBrowserEcidFromAlloyIfNeeded();
});
})(typeof window !== 'undefined' ? window : globalThis);
