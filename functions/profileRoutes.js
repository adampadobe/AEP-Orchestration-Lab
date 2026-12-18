/**
 * Profile-related Cloud Function handlers extracted from index.js (Phase B).
 * Industry infra/status/connection routes use createProfileIndustryRoutes;
 * profile read/write proxies and consent legacy-update forwarding live here.
 */

const { createProfileIndustryRoutes } = require('./createProfileIndustryRoutes');
const profilePlaceContext = require('./profilePlaceContext');
const profileUpdateRequestLog = require('./profileUpdateRequestLog');
const { summarizeProfileStreamReceipt } = require('./profileStreamDiagnostics');
const { logFunctionEvent, requestCorrelationId } = require('./functionRequestLog');
const { createGrantedOnRequest } = require('./sandboxGrantGuard');

/**
 * @param {object} deps Shared context from index.js
 * @returns {Record<string, import('firebase-functions/v2/https').HttpsFunction>}
 */
function registerProfileRoutes(deps) {
  const {
    onRequest,
    REGION,
    PROFILE_FN_SECRETS,
    RESOLVED_ADOBE_SANDBOX,
    profileFnOpts,
    setCors,
    resolveSandboxFromQuery,
    getAdobeAccessToken,
    ADOBE_CLIENT_ID,
    ADOBE_CLIENT_SECRET,
    ADOBE_IMS_ORG,
    profileTableHelpers,
    ipadEventProxy,
    industryAttributeMap,
    profileInfraStatusAllSvc,
    genericProfileInfraService,
    travelProfileInfraService,
    fsiProfileInfraService,
    telecomProfileInfraService,
    retailProfileInfraService,
    mediaProfileInfraService,
    sportsProfileInfraService,
    genericProfileConnectionStore,
    travelProfileConnectionStore,
    fsiProfileConnectionStore,
    telecomProfileConnectionStore,
    retailProfileConnectionStore,
    mediaProfileConnectionStore,
    sportsProfileConnectionStore,
    consentFlowLookup,
    serializeFirestoreRecord,
    CONSENT_STORE_FN_OPTS,
    resolveSandboxForProfileBody,
    profileStreamingCore,
    profileGenerateService,
    consentManagerLegacy,
    consentInfraService,
    profileAudiences,
    profileConsentPayload,
    profileEventsService,
    geoMirror,
    sandboxGrantGuard,
  } = deps;

  const grantedOnRequest = createGrantedOnRequest(onRequest, sandboxGrantGuard, {
    resolveSandbox: resolveSandboxFromQuery,
  });
  // TODO(constrained-demo-routes): public brand demos call these profile routes anonymously,
  // so they stay soft-allowed (logged) in enforce mode until a constrained demo route exists.
  const PUBLIC_DEMO = { allowAnonymous: true };
  const bodySandbox = { resolveSandbox: (req) => resolveSandboxForProfileBody(req) };

  const routes = {};

  routes.profileTableProxy = grantedOnRequest('profileTableProxy', { ...PUBLIC_DEMO })(
    {
      region: REGION,
      secrets: PROFILE_FN_SECRETS,
      environmentVariables: {
        ADOBE_SANDBOX_NAME: RESOLVED_ADOBE_SANDBOX,
      },
      invoker: 'public',
      timeoutSeconds: 90,
      memory: '512MiB',
    },
    async (req, res) => {
      res.set('Cache-Control', 'private, no-store, max-age=0');
      setCors(res);
      if (req.method === 'OPTIONS') {
        res.status(204).send('');
        return;
      }
      if (req.method !== 'GET') {
        res.status(405).json({ error: 'Method not allowed' });
        return;
      }
      const identifier = String(req.query.identifier || req.query.email || '').trim();
      const namespace = String(req.query.namespace || 'email').trim().toLowerCase();
      const sandbox = resolveSandboxFromQuery(req);
      if (!identifier) {
        res.status(400).json({ error: 'Missing identifier. Use ?identifier=…&namespace=email|ecid|crmId|loyaltyId|phone' });
        return;
      }
      let accessToken;
      try {
        accessToken = await getAdobeAccessToken();
      } catch (e) {
        res.status(500).json({ error: 'Auth failed', detail: String(e.message || e) });
        return;
      }
      const clientId = ADOBE_CLIENT_ID.value();
      const orgId = ADOBE_IMS_ORG.value();
      try {
        const ups = await profileTableHelpers.fetchUpsProfileEntities(
          identifier, sandbox, accessToken, clientId, orgId, namespace,
          { strictRead: String(req.query.safeSnapshot || '') === '1' },
        );
        const payload = profileTableHelpers.buildProfileTablePayload(identifier, ups);
        payload.sandbox = sandbox;
        if (String(req.query.safeSnapshot || '') === '1') {
          payload.safeSnapshot = true;
          payload.profileWriteConsentMode = 'preserve';
        }
        try {
          const statusAllPayload = await profileInfraStatusAllSvc.runProfileInfraStatusAll({
            sandbox,
            token: accessToken,
            clientId,
            orgId,
            services: {
              generic: genericProfileInfraService,
              travel: travelProfileInfraService,
              fsi: fsiProfileInfraService,
              telecom: telecomProfileInfraService,
              retail: retailProfileInfraService,
              media: mediaProfileInfraService,
              sports: sportsProfileInfraService,
            },
          });
          const writability = await profileTableHelpers.buildIndustryWritabilityMap({
            statusAllPayload,
            sandbox,
            connectionStores: {
              generic: genericProfileConnectionStore,
              travel: travelProfileConnectionStore,
              fsi: fsiProfileConnectionStore,
              telecom: telecomProfileConnectionStore,
              retail: retailProfileConnectionStore,
              media: mediaProfileConnectionStore,
              sports: sportsProfileConnectionStore,
            },
          });
          profileTableHelpers.enrichProfileTablePayloadWithWritability(payload, writability);
        } catch (enrichErr) {
          console.warn(
            '[profileTableProxy.enrich]',
            JSON.stringify({ sandbox, error: String(enrichErr && enrichErr.message ? enrichErr.message : enrichErr).slice(0, 240) })
          );
        }
        res.status(200).json(payload);
      } catch (e) {
        res.status(e.code === 'UPS_ENTITY_NOT_FOUND' ? 404 : 500).json({
          error: String(e.message || e),
          code: e.code || 'UPS_FAILED',
          stage: 'profile_access',
        });
      }
    }
  );

  routes.ipadEventProxy = grantedOnRequest('ipadEventProxy', { ...bodySandbox, ...PUBLIC_DEMO, mutating: true })(
    {
      region: REGION,
      secrets: PROFILE_FN_SECRETS,
      environmentVariables: {
        ADOBE_SANDBOX_NAME: RESOLVED_ADOBE_SANDBOX,
      },
      invoker: 'public',
      timeoutSeconds: 60,
      memory: '256MiB',
    },
    async (req, res) =>
      ipadEventProxy.handleIpadEventPost(req, res, {
        setCors,
        resolveSandboxFromQuery,
        getAdobeAccessToken,
        ADOBE_IMS_ORG,
      })
  );

  routes.profileAttributeOwnership = onRequest(
    { region: REGION, invoker: 'public', memory: '256MiB' },
    async (req, res) => {
      setCors(res, 'GET, OPTIONS');
      if (req.method === 'OPTIONS') {
        res.status(204).send('');
        return;
      }
      if (req.method !== 'GET') {
        res.status(405).json({ error: 'Method not allowed' });
        return;
      }
      try {
        res.status(200).json({ ok: true, ...industryAttributeMap.getAttributeOwnershipPayload() });
      } catch (e) {
        res.status(500).json({ ok: false, error: String(e.message || e) });
      }
    }
  );

  const profileIndustryRoutesCtx = {
    onRequest,
    profileFnOpts,
    storeFnOpts: CONSENT_STORE_FN_OPTS,
    setCors,
    resolveSandboxFromQuery,
    getAdobeAccessToken,
    adobeClientIdValue: () => ADOBE_CLIENT_ID.value(),
    adobeImsOrgValue: () => ADOBE_IMS_ORG.value(),
    flowLookup: (...args) => consentFlowLookup.lookupConsentHttpFlow(...args),
    serializeFirestoreRecord,
    sandboxGrantGuard,
  };

  const industryConfigs = [
    { key: 'generic', prefix: 'generic-profile', infra: genericProfileInfraService, store: genericProfileConnectionStore },
    { key: 'travel', prefix: 'travel-profile', infra: travelProfileInfraService, store: travelProfileConnectionStore },
    { key: 'fsi', prefix: 'fsi-profile', infra: fsiProfileInfraService, store: fsiProfileConnectionStore },
    { key: 'telecom', prefix: 'telecom-profile', infra: telecomProfileInfraService, store: telecomProfileConnectionStore },
    { key: 'retail', prefix: 'retail-profile', infra: retailProfileInfraService, store: retailProfileConnectionStore },
    { key: 'media', prefix: 'media-profile', infra: mediaProfileInfraService, store: mediaProfileConnectionStore },
    { key: 'sports', prefix: 'sports-profile', infra: sportsProfileInfraService, store: sportsProfileConnectionStore },
  ];

  for (const cfg of industryConfigs) {
    const industryRoutes = createProfileIndustryRoutes({
      industryKey: cfg.key,
      routePathPrefix: cfg.prefix,
      infraService: cfg.infra,
      connectionStore: cfg.store,
      ctx: profileIndustryRoutesCtx,
    });
    const exportPrefix = cfg.key === 'generic' ? 'generic' : cfg.key;
    routes[`${exportPrefix}ProfileInfraStatus`] = industryRoutes.statusHandler;
    routes[`${exportPrefix}ProfileInfraStep`] = industryRoutes.stepHandler;
    routes[`${exportPrefix}ProfileInfraEnableProfile`] = industryRoutes.enableProfileHandler;
    routes[`${exportPrefix}ProfileInfraFlowLookup`] = industryRoutes.flowLookupHandler;
    routes[`${exportPrefix}ProfileConnectionStore`] = industryRoutes.connectionStoreHandler;
  }

  routes.profileInfraStatusAll = grantedOnRequest('profileInfraStatusAll', {})(profileFnOpts, async (req, res) => {
    setCors(res);
    if (req.method === 'OPTIONS') {
      res.status(204).send('');
      return;
    }
    if (req.method !== 'GET') {
      res.status(405).json({ error: 'Method not allowed' });
      return;
    }
    const sandbox = resolveSandboxFromQuery(req);
    const bypassCache = String(req.query.refresh || '').trim() === '1';
    console.log(
      '[profileInfraStatusAll.http]',
      JSON.stringify({ route: 'GET /api/profile-infra/status-all', sandbox, bypassCache })
    );
    let accessToken;
    try {
      accessToken = await getAdobeAccessToken();
    } catch (e) {
      res.status(500).json({ error: 'Auth failed', detail: String(e.message || e), sandbox });
      return;
    }
    try {
      const payload = await profileInfraStatusAllSvc.runProfileInfraStatusAll({
        sandbox,
        token: accessToken,
        clientId: ADOBE_CLIENT_ID.value(),
        orgId: ADOBE_IMS_ORG.value(),
        bypassCache,
        services: {
          generic: genericProfileInfraService,
          travel: travelProfileInfraService,
          fsi: fsiProfileInfraService,
          telecom: telecomProfileInfraService,
          retail: retailProfileInfraService,
          media: mediaProfileInfraService,
          sports: sportsProfileInfraService,
        },
      });
      let continuationReady = false;
      try {
        continuationReady = Boolean(ADOBE_CLIENT_SECRET.value());
      } catch (e) {
        logFunctionEvent('ERROR', 'profile.preflight.merge_token_secret_failed', {
          correlationId: requestCorrelationId(req),
          errorCode: String(e && e.code || 'MERGE_TOKEN_SECRET_UNAVAILABLE'),
        });
      }
      payload.profileContinuation = {
        ready: continuationReady,
        code: continuationReady ? null : 'MERGE_TOKEN_SECRET_UNAVAILABLE',
      };
      res.status(200).json(payload);
    } catch (e) {
      res.status(500).json({ error: String(e.message || e), sandbox });
    }
  });

/**
 * POST /api/profile/update — streams to the HTTP API connection (body.streaming.url + flowId, sandbox).
 * Default payload matches Profile Viewer: profileStreamingCore.buildProfileStreamPayload (identityMap + root consents/optInOut + _demoemea + demoemea mirror).
 * ECID optional: included in identityMap and identification.core when body.ecid is valid.
 * Optional streamPayloadProfile=operational for slim shape only.
 * Opt-in consentMode=preserve accepts schema-qualified full snapshots: no consent defaults,
 * preferred-language/tenant mirrors, or implicit sibling fields. Submit a schema-supported
 * root testProfile / xdm:testProfile marker (forced true). Missing consent stays unknown.
 * GET /api/profile/table?safeSnapshot=1 uses strict absence checks and advertises this mode.
 * Live receipts indicate inlet acceptance only; callers must not automatically retry.
 *
 * Consent Manager (consent.html) does **not** use this endpoint for “Update consent”: it builds a full DCS
 * envelope client-side and POSTs to `/api/consent/legacy-update` (see consent.js `buildConsentPayload` /
 * `postLegacyConsentUpdate`). The `body.consent` branch here is a compact programmatic shape via
 * `profileStreamingCore.buildConsentXdm` (no idSpecific tree); no in-repo UI currently sends it.
 */
routes.profileUpdateProxy = grantedOnRequest('profileUpdateProxy', { ...bodySandbox, ...PUBLIC_DEMO, mutating: true })(profileFnOpts, async (req, res) => {
  setCors(res);
  const correlationId = requestCorrelationId(req);
  if (typeof res.set === 'function') res.set('x-aep-lab-correlation-id', correlationId);
  else if (typeof res.setHeader === 'function') res.setHeader('x-aep-lab-correlation-id', correlationId);
  if (req.method === 'OPTIONS') {
    res.status(204).send('');
    return;
  }
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }
  const body = req.body && typeof req.body === 'object' ? req.body : {};
  const dryRun = body.dryRun === true || body.dryRun === 'true';
  const email = String(body.email || '').trim();
  const ecid = body.ecid != null ? String(body.ecid).trim() : '';
  const updates = Array.isArray(body.updates) ? body.updates : [];
  const consentRaw = body.consent;
  const hasConsent = consentRaw != null && typeof consentRaw === 'object' && !Array.isArray(consentRaw);
  const sandbox = resolveSandboxForProfileBody(req);
  const consentMode = body.consentMode;
  if (consentMode != null && consentMode !== 'preserve') {
    res.status(400).json({ error: 'Unsupported consentMode. Use "preserve" or omit for legacy behavior.' });
    return;
  }
  if (consentMode === 'preserve' && (hasConsent || body.streamPayloadProfile || body.streaming?.streamPayloadProfile)) {
    res.status(400).json({ error: 'consentMode=preserve requires standard updates[], not consent or operational payloads.' });
    return;
  }

  if (!email) {
    res.status(400).json({ error: 'Email is required (primary identity for consent streaming).' });
    return;
  }
  console.log(
    '[profileUpdateProxy.request]',
    JSON.stringify({
      correlationId,
      requestCorrelationId: correlationId,
      ...profileUpdateRequestLog.summarizeProfileUpdateRequest({ updates, dryRun, hasConsent }),
    }),
  );
  const ecidForPayload = ecid.length >= 10 ? ecid : '';
  if (hasConsent && updates.length > 0) {
    res.status(400).json({ error: 'Send either updates or consent, not both.' });
    return;
  }
  if (!hasConsent && updates.length === 0) {
    res.status(400).json({ error: 'No updates provided (updates[] or consent object).' });
    return;
  }
  const ALLOWED_PERSONAL_TAX_BRACKETS = new Set(['10%', '12%', '22%', '24%', '32%', '35%', '37%']);

  // Industry routing — `?industry=<key>` (or body.industry) tells us
  // which per-industry HTTP API streaming dataflow to write to. When
  // absent we keep the historical default of `generic` so existing
  // callers (Consent Manager, Profile Viewer's old single-target Update
  // button) keep working unchanged. The body's `streaming.{url, flowId,
  // datasetId, schemaId, xdmKey}` STILL win when explicitly set — that
  // is the back-compat path for callers that already do their own
  // connection lookup client-side.
  const INDUSTRY_TO_CONNECTION_STORE = {
    generic: genericProfileConnectionStore,
    travel: travelProfileConnectionStore,
    fsi: fsiProfileConnectionStore,
    telecom: telecomProfileConnectionStore,
    retail: retailProfileConnectionStore,
    media: mediaProfileConnectionStore,
    sports: sportsProfileConnectionStore,
  };
  const requestedIndustryRaw = String(req.query.industry || body.industry || '').trim().toLowerCase();
  const industryKey = requestedIndustryRaw && INDUSTRY_TO_CONNECTION_STORE[requestedIndustryRaw]
    ? requestedIndustryRaw
    : 'generic';
  if (requestedIndustryRaw && !INDUSTRY_TO_CONNECTION_STORE[requestedIndustryRaw]) {
    res.status(400).json({
      error: `Unknown industry "${requestedIndustryRaw}". Supported: ${Object.keys(INDUSTRY_TO_CONNECTION_STORE).join(', ')}.`,
    });
    return;
  }

  const streaming = body.streaming && typeof body.streaming === 'object' ? body.streaming : {};
  // Look up the industry's persisted streaming connection. Body wins
  // when it sets a field; the connection store fills in the gaps. We
  // NEVER overwrite a non-empty body value — that would be a foot-gun
  // for the legacy single-target Update path.
  let industryConnection = null;
  try {
    const getter = profileTableHelpers.resolveConnectionGetter(
      INDUSTRY_TO_CONNECTION_STORE[industryKey],
      industryKey,
    );
    if (getter) {
      industryConnection = await getter(sandbox);
    }
  } catch (lookupErr) {
    console.warn(
      '[profileUpdateProxy.connection-lookup]',
      JSON.stringify({
        industry: industryKey,
        correlationId,
        errorCode: 'CONNECTION_LOOKUP_FAILED',
      }),
    );
  }
  const persistedStreaming =
    industryConnection && industryConnection.streaming && typeof industryConnection.streaming === 'object'
      ? industryConnection.streaming
      : {};

  const streamUrl = String(streaming.url || persistedStreaming.url || '').trim();
  const flowId = String(streaming.flowId || persistedStreaming.flowId || '').trim();
  const datasetId = String(streaming.datasetId || persistedStreaming.datasetId || '').trim();
  const schemaId = String(streaming.schemaId || persistedStreaming.schemaId || '').trim();
  const xdmKey = String(
    streaming.xdmKey || persistedStreaming.xdmKey || '_demoemea',
  ).trim();
  const isAdobeDcsCollection = streamUrl ? /dcs\.adobedc\.net/i.test(streamUrl) : false;
  const hasDatasetAndSchema = Boolean(datasetId && schemaId);
  /** DCS HTTP API inlets require { header, body }; bare JSON returns 400 "header field is mandatory". */
  let useEnvelope =
    streaming.useEnvelope === true ||
    streaming.useEnvelope === 'true' ||
    hasDatasetAndSchema ||
    profileStreamingCore.profileStreamingUseEnvelope(process.env.AEP_PROFILE_STREAMING_ENVELOPE);
  if (isAdobeDcsCollection) {
    useEnvelope = true;
  }
  if (dryRun && hasDatasetAndSchema) {
    useEnvelope = true;
  }

  if (!dryRun && (!streamUrl || !flowId)) {
    res.status(400).json({
      error: `Missing streaming.url (DCS collection URL) and streaming.flowId. In AEP, create an HTTP API streaming dataflow named "${consentInfraService.CONSENT_HTTP_DATAFLOW_NAME}" for dataset "${consentInfraService.CONSENT_DATASET_NAME}", then save URL and Flow ID on the Consent page.`,
    });
    return;
  }
  if (dryRun && !hasDatasetAndSchema) {
    res.status(400).json({
      error:
        'Preview (dryRun) requires streaming.datasetId and streaming.schemaId. Save your HTTP API connection on the Consent page first.',
    });
    return;
  }
  if (useEnvelope && (!datasetId || !schemaId)) {
    res.status(400).json({
      error: isAdobeDcsCollection
        ? 'Adobe DCS expects a header/body envelope (schemaRef, imsOrgId, datasetId). Add Dataset ID and Schema $id from your HTTP API dataflow in Sandbox & streaming connection, run Prepare if needed, click Save connection, then try again.'
        : 'Envelope mode requires streaming.datasetId and streaming.schemaId.',
    });
    return;
  }

  const clientId = ADOBE_CLIENT_ID.value();
  const orgId = ADOBE_IMS_ORG.value();
  const apiKey = String(streaming.apiKey || persistedStreaming.apiKey || '').trim() || clientId;

  let accessToken;
  if (!dryRun) {
    try {
      accessToken = await getAdobeAccessToken();
    } catch (e) {
      res.status(500).json({ error: 'Auth failed', detail: String(e.message || e) });
      return;
    }
  }

  let demoemea;
  let applied = 0;
  const skippedPaths = [];
  const rootExtras = {};
  let sourceLabel = 'Firebase profile update';
  let successMessage;
  /** @type {Array<{ sourcePath: string, relativePath: string, underRootMixin: boolean }> | null} */
  let appliedPathsDetail = null;

  if (hasConsent) {
    const c = consentRaw;
    const fragment = profileStreamingCore.buildConsentXdm(email, {
      marketingConsent: c.marketingConsent,
      channelOptInOut: c.channelOptInOut,
      channels: c.channels,
      dataCollection: c.dataCollection,
      dataSharing: c.dataSharing,
      contentPersonalization: c.contentPersonalization,
    });
    demoemea = {
      identification: {
        core: {
          email,
          ...(ecidForPayload ? { ecid: ecidForPayload } : {}),
        },
      },
      consents: fragment._demoemea.consents,
      optInOut: fragment._demoemea.optInOut,
    };
    applied = 1;
    sourceLabel = 'Programmatic consent (body.consent)';
    successMessage = 'Profile update accepted (consent object). Re-query to see changes.';
  } else {
    demoemea = {
      identification: {
        core: {
          email,
          ...(ecidForPayload ? { ecid: ecidForPayload } : {}),
        },
      },
    };
    appliedPathsDetail = [];
    for (const u of updates) {
      const rawPath = u?.path != null ? String(u.path).trim() : '';
      const valueType = u?.valueType != null ? String(u.valueType).trim().toLowerCase() : '';
      let path = rawPath
        .replace(/^(_demoemea\.|xdm:demoss\.)/i, '')
        .replace(/^demoemea\./i, '');
      const tenantPrefix = `${xdmKey}.`;
      const explicitTenant = rawPath.startsWith(tenantPrefix);
      if (consentMode === 'preserve') {
        path = explicitTenant ? rawPath.slice(tenantPrefix.length) : rawPath;
        if (!path || path.split('.').some((key) => ['__proto__', 'prototype', 'constructor'].includes(key))) {
          res.status(400).json({ error: 'Unsafe profile update path.' });
          return;
        }
      }
      if (!path) {
        if (rawPath) skippedPaths.push(rawPath);
        continue;
      }
      const val = u.value;
      let out = val !== undefined && val !== null ? val : '';
      if (typeof out === 'string') {
        out = profileStreamingCore.normalizeProfileUpdateDateString(path, out);
      }
      if (valueType === 'boolean') {
        if (typeof out === 'string') {
          const n = out.trim().toLowerCase();
          out = n === 'true' || n === '1' || n === 'yes' || n === 'y';
        } else {
          out = Boolean(out);
        }
      } else if (valueType === 'number') {
        if (typeof out === 'string') {
          const n = Number(out.trim());
          out = Number.isFinite(n) ? n : out;
        }
      } else if (valueType === 'null') {
        if (typeof out === 'string' && out.trim() === '') out = null;
      }
      if (path.toLowerCase() === 'personalfinances.personaltaxprofile.taxbracket') {
        const normalized =
          typeof out === 'string'
            ? (/^\d+$/.test(out.trim()) ? `${out.trim()}%` : out.trim())
            : String(out == null ? '' : out).trim();
        if (!ALLOWED_PERSONAL_TAX_BRACKETS.has(normalized)) {
          res.status(400).json({
            error:
              `Invalid personalTaxProfile.taxBracket "${normalized || String(out)}". ` +
              `Allowed values: ${Array.from(ALLOWED_PERSONAL_TAX_BRACKETS).join(', ')}.`,
            invalidPath: rawPath || path,
            allowedValues: Array.from(ALLOWED_PERSONAL_TAX_BRACKETS),
          });
          return;
        }
        out = normalized;
      }
      const top = path.split('.')[0];
      // Safe callers send schema-qualified paths; only the configured tenant prefix is stripped.
      const underRootMixin = consentMode === 'preserve'
        ? !explicitTenant
        : profileStreamingCore.PROFILE_STREAM_ROOT_PATH_PREFIXES.has(top);
      const target = underRootMixin ? rootExtras : demoemea;
      if (
        typeof out === 'string' &&
        valueType !== 'string' &&
        !profileStreamingCore.isDigitStringSchemaLeafPath(path) &&
        out.trim() !== '' &&
        /^\d+$/.test(out)
      ) {
        profileStreamingCore.setByPath(target, path, parseInt(out, 10));
      } else {
        profileStreamingCore.setByPath(target, path, out);
      }
      applied++;
      appliedPathsDetail.push({ sourcePath: rawPath, relativePath: path, underRootMixin });
    }
    if (applied === 0) {
      res.status(400).json({
        error: 'No valid attribute paths after stripping tenant prefix.',
        skippedPaths,
      });
      return;
    }
    if (demoemea.profilePlaceContext !== undefined) {
      // Full-snapshot updates re-send the stored geohash; re-derive it so a lat/lon edit never 400s.
      const placeResult = profilePlaceContext.normalizeProfilePlaceContext(demoemea.profilePlaceContext, {
        defaultSource: 'profile-update',
        replaceGeohash: true,
      });
      if (!placeResult.ok) {
        res.status(400).json({
          error: placeResult.error,
          invalidPath: `_demoemea.profilePlaceContext.${placeResult.leaf}`,
        });
        return;
      }
      demoemea.profilePlaceContext = placeResult.value;
    }
    successMessage = `Profile update accepted (${applied} field(s)).`;
  }

  if (!hasConsent && consentMode !== 'preserve') {
    profileStreamingCore.mirrorPreferredLanguageDemoSchema(demoemea, rootExtras);
  }
  if (consentMode === 'preserve') {
    const markers = ['testProfile', 'xdm:testProfile'].filter((key) => Object.prototype.hasOwnProperty.call(rootExtras, key));
    if (!markers.length) {
      res.status(400).json({ error: 'consentMode=preserve requires a schema-supported root testProfile marker.' });
      return;
    }
    for (const key of markers) rootExtras[key] = true;
  }

  const normPayloadProfile = String(
    body.streamPayloadProfile || streaming.streamPayloadProfile || '',
  )
    .toLowerCase()
    .replace(/[-_\s]/g, '');
  const useOperationalConsent =
    normPayloadProfile === 'operational' ||
    normPayloadProfile === 'dcsoperational';
  const useOperationalProfileUnion =
    normPayloadProfile === 'operationalprofile' ||
    normPayloadProfile === 'operationalprofileunion';

  const envelopeSourceName =
    String(streaming.flowName || streaming.sourceName || '').trim() || sourceLabel;

  const streamingTarget = {
    transport: 'aep-http-api-dcs',
    idType: 'datasetId',
    collectionUrl: streamUrl || null,
    flowId: flowId || null,
    datasetId: datasetId || null,
    schemaId: schemaId || null,
    xdmKey: xdmKey || '_demoemea',
    industry: industryKey,
    note:
      'Profile updates POST to the Adobe DCS HTTP API collection URL with x-adobe-flow-id (dataflow/inlet). ' +
      'The envelope header carries an AEP Dataset ID and Schema $id — not an Adobe Experience Platform Edge datastream ID. ' +
      'Experience events from this demo use a separate Edge datastream via POST /api/events/generator.',
  };

  /** @type {object} */
  let payload;
  let payloadFormat;
  let streamPayloadProfileLabel = 'standard';
  if (useOperationalConsent && useEnvelope) {
    const xdmEntity = profileStreamingCore.buildOperationalConsentXdmEntity(demoemea, email, ecidForPayload, rootExtras);
    payload = profileStreamingCore.buildProfileStreamingEnvelope(xdmEntity, orgId, envelopeSourceName, datasetId, schemaId);
    payloadFormat = 'envelope';
    streamPayloadProfileLabel = 'operational-consent';
  } else if (useOperationalProfileUnion && useEnvelope) {
    const xdmEntity = profileStreamingCore.buildOperationalProfileUnionXdmEntity(
      demoemea,
      email,
      ecidForPayload,
      xdmKey,
      rootExtras,
    );
    payload = profileStreamingCore.buildProfileStreamingEnvelope(xdmEntity, orgId, envelopeSourceName, datasetId, schemaId);
    payloadFormat = 'envelope';
    streamPayloadProfileLabel = 'operational-profile-union';
  } else {
    const built = profileStreamingCore.buildProfileStreamPayload(
      demoemea,
      email,
      ecidForPayload,
      xdmKey,
      orgId,
      sourceLabel,
      rootExtras,
      { useEnvelope, datasetId, schemaId, consentMode },
    );
    payload = built.payload;
    payloadFormat = built.format;
  }

  let wireBody;
  try {
    wireBody = JSON.stringify(payload);
  } catch (e) {
    logFunctionEvent('ERROR', 'profile.update.stream_request_failed', {
      correlationId, requestCorrelationId: correlationId, industry: industryKey,
      outcome: 'transport-failed', errorCode: 'STREAM_SERIALIZATION_FAILED',
    });
    res.status(502).json({ error: String(e.message || e), correlationId });
    return;
  }
  const payloadLogSummary = {
    correlationId,
    requestCorrelationId: correlationId,
    dryRun,
    industry: industryKey,
    streamPayloadProfile: streamPayloadProfileLabel,
    ...profileUpdateRequestLog.buildPayloadLogEntry({
      wireBody, target: { flowId, datasetId, schemaId, xdmKey: xdmKey || '_demoemea' },
    }),
  };

  if (dryRun) {
    console.log('[profileUpdateProxy.result]', JSON.stringify({ ...payloadLogSummary, outcome: 'dryRun' }));
    res.status(200).json({
      ok: true,
      correlationId,
      dryRun: true,
      payloadFormat,
      streamPayloadProfile: streamPayloadProfileLabel,
      streamingTarget,
      envelope: payload,
      imsOrgId: orgId,
      industry: industryKey,
      note:
        consentMode === 'preserve'
          ? 'Safe snapshot: explicit schema-qualified fields only; no default opt-ins. Preview is not inlet acceptance or UPS verification.'
          : streamPayloadProfileLabel === 'operational-consent'
          ? 'Operational consent payload (explicit streamPayloadProfile only).'
          : streamPayloadProfileLabel === 'operational-profile-union'
            ? 'Operational Profile union payload (root person/address + _demoemea tenant leaves, identityMap retained).'
            : payloadFormat === 'envelope'
              ? 'Standard streaming: identityMap (Email primary; ECID when body.ecid set), root consents/optInOut from merged tenant, _demoemea + demoemea mirror, root person.* from form.'
              : undefined,
    });
    return;
  }

  const headers = profileStreamingCore.buildProfileDcsStreamingHeaders(accessToken, sandbox, flowId, apiKey);
  logFunctionEvent('INFO', 'profile.update.stream_pre_send', payloadLogSummary);

  let streamRes;
  let rawText;
  try {
    streamRes = await fetch(streamUrl, {
      method: 'POST',
      headers,
      body: wireBody,
    });
    rawText = await streamRes.text();
  } catch (e) {
    logFunctionEvent('ERROR', 'profile.update.stream_request_failed', {
      ...payloadLogSummary, outcome: 'transport-failed', errorCode: 'STREAM_REQUEST_FAILED',
    });
    res.status(502).json({ error: String(e.message || e), correlationId });
    return;
  }

  const { parsed: data, streamErrors, streamWarnings } = profileStreamingCore.parseStreamingCollectionResponse(streamRes.status, rawText);

  const rejected = !streamRes.ok || streamErrors.length > 0;
  logFunctionEvent(rejected ? 'ERROR' : 'INFO', `profile.update.stream_${rejected ? 'rejected' : 'accepted'}`, {
    ...payloadLogSummary,
    ...summarizeProfileStreamReceipt(data, {
      status: streamRes.status,
      errorCount: streamErrors.length, warningCount: streamWarnings.length,
    }),
    outcome: rejected ? 'rejected' : 'accepted',
    upsVerified: false,
  });

  if (!streamRes.ok || streamErrors.length > 0) {
    res.status(502).json({
      correlationId,
      error: streamErrors.length ? streamErrors.join(' ') : 'Streaming failed',
      streamingStatus: streamRes.status,
      streamingResponse: data,
      sentToAep: payload,
      payloadFormat,
      streamPayloadProfile: streamPayloadProfileLabel,
      streamingTarget,
      requestHeaders: profileStreamingCore.redactedProfileDcsRequestHeaders(headers),
      industry: industryKey,
    });
    return;
  }

  // Hotspots read place from the Firestore geo mirror (Query Service cannot serve them), so a
  // successful live update refreshes the mirrored last-known place. Mirror failures are
  // reported in the response and never fail an update AEP already accepted.
  const geoMirrorResult = geoMirror && demoemea
    ? await geoMirror.recordProfilePlace({ sandbox, email, ecid: ecidForPayload, place: demoemea.profilePlaceContext })
    : undefined;
  if (geoMirrorResult && geoMirrorResult.error) {
    logFunctionEvent('WARNING', 'profile.update.geo_mirror_failed', {
      correlationId, errorCode: 'GEO_MIRROR_WRITE_FAILED',
    });
  }

  res.status(200).json({
    ok: true,
    correlationId,
    message: successMessage,
    ...(consentMode === 'preserve' ? {
      accepted: true,
      upsVerified: false,
      consentMode,
      receipt: { stage: 'inlet-accepted', upsVerified: false, retrySafe: false },
    } : {}),
    sentToAep: payload,
    payloadFormat,
    streamPayloadProfile: streamPayloadProfileLabel,
    streamingTarget,
    streamingResponse: data,
    streamingWarning: streamWarnings.length ? streamWarnings.join(' ') : undefined,
    requestHeaders: profileStreamingCore.redactedProfileDcsRequestHeaders(headers),
    industry: industryKey,
    ...(appliedPathsDetail && appliedPathsDetail.length ? { appliedPathsDetail } : {}),
    ...(geoMirrorResult ? { geoMirror: geoMirrorResult } : {}),
  });
});

