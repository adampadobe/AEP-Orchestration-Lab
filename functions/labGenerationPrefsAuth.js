/**
 * Resolve Firebase uid for /api/lab/generation-prefs* from Bearer ID token or MCP API key.
 */

const labUserSandboxStore = require('./labUserSandboxStore');
const mcpApiKeyStore = require('./mcpApiKeyStore');
const { checkSandboxGrant, resolveLabImsPrincipal } = require('./labImsPrincipalAuth');

const MCP_KEY_HEADER = 'x-aep-lab-mcp-key';

/**
 * @param {import('firebase-functions/v2/https').Request} req
 * @param {object} deps
 * @param {import('./labWorkspaceAuthService')} deps.labWorkspaceAuthService
 * @returns {Promise<{ ok: true, uid: string, authSource: 'firebase'|'mcp_key'|'ims', principalEmail?: string | null, keySandbox?: string | null } | { ok: false, status: number, body: object }>}
 */
async function resolveGenerationPrefsPrincipal(req, deps) {
  const { labWorkspaceAuthService } = deps;
  if (deps.requireSignedIn) {
    const claims = await (deps.labUserSandboxStore || labUserSandboxStore).verifyIdTokenClaimsFromRequest(req);
    if (!claims || claims.isAnonymous || !claims.uid) {
      return { ok: false, status: 401, body: { ok: false, code: 'LAB_SIGN_IN_REQUIRED',
        error: 'Sign in to the Lab before creating a profile. Anonymous allocation is not supported.' } };
    }
    if (req.headers[MCP_KEY_HEADER] || req.headers['x-gw-ims-org-id']) {
      return { ok: false, status: 400, body: { error: 'Browser creation requires Firebase Lab sign-in only.' } };
    }
  }

  const mcpKey = String(req.headers[MCP_KEY_HEADER] || req.headers['X-AEP-Lab-Mcp-Key'] || '').trim();
  if (mcpKey) {
    const keyAuth = await (deps.mcpApiKeyStore || mcpApiKeyStore).validateUserApiKey(mcpKey);
    if (!keyAuth.ok || !keyAuth.principalUid) {
      return {
        ok: false,
        status: 403,
        body: {
          ok: false,
          error: 'Invalid or revoked MCP API key.',
          code: 'MCP_KEY_INVALID_OR_REVOKED',
        },
      };
    }
    const principal = {
      ok: true,
      uid: keyAuth.principalUid,
      authSource: 'mcp_key',
      keyId: keyAuth.keyId || null,
      principalEmail: keyAuth.principalEmail || null,
      keySandbox: keyAuth.sandbox || null,
    };
    if (principal.keySandbox) {
      const denied = await checkSandboxGrant(deps, principal, principal.keySandbox, {
        fn: deps.grantFn || 'labGenerationPrefs',
        mutating: req.method !== 'GET',
      });
      if (denied) return denied;
      if (deps.sandboxGrantGuard) principal.grantCheckedSandbox = String(principal.keySandbox).toLowerCase();
    }
    return principal;
  }

  if (req.headers['x-gw-ims-org-id']) {
    return resolveLabImsPrincipal(req, deps);
  }

  const uid = await (deps.labUserSandboxStore || labUserSandboxStore).verifyIdTokenFromRequest(req);
  if (!uid) {
    return {
      ok: false,
      status: 401,
      body: { ok: false, error: 'Firebase Auth or X-AEP-Lab-Mcp-Key required.' },
    };
  }

  const authHeader = String(req.get('authorization') || req.get('Authorization') || '');
  const bearer = authHeader.match(/^Bearer\s+(.+)$/i);
  const idToken = bearer ? String(bearer[1] || '').trim() : '';
  if (idToken && labWorkspaceAuthService) {
    try {
      const access = await labWorkspaceAuthService.getLabAccessStatusFromIdTokenRequest({ idToken });
      const status = String(access && access.status || '');
      if (status !== 'approved' && status !== 'not_applicable') {
        return {
          ok: false,
          status: 403,
          body: {
            ok: false,
            error: 'Lab access must be approved before using profile generation prefs.',
            labAccessStatus: status,
          },
        };
      }
    } catch (e) {
      return {
        ok: false,
        status: Number(e && e.status) || 401,
        body: { ok: false, error: String(e && e.message ? e.message : e) },
      };
    }
  }

  return { ok: true, uid, authSource: 'firebase', keyId: null };
}

module.exports = {
  MCP_KEY_HEADER,
  resolveGenerationPrefsPrincipal,
};
