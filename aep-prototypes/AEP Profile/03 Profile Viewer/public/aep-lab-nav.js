/**
 * AEP Lab Navigation — builds the collapsible sidebar with grouped sections,
 * collapse/expand state, section group toggling, and hover tooltips.
 * Sidebar content is generated from a single NAV definition so every page
 * shares an identical menu without duplicating HTML.
 */
(function () {
  'use strict';

  var navScriptUrl = document.currentScript.src;
  var navigationContract = null;
  var contractLoadError = false;
  var inventoryState = { status: 'loading', error: '', updatedAt: null };
  var inventoryRequest = null;

  if (window.top === window.self && !document.getElementById('aepLabUsageTelemetryScript')) {
    window.addEventListener('aep-lab-sign-in-success', function (event) {
      window.__aepUsageSignIn = event.detail;
    });
    var usageScript = document.createElement('script');
    usageScript.id = 'aepLabUsageTelemetryScript';
    usageScript.referrerPolicy = 'no-referrer';
    usageScript.src = new URL('aep-lab-usage-telemetry.js?v=20261122', document.currentScript.src).href;
    usageScript.onerror = function () { console.warn('[lab-usage] Usage reporting script could not load; lab use is unaffected.'); };
    document.head.appendChild(usageScript);
  }

  var LS_COLLAPSED = 'aepSidebarCollapsed';
  var LS_GROUPS    = 'aepNavGroups';
  var NAV_SCROLL_KEY = 'aepLabNavScroll_v1';
  var sidebarScrollStates = new WeakMap();
  var sidebarScrollStorageFailed = false;
  /** Same key as aep-global-sandbox.js — selected sandbox technical name */
  var LS_SANDBOX   = 'aepGlobalSandboxName';
  /** Access mode selector from aep-access-scope.js (sandbox | workspace). */
  var LS_ACCESS_MODE = 'aepAccessMode';
  /** Legacy — Decisioning overview; kept in sync with navHideKey decisioningOverview in global-settings */
  var LS_HIDE_EDP  = 'aepHideDataViewerDecisioningPlayground';
  /** Per–in-development nav item: localStorage key = LS_NAV_HIDE_PREFIX + navHideKey → "1" hides from sidebar when in-dev is enabled. Nav entry: skipNavVisibilityOption: true → omit from Global values hide checklist (no per-item toggle). */
  var LS_NAV_HIDE_PREFIX = 'aepNavHideInDev_';
  var LS_NAV_SHOW_PREFIX = 'aepNavShow_';
  /** Master switch per sandbox: aepShowInDevCapabilities_<slug> === '1' shows all in-development nav (subject to per-item hides). Missing key = off. */
  var LS_SHOW_INDEV_PREFIX = 'aepShowInDevCapabilities_';
  /** When no sandbox is selected (Global values / fresh incognito), in-dev toggle is stored under this slug and applies as fallback. */
  var INDEV_CAPABILITIES_DEFAULT_SLUG = '__default__';
  /** Older hide keys that must still suppress / clear with the canonical navHideKey (Global values bulk unhide). */
  var NAV_HIDE_LEGACY_ALIASES = {
    socialFacebookDemo: ['menu_social_facebook_html'],
    socialLinkedinArmDemo: ['socialLinkedinDemo', 'menu_social_linkedin_html'],
    socialTiktokDemo: ['menu_social_tiktok_html'],
  };
  /** Presenter Social mocks — visible when in-dev master is on regardless of Demos owner filter. */
  var SOCIAL_PRESENTER_NAV_HIDE_KEYS = {
    socialFacebookDemo: true,
    socialLinkedinArmDemo: true,
    socialTiktokDemo: true,
  };
  /** Explicit owner preference; otherwise resolve the signed-in email handle. */
  var LS_DEMO_NAV_OWNER_HANDLE = 'aepDemoNavOwnerHandle';
  /** Demos sidebar: mine | mine_sandbox | all */
  var LS_DEMO_NAV_VISIBILITY = 'aepDemoNavVisibility';
  /** Brand-scraper generated Profile Viewer demos (brand-scraper-demo-nav.json). */
  var brandScraperDemoNavEntries = null;
  /** Bind Firebase auth visibility updates only once, even when deferred dashboards remount. */
  var ownerVisibilityAuthBound = false;

  function normalizePortalUserEmail(value) {
    return String(value || '').trim().toLowerCase();
  }

  /**
   * Read the signed-in Firebase email synchronously so owner-only navigation
   * remains hidden by default and works on older pages that do not load the
   * Firebase SDK themselves.
   */
  function currentPortalUserEmails() {
    var seen = {};
    var emails = [];
    function add(value) {
      var email = normalizePortalUserEmail(value);
      if (!email || seen[email]) return;
      seen[email] = true;
      emails.push(email);
    }

    try {
      if (window.firebase && typeof window.firebase.auth === 'function') {
        var user = window.firebase.auth().currentUser;
        if (user) add(user.email);
        return emails;
      }
    } catch (e) {}

    try {
      for (var i = 0; i < localStorage.length; i++) {
        var key = String(localStorage.key(i) || '');
        if (key.indexOf('firebase:authUser:') !== 0) continue;
        var raw = localStorage.getItem(key);
        if (!raw) continue;
        try {
          add(JSON.parse(raw).email);
        } catch (e2) {}
      }
    } catch (e3) {}
    return emails;
  }

  function isUserAllowedForNavItem(item) {
    if (!item || !item.onlyUserEmails) return true;
    var allow = Array.isArray(item.onlyUserEmails) ? item.onlyUserEmails : [item.onlyUserEmails];
    var allowed = allow.map(normalizePortalUserEmail).filter(Boolean);
    if (!allowed.length) return false;
    return currentPortalUserEmails().some(function (email) {
      return allowed.indexOf(email) !== -1;
    });
  }

  function applyOwnerOnlyElementVisibility() {
    try {
      document.querySelectorAll('[data-aep-owner-emails]').forEach(function (element) {
        var allow = String(element.getAttribute('data-aep-owner-emails') || '')
          .split(',')
          .map(normalizePortalUserEmail)
          .filter(Boolean);
        var visible = currentPortalUserEmails().some(function (email) {
          return allow.indexOf(email) !== -1;
        });
        element.hidden = !visible;
        element.style.display = visible ? '' : 'none';
      });
    } catch (e) {}
  }

  function sandboxSlugForInDev() {
    try {
      var s = String(localStorage.getItem(LS_SANDBOX) || '').trim().toLowerCase();
      return s || '__default__';
    } catch (e) {
      return '__default__';
    }
  }

  function showInDevCapabilitiesStorageKey() {
    return LS_SHOW_INDEV_PREFIX + sandboxSlugForInDev();
  }

  function defaultInDevCapabilitiesStorageKey() {
    return LS_SHOW_INDEV_PREFIX + INDEV_CAPABILITIES_DEFAULT_SLUG;
  }

  function isInDevCapabilitiesEnabled() {
    try {
      var key = showInDevCapabilitiesStorageKey();
      if (localStorage.getItem(key) === '1') return true;
      var defaultKey = defaultInDevCapabilitiesStorageKey();
      if (key !== defaultKey && localStorage.getItem(defaultKey) === '1') return true;
    } catch (e) {}
    return false;
  }

  /** Persist master in-dev toggle for the active sandbox; disabling clears sandbox + default keys. */
  function setInDevCapabilitiesEnabled(on) {
    try {
      var key = showInDevCapabilitiesStorageKey();
      var defaultKey = defaultInDevCapabilitiesStorageKey();
      if (on) {
        localStorage.setItem(key, '1');
        if (key !== defaultKey) localStorage.setItem(defaultKey, '1');
        showAllInDevNavItems();
      } else {
        localStorage.removeItem(key);
        localStorage.removeItem(defaultKey);
      }
    } catch (e) {}
  }

  /** Released demos remain visible without enabling in-development capabilities. */
  function isDemosNavVisible() {
    return permittedDestinations().some(function (record) { return !!record.collection; });
  }

  function legacyHideKeysForNavHideKey(navHideKey) {
    var aliases = NAV_HIDE_LEGACY_ALIASES[navHideKey];
    return aliases ? aliases.slice() : [];
  }

  function allStorageKeysForNavHide(navHideKey) {
    var keys = [navHideKey];
    legacyHideKeysForNavHideKey(navHideKey).forEach(function (alias) {
      if (alias && keys.indexOf(alias) === -1) keys.push(alias);
    });
    return keys;
  }

  /** Global values / sidebar: hide when key set (developers); legacy EDP key counts for decisioningOverview */
  function isNavInDevHidden(navHideKey) {
    if (!navHideKey) return false;
    try {
      var keys = allStorageKeysForNavHide(navHideKey);
      for (var i = 0; i < keys.length; i++) {
        if (localStorage.getItem(LS_NAV_HIDE_PREFIX + keys[i]) === '1') return true;
      }
      if (navHideKey === 'decisioningOverview' && localStorage.getItem(LS_HIDE_EDP) === '1') return true;
    } catch (e) {}
    return false;
  }

  function clearNavInDevHide(navHideKey) {
    if (!navHideKey) return;
    try {
      allStorageKeysForNavHide(navHideKey).forEach(function (key) {
        localStorage.removeItem(LS_NAV_HIDE_PREFIX + key);
      });
      if (navHideKey === 'decisioningOverview') localStorage.removeItem(LS_HIDE_EDP);
      allDestinations().forEach(function (record) {
        if (navHideKeyForItem(record) === navHideKey) localStorage.setItem(LS_NAV_SHOW_PREFIX + record.id, '1');
      });
    } catch (e) {}
  }

  function setNavInDevHide(navHideKey) {
    if (!navHideKey) return;
    try {
      localStorage.setItem(LS_NAV_HIDE_PREFIX + navHideKey, '1');
      if (navHideKey === 'decisioningOverview') localStorage.setItem(LS_HIDE_EDP, '1');
      allDestinations().forEach(function (record) {
        if (navHideKeyForItem(record) === navHideKey) localStorage.setItem(LS_NAV_SHOW_PREFIX + record.id, '0');
      });
    } catch (e) {}
  }

  function getInDevNavHideKeys() {
    return getMenuVisibilityOptions()
      .filter(function (item) { return item.inDevelopment === true; })
      .map(function (item) { return item.navHideKey; })
      .filter(function (key) { return !!key; });
  }

  /** Global values: Show all in-development — always derive keys from NAV (not a stale checklist cache). */
  function showAllInDevNavItems() {
    getInDevNavHideKeys().forEach(clearNavInDevHide);
    ensureDemosNavExpandedForInDev();
  }

  function hideAllInDevNavItems() {
    getInDevNavHideKeys().forEach(setNavInDevHide);
  }

  /** Expand Demos + Social subgroup when surfacing in-development capabilities (discoverability). */
  function ensureDemosNavExpandedForInDev() {
    if (!isInDevCapabilitiesEnabled()) return;
    try {
      var st = getGroupStates();
      var changed = false;
      if (st.demos === false) {
        st.demos = true;
        changed = true;
      }
      if (st.demoSocial === false) {
        st.demoSocial = true;
        changed = true;
      }
      if (changed) saveGroupStates(st);
    } catch (e) {}
  }

  function getDemoNavVisibility() {
    try {
      var v = String(localStorage.getItem(LS_DEMO_NAV_VISIBILITY) || '').trim().toLowerCase();
      if (v === 'mine' || v === 'mine_sandbox' || v === 'all') return v;
    } catch (e) {}
    return getDemoNavOwnerHandle() ? 'mine' : 'all';
  }

  /**
   * Never impersonate a lab owner when a browser has no signed-in identity.
   */
  function getDemoNavOwnerHandle() {
    try {
      if (localStorage.getItem(LS_DEMO_NAV_OWNER_HANDLE) === null) {
        var emails = currentPortalUserEmails();
        return emails.length ? emails[0].split('@')[0] : '';
      }
      return String(localStorage.getItem(LS_DEMO_NAV_OWNER_HANDLE) || '').trim().toLowerCase();
    } catch (e2) {
      return '';
    }
  }

  function getCurrentSandboxNameForDemoNav() {
    try {
      if (window.AepGlobalSandbox && typeof window.AepGlobalSandbox.getSandboxName === 'function') {
        return String(window.AepGlobalSandbox.getSandboxName() || '').trim();
      }
    } catch (e) {}
    try {
      return String(localStorage.getItem(LS_SANDBOX) || '').trim();
    } catch (e2) {
      return '';
    }
  }

  function demoSandboxListMatches(meta, sandboxName) {
    if (!meta || !meta.sandboxes || !meta.sandboxes.length) return true;
    var cur = String(sandboxName || '').trim();
    if (!cur) return false;
    return meta.sandboxes.some(function (s) {
      return String(s || '').trim() === cur;
    });
  }

  function demoItemMatchesMineRule(item, handle, sandboxName) {
    var meta = item.demoMeta;
    if (!meta || !Array.isArray(meta.owners)) return true;
    var h = String(handle || '').trim().toLowerCase();
    var owners = meta.owners.map(function (o) { return String(o || '').trim().toLowerCase(); });
    if (!owners.length || !h || !owners.includes(h)) return false;
    return demoSandboxListMatches(meta, sandboxName);
  }

  function demoItemMatchesMineSandboxRule(item, handle, sandboxName) {
    if (demoItemMatchesMineRule(item, handle, sandboxName)) return true;
    var meta = item.demoMeta;
    if (!meta || !meta.sandboxes || !meta.sandboxes.length) return false;
    return demoSandboxListMatches(meta, sandboxName);
  }

  function isSocialPresenterNavItem(item) {
    if (!item) return false;
    var hideKey = navHideKeyForItem(item);
    return !!SOCIAL_PRESENTER_NAV_HIDE_KEYS[hideKey];
  }

  function shouldShowDemoNavItem(item) {
    if (!item || !item.demoMeta) return true;
    if (isInDevCapabilitiesEnabled() && isSocialPresenterNavItem(item)) return true;
    var vis = getDemoNavVisibility();
    if (vis === 'all') return true;
    var handle = getDemoNavOwnerHandle();
    var sb = getCurrentSandboxNameForDemoNav();
    if (vis === 'mine') return demoItemMatchesMineRule(item, handle, sb);
    if (vis === 'mine_sandbox') return demoItemMatchesMineSandboxRule(item, handle, sb);
    return true;
  }

  /** Sidebar: respect per-item hide (Global values); in-development items also need the per-sandbox master toggle */
  function shouldShowNavItem(item) {
    if (navigationContract && item.route) {
      return navigationContract.eligible(item, navigationContext());
    }
    if (!isUserAllowedForNavItem(item)) return false;
    if (!isAccessModeAllowedForNavItem(item)) return false;
    if (!isSandboxAllowedForNavItem(item)) return false;
    var hideKey = navHideKeyForItem(item);
    if (hideKey && isNavInDevHidden(hideKey)) return false;
    if (item.demoMeta && !shouldShowDemoNavItem(item)) return false;
    if (isWorkspaceMode()) return true;
    if (!item.inDevelopment) return true;
    if (!isInDevCapabilitiesEnabled()) return false;
    return true;
  }

  /** Optional per-item sandbox allow-list gate (technical names, lowercase contains match). */
  function isSandboxAllowedForNavItem(item) {
    if (!item || !item.onlySandboxContains) return true;
    var allow = Array.isArray(item.onlySandboxContains)
      ? item.onlySandboxContains
      : [item.onlySandboxContains];
    if (!allow.length) return true;
    var current = '';
    try {
      current = String(localStorage.getItem(LS_SANDBOX) || '').trim().toLowerCase();
    } catch (e) {
      current = '';
    }
    if (!current) return false;
    return allow.some(function (needle) {
      var n = String(needle || '').trim().toLowerCase();
      return !!n && current.indexOf(n) !== -1;
    });
  }

  function getAccessMode() {
    try {
      if (window.AepAccessScope && typeof window.AepAccessScope.getAccessMode === 'function') {
        return String(window.AepAccessScope.getAccessMode() || 'sandbox');
      }
    } catch (e) {}
    try {
      var stored = String(localStorage.getItem(LS_ACCESS_MODE) || '').trim().toLowerCase();
      return stored === 'workspace' ? 'workspace' : 'sandbox';
    } catch (e2) {
      return 'sandbox';
    }
  }

  function isWorkspaceMode() {
    return getAccessMode() === 'workspace';
  }

  /**
   * No-sandbox users should only see tools that are explicitly marked as safe
   * without an Adobe sandbox. This keeps the menu focused and avoids dead-end pages.
   */
  function isAccessModeAllowedForNavItem(item) {
    if (!isWorkspaceMode()) return true;
    if (!item) return false;
    return !!item.allowWorkspace;
  }

  var NAV = [
    { label: 'Home', href: 'home-new.html', allowWorkspace: true, ico: '<svg width="16" height="16" viewBox="0 0 18 18" fill="none" xmlns="http://www.w3.org/2000/svg"><path fill="currentColor" d="M17.666,10.125,9.375,1.834a.53151.53151,0,0,0-.75,0L.334,10.125a.53051.53051,0,0,0,0,.75l.979.9785A.5.5,0,0,0,1.6665,12H2v4.5a.5.5,0,0,0,.5.5h4a.5.5,0,0,0,.5-.5v-5a.5.5,0,0,1,.5-.5h3a.5.5,0,0,1,.5.5v5a.5.5,0,0,0,.5.5h4a.5.5,0,0,0,.5-.5V12h.3335a.5.5,0,0,0,.3535-.1465l.979-.9785A.53051.53051,0,0,0,17.666,10.125Z"/></svg>' },
    { label: 'Global values', href: 'global-settings.html?v=20260512-demo-nav', allowWorkspace: true, ico: '<svg width="16" height="16" viewBox="0 0 18 18" fill="none" xmlns="http://www.w3.org/2000/svg"><path fill="currentColor" d="M7.35,13.5a6.15759,6.15759,0,0,1,.204-1.55A25.07476,25.07476,0,0,0,6.168,9.7C5.1315,8.157,4.189,9.111,3.573,6.882c-.523-1.891.827-2.706.694-4.324A8.03648,8.03648,0,0,0,1,9c0,4.556,3.9715,7.271,6.777,7.866a3.44443,3.44443,0,0,0,.523.084c.015-.0385.0235-.0775.0375-.116A6.113,6.113,0,0,1,7.35,13.5Z"/><path fill="currentColor" d="M8.0135,2.327a1.85251,1.85251,0,0,0-.55-.226c-.909-.1055.44,2.3885.3885,2.057a1.15173,1.15173,0,0,1,2.2825-.0735A1.871,1.871,0,0,1,9.716,5.217c-.7055.927-.85,2.577-1.2,2.155-3.2955-1.35-2.9325.4355-1.85,1.629,1.279,1.4105,1.1365.8465,1.8865.8565A6.116,6.116,0,0,1,14.836,7.5V7.4335a2.883,2.883,0,0,1,.833-2,1.55006,1.55006,0,0,1,.365-.1745c-.096-.1745-.2-.342-.31-.509-.0185.0095-.035.022-.0545.031-.625.2915-.7115.3775-1,0a.788.788,0,0,1,.1735-1.163,7.993,7.993,0,0,0-5.83-2.6105c1.0135.014,2.223.765,1.6065,1.9645.093-.1905-2.0135-.645-2.3-.645-.386,0,.7875-1.4445.68-1.3195A8.04239,8.04239,0,0,0,5.692,1.719c.547.353,1.1555.2295,1.772.382A1.507,1.507,0,0,1,8.0135,2.327Z"/><path fill="currentColor" d="M13.5,9.05a4.45,4.45,0,1,0,4.45,4.45A4.45,4.45,0,0,0,13.5,9.05Zm-1.169,7.156-2.064-2.064a.25.25,0,0,1,0-.3535l.518-.518a.25.25,0,0,1,.3535,0L12.504,14.636l3.053-3.053a.25.25,0,0,1,.3535,0l.5215.5215a.25.25,0,0,1,0,.3535l-3.75,3.75A.25.25,0,0,1,12.331,16.206Z"/></svg>' },
    { label: 'Usage statistics', href: 'usage-statistics.html', allowWorkspace: true, onlyUserEmails: ['apalmer@adobe.com'], ico: '<svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="M3 3v14h14M6 13V9m4 4V5m4 8v-6"/></svg>' },
    {
      group: 'Profiles', id: 'profiles',
      items: [
        { label: 'Profile Viewer', href: 'index.html', ico: '<svg width="16" height="16" viewBox="0 0 18 18" fill="none" xmlns="http://www.w3.org/2000/svg"><path fill="currentColor" d="M9,.5A8.5,8.5,0,1,0,17.5,9,8.5,8.5,0,0,0,9,.5Zm5.491,13.59161a5.41289,5.41289,0,0,0-3.11213-1.56415.65361.65361,0,0,1-.5655-.65569V10.9256a.65656.65656,0,0,1,.16645-.42218A4.99536,4.99536,0,0,0,12.12006,7.3855c0-2.36029-1.25416-3.67963-3.14337-3.67963s-3.179,1.36835-3.179,3.67963A5.05147,5.05147,0,0,0,6.9892,10.5047a.655.655,0,0,1,.16656.42206v.94165a.64978.64978,0,0,1-.57006.65539,5.43158,5.43158,0,0,0-3.11963,1.5205,7.49965,7.49965,0,1,1,11.025.04731Z"/></svg>' },
        { label: 'Data viewer', href: 'schema-viewer.html', ico: '<svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><ellipse cx="8" cy="4.5" rx="6" ry="2.5"/><path d="M2 4.5v4c0 1.38 2.69 2.5 6 2.5.7 0 1.37-.04 2-.13"/><path d="M14 4.5v4c0 .47-.3.9-.8 1.27"/><path d="M2 8.5v4c0 1.38 2.69 2.5 6 2.5.7 0 1.37-.04 2-.13"/><path d="M14 8.5v1"/><circle cx="15" cy="14" r="2.5"/><path d="M17 16l1.5 1.5"/></svg>' },
        { label: 'Audience', href: 'audience-membership.html', ico: '<svg width="16" height="16" viewBox="0 0 18 18" fill="none" xmlns="http://www.w3.org/2000/svg"><circle fill="currentColor" cx="9" cy="9" r="2.1005"/><path fill="currentColor" d="M13.0745,9.75a4.12348,4.12348,0,0,1-5.5975,3.1L5.4185,16.1435A7.98449,7.98449,0,0,0,16.962,9.75Z"/><path fill="currentColor" d="M9.75,4.9255a4.13351,4.13351,0,0,1,2.13,1.095L15.0395,3.764A7.97551,7.97551,0,0,0,9.75,1.038Z"/><path fill="currentColor" d="M15.9115,4.985,12.75,7.2445A4.11065,4.11065,0,0,1,13.0765,8.25H16.964A7.93442,7.93442,0,0,0,15.9115,4.985Z"/><path fill="currentColor" d="M6.208,12.05A4.13,4.13,0,0,1,8.25,4.9255V1.038A7.9905,7.9905,0,0,0,4.147,15.35Z"/></svg>' },
        { label: 'Profile generation', href: 'profile-generation.html', navHideKey: 'profileGeneration', ico: '<svg width="16" height="16" viewBox="0 0 18 18" fill="none" xmlns="http://www.w3.org/2000/svg"><path fill="currentColor" d="M17.5,2H.5a.5.5,0,0,0-.5.5v13a.5.5,0,0,0,.5.5h17a.5.5,0,0,0,.5-.5V2.5A.5.5,0,0,0,17.5,2ZM17,15H15.272a4.915,4.915,0,0,0-3.815-1.987.6675.6675,0,0,1-.5775-.67v-.9665a.67047.67047,0,0,1,.17-.4315A5.10447,5.10447,0,0,0,12.211,7.759C12.211,5.3475,10.9325,4,9,4S5.75,5.4,5.75,7.7585a5.162,5.162,0,0,0,1.217,3.186.668.668,0,0,1,.1705.4315v.9625a.664.664,0,0,1-.5795.67A4.75762,4.75762,0,0,0,2.7,15H1V3H17Z"/></svg>' },
        { label: 'Profile generation \u2013 Snowflake', href: 'profile-generation-snowflake.html', navHideKey: 'profileGenerationSnowflake', ico: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="12" y1="2" x2="12" y2="22"/><line x1="2" y1="12" x2="22" y2="12"/><line x1="4.93" y1="4.93" x2="19.07" y2="19.07"/><line x1="19.07" y1="4.93" x2="4.93" y2="19.07"/><polyline points="9 4 12 7 15 4"/><polyline points="9 20 12 17 15 20"/><polyline points="4 9 7 12 4 15"/><polyline points="20 9 17 12 20 15"/></svg>' },
        { label: 'Consent', href: 'consent.html', ico: '<svg width="16" height="16" viewBox="0 0 18 18" fill="none" xmlns="http://www.w3.org/2000/svg"><path fill="currentColor" d="M7.35,13.5a6.15759,6.15759,0,0,1,.204-1.55A25.07476,25.07476,0,0,0,6.168,9.7C5.1315,8.157,4.189,9.111,3.573,6.882c-.523-1.891.827-2.706.694-4.324A8.03648,8.03648,0,0,0,1,9c0,4.556,3.9715,7.271,6.777,7.866a3.44443,3.44443,0,0,0,.523.084c.015-.0385.0235-.0775.0375-.116A6.113,6.113,0,0,1,7.35,13.5Z"/><path fill="currentColor" d="M8.0135,2.327a1.85251,1.85251,0,0,0-.55-.226c-.909-.1055.44,2.3885.3885,2.057a1.15173,1.15173,0,0,1,2.2825-.0735A1.871,1.871,0,0,1,9.716,5.217c-.7055.927-.85,2.577-1.2,2.155-3.2955-1.35-2.9325.4355-1.85,1.629,1.279,1.4105,1.1365.8465,1.8865.8565A6.116,6.116,0,0,1,14.836,7.5V7.4335a2.883,2.883,0,0,1,.833-2,1.55006,1.55006,0,0,1,.365-.1745c-.096-.1745-.2-.342-.31-.509-.0185.0095-.035.022-.0545.031-.625.2915-.7115.3775-1,0a.788.788,0,0,1,.1735-1.163,7.993,7.993,0,0,0-5.83-2.6105c1.0135.014,2.223.765,1.6065,1.9645.093-.1905-2.0135-.645-2.3-.645-.386,0,.7875-1.4445.68-1.3195A8.04239,8.04239,0,0,0,5.692,1.719c.547.353,1.1555.2295,1.772.382A1.507,1.507,0,0,1,8.0135,2.327Z"/><path fill="currentColor" d="M13.5,9.05a4.45,4.45,0,1,0,4.45,4.45A4.45,4.45,0,0,0,13.5,9.05Zm-1.169,7.156-2.064-2.064a.25.25,0,0,1,0-.3535l.518-.518a.25.25,0,0,1,.3535,0L12.504,14.636l3.053-3.053a.25.25,0,0,1,.3535,0l.5215.5215a.25.25,0,0,1,0,.3535l-3.75,3.75A.25.25,0,0,1,12.331,16.206Z"/></svg>' },
      ],
    },
    {
      group: 'Tools', id: 'tools',
      items: [
        { label: 'Gmail', href: 'gmail-tools.html', hub: true, skipNavVisibilityOption: true, ico: '<svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><rect x="2" y="4" width="16" height="12" rx="2"/><path d="M3 5l7 6 7-6"/></svg>' },
        { label: 'Gmail engagement', href: 'gmail-engagement.html', hubHref: 'gmail-tools.html', channel: 'Email', inDevelopment: true, navHideKey: 'gmailEngagement', ico: '<svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><rect x="2" y="4" width="16" height="12" rx="2"/><path d="M3 5l7 6 7-6"/><path d="M15 12v5m-2.5-2.5h5"/></svg>' },
        { label: 'Gmail diagnostics', href: 'gmail-diagnostics.html', hubHref: 'gmail-tools.html', inDevelopment: true, navHideKey: 'gmailDiagnostics', ico: '<svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><rect x="2" y="4" width="16" height="12" rx="2"/><path d="M3 5l7 6 7-6"/></svg>' },
        { label: 'Journeys', href: 'journeys.html', ico: '<svg width="16" height="16" viewBox="0 0 18 18" fill="none" xmlns="http://www.w3.org/2000/svg"><path fill="currentColor" d="M14.5,14c-1.933,0-3.5-.6265-3.5-1.4v-2c0,.773,1.567,1.533,3.5,1.533S18,11.373,18,10.6v2C18,13.3735,16.433,14,14.5,14ZM18,16.5895v-2.579c0,.773-1.567,1.4-3.5,1.4s-3.5-.6265-3.5-1.4V16.59c0,.773,1.567,1.4,3.5,1.4S18,17.363,18,16.5895Zm0-7.534c0-.773-1.5975-1.313-3.5305-1.313S11,8.2825,11,9.0555s1.567,1.4,3.5,1.4S18,9.829,18,9.0555Z"/><path fill="currentColor" d="M10,14a1,1,0,0,1-1-1V5a1,1,0,0,1,1-1h2.05a2.5,2.5,0,1,0,0-1H10A2,2,0,0,0,8,5V8H5.95a2.5,2.5,0,1,0,0,1H8v4a2,2,0,0,0,2,2ZM14.5,2A1.5,1.5,0,1,1,13,3.5,1.5,1.5,0,0,1,14.5,2Zm-11,8A1.5,1.5,0,1,1,5,8.5,1.5,1.5,0,0,1,3.5,10Z"/></svg>' },
        { label: 'Event tool', href: 'event-tool.html', ico: '<svg width="16" height="16" viewBox="0 0 18 18" fill="none" xmlns="http://www.w3.org/2000/svg"><path fill="currentColor" d="M16.3075,14.0675A.23049.23049,0,0,1,16.079,14.3h-.002l-4.3845.0075-3.3,3.6245A.226.226,0,0,1,8.231,18,.2305.2305,0,0,1,8,17.77V6.231A.2305.2305,0,0,1,8.23,6H8.2325a.226.226,0,0,1,.1615.068l7.8455,7.838A.22552.22552,0,0,1,16.3075,14.0675Zm-10.8145.796,1.436-2.504a.2285.2285,0,0,0-.094-.3085l-.5905-.3385a.228.228,0,0,0-.3135.075l-1.4355,2.504a.2285.2285,0,0,0,.094.3085l.59.3385A.228.228,0,0,0,5.493,14.8635ZM12.226,3.945l1.4355-2.504a.228.228,0,0,0-.0935-.3085L12.9775.794a.228.228,0,0,0-.3135.075L11.2285,3.373a.228.228,0,0,0,.0935.3085l.5905.3385A.228.228,0,0,0,12.226,3.945ZM1.9865,11.6615,4.62,10.479a.2285.2285,0,0,0,.1055-.3045l-.279-.621a.228.228,0,0,0-.2974-.12458L4.1465,9.43l-2.631,1.182a.2285.2285,0,0,0-.1055.3045l.279.621A.228.228,0,0,0,1.9865,11.6615ZM13.8535,6.557,16.487,5.375a.2285.2285,0,0,0,.1055-.3045l-.279-.6205a.228.228,0,0,0-.2974-.12458l-.0026.00108L13.38,5.5085a.2285.2285,0,0,0-.1055.3045l.279.621a.22749.22749,0,0,0,.29672.12437Zm-12.62.2855,2.825.5915A.228.228,0,0,0,4.323,7.24957V7.2495l.1395-.666a.2285.2285,0,0,0-.168-.275L1.469,5.717a.228.228,0,0,0-.26449.18443V5.9015l-.1395.666A.2285.2285,0,0,0,1.2335,6.8425ZM13.803,9.6785l2.8255.5915a.2285.2285,0,0,0,.2645-.1845l.139-.666a.22751.22751,0,0,0-.16728-.27483L16.864,9.1445,14.039,8.553a.228.228,0,0,0-.26449.18443V8.7375l-.1395.666A.2285.2285,0,0,0,13.803,9.6785ZM3.462,2.3165,5.4,4.4555a.2285.2285,0,0,0,.3225.0065l.504-.457a.229.229,0,0,0,.026-.3215l-1.938-2.139A.2285.2285,0,0,0,3.992,1.538l-.5045.457A.2285.2285,0,0,0,3.462,2.3165ZM7.7745.3195l.3105,2.87a.228.228,0,0,0,.257.194l.6765-.073a.22751.22751,0,0,0,.20957-.24412L9.228,3.0655,8.9175.196a.228.228,0,0,0-.25592-.19615L8.6605,0,7.984.0745a.22751.22751,0,0,0-.20957.24412Z"/></svg>' },
        { label: 'Orchestrated campaign triggers', href: 'orchestrated-campaign-trigger.html', ico: '<svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 4h9M3 10h7M3 16h5"/><path d="M13 8l4 2-4 2V8z"/><circle cx="16" cy="4" r="2"/></svg>' },
        { label: 'Webhooks', href: 'webhooks.html', ico: '<svg width="16" height="16" viewBox="0 0 20 20" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><path stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" d="M10 3a7 7 0 1 0 7 7h-2a5 5 0 1 1-5-5V3z"/><path stroke="currentColor" stroke-width="1.5" stroke-linecap="round" d="M10 7v6M7 10h6"/></svg>' },
        {
          label: 'Live activities',
          href: 'live-activities.html',
          ico:
            '<svg width="16" height="16" viewBox="0 0 18 18" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><path fill="currentColor" d="M10.25,7.027a.247.247,0,0,0-.25.244v9.897a.247.247,0,0,0,.423.1765L13.255,14.5h4c.223,0,.2395-.363.1125-.49S10.423,7.1,10.423,7.1A.24451.24451,0,0,0,10.25,7.027Z"/><path fill="currentColor" d="M1,1V6.238A5.36747,5.36747,0,0,1,3,5.15V3H14V8.579l2,2V1Z"/><path fill="currentColor" d="M4.5,6.1835a4.125,4.125,0,0,0-4.125,4.125c0,2.278,4.125,7.4765,4.125,7.4765s4.125-5.2,4.125-7.4765A4.125,4.125,0,0,0,4.5,6.1835Zm0,5.875a1.75,1.75,0,1,1,1.75-1.75A1.75,1.75,0,0,1,4.5,12.0585Z"/></svg>',
        },
        { label: 'Brand scraper', href: 'brand-scraper.html', allowWorkspace: true, ico: '<svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="10" cy="10" r="7.5"/><path d="M2.5 10h15"/><path d="M10 2.5a11 11 0 0 1 0 15"/><path d="M10 2.5a11 11 0 0 0 0 15"/></svg>' },
        { label: 'Image hosting', href: 'image-hosting.html', navHideKey: 'imageHosting', ico: '<svg width="16" height="16" viewBox="0 0 18 18" fill="none" xmlns="http://www.w3.org/2000/svg"><path fill="currentColor" d="M17.5,4H2.5a.5.5,0,0,0-.5.5v11a.5.5,0,0,0,.5.5h15a.5.5,0,0,0,.5-.5V4.5A.5.5,0,0,0,17.5,4ZM17,13.6865,14.364,11.05a1,1,0,0,0-1.414,0l-1.536,1.536L7.636,8.8075a1,1,0,0,0-1.414,0L3,12.0295V5H17Z"/><circle fill="currentColor" cx="14.5" cy="7.5" r="1.25"/></svg>' },
        { label: 'Demo asset library', href: 'demo-asset-library.html', navHideKey: 'demoAssetLibrary', ico: '<svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 5.5A1.5 1.5 0 0 1 4.5 4h3l1.5 2h6.5A1.5 1.5 0 0 1 17 7.5v7a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 3 14.5z"/><path d="M8 10.5l-1.5 1.5L8 13.5M12 10.5l1.5 1.5-1.5 1.5"/></svg>' },
        { label: 'Demo Studio', href: 'demo-studio.html', navHideKey: 'demoStudio', ico: '<svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 15.5V17h1.5l8.8-8.8-1.5-1.5z"/><path d="M13.8 4.7l1.5 1.5"/><path d="M15.5 11.5l.6 1.6 1.6.6-1.6.6-.6 1.6-.6-1.6-1.6-.6 1.6-.6z" fill="currentColor" stroke="none"/></svg>' },
        { label: 'Demo flows', href: 'demo-flows.html', navHideKey: 'demoFlows', ico: '<svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2.5" y="3" width="5" height="4" rx="1"/><rect x="12.5" y="8" width="5" height="4" rx="1"/><rect x="2.5" y="13" width="5" height="4" rx="1"/><path d="M7.5 5h2.5v5h2.5M10 10v5H7.5"/></svg>' },
        { label: 'PDF conversion', href: 'pdf-personalisation.html', allowWorkspace: true, ico: '<svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 2.5h8l4 4V17a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V3.5a1 1 0 0 1 1-1z"/><path d="M12 2.5v4h4M6.5 10h7M6.5 13h5"/><path d="M14.8 14.8l.4 1.1 1.1.4-1.1.4-.4 1.1-.4-1.1-1.1-.4 1.1-.4z" fill="currentColor" stroke="none"/></svg>' },
        { label: 'Real-time database', href: 'firebase-database.html', ico: '<svg width="16" height="16" viewBox="0 0 18 18" fill="none" xmlns="http://www.w3.org/2000/svg"><ellipse fill="currentColor" cx="9" cy="3.5" rx="8" ry="2.5"/><path fill="currentColor" d="M13.5,9.05a4.45,4.45,0,1,0,4.45,4.45A4.45,4.45,0,0,0,13.5,9.05Zm2.45,5.2h-1.7v1.7a.25.25,0,0,1-.25.25H13a.25.25,0,0,1-.25-.25v-1.7h-1.7A.25.25,0,0,1,10.8,14V13a.25.25,0,0,1,.25-.25h1.7v-1.7A.25.25,0,0,1,13,10.8h1a.25.25,0,0,1,.25.25v1.7h1.7a.25.25,0,0,1,.25.25v1A.25.25,0,0,1,15.95,14.25Z"/><path fill="currentColor" d="M7.5,13.5a5.986,5.986,0,0,1,.1735-1.41C5.144,11.928,1.75,11.3265,1,10.135V14.5c0,1.3415,3.3845,2.433,7.629,2.494A5.96609,5.96609,0,0,1,7.5,13.5Z"/><path fill="currentColor" d="M13.5,7.5a5.962,5.962,0,0,1,3.4805,1.119A.75086.75086,0,0,0,17,8.5V5.135c-1.2235,1.55-5.532,2-8,2s-7.106-.584-8-2V8.5c0,1.281,3.0855,2.3355,7.06,2.4815A5.99452,5.99452,0,0,1,13.5,7.5Z"/></svg>' },
        { label: 'Loyalty reward provider', href: 'loyalty-reward-provider.html', ico: '<svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10 2.5l1.2 3.6h3.8l-3.1 2.2 1.2 3.6L10 9.7 6.9 12l1.2-3.6-3.1-2.2h3.8z"/><rect x="3" y="14" width="14" height="3.5" rx="1"/></svg>' },
        { label: 'Audit events', href: 'audit-events.html', ico: '<svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M4 2h8l4 4v12a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V3a1 1 0 0 1 1-1z"/><path d="M12 2v4h4"/><path d="M7 10h6M7 13h4"/></svg>' },
        { label: 'MCP servers', href: 'mcp-servers.html', allowWorkspace: true, ico: '<svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="6" height="6" rx="1"/><rect x="11" y="3" width="6" height="6" rx="1"/><rect x="3" y="11" width="6" height="6" rx="1"/><path d="M11 14h6M14 11v6"/><circle cx="6" cy="6" r="1" fill="currentColor" stroke="none"/></svg>' },
      ],
    },
    {
      group: 'Decisioning', id: 'decisioning',
      items: [
        { label: 'Decisioning lab (Edge)', href: 'content-decision-live-edge.html', navHideKey: 'decisioningLabEdge', ico: '<svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><rect x="1" y="3" width="5" height="4" rx="1"/><rect x="1" y="13" width="5" height="4" rx="1"/><rect x="14" y="8" width="5" height="4" rx="1"/><path d="M6 5h3l3 5.5"/><path d="M6 15h3l3-5"/><path d="M12 10.5h2"/><path d="M10.5 1l.5 1.2.5-1.2M11.7 1.5l-1.2.5 1.2.5" stroke-width="1.1"/></svg>' },
        { label: 'Decisioning catalog', href: 'decisioning-catalog.html', ico: '<svg width="16" height="16" viewBox="0 0 18 18" fill="none" xmlns="http://www.w3.org/2000/svg"><path fill="currentColor" d="M2.5,4.5a1,1,0,1,0,1,1A1,1,0,0,0,2.5,4.5Zm3,.5h10a.5.5,0,0,0,0-1h-10a.5.5,0,0,0,0,1Zm-3,4a1,1,0,1,0,1,1A1,1,0,0,0,2.5,9Zm3,.5h10a.5.5,0,0,0,0-1h-10a.5.5,0,0,0,0,1Zm-3,4a1,1,0,1,0,1,1A1,1,0,0,0,2.5,13.5Zm3,.5h7a.5.5,0,0,0,0-1h-7a.5.5,0,0,0,0,1Z"/></svg>' },
        { label: 'Decisioning visualiser', href: 'decisioning-visualiser.html', allowWorkspace: true, ico: '<svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 18 18" aria-hidden="true"><path fill="currentColor" d="M13.5,9A4.5,4.5,0,1,0,18,13.5,4.5,4.5,0,0,0,13.5,9Zm2.0405,4.874L12.577,17.263a.3065.3065,0,0,1-.5135-.321l1-2.3745-1.4135-.607a.5295.5295,0,0,1-.1895-.835l2.964-3.3885a.3065.3065,0,0,1,.513.321l-1,2.3745,1.4125.607a.529.529,0,0,1,.1905.8345Z"/><path fill="currentColor" d="M8,13c0,.057.012.111.017.167A5.462,5.462,0,0,1,9,10.3435V5a1,1,0,0,1,1-1h2.05a2.5,2.5,0,1,0,0-1H10A2,2,0,0,0,8,5V8H5.95a2.5,2.5,0,1,0,0,1H8ZM14.5,2A1.5,1.5,0,1,1,13,3.5,1.5,1.5,0,0,1,14.5,2Zm-11,8A1.5,1.5,0,1,1,5,8.5,1.5,1.5,0,0,1,3.5,10Z"/></svg>' },
        {
          label: 'Decisioning overview (in development)',
          href: 'experience-decisioning.html',
          allowWorkspace: true,
          inDevelopment: true,
          navHideKey: 'decisioningOverview',
          ico: '<svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2v4"/><path d="M12 18v-4"/><path d="M4.93 4.93l2.83 2.83"/><path d="M12.24 12.24l2.83 2.83"/><path d="M2 12h4"/><path d="M18 12h-4"/><path d="M4.93 19.07l2.83-2.83"/><path d="M12.24 7.76l2.83-2.83"/></svg>',
        },
        {
          label: 'Journey arbitration',
          href: 'journey-arbitration-v3.html',
          allowWorkspace: true,
          skipNavVisibilityOption: true,
          ico: '<svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M4 4h12v4H4z"/><path d="M4 12h12v4H4z"/><path d="M16 8v4"/></svg>',
        },
      ],
    },
    {
      group: 'Data Collection', id: 'dataCollection',
      items: [
        {
          label: 'Tags',
          href: 'tags.html',
          navHideKey: 'dataCollectionTags',
          ico:
            '<svg width="16" height="16" viewBox="0 0 20 20" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><path stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" d="M3 7l7-3 7 3v8l-7 3-7-3V7z"/><path stroke="currentColor" stroke-width="1.5" stroke-linecap="round" d="M3 7l7 3 7-3"/><path stroke="currentColor" stroke-width="1.5" stroke-linecap="round" d="M10 10v8"/></svg>',
        },
      ],
    },
    {
      group: 'Architecture', id: 'architecture',
      items: [
        {
          label: 'Architecture',
          href: 'architecture.html',
          allowWorkspace: true,
          ico: '<svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><rect x="1.5" y="6" width="5" height="8" rx="1"/><rect x="13.5" y="6" width="5" height="8" rx="1"/><path d="M6.5 10h7m-3-3 3 3-3 3"/></svg>',
        },
        {
          label: 'My data flows',
          href: 'my-data-flows.html',
          allowWorkspace: true,
          onlyUserEmails: ['apalmer@adobe.com'],
          ico: '<svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><rect x="1" y="7" width="5" height="6" rx="1"/><rect x="14" y="1" width="5" height="6" rx="1"/><rect x="14" y="13" width="5" height="6" rx="1"/><path d="M6 10h4V4h4M10 10v6h4"/></svg>',
        },
        {
          label: 'AEP & Apps',
          href: 'aep-architecture-apps.html',
          allowWorkspace: true,
          navHideKey: 'aepArchitectureApps',
          ico:
            '<svg width="16" height="16" viewBox="0 0 18 18" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><path fill="currentColor" d="M8.7875,8.915,1.4435,5.1755c-.1205-.0615-.1205-.1615,0-.223l7.344-3.74a.47149.47149,0,0,1,.425,0L16.5565,4.95c.1205.0615.1205.1615,0,.223L9.2125,8.915A.468.468,0,0,1,8.7875,8.915Z"/><path fill="currentColor" d="M16.557,12.9525l-2.3-1.1705L9,14.459,3.742,11.782l-2.3,1.1705c-.1205.0615-.1205.1615,0,.223L8.7875,16.915a.468.468,0,0,0,.425,0l7.3445-3.7395C16.677,13.114,16.677,13.014,16.557,12.9525Z"/><path fill="currentColor" d="M16.557,8.9525l-2.3-1.1705L9,10.459,3.742,7.782l-2.3,1.1705c-.1205.0615-.1205.1615,0,.223L8.7875,12.915a.468.468,0,0,0,.425,0L16.557,9.1755C16.677,9.114,16.677,9.014,16.557,8.9525Z"/></svg>',
        },
      ],
    },
    {
      group: 'AEM', id: 'aem',
      items: [
        {
          label: 'EDS Demo Creator (in development)',
          href: 'eds-quickstart.html',
          inDevelopment: true,
          navHideKey: 'edsQuickstart',
          ico:
            '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><rect x="3" y="4" width="18" height="6" rx="1.5" stroke="currentColor" stroke-width="1.5"/><rect x="3" y="14" width="18" height="6" rx="1.5" stroke="currentColor" stroke-width="1.5"/><circle cx="6.5" cy="7" r="0.75" fill="currentColor"/><circle cx="6.5" cy="17" r="0.75" fill="currentColor"/><path stroke="currentColor" stroke-width="1.5" stroke-linecap="round" d="M10 7h7M10 17h7"/></svg>',
        },
      ],
    },
    {
      group: 'Demos', id: 'demos',
      items: [],
      /*
       * Demos sidebar policy:
       * - Flat subgroups first (no demoMeta): shared lab surfaces — Contact centre, iPad simulators
       *   (not the retired mobile preview hub) — tuned at runtime from RTDB (ajoLookups/{sandbox})
       *   so everyone sees the same entry points while copy/branding stays sandbox-specific.
       * - demoCustomer subgroups below: bespoke Web / Mobile / Call centre per customer; use
       *   demoMeta.owners (and optional sandboxes) so "Mine" / mine+sandbox lists stay owner-scoped.
       */
      subgroups: [
        {
          id: 'demoLlmLab',
          label: 'Brand Visibility',
          items: [
            {
              label: 'Brand Visibility Demo (in development)',
              href: 'demos/llm-demo/llm-demo.html',
              inDevelopment: true,
              navHideKey: 'llmDemo',
              ico:
                '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><path stroke="currentColor" stroke-width="1.5" stroke-linecap="round" d="M4 7h16M4 12h10M4 17h14"/><circle cx="18" cy="12" r="2.5" stroke="currentColor" stroke-width="1.5" fill="none"/></svg>',
            },
          ],
        },
        {
          id: 'demoIpadLab',
          label: 'iPad',
          items: [
            {
              label: 'iPad (in development)',
              href: 'ipad-demo.html',
              inDevelopment: true,
              navHideKey: 'ipadDemo',
              ico: '\uD83D\uDCF2',
            },
          ],
        },
        {
          id: 'demoCallCentreLab',
          label: 'Call Centre',
          items: [
            {
              label: 'Contact centre (in development)',
              href: 'call-centre-demo-v1.html',
              inDevelopment: true,
              navHideKey: 'callCenterDemoApalmer',
              ico: '\u260E\uFE0F',
            },
          ],
        },
        {
          id: 'demoBritishAirwaysTest',
          label: 'British Airways Test',
          demoCustomer: true,
          channels: [
            {
              id: 'britishAirwaysTestWeb',
              label: 'Web',
              items: [
                {
                  label: 'British Airways Test journey (in development)',
                  href: 'british-airways-test-demo.html',
                  inDevelopment: true,
                  navHideKey: 'britishAirwaysTestDemo',
                  demoMeta: { owners: ['kirkham'] },
                  ico:
                    '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><path d="M21 16v-2l-8-5V3.5a1.5 1.5 0 0 0-3 0V9L3 14v2l8-2.5V19l-2 1.5V22l3.5-1 3.5 1v-1.5L13 19v-5.5L21 16z" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/></svg>',
                },
              ],
            },
            {
              id: 'britishAirwaysTestMobile',
              label: 'Mobile',
              items: [
                {
                  label: 'British Airways Test mobile journey (in development)',
                  href: 'british-airways-test-mobile-demo.html',
                  inDevelopment: true,
                  navHideKey: 'britishAirwaysTestMobileDemo',
                  demoMeta: { owners: ['kirkham'] },
                  ico: '\uD83D\uDCF1',
                },
              ],
            },
          ],
        },
        {
          id: 'demoVuseItalia',
          label: 'Vuse Italia',
          demoCustomer: true,
          channels: [{
            id: 'vuseItaliaWeb',
            label: 'Web',
            items: [{
              label: 'Vuse Italia (web)',
              href: 'vuse-italia-demo.html',
              navHideKey: 'vuseItaliaWebDemo',
              demoMeta: { owners: ['apalmer'] },
              ico: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><path d="M4 5l8 14 8-14M8 5l4 7 4-7" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/></svg>',
            }],
          }],
        },
        {
          id: 'demoHm',
          label: 'H&M UAE',
          demoCustomer: true,
          channels: [{
            id: 'hmWeb',
            label: 'Web',
            items: [{
              label: 'H&M UAE website (in development)',
              href: 'hm-demo.html',
              inDevelopment: true,
              navHideKey: 'hmWebDemo',
              demoMeta: { owners: ['apalmer'] },
              ico: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><path d="M6 7h12l1 14H5L6 7zM9 8V5a3 3 0 0 1 6 0v3" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/></svg>',
            }],
          }],
        },
        {
          id: 'demoRiyadhAir',
          label: 'Riyadh Air',
          demoCustomer: true,
          channels: [{
            id: 'riyadhAirWeb',
            label: 'Web',
            items: [{
              label: 'Riyadh Air website (in development)',
              href: 'riyadh-air-demo.html',
              inDevelopment: true,
              navHideKey: 'riyadhAirWebDemo',
              demoMeta: { owners: ['apalmer'] },
              ico: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><path d="M21 16v-2l-8-5V3.5a1.5 1.5 0 0 0-3 0V9L3 14v2l8-2.5V19l-2 1.5V22l3.5-1 3.5 1v-1.5L13 19v-5.5L21 16z" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/></svg>',
            }],
          }],
        },
        {
          id: 'demoEtihad',
          label: 'Etihad',
          demoCustomer: true,
          channels: [
            {
              id: 'etihadWeb',
              label: 'Web',
              items: [
                {
                  label: 'Etihad journey (in development)',
                  href: 'etihad-demo.html',
                  inDevelopment: true,
                  navHideKey: 'etihadAirlineDemo',
                  demoMeta: { owners: ['apalmer'] },
                  ico:
                    '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><path d="M21 16v-2l-8-5V3.5a1.5 1.5 0 0 0-3 0V9L3 14v2l8-2.5V19l-2 1.5V22l3.5-1 3.5 1v-1.5L13 19v-5.5L21 16z" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/></svg>',
                },
              ],
            },
            {
              id: 'etihadMobile',
              label: 'Mobile',
              items: [
                {
                  label: 'Etihad mobile journey (in development)',
                  href: 'etihad-mobile-demo.html',
                  inDevelopment: true,
                  navHideKey: 'etihadMobileDemo',
                  demoMeta: { owners: ['apalmer'] },
                  ico: '\uD83D\uDCF1',
                },
              ],
            },
          ],
        },
        {
          id: 'demoCp',
          label: 'Center Parcs',
          demoCustomer: true,
          items: [
            { label: 'Decisioning', href: 'cp-decisioning-demo.html', navHideKey: 'cpDecisioningDemo',
              demoMeta: { owners: ['kirkham'], sandboxes: ['kirkham'] }, ico: '\uD83C\uDF32' },
          ],
        },
        {
          id: 'demoQatar',
          label: 'Qatar Airways',
          demoCustomer: true,
          items: [
            { label: 'Loyalty', href: 'qatar-loyalty-demo.html', navHideKey: 'qatarLoyaltyDemo',
              demoMeta: { owners: ['apalmer'], sandboxes: ['apalmer'] }, ico: '\u2606' },
            { label: 'Loyalty concept', href: 'qatar-loyalty-concept/index.html', navHideKey: 'qatarLoyaltyConcept',
              demoMeta: { owners: ['apalmer'], sandboxes: ['apalmer'] }, ico: '\u2726' },
            { label: 'Qatar Airways - Coworker', href: 'qatar-loyalty-concept/qatar-airways-coworker.html', navHideKey: 'qatarCoworkerDemo',
              demoMeta: { owners: ['apalmer'], sandboxes: ['apalmer'] }, ico: '\u25A3' },
          ],
        },
        {
          id: 'demoGitexAirline',
          label: 'Gitex · Airline',
          demoCustomer: true,
          items: [
            { label: 'Airline - Coworker', href: 'gitex-airline-coworker/index.html', navHideKey: 'gitexAirlineCoworker',
              demoMeta: { owners: ['apalmer'], sandboxes: ['apalmer'] }, ico: '\u2708' },
          ],
        },
        {
          id: 'demoBp',
          label: 'BP',
          demoCustomer: true,
          items: [
            { label: 'Content Analysis', href: '/atlantis', navHideKey: 'bpContentAnalysisDemo',
              demoMeta: { owners: ['kirkham'] }, ico: '\u25A7' },
          ],
        },
        {
          id: 'demoJet2',
          label: 'Jet2',
          demoCustomer: true,
          items: [
            { label: 'Loyalty', href: 'jet2-loyalty-demo.html', navHideKey: 'jet2LoyaltyDemo',
              demoMeta: { owners: ['kirkham'] }, ico: '\u2606' },
          ],
        },
        {
          id: 'demoLloyds',
          label: 'Lloyds',
          demoCustomer: true,
          items: [
            { label: 'Loyalty', href: 'lloyds-loyalty-demo.html', navHideKey: 'lloydsLoyaltyDemo',
              demoMeta: { owners: ['kirkham'] }, ico: '\u2606' },
          ],
        },
        {
          id: 'demoTui',
          label: 'TUI',
          demoCustomer: true,
          channels: [
            {
              id: 'tuiWeb',
              label: 'Web',
              items: [
                {
                  label: 'TUI journey (in development)',
                  href: 'tui-demo.html',
                  inDevelopment: true,
                  navHideKey: 'tuiHolidayDemo',
                  demoMeta: { owners: ['prisacar'] },
                  ico:
                    '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><path d="M2 20h20M4 20V9l8-5 8 5v11M9 20v-6h6v6" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>',
                },
                {
                  label: 'TUI Decisioning (in development)',
                  href: 'tui-decisioning-demo.html',
                  inDevelopment: true,
                  navHideKey: 'tuiDecisioningDemo',
                  demoMeta: { owners: ['kirkham'], sandboxes: ['kirkham'] },
                  ico: '🎯',
                },
              ],
            },
            {
              id: 'tuiMobile',
              label: 'Mobile',
              items: [
                {
                  label: 'TUI mobile journey (in development)',
                  href: 'tui-mobile-demo.html',
                  inDevelopment: true,
                  navHideKey: 'tuiMobileDemo',
                  demoMeta: { owners: ['prisacar'] },
                  ico: '📱',
                },
              ],
            },
          ],
        },
        {
          id: 'demoKsia',
          label: 'KSIA',
          demoCustomer: true,
          channels: [
            {
              id: 'ksiaWeb',
              label: 'Web',
              items: [
                {
                  label: 'KSIA airport journey (in development)',
                  href: 'ksia-demo.html',
                  inDevelopment: true,
                  navHideKey: 'ksiaAirportDemo',
                  demoMeta: { owners: ['apalmer'] },
                  ico:
                    '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><path d="M2 20h20M4 20V9l8-5 8 5v11M9 20v-6h6v6" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>',
                },
              ],
            },
            {
              id: 'ksiaMobile',
              label: 'Mobile',
              items: [
                {
                  label: 'KSIA AIVC mobile app (in development)',
                  href: 'ksia-mobile-demo.html',
                  inDevelopment: true,
                  navHideKey: 'ksiaMobileDemo',
                  demoMeta: { owners: ['apalmer'] },
                  ico: '\uD83D\uDCF1',
                },
              ],
            },
          ],
        },
        {
          id: 'demoArmcom',
          label: 'Arm',
          demoCustomer: true,
          channels: [
            {
              id: 'armcomWeb',
              label: 'Web',
              items: [
                {
                  label: 'Client Journey',
                  href: 'arm-journey.html',
                  navHideKey: 'armcomJourneyPresenter',
                  demoMeta: { owners: ['apalmer'] },
                  ico:
                    '<svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 14c1.5-2 3-4 5.5-4S11 13 14 13s4-2 4-2"/><circle cx="2.8" cy="14" r="1.2" fill="currentColor"/><circle cx="7.5" cy="10" r="1.2" fill="currentColor"/><circle cx="14" cy="13" r="1.2" fill="currentColor"/></svg>',
                },
                {
                  label: 'Arm',
                  href: 'armcom-demo.html',
                  navHideKey: 'armcomDemo',
                  demoMeta: { owners: ['apalmer'] },
                  ico:
                    '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><path d="M4 18V6l8-4 8 4v12l-8 4-8-4Z" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/><path d="M12 22V10M4 6l8 4 8-4" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/></svg>',
                },
                {
                  label: 'developer.arm.com',
                  href: 'armcom-demo.html?frame=developer/index.html',
                  navHideKey: 'armcomDeveloperWebDemo',
                  demoMeta: { owners: ['apalmer'] },
                  ico:
                    '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="16 18 22 12 16 6"/><polyline points="8 6 2 12 8 18"/></svg>',
                },
                {
                  label: 'Email nurture',
                  href: 'armcom-demo.html?frame=resources/email-nurture.html',
                  navHideKey: 'armcomEmailNurtureDemo',
                  demoMeta: { owners: ['apalmer'] },
                  ico:
                    '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 7 9 6 9-6"/></svg>',
                },
              ],
            },
            {
              id: 'armcomMobile',
              label: 'Mobile',
              items: [
                {
                  label: 'Arm Developer',
                  href: 'armcom-mobile-demo.html',
                  inDevelopment: true,
                  navHideKey: 'armcomMobileDemo',
                  demoMeta: { owners: ['apalmer'] },
                  ico: '\uD83D\uDCF1',
                },
              ],
            },
          ],
        },
        {
          id: 'demoAlshaya',
          label: 'Alshaya',
          demoCustomer: true,
          channels: [
            {
              id: 'alshayaWeb',
              label: 'Web',
              items: [
                {
                  label: 'Starbucks (in development)',
                  href: 'starbucks-demo.html',
                  inDevelopment: true,
                  navHideKey: 'starbucksWebDemo',
                  demoMeta: { owners: ['apalmer'], sandbox: 'demoemea' },
                  ico:
                    '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><circle cx="12" cy="12" r="9" stroke="currentColor" stroke-width="1.5"/><path d="M8 14c1.2 2 2.4 3 4 3s2.8-1 4-3" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/><path d="M9 10h.01M15 10h.01" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
                },
              ],
            },
            {
              id: 'alshayaMobile',
              label: 'Mobile',
              items: [
                {
                  label: 'Starbucks mobile (in development)',
                  href: 'starbucks-mobile-demo.html',
                  inDevelopment: true,
                  navHideKey: 'starbucksMobileDemo',
                  demoMeta: { owners: ['apalmer'], sandbox: 'demoemea' },
                  ico: '\uD83D\uDCF1',
                },
              ],
            },
          ],
        },
        {
          id: 'demoFnb',
          label: 'FNB',
          demoCustomer: true,
          channels: [
            {
              id: 'fnbWeb',
              label: 'Web',
              items: [
                {
                  label: 'FNB journey (in development)',
                  href: 'fnb-demo.html',
                  inDevelopment: true,
                  navHideKey: 'fnbDemo',
                  demoMeta: { owners: ['kirkham'] },
                  ico: '\uD83C\uDFE6',
                },
              ],
            },
            {
              id: 'fnbMobile',
              label: 'Mobile',
              items: [
                {
                  label: 'FNB journey (web · mobile sim)',
                  href: 'fnb-demo.html?aepSimMobile=1',
                  inDevelopment: true,
                  navHideKey: 'mobileDemoFnbPhone',
                  demoMeta: { owners: ['kirkham'] },
                  ico: '\uD83D\uDCF1',
                },
              ],
            },
          ],
        },
        {
          id: 'demoOldMutual',
          label: 'Old Mutual',
          demoCustomer: true,
          channels: [
            {
              id: 'omWeb',
              label: 'Web',
              items: [
                {
                  label: 'Old Mutual journey (in development)',
                  href: 'oldmutual-demo.html',
                  inDevelopment: true,
                  navHideKey: 'oldMutualDemo',
                  demoMeta: { owners: ['kirkham'] },
                  ico: '\uD83E\uDDED',
                },
              ],
            },
          ],
        },
        {
          id: 'demoAdmiral',
          label: 'Admiral',
          demoCustomer: true,
          channels: [
            {
              id: 'admiralWeb',
              label: 'Web',
              items: [
                {
                  label: 'Admiral journey (in development)',
                  href: 'admiral-demo.html',
                  inDevelopment: true,
                  navHideKey: 'admiralDemo',
                  demoMeta: { owners: ['sburch'] },
                  ico:
                    '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><path d="M12 3.5L19.2 7.2V16.8L12 20.5L4.8 16.8V7.2L12 3.5Z" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/><path d="M12 3.5V20.5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/><path d="M4.8 7.2L12 11L19.2 7.2" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>',
                },
              ],
            },
          ],
        },
        {
          id: 'demoAviva',
          label: 'Aviva',
          demoCustomer: true,
          channels: [
            {
              id: 'avivaWeb',
              label: 'Web',
              items: [
                {
                  label: 'Car insurance journey',
                  href: '/profile-viewer/aviva-target-demo.html',
                  navHideKey: 'avivaTargetCarInsurance',
                  demoMeta: { owners: ['kirkham'], sandbox: 'demoemea' },
                  ico:
                    '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><path d="M4 17h16l-1.5-5H5.5L4 17z" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/><circle cx="7.5" cy="17.5" r="1.5" stroke="currentColor" stroke-width="1.5"/><circle cx="16.5" cy="17.5" r="1.5" stroke="currentColor" stroke-width="1.5"/><path d="M6 12h12" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" opacity="0.5"/></svg>',
                },
              ],
            },
          ],
        },
        {
          id: 'demoQia',
          label: 'QIA',
          demoCustomer: true,
          channels: [
            {
              id: 'qiaWeb',
              label: 'Web',
              items: [
                {
                  label: 'Campaign and subscriber journey (in development)',
                  href: 'qia-demo.html',
                  inDevelopment: true,
                  navHideKey: 'qiaOrchestrationDemo',
                  demoMeta: { owners: ['apalmer'] },
                  ico:
                    '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><path d="M12 3l7 4v10l-7 4-7-4V7l7-4z" stroke="currentColor" stroke-width="1.5"/><path d="M8 9h8M8 12h8M8 15h5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>',
                },
              ],
            },
          ],
        },
        {
          id: 'demoPremierInn',
          label: 'Premier Inn',
          demoCustomer: true,
          channels: [
            {
              id: 'piWeb',
              label: 'Web',
              items: [
                {
                  label: 'Premier Inn (in development)',
                  href: 'premier-inn-demo.html',
                  inDevelopment: true,
                  navHideKey: 'premierInnDemo',
                  demoMeta: { owners: ['apalmer'] },
                  ico:
                    '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><path d="M4 10h16v10H4z" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/><path d="M8 10V7a4 4 0 0 1 8 0v3" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/><path d="M4 14h16" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>',
                },
              ],
            },
          ],
        },
        {
          id: 'demoSaga',
          label: 'Saga',
          demoCustomer: true,
          channels: [
            {
              id: 'sagaWeb',
              label: 'Web',
              items: [
                {
                  label: 'Saga Cruises (in development)',
                  href: 'saga-demo.html',
                  inDevelopment: true,
                  navHideKey: 'sagaDemo',
                  demoMeta: { owners: ['apalmer'], sandbox: 'apalmer' },
                  ico:
                    '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><path d="M4 18h16" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/><path d="M8 18V8l4-3 4 3v10" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/><path d="M6 14h12" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" opacity="0.55"/></svg>',
                },
              ],
            },
          ],
        },
        {
          id: 'demoMiral',
          label: 'Miral',
          demoCustomer: true,
          channels: [
            {
              id: 'miralWeb',
              label: 'Web',
              items: [
                {
                  label: 'Ferrari World Yas Island (in development)',
                  href: 'ferrari-world-abu-dhabi/index.html',
                  inDevelopment: true,
                  navHideKey: 'miralFerrariworldDemo',
                  demoMeta: { owners: ['apalmer'] },
                  ico:
                    '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><path d="M5 16l7-12 7 12" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/><path d="M8.5 13h7" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>',
                },
                {
                  label: 'WB World Yas Island (in development)',
                  inDevelopment: true,
                  href: 'wb-world-abu-dhabi/index.html',
                  navHideKey: 'miralWbworldWebsite',
                  demoMeta: { owners: ['apalmer'] },
                  ico:
                    '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><path d="M4 6h16v12H4z" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/><path d="M8 10h8M8 14h5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>',
                },
                {
                  label: 'SeaWorld Yas Island (in development)',
                  inDevelopment: true,
                  href: 'seaworld-abu-dhabi/index.html',
                  navHideKey: 'miralSeaworldWebsite',
                  demoMeta: { owners: ['apalmer'] },
                  ico:
                    '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><path d="M12 3c-4 3-7 7-7 11a7 7 0 0 0 14 0c0-4-3-8-7-11z" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/><path d="M8 14c1.5 2 3.5 3 4 3s2.5-1 4-3" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>',
                },
              ],
            },
          ],
        },
        {
          id: 'demoDonate',
          label: 'Donate',
          demoCustomer: true,
          channels: [
            {
              id: 'donateWeb',
              label: 'Web',
              items: [
                {
                  label: 'Donate (in development)',
                  href: 'donate-demo.html',
                  inDevelopment: true,
                  navHideKey: 'donateDemo',
                  ico: '\uD83D\uDC9D',
                  demoMeta: { owners: ['kirkham'] },
                },
              ],
            },
          ],
        },
        {
          id: 'demoRaceForLife',
          label: 'Race for Life',
          demoCustomer: true,
          channels: [
            {
              id: 'rflWeb',
              label: 'Web',
              items: [
                {
                  label: 'Race for Life (in development)',
                  href: 'race-for-life-demo.html',
                  inDevelopment: true,
                  navHideKey: 'raceForLifeDemo',
                  ico: '\uD83C\uDFC3',
                  demoMeta: { owners: ['kirkham'] },
                },
              ],
            },
          ],
        },
        {
          id: 'demoMod',
          label: 'British Army',
          demoCustomer: true,
          channels: [
            {
              id: 'modWeb',
              label: 'Web',
              items: [
                {
                  label: 'British Army (in development)',
                  href: 'mod-demo.html',
                  inDevelopment: true,
                  navHideKey: 'modDemo',
                  demoMeta: { owners: ['kirkham'] },
                  ico:
                    '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><path stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" d="M12 3l2 4 4.5.5-3 3 1 5L12 14l-4.5 3 1-5-3-3L10 7l2-4z"/><path stroke="currentColor" stroke-width="1.5" d="M6 21h12" opacity="0.6"/></svg>',
                },
              ],
            },
          ],
        },
        {
          id: 'demoSky',
          label: 'Sky',
          demoCustomer: true,
          channels: [
            {
              id: 'skyWeb',
              label: 'Web',
              items: [
                {
                  label: 'Sky (in development)',
                  href: 'sky-demo.html',
                  inDevelopment: true,
                  navHideKey: 'skyDemo',
                  demoMeta: { owners: ['kirkham'] },
                  ico:
                    '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><path stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" d="M4 18V6l8-3 8 3v12l-8 3-8-3z"/><path stroke="currentColor" stroke-width="1.5" d="M12 3v18" opacity="0.5"/></svg>',
                },
              ],
            },
            {
              id: 'skyNewsWeb',
              label: 'Sky News',
              items: [
                {
                  label: 'Sky News (in development)',
                  href: 'sky-news-demo.html',
                  inDevelopment: true,
                  navHideKey: 'skyNewsDemo',
                  demoMeta: { owners: ['kirkham'] },
                  ico:
                    '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><path stroke="currentColor" stroke-width="1.5" d="M4 6h16v12H4z"/><path stroke="currentColor" stroke-width="1.5" stroke-linecap="round" d="M8 20h8"/><path stroke="currentColor" stroke-width="1.5" d="M12 6v14" opacity="0.55"/></svg>',
                },
              ],
            },
            {
              id: 'skyMobile',
              label: 'Mobile',
              items: [
                {
                  label: 'Sky mobile journey (in development)',
                  href: 'sky-mobile-demo.html',
                  inDevelopment: true,
                  navHideKey: 'skyMobileDemo',
                  demoMeta: { owners: ['kirkham'] },
                  ico: '📱',
                },
              ],
            },
          ],
        },
        {
          id: 'demoRoccoForte',
          label: 'Rocco Forte Hotels',
          demoCustomer: true,
          channels: [
            {
              id: 'roccoForteWeb',
              label: 'Web',
              items: [
                {
                  label: 'Rocco Forte Hotels (in development)',
                  href: 'rocco-forte-demo.html',
                  inDevelopment: true,
                  navHideKey: 'roccoForteDemo',
                  demoMeta: { owners: ['kirkham'] },
                  ico:
                    '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><path stroke="currentColor" stroke-width="1.5" d="M4 10h16v8H4z"/><path stroke="currentColor" stroke-width="1.5" stroke-linecap="round" d="M8 10V7a4 4 0 0 1 8 0v3"/><path stroke="currentColor" stroke-width="1.5" d="M12 14v2" opacity="0.6"/></svg>',
                },
              ],
            },
          ],
        },
        {
          id: 'demoJlr',
          label: 'JLR',
          demoCustomer: true,
          channels: [
            {
              id: 'jlrWeb',
              label: 'Web',
              items: [
                {
                  label: 'JLR (in development)',
                  href: 'jlr-demo.html',
                  inDevelopment: true,
                  navHideKey: 'jlrDemo',
                  demoMeta: { owners: ['kirkham'] },
                  ico:
                    '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><path stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" d="M4 7h16v10H4z"/><path stroke="currentColor" stroke-width="1.5" stroke-linecap="round" d="M8 11h8M8 14h5" opacity="0.65"/></svg>',
                },
              ],
            },
          ],
        },
        {
          id: 'demoNavigator',
          label: 'Navigator Global',
          demoCustomer: true,
          channels: [
            {
              id: 'navWeb',
              label: 'Web',
              items: [
                {
                  label: 'Navigator Global (in development)',
                  href: 'navigator-global-demo.html',
                  inDevelopment: true,
                  navHideKey: 'navigatorGlobalDemo',
                  demoMeta: { owners: ['kirkham'] },
                  ico:
                    '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><path stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" d="M12 2a7 7 0 015.196 11.607l2.804 2.804a1 1 0 01-1.414 1.414l-2.804-2.804A7 7 0 1112 2z"/><circle cx="12" cy="11" r="3.5" stroke="currentColor" stroke-width="1.5" fill="none"/></svg>',
                },
              ],
            },
          ],
        },
        {
          id: 'demoSocial',
          label: 'Social',
          demoCustomer: true,
          channels: [
            {
              id: 'socialWeb',
              label: 'Web',
              items: [
                {
                  label: 'Facebook',
                  href: 'social/facebook.html',
                  inDevelopment: true,
                  navHideKey: 'socialFacebookDemo',
                  demoMeta: { owners: ['apalmer'] },
                  ico:
                    '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><path d="M18 2h-3a5 5 0 00-5 5v3H7v4h3v8h4v-8h3l1-4h-4V7a1 1 0 011-1h3z" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>',
                },
                {
                  label: 'LinkedIn',
                  href: 'social/linkedin.html',
                  inDevelopment: true,
                  navHideKey: 'socialLinkedinArmDemo',
                  demoMeta: { owners: ['apalmer'] },
                  ico:
                    '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><path d="M16 8a6 6 0 016 6v7h-4v-7a2 2 0 00-4 0v7h-4v-7a6 6 0 016-6zM2 9h4v12H2V9zM4 6a2 2 0 100-4 2 2 0 000 4z" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/></svg>',
                },
                {
                  label: 'TikTok — Profile',
                  href: 'social/tiktok.html',
                  inDevelopment: true,
                  navHideKey: 'socialTiktokDemo',
                  demoMeta: { owners: ['apalmer'] },
                  ico:
                    '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><path d="M9 12a4 4 0 100 8 4 4 0 000-8zm0 0V4h4a4 4 0 004 4" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>',
                },
              ],
            },
          ],
        },
      ],
    },
  ];

  function navigationContext() {
    return {
      emails: currentPortalUserEmails(),
      workspace: isWorkspaceMode(),
      sandbox: getCurrentSandboxNameForDemoNav(),
      owner: getDemoNavOwnerHandle(),
      visibility: getDemoNavVisibility(),
      experimental: isInDevCapabilitiesEnabled(),
      hidden: function (record) {
        return (record.id && lsGet(LS_NAV_SHOW_PREFIX + record.id, '') === '0') ||
          isNavInDevHidden(navHideKeyForItem(record));
      },
    };
  }

  function allDestinations() {
    return navigationContract ? navigationContract.create(NAV, brandScraperDemoNavEntries || []) : [];
  }

  function permittedDestinations(options) {
    var opts = options || {};
    return allDestinations().filter(function (record) {
      return navigationContract.eligible(record, navigationContext(), { ignorePreferences: !!opts.includeFiltered });
    });
  }

  function notifyNavigationChanged() {
    window.dispatchEvent(new CustomEvent('aep-lab-nav-updated'));
  }

  function rebuildNavigation() {
    if (!navigationContract) return;
    document.querySelectorAll('.dashboard-sidebar').forEach(buildSidebar);
    notifyNavigationChanged();
  }

  function migrateGroupPreferences() {
    if (lsGet('aepNavTaskGroups_v1', '') === '1') return;
    var states = getGroupStates();
    ['journeys', 'settings'].forEach(function (id) {
      if (typeof states[id] === 'undefined' && typeof states.tools === 'boolean') states[id] = states.tools;
    });
    saveGroupStates(states);
    allDestinations().forEach(function (record) {
      if (isNavInDevHidden(navHideKeyForItem(record))) lsSet(LS_NAV_SHOW_PREFIX + record.id, '0');
    });
    lsSet('aepNavTaskGroups_v1', '1');
  }

  /* ── localStorage helpers ── */

  function lsGet(key, fallback) {
    try { var v = localStorage.getItem(key); return v !== null ? v : fallback; }
    catch (e) { return fallback; }
  }
  function lsSet(key, val) {
    try { localStorage.setItem(key, val); } catch (e) {}
  }

  function isCollapsed() { return lsGet(LS_COLLAPSED, '0') === '1'; }

  function persistCollapsed(collapsed) {
    lsSet(LS_COLLAPSED, collapsed ? '1' : '0');
    var html = document.documentElement;
    if (collapsed) html.setAttribute('data-sidebar-collapsed', '');
    else html.removeAttribute('data-sidebar-collapsed');
  }

  function getGroupStates() {
    try { return JSON.parse(lsGet(LS_GROUPS, '{}')); }
    catch (e) { return {}; }
  }

  function saveGroupStates(s) { lsSet(LS_GROUPS, JSON.stringify(s)); }

  function sidebarScrollStorage(value, fallback) {
    var defaultTop = typeof fallback === 'number' ? fallback : 0;
    if (sidebarScrollStorageFailed) return defaultTop;
    try {
      if (typeof value === 'number') {
        sessionStorage.setItem(NAV_SCROLL_KEY, String(value));
        return value;
      }
      var stored = sessionStorage.getItem(NAV_SCROLL_KEY);
      var top = stored === null ? defaultTop : Number(stored);
      if (!Number.isFinite(top) || top < 0) {
        console.warn('[lab-nav] Ignoring invalid sidebar scroll position.');
        return defaultTop;
      }
      return top;
    } catch (error) {
      sidebarScrollStorageFailed = true;
      console.warn('[lab-nav] Sidebar scroll continuity is unavailable in this tab.');
      return defaultTop;
    }
  }

  function hasSidebarScrollBox(nav) {
    return nav && nav.clientHeight > 0 && /^(auto|scroll)$/.test(getComputedStyle(nav).overflowY);
  }

  function restoreSidebarScroll(sidebar) {
    var state = sidebarScrollStates.get(sidebar);
    var nav = sidebar.querySelector('.dashboard-sidebar-nav');
    // Hidden/off-canvas mounts wait for their own layout; mobile's wrapping menu is not a scroll box.
    if (!state || !state.pending) return;
    if (!hasSidebarScrollBox(nav)) {
      if (nav && !state.observer) {
        state.observer = new ResizeObserver(function () { restoreSidebarScroll(sidebar); });
        state.observer.observe(nav);
      }
      return;
    }
    nav.scrollTop = state.top;
    state.top = nav.scrollTop;
    state.pending = false;
    if (state.observer) {
      state.observer.disconnect();
      state.observer = null;
    }
  }

  function bindSidebarScroll(sidebar, nav, state) {
    function remember() {
      if (state.pending || sidebar.querySelector('.dashboard-sidebar-nav') !== nav || !hasSidebarScrollBox(nav)) return;
      state.top = nav.scrollTop;
    }
    nav.addEventListener('scroll', remember, { passive: true });
    nav.addEventListener('click', function () {
      remember();
      if (!state.pending && hasSidebarScrollBox(nav)) sidebarScrollStorage(state.top);
    });
    function userScroll() {
      if (!hasSidebarScrollBox(nav)) return;
      state.pending = false;
      remember();
      if (state.observer) {
        state.observer.disconnect();
        state.observer = null;
      }
    }
    nav.addEventListener('wheel', userScroll, { passive: true });
    nav.addEventListener('touchstart', userScroll, { passive: true });
    nav.addEventListener('keydown', function (event) {
      if (['ArrowDown', 'ArrowUp', 'PageDown', 'PageUp', 'Home', 'End', ' '].indexOf(event.key) !== -1) userScroll();
    });
    restoreSidebarScroll(sidebar);
  }

  window.addEventListener('pagehide', function () {
    document.querySelectorAll('.dashboard-sidebar').forEach(function (sidebar) {
      var state = sidebarScrollStates.get(sidebar);
      var nav = sidebar.querySelector('.dashboard-sidebar-nav');
      if (state && !state.pending && hasSidebarScrollBox(nav)) sidebarScrollStorage(nav.scrollTop);
    });
  });
  window.addEventListener('pageshow', function () {
    document.querySelectorAll('.dashboard-sidebar').forEach(function (sidebar) {
      var state = sidebarScrollStates.get(sidebar);
      if (!state) return;
      state.top = sidebarScrollStorage(undefined, state.top);
      state.pending = true;
      restoreSidebarScroll(sidebar);
    });
  });

  /* ── Helpers ── */

  function currentFile() {
    try {
      var p = String(window.location.pathname || '').replace(/\\/g, '/');
      var needle = '/profile-viewer/';
      var i = p.indexOf(needle);
      if (i !== -1) {
        var tail = p.slice(i + needle.length).replace(/^\/+/, '');
        if (tail) return tail;
      }
    } catch (e) {}
    return (window.location.pathname || '').split('/').pop() || '';
  }

  /**
   * Prefix relative nav hrefs when the page is not at profile-viewer root
   * (e.g. miral/*.html → ../home.html).
   */
  function navHrefPrefix() {
    try {
      var p = String(window.location.pathname || '').replace(/\\/g, '/');
      if (p.indexOf('/_archive/firebase-hosting-legacy/') !== -1) return '../';
      var marker = '/profile-viewer/';
      var pvIdx = p.indexOf(marker);
      if (pvIdx === -1) return '';
      var after = p.slice(pvIdx + marker.length);
      var segs = after.split('/').filter(Boolean);
      if (segs.length <= 1) return '';
      var ups = segs.length - 1;
      var out = '';
      for (var i = 0; i < ups; i++) out += '../';
      return out;
    } catch (e) {}
    return '';
  }

  function navHrefBasename(href) {
    var base = String(href || '').split('#')[0].split('?')[0];
    var parts = base.split('/').filter(Boolean);
    return parts.length ? parts[parts.length - 1] : base;
  }

  /** Match nav href to current page; supports same file + hash when href includes #fragment. */
  function navItemActive(defHref, filename) {
    if (navigationContract) {
      var current = navigationContract.find(allDestinations(), window.location.pathname + window.location.search + window.location.hash);
      var target = navigationContract.find(allDestinations(), defHref);
      return !!(current && target && (current.id === target.id || current.collection === target.id ||
        current.id === 'create-demo' && target.id === 'demo-recipes' ||
        current.hubHref === target.href && navigationContract.eligible(current, navigationContext())));
    }
    if (!defHref) return false;
    var parts = defHref.split('#');
    var base = (parts[0] || '').split('?')[0];
    var fileTail = String(filename || '');
    if (fileTail !== base && navHrefBasename(base) !== navHrefBasename(fileTail)) return false;
    if (parts.length >= 2 && parts[1]) {
      return (window.location.hash || '') === '#' + parts[1];
    }
    return true;
  }

  function mk(tag, cls, attrs) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (attrs) Object.keys(attrs).forEach(function (k) { e.setAttribute(k, attrs[k]); });
    return e;
  }

  function normalizeNavLabelText(s) {
    return String(s == null ? '' : s).replace(/\u00a0/g, ' ').trim();
  }

  function stripInDevelopmentSuffix(s) {
    return normalizeNavLabelText(s).replace(/\s+\(in development\)\s*$/i, '').trim();
  }

  /** Global values checklist: legacy nav used “(demo)” before in-development tagging */
  function stripDemoSuffix(s) {
    return normalizeNavLabelText(s).replace(/\s+\(demo\)\s*$/i, '').trim();
  }

  function generatedNavHideKeyFromHref(href) {
    var base = String(href || '').split('#')[0].trim();
    if (!base || /^https?:\/\//i.test(base) || !/\.html$/i.test(base)) return '';
    // Keep Home + Global values always available so users can recover settings.
    if (base === 'home.html' || base === 'home-new.html' || base === 'global-settings.html') return '';
    return 'menu_' + base
      .replace(/\.html$/i, '')
      .replace(/[^a-zA-Z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .toLowerCase();
  }

  function navHideKeyForItem(item) {
    if (!item) return '';
    if (item.skipNavVisibilityOption === true) return '';
    return String(item.navHideKey || '').trim() || generatedNavHideKeyFromHref(item.href);
  }

  /** Flat list for Global values visibility controls (all sidebar items). */
  function getMenuVisibilityOptions() {
    if (!navigationContract) return [];
    var keys = {};
    return permittedDestinations({ includeFiltered: true }).filter(function (record) {
      var key = navHideKeyForItem(record);
      if (!key || keys[key] || record.subtype === 'recipe') return false;
      keys[key] = true;
      return true;
    }).map(function (record) {
      return {
        id: record.id, navHideKey: navHideKeyForItem(record), groupId: record.groupId,
        group: record.group, label: record.label, collection: record.collection,
        inDevelopment: record.inDevelopment === true, href: record.href,
      };
    }).concat([{ id: 'legacy-demo-visibility', navHideKey: 'demos', groupId: 'demos',
      group: 'Demos & assets', label: 'Demo collections (legacy preference)', inDevelopment: true, href: '' }]);
  }

  /* ── Builders ── */

  /** Non-link row (e.g. Mobile → iPad lab page not ready); still respects demoMeta + Global values hide keys. */
  function buildPlaceholderNavRow(def) {
    var raw = normalizeNavLabelText(def.label);
    var stacked = /^(.+?)\s+\(in development\)\s*$/i.exec(raw);
    var useStacked = !!stacked;
    var tooltipText = stripInDevelopmentSuffix(raw) || raw;
    var wrap = mk('span', 'dashboard-nav-item dashboard-nav-item--placeholder', {
      tabindex: '-1',
      'aria-disabled': 'true',
      'data-tooltip': tooltipText,
    });
    var ico = mk('span', 'dashboard-nav-ico', { 'aria-hidden': 'true' });
    if (def.ico && def.ico.charAt(0) === '<') { ico.innerHTML = def.ico; } else { ico.textContent = def.ico || '—'; }
    var lbl = mk('span', 'dashboard-nav-label');
    if (useStacked) {
      lbl.className += ' dashboard-nav-label--stacked';
      var primary = mk('span', 'dashboard-nav-label-primary');
      primary.textContent = stacked[1].trim();
      var dev = mk('span', 'dashboard-nav-label-dev');
      dev.textContent = '(in development)';
      lbl.appendChild(primary);
      lbl.appendChild(dev);
    } else {
      lbl.textContent = raw;
    }
    wrap.appendChild(ico);
    wrap.appendChild(lbl);
    return wrap;
  }

  function buildItem(def, filename) {
    if (def.navPlaceholder) {
      return buildPlaceholderNavRow(def);
    }
    var active = navItemActive(def.href, filename);
    var raw = normalizeNavLabelText(def.label);
    var isLiveActivities = def.href === 'live-activities.html';
    var stacked = /^(.+?)\s+\(in development\)\s*$/i.exec(raw);
    var useStacked = !!stacked && !isLiveActivities;
    var tooltipText = stripInDevelopmentSuffix(raw) || raw;
    var itemHref = def.href || '';
    if (itemHref && !/^https?:\/\//i.test(itemHref) && itemHref.charAt(0) !== '/') {
      itemHref = navHrefPrefix() + itemHref;
    }
    var a = mk('a', 'dashboard-nav-item' + (active ? ' dashboard-nav-item--active' : ''), {
      href: itemHref,
      'data-tooltip': tooltipText,
    });
    if (def.id) a.setAttribute('data-aep-destination-id', def.id);
    if (active) a.setAttribute('aria-current', 'page');
    if (def.purpose) a.title = def.purpose;
    var ico = mk('span', 'dashboard-nav-ico', { 'aria-hidden': 'true' });
    if (def.ico && def.ico.charAt(0) === '<') { ico.innerHTML = def.ico; } else { ico.textContent = def.ico; }
    var lbl = mk('span', 'dashboard-nav-label');
    if (def.navPill) {
      lbl.className += ' dashboard-nav-label--with-pill';
      var pillPrimary = mk('span', 'dashboard-nav-label-primary');
      pillPrimary.textContent = raw;
      var pill = mk('span', 'dashboard-nav-pill');
      pill.textContent = def.navPill;
      lbl.appendChild(pillPrimary);
      lbl.appendChild(pill);
    } else if (useStacked) {
      lbl.className += ' dashboard-nav-label--stacked';
      var primary = mk('span', 'dashboard-nav-label-primary');
      primary.textContent = stacked[1].trim();
      var dev = mk('span', 'dashboard-nav-label-dev');
      dev.textContent = '(in development)';
      lbl.appendChild(primary);
      lbl.appendChild(dev);
    } else {
      lbl.textContent = isLiveActivities ? stripInDevelopmentSuffix(raw) || raw : raw;
    }
    a.appendChild(ico);
    a.appendChild(lbl);
    return a;
  }

  function buildSubgroup(sgDef, visibleSgItems, filename, gStates) {
    if (!visibleSgItems || visibleSgItems.length === 0) return null;

    var expanded = gStates[sgDef.id] !== false;
    var wrap = mk('div', 'dashboard-nav-subgroup' + (expanded ? ' dashboard-nav-subgroup--expanded' : ''), {
      'data-subgroup': sgDef.id,
    });

    var toggle = mk('button', 'dashboard-nav-subgroup-toggle', {
      type: 'button',
      'aria-expanded': String(expanded),
      'data-tooltip': sgDef.label,
      'aria-label': (expanded ? 'Collapse ' : 'Expand ') + sgDef.label + ' section',
    });
    var chev = mk('span', 'dashboard-nav-subgroup-chevron', { 'aria-hidden': 'true' });
    var gl = mk('span', 'dashboard-nav-subgroup-label');
    gl.textContent = sgDef.label;
    toggle.appendChild(chev);
    toggle.appendChild(gl);
    wrap.appendChild(toggle);

    var sgItems = mk('div', 'dashboard-nav-subgroup-items');
    visibleSgItems.forEach(function (item) {
      sgItems.appendChild(buildItem(item, filename));
    });
    wrap.appendChild(sgItems);

    toggle.addEventListener('click', function () {
      var isExp = wrap.classList.toggle('dashboard-nav-subgroup--expanded');
      toggle.setAttribute('aria-expanded', String(isExp));
      toggle.setAttribute('aria-label', (isExp ? 'Collapse ' : 'Expand ') + sgDef.label + ' section');
      var st = getGroupStates();
      st[sgDef.id] = isExp;
      saveGroupStates(st);
    });

    return wrap;
  }

  /**
   * Customer demo: collapsible customer name, then channel sections (e.g. Web / Mobile / Call Centre)
   * with Mobile nesting Phone + iPad rows in the DOM. Shared Mobile / Call Centre lab links live in
   * flat `subgroups` (no demoCustomer) at the top of the Demos group.
   */
  function buildCustomerDemoSubgroup(sgDef, channelRows, filename, gStates) {
    if (!channelRows || !channelRows.length) return null;

    var expanded = gStates[sgDef.id] !== false;
    var wrap = mk('div', 'dashboard-nav-subgroup dashboard-nav-subgroup--customer-demo' + (expanded ? ' dashboard-nav-subgroup--expanded' : ''), {
      'data-subgroup': sgDef.id,
    });

    var toggle = mk('button', 'dashboard-nav-subgroup-toggle', {
      type: 'button',
      'aria-expanded': String(expanded),
      'data-tooltip': sgDef.label,
      'aria-label': (expanded ? 'Collapse ' : 'Expand ') + sgDef.label + ' section',
    });
    var chev = mk('span', 'dashboard-nav-subgroup-chevron', { 'aria-hidden': 'true' });
    var gl = mk('span', 'dashboard-nav-subgroup-label');
    gl.textContent = sgDef.label;
    toggle.appendChild(chev);
    toggle.appendChild(gl);
    wrap.appendChild(toggle);

    var sgItems = mk('div', 'dashboard-nav-subgroup-items');
    channelRows.forEach(function (row) {
      var chWrap = mk('div', 'dashboard-nav-customer-channel');
      var head = mk('div', 'dashboard-nav-channel-label');
      head.textContent = row.channelLabel;
      chWrap.appendChild(head);
      var rowItems = mk('div', 'dashboard-nav-channel-items');
      row.items.forEach(function (item) {
        rowItems.appendChild(buildItem(item, filename));
      });
      chWrap.appendChild(rowItems);
      sgItems.appendChild(chWrap);
    });
    wrap.appendChild(sgItems);

    toggle.addEventListener('click', function () {
      var isExp = wrap.classList.toggle('dashboard-nav-subgroup--expanded');
      toggle.setAttribute('aria-expanded', String(isExp));
      toggle.setAttribute('aria-label', (isExp ? 'Collapse ' : 'Expand ') + sgDef.label + ' section');
      var st = getGroupStates();
      st[sgDef.id] = isExp;
      saveGroupStates(st);
    });

    return wrap;
  }

  function buildGroup(def, filename, gStates) {
    var visibleItems = [];
    (def.items || []).forEach(function (item) {
      if (shouldShowNavItem(item)) visibleItems.push(item);
    });

    var subgroupsToShow = [];
    if (def.subgroups && def.subgroups.length) {
      def.subgroups.forEach(function (sg) {
        if (sg.demoCustomer && sg.channels && sg.channels.length) {
          var channelRows = [];
          sg.channels.forEach(function (ch) {
            var vis = [];
            (ch.items || []).forEach(function (item) {
              if (shouldShowNavItem(item)) vis.push(item);
            });
            if (vis.length) {
              channelRows.push({ channelLabel: ch.label, items: vis });
            }
          });
          if (channelRows.length) subgroupsToShow.push({ def: sg, channelRows: channelRows });
        } else {
          var sgVis = [];
          (sg.items || []).forEach(function (item) {
            if (shouldShowNavItem(item)) sgVis.push(item);
          });
          if (sgVis.length) subgroupsToShow.push({ def: sg, items: sgVis });
        }
      });
    }

    if (visibleItems.length === 0 && subgroupsToShow.length === 0) return null;

    var expanded = gStates[def.id] !== false;
    var wrapCls =
      'dashboard-nav-group' +
      (expanded ? ' dashboard-nav-group--expanded' : '') +
      (subgroupsToShow.length ? ' dashboard-nav-group--has-subgroups' : '');
    var wrap = mk('div', wrapCls, {
      'data-group': def.id,
    });

    var toggle = mk('button', 'dashboard-nav-group-toggle', {
      type: 'button',
      'aria-expanded': String(expanded),
      'data-tooltip': def.group,
      'aria-label': (expanded ? 'Collapse ' : 'Expand ') + def.group + ' section',
    });
    var chev = mk('span', 'dashboard-nav-group-chevron', { 'aria-hidden': 'true' });
    var gl = mk('span', 'dashboard-nav-group-label');
    gl.textContent = def.group;
    toggle.appendChild(chev);
    toggle.appendChild(gl);
    wrap.appendChild(toggle);

    var items = mk('div', 'dashboard-nav-group-items');
    visibleItems.forEach(function (item) {
      items.appendChild(buildItem(item, filename));
    });
    subgroupsToShow.forEach(function (sg) {
      var sub = sg.channelRows
        ? buildCustomerDemoSubgroup(sg.def, sg.channelRows, filename, gStates)
        : buildSubgroup(sg.def, sg.items, filename, gStates);
      if (sub) items.appendChild(sub);
    });
    wrap.appendChild(items);

    toggle.addEventListener('click', function () {
      var isExp = wrap.classList.toggle('dashboard-nav-group--expanded');
      toggle.setAttribute('aria-expanded', String(isExp));
      toggle.setAttribute('aria-label', (isExp ? 'Collapse ' : 'Expand ') + def.group + ' section');
      var st = getGroupStates();
      st[def.id] = isExp;
      saveGroupStates(st);
    });

    return wrap;
  }

  /* ── Tooltip (fixed-position element on <body>) ── */

  function sidebarIsIconOnly(sidebar) {
    return sidebar.classList.contains('dashboard-sidebar--collapsed') ||
      document.documentElement.hasAttribute('data-sidebar-collapsed');
  }

  function tooltipTarget(el) {
    if (!el || typeof el.closest !== 'function') return null;
    return el.closest('.dashboard-nav-item[data-tooltip]') ||
      el.closest('.dashboard-nav-group-toggle[data-tooltip]') ||
      el.closest('.dashboard-nav-subgroup-toggle[data-tooltip]');
  }

  function setupTooltips(sidebar) {
    var tip = mk('div', 'dashboard-nav-tooltip');
    document.body.appendChild(tip);

    sidebar.addEventListener('mouseover', function (e) {
      if (!sidebarIsIconOnly(sidebar)) {
        tip.classList.remove('dashboard-nav-tooltip--visible');
        return;
      }
      var el = tooltipTarget(e.target);
      if (!el) { tip.classList.remove('dashboard-nav-tooltip--visible'); return; }
      tip.textContent = el.getAttribute('data-tooltip');
      var r = el.getBoundingClientRect();
      tip.style.top = (r.top + r.height / 2) + 'px';
      tip.style.left = (r.right + 8) + 'px';
      tip.classList.add('dashboard-nav-tooltip--visible');
    });

    sidebar.addEventListener('mouseout', function (e) {
      var rel = e.relatedTarget;
      if (tooltipTarget(rel)) return;
      tip.classList.remove('dashboard-nav-tooltip--visible');
    });
  }

  /* ── Brand-scraper demo nav (dynamic) ── */

  function fetchBrandScraperDemoNav(done) {
    if (!navigationContract) {
      if (done) window.addEventListener('aep-lab-nav-updated', function () { fetchBrandScraperDemoNav(done); }, { once: true });
      return Promise.resolve();
    }
    if (inventoryRequest) return inventoryRequest.then(function () { if (done) done(); });
    if (inventoryState.status === 'ready') {
      if (done) done();
      return Promise.resolve();
    }
    inventoryState = { status: 'loading', error: '', updatedAt: inventoryState.updatedAt };
    var url = new URL('brand-scraper-demo-nav.json', navScriptUrl).href;
    inventoryRequest = fetch(url, { cache: 'no-store', credentials: 'same-origin' })
      .then(function (r) {
        if (!r.ok) throw new Error('Generated inventory request failed (HTTP ' + r.status + ').');
        return r.json();
      })
      .then(function (data) {
        if (!data || !Array.isArray(data.entries)) throw new Error('Generated inventory has no entries array.');
        navigationContract.create(NAV, data.entries);
        brandScraperDemoNavEntries = data.entries;
        inventoryState = { status: 'ready', error: '', updatedAt: new Date().toISOString() };
      })
      .catch(function (error) {
        inventoryState = { status: 'error', error: error.message, updatedAt: inventoryState.updatedAt };
        console.warn('[lab-nav] ' + error.message + ' Static and last-known navigation remain available.');
      }).then(function () {
        inventoryRequest = null;
        rebuildNavigation();
        if (done) done();
      });
    return inventoryRequest;
  }

  /* ── Main build ── */

  function buildSidebar(sidebar) {
    if (!navigationContract) return;
    var activeElement = sidebar.contains(document.activeElement) ? document.activeElement : null;
    var focusId = activeElement && activeElement.getAttribute('data-aep-destination-id');
    var focusGroup = activeElement && activeElement.closest('[data-group]');
    var focusWasGroup = activeElement && activeElement.classList.contains('dashboard-nav-group-toggle');
    var accountMenuOpen = !!sidebar.querySelector('.aep-lab-account-menu:not([hidden])');
    var focusedAccountItem = activeElement && activeElement.closest('.aep-lab-account')
      ? Array.from(sidebar.querySelectorAll('.aep-lab-account button')).indexOf(activeElement) : -1;
    var previousNav = sidebar.querySelector('.dashboard-sidebar-nav');
    var scrollState = sidebarScrollStates.get(sidebar);
    if (!scrollState) {
      scrollState = { top: sidebarScrollStorage(), pending: true, observer: null };
      sidebarScrollStates.set(sidebar, scrollState);
    } else if (!scrollState.pending && hasSidebarScrollBox(previousNav)) {
      scrollState.top = previousNav.scrollTop;
    }
    if (scrollState.observer) {
      scrollState.observer.disconnect();
      scrollState.observer = null;
    }
    scrollState.pending = true;
    applyOwnerOnlyElementVisibility();
    var collapsed = isCollapsed();
    var gStates  = getGroupStates();
    var filename = currentFile();

    var closeButton = sidebar.querySelector('#ccNavCloseBtn');
    sidebar.innerHTML = '';
    sidebar.classList.toggle('dashboard-sidebar--collapsed', collapsed);

    /* Header: brand + hamburger toggle */
    var header = mk('div', 'dashboard-sidebar-header');

    var brand = mk('div', 'dashboard-sidebar-brand');
    var markEl = mk('span', 'dashboard-sidebar-mark', { 'aria-hidden': 'true' });
    markEl.innerHTML =
      '<img class="dashboard-sidebar-mark-img" src="' +
      navHrefPrefix() +
      'images/adobe-brand-mark.png" alt="" width="32" height="32" decoding="async" draggable="false" />';
    var titles = mk('div', 'dashboard-sidebar-titles');
    var nameEl = mk('span', 'dashboard-sidebar-name');
    nameEl.textContent = 'AEP';
    var subEl = mk('span', 'dashboard-sidebar-sub');
    subEl.textContent = 'Orchestration Lab';
    titles.appendChild(nameEl);
    titles.appendChild(subEl);
    brand.appendChild(markEl);
    brand.appendChild(titles);

    var toggleBtn = mk('button', 'dashboard-sidebar-toggle', {
      type: 'button',
      'aria-label': collapsed ? 'Expand sidebar' : 'Collapse sidebar',
    });
    var toggleIco = mk('span', 'dashboard-sidebar-toggle-ico', { 'aria-hidden': 'true' });
    toggleIco.innerHTML =
      '<svg width="16" height="16" viewBox="0 0 18 18" fill="none" xmlns="http://www.w3.org/2000/svg" focusable="false">' +
      '<rect fill="currentColor" height="2" rx="0.5" width="14" x="2" y="8"/>' +
      '<rect fill="currentColor" height="2" rx="0.5" width="14" x="2" y="3"/>' +
      '<rect fill="currentColor" height="2" rx="0.5" width="14" x="2" y="13"/></svg>';
    toggleBtn.appendChild(toggleIco);

    header.appendChild(brand);
    header.appendChild(toggleBtn);
    if (closeButton) header.appendChild(closeButton);
    sidebar.appendChild(header);

    /* Navigation */
    var nav = mk('nav', 'dashboard-sidebar-nav');
    var destinations = permittedDestinations();
    destinations.filter(function (record) { return record.groupId === 'home'; }).forEach(function (record) {
      nav.appendChild(buildItem(record, filename));
    });
    navigationContract.groups.forEach(function (group) {
      var items = destinations.filter(function (record) {
        return record.groupId === group.id && !record.collection && !record.hubHref && record.id !== 'create-demo';
      });
      var grp = buildGroup({ id: group.id, group: group.group, items: items }, filename, gStates);
      if (grp) nav.appendChild(grp);
    });
    sidebar.appendChild(nav);
    var current = navigationContract.find(allDestinations(), window.location.pathname + window.location.search + window.location.hash);
    if (current && navigationContract.eligible(current, navigationContext(), { ignorePreferences: true }) && !shouldShowNavItem(current)) {
      var notice = mk('p', 'aep-nav-filter-notice');
      notice.textContent = 'This page is hidden by your personal navigation filters. ';
      var recovery = mk('a', '', { href: navHrefPrefix() + 'global-settings.html#aepNavInDevSection' });
      recovery.textContent = 'Review visibility';
      notice.appendChild(recovery);
      nav.appendChild(notice);
    }

    /* Account menu owns appearance; visitors without an account keep a fallback. */
    var footer = mk('div', 'aep-theme-sidebar-footer', { 'data-aep-theme-slot': '1' });
    footer.appendChild(buildAccountPanel());
    if (!accountCurrentUser()) {
      var themeBtn = mk('button', 'aep-theme-toggle-btn', { type: 'button' });
      var themeIco = mk('span', 'aep-theme-toggle-ico', { 'aria-hidden': 'true' });
      themeIco.textContent = '\u25D1';
      var themeTxt = mk('span', 'aep-theme-toggle-text');
      themeTxt.textContent = 'Dark mode';
      themeBtn.appendChild(themeIco);
      themeBtn.appendChild(themeTxt);
      footer.appendChild(themeBtn);
    }
    sidebar.appendChild(footer);

    try {
      if (typeof AepTheme !== 'undefined') {
        if (AepTheme.bindToggleButtons) AepTheme.bindToggleButtons();
        if (AepTheme.syncToggleLabels) AepTheme.syncToggleLabels(AepTheme.getMode());
      }
    } catch (e) { /* theme integration optional */ }

    /* Collapse toggle handler */
    toggleBtn.addEventListener('click', function () {
      var nowCollapsed = sidebar.classList.toggle('dashboard-sidebar--collapsed');
      persistCollapsed(nowCollapsed);
      toggleBtn.setAttribute('aria-label', nowCollapsed ? 'Expand sidebar' : 'Collapse sidebar');
    });

    /* Tooltips */
    if (!sidebar.dataset.aepTooltipBound) {
      setupTooltips(sidebar);
      sidebar.dataset.aepTooltipBound = '1';
    }
    refreshAccountPanels();
    if (accountMenuOpen && accountCurrentUser()) {
      var accountMenu = sidebar.querySelector('.aep-lab-account-menu');
      accountMenu.hidden = false;
      sidebar.querySelector('.aep-lab-account-btn').setAttribute('aria-expanded', 'true');
    }
    bindSidebarScroll(sidebar, nav, scrollState);
    var restored = focusId && Array.from(sidebar.querySelectorAll('[data-aep-destination-id]')).find(function (element) {
      return element.getAttribute('data-aep-destination-id') === focusId;
    });
    if (!restored && focusWasGroup && focusGroup) {
      restored = sidebar.querySelector('[data-group="' + focusGroup.getAttribute('data-group') + '"] > button');
    }
    if (!restored && focusedAccountItem >= 0 && accountCurrentUser()) {
      restored = sidebar.querySelectorAll('.aep-lab-account button')[focusedAccountItem];
    }
    if (!restored && activeElement === closeButton) restored = closeButton;
    if (activeElement) (restored || toggleBtn).focus({ preventScroll: true });
  }

  /* ── Account panel (sidebar footer): name, email, edit name, sign out ── */

  var ACCOUNT_STYLE_ID = 'aep-lab-account-style';
  var accountNames = { uid: '', firstName: '', lastName: '', loaded: false, loading: false };

  function ensureAccountStyles() {
    if (document.getElementById(ACCOUNT_STYLE_ID)) return;
    var css = [
      '.aep-lab-account{position:relative;margin-bottom:0.6rem;}',
      '.aep-lab-account-btn{display:flex;align-items:center;gap:0.6rem;width:100%;padding:0.45rem 0.55rem;border:1px solid var(--dash-border);border-radius:var(--dash-radius-sm,12px);background:var(--dash-surface);color:var(--dash-text);font:inherit;text-align:left;cursor:pointer;transition:background 0.15s ease,border-color 0.15s ease;}',
      '.aep-lab-account-btn:hover{background:var(--dash-hover,var(--dash-surface-alt));}',
      '.aep-lab-account-btn:focus-visible,.aep-lab-account-item:focus-visible{outline:2px solid var(--dash-blue);outline-offset:2px;}',
      '.aep-lab-account-avatar{position:relative;flex:0 0 auto;display:inline-flex;align-items:center;justify-content:center;width:2rem;height:2rem;border-radius:50%;background:var(--dash-blue);color:var(--dash-surface);font-weight:700;font-size:0.85rem;text-transform:uppercase;}',
      '.aep-lab-account-dot{position:absolute;top:-2px;right:-2px;width:0.6rem;height:0.6rem;border-radius:50%;background:var(--dash-warning,var(--dash-blue));border:2px solid var(--dash-surface);}',
      '.aep-lab-account-meta{display:flex;flex-direction:column;min-width:0;line-height:1.25;}',
      '.aep-lab-account-name{font-size:0.85rem;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}',
      '.aep-lab-account-email{font-size:0.75rem;color:var(--dash-text-secondary,var(--dash-muted));white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}',
      '.aep-lab-account-menu{position:absolute;left:0;right:0;bottom:calc(100% + 0.4rem);z-index:1000;min-width:14rem;padding:0.4rem;border:1px solid var(--dash-border);border-radius:var(--dash-radius-sm,12px);background:var(--dash-surface);color:var(--dash-text);box-shadow:var(--dash-shadow);}',
      '.aep-lab-account-menu[hidden]{display:none;}',
      '.aep-lab-account-menu-head{padding:0.45rem 0.55rem 0.55rem;border-bottom:1px solid var(--dash-border);margin-bottom:0.3rem;}',
      '.aep-lab-account-menu-head .aep-lab-account-email{white-space:normal;word-break:break-all;}',
      '.aep-lab-account-hint{margin-top:0.35rem;font-size:0.75rem;color:var(--dash-text-secondary,var(--dash-muted));}',
      '.aep-lab-account-item{display:block;width:100%;padding:0.5rem 0.55rem;border:0;border-radius:8px;background:transparent;color:var(--dash-text);font:inherit;font-size:0.85rem;text-align:left;cursor:pointer;}',
      '.aep-lab-account-item:hover{background:var(--dash-hover,var(--dash-surface-alt));}',
      '.dashboard-sidebar--collapsed .aep-lab-account-meta,html[data-sidebar-collapsed] .dashboard-sidebar .aep-lab-account-meta{display:none;}',
      '.dashboard-sidebar--collapsed .aep-lab-account-btn,html[data-sidebar-collapsed] .dashboard-sidebar .aep-lab-account-btn{justify-content:center;padding:0.4rem;}',
      '.dashboard-sidebar--collapsed .aep-lab-account-menu,html[data-sidebar-collapsed] .dashboard-sidebar .aep-lab-account-menu{right:auto;left:0;}',
      '.aep-lab-account-dialog{box-sizing:border-box;width:min(26rem,calc(100vw - 2rem));padding:1.25rem;border:1px solid var(--dash-border);border-radius:var(--dash-radius,16px);background:var(--dash-surface);color:var(--dash-text);box-shadow:var(--dash-shadow);}',
      '.aep-lab-account-dialog::backdrop{background:rgba(0,0,0,0.45);}',
      '.aep-lab-account-dialog h2{margin:0 0 0.35rem;font-size:1.1rem;}',
      '.aep-lab-account-dialog p{margin:0 0 1rem;font-size:0.85rem;color:var(--dash-text-secondary,var(--dash-muted));}',
      '.aep-lab-account-fields{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:0.75rem;}',
      '.aep-lab-account-fields label{display:flex;flex-direction:column;min-width:0;gap:0.3rem;font-size:0.8rem;font-weight:600;}',
      '.aep-lab-account-fields input{box-sizing:border-box;min-width:0;width:100%;padding:0.5rem 0.6rem;border:1px solid var(--dash-input-border,var(--dash-border));border-radius:8px;background:var(--dash-input-bg,var(--dash-surface));color:var(--dash-text);font:inherit;font-weight:400;}',
      '@media(max-width:480px){.aep-lab-account-fields{grid-template-columns:minmax(0,1fr);}}',
      '.aep-lab-account-msg{min-height:1.2rem;margin-top:0.6rem;font-size:0.8rem;}',
      '.aep-lab-account-msg[data-kind="error"]{color:var(--dash-error,var(--dash-text));}',
      '.aep-lab-account-msg[data-kind="ok"]{color:var(--dash-success,var(--dash-text));}',
      '.aep-lab-account-actions{display:flex;justify-content:flex-end;gap:0.5rem;margin-top:0.75rem;}',
      '.aep-lab-account-actions button{padding:0.5rem 0.9rem;border-radius:8px;border:1px solid var(--dash-border);background:var(--dash-surface);color:var(--dash-text);font:inherit;font-size:0.85rem;font-weight:600;cursor:pointer;}',
      '.aep-lab-account-actions button.aep-lab-account-save{background:var(--dash-blue);border-color:var(--dash-blue);color:var(--dash-surface);}',
      '.aep-lab-account-actions button[disabled]{opacity:0.6;cursor:default;}'
    ].join('\n');
    var st = document.createElement('style');
    st.id = ACCOUNT_STYLE_ID;
    st.textContent = css;
    (document.head || document.documentElement).appendChild(st);
  }

  function accountCurrentUser() {
    try {
      if (window.firebase && typeof window.firebase.auth === 'function') {
        var u = window.firebase.auth().currentUser;
        if (u && !u.isAnonymous && u.email) return u;
      }
    } catch (e) {}
    return null;
  }

  function accountEmailLocal(email) {
    return String(email || '').split('@')[0].toLowerCase();
  }

  function accountSplitDisplayName(dn) {
    var parts = String(dn || '').trim().split(/\s+/).filter(Boolean);
    if (!parts.length) return { firstName: '', lastName: '' };
    if (parts.length === 1) return { firstName: parts[0], lastName: '' };
    return { firstName: parts[0], lastName: parts.slice(1).join(' ') };
  }

  /** Names missing or still the server-side fallbacks ("Adobe User", "<email local> User"). */
  function accountNamesNeedAttention(first, last, email) {
    var f = String(first || '').trim();
    var l = String(last || '').trim();
    if (!f || !l) return true;
    if (l.toLowerCase() === 'user') return true;
    if (f.toLowerCase() === 'adobe') return true;
    var local = accountEmailLocal(email);
    if (local && (f.toLowerCase() === local || (f + l).toLowerCase() === local.replace(/[^a-z]/g, ''))) return true;
    return false;
  }

  function accountResolvedNames(user) {
    if (accountNames.uid === user.uid && (accountNames.firstName || accountNames.lastName)) {
      return { firstName: accountNames.firstName, lastName: accountNames.lastName };
    }
    return accountSplitDisplayName(user.displayName);
  }

  function accountLoadNames(user) {
    if (accountNames.uid === user.uid && (accountNames.loaded || accountNames.loading)) return;
    accountNames = { uid: user.uid, firstName: '', lastName: '', loaded: false, loading: true };
    user.getIdToken().then(function (token) {
      return fetch('/api/lab/workspace-profile', { headers: { Authorization: 'Bearer ' + token } });
    }).then(function (r) {
      return r.ok ? r.json() : null;
    }).then(function (j) {
      if (accountNames.uid !== user.uid) return;
      var prof = j && j.profile;
      if (prof && prof.firstName && prof.lastName) {
        accountNames.firstName = String(prof.firstName);
        accountNames.lastName = String(prof.lastName);
      }
      accountNames.loaded = true;
      accountNames.loading = false;
      refreshAccountPanels();
    }).catch(function () {
      if (accountNames.uid === user.uid) {
        accountNames.loaded = true;
        accountNames.loading = false;
      }
    });
  }

  function refreshAccountPanels() {
    var user = accountCurrentUser();
    document.querySelectorAll('.aep-lab-account').forEach(function (wrap) {
      if (!user) {
        wrap.hidden = true;
        return;
      }
      wrap.hidden = false;
      var names = accountResolvedNames(user);
      var full = (names.firstName + ' ' + names.lastName).trim();
      var attention = accountNamesNeedAttention(names.firstName, names.lastName, user.email);
      var initial = (names.firstName || user.email || '?').charAt(0);
      var av = wrap.querySelector('.aep-lab-account-avatar-letter');
      if (av) av.textContent = initial;
      var dot = wrap.querySelector('.aep-lab-account-dot');
      if (dot) dot.hidden = !attention;
      wrap.querySelectorAll('.aep-lab-account-name').forEach(function (el) {
        el.textContent = full || 'Add your name';
      });
      wrap.querySelectorAll('.aep-lab-account-email').forEach(function (el) {
        el.textContent = user.email;
      });
      var hint = wrap.querySelector('.aep-lab-account-hint');
      if (hint) hint.hidden = !attention;
      var btn = wrap.querySelector('.aep-lab-account-btn');
      if (btn) {
        var label = (full || 'Account') + ' \u2014 ' + user.email + (attention ? ' (add your first and last name)' : '');
        btn.setAttribute('aria-label', label);
        btn.setAttribute('data-tooltip', full || user.email);
      }
    });
  }

  function accountCloseMenus(except) {
    document.querySelectorAll('.aep-lab-account-menu').forEach(function (m) {
      if (m === except) return;
      m.hidden = true;
      var b = m.parentNode && m.parentNode.querySelector('.aep-lab-account-btn');
      if (b) b.setAttribute('aria-expanded', 'false');
    });
  }

  var accountGlobalBound = false;
  function bindAccountGlobalHandlers() {
    if (accountGlobalBound) return;
    accountGlobalBound = true;
    document.addEventListener('pointerdown', function (ev) {
      var t = ev.target;
      if (t && t.closest && t.closest('.aep-lab-account')) return;
      accountCloseMenus(null);
    });
    document.addEventListener('keydown', function (ev) {
      if (ev.key !== 'Escape') return;
      var open = document.querySelector('.aep-lab-account-menu:not([hidden])');
      if (!open) return;
      accountCloseMenus(null);
      var b = open.parentNode && open.parentNode.querySelector('.aep-lab-account-btn');
      if (b) b.focus();
    });
  }

  function accountCleanName(v) {
    return String(v || '').replace(/[\u0000-\u001f<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, 80);
  }

  function ensureAccountDialog() {
    var dlg = document.getElementById('aepLabAccountDialog');
    if (dlg) return dlg;
    dlg = mk('dialog', 'aep-lab-account-dialog', { id: 'aepLabAccountDialog', 'aria-labelledby': 'aepLabAccountDialogTitle' });
    dlg.innerHTML =
      '<form method="dialog" novalidate>' +
      '<h2 id="aepLabAccountDialogTitle">Profile and preferences</h2>' +
      '<p>Your name personalises lab emails and the workspace. <span class="aep-lab-account-dialog-email"></span></p>' +
      '<div class="aep-lab-account-fields">' +
      '<label>First name<input type="text" name="firstName" id="aepLabAccountFirst" maxlength="80" autocomplete="given-name" required></label>' +
      '<label>Last name<input type="text" name="lastName" id="aepLabAccountLast" maxlength="80" autocomplete="family-name" required></label>' +
      '</div>' +
      '<div class="aep-lab-account-msg" role="status" aria-live="polite"></div>' +
      '<div class="aep-lab-account-actions">' +
      '<button type="button" class="aep-lab-account-cancel">Cancel</button>' +
      '<button type="submit" class="aep-lab-account-save">Save</button>' +
      '</div>' +
      '</form>';
    document.body.appendChild(dlg);
    var form = dlg.querySelector('form');
    var msg = dlg.querySelector('.aep-lab-account-msg');
    var save = dlg.querySelector('.aep-lab-account-save');
    dlg.querySelector('.aep-lab-account-cancel').addEventListener('click', function () { dlg.close(); });
    form.addEventListener('submit', function (ev) {
      ev.preventDefault();
      var user = accountCurrentUser();
      if (!user) {
        msg.setAttribute('data-kind', 'error');
        msg.textContent = 'Sign in first.';
        return;
      }
      var first = accountCleanName(dlg.querySelector('#aepLabAccountFirst').value);
      var last = accountCleanName(dlg.querySelector('#aepLabAccountLast').value);
      if (!first || !last) {
        msg.setAttribute('data-kind', 'error');
        msg.textContent = 'Enter your first and last name.';
        return;
      }
      save.disabled = true;
      msg.removeAttribute('data-kind');
      msg.textContent = 'Saving\u2026';
      user.getIdToken().then(function (token) {
        return fetch('/api/lab/workspace-profile', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
          body: JSON.stringify({ namesOnly: true, firstName: first, lastName: last })
        });
      }).then(function (r) {
        return r.json().catch(function () { return {}; }).then(function (j) {
          if (!r.ok || !j || j.ok === false) throw new Error((j && j.error) || ('Save failed (' + r.status + ')'));
          return j;
        });
      }).then(function () {
        accountNames = { uid: user.uid, firstName: first, lastName: last, loaded: true, loading: false };
        return user.reload().catch(function () {});
      }).then(function () {
        refreshAccountPanels();
        msg.setAttribute('data-kind', 'ok');
        msg.textContent = 'Saved.';
        setTimeout(function () { if (dlg.open) dlg.close(); }, 600);
      }).catch(function (e) {
        msg.setAttribute('data-kind', 'error');
        msg.textContent = String((e && e.message) || e);
      }).then(function () {
        save.disabled = false;
      });
    });
    return dlg;
  }

  function openAccountDialog() {
    var user = accountCurrentUser();
    if (!user) return;
    var dlg = ensureAccountDialog();
    var names = accountResolvedNames(user);
    var attention = accountNamesNeedAttention(names.firstName, names.lastName, user.email);
    dlg.querySelector('#aepLabAccountFirst').value = attention && String(names.firstName).toLowerCase() === 'adobe' ? '' : names.firstName;
    dlg.querySelector('#aepLabAccountLast').value = attention && String(names.lastName).toLowerCase() === 'user' ? '' : names.lastName;
    dlg.querySelector('.aep-lab-account-dialog-email').textContent = 'Signed in as ' + user.email + '.';
    var msg = dlg.querySelector('.aep-lab-account-msg');
    msg.removeAttribute('data-kind');
    msg.textContent = '';
    if (typeof dlg.showModal === 'function') dlg.showModal();
    else dlg.setAttribute('open', '');
    var f = dlg.querySelector('#aepLabAccountFirst');
    if (f) f.focus();
  }

  function buildAccountPanel() {
    ensureAccountStyles();
    bindAccountGlobalHandlers();
    var wrap = mk('div', 'aep-lab-account');
    wrap.hidden = true;
    var btn = mk('button', 'aep-lab-account-btn', { type: 'button', 'aria-haspopup': 'menu', 'aria-expanded': 'false' });
    var av = mk('span', 'aep-lab-account-avatar', { 'aria-hidden': 'true' });
    var avLetter = mk('span', 'aep-lab-account-avatar-letter');
    var dot = mk('span', 'aep-lab-account-dot');
    dot.hidden = true;
    av.appendChild(avLetter);
    av.appendChild(dot);
    var meta = mk('span', 'aep-lab-account-meta');
    meta.appendChild(mk('span', 'aep-lab-account-name'));
    meta.appendChild(mk('span', 'aep-lab-account-email'));
    btn.appendChild(av);
    btn.appendChild(meta);

    var menu = mk('div', 'aep-lab-account-menu', { role: 'menu' });
    menu.hidden = true;
    var head = mk('div', 'aep-lab-account-menu-head');
    var hn = mk('div', 'aep-lab-account-name');
    var he = mk('div', 'aep-lab-account-email');
    var hint = mk('div', 'aep-lab-account-hint');
    hint.textContent = 'Add your first and last name so lab emails are personalised.';
    hint.hidden = true;
    head.appendChild(hn);
    head.appendChild(he);
    head.appendChild(hint);
    menu.appendChild(head);
    var editItem = mk('button', 'aep-lab-account-item', { type: 'button', role: 'menuitem' });
    editItem.textContent = 'Profile and preferences';
    var themeItem = mk('button', 'aep-lab-account-item', { type: 'button', role: 'menuitem' });
    var signOutItem = mk('button', 'aep-lab-account-item', { type: 'button', role: 'menuitem' });
    signOutItem.textContent = 'Sign out';
    menu.appendChild(editItem);
    menu.appendChild(themeItem);
    menu.appendChild(signOutItem);

    function syncThemeItem() {
      var dark = false;
      try { dark = document.documentElement.getAttribute('data-aep-theme') === 'dark'; } catch (e) {}
      themeItem.textContent = dark ? 'Switch to light mode' : 'Switch to dark mode';
    }

    btn.addEventListener('click', function () {
      var willOpen = menu.hidden;
      accountCloseMenus(menu);
      menu.hidden = !willOpen;
      btn.setAttribute('aria-expanded', willOpen ? 'true' : 'false');
      if (willOpen) {
        syncThemeItem();
        editItem.focus();
      }
    });
    editItem.addEventListener('click', function () {
      accountCloseMenus(null);
      openAccountDialog();
    });
    themeItem.addEventListener('click', function () {
      try {
        if (typeof AepTheme !== 'undefined' && AepTheme.setMode && AepTheme.getMode) {
          AepTheme.setMode(AepTheme.getMode() === 'dark' ? 'light' : 'dark');
        } else {
          var tb = document.querySelector('.aep-theme-toggle-btn');
          if (tb) tb.click();
        }
      } catch (e) {}
      syncThemeItem();
    });
    signOutItem.addEventListener('click', function () {
      accountCloseMenus(null);
      try {
        window.firebase.auth().signOut().catch(function () {}).then(function () {
          window.location.reload();
        });
      } catch (e) {}
    });

    wrap.appendChild(btn);
    wrap.appendChild(menu);

    var user = accountCurrentUser();
    if (user) accountLoadNames(user);
    return wrap;
  }

  /* ── Init ── */

  function init() {
    setupAccessibleFlyout();
    if (!navigationContract) {
      if (contractLoadError) showNavigationFallback();
      return;
    }
    migrateGroupPreferences();
    applyOwnerOnlyElementVisibility();
    if (!ownerVisibilityAuthBound) {
      try {
        if (window.firebase && typeof window.firebase.auth === 'function') {
          ownerVisibilityAuthBound = true;
          window.firebase.auth().onAuthStateChanged(function () {
            applyOwnerOnlyElementVisibility();
            rebuildNavigation();
          });
        }
      } catch (e) {}
    }
    rebuildNavigation();
    fetchBrandScraperDemoNav();
  }

  function showNavigationFallback() {
    document.querySelectorAll('.dashboard-sidebar').forEach(function (sidebar) {
      if (sidebar.querySelector('[data-aep-nav-error]')) return;
      var closeButton = sidebar.querySelector('#ccNavCloseBtn');
      sidebar.replaceChildren();
      if (closeButton) sidebar.appendChild(closeButton);
      var message = mk('p', 'aep-nav-filter-notice', { role: 'alert', 'data-aep-nav-error': '1' });
      message.textContent = 'Navigation metadata could not load. Reload this page to retry. ';
      var link = mk('a', '', { href: navHrefPrefix() + 'global-settings.html' });
      link.textContent = 'Open Lab settings';
      message.appendChild(link);
      sidebar.appendChild(message);
    });
  }

  function setupAccessibleFlyout() {
    var sidebar = document.querySelector('.dashboard-sidebar');
    if (!sidebar || document.getElementById('aepLabNavLauncher')) return;
    var socialClass = ['social-facebook-home-page', 'social-facebook-demo-page', 'social-linkedin-page', 'social-tiktok-page']
      .find(function (name) { return document.body.classList.contains(name); });
    if (!socialClass) return;
    if (!sidebar.id) sidebar.id = 'aepLabFlyout';
    var launcher = mk('button', 'aep-lab-nav-launcher', {
      id: 'aepLabNavLauncher', type: 'button', 'aria-controls': sidebar.id, 'aria-expanded': 'false',
    });
    launcher.textContent = 'Lab menu';
    document.body.appendChild(launcher);
    function setPinned(open) {
      document.body.classList.toggle('aep-lab-nav-pinned', open);
      document.body.classList.toggle(socialClass + '--nav-open', open);
      launcher.setAttribute('aria-expanded', String(open));
      if (open) {
        var first = sidebar.querySelector('button, a');
        if (first) first.focus();
      } else launcher.focus();
    }
    launcher.addEventListener('click', function () {
      setPinned(!document.body.classList.contains('aep-lab-nav-pinned'));
    });
    document.addEventListener('keydown', function (event) {
      if (event.key === 'Escape' && (sidebar.contains(document.activeElement) ||
          document.body.classList.contains('aep-lab-nav-pinned'))) {
        event.preventDefault();
        setPinned(false);
      }
    });
    document.addEventListener('pointerdown', function (event) {
      if (document.body.classList.contains('aep-lab-nav-pinned') &&
          !sidebar.contains(event.target) && !launcher.contains(event.target)) setPinned(false);
    });
    new MutationObserver(function () {
      launcher.setAttribute('aria-expanded', String(document.body.classList.contains('aep-lab-nav-pinned') ||
        document.body.classList.contains(socialClass + '--nav-open')));
    }).observe(document.body, { attributes: true, attributeFilter: ['class'] });
  }

  var contractScript = document.createElement('script');
  contractScript.src = new URL('aep-lab-nav-data.js?v=20261218-gmail-recipes', navScriptUrl).href;
  contractScript.onload = function () {
    navigationContract = window.AepLabNavData;
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true });
    else init();
  };
  contractScript.onerror = function () {
    contractLoadError = true;
    inventoryState = { status: 'error', error: 'Navigation metadata could not load. Reload this page to retry.', updatedAt: null };
    console.error('[lab-nav] Navigation metadata could not load.');
    setupAccessibleFlyout();
    showNavigationFallback();
    notifyNavigationChanged();
  };
  document.head.appendChild(contractScript);

  window.AepLabNav = {
    getDestinations: permittedDestinations,
    findDestination: function (href) {
      var record = navigationContract && navigationContract.find(allDestinations(), href);
      return record && navigationContract.eligible(record, navigationContext(), { ignorePreferences: true }) ? record : null;
    },
    isEligible: function (record, options) {
      return !!(navigationContract && navigationContract.eligible(record, navigationContext(), options));
    },
    getInventoryState: function () { return Object.assign({}, inventoryState); },
    refreshInventory: function () {
      inventoryState.status = 'loading';
      return fetchBrandScraperDemoNav();
    },
  };

  try {
    window.addEventListener('aep-deferred-dashboard-mounted', init);
  } catch (e3) {}

  window.addEventListener('aep-global-sandbox-change', function () {
    rebuildNavigation();
  });

  window.addEventListener('aep-access-scope-change', function () {
    rebuildNavigation();
  });

  window.addEventListener('aep-edp-visibility-change', function () {
    rebuildNavigation();
  });

  window.addEventListener('aep-nav-indev-visibility-change', function () {
    ensureDemosNavExpandedForInDev();
    rebuildNavigation();
  });

  window.addEventListener('aep-demo-nav-filter-change', function () {
    rebuildNavigation();
  });

  window.addEventListener('aep-brand-scraper-demo-nav-changed', function () {
    window.AepLabNav.refreshInventory();
  });

  try {
    window.addEventListener('storage', function (e) {
      if (!e.key) return;
      if (
        e.key.indexOf(LS_NAV_HIDE_PREFIX) === 0 ||
        e.key.indexOf(LS_NAV_SHOW_PREFIX) === 0 ||
        e.key.indexOf(LS_SHOW_INDEV_PREFIX) === 0 ||
        e.key === LS_HIDE_EDP ||
        e.key === LS_SANDBOX ||
        e.key === LS_ACCESS_MODE ||
        e.key === LS_DEMO_NAV_OWNER_HANDLE ||
        e.key === LS_DEMO_NAV_VISIBILITY ||
        e.key.indexOf('firebase:authUser:') === 0
      ) {
        applyOwnerOnlyElementVisibility();
        rebuildNavigation();
      }
    });
  } catch (e2) {}

  function collectSocialPresenterNavItems() {
    return permittedDestinations({ includeFiltered: true }).filter(isSocialPresenterNavItem);
  }

  /** Global values debug: why Social sidebar links are visible or hidden (this browser). */
  function getSocialNavDebugStatus() {
    var sandbox = sandboxSlugForInDev();
    var inDevOn = isInDevCapabilitiesEnabled();
    var demosGroup = isDemosNavVisible();
    var owner = getDemoNavOwnerHandle();
    var vis = getDemoNavVisibility();
    var items = collectSocialPresenterNavItems().map(function (item) {
      var key = navHideKeyForItem(item);
      var label = stripInDevelopmentSuffix(item.label || key) || key;
      var visible = shouldShowNavItem(item);
      var reason = 'visible';
      if (!inDevOn) {
        reason = 'hidden — Show in development capabilities is off (sandbox key: ' + showInDevCapabilitiesStorageKey() + ')';
      } else if (isNavInDevHidden(key)) {
        reason = 'hidden — checked in Global values hide list (' + key + ')';
      } else if (!demosGroup) {
        reason = 'hidden — Demos group is hidden (navHideKey: demos)';
      } else if (!shouldShowDemoNavItem(item)) {
        reason = 'hidden — Demos owner filter (handle "' + owner + '", visibility "' + vis + '")';
      } else if (!visible) {
        reason = 'hidden — other nav rule (access mode / sandbox allow-list)';
      } else if (isSocialPresenterNavItem(item) && inDevOn) {
        reason = 'visible — Social presenter mocks bypass owner filter when in-development is on';
      }
      return { label: label, navHideKey: key, visible: visible, reason: reason };
    });
    var anyVisible = items.some(function (i) { return i.visible; });
    var summary = anyVisible
      ? 'Social nav: visible (' + items.filter(function (i) { return i.visible; }).map(function (i) { return i.label; }).join(', ') + ')'
      : (items.length ? 'Social nav: hidden — ' + items[0].reason.replace(/^hidden — /, '') : 'Social nav: no Social items in NAV');
    return {
      summary: summary,
      sandboxSlug: sandbox,
      inDevEnabled: inDevOn,
      demosGroupVisible: demosGroup,
      ownerHandle: owner,
      visibilityMode: vis,
      items: items,
    };
  }

  try {
    window.AepNavInDev = {
      LS_PREFIX: LS_NAV_HIDE_PREFIX,
      LEGACY_EDP: LS_HIDE_EDP,
      LS_SHOW_INDEV_PREFIX: LS_SHOW_INDEV_PREFIX,
      LS_DEMO_NAV_OWNER_HANDLE: LS_DEMO_NAV_OWNER_HANDLE,
      LS_DEMO_NAV_VISIBILITY: LS_DEMO_NAV_VISIBILITY,
      sandboxSlugForInDev: sandboxSlugForInDev,
      showInDevCapabilitiesStorageKey: showInDevCapabilitiesStorageKey,
      defaultInDevCapabilitiesStorageKey: defaultInDevCapabilitiesStorageKey,
      isInDevCapabilitiesEnabled: isInDevCapabilitiesEnabled,
      setInDevCapabilitiesEnabled: setInDevCapabilitiesEnabled,
      isNavInDevHidden: isNavInDevHidden,
      clearNavInDevHide: clearNavInDevHide,
      setNavInDevHide: setNavInDevHide,
      getInDevNavHideKeys: getInDevNavHideKeys,
      showAllInDevNavItems: showAllInDevNavItems,
      hideAllInDevNavItems: hideAllInDevNavItems,
      ensureDemosNavExpandedForInDev: ensureDemosNavExpandedForInDev,
      getDemoNavOwnerHandle: getDemoNavOwnerHandle,
      getDemoNavVisibility: getDemoNavVisibility,
      /** True if this in-development link should appear in the sidebar / home quick paths */
      shouldShowMenuItem: function (navHideKey) {
        if (!navHideKey) return true;
        if (!isInDevCapabilitiesEnabled()) return false;
        return !isNavInDevHidden(navHideKey);
      },
      /** Demos group (Donate / Race for Life): when in-dev capabilities are on, unless hidden in Global values */
      shouldShowDemosMenu: function () {
        return isDemosNavVisible();
      },
      shouldShowDemoNavItem: shouldShowDemoNavItem,
      currentPortalUserEmails: currentPortalUserEmails,
      isUserAllowedForNavItem: isUserAllowedForNavItem,
      isSocialPresenterNavItem: isSocialPresenterNavItem,
      getSocialNavDebugStatus: getSocialNavDebugStatus,
      /** Global values helper: all nav items that support independent hide/show */
      getMenuVisibilityOptions: getMenuVisibilityOptions,
      /** Loads brand-scraper demo nav manifest (GCS) before building sidebar / Global values lists */
      fetchBrandScraperDemoNav: fetchBrandScraperDemoNav,
    };
  } catch (e3) {}
})();