/**
 * POST /api/profile/generate — stream a sample profile (Generate Profiles page). Same body as local Express.
 */
routes.profileGenerateProxy = grantedOnRequest('profileGenerateProxy', { ...bodySandbox, ...PUBLIC_DEMO, mutating: true })(profileFnOpts, async (req, res) => {
  return profileGenerateService.handleProfileGenerate(req, res, {
    setCors,
    resolveSandboxForProfileBody,
    getAdobeAccessToken,
    getMergeTokenSecret: () => ADOBE_CLIENT_SECRET.value(),
    clientId: ADOBE_CLIENT_ID.value(),
    orgId: ADOBE_IMS_ORG.value(),
    geoMirror,
    demoAuthDeps: {
      labWorkspaceAuthService: require('./labWorkspaceAuthService'),
      sandboxGrantGuard,
    },
  });
});

/**
 * POST /api/consent/legacy-update — mirrors the old firebaseFunctions consent-manager flow exactly.
 * Client builds the full DCS payload (header + body + xdmEntity) and sends it here.
 * This function only adds auth headers and forwards the payload to DCS — no server-side XDM building.
 *
 * Body: { payload: { header, body }, collectionUrl, flowId?, sandbox?, dryRun? }
 */
routes.consentManagerLegacyUpdate = grantedOnRequest('consentManagerLegacyUpdate', { ...bodySandbox, ...PUBLIC_DEMO, mutating: true })(profileFnOpts, async (req, res) => {
  setCors(res);
  if (req.method === 'OPTIONS') {
    res.status(204).send('');
    return;
  }
  if (req.method !== 'POST') {
    res.status(405).json({ ok: false, success: false, error: 'Method not allowed' });
    return;
  }
  const body = req.body && typeof req.body === 'object' ? req.body : {};
  const dryRun = body.dryRun === true || body.dryRun === 'true';
  const sandbox = resolveSandboxForProfileBody(req);

  const payload = body.payload;
  if (!payload || typeof payload !== 'object' || !payload.header || !payload.body) {
    res.status(400).json({
      ok: false,
      success: false,
      error: 'payload object with header + body is required (client-built DCS envelope).',
    });
    return;
  }

  const orgId = ADOBE_IMS_ORG.value();
  if (payload.header && (!payload.header.imsOrgId || String(payload.header.imsOrgId).trim() === '')) {
    payload.header.imsOrgId = orgId;
  }

  if (dryRun) {
    res.status(200).json({
      ok: true,
      success: true,
      dryRun: true,
      payload,
      note: 'Client-built DCS payload (same shape as old Firebase consent-manager). Ready to send.',
    });
    return;
  }

  const collectionUrl = String(body.collectionUrl || '').trim();
  if (!collectionUrl) {
    res.status(400).json({
      ok: false,
      success: false,
      error: 'collectionUrl (DCS collection URL) is required for live update.',
    });
    return;
  }

  let accessToken;
  try {
    accessToken = await getAdobeAccessToken();
  } catch (e) {
    res.status(500).json({ ok: false, success: false, error: 'Auth failed', detail: String(e.message || e) });
    return;
  }

  const flowId = String(body.flowId || '').trim();
  const apiKey = ADOBE_CLIENT_ID.value();
  const headers = consentManagerLegacy.buildLegacyConsentDcsHeaders(accessToken, sandbox, flowId, apiKey, orgId);

  let streamRes;
  let rawText;
  try {
    streamRes = await fetch(collectionUrl, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
    });
    rawText = await streamRes.text();
  } catch (e) {
    res.status(502).json({ ok: false, success: false, error: String(e.message || e) });
    return;
  }

  const { parsed: data, streamErrors, streamWarnings } = profileStreamingCore.parseStreamingCollectionResponse(streamRes.status, rawText);

  if (!streamRes.ok || streamErrors.length > 0) {
    res.status(502).json({
      ok: false,
      success: false,
      error: streamErrors.length ? streamErrors.join(' ') : 'Streaming failed',
      streamingStatus: streamRes.status,
      streamingResponse: data,
      sentToAep: payload,
      requestHeaders: consentManagerLegacy.redactLegacyConsentDcsHeaders(headers),
    });
    return;
  }

  res.status(200).json({
    ok: true,
    success: true,
    message: 'Consent update sent successfully.',
    sentToAep: payload,
    streamingResponse: data,
    streamingWarning: streamWarnings.length ? streamWarnings.join(' ') : undefined,
    requestHeaders: consentManagerLegacy.redactLegacyConsentDcsHeaders(headers),
  });
});


