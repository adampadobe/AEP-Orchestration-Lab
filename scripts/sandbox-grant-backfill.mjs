#!/usr/bin/env node
/**
 * Backfill per-user sandbox access grants (sandboxAccessGrants) for existing
 * approved lab users. Dry run by default; see docs/SANDBOX_ACCESS_GRANTS.md.
 *
 *   npm run grants:backfill -- --project aep-orchestration-lab \
 *     [--active-sandboxes-file sandboxes.json | --skip-sandbox-validation] \
 *     [--admin-emails a@adobe.com,b@adobe.com] [--show-identities] [--json] \
 *     [--apply --confirm <grant-count>]
 *
 * Uses Application Default Credentials. Never prints raw UIDs or emails unless
 * --show-identities is set.
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const functionsRequire = createRequire(path.join(__dirname, '..', 'functions', 'package.json'));
const {
  GRANTS_COLLECTION,
  normalizeSandboxName,
} = functionsRequire('./sandboxAccessService.js');
const { normalizeSandboxList } = functionsRequire('./mcpApiKeyStore.js');

export const APPROVALS_COLLECTION = 'labWorkspaceAccessApprovals';
export const PROFILES_COLLECTION = 'labWorkspaceAccessProfiles';
export const MCP_KEYS_COLLECTION = 'mcpApiKeys';
export const ENV_BAR_COLLECTION = 'labUserEnvBarPreferences';
export { GRANTS_COLLECTION };

export const CLASSIFICATIONS = Object.freeze([
  'grant',
  'already_granted',
  'conflict',
  'no_evidence',
  'admin',
  'pending_request',
  'previously_revoked',
]);

/** Must match sandboxAccessService grantDocumentId (verified in tests). */
export function grantDocumentId(uid) {
  const userId = String(uid || '').trim().slice(0, 128);
  return crypto.createHash('sha256').update(userId, 'utf8').digest('hex');
}

export function maskEmail(email) {
  const value = String(email || '').trim().toLowerCase();
  const at = value.lastIndexOf('@');
  if (at <= 0) return value ? '***' : '';
  return `${value.slice(0, Math.min(2, at))}***${value.slice(at)}`;
}

function normalizeEmail(value) {
  return String(value || '').trim().toLowerCase().slice(0, 160);
}

export function parseAdminEmails(...sources) {
  const out = new Set();
  for (const source of sources) {
    for (const part of String(source || '').split(/[,\s]+/)) {
      const email = normalizeEmail(part);
      if (email) out.add(email);
    }
  }
  return out;
}

/** Accepts ["a","b"], [{name,state}], or {sandboxes:[...]}. Returns a Set of active names. */
export function parseActiveSandboxes(json) {
  const list = Array.isArray(json) ? json : (json && Array.isArray(json.sandboxes) ? json.sandboxes : null);
  if (!list) throw new Error('Active sandboxes file must be a JSON array or an object with a "sandboxes" array.');
  const out = new Set();
  for (const item of list) {
    if (item && typeof item === 'object') {
      if (item.state && String(item.state).toLowerCase() !== 'active') continue;
      const name = normalizeSandboxName(item.name);
      if (name) out.add(name);
    } else {
      const name = normalizeSandboxName(item);
      if (name) out.add(name);
    }
  }
  if (out.size === 0) throw new Error('Active sandboxes file contained no valid sandbox names.');
  return out;
}

function keySandboxes(key) {
  if (!key || key.revoked) return [];
  const direct = normalizeSandboxName(key.sandbox);
  if (direct) return [direct];
  return normalizeSandboxList(key.allowedSandboxes);
}

/**
 * Pure classification. Evidence tiers:
 *   strong = approval/profile workspaceSlug + non-revoked MCP key sandboxes
 *   weak   = env-bar selectedSandbox (used only when strong evidence is empty)
 * More than one distinct strong sandbox is a conflict for operator review.
 *
 * @param {object} input
 * @param {{uid:string, adobeEmail?:string, workspaceSlug?:string}[]} input.approvals approved users only
 * @param {Map<string, object>} [input.profilesByUid]
 * @param {Map<string, object[]>} [input.mcpKeysByUid]
 * @param {Map<string, object>} [input.envBarByUid]
 * @param {Map<string, object>} [input.grantsByUid] grant doc data keyed by uid
 * @param {Set<string>|null} [input.activeSandboxes] null = skip validation
 * @param {Set<string>} [input.adminEmails]
 */
