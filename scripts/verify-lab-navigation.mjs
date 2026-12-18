#!/usr/bin/env node
/** Structural gate. Runtime/accessibility acceptance is a separate browser gate. */
import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { join, relative, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { parseNav, NAV_SOURCE, buildCatalogue } from './lab-nav-catalogue.mjs';

const require = createRequire(import.meta.url);
const navData = require('../web/profile-viewer/aep-lab-nav-data.js');
export const STATIC_HOSTS = [
  'agentic-ai.html', 'reporting.html', 'firebase-hosting.html', 'customers/index.html',
  'customers/adobe/account-intelligence.html', 'call-center-demo.html', 'call-centre-demo-v1.html',
];
export const EXCLUSIONS = {
  '_archive/firebase-hosting-legacy/firebase-hosting.html': {
    mode: 'excluded-archive',
    reason: 'Archived duplicate, not a discovery destination. Legacy ../ asset references are unresolved at its current depth; no live shared-menu claim.',
  },
  'oldmutual-demo.html': {
    mode: 'excluded-customer-site',
    reason: 'Customer website has a loader reference but no Lab sidebar mount. Do not copy Lab navigation into its branded site menu.',
  },
};

function htmlFiles(root) {
  return readdirSync(root, { withFileTypes: true }).flatMap((entry) => {
    const path = join(root, entry.name);
    if (entry.isDirectory()) return entry.name === 'node_modules' || entry.name.startsWith('.') ? [] : htmlFiles(path);
    return entry.name.endsWith('.html') ? [path] : [];
  });
}

export function inspectHosts(repoRoot) {
  const root = join(repoRoot, 'web/profile-viewer');
  const records = [];
  const errors = [];
  for (const file of htmlFiles(root)) {
    const path = relative(root, file).replaceAll('\\', '/');
    const html = readFileSync(file, 'utf8');
    const loaders = [...html.matchAll(/<script\b[^>]*\bsrc=["']([^"']*aep-lab-nav\.js[^"']*)["'][^>]*>/g)];
    const mounts = [...html.matchAll(/<aside\b[^>]*\bclass=["'][^"']*\bdashboard-sidebar\b[^"']*["'][^>]*>/g)];
    const copied = /<nav\b[^>]*class=["'][^"']*\bdashboard-sidebar-nav\b/.test(html);
    if (!loaders.length && !mounts.length && !copied) continue;
    if (EXCLUSIONS[path]) {
      records.push({ path, ...EXCLUSIONS[path], loaders: loaders.length, mounts: mounts.length });
      continue;
    }
    if (loaders.length !== 1 || mounts.length !== 1) errors.push(`${path}: expected one common loader and one Lab mount`);
    const loader = loaders[0];
    if (loader) {
      const resolved = new URL(loader[1], 'https://lab.invalid/profile-viewer/' + path).pathname;
      if (resolved !== '/profile-viewer/aep-lab-nav.js') errors.push(`${path}: loader resolves to ${resolved}`);
    }
    let mode = /aepDeferredDashboardShell/.test(html) ? 'deferred' : path.startsWith('social/') ? 'social-flyout'
      : /id="ccSidebar"/.test(html) ? 'contact-centre-offcanvas'
        : path.includes('/') ? 'nested' : 'shared-sidebar';
    const mount = mounts[0];
    const sidebarStart = mount ? mount.index + mount[0].length : 0;
    const sidebarEnd = html.indexOf('</aside>', sidebarStart);
    const sidebar = html.slice(sidebarStart, sidebarEnd);
    if (STATIC_HOSTS.includes(path)) {
      if (/<nav\b/.test(sidebar) || /sidebar-collapse\.js/.test(html)) errors.push(`${path}: copied menu or duplicate collapse controller remains`);
      if (mode === 'shared-sidebar') mode = 'migrated-static';
    }
    if (mode === 'contact-centre-offcanvas') {
      for (const hook of ['id="ccSidebar"', 'id="ccNavCloseBtn"', 'id="ccNavOpenBtn"', 'aria-hidden="true"']) {
        if (!html.includes(hook)) errors.push(`${path}: missing ${hook}`);
      }
      if (!/ccNavBackdrop/.test(html)) errors.push(`${path}: missing contact-centre backdrop`);
    }
    records.push({ path, mode, loaders: loaders.length, mounts: mounts.length,
      sourceAccess: { firebaseAuthCompat: /firebase-auth-compat\.js/.test(html),
        accessScope: /aep-access-scope\.js/.test(html), accessOnboarding: /aep-access-onboarding\.js/.test(html) },
      runtimeStatus: 'not-executed-in-lane',
      evidence: 'Shared renderer contract; source mount/path checked. Runtime access/theme/keyboard acceptance remains a browser gate.' });
  }
  return { records, errors };
}

export function verifyNavigation(repoRoot) {
  const result = inspectHosts(repoRoot);
  const fixture = JSON.parse(readFileSync(join(repoRoot, 'scripts/fixtures/lab-navigation-baseline.json'), 'utf8'));
  const ledger = JSON.parse(readFileSync(join(repoRoot, 'docs/lab-navigation-hosts.json'), 'utf8'));
  const nav = parseNav(readFileSync(join(repoRoot, NAV_SOURCE), 'utf8'));
  const records = navData.create(nav, []);
  for (const [alias, target] of Object.entries(navData.routeAliases)) {
    if (!navData.find(records, alias) || !existsSync(join(repoRoot, 'web/profile-viewer', target))) {
      result.errors.push(`Broken route alias: ${alias} -> ${target}`);
    }
  }
  const rawHrefs = [];
  navData.traverse(nav, (item) => rawHrefs.push(item.href));
  for (const href of fixture.launchHrefs) {
    if (!rawHrefs.includes(href)) result.errors.push(`Legacy launch URL removed: ${href}`);
  }
  const expected = new Map(ledger.hosts.map((host) => [host.path, host]));
  for (const host of result.records) {
    const prior = expected.get(host.path);
    if (!prior || prior.mode !== host.mode || prior.loaders !== host.loaders || prior.mounts !== host.mounts ||
        JSON.stringify(prior.sourceAccess) !== JSON.stringify(host.sourceAccess)) {
      result.errors.push(`Unreviewed host/mount change: ${host.path}`);
    }
    expected.delete(host.path);
  }
  for (const path of expected.keys()) result.errors.push(`Ledger host disappeared: ${path}`);
  for (const record of records) {
    const path = record.route.split(/[?#]/)[0];
    if (path === '/atlantis') {
      const hosting = JSON.parse(readFileSync(join(repoRoot, 'firebase.json'), 'utf8')).hosting;
      if (![].concat(hosting).some((config) => config.public === 'web' && (config.rewrites || []).some((rewrite) =>
        rewrite.source === '/atlantis' && rewrite.destination === '/atlantis.html')) ||
        !existsSync(join(repoRoot, 'web/atlantis.html'))) result.errors.push('Atlantis rewrite or target disappeared');
    } else if (!existsSync(join(repoRoot, 'web', path))) result.errors.push(`Missing launch target: ${record.href}`);
  }
  const catalogue = buildCatalogue(repoRoot);
  const tracked = catalogue.pages.filter((page) => page.tracked).map((page) => page.route);
  for (const route of tracked) {
    if (!fixture.telemetryRoutes.includes(route)) result.errors.push(`Telemetry policy expanded without review: ${route}`);
  }
  const launchHrefs = new Set(catalogue.pages.flatMap((page) => page.launchHrefs));
  for (const href of fixture.launchHrefs) {
    if (!launchHrefs.has(href)) result.errors.push(`Catalogue lost launch variant: ${href}`);
  }
  return result;
}

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..');
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const { records, errors } = verifyNavigation(repoRoot);
  if (errors.length) {
    console.error(errors.join('\n'));
    process.exitCode = 1;
  } else console.log(`[lab-navigation] ${records.length} classified hosts; routes, hooks, catalogue and telemetry policy structurally consistent`);
}