/** GET /api/profile/audiences */
routes.profileAudiencesProxy = grantedOnRequest('profileAudiencesProxy', { ...PUBLIC_DEMO })(profileFnOpts, async (req, res) => {
  setCors(res);
  if (req.method === 'OPTIONS') {
    res.status(204).send('');
    return;
  }
  if (req.method !== 'GET') {
    res.status(405).json({ error: 'Method not allowed', realized: [], exited: [] });
    return;
  }
  const identifier = String(req.query.identifier || req.query.email || '').trim();
  const namespace = String(req.query.namespace || 'email').trim().toLowerCase();
  const sandbox = resolveSandboxFromQuery(req);
  if (!identifier) {
    res.status(400).json({ error: 'Missing identifier. Use ?identifier=…&namespace=email|ecid|crmId|loyaltyId|phone', realized: [], exited: [] });
    return;
  }
  let accessToken;
  try {
    accessToken = await getAdobeAccessToken();
  } catch (e) {
    res.status(500).json({ error: 'Auth failed', detail: String(e.message || e), realized: [], exited: [] });
    return;
  }
  const clientId = ADOBE_CLIENT_ID.value();
  const orgId = ADOBE_IMS_ORG.value();
  try {
    const payload = await profileAudiences.buildAudiencesPayload(identifier, sandbox, accessToken, clientId, orgId, namespace);
    res.status(200).json(payload);
  } catch (e) {
    res.status(500).json({ error: String(e.message || e), realized: [], exited: [] });
  }
});

