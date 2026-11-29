import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import {
  classifyUsers,
  CLASSIFICATIONS,
  grantDocumentId,
  maskEmail,
  formatRows,
  parseArgs,
  parseActiveSandboxes,
  GRANTS_COLLECTION,
  loadInputs,
} from './sandbox-grant-backfill.mjs';

const require = createRequire(import.meta.url);
const { createSandboxAccessService } = require('../functions/sandboxAccessService.js');

const fieldValue = { serverTimestamp: () => 'TS', delete: () => 'DEL' };
const active = new Set(['alpha', 'beta', 'gamma']);

function classifyOne(overrides = {}) {
  const uid = overrides.uid || 'u1';
  const { rows } = classifyUsers({
    approvals: [{ uid, adobeEmail: 'User@adobe.com', workspaceSlug: overrides.workspaceSlug }],
    profilesByUid: new Map(overrides.profile ? [[uid, overrides.profile]] : []),
    mcpKeysByUid: new Map(overrides.keys ? [[uid, overrides.keys]] : []),
    envBarByUid: new Map(overrides.envBar ? [[uid, { selectedSandbox: overrides.envBar }]] : []),
    grantsByUid: new Map(overrides.grant ? [[uid, overrides.grant]] : []),
    activeSandboxes: 'activeSandboxes' in overrides ? overrides.activeSandboxes : active,
    adminEmails: overrides.adminEmails || new Set(),
  });
  return rows[0];
}

describe('classifyUsers', () => {
  it('never classifies self-asserted or self-issued evidence as a grant', () => {
    assert.ok(!CLASSIFICATIONS.includes('grant'));
    const row = classifyOne({ workspaceSlug: 'Alpha', envBar: 'beta' });
    assert.equal(row.classification, 'unverified_candidate');
    assert.equal(row.sandbox, 'alpha');
    assert.equal(row.source, 'workspace_slug');
  });

  it('reports a single non-revoked MCP key sandbox, then env-bar preference, as candidates', () => {
    const viaKey = classifyOne({
      workspaceSlug: 'inactive-ws',
      keys: [{ sandbox: 'beta' }, { sandbox: 'beta' }, { sandbox: 'gamma', revoked: true }],
    });
    assert.deepEqual([viaKey.classification, viaKey.sandbox, viaKey.source], ['unverified_candidate', 'beta', 'mcp_key']);
    assert.ok(viaKey.ignored.includes('approval_workspace_slug:inactive-ws'));

    const viaEnv = classifyOne({ envBar: 'gamma' });
    assert.deepEqual([viaEnv.classification, viaEnv.sandbox, viaEnv.source], ['unverified_candidate', 'gamma', 'env_bar_preference']);
  });

  it('flags conflicts between distinct strong evidence sandboxes', () => {
    assert.equal(classifyOne({ keys: [{ sandbox: 'alpha' }, { allowedSandboxes: ['beta'] }] }).classification, 'conflict');
    assert.equal(classifyOne({ workspaceSlug: 'alpha', keys: [{ sandbox: 'beta' }] }).classification, 'conflict');
    assert.equal(classifyOne({ workspaceSlug: 'alpha', profile: { workspaceSlug: 'gamma' } }).classification, 'conflict');
  });

  it('classifies existing grants, revocations, pending requests, admins and no evidence', () => {
    assert.equal(classifyOne({ workspaceSlug: 'alpha', grant: { uid: 'u1', status: 'active', sandbox: 'beta' } }).classification, 'already_granted');
    assert.equal(classifyOne({ workspaceSlug: 'alpha', grant: { uid: 'u1', status: 'revoked', sandbox: 'alpha' } }).classification, 'previously_revoked');
    assert.equal(classifyOne({ workspaceSlug: 'alpha', grant: { uid: 'u1', pendingRequestId: 'x', pendingSandbox: 'beta' } }).classification, 'pending_request');
    assert.equal(classifyOne({ workspaceSlug: 'alpha', adminEmails: new Set(['user@adobe.com']) }).classification, 'admin');
    assert.equal(classifyOne({ envBar: 'retired' }).classification, 'no_evidence');
  });

  it('accepts any well-formed sandbox when validation is skipped', () => {
    const row = classifyOne({ workspaceSlug: 'unlisted', activeSandboxes: null });
    assert.deepEqual([row.classification, row.sandbox], ['unverified_candidate', 'unlisted']);
  });

  it('summarises counts and masks identities by default', () => {
    const { rows, summary } = classifyUsers({
      approvals: [
        { uid: 'a', adobeEmail: 'ann@adobe.com', workspaceSlug: 'alpha' },
        { uid: 'a', adobeEmail: 'ann@adobe.com', workspaceSlug: 'beta' },
        { uid: 'b', adobeEmail: 'bob@adobe.com' },
      ],
      activeSandboxes: active,
    });
    assert.equal(rows.length, 2);
    assert.equal(summary.unverified_candidate, 1);
    assert.equal(summary.grant, undefined);
    assert.equal(summary.no_evidence, 1);
    const printed = JSON.stringify(formatRows(rows));
    assert.ok(!printed.includes('ann@adobe.com') && !printed.includes('"a"'));
    assert.equal(maskEmail('ann@adobe.com'), 'an***@adobe.com');
    assert.equal(formatRows(rows, { showIdentities: true })[0].user, 'a');
  });
});

