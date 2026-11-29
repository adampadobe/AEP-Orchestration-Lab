import { createHash } from 'node:crypto';
import { getFirestoreDb } from './firestoreAdmin.mjs';

const COLLECTION = 'mcpProfileAuditLog';

/**
 * Derive a non-secret key identifier for audit logs.
 * @param {string} apiKey
 */
export function keyIdFromApiKey(apiKey) {
  if (!apiKey) return 'anonymous';
  return createHash('sha256').update(apiKey).digest('hex').slice(0, 12);
}

/**
 * Structured audit log — stdout (Cloud Logging) + Firestore persistence.
 *
 * @param {object} entry
 * @param {string} [entry.keyId]
 * @param {string} [entry.tool]
 * @param {string} [entry.sandbox]
 * @param {string} [entry.industry]
 * @param {string} [entry.email]
 * @param {string} [entry.identifier]
 * @param {string} [entry.emailDomain]
 * @param {'ok'|'error'} [entry.result]
 * @param {number} [entry.durationMs]
 * @param {string} [entry.errorCode]
 * @param {number} [entry.httpStatus]
 * @param {object} [options]
 * @param {Function} [options.getDb]
 */
export function writeAuditLog(entry, { getDb = getFirestoreDb } = {}) {
  const payload = {
    type: 'aep-lab-profile-mcp-audit',
    timestamp: new Date().toISOString(),
    ...entry,
  };
  console.log(JSON.stringify(payload));

  return persistAuditLog(payload, getDb).catch(() => {
    console.warn(JSON.stringify({
      type: 'aep-lab-profile-mcp-audit-persistence', result: 'error', reason: 'write_failed',
    }));
  });
}

/**
 * @param {object} payload
 */
export function auditDocument(payload) {
  const doc = {
    timestamp: payload.timestamp,
    keyId: payload.keyId || null,
    tool: payload.tool || null,
    sandbox: payload.sandbox || null,
    industry: payload.industry || null,
    email: payload.email || payload.identifier || null,
    identifier: payload.identifier || payload.email || null,
    result: payload.result || (payload.error ? 'error' : 'ok'),
    durationMs: typeof payload.durationMs === 'number' ? payload.durationMs : null,
    jobId: payload.jobId || null,
    count: payload.count ?? null,
    status: payload.status || null,
  };
  if (payload.errorCode) doc.errorCode = payload.errorCode;
  if (Number.isInteger(payload.httpStatus)) doc.httpStatus = payload.httpStatus;
  return doc;
}

async function persistAuditLog(payload, getDb) {
  const db = await getDb();
  if (!db) return;

  await db.collection(COLLECTION).add(auditDocument(payload));
}
