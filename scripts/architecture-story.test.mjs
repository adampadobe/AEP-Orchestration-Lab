import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
  architectureChapterAlias,
  architectureChapterIncluded,
  architectureElementEnabled,
  architectureNodeForProducts,
  includeBoardActorAnchors,
  mergeArchitectureTracks,
} from '../web/profile-viewer/architecture-data.mjs';
import { ARCHITECTURE_LAYOUTS, architectureLinkCrossings, architectureLinkObstacles, architectureZoneGeometry, prepareArchitectureLayout } from '../web/profile-viewer/architecture-layout.mjs';

const viewer = new URL('../web/profile-viewer/', import.meta.url);
const read = (name) => JSON.parse(readFileSync(new URL(name, viewer), 'utf8'));
const core = read('data/architecture/core.json');
const tracks = core.manifest.tracks.map((entry) => read(`data/architecture/${entry.file}`));
const story = prepareArchitectureLayout(mergeArchitectureTracks(core, tracks));
const { version, inks, board, stacks, techCategories, products, chapters, lenses, employees, industries } = story;
const has = (object, key) => Object.hasOwn(object, key);
const text = (value) => typeof value === 'string' && value.trim().length > 0;
const engine = readFileSync(new URL('architecture.js', viewer), 'utf8');
const styles = readFileSync(new URL('architecture.css', viewer), 'utf8');
const page = readFileSync(new URL('architecture.html', viewer), 'utf8');
const characters = new Set([...engine.match(/const CHARACTERS = \{([\s\S]*?)\n {2}\};/)[1].matchAll(/^ {4}(\w+): /gm)].map((m) => m[1]));
const slots = techCategories.map(({ id }) => id);
const inkOk = (ink) => ink === undefined || ink === 'ink' || ink === 'ink-muted' || inks.includes(ink);

function routeAnchor(node, side, at = 0.5) {
  if (side === 't') return [node.x + node.w * at, node.y - 6];
  if (side === 'b') return [node.x + node.w * at, node.y + node.h + 6];
  if (side === 'l') return [node.x - 6, node.y + node.h * at];
  return [node.x + node.w + 6, node.y + node.h * at];
}

function segmentIntersectsNode([x1, y1], [x2, y2], node, padding = 4) {
  const left = node.x - padding;
  const right = node.x + node.w + padding;
  const top = node.y - padding;
  const bottom = node.y + node.h + padding;
  const dx = x2 - x1;
  const dy = y2 - y1;
  let t0 = 0;
  let t1 = 1;
  for (const [p, q] of [
    [-dx, x1 - left],
    [dx, right - x1],
    [-dy, y1 - top],
    [dy, bottom - y1],
  ]) {
    if (p === 0) {
      if (q < 0) return false;
      continue;
    }
    const t = q / p;
    if (p < 0) {
      if (t > t1) return false;
      t0 = Math.max(t0, t);
    } else {
      if (t < t0) return false;
      t1 = Math.min(t1, t);
    }
  }
  return true;
}

function routeIntersections(id) {
  const link = board.links[id];
  const from = board.nodes[link.from];
  const to = board.nodes[link.to];
  const points = [
    routeAnchor(from, link.fromSide, link.fromAt),
    ...link.via,
    routeAnchor(to, link.toSide, link.toAt),
  ];
  return Object.entries(board.nodes)
    .filter(([nodeId, node]) => ![link.from, link.to].includes(nodeId) && node.layoutId === from.layoutId)
    .filter(([, node]) => points.slice(1).some((point, index) => segmentIntersectsNode(points[index], point, node)))
    .map(([nodeId]) => nodeId);
}

test('every architecture node is assigned to an in-bounds zone and ownership', () => {
  for (const [id, node] of Object.entries(board.nodes)) {
    const zone = architectureZoneGeometry(node.layoutId, node.zone, story.layouts);
    assert.ok(zone, `${id}: unknown layout zone`);
    assert.ok(['customer', 'adobe'].includes(node.owner), `${id}: missing ownership`);
    assert.ok(['customer', 'data', 'content', 'insight', 'agentic', 'governance', 'platform'].includes(node.layer), `${id}: unknown layer`);
    if (node.kind !== 'step') {
      assert.ok(node.x >= zone.x && node.x + node.w <= zone.x + zone.width, `${id}: box spills outside ${node.zone}`);
    } else {
      assert.ok(node.x >= 0 && node.x + node.w <= 1920, `${id}: process step spills outside board`);
    }
  }
  for (const [id, link] of Object.entries(board.links)) {
    assert.ok(['ingress', 'intra', 'egress', 'activation', 'approval'].includes(link.flow), `${id}: missing flow type`);
  }
});

test('track board contributions merge without mutating core and reject duplicate IDs', () => {
  const fixtureCore = {
    version: 3,
    manifest: {
      schemaVersion: 3,
      tracks: [
        { id: 'one', audience: 'customer' },
        { id: 'two', audience: 'customer' },
      ],
    },
    board: {
      nodes: { coreNode: {} },
      links: { coreLink: {} },
      notes: { coreNote: {} },
    },
  };
  const fixtureTracks = [
    {
      schemaVersion: 3, id: 'one', audience: 'customer',
      board: { nodes: { trackNode: {} }, links: { trackLink: {} }, notes: { trackNote: {} } },
      chapters: {}, lenses: {},
    },
    { schemaVersion: 3, id: 'two', audience: 'customer', chapters: {}, lenses: {} },
  ];
  const before = structuredClone(fixtureCore);
  const merged = mergeArchitectureTracks(fixtureCore, fixtureTracks);
  assert.deepEqual(Object.keys(merged.board.nodes), ['coreNode', 'trackNode']);
  assert.equal(merged.board.nodes.coreNode.sourceTrack, 'core');
  assert.equal(merged.board.nodes.trackNode.sourceTrack, 'one');
  assert.deepEqual(Object.keys(merged.board.links), ['coreLink', 'trackLink']);
  assert.deepEqual(Object.keys(merged.board.notes), ['coreNote', 'trackNote']);
  assert.deepEqual(fixtureCore, before, 'merging must leave the core board untouched');

  const duplicateInSameNamespace = structuredClone(fixtureTracks);
  duplicateInSameNamespace[0].board.nodes.coreNode = {};
  assert.throws(
    () => mergeArchitectureTracks(fixtureCore, duplicateInSameNamespace),
    /Duplicate board element ID "coreNode" across node \(core\) and node \(track "one"\)/,
  );
  const duplicateAcrossNamespaces = structuredClone(fixtureTracks);
  duplicateAcrossNamespaces[0].board.notes.coreLink = {};
  assert.throws(
    () => mergeArchitectureTracks(fixtureCore, duplicateAcrossNamespaces),
    /Duplicate board element ID "coreLink" across link \(core\) and note \(track "one"\)/,
  );
  const duplicateAcrossTracks = structuredClone(fixtureTracks);
  duplicateAcrossTracks[1].board = { nodes: {}, links: {}, notes: { trackNode: {} } };
  assert.throws(
    () => mergeArchitectureTracks(fixtureCore, duplicateAcrossTracks),
    /Duplicate board element ID "trackNode" across node \(track "one"\) and note \(track "two"\)/,
  );
});

test('board nodes, links and notes are well formed and logos come from the approved catalog', () => {
  assert.equal(version, 3);
  const catalog = new Set(read('data/architecture-logos.json').logos.map(({ file }) => file));
  const checkLogo = (owner, logo) => {
    assert.ok(catalog.has(logo), `${owner}: logo is not in the existing catalog`);
    assert.ok(existsSync(new URL(logo, viewer)), `${owner}: missing logo file`);
  };
  for (const [id, node] of Object.entries(board.nodes)) {
    assert.ok(['x', 'y', 'w', 'h'].every((k) => Number.isFinite(node[k])), `${id}: bad geometry`);
    assert.ok(text(node.title) && inkOk(node.ink), `${id}: missing title or unknown ink`);
    assert.ok(node.info && text(node.info.what) && text(node.info.value) && text(node.info.tech), `${id}: incomplete detail card`);
    if (node.logo) checkLogo(id, node.logo);
    if (node.slot) assert.ok(slots.includes(node.slot) || node.slot === 'employee', `${id}: unknown slot`);
  }
  for (const [id, link] of Object.entries(board.links)) {
    assert.ok(has(board.nodes, link.from) && has(board.nodes, link.to) && link.from !== link.to, `${id}: invalid endpoints`);
    assert.ok(inkOk(link.ink), `${id}: unknown ink`);
  }
  for (const [id, note] of Object.entries(board.notes)) {
    assert.ok(Array.isArray(note.lines) && note.lines.every(text), `${id}: empty note`);
  }
  for (const slot of ['bi', 'streaming', 'crm', 'warehouse', 'ads', 'callcenter']) assert.ok(slots.includes(slot), `${slot}: missing technology category`);
  for (const category of techCategories) {
    assert.ok(text(category.label) && text(category.ingest), `${category.id}: missing label or ingestion method`);
    assert.equal(category.vendors.at(-1).id, 'generic', `${category.id}: needs a vendor-neutral choice`);
    for (const vendor of category.vendors) {
      assert.ok(text(vendor.id) && text(vendor.label), `${category.id}: invalid vendor`);
      if (vendor.logo) checkLogo(`${category.id}.${vendor.id}`, vendor.logo);
    }
  }
  assert.ok(stacks.length > 0);
  for (const stack of stacks) {
    assert.ok(text(stack.id) && text(stack.label), 'invalid stack');
    for (const category of techCategories) {
      assert.ok(category.vendors.some(({ id }) => id === stack.vendors[category.id]), `${stack.id}: unknown ${category.id} vendor`);
    }
  }
});