/** GET /api/profile/consent */
routes.profileConsentProxy = grantedOnRequest('profileConsentProxy', { ...PUBLIC_DEMO })(profileFnOpts, async (req, res) => {
  setCors(res);
  if (req.method === 'OPTIONS') {
    res.status(204).send('');
    return;
  }
  if (req.method !== 'GET') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }
  const sandbox = resolveSandboxFromQuery(req);
  const identifier = String(req.query.identifier || req.query.email || '').trim();
  const namespace = String(req.query.namespace || 'email').trim().toLowerCase();
  if (!identifier) {
    res.status(400).json({
      error: 'Missing identifier. Use ?email=… or ?identifier=…&namespace=email|ecid|crmId|loyaltyId|phone',
    });
    return;
  }
  let accessToken;
  try {
    accessToken = await getAdobeAccessToken();
  } catch (e) {
    res.status(500).json({ error: 'Auth failed', detail: String(e.message || e) });
    return;
  }
  const clientId = ADOBE_CLIENT_ID.value();
  const orgId = ADOBE_IMS_ORG.value();
  try {
    const ups = await profileTableHelpers.fetchUpsProfileEntities(identifier, sandbox, accessToken, clientId, orgId, namespace);
    const payload = profileConsentPayload.buildConsentGetPayload(identifier, ups);
    res.status(200).json(payload);
  } catch (e) {
    res.status(500).json({ error: String(e.message || e) });
  }
});

