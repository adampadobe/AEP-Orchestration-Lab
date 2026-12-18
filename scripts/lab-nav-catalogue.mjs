/**
 * Shared Profile Viewer page catalogue derived from the sidebar NAV array in
 * web/profile-viewer/aep-lab-nav.js (the single source of truth for nav pages).
 *
 * Used by scripts/build-lab-nav-catalogue.mjs (writes functions/labNavCatalogue.json
 * for the usage route allowlist and heat map labels) and scripts/build-whats-new.mjs.
 */
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const navData = require('../web/profile-viewer/aep-lab-nav-data.js');

export const NAV_SOURCE = 'web/profile-viewer/aep-lab-nav.js';
export const ROUTE_PREFIX = '/profile-viewer/';

// Discovery is not telemetry consent. Expanding this historical policy requires
// a separate privacy/authorization review, not merely a new sidebar destination.
export const TRACKABLE_ROUTES = new Set([
  'home-new.html', 'global-settings.html', 'usage-statistics.html', 'index.html',
  'schema-viewer.html', 'audience-membership.html', 'profile-generation.html',
  'profile-generation-snowflake.html', 'consent.html', 'gmail-engagement.html',
  'gmail-diagnostics.html', 'journeys.html', 'event-tool.html',
  'orchestrated-campaign-trigger.html', 'webhooks.html', 'live-activities.html',
  'brand-scraper.html', 'image-hosting.html', 'demo-asset-library.html',
  'demo-studio.html', 'demo-flows.html', 'pdf-personalisation.html',
  'firebase-database.html', 'audit-events.html', 'mcp-servers.html',
  'content-decision-live-edge.html', 'decisioning-catalog.html',
  'journey-arbitration-v3.html', 'tags.html', 'my-data-flows.html',
  'demos/llm-demo/llm-demo.html', 'ipad-demo.html', 'cp-decisioning-demo.html',
  'qatar-loyalty-demo.html', 'jet2-loyalty-demo.html', 'lloyds-loyalty-demo.html',
  'home.html', 'profile.html',
].map((href) => ROUTE_PREFIX + href));

/** Pages tracked before the catalogue existed that are not in the sidebar. */
export const EXTRA_PAGES = Object.freeze([
  { href: 'home.html', label: 'Home (classic)' },
  { href: 'profile.html', label: 'Profile' },
]);

/** Return the source text of the `var NAV = [...]` array literal. */
export function navArrayLiteral(source) {
  const marker = /var NAV\s*=\s*\[/.exec(source);
  if (!marker) throw new Error(`Unable to find "var NAV = [" in ${NAV_SOURCE}`);
  const start = marker.index + marker[0].length - 1;
  let depth = 0;
  let quote = null;
  for (let i = start; i < source.length; i += 1) {
    const c = source[i];
    const next = source[i + 1];
    if (quote) {
      if (c === '\\') i += 1;
      else if (c === quote) quote = null;
      continue;
    }
    if (c === '/' && next === '/') { i = source.indexOf('\n', i); if (i < 0) break; continue; }
    if (c === '/' && next === '*') { i = source.indexOf('*/', i + 2) + 1; if (i <= 0) break; continue; }
    if (c === "'" || c === '"' || c === '`') { quote = c; continue; }
    if (c === '[') depth += 1;
    else if (c === ']') {
      depth -= 1;
      if (depth === 0) return source.slice(start, i + 1);
    }
  }
  throw new Error(`Unterminated NAV array in ${NAV_SOURCE}`);
}

/** Evaluate the NAV literal in an empty sandbox (data only, no globals). */
export function parseNav(source) {
  const nav = vm.runInNewContext('(' + navArrayLiteral(source) + ')', Object.create(null), { timeout: 1000 });
  if (!Array.isArray(nav)) throw new Error('NAV is not an array');
  return nav;
}

/** Flatten NAV into [{href,label,navGroup,navGroupId,subgroup}] in sidebar order. */
export function flattenNav(nav) {
  const pages = [];
  navData.traverse(nav, (item, parents) => {
    const group = parents.find((entry) => entry.group);
    const subgroup = parents.find((entry) => entry.label);
    pages.push({
      href: item.href,
      route: navData.route(item.href),
      label: String(item.label || item.href).replace(/\s*\(in development\)\s*$/i, '').trim(),
      navGroup: group ? group.group : null,
      navGroupId: group ? group.id : null,
      subgroup: subgroup ? subgroup.label || null : null,
    });
  });
  return pages;
}

/**
 * Usage can only be attributed on pages that load the shared nav (which injects
 * the collector) and Firebase Auth, and that are not redirect stubs.
 */
export function isTrackable(repoRoot, href) {
  const route = navData.route(href).split(/[?#]/)[0];
  if (!TRACKABLE_ROUTES.has(route)) return false;
  const file = join(repoRoot, 'web', route);
  if (!existsSync(file)) return false;
  const html = readFileSync(file, 'utf8');
  return /aep-lab-nav\.js/.test(html) && /firebase-auth-compat\.js/.test(html)
    && !/http-equiv=["']refresh["']/i.test(html);
}

export function buildCatalogue(repoRoot) {
  const records = navData.create(parseNav(readFileSync(join(repoRoot, NAV_SOURCE), 'utf8')), []);
  const pages = new Map();
  for (const record of records) {
    const route = record.route.split(/[?#]/)[0];
    if (!pages.has(route)) pages.set(route, {
      route, label: record.subtype === 'discovery' ? 'Demo discovery' : record.label,
      navGroup: record.group, navGroupId: record.groupId, subgroup: record.brand || null,
      inNav: true, tracked: isTrackable(repoRoot, route), launchHrefs: [], destinationIds: [],
      ...(record.sourceFiles ? { sourceFiles: record.sourceFiles } : {}),
    });
    const page = pages.get(route);
    page.launchHrefs.push(record.href);
    page.destinationIds.push(record.id);
  }
  for (const extra of EXTRA_PAGES) {
    const route = ROUTE_PREFIX + extra.href;
    if (!pages.has(route)) pages.set(route, { route, label: extra.label, navGroup: null,
      navGroupId: null, subgroup: null, inNav: false, tracked: isTrackable(repoRoot, extra.href),
      launchHrefs: [extra.href], destinationIds: [] });
  }
  return {
    source: NAV_SOURCE,
    generator: 'scripts/build-lab-nav-catalogue.mjs',
    pages: [...pages.values()],
  };
}
