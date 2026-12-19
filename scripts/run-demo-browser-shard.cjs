#!/usr/bin/env node
'use strict';

const { spawnSync } = require('node:child_process');

const shards = {
  core: [
    ['npm', ['run', 'test:lab-navigation-browser']],
    ['npm', ['run', 'test:sidebar-account-theme']],
    ['npm', ['run', 'test:demo-setup-browser']],
    ['npm', ['run', 'test:demo-workspace-e2e']],
    ['npm', ['run', 'test:demo-env-bar']],
    [process.execPath, ['--test', 'scripts/test-sandbox-selector-browser.cjs']],
    [process.execPath, ['scripts/test-home-new-polish.cjs']],
    [process.execPath, ['scripts/test-home-release-summary-browser.cjs']],
    [process.execPath, ['--test', 'scripts/test-lab-auth-fetch-browser.cjs']],
    [process.execPath, ['scripts/test-home-onboarding-workflows.cjs']],
  ],
  journeys: [
    ['npm', ['run', 'test:demo-recipes-browser']],
    [process.execPath, ['scripts/test-my-data-flows-browser.cjs']],
    [process.execPath, ['scripts/test-image-hosting-browser.cjs']],
    ['npm', ['run', 'test:riyadh-air']],
    [process.execPath, ['scripts/test-cp-decisioning-browser.cjs']],
    [process.execPath, ['scripts/test-profile-drawer-identifiers-browser.cjs']],
    [process.execPath, ['scripts/test-profile-drawer-lifecycle-browser.cjs']],
  ],
  loyalty: [
    [process.execPath, ['--test', 'scripts/test-demo-actions-browser.cjs',
      'scripts/test-loyalty-header.cjs', 'scripts/test-loyalty-decisioning-browser.cjs', 'scripts/test-shared-decisioning-actions.cjs']],
    [process.execPath, ['scripts/test-demo-profile-generator-browser.cjs']],
    ['npm', ['run', 'test:lloyds-loyalty']],
    ['npm', ['run', 'test:jet2-loyalty']],
    ['npm', ['run', 'test:loyalty-spend-presentation']],
    ['npm', ['run', 'test:vuse-italia']],
  ],
};

const shardName = process.argv[2];
if (!Object.hasOwn(shards, shardName)) {
  console.error(`Usage: node scripts/run-demo-browser-shard.cjs <${Object.keys(shards).join('|')}>`);
  process.exit(2);
}

for (const [command, args] of shards[shardName]) {
  console.log(`\n==> ${command} ${args.join(' ')}`);
  const result = spawnSync(command, args, { stdio: 'inherit', env: process.env });
  if (result.error) {
    console.error(result.error.message);
    process.exit(1);
  }
  if (result.signal) {
    console.error(`Process terminated by ${result.signal}.`);
    process.exit(1);
  }
  if (result.status !== 0) process.exit(result.status ?? 1);
}
