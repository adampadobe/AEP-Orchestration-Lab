import { createHash } from 'node:crypto';
import { getFirestoreDb } from './firestoreAdmin.mjs';

const COLLECTION = 'mcpFireflyJobs';

function documentId(keyId, jobId) {
  return createHash('sha256').update(JSON.stringify([keyId, jobId])).digest('hex');
}

function requireScope(keyId, jobId) {
  const scopedKeyId = String(keyId || '').trim();
  const id = String(jobId || '').trim();
  if (!scopedKeyId || scopedKeyId === 'unknown') throw new Error('A user-scoped MCP key is required for Firefly job lookup.');
  if (!id || id.length > 512) throw new Error('Invalid Firefly job ID.');
  return { scopedKeyId, id };
}

export async function saveFireflyJob(job, keyId, { getDb = getFirestoreDb } = {}) {
  if (!job || typeof job.status_url !== 'string' || typeof job.job_id !== 'string') {
    throw new Error('Firefly response did not contain a job ID and status URL.');
  }
  const { scopedKeyId, id } = requireScope(keyId, job.job_id);
  const db = await getDb();
  if (!db) throw new Error('Persistent Firefly job storage is unavailable.');
  const ref = db.collection(COLLECTION).doc(documentId(scopedKeyId, id));
  const record = {
    jobId: id,
    statusUrl: job.status_url,
    keyId: scopedKeyId,
    createdAt: new Date().toISOString(),
  };
  await db.runTransaction(async (tx) => {
    const snapshot = await tx.get(ref);
    if (snapshot.exists) {
      if (snapshot.data().statusUrl !== record.statusUrl || snapshot.data().keyId !== scopedKeyId) {
        throw new Error('Firefly job ID conflicts with a previously stored job.');
      }
      return;
    }
    tx.create(ref, record);
  });
  return { job_id: id, stored: true };
}

export async function getFireflyJob(jobId, keyId, { getDb = getFirestoreDb } = {}) {
  const { scopedKeyId, id } = requireScope(keyId, jobId);
  const db = await getDb();
  if (!db) throw new Error('Persistent Firefly job storage is unavailable.');
  const snapshot = await db.collection(COLLECTION).doc(documentId(scopedKeyId, id)).get();
  if (!snapshot.exists || snapshot.data().keyId !== scopedKeyId) throw new Error('Firefly job not found for this MCP principal.');
  return snapshot.data();
}