test('customer technology checklist hides unchecked systems and their flows everywhere', () => {
  for (const id of ['xp-crm', 'xp-warehouse', 'xp-bi', 'xp-paid-media', 'c-crm', 'if-crm', 'if-warehouse', 'if-stream']) {
    assert.ok(slots.includes(board.nodes[id].slot), `${id}: customer system must follow the checklist`);
  }
  const off = { tech: { crm: false } };
  assert.equal(architectureElementEnabled(board, 'xp-crm', off), false);
  assert.equal(architectureElementEnabled(board, 'xp-crm-ingest', off), false, 'a flow from a hidden system must disappear too');
  assert.equal(architectureElementEnabled(board, 'xp-record-ingest', off), true, 'Adobe ingestion stays on the board');
  assert.equal(architectureElementEnabled(board, 'xp-warehouse', off), true);
  assert.equal(architectureElementEnabled(board, 'xp-crm', { tech: { crm: true } }), true);
  assert.equal(architectureElementEnabled(board, 'xp-crm'), true, 'without a checklist every system is shown');
  assert.ok(page.includes('id="wb-tech"') && page.includes('id="wb-tech-list"'), 'customer technology checklist is missing');
});

test('connectors route around every box they can share the screen with', () => {
  const obstacles = architectureLinkObstacles(story);
  // The Full story's opening scene shrinks its top row when AEP expands; its hand-drawn paths are authored for that motion.
  const animated = new Set(['experience']);
  const crossings = Object.entries(board.links)
    .filter(([, link]) => !(link.path && animated.has(board.nodes[link.from].layoutId)))
    .map(([id, link]) => [id, architectureLinkCrossings(link, board.nodes, obstacles[id])])
    .filter(([, hit]) => hit.length);
  assert.deepEqual(crossings, [], 'route lines below or around boxes instead of through them');
  const prompt = board.links['cw-prompt'];
  assert.ok(prompt && !architectureLinkCrossings(prompt, board.nodes, ['cw-files']).length, 'the prompt line clears Coworker file storage');
  const aepTitle = engine.match(/platformGuide\.title\.setAttribute\('y', fx\(value\(755, to\.y - 18\)\)\)/);
  assert.ok(aepTitle, 'the expanded Adobe Experience Platform title sits above its boundary');
  assert.match(engine, /platformGuide\.title\.setAttribute\('x', fx\(value\(from\.x \+ from\.width \/ 2, to\.x \+ to\.width \/ 2\)\)\)/);
});

test('authored connector routes avoid the cards they pass between', () => {
  const routed = [
    'cs-l-insights-brief',
    'cs-l-commerce-brief',
    'cs-l-productapi-brief',
    'l-stream-lake',
    'l-ingest-lake',
    'l-wh-fac',
    'rft-l-activity-render',
    'rfc-l-cart-order',
    'rfc-l-external-transaction',
    'rfw-l-plan-fusion',
    'rfm-l-history-decision',
    'rfcx-l-alt-cja',
  ];
  for (const id of routed) {
    assert.ok(Array.isArray(board.links[id].via), `${id}: expected an authored route`);
    assert.deepEqual(routeIntersections(id), [], `${id}: route crosses another card`);
  }
});

test('Federated Audience Composition depicts query-out and audience-return directions accessibly', () => {
  const link = board.links['l-wh-fac'];
  assert.deepEqual([link.from, link.to, link.flow], ['a-fac', 'c-wh', 'egress']);
  assert.equal(link.both, undefined, 'the warehouse arrow is shown first');
  assert.ok(text(link.ariaLabel) && text(link.returnAriaLabel));
  const facPulses = Object.values(chapters).flatMap(({ steps }) => steps.flatMap(({ pulse }) => pulse || []))
    .filter(({ l }) => l === 'l-wh-fac');
  assert.deepEqual(facPulses.map(({ rev, returnArrow }) => [Boolean(rev), Boolean(returnArrow)]), [
    [false, false],
    [true, true],
  ]);
  assert.ok(text(board.links['xp-fac-warehouse'].ariaLabel) && text(board.links['xp-fac-warehouse'].returnAriaLabel));
  assert.match(engine, /if \(link\.returnAriaLabel\) group\.setAttribute\('aria-label', link\.returnAriaLabel\)/);
});

test('one board actor stays visible throughout each talk track', () => {
  for (const [lensId, lens] of Object.entries(lenses)) {
    const chaptersForLens = lens.chapters.map((id) => ({ id, ...chapters[id] }));
    const { actorIds, chapters: anchored } = includeBoardActorAnchors(chaptersForLens, board.nodes);
    if (!actorIds.length) continue;
    for (const chapter of anchored) {
      assert.ok(chapter.steps?.[0]?.show && actorIds.every((id) => chapter.steps[0].show.includes(id)),
        `${lensId}/${chapter.id}: keep its persona or employee in the canvas`);
    }
    if (actorIds.some((id) => board.nodes[id].persona)) {
      assert.ok(anchored[0].steps[0].walk, `${lensId}: animate the persona's opening arrival`);
    }
  }
  assert.equal(board.nodes['cw-client'].actorSlot, 'employee', 'Coworker prompt flow identifies the employee in its client');
  assert.ok(chapters['cw-submit'].steps[0].show.includes('e-persona'), 'Coworker opens with the employee persona');
  assert.equal(board.notes['e-frame-note'].y, 4945, 'employee notes share the Agentic canvas offset');
  const coworkerPlan = includeBoardActorAnchors(
    lenses['coworker-prompt-flow'].chapters.map((id) => ({ id, ...chapters[id] })),
    board.nodes,
  ).chapters.find(({ id }) => id === 'cw-plan');
  assert.ok(!coworkerPlan.steps[0].show.includes('cw-client'), 'keep an off-scene employee node out of unrelated camera bounds');
  assert.ok(engine.includes('wb-employee-avatar'), 'employee-slot boxes draw the selected employee in the canvas');
  assert.ok(engine.includes('wb-employee-workstation'), 'employee personas settle into an illustrated desk scene');
});

test('Coworker keeps the full client name and labels orchestration on the harness', () => {
  const client = board.nodes['cw-client'];
  assert.equal(client.titleLines.length, 2);
  assert.equal(client.titleLines.join(' '), client.title);
  assert.equal(board.nodes['cw-harness'].sub, 'Adobe orchestration');
  assert.ok(!board.notes['cw-adobe-label'], 'orchestration is not a floating lane label');
});

test('Edge and Journey Optimizer Decisioning share one request-return line', () => {
  const link = board.links['xp-edge-decision'];
  assert.deepEqual([link.from, link.to, link.flow], ['xp-edge', 'xp-decision', 'ingress']);
  assert.equal(has(board.links, 'xp-decision-edge'), false, 'do not draw a parallel return line');
  assert.ok(text(link.ariaLabel) && text(link.returnAriaLabel));
  const pulses = chapters['experience-personalize'].steps.flatMap(({ pulse }) => pulse || [])
    .filter(({ l }) => l === 'xp-edge-decision');
  assert.deepEqual(pulses.map(({ rev, returnArrow }) => [Boolean(rev), Boolean(returnArrow)]), [
    [false, false],
    [true, true],
  ]);
});

