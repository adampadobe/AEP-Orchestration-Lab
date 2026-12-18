'use strict';

const { resolveGenerationPrefsPrincipal } = require('./labGenerationPrefsAuth');
const { checkSandboxGrant } = require('./labImsPrincipalAuth');
const labUserSandboxStore = require('./labUserSandboxStore');
const labRtdbProvisionService = require('./labRtdbProvisionService');
const { normalizeLdapSlug } = require('./labRtdbSlug');
const { createDemoSetupStore } = require('./demoSetupStore');
const { createDemoReadinessInspectors } = require('./demoReadinessInspectors');
const { createDemoReadinessService } = require('./demoReadinessService');
const { createDemoSetupAdapters, ADAPTERS } = require('./demoSetupAdapters');
const { createDemoSetupCoordinator } = require('./demoSetupCoordinator');
const { RECIPE_REGISTRY, CONTRACT_VERSION, keys, invalid, uuid } = require('./demoRecipeContract');
const { HANDOFFS } = require('./demoReadinessService');

const ACTION_FIELDS = {
  recipes: [], instance: ['instanceId'], readiness: ['instanceId'], status: ['operationId'],
  save: ['instanceId', 'expectedRevision', 'presentation', 'bindings'],
  preview: ['instanceId', 'expectedRevision', 'intentId', 'steps'],
  apply: ['operationId', 'fingerprint', 'confirmationPhrase', 'confirmed', 'nonAtomicWriteAcknowledged'],
};
const publicInstance = ({ scopeKey, ...instance }) => instance;
const publicOperation = ({ scopeKey, ...operation }) => operation;