export function classifyUsers({
  approvals,
  profilesByUid = new Map(),
  mcpKeysByUid = new Map(),
  envBarByUid = new Map(),
  grantsByUid = new Map(),
  activeSandboxes = null,
  adminEmails = new Set(),
}) {
  const isActive = (name) => !!name && (!activeSandboxes || activeSandboxes.has(name));
  const rows = [];
  const seen = new Set();

  for (const approval of approvals || []) {
    const uid = String(approval && approval.uid || '').trim().slice(0, 128);
    if (!uid || seen.has(uid)) continue;
    seen.add(uid);
    const email = normalizeEmail(approval.adobeEmail || approval.email);
    const row = {
      uid,
      email,
      uidHash: grantDocumentId(uid).slice(0, 12),
      classification: '',
      sandbox: '',
      source: '',
      evidence: { workspace: [], mcpKeys: [], envBar: '' },
      ignored: [],
      reason: '',
    };
    rows.push(row);

    const ignore = (name, from) => { if (name) row.ignored.push(`${from}:${name}`); };

    const workspace = [];
    for (const [from, value] of [
      ['approval_workspace_slug', approval.workspaceSlug],
      ['profile_workspace_slug', profilesByUid.get(uid)?.workspaceSlug],
    ]) {
      const name = normalizeSandboxName(value);
      if (!name) continue;
      if (isActive(name)) { if (!workspace.includes(name)) workspace.push(name); } else ignore(name, from);
    }
    const mcp = [];
    for (const key of mcpKeysByUid.get(uid) || []) {
      for (const name of keySandboxes(key)) {
        if (isActive(name)) { if (!mcp.includes(name)) mcp.push(name); } else ignore(name, 'mcp_key');
      }
    }
    const envRaw = normalizeSandboxName(envBarByUid.get(uid)?.selectedSandbox);
    const envBar = isActive(envRaw) ? envRaw : '';
    if (envRaw && !envBar) ignore(envRaw, 'env_bar');
    row.evidence = { workspace, mcpKeys: mcp, envBar };

    if (email && adminEmails.has(email)) {
      row.classification = 'admin';
      row.reason = 'configured admin email; exempt from grants';
      continue;
    }

    const grant = grantsByUid.get(uid);
    if (grant && grant.uid === uid && grant.status === 'active') {
      row.classification = 'already_granted';
      row.sandbox = normalizeSandboxName(grant.sandbox);
      continue;
    }
    if (grant && grant.status === 'revoked') {
      row.classification = 'previously_revoked';
      row.reason = 'grant was revoked by an operator; backfill never restores it';
      continue;
    }
    if (grant && grant.pendingRequestId) {
      row.classification = 'pending_request';
      row.sandbox = normalizeSandboxName(grant.pendingSandbox);
      row.reason = 'user has a pending sandbox access request; approve via email link';
      continue;
    }
    if (grant) {
      row.classification = 'conflict';
      row.reason = 'unrecognized existing grant record; review manually';
      continue;
    }

    const strong = [...new Set([...workspace, ...mcp])];
    if (strong.length > 1) {
      row.classification = 'conflict';
      row.reason = 'multiple distinct sandboxes in workspace/MCP key evidence';
      continue;
    }
    if (workspace.length === 1) {
      row.classification = 'grant';
      row.sandbox = workspace[0];
      row.source = 'workspace_slug';
    } else if (mcp.length === 1) {
      row.classification = 'grant';
      row.sandbox = mcp[0];
      row.source = 'mcp_key';
    } else if (envBar) {
      row.classification = 'grant';
      row.sandbox = envBar;
      row.source = 'env_bar_preference';
    } else {
      row.classification = 'no_evidence';
      row.reason = row.ignored.length ? 'only inactive/unvalidated sandbox evidence' : 'no sandbox evidence';
    }
  }

  const summary = Object.fromEntries(CLASSIFICATIONS.map((name) => [name, 0]));
  for (const row of rows) summary[row.classification] += 1;
  return { rows, summary };
}

