const BOARD_WIDTH = 1920;
const BOARD_GAP = 22;
const MAX_NODE_WIDTH = 250;
const LAYOUT_OFFSETS = { experience: 0, 'platform-intro': 0, 'marketer-story': 0, core: 0, content: 2000, agentic: 4500, solution: 7000, concierge: 0, creative: 0, ingest: 0 };

export const ARCHITECTURE_LAYOUTS = {
  experience: {
    label: 'The technology powering the experience',
    fixed: true,
    zones: [
      { id: 'persona', label: 'Customer', x: 0, width: 300 },
      { id: 'engagement', label: 'Customer engagement', x: 300, width: 700 },
      { id: 'sdk', label: 'Experience signals', x: 1020, width: 340 },
      { id: 'edge', label: 'At the edge', x: 1440, width: 400 },
    ],
    foundation: { x: 1040, y: 680, width: 800, height: 230 },
    expandedFoundation: { x: 340, y: 560, width: 1300, height: 500 },
    contextTransform: { x: 20, y: 145, scale: 0.45 },
  },
  'platform-intro': {
    label: 'Platform introduction',
    fixed: true,
    zones: [
      { id: 'customer', label: 'Customer systems', x: 0, width: 340 },
      { id: 'foundation', label: 'Adobe Experience Platform', x: 340, width: 980 },
      { id: 'applications', label: 'Adobe applications', x: 1320, width: 340 },
      { id: 'customer-right', label: 'Customer engagement', x: 1660, width: 260 },
    ],
  },
  'marketer-story': {
    label: 'Marketer experience',
    fixed: true,
    zones: [
      { id: 'marketer', label: 'Marketer and customer systems', x: 0, width: 350 },
      { id: 'foundation', label: 'Adobe Experience Platform', x: 350, width: 750 },
      { id: 'applications', label: 'Adobe applications', x: 1100, width: 440 },
      { id: 'engagement', label: 'Customer engagement', x: 1540, width: 380 },
    ],
    boundary: { x: 350, y: 635, width: 1190, height: 405 },
  },
  concierge: {
    label: 'Behind a visitor prompt',
    fixed: true,
    authoredRoutes: true,
    zones: [
      { id: 'entry', label: 'Customer website & systems', x: 0, width: 456 },
      { id: 'runtime', label: 'Adobe services', x: 456, width: 1024 },
      { id: 'reply', label: 'Customer experience & content', x: 1480, width: 440 },
    ],
  },
  creative: {
    label: 'The creative process behind the asset',
    fixed: true,
    authoredRoutes: true,
    zones: [
      { id: 'request', label: 'Brand team request', x: 0, width: 360 },
      { id: 'work', label: 'Creative work in progress', x: 360, width: 1040 },
      { id: 'deliver', label: 'Approved content & experience', x: 1400, width: 520 },
    ],
  },
  ingest: {
    label: 'How data reaches Experience Platform',
    fixed: true,
    authoredRoutes: true,
    zones: [
      { id: 'sources', label: 'Customer & customer systems', x: 0, width: 520 },
      { id: 'collect', label: 'Collection & ingestion methods', x: 520, width: 660 },
      { id: 'platform', label: 'Adobe Experience Platform', x: 1180, width: 740 },
    ],
  },
  core: {
    label: 'Customer architecture',
    zones: [
      { id: 'experience', label: 'Experience & channels' },
      { id: 'collection', label: 'Data collection' },
      { id: 'data', label: 'Data foundation' },
      { id: 'profile', label: 'Profile & identity' },
      { id: 'decision', label: 'Decisioning' },
      { id: 'engagement', label: 'Customer engagement' },
      { id: 'enterprise', label: 'Enterprise & insight' },
    ],
    boundary: ['collection', 'decision'],
    boundaryLabel: 'ADOBE EXPERIENCE PLATFORM',
  },
  content: {
    label: 'Content supply chain',
    zones: [
      { id: 'brief', label: 'Brief & sources' },
      { id: 'plan', label: 'Plan' },
      { id: 'create', label: 'Create' },
      { id: 'review', label: 'Review' },
      { id: 'produce', label: 'Produce & manage' },
      { id: 'activate', label: 'Deliver' },
      { id: 'measure', label: 'Measure' },
    ],
  },
  agentic: {
    label: 'Agentic workflow',
    zones: [
      { id: 'identity', label: 'Identity & access' },
      { id: 'context', label: 'Task & context' },
      { id: 'plan', label: 'Plan' },
      { id: 'execute', label: 'Execute' },
      { id: 'tools', label: 'Connected tools' },
      { id: 'approval', label: 'Human approval' },
      { id: 'audit', label: 'Audit & return' },
    ],
  },
  solution: {
    label: 'Solution detail',
    zones: [
      { id: 'source', label: 'Customer context' },
      { id: 'data', label: 'Data & interfaces' },
      { id: 'product', label: 'Adobe solution' },
      { id: 'configure', label: 'Configuration' },
      { id: 'activate', label: 'Activation' },
      { id: 'experience', label: 'Experience' },
      { id: 'measure', label: 'Measure & govern' },
    ],
  },
};

