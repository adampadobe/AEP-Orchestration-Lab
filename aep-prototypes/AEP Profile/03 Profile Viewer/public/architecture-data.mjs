const boardNamespaces = [
  ['nodes', 'node'],
  ['links', 'link'],
  ['notes', 'note'],
];

export function architectureProductsOn(required, products) {
  if (!required || !products) return true;
  return [].concat(required).every((id) => products[id] !== false);
}

export function architectureChapterIncluded(chapter, products) {
  if (!chapter?.requires || !products) return true;
  return [].concat(chapter.requires).some((id) => products[id] !== false);
}

export function architectureNodeForProducts(node, products) {
  const { productWhenAvailable, productFallback, ...base } = node;
  if (!productWhenAvailable || products?.[productWhenAvailable] !== false || !productFallback) return base;
  return {
    ...base,
    title: productFallback.title ?? base.title,
    titleLines: productFallback.titleLines,
    sub: productFallback.sub ?? base.sub,
    logo: productFallback.logo,
    info: { ...base.info, ...productFallback.info },
    drillDown: undefined,
    expand: undefined,
  };
}

const legacyEmployeeChapters = {
  'data-analyst': {
    'agent-goal': 'analyst-arrive',
    'agent-review': 'analyst-evidence',
    'agent-check': 'analyst-finding',
  },
  'content-producer': {
    'agent-goal': 'creator-arrive',
    'agent-review': 'creator-create',
    'agent-check': 'creator-handoff',
  },
};

export function architectureChapterAlias(employeeRole, chapterId) {
  return legacyEmployeeChapters[employeeRole]?.[chapterId] || chapterId;
}

export function includeBoardActorAnchors(chapters, nodes) {
  const personaIds = [...new Set(chapters
    .flatMap(({ steps = [] }) => steps.flatMap(({ show = [] }) => show))
    .filter((id) => nodes[id]?.persona))];
  const shouldWalk = personaIds.length > 0;
  return {
    actorIds: personaIds,
    chapters: chapters.map((chapter, index) => {
      const employeeIds = [...new Set((chapter.steps || [])
        .flatMap(({ show = [] }) => show)
        .filter((id) => nodes[id]?.slot === 'employee' || nodes[id]?.actorSlot === 'employee'))];
      const boardActorIds = [...new Set([...personaIds, ...employeeIds])];
      if (!chapter.steps?.length) return { ...chapter, boardActorIds };
      const [first, ...rest] = chapter.steps;
      return {
        ...chapter,
        boardActorIds,
        steps: [{
          ...first,
          show: [...new Set([...(first.show || []), ...personaIds])],
          ...(index === 0 && shouldWalk ? { walk: true } : {}),
        }, ...rest],
      };
    }),
  };
}

export function architectureElementEnabled(board, id, {
  concierge = true, coworker = true, tech, products, employeeRole,
} = {}) {
  const enabled = (node) => Boolean(node)
    && (concierge || node.feature !== 'concierge')
    && (coworker || node.feature !== 'coworker')
    && (!node.employeeRole || !employeeRole || node.employeeRole === employeeRole)
    // Customer-technology boxes follow the presenter's checklist; `tech` maps a category to on/off.
    && !(tech && node.slot && tech[node.slot] === false)
    // Adobe-product boxes follow the products checklist; every listed product must be on.
    && architectureProductsOn(node.product, products);
  if (board.nodes[id]) return enabled(board.nodes[id]);
  const link = board.links[id];
  if (link) return enabled(board.nodes[link.from]) && enabled(board.nodes[link.to]);
  return Boolean(board.notes[id]);
}

function entriesOf(value, label) {
  if (value === undefined || value === null) return [];
  if (typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(`Invalid architecture ${label}: expected an object`);
  }
  return Object.entries(value);
}