test('narrow screens keep the architecture canvas readable and horizontally navigable', () => {
  assert.ok(page.includes('class="wb-mobile-hint"'));
  assert.match(styles, /\.wb-stage:not\(:fullscreen\)\s*\{\s*overflow-x:\s*auto;/);
  assert.match(styles, /\.wb-stage:not\(:fullscreen\)\s+\.wb-canvas\s*\{\s*width:\s*1440px;\s*min-width:\s*1440px;/);
});

test('expandable boxes open into accurate parts, and CRM lists only checked systems', () => {
  const expandable = Object.entries(board.nodes).filter(([, node]) => node.expand);
  for (const id of ['xp-ingest', 'xp-record-ingest', 'xp-lake', 'xp-profile', 'xp-fac', 'xp-rtcdp', 'xp-crm']) {
    assert.ok(board.nodes[id].expand, `${id}: missing level-two detail`);
  }
  for (const [id, node] of expandable) {
    assert.ok(text(node.expand.title), `${id}: missing detail title`);
    if (node.expand.source === 'tech') {
      assert.ok(node.expand.categories.length > 0 && node.expand.categories.every((slot) => slots.includes(slot)), `${id}: unknown category`);
      continue;
    }
    assert.ok(node.expand.items.length >= 2 && node.expand.items.length <= 6, `${id}: detail needs 2-6 parts`);
    for (const item of node.expand.items) assert.ok(text(item.title) && text(item.sub), `${id}: incomplete part`);
  }
  assert.deepEqual(board.nodes['xp-crm'].expand.categories, ['crm', 'warehouse', 'streaming', 'callcenter']);
  const parts = (id) => JSON.stringify(board.nodes[id].expand.items);
  assert.match(parts('xp-ingest'), /Kafka sink/);
  assert.match(parts('xp-ingest'), /Edge Network Server API/);
  assert.match(parts('xp-record-ingest'), /Batch ingestion API/);
  assert.match(parts('xp-profile'), /only these datasets feed Profile/);
  assert.match(parts('xp-profile'), /edge for eligible audiences/);
  assert.match(parts('xp-fac'), /not copied/);
});

test('ingest drill-down explains every collection method without implying lake-to-Profile ingestion', () => {
  for (const id of ['xp-ingest', 'xp-record-ingest']) assert.equal(board.nodes[id].drillDown, 'ingest-flow');
  const lens = lenses['ingest-flow'];
  assert.equal(lens.selectable, false, 'ingestion detail is a sublevel of the Full story');
  assert.ok(lens.chapters.every((id) => chapters[id].scene === 'ingest'));
  const revealed = lens.chapters.flatMap((id) => chapters[id].steps.flatMap((step) => step.show ?? []));
  assert.equal(revealed[0], 'if-persona', 'start from what the persona did');
  for (const id of ['if-l-sdk-edge', 'if-l-server-edge', 'if-l-stream-connect', 'if-l-crm-batch', 'if-l-fac-warehouse',
    'if-l-fac-audiences', 'if-l-datasets-profile', 'if-l-datasets-lake']) assert.ok(revealed.includes(id), `${id}: not drawn`);
  assert.ok(!Object.values(board.links).some((link) => link.from === 'if-lake' && link.to === 'if-profile'), 'the lake does not feed Profile');
  assert.ok(!Object.values(board.links).some((link) => link.from === 'if-fac' && link.to === 'if-datasets'), 'federated audiences do not copy warehouse data');
  const say = (id) => chapters[id].say;
  assert.match(say('ifl-stream'), /Kafka uses a sink connector/);
  assert.match(say('ifl-stream'), /Kinesis and Azure Event Hubs use source connectors/);
  assert.match(say('ifl-stream'), /Edge Network Server API/);
  assert.match(say('ifl-batch'), /50\+ source connectors/);
  assert.match(say('ifl-federated'), /not copied/);
  assert.match(say('ifl-land'), /Only datasets that are enabled for Profile/);
  assert.match(engine, /`Open \$\{data\.lenses\[node\.drillDown\]\.label\}`/, 'card drill label must follow the target track');
});

test('federated audience scenes send a warehouse query before returning qualifying members', () => {
  for (const [chapterId, fac, warehouse, query] of [
    ['experience-enterprise', 'xp-fac', 'xp-warehouse', 'xp-fac-warehouse'],
    ['ifl-federated', 'if-fac', 'if-warehouse', 'if-l-fac-warehouse'],
    ['act-federated', 'act-fac', 'act-warehouse', 'act-l-fac-warehouse'],
  ]) {
    const link = board.links[query];
    assert.deepEqual([link.from, link.to, link.flow], [fac, warehouse, 'egress']);
    assert.ok(!link.both, 'only the warehouse arrowhead should be drawn initially');
    const { steps } = chapters[chapterId];
    const linksBetween = steps.flatMap((step) => step.show ?? []).filter((id) => {
      const candidate = board.links[id];
      return candidate && [fac, warehouse].includes(candidate.from) && [fac, warehouse].includes(candidate.to);
    });
    assert.deepEqual(linksBetween, [query]);
    const pulses = steps.flatMap((step) => step.pulse ?? []).filter(({ l }) => l === query);
    assert.deepEqual(pulses.map(({ rev, returnArrow }) => [Boolean(rev), Boolean(returnArrow)]), [[false, false], [true, true]]);
    assert.equal(architectureElementEnabled(board, query, { tech: { warehouse: false } }), false);
  }
  const endpoints = ({ path }) => {
    const points = [...path.matchAll(/(\d+),(\d+)/g)].map(([, x, y]) => [Number(x), Number(y)]);
    return [points[0], points.at(-1)];
  };
  const assertNearSide = ([x, y], node, side) => {
    const gap = side === 'left' ? node.x - x : x - (node.x + node.w);
    assert.ok(gap >= 0 && gap <= 8 && y > node.y && y < node.y + node.h, `${side} connector misses ${node.title}`);
  };
  const [queryStart, queryEnd] = endpoints(board.links['xp-fac-warehouse']);
  assertNearSide(queryStart, board.nodes['xp-fac'], 'left');
  assertNearSide(queryEnd, board.nodes['xp-warehouse'], 'right');
});

test('every chapter draws its own prerequisites, so any talk-track order renders correctly', () => {
  const elements = { ...board.nodes, ...board.links, ...board.notes };
  for (const [lensId, lens] of Object.entries(lenses)) {
    const anchored = includeBoardActorAnchors(lens.chapters.map((id) => ({ id, ...chapters[id] })), board.nodes).chapters;
    const shownByScene = new Map();
    for (const chapter of anchored) {
      const { id } = chapter;
      assert.ok(text(chapter.title) && text(chapter.say) && text(chapter.ask), `${lensId}/${id}: missing talk track`);
      assert.ok(Array.isArray(chapter.cam) && chapter.cam.length === 3 && chapter.cam.every(Number.isFinite), `${lensId}/${id}: bad camera`);
      if (chapter.actor) assert.equal(chapter.actor, 'employee', `${lensId}/${id}: unknown actor`);
      const scene = chapter.scene || 'architecture';
      if (!shownByScene.has(scene)) shownByScene.set(scene, new Set());
      const shown = shownByScene.get(scene);
      for (const step of chapter.steps) {
        const drawing = new Set(step.show || []);
        for (const item of drawing) {
          assert.ok(has(elements, item), `${lensId}/${id}: unknown element ${item}`);
          const link = board.links[item];
          const ready = (end) => shown.has(end) || drawing.has(end);
          if (link) assert.ok(ready(link.from) && ready(link.to), `${lensId}/${id}: ${item} drawn without its endpoints`);
        }
        drawing.forEach((item) => shown.add(item));
        for (const pulse of step.pulse || []) {
          assert.ok(shown.has(pulse.l), `${lensId}/${id}: pulse on undrawn link ${pulse.l}`);
          assert.ok(inkOk(pulse.ink), `${lensId}/${id}: unknown pulse ink`);
        }
        for (const item of step.flash || []) assert.ok(shown.has(item), `${lensId}/${id}: flash on undrawn ${item}`);
      }
      assert.ok(shown.size > 0, `${lensId}/${id}: draws nothing`);
    }
  }
});

test('five employee roles show app-led and Coworker-assisted work on role-specific boards', () => {
  const stories = [
    { role: 'marketer', lens: 'agentic', scene: 'employee-marketer', employee: 'mk-employee', customer: 'mk-customer', coworker: 'mk-coworker', direct: 'marketer-measure', assisted: 'marketer-coworker-review' },
    { role: 'data-analyst', lens: 'analyst-agentic', scene: 'employee-analyst', employee: 'da-employee', customer: 'da-customer', coworker: 'da-coworker', direct: 'analyst-finding', assisted: 'analyst-coworker-review' },
    { role: 'content-producer', lens: 'producer-agentic', scene: 'employee-creator', employee: 'cc-employee', customer: 'cc-customer', coworker: 'cc-coworker', direct: 'creator-handoff', assisted: 'creator-coworker-review' },
    { role: 'campaign-planner', lens: 'planner-agentic', scene: 'employee-planner', employee: 'cp-employee', customer: 'cp-customer', coworker: 'cp-coworker', direct: 'planner-handoff', assisted: 'planner-coworker-review' },
    { role: 'aem-author', lens: 'aem-author-agentic', scene: 'employee-aem-author', employee: 'aem-employee', customer: 'aem-customer', coworker: 'aem-coworker', direct: 'aem-author-publish', assisted: 'aem-author-coworker-review' },
  ];
  assert.deepEqual(employees.map(({ label }) => label), ['Marketer', 'Data analyst', 'Content creator', 'Campaign planner', 'AEM web author']);
  assert.equal(page.includes('id="wb-coworker"'), false, 'the Coworker on/off control is removed');
  assert.doesNotMatch(engine, /Coworker on|Coworker off/);

  for (const story of stories) {
    const lens = lenses[story.lens];
    assert.equal(lens.employeeRole, story.role);
    assert.equal(chapters[lens.chapters[0]].scene, story.scene);
    assert.equal(chapters[lens.chapters[0]].steps[0].walk, true, `${story.role}: employee walks in`);
    assert.ok(lens.chapters.some((id) => id === story.direct), `${story.role}: app-led act is present`);
    assert.ok(lens.chapters.some((id) => id === story.assisted), `${story.role}: Coworker-assisted act is present`);
    const assistedStart = lens.chapters.findIndex((id) => chapters[id].title.startsWith('With Coworker'));
    assert.ok(lens.chapters.slice(1, assistedStart).every((id) => chapters[id].title.startsWith('App-led')), `${story.role}: app-led chapters are explicit`);
    assert.ok(lens.chapters.slice(assistedStart).every((id) => chapters[id].title.startsWith('With Coworker')), `${story.role}: assisted chapters are explicit`);
    assert.equal(architectureElementEnabled(board, story.employee, { employeeRole: story.role }), true);
    assert.equal(architectureElementEnabled(board, story.employee, { employeeRole: 'another-role' }), false);
    assert.equal(architectureElementEnabled(board, story.customer, { employeeRole: story.role }), true);
    assert.equal(architectureElementEnabled(board, story.coworker, { employeeRole: story.role }), true);
    assert.ok(Object.values(board.nodes).some((node) => node.employeeRole === story.role && node.drillDown), `${story.role}: has a product deep dive`);
  }
  assert.equal(board.nodes['cp-plan'].drillDown, 'workfront', 'Workfront planning opens its architecture deep dive');
  assert.equal(board.nodes['aem-authoring'].productWhenAvailable, 'aem');
});

test('unchecked products use existing-tool alternatives without breaking product deep dives', () => {
  const active = architectureNodeForProducts(board.nodes['mk-ajo'], { ajo: true });
  const fallback = architectureNodeForProducts(board.nodes['mk-ajo'], { ajo: false });
  assert.equal(active.title, 'Journey Optimizer');
  assert.equal(active.drillDown, 'ajo');
  assert.equal(fallback.title, 'Campaign channel');
  assert.match(fallback.info.tech, /current system/);
  assert.equal(fallback.drillDown, undefined);
  assert.equal(fallback.logo, undefined);
  assert.equal(architectureElementEnabled(board, 'mk-ajo', { employeeRole: 'marketer', products: { ajo: false } }), true);
  assert.equal(architectureNodeForProducts(board.nodes['aem-delivery'], { aem: false }).title, 'Publish & deliver');
});

test('legacy employee share links resolve to the equivalent role-specific chapter', () => {
  assert.equal(architectureChapterAlias('data-analyst', 'agent-goal'), 'analyst-arrive');
  assert.equal(architectureChapterAlias('data-analyst', 'agent-review'), 'analyst-evidence');
  assert.equal(architectureChapterAlias('content-producer', 'agent-review'), 'creator-create');
  assert.equal(architectureChapterAlias('marketer', 'marketer-goal'), 'marketer-goal');
  assert.equal(architectureChapterAlias('aem-author', 'unknown'), 'unknown');
});

test('Behind the prompt security walkthrough stays unchanged and independently accessible', () => {
  const protectedTrack = readFileSync(new URL('data/architecture/tracks/coworker-security.json', viewer));
  assert.equal(
    createHash('sha256').update(protectedTrack).digest('hex'),
    '21d73cc4bb9b44b51cab95209c30a1a8b083c86eb07dec28fb57e18a4f008ccd',
  );
  assert.ok(page.includes('id="wb-prompt-flow"'));
  assert.match(engine, /promptReturnChapter/);
});

test('Brand Concierge is offered as a prompt-led solution deep dive, not a generic overview', () => {
  const stages = ['bc-arrival', 'bc-routing', 'bc-knowledge', 'bc-live-data', 'bc-response', 'bc-measure'];
  const lens = lenses['brand-concierge'];
  assert.equal(lens.solution, true);
  assert.deepEqual(lens.chapters, stages);
  assert.ok(lenses.full.chapters.includes('experience-arrive'));
  assert.ok(engine.includes('lens.selectable !== false'));
  assert.equal(board.nodes['xp-concierge'].feature, 'concierge');
  assert.equal(board.nodes['xp-concierge'].drillDown, 'brand-concierge', 'Full story card opens the prompt-led solution');
  assert.notEqual(lens.selectable, false, 'keep the Brand Concierge solution available from the menu');
  assert.equal(lens.persona, undefined, 'Brand Concierge must follow the selected industry and persona');
  assert.equal(lens.label, 'Brand Concierge');
  assert.equal(board.nodes['bc-visitor'].persona, true);
  assert.deepEqual(chapters['bc-arrival'].steps[0].show, ['bc-visitor']);
  assert.equal(chapters['bc-arrival'].steps[0].walk, true);
  assert.ok(stages.every((id) => chapters[id].scene === 'concierge'));
  assert.ok(stages.slice(1).every((id) => chapters[id].steps.every((step) => !step.walk)));
  assert.equal(board.nodes['bc-channel'].owner, 'customer');
  assert.equal(board.nodes['bc-response'].owner, 'customer');
  assert.equal(board.nodes['bc-live-api'].owner, 'customer');
  assert.equal(board.nodes['bc-knowledge'].owner, 'customer');
  assert.equal(board.nodes['bc-answer'].owner, 'adobe');
  assert.equal(board.nodes['bc-profile'].optional, true);
  const flow = ['bc-channel', 'bc-concierge', 'bc-skill', 'bc-answer', 'bc-response'];
  for (let i = 1; i < flow.length; i += 1) {
    const [from, to] = [flow[i - 1], flow[i]];
    const link = Object.values(board.links).find((link) => link.from === from && link.to === to);
    assert.ok(link && link.fromSide === 'r' && link.toSide === 'l', `${from} must flow right to ${to}`);
    assert.ok(board.nodes[from].x + board.nodes[from].w < board.nodes[to].x);
    assert.equal(board.nodes[from].y, board.nodes[to].y, `${from} must share the reply lane`);
  }
  const live = board.links['bc-l-skill-live'];
  assert.equal(live.from, 'bc-skill');
  assert.equal(live.to, 'bc-live-api');
  assert.ok(live.optional && live.dash && live.both && live.via.length === 2);
  assert.equal(live.fromSide, 'b');
  assert.equal(live.toSide, 't');
  assert.equal(board.links['bc-l-integration-knowledge'].to, 'bc-knowledge');
  assert.equal(board.links['bc-l-guardrails-answer'].to, 'bc-answer');
  const profiles = Object.values(board.links).filter(({ to }) => to === 'bc-profile');
  assert.equal(profiles.length, 1);
  assert.equal(profiles[0].from, 'bc-concierge');
  assert.ok(profiles[0].dash && profiles[0].optional);
  assert.equal(board.links['bc-l-concierge-analytics'].to, 'bc-analytics');
  assert.ok(chapters['bc-knowledge'].say.includes('not a source of {liveNeed}'));
  assert.ok(chapters['bc-live-data'].say.includes('not part of the baseline'));
  assert.ok(chapters['bc-measure'].moment.includes('not an automatic side effect'));
  const keys = new Set(['customer', 'goal', 'question', 'reply', 'skill', 'skillWhat', 'content', 'contentSub', 'live', 'liveSub', 'liveNeed']);
  const conciergeCopy = JSON.stringify([
    stages.map((id) => chapters[id]),
    Object.entries(board.nodes).filter(([id]) => id.startsWith('bc-')).map(([, node]) => node),
  ]);
  assert.doesNotMatch(conciergeCopy, /Maya|Lisbon|[Ff]light/, 'Brand Concierge copy must not be pinned to Travel');
  for (const [, key] of conciergeCopy.matchAll(/\{(\w+)\}/g)) assert.ok(keys.has(key), `unknown Concierge placeholder {${key}}`);
  const questions = new Set();
  for (const industry of industries) {
    for (const persona of industry.personas) {
      const example = persona.concierge;
      assert.ok(example, `${persona.id}: missing Brand Concierge example`);
      for (const value of [example.question, example.reply, example.skill?.title, example.skill?.what, example.content?.title,
        example.content?.sub, example.live?.title, example.live?.sub, example.live?.need]) {
        assert.ok(text(value), `${persona.id}: incomplete Brand Concierge example`);
      }
      questions.add(example.question);
    }
  }
  assert.equal(questions.size, industries.flatMap(({ personas }) => personas).length, 'each persona asks its own question');
});

test('talk tracks and personas cover every chapter with a drawable character', () => {
  for (const id of ['full', 'content', 'data', 'agentic']) assert.ok(has(lenses, id), `${id}: missing talk track`);
  for (const id of [
    'ajo', 'cdp', 'cja', 'decide', 'target', 'aem', 'genstudio', 'mix-modeler', 'commerce',
    'marketo-engage', 'adobe-campaign', 'workfront', 'frame-io', 'cja-egress', 'content-analytics',
    'brand-concierge',
  ]) assert.ok(lenses[id]?.solution && lenses[id].audience === 'customer', `${id}: missing customer solution lens`);
  const used = new Set();
  for (const [id, lens] of Object.entries(lenses)) {
    const minChapters = lens.selectable === false ? 1 : 2;
    assert.ok(text(lens.label) && lens.chapters.length >= minChapters, `${id}: incomplete talk track`);
    assert.ok(['customer', 'employee'].includes(lens.audience), `${id}: missing audience`);
    assert.equal(new Set(lens.chapters).size, lens.chapters.length, `${id}: duplicate chapter`);
    assert.ok(lens.value.length > 0 && lens.value.every(text) && text(lens.valueSay), `${id}: missing value stickies`);
    for (const chapter of lens.chapters) {
      assert.ok(has(chapters, chapter), `${id}: unknown chapter ${chapter}`);
      used.add(chapter);
    }
  }
  assert.deepEqual(new Set(Object.keys(chapters)), used, 'every chapter must be included in a talk track');
  assert.deepEqual(core.views.map(({ id }) => id), ['customer', 'employee']);
  assert.equal(core.view, 'customer');
  assert.ok(page.includes('id="wb-view-customer"') && page.includes('id="wb-view-employee"'), 'customer/employee view toggle is missing');
  assert.ok(page.includes('id="wb-role-field"'), 'employee role selector is missing');
  assert.deepEqual(employees.map(({ label }) => label), ['Marketer', 'Data analyst', 'Content creator', 'Campaign planner', 'AEM web author']);
  for (const employee of employees) {
    assert.ok(text(employee.name) && text(employee.nodeSub), `${employee.id}: missing employee details`);
    assert.ok(characters.has(employee.character), `${employee.id}: character is not drawable`);
  }
  assert.equal(board.nodes['g-marketer'].slot, 'employee');
  assert.equal(lenses.full.audience, 'customer');
  assert.equal(lenses.agentic.audience, 'employee');
  assert.ok(!lenses.full.chapters.some((id) => id.startsWith('agent-')), 'customer Full story includes employee chapters');
  for (const lens of Object.values(lenses)) {
    for (const chapter of lens.chapters) {
      if (chapters[chapter].actor === 'employee') assert.equal(lens.audience, 'employee', `${chapter}: employee chapter leaked into customer view`);
    }
  }
  assert.deepEqual(new Set(core.manifest.tracks.map(({ category }) => category)), new Set([
    'customer-narrative', 'content-supply-chain', 'platform', 'employee', 'solutions',
  ]));
  assert.equal(new Set(core.manifest.tracks.map(({ file }) => file)).size, core.manifest.tracks.length, 'track files must be independently owned');
  assert.deepEqual(industries.map(({ id }) => id).sort(), ['fsi', 'media', 'retail', 'sports', 'telecom', 'travel']);
  for (const industry of industries) {
    assert.ok(text(industry.label) && industry.personas.length > 0, `${industry.id}: invalid industry`);
    for (const persona of industry.personas) {
      assert.ok(text(persona.name) && text(persona.label) && text(persona.description), persona.id);
      assert.ok(characters.has(persona.character), `${persona.id}: character is not drawable`);
      assert.ok(persona.kpis.every(text), `${persona.id}: empty KPI`);
      for (const chapter of used) {
        const moment = { ...chapters[chapter], ...persona.moments[chapter] };
        assert.ok(text(moment.panel) && text(moment.thought) && text(moment.moment), `${persona.id}: missing moment ${chapter}`);
      }
    }
  }
  assert.match(engine, /data\/architecture\/core\.json/);
  assert.match(engine, /core\.manifest\.tracks\.map/);
  assert.match(engine, /mergeArchitectureTracks\(core, modules\)/);
  assert.match(engine, /customer: personaRecord\.name/);
  assert.match(engine, /no story value for \$\{match\}/);
});

test('enterprise chapters depict the Lab profile-record route for every industry', () => {
  const flowNames = new Set();
  for (const { id, profileFlow } of industries) {
    assert.ok(text(profileFlow?.name) && text(profileFlow.fields), `${id}: missing Profile Generation example`);
    flowNames.add(profileFlow.name);
  }
  assert.equal(flowNames.size, industries.length, 'example flows must be industry-specific');

  const drawn = new Set(chapters.enterprise.steps.flatMap(({ show }) => show || []));
  for (const [from, to] of [
    ['c-crm', 'a-profile-ingest'],
    ['a-profile-ingest', 'a-lake'],
    ['a-lake', 'a-profile'],
  ]) {
    assert.ok(Object.entries(board.links).some(([id, link]) => drawn.has(id) && link.from === from && link.to === to),
      `enterprise: no visible profile-record path from ${from} to ${to}`);
  }
});

test('Target experiments draw a separate web delivery and measurement path', () => {
  const drawn = (ids) => new Set(ids.flatMap((id) => chapters[id].steps.flatMap(({ show }) => show || [])));
  const target = drawn(lenses.target.chapters);
  const decisioning = drawn(lenses.decide.chapters);
  assert.ok(decisioning.has('dc-policy') && !target.has('dc-policy'), 'offer selection belongs to Decisioning');
  for (const [from, to] of [
    ['rft-page', 'rft-sdk'],
    ['rft-sdk', 'rft-edge'],
    ['rft-edge', 'rft-activity'],
    ['rft-activity', 'rft-render'],
    ['rft-render', 'rft-event'],
    ['rft-event', 'rft-report'],
  ]) {
    assert.ok(Object.entries(board.links).some(([id, link]) => target.has(id) && !decisioning.has(id) && link.from === from && link.to === to),
      `Target: no exclusive path from ${from} to ${to}`);
  }
  for (const { personas } of industries) {
    for (const { id, targetExample } of personas) {
      assert.ok(['control', 'challenger', 'metric'].every((key) => text(targetExample?.[key])), `${id}: incomplete A/B example`);
      assert.notEqual(targetExample.control, targetExample.challenger, `${id}: A and B are identical`);
    }
  }
});

test('remaining solution lenses preserve the key architecture boundaries', () => {
  const expectedChapters = [
    ['data', 'rfp-model'],
    ['aem', 'rfa-delivery'],
    ['genstudio', 'rfg-approve-activate'],
    ['workfront', 'rfw-approve-deliver'],
    ['frame-io', 'rff-decision'],
    ['commerce', 'rfc-checkout'],
    ['mix-modeler', 'rfm-plan'],
    ['marketo-engage', 'rfk-measure'],
    ['adobe-campaign', 'rfc-orchestrate'],
    ['cja-egress', 'rfe-sql'],
    ['content-analytics', 'rfcx-analyse'],
  ];
  for (const [lensId, chapterId] of expectedChapters) {
    assert.ok(lenses[lensId].chapters.includes(chapterId), `${lensId}: missing refined chapter ${chapterId}`);
    assert.match(chapters[chapterId].scene, /^ref-/);
  }

  const platformChapter = chapters['rfp-model'];
  const platformDrawing = new Set(platformChapter.steps.flatMap(({ show }) => show || []));
  assert.ok(platformDrawing.has('rfp-profile-data'));
  assert.ok(!Object.values(board.links).some((link) => link.from === 'rfp-lake' && link.to === 'rfp-profile'),
    'the Data Lake does not directly feed Real-Time Customer Profile');
  assert.ok(Object.values(board.links).some((link) => link.from === 'rfp-xdm' && link.to === 'rfp-profile-data'));
  assert.match(platformChapter.say, /Only datasets enabled for Profile/);

  assert.match(chapters['rfa-delivery'].say, /alternative delivery patterns/);
  assert.ok(board.links['rfa-l-author-eds'].via, 'Edge Delivery Services must not be routed through AEM Publish');
  assert.ok(board.links['rfa-l-assets-dm'].via, 'Dynamic Media must route around the serving-origin decision');
  assert.equal(board.links['rfa-l-dm-page'].from, 'rfa-dm');
  assert.equal(board.links['rfa-l-dm-page'].to, 'rfa-page');
  assert.ok(board.links['rfa-l-page-edge'].via, 'signal collection must route around optional asset delivery');
  assert.ok(board.links['rfg-l-ads-insights'].via, 'performance reporting must route around the email handoff');
  assert.ok(board.links['rfw-l-review-handoff'].via, 'the approved Workfront handoff must route around the optional Frame.io surface');
  assert.match(chapters['rff-review'].say, /comments do not sync/);
  assert.match(chapters['rfc-checkout'].say, /customer-owned backend owns cart/);
  assert.match(chapters['rfm-plan'].say, /not a measured result/);
  assert.match(chapters['rfk-program'].say, /separate from consumer Journey Optimizer/);
  assert.match(chapters['rfc-scope'].say, /Campaign v8/);
  assert.match(chapters['rfe-sql'].say, /requires its own configured route/);
  assert.match(chapters['rfcx-analyse'].say, /not experimental lift/);
});

test('Coworker prompt processing stays in Employee and makes approval precede a write', () => {
  const prompt = lenses['coworker-prompt-flow'];
  assert.equal(prompt.audience, 'employee');
  assert.equal(prompt.employeeRole, undefined, 'the detour is shared by all employee roles');
  assert.ok(prompt.chapters.every((id) => chapters[id].actor === 'employee'));
  const drawn = prompt.chapters.flatMap((id) => chapters[id].steps.flatMap(({ show }) => show || []));
  assert.ok(drawn.includes('cw-read') && drawn.indexOf('cw-read') < drawn.indexOf('cw-confirm'));
  assert.ok(drawn.includes('cw-confirm-result') && drawn.indexOf('cw-confirm-result') < drawn.indexOf('cw-write'));
  for (const [id, from, to] of [
    ['cw-model-loop', 'cw-harness', 'cw-model'],
    ['cw-confirm-result', 'cw-confirm', 'cw-harness'],
    ['cw-write', 'cw-gateway', 'cw-tools'],
    ['cw-response', 'cw-harness', 'cw-client'],
  ]) {
    assert.ok(drawn.includes(id), `${id}: flow must be visible`);
    assert.equal(board.links[id].from, from);
    assert.equal(board.links[id].to, to);
  }
  assert.equal(board.links['cw-write'].dash, true);
});

test('Full opens with only experience support, then SDK and Edge above the AEP foundation', () => {
  const [arrivalId, searchId] = lenses.full.chapters;
  assert.equal(arrivalId, 'experience-arrive');
  assert.equal(searchId, 'experience-search');
  const arrival = chapters[arrivalId];
  const search = chapters[searchId];
  assert.equal(arrival.scene, 'experience');
  assert.equal(search.scene, arrival.scene);
  assert.equal(arrival.steps[0].walk, 'xp-persona');
  const arrivalNodes = arrival.steps.flatMap((step) => step.show || []).filter((id) => board.nodes[id]);
  assert.deepEqual(arrivalNodes, ['xp-persona', 'xp-channel', 'xp-aem', 'xp-creative', 'xp-concierge']);
  const searchNodes = search.steps.flatMap((step) => step.show || []).filter((id) => board.nodes[id]);
  assert.deepEqual(searchNodes, [...arrivalNodes, 'xp-sdk', 'xp-edge']);
  const { foundation } = ARCHITECTURE_LAYOUTS.experience;
  const edge = board.nodes['xp-edge'];
  assert.ok(edge.y + edge.h < foundation.y, 'Edge must sit above, not inside, AEP');
  assert.ok(edge.x >= foundation.x && edge.x + edge.w <= foundation.x + foundation.width);
  for (const id of ['xp-aem', 'xp-concierge']) {
    assert.ok(board.nodes[id].y > board.nodes['xp-channel'].y + board.nodes['xp-channel'].h);
  }
  const fullNodes = lenses.full.chapters.flatMap((id) => chapters[id].steps.flatMap((step) => step.show || []));
  assert.ok(!fullNodes.some((id) => id.startsWith('cs-') || id === 'a-gen'), 'content production belongs in its separate diagram');
  assert.ok(lenses.content.chapters.length > 1, 'keep the separate Content diagram');
});

test('Creative Cloud opens the creative process behind the asset with Workfront as the spine', () => {
  const creative = board.nodes['xp-creative'];
  const aem = board.nodes['xp-aem'];
  assert.ok(creative.y > aem.y + aem.h);
  assert.equal(creative.x, aem.x);
  assert.equal(creative.logo, 'images/creative-cloud-app-icon.png');
  const entryLink = board.links['xp-creative-aem'];
  assert.equal(entryLink.from, 'xp-creative');
  assert.equal(entryLink.to, 'xp-aem');
  assert.ok(entryLink.dash);
  const lens = lenses[creative.drillDown];
  assert.equal(lens.selectable, false, 'the focused walkthrough is a sublevel, not a second Content track');
  assert.ok(lens.chapters.every((id) => chapters[id].scene === 'creative'));
  const revealed = lens.chapters.flatMap((id) => chapters[id].steps.flatMap((step) => step.show ?? []));
  assert.equal(revealed[0], 'cf-persona', 'start from what the persona sees, then work backwards');
  for (const [from, to, id] of [
    ['cf-assets', 'cf-sites', 'cf-l-assets-sites'],
    ['cf-brief', 'cf-workfront', 'cf-l-brief-workfront'],
    ['cf-workfront', 'cf-creative', 'cf-l-workfront-creative'],
    ['cf-creative', 'cf-frame', 'cf-l-creative-frame'],
    ['cf-frame', 'cf-workfront', 'cf-l-frame-workfront'],
    ['cf-workfront', 'cf-assets', 'cf-l-workfront-assets'],
  ]) {
    assert.ok(revealed.includes(id), `${id}: not drawn`);
    assert.equal(board.links[id].from, from);
    assert.equal(board.links[id].to, to);
  }
  assert.ok(!Object.values(board.links).some((link) => link.from === 'cf-frame' && link.to === 'cf-assets'),
    'the generally available Frame.io to AEM path runs through Workfront');
  assert.equal(board.links['cf-l-frame-workfront'].flow, 'approval');
  assert.ok(board.nodes['cf-firefly'].optional, 'Firefly Services is an optional scale step');
  const review = chapters['cf-review'].say;
  assert.match(review, /do not sync/, 'never imply Frame.io comment sync');
  assert.doesNotMatch(JSON.stringify(lens) + JSON.stringify(lens.chapters.map((id) => chapters[id])), /ESM|going away/);
});

test('step three expands AEP and explains event, dataset, Profile and identity paths without implying lake-to-Profile ingestion', () => {
  const chapterId = lenses.full.chapters[2];
  assert.equal(chapterId, 'experience-platform');
  const chapter = chapters[chapterId];
  assert.equal(chapter.scene, 'experience');
  assert.equal(chapter.focus, 'platform');
  const { foundation, expandedFoundation, contextTransform } = ARCHITECTURE_LAYOUTS.experience;
  assert.ok(expandedFoundation.width > foundation.width && expandedFoundation.height > foundation.height);
  assert.ok(contextTransform.scale > 0 && contextTransform.scale < 1);
  const drawn = chapter.steps.flatMap((step) => step.show || []);
  for (const id of ['xp-edge', 'xp-edge-ingest', 'xp-ingest', 'xp-lake', 'xp-ingest-lake', 'xp-profile', 'xp-ingest-profile', 'xp-identity', 'xp-ingest-identity', 'xp-identity-profile']) {
    assert.ok(drawn.includes(id), `${id}: missing from step three`);
  }
  assert.ok(drawn.indexOf('xp-ingest') < drawn.indexOf('xp-lake'));
  assert.ok(drawn.indexOf('xp-lake') < drawn.indexOf('xp-profile'));
  assert.ok(drawn.indexOf('xp-profile') < drawn.indexOf('xp-identity'));
  const identity = board.nodes['xp-identity'];
  const profile = board.nodes['xp-profile'];
  assert.ok(identity.x >= profile.x && identity.x + identity.w <= profile.x + profile.w);
  assert.ok(identity.y > profile.y + profile.h, 'Identity Service should sit directly below Profile');
  assert.equal(board.links['xp-identity-profile'].fromSide, 't');
  assert.equal(board.links['xp-identity-profile'].toSide, 'b');
  for (const id of ['xp-ingest', 'xp-lake', 'xp-identity', 'xp-profile']) {
    const node = board.nodes[id];
    assert.ok(node.x >= expandedFoundation.x && node.x + node.w <= expandedFoundation.x + expandedFoundation.width);
    assert.ok(node.y >= expandedFoundation.y && node.y + node.h <= expandedFoundation.y + expandedFoundation.height);
  }
  const edge = board.nodes['xp-edge'];
  assert.ok(contextTransform.y + contextTransform.scale * (edge.y + edge.h) < expandedFoundation.y);
  assert.ok(!drawn.some((id) => board.links[id]?.from === 'xp-lake' && board.links[id]?.to === 'xp-profile'));
  assert.match(chapter.say, /Profile-enabled/);
  assert.match(chapter.say, /not automatically a known person/);
});

test('the Full story progresses through customer records, optional systems, decisioning, journeys and measurement', () => {
  const full = lenses.full.chapters;
  assert.deepEqual(full.slice(3), [
    'experience-identity', 'experience-enterprise', 'experience-personalize',
    'experience-follow-up', 'experience-measure',
  ]);
  const { expandedFoundation } = ARCHITECTURE_LAYOUTS.experience;
  for (const id of ['xp-record-ingest', 'xp-fac', 'xp-rtcdp', 'xp-decision', 'xp-ajo', 'xp-cja']) {
    const node = board.nodes[id];
    assert.ok(node.x >= expandedFoundation.x && node.x + node.w <= expandedFoundation.x + expandedFoundation.width);
    assert.ok(node.y >= expandedFoundation.y && node.y + node.h <= expandedFoundation.y + expandedFoundation.height);
  }
  for (const id of ['xp-crm', 'xp-warehouse', 'xp-channels', 'xp-bi']) {
    assert.equal(board.nodes[id].owner, 'customer', `${id}: must remain customer-owned`);
  }
  for (const id of ['xp-crm', 'xp-warehouse', 'xp-bi']) {
    assert.equal(board.nodes[id].zone, 'customer', `${id}: customer data systems must remain left of AEP`);
    assert.ok(board.nodes[id].x + board.nodes[id].w <= expandedFoundation.x);
  }
  assert.equal(board.nodes['xp-channels'].zone, 'customer-right');
  assert.ok(board.nodes['xp-channels'].x >= expandedFoundation.x + expandedFoundation.width);
  assert.ok(board.nodes['xp-channels'].x + board.nodes['xp-channels'].w <= 1920);
  const drawn = (chapterId) => new Set(chapters[chapterId].steps.flatMap((step) => step.show || []));
  assert.ok(drawn('experience-identity').has('xp-record-lake'));
  assert.ok(drawn('experience-enterprise').has('xp-fac-warehouse'));
  assert.ok(drawn('experience-enterprise').has('xp-fac-rtcdp'));
  assert.ok(drawn('experience-personalize').has('xp-edge-decision'));
  assert.ok(drawn('experience-follow-up').has('xp-ajo-channels'));
  assert.ok(!has(board.links, 'xp-journey-exit'), 'exit criteria must not look like a second message path');
  assert.ok(drawn('experience-measure').has('xp-cja-bi'));
  assert.match(chapters['experience-enterprise'].say, /not mandatory additions/);
  assert.match(chapters['experience-personalize'].say, /distinct inbound decision/);
  assert.match(chapters['experience-follow-up'].say, /different from the inbound Edge decision/);
  assert.match(chapters['experience-measure'].say, /does not by itself prove incremental lift/);
  assert.ok(!full.some((id) => id.startsWith('content-')), 'content production stays in its own story');
});

test('the Full story stacks Adobe applications right of the foundation but inside AEP', () => {
  const foundation = architectureZoneGeometry('platform-intro', 'foundation');
  const { expandedFoundation } = ARCHITECTURE_LAYOUTS.experience;
  const apps = ['xp-decision', 'xp-ajo', 'xp-rtcdp', 'xp-cja'].map((id) => board.nodes[id]);
  for (const [index, node] of apps.entries()) {
    assert.equal(node.zone, 'applications');
    assert.equal(node.owner, 'adobe');
    assert.equal(node.x, apps[0].x);
    assert.equal(node.w, apps[0].w);
    assert.ok(node.x > foundation.x + foundation.width);
    assert.ok(node.x + node.w < expandedFoundation.x + expandedFoundation.width);
    if (index > 0) assert.ok(apps[index - 1].y + apps[index - 1].h < node.y);
  }
});

test('the Full story reveals the right-hand engagement outcomes from the correct application paths', () => {
  const { expandedFoundation } = ARCHITECTURE_LAYOUTS.experience;
  for (const [chapterId, appId, linkId, fromId, toId, flow] of [
    ['experience-personalize', 'xp-decision', 'xp-edge-inbound', 'xp-edge', 'xp-inbound', 'egress'],
    ['experience-follow-up', 'xp-ajo', 'xp-ajo-channels', 'xp-ajo', 'xp-channels', 'activation'],
    ['experience-enterprise', 'xp-rtcdp', 'xp-rtcdp-paid-media', 'xp-rtcdp', 'xp-paid-media', 'activation'],
    ['experience-measure', 'xp-cja', 'xp-cja-reporting', 'xp-cja', 'xp-reporting', 'egress'],
  ]) {
    const app = board.nodes[appId];
    const target = board.nodes[toId];
    const link = board.links[linkId];
    const visible = chapters[chapterId].steps.flatMap((step) => step.show || []);
    assert.ok(visible.includes(toId) && visible.includes(linkId), `${chapterId}: missing ${toId} output`);
    assert.equal(target.zone, 'customer-right');
    assert.equal(target.owner, 'customer');
    assert.ok(target.x > expandedFoundation.x + expandedFoundation.width);
    assert.ok(Math.abs((app.y + app.h / 2) - (target.y + target.h / 2)) <= 1, `${toId}: must align with ${appId}`);
    assert.deepEqual([link.from, link.to, link.flow], [fromId, toId, flow]);
  }
});

test('disabling Concierge removes its boxes, context, links and pulse paths without dangling endpoints', () => {
  const before = structuredClone(board);
  for (const concierge of [false, true]) {
    const enabled = (id) => architectureElementEnabled(board, id, { concierge });
    for (const id of ['xp-concierge', 'xp-channel-concierge', 'c3-brand-concierge', 'c3-approved-context', 'c3-context-brand-concierge', 'c3-device-brand-concierge']) {
      assert.equal(enabled(id), concierge, `${id}: incorrect feature state`);
    }
    for (const id of ['xp-persona', 'xp-channel', 'xp-aem', 'xp-sdk', 'xp-edge']) assert.ok(enabled(id));
    for (const chapterId of lenses.full.chapters) {
      const drawn = new Set();
      for (const step of chapters[chapterId].steps) {
        const drawing = (step.show || []).filter(enabled);
        drawing.forEach((id) => drawn.add(id));
        for (const id of drawing) {
          const link = board.links[id];
          if (link) assert.ok(drawn.has(link.from) && drawn.has(link.to), `${chapterId}: ${id} has a hidden endpoint`);
        }
        for (const { l } of (step.pulse || []).filter(({ l }) => enabled(l))) {
          assert.ok(drawn.has(l), `${chapterId}: pulse appears on a hidden path`);
        }
      }
    }
  }
  assert.equal(architectureElementEnabled(board, 'missing-node'), false);
  assert.deepEqual(board, before, 'toggling must not mutate the shared story data');
});

test('boxes visible together in a talk-track scene never overlap', () => {
  const overlap = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
  for (const [id, lens] of Object.entries(lenses)) {
    let scene;
    let drawn = new Set();
    for (const chapterId of lens.chapters) {
      const chapter = chapters[chapterId];
      const currentScene = chapter.scene || 'architecture';
      if (currentScene !== scene) drawn = new Set();
      scene = currentScene;
      for (const item of chapter.steps.flatMap((step) => step.show || [])) drawn.add(item);
      const boxes = [...drawn].filter((item) => has(board.nodes, item));
      const geometry = (item) => {
        const node = board.nodes[item];
        if (chapter.focus !== 'platform' || node.layoutId !== 'experience') return node;
        const { x, y, scale } = ARCHITECTURE_LAYOUTS.experience.contextTransform;
        return { x: x + node.x * scale, y: y + node.y * scale, w: node.w * scale, h: node.h * scale };
      };
      for (let i = 0; i < boxes.length; i += 1) {
        for (let j = i + 1; j < boxes.length; j += 1) {
          assert.ok(!overlap(geometry(boxes[i]), geometry(boxes[j])), `${id}/${chapterId}: ${boxes[i]} overlaps ${boxes[j]}`);
        }
      }
    }
  }
});

test('Adobe products checklist removes product boxes, their flows and dependent Full story chapters', () => {
  const ids = products.map(({ id }) => id);
  for (const [id, node] of Object.entries(board.nodes)) {
    for (const product of [].concat(node.product ?? [])) assert.ok(ids.includes(product), `${id}: unknown product ${product}`);
  }
  for (const [id, chapter] of Object.entries(chapters)) {
    for (const product of [].concat(chapter.requires ?? [])) assert.ok(ids.includes(product), `${id}: unknown product ${product}`);
  }
  const off = (id) => ({ products: Object.fromEntries(ids.map((key) => [key, key !== id])) });
  assert.equal(architectureElementEnabled(board, 'xp-ajo', off('ajo')), false);
  assert.equal(architectureElementEnabled(board, 'xp-channels', off('ajo')), false, 'message delivery leaves with Journey Optimizer');
  assert.equal(architectureElementEnabled(board, 'xp-ajo-channels', off('ajo')), false);
  assert.equal(architectureElementEnabled(board, 'xp-creative', off('aem')), false, 'Creative Cloud feeds AEM on this board');
  assert.equal(architectureElementEnabled(board, 'xp-profile', off('rtcdp')), true, 'AEP stays on the board');
  const full = (products) => lenses.full.chapters.filter((id) => architectureChapterIncluded(chapters[id], products));
  assert.deepEqual(full(), lenses.full.chapters);
  assert.ok(!full(off('cja').products).includes('experience-measure'));
  assert.ok(!full(off('decisioning').products).includes('experience-personalize'));
  assert.ok(full(off('rtcdp').products).includes('experience-enterprise'), 'federated audiences keep the enterprise chapter');
  const none = Object.fromEntries(ids.map((key) => [key, false]));
  assert.deepEqual(full(none), ['experience-arrive', 'experience-search', 'experience-platform', 'experience-identity']);
  for (const id of ['wb-products', 'wb-products-list', 'wb-detail', 'wb-share']) assert.ok(page.includes(`id="${id}"`), `${id}: control missing`);
});

test('Full story product cards open their named solutions and platform cards open relevant technical detail', () => {
  const solutionTargets = {
    'xp-aem': 'aem', 'xp-concierge': 'brand-concierge', 'xp-rtcdp': 'cdp',
    'xp-decision': 'decide', 'xp-ajo': 'ajo', 'xp-cja': 'cja',
  };
  const technicalTargets = {
    'xp-creative': 'creative-flow', 'xp-sdk': 'ingest-flow', 'xp-edge': 'ingest-flow',
    'xp-ingest': 'ingest-flow', 'xp-record-ingest': 'ingest-flow', 'xp-lake': 'governance-flow',
    'xp-profile': 'profile-identity', 'xp-identity': 'profile-identity', 'xp-fac': 'federated-audiences',
  };
  const drawn = new Set(lenses.full.chapters.flatMap((id) => chapters[id].steps.flatMap(({ show }) => show || [])));
  const moduleTargets = Object.fromEntries([...drawn].filter((id) => board.nodes[id] && !board.nodes[id].customer)
    .map((id) => [id, board.nodes[id].drillDown]));
  assert.deepEqual(moduleTargets, { ...solutionTargets, ...technicalTargets });
  for (const target of Object.values(solutionTargets)) {
    assert.equal(lenses[target].solution, true, `${target}: must use the named solution`);
    assert.notEqual(lenses[target].selectable, false, `${target}: must also be selectable from the menu`);
  }
  for (const target of new Set(Object.values(technicalTargets))) {
    assert.equal(lenses[target].selectable, false, `${target}: must open from the board only`);
  }
  for (const id of drawn) {
    if (board.nodes[id]?.customer) assert.equal(board.nodes[id].drillDown, undefined, `${id}: customer context must stay on the board`);
  }
  for (const [lensId, chapterId, keyNodes] of [
    ['federated-audiences', 'ifl-federated', ['if-warehouse', 'if-fac', 'if-audiences']],
    ['profile-identity', 'ifl-land', ['if-datasets', 'if-profile', 'if-identity', 'if-lake']],
  ]) {
    assert.deepEqual(lenses[lensId].chapters, [chapterId]);
    const revealed = new Set(chapters[chapterId].steps.flatMap(({ show }) => show || []));
    for (const id of ['if-persona', ...keyNodes]) assert.ok(revealed.has(id), `${chapterId}: missing ${id}`);
  }
});

test('technical blueprint tracks retain their own fixed layouts', () => {
  for (const lensId of ['decision-flow', 'activation-flow', 'journey-flow', 'insight-flow', 'governance-flow']) {
    const lens = lenses[lensId];
    assert.equal(lens.selectable, false, `${lensId}: opened from the board, not the talk-track list`);
    const layoutIds = new Set(lens.chapters.map((id) => chapters[id].scene));
    assert.equal(layoutIds.size, 1);
    const [layoutId] = layoutIds;
    assert.equal(story.layouts[layoutId].sourceTrack, lensId, `${lensId}: layout must be declared by the track`);
    assert.ok(!ARCHITECTURE_LAYOUTS[layoutId], `${layoutId}: must not replace a built-in layout`);
    const first = lens.chapters[0];
    assert.ok(chapters[first].steps[0].show[0].endsWith('-persona'), `${lensId}: start from the persona`);
  }
  assert.throws(() => prepareArchitectureLayout({ layouts: { experience: { zones: [{ id: 'x' }] } }, board: { nodes: {}, links: {} } }), /built-in layout/);
});

test('drill-down talk tracks stay accurate to the Experience League blueprints', () => {
  const say = (id) => chapters[id].say;
  const linked = (from, to) => Object.values(board.links).some((link) => link.from === from && link.to === to);
  assert.ok(linked('act-mapping', 'act-policy') && linked('act-policy', 'act-flow'), 'policy is checked before any dataflow');
  assert.ok(!linked('act-mapping', 'act-flow'), 'nothing reaches a destination without the policy check');
  assert.ok(!linked('act-warehouse', 'act-profile'), 'federated audiences do not copy the warehouse');
  assert.match(say('act-federated'), /not copied/);
  assert.match(say('act-govern'), /Consent policies, where licensed/);
  assert.match(say('act-destinations'), /where licensed/);
  assert.ok(linked('jf-check', 'jf-exit') && linked('jf-check', 'jf-send'), 'a condition can exit or send');
  assert.ok(linked('jf-send', 'jf-channels') && !linked('jf-exit', 'jf-channels'), 'only the send action delivers a message');
  assert.match(say('jfl-learn'), /where configured/);
  assert.match(say('inl-act'), /CJA itself does not send messages/);
  assert.ok(!Object.values(board.links).some((link) => link.from.startsWith('in-') && board.nodes[link.to]?.title === 'Message delivery'));
  assert.match(say('gvl-policies'), /Privacy and Security Shield or Healthcare Shield/);
  assert.ok(linked('gv-policy', 'gv-enforce') && linked('gv-labels', 'gv-policy'));
});