const NODE_ZONES = {
  experience: {
    persona: ['xp-persona'],
    engagement: ['xp-channel', 'xp-aem', 'xp-creative', 'xp-concierge'],
    sdk: ['xp-sdk'],
    edge: ['xp-edge'],
  },
  'platform-intro': {
    customer: ['xp-crm', 'xp-warehouse', 'xp-bi'],
    'customer-right': ['xp-inbound', 'xp-channels', 'xp-paid-media', 'xp-reporting'],
    foundation: [
      'xp-ingest', 'xp-lake', 'xp-identity', 'xp-profile', 'xp-record-ingest',
      'xp-fac',
    ],
    applications: ['xp-decision', 'xp-ajo', 'xp-rtcdp', 'xp-cja'],
  },
  'marketer-story': {
    marketer: ['mk-person', 'mk-source'],
    foundation: ['mk-workspace', 'mk-coworker', 'mk-lake'],
    applications: ['mk-genstudio', 'mk-cdp', 'mk-ajo', 'mk-cja'],
    engagement: ['mk-channel', 'mk-report'],
  },
  creative: {
    request: ['cf-brief'],
    work: ['cf-workfront', 'cf-creative', 'cf-frame', 'cf-firefly', 'cf-storage'],
    deliver: ['cf-assets', 'cf-sites', 'cf-persona'],
  },
  ingest: {
    sources: ['if-persona', 'if-apps', 'if-server', 'if-stream', 'if-crm', 'if-warehouse'],
    collect: ['if-sdk', 'if-edge', 'if-stream-connect', 'if-batch', 'if-fac'],
    platform: ['if-datasets', 'if-profile', 'if-identity', 'if-lake', 'if-audiences'],
  },
  concierge: {
    entry: ['bc-visitor', 'bc-channel', 'bc-live-api'],
    runtime: ['bc-concierge', 'bc-skill', 'bc-integration', 'bc-guardrails', 'bc-answer', 'bc-analytics', 'bc-profile'],
    reply: ['bc-response', 'bc-knowledge'],
  },
  core: {
    experience: ['a-device', 't-web', 'r-msg', 'c3-outcome'],
    collection: ['a-edge', 't-edge', 'pf-tags', 'pf-mobile', 'pf-edge', 'a-profile-ingest', 'pf-ingestion-choice'],
    data: ['a-lake', 'a-fac', 'pf-xdm', 'pf-profile-dataset'],
    profile: ['a-profile', 'a-cdp', 'pf-identity'],
    decision: ['a-decide', 't-target', 't-control', 't-challenger', 'p-elig', 'p-rank', 'p-cap', 'p-ret', 'q-qualify', 'q-govern', 'q-activate', 'pf-segments', 'pf-governance', 'pf-consent'],
    engagement: ['a-sites', 'a-assets', 'a-gen', 'a-ajo', 'r-apps', 'j-trigger', 'j-wait', 'j-check', 'j-send', 'j-exit', 'm-author', 'm-preview', 'm-publish', 'm-cdn', 'v-brief', 'v-gen', 'v-check', 'v-activate', 'c3-brand-concierge', 'c3-approved-context'],
    enterprise: ['c-bi', 'c-stream', 'c-crm', 'c-wh', 'c-ads', 'a-cja', 't-report', 'pf-query', 'pf-destinations', 'k-conn', 'k-view', 'k-ws', 'k-aud'],
  },
  content: {
    brief: ['cs-brief', 'cs-product-api', 'cs-customer-dam'],
    plan: ['cs-workfront'],
    create: ['cs-creative', 'cs-firefly'],
    review: ['cs-frame'],
    produce: ['cs-production', 'cs-assets'],
    activate: ['cs-genstudio', 'cs-ads', 'cs-commerce', 'cs-cms-cdn'],
    measure: ['cs-insights'],
  },
  agentic: {
    identity: ['cw-client', 'cw-ims', 'cw-access'],
    context: ['e-outcome', 'e-context', 'cw-files'],
    plan: ['e-task', 'cw-harness'],
    execute: ['e-act', 'cw-model', 'cw-sandbox', 'g-agent'],
    tools: ['g-tools', 'cw-gateway', 'cw-tools'],
    approval: ['e-review', 'cw-confirm', 'g-approve'],
    audit: ['e-verify', 'e-experience', 'cw-audit', 'g-marketer'],
  },
  solution: {
    source: [
      'mm-data-sources', 'commerce-customer-source', 'mk-crm', 'mk-customer-platform',
      'cmp-customer-context', 'wf-request', 'wf-existing-pm', 'frame-source',
      'frame-customer-dam', 'cja-egress-lake', 'cja-egress-warehouse',
      'ca-question', 'ca-sources', 'ca-existing-workflow',
    ],
    data: ['commerce-catalog', 'mk-engagement', 'cja-egress-query'],
    product: [
      'mm-data-modeler', 'commerce-platform', 'mk-engage', 'cmp-adobe-campaign',
      'wf-workfront', 'frame-io', 'cja-egress-view', 'ca-candidates',
    ],
    configure: [
      'mm-scenarios', 'mk-program', 'mk-existing-tool', 'cmp-deployment-check',
      'wf-plan', 'frame-feedback', 'cja-egress-extension', 'ca-scope', 'ca-method',
    ],
    activate: ['mm-planning-view', 'cmp-verified-path', 'wf-tasks', 'frame-approved'],
    experience: ['mm-performance', 'commerce-storefront', 'wf-deliverable', 'cja-egress-bi'],
    measure: ['mm-review-check', 'ca-evidence'],
  },
};

