/**
 * Per-scope lab data in Firestore (sandbox/workspace via Cloud Function + Firebase Auth).
 * Uses anonymous auth so each browser gets a stable uid without a login screen.
 * Syncs selected localStorage keys when the active scope changes or after edits (debounced).
 */
(function (global) {
  'use strict';

  var SYNC_KEYS = [
    'aep-profile-viewer-recent-identifiers-v1',
    'aepLaPayloadTemplatesV1',
    'aepLaExecutionFieldsV1',
    'aepIdentityNamespace',
    'aepDetailsChannelTab',
    'aep-profile-viewer-recent-search-terms',
    'genericProfileBaseEmail',
    'aepTheme',
    'aepMenuPalette',
    'aepBgPreset',
    'aepHomeDashboardLayoutBg',
    'aepHomeDashboardSidebarTheme',
  ];

  var pushTimer = null;
  var lastKnownScopeId = null;
  var authStarted = false;
  var authMonitorStarted = false;
  var tokenHealthTimer = null;
  var accountStaleTimer = null;
  var accountProbeInFlight = false;
  var lastAccountProbeAttemptAt = 0;
  var ACCOUNT_PROBE_MIN_MS = 60000;
  /**
   * Belt-and-suspenders: `onIdTokenChanged` only runs when the SDK rotates the ID token. If an admin
   * deletes/disables the account, the old JWT can remain valid until expiry — `user.reload()` talks to
   * the Identity Toolkit user record and fails fast with `auth/user-not-found` / `auth/user-disabled`.
   */
  var STALE_ACCOUNT_INTERVAL_MS = 5 * 60 * 1000;
  var forcedLogoutInProgress = false;
  var FORCED_LOGOUT_EVENT = 'aep-access-forced-logout';
  var FORCE_ONBOARDING_FLAG = 'aepAccessForceOnboarding';
  var AUTH_POLL_MS = 60000;

  var AUTH_SESSION_ERROR_CODES = {
    'auth/invalid-user-token': true,
    'auth/user-token-expired': true,
    'auth/user-disabled': true,
    'auth/user-not-found': true,
    'auth/invalid-credential': true,
    'auth/id-token-expired': true,
    'auth/id-token-revoked': true,
  };

  function getScope() {
    if (typeof AepAccessScope !== 'undefined' && AepAccessScope.getScope) {
      return AepAccessScope.getScope();
    }
    if (typeof AepGlobalSandbox !== 'undefined' && AepGlobalSandbox.getSandboxName) {
      return {
        scopeType: 'sandbox',
        scopeId: String(AepGlobalSandbox.getSandboxName() || '').trim(),
      };
    }
    try {
      return {
        scopeType: 'sandbox',
        scopeId: String(localStorage.getItem('aepGlobalSandboxName') || '').trim(),
      };
    } catch (e) {
      return { scopeType: 'sandbox', scopeId: '' };
    }
  }

  function ensureFirebase() {
    if (typeof firebase === 'undefined' || !global.firebaseDatabaseConfig) return false;
    if (
      global.firebaseDatabaseConfigIsComplete &&
      typeof global.firebaseDatabaseConfigIsComplete === 'function' &&
      !global.firebaseDatabaseConfigIsComplete()
    ) {
      return false;
    }
    if (!String(global.firebaseDatabaseConfig.apiKey || '').trim()) return false;
    if (!firebase.apps.length) {
      try {
        firebase.initializeApp(global.firebaseDatabaseConfig);
      } catch (_init) {
        return false;
      }
    }
    return true;
  }

  function collectKeys() {
    var o = {};
    for (var i = 0; i < SYNC_KEYS.length; i++) {
      var k = SYNC_KEYS[i];
      try {
        var v = localStorage.getItem(k);
        if (v != null && v !== '') o[k] = v;
      } catch (e) {}
    }
    return o;
  }

  /**
   * Apply Firestore snapshot for the *current* scope. Keys omitted from the server payload
   * are removed from localStorage so we never show another scope’s data (inputs fall back to placeholders).
   */
  function applyKeys(keys) {
    var kobj = keys && typeof keys === 'object' ? keys : {};
    for (var i = 0; i < SYNC_KEYS.length; i++) {
      var k = SYNC_KEYS[i];
      try {
        if (Object.prototype.hasOwnProperty.call(kobj, k)) {
          var v = kobj[k];
          if (v === null || v === '') localStorage.removeItem(k);
          else localStorage.setItem(k, String(v));
        } else {
          localStorage.removeItem(k);
        }
      } catch (e) {}
    }
    try {
      document.dispatchEvent(new CustomEvent('aep-lab-sandbox-keys-applied', { detail: { keys: kobj } }));
    } catch (e2) {}
  }

  function authHeadersPromise() {
    return new Promise(function (resolve) {
      if (!ensureFirebase()) {
        resolve({});
        return;
      }
      var auth = firebase.auth();
      var u = auth.currentUser;
      if (!u) {
        resolve({});
        return;
      }
      u.getIdToken()
        .then(function (t) {
          resolve(t ? { Authorization: 'Bearer ' + t } : {});
        })
        .catch(function (error) {
          handleAuthFailure(error, { source: 'get-auth-headers' });
          resolve({});
        });
    });
  }

  function getErrorCode(error) {
    return String((error && error.code) || '').trim();
  }

  function extractApiErrorCode(payload) {
    var direct = String((payload && payload.code) || '').trim();
    if (direct) return direct;
    return String((payload && payload.errorCode) || '').trim();
  }

  function isAuthSessionErrorCode(code) {
    var normalized = String(code || '').trim();
    if (!normalized) return false;
    if (AUTH_SESSION_ERROR_CODES[normalized]) return true;
    if (normalized.indexOf('auth/') === 0 && normalized.indexOf('token') >= 0) return true;
    return false;
  }

  function isAuthApiFailure(status, payload) {
    if (!(status === 401 || status === 403)) return false;
    var code = extractApiErrorCode(payload);
    if (isAuthSessionErrorCode(code)) return true;
    var errorText = String((payload && payload.error) || '').toLowerCase();
    return errorText.indexOf('token') >= 0 || errorText.indexOf('user disabled') >= 0 || errorText.indexOf('user not found') >= 0;
  }

  function clearWorkspaceIndicators() {
    if (typeof AepAccessScope !== 'undefined' && AepAccessScope && typeof AepAccessScope.resetWorkspaceAccess === 'function') {
      AepAccessScope.resetWorkspaceAccess();
      return;
    }
    try { localStorage.removeItem('aepWorkspaceName'); } catch (_e1) {}
    try { localStorage.removeItem('aepWorkspaceSlug'); } catch (_e2) {}
    try { localStorage.setItem('aepAccessMode', 'sandbox'); } catch (_e3) {}
  }

  function markOnboardingRequired() {
    try { localStorage.setItem(FORCE_ONBOARDING_FLAG, '1'); } catch (_e) {}
  }

  function redirectToOnboardingIfNeeded() {
    try {
      var pathname = String((global.location && global.location.pathname) || '');
      var isHome = /\/home\.html$/i.test(pathname);
      if (!isHome) {
        global.location.assign('home.html?accessSetup=1&forcedLogout=1');
      }
    } catch (_e) {}
  }

  function clearAdobeLabGateLocalStorage() {
    try {
      localStorage.removeItem('aepLabEmailVerifiedAt');
      localStorage.removeItem('aepLabGoogleVerifiedAt');
      localStorage.removeItem('aepLabEmailReauthPending');
      localStorage.removeItem('aepLabGoogleReauthPending');
      // Session hold keys — keep in sync with aep-access-onboarding.js (SS_SIGNUP_PENDING_*).
      if (global.sessionStorage) {
        global.sessionStorage.removeItem('aepLabSignupPendingAwaitingApproval');
        global.sessionStorage.removeItem('aepLabSignupPendingHoldKind');
      }
    } catch (_e) {}
  }

  function forceLogout(detail) {
    if (forcedLogoutInProgress) return Promise.resolve();
    forcedLogoutInProgress = true;
    clearTimeout(pushTimer);
    lastKnownScopeId = null;
    var currentScope = getScope();
    var sessionErrCode = String((detail && detail.code) || '');
    // Disabled or deleted Firebase Auth users: clear lab gate like legacy user-disabled handling.
    var pendingAdobeLockout =
      sessionErrCode === 'auth/user-disabled' || sessionErrCode === 'auth/user-not-found';
    var isWorkspaceScope = currentScope && currentScope.scopeType === 'workspace';

    if (pendingAdobeLockout) {
      if (typeof AepAccessScope !== 'undefined' && AepAccessScope && typeof AepAccessScope.clearLabGateMode === 'function') {
        AepAccessScope.clearLabGateMode();
      } else {
        try {
          localStorage.removeItem('aepAccessMode');
          localStorage.removeItem('aepWorkspaceName');
          localStorage.removeItem('aepWorkspaceSlug');
        } catch (_e2) {}
      }
      clearAdobeLabGateLocalStorage();
      markOnboardingRequired();
    } else if (isWorkspaceScope) {
      clearWorkspaceIndicators();
      markOnboardingRequired();
    }
    var shouldRequireOnboarding = pendingAdobeLockout || isWorkspaceScope;
    try {
      global.dispatchEvent(new CustomEvent(FORCED_LOGOUT_EVENT, {
        detail: Object.assign({
          reason: 'firebase-session-invalid',
          requireOnboarding: !!shouldRequireOnboarding,
        }, detail || {}),
      }));
    } catch (_eventError) {}
    if (!ensureFirebase() || typeof firebase.auth !== 'function') {
      if (shouldRequireOnboarding) redirectToOnboardingIfNeeded();
      forcedLogoutInProgress = false;
      return Promise.resolve();
    }
    return firebase.auth().signOut()
      .catch(function () {})
      .then(function () {
        if (shouldRequireOnboarding) {
          redirectToOnboardingIfNeeded();
          return null;
        }
        if (detail && detail.source === 'auth-restore') return null;
        return firebase.auth().signInAnonymously().catch(function () {
          return null;
        });
      })
      .finally(function () {
        forcedLogoutInProgress = false;
      });
  }

  function handleAuthFailure(error, detail) {
    var code = getErrorCode(error);
    if (!isAuthSessionErrorCode(code)) return;
    forceLogout(Object.assign({
      code: code,
      source: 'firebase-auth',
      message: String((error && error.message) || ''),
    }, detail || {}));
  }

  function probeSignedInUserStillValid(user, meta) {
    if (!user || forcedLogoutInProgress || accountProbeInFlight) return Promise.resolve();
    accountProbeInFlight = true;
    return user
      .reload()
      .then(function () {
        // Email/password lab users: force a token round-trip so `auth/id-token-revoked` and similar
        // surface without waiting for a passive refresh. Anonymous users skip `getIdToken(true)` to
        // avoid extra securetoken traffic (reload() already validated the account).
        var hasEmail = !!user.email;
        return hasEmail ? user.getIdToken(true) : user.getIdToken(false);
      })
      .catch(function (error) {
        var code = getErrorCode(error);
        if (isAuthSessionErrorCode(code)) {
          handleAuthFailure(
            error,
            Object.assign({ source: (meta && meta.source) || 'auth-account-probe' }, meta || {}),
          );
        }
      })
      .finally(function () {
        accountProbeInFlight = false;
      });
  }

  function maybeProbeUserAccountOnToken(user) {
    if (forcedLogoutInProgress || !user) return;
    var now = Date.now();
    if (now - lastAccountProbeAttemptAt < ACCOUNT_PROBE_MIN_MS) return;
    lastAccountProbeAttemptAt = now;
    probeSignedInUserStillValid(user, { source: 'on-id-token-changed' });
  }

  function monitorActiveSession(auth) {
    if (authMonitorStarted || !auth) return;
    authMonitorStarted = true;
    auth.onIdTokenChanged(function (user) {
      if (forcedLogoutInProgress) return;
      if (!user) return;
      maybeProbeUserAccountOnToken(user);
    });
    tokenHealthTimer = global.setInterval(function () {
      if (forcedLogoutInProgress) return;
      var user = auth.currentUser;
      if (!user) return;
      // Prefer cached token; only hit the network when the SDK decides the JWT is expired.
      user.getIdToken(false).catch(function (error) {
        handleAuthFailure(error, { source: 'auth-health-poll' });
      });
    }, AUTH_POLL_MS);
    accountStaleTimer = global.setInterval(function () {
      if (forcedLogoutInProgress) return;
      var u = auth.currentUser;
      if (!u) return;
      probeSignedInUserStillValid(u, { source: 'auth-account-stale-interval' });
    }, STALE_ACCOUNT_INTERVAL_MS);
  }

  function pushReplaceForScope(scope) {
    return authHeadersPromise().then(function (headers) {
      if (!headers.Authorization || !scope || !scope.scopeId) return null;
      var keys = collectKeys();
      var body = {
        sandbox: scope.scopeType === 'sandbox' ? scope.scopeId : '',
        scopeType: scope.scopeType,
        scopeId: scope.scopeId,
        keys: keys,
        replace: true,
      };
      return fetch('/api/lab/sandbox-state', {
        method: 'POST',
        headers: Object.assign({ 'Content-Type': 'application/json' }, headers),
        body: JSON.stringify(body),
      }).then(function (res) {
        if (res.ok) return res;
        return res.json()
          .catch(function () { return {}; })
          .then(function (payload) {
            if (isAuthApiFailure(res.status, payload)) {
              return forceLogout({
                source: 'sandbox-state-push',
                code: extractApiErrorCode(payload),
                message: String((payload && payload.error) || ''),
                status: res.status,
              });
            }
            return null;
          });
      });
    });
  }

  function pullForScope(scope) {
    return authHeadersPromise().then(function (headers) {
      if (!headers.Authorization || !scope || !scope.scopeId) return null;
      var qs = new URLSearchParams();
      if (scope.scopeType === 'workspace') {
        qs.set('scopeType', 'workspace');
        qs.set('scopeId', scope.scopeId);
      } else {
        qs.set('sandbox', scope.scopeId);
      }
      return fetch('/api/lab/sandbox-state?' + qs.toString(), {
        headers: headers,
      })
        .then(function (res) {
          return res.json().catch(function () { return {}; }).then(function (payload) {
            return { status: res.status, ok: res.ok, payload: payload || {} };
          });
        })
        .then(function (resp) {
          if (!resp) return;
          if (!resp.ok) {
            if (isAuthApiFailure(resp.status, resp.payload)) {
              return forceLogout({
                source: 'sandbox-state-pull',
                code: extractApiErrorCode(resp.payload),
                message: String((resp.payload && resp.payload.error) || ''),
                status: resp.status,
              });
            }
            return;
          }
          var data = resp.payload;
          if (data && data.ok) applyKeys(data.keys || {});
        })
        .catch(function () {});
    });
  }

  function schedulePush() {
    if (forcedLogoutInProgress) return;
    clearTimeout(pushTimer);
    pushTimer = setTimeout(function () {
      var scope = getScope();
      if (!scope || !scope.scopeId) return;
      pushReplaceForScope(scope);
    }, 2000);
  }

  function onGlobalSandboxChange() {
    if (forcedLogoutInProgress) return;
    var next = getScope();
    var prev = lastKnownScopeId;
    var nextId = next && next.scopeType ? (next.scopeType + ':' + next.scopeId) : '';
    if (prev && nextId && prev !== nextId) {
      var prevSplit = prev.split(':');
      var prevScope = { scopeType: prevSplit[0] || 'sandbox', scopeId: prevSplit.slice(1).join(':') };
      pushReplaceForScope(prevScope).then(function () {
        return pullForScope(next);
      }).then(function () {
        lastKnownScopeId = nextId;
        try {
          global.dispatchEvent(
            new CustomEvent('aep-lab-sandbox-synced', { detail: { sandbox: next.scopeId, scopeType: next.scopeType, previous: prev } })
          );
        } catch (e) {}
      });
    } else {
      lastKnownScopeId = nextId || lastKnownScopeId;
    }
  }

  function bootAuth() {
    if (authStarted) return;
    authStarted = true;
    if (!ensureFirebase()) return Promise.resolve(null);
    var auth = firebase.auth();
    monitorActiveSession(auth);
    // currentUser is null while Firebase restores persistence; anonymous sign-in would replace that account.
    return new Promise(function (resolve) {
      var unsubscribe = auth.onAuthStateChanged(function (user) {
        unsubscribe();
        if (user) {
          resolve(user);
          return;
        }
        resolve(auth.signInAnonymously().catch(function (error) {
          handleAuthFailure(error, { source: 'sign-in-anonymous' });
          return null;
        }));
      }, function (error) {
        unsubscribe();
        handleAuthFailure(error, { source: 'auth-restore' });
        console.warn('[lab-sync] Firebase session restoration failed; anonymous sign-in was not attempted.');
        resolve(null);
      });
    });
  }

  var authReady = Promise.resolve(bootAuth());

  global.__aepLabSyncReady = authReady.then(function () {
    var scope = getScope();
    var scopeId = scope && scope.scopeType ? (scope.scopeType + ':' + scope.scopeId) : '';
    lastKnownScopeId = scopeId || null;
    if (scope && scope.scopeId) {
      return pullForScope(scope).then(function () {
        var latest = getScope();
        lastKnownScopeId = latest && latest.scopeType ? (latest.scopeType + ':' + latest.scopeId) : scopeId;
      });
    }
    return null;
  });

  var GRANT_DENIED_EVENT = 'aep-sandbox-grant-denied';
  var GRANT_DENIED_CODES = {
    SANDBOX_GRANT_REQUIRED: true,
    SANDBOX_SCOPE_MISMATCH: true,
    LAB_APPROVAL_REQUIRED: true,
  };
  var AUTH_FETCH_READY_TIMEOUT_MS = 8000;

  function waitForAuthReady() {
    return new Promise(function (resolve) {
      var settled = false;
      function finish() {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve();
      }
      var timer = setTimeout(finish, AUTH_FETCH_READY_TIMEOUT_MS);
      authReady.then(finish, finish);
    });
  }

  function requestUrlString(input) {
    if (typeof input === 'string') return input;
    if (input && typeof input.url === 'string') return input.url;
    return String(input || '');
  }

  /** Only attach the Firebase ID token to same-origin requests (never leak it to third parties). */
  function isSameOriginUrl(url) {
    try {
      var base = global.location && global.location.href ? global.location.href : undefined;
      var resolved = new URL(url, base);
      return !!(global.location && resolved.origin === global.location.origin);
    } catch (_e) {
      return url.charAt(0) === '/' && url.charAt(1) !== '/';
    }
  }

  function headersToObject(headers) {
    var out = {};
    if (!headers) return out;
    if (typeof Headers !== 'undefined' && headers instanceof Headers) {
      headers.forEach(function (value, key) { out[key] = value; });
      return out;
    }
    if (Array.isArray(headers)) {
      headers.forEach(function (pair) { if (pair && pair.length >= 2) out[pair[0]] = pair[1]; });
      return out;
    }
    return Object.assign(out, headers);
  }

  function hasAuthorizationHeader(headers) {
    return Object.keys(headers).some(function (k) {
      return String(k).toLowerCase() === 'authorization';
    });
  }

  function dispatchGrantDenied(code, url, status) {
    try {
      global.dispatchEvent(new CustomEvent(GRANT_DENIED_EVENT, {
        detail: { code: code, url: url, status: status },
      }));
    } catch (_e) {}
  }

  function inspectDeniedResponse(res, url) {
    if (!res || !(res.status === 401 || res.status === 403) || typeof res.clone !== 'function') {
      return Promise.resolve(res);
    }
    var copy;
    try {
      copy = res.clone();
    } catch (_cloneError) {
      return Promise.resolve(res);
    }
    return copy.json()
      .then(function (payload) {
        var code = extractApiErrorCode(payload);
        if (GRANT_DENIED_CODES[code]) dispatchGrantDenied(code, url, res.status);
      }, function () {})
      .then(function () { return res; });
  }

  /**
   * fetch() that attaches the lab Firebase ID token for same-origin calls. A caller-provided
   * Authorization header always wins. Sandbox-grant denials raise `aep-sandbox-grant-denied`
   * (never a forced logout); the response is returned unchanged.
   */
  function authFetch(input, options) {
    var opts = Object.assign({}, options || {});
    var url = requestUrlString(input);
    var explicit = headersToObject(opts.headers);
    var needsToken = !hasAuthorizationHeader(explicit) && isSameOriginUrl(url);
    var headersPromise = needsToken
      ? waitForAuthReady().then(function () {
        var api = global.AepLabSandboxSync;
        var getter = api && typeof api.getAuthHeaders === 'function' ? api.getAuthHeaders : authHeadersPromise;
        return getter();
      }).catch(function () { return {}; })
      : Promise.resolve({});
    return headersPromise.then(function (authHeaders) {
      var merged = Object.assign({}, authHeaders || {}, explicit);
      if (Object.keys(merged).length || opts.headers) opts.headers = merged;
      return global.fetch(input, opts);
    }).then(function (res) {
      return inspectDeniedResponse(res, url);
    });
  }

  var grantNoticeEl = null;

  function grantDeniedMessage(code) {
    if (code === 'LAB_APPROVAL_REQUIRED') {
      return 'Your lab account is awaiting approval, so this sandbox request was blocked.';
    }
    if (code === 'SANDBOX_SCOPE_MISMATCH') {
      return 'This request targeted a sandbox outside your approved access.';
    }
    return 'You do not have an approved grant for this sandbox yet.';
  }

  function showGrantDeniedNotice(detail) {
    var doc = global.document;
    if (!doc || !doc.body) return;
    var code = String((detail && detail.code) || '');
    if (!grantNoticeEl || !grantNoticeEl.isConnected) {
      grantNoticeEl = doc.createElement('div');
      grantNoticeEl.className = 'aep-sandbox-grant-notice';
      grantNoticeEl.setAttribute('role', 'status');
      grantNoticeEl.setAttribute('aria-live', 'polite');
      grantNoticeEl.style.cssText = [
        'position:fixed', 'right:16px', 'bottom:16px', 'z-index:10000', 'max-width:380px',
        'display:flex', 'gap:10px', 'align-items:flex-start', 'padding:12px 14px',
        'background:var(--dash-warning-bg)', 'border:1px solid var(--dash-warning-border)',
        'color:var(--dash-warning-text)', 'border-radius:var(--dash-radius-sm)',
        'box-shadow:var(--dash-shadow)', 'font-size:13px', 'line-height:1.4',
      ].join(';');
      var text = doc.createElement('div');
      text.className = 'aep-sandbox-grant-notice__text';
      var msg = doc.createElement('span');
      msg.className = 'aep-sandbox-grant-notice__msg';
      var link = doc.createElement('a');
      link.href = 'home.html?accessSetup=1';
      link.textContent = 'Request sandbox access on Home';
      link.style.cssText = 'display:inline-block;margin-top:4px;color:inherit;font-weight:600;text-decoration:underline';
      text.appendChild(msg);
      text.appendChild(doc.createElement('br'));
      text.appendChild(link);
      var close = doc.createElement('button');
      close.type = 'button';
      close.setAttribute('aria-label', 'Dismiss');
      close.textContent = '\u00d7';
      close.style.cssText = 'background:none;border:0;color:inherit;font-size:18px;line-height:1;cursor:pointer;padding:0 2px';
      close.addEventListener('click', function () {
        if (grantNoticeEl && grantNoticeEl.parentNode) grantNoticeEl.parentNode.removeChild(grantNoticeEl);
      });
      grantNoticeEl.appendChild(text);
      grantNoticeEl.appendChild(close);
      doc.body.appendChild(grantNoticeEl);
    }
    var msgEl = grantNoticeEl.querySelector('.aep-sandbox-grant-notice__msg');
    if (msgEl) msgEl.textContent = grantDeniedMessage(code);
  }

  global.addEventListener(GRANT_DENIED_EVENT, function (e) {
    showGrantDeniedNotice(e && e.detail);
  });

  global.AepLabSandboxSync = {
    notifyDirty: schedulePush,
    getAuthHeaders: authHeadersPromise,
    authFetch: authFetch,
    getSandbox: function () {
      var scope = getScope();
      return scope && scope.scopeType === 'sandbox' ? scope.scopeId : '';
    },
    getScope: getScope,
    whenReady: global.__aepLabSyncReady,
  };

  global.addEventListener('aep-global-sandbox-change', onGlobalSandboxChange);
  global.addEventListener('aep-access-scope-change', onGlobalSandboxChange);

  global.__aepLabSyncReady.catch(function () {});
})(typeof window !== 'undefined' ? window : this);