export function assertApplyGuard({ apply, confirm, grantCount, activeSandboxesValidated, skipSandboxValidation }) {
  if (!apply) return;
  if (!activeSandboxesValidated && !skipSandboxValidation) {
    throw new Error('--apply requires --active-sandboxes-file (or an explicit --skip-sandbox-validation).');
  }
  if (confirm === undefined || confirm === null || confirm === '') {
    throw new Error(`--apply requires --confirm <count>; the dry run found ${grantCount} grant row(s).`);
  }
  const value = Number(confirm);
  if (!Number.isInteger(value) || value < 0) throw new Error('--confirm must be a non-negative integer.');
  if (value !== grantCount) {
    throw new Error(`--confirm ${value} does not match the ${grantCount} grant row(s) found now. Re-run the dry run and review.`);
  }
  if (grantCount === 0) throw new Error('Nothing to apply: there are no grant rows.');
}

export function buildGrantDocument(row, fieldValue) {
  return {
    uid: row.uid,
    email: row.email,
    sandbox: row.sandbox,
    status: 'active',
    grantedAt: fieldValue.serverTimestamp(),
    approvedAt: fieldValue.serverTimestamp(),
    approvedBy: 'backfill',
    grantSource: 'backfill',
    backfillEvidence: row.source,
  };
}

/** Creates grants only where no grant document exists, one transaction per user. */
export async function applyBackfill({ firestore, fieldValue, rows }) {
  const results = { created: 0, skippedExisting: 0, failed: 0, failures: [] };
  for (const row of rows.filter((r) => r.classification === 'grant')) {
    const sandbox = normalizeSandboxName(row.sandbox);
    if (!row.uid || !sandbox) {
      results.failed += 1;
      results.failures.push({ uidHash: row.uidHash, error: 'invalid row' });
      continue;
    }
    const ref = firestore.collection(GRANTS_COLLECTION).doc(grantDocumentId(row.uid));
    try {
      const outcome = await firestore.runTransaction(async (tx) => {
        const snapshot = await tx.get(ref);
        if (snapshot.exists) return 'exists';
        tx.create(ref, buildGrantDocument({ ...row, sandbox }, fieldValue));
        return 'created';
      });
      if (outcome === 'created') results.created += 1;
      else results.skippedExisting += 1;
    } catch (error) {
      results.failed += 1;
      results.failures.push({ uidHash: row.uidHash, error: String(error && error.message || error) });
    }
  }
  return results;
}

export function formatRows(rows, { showIdentities = false } = {}) {
  return rows.map((row) => ({
    user: showIdentities ? row.uid : row.uidHash,
    email: showIdentities ? row.email : maskEmail(row.email),
    classification: row.classification,
    sandbox: row.sandbox,
    source: row.source,
    workspace: row.evidence.workspace.join('|'),
    mcpKeys: row.evidence.mcpKeys.join('|'),
    envBar: row.evidence.envBar,
    ignored: row.ignored.join('|'),
    reason: row.reason,
  }));
}

export function parseArgs(argv) {
  const opts = { apply: false, showIdentities: false, json: false, skipSandboxValidation: false };
  const valueFlags = new Map([
    ['--project', 'project'],
    ['--confirm', 'confirm'],
    ['--active-sandboxes-file', 'activeSandboxesFile'],
    ['--admin-emails', 'adminEmails'],
  ]);
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const [flag, inline] = arg.includes('=') ? [arg.slice(0, arg.indexOf('=')), arg.slice(arg.indexOf('=') + 1)] : [arg, undefined];
    if (valueFlags.has(flag)) {
      const value = inline !== undefined ? inline : argv[++i];
      if (value === undefined || value.startsWith('--')) throw new Error(`${flag} requires a value.`);
      opts[valueFlags.get(flag)] = value;
    } else if (flag === '--apply') opts.apply = true;
    else if (flag === '--show-identities') opts.showIdentities = true;
    else if (flag === '--json') opts.json = true;
    else if (flag === '--skip-sandbox-validation') opts.skipSandboxValidation = true;
    else throw new Error(`Unknown argument: ${arg}`);
  }
  if (!opts.project) throw new Error('--project <firebase-project-id> is required.');
  return opts;
}

async function getAllByIds(firestore, collection, ids) {
  const out = new Map();
  const refs = ids.map((id) => firestore.collection(collection).doc(id));
  for (let i = 0; i < refs.length; i += 300) {
    const snapshots = await firestore.getAll(...refs.slice(i, i + 300));
    snapshots.forEach((snapshot, j) => {
      if (snapshot.exists) out.set(ids[i + j], snapshot.data() || {});
    });
  }
  return out;
}