const LAYOUT_BY_TRACK = {
  core: 'core',
  'customer-narrative': 'core',
  platform: 'core',
  'content-supply': 'content',
  employee: 'agentic',
  'coworker-security': 'agentic',
  'solution-mix-modeler': 'solution',
  'solution-ajo': 'solution',
  'solution-cdp': 'solution',
  'solution-cja': 'solution',
  'solution-decide': 'solution',
  'solution-target': 'solution',
  'solution-aem': 'solution',
  'solution-genstudio': 'solution',
  'solution-commerce': 'solution',
  'solution-marketo-campaign': 'solution',
  'solution-workfront': 'solution',
  'solution-frame-io': 'solution',
  'solution-cja-egress': 'solution',
  'solution-content-analytics': 'solution',
  'solution-brand-concierge': 'concierge',
  'creative-flow': 'creative',
  'ingest-flow': 'ingest',
};

const LAYER_BY_NODE = new Map([
  ...['a-lake', 'a-fac', 'a-cdp', 'a-profile-ingest', 'pf-tags', 'pf-mobile', 'pf-edge', 'pf-xdm',
    'pf-profile-dataset', 'pf-identity', 'pf-segments', 'pf-query', 'pf-ingestion-choice',
    'pf-governance', 'pf-consent', 'pf-destinations', 'if-sdk', 'if-edge', 'if-stream-connect', 'if-batch',
    'if-fac', 'if-datasets', 'if-profile', 'if-identity', 'if-lake', 'if-audiences'].map((id) => [id, 'data']),
  ...['a-sites', 'a-assets', 'a-gen', 'a-ajo', 'r-msg', 'cs-brief', 'cs-workfront', 'cs-creative',
    'xp-creative', 'cs-frame', 'cs-firefly', 'cs-production', 'cs-assets', 'cs-genstudio', 'cs-ads',
    'cs-insights', 'cs-commerce', 'cs-product-api', 'cs-customer-dam', 'cs-cms-cdn',
    'wf-request', 'wf-workfront', 'wf-plan', 'wf-tasks', 'wf-deliverable', 'wf-existing-pm',
    'frame-source', 'frame-io', 'frame-feedback', 'frame-approved', 'frame-customer-dam',
    'commerce-platform', 'commerce-catalog', 'commerce-storefront', 'commerce-customer-source',
    'mk-engage', 'mk-program', 'mk-engagement', 'mk-crm', 'mk-customer-platform', 'mk-existing-tool',
    'cmp-customer-context', 'cmp-adobe-campaign', 'cmp-deployment-check', 'cmp-verified-path',
    'cf-workfront', 'cf-creative', 'cf-frame', 'cf-firefly', 'cf-storage', 'cf-assets', 'cf-sites'].map((id) => [id, 'content']),
  ...['a-cja', 't-report', 'k-conn', 'k-view', 'k-ws', 'k-aud', 'cja-egress-view',
    'cja-egress-extension', 'cja-egress-bi', 'cja-egress-lake', 'cja-egress-query',
    'cja-egress-warehouse', 'ca-question', 'ca-scope', 'ca-candidates', 'ca-sources',
    'ca-method', 'ca-evidence', 'ca-existing-workflow', 'mm-data-sources', 'mm-data-modeler',
    'mm-scenarios', 'mm-planning-view', 'mm-performance', 'mm-review-check'].map((id) => [id, 'insight']),
  ...['g-marketer', 'g-agent', 'g-approve', 'g-tools', 'e-outcome', 'e-task', 'e-context', 'e-act',
    'e-review', 'e-verify', 'e-experience', 'cw-client', 'cw-ims', 'cw-access', 'cw-harness',
    'cw-model', 'cw-files', 'cw-gateway', 'cw-sandbox', 'cw-confirm', 'cw-tools', 'cw-audit'].map((id) => [id, 'agentic']),
  ...['pf-governance', 'pf-consent', 'q-govern', 'cw-access', 'cw-audit'].map((id) => [id, 'governance']),
  ...['bc-guardrails'].map((id) => [id, 'governance']),
]);

