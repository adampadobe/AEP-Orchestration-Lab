/**
 * Snowflake integration routes — extracted from index.js (Phase B).
 */

const STATIC_EGRESS_IP = '34.58.81.28';
const { requestCorrelationId, logFunctionEvent } = require('./functionRequestLog');
const { checkSandboxGrant } = require('./labImsPrincipalAuth');

function labUserResponseMeta(principal) {
  const uidStr = String((principal && principal.uid) || '');
  const email = principal && principal.principalEmail ? String(principal.principalEmail) : null;
  const displayName = principal && (principal.principalDisplayName || principal.principalEmail)
    ? String(principal.principalDisplayName || principal.principalEmail)
    : null;
  return {
    labUserUid: uidStr,
    labUserUidPrefix: uidStr.length > 8 ? `${uidStr.slice(0, 8)}…` : uidStr,
    labUserEmail: email,
    labUserDisplayName: displayName,
    authSource: (principal && principal.authSource) || 'firebase',
  };
}

function legacyAnonymousFromRequest(req) {
  if (req.method === 'GET') {
    return String((req.query && req.query.legacyAnonymousUid) || '').trim();
  }
  const body = req.body && typeof req.body === 'object' ? req.body : {};
  return String(body.legacyAnonymousUid || '').trim();
}

/**
 * @param {object} deps
 * @returns {Record<string, import('firebase-functions/v2/https').HttpsFunction>}
 */
