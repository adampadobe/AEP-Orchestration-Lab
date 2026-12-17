/* Architecture whiteboard: a persona drawn on the board, then the architecture that supports them.
   The animation engine (draw-on strokes, travelling pulses, camera, pausable clock) is adapted from
   the animated AEP + Apps architecture (v2) and generalised to schema v3 modules in data/architecture/. */
(() => {
  'use strict';

  const NS = 'http://www.w3.org/2000/svg';
  const W = 1920;
  const BOARD_TOP = 300;
  const BOARD_RATIO = 780 / W;
  const FULL = [0, BOARD_TOP, W];
  const ZOOM_STEPS = 3;
  // Fixed drill-down boards keep earlier boxes in view and interpolate the persona into node text.
  const DETAIL_SCENES = ['concierge', 'creative', 'ingest'];
  const PERSONA_SCENES = ['experience', 'marketer', ...DETAIL_SCENES];
  const TECH_KEY = 'aepArchitectureTech';
  const PRODUCTS_KEY = 'aepArchitectureProducts';
  const DETAIL_KEY = 'aepArchitectureDetail';
  const FLOW_LABELS = {
    ingress: 'data entering Adobe',
    intra: 'data within the platform',
    egress: 'data leaving for customer systems',
    activation: 'customer activation',
    approval: 'human approval gate',
  };
  const presenterMode = new URLSearchParams(window.location.search).get('presenter') === '1';
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const bus = 'BroadcastChannel' in window ? new BroadcastChannel('aep-architecture-whiteboard') : null;
  const boardId = crypto.getRandomValues(new Uint32Array(2)).join('-');
  const setupButtons = ['view-customer', 'view-employee', 'detail', 'concierge', 'prompt-flow'];
  const $ = (id) => document.getElementById(`wb-${id}`);
  const inkVar = (name) => (name === 'ink' || name === 'ink-muted' ? `var(--wb-${name})` : `var(--wb-ink-${name})`);
  const fx = (n) => Number(n).toFixed(1);

  const CUSTOMER_SKETCH = [
    ['ink', 'M127,58 C127,76 113,90 95,90 C77,90 63,76 63,58 C63,40 77,26 95,26 C113,26 127,40 127,58 Z'],
    ['ink', 'M85,54 l0,6 M105,54 l0,6 M84,70 Q95,80 106,70'],
    ['ink', 'M95,90 L95,172 M95,172 L72,240 M95,172 L118,240'],
  ];

  const EMPLOYEE_BASE = [
    ['ink', 'M127,58 C127,76 113,90 95,90 C77,90 63,76 63,58 C63,40 77,26 95,26 C113,26 127,40 127,58 Z'],
    ['ink', 'M64,46 Q72,20 98,22 Q122,24 126,46'],
    ['ink', 'M78,56 A8,8 0 1 0 94,56 A8,8 0 1 0 78,56 M96,56 A8,8 0 1 0 112,56 A8,8 0 1 0 96,56 M94,56 L96,56 M86,74 Q95,80 104,74'],
    ['ink', 'M95,90 L95,150 M95,112 L62,150 M95,112 L128,150'],
    ['ink', 'M36,150 L154,150 L142,196 L48,196 Z M26,200 L164,200'],
    ['green', 'M66,182 L82,170 L96,176 L122,160'],
    ['ink', 'M95,200 L76,240 M95,200 L114,240'],
  ];

  const CHARACTERS = {
    traveller: [
      ['ink', 'M127,58 C127,76 113,90 95,90 C77,90 63,76 63,58 C63,40 77,26 95,26 C113,26 127,40 127,58 Z'],
      ['ink', 'M63,52 Q66,22 95,21 Q124,22 128,50'],
      ['ink', 'M85,54 l0,6 M105,54 l0,6 M84,70 Q95,80 106,70'],
      ['ink', 'M95,90 L95,172 M95,172 L72,240 M95,172 L118,240'],
      ['ink', 'M95,112 L128,134 L146,112 M95,112 L60,150'],
      ['blue', 'M140,84 L162,84 L162,118 L140,118 Z'],
      ['ink', 'M14,150 L70,150 L70,226 L14,226 Z M30,150 L30,136 L54,136 L54,150'],
      ['ink', 'M20,232 a4,4 0 1,0 8,0 a4,4 0 1,0 -8,0 M56,232 a4,4 0 1,0 8,0 a4,4 0 1,0 -8,0'],
      ['yellow', 'M24,170 L46,170 L46,186 L24,186 Z M28,178 L42,178'],
    ],
    shopper: [
      ['ink', 'M127,58 C127,76 113,90 95,90 C77,90 63,76 63,58 C63,40 77,26 95,26 C113,26 127,40 127,58 Z'],
      ['ink', 'M61,64 Q56,18 95,18 Q134,18 129,64 Q132,86 122,96 M61,64 Q58,86 68,96'],
      ['ink', 'M85,54 l0,6 M105,54 l0,6 M84,70 Q95,80 106,70'],
      ['ink', 'M95,90 L95,172 M95,172 L72,240 M95,172 L118,240'],
      ['ink', 'M95,112 L58,148 M95,112 L132,94 L146,74'],
      ['blue', 'M138,44 L160,44 L160,76 L138,76 Z'],
      ['ink', 'M24,150 L80,150 L86,226 L18,226 Z M38,150 Q52,122 66,150'],
      ['pink', 'M38,182 L66,182 M40,196 L60,196'],
    ],
    bankCustomer: [
      ...CUSTOMER_SKETCH,
      ['ink', 'M64,51 Q72,25 99,23 Q118,24 128,47 M95,113 L63,145 L48,136 M95,113 L127,143'],
      ['purple', 'M16,109 L64,109 L64,139 L16,139 Z M16,119 H64 M24,130 H35'],
    ],
    mobile: [
      ...CUSTOMER_SKETCH,
      ['ink', 'M64,46 Q84,17 118,31 M95,112 L65,153 M95,112 L131,128 L146,110'],
      ['blue', 'M135,66 H158 V109 H135 Z M143,102 H150 M164,75 Q174,85 164,95 M172,67 Q190,85 172,103'],
    ],
    viewer: [
      ...CUSTOMER_SKETCH,
      ['ink', 'M63,57 Q57,22 94,20 Q127,22 128,55 M95,112 L54,139 M95,112 L128,155'],
      ['pink', 'M10,111 H59 V145 H10 Z M28,151 H41 M28,120 L43,128 L28,136 Z'],
    ],
    fan: [
      ...CUSTOMER_SKETCH,
      ['ink', 'M63,47 Q67,22 101,24 Q122,26 128,45 H151 M95,112 L65,149 M95,112 L137,95 L151,83'],
      ['teal', 'M151,33 V112 M151,36 H204 L187,52 L204,68 H151 M80,92 L107,101 L111,137 M78,99 L100,107 L103,142'],
    ],
    marketer: EMPLOYEE_BASE,
    dataAnalyst: [...EMPLOYEE_BASE, ['blue', 'M174,169 V192 M188,157 V192 M202,178 V192 M170,195 H207']],
    contentProducer: [...EMPLOYEE_BASE, ['orange', 'M177,165 L199,187 M194,160 L204,170 L190,184 L180,174 Z']],
    campaignPlanner: [...EMPLOYEE_BASE, ['purple', 'M176,162 H204 V190 H176 Z M181,170 H199 M181,177 H199 M181,184 H194']],
    aemAuthor: [...EMPLOYEE_BASE, ['red', 'M176,162 H202 V184 H176 Z M181,168 H197 M183,194 L202,175']],
  };

  function el(name, attrs = {}, parent) {
    const node = document.createElementNS(NS, name);
    for (const [key, value] of Object.entries(attrs)) {
      if (value !== undefined && value !== null && value !== false) node.setAttribute(key, value);
    }
    if (parent) parent.append(node);
    return node;
  }

  function seeded(text) {
    let h = 1779033703 ^ text.length;
    for (let i = 0; i < text.length; i += 1) {
      h = Math.imul(h ^ text.charCodeAt(i), 3432918353);
      h = (h << 13) | (h >>> 19);
    }
    return () => {
      h = Math.imul(h ^ (h >>> 16), 2246822507);
      h = Math.imul(h ^ (h >>> 13), 3266489909);
      h ^= h >>> 16;
      return (h >>> 0) / 4294967296;
    };
  }

  function roughRect(x, y, w, h, rand, jitter) {
    const j = () => (rand() - 0.5) * 2 * jitter;
    const p = [[x + j(), y + j()], [x + w + j(), y + j()], [x + w + j(), y + h + j()], [x + j(), y + h + j()]];
    let d = `M${fx(p[0][0] - 5)},${fx(p[0][1] + j() * 0.3)}`;
    for (let i = 0; i < 4; i += 1) {
      const a = p[i];
      const b = p[(i + 1) % 4];
      d += ` Q${fx((a[0] + b[0]) / 2 + j())},${fx((a[1] + b[1]) / 2 + j())} ${fx(b[0])},${fx(b[1])}`;
    }
    return `${d} l${fx(7 + rand() * 6)},${fx(j() * 0.4)}`;
  }

  function roundRect(x, y, w, h, r) {
    return `M${x + r},${y}H${x + w - r}A${r},${r} 0 0 1 ${x + w},${y + r}V${y + h - r}A${r},${r} 0 0 1 ${x + w - r},${y + h}`
      + `H${x + r}A${r},${r} 0 0 1 ${x},${y + h - r}V${y + r}A${r},${r} 0 0 1 ${x + r},${y}Z`;
  }

  function wrap(text, max) {
    const lines = [];
    let line = '';
    for (const word of text.split(/\s+/)) {
      if (line && `${line} ${word}`.length > max) {
        lines.push(line);
        line = word;
      } else {
        line = line ? `${line} ${word}` : word;
      }
    }
    if (line) lines.push(line);
    return lines;
  }

  let data;
  let architectureLayouts;
  let architectureElementEnabled;
  let architectureChapterIncluded;
  let architectureNodeForProducts;
  let architectureChapterAlias;
  let includeBoardActorAnchors;
  let concierge = true;
  let zoneGuides = [];
  let personaWalk = null;
  let boardPersonas = {};
  let experienceGuide = null;
  let platformGuide = null;
  let focusProgress = 0;
  let focusAnimation = null;
  let industryRecord;
  let personaRecord;
  let employeeRecord;
  let viewId = 'customer';
  let employeeId;
  let lensId;
  const promptFlowId = 'coworker-prompt-flow';
  let promptReturnChapter;
  let drillReturn;
  let stack;
  let tech = {};
  let techOn = {};
  let products = {};
  let detailed = true;
  let expanded = null;
  let chapters = [];
  let cur = -1;
  let runId = 0;
  let autoAdvance = false;
  let els = {};
  let motion = {};
  let fits = [];
  const shown = new Set();
  let layers = {};
  let strip = {};
  let drawnActor = null;
  let clock = 0;
  let last = performance.now();
  let paused = false;
  let speed = 1;
  const waiters = [];
  const pulses = [];
  let cam = { x: FULL[0], y: FULL[1], w: FULL[2] };
  let camAnim = null;
  let zoom = 0;
  let panY = 0;
  let sceneBounds;

  const enabled = (id) => architectureElementEnabled(data.board, id, {
    concierge: lensId !== 'full' || concierge,
    tech: techOn,
    products,
    employeeRole: viewId === 'employee' ? employeeId : undefined,
  });
  const sceneFor = (chapter) => chapter?.scene || 'architecture';

  /* ---------- board ---------- */

  function addText(parent, str, x, y, size, ink, weight, anchor, max) {
    const text = el('text', {
      x, y, 'font-size': size, 'font-weight': weight, 'text-anchor': anchor || 'start', class: 'wb-hand', style: ink ? `fill:${inkVar(ink)}` : null,
    }, parent);
    text.textContent = str;
    if (max) fits.push({ text, size, max });
    return text;
  }

  function addLogo(parent, href, x, y, size) {
    el('rect', { x: x - 3, y: y - 3, width: size + 6, height: size + 6, rx: 8, class: 'wb-logo-plate' }, parent);
    const image = el('image', { href, x, y, width: size, height: size, preserveAspectRatio: 'xMidYMid meet' }, parent);
    image.addEventListener('error', () => {
      console.error('Architecture whiteboard logo could not load:', href);
      image.remove();
    }, { once: true });
  }

  function nodeView(id) {
    const source = architectureNodeForProducts(data.board.nodes[id], products);
    const node = DETAIL_SCENES.includes(source.layoutId)
      ? {
        ...source,
        title: interpolate(source.title),
        sub: interpolate(source.sub),
        info: Object.fromEntries(Object.entries(source.info).map(([key, value]) => [key, interpolate(value)])),
      }
      : source;
    if (node.persona) {
      const actor = actorFor(node);
      return { ...node, title: actor.name, sub: actor.role };
    }
    if (id === 'a-profile-ingest') {
      const { name, fields } = industryRecord.profileFlow;
      return { ...node, sub: fields, info: { ...node.info, tech: `${node.info.tech} Lab example: ${name}.` } };
    }
    if (node.targetExample) return { ...node, sub: personaRecord.targetExample[node.targetExample] };
    if (node.slot === 'employee') {
      return {
        ...node,
        title: employeeRecord.label,
        sub: employeeRecord.nodeSub,
        info: {
          ...node.info,
          what: `The ${employeeRecord.label.toLowerCase()} who owns this part of the customer outcome.`,
          tech: `Works in Adobe apps or Coworker chat as a ${employeeRecord.label.toLowerCase()}; defines success criteria before any agent acts.`,
        },
      };
    }
    if (!node.slot) return node;
    const slot = stack.slots[node.slot] || {};
    if (node.slot === 'ads' && slot.destinations?.length) {
      const names = slot.destinations.map(({ label }) => label);
      return {
        ...node, title: names.length > 1 ? `Paid media (${names.length})` : names[0], logo: slot.logo,
        sub: names.length > 1 ? `${names.slice(0, 2).join(' · ')}${names.length > 2 ? ` +${names.length - 2}` : ''}` : node.sub,
        info: { ...node.info, tech: `Selected destinations: ${names.join(', ')}. ${node.info.tech}` },
      };
    }
    return { ...node, title: slot.label || node.title, logo: slot.logo };
  }

  function buildNode(id) {
    const n = nodeView(id);
    const rand = seeded(id);
    const classes = ['wb-el', 'wb-shape'];
    if (n.chip) classes.push('wb-chip');
    if (n.optional) classes.push('wb-optional');
    classes.push(`wb-owner-${n.owner}`);
    const g = el('g', {
      class: classes.join(' '), style: `--c:${inkVar(n.ink)}`, 'data-node': id,
      tabindex: n.info ? 0 : null, role: n.info ? 'button' : null,
      'aria-label': n.info ? `${n.owner === 'customer' ? 'Customer technology' : 'Adobe technology'}: ${n.title}: show details` : null,
    }, layers.nodes);
    if (n.persona) {
      g.classList.add('wb-board-persona');
      g.setAttribute('aria-label', `${n.title}, ${n.sub}: show persona details`);
      el('rect', { x: n.x, y: n.y, width: n.w, height: n.h, fill: 'transparent' }, g);
      const arrival = el('g', { class: 'wb-persona-arrival', transform: `translate(${n.x},${n.y})` }, g);
      const walker = el('g', { class: 'wb-persona-walker' }, arrival);
      const travel = el('g', {}, walker);
      const gait = el('g', {}, travel);
      const figure = el('g', { transform: 'translate(15,0) scale(.9)' }, gait);
      const actor = actorFor(n);
      const roleCharacter = CHARACTERS[actor.character] || CHARACTERS.traveller;
      const character = n.actor === 'employee'
        ? [...roleCharacter.slice(0, 3), ['ink', 'M95,90 L95,172'], ['ink', 'M95,112 L62,150 M95,112 L128,150'], ...roleCharacter.slice(7)]
        : roleCharacter;
      for (const [ink, d] of character) {
        el('path', {
          d: d.startsWith('M95,90') ? 'M95,90 L95,172' : d,
          class: 'wb-persona-ink wb-stroke',
          pathLength: 1,
          style: `--c:${inkVar(ink)};stroke:${inkVar(ink)}`,
        }, figure);
      }
      const legs = [
        el('path', { d: 'M95,172 L66,240', class: 'wb-persona-ink' }, figure),
        el('path', { d: 'M95,172 L126,240', class: 'wb-persona-ink' }, figure),
      ];
      let workstation = null;
      if (n.actor === 'employee') {
        walker.style.opacity = '0';
        const placed = el('g', { transform: `translate(${n.x},${n.y})` }, g);
        workstation = el('g', { class: 'wb-employee-workstation settled' }, placed);
        let toolIndex = 0;
        const line = (d, ink = 'ink') => {
          el('path', {
            d, class: 'wb-stroke', pathLength: 1,
            style: `--c:${inkVar(ink)};--tool-delay:${(toolIndex++ * 0.06).toFixed(2)}s`,
          }, workstation);
        };
        line('M52,123 V195 M52,145 H72 M57,195 H80', 'blue');
        line('M95,140 L116,164 H142 V218 M95,140 L74,164 H56 V218');
        for (const [ink, d] of roleCharacter.slice(0, 3)) {
          line(d, ink);
        }
        line('M95,90 L95,144');
        line('M95,112 L78,132 L91,151 M95,112 L112,132 L126,151');
        line('M30,154 H170 M38,154 V214 M162,154 V214 M34,214 H166');
        line('M116,94 H162 V137 H116 Z M139,137 V148 M125,149 H153', 'blue');
        if (actor.character === 'dataAnalyst') {
          line('M123,128 V116 M133,128 V108 M143,128 V119 M153,128 V102', 'blue');
        } else if (actor.character === 'contentProducer') {
          line('M79,151 L96,134 M88,151 L101,138', 'orange');
        } else if (actor.character === 'campaignPlanner') {
          line('M123,120 H153 V148 H123 Z M128,127 H148 M128,134 H148 M128,141 H144', 'purple');
        } else if (actor.character === 'aemAuthor') {
          line('M122,119 H154 V147 H122 Z M127,125 H149 M127,132 H149 M132,153 L151,134', 'red');
        } else {
          line('M123,120 L133,111 L142,115 L154,103', 'green');
        }
      }
      addText(arrival, n.title, n.w / 2, 260, 34, 'ink', 700, 'middle', n.w);
      addText(arrival, n.sub || 'Customer', n.w / 2, 292, 23, 'ink-muted', 400, 'middle', n.w);
      boardPersonas[id] = { travel, gait, legs, walker, workstation };
      els[id] = [g];
      g.addEventListener('click', () => openCard(id, g));
      g.addEventListener('keydown', (event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          openCard(id, g);
        }
      });
      return;
    }
    const box = roundRect(n.x, n.y, n.w, n.h, n.chip ? 10 : 14);
    el('path', { d: box, class: 'wb-fill' }, g);
    el('path', { d: box, class: 'wb-glow' }, g);
    el('path', { d: roughRect(n.x, n.y, n.w, n.h, rand, 2.5), class: 'wb-stroke', pathLength: 1 }, g);
    el('path', { d: roughRect(n.x, n.y, n.w, n.h, rand, 3.5), class: 'wb-stroke wb-stroke-2', pathLength: 1 }, g);
    if ((n.slot === 'employee' || n.actorSlot === 'employee') && !n.chip) {
      const character = CHARACTERS[employeeRecord.character] || CHARACTERS.marketer;
      const avatar = el('g', {
        class: 'wb-employee-avatar',
        transform: `translate(${n.x + 12},${n.y + 20}) scale(.3)`,
      }, g);
      character.forEach(([ink, d], index) => {
        el('path', {
          d,
          class: 'wb-stroke',
          pathLength: 1,
          style: `--c:${inkVar(ink)};--d:${(index * 0.12) / speed}s`,
        }, avatar);
      });
    }

    const t = el('g', { class: 'wb-el wb-txt', 'pointer-events': n.drillDown ? 'none' : null }, layers.text);
    const actions = [
      n.expand && { kind: 'expand', label: `Show detail for ${n.title}`, tip: 'Show detail' },
      n.drillDown && {
        kind: 'drill', label: `Open ${data.lenses[n.drillDown].label} from ${n.title}`, tip: 'Open detail path (or double-click the box)',
      },
    ].filter(Boolean);
    const room = actions.length * 30;
    if (n.chip) {
      addText(t, n.title, n.x + n.w / 2, n.y + n.h / 2 + 8, 22, n.ink, 700, 'middle', n.w - 22);
    } else if (n.customer) {
      let tx = n.x + 16;
      if (n.logo) {
        addLogo(t, n.logo, n.x + 16, n.y + (n.h - 34) / 2, 34);
        tx = n.x + 62;
      }
      const subtitle = n.zone === 'customer-right' && n.sub;
      addText(t, n.title, tx, n.y + (subtitle ? 31 : n.h / 2 + 9), 25, 'ink', 700, 'start', n.x + n.w - tx - 12 - room);
      if (subtitle) addText(t, subtitle, tx, n.y + n.h - 16, 18, n.ink, 400, 'start', n.x + n.w - tx - 12);
    } else {
      let tx = n.x + (n.slot === 'employee' || n.actorSlot === 'employee' ? 84 : 18);
      if (n.logo) {
        addLogo(t, n.logo, n.x + 18, n.y + 18, 36);
        tx = Math.max(tx, n.x + 66);
      }
      const titleWidth = n.x + n.w - tx - 14 - room;
      if (n.titleLines) {
        n.titleLines.forEach((line, i) => addText(t, line, tx, n.y + 35 + i * 26, 23, 'ink', 700, 'start', titleWidth));
      } else {
        addText(t, n.title, tx, n.y + 46, 27, 'ink', 700, 'start', titleWidth);
      }
      if (n.sub) addText(t, n.sub, tx, n.y + n.h - 22, 19, n.ink, 400, 'start', n.x + n.w - tx - 14);
      if (n.optional) addText(t, 'optional', n.x + n.w - 12 - room, n.y + 20, 14, 'ink-muted', 400, 'end');
    }
    els[id] = [g, t];
    if (!actions.length) return;
    const badges = el('g', { class: 'wb-el wb-badges' }, layers.badges);
    actions.forEach((action, i) => {
      const cx = n.x + n.w - 18 - i * 30;
      const cy = n.y + 18;
      const button = el('g', {
        class: `wb-badge wb-badge-${action.kind}`, style: `--c:${inkVar(n.ink)}`, tabindex: 0, role: 'button',
        'aria-label': action.label, 'data-badge': action.kind, 'data-for': id,
      }, badges);
      el('title', {}, button).textContent = action.tip;
      el('circle', { cx, cy, r: 12, class: 'wb-badge-dot' }, button);
      el('path', {
        d: action.kind === 'expand'
          ? `M${cx - 5.5},${cy} H${cx + 5.5} M${cx},${cy - 5.5} V${cy + 5.5}`
          : `M${cx - 4.5},${cy - 4.5} L${cx + 4},${cy + 4} M${cx + 4},${cy - 2} V${cy + 4} H${cx - 2}`,
        class: 'wb-badge-glyph',
      }, button);
    });
    els[id].push(badges);
  }

  function badgeAction(badge) {
    const id = badge.dataset.for;
    if (badge.dataset.badge === 'expand') toggleExpand(id);
    else enterDrillDown(id);
  }

  /* ---------- expand a box into its parts (level-two detail) ---------- */

  function expandItems(node) {
    const spec = node.expand;
    if (spec.source !== 'tech') return spec.items;
    return spec.categories.filter((categoryId) => techOn[categoryId]).map((categoryId) => {
      const category = data.techCategories.find(({ id }) => id === categoryId);
      const vendor = stack.slots[categoryId];
      return { title: vendor.label, sub: `${category.label} · ${category.ingest}`, logo: vendor.logo };
    });
  }

  function closeExpand() {
    if (!expanded) return;
    expanded = null;
    layers.expand.replaceChildren();
    fits = fits.filter(({ text }) => text.isConnected);
    $('board').classList.remove('wb-expanded');
  }

  function toggleExpand(id) {
    const wasOpen = expanded === id;
    closeExpand();
    if (!wasOpen) openExpand(id);
  }

  function openExpand(id) {
    const node = nodeView(id);
    if (!node.expand || !shown.has(id) || !enabled(id)) return;
    closeCard();
    closeExpand();
    expanded = id;
    $('board').classList.add('wb-expanded');
    const items = expandItems(node);
    const view = $('board').viewBox.baseVal;
    const itemW = 270;
    const subLines = (item) => wrap(item.sub, 30).slice(0, 3);
    const itemH = 50 + Math.max(2, ...items.map((item) => subLines(item).length)) * 21;
    const gap = 16;
    const pad = 22;
    const head = 64;
    const cols = items.length === 4 ? 2 : Math.max(1, Math.min(3, items.length));
    const rows = Math.ceil(items.length / cols);
    const width = Math.max(560, pad * 2 + cols * itemW + (cols - 1) * gap);
    const height = items.length ? head + rows * itemH + (rows - 1) * gap + pad : head + 56;
    const margin = 14;
    const offset = 30;
    const left = view.x + margin;
    // Keep clear of the flow-legend button that floats over the board's right edge.
    const right = view.x + view.width - margin - 90;
    const top = view.y + margin;
    const bottom = view.y + view.height - margin;
    let side = 'b';
    let y = node.y + node.h + offset;
    let x = Math.max(left, Math.min(right - width, node.x + node.w / 2 - width / 2));
    if (y + height > bottom) {
      side = 't';
      y = node.y - offset - height;
    }
    if (y < top) {
      side = node.x + node.w + offset + width <= right ? 'r' : 'l';
      y = Math.max(top, Math.min(bottom - height, node.y + node.h / 2 - height / 2));
      x = side === 'r' ? node.x + node.w + offset : Math.max(left, node.x - offset - width);
    }
    const layer = layers.expand;
    const scrim = el('rect', { x: -600, y: 0, width: 3120, height: 1500, class: 'wb-expand-scrim' }, layer);
    scrim.addEventListener('click', closeExpand);
    const ink = `--c:${inkVar(node.ink)}`;
    el('path', { d: roundRect(node.x - 6, node.y - 6, node.w + 12, node.h + 12, 18), class: 'wb-expand-focus', style: ink }, layer);
    const clampX = (value) => Math.max(x + 40, Math.min(x + width - 40, value));
    const clampY = (value) => Math.max(y + 30, Math.min(y + height - 30, value));
    const from = {
      b: [node.x + node.w / 2, node.y + node.h + 6], t: [node.x + node.w / 2, node.y - 6],
      r: [node.x + node.w + 6, node.y + node.h / 2], l: [node.x - 6, node.y + node.h / 2],
    }[side];
    const to = {
      b: [clampX(from[0]), y], t: [clampX(from[0]), y + height],
      r: [x, clampY(from[1])], l: [x + width, clampY(from[1])],
    }[side];
    el('path', { d: `M${fx(from[0])},${fx(from[1])} L${fx(to[0])},${fx(to[1])}`, class: 'wb-expand-connector', style: ink }, layer);
    const panel = el('g', { class: 'wb-expand-panel', style: ink, role: 'group', 'aria-label': `${node.title}: ${node.expand.title}` }, layer);
    el('path', { d: roundRect(x, y, width, height, 18), class: 'wb-expand-paper' }, panel);
    el('path', { d: roughRect(x, y, width, height, seeded(`${id}-expand`), 2.5), class: 'wb-stroke' }, panel);
    addText(panel, node.expand.title, x + pad, y + 42, 26, 'ink', 700, 'start', width - pad * 2 - 44);
    const close = el('g', { class: 'wb-expand-close', tabindex: 0, role: 'button', 'aria-label': 'Close detail' }, panel);
    el('title', {}, close).textContent = 'Close detail (Esc)';
    el('circle', { cx: x + width - 30, cy: y + 32, r: 15, class: 'wb-badge-dot' }, close);
    el('path', { d: `M${x + width - 36},${y + 26} L${x + width - 24},${y + 38} M${x + width - 24},${y + 26} L${x + width - 36},${y + 38}`, class: 'wb-badge-glyph' }, close);
    close.addEventListener('click', closeExpand);
    close.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter' && event.key !== ' ') return;
      event.preventDefault();
      closeExpand();
      els[id][0].focus({ preventScroll: true });
    });
    if (!items.length) {
      addText(panel, 'No matching customer systems are selected. Add them under Customer technology.', x + pad, y + head + 24, 19, 'ink-muted', 400, 'start', width - pad * 2);
    }
    items.forEach((item, i) => {
      const ix = x + pad + (i % cols) * (itemW + gap);
      const iy = y + head + Math.floor(i / cols) * (itemH + gap);
      const g = el('g', { class: 'wb-expand-item', style: `--d:${(i * 0.06).toFixed(2)}s` }, panel);
      el('path', { d: roundRect(ix, iy, itemW, itemH, 12), class: 'wb-expand-item-fill' }, g);
      el('path', { d: roughRect(ix, iy, itemW, itemH, seeded(`${id}-${i}`), 1.8), class: 'wb-stroke wb-stroke-2' }, g);
      let tx = ix + 14;
      if (item.logo) {
        addLogo(g, item.logo, ix + 14, iy + 14, 28);
        tx = ix + 52;
      }
      addText(g, item.title, tx, iy + 36, 21, 'ink', 700, 'start', ix + itemW - tx - 12);
      subLines(item).forEach((line, row) => {
        addText(g, line, ix + 14, iy + 62 + row * 21, 16, node.ink, 400, 'start', itemW - 28);
      });
    });
    refit();
    close.focus({ preventScroll: true });
  }

  function anchor(node, side, at = 0.5) {
    if (side === 't') return [node.x + node.w * at, node.y, 0, -1];
    if (side === 'b') return [node.x + node.w * at, node.y + node.h, 0, 1];
    if (side === 'l') return [node.x, node.y + node.h * at, -1, 0];
    return [node.x + node.w, node.y + node.h * at, 1, 0];
  }

  function linkPath(link) {
    if (link.path) return link.path;
    const a = anchor(data.board.nodes[link.from], link.fromSide, link.fromAt ?? 0.5);
    const b = anchor(data.board.nodes[link.to], link.toSide, link.toAt ?? 0.5);
    const gap = 6;
    const s = [a[0] + a[2] * gap, a[1] + a[3] * gap];
    const e = [b[0] + b[2] * gap, b[1] + b[3] * gap];
    if (link.via) {
      const pts = [s, ...link.via, e];
      let d = `M${fx(pts[0][0])},${fx(pts[0][1])}`;
      for (let i = 1; i < pts.length - 1; i += 1) {
        const [px, py] = pts[i - 1];
        const [cx, cy] = pts[i];
        const [nx, ny] = pts[i + 1];
        const r = 26;
        const l1 = Math.hypot(cx - px, cy - py) || 1;
        const l2 = Math.hypot(nx - cx, ny - cy) || 1;
        d += ` L${fx(cx - ((cx - px) / l1) * r)},${fx(cy - ((cy - py) / l1) * r)} Q${fx(cx)},${fx(cy)} ${fx(cx + ((nx - cx) / l2) * r)},${fx(cy + ((ny - cy) / l2) * r)}`;
      }
      return `${d} L${fx(e[0])},${fx(e[1])}`;
    }
    const dist = Math.hypot(e[0] - s[0], e[1] - s[1]);
    const k = link.k ?? Math.max(18, dist * 0.4);
    return `M${fx(s[0])},${fx(s[1])} C${fx(s[0] + a[2] * k)},${fx(s[1] + a[3] * k)} ${fx(e[0] + b[2] * k)},${fx(e[1] + b[3] * k)} ${fx(e[0])},${fx(e[1])}`;
  }

  function buildLink(id) {
    const link = data.board.links[id];
    const d = linkPath(link);
    const flow = link.flow || 'intra';
    const g = el('g', {
      class: `wb-el wb-link wb-flow-${flow}${link.dash ? ' wb-dash' : ''}`,
      style: `--c:${inkVar(link.ink)}`,
      role: 'img',
      'aria-label': link.ariaLabel || `${nodeView(link.from).title} to ${nodeView(link.to).title}: ${FLOW_LABELS[flow] || FLOW_LABELS.intra}`,
    }, layers.links);
    const attrs = { d, class: 'wb-stroke', 'marker-end': `url(#wb-mk-${link.ink})` };
    if (link.both) attrs['marker-start'] = `url(#wb-mk-${link.ink})`;
    if (!link.dash && flow === 'intra') attrs.pathLength = 1;
    el('path', attrs, g);
    els[id] = [g];
    motion[id] = el('path', { d }, layers.motion);
  }

  function buildNote(id) {
    const note = data.board.notes[id];
    const t = el('g', { class: `wb-el wb-txt${note.label ? ' wb-label' : ''}` }, layers.text);
    note.lines.forEach((line, i) => addText(t, line, note.x, note.y + i * 26, note.size || 21, note.ink, note.label ? 700 : 400, 'start'));
    els[id] = [t];
  }

  function defsFor(svg, prefix) {
    const defs = el('defs', {}, svg);
    const pattern = el('pattern', { id: `${prefix}-grid`, width: 40, height: 40, patternUnits: 'userSpaceOnUse' }, defs);
    el('path', { d: 'M40 0H0V40', fill: 'none', style: 'stroke:var(--wb-board-grid)', 'stroke-width': 1 }, pattern);
    return defs;
  }

  function buildArchitectureZones() {
    zoneGuides = [];
    const used = new Set();
    for (const chapterId of data.lenses[lensId].chapters) {
      const chapter = data.chapters[chapterId];
      for (const step of chapter.steps) {
        for (const id of step.show || []) {
          if (!enabled(id)) continue;
          if (data.board.nodes[id]) used.add(id);
          const link = data.board.links[id];
          if (link) {
            used.add(link.from);
            used.add(link.to);
          }
        }
      }
    }

    const byLayout = new Map();
    for (const id of used) {
      const node = data.board.nodes[id];
      if (!byLayout.has(node.layoutId)) byLayout.set(node.layoutId, []);
      byLayout.get(node.layoutId).push(node);
    }
    for (const [layoutId, nodes] of byLayout) {
      const layout = architectureLayouts[layoutId];
      if (!layout) continue;
      if (layoutId === 'marketer-story') {
        const foundation = el('g', { visibility: 'hidden', 'data-guide': 'marketer-foundation' }, layers.zones);
        el('rect', { ...layout.boundary, rx: 22, class: 'wb-platform-boundary' }, foundation);
        addText(foundation, 'Adobe Experience Platform', 710, 680, 30, 'blue', 700, 'middle');
        addText(foundation, 'Adobe applications', 1260, 630, 22, 'ink-muted', 700, 'middle');
        zoneGuides.push({ group: foundation, ids: ['mk-lake', 'mk-cdp', 'mk-ajo', 'mk-cja'] });
        continue;
      }
      if (layoutId === 'platform-intro') {
        const platform = architectureLayouts.experience.expandedFoundation;
        for (const zone of layout.zones.filter(({ id }) => id === 'applications' || id === 'customer-right')) {
          const group = el('g', { visibility: 'hidden', 'data-guide': `platform-${zone.id}` }, layers.zones);
          addText(group, zone.label, zone.x + zone.width / 2, platform.y + 34, 22, 'ink-muted', 700, 'middle');
          if (zone.id === 'applications') {
            el('path', { d: `M${zone.x},${platform.y + 52} V${platform.y + platform.height - 18}`, class: 'wb-zone-divider' }, group);
          }
          zoneGuides.push({ group, ids: nodes.filter((node) => node.zone === zone.id).map((node) => node.id) });
        }
        continue;
      }
      if (layoutId === 'experience') {
        const engagement = el('g', { visibility: 'hidden', 'data-guide': 'experience-engagement' }, layers.zones);
        el('rect', { x: 305, y: 335, width: 695, height: 570, rx: 22, class: 'wb-experience-group' }, engagement);
        addText(engagement, 'Customer engagement', 650, 380, 28, 'ink-muted', 700, 'middle');
        zoneGuides.push({ group: engagement, ids: ['xp-channel'] });
        experienceGuide = engagement;
        const foundation = el('g', { visibility: 'hidden', 'data-guide': 'experience-foundation' }, layers.zones);
        const outline = el('rect', { ...layout.foundation, rx: 22, class: 'wb-platform-boundary' }, foundation);
        const title = addText(foundation, 'Adobe Experience Platform', 1440, 755, 32, 'blue', 700, 'middle');
        const subtitle = addText(foundation, 'Data & profile foundation · next discussion', 1440, 800, 22, 'ink-muted', 400, 'middle');
        platformGuide = { outline, title, subtitle };
        zoneGuides.push({ group: foundation, ids: ['xp-edge'] });
        continue;
      }
      const top = Math.min(...nodes.map((node) => node.y)) - 72;
      const bottom = Math.max(...nodes.map((node) => node.y + node.h)) + 42;
      const height = bottom - top;
      layout.zones.forEach((zone, index) => {
        const zoneWidth = zone.width ?? W / layout.zones.length;
        const x = zone.x ?? index * zoneWidth;
        const group = el('g', { visibility: 'hidden', 'data-guide': `${layoutId}-${zone.id}` }, layers.zones);
        zoneGuides.push({ group, ids: nodes.filter((node) => node.zone === zone.id).map((node) => node.id) });
        el('rect', {
          x, y: top, width: zoneWidth, height,
          class: `wb-zone-bg${index % 2 ? ' wb-zone-bg-alt' : ''}`,
        }, group);
        addText(group, zone.label, x + zoneWidth / 2, top + 44, 18, 'ink-muted', 700, 'middle', zoneWidth - 14)
          .classList.add('wb-zone-label');
        if (index > 0) {
          el('path', { d: `M${fx(x)},${fx(top)} V${fx(bottom)}`, class: 'wb-zone-divider' }, group);
        }
      });
      if (layout.boundary) {
        const group = el('g', { visibility: 'hidden', 'data-guide': `${layoutId}-platform` }, layers.zones);
        const zoneWidth = W / layout.zones.length;
        const first = layout.zones.findIndex(({ id }) => id === layout.boundary[0]);
        const last = layout.zones.findIndex(({ id }) => id === layout.boundary[1]);
        const x = first * zoneWidth + 8;
        const width = (last - first + 1) * zoneWidth - 16;
        zoneGuides.push({ group, ids: nodes.filter((node) => {
          const index = layout.zones.findIndex((zone) => zone.id === node.zone);
          return index >= first && index <= last;
        }).map((node) => node.id) });
        el('rect', { x, y: top + 12, width, height: height - 20, rx: 18, class: 'wb-platform-boundary' }, group);
        addText(group, layout.boundaryLabel, x + width / 2, top + 20, 15, 'blue', 700, 'middle', width - 32)
          .classList.add('wb-boundary-label');
      } else {
        const group = el('g', { visibility: 'hidden' }, layers.zones);
        zoneGuides.push({ group, ids: nodes.map((node) => node.id) });
        addText(group, layout.label.toUpperCase(), 28, top + 20, 15, 'ink-muted', 700, 'start', W - 56)
          .classList.add('wb-layout-label');
      }
    }

    const callouts = new Map();
    for (const id of used) {
      const node = data.board.nodes[id];
      if (node.kind !== 'step') continue;
      const key = `${node.layoutId}:${node.sourceTrack}:${node.y}`;
      if (!callouts.has(key)) callouts.set(key, []);
      callouts.get(key).push(node);
    }
    for (const nodes of callouts.values()) {
      const group = el('g', { visibility: 'hidden' }, layers.zones);
      zoneGuides.push({ group, ids: nodes.map((node) => node.id) });
      const left = Math.min(...nodes.map((node) => node.x)) - 18;
      const right = Math.max(...nodes.map((node) => node.x + node.w)) + 18;
      const top = Math.min(...nodes.map((node) => node.y)) - 22;
      const bottom = Math.max(...nodes.map((node) => node.y + node.h)) + 16;
      const zones = [...new Set(nodes.map((node) => node.zone))];
      el('rect', {
        x: left, y: top, width: right - left, height: bottom - top, rx: 16,
        class: 'wb-process-callout',
      }, group);
      addText(group, `PROCESS DETAIL · ${zones.join(' / ')}`, left + 14, top + 17, 13, 'ink-muted', 700, 'start')
        .classList.add('wb-layout-label');
    }
  }

  function updateZoneGuides() {
    for (const { group, ids } of zoneGuides) {
      group.setAttribute('visibility', ids.some((id) => shown.has(id) && enabled(id)) ? 'visible' : 'hidden');
    }
  }

  function buildBoard() {
    const svg = $('board');
    svg.replaceChildren();
    svg.classList.remove('wb-expanded');
    expanded = null;
    els = {};
    motion = {};
    fits = [];
    shown.clear();
    personaWalk = null;
    boardPersonas = {};
    experienceGuide = null;
    platformGuide = null;
    focusProgress = 0;
    focusAnimation = null;
    const defs = defsFor(svg, 'wb-b');
    for (const ink of data.inks) {
      const marker = el('marker', {
        id: `wb-mk-${ink}`, viewBox: '0 0 12 12', refX: 9, refY: 6, markerWidth: 15, markerHeight: 15,
        markerUnits: 'userSpaceOnUse', orient: 'auto-start-reverse',
      }, defs);
      el('path', { d: 'M1,1.5 L10,6 L1,10.5', fill: 'none', style: `stroke:${inkVar(ink)}`, 'stroke-width': 2.2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }, marker);
      const gradient = el('radialGradient', { id: `wb-pg-${ink}` }, defs);
      el('stop', { offset: 0, style: 'stop-color:var(--wb-pulse-core);stop-opacity:.95' }, gradient);
      el('stop', { offset: 0.3, style: `stop-color:${inkVar(ink)};stop-opacity:.85` }, gradient);
      el('stop', { offset: 1, style: `stop-color:${inkVar(ink)};stop-opacity:0` }, gradient);
    }
    el('rect', { x: -600, y: 0, width: 3120, height: 1500, class: 'wb-surface' }, svg);
    el('rect', { x: -600, y: 0, width: 3120, height: 1500, fill: 'url(#wb-b-grid)' }, svg);
    for (const name of ['zones', 'links', 'nodes', 'text', 'badges', 'sticky', 'pulses']) layers[name] = el('g', {}, svg);
    layers.motion = el('g', { visibility: 'hidden' }, svg);
    layers.expand = el('g', { class: 'wb-expand-layer' }, svg);
    buildArchitectureZones();
    Object.keys(data.board.links).forEach(buildLink);
    Object.keys(data.board.nodes).forEach(buildNode);
    Object.keys(data.board.notes).forEach(buildNote);
    refit();
    applyCam();
  }

  function refit() {
    for (const { text, size, max } of fits) {
      text.setAttribute('font-size', size);
      const length = text.getComputedTextLength();
      if (length > max && length > 0) text.setAttribute('font-size', Math.max(size * 0.62, (size * max) / length).toFixed(2));
    }
  }

  /* ---------- persona strip ---------- */

  function cloudPath(cx, cy, rx, ry, bumps, rand) {
    let d = '';
    for (let i = 0; i < bumps; i += 1) {
      const a0 = (i / bumps) * Math.PI * 2;
      const a1 = ((i + 1) / bumps) * Math.PI * 2;
      const am = (a0 + a1) / 2;
      const bulge = 1.16 + rand() * 0.08;
      const p1 = [cx + rx * Math.cos(a1), cy + ry * Math.sin(a1)];
      if (i === 0) d = `M${fx(cx + rx)},${fx(cy)}`;
      d += ` Q${fx(cx + rx * bulge * Math.cos(am))},${fx(cy + ry * bulge * Math.sin(am))} ${fx(p1[0])},${fx(p1[1])}`;
    }
    return `${d}Z`;
  }

  function buildStrip() {
    const svg = $('strip');
    svg.replaceChildren();
    defsFor(svg, 'wb-s');
    el('rect', { x: 0, y: 0, width: W, height: 300, class: 'wb-surface' }, svg);
    el('rect', { x: 0, y: 0, width: W, height: 300, fill: 'url(#wb-s-grid)' }, svg);
    const rand = seeded('strip');
    strip.character = el('g', { transform: 'translate(40,24)' }, svg);
    const bubble = el('g', { class: 'wb-bubble' }, svg);
    strip.bubble = bubble;
    el('path', { d: cloudPath(615, 118, 285, 70, 14, rand), class: 'wb-bubble-shape' }, bubble);
    strip.tail = el('path', { d: 'M238,112 a10,10 0 1,0 0.1,0 M200,98 a6,6 0 1,0 0.1,0', class: 'wb-bubble-shape' }, bubble);
    strip.thought = el('g', {}, bubble);
    strip.name = addText(svg, '', 300, 262, 22, 'ink-muted', 700, 'start');
    strip.name.classList.add('wb-tag');
    strip.timelineTitle = addText(svg, '', 980, 46, 20, 'ink-muted', 700, 'start');
    strip.timelineTitle.classList.add('wb-tag');
    el('path', { d: roughRect(980, 150, 900, 0.01, seeded('line'), 1.5), class: 'wb-timeline-line' }, svg);
    strip.timeline = el('g', {}, svg);
  }

  function drawCharacter(kind, instant) {
    if (drawnActor === kind) return;
    drawnActor = kind;
    strip.character.replaceChildren();
    CHARACTERS[kind].forEach(([ink, d], i) => {
      const path = el('path', { d, class: 'wb-el wb-sketch', pathLength: 1, style: `--c:${inkVar(ink)};--d:${(i * 0.18) / speed}s` }, strip.character);
      if (instant || reduce) path.classList.add('show', 'instant');
    });
    if (!(instant || reduce)) requestAnimationFrame(() => strip.character.querySelectorAll('.wb-sketch').forEach((p) => p.classList.add('show')));
  }

  function setThought(text) {
    strip.thought.replaceChildren();
    const lines = wrap(text, 30).slice(0, 3);
    const lineHeight = 40;
    const top = 118 - ((lines.length - 1) * lineHeight) / 2 + 12;
    lines.forEach((line, i) => addText(strip.thought, line, 615, top + i * lineHeight, 34, 'ink', 700, 'middle'));
    strip.thought.classList.remove('wb-pop');
    void strip.thought.getBoundingClientRect();
    strip.thought.classList.add('wb-pop');
  }

  function renderTimeline() {
    strip.timeline.replaceChildren();
    const n = chapters.length;
    const step = 900 / n;
    chapters.forEach((chapter, i) => {
      const cx = 980 + step * (i + 0.5);
      const g = el('g', { class: 'wb-point', role: 'button', tabindex: 0, 'aria-label': `${i + 1}. ${chapter.title}`, 'data-index': i }, strip.timeline);
      const rand = seeded(`p${i}`);
      el('path', { d: cloudPath(cx, 150, 17, 17, 6, rand), class: 'wb-point-dot' }, g);
      addText(g, chapter.value ? '\u2605' : String(i + 1), cx, 158, 20, null, 700, 'middle').classList.add('wb-point-num');
      const label = chapter.value ? 'Why it matters' : chapter.panel;
      const above = i % 2 === 0;
      addText(g, label, cx, above ? 112 : 204, 19, null, 400, 'middle', step * 1.9).classList.add('wb-point-label');
      g.addEventListener('click', () => goTo(i));
      g.addEventListener('keydown', (event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          goTo(i);
        }
      });
    });
    refit();
  }

  function updateTimeline() {
    strip.timeline.querySelectorAll('.wb-point').forEach((point, i) => {
      point.classList.toggle('done', i < cur);
      point.classList.toggle('on', i === cur);
    });
  }

  /* ---------- clock, camera and pulses (pattern from AEP + Apps v2) ---------- */

  function getSceneBoundsFromIds(ids) {
    const bounds = [...ids].filter(enabled).flatMap((id) => (els[id] ?? []).map((element) => element.getBBox()))
      .filter(({ width, height }) => width || height);
    if (!bounds.length) return null;
    return {
      left: Math.min(...bounds.map((b) => b.x)),
      right: Math.max(...bounds.map((b) => b.x + b.width)),
      top: Math.min(...bounds.map((b) => b.y)),
      bottom: Math.max(...bounds.map((b) => b.y + b.height)),
    };
  }

  function getSceneBounds(chapter) {
    const ids = chapter.steps.flatMap((step) => step.show ?? []);
    return getSceneBoundsFromIds(new Set(DETAIL_SCENES.includes(chapter.scene) ? [...shown, ...ids] : ids));
  }

  function cameraForBounds(bounds, fallback = FULL) {
    if (!bounds) return fallback;
    const pad = 76;
    const width = Math.max(
      bounds.right - bounds.left + pad * 2,
      (bounds.bottom - bounds.top + pad * 2) / BOARD_RATIO,
    );
    const centerX = (bounds.left + bounds.right) / 2;
    const centerY = (bounds.top + bounds.bottom) / 2;
    const height = width * BOARD_RATIO;
    return [centerX - width / 2, centerY - height / 2, width];
  }

  function applyCam(scrollPixels = 0) {
    const svg = $('board');
    const height = cam.w * BOARD_RATIO;
    let cx = cam.x + cam.w / 2;
    let cy = cam.y + height / 2;
    let width = cam.w;
    if (zoom < 0) {
      const pad = 32;
      const left = Math.min(cam.x - pad, (sceneBounds?.left ?? cam.x) - pad);
      const right = Math.max(cam.x + cam.w + pad, (sceneBounds?.right ?? cam.x + cam.w) + pad);
      const top = Math.min(cam.y - pad, (sceneBounds?.top ?? cam.y) - pad);
      const bottom = Math.max(cam.y + height + pad, (sceneBounds?.bottom ?? cam.y + height) + pad);
      const fraction = -zoom / ZOOM_STEPS;
      cx += ((left + right) / 2 - cx) * fraction;
      cy += ((top + bottom) / 2 - cy) * fraction;
      width += (Math.max(right - left, (bottom - top) / BOARD_RATIO, cam.w * 1.35) - width) * fraction;
    } else {
      width /= 1.15 ** zoom;
    }
    const viewHeight = width * BOARD_RATIO;
    const viewTop = cy - viewHeight / 2;
    const experience = chapters[cur]?.scene === 'experience';
    const top = experience ? BOARD_TOP : (sceneBounds?.top ?? cam.y) - 32;
    const bottom = experience ? BOARD_TOP + W * BOARD_RATIO : (sceneBounds?.bottom ?? cam.y + height) + 32;
    const previousPan = panY;
    const delta = scrollPixels * viewHeight / Math.max(1, svg.clientHeight);
    panY = Math.max(Math.min(0, top - viewTop), Math.min(Math.max(0, bottom - viewTop - viewHeight), panY + delta));
    svg.setAttribute('viewBox', `${fx(cx - width / 2)} ${fx(viewTop + panY)} ${fx(width)} ${fx(viewHeight)}`);
    return previousPan !== panY;
  }

  function setZoom(level) {
    zoom = Math.max(-ZOOM_STEPS, Math.min(ZOOM_STEPS, level));
    if (zoom === -ZOOM_STEPS) panY = 0;
    $('zoom-out').disabled = zoom === -ZOOM_STEPS;
    $('zoom-in').disabled = zoom === ZOOM_STEPS;
    $('zoom-fit').setAttribute('aria-pressed', String(zoom === -ZOOM_STEPS));
    closeCard();
    applyCam();
  }

  function setCam(target, instant) {
    if (instant || reduce) {
      cam = { x: target[0], y: target[1], w: target[2] };
      camAnim = null;
      applyCam();
      return;
    }
    camAnim = { from: { ...cam }, to: { x: target[0], y: target[1], w: target[2] }, t0: clock, dur: 1500 };
  }

  const ease = (u) => (u < 0.5 ? 4 * u * u * u : 1 - ((-2 * u + 2) ** 3) / 2);
  const sleep = (ms) => new Promise((resolve) => { waiters.push({ at: clock + ms, resolve }); });

  function applyExperienceFocus(progress) {
    focusProgress = progress;
    const layout = architectureLayouts.experience;
    const target = layout.contextTransform;
    const scale = 1 + (target.scale - 1) * progress;
    const transform = `translate(${fx(target.x * progress)},${fx(target.y * progress)}) scale(${scale})`;
    const contextIds = [
      'xp-persona', 'xp-channel', 'xp-person-channel', 'xp-aem', 'xp-aem-channel', 'xp-creative', 'xp-creative-aem',
      'xp-concierge', 'xp-channel-concierge', 'xp-sdk', 'xp-channel-sdk', 'xp-edge', 'xp-sdk-edge',
    ];
    for (const id of contextIds) for (const element of els[id] || []) element.setAttribute('transform', transform);
    if (experienceGuide) experienceGuide.setAttribute('transform', transform);
    if (!platformGuide) return;
    const from = layout.foundation;
    const to = layout.expandedFoundation;
    const value = (a, b) => a + (b - a) * progress;
    for (const key of ['x', 'y', 'width', 'height']) {
      platformGuide.outline.setAttribute(key, fx(value(from[key], to[key])));
    }
    // Expanded: the title sits centred above the dotted boundary, never inside it.
    platformGuide.title.setAttribute('x', fx(value(from.x + from.width / 2, to.x + to.width / 2)));
    platformGuide.title.setAttribute('y', fx(value(755, to.y - 18)));
    platformGuide.subtitle.setAttribute('visibility', progress < 0.5 ? 'visible' : 'hidden');
  }

  function setExperienceFocus(platform, animate) {
    const target = platform ? 1 : 0;
    focusAnimation = null;
    if (!animate || reduce) {
      applyExperienceFocus(target);
    } else {
      focusAnimation = { from: focusProgress, target, start: clock };
    }
  }

  function frame(now) {
    const dt = Math.min(64, now - last);
    last = now;
    if (!paused) clock += dt * speed;
    if (focusAnimation) {
      const progress = Math.min(1, (clock - focusAnimation.start) / 1100);
      applyExperienceFocus(focusAnimation.from + (focusAnimation.target - focusAnimation.from) * ease(progress));
      if (progress === 1) focusAnimation = null;
    }
    if (personaWalk) {
      const progress = Math.min(1, (clock - personaWalk.start) / 1200);
      const swing = Math.sin(progress * Math.PI * 8) * 22 * Math.min(1, (1 - progress) * 5);
      const { travel, gait, legs } = personaWalk.persona;
      travel.setAttribute('transform', `translate(${fx(-210 * (1 - progress))},0)`);
      gait.setAttribute('transform', `translate(0,${fx(-Math.abs(Math.sin(progress * Math.PI * 8)) * 4)})`);
      legs.forEach((leg, index) => leg.setAttribute('transform', `rotate(${fx(index ? -swing : swing)} 95 172)`));
      if (progress === 1) finishPersonaWalk();
    }
    for (let i = waiters.length - 1; i >= 0; i -= 1) {
      if (clock >= waiters[i].at) waiters.splice(i, 1)[0].resolve();
    }
    if (camAnim) {
      const u = Math.min(1, (clock - camAnim.t0) / camAnim.dur);
      const e = ease(u);
      for (const key of ['x', 'y', 'w']) cam[key] = camAnim.from[key] + (camAnim.to[key] - camAnim.from[key]) * e;
      applyCam();
      if (u >= 1) camAnim = null;
    }
    for (let j = pulses.length - 1; j >= 0; j -= 1) {
      const p = pulses[j];
      const q = (clock - p.t0) / p.dur;
      if (q > 1) {
        if (p.returnArrow) showReturnArrow(p.id);
        p.g.remove();
        pulses.splice(j, 1);
      } else if (q < 0) {
        p.g.style.display = 'none';
      } else {
        p.g.style.display = '';
        p.dots.forEach((dot, k) => {
          const u = Math.max(0, q - k * 0.035);
          const pt = p.path.getPointAtLength((p.rev ? 1 - u : u) * p.len);
          dot.setAttribute('cx', pt.x);
          dot.setAttribute('cy', pt.y);
          if (k === 0 && p.label) p.label.setAttribute('transform', `translate(${fx(pt.x)},${fx(pt.y - 32)})`);
        });
      }
    }
    requestAnimationFrame(frame);
  }

  function spawnPulse(o) {
    const path = motion[o.l];
    if (!path || !els[o.l] || !enabled(o.l) || !shown.has(o.l)) return;
    lit(o.l);
    const g = el('g', { style: 'display:none' }, layers.pulses);
    const dots = [[1, 1], [0.8, 0.55], [0.62, 0.35], [0.46, 0.2]].map(([r, op]) => el('circle', { r: 18 * r, fill: `url(#wb-pg-${o.ink})`, opacity: op }, g));
    const core = el('circle', { r: 4.5, class: 'wb-pulse-core' }, g);
    dots.unshift(core);
    let label = null;
    if (o.label) {
      label = el('g', {}, g);
      const width = o.label.length * 10.5 + 26;
      el('rect', { x: -width / 2, y: -15, width, height: 30, rx: 15, style: `fill:${inkVar(o.ink)}` }, label);
      const text = el('text', { x: 0, y: 7, 'text-anchor': 'middle', 'font-size': 19, 'font-weight': 700, class: 'wb-hand wb-pulse-text' }, label);
      text.textContent = o.label;
    }
    pulses.push({ id: o.l, g, path, len: path.getTotalLength(), t0: clock + (o.delay || 0), dur: o.dur || 950, rev: Boolean(o.rev), returnArrow: o.returnArrow, dots, label });
  }

  function clearPulses() {
    pulses.forEach((p) => p.g.remove());
    pulses.length = 0;
  }

  /* ---------- reveal ---------- */

  function showReturnArrow(id) {
    if (!shown.has(id) || !enabled(id)) return;
    const link = data.board.links[id];
    const group = els[id][0];
    group.firstElementChild.setAttribute('marker-start', `url(#wb-mk-${link.ink})`);
    if (link.returnAriaLabel) group.setAttribute('aria-label', link.returnAriaLabel);
  }

  function revealStepInstantly(step) {
    if (step.show) reveal(step.show, true);
    for (const pulse of step.pulse || []) {
      if (pulse.returnArrow) showReturnArrow(pulse.l);
    }
  }

  function finishPersonaWalk() {
    if (!personaWalk) return;
    const { travel, gait, legs, walker, workstation } = personaWalk.persona;
    personaWalk = null;
    for (const part of [travel, gait, ...legs]) part.removeAttribute('transform');
    if (workstation) {
      walker.style.opacity = '0';
      workstation.classList.add('settled');
    }
  }

  function startPersonaWalk(ids = []) {
    if (reduce) return;
    const id = ids.find((candidate) => boardPersonas[candidate]);
    if (!id) return;
    const persona = boardPersonas[id];
    personaWalk = { start: clock, persona };
    persona.walker.style.opacity = '1';
    persona.workstation?.classList.remove('settled');
    persona.travel.setAttribute('transform', 'translate(-210,0)');
  }

  function lit(id) {
    (els[id] || []).forEach((e) => e.classList.remove('dim'));
    const link = data.board.links[id];
    if (link) {
      for (const end of [link.from, link.to]) (els[end] || []).forEach((e) => e.classList.remove('dim'));
    }
  }

  function reveal(ids, instant, gap) {
    let order = 0;
    for (const id of ids) {
      if (!els[id] || !enabled(id)) continue;
      if (shown.has(id)) {
        lit(id);
        continue;
      }
      shown.add(id);
      lit(id);
      const delay = (order * (gap || 150)) / 1000 / speed;
      order += 1;
      els[id].forEach((e) => {
        if (instant) {
          e.classList.add('show', 'instant');
          return;
        }
        e.style.setProperty('--d', `${delay}s`);
        e.classList.add('show');
        if (e.classList.contains('wb-shape')) e.classList.add('flash');
      });
    }
    updateZoneGuides();
  }

  function flash(id) {
    if (!enabled(id)) return;
    lit(id);
    (els[id] || []).forEach((e) => {
      e.classList.remove('flash');
      void e.getBoundingClientRect();
      e.classList.add('flash');
    });
  }

  function resetBoard() {
    finishPersonaWalk();
    for (const id of shown) {
      const link = data.board.links[id];
      if (link && !link.both) els[id][0].firstElementChild.removeAttribute('marker-start');
    }
    Object.values(els).flat().forEach((e) => {
      e.classList.remove('show', 'instant', 'flash', 'dim');
      e.style.removeProperty('--d');
    });
    shown.clear();
    updateZoneGuides();
    layers.sticky.replaceChildren();
    $('board').classList.remove('wb-value');
  }

  function dimShown() {
    shown.forEach((id) => els[id].forEach((e) => e.classList.add('dim')));
  }

  /* ---------- chapters ---------- */

  function storyValues() {
    const example = personaRecord.concierge;
    return {
      customer: personaRecord.name,
      goal: (personaRecord.kpis || []).find((kpi) => /^goal:/i.test(kpi))?.replace(/^goal:\s*/i, '') || '',
      ...(example && {
        question: example.question,
        reply: example.reply,
        skill: example.skill.title,
        skillWhat: example.skill.what,
        content: example.content.title,
        contentSub: example.content.sub,
        live: example.live.title,
        liveSub: example.live.sub,
        liveNeed: example.live.need,
      }),
    };
  }

  function interpolate(value) {
    if (typeof value !== 'string') return value;
    const values = storyValues();
    return value.replace(/\{(\w+)\}/g, (match, key) => {
      if (!Object.hasOwn(values, key)) throw new Error(`${personaRecord.id}: no story value for ${match}`);
      return values[key];
    });
  }

  function buildChapters() {
    const lens = data.lenses[lensId];
    const persona = personaRecord;
    chapters = lens.chapters.filter((id) => architectureChapterIncluded(data.chapters[id], products)).map((id) => {
      const chapter = data.chapters[id];
      const moment = persona.moments?.[id] || {};
      const resolved = { ...chapter, ...moment };
      if (id === 'experience-search') {
        resolved.thought = persona.moments?.discover?.thought || resolved.thought;
      }
      for (const key of ['title', 'panel', 'thought', 'moment', 'say', 'ask']) resolved[key] = interpolate(resolved[key]);
      return { id, ...resolved };
    });
    const anchored = includeBoardActorAnchors(chapters, data.board.nodes);
    chapters = anchored.chapters;
    const finalChapter = chapters.at(-1);
    const valueActorIds = anchored.actorIds.filter((id) => {
      const node = data.board.nodes[id];
      return node.x < FULL[0] + FULL[2] && node.x + node.w > FULL[0]
        && node.y < FULL[1] + FULL[2] * BOARD_RATIO && node.y + node.h > FULL[1];
    });
    chapters.push({
      id: 'value', value: true, title: 'Why it matters', cam: FULL, steps: [], boardActorIds: valueActorIds,
      ...(finalChapter?.scene ? { scene: finalChapter.scene, focus: finalChapter.focus } : {}),
      ...(viewId === 'employee' ? { actor: 'employee' } : {}),
      panel: 'Why it matters', thought: lens.valueThought || 'So what does this mean for us?',
      moment: interpolate(lens.valueSay), say: interpolate(lens.valueSay), ask: 'Which of these matters most to you right now?',
    });
  }

  function actorFor(chapter) {
    if (chapter.actor === 'employee') {
      return { name: employeeRecord.name, character: employeeRecord.character, role: employeeRecord.label };
    }
    return { name: personaRecord.name, character: personaRecord.character, role: personaRecord.label.split('\u00b7')[1]?.trim() };
  }

  function updateCaption(chapter) {
    const lens = data.lenses[lensId];
    const pad = (n) => String(n).padStart(2, '0');
    $('count').textContent = `${pad(cur + 1)} / ${pad(chapters.length)} \u00b7 ${lens.label}`;
    $('title').textContent = chapter.title;
    $('moment').textContent = chapter.moment;
    $('say').textContent = chapter.say;
    $('ask').textContent = chapter.ask;
    $('overlay-title').textContent = chapter.title;
    $('overlay-moment').textContent = chapter.moment;
    $('prev').disabled = cur === 0;
    $('next').disabled = cur === chapters.length - 1;
    [...$('scrubber').children].forEach((button, i) => {
      button.classList.toggle('done', i < cur);
      button.classList.toggle('on', i === cur);
      button.setAttribute('aria-current', i === cur ? 'step' : 'false');
    });
  }

  function renderScrubber() {
    $('scrubber').replaceChildren(...chapters.map((chapter, i) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.title = chapter.title;
      button.setAttribute('aria-label', `${i + 1}. ${chapter.title}`);
      button.addEventListener('click', () => goTo(i));
      return button;
    }));
  }

  function updateStrip(chapter, instant) {
    const actor = actorFor(chapter);
    const personaOnBoard = PERSONA_SCENES.includes(chapter.scene) || chapter.boardActorIds?.length > 0;
    strip.character.style.display = personaOnBoard ? 'none' : '';
    strip.tail.setAttribute('visibility', personaOnBoard ? 'hidden' : 'visible');
    strip.bubble.setAttribute('transform', personaOnBoard ? 'translate(-210,0)' : 'translate(0,0)');
    strip.name.setAttribute('x', personaOnBoard ? 120 : 300);
    drawCharacter(actor.character, instant);
    strip.name.textContent = actor.role ? `${actor.name} \u00b7 ${actor.role}`.toUpperCase() : actor.name.toUpperCase();
    const storyName = lensId === promptFlowId ? employeeRecord.label : `${personaRecord.name}\u2019s story`;
    strip.timelineTitle.textContent = `${storyName} \u00b7 ${data.lenses[lensId].label}`.toUpperCase();
    setThought(chapter.thought);
    updateTimeline();
  }

  async function runScene(index, token) {
    const inScene = new Set();
    for (const step of chapters[index].steps) {
      if (token !== runId) return false;
      for (const id of step.show || []) inScene.add(id);
      const stepBounds = getSceneBoundsFromIds(inScene);
      if (stepBounds && !PERSONA_SCENES.includes(chapters[index].scene)) {
        sceneBounds = stepBounds;
        setCam(cameraForBounds(stepBounds, step.cam || chapters[index].cam || FULL));
      }
      if (step.show) reveal(step.show, false, step.gap);
      if (step.walk) startPersonaWalk(step.show);
      if (step.flash) step.flash.forEach(flash);
      if (step.pulse) step.pulse.forEach(spawnPulse);
      await sleep(step.wait || 700);
    }
    return token === runId;
  }

  function stickyNotes() {
    const lens = data.lenses[lensId];
    return [...lens.value, ...(personaRecord.kpis || [])].slice(0, 6);
  }

  async function runValue(token) {
    $('board').classList.add('wb-value');
    const lens = data.lenses[lensId];
    const notes = stickyNotes();
    const perRow = Math.min(3, notes.length);
    for (let i = 0; i < notes.length; i += 1) {
      if (token !== runId) return;
      const row = Math.floor(i / perRow);
      const col = i % perRow;
      const rowCount = Math.min(perRow, notes.length - row * perRow);
      const x = W / 2 - (rowCount * 430) / 2 + col * 430 + 35;
      const y = 400 + row * 300;
      const rotate = ((i % 2 ? 1 : -1) * (1.5 + (i % 3))).toFixed(1);
      const kpi = i >= lens.value.length;
      const g = el('g', { class: `wb-sticky${kpi ? ' wb-sticky--kpi' : ''}${reduce ? ' instant' : ''}`, style: `rotate:${rotate}deg` }, layers.sticky);
      el('path', { d: roundRect(x, y, 360, 220, 6), class: 'wb-sticky-paper' }, g);
      el('rect', { x: x + 130, y: y - 12, width: 100, height: 26, rx: 4, class: 'wb-sticky-tape' }, g);
      wrap(notes[i], 20).slice(0, 4).forEach((line, k, all) => {
        addText(g, line, x + 180, y + 110 - ((all.length - 1) * 38) / 2 + k * 38 + 10, 32, null, 700, 'middle').classList.add('wb-sticky-text');
      });
      if (!reduce) await sleep(650);
    }
    const loops = Object.keys(data.board.links).filter((id) => shown.has(id) && !data.board.links[id].dash);
    loops.slice(0, 10).forEach((id, i) => spawnPulse({ l: id, ink: data.board.links[id].ink, delay: i * 220, dur: 1100 }));
  }

  function revealBefore(index) {
    for (let i = 0; i < index; i += 1) {
      if (sceneFor(chapters[i]) !== sceneFor(chapters[index])) continue;
      chapters[i].steps.forEach(revealStepInstantly);
    }
    dimShown();
  }

  function goTo(index, options = {}) {
    if (!chapters.length) return;
    const i = Math.max(0, Math.min(chapters.length - 1, index));
    runId += 1;
    const token = runId;
    waiters.length = 0;
    clearPulses();
    finishPersonaWalk();
    closeCard();
    closeExpand();
    clearInk();
    const sequential = i === cur + 1 && cur >= 0 && !options.rebuild
      && sceneFor(chapters[i]) === sceneFor(chapters[cur]);
    if (!sequential) resetBoard();
    revealBefore(i);
    cur = i;
    const chapter = chapters[i];
    panY = 0;
    setExperienceFocus(chapter.focus === 'platform', sequential && chapter.focus === 'platform');
    $('stage').classList.toggle('wb-experience-scene', chapter.scene === 'experience');
    sceneBounds = getSceneBounds(chapter);
    updateStrip(chapter, options.instant);
    updateCaption(chapter);
    broadcast();
    const fixedStoryCamera = ['experience', 'marketer'].includes(chapter.scene) || chapter.scene?.startsWith('employee-');
    setCam(fixedStoryCamera ? chapter.cam : cameraForBounds(sceneBounds, chapter.cam || FULL), options.instant);
    if (chapter.value) {
      if (chapter.boardActorIds?.length) reveal(chapter.boardActorIds, options.instant);
      shown.forEach(lit);
      runValue(token);
      return;
    }
    if (reduce || options.complete) {
      chapter.steps.forEach(revealStepInstantly);
      return;
    }
    runScene(i, token).then((finished) => {
      if (!finished || !autoAdvance || i >= chapters.length - 1) return;
      sleep(2500).then(() => {
        if (token === runId) goTo(i + 1);
      });
    });
  }

  function restart(chapterId, options) {
    $('concierge').hidden = lensId !== 'full';
    buildChapters();
    renderScrubber();
    renderTimeline();
    cur = -1;
    goTo(chapters.findIndex(({ id }) => id === chapterId), { rebuild: true, ...options });
  }

  /* ---------- controls ---------- */

  function setPaused(value) {
    paused = value;
    $('stage').classList.toggle('wb-paused', paused);
    $('play').setAttribute('aria-pressed', String(!paused));
    $('play').setAttribute('aria-label', paused ? 'Play' : 'Pause');
    $('play-icon').hidden = !paused;
    $('pause-icon').hidden = paused;
    broadcast();
  }

  function setOptions(select, entries) {
    select.replaceChildren(...entries.map(([id, label]) => new Option(label, id)));
  }

  function renderLensOptions(preferred = lensId) {
    const entries = Object.entries(data.lenses).filter(([, lens]) => (
      lens.selectable !== false && lens.audience === viewId && (!lens.employeeRole || lens.employeeRole === employeeId)
    ));
    const group = (label, items) => {
      if (!items.length) return null;
      const optgroup = document.createElement('optgroup');
      optgroup.label = label;
      optgroup.append(...items.map(([id, lens]) => new Option(lens.label, id)));
      return optgroup;
    };
    const stories = entries.filter(([, lens]) => !lens.solution);
    const solutions = entries.filter(([, lens]) => lens.solution);
    $('lens').replaceChildren(...[group('Story', stories), group('Solution deep dive', solutions)].filter(Boolean));
    const defaultLens = viewId === 'employee'
      ? entries.find(([, lens]) => lens.employeeRole === employeeId)?.[0]
      : 'full';
    lensId = entries.some(([id]) => id === preferred)
      ? preferred
      : entries.find(([id]) => id === defaultLens)?.[0] || entries[0]?.[0];
    if (!lensId) throw new Error(`No talk tracks are available for the ${viewId} view`);
    $('lens').value = lensId;
    updatePromptFlowButton();
  }

  function updatePromptFlowButton() {
    const button = $('prompt-flow');
    button.hidden = viewId !== 'employee' || !data.lenses[promptFlowId];
    button.textContent = lensId === promptFlowId ? 'Back to employee story' : 'Behind the prompt';
  }

  function chooseLens(next, returnChapter) {
    if (drillReturn) {
      drillReturn = undefined;
      $('drill-back').hidden = true;
      renderLensOptions(next);
    }
    const previous = chapters[cur]?.id;
    if (next === promptFlowId && lensId !== promptFlowId) promptReturnChapter = previous;
    const resume = lensId === promptFlowId ? promptReturnChapter : previous;
    lensId = next;
    $('lens').value = lensId;
    updatePromptFlowButton();
    buildBoard();
    restart(returnChapter ?? (next === promptFlowId ? undefined : resume),
      returnChapter ? { instant: true, complete: true } : undefined);
  }

  function enterDrillDown(id) {
    const next = data.board.nodes[id].drillDown;
    const lens = data.lenses[next];
    if (!lens) throw new Error(`${id}: unknown drill-down track ${next}`);
    drillReturn = { lens: lensId, chapter: chapters[cur].id, node: id };
    lensId = next;
    const select = $('lens');
    if ([...select.options].some(({ value }) => value === next)) {
      select.value = next;
    } else {
      const option = new Option(lens.label, next, false, true);
      option.disabled = true;
      select.append(option);
    }
    const back = $('drill-back');
    back.textContent = `Back to ${data.lenses[drillReturn.lens].label}`;
    back.hidden = false;
    buildBoard();
    restart();
    back.focus({ preventScroll: true });
  }

  function leaveDrillDown() {
    const { lens, chapter, node } = drillReturn;
    chooseLens(lens, chapter);
    els[node][0].focus({ preventScroll: true });
  }

  function chooseIndustry() {
    industryRecord = data.industries.find(({ id }) => id === $('industry').value);
    setOptions($('persona'), industryRecord.personas.map(({ id, label }) => [id, label]));
    choosePersona();
  }

  function choosePersona() {
    personaRecord = industryRecord.personas.find(({ id }) => id === $('persona').value);
    drawnActor = null;
  }

  function command(name) {
    if (name === 'next') goTo(cur + 1);
    else if (name === 'prev') goTo(cur - 1);
    else if (name === 'toggle') setPaused(!paused);
    else if (name === 'replay') {
      cur -= 1;
      goTo(cur + 1, { rebuild: true });
    }
  }

  function broadcast() {
    if (!bus || presenterMode || cur < 0) return;
    const chapter = chapters[cur];
    bus.postMessage({
      type: 'state', index: cur, total: chapters.length, title: chapter.title, moment: chapter.moment, say: chapter.say, ask: chapter.ask,
      next: chapters[cur + 1]?.title || '', persona: personaRecord.label, lens: data.lenses[lensId].label, paused,
      boardId, setup: setupUrl(false), link: setupUrl(), activeLens: lensId,
    });
  }

  /* ---------- detail cards ---------- */

  function openCard(id, anchorEl) {
    const node = nodeView(id);
    if (!node.info) return;
    const card = $('card');
    $('card-title').textContent = node.title;
    $('card-what').textContent = node.info.what;
    $('card-value').textContent = node.info.value;
    $('card-tech').textContent = node.info.tech;
    const drill = $('card-drill');
    drill.hidden = !node.drillDown;
    drill.textContent = node.drillDown ? `Open ${data.lenses[node.drillDown].label}` : '';
    drill.onclick = node.drillDown ? () => enterDrillDown(id) : null;
    const more = $('card-expand');
    more.hidden = !node.expand;
    more.onclick = node.expand ? () => openExpand(id) : null;
    card.hidden = false;
    const stage = $('canvas').getBoundingClientRect();
    const box = anchorEl.getBoundingClientRect();
    const width = card.offsetWidth;
    const height = card.offsetHeight;
    let left = box.right - stage.left + 12;
    if (left + width > stage.width - 8) left = box.left - stage.left - width - 12;
    left = Math.max(8, Math.min(left, stage.width - width - 8));
    const top = Math.max(8, Math.min(box.top - stage.top, stage.height - height - 8));
    card.style.left = `${left}px`;
    card.style.top = `${top}px`;
    $('card-close').focus({ preventScroll: true });
  }

  function closeCard() {
    const card = $('card');
    if (card && !card.hidden) card.hidden = true;
  }

  /* ---------- pen, laser and blank board ---------- */

  let tool = null;
  let penInk = 0;
  const penInks = ['red', 'orange', 'yellow', 'green', 'blue', 'purple', 'pink', 'teal'];
  let drawing = null;

  function canvasEl() { return $('ink'); }

  function sizeCanvas() {
    const canvas = canvasEl();
    const ratio = window.devicePixelRatio || 1;
    canvas.width = Math.round(canvas.clientWidth * ratio);
    canvas.height = Math.round(canvas.clientHeight * ratio);
    canvas.getContext('2d').setTransform(ratio, 0, 0, ratio, 0, 0);
  }

  function clearInk() {
    const canvas = canvasEl();
    if (canvas) canvas.getContext('2d').clearRect(0, 0, canvas.width, canvas.height);
  }

  function setTool(next) {
    tool = tool === next ? null : next;
    const canvas = $('canvas');
    canvas.classList.toggle('wb-tool-pen', tool === 'pen');
    canvas.classList.toggle('wb-tool-laser', tool === 'laser');
    $('pen').setAttribute('aria-pressed', String(tool === 'pen'));
    $('laser').setAttribute('aria-pressed', String(tool === 'laser'));
    $('laser-dot').hidden = true;
  }

  function setPenInk(index) {
    penInk = (index + penInks.length) % penInks.length;
    const name = penInks[penInk];
    $('pen-swatch').style.background = inkVar(name);
    $('pen-color').setAttribute('aria-label', `Marker colour: ${name}`);
    $('pen-menu').querySelectorAll('.wb-color-option').forEach((option, i) => option.setAttribute('aria-pressed', String(i === penInk)));
  }

  function cyclePenInk() {
    setPenInk(penInk + 1);
    if (tool !== 'pen') setTool('pen');
  }

  function togglePenMenu(open) {
    const menu = $('pen-menu');
    const show = open === undefined ? menu.hidden : open;
    menu.hidden = !show;
    $('pen-color').setAttribute('aria-expanded', String(show));
    if (show) menu.querySelector('[aria-pressed="true"]')?.focus();
  }

  function buildPenMenu() {
    const menu = $('pen-menu');
    penInks.forEach((name, i) => {
      const option = document.createElement('button');
      option.type = 'button';
      option.className = 'wb-color-option';
      option.setAttribute('aria-pressed', 'false');
      option.setAttribute('aria-label', name);
      option.title = name[0].toUpperCase() + name.slice(1);
      const dot = document.createElement('span');
      dot.style.background = inkVar(name);
      option.append(dot);
      menu.append(option);
      option.addEventListener('click', () => {
        setPenInk(i);
        togglePenMenu(false);
        if (tool !== 'pen') setTool('pen');
        $('pen-color').focus();
      });
    });
    $('pen-color').addEventListener('click', () => togglePenMenu());
    document.addEventListener('pointerdown', (event) => {
      if (!menu.hidden && !event.target.closest('.wb-color-picker')) togglePenMenu(false);
    });
    setPenInk(0);
  }

  function bindPen() {
    const canvas = canvasEl();
    const point = (event) => {
      const rect = canvas.getBoundingClientRect();
      return [event.clientX - rect.left, event.clientY - rect.top];
    };
    canvas.addEventListener('pointerdown', (event) => {
      if (tool !== 'pen') return;
      canvas.setPointerCapture(event.pointerId);
      const ctx = canvas.getContext('2d');
      ctx.strokeStyle = getComputedStyle(document.body).getPropertyValue(`--wb-ink-${penInks[penInk]}`).trim();
      ctx.lineWidth = Math.max(3, canvas.clientWidth / 320);
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      drawing = point(event);
    });
    canvas.addEventListener('pointermove', (event) => {
      if (tool === 'laser') {
        const [x, y] = point(event);
        const dot = $('laser-dot');
        dot.hidden = false;
        dot.style.transform = `translate(${x}px, ${y}px)`;
        return;
      }
      if (tool !== 'pen' || !drawing) return;
      const ctx = canvas.getContext('2d');
      const next = point(event);
      ctx.beginPath();
      ctx.moveTo(drawing[0], drawing[1]);
      ctx.lineTo(next[0], next[1]);
      ctx.stroke();
      drawing = next;
    });
    const stop = () => { drawing = null; };
    canvas.addEventListener('pointerup', stop);
    canvas.addEventListener('pointercancel', stop);
    canvas.addEventListener('pointerleave', () => { $('laser-dot').hidden = true; });
    new ResizeObserver(sizeCanvas).observe(canvas);
  }

  function toggleFullscreen() {
    const stage = $('stage');
    if (document.fullscreenElement) document.exitFullscreen();
    else if (stage.requestFullscreen) stage.requestFullscreen().catch((error) => console.error('Present mode could not start:', error));
  }

  const CAPTION_KEY = 'aepWbCaptionCollapsed';
  function readCaptionCollapsed() {
    try { return localStorage.getItem(CAPTION_KEY) === '1'; } catch (error) { return false; }
  }
  function setCaptionCollapsed(collapsed) {
    const hadFocus = document.activeElement === $('overlay-hide') || document.activeElement === $('overlay-show');
    $('stage').classList.toggle('wb-caption-collapsed', collapsed);
    try { localStorage.setItem(CAPTION_KEY, collapsed ? '1' : '0'); } catch (error) { /* storage unavailable: keep the in-page state */ }
    if (hadFocus) $(collapsed ? 'overlay-show' : 'overlay-hide').focus();
  }

  /* ---------- customer technology checklist ---------- */

  function techCategory(categoryId) {
    return data.techCategories.find(({ id }) => id === categoryId);
  }

  function presetTech(preset) {
    return Object.fromEntries(data.techCategories.map(({ id }) => [id, { on: true, vendor: preset.vendors[id] }]));
  }

  function validVendorSelection(category, value, on) {
    if (typeof value !== 'string') return false;
    if (category.id !== 'ads') return category.vendors.some(({ id }) => id === value);
    if (!value) return !on;
    const ids = value.split('|');
    return new Set(ids).size === ids.length && ids.every((id) => category.vendors.some((vendor) => vendor.id === id));
  }

  function applyTech() {
    techOn = Object.fromEntries(data.techCategories.map(({ id }) => [id, tech[id].on]));
    stack = {
      slots: Object.fromEntries(data.techCategories.map(({ id, vendors, label }) => {
        if (id !== 'ads') return [id, vendors.find((vendor) => vendor.id === tech[id].vendor)];
        const destinations = vendors.filter((vendor) => tech[id].vendor.split('|').includes(vendor.id));
        return [id, { ...(destinations.length === 1 ? destinations[0] : { label }), destinations }];
      })),
    };
  }

  function loadTech() {
    tech = presetTech(data.stacks[0]);
    let saved = null;
    try {
      saved = JSON.parse(localStorage.getItem(TECH_KEY) || 'null');
    } catch (error) {
      console.error('Saved customer technology could not be read; using the default preset.', error);
    }
    if (saved && typeof saved === 'object') {
      for (const category of data.techCategories) {
        const entry = saved[category.id];
        if (entry && typeof entry.on === 'boolean' && validVendorSelection(category, entry.vendor, entry.on)) {
          tech[category.id] = { on: entry.on, vendor: entry.vendor };
        }
      }
    }
    applyTech();
  }

  function buildTechPanel() {
    setOptions($('stack'), [['', 'Custom selection'], ...data.stacks.map(({ id, label }) => [id, label])]);
    $('stack').options[0].disabled = true;
    $('tech-list').replaceChildren(...data.techCategories.map((category) => {
      const row = document.createElement('div');
      row.className = 'wb-tech-row';
      const label = document.createElement('label');
      label.className = 'wb-tech-check';
      const box = document.createElement('input');
      box.type = 'checkbox';
      box.dataset.tech = category.id;
      label.append(box, document.createTextNode(category.label));
      if (category.id === 'ads') {
        const choices = document.createElement('fieldset');
        choices.className = 'wb-tech-destinations';
        choices.setAttribute('aria-label', 'Paid media destinations');
        for (const { id, label: name } of category.vendors) {
          const option = document.createElement('label');
          option.className = 'wb-tech-check';
          const input = document.createElement('input');
          input.type = 'checkbox';
          input.dataset.adDestination = id;
          option.append(input, document.createTextNode(name));
          choices.append(option);
        }
        row.append(label, choices);
        return row;
      }
      const vendor = document.createElement('select');
      vendor.dataset.techVendor = category.id;
      vendor.setAttribute('aria-label', `${category.label} vendor`);
      setOptions(vendor, category.vendors.map(({ id, label: name }) => [id, id === 'generic' ? `${name} (generic)` : name]));
      row.append(label, vendor);
      return row;
    }));
    syncTechPanel();
  }

  function syncTechPanel() {
    for (const category of data.techCategories) {
      const box = $('tech-list').querySelector(`[data-tech="${category.id}"]`);
      const vendor = $('tech-list').querySelector(`[data-tech-vendor="${category.id}"]`);
      box.checked = tech[category.id].on;
      if (category.id === 'ads') {
        const selected = tech.ads.vendor.split('|');
        for (const input of $('tech-list').querySelectorAll('[data-ad-destination]')) {
          input.checked = selected.includes(input.dataset.adDestination);
          input.disabled = !tech.ads.on;
        }
        continue;
      }
      vendor.value = tech[category.id].vendor;
      vendor.disabled = !tech[category.id].on;
    }
    const preset = data.stacks.find((candidate) => data.techCategories.every(({ id }) => (
      tech[id].on && tech[id].vendor === candidate.vendors[id]
    )));
    $('stack').value = preset?.id || '';
    const on = data.techCategories.filter(({ id }) => tech[id].on);
    const names = on.slice(0, 2).map(({ id }) => stack.slots[id].label).join(' · ');
    $('tech-summary-text').textContent = on.length ? `${names}${on.length > 2 ? ` +${on.length - 2}` : ''}` : 'None selected';
  }

  function onTechChange() {
    try {
      localStorage.setItem(TECH_KEY, JSON.stringify(tech));
    } catch (error) {
      console.error('Customer technology could not be saved for next time.', error);
    }
    applyTech();
    syncTechPanel();
    const at = cur;
    buildBoard();
    cur = -1;
    goTo(at, { rebuild: true, complete: true });
  }

  function bindTechControls() {
    $('stack').addEventListener('change', () => {
      const preset = data.stacks.find(({ id }) => id === $('stack').value);
      if (!preset) return;
      tech = presetTech(preset);
      onTechChange();
    });
    $('tech-list').addEventListener('change', (event) => {
      const { tech: onId, techVendor, adDestination } = event.target.dataset;
      if (onId) {
        tech[onId] = { ...tech[onId], on: event.target.checked };
        if (onId === 'ads' && tech.ads.on && !tech.ads.vendor) tech.ads.vendor = data.stacks[0].vendors.ads;
      } else if (adDestination) {
        const vendor = [...$('tech-list').querySelectorAll('[data-ad-destination]:checked')]
          .map((input) => input.dataset.adDestination).join('|');
        tech.ads = { on: Boolean(vendor), vendor };
        if (!vendor) $('tech-list').querySelector('[data-tech="ads"]').focus();
      } else if (techVendor) tech[techVendor] = { ...tech[techVendor], vendor: event.target.value };
      else return;
      onTechChange();
    });
    const details = $('tech');
    details.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape' || !details.open) return;
      event.stopPropagation();
      details.open = false;
      details.querySelector('summary').focus();
    });
    document.addEventListener('pointerdown', (event) => {
      if (details.open && !details.contains(event.target)) details.open = false;
    });
  }

  /* ---------- Adobe products checklist ---------- */

  function loadProducts() {
    products = Object.fromEntries(data.products.map(({ id }) => [id, true]));
    let saved = null;
    try {
      saved = JSON.parse(localStorage.getItem(PRODUCTS_KEY) || 'null');
    } catch (error) {
      console.error('Saved Adobe products could not be read; showing every product.', error);
    }
    if (saved && typeof saved === 'object') {
      for (const { id } of data.products) if (typeof saved[id] === 'boolean') products[id] = saved[id];
    }
  }

  function buildProductsPanel() {
    $('products-list').replaceChildren(...data.products.map((product) => {
      const label = document.createElement('label');
      label.className = 'wb-tech-check';
      const box = document.createElement('input');
      box.type = 'checkbox';
      box.dataset.product = product.id;
      label.append(box, document.createTextNode(product.label));
      return label;
    }));
    syncProductsPanel();
  }

  function syncProductsPanel() {
    for (const { id } of data.products) $('products-list').querySelector(`[data-product="${id}"]`).checked = products[id];
    const on = data.products.filter(({ id }) => products[id]).length;
    $('products-summary-text').textContent = on === data.products.length ? 'All products' : `${on} of ${data.products.length} products`;
  }

  function onProductsChange() {
    try {
      localStorage.setItem(PRODUCTS_KEY, JSON.stringify(products));
    } catch (error) {
      console.error('Adobe products could not be saved for next time.', error);
    }
    syncProductsPanel();
    const chapterId = chapters[cur]?.id;
    buildBoard();
    restart(chapterId, { complete: true });
  }

  /* ---------- story or detailed board ---------- */

  function setDetailed(value, save = true) {
    detailed = value;
    $('stage').classList.toggle('wb-story-mode', !detailed);
    $('detail').setAttribute('aria-pressed', String(detailed));
    $('detail').textContent = detailed ? 'Detail badges on' : 'Detail badges off';
    if (!detailed) closeExpand();
    if (!save) return;
    try {
      localStorage.setItem(DETAIL_KEY, detailed ? '1' : '0');
    } catch (error) {
      console.error('The detail setting could not be saved for next time.', error);
    }
    broadcast();
  }

  /* ---------- shareable setup link ---------- */

  function setupUrl(includeChapter = true) {
    const url = new URL(window.location.href);
    url.search = '';
    url.hash = '';
    const params = url.searchParams;
    params.set('view', viewId);
    if (viewId === 'employee') params.set('role', employeeId);
    params.set('industry', industryRecord.id);
    params.set('persona', personaRecord.id);
    params.set('track', lensId);
    if (includeChapter && cur > 0 && chapters[cur]) params.set('ch', chapters[cur].id);
    params.set('tech', data.techCategories.map(({ id }) => `${id}:${tech[id].on ? '' : '!'}${tech[id].vendor}`).join(','));
    const off = data.products.filter(({ id }) => !products[id]).map(({ id }) => id);
    if (off.length) params.set('without', off.join(','));
    if (!concierge) params.set('concierge', '0');
    if (!detailed) params.set('detail', '0');
    return url.toString();
  }

  function readSetupUrl(params = new URLSearchParams(window.location.search)) {
    if (!params.toString()) return null;
    const setup = {};
    const pick = (value, list) => (list.some(({ id }) => id === value) ? value : undefined);
    setup.view = pick(params.get('view'), data.views);
    setup.role = pick(params.get('role'), data.employees);
    setup.industry = pick(params.get('industry'), data.industries);
    const industry = data.industries.find(({ id }) => id === (setup.industry || data.industries[0].id));
    setup.persona = pick(params.get('persona'), industry.personas);
    if (params.get('track') && data.lenses[params.get('track')]?.selectable !== false) setup.track = params.get('track');
    const requestedChapter = params.get('ch') || undefined;
    const requestedRole = setup.role || data.lenses[setup.track]?.employeeRole;
    setup.chapter = requestedChapter ? architectureChapterAlias(requestedRole, requestedChapter) : undefined;
    if (params.has('tech')) {
      for (const pair of params.get('tech').split(',')) {
        const [categoryId, raw = ''] = pair.split(':');
        const category = techCategory(categoryId);
        if (!category) continue;
        const vendor = raw.replace(/^!/, '');
        tech[categoryId] = {
          on: !raw.startsWith('!'),
          vendor: validVendorSelection(category, vendor, !raw.startsWith('!')) ? vendor : tech[categoryId].vendor || data.stacks[0].vendors[categoryId],
        };
      }
      applyTech();
    }
    if (params.has('without')) {
      const off = new Set(params.get('without').split(','));
      products = Object.fromEntries(data.products.map(({ id }) => [id, !off.has(id)]));
    }
    if (params.get('concierge') === '0') concierge = false;
    if (params.get('detail') === '0') setup.detail = false;
    return setup;
  }

  async function copySetupLink(link = setupUrl()) {
    const button = $('share');
    try {
      await navigator.clipboard.writeText(link);
      button.textContent = 'Link copied';
    } catch (error) {
      console.error('The setup link could not be copied to the clipboard.', error);
      window.prompt('Copy this setup link', link);
      return;
    }
    window.setTimeout(() => { button.textContent = 'Copy setup link'; }, 1800);
  }

  function closeStorySetup() {
    $('story-setup').open = false;
    $('tech').open = false;
    $('products').open = false;
  }

  function bindStorySetup() {
    const setup = $('story-setup');
    setup.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape' || !setup.open) return;
      event.preventDefault();
      event.stopPropagation();
      closeStorySetup();
      setup.querySelector('summary').focus();
    });
    document.addEventListener('pointerdown', (event) => {
      if (setup.open && !setup.contains(event.target)) closeStorySetup();
    });
  }

  function setupFields() {
    return [...$('setup-toolbar').querySelectorAll('input, select')];
  }

  function receiveSetupChange(change) {
    if (setupButtons.includes(change.button)) {
      const button = $(change.button);
      if (!button.hidden) button.click();
      return;
    }
    if (!Number.isInteger(change.field)) return;
    const field = setupFields()[change.field];
    if (!field || field.disabled || field.closest('[hidden]')) return;
    if (field.type === 'checkbox' && typeof change.value === 'boolean') field.checked = change.value;
    else if (field.tagName === 'SELECT' && [...field.options].some(({ value, disabled }) => value === change.value && !disabled)) {
      field.value = change.value;
    } else return;
    field.dispatchEvent(new Event('change', { bubbles: true }));
  }

  function bindControls() {
    for (const { id } of data.views) $(`view-${id}`).addEventListener('click', () => {
      if (viewId === id) return;
      viewId = id;
      drillReturn = undefined;
      $('drill-back').hidden = true;
      promptReturnChapter = undefined;
      for (const view of data.views) $(`view-${view.id}`).setAttribute('aria-pressed', String(view.id === viewId));
      $('role-field').hidden = viewId !== 'employee';
      renderLensOptions();
      buildBoard();
      restart();
    });
    $('role').addEventListener('change', () => {
      employeeId = $('role').value;
      promptReturnChapter = undefined;
      employeeRecord = data.employees.find(({ id }) => id === employeeId);
      renderLensOptions();
      buildBoard();
      restart();
    });
    $('industry').addEventListener('change', () => { chooseIndustry(); buildBoard(); restart(); });
    $('persona').addEventListener('change', () => { choosePersona(); buildBoard(); restart(); });
    $('lens').addEventListener('change', () => chooseLens($('lens').value));
    $('concierge').addEventListener('click', () => {
      concierge = !concierge;
      $('concierge').setAttribute('aria-pressed', String(concierge));
      $('concierge').textContent = concierge ? 'Concierge on' : 'Concierge off';
      const chapterId = chapters[cur]?.id;
      buildBoard();
      restart(chapterId);
    });
    $('prompt-flow').addEventListener('click', () => {
      const roleLens = Object.keys(data.lenses).find((id) => data.lenses[id].employeeRole === employeeId);
      chooseLens(lensId === promptFlowId ? roleLens : promptFlowId);
    });
    bindTechControls();
    $('products-list').addEventListener('change', (event) => {
      const id = event.target.dataset.product;
      if (!id) return;
      products[id] = event.target.checked;
      onProductsChange();
    });
    const productsMenu = $('products');
    productsMenu.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape' || !productsMenu.open) return;
      event.stopPropagation();
      productsMenu.open = false;
      productsMenu.querySelector('summary').focus();
    });
    document.addEventListener('pointerdown', (event) => {
      if (productsMenu.open && !productsMenu.contains(event.target)) productsMenu.open = false;
    });
    $('detail').addEventListener('click', () => setDetailed(!detailed));
    $('share').addEventListener('click', () => copySetupLink());
    $('prev').addEventListener('click', () => command('prev'));
    $('next').addEventListener('click', () => command('next'));
    $('play').addEventListener('click', () => command('toggle'));
    $('replay').addEventListener('click', () => command('replay'));
    if ($('zoom-fit')) {
      $('zoom-out').addEventListener('click', () => setZoom(zoom - 1));
      $('zoom-in').addEventListener('click', () => setZoom(zoom + 1));
      $('zoom-fit').addEventListener('click', () => setZoom(-ZOOM_STEPS));
    }
    $('speed').addEventListener('change', (event) => {
      speed = Number(event.target.value);
      $('stage').style.setProperty('--k', String(1 / speed));
    });
    $('auto').addEventListener('click', () => {
      autoAdvance = !autoAdvance;
      $('auto').setAttribute('aria-pressed', String(autoAdvance));
    });
    $('present').addEventListener('click', toggleFullscreen);
    $('fullscreen').addEventListener('click', toggleFullscreen);
    $('canvas').addEventListener('wheel', (event) => {
      if (event.ctrlKey || event.metaKey || Math.abs(event.deltaX) > Math.abs(event.deltaY)
        || event.target.closest('.wb-flow-legend, .wb-card, .wb-overlay')) return;
      if (document.fullscreenElement !== $('stage') && zoom <= 0) return;
      const pixels = event.deltaMode === 1 ? event.deltaY * 16
        : event.deltaMode === 2 ? event.deltaY * $('board').clientHeight : event.deltaY;
      if (applyCam(pixels)) event.preventDefault();
    }, { passive: false });
    document.addEventListener('fullscreenchange', () => {
      const on = document.fullscreenElement === $('stage');
      closeStorySetup();
      if (on) $('story-setup').append($('setup-toolbar'));
      else $('stage').before($('setup-toolbar'));
      $('fullscreen').setAttribute('aria-pressed', String(on));
      $('fullscreen').setAttribute('aria-label', on ? 'Exit full screen' : 'Enter full screen');
      $('fullscreen').title = on ? 'Exit full screen (F or Esc)' : 'Full screen (F)';
    });
    setCaptionCollapsed(readCaptionCollapsed());
    $('overlay-hide').addEventListener('click', () => setCaptionCollapsed(true));
    $('overlay-show').addEventListener('click', () => setCaptionCollapsed(false));
    $('notes-toggle').addEventListener('click', () => {
      const notes = $('notes');
      notes.hidden = !notes.hidden;
      $('notes-toggle').setAttribute('aria-pressed', String(!notes.hidden));
    });
    $('presenter').addEventListener('click', () => {
      const url = new URL(window.location.href);
      url.searchParams.set('presenter', '1');
      url.searchParams.set('board', boardId);
      const popup = window.open(url.toString(), 'aep-architecture-presenter', 'width=760,height=820');
      if (!popup) console.error('Presenter view was blocked by the browser. Allow pop-ups for this page.');
    });
    $('pen').addEventListener('click', () => setTool('pen'));
    buildPenMenu();
    $('laser').addEventListener('click', () => setTool('laser'));
    $('clear').addEventListener('click', clearInk);
    $('blank').addEventListener('click', () => { $('blank-board').hidden = !$('blank-board').hidden; });
    $('card-close').addEventListener('click', closeCard);
    $('drill-back').addEventListener('click', leaveDrillDown);

    const board = $('board');
    board.addEventListener('click', (event) => {
      const badge = event.target.closest('[data-badge]');
      if (badge) {
        if (!tool) badgeAction(badge);
        return;
      }
      const target = event.target.closest('[data-node]');
      if (target && !tool) openCard(target.dataset.node, target);
    });
    board.addEventListener('dblclick', (event) => {
      if (event.target.closest('[data-badge], .wb-expand-layer')) return;
      const id = event.target.closest('[data-node]')?.dataset.node;
      if (id && !tool && data.board.nodes[id].drillDown) enterDrillDown(id);
    });
    board.addEventListener('keydown', (event) => {
      const badge = event.target.closest('[data-badge]');
      if (badge && (event.key === 'Enter' || event.key === ' ')) {
        event.preventDefault();
        badgeAction(badge);
        return;
      }
      const target = event.target.closest('[data-node]');
      if (target && (event.key === 'Enter' || event.key === ' ')) {
        event.preventDefault();
        openCard(target.dataset.node, target);
      }
    });

    document.addEventListener('keydown', (event) => {
      if (event.target.closest('.wb-story-setup') && $('story-setup').open) return;
      if (event.target && /^(SELECT|INPUT|TEXTAREA)$/.test(event.target.tagName)) return;
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      const key = event.key;
      if (['ArrowDown', 'ArrowUp'].includes(key) && document.fullscreenElement === $('stage')
        && !event.target.closest('.wb-flow-legend, .wb-card') && applyCam(key === 'ArrowDown' ? 64 : -64)) {
        event.preventDefault();
        return;
      }
      if (key === 'ArrowRight' || key === 'PageDown') { event.preventDefault(); command('next'); }
      else if (key === 'ArrowLeft' || key === 'PageUp') { event.preventDefault(); command('prev'); }
      else if (key === ' ' && !(event.target && event.target.closest('button, summary, [role="button"]'))) { event.preventDefault(); command('toggle'); }
      else if (key === 'f' || key === 'F') toggleFullscreen();
      else if (key === 'p' || key === 'P') setTool('pen');
      else if (key === 'l' || key === 'L') setTool('laser');
      else if (key === 'c' || key === 'C') clearInk();
      else if (key === 'k' || key === 'K') cyclePenInk();
      else if (key === 'b' || key === 'B') $('blank-board').hidden = !$('blank-board').hidden;
      else if (key === 'n' || key === 'N') $('notes-toggle').click();
      else if (key === 'h' || key === 'H') setCaptionCollapsed(!$('stage').classList.contains('wb-caption-collapsed'));
      else if (key === 'r' || key === 'R') command('replay');
      else if (key === 'd' || key === 'D') setDetailed(!detailed);
      else if (key === 'Escape') {
        const legend = $('flow-legend');
        if (legend.open) {
          legend.open = false;
          legend.querySelector('summary').focus();
        } else if (expanded) {
          const id = expanded;
          closeExpand();
          els[id]?.[0].focus({ preventScroll: true });
        } else {
          closeCard(); togglePenMenu(false); if (tool) setTool(tool);
        }
      }
      else if (/^[1-9]$/.test(key)) goTo(Number(key) - 1);
    });

    if (bus) {
      bus.addEventListener('message', ({ data: message }) => {
        if (message?.boardId && message.boardId !== boardId) return;
        if (message?.type === 'hello') broadcast();
        else if (message?.type === 'command') command(message.name);
        else if (message?.type === 'setup-change' && message.boardId === boardId) receiveSetupChange(message);
      });
    }
  }

  /* ---------- presenter window ---------- */

  async function startPresenter() {
    document.body.classList.add('wb-presenter-mode');
    $('presenter-view').hidden = false;
    const started = Date.now();
    window.setInterval(() => {
      const seconds = Math.floor((Date.now() - started) / 1000);
      $('p-timer').textContent = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
    }, 1000);
    if (!bus) {
      $('status').hidden = true;
      $('p-title').textContent = 'Presenter view needs BroadcastChannel support in this browser.';
      return;
    }
    data = await loadStoryData();
    $('status').hidden = true;
    const requestedBoard = new URLSearchParams(window.location.search).get('board');
    let activeBoard = requestedBoard;
    let lastSetup;
    const send = (type, fields) => bus.postMessage({ type, boardId: activeBoard, ...fields });
    const toolbar = $('setup-toolbar');
    const disclosure = $('story-setup');
    $('presenter-view').prepend(disclosure);
    disclosure.append(toolbar);
    disclosure.hidden = true;
    bindStorySetup();
    toolbar.addEventListener('change', ({ target }) => {
      const field = setupFields().indexOf(target);
      if (field >= 0) send('setup-change', { field, value: target.type === 'checkbox' ? target.checked : target.value });
    });
    for (const button of setupButtons) $(button).addEventListener('click', () => send('setup-change', { button }));
    $('share').addEventListener('click', () => copySetupLink(lastSetup.link));
    bus.addEventListener('message', ({ data: s }) => {
      if (s?.type !== 'state' || (activeBoard && s.boardId !== activeBoard)) return;
      activeBoard = s.boardId;
      if (s.setup && (s.setup !== lastSetup?.url || s.activeLens !== lastSetup?.lens)) {
        tech = presetTech(data.stacks[0]);
        products = Object.fromEntries(data.products.map(({ id }) => [id, true]));
        concierge = true;
        const setup = readSetupUrl(new URL(s.setup).searchParams);
        applySetupControls(setup, Boolean(lastSetup));
        if (s.activeLens && s.activeLens !== lensId) {
          $('lens').append(new Option(s.lens, s.activeLens, false, true));
          $('lens').selectedOptions[0].disabled = true;
        }
        $('concierge').hidden = s.activeLens !== 'full';
        setDetailed(setup.detail ?? true, false);
        lastSetup = { url: s.setup, lens: s.activeLens, link: s.link };
        disclosure.hidden = false;
      }
      if (lastSetup) lastSetup.link = s.link;
      $('p-count').textContent = `${s.index + 1} / ${s.total} \u00b7 ${s.persona} \u00b7 ${s.lens}`;
      $('p-title').textContent = s.title;
      $('p-moment').textContent = s.moment;
      $('p-say').textContent = s.say;
      $('p-ask').textContent = s.ask;
      $('p-upnext').textContent = s.next ? `Next: ${s.next}` : 'Last chapter';
      $('p-toggle').textContent = s.paused ? 'Play' : 'Pause';
    });
    for (const name of ['prev', 'next', 'toggle', 'replay']) {
      $(`p-${name}`).addEventListener('click', () => send('command', { name }));
    }
    document.addEventListener('keydown', (event) => {
      if (event.target.closest('.wb-story-setup')) return;
      if (event.key === 'ArrowRight' || event.key === 'PageDown') send('command', { name: 'next' });
      if (event.key === 'ArrowLeft' || event.key === 'PageUp') send('command', { name: 'prev' });
    });
    send('hello');
  }

  /* ---------- start ---------- */

  async function start() {
    if (presenterMode) return startPresenter();
    data = await loadStoryData();
    loadTech();
    loadProducts();
    let savedDetail = null;
    try {
      savedDetail = localStorage.getItem(DETAIL_KEY);
    } catch (error) {
      console.error('The saved detail setting could not be read.', error);
    }
    // A shared setup link overrides the presenter's saved choices for this visit.
    const setup = readSetupUrl() || {};
    applySetupControls(setup);

    $('status').hidden = true;
    $('app').hidden = false;
    buildStrip();
    buildBoard();
    bindControls();
    bindStorySetup();
    bindPen();
    if (reduce) {
      $('play').disabled = true;
      setPaused(true);
    }
    setDetailed(setup.detail ?? savedDetail !== '0', false);
    requestAnimationFrame(frame);
    restart(setup.chapter);
    if (document.fonts?.ready) document.fonts.ready.then(refit);
  }

  function applySetupControls(setup, panelsReady = false) {
    viewId = setup.view || data.view;
    for (const { id } of data.views) $(`view-${id}`).setAttribute('aria-pressed', String(id === viewId));
    setOptions($('role'), data.employees.map(({ id, label }) => [id, label]));
    employeeId = setup.role || data.employees[0].id;
    $('role').value = employeeId;
    employeeRecord = data.employees.find(({ id }) => id === employeeId);
    $('role-field').hidden = viewId !== 'employee';

    setOptions($('industry'), data.industries.map(({ id, label }) => [id, label]));
    if (setup.industry) $('industry').value = setup.industry;
    renderLensOptions(setup.track);
    if (panelsReady) {
      syncTechPanel();
      syncProductsPanel();
    } else {
      buildTechPanel();
      buildProductsPanel();
    }
    $('concierge').setAttribute('aria-pressed', String(concierge));
    $('concierge').textContent = concierge ? 'Concierge on' : 'Concierge off';
    chooseIndustry();
    if (setup.persona) {
      $('persona').value = setup.persona;
      choosePersona();
    }
  }

  async function loadStoryData() {
    const [storyData, layout] = await Promise.all([
      import(new URL('architecture-data.mjs?v=20261216i', window.location.href)),
      import(new URL('architecture-layout.mjs?v=20261216j', window.location.href)),
    ]);
    const { mergeArchitectureTracks } = storyData;
    includeBoardActorAnchors = storyData.includeBoardActorAnchors;
    architectureElementEnabled = storyData.architectureElementEnabled;
    architectureChapterIncluded = storyData.architectureChapterIncluded;
    architectureNodeForProducts = storyData.architectureNodeForProducts;
    architectureChapterAlias = storyData.architectureChapterAlias;
    architectureLayouts = layout.ARCHITECTURE_LAYOUTS;
    const fetchJson = async (path) => {
      const response = await fetch(path, { cache: 'no-cache' });
      if (!response.ok) throw new Error(`Story data request failed (${response.status}): ${path}`);
      return response.json();
    };
    const core = await fetchJson('data/architecture/core.json');
    if (core.version !== 3 || core.manifest?.schemaVersion !== 3) {
      throw new Error(`Unsupported story data version: ${core.version}`);
    }
    if (!Array.isArray(core.manifest.tracks) || !core.manifest.tracks.length) {
      throw new Error('Story data manifest has no track modules');
    }
    const modules = await Promise.all(core.manifest.tracks.map(async ({ file }) => {
      if (typeof file !== 'string' || !file.startsWith('tracks/') || file.includes('..')) {
        throw new Error(`Invalid story track path: ${file}`);
      }
      return fetchJson(`data/architecture/${file}`);
    }));
    const prepared = layout.prepareArchitectureLayout(mergeArchitectureTracks(core, modules));
    architectureLayouts = prepared.layouts;
    for (const [id, trackLayout] of Object.entries(prepared.layouts)) {
      if (!trackLayout.sourceTrack || DETAIL_SCENES.includes(id)) continue;
      DETAIL_SCENES.push(id);
      PERSONA_SCENES.push(id);
    }
    return prepared;
  }

  start().catch((error) => {
    console.error('Could not load the architecture whiteboard:', error);
    $('status').textContent = 'The architecture whiteboard could not load. Refresh this page to retry.';
  });
})();
