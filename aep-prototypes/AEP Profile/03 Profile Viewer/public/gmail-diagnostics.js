(function () {
  'use strict';

  var button = document.getElementById('gmail-test');
  var authStatus = document.getElementById('gmail-auth-status');
  var result = document.getElementById('gmail-result');
  var trace = document.getElementById('gmail-trace');
  var storageKey = 'aepGmailDiagnosticState';
  var callback = window.gmailDiagnosticCallback;
  delete window.gmailDiagnosticCallback;
  var processing = false;
  var stageLabels = {
    authorization_code_exchanged: 'Google authorization completed.',
    offline_refresh_succeeded: 'Offline token refresh succeeded.',
    google_account_verified: 'The configured demo Gmail account was verified.',
    read_only_search_succeeded: 'Read-only Gmail MCP search succeeded.',
  };
  var messages = {
    CONFIGURATION_REQUIRED: 'The hosted diagnostics function is not configured.',
    OWNER_REQUIRED: 'This Lab account is not authorized to run the test.',
    SIGN_IN_REQUIRED: 'Sign in to the Lab and try again.',
    ORIGIN_NOT_ALLOWED: 'This host does not match the configured callback.',
    INVALID_STATE: 'The sign-in session expired or did not match. Start again.',
    INVALID_CALLBACK: 'The sign-in response was incomplete. Start again.',
    OAUTH_EXCHANGE_FAILED: 'Google could not exchange the authorization code.',
    OFFLINE_TOKEN_MISSING: 'Google did not provide an offline refresh token.',
    OAUTH_REFRESH_FAILED: 'Google token refresh failed.',
    IDENTITY_CHECK_FAILED: 'Google account verification failed.',
    WRONG_GOOGLE_ACCOUNT: 'The selected Google account is not the configured demo account.',
  };

  function line(text) {
    var item = document.createElement('li');
    item.textContent = text;
    trace.appendChild(item);
  }

  async function request(user, body) {
    var token = await user.getIdToken();
    var response = await fetch('/api/gmail-diagnostics', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
      body: JSON.stringify(body),
      cache: 'no-store',
    });
    var data;
    try { data = await response.json(); } catch (error) {
      throw new Error('The diagnostic endpoint returned an invalid response (HTTP ' + response.status + ').');
    }
    if (!response.ok || !data.ok) {
      var error = new Error(messages[data.code] || 'Diagnostic request failed (HTTP ' + response.status + ').');
      error.diagnostic = data;
      throw error;
    }
    return data;
  }

  function report(data) {
    (data.stages || []).forEach(function (stage) { if (stageLabels[stage]) line(stageLabels[stage]); });
    if (typeof data.requestId === 'string') line('Trace ID: ' + data.requestId);
    if (data.status === 'complete') {
      result.textContent = 'Read-only connection succeeded. No Google tokens were saved.';
    } else if (data.status === 'approval_required') {
      result.textContent = 'Google requires additional approval for this read. This diagnostic cannot yet present that approval.';
    } else {
      var d = data.diagnostic || {};
      var details = ['Gmail MCP request failed'];
      if (typeof d.httpStatus === 'number') details.push('HTTP ' + d.httpStatus);
      if (typeof d.rpcCode === 'number') details.push('RPC ' + d.rpcCode);
      if (typeof d.code === 'string') details.push(d.code);
      result.textContent = details.join(' · ');
    }
  }

  function reportFailure(error, fallback) {
    var data = error.diagnostic || {};
    (data.stages || []).forEach(function (stage) { if (stageLabels[stage]) line(stageLabels[stage]); });
    if (typeof data.requestId === 'string') line('Trace ID: ' + data.requestId);
    var details = [];
    if (typeof data.code === 'string') details.push(data.code);
    if (typeof data.upstreamHttpStatus === 'number') details.push('Google HTTP ' + data.upstreamHttpStatus);
    result.textContent = (error.message || fallback) + (details.length ? ' (' + details.join(' · ') + ')' : '');
  }

  async function finish(user) {
    if (processing || !callback) return;
    processing = true;
    button.disabled = true;
    var response = callback;
    callback = null;
    var raw = sessionStorage.getItem(storageKey);
    sessionStorage.removeItem(storageKey);
    if (response.error) {
      result.textContent = 'Google sign-in was cancelled or denied.';
      processing = false;
      button.disabled = false;
      return;
    }
    try {
      var pending = raw && JSON.parse(raw);
      if (!pending || response.state !== pending.state || !response.code) throw new Error(messages.INVALID_STATE);
      line('Google returned the sign-in response.');
      report(await request(user, { action: 'complete', code: response.code, state: response.state, verifier: pending.verifier }));
    } catch (error) {
      reportFailure(error, 'The diagnostic could not be completed.');
    } finally {
      processing = false;
      button.disabled = false;
    }
  }

  if (!window.firebase || !firebase.auth || !window.firebaseDatabaseConfig) {
    authStatus.textContent = 'Lab sign-in is unavailable. Reload the page.';
    return;
  }
  if (!firebase.apps.length) firebase.initializeApp(window.firebaseDatabaseConfig);
  var auth = firebase.auth();
  auth.onAuthStateChanged(function (user) {
    if (!user || user.isAnonymous) {
      authStatus.textContent = 'Sign in to the Lab with the authorized owner account.';
      button.disabled = true;
      return;
    }
    authStatus.textContent = 'Lab account signed in. Server authorization is checked when the test starts.';
    button.disabled = processing;
    finish(user);
  }, function () { authStatus.textContent = 'Could not check Lab sign-in.'; });

  button.addEventListener('click', async function () {
    if (!auth.currentUser || processing) return;
    processing = true;
    button.disabled = true;
    trace.replaceChildren();
    result.textContent = '';
    try {
      var data = await request(auth.currentUser, { action: 'start' });
      var destination = new URL(data.authorizationUrl);
      if (destination.origin !== 'https://accounts.google.com' || destination.pathname !== '/o/oauth2/v2/auth') {
        throw new Error('The diagnostic returned an invalid Google sign-in address.');
      }
      sessionStorage.setItem(storageKey, JSON.stringify({ state: data.state, verifier: data.verifier }));
      location.assign(destination.href);
    } catch (error) {
      reportFailure(error, 'Could not start Google sign-in.');
      processing = false;
      button.disabled = false;
    }
  });
})();
