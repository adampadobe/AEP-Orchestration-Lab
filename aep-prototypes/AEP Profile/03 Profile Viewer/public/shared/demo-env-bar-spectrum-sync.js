/**
 * Live status sync for the Spectrum env bar (Sky pilot).
 */
(function attachDemoEnvBarSpectrumSync(global) {
  'use strict';

  function byId(id) {
    return id ? document.getElementById(id) : null;
  }

  function formatNow() {
    try {
      return new Intl.DateTimeFormat(undefined, {
        month: 'short',
        day: 'numeric',
        year: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
      }).format(new Date());
    } catch (_e) {
      return new Date().toLocaleString();
    }
  }

  var STATUS_LIGHT_VARIANTS = ['positive', 'neutral', 'notice'];

  function readStorageMap(key) {
    if (global.AepLabEnvBarPrefs && typeof global.AepLabEnvBarPrefs.readMap === 'function') {
      return global.AepLabEnvBarPrefs.readMap(key);
    }
    try {
      var raw = localStorage.getItem(key);
      if (!raw) return {};
      var parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch (_e) {
      return {};
    }
  }

  function resolveStoragePrefix(prefix) {
    try {
      if (global.envBarConfig && global.envBarConfig.storagePrefix) {
        return String(global.envBarConfig.storagePrefix).trim();
      }
    } catch (_e) {
      /* noop */
    }
    return String(prefix || '').trim();
  }

  function sandboxKeyForStorage(sandboxSelect) {
    var name = '';
    try {
      if (global.AepGlobalSandbox && typeof global.AepGlobalSandbox.getSandboxName === 'function') {
        name = String(global.AepGlobalSandbox.getSandboxName() || '').trim();
      }
    } catch (_e) {
      /* noop */
    }
    if (!name && sandboxSelect) {
      name = String(sandboxSelect.value || '').trim();
    }
    var raw = name.toLowerCase();
    return raw ? raw.replace(/[^a-z0-9_-]/g, '_') : '__default__';
  }

  /** Matches demo-tags-injection.js per-sandbox SDK configured map (fields may stay expanded after inject). */
  function isPersistedSdkConfigured(storagePrefix, sandboxSelect) {
    if (!storagePrefix) return false;
    var sbKey = sandboxKeyForStorage(sandboxSelect);
    var configuredMap = readStorageMap(storagePrefix + 'SdkConfiguredBySandbox');
    if (configuredMap[sbKey] !== 1) return false;
    var scriptMap = readStorageMap(storagePrefix + 'SelectedLaunchScriptBySandbox');
    var script = scriptMap[sbKey];
    return !!(script && String(script).trim());
  }

  function readLabEnvConfiguredLocalMirror(storagePrefix) {
    if (!storagePrefix) return false;
    if (
      global.AepLabTagsInjectSession &&
      typeof global.AepLabTagsInjectSession.readLabEnvConfiguredLocal === 'function'
    ) {
      return global.AepLabTagsInjectSession.readLabEnvConfiguredLocal(storagePrefix);
    }
    try {
      return global.localStorage.getItem('aepLabEnvConfiguredLocal:' + storagePrefix) === '1';
    } catch (_e) {
      return false;
    }
  }

  function readCrossTabLaunchScript(storagePrefix, sandboxSelect) {
    var sbKey = sandboxKeyForStorage(sandboxSelect);
    var prefixes = [storagePrefix, 'linkedinArm'];
    var seen = {};
    for (var i = 0; i < prefixes.length; i++) {
      var p = String(prefixes[i] || '').trim();
      if (!p || seen[p]) continue;
      seen[p] = true;
      var scriptMap = readStorageMap(p + 'SelectedLaunchScriptBySandbox');
      var script = scriptMap[sbKey];
      if (script && String(script).trim()) return String(script).trim();
      try {
        var localInject = global.localStorage.getItem('aepDemoTagsInjectedLocal:' + p + ':' + sbKey);
        if (localInject && String(localInject).trim()) return String(localInject).trim();
      } catch (_e0) {
        /* noop */
      }
    }
    try {
      if (global.AepLabEnvBarPrefs && typeof global.AepLabEnvBarPrefs.getDoc === 'function') {
        var doc = global.AepLabEnvBarPrefs.getDoc();
        var entry = doc && doc.tagsBySandbox ? doc.tagsBySandbox[sbKey] : null;
        if (entry && String(entry.launchScript || '').trim()) return String(entry.launchScript).trim();
      }
    } catch (_e1) {
      /* noop */
    }
    return '';
  }

  function isCrossTabSdkConfigured(storagePrefix, sandboxSelect) {
    if (isPersistedSdkConfigured(storagePrefix, sandboxSelect)) return true;
    if (readLabEnvConfiguredLocalMirror(storagePrefix)) return true;
    if (readLabEnvConfiguredLocalMirror('linkedinArm')) return true;
    return !!readCrossTabLaunchScript(storagePrefix, sandboxSelect);
  }

  function setStatusLight(chipEl, dotEl, statusEl, variant, text) {
    var v = STATUS_LIGHT_VARIANTS.indexOf(variant) >= 0 ? variant : 'neutral';
    if (chipEl) {
      chipEl.classList.add('lab-env-status-light');
      STATUS_LIGHT_VARIANTS.forEach(function (name) {
        chipEl.classList.toggle('lab-env-status-light--' + name, name === v);
      });
    }
    if (dotEl) {
      dotEl.classList.add('spectrum-env-status-light');
      dotEl.classList.remove('spectrum-env-dot--green');
      STATUS_LIGHT_VARIANTS.forEach(function (name) {
        dotEl.classList.toggle('spectrum-env-status-light--' + name, name === v);
      });
    }
    if (statusEl) statusEl.textContent = text;
  }

  function init(cfg) {
    var c = cfg || {};
    var prefix = String(c.prefix || '').trim();
    if (!prefix) return;

    var tagsEnv = byId(prefix + 'TagsEnvironment');
    var tagsProperty = byId(prefix + 'TagsProperty');
    var fields = byId(prefix + 'SdkConfigFields');
    var summary = byId(prefix + 'SdkConfigSummary');
    var summaryStatus = byId(prefix + 'SdkConfigSummaryStatus');
    var sdkInfo = byId(prefix + 'SdkConfigInfo');
    var sdkDetails = byId(prefix + 'SdkConfigSummaryText');
    var scriptCode = byId(c.selectedScriptId || prefix + 'SelectedScript');
    var generatorTarget = byId('generatorTarget');
    var infoEcid = byId('infoEcid');
    var styleResolved = byId('siteCloneBcStyleConfigResolved');

    var envPill = byId('aepSpectrumEnvPill');
    var sandboxPill = byId('aepSpectrumSandboxPill');
    var sandboxSelect = byId('sandboxSelect');
    var propertyStatus = byId('aepSpectrumPropertyStatus');
    var propertyChip = byId('aepSpectrumPropertyChip');
    var sdkChip = byId('aepSpectrumSdkChip');
    var sdkStatus = byId('aepSpectrumSdkStatus');
    var sdkDot = byId('aepSpectrumSdkDot');
    var scriptsBtn = byId('aepSpectrumScriptsCount');
    var toolbarEcid = byId('aepSpectrumToolbarEcid');
    var ecidStat = document.querySelector('.spectrum-env-stat--ecid');
    var lastUpdated = byId('aepSpectrumLastUpdated');
    var targetBadge = byId('aepSpectrumTargetSdkBadge');
    var targetExplanation = byId('aepSpectrumTargetSdkExplanation');
    var targetMeta = byId('aepSpectrumTargetSdkMeta');
    var message = byId(c.messageId || prefix + 'Message');
    var bcPillModal = byId('aepSpectrumBcPillModal');
    var bcPillInjected = byId('aepSpectrumBcPillInjected');
    var bcPillEnv = byId('aepSpectrumBcPillEnv');
    var bcPillScripts = byId('aepSpectrumBcPillScripts');
    var ecidCopy = byId('aepSpectrumEcidCopy');

    function sdkDetailsOpen() {
      return !!(sdkDetails && sdkDetails.matches(':popover-open'));
    }

    function hideSdkDetails() {
      if (sdkDetailsOpen()) sdkDetails.hidePopover();
    }

    function positionSdkDetails() {
      if (!sdkInfo || !sdkDetailsOpen()) return;
      var trigger = sdkInfo.getBoundingClientRect();
      if (trigger.bottom <= 0 || trigger.top >= global.innerHeight) {
        hideSdkDetails();
        return;
      }
      var panel = sdkDetails.getBoundingClientRect();
      var left = Math.max(16, Math.min(trigger.left, global.innerWidth - panel.width - 16));
      var top = trigger.bottom + 8;
      if (top + panel.height > global.innerHeight - 16) top = Math.max(16, trigger.top - panel.height - 8);
      sdkDetails.style.left = left + 'px';
      sdkDetails.style.top = top + 'px';
    }

    if (sdkInfo && sdkDetails) {
      var sdkHideTimer = null;
      function cancelSdkHide() {
        global.clearTimeout(sdkHideTimer);
      }
      function showSdkDetails() {
        cancelSdkHide();
        if (!sdkDetails.textContent.trim() || !sdkInfo.getClientRects().length || summary.hidden) return;
        if (!sdkDetailsOpen()) sdkDetails.showPopover();
        positionSdkDetails();
      }
      function scheduleSdkHide() {
        cancelSdkHide();
        sdkHideTimer = global.setTimeout(function () {
          if (document.activeElement !== sdkInfo && !sdkDetails.matches(':hover')) hideSdkDetails();
        }, 120);
      }
      sdkInfo.addEventListener('mouseenter', showSdkDetails);
      sdkInfo.addEventListener('focus', showSdkDetails);
      sdkInfo.addEventListener('click', showSdkDetails);
      sdkInfo.addEventListener('mouseleave', scheduleSdkHide);
      sdkInfo.addEventListener('blur', scheduleSdkHide);
      sdkInfo.addEventListener('keydown', function (event) {
        if (event.key !== 'Escape' || !sdkDetailsOpen()) return;
        event.preventDefault();
        event.stopPropagation();
        hideSdkDetails();
      });
      sdkDetails.addEventListener('mouseenter', cancelSdkHide);
      sdkDetails.addEventListener('mouseleave', scheduleSdkHide);
      sdkDetails.addEventListener('toggle', positionSdkDetails);
      global.addEventListener('resize', hideSdkDetails);
      global.addEventListener('aep-global-sandbox-change', hideSdkDetails);
      global.addEventListener('aep-lab-env-overlay-state', function (event) {
        if (event.detail && (!event.detail.open || event.detail.profileOnly)) hideSdkDetails();
      });
      document.addEventListener('scroll', function (event) {
        if (event.target !== sdkDetails) positionSdkDetails();
      }, true);
    }

    function sandboxLabel() {
      var v = '';
      try {
        if (global.AepGlobalSandbox && typeof global.AepGlobalSandbox.getSandboxName === 'function') {
          v = String(global.AepGlobalSandbox.getSandboxName() || '').trim();
        }
      } catch (_e) {
        /* noop */
      }
      if (!v && sandboxSelect && sandboxSelect.selectedIndex >= 0) {
        var opt = sandboxSelect.options[sandboxSelect.selectedIndex];
        v = opt ? String(opt.textContent || opt.value || '').trim() : '';
      }
      if (!v && sandboxSelect) v = String(sandboxSelect.value || '').trim();
      return v || 'Default';
    }

    function tagsEnvLabel() {
      if (!tagsEnv || tagsEnv.selectedIndex < 0) return 'Development';
      var opt = tagsEnv.options[tagsEnv.selectedIndex];
      var text = opt ? String(opt.textContent || '').trim() : '';
      if (!text) return 'Development';
      var bracket = text.match(/\[([^\]]+)\]/);
      return bracket ? bracket[1] : text.split(/\s+/)[0] || text;
    }

    function scriptText() {
      return scriptCode ? String(scriptCode.textContent || '').trim() : '';
    }

    function syncTruncatedTitle(el, value) {
      if (!el) return;
      var text = value != null ? String(value) : String(el.value || el.textContent || '').trim();
      el.title = text || '';
      el.classList.toggle('lab-env-url-truncate', text.length > 42);
    }

    function refresh() {
      if (lastUpdated) lastUpdated.textContent = formatNow();

      var sandbox = sandboxLabel();
      if (sandboxPill) {
        sandboxPill.textContent = sandbox;
        syncTruncatedTitle(sandboxPill, sandbox);
      }
      var envLabel = tagsEnvLabel();
      if (envPill) {
        envPill.textContent = envLabel;
        syncTruncatedTitle(envPill, envLabel);
      }
      if (bcPillEnv) bcPillEnv.textContent = envLabel;

      var propVal = tagsProperty ? String(tagsProperty.value || '').trim() : '';
      setStatusLight(
        propertyChip,
        byId('aepSpectrumPropertyDot'),
        propertyStatus,
        propVal ? 'positive' : 'notice',
        propVal ? 'Active' : 'Unset',
      );
      if (propertyChip) syncTruncatedTitle(propertyChip, propVal || 'Tags property not set');
      if (tagsProperty) syncTruncatedTitle(tagsProperty, propVal);

      var storagePrefix = resolveStoragePrefix(prefix);
      var sdkConnectedFromUi = !!(fields && fields.hidden && summary && !summary.hidden);
      var sdkConfiguredPersist = isCrossTabSdkConfigured(storagePrefix, sandboxSelect);
      var summaryConfigText = sdkDetails ? sdkDetails.textContent : summary && summary.textContent;
      var summaryConfiguredVisible =
        !!(summary && !summary.hidden && summaryConfigText && /SDK configured/i.test(String(summaryConfigText)) && !/no script selected/i.test(String(summaryConfigText)));
      // Alloy's bootstrap queue is callable before the library has loaded.
      var alloyQueued = typeof global.alloy === 'function' && Array.isArray(global.alloy.q);
      var alloyLive = typeof global.alloy === 'function' && !alloyQueued;
      var injectInProgress = !!(
        storagePrefix &&
        global.AepLabTagsInjectGuard &&
        typeof global.AepLabTagsInjectGuard.isInProgress === 'function' &&
        global.AepLabTagsInjectGuard.isInProgress(storagePrefix)
      );
      var statusMessage = message ? String(message.textContent || '') : '';
      var sdkFailure = /(?:failed to load script|script injection failed|Launch script loaded, but alloy is not available|Web SDK \(Alloy\) not ready)/i.test(statusMessage);
      var sdkLoading = injectInProgress;
      var sdkStatusVariant = 'neutral';
      var sdkStatusText = 'Web SDK not loaded';
      var sdkExplanation = alloyQueued
        ? 'Only the startup queue is present; the Web SDK library is not loaded.'
        : 'No Web SDK library detected on this page.';
      if (sdkLoading) {
        sdkStatusVariant = 'notice';
        sdkStatusText = 'Loading Web SDK…';
        sdkExplanation = 'Tags setup is in progress; Web SDK readiness is not yet confirmed.';
      } else if (sdkFailure) {
        sdkStatusVariant = 'notice';
        sdkStatusText = 'Web SDK setup failed';
        sdkExplanation = 'The last setup attempt failed. Review the error before trying again.';
      } else if (alloyLive) {
        sdkStatusText = 'Web SDK loaded';
        sdkExplanation = 'The library is available on this page. Configuration and event delivery are not verified.';
      } else if (summaryConfiguredVisible || sdkConfiguredPersist) {
        sdkStatusText = 'Configuration saved';
        sdkExplanation = 'Saved Tags settings are available; the Web SDK library is not loaded on this page.';
      } else if (sdkConnectedFromUi) {
        sdkStatusVariant = 'notice';
        sdkStatusText = 'Restoring Web SDK…';
        sdkExplanation = 'Previous setup is being restored; the Web SDK library is not yet detected.';
      }
      setStatusLight(sdkChip, sdkDot, sdkStatus, sdkStatusVariant, sdkStatusText);
      if (sdkChip) sdkChip.title = sdkStatusText + '. ' + sdkExplanation;
      if (summaryStatus) {
        if (summaryStatus.textContent !== sdkStatusText) summaryStatus.textContent = sdkStatusText;
      }
      if (sdkInfo && (!summary || summary.hidden || global.getComputedStyle(sdkInfo).visibility === 'hidden')) hideSdkDetails();
      else positionSdkDetails();
      if (targetBadge) {
        targetBadge.textContent = sdkStatusText;
        targetBadge.classList.remove('spectrum-env-badge--green');
        targetBadge.classList.toggle('spectrum-env-badge--orange', sdkStatusVariant === 'notice');
        targetBadge.classList.toggle('spectrum-env-badge--blue', sdkStatusVariant === 'neutral');
      }
      if (targetExplanation) targetExplanation.textContent = sdkExplanation;

      var script = scriptText();
      var hasScript = script && script !== 'None';
      if (scriptsBtn) {
        scriptsBtn.textContent = hasScript ? (script.length > 36 ? script.slice(0, 33) + '…' : script) : 'None';
        syncTruncatedTitle(scriptsBtn, hasScript ? script : 'No Launch script selected');
      }
      if (scriptCode) syncTruncatedTitle(scriptCode, script);
      if (bcPillScripts) {
        bcPillScripts.textContent = hasScript ? 'Script active' : 'No script';
        bcPillScripts.classList.toggle('is-active', hasScript);
      }

      var destLabel = 'Edge';
      if (generatorTarget && generatorTarget.selectedIndex >= 0) {
        var dopt = generatorTarget.options[generatorTarget.selectedIndex];
        destLabel = dopt ? String(dopt.textContent || 'Edge').split('·')[0].trim() : 'Edge';
        if (destLabel.length > 28) destLabel = destLabel.slice(0, 25) + '…';
      }
      if (targetMeta) {
        targetMeta.textContent = 'Destination: ' + destLabel + ' · Environment: ' + tagsEnvLabel();
      }

      ['siteCloneBcModalToggle', 'siteCloneBcInjectedToggle', 'siteCloneBcFullScreenToggle', 'siteCloneBcBottomDockToggle'].forEach(
        function (id, idx) {
          var el = byId(id);
          var pill = [bcPillModal, bcPillInjected, null, null][idx];
          if (!pill || !el) return;
          pill.classList.toggle('is-active', !!el.checked);
        },
      );
      if (bcPillModal && byId('siteCloneBcFullScreenToggle') && byId('siteCloneBcFullScreenToggle').checked) {
        bcPillModal.classList.add('is-active');
      }
      if (bcPillEnv) bcPillEnv.classList.add('is-active');

      var ecidVal = infoEcid ? String(infoEcid.textContent || '').trim() : '';
      if (toolbarEcid && ecidVal) {
        if (/^\d{10,}$/.test(ecidVal)) {
          toolbarEcid.textContent = ecidVal.length > 16 ? ecidVal.slice(0, 8) + '…' + ecidVal.slice(-4) : ecidVal;
          toolbarEcid.title = ecidVal;
          toolbarEcid.classList.add('lab-env-url-truncate');
        } else if (ecidVal !== '—') {
          toolbarEcid.textContent = ecidVal;
          toolbarEcid.title = ecidVal;
        }
      }
      if (ecidStat) {
        var presenterError = false;
        try {
          presenterError = document.documentElement.hasAttribute('data-armcom-presenter-config-error');
        } catch (_pe) {
          /* noop */
        }
        ecidStat.style.display =
          presenterError || (ecidVal && ecidVal !== '—' && ecidVal !== 'ECID unavailable') ? '' : 'none';
      }
    }

    if (ecidCopy) {
      ecidCopy.addEventListener('click', function () {
        var val = infoEcid ? String(infoEcid.textContent || '').trim() : '';
        if ((!val || val === '—' || !/^\d{10,}$/.test(val)) && toolbarEcid) {
          val = String(toolbarEcid.title || '').trim();
        }
        if (!val || val === '—' || !/^\d{10,}$/.test(val)) return;
        if (navigator.clipboard && navigator.clipboard.writeText) {
          void navigator.clipboard.writeText(val);
        }
      });
    }

    function openEnvOverlayFromToolbar() {
      if (global.EnvBarCompact && typeof global.EnvBarCompact.openOverlay === 'function') {
        global.EnvBarCompact.openOverlay();
        return;
      }
      var expand = byId('aepDemoEnvExpandBtn');
      if (expand) expand.click();
      else {
        try {
          global.dispatchEvent(new CustomEvent('aep-demo-env-overlay-open'));
        } catch (_e) {
          /* noop */
        }
      }
    }

    if (scriptsBtn) {
      scriptsBtn.addEventListener('click', openEnvOverlayFromToolbar);
    }

    if (sdkStatus) {
      sdkStatus.addEventListener('click', openEnvOverlayFromToolbar);
      sdkStatus.setAttribute('role', 'button');
      sdkStatus.setAttribute('tabindex', '0');
      sdkStatus.addEventListener('keydown', function (ev) {
        if (ev.key === 'Enter' || ev.key === ' ') {
          ev.preventDefault();
          openEnvOverlayFromToolbar();
        }
      });
    }

    if (propertyChip) {
      propertyChip.addEventListener('click', openEnvOverlayFromToolbar);
      propertyChip.setAttribute('role', 'button');
      propertyChip.setAttribute('tabindex', '0');
    }

    var styleSelect = byId('siteCloneBcStyleConfigUrl');
    if (styleSelect) {
      styleSelect.addEventListener('change', function () {
        syncTruncatedTitle(styleSelect);
      });
    }

    ['change', 'input'].forEach(function (evt) {
      if (tagsEnv) tagsEnv.addEventListener(evt, refresh);
      if (tagsProperty) tagsProperty.addEventListener(evt, refresh);
      if (generatorTarget) generatorTarget.addEventListener(evt, refresh);
      if (sandboxSelect) sandboxSelect.addEventListener(evt, refresh);
    });

    global.addEventListener('aep-global-sandbox-change', refresh);

    ['siteCloneBcEnabledToggle', 'siteCloneBcModalToggle', 'siteCloneBcInjectedToggle', 'siteCloneBcFullScreenToggle', 'siteCloneBcBottomDockToggle', 'siteCloneBcModalBarToggle', 'siteCloneDecisioningEnabledToggle'].forEach(
      function (id) {
        var el = byId(id);
        if (el) el.addEventListener('change', refresh);
      },
    );

    if (typeof MutationObserver !== 'undefined') {
      [fields, summary, scriptCode, styleResolved, infoEcid, message].forEach(function (node) {
        if (!node) return;
        var mo = new MutationObserver(refresh);
        mo.observe(node, {
          attributes: true,
          attributeFilter: ['hidden'],
          childList: true,
          subtree: true,
          characterData: true,
        });
      });
    }

    global.addEventListener('aep-demo-tags-ui-state', refresh);
    global.addEventListener('aep-demo-env-configured', refresh);
    global.addEventListener('aep-demo-tags-injected', refresh);
    global.addEventListener('env-bar-change', function (ev) {
      var detail = ev && ev.detail;
      if (!detail || detail.type === 'sandbox' || detail.type === 'init') refresh();
    });
    refresh();
    loadVersionPill();
  }

  function resolveVersionJsonPath() {
    var path = '/version.json';
    try {
      var scripts = document.getElementsByTagName('script');
      for (var i = scripts.length - 1; i >= 0; i--) {
        var src = scripts[i].getAttribute('src') || '';
        if (src.indexOf('shared/env-bar.js') === -1) continue;
        var idx = src.indexOf('shared/env-bar.js');
        var base = idx > 0 ? src.slice(0, idx) : '';
        if (base.charAt(0) === '/') {
          var root = base.replace(/\/profile-viewer\/?$/, '/');
          path = root + 'version.json';
        } else if (base) {
          path = base + 'version.json';
        }
        break;
      }
    } catch (_e) {
      /* noop */
    }
    return path;
  }

  function loadVersionPill() {
    var pill = byId('aepLabEnvVersionPill');
    if (!pill) return;
    var versionPath = resolveVersionJsonPath();
    pill.setAttribute('href', versionPath);
    if (typeof fetch !== 'function') return;
    fetch(versionPath, { cache: 'no-store' })
      .then(function (res) {
        return res && res.ok ? res.json() : null;
      })
      .then(function (data) {
        if (!data || !pill) return;
        var sha = String(data.gitShortSha || '').trim();
        if (!sha && data.gitSha) sha = String(data.gitSha).trim().slice(0, 8);
        if (sha) pill.textContent = sha;
        var tip = [];
        if (data.deployedAt) tip.push('Deployed ' + data.deployedAt);
        if (data.gitCommitSubject) tip.push(data.gitCommitSubject);
        if (tip.length) pill.title = tip.join(' · ');
      })
      .catch(function () {
        /* noop */
      });
  }

  global.DemoEnvBarSpectrumSync = { init: init };
})(typeof window !== 'undefined' ? window : globalThis);