export async function loadInputs(firestore) {
  const approvalsSnapshot = await firestore.collection(APPROVALS_COLLECTION).where('status', '==', 'approved').get();
  const approvals = approvalsSnapshot.docs.map((doc) => {
    const data = doc.data() || {};
    return { uid: String(data.uid || doc.id), adobeEmail: data.adobeEmail, workspaceSlug: data.workspaceSlug };
  });
  const uids = [...new Set(approvals.map((a) => String(a.uid).trim().slice(0, 128)).filter(Boolean))];
  const profilesByUid = await getAllByIds(firestore, PROFILES_COLLECTION, uids);
  const envBarByUid = await getAllByIds(firestore, ENV_BAR_COLLECTION, uids);
  const grantsById = await getAllByIds(firestore, GRANTS_COLLECTION, uids.map(grantDocumentId));
  const grantsByUid = new Map();
  for (const uid of uids) {
    const grant = grantsById.get(grantDocumentId(uid));
    if (grant) grantsByUid.set(uid, grant);
  }
  const uidSet = new Set(uids);
  const mcpKeysByUid = new Map();
  const keysSnapshot = await firestore.collection(MCP_KEYS_COLLECTION).get();
  for (const doc of keysSnapshot.docs) {
    const data = doc.data() || {};
    const uid = String(data.principalUid || '').trim();
    if (!uidSet.has(uid)) continue;
    if (!mcpKeysByUid.has(uid)) mcpKeysByUid.set(uid, []);
    mcpKeysByUid.get(uid).push({ sandbox: data.sandbox, allowedSandboxes: data.allowedSandboxes, revoked: !!data.revoked });
  }
  return { approvals, profilesByUid, envBarByUid, grantsByUid, mcpKeysByUid };
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  let activeSandboxes = null;
  if (opts.activeSandboxesFile) {
    activeSandboxes = parseActiveSandboxes(JSON.parse(fs.readFileSync(path.resolve(opts.activeSandboxesFile), 'utf8')));
  } else {
    console.warn('WARNING: no --active-sandboxes-file; sandbox names are NOT validated against the active Adobe inventory.');
  }
  if (opts.apply) {
    if (!activeSandboxes && !opts.skipSandboxValidation) {
      throw new Error('--apply requires --active-sandboxes-file (or an explicit --skip-sandbox-validation).');
    }
    if (opts.confirm === undefined) throw new Error('--apply requires --confirm <count> from a reviewed dry run.');
  }
  const adminEmails = parseAdminEmails(process.env.LAB_SANDBOX_GRANT_ADMIN_EMAILS, opts.adminEmails);

  const admin = functionsRequire('firebase-admin');
  if (!admin.apps.length) admin.initializeApp({ projectId: opts.project });
  const firestore = admin.firestore();

  const inputs = await loadInputs(firestore);
  const { rows, summary } = classifyUsers({ ...inputs, activeSandboxes, adminEmails });
  const printable = formatRows(rows, { showIdentities: opts.showIdentities });

  if (opts.json) {
    console.log(JSON.stringify({ project: opts.project, mode: opts.apply ? 'apply' : 'dry-run', summary, rows: printable }, null, 2));
  } else {
    console.log(`Sandbox grant backfill — project ${opts.project} — ${opts.apply ? 'APPLY' : 'DRY RUN'}`);
    console.table(printable);
    console.log('Summary:', summary);
  }

  assertApplyGuard({
    apply: opts.apply,
    confirm: opts.confirm,
    grantCount: summary.grant,
    activeSandboxesValidated: !!activeSandboxes,
    skipSandboxValidation: opts.skipSandboxValidation,
  });
  if (!opts.apply) {
    console.log(`Dry run only. To write, re-run with --apply --confirm ${summary.grant}.`);
    return;
  }
  const results = await applyBackfill({ firestore, fieldValue: admin.firestore.FieldValue, rows });
  console.log('Apply results:', results);
  if (results.failed > 0) process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((error) => {
    console.error(`sandbox-grant-backfill: ${error && error.message ? error.message : error}`);
    process.exitCode = 1;
  });
}