export function mergeArchitectureTracks(core, modules) {
  if (core.version !== 3 || core.manifest?.schemaVersion !== 3) {
    throw new Error(`Unsupported story data version: ${core.version}`);
  }
  const manifest = core.manifest.tracks;
  if (!Array.isArray(manifest) || !manifest.length || modules.length !== manifest.length) {
    throw new Error('Story data manifest and loaded track modules do not match');
  }
  if (!core.board || typeof core.board !== 'object' || Array.isArray(core.board)) {
    throw new Error('Invalid architecture core board');
  }

  const merged = {
    ...core,
    board: {
      ...core.board,
      nodes: Object.fromEntries(Object.entries(core.board.nodes).map(([id, node]) => [
        id,
        { ...node, sourceTrack: 'core' },
      ])),
      links: { ...core.board.links },
      notes: { ...core.board.notes },
    },
    chapters: {},
    lenses: {},
    layouts: {},
  };
  const elementOwners = new Map();
  const registerElement = (id, namespace, owner) => {
    if (!id || id === '__proto__') throw new Error(`Invalid board element ID in ${owner}`);
    const previous = elementOwners.get(id);
    if (previous) {
      throw new Error(
        `Duplicate board element ID "${id}" across ${previous.namespace} (${previous.owner}) and ${namespace} (${owner})`,
      );
    }
    elementOwners.set(id, { namespace, owner });
  };
  const mergeBoard = (contribution, owner, trackId) => {
    if (contribution === undefined) return;
    for (const key of Object.keys(contribution)) {
      if (!boardNamespaces.some(([namespace]) => namespace === key)) {
        throw new Error(`Invalid board contribution from ${owner}: unknown namespace "${key}"`);
      }
    }
    for (const [key, label] of boardNamespaces) {
      for (const [id, element] of entriesOf(contribution[key], `${owner} board.${key}`)) {
        registerElement(id, label, owner);
        merged.board[key][id] = ['nodes', 'notes'].includes(key)
          ? { ...element, sourceTrack: trackId }
          : element;
      }
    }
  };

  for (const [key, label] of boardNamespaces) {
    for (const id of Object.keys(core.board[key] || {})) registerElement(id, label, 'core');
  }

  for (let index = 0; index < modules.length; index += 1) {
    const track = modules[index];
    const entry = manifest[index];
    if (track.schemaVersion !== core.version || track.id !== entry.id || track.audience !== entry.audience) {
      throw new Error(`Story track metadata does not match the manifest: ${entry.id}`);
    }
    const owner = `track "${track.id}"`;
    if (track.board !== undefined && (!track.board || typeof track.board !== 'object' || Array.isArray(track.board))) {
      throw new Error(`Invalid board contribution from ${owner}: expected an object`);
    }
    mergeBoard(track.board, owner, track.id);
    // A track may declare its own fixed layout (zones it owns), so it can be drawn without editing the shared layout module.
    for (const [id, layout] of entriesOf(track.layouts, `${owner} layouts`)) {
      if (Object.hasOwn(merged.layouts, id)) throw new Error(`Duplicate story layout ID: ${id}`);
      if (!Array.isArray(layout.zones) || !layout.zones.length) throw new Error(`Story layout ${id} in ${owner} has no zones`);
      merged.layouts[id] = { ...layout, fixed: true, authoredRoutes: true, sourceTrack: track.id };
    }
    for (const [id, chapter] of entriesOf(track.chapters, `${owner} chapters`)) {
      if (Object.hasOwn(merged.chapters, id)) throw new Error(`Duplicate story chapter ID: ${id}`);
      merged.chapters[id] = chapter;
    }
    for (const [id, lens] of entriesOf(track.lenses, `${owner} lenses`)) {
      if (Object.hasOwn(merged.lenses, id)) throw new Error(`Duplicate story lens ID: ${id}`);
      if (lens.audience !== track.audience) throw new Error(`Story lens audience does not match its track: ${id}`);
      merged.lenses[id] = lens;
    }
  }
  return merged;
}
