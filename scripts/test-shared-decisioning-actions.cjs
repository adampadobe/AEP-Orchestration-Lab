const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');

test('common Decisioning editor uses explicit enablement and the registered Run action only', async () => {
  let enabled = false, moduleOptions, runtimeCalls = 0, customCalls = 0, runtimeOptions;
  const window = {
    addEventListener() {},
    AepGlobalSandbox: { getSandboxName: () => 'fixture-sandbox' },
    DecisioningProfileRuntime: {
      init(options) { runtimeOptions = options; return { async runContentDecision() { runtimeCalls++; return { propositions: [] }; } }; },
      refreshEnabledState() {},
    },
    DecisioningProfilePanel: {
      init(options) { moduleOptions = options.moduleOptions; return {}; },
    },
  };
  const document = {
    getElementById(id) {
      return id === 'siteCloneDecisioningEnabledToggle' ? { checked: enabled } : null;
    },
    querySelector() { return null; },
  };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'web', 'profile-viewer',
    'shared', 'site-clone-decisioning-boot.js'), 'utf8'), { window, document });
  const boot = window.SiteCloneDecisioningBoot;
  const result = boot.boot({ prefix: 'fixture', features: { decisioning: false },
    decisioning: { autoRunDecisioning: false } });
  assert.ok(result.panelHandle, 'Feature defaults do not hide shared editor support');
  assert.equal(runtimeOptions.enabled(), false);
  assert.throws(() => moduleOptions.onRunContentDecision(), /Enable Decisioning/);
  enabled = true;
  await moduleOptions.onRunContentDecision();
  assert.equal(runtimeCalls, 1);
  boot.setRunAction(async () => { customCalls++; return { propositions: [{ id: 'featured' }] }; });
  assert.equal(customCalls, 0, 'Registering a handler neither evaluates nor applies');
  await moduleOptions.onRunContentDecision();
  assert.equal(customCalls, 1);
  assert.equal(runtimeCalls, 1, 'An explicit adapter replaces rather than duplicates the default request');
  enabled = false;
  assert.throws(() => moduleOptions.onRunContentDecision(), /Enable Decisioning/);
  assert.equal(customCalls, 1);
});
