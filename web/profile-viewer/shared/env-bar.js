/**
 * Unified lab env bar loader — single entry point for site-clone demo pages.
 * Loads CSS + script chain from shared/env-bar-versions.json, mounts strip via
 * DemoEnvStrip / initLabDemoEnvBar, and exposes window.envBar API.
 *
 * @module env-bar
 * @see docs/env-bar-shared-module.md
 * @see docs/demo-env-strip-standard.md
 */
(function attachLabEnvBar(global) {
  'use strict';

  /** @type {string} */
  var MODULE_VERSION = '2.1.0';

  /** Fallback when env-bar-versions.json cannot be fetched. Keep in sync with JSON file. */
  var DEFAULT_VERSIONS = {
    manifestVersion: 'shared-profile-actions-v2',
    moduleVersion: '2.2.1',
    assets: {
      bundleCss: '20261124-reset-recovery',
      spectrumCss: 'shared-profile-actions-v1',
      demoEnvStripSpectrum: 'shared-profile-actions-v1',
      demoEnvStrip: 'shared-demo-layout-v3',
      spectrumSync: 'shared-demo-sdk-clarity-v6',
      aepLabDebug: 'shared-profile-actions-v2',
      aepLabDebugCss: '20260616-hide-lab-debug-ui',
      aepLabConsole: '20260720-global-lab-console',
      compactCss: 'shared-demo-sdk-details-v4',
      compactJs: 'shared-profile-actions-v1',
      bootstrap: '20260720-global-lab-console',
      prefsLocal: '20260721-linkedin-prefs-loop-fix',
      prefsSync: '20260616-tags-incognito-load',
      tagsInjection: 'shared-profile-actions-v2',
      aepDemoEnvBar: '20260720-global-lab-console',
      siteCloneBcEnv: '20261122-library-auth',
      siteCloneBcChrome: '20260614-modal-dock-parity',
      siteCloneBc: '20260625-bc-incognito-sync-skip',
      bottomDockCss: '20260818-bc-typing-maxheight-fix',
      bottomDockJs: '20260614-modal-dock-parity',
      bottomDockBoot: '20260614-modal-dock-parity',
      modalBarCss: '20260617-modal-bar-v8',
      modalBarJs: '20260617-modal-bar-v7',
      modalBarBoot: '20260617-modal-bar-v7',
      envBarJs: '20260721-presenter-strip-hide',
      visitorReset: '20261213-registration',
      decisioningModuleCss: '20260618-reset-apply-spacing',
      decisioningPanelCss: '20260618-midrail-dynamic-stack',
      profileStreamingShared: '20260615',
      contentDecisionSurfaceStylesCore: '20260616',
      contentDecisionLabConfig: '20260615',
      contentDecisionEdgeMounts: '20260615-edge-mounts-syntax',
      decisioningEdgeInject: '20260617-mount-reset',
      decisioningProfileRuntime: '20261117-loyalty-surfaces',
      decisioningProfileModule: 'shared-demo-contract-v2',
      decisioningSurfaceStylesPanel: '20260617-live-preview',
      decisioningProfilePanel: '20260617-panel-editing-guard',
      siteCloneDecisioningBoot: 'shared-demo-contract-v2',
      bcMidrailPanelCss: '20260618-midrail-dynamic-stack',
      bcMidrailPanel: '20260618-midrail-dynamic-stack',
      bcMidrailBoot: 'shared-demo-contract-v2',
      webPush: 'shared-demo-contract-v2',
      profileGenerator: 'shared-profile-actions-v1',
      profileGeneratorCss: 'shared-demo-contract-v2',
      demoActions: 'shared-profile-actions-v2',
      demoActionsCss: 'shared-profile-actions-v1',
    },
  };

  /**
   * @typedef {object} EnvBarFeatures
   * @property {boolean} [webPush=true]
   * @property {boolean} [bc=true]
   * @property {boolean} [decisioning=true]
   */

  /**
   * @typedef {object} EnvBarConfig
   * @property {string} prefix — Demo prefix (sky, ksia, premierInn, …)
   * @property {string} [defaultSandbox] — Initial sandbox technical name
   * @property {string[]} [availableSandboxes] — Optional sandbox allowlist
   * @property {string} [orgId] — Passthrough org id (future use)
   * @property {string} [edgeConfigId] — Passthrough edge config id
   * @property {boolean} [debug=false] — Verbose console logging
   * @property {'spectrum'|'classic'} [variant='spectrum'] — Strip layout variant
   * @property {EnvBarFeatures} [features] — Feature toggles for mount attributes
   * @property {object} [decisioning] — Wiring for SiteCloneDecisioningBoot (iframeId, viewName, mountLayoutPreset, runtimeScript, …)
   * @property {string[]} [iframeIds] — Iframe ids for Tags injection (demo JS)
   * @property {string} [disclaimer] — HTML disclaimer on mount host
   * @property {string} [labCoreScript] — Optional demo lab-core script to load after env bar ready
   * @property {'shell'|'journey'|'minimal'|'compact-fnb'|'sandbox-only'} [mode='shell'] — shell = full site-clone; minimal = sandbox + profile; compact-fnb / sandbox-only = sandbox row only
   * @property {string} [basePath] — Asset root (default: directory containing this script)
   * @property {boolean} [autoInit=true] — Auto-init on DOMContentLoaded when envBarConfig is set
   * @property {string} [storagePrefix] — SiteCloneDemoEnv storage prefix override
   * @property {object} [siteCloneDemoEnv] — Merge into window.SiteCloneDemoEnv
   * @property {boolean} [settingsButtonOnly=false] — Keep configuration closed until the right-side settings button is used
   * @property {boolean} [menuButtonOnly=true] — Keep the left menu hidden except when toggled inside configuration
   * @property {string} [defaultBcStyle] — BC style default for Tags remount
   * @property {object} [envBar] — Extra passthrough to initLabDemoEnvBar → AepDemoEnvStrip
   * @property {string} [demoId] — Firestore envBarConfigs doc id (defaults to prefix)
   * @property {boolean} [localOverride=false] — When true, page envBarConfig wins over remote defaults
   * @property {boolean} [firestoreListen=true] — Poll /api/env-bar-config for remote updates
   */

  var REMOTE_CONFIG_POLL_MS = 60000;
  var remoteConfigPollTimer = null;

  /** @type {{ config: EnvBarConfig|null, versions: typeof DEFAULT_VERSIONS|null, initialized: boolean, initPromise: Promise<void>|null, prefsReadyPromise: Promise<void>|null, changeListeners: Array<Function>, tagsInjection: object|null, basePath: string }} */
  var state = {
    config: null,
    versions: null,
    initialized: false,
    initPromise: null,
    prefsReadyPromise: null,
    changeListeners: [],
    tagsInjection: null,
    basePath: '',
  };

  function log() {
    if (!state.config || !state.config.debug) return;
    var args = Array.prototype.slice.call(arguments);
    args.unshift('[envBar]');
    console.log.apply(console, args);
  }

  function labInfo(message, detail) {
    if (global.AepLabConsole) global.AepLabConsole.info('env-bar', message, detail);
  }

  function labWarn(message, detail) {
    if (global.AepLabConsole) global.AepLabConsole.warn('env-bar', message, detail);
  }

  function labError(message, detail) {
    if (global.AepLabConsole) global.AepLabConsole.error('env-bar', message, detail);
  }

  function warn() {
    var args = Array.prototype.slice.call(arguments);
    args.unshift('[envBar]');
    console.warn.apply(console, args);
  }

  /**
   * Resolve profile-viewer root from this script's src (works for nested demos).
   * @returns {string}
   */
  function detectBasePath() {
    var scripts = document.getElementsByTagName('script');
    for (var i = scripts.length - 1; i >= 0; i--) {
      var src = scripts[i].getAttribute('src') || '';
      if (src.indexOf('shared/env-bar.js') !== -1) {
        var idx = src.lastIndexOf('shared/env-bar.js');
        return src.slice(0, idx);
      }
    }
    return '';
  }

  function assetUrl(rel, cacheKey) {
    var base = state.basePath || detectBasePath();
    var q = cacheKey ? '?v=' + encodeURIComponent(cacheKey) : '';
    return base + rel + q;
  }

  function linkCss(href) {
    if (document.querySelector('link[href="' + href + '"]')) return Promise.resolve();
    return new Promise(function (resolve, reject) {
      var link = document.createElement('link');
      link.rel = 'stylesheet';
      link.href = href;
      link.onload = function () {
        resolve();
      };
      link.onerror = function () {
        reject(new Error('Failed to load CSS ' + href));
      };
      document.head.appendChild(link);
    });
  }

  function loadScript(src) {
    if (document.querySelector('script[src="' + src + '"]')) return Promise.resolve();
    return new Promise(function (resolve, reject) {
      var script = document.createElement('script');
      script.src = src;
      script.onload = function () {
        resolve();
      };
      script.onerror = function () {
        reject(new Error('Failed to load ' + src));
      };
      (document.body || document.head).appendChild(script);
    });
  }

  /**
   * Fetch version manifest; fall back to embedded defaults.
   * @returns {Promise<typeof DEFAULT_VERSIONS>}
   */
  function loadVersions() {
    if (state.versions) return Promise.resolve(state.versions);
    var url = assetUrl('shared/env-bar-versions.json', DEFAULT_VERSIONS.manifestVersion);
    return fetch(url, { cache: 'no-store' })
      .then(function (res) {
        if (!res.ok) throw new Error('HTTP ' + res.status);
        return res.json();
      })
      .then(function (json) {
        state.versions = json && json.assets ? json : DEFAULT_VERSIONS;
        if (!state.versions.moduleVersion) state.versions.moduleVersion = MODULE_VERSION;
        log('versions loaded', state.versions.manifestVersion);
        return state.versions;
      })
      .catch(function (err) {
        warn('using embedded version manifest', err && err.message ? err.message : err);
        state.versions = DEFAULT_VERSIONS;
        return state.versions;
      });
  }

  function loadPrefsScripts(versions) {
    var a = versions.assets;
    var chain = [
      assetUrl('shared/env-bar-prefs-local.js', a.prefsLocal || '20260614-env-bar-prefs'),
      assetUrl('shared/env-bar-prefs-sync.js', a.prefsSync || '20260614-env-bar-prefs'),
    ];
    return chain.reduce(function (p, src) {
      return p.then(function () {
        log('load prefs script', src);
        return loadScript(src);
      });
    }, Promise.resolve());
  }

  var PREFS_READY_CAP_MS = 1500;

  function capPromise(promise, ms) {
    return Promise.race([
      promise,
      new Promise(function (resolve) {
        global.setTimeout(function () {
          resolve(null);
        }, ms);
      }),
    ]);
  }

  function ensurePrefsReady() {
    if (state.prefsReadyPromise) return state.prefsReadyPromise;
    state.prefsReadyPromise = loadVersions().then(function (versions) {
      return loadPrefsScripts(versions).then(function () {
        if (global.AepLabEnvBarPrefsSync && global.AepLabEnvBarPrefsSync.whenReady) {
          return capPromise(global.AepLabEnvBarPrefsSync.whenReady, PREFS_READY_CAP_MS);
        }
        return null;
      });
    });
    return state.prefsReadyPromise;
  }

  /**
   * Resolve demo id for Firestore envBarConfigs/{demoId}.
   * @param {Partial<EnvBarConfig>} [cfg]
   * @returns {string}
   */
  function resolveDemoId(cfg) {
    var fromCfg = cfg && (cfg.demoId || cfg.prefix);
    if (fromCfg) return String(fromCfg).trim();
    var mount = document.querySelector('[data-demo-env-strip-mount]');
    if (mount) {
      var prefixAttr = mount.getAttribute('data-demo-env-strip-prefix');
      if (prefixAttr) return String(prefixAttr).trim();
    }
    return '';
  }

  /**
   * Merge remote Firestore defaults with page envBarConfig.
   * Remote wins by default; page wins when localOverride is true (local dev).
   * @param {object} pageConfig
   * @param {object} remoteConfig
   * @returns {EnvBarConfig}
   */
  function mergeFeatures(pageFeatures, remoteFeatures) {
    var base = { webPush: true, bc: true, decisioning: true };
    var merged = Object.assign({}, base, remoteFeatures || {});
    if (pageFeatures && typeof pageFeatures === 'object') {
      Object.keys(pageFeatures).forEach(function (key) {
        if (pageFeatures[key] !== undefined) merged[key] = pageFeatures[key];
      });
    }
    return merged;
  }

  function mergeConfigLayers(pageConfig, remoteConfig) {
    pageConfig = pageConfig && typeof pageConfig === 'object' ? pageConfig : {};
    remoteConfig = remoteConfig && typeof remoteConfig === 'object' ? remoteConfig : {};
    if (global.AepLabEnvBarPrefs && typeof global.AepLabEnvBarPrefs.stripRemoteUserFields === 'function') {
      remoteConfig = global.AepLabEnvBarPrefs.stripRemoteUserFields(remoteConfig);
    } else if (pageConfig.defaultSandbox && hasUserSandboxSelection()) {
      remoteConfig = Object.assign({}, remoteConfig);
      delete remoteConfig.defaultSandbox;
    }
    if (pageConfig.localOverride) {
      var localMerged = Object.assign({}, remoteConfig, pageConfig);
      localMerged.features = mergeFeatures(pageConfig.features, remoteConfig.features);
      if (pageConfig.decisioning || remoteConfig.decisioning) {
        localMerged.decisioning = Object.assign({}, remoteConfig.decisioning || {}, pageConfig.decisioning || {});
      }
      return localMerged;
    }
    var merged = Object.assign({}, pageConfig, remoteConfig);
    merged.features = mergeFeatures(pageConfig.features, remoteConfig.features);
    if (pageConfig.decisioning || remoteConfig.decisioning) {
      merged.decisioning = Object.assign({}, remoteConfig.decisioning || {}, pageConfig.decisioning || {});
    }
    return merged;
  }

  function hasUserSandboxSelection() {
    if (global.AepLabEnvBarPrefs && typeof global.AepLabEnvBarPrefs.hasUserSandboxPref === 'function') {
      return global.AepLabEnvBarPrefs.hasUserSandboxPref();
    }
    if (global.AepGlobalSandbox && typeof global.AepGlobalSandbox.getSelected === 'function') {
      return !!String(global.AepGlobalSandbox.getSelected() || '').trim();
    }
    try {
      return !!String(localStorage.getItem('aepGlobalSandboxName') || '').trim();
    } catch (_e) {
      return false;
    }
  }

  /**
   * @param {string} demoId
   * @returns {Promise<object|null>}
   */
  function fetchRemoteConfig(demoId) {
    if (!demoId) return Promise.resolve(null);
    var url = '/api/env-bar-config?demoId=' + encodeURIComponent(demoId);
    return fetch(url, { cache: 'no-store' })
      .then(function (res) {
        if (!res.ok) throw new Error('HTTP ' + res.status);
        return res.json();
      })
      .then(function (body) {
        if (body && body.ok && body.config && typeof body.config === 'object') return body.config;
        return null;
      })
      .catch(function (err) {
        log('remote config unavailable', demoId, err && err.message ? err.message : err);
        return null;
      });
  }

  /**
   * Fetch envBarConfigs/{demoId} via API proxy and merge into window.envBarConfig.
   * @returns {Promise<EnvBarConfig>}
   */
  function loadAndMergeRemoteConfig() {
    var page =
      global.envBarConfig && typeof global.envBarConfig === 'object' ? Object.assign({}, global.envBarConfig) : {};
    var demoId = resolveDemoId(page);
    if (!demoId) return Promise.resolve(page);
    return fetchRemoteConfig(demoId).then(function (remote) {
      if (!remote) return page;
      var merged = mergeConfigLayers(page, remote);
      global.envBarConfig = merged;
      log('remote config merged', demoId, merged.localOverride ? 'localOverride' : 'remote-defaults');
      return merged;
    });
  }

  /**
   * Poll remote config when firestoreListen is enabled (API proxy — no client Firestore SDK).
   * @param {string} demoId
   * @param {EnvBarConfig} cfg
   */
  function startRemoteConfigListen(demoId, cfg) {
    if (!demoId || cfg.firestoreListen === false) return;
    if (remoteConfigPollTimer) return;
    remoteConfigPollTimer = setInterval(function () {
      fetchRemoteConfig(demoId).then(function (remote) {
        if (!remote) return;
        var page = global.envBarConfig && typeof global.envBarConfig === 'object' ? global.envBarConfig : {};
        var merged = mergeConfigLayers(page, remote);
        var prevJson = JSON.stringify(state.config || global.envBarConfig || {});
        var nextJson = JSON.stringify(merged);
        if (prevJson === nextJson) return;
        global.envBarConfig = merged;
        if (state.config) state.config = resolveConfig();
        notifyChange({ type: 'remote-config', config: getConfig(), remote: remote });
        log('remote config updated', demoId);
      });
    }, REMOTE_CONFIG_POLL_MS);
  }

  /**
   * Merge window.envBarConfig, data attributes on mount host, and init() argument.
   * @param {Partial<EnvBarConfig>} [override]
   * @returns {EnvBarConfig}
   */
  function resolveConfig(override) {
    var fromGlobal = global.envBarConfig && typeof global.envBarConfig === 'object' ? global.envBarConfig : {};
    var merged = Object.assign({}, fromGlobal, override || {});
    if (!merged.prefix) {
      var mount = document.querySelector('[data-demo-env-strip-mount]');
      if (mount) {
        merged.prefix = mount.getAttribute('data-demo-env-strip-prefix') || merged.prefix;
        if (!merged.disclaimer) merged.disclaimer = mount.getAttribute('data-demo-env-strip-disclaimer') || '';
        var variantAttr = mount.getAttribute('data-demo-env-strip-variant');
        if (variantAttr && !merged.variant) merged.variant = variantAttr;
      }
    }
    merged.variant = 'spectrum';
    merged.legacyMode = merged.legacyMode || merged.mode || 'shell';
    if (merged.mode !== 'journey') merged.mode = 'shell';
    if (!merged.features || typeof merged.features !== 'object') {
      merged.features = {};
    }
    merged.features = Object.assign({ webPush: true, bc: true, decisioning: true }, merged.features);
    if (merged.autoInit === undefined) merged.autoInit = true;
    if (merged.basePath) state.basePath = merged.basePath;
    else if (!state.basePath) state.basePath = detectBasePath();
    return merged;
  }

  /**
   * Apply feature flags to mount host data attributes before autoMount.
   * @param {EnvBarConfig} cfg
   */
  function applyFeatureFlags(cfg) {
    if (!cfg.prefix) return;
    var mount =
      document.querySelector('[data-demo-env-strip-prefix="' + cfg.prefix + '"]') ||
      document.querySelector('[data-demo-env-strip-mount]');
    if (!mount) return;
    if (cfg.tags && cfg.tags.managed === true) document.body.setAttribute('data-lab-env-shared-page', '');
    if (cfg.disclaimer) mount.setAttribute('data-demo-env-strip-disclaimer', cfg.disclaimer);
    mount.setAttribute('data-demo-env-strip-bc-bottom', '1');
    mount.setAttribute('data-demo-env-strip-decisioning', '1');
    mount.setAttribute('data-demo-env-strip-variant', 'spectrum');
    mount.setAttribute('data-demo-env-strip-mount', 'site-clone-shell');
    mount.removeAttribute('data-demo-env-strip-hide-namespace');
    mount.removeAttribute('data-demo-env-strip-hide-generator-target');
    if (!mount.closest('.lab-env-top-anchor, .mobile-demo-shell-env-anchor, [class*="-demo-top-anchor"]')) {
      var anchor = document.createElement('div');
      anchor.className = 'lab-env-top-anchor';
      document.body.insertBefore(anchor, document.body.firstChild);
      anchor.appendChild(mount);
      mount.className = 'aep-demo-id-inner';
    }
    if (!global.SiteCloneBcPage && !document.querySelector('iframe.mod-demo-site-frame, iframe[id$="SiteFrame"]')) {
      global.SiteCloneBcPage = {
        demoKey: cfg.prefix,
        useParentDocument: true,
        injectedAnchorSelector: 'main, [role="main"], header',
      };
    }
  }

  /**
   * Load env bar CSS (bundle + optional spectrum).
   * @param {typeof DEFAULT_VERSIONS} versions
   * @param {EnvBarConfig} cfg
   */
  function isFullShellMode(cfg) {
    var mode = cfg && cfg.mode ? cfg.mode : 'shell';
    return mode === 'shell' || mode === 'journey';
  }

  function isProfileLookupMode(cfg) {
    var mode = cfg && cfg.mode ? cfg.mode : 'shell';
    return mode === 'shell' || mode === 'journey' || mode === 'minimal';
  }

  function loadStyles(versions, cfg) {
    var a = versions.assets;
    var jobs = [
      linkCss(assetUrl('shared/demo-env-bar.bundle.css', a.bundleCss)),
      linkCss(assetUrl('shared/demo-profile-generator.css', a.profileGeneratorCss)),
      linkCss(assetUrl('shared/demo-actions.css', a.demoActionsCss)),
    ];
    if (isFullShellMode(cfg)) {
      jobs.push(linkCss(assetUrl('shared/env-bar-compact.css', a.compactCss)));
    }
    if (cfg.variant === 'spectrum' && isFullShellMode(cfg)) {
      jobs.push(linkCss(assetUrl('shared/demo-env-bar-spectrum.css', a.spectrumCss)));
    }
    if (isProfileLookupMode(cfg)) {
      jobs.push(linkCss(assetUrl('shared/aep-lab-debug.css', a.aepLabDebugCss || a.aepLabDebug)));
    }
    return Promise.all(jobs);
  }

  /**
   * Load env bar script chain (delegates to existing modules — no fork).
   * @param {typeof DEFAULT_VERSIONS} versions
   * @param {EnvBarConfig} cfg
   */
  function loadScripts(versions, cfg) {
    var a = versions.assets;
    var chain = [];
    var fullShell = isFullShellMode(cfg);
    if (fullShell && cfg.variant === 'spectrum') {
      chain.push(assetUrl('shared/demo-env-strip-spectrum.js', a.demoEnvStripSpectrum));
    }
    chain.push(assetUrl('shared/demo-env-strip.js', a.demoEnvStrip));
    chain.push(assetUrl('shared/aep-lab-console.js', a.aepLabConsole || '20260720-global-lab-console'));
    chain.push(assetUrl('shared/demo-visitor-reset.js', a.visitorReset));
    chain.push(assetUrl('shared/demo-visitor-adapters.js', a.visitorReset));
    if (isProfileLookupMode(cfg)) {
      chain.push(assetUrl('shared/aep-lab-debug.js', a.aepLabDebug));
    }
    if (fullShell && cfg.variant === 'spectrum') {
      chain.push(assetUrl('shared/demo-env-bar-spectrum-sync.js', a.spectrumSync));
    }
    chain.push(assetUrl('shared/demo-env-bar-bootstrap.js', a.bootstrap));
    if (fullShell) {
      chain.push(assetUrl('demo-tags-injection.js', a.tagsInjection));
    }
    chain.push(assetUrl('aep-demo-env-bar.js', a.aepDemoEnvBar));
    chain.push(assetUrl('aep-demo-web-push.js', a.webPush));
    if (!global.AepIdentityPicker) chain.push(assetUrl('identity-picker.js', a.webPush));
    if (!global.AepDemoGeneratorTargets) chain.push(assetUrl('aep-demo-generator-targets.js', a.webPush));
    chain.push(assetUrl('shared/demo-profile-generator.js', a.profileGenerator));
    chain.push(assetUrl('shared/demo-actions.js', a.demoActions));
    if (fullShell) {
      chain.push(assetUrl('shared/env-bar-compact.js', a.compactJs));
    }

    return chain.reduce(function (p, src) {
      return p.then(function () {
        log('load script', src);
        return loadScript(src);
      }).then(function () {
        if (src.indexOf('shared/demo-visitor-adapters.js') !== -1) {
          global.AepDemoVisitorAdapters.register();
          global.AepDemoVisitorReset.init(cfg);
        }
      });
    }, Promise.resolve());
  }

  function isDecisioningFeatureEnabled(cfg) {
    return isFullShellMode(cfg);
  }

  /**
   * Load decisioning module CSS when the env strip exposes the decisioning toggle.
   * @param {typeof DEFAULT_VERSIONS} versions
   * @param {EnvBarConfig} cfg
   */
  function loadDecisioningStyles(versions, cfg) {
    if (!isFullShellMode(cfg) || !isDecisioningFeatureEnabled(cfg)) return Promise.resolve();
    var a = versions.assets;
    return Promise.all([
      linkCss(assetUrl('decisioning-profile-module/decisioning-profile-module.css', a.decisioningModuleCss)),
      linkCss(assetUrl('decisioning-profile-module/decisioning-profile-panel.css', a.decisioningPanelCss)),
    ]);
  }

  function isBcFeatureEnabled(cfg) {
    return isFullShellMode(cfg);
  }

  /**
   * Load BC mid-rail panel CSS when Brand Concierge is enabled on the env strip.
   * @param {typeof DEFAULT_VERSIONS} versions
   * @param {EnvBarConfig} cfg
   */
  function loadBcMidrailStyles(versions, cfg) {
    if (!isFullShellMode(cfg) || !isBcFeatureEnabled(cfg)) return Promise.resolve();
    var a = versions.assets;
    return linkCss(assetUrl('shared/brand-concierge-midrail-panel.css', a.bcMidrailPanelCss));
  }

  /**
   * Load decisioning runtime script chain (Sky parity). Skips files already on the page.
   * @param {typeof DEFAULT_VERSIONS} versions
   * @param {EnvBarConfig} cfg
   */
  function loadDecisioningScripts(versions, cfg) {
    if (!isFullShellMode(cfg) || !isDecisioningFeatureEnabled(cfg)) return Promise.resolve();
    var a = versions.assets;
    var chain = [
      assetUrl('profile-streaming-shared.js', a.profileStreamingShared),
      assetUrl('content-decision-surface-styles-core.js', a.contentDecisionSurfaceStylesCore),
      assetUrl('content-decision-lab-config.js', a.contentDecisionLabConfig),
      assetUrl('content-decision-edge-mounts.js', a.contentDecisionEdgeMounts),
      assetUrl('decisioning-profile-module/decisioning-edge-inject.js', a.decisioningEdgeInject),
      assetUrl((cfg.decisioning && cfg.decisioning.runtimeScript) || 'decisioning-profile-module/decisioning-profile-runtime.js', a.decisioningProfileRuntime),
      assetUrl('decisioning-profile-module/decisioning-profile-module.js', a.decisioningProfileModule),
      assetUrl('decisioning-profile-module/decisioning-surface-styles-panel.js', a.decisioningSurfaceStylesPanel),
      assetUrl('decisioning-profile-module/decisioning-profile-panel.js', a.decisioningProfilePanel),
      assetUrl('shared/site-clone-decisioning-boot.js', a.siteCloneDecisioningBoot),
    ];
    return chain.reduce(function (p, src) {
      return p.then(function () {
        log('load decisioning script', src);
        return loadScript(src);
      });
    }, Promise.resolve());
  }

  /**
   * Load BC mid-rail display-mode panel scripts.
   * @param {typeof DEFAULT_VERSIONS} versions
   * @param {EnvBarConfig} cfg
   */
  function loadBcMidrailScripts(versions, cfg) {
    if (!isFullShellMode(cfg) || !isBcFeatureEnabled(cfg)) return Promise.resolve();
    var a = versions.assets;
    var chain = [
      assetUrl('shared/brand-concierge-midrail-panel.js', a.bcMidrailPanel),
      assetUrl('shared/brand-concierge-midrail-boot.js', a.bcMidrailBoot),
    ];
    return chain.reduce(function (p, src) {
      return p.then(function () {
        if (
          src.indexOf('brand-concierge-midrail-panel.js') !== -1 &&
          document.querySelector('script[src*="brand-concierge-midrail-panel.js"]')
        ) {
          return;
        }
        if (
          src.indexOf('brand-concierge-midrail-boot.js') !== -1 &&
          document.querySelector('script[src*="brand-concierge-midrail-boot.js"]')
        ) {
          return;
        }
        log('load bc midrail script', src);
        return loadScript(src);
      });
    }, Promise.resolve());
  }

  function bootBcMidrailPanel(cfg) {
    if (!isBcFeatureEnabled(cfg)) return;
    if (global.BrandConciergeMidrailBoot && typeof global.BrandConciergeMidrailBoot.boot === 'function') {
      log('boot BrandConciergeMidrailBoot');
      global.BrandConciergeMidrailBoot.boot(cfg);
    }
  }

  /**
   * Init decisioning runtime + panel when decisioning feature is enabled (auto-detects iframe wiring).
   * @param {EnvBarConfig} cfg
   */
  function bootSiteCloneDecisioning(cfg, opts) {
    opts = opts || {};
    if (!isDecisioningFeatureEnabled(cfg)) return;
    if (global.SiteCloneDecisioningBoot && typeof global.SiteCloneDecisioningBoot.boot === 'function') {
      log('boot SiteCloneDecisioningBoot');
      global.SiteCloneDecisioningBoot.boot(cfg, opts);
    }
  }

  /**
   * Wire SiteCloneDemoEnv from prefix when not already set by demo HTML.
   * @param {EnvBarConfig} cfg
   */
  function ensureSiteCloneDemoEnv(cfg) {
    if (!cfg.prefix) return;
    if (global.SiteCloneDemoEnv && global.SiteCloneDemoEnv.storagePrefix) return;
    if (global.DemoEnvStrip && typeof global.DemoEnvStrip.siteCloneDemoEnvObject === 'function') {
      var base = global.DemoEnvStrip.siteCloneDemoEnvObject(cfg.prefix, cfg.storagePrefix);
      if (base) {
        global.SiteCloneDemoEnv = Object.assign({}, base, global.SiteCloneDemoEnv || {}, cfg.siteCloneDemoEnv || {});
      }
    } else if (cfg.siteCloneDemoEnv) {
      global.SiteCloneDemoEnv = Object.assign({}, global.SiteCloneDemoEnv || {}, cfg.siteCloneDemoEnv);
    }
  }

  function initCompactDropdown(cfg) {
    if (!isFullShellMode(cfg)) return;
    if (global.EnvBarCompact && typeof global.EnvBarCompact.init === 'function') {
      global.EnvBarCompact.init(cfg);
    }
  }

  /**
   * Initialize spectrum status sync when variant is spectrum.
   * @param {EnvBarConfig} cfg
   */
  function initSpectrumSync(cfg) {
    if (cfg.variant !== 'spectrum') return;
    if (global.DemoEnvBarSpectrumSync && typeof global.DemoEnvBarSpectrumSync.init === 'function') {
      global.DemoEnvBarSpectrumSync.init({ prefix: cfg.prefix, messageId: cfg.envBar && cfg.envBar.messageId });
    }
  }

  /**
   * Call existing bootstrap — mount strip + env bar editor.
   * @param {EnvBarConfig} cfg
   * @returns {object}
   */
  function runBootstrap(cfg) {
    if (typeof global.initLabDemoEnvBar !== 'function') {
      warn('initLabDemoEnvBar not available');
      return { stripMounted: false, envBarInited: false };
    }
    var bootOpts = {
      prefix: cfg.prefix,
      storagePrefix: cfg.storagePrefix,
      defaultBcStyle: cfg.defaultBcStyle,
      siteCloneDemoEnv: cfg.siteCloneDemoEnv,
      envBar: cfg.envBar,
      refreshSiteCloneBcEnv: isFullShellMode(cfg),
    };
    log('initLabDemoEnvBar', bootOpts);
    return global.initLabDemoEnvBar(bootOpts);
  }

  /**
   * Apply default sandbox when configured.
   * @param {EnvBarConfig} cfg
   */
  function applyDefaultSandbox(cfg) {
    var injectSnap = '';
    if (global.AepLabTagsInjectGuard && typeof global.AepLabTagsInjectGuard.getSandboxSnapshot === 'function') {
      injectSnap = String(global.AepLabTagsInjectGuard.getSandboxSnapshot() || '').trim();
    }
    if (!injectSnap) {
      try {
        var prefix = cfg && (cfg.storagePrefix || cfg.prefix) ? String(cfg.storagePrefix || cfg.prefix).trim() : '';
        if (!prefix && global.envBarConfig) {
          prefix = String(global.envBarConfig.storagePrefix || global.envBarConfig.prefix || '').trim();
        }
        if (prefix && global.sessionStorage.getItem(prefix + 'InjectInProgress') === '1') {
          injectSnap = String(global.sessionStorage.getItem(prefix + 'InjectSandboxSnapshot') || '').trim();
        }
      } catch (_inj) {}
    }
    if (injectSnap) {
      setEnvironment(injectSnap);
      return;
    }
    if (hasUserSandboxSelection()) {
      var saved =
        global.AepLabEnvBarPrefs && typeof global.AepLabEnvBarPrefs.getSelectedSandbox === 'function'
          ? global.AepLabEnvBarPrefs.getSelectedSandbox()
          : global.AepGlobalSandbox && typeof global.AepGlobalSandbox.getSelected === 'function'
            ? global.AepGlobalSandbox.getSelected()
            : '';
      if (saved) {
        setEnvironment(saved);
        return;
      }
    }
    if (!cfg.defaultSandbox) return;
    var sandbox = String(cfg.defaultSandbox).trim();
    if (!sandbox) return;
    var select = document.getElementById('sandboxSelect');
    if (select && !String(select.value || '').trim()) {
      var matched = false;
      for (var i = 0; i < select.options.length; i++) {
        if (select.options[i].value === sandbox) {
          select.selectedIndex = i;
          matched = true;
          break;
        }
      }
      if (!matched) select.value = sandbox;
    }
  }

  function notifyChange(detail) {
    state.changeListeners.forEach(function (fn) {
      try {
        fn(detail);
      } catch (e) {
        warn('onChange listener error', e);
      }
    });
    try {
      global.dispatchEvent(new CustomEvent('env-bar-change', { detail: detail }));
    } catch (_e) {}
  }

  function ensureDecisioningPrefsMounted(cfg) {
    if (!isDecisioningFeatureEnabled(cfg)) return;
    if (!global.DemoEnvStrip) return;
    if (document.getElementById('siteCloneDecisioningEnabledToggle')) return;
    var prefsHost = document.getElementById('siteCloneDecisioningPrefsMount');
    if (!prefsHost) {
      var shellHost = document.querySelector('[data-demo-env-strip-mount="site-clone-shell"]');
      if (shellHost) {
        shellHost.setAttribute('data-demo-env-strip-decisioning', '1');
        shellHost.removeAttribute('data-demo-env-strip-mounted');
        if (typeof global.DemoEnvStrip.mountSiteCloneEnvShell === 'function') {
          global.DemoEnvStrip.mountSiteCloneEnvShell({ host: shellHost });
        }
      }
    }
    if (document.getElementById('siteCloneDecisioningEnabledToggle')) return;
    if (typeof global.DemoEnvStrip.mountSiteCloneDecisioningPrefs === 'function') {
      global.DemoEnvStrip.mountSiteCloneDecisioningPrefs({ mountId: 'siteCloneDecisioningPrefsMount' });
      return;
    }
    if (typeof global.DemoEnvStrip.mountSiteCloneProfileBcPrefs === 'function') {
      var host = document.getElementById('siteCloneBcPrefsMount');
      if (host) {
        host.removeAttribute('data-demo-env-strip-mounted');
        host.setAttribute('data-demo-env-strip-decisioning', '1');
      }
      global.DemoEnvStrip.mountSiteCloneProfileBcPrefs({
        mountId: 'siteCloneBcPrefsMount',
        includeDecisioning: true,
      });
    }
  }

  function scheduleDecisioningBoot(cfg) {
    if (!isDecisioningFeatureEnabled(cfg)) return;
    bootSiteCloneDecisioning(cfg, { force: true });
    window.setTimeout(function () {
      bootSiteCloneDecisioning(cfg);
    }, 0);
    window.setTimeout(function () {
      bootSiteCloneDecisioning(cfg);
    }, 1200);
  }

  /**
   * Load site-clone-bc-env.js after strip mount (BC style hosting + datastream pickers need DOM).
   * @param {typeof DEFAULT_VERSIONS} versions
   * @param {EnvBarConfig} cfg
   */
  function loadSiteCloneBcEnv(versions, cfg) {
    if (!isFullShellMode(cfg)) return Promise.resolve();
    /* Env strip datastream + BC style pickers need site-clone-bc-env even when bc runtime is off (LinkedIn). */
    var refresh = function () {
      ensureDecisioningPrefsMounted(cfg);
      if (global.SiteCloneBcEnv && typeof global.SiteCloneBcEnv.applyForCurrentSandbox === 'function') {
        global.SiteCloneBcEnv.applyForCurrentSandbox();
        log('SiteCloneBcEnv refreshed after strip mount');
      }
    };
    if (document.querySelector('script[src*="site-clone-bc-env.js"]')) {
      return Promise.resolve().then(refresh);
    }
    var a = versions.assets;
    var src = assetUrl('site-clone-bc-env.js', a.siteCloneBcEnv || '20260612-strip-dom-defer');
    return loadScript(src).then(refresh);
  }

  /**
   * Load centre-bottom BC dock assets when the env strip exposes bc-bottom toggle.
   * @param {typeof DEFAULT_VERSIONS} versions
   * @param {EnvBarConfig} cfg
   */
  function loadBottomDockRuntime(versions, cfg) {
    if (!isFullShellMode(cfg) || (cfg.features && cfg.features.bc === false)) return Promise.resolve();
    if (!document.querySelector('[data-demo-env-strip-bc-bottom="1"]')) return Promise.resolve();
    var a = versions.assets;
    var dockCss = assetUrl(
      'brand-concierge-bottom-dock/brand-concierge-bottom-dock.css',
      a.bottomDockCss || '20260613bc-panel-compact'
    );
    var dockJs = assetUrl(
      'brand-concierge-bottom-dock/brand-concierge-bottom-dock.js',
      a.bottomDockJs || '20260613bc-typing'
    );
    var bootJs = assetUrl('shared/site-clone-bottom-dock-boot.js', a.bottomDockBoot || '20260613bc-boot');
    return linkCss(dockCss)
      .then(function () {
        return loadScript(dockJs);
      })
      .then(function () {
        if (document.querySelector('script[src*="site-clone-bottom-dock-boot.js"]')) return;
        return loadScript(bootJs);
      })
      .then(function () {
        if (global.SiteCloneBottomDockBoot && typeof global.SiteCloneBottomDockBoot.boot === 'function') {
          global.SiteCloneBottomDockBoot.boot();
        }
      });
  }

  /**
   * Load right-side Modal bar BC shell for all site-clone demos with BC enabled.
   * @param {typeof DEFAULT_VERSIONS} versions
   * @param {EnvBarConfig} cfg
   */
  function loadModalBarRuntime(versions, cfg) {
    if (!isFullShellMode(cfg) || !isBcFeatureEnabled(cfg)) return Promise.resolve();
    var a = versions.assets;
    var barCss = assetUrl(
      'brand-concierge-modal-bar/brand-concierge-modal-bar.css',
      a.modalBarCss || '20260617-modal-bar',
    );
    var barJs = assetUrl(
      'brand-concierge-modal-bar/brand-concierge-modal-bar.js',
      a.modalBarJs || '20260617-modal-bar',
    );
    var bootJs = assetUrl('shared/site-clone-modal-bar-boot.js', a.modalBarBoot || '20260617-modal-bar');
    return linkCss(barCss)
      .then(function () {
        return loadScript(barJs);
      })
      .then(function () {
        if (document.querySelector('script[src*="site-clone-modal-bar-boot.js"]')) return;
        return loadScript(bootJs);
      })
      .then(function () {
        if (global.SiteCloneModalBarBoot && typeof global.SiteCloneModalBarBoot.boot === 'function') {
          global.SiteCloneModalBarBoot.boot();
        }
      });
  }

  /**
   * Mount BC page chrome (FAB, modal, frame host) and load site-clone-bc.js when the demo
   * enables BC but omits a static script tag (e.g. aviva-target).
   * @param {typeof DEFAULT_VERSIONS} versions
   * @param {EnvBarConfig} cfg
   */
  function loadSiteCloneBcRuntime(versions, cfg) {
    if (!isFullShellMode(cfg)) return Promise.resolve();
    if (cfg.features && cfg.features.bc === false) return Promise.resolve();
    var a = versions.assets;
    var chromeSrc = assetUrl('shared/site-clone-bc-chrome.js', a.siteCloneBcChrome || '20260624-bc-chrome');
    return loadScript(chromeSrc)
      .then(function () {
        if (global.SiteCloneBcChrome && typeof global.SiteCloneBcChrome.ensure === 'function') {
          global.SiteCloneBcChrome.ensure();
        }
        if (global.SiteCloneBcChrome && typeof global.SiteCloneBcChrome.upgradeModalShell === 'function') {
          global.SiteCloneBcChrome.upgradeModalShell();
        }
        if (global.SiteCloneBc) return;
        if (document.querySelector('script[src*="site-clone-bc.js"]')) return;
        return loadScript(assetUrl('site-clone-bc.js', a.siteCloneBc || '20260624-bc-toggle-refresh'));
      })
      .then(function () {
        if (global.SiteCloneBc && typeof global.SiteCloneBc.refreshDisplayModeToggles === 'function') {
          global.SiteCloneBc.refreshDisplayModeToggles();
        }
        if (global.SiteCloneBc && typeof global.SiteCloneBc.sync === 'function') {
          return global.SiteCloneBc.sync();
        }
      })
      .then(function () {
        return loadBottomDockRuntime(versions, cfg);
      })
      .then(function () {
        return loadModalBarRuntime(versions, cfg);
      });
  }

  /**
   * @param {EnvBarConfig} cfg
   */
  function loadLabCoreIfConfigured(cfg) {
    if (!cfg.labCoreScript) return Promise.resolve();
    var rel = String(cfg.labCoreScript);
    var src =
      rel.indexOf('?') !== -1
        ? (state.basePath || '') + rel
        : assetUrl(rel, state.versions ? state.versions.manifestVersion : DEFAULT_VERSIONS.manifestVersion);
    log('load labCoreScript', src);
    return loadScript(src);
  }

  /**
   * Legacy brand-scraper shells shipped before labCoreScript — load Tags injection wiring.
   * @param {EnvBarConfig} cfg
   */
  function loadBrandScraperLabCoreFallback(cfg) {
    if (!isFullShellMode(cfg)) return Promise.resolve();
    if (cfg.labCoreScript) return Promise.resolve();
    if (state.tagsInjection) return Promise.resolve();
    if (global.__brandScraperLabCoreRan) return Promise.resolve();
    var mount = document.querySelector('[data-demo-env-strip-mount="site-clone-shell"]');
    if (!mount) return Promise.resolve();
    var disclaimer = String(mount.getAttribute('data-demo-env-strip-disclaimer') || '');
    if (disclaimer.indexOf('Brand scrape demo') === -1) return Promise.resolve();
    log('load brand scraper lab core (legacy shell fallback)');
    return loadScript((state.basePath || '') + 'brand-scraper-site-clone-lab-core.js?v=20260629-tags-inject');
  }

  /**
   * Initialize env bar: load manifest, CSS, scripts, mount strip, bootstrap env editor.
   * Demo-specific DemoTagsInjection.init remains in per-demo lab-core JS.
   *
   * @param {Partial<EnvBarConfig>} [userConfig]
   * @returns {Promise<{ stripMounted: boolean, envBarInited: boolean, config: EnvBarConfig }>}
   */
  function init(userConfig) {
    if (state.initPromise && !userConfig) return state.initPromise;

    labInfo('loader init start', {
      demoPrefix: userConfig && userConfig.prefix,
      hasMount: !!document.querySelector('[data-demo-env-strip-mount]'),
    });

    state.initPromise = ensurePrefsReady()
      .then(function () {
        return loadAndMergeRemoteConfig();
      })
      .then(function (mergedCfg) {
        startRemoteConfigListen(resolveDemoId(mergedCfg), mergedCfg);
        return loadVersions();
      })
      .then(function (versions) {
        state.config = resolveConfig(userConfig);
        if (!state.config.prefix) {
          labError('loader init failed — missing demo prefix', {
            hasMount: !!document.querySelector('[data-demo-env-strip-mount]'),
          });
          throw new Error('envBar.init requires config.prefix (or data-demo-env-strip-prefix on mount host)');
        }
        labInfo('config loaded', {
          demoPrefix: state.config.prefix,
          variant: state.config.variant,
          mode: state.config.mode,
        });
        applyFeatureFlags(state.config);
        ensureSiteCloneDemoEnv(state.config);
        return loadStyles(versions, state.config)
          .then(function () {
            return loadDecisioningStyles(versions, state.config);
          })
          .then(function () {
            return loadBcMidrailStyles(versions, state.config);
          })
          .then(function () {
            return loadScripts(versions, state.config);
          })
          .then(function () {
            return loadDecisioningScripts(versions, state.config);
          });
      })
      .then(function () {
        var result = runBootstrap(state.config);
        ensureDecisioningPrefsMounted(state.config);
        scheduleDecisioningBoot(state.config);
        return loadSiteCloneBcEnv(state.versions, state.config).then(function () {
          return loadSiteCloneBcRuntime(state.versions, state.config);
        }).then(function () {
          return loadBcMidrailScripts(state.versions, state.config);
        }).then(function () {
          bootBcMidrailPanel(state.config);
          return result;
        });
      })
      .then(function (result) {
        initSpectrumSync(state.config);
        initCompactDropdown(state.config);
        mountVisitorResetControls();
        initCommonActions(state.config);
        applyDefaultSandbox(state.config);
        state.initialized = true;
        notifyChange({ type: 'init', config: getConfig(), bootstrap: result });
        log('initialized', result);
        labInfo('loader init complete', {
          demoPrefix: state.config.prefix,
          stripMounted: !!(result && result.stripMounted),
          envBarInited: !!(result && result.envBarInited),
        });
        return loadLabCoreIfConfigured(state.config).then(function () {
          return loadBrandScraperLabCoreFallback(state.config);
        }).then(function () {
          return Object.assign({ config: getConfig() }, result);
        });
      })
      .catch(function (err) {
        state.initPromise = null;
        warn('init failed', err);
        labError('loader init failed', { message: err && err.message ? err.message : String(err) });
        throw err;
      });

    return state.initPromise;
  }

  /**
   * Switch active AEP sandbox. Updates global sandbox + select; reapplies Tags state when available.
   *
   * @param {string} sandbox — Technical sandbox name
   * @returns {boolean}
   */
  function setEnvironment(sandbox) {
    var name = String(sandbox || '').trim();
    if (!name) return false;
    log('setEnvironment', name);

    var current =
      global.AepGlobalSandbox && typeof global.AepGlobalSandbox.getSandboxName === 'function'
        ? String(global.AepGlobalSandbox.getSandboxName() || '').trim()
        : '';
    var sandboxChanged = current !== name;

    if (sandboxChanged) {
      if (global.AepGlobalSandbox && typeof global.AepGlobalSandbox.setSelected === 'function') {
        global.AepGlobalSandbox.setSelected(name, { source: 'user' });
      } else if (global.AepLabEnvBarPrefs && typeof global.AepLabEnvBarPrefs.setSelectedSandbox === 'function') {
        global.AepLabEnvBarPrefs.setSelectedSandbox(name, { explicit: true });
      }
    }

    var select = document.getElementById('sandboxSelect');
    if (select) {
      var matched = false;
      for (var i = 0; i < select.options.length; i++) {
        if (select.options[i].value === name || select.options[i].textContent === name) {
          select.selectedIndex = i;
          matched = true;
          break;
        }
      }
      if (!matched) select.value = name;
      if (sandboxChanged && String(select.value || '').trim() === name) {
        try {
          select.dispatchEvent(new Event('change', { bubbles: true }));
        } catch (_e) {}
      }
    }

    if (state.tagsInjection && typeof state.tagsInjection.applySandboxConfigState === 'function') {
      state.tagsInjection.applySandboxConfigState();
    } else if (global.__envBarTagsInjection && typeof global.__envBarTagsInjection.applySandboxConfigState === 'function') {
      global.__envBarTagsInjection.applySandboxConfigState();
    }

    if (global.SiteCloneBcEnv && typeof global.SiteCloneBcEnv.applyForCurrentSandbox === 'function') {
      global.SiteCloneBcEnv.applyForCurrentSandbox({ force: sandboxChanged });
    }

    notifyChange({ type: 'sandbox', sandbox: name, config: getConfig() });
    return true;
  }

  /**
   * Trigger Web SDK / Tags reinject via existing inject button flow (reload-based).
   * Does not duplicate injection logic — delegates to demo-tags-injection.js.
   *
   * @returns {boolean}
   */
  function reloadSDK() {
    var prefix = state.config && state.config.prefix ? state.config.prefix : '';
    var btnId = prefix ? prefix + 'InjectSdkBtn' : 'injectSdkBtn';
    var btn = document.getElementById(btnId);
    if (btn && !btn.disabled) {
      log('reloadSDK via click', btnId);
      btn.click();
      notifyChange({ type: 'sdk-reload', method: 'inject-button', config: getConfig() });
      return true;
    }
    warn('reloadSDK: inject button not found or disabled', btnId);
    return false;
  }

  /**
   * @returns {EnvBarConfig|null}
   */
  function getConfig() {
    return state.config ? Object.assign({}, state.config) : null;
  }

  /**
   * Register Tags injection instance from demo lab-core (for setEnvironment / reloadSDK).
   * @param {object} instance — Return value of DemoTagsInjection.init()
   */
  function registerTagsInjection(instance) {
    state.tagsInjection = instance || null;
    global.__envBarTagsInjection = instance || null;
  }

  var commonActions = {};
  var refreshCommonActions = function () {};

  function registerActions(actions) {
    ['registerWebPush', 'getWebPushAvailability'].forEach(function (name) {
      if (actions && typeof actions[name] === 'function') commonActions[name] = actions[name];
    });
    refreshCommonActions();
  }

  function createCommonWebPushGuard() {
    var drawer = global.DemoProfileDrawer || global.AepProfileDrawer;
    var context = drawer && typeof drawer.getCurrentProfileContext === 'function'
      ? drawer.getCurrentProfileContext() : null;
    if (!context || context.testProfile !== true || !context.ecid) {
      throw new Error('Load a test profile for this visitor before registering notifications.');
    }
    function assertCurrentContext() {
      var current = drawer.getCurrentProfileContext();
      var sandbox = global.AepGlobalSandbox && global.AepGlobalSandbox.getSandboxName();
      if (!current || current.testProfile !== true || current.ecid !== context.ecid ||
          current.sandbox !== context.sandbox || (sandbox && context.sandbox !== sandbox)) {
        throw new Error('The selected profile or sandbox changed. Load the current visitor again.');
      }
    }
    assertCurrentContext();
    return async function (alloy) {
      assertCurrentContext();
      var identity = await alloy('getIdentity');
      assertCurrentContext();
      if (!identity || !identity.identity || identity.identity.ECID !== context.ecid) {
        throw new Error('The loaded profile does not match the current SDK visitor. Create or load this visitor first.');
      }
    };
  }

  async function registerCommonWebPush(cfg) {
    var beforeSend = createCommonWebPushGuard();
    if (!global.AepDemoWebPush || typeof global.alloy !== 'function') {
      throw new Error('Inject a Tags environment with Web SDK pushNotifications configured first.');
    }
    if (!global.Notification || !global.navigator.serviceWorker) {
      throw new Error('This browser does not support web push.');
    }
    if (global.Notification.permission === 'denied') {
      throw new Error('Notifications are blocked. Allow them in browser site settings before retrying.');
    }
    return global.AepDemoWebPush.promptAndSubscribe({
      storagePrefix: cfg.prefix,
      beforeSend: beforeSend,
    });
  }

  function initCommonActions(cfg) {
    if (global.DemoActions && typeof global.DemoActions.init === 'function') {
      global.DemoActions.init({ prefix: cfg.prefix });
    }
    if ((cfg.tags && cfg.tags.managed === true) ||
        ['compact-fnb', 'sandbox-only', 'minimal'].indexOf(cfg.legacyMode) !== -1) {
      initSharedTags(cfg);
    }
    if (global.DemoProfileGenerator) {
      global.DemoProfileGenerator.init({
        prefix: cfg.prefix,
        actionContainer: document.getElementById('aepDemoProfileActions'),
      });
    }

    function initSharedTags(cfg) {
      if (state.tagsInjection || !global.DemoTagsInjection) return;
      var prefix = cfg.prefix;
      var targets = [];
      var target = document.getElementById('generatorTarget');
      function setMessage(message) {
        var element = document.getElementById(prefix + 'Message');
        if (element) {
          element.textContent = message;
          element.hidden = !message;
        }
      }
      if (target && global.AepDemoGeneratorTargets) {
        global.AepDemoGeneratorTargets.bindGeneratorTargetLifecycle(function () {
          targets = [];
          var sandbox = global.AepDemoGeneratorTargets.getSandboxName();
          return global.AepDemoGeneratorTargets.loadGeneratorTargetsIntoSelect(target, {}).then(function (loaded) {
            if (sandbox === global.AepDemoGeneratorTargets.getSandboxName()) targets = loaded;
          }).catch(function (error) {
            setMessage('Event targets could not be loaded: ' + error.message);
            labError('event target loading failed', { message: error.message });
          });
        });
      }
      registerTagsInjection(global.DemoTagsInjection.init({
        storagePrefix: cfg.tags && cfg.tags.storagePrefix || prefix + 'Demo',
        labEnvPrefix: prefix,
        identityEventType: 'demo.identity.stitch',
        messageSetter: setMessage,
        infoEcidId: 'infoEcid',
        tagsCompanyId: prefix + 'TagsCompany',
        tagsPropertyInputId: prefix + 'TagsProperty',
        tagsPropertyListId: prefix + 'TagsPropertyList',
        tagsEnvironmentId: prefix + 'TagsEnvironment',
        injectButtonId: prefix + 'InjectSdkBtn',
        selectedScriptId: prefix + 'SelectedScript',
        configFieldsId: prefix + 'SdkConfigFields',
        configSummaryId: prefix + 'SdkConfigSummary',
        configSummaryTextId: prefix + 'SdkConfigSummaryText',
        changeConfigButtonId: prefix + 'ChangeSdkConfigBtn',
        hideTagsCompanyUi: true,
        getEmail: function () {
          if (global.AepIdentityPicker.getNamespace('customerEmail') === 'email') {
            return global.AepIdentityPicker.getIdentifier('customerEmail');
          }
          var context = global.AepProfileDrawer && global.AepProfileDrawer.getCurrentProfileContext();
          return context && context.email || '';
        },
        getSelectedGeneratorTarget: function () {
          return target && targets.find(function (item) { return item.id === target.value; }) || null;
        },
        iframeIds: cfg.iframeIds || [],
        webPush: {
          enabled: true,
          subscribeAfterInject: function () {
            var toggle = document.getElementById(prefix + 'WebPushOnInjectToggle');
            return !!(toggle && toggle.checked);
          },
          requestPermissionOnInject: false,
        },
      }));
    }
    if (global.AepIdentityPicker) {
      var mount = document.querySelector('[data-demo-env-strip-mount="site-clone-shell"]');
      global.AepIdentityPicker.init('customerEmail',
        (mount && mount.getAttribute('data-demo-env-strip-ns-id')) || cfg.prefix + 'Ns');
    }
    var button = document.getElementById('aepDemoRegisterPushBtn');
    if (!button || button.dataset.commonActionBound === '1') return;
    button.dataset.commonActionBound = '1';
    var status = document.getElementById('aepDemoWebPushStatus');
    var registrationPending = false;
    var permissionBlocked = false;
    function refreshPushPermission() {
      var denied = global.Notification && global.Notification.permission === 'denied';
      var availability = commonActions.getWebPushAvailability
        ? commonActions.getWebPushAvailability() : { enabled: true };
      button.disabled = registrationPending || !!denied || availability.enabled !== true;
      if (!registrationPending && (denied || permissionBlocked)) {
        status.textContent = denied
          ? 'Notifications are blocked in this browser. Allow them in site settings before retrying.'
          : 'Notification permission changed. Register again for the selected visitor.';
      } else if (!registrationPending && availability.enabled !== true) {
        status.textContent = availability.reason || 'Notification registration prerequisites are not ready.';
      }
      permissionBlocked = !!denied;
    }
    refreshCommonActions = refreshPushPermission;
    global.addEventListener('focus', refreshPushPermission);
    refreshPushPermission();
    button.addEventListener('click', async function () {
      if (registrationPending || button.disabled) return;
      registrationPending = true;
      button.disabled = true;
      status.textContent = 'Checking notification registration prerequisites...';
      try {
        var result = await (commonActions.registerWebPush
          ? commonActions.registerWebPush() : registerCommonWebPush(cfg));
        if (result === false) {
          throw new Error('Registration did not complete. Check notification permission, Tags push configuration and the selected visitor.');
        }
        status.textContent = result === true
          ? 'The SDK accepted the push subscription. Notification delivery is not verified.'
          : 'Registration request finished. Check the demo diagnostics for its result; delivery is not verified.';
      } catch (error) {
        status.textContent = error && error.message ? error.message : String(error);
        labError('notification registration failed', { message: status.textContent });
      } finally {
        registrationPending = false;
        refreshPushPermission();
      }
    });
  }

  function resetVisitor() {
    if (!global.AepDemoVisitorReset) return Promise.reject(new Error('Visitor reset is not loaded.'));
    return global.AepDemoVisitorReset.reset();
  }

  function mountVisitorResetControls() {
    var host = document.querySelector('.lab-env-toolbar__actions') ||
      document.querySelector('.mod-demo-profile-actions') ||
      document.querySelector('[data-demo-env-strip-mount]');
    if (!host || document.getElementById('aepLabNewVisitorBtn')) return;
    var button = document.createElement('button');
    button.id = 'aepLabNewVisitorBtn';
    button.type = 'button';
    button.className = 'aep-lab-new-visitor-btn';
    button.textContent = 'New visitor';
    button.title = 'Reset browser identity and reload with a verified new ECID. Existing AEP profiles are kept.';
    function reportFailure(error) {
      labError('visitor reset failed', { code: error.code || 'VISITOR_RESET_FAILED' });
      status.hidden = false;
      text.textContent = error.message;
    }
    function startReset() {
      button.disabled = true;
      resetVisitor().catch(reportFailure).finally(update);
    }
    button.addEventListener('click', startReset);
    host.insertBefore(button, host.firstChild);
    var status = document.createElement('div');
    status.id = 'aepLabVisitorResetStatus';
    status.className = 'aep-lab-visitor-reset-status';
    status.setAttribute('role', 'status');
    status.setAttribute('aria-live', 'polite');
    status.hidden = true;
    var text = document.createElement('span');
    var verify = document.createElement('button');
    verify.id = 'aepLabRetryVisitorVerification';
    verify.type = 'button';
    verify.className = 'aep-lab-new-visitor-btn';
    verify.textContent = 'Retry verification';
    verify.title = 'Read the live SDK identity again against the original reset. Does not create a profile or send events.';
    verify.addEventListener('click', function () {
      global.AepDemoVisitorReset.retryVerification().catch(reportFailure).finally(update);
    });
    var retryReset = document.createElement('button');
    retryReset.id = 'aepLabRetryVisitorReset';
    retryReset.type = 'button';
    retryReset.className = 'aep-lab-new-visitor-btn';
    retryReset.textContent = 'Retry reset';
    retryReset.addEventListener('click', startReset);
    var reload = document.createElement('button');
    reload.type = 'button';
    reload.className = 'aep-lab-new-visitor-btn';
    reload.textContent = 'Reload demo';
    reload.addEventListener('click', function () { global.location.reload(); });
    status.append(text, verify, retryReset, reload);
    document.body.appendChild(status);
    function update(detail) {
      detail = detail || (typeof global.AepDemoVisitorReset.getState === 'function' ? global.AepDemoVisitorReset.getState() : null);
      var blocked = global.AepDemoVisitorReset.isBlocked();
      document.documentElement.toggleAttribute('data-aep-visitor-blocked', blocked);
      document.querySelectorAll('iframe').forEach(function (frame) {
        if (blocked && !frame.hasAttribute('inert')) {
          frame.setAttribute('data-aep-visitor-reset-inert', '');
          frame.setAttribute('inert', '');
        } else if (!blocked && frame.hasAttribute('data-aep-visitor-reset-inert')) {
          frame.removeAttribute('inert');
          frame.removeAttribute('data-aep-visitor-reset-inert');
        }
      });
      status.hidden = !blocked;
      text.textContent = detail && detail.message || 'Visitor identity is being reset. Demo interactions are paused.';
      reload.hidden = !blocked || global.AepDemoVisitorReset.isPending();
      verify.hidden = typeof global.AepDemoVisitorReset.canRetryVerification !== 'function' ||
        typeof global.AepDemoVisitorReset.retryVerification !== 'function' ||
        !global.AepDemoVisitorReset.canRetryVerification();
      retryReset.hidden = !blocked || global.AepDemoVisitorReset.isPending();
      retryReset.disabled = typeof global.AepDemoVisitorReset.canReset === 'function' &&
        !global.AepDemoVisitorReset.canReset();
      retryReset.title = (typeof global.AepDemoVisitorReset.availability === 'function' &&
        global.AepDemoVisitorReset.availability().reason) || button.title;
      button.textContent = global.AepDemoVisitorReset.isPending() ? 'Resetting...' : 'New visitor';
      button.disabled = global.AepDemoVisitorReset.isPending();
      var drawerButton = document.getElementById('profileDrawerResetEcid');
      if (drawerButton) drawerButton.disabled = global.AepDemoVisitorReset.isPending();
    }
    global.addEventListener('aep-demo-visitor-reset-state', function (event) { update(event.detail); });
    global.addEventListener('aep-demo-visitor-invalidated', function () {
      update({ message: 'Visitor identity changed in another demo tab. Reload this demo before continuing.' });
    });
    global.addEventListener('aep-demo-visitor-reset-complete', function () { update(); });
    function pauseVisitorInteraction(event) {
      if (!global.AepDemoVisitorReset.isBlocked()) return;
      var target = event.target;
      if (target.closest && target.closest('#aepLabVisitorResetStatus, #aepLabNewVisitorBtn, #profileDrawerResetEcid, #aepLabEnvOverlayPanel, .lab-env-toolbar')) return;
      event.preventDefault();
      event.stopImmediatePropagation();
    }
    document.addEventListener('click', pauseVisitorInteraction, true);
    document.addEventListener('submit', pauseVisitorInteraction, true);
    update();
    global.dispatchEvent(new CustomEvent('aep-demo-visitor-reset-ready'));
  }

  /**
   * Subscribe to env bar changes (init, sandbox switch, sdk reload).
   * @param {function(object): void} callback
   * @returns {function(): void} unsubscribe
   */
  function onChange(callback) {
    if (typeof callback !== 'function') return function () {};
    state.changeListeners.push(callback);
    return function () {
      var idx = state.changeListeners.indexOf(callback);
      if (idx >= 0) state.changeListeners.splice(idx, 1);
    };
  }

  function openEnvOverlay(opts) {
    if (global.EnvBarCompact && typeof global.EnvBarCompact.openOverlay === 'function') {
      return global.EnvBarCompact.openOverlay(opts);
    }
    try {
      global.dispatchEvent(new CustomEvent('aep-demo-env-overlay-open', { detail: opts || {} }));
      return true;
    } catch (_e) {
      return false;
    }
  }

  function closeEnvOverlay(opts) {
    if (global.EnvBarCompact && typeof global.EnvBarCompact.closeOverlay === 'function') {
      return global.EnvBarCompact.closeOverlay(opts);
    }
    return false;
  }

  function dockEnvBar() {
    if (global.EnvBarCompact && typeof global.EnvBarCompact.dock === 'function') {
      return global.EnvBarCompact.dock();
    }
    return false;
  }

  function undockEnvBar() {
    if (global.EnvBarCompact && typeof global.EnvBarCompact.undock === 'function') {
      return global.EnvBarCompact.undock();
    }
    return false;
  }

  function toggleDockEnvBar() {
    if (global.EnvBarCompact && typeof global.EnvBarCompact.toggleDock === 'function') {
      return global.EnvBarCompact.toggleDock();
    }
    return false;
  }

  function isEnvBarDocked() {
    if (global.EnvBarCompact && typeof global.EnvBarCompact.isDocked === 'function') {
      return global.EnvBarCompact.isDocked();
    }
    return false;
  }

  function whenPrefsReady() {
    return ensurePrefsReady();
  }

  /**
   * Resolves when env bar init completes (strip mounted, Tags stack loaded, bootstrap done).
   * Kicks off init when demo lab-core runs before DOMContentLoaded autoInit (Tags boot race).
   * @returns {Promise<void>}
   */
  function ready() {
    if (state.initialized) return Promise.resolve();
    if (state.initPromise) return state.initPromise;
    return init();
  }

  function scheduleAutoInit() {
    var cfg = resolveConfig();
    if (cfg.autoInit === false) return;
    if (!cfg.prefix && !document.querySelector('[data-demo-env-strip-mount]')) return;

    function run() {
      if (state.initialized || state.initPromise) return;
      init().catch(function (e) {
        warn('autoInit failed', e);
      });
    }

    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', run);
    } else {
      run();
    }
  }

  global.envBar = {
    VERSION: MODULE_VERSION,
    MANIFEST_VERSION: DEFAULT_VERSIONS.manifestVersion,
    init: init,
    ready: ready,
    whenPrefsReady: whenPrefsReady,
    setEnvironment: setEnvironment,
    reloadSDK: reloadSDK,
    resetVisitor: resetVisitor,
    getConfig: getConfig,
    onChange: onChange,
    registerTagsInjection: registerTagsInjection,
    registerActions: registerActions,
    refreshActions: function () { refreshCommonActions(); },
    guardWebPushSubscription: function (alloy) {
      return createCommonWebPushGuard()(alloy);
    },
    openOverlay: openEnvOverlay,
    closeOverlay: closeEnvOverlay,
    dock: dockEnvBar,
    undock: undockEnvBar,
    toggleDock: toggleDockEnvBar,
    isDocked: isEnvBarDocked,
  };

  scheduleAutoInit();

  global.addEventListener('pageshow', function (ev) {
    if (!ev || !ev.persisted) return;
    labWarn('bfcache restore — re-initializing env bar', {
      demoPrefix: state.config && state.config.prefix,
    });
    state.initialized = false;
    state.initPromise = null;
    init().catch(function (e) {
      warn('bfcache re-init failed', e);
    });
  });
})(typeof window !== 'undefined' ? window : globalThis);
