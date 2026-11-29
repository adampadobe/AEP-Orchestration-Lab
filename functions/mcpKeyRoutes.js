/**
 * Self-service MCP API key routes — GET/POST/DELETE /api/lab/mcp-keys
 * Multiple named active keys per user per sandbox (?sandbox= on GET/POST).
 */

/**
 * @param {object} deps
 * @returns {Record<string, import('firebase-functions/v2/https').HttpsFunction>}
 */
function registerMcpKeyRoutes(deps) {
  const {
    onRequest,
    CONSENT_STORE_FN_OPTS,
    setCors,
    labUserSandboxStore,
    mcpApiKeyStore,
    labWorkspaceAuthService,
    getAdobeAccessToken,
    ADOBE_CLIENT_ID,
    ADOBE_IMS_ORG,
    sandboxesList,
    sandboxGrantGuard,
    sandboxAccessService,
  } = deps;

  const routes = {};

  async function requireApprovedLabUser(req) {
    const uid = await labUserSandboxStore.verifyIdTokenFromRequest(req);
    if (!uid) {
      return { error: { status: 401, body: { ok: false, error: 'Firebase Auth required (lab sign-in).' } } };
    }

    const authHeader = String(req.get('authorization') || req.get('Authorization') || '');
    const bearer = authHeader.match(/^Bearer\s+(.+)$/i);
    const idToken = bearer ? String(bearer[1] || '').trim() : '';
    try {
      const access = await labWorkspaceAuthService.getLabAccessStatusFromIdTokenRequest({ idToken });
      const status = String(access && access.status || '');
      if (status !== 'approved' && status !== 'not_applicable') {
        return {
          error: {
            status: 403,
            body: {
              ok: false,
              error: 'Lab access must be approved before generating MCP API keys.',
              labAccessStatus: status,
            },
          },
        };
      }
    } catch (e) {
      return {
        error: {
          status: Number(e && e.status) || 401,
          body: { ok: false, error: String(e && e.message ? e.message : e) },
        },
      };
    }

    let email = '';
    let displayName = '';
    try {
      const admin = require('firebase-admin');
      if (!admin.apps.length) admin.initializeApp();
      const dec = await admin.auth().verifyIdToken(idToken);
      email = String(dec.email || '').trim();
      displayName = String(dec.name || dec.email || '').trim();
    } catch (_e) {
      /* optional */
    }

    return { uid, email, displayName };
  }

  async function fetchActiveSandboxNames() {
    if (!getAdobeAccessToken || !sandboxesList) return null;
    try {
      const token = await getAdobeAccessToken();
      const clientId = ADOBE_CLIENT_ID && typeof ADOBE_CLIENT_ID.value === 'function'
        ? ADOBE_CLIENT_ID.value()
        : '';
      const orgId = ADOBE_IMS_ORG && typeof ADOBE_IMS_ORG.value === 'function'
        ? ADOBE_IMS_ORG.value()
        : '';
      if (!token || !clientId || !orgId) return null;
      const list = await sandboxesList.listActiveSandboxes(token, clientId, orgId);
      const names = list.map((s) => String(s.name || '').toLowerCase()).filter(Boolean);
      return names.length > 0 ? names : null;
    } catch (_e) {
      return null;
    }
  }

  /** Resolves null when allowed (or no guard is wired), else { status, body }. */
  async function requireSandboxGrant(uid, email, sandbox) {
    if (!sandboxGrantGuard || typeof sandboxGrantGuard.checkPrincipalGrant !== 'function') return null;
    let result;
    try {
      result = await sandboxGrantGuard.checkPrincipalGrant(
        { uid, email, authSource: 'id_token' },
        sandbox,
        { fn: 'labMcpKeys', mutating: true },
      );
    } catch (_e) {
      return {
        status: 503,
        body: { ok: false, code: 'SANDBOX_GRANT_UNAVAILABLE', error: 'Sandbox grant verification is temporarily unavailable.' },
      };
    }
    if (result && result.ok) return null;
    return {
      status: Number(result && result.status) || 403,
      body: {
        ok: false,
        code: (result && result.code) || 'SANDBOX_GRANT_REQUIRED',
        error: (result && result.message) || `An active sandbox grant for "${sandbox}" is required.`,
      },
    };
  }

  async function grantedSandboxesFor(uid) {
    if (!sandboxAccessService || typeof sandboxAccessService.getGrantedSandboxes !== 'function') return undefined;
    try {
      const granted = await sandboxAccessService.getGrantedSandboxes(uid);
      return Array.isArray(granted) ? granted : [];
    } catch (_e) {
      return null;
    }
  }

  function sandboxFromRequest(req, body) {
    const fromQuery = req.query && req.query.sandbox;
    const fromBody = body && (body.sandbox || (Array.isArray(body.sandboxes) ? body.sandboxes[0] : ''));
    return mcpApiKeyStore.normalizeSandboxName(fromQuery || fromBody || '');
  }

  routes.labMcpKeys = onRequest(CONSENT_STORE_FN_OPTS, async (req, res) => {
    setCors(res, 'GET, POST, DELETE, OPTIONS');
    if (req.method === 'OPTIONS') {
      res.status(204).send('');
      return;
    }

    const authResult = await requireApprovedLabUser(req);
    if (authResult.error) {
      res.status(authResult.error.status).json(authResult.error.body);
      return;
    }
    const { uid, email, displayName } = authResult;

    if (req.method === 'GET') {
      try {
        const keys = await mcpApiKeyStore.listKeysForUser(uid);
        const sandbox = sandboxFromRequest(req, null);
        const currentKey = sandbox
          ? mcpApiKeyStore.pickKeyForSandbox(keys, sandbox)
          : mcpApiKeyStore.pickCurrentKey(keys);
        const profile = await labUserSandboxStore.getWorkspaceProfile(uid);
        const activeSandboxNames = await fetchActiveSandboxNames();
        const grantedSandboxes = await grantedSandboxesFor(uid);
        res.status(200).json({
          ok: true,
          ...(grantedSandboxes !== undefined && { grantedSandboxes }),
          keys,
          currentKey,
          sandbox: sandbox || null,
          activeSandboxNames: activeSandboxNames || [],
          workspaceSandboxes: mcpApiKeyStore.workspaceSandboxCandidates(profile, { email }),
          workspaceProfileComplete: !!(profile && profile.workspaceSlug),
          maxActiveKeysPerSandbox: mcpApiKeyStore.MAX_ACTIVE_KEYS_PER_SANDBOX,
          firstRunHint: 'After connecting Coworker, run lab_mcp_first_run_setup to configure workspace slug and RTDB foundations.',
        });
      } catch (e) {
        res.status(500).json({ ok: false, error: String(e.message || e) });
      }
      return;
    }

    if (req.method === 'POST') {
      const body = req.body && typeof req.body === 'object' ? req.body : {};
      const rawPath = String(req.path || req.url || '').split('?')[0];
      const action = String(
        body.action ||
        (req.query && req.query.action) ||
        (rawPath.endsWith('/rotate') ? 'rotate' : ''),
      ).trim().toLowerCase();
      const rotateKeyId = String(
        body.keyId || (req.query && req.query.keyId) || '',
      ).trim();

      if (action === 'rotate') {
        if (!rotateKeyId) {
          res.status(400).json({ ok: false, error: 'keyId is required for rotate' });
          return;
        }
        try {
          if (sandboxGrantGuard) {
            const keys = await mcpApiKeyStore.listKeysForUser(uid);
            const existing = (keys || []).find((k) => k && k.keyId === rotateKeyId);
            const storedSandboxes = existing
              ? [existing.sandbox, ...(Array.isArray(existing.allowedSandboxes) ? existing.allowedSandboxes : [])]
                .map((sb) => mcpApiKeyStore.normalizeSandboxName(sb || ''))
                .filter((sb, i, all) => sb && all.indexOf(sb) === i)
              : [];
            // Unknown key IDs fall through so rotateKey reports its own ownership/404 error.
            for (const storedSandbox of storedSandboxes) {
              const denied = await requireSandboxGrant(uid, email, storedSandbox);
              if (denied) {
                res.status(denied.status).json(denied.body);
                return;
              }
            }
          }
          const rotated = await mcpApiKeyStore.rotateKey(uid, rotateKeyId);
          res.status(200).json({
            ok: true,
            key: rotated.key,
            keyId: rotated.keyId,
            keyPrefix: rotated.keyPrefix,
            sandbox: rotated.sandbox,
            allowedSandboxes: rotated.allowedSandboxes,
            keyLabel: rotated.keyLabel,
            rotatedAt: rotated.rotatedAt,
            warning: 'Copy this key now. The previous key no longer works.',
          });
        } catch (e) {
          const status = Number(e && e.status) || 400;
          res.status(status).json({ ok: false, error: String(e.message || e) });
        }
        return;
      }

      const sandbox = sandboxFromRequest(req, body);
      if (!sandbox) {
        res.status(400).json({ ok: false, error: 'sandbox query parameter or body field is required' });
        return;
      }
      const denied = await requireSandboxGrant(uid, email, sandbox);
      if (denied) {
        res.status(denied.status).json(denied.body);
        return;
      }
      try {
        const profile = await labUserSandboxStore.getWorkspaceProfile(uid);
        const activeSandboxNames = await fetchActiveSandboxNames();
        const created = await mcpApiKeyStore.createKey({
          uid,
          email,
          displayName,
          sandbox,
          keyLabel: body.keyLabel,
          profile,
          activeSandboxNames: activeSandboxNames || undefined,
          trustedLabUser: true,
        });
        res.status(201).json({
          ok: true,
          key: created.key,
          keyId: created.keyId,
          keyPrefix: created.keyPrefix,
          sandbox: created.sandbox,
          allowedSandboxes: created.allowedSandboxes,
          keyLabel: created.keyLabel,
          principalLabel: created.principalLabel,
          createdAt: created.createdAt,
          warning: 'Copy this key now. It will not be shown again.',
        });
      } catch (e) {
        const status = Number(e && e.status) || 400;
        const bodyOut = { ok: false, error: String(e.message || e) };
        if (e && e.keyId) bodyOut.existingKeyId = e.keyId;
        res.status(status).json(bodyOut);
      }
      return;
    }

    if (req.method === 'DELETE') {
      const keyId = String(
        (req.query && req.query.keyId) ||
        (req.body && req.body.keyId) ||
        '',
      ).trim();
      if (!keyId) {
        res.status(400).json({ ok: false, error: 'keyId query parameter or body field is required' });
        return;
      }
      try {
        const result = await mcpApiKeyStore.revokeKey(uid, keyId);
        res.status(200).json({ ok: true, ...result });
      } catch (e) {
        const status = Number(e && e.status) || 400;
        res.status(status).json({ ok: false, error: String(e.message || e) });
      }
      return;
    }

    res.status(405).json({ error: 'Method not allowed' });
  });

  return routes;
}

module.exports = { registerMcpKeyRoutes };
