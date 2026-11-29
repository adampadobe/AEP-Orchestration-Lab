/**
 * Portal sandbox access grants — Firestore sandboxAccessGrants/{sha256(uid)}.
 *
 * Each Firebase user has at most one active granted sandbox. Grants narrow the
 * sandbox scope that user MCP keys and Coworker IMS enrollments already carry;
 * they never widen it.
 *
 * AEP_LAB_MCP_GRANT_ENFORCEMENT:
 *   off     — no grant reads.
 *   report  — (default) read grants, log non-matching results, keep existing scope.
 *   enforce — filter scope to the active grant; any lookup failure denies (fail closed).
 */

import { createHash } from 'node:crypto';
import { getFirestoreDb } from './firestoreAdmin.mjs';

export const GRANTS_COLLECTION = 'sandboxAccessGrants';
const CACHE_TTL_MS = 60_000;
const DEFAULT_ADMIN_EMAILS = ['apalmer@adobe.com'];
const MODES = new Set(['off', 'report', 'enforce']);

/** @type {Map<string, { grant: { sandbox: string | null, status: string }, fetchedAt: number }>} */
const cache = new Map();

export function clearSandboxGrantCache() {
  cache.clear();
}

export function normalizeGrantUid(uid) {
  return String(uid ?? '').trim().slice(0, 128);
}

export function grantDocId(uid) {
  return createHash('sha256').update(normalizeGrantUid(uid), 'utf8').digest('hex');
}

export function grantEnforcementMode() {
  const raw = String(process.env.AEP_LAB_MCP_GRANT_ENFORCEMENT || '').trim().toLowerCase();
  return MODES.has(raw) ? raw : 'report';
}

export function grantAdminEmails() {
  const extra = String(process.env.AEP_LAB_MCP_GRANT_ADMIN_EMAILS || '')
    .split(',')
    .map((value) => value.trim().toLowerCase())
    .filter(Boolean);
  return new Set([...DEFAULT_ADMIN_EMAILS, ...extra]);
}

export function isGrantAdminEmail(email) {
  const normalized = String(email || '').trim().toLowerCase();
  return Boolean(normalized) && grantAdminEmails().has(normalized);
}

function normalizeSandbox(value) {
  return String(value || '').trim().toLowerCase();
}

/**
 * Read the active granted sandbox for a Firebase uid.
 * Failures are returned (never cached) so callers can fail closed.
 *
 * @param {string} uid
 * @param {{ db?: object | null, now?: number }} [options]
 * @returns {Promise<{ ok: true, sandbox: string | null, status: string } | { ok: false, reason: string }>}
 */
export async function resolveGrantedSandboxes(uid, options = {}) {
  const normalizedUid = normalizeGrantUid(uid);
  if (!normalizedUid) return { ok: false, reason: 'missing-uid' };

  const docId = grantDocId(normalizedUid);
  const now = Number(options.now ?? Date.now());
  const cached = cache.get(docId);
  if (cached && now - cached.fetchedAt < CACHE_TTL_MS) return { ok: true, ...cached.grant };

  const db = Object.hasOwn(options, 'db') ? options.db : await getFirestoreDb();
  if (!db) return { ok: false, reason: 'store-unavailable' };

  try {
    const snap = await db.collection(GRANTS_COLLECTION).doc(docId).get();
    const data = snap.exists ? (snap.data() || {}) : null;
    const status = data ? String(data.status || '').trim().toLowerCase() : 'missing';
    const sandbox = status === 'active' ? normalizeSandbox(data.sandbox) || null : null;
    const grant = { sandbox, status };
    cache.set(docId, { grant, fetchedAt: now });
    return { ok: true, ...grant };
  } catch {
    return { ok: false, reason: 'lookup-failed' };
  }
}

function logGrantCheck(logger, details) {
  const keyIdPrefix = String(details.keyId || '').slice(0, 8) || null;
  logger.log?.(JSON.stringify({
    type: 'aep-lab-mcp-grant-check',
    mode: details.mode,
    result: details.result,
    source: details.source,
    keyIdPrefix,
  }));
}

/**
 * Apply the user's sandbox grant to a list of sandboxes they are otherwise scoped to.
 * Logs contain only mode/result/source/key-id prefix — never uid, email or key bytes.
 *
 * @param {string[]} sandboxes
 * @param {{ uid?: string, email?: string, keyId?: string, source: string, db?: object | null, logger?: Console, mode?: string }} context
 * @returns {Promise<{ sandboxes: string[], result: string, mode: string, lookupFailed: boolean }>}
 */
export async function filterSandboxesByGrant(sandboxes, context) {
  const mode = context.mode || grantEnforcementMode();
  const logger = context.logger || console;
  const original = Array.isArray(sandboxes) ? sandboxes : [];
  const unchanged = (result) => ({ sandboxes: original, result, mode, lookupFailed: false });

  // The ops env key (AEP_LAB_MCP_API_KEY) is a server-held operator credential with
  // its own AEP_LAB_MCP_ALLOWED_SANDBOXES scope and no Firebase user, so it is exempt.
  if (context.source === 'env') return unchanged('ops-key-exempt');
  if (mode === 'off') return unchanged('off');
  if (isGrantAdminEmail(context.email)) return unchanged('admin-exempt');

  const lookupOptions = Object.hasOwn(context, 'db') ? { db: context.db } : {};
  const grant = await resolveGrantedSandboxes(context.uid, lookupOptions);

  let result;
  let filtered;
  if (!grant.ok) {
    result = grant.reason;
    filtered = [];
  } else if (!grant.sandbox) {
    result = grant.status === 'missing' ? 'no-grant' : 'grant-inactive';
    filtered = [];
  } else {
    filtered = original.filter((sandbox) => normalizeSandbox(sandbox) === grant.sandbox);
    if (filtered.length === 0) result = 'grant-not-in-scope';
    else if (filtered.length < original.length) result = 'scope-narrowed';
    else result = 'match';
  }

  if (result !== 'match') logGrantCheck(logger, { mode, result, source: context.source, keyId: context.keyId });
  if (mode === 'enforce') return { sandboxes: filtered, result, mode, lookupFailed: !grant.ok };
  return { sandboxes: original, result, mode, lookupFailed: !grant.ok };
}

/**
 * Return a new principal-access object restricted by the sandbox grant (enforce) or
 * the unchanged object after logging mismatches (report/off). Never mutates `access`.
 */
export async function applySandboxGrantToAccess(access, context) {
  const current = access?.allowedSandboxes || [];
  const outcome = await filterSandboxesByGrant(current, context);
  if (outcome.sandboxes === current) return access;
  return {
    ...access,
    allowedSandboxes: outcome.sandboxes,
    allowedSet: new Set(outcome.sandboxes),
    grantResult: outcome.result,
  };
}
