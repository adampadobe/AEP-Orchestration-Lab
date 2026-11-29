import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import {
  classifyUsers,
  assertApplyGuard,
  applyBackfill,
  grantDocumentId,
  maskEmail,
  formatRows,
  parseArgs,
  parseActiveSandboxes,
  GRANTS_COLLECTION,
} from './sandbox-grant-backfill.mjs';

const require = createRequire(import.meta.url);
const { createSandboxAccessService } = require('../functions/sandboxAccessService.js');

function fakeFirestore(initial = {}) {
  const docs = new Map(Object.entries(initial));
  const writes = [];
  const firestore = {
    docs,
    writes,
    collection: (name) => ({
      doc: (id) => ({ path: `${name}/${id}`, id }),
      where: () => ({ get: async () => ({ docs: [] }) }),
    }),
    async runTransaction(fn) {
      return fn({
        get: async (ref) => ({ exists: docs.has(ref.path), data: () => docs.get(ref.path) }),
        create: (ref, data) => {
          if (docs.has(ref.path)) throw new Error('already exists');
          writes.push({ path: ref.path, data });
          docs.set(ref.path, data);
        },
        set: () => { throw new Error('set must not be used'); },
      });
    },
  };
  return firestore;
}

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
  it('grants an active workspace slug ahead of weaker evidence', () => {
    const row = classifyOne({ workspaceSlug: 'Alpha', envBar: 'beta' });
    assert.equal(row.classification, 'grant');
    assert.equal(row.sandbox, 'alpha');
    assert.equal(row.source, 'workspace_slug');
  });

  it('falls back to a single non-revoked MCP key sandbox, then env-bar preference', () => {
    const viaKey = classifyOne({
      workspaceSlug: 'inactive-ws',
      keys: [{ sandbox: 'beta' }, { sandbox: 'beta' }, { sandbox: 'gamma', revoked: true }],
    });
    assert.deepEqual([viaKey.classification, viaKey.sandbox, viaKey.source], ['grant', 'beta', 'mcp_key']);
    assert.ok(viaKey.ignored.includes('approval_workspace_slug:inactive-ws'));

    const viaEnv = classifyOne({ envBar: 'gamma' });
    assert.deepEqual([viaEnv.classification, viaEnv.sandbox, viaEnv.source], ['grant', 'gamma', 'env_bar_preference']);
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
    assert.deepEqual([row.classification, row.sandbox], ['grant', 'unlisted']);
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
    assert.equal(summary.grant, 1);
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

describe('assertApplyGuard', () => {
  const base = { apply: true, grantCount: 3, activeSandboxesValidated: true };
  it('is a no-op for dry runs', () => assert.doesNotThrow(() => assertApplyGuard({ apply: false, grantCount: 3 })));
  it('requires an exact confirm count', () => {
    assert.throws(() => assertApplyGuard({ ...base }), /requires --confirm/);
    assert.throws(() => assertApplyGuard({ ...base, confirm: '2' }), /does not match/);
    assert.throws(() => assertApplyGuard({ ...base, confirm: 'x' }), /non-negative integer/);
    assert.doesNotThrow(() => assertApplyGuard({ ...base, confirm: '3' }));
  });
  it('requires sandbox validation or explicit skip, and something to apply', () => {
    assert.throws(() => assertApplyGuard({ ...base, confirm: '3', activeSandboxesValidated: false }), /active-sandboxes-file/);
    assert.doesNotThrow(() => assertApplyGuard({ ...base, confirm: '3', activeSandboxesValidated: false, skipSandboxValidation: true }));
    assert.throws(() => assertApplyGuard({ ...base, grantCount: 0, confirm: '0' }), /Nothing to apply/);
  });
});

describe('applyBackfill', () => {
  it('creates only grant rows and never overwrites an existing record', async () => {
    const { rows } = classifyUsers({
      approvals: [
        { uid: 'new', adobeEmail: 'new@adobe.com', workspaceSlug: 'alpha' },
        { uid: 'race', adobeEmail: 'race@adobe.com', workspaceSlug: 'beta' },
        { uid: 'conf', adobeEmail: 'c@adobe.com', workspaceSlug: 'alpha' },
      ],
      mcpKeysByUid: new Map([['conf', [{ sandbox: 'beta' }]]]),
      activeSandboxes: active,
    });
    const racePath = `${GRANTS_COLLECTION}/${grantDocumentId('race')}`;
    const firestore = fakeFirestore({ [racePath]: { uid: 'race', status: 'active', sandbox: 'gamma' } });
    const results = await applyBackfill({ firestore, fieldValue, rows });
    assert.deepEqual([results.created, results.skippedExisting, results.failed], [1, 1, 0]);
    assert.equal(firestore.writes.length, 1);
    assert.deepEqual(firestore.writes[0], {
      path: `${GRANTS_COLLECTION}/${grantDocumentId('new')}`,
      data: {
        uid: 'new', email: 'new@adobe.com', sandbox: 'alpha', status: 'active',
        grantedAt: 'TS', approvedAt: 'TS', approvedBy: 'backfill', grantSource: 'backfill',
        backfillEvidence: 'workspace_slug',
      },
    });
    assert.equal(firestore.docs.get(racePath).sandbox, 'gamma');
  });
});

describe('CLI parsing', () => {
  it('requires --project and rejects unknown flags', () => {
    assert.throws(() => parseArgs([]), /--project/);
    assert.throws(() => parseArgs(['--project', 'p', '--force']), /Unknown argument/);
    assert.deepEqual(
      parseArgs(['--project=p', '--apply', '--confirm', '2']),
      { apply: true, showIdentities: false, json: false, skipSandboxValidation: false, project: 'p', confirm: '2' },
    );
  });
  it('parses active sandbox inventories', () => {
    assert.deepEqual([...parseActiveSandboxes({ sandboxes: [{ name: 'Prod', state: 'active' }, { name: 'old', state: 'deleted' }] })], ['prod']);
    assert.throws(() => parseActiveSandboxes({}), /JSON array/);
  });
});