/** GET /api/profile/events */
routes.profileEventsProxy = grantedOnRequest('profileEventsProxy', { ...PUBLIC_DEMO })(profileFnOpts, async (req, res) => {
  setCors(res);
  res.set('Cache-Control', 'private, no-store, max-age=0');
  if (req.method === 'OPTIONS') {
    res.status(204).send('');
    return;
  }
  if (req.method !== 'GET') {
    res.status(405).json({ error: 'Method not allowed', events: [] });
    return;
  }
  const identifier = String(req.query.identifier || req.query.email || '').trim();
  const namespace = String(req.query.namespace || 'email').trim().toLowerCase();
  const sandbox = resolveSandboxFromQuery(req);
  if (!identifier) {
    res.status(400).json({ error: 'Missing identifier. Use ?identifier=…&namespace=email|ecid|crmId|loyaltyId|phone', events: [] });
    return;
  }
  let accessToken;
  try {
    accessToken = await getAdobeAccessToken();
  } catch (e) {
    res.status(500).json({ error: 'Auth failed', detail: String(e.message || e), events: [] });
    return;
  }
  const clientId = ADOBE_CLIENT_ID.value();
  const orgId = ADOBE_IMS_ORG.value();
  try {
    const payload = await profileEventsService.buildEventsPayload(identifier, namespace, sandbox, accessToken, clientId, orgId, {
      realtime: req.query.realtime === 'true',
    });
    res.status(200).json(payload);
  } catch (e) {
    res.status(500).json({ error: String(e.message || e), events: [] });
  }
});

  return routes;
}

module.exports = { registerProfileRoutes };