const CUSTOMER_OWNED = new Set([
  'a-device', 't-web', 'r-msg', 'r-apps', 'c-bi', 'c-stream', 'c-crm', 'c-wh', 'c-ads',
  'xp-crm', 'xp-warehouse', 'xp-inbound', 'xp-channels', 'xp-paid-media', 'xp-reporting', 'xp-bi',
  'c3-outcome', 'c3-approved-context', 'cs-brief', 'cs-ads', 'cs-product-api', 'cs-customer-dam',
  'cs-cms-cdn', 'e-outcome', 'e-experience', 'mm-data-sources', 'mm-review-check',
  'commerce-storefront', 'commerce-customer-source', 'mk-crm', 'mk-customer-platform',
  'mk-existing-tool', 'cmp-customer-context', 'cmp-verified-path', 'wf-request', 'wf-existing-pm',
  'frame-source', 'frame-approved', 'frame-customer-dam', 'cja-egress-bi', 'cja-egress-warehouse',
  'cja-egress-lake', 'ca-question', 'ca-sources', 'ca-existing-workflow',
  'bc-visitor', 'bc-channel', 'bc-live-api', 'bc-knowledge', 'bc-response', 'cf-brief', 'cf-persona',
  'if-persona', 'if-apps', 'if-server', 'if-stream', 'if-crm', 'if-warehouse',
]);

