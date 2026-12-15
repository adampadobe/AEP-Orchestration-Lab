import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { mergeArchitectureTracks } from '../web/profile-viewer/architecture-data.mjs';
import { architectureZoneGeometry, prepareArchitectureLayout } from '../web/profile-viewer/architecture-layout.mjs';

const viewer = new URL('../web/profile-viewer/', import.meta.url);
const read = (name) => JSON.parse(readFileSync(new URL(name, viewer), 'utf8'));
const core = read('data/architecture/core.json');
const tracks = core.manifest.tracks.map((entry) => read(`data/architecture/${entry.file}`));
const story = prepareArchitectureLayout(mergeArchitectureTracks(core, tracks));
const { version, inks, board, stacks, chapters, lenses, employees, industries } = story;
const has = (object, key) => Object.hasOwn(object, key);
const text = (value) => typeof value === 'string' && value.trim().length > 0;
const engine = readFileSync(new URL('architecture.js', viewer), 'utf8');
const page = readFileSync(new URL('architecture.html', viewer), 'utf8');
const characters = new Set([...engine.match(/const CHARACTERS = \{([\s\S]*?)\n {2}\};/)[1].matchAll(/^ {4}(\w+): /gm)].map((m) => m[1]));
const slots = ['bi', 'streaming', 'crm', 'warehouse', 'ads'];
const inkOk = (ink) => ink === undefined || ink === 'ink' || ink === 'ink-muted' || inks.includes(ink);

test('every architecture node is assigned to an in-bounds zone and ownership', () => {
  for (const [id, node] of Object.entries(board.nodes)) {
    const zone = architectureZoneGeometry(node.layoutId, node.zone);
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
  assert.ok(stacks.length > 0);
  for (const stack of stacks) {
    assert.ok(text(stack.id) && text(stack.label), 'invalid stack');
    for (const slot of slots) {
      assert.ok(text(stack.slots[slot]?.label), `${stack.id}: missing ${slot}`);
      if (stack.slots[slot].logo) checkLogo(`${stack.id}.${slot}`, stack.slots[slot].logo);
    }
  }
});

test('every chapter draws its own prerequisites, so any talk-track order renders correctly', () => {
  const elements = { ...board.nodes, ...board.links, ...board.notes };
  for (const [id, chapter] of Object.entries(chapters)) {
    assert.ok(text(chapter.title) && text(chapter.say) && text(chapter.ask), `${id}: missing talk track`);
    assert.ok(Array.isArray(chapter.cam) && chapter.cam.length === 3 && chapter.cam.every(Number.isFinite), `${id}: bad camera`);
    if (chapter.actor) assert.equal(chapter.actor, 'employee', `${id}: unknown actor`);
    const shown = new Set();
    for (const step of chapter.steps) {
      const drawing = new Set(step.show || []);
      for (const item of drawing) {
        assert.ok(has(elements, item), `${id}: unknown element ${item}`);
        const link = board.links[item];
        const ready = (end) => shown.has(end) || drawing.has(end);
        if (link) assert.ok(ready(link.from) && ready(link.to), `${id}: ${item} drawn without its endpoints`);
      }
      drawing.forEach((item) => shown.add(item));
      for (const pulse of step.pulse || []) {
        assert.ok(shown.has(pulse.l), `${id}: pulse on undrawn link ${pulse.l}`);
        assert.ok(inkOk(pulse.ink), `${id}: unknown pulse ink`);
      }
      for (const item of step.flash || []) assert.ok(shown.has(item), `${id}: flash on undrawn ${item}`);
    }
    assert.ok(shown.size > 0, `${id}: draws nothing`);
  }
});

test('talk tracks and personas cover every chapter with a drawable character', () => {
  for (const id of ['full', 'content', 'data', 'agentic']) assert.ok(has(lenses, id), `${id}: missing talk track`);
  for (const id of [
    'ajo', 'cdp', 'cja', 'decide', 'target', 'aem', 'genstudio', 'mix-modeler', 'commerce',
    'marketo-engage', 'adobe-campaign', 'workfront', 'frame-io', 'cja-egress', 'content-analytics',
  ]) assert.ok(lenses[id]?.solution && lenses[id].audience === 'customer', `${id}: missing customer solution lens`);
  const used = new Set();
  for (const [id, lens] of Object.entries(lenses)) {
    assert.ok(text(lens.label) && lens.chapters.length > 1, `${id}: incomplete talk track`);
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
  assert.deepEqual(employees.map(({ label }) => label), ['Marketer', 'Data analyst', 'Content producer']);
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
  assert.match(engine, /replaceAll\('\{customer\}'/);
  assert.match(engine, /replaceAll\('\{goal\}'/);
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
  assert.ok(decisioning.has('a-decide') && !target.has('a-decide'), 'offer selection belongs to Decisioning');
  for (const [from, to] of [
    ['t-web', 't-edge'],
    ['t-edge', 't-target'],
    ['t-target', 't-control'],
    ['t-target', 't-challenger'],
    ['t-edge', 't-report'],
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

test('boxes drawn in the same talk track never overlap', () => {
  const overlap = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
  for (const [id, lens] of Object.entries(lenses)) {
    const drawn = new Set(lens.chapters.flatMap((chapter) => chapters[chapter].steps.flatMap((step) => step.show || [])));
    const boxes = [...drawn].filter((item) => has(board.nodes, item));
    for (let i = 0; i < boxes.length; i += 1) {
      for (let j = i + 1; j < boxes.length; j += 1) {
        assert.ok(!overlap(board.nodes[boxes[i]], board.nodes[boxes[j]]), `${id}: ${boxes[i]} overlaps ${boxes[j]}`);
      }
    }
  }
});
