import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';

const viewer = new URL('../web/profile-viewer/', import.meta.url);
const read = (name) => JSON.parse(readFileSync(new URL(name, viewer), 'utf8'));
const story = read('data/architecture-story.json');
const { version, inks, board, stacks, chapters, lenses, team, industries } = story;
const has = (object, key) => Object.hasOwn(object, key);
const text = (value) => typeof value === 'string' && value.trim().length > 0;
const engine = readFileSync(new URL('architecture.js', viewer), 'utf8');
const characters = new Set([...engine.match(/const CHARACTERS = \{([\s\S]*?)\n {2}\};/)[1].matchAll(/^ {4}(\w+): \[/gm)].map((m) => m[1]));
const slots = ['bi', 'streaming', 'crm', 'warehouse', 'ads'];
const inkOk = (ink) => ink === undefined || ink === 'ink' || ink === 'ink-muted' || inks.includes(ink);

test('board nodes, links and notes are well formed and logos come from the approved catalog', () => {
  assert.equal(version, 2);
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
    if (node.slot) assert.ok(slots.includes(node.slot), `${id}: unknown slot`);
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
    if (chapter.actor) assert.equal(chapter.actor, 'team', `${id}: unknown actor`);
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
  for (const id of ['ajo', 'cdp', 'cja', 'decide', 'target', 'aem', 'genstudio']) assert.ok(lenses[id]?.solution, `${id}: missing solution deep dive`);
  const used = new Set();
  for (const [id, lens] of Object.entries(lenses)) {
    assert.ok(text(lens.label) && lens.chapters.length > 1, `${id}: incomplete talk track`);
    assert.equal(new Set(lens.chapters).size, lens.chapters.length, `${id}: duplicate chapter`);
    assert.ok(lens.value.length > 0 && lens.value.every(text) && text(lens.valueSay), `${id}: missing value stickies`);
    for (const chapter of lens.chapters) {
      assert.ok(has(chapters, chapter), `${id}: unknown chapter ${chapter}`);
      used.add(chapter);
    }
  }
  assert.ok(characters.has(team.character) && text(team.name), 'team character is not drawable');
  assert.deepEqual(industries.map(({ id }) => id).sort(), ['fsi', 'media', 'retail', 'sports', 'telecom', 'travel']);
  for (const industry of industries) {
    assert.ok(text(industry.label) && industry.personas.length > 0, `${industry.id}: invalid industry`);
    for (const persona of industry.personas) {
      assert.ok(text(persona.name) && text(persona.label) && text(persona.description), persona.id);
      assert.ok(characters.has(persona.character), `${persona.id}: character is not drawable`);
      assert.ok(persona.kpis.every(text), `${persona.id}: empty KPI`);
      for (const chapter of used) {
        if (chapters[chapter].actor === 'team') continue;
        const moment = persona.moments[chapter];
        assert.ok(moment && text(moment.panel) && text(moment.thought) && text(moment.moment), `${persona.id}: missing moment ${chapter}`);
      }
    }
  }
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