describe('grantDocumentId', () => {
  it('matches the sandbox access service document id', async () => {
    let seen = '';
    const firestore = {
      collection: (name) => ({
        doc: (id) => ({ get: async () => { seen = `${name}/${id}`; return { exists: false }; } }),
      }),
    };
    const service = createSandboxAccessService({ firestore, fieldValue });
    await service.getGrantedSandboxes(' user-1 ');
    assert.equal(seen, `${GRANTS_COLLECTION}/${grantDocumentId(' user-1 ')}`);
  });
});

describe('CLI parsing', () => {
  it('requires --project and rejects unknown flags', () => {
    assert.throws(() => parseArgs([]), /--project/);
    assert.throws(() => parseArgs(['--project', 'p', '--force']), /Unknown argument/);
    assert.deepEqual(
      parseArgs(['--project=p', '--json']),
      { showIdentities: false, json: true, project: 'p' },
    );
  });
  it('fails closed for automatic grant creation flags', () => {
    for (const args of [['--apply'], ['--confirm', '2'], ['--confirm=2'], ['--skip-sandbox-validation']]) {
      assert.throws(() => parseArgs(['--project', 'p', ...args]), /Automatic grant creation is disabled/);
    }
  });
  it('parses active sandbox inventories', () => {
    assert.deepEqual([...parseActiveSandboxes({ sandboxes: [{ name: 'Prod', state: 'active' }, { name: 'old', state: 'deleted' }] })], ['prod']);
    assert.throws(() => parseActiveSandboxes({}), /JSON array/);
  });
});

describe('loadInputs', () => {
  it('only reads Firestore and reports an existing grant', async () => {
    const data = {
      labWorkspaceAccessApprovals: { u1: { uid: 'u1', status: 'approved', workspaceSlug: 'alpha' } },
      [GRANTS_COLLECTION]: { [grantDocumentId('u1')]: { uid: 'u1', status: 'active', sandbox: 'beta' } },
      mcpApiKeys: { k1: { principalUid: 'u1', sandbox: 'gamma' } },
    };
    const reads = [];
    const snap = (col, id) => ({ exists: !!data[col]?.[id], data: () => data[col]?.[id] });
    const query = (col) => ({
      get: async () => {
        reads.push(`query:${col}`);
        return { docs: Object.keys(data[col] || {}).map((id) => ({ id, ...snap(col, id) })) };
      },
    });
    // Read-only fake: any write method would be undefined and throw.
    const firestore = Object.freeze({
      collection: (col) => Object.freeze({ ...query(col), where: () => query(col), doc: (id) => Object.freeze({ col, id }) }),
      getAll: async (...refs) => { reads.push(...refs.map((r) => `get:${r.col}`)); return refs.map((r) => snap(r.col, r.id)); },
    });
    const inputs = await loadInputs(firestore);
    const { rows } = classifyUsers({ ...inputs, activeSandboxes: active });
    assert.deepEqual([rows[0].classification, rows[0].sandbox], ['already_granted', 'beta']);
    assert.ok(reads.every((r) => /^(query|get):/.test(r)) && reads.length > 0);
  });
});
