import assert from 'node:assert/strict';
import test from 'node:test';

import { getFireflyJob, saveFireflyJob } from '../src/fireflyJobStore.mjs';

function fakeDatabase() {
  const records = new Map();
  return {
    records,
    collection(name) {
      return {
        doc(id) {
          const path = `${name}/${id}`;
          return {
            path,
            async get() {
              const value = records.get(path);
              return { exists: value !== undefined, data: () => value };
            },
          };
        },
      };
    },
    async runTransaction(work) {
      await work({
        get: async (ref) => ref.get(),
        create: async (ref, value) => {
          if (records.has(ref.path)) throw new Error('Already exists');
          records.set(ref.path, value);
        },
      });
    },
  };
}

test('Firefly job records are idempotent and isolated by MCP key ID', async () => {
  const db = fakeDatabase();
  const getDb = async () => db;
  const job = { job_id: 'urn:ff:job:123', status_url: 'https://firefly-api.adobe.io/v4/status/job-123' };
  await saveFireflyJob(job, 'key-a', { getDb });
  await saveFireflyJob(job, 'key-a', { getDb });
  assert.equal((await getFireflyJob(job.job_id, 'key-a', { getDb })).statusUrl, job.status_url);
  await assert.rejects(getFireflyJob(job.job_id, 'key-b', { getDb }), /not found for this MCP principal/);
  await assert.rejects(saveFireflyJob({
    ...job, status_url: 'https://firefly-api.adobe.io/v4/status/other',
  }, 'key-a', { getDb }), /conflicts with a previously stored job/);
  await assert.rejects(saveFireflyJob(job, 'unknown', { getDb }), /user-scoped MCP key/);
});