function registerSnowflakeRoutes(deps) {
  const {
    onRequest,
    SNOWFLAKE_FN_OPTS,
    SNOWFLAKE_AGENTIC_FN_OPTS,
    setCors,
    resolveSandboxFromQuery,
    snowflakePrincipalAuth,
    labWorkspaceAuthService,
    mcpApiKeyStore,
    snowflakeConnectionStore,
    snowflakeService,
    snowflakeDataGeneratorService,
    snowflakeAgenticTravelService,
    snowflakeIndustryCatalogService,
    snowflakeProvisionService,
    snowflakeWorkspaceService,
    snowflakeIndustryEventService,
  } = deps;

  async function resolvePrincipal(req, res) {
    const principal = await snowflakePrincipalAuth.resolveSnowflakePrincipal(req, {
      ...deps,
      labWorkspaceAuthService,
      mcpApiKeyStore,
    });
    if (!principal.ok) {
      res.status(principal.status).json(principal.body);
      return null;
    }
    const sandbox = String(
      (req.method === 'POST' && req.body?.sandbox) || resolveSandboxFromQuery(req) || '',
    ).trim().toLowerCase();
    if (principal.keySandbox && sandbox !== String(principal.keySandbox).toLowerCase()) {
      res.status(403).json({ ok: false, error: `The authenticated principal is scoped to sandbox "${principal.keySandbox}", not "${sandbox}".` });
      return null;
    }
    if (sandbox) {
      const denied = await checkSandboxGrant(deps, principal, sandbox, {
        fn: 'snowflake',
        mutating: req.method !== 'GET',
        authSource: principal.authSource === 'firebase' ? 'id_token' : principal.authSource,
      });
      if (denied) {
        res.status(denied.status).json(denied.body);
        return null;
      }
    }
    return principal;
  }

  async function maybeMigrateLegacyAnonymous(principal, sandbox, req) {
    const legacyAnon = legacyAnonymousFromRequest(req);
    if (!legacyAnon || legacyAnon === principal.uid) return null;
    try {
      const mig = await snowflakeConnectionStore.migrateAnonymousConfigToAuthenticated(
        legacyAnon,
        principal.uid,
        sandbox,
      );
      return mig && mig.migrated ? legacyAnon : null;
    } catch (e) {
      console.warn('[snowflake] legacy anonymous migration failed', String(e && e.message || e));
      return null;
    }
  }

  const routes = {};

  routes.snowflakeWorkspace = onRequest(SNOWFLAKE_FN_OPTS, async (req, res) => {
    setCors(res, 'POST, OPTIONS');
    res.setHeader('Cache-Control', 'no-store');
    if (req.method === 'OPTIONS') { res.status(204).send(''); return; }
    if (req.method !== 'POST') { res.status(405).json({ ok: false, error: 'POST only' }); return; }
    const principal = await resolvePrincipal(req, res);
    if (!principal) return;
    const body = req.body;
    if (!body || typeof body !== 'object' || Array.isArray(body)
      || typeof body.sandbox !== 'string' || !body.sandbox.trim()
      || typeof body.action !== 'string') {
      res.status(400).json({ ok: false, error: { code: 'INVALID_INPUT', message: 'sandbox and action are required.' } });
      return;
    }
    if (['change_get', 'change_approve'].includes(body.action) && principal.authSource !== 'firebase') {
      res.status(403).json({ ok: false, error: {
        code: 'PORTAL_APPROVAL_REQUIRED',
        message: 'Changes require approval through a direct authenticated Portal request, not MCP or IMS.',
      } });
      return;
    }
    try {
      const result = await snowflakeWorkspaceService.handleWorkspace({
        ...body, sandbox: body.sandbox.trim().toLowerCase(),
        principal: { uid: principal.uid, authSource: principal.authSource },
      });
      res.status(result.ok ? 200 : 400).json({ ok: result.ok, result });
    } catch (error) {
      logFunctionEvent('ERROR', 'snowflake.workspace.request_failed', {
        correlationId: requestCorrelationId(req),
        errorCode: 'WORKSPACE_REQUEST_FAILED',
      });
      res.status(500).json({
        ok: false,
        error: { code: 'WORKSPACE_REQUEST_FAILED', message: 'Workspace request failed. Reconcile any submitted job before retrying.' },
      });
    }
  });

  /**
   * GET /api/snowflake/config?sandbox=… — public projection of saved Snowflake
   * config for the signed-in lab user. Never returns the credential value.
 *
   * POST /api/snowflake/config — body { sandbox, account, user, role,
   * warehouse, database, schema, authMethod, credential?, keyPassphrase?,
   * clearCredential?, clearKeyPassphrase? }. Stores the credential in Secret
   * Manager (one secret per labUser+sandbox) and returns the public projection.
   */
  routes.snowflakeConfig = onRequest(SNOWFLAKE_FN_OPTS, async (req, res) => {
    setCors(res, 'GET, POST, OPTIONS');
    if (req.method === 'OPTIONS') { res.status(204).send(''); return; }

    const principal = await resolvePrincipal(req, res);
    if (!principal) return;
    const uid = principal.uid;

    const sandbox = (req.method === 'POST' && req.body?.sandbox)
      ? String(req.body.sandbox).trim()
      : resolveSandboxFromQuery(req);
    if (!sandbox) {
      res.status(400).json({ ok: false, error: 'sandbox is required' });
      return;
    }

    const migratedFromAnonymous = await maybeMigrateLegacyAnonymous(principal, sandbox, req);

    if (req.method === 'GET') {
      try {
        const record = await snowflakeService.handleConfigGet({ labUser: uid, sandbox });
        res.status(200).json({
          ok: true,
          sandbox,
          record,
          ...labUserResponseMeta(principal),
          migratedFromAnonymous,
          staticEgressIp: STATIC_EGRESS_IP,
          ready: !!(record && record.hasCredential && record.account),
        });
      } catch (e) {
        console.error('[snowflakeConfig:get]', String(e && e.message || e));
        res.status(500).json({ ok: false, error: String(e.message || e), sandbox });
      }
      return;
    }
    if (req.method === 'POST') {
      const body = req.body && typeof req.body === 'object' ? req.body : {};
      const { legacyAnonymousUid: _legacy, ...configPayload } = body;
      try {
        const record = await snowflakeService.handleConfigPut({
          labUser: uid,
          sandbox,
          payload: configPayload,
        });
        res.status(200).json({
          ok: true,
          sandbox,
          record,
          ...labUserResponseMeta(principal),
          migratedFromAnonymous,
          staticEgressIp: STATIC_EGRESS_IP,
          ready: !!(record && record.hasCredential),
        });
      } catch (e) {
        console.error('[snowflakeConfig:post]', String(e && e.message || e));
        res.status(400).json({ ok: false, error: String(e.message || e), sandbox });
      }
      return;
    }
    res.status(405).json({ error: 'Method not allowed' });
  });

  /**
   * POST /api/snowflake/connection-test — opens a Snowflake connection using
   * the saved config + Secret Manager credential and runs a single
   * `SELECT CURRENT_VERSION()`. Bubbles up Snowflake errors verbatim so
   * the caller can see things like "IP not allowed by network policy" and
   * paste the lab's reserved static IP into Snowflake.
   */
  routes.snowflakeConnectionTest = onRequest(SNOWFLAKE_FN_OPTS, async (req, res) => {
    setCors(res, 'POST, OPTIONS');
    if (req.method === 'OPTIONS') { res.status(204).send(''); return; }
    if (req.method !== 'POST') { res.status(405).json({ error: 'POST only' }); return; }

    const principal = await resolvePrincipal(req, res);
    if (!principal) return;
    const uid = principal.uid;

    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const sandbox = String(body.sandbox || '').trim() || resolveSandboxFromQuery(req);
    if (!sandbox) {
      res.status(400).json({ ok: false, error: 'sandbox is required' });
      return;
    }

    try {
      const result = await snowflakeService.handleConnectionTest({ labUser: uid, sandbox });
      res.status(result.ok ? 200 : 400).json({
        ok: result.ok,
        sandbox,
        staticEgressIp: STATIC_EGRESS_IP,
        result,
      });
    } catch (e) {
      console.error('[snowflakeConnectionTest]', String(e && e.message || e));
      res.status(500).json({ ok: false, error: String(e.message || e), sandbox });
    }
  });

  /**
   * POST /api/snowflake/agentic/query-profiles — body { sandbox, industry?, filterType?,
   * timePeriod?, limit? }. Industry defaults to travel for backwards compatibility.
   */
  routes.snowflakeAgenticQueryProfiles = onRequest(SNOWFLAKE_FN_OPTS, async (req, res) => {
    setCors(res, 'POST, OPTIONS');
    if (req.method === 'OPTIONS') { res.status(204).send(''); return; }
    if (req.method !== 'POST') { res.status(405).json({ error: 'POST only' }); return; }

    const principal = await resolvePrincipal(req, res);
    if (!principal) return;
    const uid = principal.uid;

    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const sandbox = String(body.sandbox || '').trim() || resolveSandboxFromQuery(req);
    if (!sandbox) {
      res.status(400).json({ ok: false, error: 'sandbox is required' });
      return;
    }
    try {
      const result = await snowflakeAgenticTravelService.handleQueryProfiles({
        labUser: uid,
        sandbox,
        filterType: body.filterType,
        timePeriod: body.timePeriod,
        limit: body.limit,
        email: body.email,
        ecid: body.ecid,
        industry: body.industry,
      });
      res.status(result.ok ? 200 : 400).json({ ok: result.ok, sandbox, result });
    } catch (e) {
      console.error('[snowflakeAgenticQueryProfiles]', String(e && e.message || e));
      res.status(400).json({ ok: false, error: String(e.message || e), sandbox });
    }
  });

  /**
   * POST /api/snowflake/agentic/table-structure — body { sandbox, phase }.
   * phase: phase1 | phase2 | phase3 (AgenticAI PHASE_TABLES).
   */
  routes.snowflakeAgenticTableStructure = onRequest(SNOWFLAKE_FN_OPTS, async (req, res) => {
    setCors(res, 'POST, OPTIONS');
    if (req.method === 'OPTIONS') { res.status(204).send(''); return; }
    if (req.method !== 'POST') { res.status(405).json({ error: 'POST only' }); return; }

    const principal = await resolvePrincipal(req, res);
    if (!principal) return;
    const uid = principal.uid;

    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const sandbox = String(body.sandbox || '').trim() || resolveSandboxFromQuery(req);
    if (!sandbox) {
      res.status(400).json({ ok: false, error: 'sandbox is required' });
      return;
    }
    try {
      const result = await snowflakeAgenticTravelService.handleTableStructure({
        labUser: uid,
        sandbox,
        phase: body.phase,
        include_ddl: body.include_ddl === true,
      });
      res.status(result.ok ? 200 : 400).json({ ok: result.ok, sandbox, result });
    } catch (e) {
      console.error('[snowflakeAgenticTableStructure]', String(e && e.message || e));
      res.status(400).json({ ok: false, error: String(e.message || e), sandbox });
    }
  });

  /**
   * POST /api/snowflake/agentic/generate-full — body { sandbox, count }.
   * Forwards to Python runner when AGENTIC_TRAVEL_RUNNER_* env is set.
   */
  routes.snowflakeAgenticGenerateFull = onRequest(SNOWFLAKE_AGENTIC_FN_OPTS, async (req, res) => {
    setCors(res, 'POST, OPTIONS');
    if (req.method === 'OPTIONS') { res.status(204).send(''); return; }
    if (req.method !== 'POST') { res.status(405).json({ error: 'POST only' }); return; }

    const principal = await resolvePrincipal(req, res);
    if (!principal) return;
    const uid = principal.uid;

    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const sandbox = String(body.sandbox || '').trim() || resolveSandboxFromQuery(req);
    if (!sandbox) {
      res.status(400).json({ ok: false, error: 'sandbox is required' });
      return;
    }
    try {
      const result = await snowflakeAgenticTravelService.handleAgenticGenerateFull({
        labUser: uid,
        sandbox,
        count: body.count,
      });
      const httpStatus = result.ok
        ? 200
        : (result.error && result.error.code === 'RUNNER_NOT_CONFIGURED' ? 501 : 400);
      res.status(httpStatus).json({ ok: result.ok, sandbox, result });
    } catch (e) {
      console.error('[snowflakeAgenticGenerateFull]', String(e && e.message || e));
      res.status(400).json({ ok: false, error: String(e.message || e), sandbox });
    }
  });

  /**
   * POST /api/snowflake/agentic/enrich-profiles — body { sandbox, profiles, eventTypes }.
   * Forwards to Python runner when AGENTIC_TRAVEL_RUNNER_* env is set.
   */
  routes.snowflakeAgenticEnrichProfiles = onRequest(SNOWFLAKE_AGENTIC_FN_OPTS, async (req, res) => {
    setCors(res, 'POST, OPTIONS');
    if (req.method === 'OPTIONS') { res.status(204).send(''); return; }
    if (req.method !== 'POST') { res.status(405).json({ error: 'POST only' }); return; }

    const principal = await resolvePrincipal(req, res);
    if (!principal) return;
    const uid = principal.uid;

    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const sandbox = String(body.sandbox || '').trim() || resolveSandboxFromQuery(req);
    if (!sandbox) {
      res.status(400).json({ ok: false, error: 'sandbox is required' });
      return;
    }
    try {
      const industry = String(body.industry || 'travel').trim().toLowerCase();
      const result = industry === 'travel'
        ? await snowflakeAgenticTravelService.handleAgenticEnrich({
            labUser: uid,
            sandbox,
            profiles: body.profiles,
            eventTypes: body.eventTypes || body.event_types,
            eventTimeMode: body.eventTimeMode,
            event_time_mode: body.event_time_mode,
          })
        : await snowflakeIndustryEventService.handleIndustryEnrich({
            labUser: uid,
            sandbox,
            industry,
            profiles: body.profiles,
            eventTypes: body.eventTypes || body.event_types,
            eventTimeMode: body.eventTimeMode,
            event_time_mode: body.event_time_mode,
          });
      const httpStatus = result.ok
        ? 200
        : (result.error && result.error.code === 'RUNNER_NOT_CONFIGURED' ? 501 : 400);
      res.status(httpStatus).json({ ok: result.ok, sandbox, result });
    } catch (e) {
      console.error('[snowflakeAgenticEnrichProfiles]', String(e && e.message || e));
      res.status(400).json({ ok: false, error: String(e.message || e), sandbox });
    }
  });

  /**
   * POST /api/snowflake/agentic/profile-bundle — bounded, allowlisted non-travel
   * profile + event/enrichment readback.
   */
  routes.snowflakeAgenticProfileBundle = onRequest(
    { ...SNOWFLAKE_FN_OPTS, timeoutSeconds: 120, memory: '512MiB', maxInstances: 20 },
    async (req, res) => {
      setCors(res, 'POST, OPTIONS');
      if (req.method === 'OPTIONS') { res.status(204).send(''); return; }
      if (req.method !== 'POST') { res.status(405).json({ error: 'POST only' }); return; }

      const principal = await resolvePrincipal(req, res);
      if (!principal) return;
      const body = req.body && typeof req.body === 'object' ? req.body : {};
      const sandbox = String(body.sandbox || '').trim() || resolveSandboxFromQuery(req);
      if (!sandbox) {
        res.status(400).json({ ok: false, error: 'sandbox is required' });
        return;
      }
      try {
        const result = await snowflakeIndustryEventService.handleIndustryProfileBundle({
          labUser: principal.uid,
          sandbox,
          industry: body.industry,
          email: body.email,
          EMAIL: body.EMAIL,
          ecid: body.ecid,
          ECID: body.ECID,
          crmId: body.crmId,
          crmid: body.crmid,
          CRMID: body.CRMID,
          eventLimit: body.eventLimit || body.event_limit,
          eventOffset: body.eventOffset !== undefined ? body.eventOffset : body.event_offset,
          tableKey: body.tableKey !== undefined ? body.tableKey : body.table_key,
        });
        res.status(result.ok ? 200 : 400).json({ ok: result.ok, sandbox, result });
      } catch (e) {
        console.error('[snowflakeAgenticProfileBundle]', String(e && e.message || e));
        res.status(400).json({ ok: false, error: String(e.message || e), sandbox });
      }
    },
  );

  /**
   * GET/POST /api/snowflake/industry-catalog — manifest + optional INFORMATION_SCHEMA table checks.
   * Query/body: sandbox, industry? (default travel), checkTables? (default true).
   */
  routes.snowflakeIndustryCatalog = onRequest(SNOWFLAKE_FN_OPTS, async (req, res) => {
    setCors(res, 'GET, POST, OPTIONS');
    if (req.method === 'OPTIONS') { res.status(204).send(''); return; }
    if (req.method !== 'GET' && req.method !== 'POST') {
      res.status(405).json({ error: 'GET or POST only' });
      return;
    }

    const principal = await resolvePrincipal(req, res);
    if (!principal) return;
    const uid = principal.uid;

    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const sandbox = (req.method === 'POST' ? String(body.sandbox || '').trim() : '')
      || resolveSandboxFromQuery(req);
    if (!sandbox) {
      res.status(400).json({ ok: false, error: 'sandbox is required' });
      return;
    }

    const industry = req.method === 'POST'
      ? body.industry
      : (req.query && req.query.industry);
    const checkTablesRaw = req.method === 'POST' ? body.checkTables : (req.query && req.query.checkTables);
    const checkTables = checkTablesRaw === 'false' || checkTablesRaw === false ? false : undefined;

    try {
      const result = await snowflakeIndustryCatalogService.handleIndustryCatalog({
        labUser: uid,
        sandbox,
        industry,
        checkTables,
      });
      res.status(result.ok ? 200 : 400).json({ ok: result.ok, sandbox, result });
    } catch (e) {
      console.error('[snowflakeIndustryCatalog]', String(e && e.message || e));
      res.status(400).json({ ok: false, error: String(e.message || e), sandbox });
    }
  });

  /**
   * POST /api/snowflake/industry-table-preview — bounded read-only preview of
   * one table allowlisted by the selected industry manifest.
   */
  routes.snowflakeIndustryTablePreview = onRequest(SNOWFLAKE_FN_OPTS, async (req, res) => {
    setCors(res, 'POST, OPTIONS');
    if (req.method === 'OPTIONS') { res.status(204).send(''); return; }
    if (req.method !== 'POST') { res.status(405).json({ error: 'POST only' }); return; }

    const principal = await resolvePrincipal(req, res);
    if (!principal) return;
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const sandbox = String(body.sandbox || '').trim() || resolveSandboxFromQuery(req);
    if (!sandbox) {
      res.status(400).json({ ok: false, error: 'sandbox is required' });
      return;
    }

    try {
      const result = await snowflakeIndustryCatalogService.handleIndustryTablePreview({
        labUser: principal.uid,
        sandbox,
        industry: body.industry,
        table: body.table,
        limit: body.limit,
      });
      res.status(result.ok ? 200 : 400).json({ ok: result.ok, sandbox, result });
    } catch (e) {
      console.error('[snowflakeIndustryTablePreview]', String(e && e.message || e));
      res.status(400).json({ ok: false, error: String(e.message || e), sandbox });
    }
  });

  /**
   * POST /api/snowflake/industry-validate-proposal — governed industry manifest/recipe validation.
   */
  routes.snowflakeIndustryValidateProposal = onRequest(SNOWFLAKE_FN_OPTS, async (req, res) => {
    setCors(res, 'POST, OPTIONS');
    if (req.method === 'OPTIONS') { res.status(204).send(''); return; }
    if (req.method !== 'POST') { res.status(405).json({ error: 'POST only' }); return; }

    const principal = await resolvePrincipal(req, res);
    if (!principal) return;

    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const sandbox = String(body.sandbox || '').trim() || resolveSandboxFromQuery(req);
    if (!sandbox) {
      res.status(400).json({ ok: false, error: 'sandbox is required' });
      return;
    }

    try {
      const result = await snowflakeIndustryCatalogService.handleValidateProposal({
        sandbox,
        industry: body.industry,
        phases: body.phases,
        eventTypes: body.eventTypes || body.event_types,
        count: body.count,
        recipe_id: body.recipe_id || body.recipeId,
        proposed_tables: body.proposed_tables || body.proposedTables,
      });
      res.status(result.ok ? 200 : 400).json({ ok: result.ok, sandbox, result });
    } catch (e) {
      console.error('[snowflakeIndustryValidateProposal]', String(e && e.message || e));
      res.status(400).json({ ok: false, error: String(e.message || e), sandbox });
    }
  });

  /**
   * POST /api/snowflake/provision — governed table provisioning (allowlisted recipes only).
   * Body { sandbox, industry?, recipe_id, dry_run?, confirmed?, preview_fingerprint?, approval_id? }.
   */
  routes.snowflakeProvision = onRequest(SNOWFLAKE_FN_OPTS, async (req, res) => {
    setCors(res, 'POST, OPTIONS');
    if (req.method === 'OPTIONS') { res.status(204).send(''); return; }
    if (req.method !== 'POST') { res.status(405).json({ error: 'POST only' }); return; }

    const principal = await resolvePrincipal(req, res);
    if (!principal) return;
    const uid = principal.uid;

    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const sandbox = String(body.sandbox || '').trim() || resolveSandboxFromQuery(req);
    if (!sandbox) {
      res.status(400).json({ ok: false, error: 'sandbox is required' });
      return;
    }

    try {
      const result = await snowflakeProvisionService.handleProvision({
        labUser: uid,
        sandbox,
        industry: body.industry,
        recipe_id: body.recipe_id || body.recipeId,
        dry_run: body.dry_run === undefined && body.dryRun === undefined
          ? undefined
          : body.dry_run === true || body.dryRun === true,
        confirmed: body.confirmed === true,
        preview_fingerprint: body.preview_fingerprint,
        approval_id: body.approval_id || body.approvalId,
      });
      const status = result.ok
        ? 200
        : (result.error && result.error.code === 'RECIPE_NOT_ALLOWLISTED' ? 403 : 400);
      res.status(status).json({ ok: result.ok, sandbox, result });
    } catch (e) {
      console.error('[snowflakeProvision]', String(e && e.message || e));
      res.status(400).json({ ok: false, error: String(e.message || e), sandbox });
    }
  });

  /**
   * POST /api/snowflake/generate-base-profiles — body { sandbox, count?, table?,
   * batchSize?, startIndex?, use_generation_prefs? }. Generates N base profiles using Faker (Phase 2
   * minimal port of AgenticAI Demo's data_generator.py) and INSERTs them into
   * the user's Snowflake target. Emails default to shared Firestore generation prefs
   * (`<local>+DDMMYYYY-N@domain`); pass use_generation_prefs:false for legacy Snowflake scan.
   */
  routes.snowflakeGenerateBaseProfiles = onRequest(
    { ...SNOWFLAKE_FN_OPTS, timeoutSeconds: 300, memory: '1GiB' },
    async (req, res) => {
      setCors(res, 'POST, OPTIONS');
      if (req.method === 'OPTIONS') { res.status(204).send(''); return; }
      if (req.method !== 'POST') { res.status(405).json({ error: 'POST only' }); return; }

      const principal = await resolvePrincipal(req, res);
      if (!principal) return;
      const uid = principal.uid;

      const body = req.body && typeof req.body === 'object' ? req.body : {};
      const sandbox = String(body.sandbox || '').trim() || resolveSandboxFromQuery(req);
      if (!sandbox) {
        res.status(400).json({ ok: false, error: 'sandbox is required' });
        return;
      }

      try {
        const result = await snowflakeDataGeneratorService.handleGenerateBaseProfiles({
          labUser: uid,
          sandbox,
          count: Number(body.count),
          table: body.table,
          batchSize: Number(body.batchSize) || undefined,
          startIndex: Number(body.startIndex) || undefined,
          useGenerationPrefs: body.use_generation_prefs !== false && body.useGenerationPrefs !== false,
        });
        res.status(result.ok ? 200 : 400).json({ ok: result.ok, sandbox, result });
      } catch (e) {
        console.error('[snowflakeGenerateBaseProfiles]', String(e && e.message || e));
        res.status(500).json({ ok: false, error: String(e.message || e), sandbox });
      }
    },
  );

  /**
   * POST /api/snowflake/generate-industry-profiles — governed CRM batch generator.
   * Body { sandbox, industry?, count?, batchSize? }. Industry defaults to travel.
   */
  routes.snowflakeGenerateIndustryProfiles = onRequest(
    { ...SNOWFLAKE_FN_OPTS, timeoutSeconds: 300, memory: '1GiB' },
    async (req, res) => {
      setCors(res, 'POST, OPTIONS');
      if (req.method === 'OPTIONS') { res.status(204).send(''); return; }
      if (req.method !== 'POST') { res.status(405).json({ error: 'POST only' }); return; }

      const principal = await resolvePrincipal(req, res);
      if (!principal) return;
      const body = req.body && typeof req.body === 'object' ? req.body : {};
      const sandbox = String(body.sandbox || '').trim() || resolveSandboxFromQuery(req);
      if (!sandbox) {
        res.status(400).json({ ok: false, error: 'sandbox is required' });
        return;
      }

      try {
        const result = await snowflakeDataGeneratorService.handleGenerateIndustryProfiles({
          labUser: principal.uid,
          sandbox,
          industry: body.industry,
          count: Number(body.count),
          batchSize: Number(body.batchSize) || undefined,
          expectedBaseEmail: body.expectedBaseEmail,
          eventTimeMode: body.eventTimeMode,
          event_time_mode: body.event_time_mode,
        });
        res.status(result.ok ? 200 : 400).json({ ok: result.ok, sandbox, result });
      } catch (e) {
        console.error('[snowflakeGenerateIndustryProfiles]', String(e && e.message || e));
        res.status(400).json({ ok: false, error: String(e.message || e), sandbox });
      }
    },
  );

  /**
   * POST /api/snowflake/insert-profile-from-aep — dual-load one row from AEP persona.
   * Body { sandbox, email, ecid, industry?, attributes?, table? }.
   */
  routes.snowflakeInsertProfileFromAep = onRequest(
    { ...SNOWFLAKE_FN_OPTS, timeoutSeconds: 120, memory: '512MiB' },
    async (req, res) => {
      setCors(res, 'POST, OPTIONS');
      const startedAt = Date.now();
      const correlationId = requestCorrelationId(req);
      res.set('x-aep-lab-correlation-id', correlationId);
      if (req.method === 'OPTIONS') { res.status(204).send(''); return; }
      if (req.method !== 'POST') { res.status(405).json({ error: 'POST only' }); return; }

      const principal = await resolvePrincipal(req, res);
      if (!principal) return;
      const uid = principal.uid;

      const body = req.body && typeof req.body === 'object' ? req.body : {};
      const sandbox = String(body.sandbox || '').trim() || resolveSandboxFromQuery(req);
      if (!sandbox) {
        res.status(400).json({ ok: false, error: 'sandbox is required' });
        return;
      }

      try {
        const result = await snowflakeDataGeneratorService.handleInsertProfileFromAep({
          labUser: uid,
          sandbox,
          email: body.email,
          ecid: body.ecid,
          attributes: body.attributes,
          industry: body.industry,
          table: body.table,
          mode: body.mode || body.dual_load_mode,
        });
        if (result.ok) {
          logFunctionEvent('INFO', 'snowflake.insert_profile_from_aep.completed', {
            correlationId,
            sandbox,
            industry: String(body.industry || 'travel').trim().toLowerCase(),
            outcome: 'success',
            idempotent: result.idempotent === true,
            durationMs: Date.now() - startedAt,
          });
        } else {
          const error = result.error && typeof result.error === 'object' ? result.error : {};
          logFunctionEvent('ERROR', 'snowflake.insert_profile_from_aep.failed', {
            correlationId,
            sandbox,
            industry: String(body.industry || 'travel').trim().toLowerCase(),
            phase: String(error.phase || 'unknown'),
            errorCode: String(error.code || 'SNOWFLAKE_INSERT_FAILED'),
            sqlState: error.sqlState ? String(error.sqlState) : null,
            queryId: error.queryId ? String(error.queryId) : null,
            durationMs: Date.now() - startedAt,
          });
        }
        res.status(result.ok ? 200 : 400).json({
          ok: result.ok,
          sandbox,
          correlationId,
          ...(result.ok ? {} : { error: result.error }),
          result,
        });
      } catch (e) {
        logFunctionEvent('ERROR', 'snowflake.insert_profile_from_aep.request_failed', {
          correlationId,
          sandbox,
          industry: String(body.industry || 'travel').trim().toLowerCase(),
          errorCode: String(e && e.code || e && e.name || 'SNOWFLAKE_INSERT_REQUEST_FAILED'),
          durationMs: Date.now() - startedAt,
        });
        res.status(400).json({
          ok: false,
          error: {
            message: String(e && e.message || e),
            code: String(e && e.code || ''),
          },
          sandbox,
          correlationId,
        });
      }
    },
  );

  return routes;
}

module.exports = { registerSnowflakeRoutes, STATIC_EGRESS_IP };