async function resolveDemoSetupScope(req, deps, input) {
  const browser = !req.headers['x-aep-lab-mcp-key'] && !req.headers['x-gw-ims-org-id'];
  const principal = await (deps.resolveGenerationPrefsPrincipal || resolveGenerationPrefsPrincipal)(req, {
    ...deps, requireSignedIn: browser, grantFn: 'demoSetupProxy',
  });
  if (!principal.ok) return principal;
  const sandbox = String(input.sandbox || principal.keySandbox || '').trim().toLowerCase();
  if (!/^[a-z0-9][a-z0-9_-]{0,47}$/.test(sandbox)) throw invalid('An explicit authorized sandbox is required.');
  if (principal.keySandbox && principal.keySandbox !== sandbox) throw invalid('Sandbox does not match the authenticated principal.', 403);
  if (!deps.sandboxGrantGuard) throw invalid('Sandbox grant verification is unavailable.', 503);
  const denied = await checkSandboxGrant(deps, principal, sandbox, { fn: 'demoSetupProxy', mutating: req.method !== 'GET' });
  if (denied) return denied;
  const orgId = deps.ADOBE_IMS_ORG.value();
  if (!orgId || (req.headers['x-gw-ims-org-id'] && req.headers['x-gw-ims-org-id'] !== orgId)) throw invalid('Adobe organisation mismatch.', 403);
  const userStore = deps.labUserSandboxStore || labUserSandboxStore;
  const profile = await userStore.getWorkspaceProfile(principal.uid);
  const workspaceSlug = normalizeLdapSlug(profile?.workspaceSlug);
  if (!workspaceSlug) throw invalid('Configure your Lab workspace through the established first-run flow.', 409);
  const ownership = deps.labRtdbProvisionService || labRtdbProvisionService;
  if (!await ownership.userOwnsWorkspace(null, principal.uid, workspaceSlug)) throw invalid('Authenticated principal does not own this workspace.', 403);
  return { ok: true, principal, scope: { principalUid: principal.uid, orgId, sandbox, workspaceSlug } };
}
function registerDemoSetupRoutes(deps) {
  const store = deps.demoSetupStore || createDemoSetupStore();
  const demoSetupProxy = deps.onRequest({ ...deps.profileFnOpts, timeoutSeconds: 120 }, async (req, res) => {
    deps.setCors(res, 'GET, POST, OPTIONS');
    res.set('Cache-Control', 'private, no-store');
    if (req.method === 'OPTIONS') return res.status(204).send('');
    if (!['GET', 'POST'].includes(req.method)) return res.status(405).json({ ok: false, error: 'Method not allowed.' });
    try {
      const input = req.method === 'GET' ? req.query : req.body;
      if (!input || !Object.hasOwn(ACTION_FIELDS, input.action)) throw invalid('Unsupported Demo setup action.');
      keys(input, ['action', 'sandbox', ...ACTION_FIELDS[input.action]], 'request');
      const readAction = ['recipes', 'instance', 'readiness', 'status'].includes(input.action);
      if (readAction !== (req.method === 'GET')) throw invalid('Action does not match the HTTP method.', 405);
      const context = await resolveDemoSetupScope(req, deps, input);
      if (!context.ok) return res.status(context.status).json(context.body);
      const { principal, scope } = context;
      if (input.action === 'recipes') return res.json({ ok: true, contractVersion: CONTRACT_VERSION, recipes: Object.values(RECIPE_REGISTRY), adapters: ADAPTERS, handoffs: HANDOFFS });
      if (input.action === 'save') {
        const instance = await store.save(scope, input);
        return res.json({ ok: true, instance: publicInstance(instance) });
      }
      if (input.action === 'instance') return res.json({ ok: true, instance: publicInstance(await store.get(scope, uuid(input.instanceId, 'instanceId'))) });
      const auth = { token: await deps.getAdobeAccessToken(), clientId: deps.ADOBE_CLIENT_ID.value(), orgId: scope.orgId, sandbox: scope.sandbox };
      const inspectors = (deps.createDemoReadinessInspectors || createDemoReadinessInspectors)({ auth });
      const readiness = createDemoReadinessService({ inspect: inspectors.inspect });
      if (input.action === 'readiness') {
        const instance = await store.get(scope, uuid(input.instanceId, 'instanceId'));
        const report = await readiness.check(scope, instance);
        // A binding edit concurrent with a slow inspection invalidates its results.
        const fresh = await store.get(scope, instance.instanceId);
        if (fresh.fingerprint !== instance.fingerprint) throw invalid('Bindings changed during Check setup. Recheck the new revision.', 409);
        return res.json({ ok: true, report });
      }
      const adapters = (deps.createDemoSetupAdapters || createDemoSetupAdapters)({ deps, principal, scope, auth, request: req });
      const coordinator = createDemoSetupCoordinator({ store, adapters, readiness });
      const result = input.action === 'preview' ? await coordinator.preview(scope, input)
        : input.action === 'apply' ? await coordinator.apply(scope, input) : await coordinator.status(scope, input.operationId);
      if (result.readiness) {
        const fresh = await store.get(scope, result.instanceId);
        if (fresh.fingerprint !== result.instanceFingerprint) {
          delete result.readiness;
          result.readinessStale = true;
          result.warning = 'Instance changed after operation completion. The previous readiness was discarded; load and recheck the current revision.';
        }
      }
      if (input.action === 'apply' && result.state !== 'verified') return res.status(502).json({ ok: false,
        error: 'Setup stopped without complete verified readback. Recover the original operation read-only; never replay.',
        operation: publicOperation(result) });
      return res.json({ ok: true, operation: publicOperation(result) });
    } catch (error) {
      console.error('[demoSetup] request failed', { status: Number(error.status) || 500, code: 'DEMO_SETUP_REQUEST_FAILED' });
      const status = Number(error.status);
      return res.status(status >= 400 && status <= 599 ? status : 500).json({ ok: false,
        error: status >= 400 && status < 500 ? String(error.message) : 'Demo setup could not complete this request. Preserve any original operation ID and recover read-only.',
        code: 'DEMO_SETUP_REQUEST_FAILED' });
    }
  });
  return { demoSetupProxy };
}

module.exports = { resolveDemoSetupScope, registerDemoSetupRoutes, publicInstance, publicOperation };