const FLOW_TYPES = new Set(['ingress', 'intra', 'egress', 'activation', 'approval']);

function layoutForNode(node) {
  if (node.layout) return node.layout;
  if (Object.values(NODE_ZONES['marketer-story']).some((ids) => ids.includes(node.id))) return 'marketer-story';
  if (Object.values(NODE_ZONES['platform-intro']).some((ids) => ids.includes(node.id))) return 'platform-intro';
  if (Object.values(NODE_ZONES.experience).some((ids) => ids.includes(node.id))) return 'experience';
  if (['g-marketer', 'g-agent', 'g-approve', 'g-tools'].includes(node.id)) return 'agentic';
  return LAYOUT_BY_TRACK[node.sourceTrack];
}

function flowForLink(id, link, nodes) {
  if (link.flow) {
    if (!FLOW_TYPES.has(link.flow)) throw new Error(`${id}: unknown architecture flow "${link.flow}"`);
    return link.flow;
  }
  if (id.includes('confirm') || id.includes('approve') || id === 'cw-write') return 'approval';
  const from = nodes[link.from];
  const to = nodes[link.to];
  if (from.owner === 'customer' && to.owner !== 'customer') return 'ingress';
  if (from.owner !== 'customer' && to.owner === 'customer') return 'egress';
  if (from.zone === 'decision' && ['engagement', 'experience'].includes(to.zone)) return 'activation';
  if (from.zone === 'engagement' && to.zone === 'experience') return 'activation';
  if (from.zone === 'enterprise' && to.zone !== 'enterprise') return 'ingress';
  if (from.zone !== 'enterprise' && to.zone === 'enterprise') return 'egress';
  return 'intra';
}

function zoneGeometry(layout, zoneId) {
  const index = layout.zones.findIndex(({ id }) => id === zoneId);
  if (index < 0) return null;
  const width = BOARD_WIDTH / layout.zones.length;
  return { x: layout.zones[index].x ?? index * width, width: layout.zones[index].width ?? width };
}

