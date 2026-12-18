'use strict';

const { RECIPE_REGISTRY, digest } = require('./demoRecipeContract');

const FRESH_MS = 5 * 60 * 1000;
const LEVELS = ['saved-configuration', 'resource-relationships', 'browser-sdk', 'runtime-acceptance'];
const HANDOFFS = Object.freeze({
  profile: 'Review Profile infrastructure in Profile generation. Existing schema/dataset/Profile adapters require their own explicit scoped review; HTTP Flow Service connections remain a manual handoff.',
  event: 'Review Event tool schema/dataset and Profile enablement. Datastream creation or remapping requires a separately reviewed adapter and live authorization.',
  tags: 'Select an authorized existing Tags environment. Verify the published library, actual browser SDK configuration and automatic rules; property/build/publish automation is not enabled here.',
  placements: 'Use existing exact channel/campaign IDs or create draft resources below. Complete surface, content, audience and publish review in AJO; an empty code package is not a usable experience.',
  decisioning: 'Review exact DPS entities, collection/ranking relationships, campaign policy and returned content. Catalog creation is separate from campaign authoring and publication.',
  loyalty: 'Review namespace, challenge/task/event schema, currency/SKU rules and lifecycle in AJO Loyalty. Draft challenge creation, duplication and activation need separate adapter acceptance.',
});
function createDemoReadinessService({ inspect, now = Date.now }) {
  async function check(scope, instance) {
    const observedMs = now();
    const observedAt = new Date(observedMs).toISOString();
    const recipe = RECIPE_REGISTRY[instance.presentation.recipeId];
    const capabilities = [];
    for (const name of [...recipe.required, ...recipe.optional]) {
      const required = recipe.required.includes(name);
      const binding = instance.bindings[name];
      let resource;
      if (!binding || (Array.isArray(binding) && !binding.length)) {
        resource = { status: required ? 'missing' : 'not-applicable', detail: 'No saved binding.', coverage: 'saved-configuration-only' };
      } else {
        try {
          resource = await inspect(name, binding, { scope, instance });
          if (!resource || !['ready', 'missing', 'misconfigured', 'permission-denied', 'unsupported', 'unknown', 'not-applicable'].includes(resource.status)) {
            throw new Error('Inspector returned an invalid evidence result.');
          }
        } catch (error) {
          const status = Number(error.platformStatus || error.status);
          resource = { status: status === 401 || status === 403 ? 'permission-denied' : 'unknown',
            detail: 'Resource inspection failed; this is not evidence of absence.', platformStatus: status || null, coverage: 'incomplete' };
        }
      }
      capabilities.push({ name, required, severity: required ? 'blocker' : 'info', ...resource,
        evidenceLevel: LEVELS[1], observedAt, references: binding || null,
        remediation: HANDOFFS[name], blockedDependents: name === 'profile' ? ['runtime-acceptance'] : required ? ['demo-ready'] : [] });
    }
    // Neither client assertions nor saved IDs are promoted to observed browser/runtime proof.
    capabilities.push({ name: 'browser-sdk', required: true, severity: 'blocker', status: 'unknown',
      evidenceLevel: LEVELS[2], observedAt, coverage: 'not-observed-server-side', references: null,
      blockedDependents: ['runtime-acceptance'],
      detail: 'Check the loaded library, datastream, mounts, identity/ECID, consent and duplicate automatic requests in the active browser. No SDK call was made.',
      remediation: 'Use the shared runtime diagnostics in the actual page; do not call Edge or request permission as part of Check setup.' });
    capabilities.push({ name: 'runtime-acceptance', required: true, severity: 'blocker', status: 'unknown',
      evidenceLevel: LEVELS[3], observedAt, coverage: 'not-executed', references: null, blockedDependents: [],
      detail: 'No profile/event/enrollment/decision was requested by this check.',
      remediation: recipe.runtimeAcceptance });
    const statuses = capabilities.filter((entry) => entry.required).map((entry) => entry.status);
    const status = ['permission-denied', 'misconfigured', 'missing', 'unsupported', 'unknown'].find((value) => statuses.includes(value)) || 'ready';
    return { status, ready: status === 'ready', metadataReady: capabilities.filter((entry) => entry.evidenceLevel === LEVELS[1] && entry.required).every((entry) => entry.status === 'ready'),
      recipeId: recipe.id, contractVersion: 1, instanceId: instance.instanceId, revision: instance.revision,
      contextFingerprint: digest({ scope, instance: instance.fingerprint }), bindingFingerprint: instance.fingerprint,
      observedAt, expiresAt: new Date(observedMs + FRESH_MS).toISOString(), capabilities,
      coverage: { mode: 'bound-exact-ids-only', inventory: 'not-scanned', browser: 'unobserved', runtime: 'unexecuted' },
      warning: 'Metadata checks do not prove a working or published experience. Recheck after any scope, binding or resource change.' };
  }
  return { check };
}

module.exports = { createDemoReadinessService, FRESH_MS, HANDOFFS };