export function prepareArchitectureLayout(story) {
  const trackLayouts = story.layouts || {};
  for (const id of Object.keys(trackLayouts)) {
    if (Object.hasOwn(ARCHITECTURE_LAYOUTS, id)) throw new Error(`Track layout ${id} would replace a built-in layout`);
  }
  const layouts = { ...ARCHITECTURE_LAYOUTS, ...trackLayouts };
  const nodes = {};
  const pending = [];
  for (const [id, source] of Object.entries(story.board.nodes)) {
    const node = { ...source, id };
    const layoutId = layoutForNode(node);
    const layout = layouts[layoutId];
    const zoneId = Object.entries(NODE_ZONES[layoutId] || {})
      .find(([, ids]) => ids.includes(id))?.[0] || (trackLayouts[layoutId] ? node.zone : undefined);
    const geometry = layout && zoneId ? zoneGeometry(layout, zoneId) : null;
    if (!geometry) throw new Error(`${id}: no architecture zone is defined for ${node.sourceTrack}`);
    const layer = LAYER_BY_NODE.get(id) || node.layer || (CUSTOMER_OWNED.has(id) || node.customer ? 'customer' : 'platform');
    const owner = CUSTOMER_OWNED.has(id) || node.customer ? 'customer' : 'adobe';
    const kind = node.chip ? 'step' : (node.customer || owner === 'customer' ? 'system' : (node.logo ? 'product' : 'capability'));
    const width = node.chip ? node.w : Math.min(node.w, Math.floor(geometry.width - BOARD_GAP));
    const prepared = {
      ...node,
      layoutId,
      zone: zoneId,
      layer,
      owner,
      kind,
      w: width,
      x: node.chip || layout.fixed ? node.x : geometry.x + (geometry.width - width) / 2,
    };
    nodes[id] = prepared;
    pending.push({ id, sourceY: node.y, sourceX: node.x, node: prepared });
  }

  const stepGroups = new Map();
  for (const item of pending.filter(({ node }) => node.kind === 'step')) {
    const key = `${item.node.layoutId}:${item.node.sourceTrack}:${item.sourceY}`;
    if (!stepGroups.has(key)) stepGroups.set(key, []);
    stepGroups.get(key).push(item);
  }
  for (const items of stepGroups.values()) {
    items.sort((a, b) => a.sourceX - b.sourceX || a.id.localeCompare(b.id));
    const totalWidth = items.reduce((sum, item) => sum + item.node.w, 0) + (items.length - 1) * 18;
    let x = (BOARD_WIDTH - totalWidth) / 2;
    for (const { node } of items) {
      node.x = x;
      x += node.w + 18;
    }
  }

  const stacks = new Map();
  for (const item of pending.filter(({ node }) => node.kind !== 'step' && !layouts[node.layoutId].fixed)) {
    const key = `${item.node.layoutId}:${item.node.zone}`;
    if (!stacks.has(key)) stacks.set(key, []);
    stacks.get(key).push(item);
  }
  for (const items of stacks.values()) {
    items.sort((a, b) => a.sourceY - b.sourceY || a.sourceX - b.sourceX || a.id.localeCompare(b.id));
    let bottom = -Infinity;
    for (const { sourceY, node } of items) {
      node.y = Math.max(sourceY, bottom + 20);
      bottom = node.y + node.h;
    }
  }

  const layoutBottoms = new Map();
  for (const node of Object.values(nodes).filter(({ kind }) => kind !== 'step')) {
    layoutBottoms.set(node.layoutId, Math.max(layoutBottoms.get(node.layoutId) ?? -Infinity, node.y + node.h));
  }
  const orderedStepGroups = [...stepGroups.values()].sort((a, b) => {
    const first = a[0];
    const second = b[0];
    return first.node.layoutId.localeCompare(second.node.layoutId)
      || first.node.sourceTrack.localeCompare(second.node.sourceTrack)
      || first.sourceY - second.sourceY;
  });
  const stepRows = new Map();
  for (const items of orderedStepGroups) {
    const layoutId = items[0].node.layoutId;
    const row = stepRows.get(layoutId) || 0;
    const y = (layoutBottoms.get(layoutId) ?? 0) + 72 + row * 104;
    stepRows.set(layoutId, row + 1);
    for (const { node } of items) node.y = y;
  }

  for (const node of Object.values(nodes)) node.y += LAYOUT_OFFSETS[node.layoutId] ?? 0;

  const links = {};
  for (const [id, source] of Object.entries(story.board.links)) {
    const link = { ...source, flow: flowForLink(id, source, nodes) };
    const from = nodes[link.from];
    const to = nodes[link.to];
    if (from.layoutId === to.layoutId && layouts[from.layoutId].authoredRoutes) {
      if (link.via) link.via = link.via.map(([x, y]) => [x, y + (LAYOUT_OFFSETS[from.layoutId] ?? 0)]);
      links[id] = link;
      continue;
    }
    const dx = (to.x + to.w / 2) - (from.x + from.w / 2);
    const dy = (to.y + to.h / 2) - (from.y + from.h / 2);
    if (Math.abs(dx) >= Math.abs(dy)) {
      link.fromSide = dx >= 0 ? 'r' : 'l';
      link.toSide = dx >= 0 ? 'l' : 'r';
    } else {
      link.fromSide = dy >= 0 ? 'b' : 't';
      link.toSide = dy >= 0 ? 't' : 'b';
    }
    delete link.via;
    links[id] = link;
  }
  return { ...story, layouts, board: { ...story.board, nodes, links } };
}

export function architectureFlowForLink(link) {
  return FLOW_TYPES.has(link.flow) ? link.flow : 'intra';
}

export function architectureZoneGeometry(layoutId, zoneId, layouts = ARCHITECTURE_LAYOUTS) {
  const layout = layouts[layoutId];
  return layout ? zoneGeometry(layout, zoneId) : null;
}
